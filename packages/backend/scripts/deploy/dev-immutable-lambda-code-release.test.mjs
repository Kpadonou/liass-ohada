import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { configurationFingerprint, CREDIT_WORKFLOW_RELEASE, CREDIT_ORIGINAL_RELEASE, DGI_STAY_TAX_LOCAL_RELEASE, DGI_SFE_SCENARIOS_RELEASE, FINAL_PUBLISHER_RELEASE, FISCAL_EXECUTOR_RELEASE, FISCAL_RECEIPT_STATUS_RELEASE, FISCAL_TAX_SPECIFIC_GET_RECONCILIATION_RELEASE, RESTAURANTS_RECEIPT_READ_RELEASE, RESTAURANTS_SPECIFIC_TAX_RELEASE, RESTAURANTS_SPECIFIC_TAX_ORDER_RELEASE, RESTAURANTS_SPECIFIC_TAX_DRAFT_RELEASE, RESTAURANTS_SPECIFIC_TAX_CLOSE_RELEASE, FISCAL_STATUS_GATE_OFF_RELEASE, FISCAL_GET_EXTENSION_RELEASE, FISCAL_ADDRESS_ATTESTATION_RELEASE, FISCAL_OPTIONAL_FIELDS_RELEASE, ORGANIZATION_PROFILE_RELEASE, RESTAURANTS_ATTESTED_FISCAL_RELEASE, UNIFIED_FISCAL_BINDING_RELEASE, makePreflight, releaseFingerprint, validateReleaseManifest } from "./dev-immutable-lambda-code-release.mjs";

const target = { account: "570197775998", region: "eu-west-3", stage: "dev" };
const entry = (name, bytes) => ({ functionName: name, logicalId: "L", artifact: `artifacts/${name}.zip`, sha256Hex: "", codeSha256: "", liveCodeSha256: "old", liveLastModified: "2026-11-11T00:00:00.000+0000" });
function fixture() {
  const directory = mkdtempSync(join(tmpdir(), "immutable-lambda-release-")); mkdirSync(join(directory, "artifacts"));
  const artifacts = Array.from({ length: 77 }, (_, index) => entry(`liass-ohada-dev-restaurants-test-${index}`, Buffer.from(`zip-${index}`)));
  for (const item of artifacts) { const bytes = Buffer.from(item.functionName.replace("liass-ohada-dev-restaurants-test-", "zip-")); const crypto = awaitableHash(bytes); item.sha256Hex = crypto.hex; item.codeSha256 = crypto.base64; writeFileSync(join(directory, item.artifact), bytes); }
  return { directory, manifest: { mode: "PREPARE_ONLY", deploymentExecuted: false, target, commit: "a4f5b225b4fce4424a85b1ea18ff96b03c97207e", artifacts } };
}
function awaitableHash(bytes) { return { hex: createHash("sha256").update(bytes).digest("hex"), base64: createHash("sha256").update(bytes).digest("base64") }; }

test("validates exact immutable DEV Restaurants artifact inventory", () => {
  const { directory, manifest } = fixture();
  assert.equal(validateReleaseManifest(manifest, directory).length, 77);
  manifest.artifacts[0].functionName = "liass-ohada-dev-accounting-post-entry";
  assert.throws(() => validateReleaseManifest(manifest, directory), /Out-of-scope/);
});
test("unified fiscal release permits only its exact publisher and executor pair", () => {
  const { directory } = fixture();
  const artifacts = UNIFIED_FISCAL_BINDING_RELEASE.functions.map((target) => {
    const bytes = Buffer.from(target.functionName), hashes = awaitableHash(bytes);
    writeFileSync(join(directory, "artifacts", `${target.functionName}.zip`), bytes);
    return { ...entry(target.functionName, bytes), logicalId: target.logicalId,
      sha256Hex: hashes.hex, codeSha256: hashes.base64 };
  });
  const manifest = { mode: "PREPARE_ONLY", deploymentExecuted: false,
    releaseProfile: UNIFIED_FISCAL_BINDING_RELEASE.profile,
    target, commit: UNIFIED_FISCAL_BINDING_RELEASE.commit, artifacts };
  assert.equal(validateReleaseManifest(manifest, directory).length, 2);
  manifest.artifacts[1].logicalId = "Wrong";
  assert.throws(() => validateReleaseManifest(manifest, directory), /Unexpected logical target/);
});

