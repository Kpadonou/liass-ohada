import { z } from "zod";
import { SyntheticFiscalOrchestrator } from "../fiscal-compliance/core/synthetic-fiscal-orchestrator";
import { ConfirmationCapture } from "../fiscal-compliance/persistence/confirmation-capture";
import { ReconciliationEvidenceCapture } from "../fiscal-compliance/persistence/reconciliation-evidence-capture";
import { FiscalHttpTransport, nodeFetchFiscalHttpTransport } from "../fiscal-compliance/providers/http-transport";
import { beninRealTestConfigurationSchema, beninRealTestWorkflow } from "../fiscal-compliance/core/benin-real-test-workflow";
import { restaurantBeninPreparation } from "./benin-fiscal-request-mapper";

/** Restaurant-owned source selection and mapping; shared Fiscal Compliance owns execution. */
export const realTestConfigurationSchema = beninRealTestConfigurationSchema.extend({
  invoiceId: z.string().uuid(),
  outletId: z.string().uuid(), sessionId: z.string().uuid(),
  creditNoteId: z.string().uuid().optional(),
  classifications: z.unknown(), mapping: z.unknown(),
}).strict();
export type RealTestConfiguration = z.infer<typeof realTestConfigurationSchema>;
export function restaurantBeninRealTestWorkflow(
  config: RealTestConfiguration,
  authorize: ConstructorParameters<typeof SyntheticFiscalOrchestrator>[2],
  capture = new ConfirmationCapture(process.env.FISCAL_DIAGNOSTIC_BUCKET ?? ""),
  transport: FiscalHttpTransport = nodeFetchFiscalHttpTransport,
  evidenceCapture = new ReconciliationEvidenceCapture(process.env.FISCAL_DIAGNOSTIC_BUCKET ?? ""),
) {
  const prepare = restaurantBeninPreparation(config.outletId, config.sessionId,
    config.classifications, config.mapping, undefined,
    config.creditNoteId ? config.invoiceId : undefined);
  return beninRealTestWorkflow(config, authorize, prepare, capture, transport, evidenceCapture);
}
