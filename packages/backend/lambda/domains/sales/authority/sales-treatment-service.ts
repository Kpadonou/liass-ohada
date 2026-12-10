import { OrganizationFiscalRules, OrganizationRuleApprovalSchema } from "@/lambda/shared/services/organization-fiscal-rules";
import { verifyTreatmentBinding } from "./sales-treatment-integrity";
export { verifyTreatmentBinding } from "./sales-treatment-integrity";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  SalesInvoiceSchema,
  SalesTreatmentEntrySchema,
  SalesTreatmentSnapshotSchema,
} from "@liass-ohada/shared/sales";
import { RevisionStore } from "@/lambda/shared/authority/revision-store";
import {
  admission,
  assertArtifact,
  canonical,
  clean,
  hash,
} from "@/lambda/shared/authority/integrity";
import { KeyFactory } from "@/lambda/shared/key-builder";
import { TenantAccessService } from "@/lambda/shared/services/tenant-access-service";
import { AppError } from "@/lambda/shared/app-error";
import { verifyIssuedAuthority } from "./sales-issuance-authority-service";
import { SalesInvoiceRepository } from "../invoices/sales-invoice-repository";
import { BeninSalesProjectionScopeSchema } from "@liass-ohada/shared/fiscal-compliance";
import { beninSalesCommercialRate } from "@liass-ohada/shared/fiscal-compliance";
import { BENIN_DGI_TAX_GROUPS } from "../../fiscal-compliance/references/benin-tax-groups";

const ref = z.string().min(1).max(200);
const artifact = z
  .object({
    reference: ref,
    version: ref,
    digest: z.string().regex(/^[a-f0-9]{64}$/),
    bytes: z.string().max(65536),
  })
  .strict();
const grantSchema = z
  .object({
    orgId: ref,
    userId: ref,
    authorityReference: ref,
    authorityVersion: ref,
    rules: z
      .array(
        z
          .object({ id: ref, version: ref, digest: artifact.shape.digest })
          .strict(),
      )
      .min(1)
      .max(100),
  })
  .strict();
