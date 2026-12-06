import { z } from 'zod';
import {
  SalesInvoiceMoneySchema,
  SalesInvoiceQuantitySchema,
  SalesInvoiceTaxRateSchema,
  SalesInvoiceUnitPriceSchema,
} from './sales-invoice';
import { SalesCatalogFiscalClassificationSchema } from './sales-catalog-item';

/** Draft financial intent. Issued snapshots continue to use SalesInvoiceLineSchema. */
const commercialFields = {
  description: z.string().trim().min(1).max(2000),
  quantity: SalesInvoiceQuantitySchema,
  unitPrice: SalesInvoiceUnitPriceSchema,
  currency: z.string().regex(/^[A-Z]{3}$/),
  subtotal: SalesInvoiceMoneySchema,
};

export const SalesResolvedDraftFinancialStateSchema = z.object({
  ...commercialFields,
  status: z.literal('RESOLVED'),
  taxRate: SalesInvoiceTaxRateSchema,
  taxAmount: SalesInvoiceMoneySchema,
  total: SalesInvoiceMoneySchema,
}).strict();

export const SalesPendingDraftFinancialStateSchema = z.object({
  ...commercialFields,
  status: z.literal('PENDING_RULE'),
  fiscalClassification: SalesCatalogFiscalClassificationSchema,
  taxRate: z.null(),
  taxAmount: z.null(),
  total: z.null(),
}).strict();

export const SalesDraftFinancialStateSchema = z.discriminatedUnion('status', [
  SalesResolvedDraftFinancialStateSchema,
  SalesPendingDraftFinancialStateSchema,
]);
export type SalesDraftFinancialState = z.infer<typeof SalesDraftFinancialStateSchema>;
