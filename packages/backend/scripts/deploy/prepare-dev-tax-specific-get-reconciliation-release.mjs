#!/usr/bin/env node
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  FISCAL_TAX_SPECIFIC_GET_RECONCILIATION_RELEASE as RELEASE,
  validateReleaseManifest,
} from "./dev-immutable-lambda-code-release.mjs";

const ACCOUNT = "570197775998";
const REGION = "eu-west-3";
const MAPPING_UUID = "a0061568-5e7e-4a5c-b3e7-b470172701d1";
const EVENT_SOURCE_ARN = "arn:aws:dynamodb:eu-west-3:570197775998:table/liass-ohada-dev-restaurants-table/stream/2026-11-18T13:03:35.908";

const parse = argv => {
  const result = { profile: "rem" };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--synth-dir") result.synthDir = resolve(argv[++i]);
    else if (argv[i] === "--release-dir") result.releaseDir = resolve(argv[++i]);
    else if (argv[i] === "--profile") result.profile = argv[++i];
    else throw new Error(`Unsupported argument: ${argv[i]}`);
  }
  assert.ok(result.synthDir && result.releaseDir, "--synth-dir and --release-dir are required");
  return result;
};
const files = directory => readdirSync(directory).sort().flatMap(name => statSync(join(directory, name)).isDirectory()
  ? files(join(directory, name)).map(child => join(name, child)) : [name]);
const aws = (profile, args) => JSON.parse(execFileSync("aws", [...args, "--profile", profile,
  "--region", REGION, "--output", "json"], { encoding: "utf8" }));

function main(argv = process.argv.slice(2)) {
  const options = parse(argv);
  assert.equal(aws(options.profile, ["sts", "get-caller-identity"]).Account, ACCOUNT,
    "Connected AWS account is not DEV");
  const templateFile = readdirSync(options.synthDir).find(name =>
    name.includes("FiscalComplianceApi") && name.endsWith(".nested.template.json"));
  assert.ok(templateFile, "Fiscal Compliance nested template is missing");
  const template = JSON.parse(readFileSync(join(options.synthDir, templateFile), "utf8"));
  const [logicalId, resource] = Object.entries(template.Resources).find(([, value]) =>
    value.Type === "AWS::Lambda::Function" && value.Properties.FunctionName === RELEASE.functionName) ?? [];
  assert.equal(logicalId, RELEASE.logicalId, "Synthesized fiscal executor logical ID changed");
  const assetPath = resource?.Metadata?.["aws:asset:path"];
  assert.equal(typeof assetPath, "string", "Synthesized fiscal executor asset is unavailable");
  const assetDirectory = join(options.synthDir, assetPath);
  mkdirSync(join(options.releaseDir, "artifacts"), { recursive: true });
  const artifact = `artifacts/${RELEASE.functionName}.zip`;
  execFileSync("zip", ["-X", "-q", join(options.releaseDir, artifact), ...files(assetDirectory)],
    { cwd: assetDirectory });
  const bytes = readFileSync(join(options.releaseDir, artifact));
  const live = aws(options.profile, ["lambda", "get-function-configuration",
    "--function-name", RELEASE.functionName]);
  const mapping = aws(options.profile, ["lambda", "get-event-source-mapping", "--uuid", MAPPING_UUID]);
  assert.equal(mapping.FunctionArn?.split(":").at(-1), RELEASE.functionName,
    "Event-source mapping targets another function");
  assert.equal(mapping.EventSourceArn, EVENT_SOURCE_ARN, "Event-source mapping targets another stream");
  assert.equal(mapping.State, "Enabled", "Preparation expects the automatic fiscal stream to remain enabled");
  const manifest = {
    mode: "PREPARE_ONLY", deploymentExecuted: false, releaseProfile: RELEASE.profile,
    target: { account: ACCOUNT, region: REGION, stage: "dev" }, commit: RELEASE.commit,
    scope: "code-only exact taxSpecific GET representation reconciliation",
    eventSourceFence: { functionName: RELEASE.functionName, uuid: MAPPING_UUID,
      eventSourceArn: EVENT_SOURCE_ARN, requiredExecutionState: "Disabled", restoreState: "Enabled" },
    artifacts: [{ functionName: RELEASE.functionName, logicalId: RELEASE.logicalId, artifact,
      sha256Hex: createHash("sha256").update(bytes).digest("hex"),
      codeSha256: createHash("sha256").update(bytes).digest("base64"),
      liveCodeSha256: live.CodeSha256 }],
  };
  validateReleaseManifest(manifest, options.releaseDir);
  writeFileSync(join(options.releaseDir, "release-manifest.json"),
    `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(JSON.stringify({ releaseDir: options.releaseDir, functionName: RELEASE.functionName,
    codeSha256: manifest.artifacts[0].codeSha256, liveCodeSha256: live.CodeSha256,
    streamState: mapping.State, executionRequiresStreamState: "Disabled" }, null, 2));
}

main();
