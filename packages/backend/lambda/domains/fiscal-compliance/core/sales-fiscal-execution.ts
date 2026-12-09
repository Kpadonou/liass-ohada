import { SalesInvoiceService } from "@/lambda/domains/sales/invoices/sales-invoice-service";
import { SalesFiscalAuthorizationService } from "@/lambda/domains/sales/authority/sales-fiscal-authorization";
import { OrganizationFiscalRepository } from "@/lambda/shared/repositories/organization-fiscal-repository";
import { OrganizationLegalIdentityService } from "@/lambda/shared/services/organization-legal-identity-service";
import { SalesV1RealEvidenceReader } from "./sales-v1-real-evidence-reader";
import { salesBeninPreparation } from "./sales-benin-synthetic-preparation";
import { salesFiscalTestExecutionEnabled } from "./sales-test-activation";
import { salesBeninRealTestWorkflow } from "@/lambda/domains/sales/references/sales-benin-real-test-workflow";
import { FiscalAttemptStore } from "../persistence/fiscal-attempt-store";
import type { FiscalAttemptState, FiscalObligationIdentity } from "./fiscal-attempt-state";
import { AppError } from "@/lambda/shared/app-error";

const activationDenied = () => new AppError(403, "SALES_FISCAL_TEST_EXECUTION_DISABLED");

function status(state?: FiscalAttemptState) {
  const providerStatus = state?.status ?? "NOT_STARTED";
  const diagnostics = state?.status === "UNKNOWN_OUTCOME" ? ["RECOVERY_REQUIRED"] as const
    : state?.status === "FAILED" ? ["EXECUTION_REJECTED"] as const
      : state?.detailMismatchFields?.length ? ["RECONCILIATION_MISMATCH"] as const : [] as const;
  return {
    environment: "TEST" as const,
    status: state?.status === "CONFIRMED" && state.securityEvidenceOrigin === "DGI_TEST" ? "CONFIRMED" as const
      : diagnostics.length ? "BLOCKED" as const : state ? "PREPARED" as const : "PENDING" as const,
    diagnostics: [...diagnostics],
    providerStatus,
    evidenceOrigin: state?.securityEvidenceOrigin === "DGI_TEST" ? "DGI_TEST" as const : null,
    total: state?.providerTotal ?? state?.expectedTotal ?? null,
    mismatchFields: state?.detailMismatchFields ?? [],
    uncertainOperation: state?.uncertainOperation ?? null,
    recoveryCommandId: state?.status === "UNKNOWN_OUTCOME" ? state.activeCommandId ?? null : null,
    ...(state?.status === "CONFIRMED" && state.securityEvidenceOrigin === "DGI_TEST" && state.security
      ? { receipt: state.security } : {}),
  };
}

/** Fiscal Compliance owns the one shared TEST attempt, provider and state machine.
 * Sales contributes only its authenticated actor and immutable invoice reference.
 */
