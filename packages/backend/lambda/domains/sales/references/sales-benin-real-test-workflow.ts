import { z } from "zod";
import { beninRealTestConfigurationSchema, beninRealTestWorkflow } from "../../fiscal-compliance/core/benin-real-test-workflow";
import { salesBeninPreparation } from "../../fiscal-compliance/core/sales-benin-synthetic-preparation";
import { SalesV1RealEvidenceReader } from "../../fiscal-compliance/core/sales-v1-real-evidence-reader";
import type { SyntheticFiscalOrchestrator } from "../../fiscal-compliance/core/synthetic-fiscal-orchestrator";

/** Sales-owned composition point. The shared Fiscal Compliance workflow owns every provider effect. */
export const salesRealTestConfigurationSchema = beninRealTestConfigurationSchema.extend({
  invoiceId: z.string().min(1).max(200),
  fiscalBinding: beninRealTestConfigurationSchema.shape.fiscalBinding.unwrap(),
}).strict();

export type SalesRealTestConfiguration = z.infer<typeof salesRealTestConfigurationSchema>;

export function salesBeninRealTestWorkflow(
  input: SalesRealTestConfiguration,
  authorize: ConstructorParameters<typeof SyntheticFiscalOrchestrator>[2],
) {
  const config = salesRealTestConfigurationSchema.parse(input);
  // A05 and Sales fiscal applicability remain unapproved. This gate is independent
  // of the Restaurants TEST deployment switch and cannot be set by configuration.
  const salesProviderMutationApproved = false;
  if (!salesProviderMutationApproved) throw new Error("SALES_REAL_TEST_EXECUTION_DISABLED");
  return beninRealTestWorkflow(config, authorize, salesBeninPreparation({
    invoiceId: config.invoiceId, sellerIfu: config.ifu, operatorUserId: config.operatorUserId,
  }, async (orgId, userId, invoiceId) => {
    if (orgId !== config.orgId) throw new Error("SALES_REAL_TENANT_MISMATCH");
    const result = await SalesV1RealEvidenceReader.read({ orgId, userId, invoiceId,
      sellerIfu: config.ifu, fiscalBinding: config.fiscalBinding });
    return result.certification;
  }));
}
