import {
  AttributeValue,
  QueryCommand,
  TransactWriteItem,
  TransactWriteItemsCommand,
} from "@aws-sdk/client-dynamodb";
import { marshall, unmarshall } from "@aws-sdk/util-dynamodb";
import {
  CabinetDossierSummary,
  CabinetDossierSummarySchema,
  Organization,
  OrganizationSchema,
  WorkspaceSummary,
} from "@liass-ohada/shared/shared";
import { z } from "zod";
import { config, dynamoClient } from "../dynamo-client";
import { KeyFactory } from "../key-builder";

export const CabinetClientDossierItemSchema = z
  .object({
    PK: z.string().min(1),
    SK: z.string().min(1),
    entityType: z.literal("CABINET_DOSSIER"),
    cabinetId: z.string().min(1),
    orgId: z.string().min(1),
    displayName: z.string().min(1),
    country: z.string().min(1),
    accountingFramework: z.string().min(1),
    status: z.literal("ACTIVE"),
    relationship: z.literal("CLIENT"),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    GSI1PK: z.string().min(1),
    GSI1SK: z.string().min(1),
  })
  .strict();

export const CabinetClientOrganizationItemSchema = OrganizationSchema.extend({
  PK: z.string().min(1),
  SK: z.string().min(1),
  entityType: z.literal("ORGANIZATION"),
  ownerUserId: z.string().min(1),
});

export const CabinetClientUserOrgAccessItemSchema = z
  .object({
    PK: z.string().min(1),
    SK: z.string().min(1),
    entityType: z.literal("USER_ORG_ACCESS"),
    orgId: z.string().min(1),
    userId: z.string().min(1),
    role: z.literal("OWNER"),
    status: z.literal("ACTIVE"),
    accessSource: z.literal("CABINET"),
    cabinetId: z.string().min(1),
    displayName: z.string().min(1),
    workspaceType: z.literal("COMPANY"),
    country: z.string().min(1),
    accountingFramework: z.string().min(1),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    GSI6PK: z.string().min(1),
    GSI6SK: z.string().min(1),
  })
  .strict();

export type CabinetClientDossierItem = z.infer<
  typeof CabinetClientDossierItemSchema
>;
export type CabinetClientOrganizationItem = z.infer<
  typeof CabinetClientOrganizationItemSchema
>;
export type CabinetClientUserOrgAccessItem = z.infer<
  typeof CabinetClientUserOrgAccessItemSchema
>;

interface CreateClientDossierItemsInput {
  accountingSettingsWrite: TransactWriteItem;
  productAccessWrites: TransactWriteItem[];
  userId: string;
  cabinetId: string;
  organization: Organization;
  workspace: WorkspaceSummary;
}

export interface CabinetDossierDashboardRecord {
  orgId: string;
}

export interface CabinetDossierDashboardPage {
  items: CabinetDossierDashboardRecord[];
  nextCursor?: string;
}

const putIfAbsent = (
  item:
    | CabinetClientDossierItem
    | CabinetClientOrganizationItem
    | CabinetClientUserOrgAccessItem,
): TransactWriteItem => ({
  Put: {
    TableName: config.TABLE_NAME,
    Item: marshall(item, { removeUndefinedValues: true }),
    ConditionExpression: "attribute_not_exists(PK) AND attribute_not_exists(SK)",
  },
});

function dossierSummaryFromItem(item: Record<string, unknown>) {
  return CabinetDossierSummarySchema.safeParse({
    orgId: item.orgId,
    displayName: item.displayName,
    country: item.country,
    accountingFramework: item.accountingFramework,
    status: item.status,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  });
}

function encodeCursor(key?: Record<string, AttributeValue>): string | undefined {
  return key
    ? Buffer.from(JSON.stringify(key), "utf8").toString("base64url")
    : undefined;
}

function decodeCursor(cursor?: string): Record<string, AttributeValue> | undefined {
  if (!cursor) return undefined;
  try {
    const value = JSON.parse(
      Buffer.from(cursor, "base64url").toString("utf8"),
    ) as Record<string, AttributeValue>;
    if (!value || typeof value !== "object") {
      throw new Error("Invalid cursor");
    }
    return value;
  } catch {
    throw new Error("Invalid cursor");
  }
}

