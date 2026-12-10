import { z } from "zod";

/** The Benin groups are a jurisdiction classification, not VAT-rate aliases. */
export const BeninTaxGroupCodeSchema = z.enum(["A", "B", "C", "D", "E", "F"]);
export const FiscalReferenceSourceSchema = z.object({
  title: z.string().min(1).max(200),
  kind: z.enum(["DGI_SELF_DECLARATION", "DGI_SWAGGER", "DGI_API_DOCUMENT", "BENIN_CGI"]),
  version: z.string().min(1).max(80),
  location: z.string().min(1).max(300),
  sha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
}).strict();

export const BeninTaxGroupReferenceSchema = z.object({
  code: BeninTaxGroupCodeSchema,
  label: z.string().min(1).max(100),
  description: z.string().min(1).max(500),
  treatment: z.enum(["EXEMPTION", "ORDINARY_VAT", "EXPORT", "EXCEPTIONAL", "TPS", "RESERVED"]),
  rate: z.object({ value: z.number().int().nonnegative(), basis: z.enum(["HISTORICAL_DGI_EXAMPLE", "OFFICIAL_LEGAL_RULE"]), source: FiscalReferenceSourceSchema }).strict().optional(),
  selectable: z.boolean(),
  clarificationRequired: z.boolean(),
  sources: z.array(FiscalReferenceSourceSchema).min(1).max(5),
}).strict();

export const BeninFiscalReferenceCatalogSchema = z.object({
  country: z.literal("BJ"),
  catalogId: z.literal("BENIN_DGI_TAX_GROUPS"),
  catalogVersion: z.string().min(1).max(80),
  maintainedBy: z.literal("FISCAL_COMPLIANCE"),
  sourceReviewedAt: z.string().date(),
  sources: z.array(FiscalReferenceSourceSchema).min(1).max(10),
  groups: z.array(BeninTaxGroupReferenceSchema).length(6),
}).strict().superRefine((catalog, ctx) => {
  if (new Set(catalog.groups.map(group => group.code)).size !== 6) {
    ctx.addIssue({ code: "custom", path: ["groups"], message: "Each Benin tax group must appear exactly once." });
  }
  const reserved = catalog.groups.find(group => group.code === "F");
  if (reserved && (reserved.treatment !== "RESERVED" || reserved.selectable || !reserved.clarificationRequired || reserved.rate)) {
    ctx.addIssue({ code: "custom", path: ["groups"], message: "Group F must remain reserved, non-selectable, unresolved and without a rate." });
  }
});

export type BeninTaxGroupCode = z.infer<typeof BeninTaxGroupCodeSchema>;
export type BeninTaxGroupReference = z.infer<typeof BeninTaxGroupReferenceSchema>;
export type BeninFiscalReferenceCatalog = z.infer<typeof BeninFiscalReferenceCatalogSchema>;

/** Only these group treatments have supported commercial calculation in Lot 2. */
export function beninSalesCommercialRate(
  group: BeninTaxGroupCode,
  currency: string,
  catalog: BeninFiscalReferenceCatalog,
): string | undefined {
  if (currency !== "XOF") return undefined;
  const reference = catalog.groups.find((candidate) => candidate.code === group);
  if (!reference?.selectable) return undefined;
  if (group === "A" && reference.treatment === "EXEMPTION") return "0";
  if (group === "B" && reference.treatment === "ORDINARY_VAT" &&
    reference.rate?.basis === "OFFICIAL_LEGAL_RULE" && reference.rate.source.kind === "BENIN_CGI")
    return String(reference.rate.value);
  return undefined;
}
