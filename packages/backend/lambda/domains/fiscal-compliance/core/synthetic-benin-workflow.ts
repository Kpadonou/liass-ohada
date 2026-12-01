import { SyntheticFiscalOrchestrator } from "./synthetic-fiscal-orchestrator";
import { FiscalAttemptStore } from "../persistence/fiscal-attempt-store";
import { BeninEMecefTestAdapter } from "../providers/benin-emecef/benin-emecef-test-adapter";
import { DurableBeninBinding } from "../providers/benin-emecef/durable-benin-binding";

/** Shared TEST-only composition. Each product supplies its trusted preparation and authorization. */
export function syntheticBeninWorkflow(input: {
  adapter: BeninEMecefTestAdapter;
  credential: () => string;
  authorize: ConstructorParameters<typeof SyntheticFiscalOrchestrator>[2];
  prepare: ConstructorParameters<typeof SyntheticFiscalOrchestrator>[3];
}) {
  if (process.env.NODE_ENV !== "test") throw new Error("FISCAL_WORKFLOW_DISABLED");
  return new SyntheticFiscalOrchestrator(
    new FiscalAttemptStore(),
    new DurableBeninBinding(input.adapter, input.credential),
    input.authorize,
    input.prepare,
  );
}
