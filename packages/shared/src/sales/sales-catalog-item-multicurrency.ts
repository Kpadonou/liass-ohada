import { z } from "zod";
import {
  SalesCatalogItemSchema as V1ItemSchema,
  CreateSalesCatalogItemRequestSchema as V1CreateSchema,
  UpdateSalesCatalogItemRequestSchema as V1UpdateSchema,
  SalesCatalogItemListResponseSchema as V1ListResponseSchema,
  SalesReferenceSellingPriceSchema,
} from "./sales-catalog-item";

const AdditionalSellingPricesSchema = z.array(SalesReferenceSellingPriceSchema).max(29).optional();
const uniqueCurrencies = (value: { referenceSellingPrice?: { currency: string } | null; additionalSellingPrices?: Array<{ currency: string }> }, context: z.RefinementCtx) => {
  const currencies = [
    ...(value.referenceSellingPrice ? [value.referenceSellingPrice.currency] : []),
    ...(value.additionalSellingPrices ?? []).map((price) => price.currency),
  ];
  if (new Set(currencies).size !== currencies.length) {
    context.addIssue({ code: "custom", path: ["additionalSellingPrices"], message: "Selling prices must use distinct currencies" });
  }
};

export const SalesCatalogItemSchema = V1ItemSchema.extend({ additionalSellingPrices: AdditionalSellingPricesSchema }).superRefine(uniqueCurrencies);
export const CreateSalesCatalogItemRequestSchema = V1CreateSchema.extend({ additionalSellingPrices: AdditionalSellingPricesSchema }).superRefine(uniqueCurrencies);
export const UpdateSalesCatalogItemRequestSchema = V1UpdateSchema.safeExtend({ additionalSellingPrices: AdditionalSellingPricesSchema }).superRefine(uniqueCurrencies);
export const SalesCatalogItemListResponseSchema = V1ListResponseSchema.extend({ items: z.array(SalesCatalogItemSchema) });

export {
  SalesCatalogItemTypeSchema,
  SalesCatalogItemIdRequestSchema,
  SalesCatalogItemLifecycleRequestSchema,
  ListSalesCatalogItemsRequestSchema,
  SalesReferenceSellingPriceSchema,
  SalesCatalogFiscalClassificationSchema,
} from "./sales-catalog-item";
export type {
  SalesCatalogItemType,
  SalesCatalogItemLifecycleRequest,
  ListSalesCatalogItemsRequest,
} from "./sales-catalog-item";
export type SalesCatalogItem = z.infer<typeof SalesCatalogItemSchema>;
export type CreateSalesCatalogItemRequest = z.infer<typeof CreateSalesCatalogItemRequestSchema>;
export type UpdateSalesCatalogItemRequest = z.infer<typeof UpdateSalesCatalogItemRequestSchema>;
export type SalesCatalogItemListResponse = z.infer<typeof SalesCatalogItemListResponseSchema>;
