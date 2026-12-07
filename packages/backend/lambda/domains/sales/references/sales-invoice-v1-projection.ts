import { z } from "zod";
import {
  FiscalizableDocumentV1Schema,
  BeninSalesProjectionScopeSchema,
} from "@liass-ohada/shared/fiscal-compliance";
import { SalesTreatmentService } from "../authority/sales-treatment-service";
import { SalesInvoiceCalculator } from "../invoices/sales-invoice-calculator";
import { canonical, clean, hash } from "@/lambda/shared/authority/integrity";
import { assertCalculationBinding } from "../authority/commercial-policy";
import {
  identifierDigest,
  tzdbDigest,
} from "@/lambda/shared/authority/iana-pinned-digests";
import { AppError } from "@/lambda/shared/app-error";
const profile = "LIASS-FISCAL-C14N-1";
function immutable<T>(value: T): T {
  if (value && typeof value === "object") {
    Object.values(value).forEach(immutable);
    Object.freeze(value);
  }
  return value;
}
const wrapped = (kind: string, payload: unknown) =>
  canonical({ profile, version: 1, kind, payload });
const normalized = (v: string) =>
  v.includes(".") ? v.replace(/0+$/, "").replace(/\.$/, "") : v;
/** Read-only SALES owner boundary. No arbitrary caller-supplied aggregate or approval flag. */
export async function projectSalesInvoiceV1(input: {
  orgId: string;
  invoiceId: string;
  issuanceCommandId: string;
}) {
  const request = z
    .object({
      orgId: z.string().min(1).max(200),
      invoiceId: z.string().min(1).max(200),
      issuanceCommandId: z.string().uuid(),
    })
    .strict()
    .parse(input);
  const { invoice, review } = await SalesTreatmentService.readIssued(
    request.orgId,
    request.invoiceId,
    request.issuanceCommandId,
    true,
  );
  const a = invoice.issuanceAuthoritySnapshot!;
  const binding = assertCalculationBinding(
    invoice.calculationBinding,
    invoice.currency,
  );
  const fail = (): never => {
    throw new AppError(409, "SALES_V1_PROJECTION_INELIGIBLE");
  };
  if (
    invoice.currency !== "XOF" ||
    binding.minorUnitScale !== 0 ||
    a.documentType !== "INVOICE" ||
    a.sellerAuthority.seller.country !== "BJ" ||
    a.timezoneAuthority.tzdbArtifactDigest !== tzdbDigest ||
    a.timezoneAuthority.acceptedIdentifierArtifactDigest !== identifierDigest
  )
    fail();
  // Detect schema transforms/unknown future leaves rather than hashing normalized source strings.
  canonical(clean(invoice));
  const lines = [...invoice.lines].sort((x, y) => x.position - y.position);
  if (
    new Set(lines.map((l) => l.id)).size !== lines.length ||
    new Set(lines.map((l) => l.position)).size !== lines.length ||
    lines.some(
      (l) =>
        l.position > 999 || l.id.length > 200 || !/[1-9]/.test(l.unitPrice),
    )
  )
    fail();
  const minor = (v: string) =>
    SalesInvoiceCalculator.toMinorUnits("XOF", v, binding);
  const classifications = lines.map((l) => {
    const e = review.entries.find((e) => e.sourceLineId === l.id) ?? fail();
    const pin =
      review.grant.rules.find(
        (r) => r.id === e.ruleId && r.version === e.ruleVersion,
      ) ?? fail();
    const artifact =
      review.artifacts.find(
        (r) =>
          r.reference === pin.id &&
          r.version === pin.version &&
          r.digest === pin.digest,
      ) ?? fail();
    const rule = BeninSalesProjectionScopeSchema.parse(
      JSON.parse(artifact.bytes),
    );
    if (
      rule.commercialTreatment.kind !== e.kind ||
      rule.commercialTreatment.label !== e.label ||
      rule.commercialTreatment.effect !== e.effect ||
      normalized(rule.commercialTreatment.ratePercent) !==
        normalized(e.ratePercent)
    )
      fail();
    // Scope consistency only; neither these rates nor the declaration establish legal applicability.
    if (
      (rule.taxGroup === "A" &&
        (normalized(l.taxRate) !== "0" || minor(l.taxAmount) !== "0")) ||
      (rule.taxGroup === "B" && normalized(l.taxRate) !== "18")
    )
      fail();
    if (
      BigInt(minor(l.subtotal)) + BigInt(minor(l.taxAmount)) !==
      BigInt(minor(l.total))
    )
      fail();
    return {
      sourceLineId: l.id,
      declaredGroup: rule.taxGroup,
      ruleReference: pin.id,
      ruleVersion: pin.version,
      ruleDigest: pin.digest,
    };
  });
  const sums = lines.reduce(
    (s, l) => ({
      net: s.net + BigInt(minor(l.subtotal)),
      tax: s.tax + BigInt(minor(l.taxAmount)),
      total: s.total + BigInt(minor(l.total)),
    }),
    { net: 0n, tax: 0n, total: 0n },
  );
  if (
    sums.net.toString() !== minor(invoice.subtotal) ||
    sums.tax.toString() !== minor(invoice.taxTotal) ||
    sums.total.toString() !== minor(invoice.total)
  )
    fail();
  const source = {
    domain: "SALES",
    documentType: "INVOICE",
    documentId: invoice.id,
  };
  const sourceRevision = String(invoice.version);
  const publicationPayload = {
    orgId: request.orgId,
    source,
    sourceRevision,
    issuedSourceVersion: invoice.version,
    issuanceEventReference: a.issuanceEventReference,
    issuedAt: invoice.issuedAt,
    issueDate: invoice.issueDate,
    issuanceAuthorityDigest: invoice.issuanceAuthorityDigest!,
    lineTreatmentDigest: invoice.lineTreatmentDigest!,
  };
  const ownerBytes = (kind: string, payload: unknown) =>
    canonical({
      protocol: "LIASS-SALES-ISSUED-SOURCE-2",
      version: 2,
      kind,
      payload,
    });
  const publicationBytes = ownerBytes("publication", publicationPayload);
  const publication = {
    reference: a.issuanceEventReference,
    digest: hash(publicationBytes),
  };
  const fields = [
    "id",
    "status",
    "currency",
    "subtotal",
    "taxTotal",
    "total",
    "lineCount",
    "version",
    "createdAt",
    "updatedAt",
    "issueDate",
    "issuedAt",
    "lines",
    "calculationBinding",
    "issuanceAuthoritySnapshot",
    "issuanceAuthorityDigest",
    "lineTreatmentSnapshot",
    "lineTreatmentDigest",
    "customerSnapshot",
    "fiscalOperatorSnapshot",
    "invoiceNumber",
    "customerId",
  ];
  const document = Object.fromEntries(
    fields
      .filter((k) => invoice[k as keyof typeof invoice] !== undefined)
      .map((k) => [
        k,
        k === "lines" ? lines : invoice[k as keyof typeof invoice],
      ]),
  );
  const sourceBytes = ownerBytes("issued-source", {
    orgId: request.orgId,
    source,
    sourceRevision,
    document,
    publication,
  });
  const sourceProof = {
    algorithm: "LIASS-SALES-ISSUED-SOURCE-2",
    digest: hash(sourceBytes),
  };
  const sourceProofBytes = wrapped("source-proof", {
    orgId: request.orgId,
    source,
    sourceRevision,
    proofAlgorithm: sourceProof.algorithm,
    proofDigest: sourceProof.digest,
  });
  const projectionVersion = "LIASS-SALES-FDV1-2",
    projectionRevision = 1;
  const projectionEvidence = {
    sourceProofFingerprint: hash(sourceProofBytes),
    projectionVersion,
    projectionRevision,
    included: lines
      .map((l) => ({
        lineId: l.id,
        coordinates: [[l.id, false, "", false, "", false, 0, false, 0]],
        allocatedQuantity: normalized(l.quantity),
        allocatedTotalMinor: minor(l.total),
      }))
      .sort((x, y) => (x.lineId < y.lineId ? -1 : x.lineId > y.lineId ? 1 : 0)),
    excluded: [],
  };
  const projectionBytes = wrapped("projection-evidence", projectionEvidence);
  const seller = clean(a.sellerAuthority.seller);
  seller.identifiers.sort((x, y) => {
    const a = [x.scheme, x.issuingCountry ?? "", x.value],
      b = [y.scheme, y.issuingCountry ?? "", y.value];
    for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
    return 0;
  });
  if (
    new Set(seller.identifiers.map((v) => canonical(v))).size !==
      seller.identifiers.length ||
    seller.identifiers.some(
      (i) => i.issuingCountry && i.issuingCountry !== "BJ",
    )
  )
    fail();
  const c = invoice.customerSnapshot;
  const addressLines = [
    c?.billingAddress?.line1,
    c?.billingAddress?.line2,
  ].filter((v): v is string => v !== undefined);
  if (
    c?.billingAddress &&
    ((addressLines.length === 0 &&
      (c.billingAddress.city || c.billingAddress.postalCode)) ||
      (c.billingAddress.country && c.billingAddress.country !== "BJ"))
  )
    fail();
  const buyer = c
    ? {
        kind: "IDENTIFIED",
        party: clean({
          name: c.name,
          country: c.billingAddress?.country,
          address:
            addressLines.length && c?.billingAddress
              ? {
                  lines: addressLines,
                  city: c.billingAddress.city,
                  postalCode: c.billingAddress.postalCode,
                }
              : undefined,
          identifiers: c.taxIdentifier
            ? [{ scheme: "UNCLASSIFIED", value: c.taxIdentifier }]
            : [],
        }),
      }
    : { kind: "UNIDENTIFIED" };
  const payload = {
    schemaVersion: 1,
    kind: "INVOICE",
    orgId: request.orgId,
    source,
    sourceRevision,
    sourceProof,
    projectionVersion,
    projectionRevision,
    projectionEvidenceDigest: hash(projectionBytes),
    canonicalizationProfile: profile,
    commercialNumber: invoice.invoiceNumber,
    issuedAt: invoice.issuedAt,
    issueDate: invoice.issueDate,
    issueTimezone: a.timezoneAuthority.timezone,
    issuanceEvidence: {
      event: "SALES_ISSUED",
      ...publication,
      timezoneSourceReference: a.timezoneAuthority.reference,
    },
    currency: { code: "XOF", minorUnitScale: 0 },
    seller,
    sellerProvenance: {
      identityReference: a.sellerAuthority.identityReference,
      identityVersion: a.sellerAuthority.identityVersion,
      identityDigest: a.sellerAuthority.identityDigest,
      capturedAt: a.capturedAt,
      issuanceEventReference: a.issuanceEventReference,
    },
    buyer,
    calculationPolicy: {
      id: binding.policyId,
      version: binding.policyVersion,
      definitionDigest: binding.calculationDefinitionFingerprint,
      rounding: "HALF_UP",
      scope: "LINE",
    },
    lines: lines.map((l) => {
      const e = review.entries.find((e) => e.sourceLineId === l.id)!;
      return clean({
        lineId: l.id,
        sourceCoordinates: [{ sourceLineId: l.id }],
        lineKind: e.lineKind,
        fiscalTreatmentEvidence: {
          reference: e.evidenceReference,
          version: e.evidenceVersion,
        },
        position: l.position,
        description: l.description,
        unit: l.unit,
        quantity: normalized(l.quantity),
        unitPrice: normalized(l.sellingPrice?.amount ?? l.unitPrice),
        priceBasis: l.sellingPrice ? "INCLUDING_TAX" : "EXCLUDING_TAX",
        discount: { basis: l.sellingPrice ? "INCLUDING_TAX" : "EXCLUDING_TAX", amountMinor: "0" },
        netMinor: minor(l.subtotal),
        taxes: [
          {
            taxId: e.taxId,
            kind: e.kind,
            label: e.label,
            ratePercent: normalized(e.ratePercent),
            basisMinor: minor(l.subtotal),
            amountMinor: minor(l.taxAmount),
            effect: e.effect,
          },
        ],
        totalMinor: minor(l.total),
      });
    }),
    totals: {
      netMinor: minor(invoice.subtotal),
      taxMinor: minor(invoice.taxTotal),
      totalMinor: minor(invoice.total),
    },
  };
  const snapshotBytes = wrapped("snapshot", payload);
  const result = FiscalizableDocumentV1Schema.parse({
    ...payload,
    snapshotDigest: hash(snapshotBytes),
  });
  const canonicalDocument = canonical(result);
  if (
    [canonicalDocument, projectionBytes, sourceBytes].some(
      (b) => Buffer.byteLength(b, "utf8") > 358400,
    )
  )
    fail();
  return immutable({
    document: result,
    evidence: {
      publicationBytes,
      sourceBytes,
      sourceProofBytes,
      projectionBytes,
      snapshotBytes,
      canonicalDocument,
      classifications,
    },
    readiness: {
      providerMutationEnabled: false as const,
      issues: [
        "A05_FISCAL_CURRENCY_AUTHORITY_REQUIRED",
        "FISCAL_APPLICABILITY_NOT_ESTABLISHED",
        "AIB_U01_NOT_ENABLED",
        "PROVIDER_MAPPING_NOT_ENABLED",
      ],
    },
  });
}