test("validates only the approved fiscal executor in its single-target release profile", () => {
  const { directory } = fixture();
  const item = entry(FISCAL_EXECUTOR_RELEASE.functionName, Buffer.from("fiscal-zip"));
  const bytes = Buffer.from("fiscal-zip"), crypto = awaitableHash(bytes);
  item.logicalId = FISCAL_EXECUTOR_RELEASE.logicalId;
  item.artifact = `artifacts/${FISCAL_EXECUTOR_RELEASE.functionName}.zip`;
  item.sha256Hex = crypto.hex; item.codeSha256 = crypto.base64;
  writeFileSync(join(directory, item.artifact), bytes);
  const manifest = { mode: "PREPARE_ONLY", deploymentExecuted: false, releaseProfile: FISCAL_EXECUTOR_RELEASE.profile,
    target, commit: FISCAL_EXECUTOR_RELEASE.commit, artifacts: [item] };
  assert.equal(validateReleaseManifest(manifest, directory).length, 1);
  manifest.artifacts[0].functionName = "liass-ohada-dev-accounting-post-entry";
  assert.throws(() => validateReleaseManifest(manifest, directory), /Out-of-scope/);
});
test("taxSpecific GET reconciliation release is pinned to one executor, commit and stream fence", () => {
  const { directory } = fixture();
  const bytes = Buffer.from("tax-specific-get-reconciliation"), hashes = awaitableHash(bytes);
  const item = { ...entry(FISCAL_TAX_SPECIFIC_GET_RECONCILIATION_RELEASE.functionName, bytes),
    logicalId: FISCAL_TAX_SPECIFIC_GET_RECONCILIATION_RELEASE.logicalId,
    sha256Hex: hashes.hex, codeSha256: hashes.base64 };
  writeFileSync(join(directory, item.artifact), bytes);
  const eventSourceFence = {
    functionName: FISCAL_TAX_SPECIFIC_GET_RECONCILIATION_RELEASE.functionName,
    uuid: "a0061568-5e7e-4a5c-b3e7-b470172701d1",
    eventSourceArn: "arn:aws:dynamodb:eu-west-3:570197775998:table/liass-ohada-dev-restaurants-table/stream/2026-11-18T13:03:35.908",
    requiredExecutionState: "Disabled", restoreState: "Enabled",
  };
  const manifest = { mode: "PREPARE_ONLY", deploymentExecuted: false,
    releaseProfile: FISCAL_TAX_SPECIFIC_GET_RECONCILIATION_RELEASE.profile, target,
    commit: FISCAL_TAX_SPECIFIC_GET_RECONCILIATION_RELEASE.commit,
    eventSourceFence, artifacts: [item] };
  assert.equal(validateReleaseManifest(manifest, directory).length, 1);
  assert.throws(() => validateReleaseManifest({ ...manifest, commit: "unreviewed" }, directory), /commit/);
  assert.throws(() => validateReleaseManifest({ ...manifest, eventSourceFence: undefined }, directory), /fence/);
  item.functionName = "liass-ohada-dev-restaurants-publish-receipt";
  assert.throws(() => validateReleaseManifest(manifest, directory), /Out-of-scope/);
});
test("receipt status release targets only the existing fiscal executor", () => {
  const { directory } = fixture();
  const bytes = Buffer.from("receipt-status-zip"), hashes = awaitableHash(bytes);
  const item = { ...entry(FISCAL_RECEIPT_STATUS_RELEASE.functionName, bytes),
    logicalId: FISCAL_RECEIPT_STATUS_RELEASE.logicalId, sha256Hex: hashes.hex, codeSha256: hashes.base64 };
  writeFileSync(join(directory, item.artifact), bytes);
  const manifest = { mode: "PREPARE_ONLY", deploymentExecuted: false,
    releaseProfile: FISCAL_RECEIPT_STATUS_RELEASE.profile, target,
    commit: FISCAL_RECEIPT_STATUS_RELEASE.commit, artifacts: [item] };
  assert.equal(validateReleaseManifest(manifest, directory).length, 1);
  manifest.artifacts[0].functionName = "liass-ohada-dev-restaurants-publish-receipt";
  assert.throws(() => validateReleaseManifest(manifest, directory), /Out-of-scope/);
});
test("attested receipt read release targets only the existing GET receipt Lambda", () => {
  const { directory } = fixture();
  const bytes = Buffer.from("attested-receipt-read"), hashes = awaitableHash(bytes);
  const item = { ...entry(RESTAURANTS_RECEIPT_READ_RELEASE.functionName, bytes),
    logicalId: RESTAURANTS_RECEIPT_READ_RELEASE.logicalId, sha256Hex: hashes.hex, codeSha256: hashes.base64 };
  writeFileSync(join(directory, item.artifact), bytes);
  const manifest = { mode: "PREPARE_ONLY", deploymentExecuted: false,
    releaseProfile: RESTAURANTS_RECEIPT_READ_RELEASE.profile, target,
    commit: RESTAURANTS_RECEIPT_READ_RELEASE.commit, artifacts: [item] };
  assert.equal(validateReleaseManifest(manifest, directory).length, 1);
  manifest.artifacts[0].functionName = "liass-ohada-dev-restaurants-publish-receipt";
  assert.throws(() => validateReleaseManifest(manifest, directory), /Out-of-scope/);
});
test("gate-off fiscal status release targets only the existing fiscal executor", () => {
  const { directory } = fixture();
  const bytes = Buffer.from("gate-off-status-read"), hashes = awaitableHash(bytes);
  const item = { ...entry(FISCAL_STATUS_GATE_OFF_RELEASE.functionName, bytes),
    logicalId: FISCAL_STATUS_GATE_OFF_RELEASE.logicalId, sha256Hex: hashes.hex, codeSha256: hashes.base64 };
  writeFileSync(join(directory, item.artifact), bytes);
  const manifest = { mode: "PREPARE_ONLY", deploymentExecuted: false,
    releaseProfile: FISCAL_STATUS_GATE_OFF_RELEASE.profile, target,
    commit: FISCAL_STATUS_GATE_OFF_RELEASE.commit, artifacts: [item] };
  assert.equal(validateReleaseManifest(manifest, directory).length, 1);
  manifest.artifacts[0].functionName = "liass-ohada-dev-restaurants-publish-receipt";
  assert.throws(() => validateReleaseManifest(manifest, directory), /Out-of-scope/);
});

