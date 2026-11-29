#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const TARGET = Object.freeze({
  account: "570197775998",
  region: "eu-west-3",
  bucket: "liass-ohada-dev-fiscal-test-diagnostics-570197775998-eu-west-3",
  mappingUuid: "a0061568-5e7e-4a5c-b3e7-b470172701d1",
  functionName: "liass-ohada-dev-fiscal-compliance-real-test",
  eventSourceArn: "arn:aws:dynamodb:eu-west-3:570197775998:table/liass-ohada-dev-restaurants-table/stream/2026-11-18T13:03:35.908",
});
export const RECONCILIATION_RULE = Object.freeze({
  Filter: { Prefix: "reconciliation/v1/" },
  Status: "Enabled",
  Expiration: { Days: 7 },
});

const stable = value => {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (!value || typeof value !== "object") return JSON.stringify(value);
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
};
const comparableLifecycle = lifecycle => ({ Rules: lifecycle.Rules.map(rule => {
  const copy = structuredClone(rule);
  if (copy.Filter?.Prefix === RECONCILIATION_RULE.Filter.Prefix) delete copy.ID;
  return copy;
}) });
const sameLifecycle = (left, right) => stable(comparableLifecycle(left)) === stable(comparableLifecycle(right));
const writeJson = (file, value) => writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);

export function prepareLifecycle(current) {
  const rules = current?.Rules;
  assert.ok(Array.isArray(rules) && rules.length > 0, "Live lifecycle rules are unavailable");
  const reconciliationPrefix = RECONCILIATION_RULE.Filter.Prefix;
  assert.ok(!rules.some(rule => rule.Prefix === reconciliationPrefix || rule.Filter?.Prefix === reconciliationPrefix),
    "A reconciliation lifecycle rule already exists; investigate instead of replacing it");
  return { Rules: [...structuredClone(rules), structuredClone(RECONCILIATION_RULE)] };
}

export function verifyContainedLifecycle(current, candidate) {
  assert.equal(candidate.Rules.length, current.Rules.length + 1, "Exactly one lifecycle rule may be added");
  assert.deepEqual(candidate.Rules.slice(0, current.Rules.length), current.Rules,
    "Existing lifecycle rules must remain byte-for-byte equivalent");
  assert.deepEqual(candidate.Rules.at(-1), RECONCILIATION_RULE, "Unexpected reconciliation lifecycle rule");
  return { preservedRules: current.Rules.length, addedRules: 1, expirationDays: 7 };
}

export function verifyStreamFence(mapping, requiredState = "Disabled") {
  assert.equal(mapping.UUID, TARGET.mappingUuid, "Unexpected fiscal event-source mapping");
  assert.equal(mapping.FunctionArn?.split(":").at(-1), TARGET.functionName, "Mapping targets another function");
  assert.equal(mapping.EventSourceArn, TARGET.eventSourceArn, "Mapping targets another event source");
  assert.equal(mapping.State, requiredState, `Fiscal stream must be ${requiredState}`);
}

const aws = (profile, args) => JSON.parse(execFileSync("aws", [...args, "--profile", profile, "--region", TARGET.region, "--output", "json"], { encoding: "utf8" }));
const parse = argv => {
  const result = { mode: "plan", profile: "rem" };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--release-dir") result.releaseDir = resolve(argv[++i]);
    else if (argv[i] === "--profile") result.profile = argv[++i];
    else if (argv[i] === "--execute") result.mode = "execute";
    else if (argv[i] === "--rollback") result.mode = "rollback";
    else if (argv[i] === "--approval-id") result.approvalId = argv[++i];
    else throw new Error(`Unsupported argument: ${argv[i]}`);
  }
  assert.ok(result.releaseDir, "--release-dir is required");
  if (result.mode !== "plan") {
    assert.ok(result.approvalId, "Execution requires --approval-id");
    assert.equal(process.env.LIASS_RECONCILIATION_LIFECYCLE_EXECUTION, "AUTHORIZED",
      "Execution requires LIASS_RECONCILIATION_LIFECYCLE_EXECUTION=AUTHORIZED");
  }
  return result;
};

function main(argv = process.argv.slice(2)) {
  const options = parse(argv);
  mkdirSync(options.releaseDir, { recursive: true });
  const identity = aws(options.profile, ["sts", "get-caller-identity"]);
  assert.equal(identity.Account, TARGET.account, "Connected AWS account is not DEV");
  const mapping = aws(options.profile, ["lambda", "get-event-source-mapping", "--uuid", TARGET.mappingUuid]);
  if (options.mode === "plan") {
    verifyStreamFence(mapping, "Enabled");
    const current = aws(options.profile, ["s3api", "get-bucket-lifecycle-configuration", "--bucket", TARGET.bucket]);
    delete current.RequestCharged;
    const candidate = prepareLifecycle(current);
    const scope = verifyContainedLifecycle(current, candidate);
    writeJson(join(options.releaseDir, "lifecycle-before.json"), current);
    writeJson(join(options.releaseDir, "lifecycle-candidate.json"), candidate);
    writeJson(join(options.releaseDir, "lifecycle-plan.json"), {
      schemaVersion: 1, mode: "PREPARE_ONLY", deploymentExecuted: false, target: TARGET,
      sourceCommit: "3a737e81e144309c88a9b04f4009f8b42f2714e0", streamStateAtPlan: mapping.State, scope,
      executionFence: { requiredState: "Disabled", restoreState: "Enabled" },
    });
    console.log(JSON.stringify({ mode: "PLAN", scope, releaseDir: options.releaseDir }, null, 2));
    return;
  }
  verifyStreamFence(mapping);
  const plan = JSON.parse(readFileSync(join(options.releaseDir, "lifecycle-plan.json"), "utf8"));
  assert.equal(plan.sourceCommit, "3a737e81e144309c88a9b04f4009f8b42f2714e0", "Lifecycle plan is for another commit");
  const before = JSON.parse(readFileSync(join(options.releaseDir, "lifecycle-before.json"), "utf8"));
  const candidate = JSON.parse(readFileSync(join(options.releaseDir, "lifecycle-candidate.json"), "utf8"));
  verifyContainedLifecycle(before, candidate);
  const live = aws(options.profile, ["s3api", "get-bucket-lifecycle-configuration", "--bucket", TARGET.bucket]);
  delete live.RequestCharged;
  const expected = options.mode === "execute" ? before : candidate;
  assert.ok(sameLifecycle(live, expected), "Live lifecycle drift blocks the requested operation");
  const body = options.mode === "execute" ? candidate : before;
  execFileSync("aws", ["s3api", "put-bucket-lifecycle-configuration", "--bucket", TARGET.bucket,
    "--lifecycle-configuration", `file://${join(options.releaseDir, options.mode === "execute" ? "lifecycle-candidate.json" : "lifecycle-before.json")}`,
    "--profile", options.profile, "--region", TARGET.region], { stdio: "inherit" });
  const after = aws(options.profile, ["s3api", "get-bucket-lifecycle-configuration", "--bucket", TARGET.bucket]);
  delete after.RequestCharged;
  assert.ok(sameLifecycle(after, body), "Lifecycle post-update verification failed");
  writeJson(join(options.releaseDir, `lifecycle-${options.mode}-evidence.json`), {
    schemaVersion: 1, mode: options.mode.toUpperCase(), approvalId: options.approvalId,
    completedAt: new Date().toISOString(), mappingState: mapping.State, lifecycle: after,
  });
  console.log(JSON.stringify({ mode: options.mode.toUpperCase(), status: "PASS" }, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
