import { publicSalesResponse } from "./public-sales-response";
import {
  SalesInvoiceIdRequestSchema,
  UpdateSalesInvoiceRequestSchema,
} from "@liass-ohada/shared/sales";
import { createHandler } from "@/lambda/shared/middleware/handler-wrapper";
import { withSalesErrorTranslations } from "../sales-error-translations";
import { SalesInvoiceService } from "./sales-invoice-service";

const UpdateSalesInvoiceRouteSchema =
  UpdateSalesInvoiceRequestSchema.safeExtend({
    invoiceId: SalesInvoiceIdRequestSchema.shape.invoiceId,
  }).refine(
    (request) =>
      Object.keys(request).some(
        (field) => field !== "expectedVersion" && field !== "invoiceId",
      ),
    { message: "At least one invoice field is required" },
  );

export const handler = withSalesErrorTranslations(
  createHandler(
    UpdateSalesInvoiceRouteSchema,
    async ({ invoiceId, ...request }, { orgId, userId, i18n }) => ({
      message: i18n.getMessage("SUCCESS_SALES_INVOICE_UPDATED"),
      data: publicSalesResponse(
        await SalesInvoiceService.update(orgId, userId, invoiceId, request),
      ),
    }),
    {
      action: "PATCH /sales/invoices/{invoiceId}",
      permission: "SALES_WRITE",
      productCode: "SALES",
    },
  ),
);