test("validates the immutable FINAL publisher artifact and exact target", () => {
  const { directory } = fixture();
  const bytes = Buffer.from("publisher-zip"), hashes = awaitableHash(bytes);
  const name = FINAL_PUBLISHER_RELEASE.functionName;
  writeFileSync(join(directory, "artifacts", `${name}.zip`), bytes);
  const manifest = { mode: "PREPARE_ONLY", deploymentExecuted: false,
    releaseProfile: FINAL_PUBLISHER_RELEASE.profile, commit: FINAL_PUBLISHER_RELEASE.commit,
    target: { ...target, functionName: name, logicalId: FINAL_PUBLISHER_RELEASE.logicalId },
    artifact: { path: `artifacts/${name}.zip`, sha256Hex: hashes.hex,
      codeSha256: hashes.base64, liveCodeSha256: "old" } };
  assert.equal(validateReleaseManifest(manifest, directory).length, 1);
  manifest.artifact.sha256Hex = "wrong";
  assert.throws(() => validateReleaseManifest(manifest, directory), /Artifact SHA-256 mismatch/);
  manifest.artifact.sha256Hex = hashes.hex;
  manifest.target.functionName = "liass-ohada-dev-restaurants-capture-payment";
  assert.throws(() => validateReleaseManifest(manifest, directory), /Out-of-scope/);
});

