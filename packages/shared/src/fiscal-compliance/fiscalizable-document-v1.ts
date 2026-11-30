import { z } from "zod";
const ref = z.string().min(1).max(200);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const minor = z
  .string()
  .max(80)
  .regex(/^(?:0|[1-9]\d*)$/);
const decimal = z
  .string()
  .max(25)
  .regex(/^(?:0|[1-9]\d{0,17})(?:\.\d{0,5}[1-9])?$/);
const rate = z.string().regex(/^(?:0|[1-9]\d?)(?:\.\d{0,3}[1-9])?$|^100$/);
const party = z
  .object({
    name: z.string().min(1).max(160).optional(),
    country: z
      .string()
      .regex(/^[A-Z]{2}$/)
      .optional(),
    address: z
      .object({
        lines: z.array(z.string().min(1).max(300)).min(1).max(3),
        city: z.string().min(1).max(160).optional(),
        postalCode: z.string().min(1).max(32).optional(),
      })
      .strict()
      .optional(),
    identifiers: z
      .array(
        z
          .object({
            scheme: z.string().min(1).max(80),
            issuingCountry: z
              .string()
              .regex(/^[A-Z]{2}$/)
              .optional(),
            value: z.string().min(1).max(100),
          })
          .strict(),
      )
      .max(16),
  })
  .strict();
const source = z
  .object({
    domain: z.enum(["SALES", "RESTAURANTS"]),
    documentType: z.enum(["INVOICE", "CREDIT_NOTE"]),
    documentId: ref,
  })
  .strict();
const proof = z.object({ algorithm: ref, digest }).strict();
const basis = z.enum(["EXCLUDING_TAX", "INCLUDING_TAX"]);
const line = z
  .object({
    lineId: ref,
    sourceCoordinates: z
      .array(
        z
          .object({
            sourceLineId: ref,
            orderId: ref.optional(),
            itemId: ref.optional(),
            partNumber: z.number().int().min(1).max(2048).optional(),
            position: z.number().int().min(0).max(999).optional(),
          })
          .strict(),
      )
      .length(1),
    lineKind: z.enum(["ITEM", "SERVICE_CHARGE"]),
    fiscalTreatmentEvidence: z
      .object({ reference: ref, version: ref })
      .strict(),
    zeroPriceJustification: z.string().min(1).max(500).optional(),
    position: z.number().int().min(0).max(999),
    description: z.string().min(1).max(2000),
    unit: z.string().min(1).max(80).optional(),
    quantity: decimal.refine((v) => /[1-9]/.test(v)),
    unitPrice: decimal,
    priceBasis: basis,
    discount: z
      .object({ basis, amountMinor: minor, ratePercent: rate.optional() })
      .strict(),
    netMinor: minor,
    taxes: z
      .array(
        z
          .object({
            taxId: ref,
            kind: z.enum(["VAT", "OTHER"]),
            label: z.string().min(1).max(160),
            ratePercent: rate.optional(),
            basisMinor: minor,
            amountMinor: minor,
            effect: z.literal("ADDED_TO_NET"),
          })
          .strict(),
      )
      .max(8),
    totalMinor: minor,
    originalLineId: ref.optional(),
  })
  .strict();
