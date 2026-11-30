import { z } from "zod";
/** Explicit jurisdiction declaration in pinned immutable rule bytes, never inferred from rate. */
export const BeninSalesProjectionScopeSchema = z
  .object({
    protocol: z.literal("LIASS-SALES-BJ-PROJECTION-SCOPE-1"),
    version: z.literal(1),
    country: z.literal("BJ"),
    currency: z.literal("XOF"),
    documentType: z.literal("FV"),
    aib: z.literal("NONE"),
    taxGroup: z.enum(["A", "B"]),
    commercialTreatment: z
      .object({
        kind: z.enum(["VAT", "OTHER"]),
        label: z.string().min(1).max(160),
        ratePercent: z.string(),
        effect: z.literal("ADDED_TO_NET"),
      })
      .strict(),
  })
  .strict();