test("validates only the exact Organization profile Lambda pair", () => {
  const { directory } = fixture();
  const artifacts = ORGANIZATION_PROFILE_RELEASE.functions.map((target) => {
    const bytes = Buffer.from(target.functionName), hashes = awaitableHash(bytes);
    writeFileSync(join(directory, "artifacts", `${target.functionName}.zip`), bytes);
    return { ...entry(target.functionName, bytes), logicalId: target.logicalId,
      sha256Hex: hashes.hex, codeSha256: hashes.base64 };
  });
  const manifest = { mode: "PREPARE_ONLY", deploymentExecuted: false,
    releaseProfile: ORGANIZATION_PROFILE_RELEASE.profile, target,
    commit: ORGANIZATION_PROFILE_RELEASE.commit, artifacts };
  assert.equal(validateReleaseManifest(manifest, directory).length, 2);
  manifest.artifacts[0].functionName = "liass-ohada-dev-identity-read-fiscal-profile";
  assert.throws(() => validateReleaseManifest(manifest, directory), /Out-of-scope/);
});

test("validates only the attested Restaurants fiscal path", () => {
  const { directory } = fixture();
  const artifacts = RESTAURANTS_ATTESTED_FISCAL_RELEASE.functions.map((target) => {
    const bytes = Buffer.from(target.functionName), hashes = awaitableHash(bytes);
    writeFileSync(join(directory, "artifacts", `${target.functionName}.zip`), bytes);
    return { ...entry(target.functionName, bytes), logicalId: target.logicalId,
      sha256Hex: hashes.hex, codeSha256: hashes.base64 };
  });
  const manifest = { mode: "PREPARE_ONLY", deploymentExecuted: false,
    releaseProfile: RESTAURANTS_ATTESTED_FISCAL_RELEASE.profile, target,
    commit: RESTAURANTS_ATTESTED_FISCAL_RELEASE.commit, artifacts };
  assert.equal(validateReleaseManifest(manifest, directory).length, 3);
  manifest.artifacts[0].functionName = "liass-ohada-dev-identity-update-organization-profile";
  assert.throws(() => validateReleaseManifest(manifest, directory), /Out-of-scope/);
});

test("validates only the fiscal GET extension Lambda pair", () => {
  const { directory } = fixture();
  const artifacts = FISCAL_GET_EXTENSION_RELEASE.functions.map((target) => {
    const bytes = Buffer.from(target.functionName), hashes = awaitableHash(bytes);
    writeFileSync(join(directory, "artifacts", `${target.functionName}.zip`), bytes);
    return { ...entry(target.functionName, bytes), logicalId: target.logicalId,
      sha256Hex: hashes.hex, codeSha256: hashes.base64 };
  });
  const manifest = { mode: "PREPARE_ONLY", deploymentExecuted: false,
    releaseProfile: FISCAL_GET_EXTENSION_RELEASE.profile, target,
    commit: FISCAL_GET_EXTENSION_RELEASE.commit, artifacts };
  assert.equal(validateReleaseManifest(manifest, directory).length, 2);
  manifest.artifacts[0].functionName = "liass-ohada-dev-accounting-post-entry";
  assert.throws(() => validateReleaseManifest(manifest, directory), /Out-of-scope/);
});
test("address compatibility release accepts only its four pinned DEV Lambdas", () => {
  const { directory } = fixture();
  const artifacts = FISCAL_ADDRESS_ATTESTATION_RELEASE.functions.map((target) => {
    const bytes = Buffer.from(target.functionName), hashes = awaitableHash(bytes);
    writeFileSync(join(directory, "artifacts", `${target.functionName}.zip`), bytes);
    return { ...entry(target.functionName, bytes), logicalId: target.logicalId,
      sha256Hex: hashes.hex, codeSha256: hashes.base64 };
  });
  const manifest = { mode: "PREPARE_ONLY", deploymentExecuted: false,
    releaseProfile: FISCAL_ADDRESS_ATTESTATION_RELEASE.profile, target,
    commit: FISCAL_ADDRESS_ATTESTATION_RELEASE.commit, artifacts };
  assert.equal(validateReleaseManifest(manifest, directory).length, 4);
  manifest.artifacts[0].functionName = "liass-ohada-dev-accounting-post-entry";
  assert.throws(() => validateReleaseManifest(manifest, directory), /Out-of-scope/);
});
test("optional DGI fields release accepts only the fiscal executor", () => {
  const { directory } = fixture();
  const bytes = Buffer.from(FISCAL_OPTIONAL_FIELDS_RELEASE.functionName);
  const hashes = awaitableHash(bytes);
  const artifact = { ...entry(FISCAL_OPTIONAL_FIELDS_RELEASE.functionName, bytes),
    logicalId: FISCAL_OPTIONAL_FIELDS_RELEASE.logicalId,
    sha256Hex: hashes.hex, codeSha256: hashes.base64 };
  writeFileSync(join(directory, artifact.artifact), bytes);
  const manifest = { mode: "PREPARE_ONLY", deploymentExecuted: false,
    releaseProfile: FISCAL_OPTIONAL_FIELDS_RELEASE.profile, target,
    commit: FISCAL_OPTIONAL_FIELDS_RELEASE.commit, artifacts: [artifact] };
  assert.equal(validateReleaseManifest(manifest, directory).length, 1);
  manifest.artifacts[0].functionName = "liass-ohada-dev-identity-verify-fiscal-connection";
  assert.throws(() => validateReleaseManifest(manifest, directory), /Out-of-scope/);
});

