import { SalesFiscalStatusSchema, type SalesInvoice } from '@liass-ohada/shared/sales';
import { FiscalRepository } from '../../fiscal-compliance/core/fiscal-repository';
import { SalesFiscalExecutionService } from '../../fiscal-compliance/core/sales-fiscal-execution';
/** Read DTO only, never persisted into immutable Sales source. Route supplies SALES_READ authorization. */
export async function salesFiscalStatus(orgId: string, invoice: SalesInvoice) {
  if (invoice.status !== 'ISSUED') return undefined;
  try {
    const attempt = await SalesFiscalExecutionService.readStatus(orgId, invoice.id);
    if (attempt.providerStatus !== 'NOT_STARTED')
      return SalesFiscalStatusSchema.parse(attempt);
  } catch { /* Fall through to immutable preparation readiness below. */ }
  const intent = invoice.fiscalPreparationIntent;
  if (!intent?.automatic) return undefined;
  try {
    const certification = await FiscalRepository.getSalesV1Certification(orgId, invoice.id);
    if (certification) {
      const inputs = certification.preparationSnapshot.fiscal;
      const diagnostics: Array<'BUYER_REQUIRED' | 'OPERATOR_REQUIRED' | 'PROVIDER_DISABLED' | 'SETTINGS_REQUIRED'> = [];
      if (!inputs.buyerIdentity) diagnostics.push('BUYER_REQUIRED');
      if (!inputs.operator) diagnostics.push('OPERATOR_REQUIRED');
      if (certification.preparationSnapshot.readiness.issues.some(issue => ['FISCAL_PROFILE_MISSING', 'SELLER_IFU_MISSING', 'SELLER_LEGAL_IDENTITY_INCOMPLETE', 'CONNECTION_MISSING', 'CREDENTIAL_REFERENCE_MISSING', 'CONNECTION_NIM_MISSING'].includes(issue.code))) diagnostics.push('SETTINGS_REQUIRED');
      const activationAvailable = process.env.SALES_FISCAL_TEST_AVAILABLE === '1' &&
        !!process.env.SALES_FISCAL_TEST_ORG_ID && process.env.SALES_FISCAL_TEST_ORG_ID === orgId &&
        !!process.env.SALES_FISCAL_A05_APPROVAL_REFERENCE && !!process.env.SALES_FISCAL_B01_ACCEPTANCE_REFERENCE;
      if (!activationAvailable) diagnostics.push('PROVIDER_DISABLED');
      return SalesFiscalStatusSchema.parse({ status: certification.preparationSnapshot.readiness.localInputsComplete ? 'PREPARED' : 'BLOCKED', diagnostics, environment: 'TEST', activationAvailable });
    }
    const recovery = await FiscalRepository.salesRecoveryStatus(orgId, invoice.id, intent.commandId);
    const code = recovery?.diagnostic;
    const diagnostic = code === 'FISCAL_BUYER_REQUIRED' ? 'BUYER_REQUIRED' : code === 'FISCAL_OPERATOR_REQUIRED' ? 'OPERATOR_REQUIRED' : code === 'FISCAL_PAYMENT_DECLARATION_INCOMPLETE' ? 'PAYMENT_REQUIRED'
      : code === 'FISCAL_TEST_POLICY_REQUIRED' ? 'SETTINGS_REQUIRED'
      : code === 'PREPARATION_TEMPORARILY_UNAVAILABLE' || !code ? 'RETRY_REQUIRED' : 'EVIDENCE_INVALID';
    return SalesFiscalStatusSchema.parse({ status: diagnostic === 'RETRY_REQUIRED' ? 'PENDING' : 'BLOCKED', diagnostics: [diagnostic], environment: 'TEST' });
  } catch {
    return SalesFiscalStatusSchema.parse({ status: 'BLOCKED', diagnostics: ['EVIDENCE_INVALID'], environment: 'TEST' });
  }
}