export class CabinetDossierRepository {
  static async listClientDossiersForDashboard(input: {
    cabinetId: string;
    cabinetOrgId: string;
    cursor?: string;
    limit: number;
  }): Promise<CabinetDossierDashboardPage> {
    const gsiPk = KeyFactory.cabinetDossierGSI_PK(input.cabinetId);
    const cursor = decodeCursor(input.cursor);
    if (cursor && cursor.GSI1PK?.S !== gsiPk) {
      throw new Error("Invalid cursor");
    }
    const response = await dynamoClient.send(
      new QueryCommand({
        TableName: config.TABLE_NAME,
        IndexName: config.GSI1,
        KeyConditionExpression: "GSI1PK = :pk AND begins_with(GSI1SK, :skPrefix)",
        ExpressionAttributeValues: {
          ":pk": { S: gsiPk },
          ":skPrefix": { S: "DOSSIER#" },
        },
        ExclusiveStartKey: cursor,
        Limit: input.limit,
      }),
    );

    return {
      items: (response.Items ?? [])
        .map((item) => unmarshall(item))
        .filter(
          (item) =>
            item.entityType === "CABINET_DOSSIER" &&
            item.cabinetId === input.cabinetId &&
            item.orgId !== input.cabinetOrgId &&
            item.relationship !== "OWNED" &&
            item.status === "ACTIVE" &&
            typeof item.orgId === "string",
        )
        .map((item) => ({ orgId: item.orgId as string })),
      nextCursor: encodeCursor(response.LastEvaluatedKey),
    };
  }

  static async listClientDossiers({
    cabinetId,
    cabinetOrgId,
  }: {
    cabinetId: string;
    cabinetOrgId: string;
  }): Promise<CabinetDossierSummary[]> {
    const response = await dynamoClient.send(
      new QueryCommand({
        TableName: config.TABLE_NAME,
        IndexName: config.GSI1,
        KeyConditionExpression: "GSI1PK = :pk AND begins_with(GSI1SK, :skPrefix)",
        ExpressionAttributeValues: {
          ":pk": { S: KeyFactory.cabinetDossierGSI_PK(cabinetId) },
          ":skPrefix": { S: "DOSSIER#" },
        },
      }),
    );

    return (response.Items || [])
      .map((item) => unmarshall(item))
      .filter(
        (item) =>
          item.entityType === "CABINET_DOSSIER" &&
          item.cabinetId === cabinetId &&
          item.orgId !== cabinetOrgId &&
          item.relationship !== "OWNED" &&
          item.status === "ACTIVE",
      )
      .map(dossierSummaryFromItem)
      .flatMap((result) => (result.success ? [result.data] : []))
      .sort((left, right) => left.displayName.localeCompare(right.displayName));
  }

  static async createClientDossierItems({
    accountingSettingsWrite,
    productAccessWrites,
    userId,
    cabinetId,
    organization,
  }: CreateClientDossierItemsInput): Promise<void> {
    const organizationPk = KeyFactory.orgKey(organization.orgId);
    const organizationItem = CabinetClientOrganizationItemSchema.parse({
      ...organization,
      PK: organizationPk,
      SK: KeyFactory.organizationSK(),
      entityType: "ORGANIZATION",
      ownerUserId: userId,
    });
    const accessItem = CabinetClientUserOrgAccessItemSchema.parse({
      PK: organizationPk,
      SK: KeyFactory.orgUserAccessSK(userId),
      entityType: "USER_ORG_ACCESS",
      orgId: organization.orgId,
      userId,
      role: "OWNER",
      status: "ACTIVE",
      accessSource: "CABINET",
      cabinetId,
      displayName: organization.name,
      workspaceType: "COMPANY",
      country: organization.country,
      accountingFramework: organization.accountingFramework,
      createdAt: organization.createdAt,
      updatedAt: organization.updatedAt,
      GSI6PK: KeyFactory.userWorkspacesPK(userId),
      GSI6SK: KeyFactory.userWorkspaceSK("ACTIVE", organization.orgId),
    });
    const dossierItem = CabinetClientDossierItemSchema.parse({
      PK: KeyFactory.cabinetPK(cabinetId),
      SK: KeyFactory.cabinetDossierSK(organization.orgId),
      entityType: "CABINET_DOSSIER",
      cabinetId,
      orgId: organization.orgId,
      displayName: organization.name,
      country: organization.country,
      accountingFramework: organization.accountingFramework,
      status: "ACTIVE",
      relationship: "CLIENT",
      createdAt: organization.createdAt,
      updatedAt: organization.updatedAt,
      GSI1PK: KeyFactory.cabinetDossierGSI_PK(cabinetId),
      GSI1SK: KeyFactory.cabinetDossierGSI_SK(organization.orgId),
    });

    await dynamoClient.send(
      new TransactWriteItemsCommand({
        TransactItems: [
          putIfAbsent(organizationItem),
          putIfAbsent(accessItem),
          putIfAbsent(dossierItem),
          ...productAccessWrites,
          accountingSettingsWrite,
        ],
      }),
    );
  }
}
