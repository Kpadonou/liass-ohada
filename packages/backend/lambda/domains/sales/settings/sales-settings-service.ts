import { TransactWriteItem } from "@aws-sdk/client-dynamodb";
import {
  CurrencyCode,
  SalesSettings,
  SalesSettingsSchema,
  UpdateSalesSettingsRequestSchema,
} from "@liass-ohada/shared/sales-settings";
import { z } from "zod";
import { SalesSettingsRepository } from "./sales-settings-repository";
import { resolveSalesCurrency, listSupportedSalesCurrencies } from "../invoices/sales-currency";
import { AppError } from "@/lambda/shared/app-error";

const OrganizationIdSchema = z.string().min(1);

export class SalesSettingsService {
  static buildActivationWrite(input: {
    defaultCurrency: CurrencyCode;
    orgId: string;
    timestamp: string;
  }): TransactWriteItem {
    return SalesSettingsRepository.buildPutIfAbsentTransaction(
      SalesSettingsSchema.parse({
        orgId: OrganizationIdSchema.parse(input.orgId),
        defaultCurrency: input.defaultCurrency,
        enabledCurrencies: [input.defaultCurrency],
        version: 1,
        createdAt: input.timestamp,
        updatedAt: input.timestamp,
      }),
    );
  }

  static async getSalesSettings(
    orgId: string,
  ): Promise<SalesSettings | null> {
    return SalesSettingsRepository.getSalesSettings(
      OrganizationIdSchema.parse(orgId),
    );
  }

  static async getSalesSettingsResponse(orgId: string) {
    const settings = await this.getSalesSettings(orgId);
    if (!settings) throw new AppError(409, "SALES_SETTINGS_NOT_FOUND");
    return { settings, availableCurrencies: listSupportedSalesCurrencies() };
  }

  static async update(orgId: string, input: unknown): Promise<SalesSettings> {
    const tenantId = OrganizationIdSchema.parse(orgId);
    const request = UpdateSalesSettingsRequestSchema.parse(input);
    for (const currency of request.enabledCurrencies) resolveSalesCurrency(currency);
    const now = new Date().toISOString();
    try {
      return await SalesSettingsRepository.update({ ...request, orgId: tenantId, updatedAt: now });
    } catch (error) {
      if ((error as { name?: string } | undefined)?.name === "ConditionalCheckFailedException") {
        throw new AppError(409, "SALES_SETTINGS_VERSION_CONFLICT");
      }
      throw error;
    }
  }
}
