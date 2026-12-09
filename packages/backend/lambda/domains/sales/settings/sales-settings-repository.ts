import { GetItemCommand, TransactWriteItem, UpdateItemCommand } from "@aws-sdk/client-dynamodb";
import { marshall, unmarshall } from "@aws-sdk/util-dynamodb";
import {
  SalesSettings,
  SalesSettingsSchema,
  SalesSettingsStoredSchema,
} from "@liass-ohada/shared/sales";
import { z } from "zod";
import { config, dynamoClient } from "@/lambda/shared/dynamo-client";
import { KeyFactory } from "@/lambda/shared/key-builder";

export const SalesSettingsItemSchema = SalesSettingsStoredSchema.extend({
  PK: z.string().min(1),
  SK: z.literal("SETTINGS#SALES"),
  entityType: z.literal("SALES_SETTINGS"),
}).strict();

export type SalesSettingsItem = z.infer<typeof SalesSettingsItemSchema>;

const toSalesSettings = (item: SalesSettingsItem): SalesSettings =>
  SalesSettingsSchema.parse({
    orgId: item.orgId,
    defaultCurrency: item.defaultCurrency,
    enabledCurrencies: item.enabledCurrencies,
    version: item.version,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  });

export class SalesSettingsRepository {
  static buildItem(input: SalesSettings): SalesSettingsItem {
    return SalesSettingsItemSchema.parse({
      ...input,
      PK: KeyFactory.orgKey(input.orgId),
      SK: KeyFactory.salesSettingsSK(),
      entityType: "SALES_SETTINGS",
    });
  }

  static buildPutIfAbsentTransaction(
    input: SalesSettings,
  ): TransactWriteItem {
    const item = this.buildItem(input);
    return {
      Put: {
        TableName: config.TABLE_NAME,
        Item: marshall(item),
        ConditionExpression:
          "attribute_not_exists(PK) AND attribute_not_exists(SK)",
      },
    };
  }

  static async getSalesSettings(orgId: string): Promise<SalesSettings | null> {
    const response = await dynamoClient.send(
      new GetItemCommand({
        TableName: config.TABLE_NAME,
        Key: {
          PK: { S: KeyFactory.orgKey(orgId) },
          SK: { S: KeyFactory.salesSettingsSK() },
        },
        ConsistentRead: true,
      }),
    );

    if (!response.Item) {
      return null;
    }

    return toSalesSettings(
      SalesSettingsItemSchema.parse(unmarshall(response.Item)),
    );
  }

  static async update(input: {
    orgId: string;
    defaultCurrency: string;
    enabledCurrencies: string[];
    expectedVersion: number;
    updatedAt: string;
  }): Promise<SalesSettings> {
    const key = {
      PK: { S: KeyFactory.orgKey(input.orgId) },
      SK: { S: KeyFactory.salesSettingsSK() },
    };
    const response = await dynamoClient.send(new UpdateItemCommand({
      TableName: config.TABLE_NAME,
      Key: key,
      UpdateExpression: "SET defaultCurrency = :defaultCurrency, enabledCurrencies = :enabledCurrencies, #version = :nextVersion, updatedAt = :updatedAt",
      ConditionExpression: "#version = :expectedVersion AND orgId = :orgId AND entityType = :entityType",
      ExpressionAttributeNames: { "#version": "version" },
      ExpressionAttributeValues: marshall({
        ":defaultCurrency": input.defaultCurrency,
        ":enabledCurrencies": input.enabledCurrencies,
        ":expectedVersion": input.expectedVersion,
        ":nextVersion": input.expectedVersion + 1,
        ":updatedAt": input.updatedAt,
        ":orgId": input.orgId,
        ":entityType": "SALES_SETTINGS",
      }),
      ReturnValues: "ALL_NEW",
    }));
    if (!response.Attributes) throw new Error("Sales settings update returned no attributes");
    return toSalesSettings(SalesSettingsItemSchema.parse(unmarshall(response.Attributes)));
  }
}
