import { z } from "zod";
const ref = z.string().min(1).max(200);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const version = z.number().int().positive().safe();
export const SalesTreatmentEntrySchema = z
  .object({
    sourceLineId: ref,
    lineKind: z.literal("ITEM"),
    taxId: z.literal("commercial-added-1"),
    kind: z.enum(["VAT", "OTHER"]),
    label: z.string().min(1).max(160),
    ratePercent: z
      .string()
      .regex(/^(?:0|[1-9]\d?)(?:\.\d{1,4})?$|^100(?:\.0{1,4})?$/),
    effect: z.literal("ADDED_TO_NET"),
    ruleId: ref,
    ruleVersion: ref,
    evidenceReference: ref,
    evidenceVersion: ref,
    evidenceDigest: digest,
    approvalReference: ref,
    approvalVersion: ref,
    approvalDigest: digest,
  })
  .strict();
export const SalesTreatmentSnapshotSchema = z
  .object({
    protocol: z.literal("LIASS-SALES-LINE-TREATMENT-1"),
    version: z.literal(1),
    orgId: ref,
    documentType: z.literal("INVOICE"),
    documentId: ref,
    reviewedDraftVersion: version,
    issuedSourceVersion: version,
    issuanceEventReference: ref,
    capturedAt: z.string().datetime(),
    entries: z.array(SalesTreatmentEntrySchema).min(1).max(100),
  })
  .strict();
export const salesTreatmentFields = {
  lineTreatmentSnapshot: SalesTreatmentSnapshotSchema.optional(),
  lineTreatmentDigest: digest.optional(),
  treatmentReviewReference: z.string().uuid().optional(),
};
