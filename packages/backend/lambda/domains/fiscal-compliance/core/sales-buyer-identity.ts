import type { FiscalizableDocumentV1 } from "@liass-ohada/shared/fiscal-compliance";
/** Customer declaration, format checked only. Never evidence of DGI acceptance. */
export function salesBuyerIdentityMatches(document: FiscalizableDocumentV1, buyer: { kind: string; ifu?: string } | undefined): boolean {
  if (!buyer) return true;
  const identifiers = document.buyer.kind === "IDENTIFIED" ? document.buyer.party?.identifiers ?? [] : [];
  if (buyer.kind === "NO_IFU") return identifiers.length === 0;
  return buyer.kind === "BJ_IFU" && /^[0-9]{13}$/.test(buyer.ifu ?? "") && identifiers.length === 1 && identifiers[0].value === buyer.ifu;
}
