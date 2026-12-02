import { SyntheticFiscalOrchestrator, type MockFiscalProvider } from "../../fiscal-compliance/core/synthetic-fiscal-orchestrator";
import { FiscalAttemptStore } from "../../fiscal-compliance/persistence/fiscal-attempt-store";
import { salesBeninSyntheticPreparation } from "../../fiscal-compliance/core/sales-benin-synthetic-preparation";

/** Offline composition only. No DGI adapter, handler, route or real execution grant. */
export function salesBeninSyntheticWorkflow(input: {
  invoiceId: string;
  sellerIfu: string;
  operatorUserId: string;
  provider: MockFiscalProvider;
  authorize: ConstructorParameters<typeof SyntheticFiscalOrchestrator>[2];
}) {
  if (process.env.NODE_ENV !== "test" || input.provider.kind !== "MOCK")
    throw new Error("FISCAL_WORKFLOW_DISABLED");
  return new SyntheticFiscalOrchestrator(new FiscalAttemptStore(), input.provider,
    input.authorize, salesBeninSyntheticPreparation({ invoiceId: input.invoiceId,
      sellerIfu: input.sellerIfu, operatorUserId: input.operatorUserId }));
}
