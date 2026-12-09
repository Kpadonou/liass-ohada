import { z } from "zod";
import { FiscalIssuanceBindingSchema } from "@liass-ohada/shared/shared";
import { SalesFiscalAuthorizationService } from "@/lambda/domains/sales/authority/sales-fiscal-authorization";
import { OrganizationLegalIdentityService } from "@/lambda/shared/services/organization-legal-identity-service";
import { OrganizationFiscalRepository } from "@/lambda/shared/repositories/organization-fiscal-repository";
import { FiscalRepository } from "./fiscal-repository";
import { SalesV1CertificationInternalSchema } from "./sales-v1-persistence-model";

const requestSchema = z.object({ orgId: z.string().min(1), userId: z.string().min(1),
  invoiceId: z.string().min(1).max(200), sellerIfu: z.string().min(1),
  fiscalBinding: FiscalIssuanceBindingSchema }).strict();

/** Authorized read-only TEST boundary. No synthetic writer guard, credential or provider operation. */
export class SalesV1RealEvidenceReader {
  static async read(input: z.input<typeof requestSchema>) {
    const request = requestSchema.parse(input);
    if (process.env.SALES_FISCAL_V1_REAL_READ_ENABLED !== "1" ||
      !["dev", "test"].includes(process.env.STAGE ?? "") ||
      request.fiscalBinding.environment !== "TEST")
      throw new Error("SALES_REAL_EVIDENCE_READ_DISABLED");
    await SalesFiscalAuthorizationService.authorize(request.orgId, request.userId, true);
    const stored = await FiscalRepository.getSalesV1Certification(request.orgId, request.invoiceId);
    if (!stored) throw new Error("SALES_REAL_EVIDENCE_MISSING");
    const certification = SalesV1CertificationInternalSchema.parse(stored);
    const { source, fiscal, readiness } = certification.preparationSnapshot;
    if (source.orgId !== request.orgId || source.source.domain !== "SALES" ||
      source.source.documentType !== "INVOICE" || source.source.documentId !== request.invoiceId ||
      source.issuanceEvidence.event !== "SALES_ISSUED" ||
      source.currency.code !== "XOF" || source.currency.minorUnitScale !== 0 ||
      fiscal.documentType !== "FV" || fiscal.tradeClassification !== "DOMESTIC" || fiscal.aib !== "NONE" ||
      fiscal.lines.some(line => !["A", "B"].includes(line.taxGroup ?? "")) ||
      !fiscal.paymentDeclaration || !fiscal.operator ||
      fiscal.paymentDeclaration.reduce((sum, row) => sum + BigInt(row.amountMinor), 0n) !== BigInt(source.totals.totalMinor) ||
      (fiscal.connectionId && fiscal.connectionId !== request.fiscalBinding.connectionId))
      throw new Error("SALES_REAL_EVIDENCE_INELIGIBLE");
    // Platform Core owns the selected, verified taxpayer identity and TEST connection.
    const connection = await OrganizationFiscalRepository.resolveBoundIssuanceConnection(request.orgId, request.fiscalBinding);
    const taxpayer = await OrganizationLegalIdentityService.readFiscalTaxpayerAuthority(request.orgId);
    const sellerIfus = source.seller.identifiers.filter(i => i.scheme === "IFU" && i.issuingCountry === "BJ");
    if (!taxpayer.ifu || taxpayer.ifu !== request.sellerIfu ||
      connection.data.taxpayerIfu !== request.sellerIfu || sellerIfus.length !== 1 ||
      sellerIfus[0].value !== request.sellerIfu ||
      source.sellerProvenance.identityReference !== taxpayer.binding.reference ||
      source.sellerProvenance.identityVersion !== taxpayer.binding.version ||
      source.sellerProvenance.identityDigest !== taxpayer.binding.digest)
      throw new Error("SALES_REAL_SELLER_BINDING_MISMATCH");
    return { certification, connectionId: connection.data.connectionId,
      // Local readiness deliberately cannot authorize mutation or satisfy A05/legal applicability.
      providerMutationEnabled: false as const,
      unresolved: ["A05_FISCAL_CURRENCY_AUTHORITY_REQUIRED", "FISCAL_APPLICABILITY_NOT_ESTABLISHED"] as const,
      sourceReadiness: readiness };
  }
}
