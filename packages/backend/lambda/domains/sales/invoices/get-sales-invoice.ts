import { salesFiscalStatus } from "../references/sales-fiscal-status";
import { publicSalesResponse } from "./public-sales-response";
import { SalesInvoiceIdRequestSchema } from "@liass-ohada/shared/sales";
import { createHandler } from "@/lambda/shared/middleware/handler-wrapper";
import { SalesInvoiceService } from "./sales-invoice-service";

export const handler = createHandler(
  SalesInvoiceIdRequestSchema,
  async ({ invoiceId }, { orgId, i18n }) => {
    const invoice = await SalesInvoiceService.get(orgId, invoiceId);
    const fiscalStatus = await salesFiscalStatus(orgId, invoice);
    return ({
    message: i18n.getMessage("SUCCESS_SALES_INVOICE_RETRIEVED"),
    data: publicSalesResponse({ ...invoice, ...(fiscalStatus ? { fiscalStatus } : {}) }),
  }); },
  {
    action: "GET /sales/invoices/{invoiceId}",
    permission: "SALES_READ",
    productCode: "SALES",
  },
);