test("configuration fingerprint excludes code state but detects configuration drift", () => {
  const config = { FunctionName: "f", CodeSha256: "old", RevisionId: "one", Runtime: "nodejs24.x", RuntimeVersionConfig: { RuntimeVersionArn: "managed-old" }, Timeout: 15, Environment: { Variables: { A: "1" } } };
  const sameConfigNewCode = { ...config, CodeSha256: "new", RevisionId: "two", RuntimeVersionConfig: { RuntimeVersionArn: "managed-new" } };
  assert.equal(configurationFingerprint(config), configurationFingerprint(sameConfigNewCode));
  assert.notEqual(configurationFingerprint(config), configurationFingerprint({ ...sameConfigNewCode, Runtime: "nodejs22.x" }));
  assert.notEqual(configurationFingerprint(config), configurationFingerprint({ ...config, Timeout: 30 }));
  assert.notEqual(configurationFingerprint(config), configurationFingerprint({ ...config, Environment: { Variables: { A: "2" } } }));
});

test("preflight fails closed on stale live code", () => {
  const { directory, manifest } = fixture(); const targets = validateReleaseManifest(manifest, directory);
  const configs = new Map(targets.map((item) => [item.functionName, { FunctionName: item.functionName, CodeSha256: "wrong", RevisionId: "one", Runtime: "nodejs24.x" }]));
  assert.throws(() => makePreflight(manifest, targets, configs, { Account: target.account }), /Live code drift/);
  assert.equal(releaseFingerprint(manifest), releaseFingerprint(structuredClone(manifest)));
});

test("the rollback procedure is documented for retained partial execution evidence", () => {
  const source = String(process.getBuiltinModule("node:fs").readFileSync(new URL("./dev-immutable-lambda-code-release.mjs", import.meta.url)));
  assert.match(source, /Rollback requires retained execution evidence/);
  assert.doesNotMatch(source, /Rollback requires a completed execution record/);
});

test("DGI scenario increment is pinned to its commit and single existing TEST executor", () => {
  const { directory } = fixture();
  const bytes = Buffer.from("dgi-sfe-scenarios"), hashes = awaitableHash(bytes);
  const item = { ...entry(DGI_SFE_SCENARIOS_RELEASE.functionName, bytes),
    logicalId: DGI_SFE_SCENARIOS_RELEASE.logicalId, sha256Hex: hashes.hex, codeSha256: hashes.base64 };
  writeFileSync(join(directory, item.artifact), bytes);
  const manifest = { mode: "PREPARE_ONLY", deploymentExecuted: false,
    releaseProfile: DGI_SFE_SCENARIOS_RELEASE.profile, target,
    commit: DGI_SFE_SCENARIOS_RELEASE.commit, artifacts: [item] };
  assert.equal(validateReleaseManifest(manifest, directory).length, 1);
  assert.throws(() => validateReleaseManifest({ ...manifest, commit: "unreviewed" }, directory), /commit/);
  assert.throws(() => validateReleaseManifest({ ...manifest, target: { ...target, stage: "prod" } }, directory), /DEV stage/);
  item.functionName = "liass-ohada-dev-restaurants-publish-receipt";
  assert.throws(() => validateReleaseManifest(manifest, directory), /Out-of-scope/);
});

