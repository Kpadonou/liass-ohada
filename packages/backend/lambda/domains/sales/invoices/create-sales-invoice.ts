import { publicSalesResponse } from "./public-sales-response";
import { CreateSalesInvoiceRequestSchema } from "@liass-ohada/shared/sales";
import { createHandler } from "@/lambda/shared/middleware/handler-wrapper";
import { withSalesErrorTranslations } from "../sales-error-translations";
import { SalesInvoiceService } from "./sales-invoice-service";

export const handler = withSalesErrorTranslations(
  createHandler(
    CreateSalesInvoiceRequestSchema,
    async (data, { orgId, userId, i18n }) => ({
      message: i18n.getMessage("SUCCESS_SALES_INVOICE_CREATED"),
      data: publicSalesResponse(
        await SalesInvoiceService.create(orgId, userId, data),
      ),
    }),
    {
      action: "POST /sales/invoices",
      permission: "SALES_WRITE",
      productCode: "SALES",
    },
  ),
);
