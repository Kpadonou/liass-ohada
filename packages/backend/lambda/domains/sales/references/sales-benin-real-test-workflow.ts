import { z } from "zod";
import { beninRealTestConfigurationSchema, beninRealTestWorkflow } from "../../fiscal-compliance/core/benin-real-test-workflow";
import { salesBeninSyntheticPreparation } from "../../fiscal-compliance/core/sales-benin-synthetic-preparation";
import type { SyntheticFiscalOrchestrator } from "../../fiscal-compliance/core/synthetic-fiscal-orchestrator";

/** Sales-owned composition point. The shared Fiscal Compliance workflow owns every provider effect. */
export const salesRealTestConfigurationSchema = beninRealTestConfigurationSchema.extend({
  invoiceId: z.string().uuid(),
  fiscalBinding: beninRealTestConfigurationSchema.shape.fiscalBinding.unwrap(),
}).strict();

export type SalesRealTestConfiguration = z.infer<typeof salesRealTestConfigurationSchema>;

export function salesBeninRealTestWorkflow(
  input: SalesRealTestConfiguration,
  authorize: ConstructorParameters<typeof SyntheticFiscalOrchestrator>[2],
) {
  const config = salesRealTestConfigurationSchema.parse(input);
  // Sales has no approved real eligibility/IFU authority or real V1 evidence reader.
  // Deliberately independent of the Restaurants TEST deployment switch.
  const salesProviderMutationApproved = false;
  if (!salesProviderMutationApproved) throw new Error("SALES_REAL_TEST_EXECUTION_DISABLED");
  return beninRealTestWorkflow(config, authorize, salesBeninSyntheticPreparation({
    invoiceId: config.invoiceId, sellerIfu: config.ifu, operatorUserId: config.operatorUserId,
  }));
}
