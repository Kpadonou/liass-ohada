import { GetItemCommand, UpdateItemCommand } from "@aws-sdk/client-dynamodb";
import { marshall, unmarshall } from "@aws-sdk/util-dynamodb";
import { SalesSettingsSchema, SalesSettingsStoredSchema, type SalesSettings } from "@liass-ohada/shared/sales-multicurrency";
import { z } from "zod";
import { config, dynamoClient } from "@/lambda/shared/dynamo-client";
import { KeyFactory } from "@/lambda/shared/key-builder";

const ItemSchema = SalesSettingsStoredSchema.extend({
  PK: z.string().min(1),
  SK: z.literal("SETTINGS#SALES"),
  entityType: z.literal("SALES_SETTINGS"),
}).strict();

export class SalesSettingsMulticurrencyRepository {
  static async getSalesSettings(orgId: string): Promise<SalesSettings | null> {
    const response = await dynamoClient.send(new GetItemCommand({
      TableName: config.TABLE_NAME,
      Key: { PK: { S: KeyFactory.orgKey(orgId) }, SK: { S: KeyFactory.salesSettingsSK() } },
      ConsistentRead: true,
    }));
    if (!response.Item) return null;
    const item = ItemSchema.parse(unmarshall(response.Item));
    return SalesSettingsSchema.parse({ orgId: item.orgId, defaultCurrency: item.defaultCurrency,
      enabledCurrencies: item.enabledCurrencies, version: item.version, createdAt: item.createdAt, updatedAt: item.updatedAt });
  }

  static async update(input: { orgId: string; defaultCurrency: string; enabledCurrencies: string[]; expectedVersion: number; updatedAt: string }): Promise<SalesSettings> {
    const response = await dynamoClient.send(new UpdateItemCommand({
      TableName: config.TABLE_NAME,
      Key: { PK: { S: KeyFactory.orgKey(input.orgId) }, SK: { S: KeyFactory.salesSettingsSK() } },
      UpdateExpression: "SET defaultCurrency = :defaultCurrency, enabledCurrencies = :enabledCurrencies, #version = :nextVersion, updatedAt = :updatedAt",
      ConditionExpression: "#version = :expectedVersion AND orgId = :orgId AND entityType = :entityType",
      ExpressionAttributeNames: { "#version": "version" },
      ExpressionAttributeValues: marshall({
        ":defaultCurrency": input.defaultCurrency, ":enabledCurrencies": input.enabledCurrencies,
        ":expectedVersion": input.expectedVersion, ":nextVersion": input.expectedVersion + 1,
        ":updatedAt": input.updatedAt, ":orgId": input.orgId, ":entityType": "SALES_SETTINGS",
      }),
      ReturnValues: "ALL_NEW",
    }));
    if (!response.Attributes) throw new Error("Sales settings update returned no attributes");
    const item = ItemSchema.parse(unmarshall(response.Attributes));
    return SalesSettingsSchema.parse({ orgId: item.orgId, defaultCurrency: item.defaultCurrency,
      enabledCurrencies: item.enabledCurrencies, version: item.version, createdAt: item.createdAt, updatedAt: item.updatedAt });
  }
}
