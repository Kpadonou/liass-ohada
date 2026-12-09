/**
 * Reviewed Sales evidence bundles are pinned here by SHA-256 only after the
 * underlying signed approval artifacts have been independently verified.
 * Keep empty until A05/XOF, B01 and all platform approval evidence exists.
 * CDK context values and human-readable references are never sufficient.
 */
export const APPROVED_SALES_FISCAL_EVIDENCE_BUNDLE_SHA256: readonly string[] = [];

export function isApprovedSalesFiscalEvidenceBundle(value: string | undefined): value is string {
  return !!value && /^[a-f0-9]{64}$/.test(value) &&
    APPROVED_SALES_FISCAL_EVIDENCE_BUNDLE_SHA256.includes(value);
}