const organizationApprovalSchema = OrganizationRuleApprovalSchema;
const platformTaxReferenceSchema = z.object({ catalogVersion: ref, catalogDigest: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
async function organizationApproval(orgId: string, _actor: string) {
  return (await OrganizationFiscalRules.current(orgId)).approval;
}
const declaration = SalesTreatmentEntrySchema.omit({
  evidenceReference: true,
  evidenceVersion: true,
  evidenceDigest: true,
  approvalReference: true,
  approvalVersion: true,
  approvalDigest: true,
})
  .extend({ justification: z.string().min(1).max(2000) })
  .strict();
const reviewSchema = z
  .object({
    orgId: ref,
    invoiceId: ref,
    draftVersion: z.number().int().positive().safe(),
    draftDigest: artifact.shape.digest,
    draftBytes: z.string().max(131072).optional(),
    selectionBaseVersion: z.number().int().min(0).safe(),
    reviewer: ref,
    reviewedAt: z.string().datetime(),
    organizationRuleApproval: organizationApprovalSchema.optional(),
    platformTaxReference: platformTaxReferenceSchema.optional(),
    grant: grantSchema,
    entries: z.array(SalesTreatmentEntrySchema).min(1).max(100),
    artifacts: z.array(artifact).min(3).max(300),
  })
  .strict();
function store(invoiceId: string) {
  return new RevisionStore({
    type: "SALES_FISCAL_REVIEW",
    cap: 131072,
    revisionKey: KeyFactory.salesFiscalReviewRevisionSK,
    currentKey: () => KeyFactory.salesFiscalReviewCurrentSK(invoiceId),
    historyKey: (v) => KeyFactory.salesFiscalReviewHistorySK(invoiceId, v),
    digestField: "configurationDigest",
  });
}
function grant(orgId: string, actor: string) {
  // Deployment-controlled authority; absent/malformed configuration denies all. No public grant writer.
  const grants = z
    .array(grantSchema)
    .max(100)
    .parse(JSON.parse(process.env.SALES_FISCAL_REVIEW_AUTHORITIES ?? "[]"));
  const matches = grants.filter((g) => g.orgId === orgId && g.userId === actor);
  if (matches.length !== 1)
    throw new AppError(403, "SALES_TREATMENT_REVIEW_NOT_AUTHORIZED");
  return matches[0];
}
function platformRules() {
  return (["A", "B"] as const).map((taxGroup) => {
    const ratePercent = beninSalesCommercialRate(taxGroup, "XOF", BENIN_DGI_TAX_GROUPS);
    if (ratePercent === undefined) throw new AppError(409, "SALES_FISCAL_REFERENCE_UNAVAILABLE");
    const bytes = canonical({ protocol: "LIASS-SALES-BJ-PROJECTION-SCOPE-1", version: 1, country: "BJ", currency: "XOF",
      documentType: "FV", aib: "NONE", taxGroup,
      commercialTreatment: { kind: "VAT", label: taxGroup === "A" ? "EXO" : "TVA", ratePercent, effect: "ADDED_TO_NET" } });
    const reference = `BENIN_DGI_TAX_GROUPS:${taxGroup}`;
    return { reference, version: BENIN_DGI_TAX_GROUPS.catalogVersion, bytes, digest: hash(bytes) };
  });
}
function platformGrant(orgId: string, actor: string) {
  return { orgId, userId: actor, authorityReference: BENIN_DGI_TAX_GROUPS.catalogId,
    authorityVersion: BENIN_DGI_TAX_GROUPS.catalogVersion,
    rules: platformRules().map(rule => ({ id: rule.reference, version: rule.version, digest: rule.digest })) };
}
function currentPlatformTaxReference() {
  return { catalogVersion: BENIN_DGI_TAX_GROUPS.catalogVersion, catalogDigest: hash(canonical(BENIN_DGI_TAX_GROUPS)) };
}
function draftDigest(source: unknown) {
  return hash(canonical(clean(SalesInvoiceSchema.parse(source))));
}
const normalize = (v: string) =>
  v.includes(".") ? v.replace(/0+$/, "").replace(/\.$/, "") : v;
export function validateTreatmentReview(
  input: unknown,
  orgId: string,
  invoiceId: string,
) {
  const r = reviewSchema.parse(input);
  if (
    r.orgId !== orgId ||
    r.invoiceId !== invoiceId ||
    r.grant.orgId !== orgId ||
    r.grant.userId !== r.reviewer ||
    (r.organizationRuleApproval !== undefined && (
      r.organizationRuleApproval.orgId !== orgId ||
      r.organizationRuleApproval.ownerUserId !== r.reviewer ||
      r.organizationRuleApproval.approvalReference !== r.grant.authorityReference ||
      r.organizationRuleApproval.approvalVersion !== r.grant.authorityVersion ||
      canonical(r.organizationRuleApproval.rules.map((rule) => ({ id: rule.reference, version: rule.version, digest: rule.digest }))) !== canonical(r.grant.rules)
    )) || (r.platformTaxReference !== undefined && (
      canonical(r.platformTaxReference) !== canonical(currentPlatformTaxReference()) ||
      canonical(r.grant) !== canonical(platformGrant(orgId, r.reviewer)) ||
      r.organizationRuleApproval !== undefined
    ))
  )
    throw new AppError(409, "SALES_TREATMENT_BINDING_INVALID");
  const keys = new Set<string>();
  for (const a of r.artifacts) {
    assertArtifact(a);
    const key = canonical([a.reference, a.version]);
    if (keys.has(key))
      throw new AppError(409, "SALES_TREATMENT_ARTIFACT_DUPLICATE");
    keys.add(key);
  }
  const resolve = (reference: string, version: string, digest: string) => {
    const a = r.artifacts.find(
      (a) =>
        a.reference === reference &&
        a.version === version &&
        a.digest === digest,
    );
    if (!a) throw new AppError(409, "SALES_TREATMENT_ARTIFACT_UNAVAILABLE");
    return a;
  };
  if (
    new Set(r.entries.map((e) => e.sourceLineId)).size !== r.entries.length ||
    canonical(r.entries.map((e) => e.sourceLineId)) !==
      canonical(r.entries.map((e) => e.sourceLineId).sort())
  )
    throw new AppError(409, "SALES_TREATMENT_COORDINATES_INVALID");
  for (const e of r.entries) {
    const rule = r.grant.rules.find(
      (rule) => rule.id === e.ruleId && rule.version === e.ruleVersion,
    );
    if (!rule) throw new AppError(409, "SALES_TREATMENT_RULE_UNAPPROVED");
    resolve(rule.id, rule.version, rule.digest);
    const evidence = JSON.parse(
      resolve(e.evidenceReference, e.evidenceVersion, e.evidenceDigest).bytes,
    );
    const {
      evidenceReference,
      evidenceVersion,
      evidenceDigest,
      approvalReference,
      approvalVersion,
      approvalDigest,
      ...facts
    } = e;
    const expected = {
      orgId,
      documentType: "INVOICE",
      documentId: invoiceId,
      reviewedDraftVersion: r.draftVersion,
      ...facts,
    };
    const parsed = declaration.parse({
      ...facts,
      justification: evidence.justification,
    });
    if (
      canonical(evidence) !==
      canonical({ ...expected, justification: parsed.justification })
    )
      throw new AppError(409, "SALES_TREATMENT_EVIDENCE_INVALID");
    const approval = JSON.parse(
      resolve(approvalReference, approvalVersion, approvalDigest).bytes,
    );
    if (
      canonical(approval) !==
      canonical({
        orgId,
        ruleId: e.ruleId,
        ruleVersion: e.ruleVersion,
        evidenceReference,
        evidenceVersion,
        evidenceDigest,
        decision: r.platformTaxReference ? "PLATFORM_RULE_APPLIED" : "ACCEPTED",
        reviewedByUserId: r.reviewer,
        reviewedAt: r.reviewedAt,
        authorityReference: r.grant.authorityReference,
        authorityVersion: r.grant.authorityVersion,
      })
    )
      throw new AppError(409, "SALES_TREATMENT_APPROVAL_INVALID");
  }
  if (
    r.entries.some(
      (e) => e.kind !== r.entries[0].kind || e.label !== r.entries[0].label,
    )
  )
    throw new AppError(409, "SALES_TREATMENT_COMPONENT_CONFLICT");
  return r;
}
export class SalesTreatmentService {
  /** Consume a selected human review or an explicit owner-approved rule set. */
  static async captureSelected(
    orgId: string,
    invoice: unknown,
    issuer: string,
    issuedAt: string,
  ) {
    const draft = SalesInvoiceSchema.parse(invoice);
    let current: Awaited<ReturnType<RevisionStore["current"]>>;
    try {
      current = await store(draft.id).current(orgId);
    } catch (error) {
      if (!(error instanceof AppError) || error.messageCode !== "AUTHORITY_UNAVAILABLE") throw error;
      const taxReference = currentPlatformTaxReference();
      const rules = platformRules();
      const entries = draft.lines.map((line) => {
        const declared = line.fiscalClassification;
        if (declared?.status !== "DECLARED") throw new AppError(409, "SALES_TREATMENT_DECLARATION_INCOMPLETE");
        const rate = beninSalesCommercialRate(declared.group, draft.currency, BENIN_DGI_TAX_GROUPS);
        if (rate === undefined || line.taxRate === null || normalize(rate) !== normalize(line.taxRate))
          throw new AppError(409, "SALES_FISCAL_TREATMENT_UNSUPPORTED");
        const rule = rules.find((candidate) => candidate.reference.endsWith(`:${declared.group}`));
        if (!rule) throw new AppError(409, "SALES_FISCAL_REFERENCE_UNAVAILABLE");
        const scope = BeninSalesProjectionScopeSchema.parse(JSON.parse(rule.bytes));
        return { sourceLineId: line.id, lineKind: "ITEM" as const, taxId: "commercial-added-1" as const,
          ...scope.commercialTreatment, ruleId: rule.reference, ruleVersion: rule.version,
          justification: `Platform fiscal reference ${BENIN_DGI_TAX_GROUPS.catalogId}:${BENIN_DGI_TAX_GROUPS.catalogVersion}` };
      });
      await this.review(orgId, issuer, draft.id, { expectedVersion: draft.version,
        selectionBaseVersion: 0, entries, rules }, undefined, taxReference, issuedAt);
      current = await store(draft.id).current(orgId);
    }
    const reviewReference = String(current.revision.revisionId);
    const review = await this.resolve(orgId, draft.id, reviewReference);
    for (const line of draft.lines) {
      const entry = review.entries.find((e) => e.sourceLineId === line.id);
      const pin = review.grant.rules.find((r) => r.id === entry?.ruleId && r.version === entry.ruleVersion);
      const artifact = review.artifacts.find((a) => a.reference === pin?.id && a.version === pin.version && a.digest === pin.digest);
      const scope = artifact && BeninSalesProjectionScopeSchema.safeParse(JSON.parse(artifact.bytes));
      if (!line.fiscalClassification || line.fiscalClassification.status !== "DECLARED" || !scope?.success || scope.data.taxGroup !== line.fiscalClassification.group)
        throw new AppError(409, "SALES_TREATMENT_DECLARATION_MISMATCH");
    }
    return this.capture(orgId, draft, reviewReference, issuer, issuedAt);
  }
  /** Internal DEV command only; deployment configuration is the explicit review grant. */
  static async review(
    orgId: string,
    actor: string,
    invoiceId: string,
    input: unknown,
    approvedOrganizationRules?: z.infer<typeof organizationApprovalSchema>,
    platformTaxReference?: z.infer<typeof platformTaxReferenceSchema>,
    reviewedAtOverride?: string,
  ) {
    const request = z
      .object({
        expectedVersion: z.number().int().positive().safe(),
        selectionBaseVersion: z
          .number()
          .int()
          .min(0)
          .max(Number.MAX_SAFE_INTEGER - 1),
        entries: z.array(declaration).min(1).max(100),
        rules: z.array(artifact).min(1).max(100),
      })
      .strict()
      .parse(input);
    const approved = approvedOrganizationRules && await organizationApproval(orgId, actor);
    if (approvedOrganizationRules && canonical(approved) !== canonical(approvedOrganizationRules))
      throw new AppError(403, "SALES_ORGANIZATION_RULE_APPROVAL_CHANGED");
    if (platformTaxReference && canonical(platformTaxReference) !== canonical(currentPlatformTaxReference()))
      throw new AppError(409, "SALES_FISCAL_REFERENCE_UNAVAILABLE");
    const g = platformTaxReference ? platformGrant(orgId, actor) : approved ? {
      orgId, userId: actor, authorityReference: approved.approvalReference,
      authorityVersion: approved.approvalVersion,
      rules: approved.rules.map((r) => ({ id: r.reference, version: r.version, digest: r.digest })),
    } : grant(orgId, actor);
    if (platformTaxReference && (canonical(request.rules) !== canonical(platformRules()) || request.entries.some(entry => {
      const group = entry.ruleId.split(":").at(-1) ?? "";
      const rate = beninSalesCommercialRate(group as "A" | "B" | "C" | "D" | "E" | "F", "XOF", BENIN_DGI_TAX_GROUPS);
      return rate === undefined || normalize(rate) !== normalize(entry.ratePercent) ||
        entry.kind !== "VAT" || entry.effect !== "ADDED_TO_NET" || entry.label !== (group === "A" ? "EXO" : "TVA");
    })))
      throw new AppError(409, "SALES_FISCAL_REFERENCE_UNAVAILABLE");
    if (approved && canonical(request.rules) !== canonical(approved.rules))
      throw new AppError(409, "SALES_ORGANIZATION_RULE_APPROVAL_CHANGED");
    const ownerCheck = platformTaxReference ? undefined : await TenantAccessService.directOwnerAuthority(orgId, actor);
    const draft = await SalesInvoiceRepository.get(orgId, invoiceId);
    if (
      !draft ||
      draft.status !== "DRAFT" ||
      draft.version !== request.expectedVersion ||
      draft.currency !== "XOF"
    )
      throw new AppError(409, "SALES_TREATMENT_DRAFT_REQUIRED");
    if (
      draft.lines.length !== request.entries.length ||
      draft.lines.some(
        (l) =>
          !request.entries.some(
            (e) =>
              e.sourceLineId === l.id &&
              l.taxRate !== null && normalize(e.ratePercent) === normalize(l.taxRate),
          ) || !/[1-9]/.test(l.unitPrice),
      )
    )
      throw new AppError(409, "SALES_TREATMENT_LINE_MISMATCH");
    const id = randomUUID(),
      reviewedAt = reviewedAtOverride ?? new Date().toISOString();
    const artifacts = [...request.rules];
    const makeArtifact = (reference: string, payload: unknown) => {
      const bytes = canonical(payload);
      const a = { reference, version: "1", bytes, digest: hash(bytes) };
      artifacts.push(a);
      return a;
    };
    const entries = request.entries
      .map(({ justification, ...e }) => {
        const evidence = makeArtifact(`${id}:evidence:${e.sourceLineId}`, {
          orgId,
          documentType: "INVOICE",
          documentId: invoiceId,
          reviewedDraftVersion: draft.version,
          ...e,
          justification,
        });
        const approval = makeArtifact(`${id}:approval:${e.sourceLineId}`, {
          orgId,
          ruleId: e.ruleId,
          ruleVersion: e.ruleVersion,
          evidenceReference: evidence.reference,
          evidenceVersion: evidence.version,
          evidenceDigest: evidence.digest,
          decision: platformTaxReference ? "PLATFORM_RULE_APPLIED" : "ACCEPTED",
          reviewedByUserId: actor,
          reviewedAt,
          authorityReference: g.authorityReference,
          authorityVersion: g.authorityVersion,
        });
        return {
          ...e,
          evidenceReference: evidence.reference,
          evidenceVersion: evidence.version,
          evidenceDigest: evidence.digest,
          approvalReference: approval.reference,
          approvalVersion: approval.version,
          approvalDigest: approval.digest,
        };
      })
      .sort((a, b) =>
        a.sourceLineId < b.sourceLineId
          ? -1
          : a.sourceLineId > b.sourceLineId
            ? 1
            : 0,
      );
    const review = validateTreatmentReview(
      {
        orgId,
        invoiceId,
        draftVersion: draft.version,
        draftDigest: draftDigest(draft),
        draftBytes: canonical(clean(draft)),
        selectionBaseVersion: request.selectionBaseVersion,
        reviewer: actor,
        reviewedAt,
        ...(approved ? { organizationRuleApproval: approved } : {}),
        ...(platformTaxReference ? { platformTaxReference } : {}),
        grant: g,
        entries,
        artifacts,
      },
      orgId,
      invoiceId,
    );
    const configurationDigest = hash(canonical(review));
    const draftCheck = SalesInvoiceRepository.treatmentDraftCheck(
      orgId,
      invoiceId,
      draft.version,
    );
    await store(invoiceId).create(
      orgId,
      id,
      { review, configurationDigest },
      actor,
      [...(ownerCheck ? [ownerCheck] : []), draftCheck],
    );
    // A failed/ambiguous selection is not reported successful. Revision remains immutable and harmless.
    await store(invoiceId).select(
      orgId,
      id,
      request.selectionBaseVersion,
      actor,
      "ACTIVE",
      { configurationDigest },
      [...(ownerCheck ? [ownerCheck] : []), draftCheck],
    );
    return { reviewReference: id, digest: configurationDigest };
  }
  static async disable(
    orgId: string,
    actor: string,
    invoiceId: string,
    id: string,
    expectedVersion: number,
  ) {
    grant(orgId, actor);
    const check = await TenantAccessService.directOwnerAuthority(orgId, actor);
    const r = await store(invoiceId).revision(orgId, id);
    await store(invoiceId).select(
      orgId,
      id,
      expectedVersion,
      actor,
      "DISABLED",
      { configurationDigest: r.configurationDigest },
      [check],
    );
  }
  static async capture(
    orgId: string,
    invoice: unknown,
    reviewReference: string,
    issuer: string,
    issuedAt: string,
  ) {
    const draft = SalesInvoiceSchema.parse(invoice);
    const current = await store(draft.id).current(orgId);
    if (current.revision.revisionId !== reviewReference)
      throw new AppError(409, "SALES_TREATMENT_SELECTION_CONFLICT");
    const r = validateTreatmentReview(current.revision.review, orgId, draft.id);
    if (
      hash(canonical(r)) !== current.revision.configurationDigest ||
      draft.status !== "DRAFT" ||
      draft.currency !== "XOF" ||
      r.draftVersion !== draft.version ||
      r.draftDigest !== draftDigest(draft) ||
      (r.organizationRuleApproval ? r.organizationRuleApproval.approvedAt > issuedAt : r.reviewedAt > issuedAt)
    )
      throw new AppError(409, "SALES_TREATMENT_SOURCE_CONFLICT");
    if (issuer === r.reviewer && !r.organizationRuleApproval && !r.platformTaxReference)
      throw new AppError(403, "SALES_TREATMENT_SELF_ISSUANCE_DENIED");
    const organizationAuthority = r.organizationRuleApproval ? await OrganizationFiscalRules.current(orgId) : undefined;
    if (organizationAuthority && canonical(organizationAuthority.approval) !== canonical(r.organizationRuleApproval))
      throw new AppError(403, "SALES_ORGANIZATION_RULE_APPROVAL_CHANGED");
    const currentGrant = r.platformTaxReference ? platformGrant(orgId, r.reviewer) : organizationAuthority ? {
      orgId, userId: r.reviewer, authorityReference: organizationAuthority.approval.approvalReference,
      authorityVersion: organizationAuthority.approval.approvalVersion,
      rules: organizationAuthority.approval.rules.map(rule => ({ id: rule.reference, version: rule.version, digest: rule.digest })),
    } : grant(orgId, r.reviewer);
    if (canonical(currentGrant) !== canonical(r.grant)) throw new AppError(403, "SALES_TREATMENT_AUTHORITY_CHANGED");
    const ownerCheck = r.platformTaxReference ? undefined : await TenantAccessService.directOwnerAuthority(orgId, r.reviewer);
    const snapshot = SalesTreatmentSnapshotSchema.parse({
      protocol: "LIASS-SALES-LINE-TREATMENT-1",
      version: 1,
      orgId,
      documentType: "INVOICE",
      documentId: draft.id,
      reviewedDraftVersion: draft.version,
      issuedSourceVersion: draft.version + 1,
      issuanceEventReference: `INVOICE:${draft.id}:${draft.version + 1}`,
      capturedAt: issuedAt,
      entries: r.entries,
    });
    admission(snapshot, 131072);
    return {
      lineTreatmentSnapshot: snapshot,
      lineTreatmentDigest: hash(canonical(snapshot)),
      treatmentReviewReference: reviewReference,
      checks: [current.check, ...(ownerCheck ? [ownerCheck] : []), ...(organizationAuthority ? [organizationAuthority.check] : [])],
    };
  }
  /** Additive trusted issued-evidence read; callers supply verified org/source permission. */
  static async readIssued(
    orgId: string,
    invoiceId: string,
    clientRequestId: string,
    strictFiscal = false,
  ) {
    const invoice = await SalesInvoiceRepository.get(
      orgId,
      invoiceId,
      strictFiscal,
    );
    const receipt = await SalesInvoiceRepository.getIssueIdempotency(
      orgId,
      clientRequestId,
    );
    if (
      !invoice ||
      invoice.status !== "ISSUED" ||
      !receipt ||
      !invoice.treatmentReviewReference ||
      receipt.invoiceId !== invoice.id ||
      receipt.invoiceNumber !== invoice.invoiceNumber ||
      receipt.issueDate !== invoice.issueDate ||
      receipt.originalExpectedVersion + 1 !== invoice.version ||
      receipt.issuanceAuthorityDigest !== invoice.issuanceAuthorityDigest ||
      receipt.lineTreatmentDigest !== invoice.lineTreatmentDigest ||
      receipt.treatmentReviewReference !== invoice.treatmentReviewReference
    )
      throw new AppError(409, "SALES_TREATMENT_RECEIPT_INTEGRITY");
    verifyIssuedAuthority(invoice, orgId);
    verifyTreatmentBinding(invoice, orgId);
    const review = await this.resolve(
      orgId,
      invoiceId,
      invoice.treatmentReviewReference,
    );
    if (
      canonical(review.entries) !==
        canonical(invoice.lineTreatmentSnapshot!.entries) ||
      review.draftVersion !==
        invoice.lineTreatmentSnapshot!.reviewedDraftVersion ||
      (review.organizationRuleApproval ? review.organizationRuleApproval.approvedAt > invoice.issuedAt : review.reviewedAt > invoice.issuedAt)
    )
      throw new AppError(409, "SALES_TREATMENT_REVIEW_BINDING_INVALID");
    if (strictFiscal) {
      if (invoice.updatedAt !== invoice.issuedAt)
        throw new AppError(409, "SALES_TREATMENT_SOURCE_CONFLICT");
      if (
        !review.draftBytes ||
        hash(review.draftBytes) !== review.draftDigest ||
        canonical(JSON.parse(review.draftBytes)) !== review.draftBytes
      )
        throw new AppError(409, "SALES_TREATMENT_SOURCE_CONFLICT");
      const draft = SalesInvoiceSchema.parse(JSON.parse(review.draftBytes));
      if (
        draft.status !== "DRAFT" ||
        draft.id !== invoice.id ||
        draft.version !== review.draftVersion ||
        canonical(clean(draft)) !== review.draftBytes
      )
        throw new AppError(409, "SALES_TREATMENT_SOURCE_CONFLICT");
      const lifecycle = new Set([
        "status",
        "taxResolution",
        "version",
        "updatedAt",
        "invoiceNumber",
        "issueDate",
        "issuedAt",
        "issuanceAuthoritySnapshot",
        "issuanceAuthorityDigest",
        "lineTreatmentSnapshot",
        "lineTreatmentDigest",
        "treatmentReviewReference",
        "fiscalPreparationIntent",
        "fiscalOperatorSnapshot",
      ]);
      const economic = (v: object) =>
        Object.fromEntries(
          Object.entries(clean(v))
            .filter(([k]) => !lifecycle.has(k))
            .map(([k, v]) => [
              k,
              k === "lines"
                ? [...v].map(({ taxResolution: _draftResolution, ...line }) => line)
                    .sort((a, b) => a.position - b.position)
                : v,
            ]),
        );
      if (canonical(economic(draft)) !== canonical(economic(invoice)))
        throw new AppError(409, "SALES_TREATMENT_SOURCE_CONFLICT");
    }
    return { invoice, review };
  }
  static async resolve(
    orgId: string,
    invoiceId: string,
    reviewReference: string,
  ) {
    const revision = await store(invoiceId).revision(orgId, reviewReference);
    const review = validateTreatmentReview(revision.review, orgId, invoiceId);
    if (hash(canonical(review)) !== revision.configurationDigest)
      throw new AppError(409, "SALES_TREATMENT_REVIEW_TAMPERED");
    return review;
  }
}
