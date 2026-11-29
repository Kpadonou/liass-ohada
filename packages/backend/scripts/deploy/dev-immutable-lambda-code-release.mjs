#!/usr/bin/env node

/**
 * DEV-only code release executor.  It deliberately consumes an immutable
 * release directory; it never synthesizes CDK or changes CloudFormation.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const DEV_ACCOUNT = "570197775998";
export const DEV_REGION = "eu-west-3";
export const DEV_STAGE = "dev";
export const RESTAURANTS_PREFIX = "liass-ohada-dev-restaurants-";
export const AUTOMATIC_FISCAL_RELEASE = Object.freeze({
  profile: "AUTOMATIC_FISCAL_SCOPED_TEST_SINGLE_TARGET",
  commit: "389dbea4281e5c9af32bebd607d70a86c0917f0d",
  functionName: "liass-ohada-dev-fiscal-compliance-real-test",
  logicalId: "RealTestExecutorA6E6815D",
});
export const DGI_SFE_SCENARIOS_RELEASE = Object.freeze({
  ...AUTOMATIC_FISCAL_RELEASE,
  profile: "DGI_SFE_SCENARIOS_SINGLE_TARGET",
  commit: "81fe7f4f229937812363b099045729dd41d04d0d",
});
export const CREDIT_ORIGINAL_RELEASE = Object.freeze({
  ...AUTOMATIC_FISCAL_RELEASE,
  profile: "CREDIT_ORIGINAL_SINGLE_TARGET",
  commit: "12cf9174bd50eb539071be6b824a3937c33723ed",
});
export const FISCAL_CALCULATION_RECONCILIATION_RELEASE = Object.freeze({
  ...AUTOMATIC_FISCAL_RELEASE,
  profile: "FISCAL_CALCULATION_RECONCILIATION_SINGLE_TARGET",
  commit: "b61db6b2d3ccd69a17589e8c765c54ce1180524c",
});
export const AUTOMATIC_FISCAL_SUBJECT_RELEASE = Object.freeze({
  ...AUTOMATIC_FISCAL_RELEASE,
  profile: "AUTOMATIC_FISCAL_SCOPED_SUBJECT_SINGLE_TARGET",
  commit: "fabf088f22e7c11c0fc0781128976bba4afb1505",
});
export const AUTOMATIC_FISCAL_GROUPS_RELEASE = Object.freeze({
  ...AUTOMATIC_FISCAL_RELEASE,
  profile: "AUTOMATIC_FISCAL_GROUPS_SINGLE_TARGET",
  commit: "93251e6bbf73949ef4c75db6a9e773d055f14ee7",
});
export const FISCAL_ADDRESS_ATTESTATION_RELEASE = Object.freeze({
  profile: "FISCAL_ADDRESS_ATTESTATION_SCOPED",
  commit: "9384d4519a16fe8a8d86648f02da9231d53b5280",
  functions: Object.freeze([
    Object.freeze({ functionName: "liass-ohada-dev-fiscal-compliance-real-test", logicalId: "RealTestExecutorA6E6815D" }),
    Object.freeze({ functionName: "liass-ohada-dev-identity-list-fiscal-connections", logicalId: "IdentityModulePlatformFiscalityorganizationfiscalhandlerGETmeorganizationfiscalityconnectionsD2298450" }),
    Object.freeze({ functionName: "liass-ohada-dev-identity-verify-fiscal-connection", logicalId: "IdentityModulePlatformFiscalityorganizationfiscalhandlerPOSTmeorganizationfiscalityconnectionsconnectionIdverification6586F9AD" }),
    Object.freeze({ functionName: "liass-ohada-dev-identity-grant-test-execution-authorization", logicalId: "IdentityModulePlatformFiscalityplatformsfehandlerPOSTplatformfiscalitytestexecutionauthorizations96E68A13" }),
  ]),
});
export const FISCAL_OPTIONAL_FIELDS_RELEASE = Object.freeze({
  profile: "FISCAL_OPTIONAL_FIELDS_SINGLE_TARGET",
  commit: "dba8c31c1830006c341881341648ff850af6104f",
  functionName: "liass-ohada-dev-fiscal-compliance-real-test",
  logicalId: "RealTestExecutorA6E6815D",
});
export const FISCAL_EXECUTOR_RELEASE = Object.freeze({
  profile: "FISCAL_EXECUTOR_SINGLE_TARGET",
  commit: "91b0a87877bf534fc5d492fc59e3cff197a363ec",
  functionName: "liass-ohada-dev-fiscal-compliance-real-test",
  logicalId: "RealTestExecutorA6E6815D",
});
export const FISCAL_RECONCILIATION_DIAGNOSTICS_RELEASE = Object.freeze({
  ...FISCAL_EXECUTOR_RELEASE,
  profile: "FISCAL_RECONCILIATION_DIAGNOSTICS_SINGLE_TARGET",
  commit: "3a737e81e144309c88a9b04f4009f8b42f2714e0",
});
export const FISCAL_TAX_SPECIFIC_GET_RECONCILIATION_RELEASE = Object.freeze({
  ...FISCAL_EXECUTOR_RELEASE,
  profile: "FISCAL_TAX_SPECIFIC_GET_RECONCILIATION_SINGLE_TARGET",
  commit: "a95d7b42ed351653e6190c43034efc551b5cf042",
});
export const FISCAL_RECEIPT_STATUS_RELEASE = Object.freeze({
  profile: "FISCAL_RECEIPT_STATUS_SINGLE_TARGET",
  commit: "ae879820301e9fed49399a13459e2db97b60def6",
  functionName: "liass-ohada-dev-fiscal-compliance-real-test",
  logicalId: "RealTestExecutorA6E6815D",
});
export const FISCAL_INTERRUPTED_RECEIPT_RELEASE = Object.freeze({
  profile: "FISCAL_INTERRUPTED_RECEIPT_SINGLE_TARGET",
  commit: "6c73572af22e39b6594fde0e83b4cee8d6f82f8e",
  functionName: "liass-ohada-dev-fiscal-compliance-real-test",
  logicalId: "RealTestExecutorA6E6815D",
});
export const FISCAL_EXACT_UID_RELEASE = Object.freeze({
  ...FISCAL_INTERRUPTED_RECEIPT_RELEASE,
  profile: "FISCAL_EXACT_UID_SINGLE_TARGET",
  commit: "3dd811ea34c67436299140f34b8fb3f93a01112a",
});
export const RESTAURANTS_RECEIPT_READ_RELEASE = Object.freeze({
  profile: "RESTAURANTS_RECEIPT_READ_SINGLE_TARGET",
  commit: "72ba3a6e81adf708408fcf5fc3dd9f3ea7aa83ec",
  functionName: "liass-ohada-dev-restaurants-get-receipt",
  logicalId: "RestaurantsModuleRestaurantsgetreceiptGETrestaurantsoutletsoutletIdsessionssessionIdreceipt0D1DB7A1",
});
export const FISCAL_STATUS_GATE_OFF_RELEASE = Object.freeze({
  profile: "FISCAL_STATUS_GATE_OFF_SINGLE_TARGET",
  commit: "e47f2c272e442eee7d5ee9464ba2f1d50ed6418b",
  functionName: "liass-ohada-dev-fiscal-compliance-real-test",
  logicalId: "RealTestExecutorA6E6815D",
});
export const FINAL_PUBLISHER_RELEASE = Object.freeze({
  profile: "RESTAURANTS_FINAL_PUBLISHER_SINGLE_TARGET",
  commit: "c89adb962ebd8685185a388d7ae239528c3e70d9",
  functionName: "liass-ohada-dev-restaurants-publish-receipt",
  logicalId: "RestaurantsModuleRestaurantspublishreceiptPOSTrestaurantsoutletsoutletIdsessionssessionIdreceipt",
});
export const ORGANIZATION_PROFILE_RELEASE = Object.freeze({
  profile: "ORGANIZATION_PROFILE_PAIR",
  commit: "8d70dbe0cf7a8f102dde9db3a9cfbf656c3a8f5b",
  functions: Object.freeze([
    Object.freeze({ functionName: "liass-ohada-dev-identity-read-organization-profile", logicalId: "IdentityModulePlatformFiscalityorganizationfiscalhandlerGETmeorganizationprofileD6CF1B06" }),
    Object.freeze({ functionName: "liass-ohada-dev-identity-update-organization-profile", logicalId: "IdentityModulePlatformFiscalityorganizationfiscalhandlerPUTmeorganizationprofileF690C0E5" }),
  ]),
});
export const RESTAURANTS_ATTESTED_FISCAL_RELEASE = Object.freeze({
  profile: "RESTAURANTS_ATTESTED_FISCAL_PATH",
  commit: "26766a1",
  functions: Object.freeze([
    Object.freeze({ functionName: "liass-ohada-dev-restaurants-publish-receipt", logicalId: "RestaurantsModuleRestaurantspublishreceiptPOSTrestaurantsoutletsoutletIdsessionssessionIdreceiptBCCD2165" }),
    Object.freeze({ functionName: "liass-ohada-dev-fiscal-compliance-real-test", logicalId: "RealTestExecutorA6E6815D" }),
    Object.freeze({ functionName: "liass-ohada-dev-identity-grant-test-execution-authorization", logicalId: "IdentityModulePlatformFiscalityplatformsfehandlerPOSTplatformfiscalitytestexecutionauthorizations96E68A13" }),
  ]),
});
export const FISCAL_GET_EXTENSION_RELEASE = Object.freeze({
  profile: "FISCAL_GET_EXTENSION_PAIR",
  commit: "059a5834e53d3d9ed351ccc8991461325b39b5b1",
  functions: Object.freeze([
    Object.freeze({ functionName: "liass-ohada-dev-fiscal-compliance-real-test", logicalId: "RealTestExecutorA6E6815D" }),
    Object.freeze({ functionName: "liass-ohada-dev-identity-grant-test-execution-authorization", logicalId: "IdentityModulePlatformFiscalityplatformsfehandlerPOSTplatformfiscalitytestexecutionauthorizations96E68A13" }),
  ]),
});
export const UNIFIED_FISCAL_BINDING_RELEASE = Object.freeze({
  profile: "UNIFIED_FISCAL_BINDING_PAIR",
  commit: "a8edcfe",
  functions: Object.freeze([
    Object.freeze({ functionName: "liass-ohada-dev-restaurants-publish-receipt", logicalId: "RestaurantsModuleRestaurantspublishreceiptPOSTrestaurantsoutletsoutletIdsessionssessionIdreceiptBCCD2165" }),
    Object.freeze({ functionName: "liass-ohada-dev-fiscal-compliance-real-test", logicalId: "RealTestExecutorA6E6815D" }),
  ]),
});

export const DGI_STAY_TAX_LOCAL_RELEASE = Object.freeze({
  profile: "DGI_STAY_TAX_LOCAL_PREPARATION",
  commit: "d5d614ce49b8e47fee0131ba10481419d18c6fe6",
  functions: Object.freeze([
    Object.freeze({ functionName: "liass-ohada-dev-fiscal-compliance-prepare-certification", logicalId: "FiscalComplianceModuleFiscalCompliancepreparecertificationPOSTfiscalcompliancecertificationsD84C1AA4" }),
    Object.freeze({ functionName: "liass-ohada-dev-fiscal-compliance-get-certification", logicalId: "FiscalComplianceModuleFiscalCompliancegetcertificationGETfiscalcompliancecertificationssourcessourceDocumentTypesourceDocumentId339565A9" }),
    Object.freeze({ functionName: "liass-ohada-dev-fiscal-compliance-revise-preparation", logicalId: "FiscalComplianceModuleFiscalCompliancerevisepreparationPATCHfiscalcompliancecertificationssourcessourceDocumentTypesourceDocumentIdpreparation716DBE27" }),
    Object.freeze({ functionName: "liass-ohada-dev-fiscal-compliance-evaluate-readiness", logicalId: "FiscalComplianceModuleFiscalComplianceevaluatereadinessPOSTfiscalcompliancereadiness5D113927" }),
  ]),
});

export const CREDIT_WORKFLOW_RELEASE = Object.freeze({
  profile: "CREDIT_WORKFLOW_BOUND_PAIR",
  commit: "128eeafa737539440cac790f41ab7b4a129b8c42",
  functions: Object.freeze([
    Object.freeze({ functionName: "liass-ohada-dev-fiscal-compliance-real-test", logicalId: "RealTestExecutorA6E6815D" }),
    Object.freeze({ functionName: "liass-ohada-dev-restaurants-get-outlet", logicalId: "RestaurantsModuleRestaurantsgetoutletGETrestaurantsoutletsoutletId915B5431" }),
  ]),
});

export const RESTAURANTS_SPECIFIC_TAX_RELEASE = Object.freeze({
  profile: "RESTAURANTS_SPECIFIC_TAX_SIX_TARGETS",
  commit: "d3c0f7a89fabdff968338ed78cb1f2f7e08e93ed",
  functions: Object.freeze([
    Object.freeze({ functionName: "liass-ohada-dev-restaurants-browse-menu-items", logicalId: "RestaurantsModuleRestaurantsbrowsemenuitemsGETrestaurantsoutletsoutletIdmenuitemsA246C3AC" }),
    Object.freeze({ functionName: "liass-ohada-dev-restaurants-get-menu-item", logicalId: "RestaurantsModuleRestaurantsgetmenuitemGETrestaurantsoutletsoutletIdmenucategoriescategoryIditemsitemIdE9CBF85A" }),
    Object.freeze({ functionName: "liass-ohada-dev-restaurants-create-menu-item", logicalId: "RestaurantsModuleRestaurantscreatemenuitemPOSTrestaurantsoutletsoutletIdmenucategoriescategoryIditems97D355D4" }),
    Object.freeze({ functionName: "liass-ohada-dev-restaurants-update-menu-item", logicalId: "RestaurantsModuleRestaurantsupdatemenuitemPATCHrestaurantsoutletsoutletIdmenucategoriescategoryIditemsitemId2074C580" }),
    Object.freeze({ functionName: "liass-ohada-dev-restaurants-list-menu-item", logicalId: "RestaurantsModuleRestaurantslistmenuitemGETrestaurantsoutletsoutletIdmenucategoriescategoryIditems2FE6FB96" }),
    Object.freeze({ functionName: "liass-ohada-dev-restaurants-submit-order", logicalId: "RestaurantsModuleRestaurantssubmitorderPOSTrestaurantsoutletsoutletIdordersorderIdsubmitD12CB000" }),
  ]),
});
// Complete the Menu schema rollout for order creation and draft item commands.
export const RESTAURANTS_SPECIFIC_TAX_ORDER_RELEASE = Object.freeze({
  profile: "RESTAURANTS_SPECIFIC_TAX_ORDER_PAIR",
  commit: "dff615de065bbc6b8308e597fb9efaca518cfc3d",
  functions: Object.freeze([
    Object.freeze({ functionName: "liass-ohada-dev-restaurants-create-order", logicalId: "RestaurantsModuleRestaurantscreateorderPOSTrestaurantsoutletsoutletIdordersB571E699" }),
    Object.freeze({ functionName: "liass-ohada-dev-restaurants-order-items", logicalId: "RestaurantsModuleRestaurantsorderitemsGETrestaurantsoutletsoutletIdordersorderIditems95BF9358" }),
  ]),
});
export const RESTAURANTS_SPECIFIC_TAX_DRAFT_RELEASE = Object.freeze({
  profile: "RESTAURANTS_SPECIFIC_TAX_DRAFT_PAIR",
  commit: "dff615de065bbc6b8308e597fb9efaca518cfc3d",
  functions: Object.freeze([
    Object.freeze({ functionName: "liass-ohada-dev-restaurants-add-draft-item", logicalId: "RestaurantsModuleRestaurantsadddraftitemPOSTrestaurantsoutletsoutletIdordersorderIditemsAB9B4DAF" }),
    Object.freeze({ functionName: "liass-ohada-dev-restaurants-edit-draft-item", logicalId: "RestaurantsModuleRestaurantseditdraftitemPATCHrestaurantsoutletsoutletIdordersorderIditemsitemIdC1CE5693" }),
  ]),
});
export const RESTAURANTS_SPECIFIC_TAX_CLOSE_RELEASE = Object.freeze({
  profile: "RESTAURANTS_SPECIFIC_TAX_CLOSE_ORDER",
  commit: "dff615de065bbc6b8308e597fb9efaca518cfc3d",
  functions: Object.freeze([
    Object.freeze({ functionName: "liass-ohada-dev-restaurants-close-order", logicalId: "RestaurantsModuleRestaurantscloseorderPOSTrestaurantsoutletsoutletIdordersorderIdclose81254725" }),
  ]),
});

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(scriptDirectory, "..", "..", "..", "..");
const stable = (value) => {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (!value || typeof value !== "object") return JSON.stringify(value);
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
};
const sha256 = (bytes, encoding = "hex") => createHash("sha256").update(bytes).digest(encoding);
const codeHash = (bytes) => sha256(bytes, "base64");

export function configurationFingerprint(configuration) {
  const selected = {
    Architectures: configuration.Architectures,
    DeadLetterConfig: configuration.DeadLetterConfig,
    Environment: configuration.Environment,
    EphemeralStorage: configuration.EphemeralStorage,
    FileSystemConfigs: configuration.FileSystemConfigs,
    Handler: configuration.Handler,
    ImageConfigResponse: configuration.ImageConfigResponse,
    KmsKeyArn: configuration.KmsKeyArn,
    Layers: configuration.Layers,
    LoggingConfig: configuration.LoggingConfig,
    MemorySize: configuration.MemorySize,
    PackageType: configuration.PackageType,
    Role: configuration.Role,
    Runtime: configuration.Runtime,
    // Lambda refreshes this AWS-managed version during code updates; Runtime remains guarded.
    SnapStart: configuration.SnapStart,
    Timeout: configuration.Timeout,
    TracingConfig: configuration.TracingConfig,
    VpcConfig: configuration.VpcConfig,
  };
  return sha256(stable(selected));
}

export function releaseFingerprint(manifest) {
  return sha256(stable(manifest));
}

function readJson(file) { return JSON.parse(readFileSync(file, "utf8")); }
function writeJson(file, value) { writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`); }

export function validateReleaseManifest(manifest, releaseDirectory) {
  assert.equal(manifest?.mode, "PREPARE_ONLY", "Release must be preparation-only");
  assert.equal(manifest?.deploymentExecuted, false, "Release must not already be deployed");
  assert.equal(manifest?.target?.account, DEV_ACCOUNT, "Release is not for DEV account");
  assert.equal(manifest?.target?.region, DEV_REGION, "Release is not for DEV region");
  assert.equal(manifest?.target?.stage, DEV_STAGE, "Release is not for DEV stage");
  const fiscalExecutor = manifest?.releaseProfile === FISCAL_EXECUTOR_RELEASE.profile;
  const fiscalReceiptStatus = manifest?.releaseProfile === FISCAL_RECEIPT_STATUS_RELEASE.profile ||
    manifest?.releaseProfile === "FISCAL_CONFIRMED_RECEIPT_SINGLE_TARGET" ||
    manifest?.releaseProfile === "FISCAL_LOCAL_COMPLETION_SINGLE_TARGET";
  const receiptRead = manifest?.releaseProfile === RESTAURANTS_RECEIPT_READ_RELEASE.profile;
  const fiscalGateOffRead = manifest?.releaseProfile === FISCAL_STATUS_GATE_OFF_RELEASE.profile;
  const finalPublisher = manifest?.releaseProfile === FINAL_PUBLISHER_RELEASE.profile;
  const organizationProfile = manifest?.releaseProfile === ORGANIZATION_PROFILE_RELEASE.profile;
  const attestedFiscal = manifest?.releaseProfile === RESTAURANTS_ATTESTED_FISCAL_RELEASE.profile;
  const fiscalGetExtension = manifest?.releaseProfile === FISCAL_GET_EXTENSION_RELEASE.profile;
  const unifiedFiscalBinding = manifest?.releaseProfile === UNIFIED_FISCAL_BINDING_RELEASE.profile;
  const fiscalAddressAttestation = manifest?.releaseProfile === FISCAL_ADDRESS_ATTESTATION_RELEASE.profile;
  const boundReceipt = manifest?.releaseProfile === "BOUND_RECEIPT_READ_SINGLE_TARGET";
  const singleTarget = manifest?.releaseProfile === FISCAL_TAX_SPECIFIC_GET_RECONCILIATION_RELEASE.profile ? FISCAL_TAX_SPECIFIC_GET_RECONCILIATION_RELEASE : manifest?.releaseProfile === FISCAL_RECONCILIATION_DIAGNOSTICS_RELEASE.profile ? FISCAL_RECONCILIATION_DIAGNOSTICS_RELEASE : manifest?.releaseProfile === "FISCAL_ITEM_DIAGNOSTIC_NA_SINGLE_TARGET" ? { ...FISCAL_EXECUTOR_RELEASE, commit: "699bb44", profile: "FISCAL_ITEM_DIAGNOSTIC_NA_SINGLE_TARGET" } : manifest?.releaseProfile === "FISCAL_ITEM_DIAGNOSTIC_SINGLE_TARGET" ? { ...FISCAL_EXECUTOR_RELEASE, commit: "a5cc930", profile: "FISCAL_ITEM_DIAGNOSTIC_SINGLE_TARGET" } : manifest?.releaseProfile === "FISCAL_GENERAL_ELIGIBILITY_SINGLE_TARGET" ? { ...FISCAL_EXECUTOR_RELEASE, commit: "1ea6606", profile: "FISCAL_GENERAL_ELIGIBILITY_SINGLE_TARGET" } : manifest?.releaseProfile === FISCAL_CALCULATION_RECONCILIATION_RELEASE.profile ? FISCAL_CALCULATION_RECONCILIATION_RELEASE : manifest?.releaseProfile === CREDIT_ORIGINAL_RELEASE.profile ? CREDIT_ORIGINAL_RELEASE : manifest?.releaseProfile === DGI_SFE_SCENARIOS_RELEASE.profile ? DGI_SFE_SCENARIOS_RELEASE : boundReceipt ? { ...RESTAURANTS_RECEIPT_READ_RELEASE, profile: "BOUND_RECEIPT_READ_SINGLE_TARGET", commit: "d5a27a2" } : manifest?.releaseProfile === FISCAL_EXACT_UID_RELEASE.profile ? FISCAL_EXACT_UID_RELEASE : manifest?.releaseProfile === FISCAL_INTERRUPTED_RECEIPT_RELEASE.profile ? FISCAL_INTERRUPTED_RECEIPT_RELEASE : manifest?.releaseProfile === FISCAL_OPTIONAL_FIELDS_RELEASE.profile ? FISCAL_OPTIONAL_FIELDS_RELEASE : manifest?.releaseProfile === AUTOMATIC_FISCAL_GROUPS_RELEASE.profile ? AUTOMATIC_FISCAL_GROUPS_RELEASE : manifest?.releaseProfile === AUTOMATIC_FISCAL_SUBJECT_RELEASE.profile ? AUTOMATIC_FISCAL_SUBJECT_RELEASE : manifest?.releaseProfile === AUTOMATIC_FISCAL_RELEASE.profile ? AUTOMATIC_FISCAL_RELEASE : fiscalExecutor ? FISCAL_EXECUTOR_RELEASE : fiscalReceiptStatus ? FISCAL_RECEIPT_STATUS_RELEASE : receiptRead ? RESTAURANTS_RECEIPT_READ_RELEASE : fiscalGateOffRead ? FISCAL_STATUS_GATE_OFF_RELEASE : finalPublisher ? FINAL_PUBLISHER_RELEASE : undefined;
  const multiTarget = manifest?.releaseProfile === RESTAURANTS_SPECIFIC_TAX_CLOSE_RELEASE.profile ? RESTAURANTS_SPECIFIC_TAX_CLOSE_RELEASE : manifest?.releaseProfile === RESTAURANTS_SPECIFIC_TAX_DRAFT_RELEASE.profile ? RESTAURANTS_SPECIFIC_TAX_DRAFT_RELEASE : manifest?.releaseProfile === RESTAURANTS_SPECIFIC_TAX_ORDER_RELEASE.profile ? RESTAURANTS_SPECIFIC_TAX_ORDER_RELEASE : manifest?.releaseProfile === RESTAURANTS_SPECIFIC_TAX_RELEASE.profile ? RESTAURANTS_SPECIFIC_TAX_RELEASE : manifest?.releaseProfile === CREDIT_WORKFLOW_RELEASE.profile ? CREDIT_WORKFLOW_RELEASE : manifest?.releaseProfile === DGI_STAY_TAX_LOCAL_RELEASE.profile ? DGI_STAY_TAX_LOCAL_RELEASE : organizationProfile ? ORGANIZATION_PROFILE_RELEASE
    : attestedFiscal ? RESTAURANTS_ATTESTED_FISCAL_RELEASE
    : fiscalGetExtension ? FISCAL_GET_EXTENSION_RELEASE
    : unifiedFiscalBinding ? UNIFIED_FISCAL_BINDING_RELEASE
    : fiscalAddressAttestation ? FISCAL_ADDRESS_ATTESTATION_RELEASE : undefined;
  const fixedRelease = multiTarget ?? singleTarget;
  const expectedCommit = manifest?.releaseProfile === "FISCAL_LOCAL_COMPLETION_SINGLE_TARGET"
    ? "add366d5e3242181dc1cd0df9ab8ead1d88d0847" : manifest?.releaseProfile === "FISCAL_CONFIRMED_RECEIPT_SINGLE_TARGET"
    ? "32453dc9a792a4ecf79682db72b75382d2bbbb40" : fixedRelease?.commit ?? "a4f5b225b4fce4424a85b1ea18ff96b03c97207e";
  const expectedArtifacts = multiTarget ? multiTarget.functions.length : singleTarget ? 1 : 77;
  assert.equal(manifest?.commit, expectedCommit, "Release commit is not approved");
  if (fixedRelease === FISCAL_RECONCILIATION_DIAGNOSTICS_RELEASE ||
    fixedRelease === FISCAL_TAX_SPECIFIC_GET_RECONCILIATION_RELEASE) {
    assert.deepEqual(manifest?.eventSourceFence, {
      functionName: fixedRelease.functionName,
      uuid: "a0061568-5e7e-4a5c-b3e7-b470172701d1",
      eventSourceArn: "arn:aws:dynamodb:eu-west-3:570197775998:table/liass-ohada-dev-restaurants-table/stream/2026-11-18T13:03:35.908",
      requiredExecutionState: "Disabled",
      restoreState: "Enabled",
    }, "Fiscal stream fence is missing or changed");
  }
  const artifacts = finalPublisher && manifest.artifact ? [{
    functionName: manifest.target.functionName,
    logicalId: manifest.target.logicalId,
    artifact: manifest.artifact.path,
    sha256Hex: manifest.artifact.sha256Hex,
    codeSha256: manifest.artifact.codeSha256,
    liveCodeSha256: manifest.artifact.liveCodeSha256,
  }] : manifest.artifacts;
  assert.ok(Array.isArray(artifacts) && artifacts.length === expectedArtifacts,
    `Expected exactly ${expectedArtifacts} immutable artifacts`);
  const names = new Set();
  for (const item of artifacts) {
    assert.equal(typeof item.functionName, "string");
    const identityTarget = multiTarget
      ? multiTarget.functions.find((target) => target.functionName === item.functionName)
      : undefined;
    assert.ok(identityTarget || (singleTarget
      ? item.functionName === singleTarget.functionName
      : item.functionName.startsWith(RESTAURANTS_PREFIX)), `Out-of-scope target ${item.functionName}`);
    assert.ok(!names.has(item.functionName), `Duplicate target ${item.functionName}`);
    names.add(item.functionName);
    if (identityTarget) assert.equal(item.logicalId, identityTarget.logicalId,
      `Unexpected logical target ${item.functionName}`);
    else if (singleTarget) assert.equal(item.logicalId, singleTarget.logicalId,
      `Unexpected logical target ${item.functionName}`);
    else assert.equal(typeof item.logicalId, "string");
    assert.equal(typeof item.liveCodeSha256, "string");
    assert.equal(typeof item.codeSha256, "string");
    assert.match(item.artifact, fixedRelease
      ? new RegExp(`^artifacts/${item.functionName}\\.zip$`)
      : /^artifacts\/liass-ohada-dev-restaurants-[a-z0-9-]+\.zip$/);
    const bytes = readFileSync(join(releaseDirectory, item.artifact));
    assert.equal(sha256(bytes), item.sha256Hex, `Artifact SHA-256 mismatch: ${item.functionName}`);
    assert.equal(codeHash(bytes), item.codeSha256, `Artifact CodeSha256 mismatch: ${item.functionName}`);
  }
  return [...artifacts].sort((a, b) => a.functionName.localeCompare(b.functionName));
}

function command(args, profile, capture = true) {
  return execFileSync("aws", [...args, "--region", DEV_REGION, "--profile", profile, "--output", "json"], {
    cwd: repositoryRoot, encoding: "utf8", stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
  });
}
function awsJson(args, profile) { return JSON.parse(command(args, profile)); }

function assertExecutionFence(manifest, profile) {
  const fence = manifest.eventSourceFence;
  if (!fence) return;
  const mapping = awsJson(["lambda", "get-event-source-mapping", "--uuid", fence.uuid], profile);
  assert.equal(mapping.FunctionArn?.split(":").at(-1), fence.functionName, "Fiscal stream fence targets another function");
  assert.equal(mapping.EventSourceArn, fence.eventSourceArn, "Fiscal stream fence targets another source");
  assert.equal(mapping.State, fence.requiredExecutionState, `Fiscal stream must be ${fence.requiredExecutionState} before release or rollback`);
}

function parseArguments(argv) {
  const result = { mode: "plan", profile: "rem" };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === "--release-dir") result.releaseDirectory = argv[++index];
    else if (value === "--manifest") result.manifestFile = argv[++index];
    else if (value === "--evidence-dir") result.evidenceDirectory = argv[++index];
    else if (value === "--profile") result.profile = argv[++index];
    else if (value === "--execute") result.mode = "execute";
    else if (value === "--rollback") result.mode = "rollback";
    else if (value === "--approval-id") result.approvalId = argv[++index];
    else throw new Error(`Unsupported argument: ${value}`);
  }
  if (!result.releaseDirectory || !result.evidenceDirectory) throw new Error("--release-dir and --evidence-dir are required");
  if (!result.profile) throw new Error("--profile requires a value");
  if (result.mode !== "plan" && (!result.approvalId || process.env.LIASS_CODE_ONLY_RELEASE_EXECUTION !== "AUTHORIZED"))
    throw new Error("Execution requires --approval-id and LIASS_CODE_ONLY_RELEASE_EXECUTION=AUTHORIZED");
  return result;
}

export function makePreflight(manifest, targets, configurations, identity) {
  assert.equal(identity.Account, DEV_ACCOUNT, "Connected AWS account is not DEV");
  const items = targets.map((target) => {
    const configuration = configurations.get(target.functionName);
    assert.ok(configuration, `Missing deployed configuration: ${target.functionName}`);
    assert.equal(configuration.FunctionName, target.functionName, `Wrong deployed function: ${target.functionName}`);
    assert.equal(configuration.CodeSha256, target.liveCodeSha256, `Live code drift: ${target.functionName}`);
    return {
      functionName: target.functionName,
      logicalId: target.logicalId,
      expectedCodeSha256: target.codeSha256,
      liveCodeSha256: configuration.CodeSha256,
      revisionId: configuration.RevisionId,
      configurationFingerprint: configurationFingerprint(configuration),
    };
  });
  return { schemaVersion: 1, mode: "CODE_ONLY_PLAN", releaseCommit: manifest.commit, releaseFingerprint: releaseFingerprint(manifest), target: manifest.target, createdAt: new Date().toISOString(), items };
}

function saveEvidence(directory, name, value) {
  mkdirSync(directory, { recursive: true });
  const file = join(directory, name);
  writeJson(file, value);
  return file;
}

function assertCurrent(preflight, target, configuration) {
  const item = preflight.items.find((entry) => entry.functionName === target.functionName);
  assert.ok(item, `Target not present in preflight: ${target.functionName}`);
  assert.equal(configuration.CodeSha256, item.liveCodeSha256, `Code changed since preflight: ${target.functionName}`);
  assert.equal(configuration.RevisionId, item.revisionId, `Revision changed since preflight: ${target.functionName}`);
  assert.equal(configurationFingerprint(configuration), item.configurationFingerprint, `Configuration drift: ${target.functionName}`);
}

function downloadRollbackZip(location, file) {
  execFileSync("curl", ["--fail", "--silent", "--show-error", "--location", location, "--output", file], { cwd: repositoryRoot });
}

function executeRelease({ releaseDirectory, evidenceDirectory, profile, approvalId, manifest, targets, preflight }) {
  assertExecutionFence(manifest, profile);
  const rollbackDirectory = join(evidenceDirectory, "rollback-artifacts");
  mkdirSync(rollbackDirectory, { recursive: true });
  const evidence = { ...preflight, mode: "CODE_ONLY_EXECUTION", approvalId, startedAt: new Date().toISOString(), updates: [], rollback: [] };
  for (const target of targets) {
    const current = awsJson(["lambda", "get-function-configuration", "--function-name", target.functionName], profile);
    assertCurrent(preflight, target, current);
    const functionInfo = awsJson(["lambda", "get-function", "--function-name", target.functionName], profile);
    const rollbackFile = join(rollbackDirectory, `${target.functionName}.zip`);
    downloadRollbackZip(functionInfo.Code?.Location, rollbackFile);
    const rollbackBytes = readFileSync(rollbackFile);
    assert.equal(codeHash(rollbackBytes), current.CodeSha256, `Rollback artifact mismatch: ${target.functionName}`);
    const artifactPath = join(releaseDirectory, target.artifact);
    awsJson(["lambda", "update-function-code", "--function-name", target.functionName, "--zip-file", `fileb://${artifactPath}`, "--no-publish", "--revision-id", current.RevisionId], profile);
    command(["lambda", "wait", "function-updated-v2", "--function-name", target.functionName], profile, false);
    const after = awsJson(["lambda", "get-function-configuration", "--function-name", target.functionName], profile);
    assert.equal(configurationFingerprint(after), configurationFingerprint(current), `Configuration changed during code update: ${target.functionName}`);
    assert.equal(after.CodeSha256, target.codeSha256, `Code verification failed: ${target.functionName}`);
    evidence.rollback.push({ functionName: target.functionName, artifact: `rollback-artifacts/${target.functionName}.zip`, codeSha256: current.CodeSha256, sha256Hex: sha256(rollbackBytes) });
    evidence.updates.push({ functionName: target.functionName, codeSha256: after.CodeSha256, revisionId: after.RevisionId, lastModified: after.LastModified });
    saveEvidence(evidenceDirectory, "execution-evidence.json", evidence);
  }
  evidence.completedAt = new Date().toISOString();
  saveEvidence(evidenceDirectory, "execution-evidence.json", evidence);
  return evidence;
}

function rollbackRelease({ evidenceDirectory, profile, approvalId, manifest, targets }) {
  assertExecutionFence(manifest, profile);
  const evidenceFile = join(evidenceDirectory, "execution-evidence.json");
  if (!existsSync(evidenceFile)) throw new Error("Rollback requires retained execution-evidence.json");
  const evidence = readJson(evidenceFile);
  assert.equal(evidence.releaseFingerprint, releaseFingerprint(manifest), "Rollback evidence is for another release");
  assert.ok(evidence.startedAt, "Rollback requires retained execution evidence");
  const targetByName = new Map(targets.map((target) => [target.functionName, target]));
  const rollbackByName = new Map((evidence.rollback ?? []).map((item) => [item.functionName, item]));
  const preflightByName = new Map((evidence.items ?? []).map((item) => [item.functionName, item]));
  const updates = [...(evidence.updates ?? [])].reverse();
  if (!updates.length) throw new Error("Rollback evidence contains no completed updates");
  const completed = [];
  for (const update of updates) {
    const target = targetByName.get(update.functionName);
    const prior = rollbackByName.get(update.functionName);
    const preflight = preflightByName.get(update.functionName);
    assert.ok(target && prior && preflight, `Incomplete rollback evidence: ${update.functionName}`);
    const rollbackPath = join(evidenceDirectory, prior.artifact);
    const rollbackBytes = readFileSync(rollbackPath);
    assert.equal(sha256(rollbackBytes), prior.sha256Hex, `Rollback artifact SHA-256 mismatch: ${target.functionName}`);
    assert.equal(codeHash(rollbackBytes), prior.codeSha256, `Rollback artifact CodeSha256 mismatch: ${target.functionName}`);
    const current = awsJson(["lambda", "get-function-configuration", "--function-name", target.functionName], profile);
    assert.equal(configurationFingerprint(current), preflight.configurationFingerprint, `Configuration drift blocks rollback: ${target.functionName}`);
    assert.equal(current.CodeSha256, update.codeSha256, `Code drift blocks rollback: ${target.functionName}`);
    awsJson(["lambda", "update-function-code", "--function-name", target.functionName, "--zip-file", `fileb://${rollbackPath}`, "--no-publish", "--revision-id", current.RevisionId], profile);
    command(["lambda", "wait", "function-updated-v2", "--function-name", target.functionName], profile, false);
    const after = awsJson(["lambda", "get-function-configuration", "--function-name", target.functionName], profile);
    assert.equal(configurationFingerprint(after), preflight.configurationFingerprint, `Configuration changed during rollback: ${target.functionName}`);
    assert.equal(after.CodeSha256, prior.codeSha256, `Rollback code verification failed: ${target.functionName}`);
    completed.push({ functionName: target.functionName, codeSha256: after.CodeSha256, revisionId: after.RevisionId, lastModified: after.LastModified });
    writeJson(evidenceFile, { ...evidence, rollbackApprovalId: approvalId, rollbackUpdates: completed });
  }
  return completed;
}

function main(argv = process.argv.slice(2)) {
  const options = parseArguments(argv);
  const releaseDirectory = resolve(options.releaseDirectory);
  const evidenceDirectory = resolve(options.evidenceDirectory);
  const manifest = readJson(options.manifestFile ? resolve(options.manifestFile) : join(releaseDirectory, "release-manifest.json"));
  const targets = validateReleaseManifest(manifest, releaseDirectory);
  const identity = awsJson(["sts", "get-caller-identity"], options.profile);
  if (options.mode === "rollback") {
    const completed = rollbackRelease({ ...options, evidenceDirectory, manifest, targets });
    console.log(JSON.stringify({ mode: "ROLLBACK", targets: completed.length, evidence: join(evidenceDirectory, "execution-evidence.json"), releaseFingerprint: releaseFingerprint(manifest) }, null, 2));
    return;
  }
  const configurations = new Map(targets.map((target) => [target.functionName, awsJson(["lambda", "get-function-configuration", "--function-name", target.functionName], options.profile)]));
  const preflight = makePreflight(manifest, targets, configurations, identity);
  saveEvidence(evidenceDirectory, "preflight.json", preflight);
  if (options.mode === "execute") executeRelease({ ...options, releaseDirectory, evidenceDirectory, manifest, targets, preflight });
  console.log(JSON.stringify({ mode: options.mode.toUpperCase(), targets: targets.length, preflight: join(evidenceDirectory, "preflight.json"), releaseFingerprint: preflight.releaseFingerprint }, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main();