const base = z
  .object({
    schemaVersion: z.literal(1),
    orgId: ref,
    source,
    sourceRevision: ref,
    sourceProof: proof,
    projectionVersion: ref,
    projectionRevision: z.number().int().positive().safe(),
    projectionEvidenceDigest: digest,
    canonicalizationProfile: z.literal("LIASS-FISCAL-C14N-1"),
    snapshotDigest: digest,
    commercialNumber: ref.optional(),
    issuedAt: z.string().datetime({ precision: 3 }),
    issueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    issueTimezone: z.string().min(1).max(100),
    issuanceEvidence: z
      .object({
        event: z.enum([
          "SALES_ISSUED",
          "RESTAURANT_INVOICE_FINAL",
          "CREDIT_VALIDATED",
        ]),
        reference: ref,
        digest,
        timezoneSourceReference: ref,
      })
      .strict(),
    currency: z
      .object({
        code: z.string().regex(/^[A-Z]{3}$/),
        minorUnitScale: z.number().int().min(0).max(4),
      })
      .strict(),
    seller: party.extend({ name: z.string().min(1).max(160) }),
    sellerProvenance: z
      .object({
        identityReference: ref,
        identityVersion: ref,
        identityDigest: digest,
        capturedAt: z.string().datetime({ precision: 3 }),
        issuanceEventReference: ref,
      })
      .strict(),
    buyer: z
      .object({
        kind: z.enum(["IDENTIFIED", "UNIDENTIFIED"]),
        party: party.optional(),
      })
      .strict()
      .refine((v) => (v.kind === "IDENTIFIED" ? !!v.party?.name : !v.party)),
    calculationPolicy: z
      .object({
        id: ref,
        version: ref,
        definitionDigest: digest,
        rounding: z.enum(["HALF_UP", "HALF_EVEN", "EXACT"]),
        scope: z.enum(["LINE", "DOCUMENT_ALLOCATED_TO_LINES"]),
      })
      .strict(),
    lines: z.array(line).min(1).max(1000),
    totals: z
      .object({ netMinor: minor, taxMinor: minor, totalMinor: minor })
      .strict(),
  })
  .strict();
/** Shared exchange shape from the approved V1 design. Jurisdiction eligibility is a separate gate. */
export const FiscalizableDocumentV1Schema = z
  .discriminatedUnion("kind", [
    base.extend({ kind: z.literal("INVOICE") }),
    base.extend({
      kind: z.literal("CREDIT_NOTE"),
      original: z.object({ source, sourceProof: proof }).strict(),
      reason: z.string().min(1).max(1000),
    }),
  ])
  .superRefine((d, ctx) => {
    const reject = (message: string) =>
      ctx.addIssue({ code: "custom", message });
    if (d.source.documentType !== d.kind) reject("Source kind mismatch");
    if (
      new Set(d.lines.map((l) => l.lineId)).size !== d.lines.length ||
      new Set(d.lines.map((l) => l.position)).size !== d.lines.length
    )
      reject("Duplicate line identity or position");
    const coordinates = d.lines.map((l) =>
      JSON.stringify(l.sourceCoordinates[0]),
    );
    if (new Set(coordinates).size !== coordinates.length)
      reject("Duplicate source coordinate");
    let net = 0n,
      tax = 0n,
      total = 0n;
    const components = new Map<string, string>();
    for (const l of d.lines) {
      const sum = l.taxes.reduce((v, t) => v + BigInt(t.amountMinor), 0n);
      if (BigInt(l.netMinor) + sum !== BigInt(l.totalMinor))
        reject("Line arithmetic mismatch");
      if (new Set(l.taxes.map((t) => t.taxId)).size !== l.taxes.length)
        reject("Duplicate tax component");
      if (l.unitPrice === "0" && !l.zeroPriceJustification)
        reject("Zero price justification required");
      if (d.kind === "INVOICE" ? !!l.originalLineId : !l.originalLineId)
        reject("Original line binding mismatch");
      for (const t of l.taxes) {
        const identity = JSON.stringify([t.kind, t.label, t.effect]);
        if (components.has(t.taxId) && components.get(t.taxId) !== identity)
          reject("Tax identity conflict");
        components.set(t.taxId, identity);
      }
      net += BigInt(l.netMinor);
      tax += sum;
      total += BigInt(l.totalMinor);
    }
    if (
      String(net) !== d.totals.netMinor ||
      String(tax) !== d.totals.taxMinor ||
      String(total) !== d.totals.totalMinor
    )
      reject("Header arithmetic mismatch");
    if (
      d.kind === "CREDIT_NOTE" &&
      (d.original.source.documentType !== "INVOICE" ||
        d.original.source.domain !== d.source.domain)
    )
      reject("Original source mismatch");
  });
export type FiscalizableDocumentV1 = z.infer<
  typeof FiscalizableDocumentV1Schema
>;
