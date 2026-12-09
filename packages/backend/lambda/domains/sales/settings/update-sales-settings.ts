import { UpdateSalesSettingsRequestSchema } from "@liass-ohada/shared/sales";
import { createHandler } from "@/lambda/shared/middleware/handler-wrapper";
import { SalesSettingsService } from "./sales-settings-service";

export const handler = createHandler(
  UpdateSalesSettingsRequestSchema,
  async (input, { orgId, i18n }) => ({
    message: i18n.getMessage("SUCCESS_SALES_SETTINGS_UPDATED"),
    data: await SalesSettingsService.update(orgId, input),
  }),
  {
    action: "PATCH /sales/settings",
    permission: "SALES_WRITE",
    productCode: "SALES",
  },
);
