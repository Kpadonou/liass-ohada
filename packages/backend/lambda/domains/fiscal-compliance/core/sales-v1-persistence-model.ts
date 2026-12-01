import { z } from "zod";
import { BeninPreparationInputSchema, FiscalLocalReadinessSchema, FiscalizableDocumentV1Schema } from "@liass-ohada/shared/fiscal-compliance";
import { canonical, hash } from "@/lambda/shared/authority/integrity";

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const bytes = z.string().min(1).max(358400);
export const SalesV1PreparationSnapshotSchema = z.object({
  schemaVersion: z.literal(2), integrationVersion: z.literal("LIASS-SALES-FISCAL-V1-1"),
  environment: z.literal("TEST"), source: FiscalizableDocumentV1Schema,
  evidence: z.object({ publicationBytes: bytes, sourceBytes: bytes, sourceProofBytes: bytes,
    projectionBytes: bytes, snapshotBytes: bytes, canonicalDocument: bytes,
    classifications: z.array(z.object({ sourceLineId: z.string(), declaredGroup: z.enum(["A", "B"]),
      ruleReference: z.string(), ruleVersion: z.string(), ruleDigest: digest }).strict()).min(1).max(100) }).strict(),
  fiscal: BeninPreparationInputSchema, readiness: FiscalLocalReadinessSchema,
  preparationDigest: digest,
  expected: z.object({ itemTotalsMinor: z.array(z.string().regex(/^(0|[1-9]\d*)$/)).min(1).max(100),
    totalMinor: z.string().regex(/^(0|[1-9]\d*)$/) }).strict(),
  preparedAt: z.string().datetime(),
}).strict().superRefine((v, ctx) => {
  const d = v.source, e = v.evidence;
  const groups = new Map(e.classifications.map(c => [c.sourceLineId, c]));
  const declarations = new Map(v.fiscal.lines.map(c => [c.sourceLineId, c]));
  if (v.preparationDigest !== hash(canonical({ sourceDigest: d.snapshotDigest,
    classifications: e.classifications, fiscal: v.fiscal, expected: v.expected })) ||
    e.canonicalDocument !== canonical(d) || hash(e.sourceBytes) !== d.sourceProof.digest ||
    hash(e.snapshotBytes) !== d.snapshotDigest || hash(e.projectionBytes) !== d.projectionEvidenceDigest ||
    hash(e.publicationBytes) !== d.issuanceEvidence.digest ||
    JSON.parse(e.projectionBytes).payload?.sourceProofFingerprint !== hash(e.sourceProofBytes) ||
    d.lines.length !== v.expected.itemTotalsMinor.length ||
    d.lines.length !== groups.size || d.lines.length !== declarations.size ||
    d.lines.some(line => {
      const reviewed = groups.get(line.lineId), declared = declarations.get(line.lineId);
      return !reviewed || !declared || declared.taxGroup !== reviewed.declaredGroup ||
        declared.classificationEvidence !== `${reviewed.ruleReference}:${reviewed.ruleVersion}:${reviewed.ruleDigest}` ||
        declared.taxSpecificMinor !== undefined || declared.stayTax !== undefined;
    }) ||
    v.fiscal.documentType !== "FV" || v.fiscal.tradeClassification !== "DOMESTIC" ||
    v.fiscal.buyerIdentity?.kind === "BJ_IFU" ||
    (d.buyer.kind === "IDENTIFIED" && (d.buyer.party?.identifiers.length ?? 0) > 0 &&
      v.fiscal.buyerIdentity?.kind === "NO_IFU") ||
    (v.fiscal.paymentDeclaration !== undefined &&
      v.fiscal.paymentDeclaration.reduce((sum, p) => sum + BigInt(p.amountMinor), 0n) !== BigInt(d.totals.totalMinor)) ||
    d.lines.some((line, i) => line.totalMinor !== v.expected.itemTotalsMinor[i]) ||
    d.totals.totalMinor !== v.expected.totalMinor ||
    v.readiness.providerMutationEnabled || v.fiscal.aib !== "NONE")
    ctx.addIssue({ code: "custom", message: "Sales V1 preparation evidence mismatch" });
});

export const SalesV1CertificationInternalSchema = z.object({
  preparationFormat: z.literal("SALES_V1"), id: z.string().uuid(), country: z.literal("BJ"),
  provider: z.literal("BENIN_E_MECEF"), environment: z.literal("TEST"),
  sourceDocumentType: z.literal("INVOICE"), sourceDocumentId: z.string().min(1).max(200),
  sourceVersion: z.number().int().positive().safe(), sourceDigest: digest,
  status: z.literal("PREPARED"), totalsComparison: z.literal("NOT_RUN"),
  preparationSnapshot: SalesV1PreparationSnapshotSchema,
  version: z.literal(1), createdAt: z.string().datetime(), updatedAt: z.string().datetime(),
}).strict().superRefine((v, ctx) => {
  const d = v.preparationSnapshot.source;
  if (d.orgId.length === 0 || d.source.documentId !== v.sourceDocumentId ||
    d.sourceRevision !== String(v.sourceVersion) || d.snapshotDigest !== v.sourceDigest ||
    v.createdAt !== v.updatedAt || v.createdAt !== v.preparationSnapshot.preparedAt)
    ctx.addIssue({ code: "custom", message: "Sales V1 certification binding mismatch" });
});
export type SalesV1CertificationInternal = z.infer<typeof SalesV1CertificationInternalSchema>;
