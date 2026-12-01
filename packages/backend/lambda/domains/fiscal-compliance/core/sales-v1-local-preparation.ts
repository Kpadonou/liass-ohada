import { z } from "zod";
import { BeninPreparationInputSchema, FiscalLocalReadinessSchema, FiscalizableDocumentV1Schema } from "@liass-ohada/shared/fiscal-compliance";
import { SalesFiscalizableDocumentProducer } from "../../sales/references/sales-fiscalizable-document-producer";
import { FiscalRepository } from "./fiscal-repository";
import { AppError } from "@/lambda/shared/app-error";

const Request = z.object({
  orgId: z.string().min(1).max(200),
  invoiceId: z.string().min(1).max(200),
  issuanceCommandId: z.string().uuid(),
  environment: z.literal("TEST"),
  preparation: BeninPreparationInputSchema,
}).strict();

/** Local, read-only V1 preparation. D09/A15/D15 have not authorized a fiscal revision writer. */
export class SalesV1LocalPreparation {
  static async prepare(input: z.input<typeof Request>) {
    const request = Request.parse(input);
    const produced = await SalesFiscalizableDocumentProducer.projectInvoice({
      orgId: request.orgId, invoiceId: request.invoiceId, issuanceCommandId: request.issuanceCommandId,
    });
    // Read-only D09 fence. A future writer must enforce this in the same atomic transaction.
    if (await FiscalRepository.getCertification(request.orgId, {
      environment: request.environment, sourceDocumentType: "INVOICE", sourceDocumentId: request.invoiceId,
    })) throw new AppError(409, "FISCAL_CERTIFICATION_ALREADY_EXISTS");
    const document = FiscalizableDocumentV1Schema.parse(produced.document);
    const fiscal = request.preparation;
    const fail = (): never => { throw new AppError(409, "FISCAL_CLASSIFICATION_INVALID"); };
    if (document.orgId !== request.orgId || document.source.documentId !== request.invoiceId ||
      document.kind !== "INVOICE" || document.currency.code !== "XOF" || document.currency.minorUnitScale !== 0 ||
      fiscal.documentType !== "FV" || fiscal.tradeClassification !== "DOMESTIC" || fiscal.aib !== "NONE" ||
      !fiscal.classificationEvidence || fiscal.lines.length !== document.lines.length ||
      fiscal.lines.some(line => line.taxSpecificMinor !== undefined || line.stayTax !== undefined)) fail();
    const reviewed = new Map(produced.evidence.classifications.map(c => [c.sourceLineId, c]));
    const declared = new Map(fiscal.lines.map(line => [line.sourceLineId, line]));
    if (declared.size !== document.lines.length || document.lines.some(line => {
      const proof = reviewed.get(line.lineId), assertion = declared.get(line.lineId);
      return !proof || !assertion ||
        assertion.classificationEvidence !== `${proof.ruleReference}:${proof.ruleVersion}:${proof.ruleDigest}` ||
        assertion.taxGroup !== proof.declaredGroup;
    })) fail();
    // An ordinary Sales tax identifier is not a verified Benin IFU.
    if (fiscal.buyerIdentity?.kind === "BJ_IFU" ||
      (document.buyer.kind === "IDENTIFIED" && (document.buyer.party?.identifiers.length ?? 0) > 0 && fiscal.buyerIdentity?.kind === "NO_IFU")) fail();
    if (fiscal.paymentDeclaration && fiscal.paymentDeclaration.reduce((sum, row) => sum + BigInt(row.amountMinor), 0n) !== BigInt(document.totals.totalMinor)) fail();
    const profile = await FiscalRepository.getProfile(request.orgId);
    const connection = fiscal.connectionId ? await FiscalRepository.getConnection(request.orgId, request.environment, fiscal.connectionId) : undefined;
    const issues: z.infer<typeof FiscalLocalReadinessSchema>["issues"] = [];
    const issue = (code: typeof issues[number]["code"]) => issues.push({ code });
    if (!profile) issue("FISCAL_PROFILE_MISSING");
    if (!profile?.sellerIfu) issue("SELLER_IFU_MISSING");
    if (!profile?.legalName || !profile.address) issue("SELLER_LEGAL_IDENTITY_INCOMPLETE");
    if (!connection) issue("CONNECTION_MISSING");
    if (!connection?.credentialAlias) issue("CREDENTIAL_REFERENCE_MISSING");
    if (!connection?.nim) issue("CONNECTION_NIM_MISSING");
    if (!fiscal.buyerIdentity) issue("BUYER_FISCAL_IDENTITY_INCOMPLETE");
    if (!fiscal.operator) issue("OPERATOR_INCOMPLETE");
    if (!fiscal.paymentDeclaration) issue("PAYMENT_DECLARATION_INCOMPLETE");
    const localInputsComplete = issues.length === 0;
    issue("CURRENCY_PROVIDER_CONFIRMATION_REQUIRED");
    issue("PROVIDER_MAPPING_NOT_ENABLED");
    const readiness = FiscalLocalReadinessSchema.parse({ kind: "LOCAL_READINESS", localInputsComplete,
      providerMutationEnabled: false, issues });
    return Object.freeze({ document, evidence: produced.evidence, fiscal, readiness,
      eligibility: produced.readiness,
      expected: Object.freeze({ itemTotalsMinor: Object.freeze(document.lines.map(line => line.totalMinor)),
        totalMinor: document.totals.totalMinor }),
      integrationVersion: "LIASS-SALES-FISCAL-LOCAL-1" as const });
  }
}