test("stay-tax release contains only the four local preparation consumers", () => {
  const { directory } = fixture();
  const artifacts = DGI_STAY_TAX_LOCAL_RELEASE.functions.map(target => {
    const bytes = Buffer.from(target.functionName), hashes = awaitableHash(bytes);
    writeFileSync(join(directory, "artifacts", `${target.functionName}.zip`), bytes);
    return { ...entry(target.functionName, bytes), logicalId: target.logicalId,
      sha256Hex: hashes.hex, codeSha256: hashes.base64 };
  });
  const manifest = { mode: "PREPARE_ONLY", deploymentExecuted: false,
    releaseProfile: DGI_STAY_TAX_LOCAL_RELEASE.profile, target,
    commit: DGI_STAY_TAX_LOCAL_RELEASE.commit, artifacts };
  assert.equal(validateReleaseManifest(manifest, directory).length, 4);
  artifacts[0].functionName = "liass-ohada-dev-fiscal-compliance-real-test";
  assert.throws(() => validateReleaseManifest(manifest, directory), /Out-of-scope/);
});

test("credit original release pins one existing executor and source commit", () => {
  const { directory } = fixture();
  const bytes = Buffer.from("credit-original"), hashes = awaitableHash(bytes);
  const item = { ...entry(CREDIT_ORIGINAL_RELEASE.functionName, bytes), logicalId: CREDIT_ORIGINAL_RELEASE.logicalId,
    sha256Hex: hashes.hex, codeSha256: hashes.base64 };
  writeFileSync(join(directory, item.artifact), bytes);
  const manifest = { mode: "PREPARE_ONLY", deploymentExecuted: false,
    releaseProfile: CREDIT_ORIGINAL_RELEASE.profile, target, commit: CREDIT_ORIGINAL_RELEASE.commit, artifacts: [item] };
  assert.equal(validateReleaseManifest(manifest, directory).length, 1);
  assert.throws(() => validateReleaseManifest({ ...manifest, commit: "other" }, directory), /commit/);
  item.functionName = "liass-ohada-dev-accounting-post-entry";
  assert.throws(() => validateReleaseManifest(manifest, directory), /Out-of-scope/);
});

test("credit workflow release pins only its producer and TEST consumer", () => {
  const { directory } = fixture();
  const artifacts = CREDIT_WORKFLOW_RELEASE.functions.map(target => {
    const bytes = Buffer.from(target.functionName), hashes = awaitableHash(bytes);
    writeFileSync(join(directory, "artifacts", `${target.functionName}.zip`), bytes);
    return { ...entry(target.functionName, bytes), logicalId: target.logicalId, sha256Hex: hashes.hex, codeSha256: hashes.base64 };
  });
  const manifest = { mode: "PREPARE_ONLY", deploymentExecuted: false, releaseProfile: CREDIT_WORKFLOW_RELEASE.profile,
    target, commit: CREDIT_WORKFLOW_RELEASE.commit, artifacts };
  assert.equal(validateReleaseManifest(manifest, directory).length, 2);
  artifacts[0].functionName = "liass-ohada-prod-fiscal-compliance-real-test";
  assert.throws(() => validateReleaseManifest(manifest, directory), /Out-of-scope/);
});

