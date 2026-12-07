import {
  ProductRolesSchema,
  type ProductRoles,
} from "@liass-ohada/shared/shared";
import {
  GetItemCommand,
  type TransactWriteItem,
} from "@aws-sdk/client-dynamodb";
import { unmarshall } from "@aws-sdk/util-dynamodb";
import type { WorkspaceSummary } from "@liass-ohada/shared/shared";
import type { CabinetRole } from "@liass-ohada/shared/shared";
import { AppError } from "../app-error";
import { config, dynamoClient } from "../dynamo-client";
import { KeyFactory } from "../key-builder";
import { resolveCabinetRole } from "../cabinet-role";
import { OnboardingRepository } from "../repositories/onboarding-repository";

export interface TenantAccess {
  productRoles?: ProductRoles;
  accountingAccessMode?: "READ_WRITE" | "READ_ONLY";
  role?: string;
  cabinetRole?: CabinetRole;
  cabinetId?: string;
  accessSource?: string;
  displayName?: string;
  workspaceType?: "COMPANY" | "ACCOUNTING_FIRM";
  workspaceOrgId?: string;
  country?: string;
  accountingFramework?: string;
}

interface AssertUserCanAccessOrgInput {
  orgId: string;
  userId: string;
}

export class TenantAccessService {
  static async assertUserCanAccessOrg({
    orgId,
    userId,
  }: AssertUserCanAccessOrgInput): Promise<TenantAccess> {
    const response = await dynamoClient.send(
      new GetItemCommand({
        TableName: config.PLATFORM_TABLE_NAME,
        Key: {
          PK: { S: KeyFactory.orgKey(orgId) },
          SK: { S: KeyFactory.orgUserAccessSK(userId) },
        },
        ConsistentRead: true,
      }),
    );

    if (!response.Item) {
      throw new AppError(403, "ERROR_ORG_ACCESS_DENIED");
    }

    const access = unmarshall(response.Item);

    if (
      access.entityType !== "USER_ORG_ACCESS" ||
      access.orgId !== orgId ||
      access.userId !== userId ||
      access.status !== "ACTIVE"
    ) {
      throw new AppError(403, "ERROR_ORG_ACCESS_DENIED");
    }

    const productRoles = ProductRolesSchema.safeParse(access.productRoles);

    return {
      productRoles: productRoles.success ? productRoles.data : undefined,
      role: typeof access.role === "string" ? access.role : undefined,
      cabinetRole: resolveCabinetRole(access),
      cabinetId:
        typeof access.cabinetId === "string" ? access.cabinetId : undefined,
      accessSource:
        typeof access.accessSource === "string"
          ? access.accessSource
          : undefined,
      displayName:
        typeof access.displayName === "string" ? access.displayName : undefined,
      workspaceType:
        access.workspaceType === "COMPANY" ||
        access.workspaceType === "ACCOUNTING_FIRM"
          ? access.workspaceType
          : undefined,
      country: typeof access.country === "string" ? access.country : undefined,
      accountingFramework:
        typeof access.accountingFramework === "string"
          ? access.accountingFramework
          : undefined,
    };
  }

  /** Owner-controlled authorization fence for internal evidence publication. */
  static async directOwnerAuthority(
    orgId: string,
    userId: string,
  ): Promise<TransactWriteItem> {
    const a = await this.assertUserCanAccessOrg({ orgId, userId });
    if (
      a.role !== "OWNER" ||
      a.workspaceType !== "COMPANY" ||
      a.accessSource === "CABINET"
    )
      throw new AppError(403, "AUTHORITY_REVIEW_NOT_AUTHORIZED");
    return {
      ConditionCheck: {
        TableName: config.PLATFORM_TABLE_NAME,
        Key: {
          PK: { S: KeyFactory.orgKey(orgId) },
          SK: { S: KeyFactory.orgUserAccessSK(userId) },
        },
        ConditionExpression:
          "entityType = :type AND orgId = :org AND userId = :user AND #status = :active AND #role = :owner AND workspaceType = :company AND (attribute_not_exists(accessSource) OR accessSource <> :cabinet)",
        ExpressionAttributeNames: { "#status": "status", "#role": "role" },
        ExpressionAttributeValues: {
          ":type": { S: "USER_ORG_ACCESS" },
          ":org": { S: orgId },
          ":user": { S: userId },
          ":active": { S: "ACTIVE" },
          ":owner": { S: "OWNER" },
          ":company": { S: "COMPANY" },
          ":cabinet": { S: "CABINET" },
        },
      },
    };
  }

  static async getUserWorkspaces(userId: string): Promise<WorkspaceSummary[]> {
    return OnboardingRepository.listActiveUserWorkspaces(userId);
  }
}
