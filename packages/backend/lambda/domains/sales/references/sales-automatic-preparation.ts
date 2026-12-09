import { OrganizationRepository } from "@/lambda/shared/repositories/organization-repository";
import { TenantAccessService } from "@/lambda/shared/services/tenant-access-service";
import type { SalesIssuedInvoice } from '@liass-ohada/shared/sales';
import { AppError } from '@/lambda/shared/app-error';
import { OrganizationFiscalRepository } from '@/lambda/shared/repositories/organization-fiscal-repository';
import { projectSalesInvoiceV1 } from './sales-invoice-v1-projection';
import { SalesPaymentRepository } from '../invoices/sales-payment-repository';
import { SalesInvoiceCalculator } from '../invoices/sales-invoice-calculator';
import { FiscalRepository } from '../../fiscal-compliance/core/fiscal-repository';
import { SalesV1DurablePreparation } from '../../fiscal-compliance/core/sales-v1-durable-preparation';
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
const fiscalExecutorClient = new LambdaClient({ maxAttempts: 1 });
/** Recovery consumes the command frozen by normal issuance. Never calls a provider. */
export class SalesAutomaticPreparation {
  static async resume(orgId: string, invoice: SalesIssuedInvoice) {
    const intent = invoice.fiscalPreparationIntent;
    if (!intent?.automatic || process.env.STAGE !== 'dev') return;
    let status = 'PENDING', diagnostic = 'PREPARATION_INTERRUPTED';
    let dispatchFiscalization = false;
    try {
      const produced = await projectSalesInvoiceV1({ orgId, invoiceId: invoice.id, issuanceCommandId: intent.commandId });
      const existing = await FiscalRepository.getSalesV1Certification(orgId, invoice.id);
      if (existing && existing.sourceDigest !== produced.document.snapshotDigest) throw new AppError(409, 'FISCAL_SOURCE_CHANGED');
      if (existing) {
        status = 'PREPARED'; diagnostic = 'PROVIDER_EXECUTION_DISABLED';
        dispatchFiscalization = existing.preparationSnapshot.readiness.localInputsComplete;
      }
      else {
      if ((await OrganizationRepository.getOrganization(orgId))?.country !== "BJ") throw new AppError(409, "FISCAL_JURISDICTION_UNSUPPORTED");
      const policy = await OrganizationFiscalRepository.readIssuancePolicy(orgId, intent.requestedBy, {});
      if (!policy || policy.environment !== 'TEST') throw new AppError(409, 'FISCAL_TEST_POLICY_REQUIRED');
      const before = await SalesPaymentRepository.getReceivable(orgId, invoice.id, invoice.calculationBinding);
      const payments = [];
      let cursor: string | undefined;
      do {
        const page = await SalesPaymentRepository.list(orgId, invoice.id, { limit: 100, cursor }, invoice.calculationBinding);
        payments.push(...page.items); cursor = page.nextCursor;
        if (payments.length > 1000) throw new AppError(409, 'FISCAL_PAYMENT_LIMIT');
      } while (cursor);
      const after = await SalesPaymentRepository.getReceivable(orgId, invoice.id, invoice.calculationBinding);
      if (before?.version !== after?.version) throw new AppError(409, "FISCAL_PAYMENT_SNAPSHOT_CHANGED");
      const methods = { CASH: 'ESPECES', BANK_TRANSFER: 'VIREMENT', CARD: 'CARTEBANCAIRE', MOBILE_MONEY: 'MOBILEMONEY', CHEQUE: 'CHEQUES', OTHER: 'AUTRE' } as const;
      const paymentDeclaration = payments.map(payment => {
        if (payment.currency !== 'XOF') throw new AppError(409, 'FISCAL_PAYMENT_CURRENCY_MISMATCH');
        return { method: methods[payment.method], amountMinor: SalesInvoiceCalculator.toMinorUnits('XOF', payment.amount, invoice.calculationBinding) };
      });
      // No approved policy currently authorizes treating an unpaid balance as CREDIT.
      if (paymentDeclaration.reduce((sum, p) => sum + BigInt(p.amountMinor), 0n) !== BigInt(produced.document.totals.totalMinor))
        throw new AppError(409, 'FISCAL_PAYMENT_DECLARATION_INCOMPLETE');
      let operator = invoice.fiscalOperatorSnapshot;
      if (!operator) {
        const actor = await TenantAccessService.assertUserCanAccessOrg({ orgId, userId: intent.requestedBy });
        if (actor.displayName?.trim()) operator = { id: intent.requestedBy, name: actor.displayName.trim() };
      }
      if (!operator) throw new AppError(409, 'FISCAL_OPERATOR_REQUIRED');
      const ifu = invoice.customerSnapshot?.taxIdentifier;
      if (ifu && !/^[0-9]{13}$/.test(ifu)) throw new AppError(409, 'FISCAL_BUYER_IFU_FORMAT_INVALID');
      const prepared = await SalesV1DurablePreparation.create({ orgId, userId: intent.requestedBy, invoiceId: invoice.id,
        issuanceCommandId: intent.commandId, clientRequestId: intent.commandId, environment: 'TEST', ...(after?.version ? { paymentSnapshotVersion: after.version } : {}), preparation: {
          connectionId: policy.connectionId, documentType: 'FV', tradeClassification: 'DOMESTIC', aib: 'NONE',
          classificationEvidence: invoice.treatmentReviewReference,
          buyerIdentity: ifu ? { kind: 'BJ_IFU', ifu } : { kind: 'NO_IFU' },
          operator,
          lines: produced.evidence.classifications.map(c => ({ sourceLineId: c.sourceLineId, taxGroup: c.declaredGroup,
            classificationEvidence: `${c.ruleReference}:${c.ruleVersion}:${c.ruleDigest}` })), paymentDeclaration,
        } });
      status = 'PREPARED'; diagnostic = prepared.preparationSnapshot?.readiness.localInputsComplete === false ? 'LOCAL_FISCAL_INPUTS_INCOMPLETE' : 'PROVIDER_EXECUTION_DISABLED';
      dispatchFiscalization = prepared.preparationSnapshot?.readiness.localInputsComplete === true;
      }
    } catch (error) { diagnostic = error instanceof AppError ? error.messageCode : 'PREPARATION_TEMPORARILY_UNAVAILABLE'; }
    if (dispatchFiscalization && process.env.SALES_FISCAL_AUTO_EXECUTION_ENABLED === '1' &&
      process.env.FISCAL_TEST_EXECUTOR_FUNCTION_NAME) {
      try {
        await fiscalExecutorClient.send(new InvokeCommand({
          FunctionName: process.env.FISCAL_TEST_EXECUTOR_FUNCTION_NAME,
          InvocationType: 'Event',
          Payload: Buffer.from(JSON.stringify({ type: 'SALES_FISCAL_EXECUTE_V1', orgId,
            userId: intent.requestedBy, invoiceId: invoice.id, commandId: intent.commandId })),
        }));
        diagnostic = 'FISCAL_EXECUTION_QUEUED';
      } catch {
        // Issuance/payment is already committed. The immutable issuance intent
        // remains the retry authority; never convert dispatch failure into a
        // commercial-operation failure.
        diagnostic = 'FISCAL_EXECUTION_DISPATCH_FAILED';
      }
    }
    try {
      await FiscalRepository.recordSalesRecovery(orgId, invoice.id, intent.commandId, status, diagnostic);
    } catch { /* The immutable issuance intent remains the recovery authority after storage failure. */ }
  }
}