export class SalesFiscalExecutionService {
  static async execute(input: { orgId: string; userId: string; invoiceId: string; commandId: string }) {
    if (!salesFiscalTestExecutionEnabled(input.orgId) ||
      process.env.SALES_FISCAL_V1_REAL_READ_ENABLED !== "1") throw activationDenied();
    await SalesFiscalAuthorizationService.authorize(input.orgId, input.userId, true);
    const invoice = await SalesInvoiceService.get(input.orgId, input.invoiceId);
    if (invoice.status !== "ISSUED" || !invoice.fiscalPreparationIntent?.automatic ||
      invoice.fiscalPreparationIntent.requestedBy !== input.userId)
      throw new AppError(409, "SALES_FISCAL_SOURCE_UNAVAILABLE");
    const policy = await OrganizationFiscalRepository.resolveIssuancePolicy(input.orgId, input.userId);
    if (!policy || policy.binding.environment !== "TEST")
      throw new AppError(409, "SALES_FISCAL_TEST_POLICY_REQUIRED");
    const identityAuthority = await OrganizationLegalIdentityService.readFiscalTaxpayerAuthority(input.orgId);
    if (!identityAuthority.ifu) throw new AppError(409, "SALES_FISCAL_SELLER_IFU_REQUIRED");
    const source = await SalesV1RealEvidenceReader.read({ orgId: input.orgId, userId: input.userId,
      invoiceId: invoice.id, sellerIfu: identityAuthority.ifu, fiscalBinding: policy.binding });
    const principal = { orgId: input.orgId, actorId: input.userId };
    const identity: FiscalObligationIdentity = { orgId: input.orgId, environment: "TEST",
      sourceDomain: "sales", sourceDocumentType: "INVOICE", sourceDocumentId: invoice.id,
      jurisdiction: "BJ", obligation: "NORMALIZE" };
    const prepare = salesBeninPreparation({ invoiceId: invoice.id, sellerIfu: identityAuthority.ifu,
      operatorUserId: input.userId }, async () => source.certification);
    const prepared = await prepare(principal, identity);
    const groups = prepared.fiscalGroupTotals ?? {};
    const expectedFiscalTotals = {
      ta: 0, tb: 18, tc: 0, td: 18,
      taa: groups.A?.gross ?? 0, tab: groups.B?.gross ?? 0,
      tac: 0, tad: 0, tae: 0, taf: 0,
      hab: groups.B?.net ?? 0, had: 0,
      vab: groups.B?.tax ?? 0, vad: 0,
      aib: 0, ts: 0, total: prepared.total,
    };
    const credential = await OrganizationFiscalRepository.readAuthorizedExecutionCredential(
      input.orgId, process.env.STAGE as "dev" | "test", policy.binding.connectionId);
    const workflow = salesBeninRealTestWorkflow({ orgId: input.orgId, operatorUserId: input.userId,
      invoiceId: invoice.id, token: credential.token, ifu: identityAuthority.ifu,
      nim: credential.connection.data.nim!, sourceDigest: prepared.sourceDigest,
      expectedFiscalTotals, fiscalBinding: policy.binding }, async (actor, scope) => {
      if (actor.orgId !== input.orgId || actor.actorId !== input.userId ||
        scope.sourceDomain !== "sales" || scope.sourceDocumentId !== invoice.id)
        throw new AppError(403, "DOMAIN_PERMISSION_REQUIRED");
      await SalesFiscalAuthorizationService.authorize(input.orgId, input.userId, true);
    });
    const store = new FiscalAttemptStore();
    const existing = await store.read(identity);
    if (existing) {
      if (existing.sourceDigest !== prepared.sourceDigest || existing.requestDigest !== prepared.requestDigest ||
        existing.execution !== "REAL_TEST") throw new AppError(409, "FISCAL_SOURCE_MISMATCH");
      if (existing.status.endsWith("_IN_FLIGHT")) {
        throw new AppError(409, "FISCAL_RECOVERY_CONFIRMATION_REQUIRED");
      }
      if (existing.status !== "CREATED") return status(existing);
      try {
        await workflow.reconcile(principal, identity);
      } catch (error) {
        // Let the shared pre-confirm verifier persist exact mismatch fields. It
        // never sends CONFIRM when those fields differ.
        try { await workflow.confirm(principal, identity, `${input.commandId}#CONFIRM`, { confirm: true }); }
        catch { /* The attempt state is the durable outcome. */ }
        const afterMismatch = await store.read(identity);
        return status(afterMismatch);
      }
      const confirmed = await workflow.confirm(principal, identity, `${input.commandId}#CONFIRM`, { confirm: true });
      return status(confirmed.state);
    }
    const attemptId = `SALES#${invoice.id}`;
    const created = await workflow.create(principal, identity, attemptId, `${input.commandId}#CREATE`);
    if (created.state.status !== "CREATED") return status(created.state);
    try {
      await workflow.reconcile(principal, identity);
    } catch {
      try { await workflow.confirm(principal, identity, `${input.commandId}#CONFIRM`, { confirm: true }); }
      catch { /* Exact mismatch or unknown provider outcome is retained by Fiscal Compliance. */ }
      return status(await store.read(identity));
    }
    const confirmed = await workflow.confirm(principal, identity, `${input.commandId}#CONFIRM`, { confirm: true });
    return status(confirmed.state);
  }

  static async recover(input: { orgId: string; userId: string; invoiceId: string; commandId: string; executionStopped: true }) {
    if (!salesFiscalTestExecutionEnabled(input.orgId) ||
      process.env.SALES_FISCAL_V1_REAL_READ_ENABLED !== "1") throw activationDenied();
    await SalesFiscalAuthorizationService.authorize(input.orgId, input.userId, true);
    const invoice = await SalesInvoiceService.get(input.orgId, input.invoiceId);
    if (invoice.status !== "ISSUED") throw new AppError(409, "SALES_FISCAL_SOURCE_UNAVAILABLE");
    const state = await new FiscalAttemptStore().read({ orgId: input.orgId, environment: "TEST",
      sourceDomain: "sales", sourceDocumentType: "INVOICE", sourceDocumentId: input.invoiceId,
      jurisdiction: "BJ", obligation: "NORMALIZE" });
    if (!state || !["UNKNOWN_OUTCOME", "CREATE_IN_FLIGHT", "CONFIRM_IN_FLIGHT"].includes(state.status) ||
      state.activeCommandId !== input.commandId || state.execution !== "REAL_TEST")
      throw new AppError(409, "FISCAL_COMMAND_CONFLICT");
    if (state.status === "UNKNOWN_OUTCOME") return status(state);
    const recovered = await new FiscalAttemptStore().recover(state.identity, state.version);
    return status(recovered.state);
  }

  static async readStatus(orgId: string, invoiceId: string) {
    const identity: FiscalObligationIdentity = { orgId, environment: "TEST", sourceDomain: "sales",
      sourceDocumentType: "INVOICE", sourceDocumentId: invoiceId, jurisdiction: "BJ", obligation: "NORMALIZE" };
    const state = await new FiscalAttemptStore().readForStatus(identity);
    return { ...status(state), activationAvailable: salesFiscalTestExecutionEnabled(orgId) &&
      process.env.SALES_FISCAL_TEST_AVAILABLE === "1" &&
      process.env.SALES_FISCAL_TEST_ORG_ID === orgId };
  }
}
