import { ApproveOrganizationRulesSchema } from "@liass-ohada/shared/shared";
import { OrganizationFiscalRepository } from "../repositories/organization-fiscal-repository";
import { randomUUID } from "node:crypto";
import { GetItemCommand, TransactWriteItemsCommand } from "@aws-sdk/client-dynamodb";
import { marshall, unmarshall } from "@aws-sdk/util-dynamodb";
import { z } from "zod";
import { BeninSalesProjectionScopeSchema } from "@liass-ohada/shared/fiscal-compliance/sales-projection-scope";
import { config, dynamoClient } from "../dynamo-client";
import { KeyFactory as K } from "../key-builder";
import { TenantAccessService } from "./tenant-access-service";
import { canonical, hash, assertArtifact, admission } from "../authority/integrity";
import { AppError } from "../app-error";
const ref = z.string().min(1).max(200);
const artifact = z.object({ reference: ref, version: ref, digest: z.string().regex(/^[a-f0-9]{64}$/), bytes: z.string().max(65536) }).strict();
export const OrganizationRuleApprovalSchema = z.object({ orgId: ref, ownerUserId: ref,
  approvalReference: ref, approvalVersion: ref, approvedAt: z.string().datetime(),
  legalReference: z.string().min(1).max(2000), justification: z.string().min(1).max(2000),
  rules: z.array(artifact).min(1).max(2) }).strict();
const key = (orgId: string, SK: string) => ({ PK: K.orgKey(ref.parse(orgId)), SK });
const table = () => config.PLATFORM_TABLE_NAME;
async function read(orgId: string, SK: string) {
  const r = await dynamoClient.send(new GetItemCommand({ TableName: table(), Key: marshall(key(orgId, SK)), ConsistentRead: true }));
  const row = r.Item && unmarshall(r.Item);
  if (row && (row.orgId !== orgId || row.PK !== K.orgKey(orgId) || row.SK !== SK)) throw new AppError(409, "AUTHORITY_TENANT_MISMATCH");
  return row;
}
/** Platform-owned organization rule authority; no environment fallback. */
export class OrganizationFiscalRules {
  static async view(orgId: string, actor: string) {
    const access = await OrganizationFiscalRepository.authorize(orgId, actor);
    const row = await read(orgId, K.organizationFiscalRulesCurrentSK());
    if (!row) return { version: 0, status: "MISSING" as const, canManage: access.canManage, rules: [] };
    const approval = OrganizationRuleApprovalSchema.parse(row.approval);
    if (row.status === "APPROVED") await OrganizationFiscalRules.current(orgId);
    if (row.entityType !== "PLATFORM_FISCAL_RULES_CURRENT" || !["APPROVED", "REVOKED"].includes(row.status) || row.digest !== hash(canonical(approval))) throw new AppError(409, "PLATFORM_FISCAL_CONFLICT");
    return { version: row.version, status: row.status, canManage: access.canManage, date: row.timestamp,
      legalReference: approval.legalReference, justification: approval.justification,
      rules: approval.rules.map(rule => { const scope = BeninSalesProjectionScopeSchema.parse(JSON.parse(rule.bytes));
        return { group: scope.taxGroup, treatment: scope.commercialTreatment.kind, label: scope.commercialTreatment.label, ratePercent: scope.commercialTreatment.ratePercent }; }) };
  }
  static async approveDeclaration(orgId: string, actor: string, input: unknown) {
    const request = ApproveOrganizationRulesSchema.parse(input);
    await OrganizationFiscalRepository.authorize(orgId, actor, true);
    await OrganizationFiscalRules.approve(orgId, actor, { expectedVersion: request.expectedVersion,
      legalReference: request.legalReference, justification: request.justification,
      rules: request.rules.map(rule => { const bytes = canonical({ protocol: "LIASS-SALES-BJ-PROJECTION-SCOPE-1", version: 1, country: "BJ", currency: "XOF", documentType: "FV", aib: "NONE", taxGroup: rule.group,
        commercialTreatment: { kind: rule.treatment, label: rule.label, ratePercent: rule.ratePercent, effect: "ADDED_TO_NET" } });
        return { reference: randomUUID(), version: "1", bytes, digest: hash(bytes) }; }) });
    return OrganizationFiscalRules.view(orgId, actor);
  }

