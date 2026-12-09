import { realFiscalTestEnabled } from "./test-execution";

/** Sales TEST mutation requires its own tenant-scoped release switch and recorded
 * A05/B01 decisions in addition to the shared Fiscal Compliance TEST gate. */
export function salesFiscalTestExecutionEnabled(orgId: string) {
  const reference = (value: string | undefined) => !!value?.trim() &&
    value.length <= 200 && !/[\r\n\u0000]/.test(value);
  return realFiscalTestEnabled() &&
    process.env.SALES_FISCAL_TEST_ENABLED === "1" &&
    process.env.SALES_FISCAL_TEST_ORG_ID === orgId &&
    reference(process.env.SALES_FISCAL_A05_APPROVAL_REFERENCE) &&
    reference(process.env.SALES_FISCAL_B01_ACCEPTANCE_REFERENCE) &&
    reference(process.env.SALES_FISCAL_D09_APPROVAL_REFERENCE) &&
    reference(process.env.SALES_FISCAL_A15_APPROVAL_REFERENCE) &&
    reference(process.env.SALES_FISCAL_D15_APPROVAL_REFERENCE) &&
    ["dev", "test"].includes(process.env.STAGE ?? "");
}
