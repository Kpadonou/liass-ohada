import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { prepareLifecycle, TARGET, verifyContainedLifecycle, verifyStreamFence } from "./dev-reconciliation-lifecycle-release.mjs";

describe("contained reconciliation DEV release", () => {
  test("adds only the seven-day reconciliation lifecycle rule", () => {
    const current = { Rules: [{ ID: "OtherDiagnostics", Status: "Enabled", Expiration: { Days: 30 } }] };
    const candidate = prepareLifecycle(current);
    assert.deepEqual(verifyContainedLifecycle(current, candidate), { preservedRules: 1, addedRules: 1, expirationDays: 7 });
    assert.deepEqual(candidate.Rules[0], current.Rules[0]);
    assert.deepEqual(candidate.Rules[1], { Filter: { Prefix: "reconciliation/v1/" }, Status: "Enabled", Expiration: { Days: 7 } });
  });

  test("rejects an existing reconciliation rule and unrelated lifecycle edits", () => {
    assert.throws(() => prepareLifecycle({ Rules: [{ Prefix: "reconciliation/v1/", Status: "Enabled" }] }), /already exists/);
    assert.throws(() => verifyContainedLifecycle(
      { Rules: [{ ID: "Existing", Status: "Enabled" }] },
      { Rules: [{ ID: "Changed", Status: "Enabled" }, { Filter: { Prefix: "reconciliation/v1/" }, Status: "Enabled", Expiration: { Days: 7 } }] },
    ), /byte-for-byte/);
  });

  test("requires the exact disabled fiscal mapping before execution", () => {
    const mapping = { UUID: TARGET.mappingUuid, FunctionArn: `arn:aws:lambda:eu-west-3:570197775998:function:${TARGET.functionName}`,
      EventSourceArn: TARGET.eventSourceArn, State: "Disabled" };
    assert.doesNotThrow(() => verifyStreamFence(mapping));
    assert.throws(() => verifyStreamFence({ ...mapping, State: "Enabled" }), /must be Disabled/);
  });
});