  static async current(orgId: string) {
    const row = await read(orgId, K.organizationFiscalRulesCurrentSK());
    if (!row || row.entityType !== "PLATFORM_FISCAL_RULES_CURRENT" || row.status !== "APPROVED") throw new AppError(409, "SALES_ORGANIZATION_RULE_APPROVAL_UNAVAILABLE");
    const approval = OrganizationRuleApprovalSchema.parse(row.approval);
    const revision = await read(orgId, K.organizationFiscalRulesRevisionSK(approval.approvalReference));
    if (approval.orgId !== orgId || row.digest !== hash(canonical(approval)) || revision?.entityType !== "PLATFORM_FISCAL_RULES_REVISION" || revision?.digest !== row.digest || canonical(revision?.approval) !== canonical(approval)) throw new AppError(409, "SALES_ORGANIZATION_RULE_APPROVAL_CHANGED");
    return { approval, check: { ConditionCheck: { TableName: table(), Key: marshall(key(orgId, K.organizationFiscalRulesCurrentSK())),
      ConditionExpression: "entityType = :type AND orgId = :org AND #status = :status AND digest = :digest AND #version = :version",
      ExpressionAttributeNames: { "#status": "status", "#version": "version" },
      ExpressionAttributeValues: marshall({ ":type": "PLATFORM_FISCAL_RULES_CURRENT", ":org": orgId, ":status": "APPROVED", ":digest": row.digest, ":version": row.version }) } } };
  }
  static async approve(orgId: string, actor: string, input: unknown) {
    const request = z.object({ expectedVersion: z.number().int().nonnegative(), legalReference: z.string().min(1).max(2000), justification: z.string().min(1).max(2000), rules: z.array(artifact).min(1).max(2) }).strict().parse(input);
    const owner = await TenantAccessService.directOwnerAuthority(orgId, actor);
    const groups = request.rules.map(r => { assertArtifact(r); return BeninSalesProjectionScopeSchema.parse(JSON.parse(r.bytes)).taxGroup; });
    if (new Set(groups).size !== groups.length) throw new AppError(409, "SALES_ORGANIZATION_RULE_SELECTION_AMBIGUOUS");
    const approval = OrganizationRuleApprovalSchema.parse({ orgId, ownerUserId: actor, approvalReference: randomUUID(), approvalVersion: String(request.expectedVersion + 1), approvedAt: new Date().toISOString(), legalReference: request.legalReference, justification: request.justification, rules: request.rules });
    await OrganizationFiscalRules.write(orgId, actor, request.expectedVersion, "APPROVED", approval, owner);
    return approval;
  }
  static async revoke(orgId: string, actor: string, expectedVersion: number) {
    z.number().int().positive().parse(expectedVersion);
    const owner = await TenantAccessService.directOwnerAuthority(orgId, actor);
    const { approval } = await OrganizationFiscalRules.current(orgId);
    await OrganizationFiscalRules.write(orgId, actor, expectedVersion, "REVOKED", approval, owner);
  }
  private static async write(orgId: string, actor: string, expectedVersion: number, status: string, approval: z.infer<typeof OrganizationRuleApprovalSchema>, owner: Awaited<ReturnType<typeof TenantAccessService.directOwnerAuthority>>) {
    const version = expectedVersion + 1;
    const row = { orgId, version, status, approval, digest: hash(canonical(approval)), actor, timestamp: new Date().toISOString() };
    admission(row, 131072);
    try { await dynamoClient.send(new TransactWriteItemsCommand({ TransactItems: [owner,
      { Put: { TableName: table(), Item: marshall({ ...key(orgId, K.organizationFiscalRulesCurrentSK()), ...row, entityType: "PLATFORM_FISCAL_RULES_CURRENT" }),
        ConditionExpression: expectedVersion === 0 ? "attribute_not_exists(PK)" : "#version = :version",
        ...(expectedVersion ? { ExpressionAttributeNames: { "#version": "version" }, ExpressionAttributeValues: marshall({ ":version": expectedVersion }) } : {}) } },
      { Put: { TableName: table(), Item: marshall({ ...key(orgId, K.organizationFiscalRulesRevisionSK(status === "APPROVED" ? approval.approvalReference : randomUUID())), ...row, entityType: "PLATFORM_FISCAL_RULES_REVISION" }), ConditionExpression: "attribute_not_exists(PK)" } } ] })); } catch (error) {
      if ((error as Error).name === "TransactionCanceledException") throw new AppError(409, "PLATFORM_FISCAL_CONFLICT");
      throw error;
    }
  }
}
