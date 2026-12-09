import { salesTreatmentFields } from "./sales-treatment";
import { salesAuthorityFields } from "./sales-issuance-authority";
import { z } from "zod";
import { BeninPreparationInputSchema } from "../fiscal-compliance/preparation-input";
import { SalesCatalogFiscalClassificationSchema } from "./sales-catalog-item";
import { SalesCustomerAddressSchema } from "./sales-customer";
import { CurrencyCodeSchema } from "./sales-settings";

const decimalPattern = /^(?:0|[1-9]\d{0,17})(?:\.\d+)?$/;

const decimalString = (fractionDigits: number) =>
  z
    .string()
    .max(25)
    .regex(decimalPattern)
    .refine((value) => (value.split(".")[1]?.length ?? 0) <= fractionDigits, {
      message: `Must have at most ${fractionDigits} fractional digits`,
    });

const isPositiveDecimal = (value: string): boolean =>
  /[1-9]/.test(value.replace(".", ""));

const isAtMostOneHundred = (value: string): boolean => {
  const [whole] = value.split(".");
  return (
    Number(whole) < 100 ||
    (Number(whole) === 100 && /^100(?:\.0+)?$/.test(value))
  );
};

const optionalTrimmedString = (maxLength: number) =>
  z.preprocess(
    (value) =>
      typeof value === "string" && value.trim().length === 0
        ? undefined
        : value,
    z.string().trim().min(1).max(maxLength).optional(),
  );

export const SalesInvoiceQuantitySchema = decimalString(6).refine(
  isPositiveDecimal,
  { message: "Quantity must be greater than zero" },
);

export const SalesInvoiceUnitPriceSchema = decimalString(6);

export const SalesInvoiceTaxRateSchema = decimalString(4).refine(
  isAtMostOneHundred,
  { message: "Tax rate must be between zero and 100" },
);

/** Canonical JSON-safe monetary amount, expressed in the invoice currency. */
export const SalesInvoiceMoneySchema = z
  .string()
  .regex(/^(?:0|[1-9]\d*)(?:\.\d{1,4})?$/);

export const SalesInvoiceStatusSchema = z.enum(["DRAFT", "ISSUED"]);

export const SalesInvoiceIssueDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(
    (value) => {
      const [year, month, day] = value.split("-").map(Number);
      if (month < 1 || month > 12 || day < 1) return false;
      const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
      const daysInMonth = [
        31,
        leapYear ? 29 : 28,
        31,
        30,
        31,
        30,
        31,
        31,
        30,
        31,
        30,
        31,
      ];
      return day <= daysInMonth[month - 1];
    },
    { message: "Issue date must be a valid calendar date" },
  );

export const SalesInvoiceCustomerSnapshotSchema = z
  .object({
    name: z.string().trim().min(1).max(160),
    email: z.string().trim().max(254).email().optional(),
    phone: z.string().trim().min(1).max(40).optional(),
    taxIdentifier: z.string().trim().min(1).max(100).optional(),
    fiscalIdentity: z.object({ kind: z.literal("NO_IFU"), explicitlyDeclared: z.literal(true) }).strict().nullable().optional(),
    billingAddress: SalesCustomerAddressSchema.optional(),
  })
  .strict();

