import { z } from "zod";
import { SalesFiscalizableDocumentSchema } from "../sales/sales-fiscalizable-document";

export * from "./preparation-input";
export * from "./benin-tax-reference";
import { BeninStayTaxComponentSchema } from "./preparation-input";
import { FiscalIdSchema, FiscalEnvironmentSchema, FiscalSourceTypeSchema, FiscalCertificationStatusSchema, BeninDocumentTypeSchema, BeninTaxGroupSchema, BeninPreparationInputSchema, BeninFiscalProfileSchema, BeninEMecefConnectionSchema, FiscalCredentialAliasSchema } from "./preparation-input";
const text = (max: number) => z.string().trim().min(1).max(max);
const minor = z.string().max(80).regex(/^(0|[1-9]\d*)$/);
const version = z.number().int().positive();
const timestamps = { version, createdAt: z.string().datetime(), updatedAt: z.string().datetime() };
export const FiscalSourceRequestSchema = z.object({ environment: FiscalEnvironmentSchema,
  sourceDocumentType: FiscalSourceTypeSchema, sourceDocumentId: FiscalIdSchema }).strict();
export const PrepareFiscalCertificationRequestSchema = FiscalSourceRequestSchema.extend({
  originalInvoiceId: FiscalIdSchema.optional(), clientRequestId: z.string().uuid(),
  preparation: BeninPreparationInputSchema,
}).strict().refine(v => v.sourceDocumentType === "CREDIT_NOTE" ? !!v.originalInvoiceId : !v.originalInvoiceId);
export const ReviseFiscalCertificationRequestSchema = FiscalSourceRequestSchema.extend({
  expectedVersion: version, clientRequestId: z.string().uuid(), preparation: BeninPreparationInputSchema,
}).strict();
export const FiscalReadinessIssueCodeSchema = z.enum(["FISCAL_PROFILE_MISSING", "SELLER_IFU_MISSING", "SELLER_LEGAL_IDENTITY_INCOMPLETE",
  "CONNECTION_MISSING", "CREDENTIAL_REFERENCE_MISSING", "CONNECTION_NIM_MISSING", "FISCAL_CLASSIFICATION_INCOMPLETE",
  "BUYER_FISCAL_IDENTITY_INCOMPLETE", "OPERATOR_INCOMPLETE", "PAYMENT_DECLARATION_INCOMPLETE", "AIB_CLASSIFICATION_INCOMPLETE",
  "ORIGINAL_FISCAL_CERTIFICATION_REQUIRED", "STAY_TAX_PROVIDER_MAPPING_REQUIRED", "CURRENCY_PROVIDER_CONFIRMATION_REQUIRED", "PROVIDER_MAPPING_NOT_ENABLED"]);
export const FiscalLocalReadinessSchema = z.object({ kind: z.literal("LOCAL_READINESS"),
  localInputsComplete: z.boolean(), providerMutationEnabled: z.literal(false),
  issues: z.array(z.object({ code: FiscalReadinessIssueCodeSchema, sourceLineId: FiscalIdSchema.optional() }).strict()).max(120) }).strict();
export const FiscalPreparationSnapshotSchema = z.object({ schemaVersion: z.literal(1), integrationVersion: z.literal("S4B-1"),
  environment: FiscalEnvironmentSchema, source: SalesFiscalizableDocumentSchema,
  seller: BeninFiscalProfileSchema.nullable(), connection: BeninEMecefConnectionSchema.nullable(),
  fiscal: BeninPreparationInputSchema,
  originalCertification: z.object({ certificationId: FiscalIdSchema, sourceDocumentId: FiscalIdSchema, version,
    documentType: z.enum(["FV", "EV"]), codeMECeFDGI: text(500), environment: FiscalEnvironmentSchema }).strict().optional(),
  stayTaxCalculations: z.array(z.object({ sourceLineId: FiscalIdSchema, component: BeninStayTaxComponentSchema }).strict()).max(100).optional(),
  readiness: FiscalLocalReadinessSchema, preparedAt: z.string().datetime(),
}).strict();
export const FiscalCertificationSchema = z.object({ id: FiscalIdSchema, country: z.literal("BJ"), provider: z.literal("BENIN_E_MECEF"),
  environment: FiscalEnvironmentSchema, sourceDocumentType: FiscalSourceTypeSchema, sourceDocumentId: FiscalIdSchema,
  sourceVersion: version, sourceDigest: z.string().regex(/^[a-f0-9]{64}$/), status: FiscalCertificationStatusSchema,
  totalsComparison: z.enum(["NOT_RUN", "MATCH", "MISMATCH"]), preparationSnapshot: FiscalPreparationSnapshotSchema,
  ...timestamps }).strict();
export type BeninFiscalProfile = z.infer<typeof BeninFiscalProfileSchema>;
export type BeninEMecefConnection = z.infer<typeof BeninEMecefConnectionSchema>;
export type FiscalCertification = z.infer<typeof FiscalCertificationSchema>;
export type FiscalPreparationSnapshot = z.infer<typeof FiscalPreparationSnapshotSchema>;
export type BeninPreparationInput = z.infer<typeof BeninPreparationInputSchema>;
export type FiscalSourceRequest = z.infer<typeof FiscalSourceRequestSchema>;
export type FiscalEnvironment = z.infer<typeof FiscalEnvironmentSchema>;
export type FiscalLocalReadiness = z.infer<typeof FiscalLocalReadinessSchema>;

export * from "./fiscalizable-document-v1";

export * from "./benin-sales-projection-scope";
