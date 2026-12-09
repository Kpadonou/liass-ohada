import { UpdateSalesSettingsRequestSchema, type CurrencyCode } from "@liass-ohada/shared/sales-multicurrency";
import { AppError } from "@/lambda/shared/app-error";
import { resolveSalesCurrency, listSupportedSalesCurrencies } from "../invoices/sales-currency";
import { SalesSettingsMulticurrencyRepository } from "./sales-settings-multicurrency-repository";

export class SalesSettingsMulticurrencyService {
  static async getSalesSettings(orgId: string) {
    return SalesSettingsMulticurrencyRepository.getSalesSettings(orgId);
  }

  static async getSalesSettingsResponse(orgId: string) {
    const settings = await this.getSalesSettings(orgId);
    if (!settings) throw new AppError(409, "SALES_SETTINGS_NOT_FOUND");
    return { settings, availableCurrencies: listSupportedSalesCurrencies() };
  }

  static async update(orgId: string, input: unknown) {
    const request = UpdateSalesSettingsRequestSchema.parse(input);
    for (const currency of request.enabledCurrencies as CurrencyCode[]) resolveSalesCurrency(currency);
    try {
      return await SalesSettingsMulticurrencyRepository.update({ ...request, orgId, updatedAt: new Date().toISOString() });
    } catch (error) {
      if ((error as { name?: string } | undefined)?.name === "ConditionalCheckFailedException") {
        throw new AppError(409, "SALES_SETTINGS_VERSION_CONFLICT");
      }
      throw error;
    }
  }
}
