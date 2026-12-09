import { z } from "zod";
import { createHandler } from "@/lambda/shared/middleware/handler-wrapper";
import { SalesSettingsMulticurrencyService } from "./sales-settings-multicurrency-service";

export const handler = createHandler(
  z.object({}).strict(),
  async (_input, { orgId }) => ({ data: await SalesSettingsMulticurrencyService.getSalesSettingsResponse(orgId) }),
  {
    action: "GET /sales/settings",
    permission: "SALES_READ",
    productCode: "SALES",
  },
);