export const SalesInvoiceLineSchema = z
  .object({
    sellingPrice: z.object({ amount: SalesInvoiceUnitPriceSchema, taxBasis: z.literal("INCLUSIVE") }).strict().optional(),
    id: z.string().min(1),
    position: z.number().int().positive(),
    catalogItemId: z.string().min(1).optional(),
    catalogItemVersion: z.number().int().positive().optional(),
    fiscalClassification: SalesCatalogFiscalClassificationSchema.nullable().optional(),
    fiscalClassificationSource: z.object({ catalogItemId: z.string().min(1), catalogItemVersion: z.number().int().positive(), group: z.enum(["A", "B"]) }).strict().optional(),
    description: z.string().trim().min(1).max(2000),
    unit: z.string().trim().min(1).max(80).optional(),
    quantity: SalesInvoiceQuantitySchema,
    unitPrice: SalesInvoiceUnitPriceSchema,
    taxRate: SalesInvoiceTaxRateSchema,
    subtotal: SalesInvoiceMoneySchema,
    taxAmount: SalesInvoiceMoneySchema,
    total: SalesInvoiceMoneySchema,
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

// Drafts may retain commercially complete lines while an approved rule is unavailable.
// Issued lines deliberately keep the original, fully calculated contract.
const draftLineMetadata = SalesInvoiceLineSchema.omit({
  taxRate: true, subtotal: true, taxAmount: true, total: true,
});
export const SalesResolvedDraftLineSchema = draftLineMetadata.extend({
  taxResolution: z.literal("RESOLVED").optional(),
  taxRate: SalesInvoiceTaxRateSchema,
  subtotal: SalesInvoiceMoneySchema,
  taxAmount: SalesInvoiceMoneySchema,
  total: SalesInvoiceMoneySchema,
}).strict();
export const SalesPendingRuleDraftLineSchema = draftLineMetadata.extend({
  taxResolution: z.literal("PENDING_RULE"),
  fiscalClassification: SalesCatalogFiscalClassificationSchema,
  taxRate: z.null(),
  subtotal: SalesInvoiceMoneySchema,
  taxAmount: z.null(),
  total: z.null(),
}).strict();
export const SalesPendingInclusiveDraftLineSchema = draftLineMetadata.extend({
  taxResolution: z.literal("PENDING_RULE_TTC"),
  sellingPrice: z.object({ amount: SalesInvoiceUnitPriceSchema, taxBasis: z.literal("INCLUSIVE") }).strict(),
  fiscalClassification: SalesCatalogFiscalClassificationSchema,
  taxRate: z.null(), subtotal: z.null(), taxAmount: z.null(), total: SalesInvoiceMoneySchema,
}).strict();
export const SalesDraftInvoiceLineSchema = z.union([
  SalesResolvedDraftLineSchema, SalesPendingRuleDraftLineSchema, SalesPendingInclusiveDraftLineSchema,
]);

export const SalesFiscalReceiptEvidenceSchema = z.object({
  dateTime: z.string().min(1).max(500),
  qrCode: z.string().min(1).max(4096),
  codeMECeFDGI: z.string().min(1).max(500),
  counters: z.string().min(1).max(500),
  nim: z.string().min(1).max(500),
}).strict();
export const SalesFiscalStatusSchema = z.object({
  status: z.enum(["PENDING", "PREPARED", "BLOCKED", "CONFIRMED"]),
  diagnostics: z.array(z.enum(["PAYMENT_REQUIRED", "BUYER_REQUIRED", "OPERATOR_REQUIRED", "SETTINGS_REQUIRED", "RETRY_REQUIRED", "PROVIDER_DISABLED", "EVIDENCE_INVALID", "RECOVERY_REQUIRED", "RECONCILIATION_MISMATCH", "EXECUTION_REJECTED"])),
  environment: z.literal("TEST"),
  providerStatus: z.enum(["NOT_STARTED", "RESERVED", "CREATE_IN_FLIGHT", "CREATED", "CONFIRM_IN_FLIGHT", "CONFIRMED", "UNKNOWN_OUTCOME", "FAILED", "CANCEL_IN_FLIGHT", "CANCELLED"]).optional(),
  evidenceOrigin: z.literal("DGI_TEST").nullable().optional(),
  total: z.number().int().safe().nonnegative().nullable().optional(),
  mismatchFields: z.array(z.string().min(1).max(200)).max(20).optional(),
  uncertainOperation: z.enum(["CREATE", "CONFIRM"]).nullable().optional(),
  recoveryCommandId: z.string().min(1).max(200).nullable().optional(),
  activationAvailable: z.boolean().optional(),
  receipt: SalesFiscalReceiptEvidenceSchema.optional(),
}).strict();
export const SalesFiscalExecutionRequestSchema = z.object({ commandId: z.string().uuid() }).strict();
export const SalesFiscalRecoveryRequestSchema = z.object({ commandId: z.string().min(1).max(200), executionStopped: z.literal(true) }).strict();
export const SalesDraftSaveSchema = z.object({ requestId: z.string().uuid(), resultingVersion: z.number().int().positive(), requestHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
const invoiceHeaderFields = {
  draftSave: SalesDraftSaveSchema.optional(),
  draftIssueDate: SalesInvoiceIssueDateSchema.optional(),
  fiscalOperatorSnapshot: z.object({ id: z.string().min(1).max(200), name: z.string().trim().min(1).max(160) }).strict().optional(),
  fiscalStatus: SalesFiscalStatusSchema.optional(),
  fiscalPreparationIntent: z.object({ commandId: z.string().uuid(), requestedBy: z.string().min(1), preparation: BeninPreparationInputSchema.optional(), automatic: z.literal(true).optional(), status: z.literal("PENDING").optional() }).strict().optional(),
  ...salesAuthorityFields,
  ...salesTreatmentFields,
  id: z.string().min(1),
  currency: CurrencyCodeSchema,
  customerId: z.string().min(1).optional(),
  customerSnapshot: SalesInvoiceCustomerSnapshotSchema.optional(),
  subtotal: SalesInvoiceMoneySchema,
  taxTotal: SalesInvoiceMoneySchema,
  total: SalesInvoiceMoneySchema,
  lineCount: z.number().int().min(0).max(100),
  version: z.number().int().positive(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
};

const SalesInvoiceBaseSchema = z
  .object({
    ...invoiceHeaderFields,
    lines: z.array(SalesInvoiceLineSchema).max(100),
  })
  .strict();

const lineCountMatches = (invoice: { lineCount: number; lines: unknown[] }) =>
  invoice.lineCount === invoice.lines.length;

const customerSnapshotMatches = (invoice: {
  customerId?: string;
  customerSnapshot?: unknown;
}) =>
  (invoice.customerId === undefined) ===
  (invoice.customerSnapshot === undefined);

export const SalesDraftInvoiceSchema = SalesInvoiceBaseSchema.extend({
  status: z.literal("DRAFT"),
  taxResolution: z.enum(["RESOLVED", "PENDING_RULE", "PENDING_RULE_TTC"]).optional(),
  subtotal: SalesInvoiceMoneySchema.nullable(),
  taxTotal: SalesInvoiceMoneySchema.nullable(),
  total: SalesInvoiceMoneySchema.nullable(),
  lines: z.array(SalesDraftInvoiceLineSchema).max(100),
})
  .strict()
  .refine(lineCountMatches, {
    message: "Invoice line count must match lines",
    path: ["lineCount"],
  })
  .refine(customerSnapshotMatches, {
    message: "Customer id and snapshot must be present together",
    path: ["customerSnapshot"],
  })
  .refine((invoice) => (invoice.taxResolution ?? "RESOLVED") === (invoice.lines.some(line => line.taxResolution === "PENDING_RULE_TTC") ? "PENDING_RULE_TTC" : invoice.lines.some(line => line.taxResolution === "PENDING_RULE") ? "PENDING_RULE" : "RESOLVED") &&
    (invoice.taxResolution === "PENDING_RULE_TTC" ? invoice.subtotal === null && invoice.taxTotal === null : invoice.taxResolution === "PENDING_RULE" ? invoice.taxTotal === null && invoice.total === null : invoice.subtotal !== null && invoice.taxTotal !== null && invoice.total !== null), {
    message: "Draft tax resolution and totals must agree", path: ["taxResolution"],
  });

export const SalesIssuedInvoiceSchema = SalesInvoiceBaseSchema.extend({
  status: z.literal("ISSUED"),
  invoiceNumber: z.string().regex(/^0*[1-9]\d*$/),
  issueDate: SalesInvoiceIssueDateSchema,
  issuedAt: z.string().datetime(),
})
  .strict()
  .refine(lineCountMatches, {
    message: "Invoice line count must match lines",
    path: ["lineCount"],
  })
  .refine(customerSnapshotMatches, {
    message: "Customer id and snapshot must be present together",
    path: ["customerSnapshot"],
  })
  .refine((invoice) => invoice.lineCount >= 1, {
    message: "Issued invoice must contain at least one line",
    path: ["lineCount"],
  });

export const SalesInvoiceSchema = z.discriminatedUnion("status", [
  SalesDraftInvoiceSchema,
  SalesIssuedInvoiceSchema,
]);

const SalesInvoiceSummaryBaseSchema = z
  .object({
    ...invoiceHeaderFields,
    customerName: z.string().trim().min(1).max(160).optional(),
  })
  .omit({ customerSnapshot: true })
  .strict();

export const SalesDraftInvoiceSummarySchema =
  SalesInvoiceSummaryBaseSchema.extend({ status: z.literal("DRAFT"),
    taxResolution: z.enum(["RESOLVED", "PENDING_RULE", "PENDING_RULE_TTC"]).optional(),
    subtotal: SalesInvoiceMoneySchema.nullable(), taxTotal: SalesInvoiceMoneySchema.nullable(), total: SalesInvoiceMoneySchema.nullable(),
  }).strict();

export const SalesIssuedInvoiceSummarySchema =
  SalesInvoiceSummaryBaseSchema.extend({
    status: z.literal("ISSUED"),
    invoiceNumber: z.string().regex(/^0*[1-9]\d*$/),
    issueDate: SalesInvoiceIssueDateSchema,
  })
    .strict()
    .refine((invoice) => invoice.lineCount >= 1, {
      message: "Issued invoice summary must contain at least one line",
      path: ["lineCount"],
    });

export const SalesInvoiceSummarySchema = z.discriminatedUnion("status", [
  SalesDraftInvoiceSummarySchema,
  SalesIssuedInvoiceSummarySchema,
]);

export const SalesDraftLineInputSchema = z.object({
  id: z.string().min(1).max(200).optional(),
  catalogItemId: z.string().min(1).max(200),
  catalogItemVersion: z.number().int().positive(),
  quantity: SalesInvoiceQuantitySchema,
}).strict();
const draftComposerFields = {
  clientRequestId: z.string().uuid().optional(),
  draftIssueDate: SalesInvoiceIssueDateSchema.optional(),
  lines: z.array(SalesDraftLineInputSchema).min(1).max(100).optional(),
};

export const CreateSalesInvoiceRequestSchema = z
  .object({
    ...draftComposerFields,
    customerId: z.string().trim().min(1).max(200).optional(),
    currency: CurrencyCodeSchema.optional(),
  })
  .strict();

export const UpdateSalesInvoiceRequestSchema = z
  .object({
    ...draftComposerFields,
    expectedVersion: z.number().int().positive(),
    customerId: z.string().trim().min(1).max(200).nullable().optional(),
    currency: CurrencyCodeSchema.optional(),
  })
  .strict()
  .refine(
    (request) =>
      Object.keys(request).some((field) => field !== "expectedVersion"),
    { message: "At least one invoice field is required" },
  );

export const AddSalesInvoiceLineRequestSchema = z
  .object({
    expectedVersion: z.number().int().positive(),
    catalogItemId: z.string().trim().min(1).max(200),
    catalogItemVersion: z.number().int().positive(),
    quantity: SalesInvoiceQuantitySchema,
  })
  .strict();

export const UpdateSalesInvoiceLineRequestSchema = z
  .object({
    expectedVersion: z.number().int().positive(),
    quantity: SalesInvoiceQuantitySchema.optional(),
  })
  .strict()
  .refine(
    (request) =>
      Object.keys(request).some((field) => field !== "expectedVersion"),
    { message: "At least one invoice line field is required" },
  );

export const RemoveSalesInvoiceLineRequestSchema = z
  .object({ expectedVersion: z.coerce.number().int().positive() })
  .strict();

export const IssueSalesInvoiceRequestSchema = z
  .object({
    fiscalPreparation: BeninPreparationInputSchema.optional(),
    expectedVersion: z.number().int().positive(),
    clientRequestId: z.string().uuid(),
    treatmentReviewReference: z.string().uuid().optional(),
    /** Accepted for older callers; never authoritative for a new issuance. */
    issueDate: SalesInvoiceIssueDateSchema.optional(),
  })
  .strict();

export const SalesInvoiceIdRequestSchema = z
  .object({ invoiceId: z.string().trim().min(1).max(200) })
  .strict();

export const SalesInvoiceLineIdRequestSchema =
  SalesInvoiceIdRequestSchema.extend({
    lineId: z.string().trim().min(1).max(200),
  }).strict();

export const ListSalesInvoicesRequestSchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(50).optional(),
    cursor: z.string().min(1).optional(),
  })
  .strict();

export const SalesInvoiceListResponseSchema = z
  .object({
    items: z.array(SalesInvoiceSummarySchema),
    nextCursor: z.string().min(1).optional(),
  })
  .strict();

export type SalesInvoiceStatus = z.infer<typeof SalesInvoiceStatusSchema>;
export type SalesInvoiceCustomerSnapshot = z.infer<
  typeof SalesInvoiceCustomerSnapshotSchema
>;
export type SalesInvoiceLine = z.infer<typeof SalesInvoiceLineSchema>;
export type SalesDraftInvoiceLine = z.infer<typeof SalesDraftInvoiceLineSchema>;
export type SalesInvoice = z.infer<typeof SalesInvoiceSchema>;
export type SalesDraftInvoice = z.infer<typeof SalesDraftInvoiceSchema>;
export type SalesIssuedInvoice = z.infer<typeof SalesIssuedInvoiceSchema>;
export type SalesInvoiceSummary = z.infer<typeof SalesInvoiceSummarySchema>;
export type CreateSalesInvoiceRequest = z.infer<
  typeof CreateSalesInvoiceRequestSchema
>;
export type UpdateSalesInvoiceRequest = z.infer<
  typeof UpdateSalesInvoiceRequestSchema
>;
export type AddSalesInvoiceLineRequest = z.infer<
  typeof AddSalesInvoiceLineRequestSchema
>;
export type UpdateSalesInvoiceLineRequest = z.infer<
  typeof UpdateSalesInvoiceLineRequestSchema
>;
export type RemoveSalesInvoiceLineRequest = z.infer<
  typeof RemoveSalesInvoiceLineRequestSchema
>;
export type IssueSalesInvoiceRequest = z.infer<
  typeof IssueSalesInvoiceRequestSchema
>;
export type ListSalesInvoicesRequest = z.infer<
  typeof ListSalesInvoicesRequestSchema
>;
export type SalesInvoiceListResponse = z.infer<
  typeof SalesInvoiceListResponseSchema
>;
