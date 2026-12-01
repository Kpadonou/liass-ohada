import { SyntheticFiscalOrchestrator } from "../fiscal-compliance/core/synthetic-fiscal-orchestrator";
import { syntheticBeninWorkflow } from "../fiscal-compliance/core/synthetic-benin-workflow";
import { BeninEMecefTestAdapter } from "../fiscal-compliance/providers/benin-emecef/benin-emecef-test-adapter";
import { restaurantBeninPreparation } from "./benin-fiscal-request-mapper";

/** Local synthetic composition only. Authorization remains an explicit trusted
 * application dependency; no HTTP handler, credential storage or auto-dispatch.
 */
export function restaurantBeninSyntheticWorkflow(input: {
  outletId: string;
  sessionId: string;
  originalInvoiceId?: string;
  classifications: unknown;
  mapping: unknown;
  adapter: BeninEMecefTestAdapter;
  credential: () => string;
  authorize: ConstructorParameters<typeof SyntheticFiscalOrchestrator>[2];
}) {
  return syntheticBeninWorkflow({
    adapter: input.adapter,
    credential: input.credential,
    authorize: input.authorize,
    prepare: restaurantBeninPreparation(
      input.outletId,
      input.sessionId,
      input.classifications,
      input.mapping,
      undefined,
      input.originalInvoiceId,
    ),
  });
}
