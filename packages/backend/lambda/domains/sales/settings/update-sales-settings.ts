import { UpdateSalesSettingsRequestSchema } from "@liass-ohada/shared/sales-multicurrency";
import { createHandler } from "@/lambda/shared/middleware/handler-wrapper";
import { withSalesErrorTranslations } from "../sales-error-translations";
import { SalesSettingsMulticurrencyService } from "./sales-settings-multicurrency-service";

export const handler = withSalesErrorTranslations(
  createHandler(
    UpdateSalesSettingsRequestSchema,
    async (input, { orgId, i18n }) => ({
      message: i18n.getMessage("SUCCESS_SALES_SETTINGS_UPDATED"),
      data: await SalesSettingsMulticurrencyService.update(orgId, input),
    }),
    {
      action: "PATCH /sales/settings",
      permission: "SALES_WRITE",
      productCode: "SALES",
    },
  ),
);
