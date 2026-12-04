import { z } from "zod";
import { hash, clean } from "@/lambda/shared/authority/integrity";
import { canonicalBeninRequest, InvoiceRequestDataDtoSchema } from "../providers/benin-emecef/invoice-dtos";
import { beninItemAmount } from "../providers/benin-emecef/benin-item-amount";
import { calculateBeninSpecificTaxTtcLine } from "../providers/benin-emecef/benin-tax-calculation";
import { SalesV1DurablePreparation } from "./sales-v1-durable-preparation";
import type { SalesV1CertificationInternal } from "./sales-v1-persistence-model";
import type { FiscalPrincipal, VerifiedFiscalPreparation } from "./synthetic-fiscal-orchestrator";
import type { FiscalObligationIdentity } from "./fiscal-attempt-state";

const configurationSchema = z.object({ invoiceId: z.string().min(1).max(200),
  sellerIfu: z.string().min(1).max(100), operatorUserId: z.string().min(1).max(200) }).strict();

/** Shared Sales V1 mapping math; the caller supplies an authorized evidence reader. */
export function salesBeninPreparation(configuration: z.input<typeof configurationSchema>,
  read: (orgId: string, userId: string, invoiceId: string) => Promise<SalesV1CertificationInternal>) {
  const config = configurationSchema.parse(configuration);
  return async (principal: FiscalPrincipal, identity: FiscalObligationIdentity): Promise<VerifiedFiscalPreparation> => {
    if (identity.sourceDomain !== "sales" || identity.sourceDocumentType !== "INVOICE" ||
      identity.sourceDocumentId !== config.invoiceId || identity.environment !== "TEST" ||
      identity.jurisdiction !== "BJ" || identity.obligation !== "NORMALIZE" ||
      identity.orgId !== principal.orgId || principal.actorId !== config.operatorUserId)
      throw new Error("FISCAL_MAPPING_SCOPE_DENIED");
    const stored = await read(principal.orgId, principal.actorId, config.invoiceId);
    const { source, fiscal, evidence, expected } = stored.preparationSnapshot;
    if (source.currency.code !== "XOF" || source.currency.minorUnitScale !== 0 ||
      fiscal.documentType !== "FV" || fiscal.tradeClassification !== "DOMESTIC" || fiscal.aib !== "NONE" ||
      !fiscal.paymentDeclaration || !fiscal.operator || expected.totalMinor === "0")
      throw new Error("FISCAL_MAPPING_EVIDENCE_MISSING");
    const safe = (value: string): number => {
      const n = BigInt(value);
      if (n < 0n || n > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("FISCAL_AMOUNT_UNSUPPORTED");
      return Number(n);
    };
    const quantity = (value: string) => {
      const [whole, fraction = ""] = value.split(".");
      if (fraction.length > 3) throw new Error("FISCAL_QUANTITY_UNREPRESENTABLE");
      const milli = BigInt(whole) * 1000n + BigInt((fraction || "0").padEnd(3, "0"));
      const n = Number(value);
      if (milli <= 0n || !Number.isFinite(n) || Number(n.toFixed(3)) !== n)
        throw new Error("FISCAL_QUANTITY_UNREPRESENTABLE");
      return { milli, n };
    };
    const declarations = new Map(fiscal.lines.map(line => [line.sourceLineId, line]));
    const reviewed = new Map(evidence.classifications.map(line => [line.sourceLineId, line]));
    const groups: NonNullable<VerifiedFiscalPreparation["fiscalGroupTotals"]> = {};
    const items = source.lines.map((line, index) => {
      const declaration = declarations.get(line.lineId), review = reviewed.get(line.lineId);
      if (!declaration || !review || declaration.taxGroup !== review.declaredGroup ||
        declaration.classificationEvidence !== `${review.ruleReference}:${review.ruleVersion}:${review.ruleDigest}` ||
        !["A", "B"].includes(declaration.taxGroup) || line.taxes.length !== 1 ||
        line.taxes[0].kind !== "VAT" || line.taxes[0].effect !== "ADDED_TO_NET" ||
        line.totalMinor !== expected.itemTotalsMinor[index] ||
        BigInt(line.netMinor) + BigInt(line.taxes[0].amountMinor) !== BigInt(line.totalMinor))
        throw new Error("FISCAL_MAPPING_AMOUNT_MISMATCH");
      const q = quantity(line.quantity), total = BigInt(line.totalMinor);
      if (total <= 0n) throw new Error("FISCAL_MAPPING_AMOUNT_MISMATCH");
      const floor = (total * 1000n) / q.milli;
      const candidates = [floor, floor + 1n].filter(v => v <= BigInt(Number.MAX_SAFE_INTEGER));
      const price = candidates.map(v => Number(v)).find(v => beninItemAmount(v, q.n) === total);
      if (price === undefined || price <= 0)
        throw new Error("FISCAL_PRICE_UNREPRESENTABLE");
      const group = declaration.taxGroup as "A" | "B";
      const reconstructed = calculateBeninSpecificTaxTtcLine({ priceTtc: safe(line.totalMinor),
        vatRateBasisPoints: group === "B" ? 1800 : 0 });
      if (reconstructed.baseNet !== safe(line.netMinor) ||
        reconstructed.vat !== safe(line.taxes[0].amountMinor))
        throw new Error("FISCAL_MAPPING_AMOUNT_MISMATCH");
      const previous = groups[group] ?? { gross: 0, net: 0, tax: 0 };
      const add = (a: number, b: string) => safe((BigInt(a) + BigInt(b)).toString());
      groups[group] = { gross: add(previous.gross, line.totalMinor),
        net: add(previous.net, line.netMinor), tax: add(previous.tax, line.taxes[0].amountMinor) };
      return { code: line.lineId, name: line.description, price, quantity: q.n, taxGroup: group };
    });
    const total = safe(expected.totalMinor);
    const payment = fiscal.paymentDeclaration.map(row => ({ name: row.method, amount: safe(row.amountMinor) }));
    if (payment.reduce((sum, row) => sum + BigInt(row.amount), 0n) !== BigInt(total) ||
      items.length !== declarations.size || items.length !== reviewed.size ||
      source.lines.reduce((sum, line) => sum + BigInt(line.totalMinor), 0n) !== BigInt(total))
      throw new Error("FISCAL_MAPPING_AMOUNT_MISMATCH");
    const invoice = InvoiceRequestDataDtoSchema.parse({ ifu: config.sellerIfu, type: "FV", items,
      client: fiscal.buyerIdentity?.kind === "BJ_IFU" ? { ifu: fiscal.buyerIdentity.ifu } : undefined,
      operator: { name: fiscal.operator.name }, payment });
    const payload = { invoice, expected: { itemTotals: expected.itemTotalsMinor.map(safe), total } };
    return { identity, sourceDigest: source.snapshotDigest,
      requestDigest: hash(canonicalBeninRequest(clean(payload))), total,
      fiscalGroupTotals: groups, fiscalAdditionalTotals: { aib: 0, ts: 0 }, payload };
  };
}

/** Offline test-only wrapper retains the synthetic durable-reader guard. */
export function salesBeninSyntheticPreparation(configuration: z.input<typeof configurationSchema>) {
  return salesBeninPreparation(configuration, async (orgId, userId, invoiceId) => {
    if (process.env.NODE_ENV !== "test") throw new Error("FISCAL_MAPPING_SCOPE_DENIED");
    return SalesV1DurablePreparation.get({ orgId, userId, invoiceId, environment: "TEST" });
  });
}
