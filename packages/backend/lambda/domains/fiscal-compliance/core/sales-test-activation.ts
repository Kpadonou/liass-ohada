import { realFiscalTestEnabled } from "./test-execution";
import { isApprovedSalesFiscalEvidenceBundle } from "./sales-fiscal-approval";

/** Sales TEST mutation requires its own tenant-scoped release switch and recorded
 * A05/B01 decisions in addition to the shared Fiscal Compliance TEST gate. */
export function salesFiscalTestExecutionEnabled(orgId: string) {
  return realFiscalTestEnabled() &&
    process.env.SALES_FISCAL_TEST_ENABLED === "1" &&
    process.env.SALES_FISCAL_TEST_ORG_ID === orgId &&
    isApprovedSalesFiscalEvidenceBundle(process.env.SALES_FISCAL_APPROVAL_BUNDLE_SHA256) &&
    ["dev", "test"].includes(process.env.STAGE ?? "");
}