test("specific-tax release pins only the six Menu and submission handlers", () => {
  const { directory } = fixture();
  const artifacts = RESTAURANTS_SPECIFIC_TAX_RELEASE.functions.map(target => {
    const bytes = Buffer.from(target.functionName), hashes = awaitableHash(bytes);
    writeFileSync(join(directory, "artifacts", `${target.functionName}.zip`), bytes);
    return { ...entry(target.functionName, bytes), logicalId: target.logicalId,
      sha256Hex: hashes.hex, codeSha256: hashes.base64 };
  });
  const manifest = { mode: "PREPARE_ONLY", deploymentExecuted: false,
    releaseProfile: RESTAURANTS_SPECIFIC_TAX_RELEASE.profile, target,
    commit: RESTAURANTS_SPECIFIC_TAX_RELEASE.commit, artifacts };
  assert.equal(validateReleaseManifest(manifest, directory).length, 6);
  artifacts[0].functionName = "liass-ohada-prod-restaurants-browse-menu-items";
  assert.throws(() => validateReleaseManifest(manifest, directory), /Out-of-scope/);
});

test("specific-tax order compatibility release pins only create and item command handlers", () => {
  const { directory } = fixture();
  const artifacts = RESTAURANTS_SPECIFIC_TAX_ORDER_RELEASE.functions.map(target => {
    const bytes = Buffer.from(target.functionName), hashes = awaitableHash(bytes);
    writeFileSync(join(directory, "artifacts", `${target.functionName}.zip`), bytes);
    return { ...entry(target.functionName, bytes), logicalId: target.logicalId,
      sha256Hex: hashes.hex, codeSha256: hashes.base64 };
  });
  const manifest = { mode: "PREPARE_ONLY", deploymentExecuted: false,
    releaseProfile: RESTAURANTS_SPECIFIC_TAX_ORDER_RELEASE.profile, target,
    commit: RESTAURANTS_SPECIFIC_TAX_ORDER_RELEASE.commit, artifacts };
  assert.equal(validateReleaseManifest(manifest, directory).length, 2);
  artifacts[0].functionName = "liass-ohada-prod-restaurants-create-order";
  assert.throws(() => validateReleaseManifest(manifest, directory), /Out-of-scope/);
});

test("specific-tax draft compatibility release pins only add and edit handlers", () => {
  const { directory } = fixture();
  const artifacts = RESTAURANTS_SPECIFIC_TAX_DRAFT_RELEASE.functions.map(target => {
    const bytes = Buffer.from(target.functionName), hashes = awaitableHash(bytes);
    writeFileSync(join(directory, "artifacts", `${target.functionName}.zip`), bytes);
    return { ...entry(target.functionName, bytes), logicalId: target.logicalId,
      sha256Hex: hashes.hex, codeSha256: hashes.base64 };
  });
  const manifest = { mode: "PREPARE_ONLY", deploymentExecuted: false,
    releaseProfile: RESTAURANTS_SPECIFIC_TAX_DRAFT_RELEASE.profile,
    target, commit: RESTAURANTS_SPECIFIC_TAX_DRAFT_RELEASE.commit, artifacts };
  assert.equal(validateReleaseManifest(manifest, directory).length, 2);
  artifacts[0].functionName = "liass-ohada-prod-restaurants-add-draft-item";
  assert.throws(() => validateReleaseManifest(manifest, directory), /Out-of-scope/);
});

test("specific-tax close compatibility release pins only close-order", () => {
  const { directory } = fixture();
  const artifacts = RESTAURANTS_SPECIFIC_TAX_CLOSE_RELEASE.functions.map(target => {
    const bytes = Buffer.from(target.functionName), hashes = awaitableHash(bytes);
    writeFileSync(join(directory, "artifacts", `${target.functionName}.zip`), bytes);
    return { ...entry(target.functionName, bytes), logicalId: target.logicalId,
      sha256Hex: hashes.hex, codeSha256: hashes.base64 };
  });
  const manifest = { mode: "PREPARE_ONLY", deploymentExecuted: false,
    releaseProfile: RESTAURANTS_SPECIFIC_TAX_CLOSE_RELEASE.profile,
    target, commit: RESTAURANTS_SPECIFIC_TAX_CLOSE_RELEASE.commit, artifacts };
  assert.equal(validateReleaseManifest(manifest, directory).length, 1);
  artifacts[0].functionName = "liass-ohada-prod-restaurants-close-order";
  assert.throws(() => validateReleaseManifest(manifest, directory), /Out-of-scope/);
});
