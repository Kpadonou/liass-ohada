import { z } from "zod";

const optionalTrimmedString = (maxLength: number) =>
  z.preprocess(
    (value) =>
      typeof value === "string" && value.trim().length === 0
        ? undefined
        : value,
    z.string().trim().min(1).max(maxLength).optional(),
  );

export const SalesCatalogItemTypeSchema = z.enum(["PRODUCT", "SERVICE"]);
/** User declaration only; never approved fiscal treatment evidence. Null clears it. */
export const SalesCatalogFiscalClassificationSchema = z.object({
  group: z.enum(["A", "B"]),
  status: z.literal("DECLARED"),
}).strict();

export const SalesReferenceSellingPriceSchema = z.object({
  amount: z.string().regex(/^(0|[1-9]\d{0,17})(\.\d{1,6})?$/),
  currency: z.string().regex(/^[A-Z]{3}$/),
}).strict();

const AdditionalSellingPricesSchema = z.array(SalesReferenceSellingPriceSchema).max(29).optional();
const uniqueSellingPriceCurrencies = (value: {
  referenceSellingPrice?: { currency: string } | null;
  additionalSellingPrices?: Array<{ currency: string }>;
}, context: z.RefinementCtx) => {
  const currencies = [
    ...(value.referenceSellingPrice ? [value.referenceSellingPrice.currency] : []),
    ...(value.additionalSellingPrices ?? []).map((price) => price.currency),
  ];
  if (new Set(currencies).size !== currencies.length) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['additionalSellingPrices'], message: 'Selling prices must use distinct currencies' });
  }
};

const mutableSalesCatalogItemFields = {
  referenceSellingPrice: SalesReferenceSellingPriceSchema.nullable().optional(),
  additionalSellingPrices: AdditionalSellingPricesSchema,
  itemType: SalesCatalogItemTypeSchema,
  name: z.string().trim().min(1).max(160),
  unit: optionalTrimmedString(80),
  fiscalClassification: SalesCatalogFiscalClassificationSchema.nullable().optional(),
};

export const SalesCatalogItemSchema = z
  .object({
    id: z.string().min(1),
    ...mutableSalesCatalogItemFields,
    isActive: z.boolean(),
    version: z.number().int().positive(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict()
  .superRefine(uniqueSellingPriceCurrencies);

export const CreateSalesCatalogItemRequestSchema = z
  .object({ ...mutableSalesCatalogItemFields,
    referenceSellingPrice: SalesReferenceSellingPriceSchema,
    unit: z.string().trim().min(1).max(80),
  })
  .strict()
  .superRefine(uniqueSellingPriceCurrencies);

export const UpdateSalesCatalogItemRequestSchema = z
  .object({
    referenceSellingPrice: mutableSalesCatalogItemFields.referenceSellingPrice,
    additionalSellingPrices: AdditionalSellingPricesSchema,
    expectedVersion: z.number().int().positive(),
    itemType: mutableSalesCatalogItemFields.itemType.optional(),
    name: mutableSalesCatalogItemFields.name.optional(),
    unit: mutableSalesCatalogItemFields.unit,
    fiscalClassification: mutableSalesCatalogItemFields.fiscalClassification,
  })
  .strict()
  .refine(
    (request) =>
      Object.keys(request).some((field) => field !== "expectedVersion"),
    { message: "At least one catalog item field is required" },
  );

export const SalesCatalogItemIdRequestSchema = z
  .object({ itemId: z.string().trim().min(1).max(200) })
  .strict();

export const SalesCatalogItemLifecycleRequestSchema =
  SalesCatalogItemIdRequestSchema.extend({
    expectedVersion: z.number().int().positive(),
  }).strict();

export const ListSalesCatalogItemsRequestSchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(50).optional(),
    cursor: z.string().min(1).optional(),
  })
  .strict();

export const SalesCatalogItemListResponseSchema = z
  .object({
    items: z.array(SalesCatalogItemSchema),
    nextCursor: z.string().min(1).optional(),
  })
  .strict();

export type SalesCatalogItemType = z.infer<
  typeof SalesCatalogItemTypeSchema
>;
export type SalesCatalogItem = z.infer<typeof SalesCatalogItemSchema>;
export type CreateSalesCatalogItemRequest = z.infer<
  typeof CreateSalesCatalogItemRequestSchema
>;
export type UpdateSalesCatalogItemRequest = z.infer<
  typeof UpdateSalesCatalogItemRequestSchema
>;
export type SalesCatalogItemLifecycleRequest = z.infer<
  typeof SalesCatalogItemLifecycleRequestSchema
>;
export type ListSalesCatalogItemsRequest = z.infer<
  typeof ListSalesCatalogItemsRequestSchema
>;
export type SalesCatalogItemListResponse = z.infer<
  typeof SalesCatalogItemListResponseSchema
>;
