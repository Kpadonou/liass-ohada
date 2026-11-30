import {
  SalesTreatmentSnapshotSchema,
  type SalesIssuedInvoice,
} from "@liass-ohada/shared/sales";
import { canonical, hash } from "@/lambda/shared/authority/integrity";
import { AppError } from "@/lambda/shared/app-error";
const normalize = (v: string) =>
  v.includes(".") ? v.replace(/0+$/, "").replace(/\.$/, "") : v;
export function verifyTreatmentBinding(
  invoice: SalesIssuedInvoice,
  orgId: string,
) {
  if (
    !invoice.lineTreatmentSnapshot &&
    !invoice.lineTreatmentDigest &&
    !invoice.treatmentReviewReference
  )
    return;
  const s = SalesTreatmentSnapshotSchema.parse(invoice.lineTreatmentSnapshot);
  if (
    new Set(s.entries.map((e) => e.sourceLineId)).size !== s.entries.length ||
    canonical(s.entries.map((e) => e.sourceLineId)) !==
      canonical(s.entries.map((e) => e.sourceLineId).sort())
  )
    throw new AppError(409, "SALES_TREATMENT_COORDINATES_INVALID");
  if (
    !invoice.treatmentReviewReference ||
    invoice.lineTreatmentDigest !== hash(canonical(s)) ||
    s.orgId !== orgId ||
    s.documentId !== invoice.id ||
    s.issuedSourceVersion !== invoice.version ||
    s.reviewedDraftVersion + 1 !== invoice.version ||
    s.capturedAt !== invoice.issuedAt ||
    s.issuanceEventReference !==
      invoice.issuanceAuthoritySnapshot?.issuanceEventReference ||
    s.entries.length !== invoice.lines.length ||
    invoice.lines.some(
      (l) =>
        !s.entries.some(
          (e) =>
            e.sourceLineId === l.id &&
            normalize(e.ratePercent) === normalize(l.taxRate),
        ),
    )
  )
    throw new AppError(409, "SALES_TREATMENT_ISSUANCE_INTEGRITY");
}
