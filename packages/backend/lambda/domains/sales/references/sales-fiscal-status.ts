import { SalesFiscalStatusSchema, type SalesInvoice } from '@liass-ohada/shared/sales';
import { FiscalRepository } from '../../fiscal-compliance/core/fiscal-repository';
/** Read DTO only, never persisted into immutable Sales source. Route supplies SALES_READ authorization. */
export async function salesFiscalStatus(orgId: string, invoice: SalesInvoice) {
  const intent = invoice.fiscalPreparationIntent;
  if (invoice.status !== 'ISSUED' || !intent?.automatic) return undefined;
  try {
    const certification = await FiscalRepository.getSalesV1Certification(orgId, invoice.id);
    if (certification) {
      const inputs = certification.preparationSnapshot.fiscal;
      const diagnostics: Array<'BUYER_REQUIRED' | 'OPERATOR_REQUIRED' | 'PROVIDER_DISABLED' | 'SETTINGS_REQUIRED'> = [];
      if (!inputs.buyerIdentity) diagnostics.push('BUYER_REQUIRED');
      if (!inputs.operator) diagnostics.push('OPERATOR_REQUIRED');
      if (certification.preparationSnapshot.readiness.issues.some(issue => ['FISCAL_PROFILE_MISSING', 'SELLER_IFU_MISSING', 'SELLER_LEGAL_IDENTITY_INCOMPLETE', 'CONNECTION_MISSING', 'CREDENTIAL_REFERENCE_MISSING', 'CONNECTION_NIM_MISSING'].includes(issue.code))) diagnostics.push('SETTINGS_REQUIRED');
      diagnostics.push('PROVIDER_DISABLED');
      return SalesFiscalStatusSchema.parse({ status: certification.preparationSnapshot.readiness.localInputsComplete ? 'PREPARED' : 'BLOCKED', diagnostics, environment: 'TEST' });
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
