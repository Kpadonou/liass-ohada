import { salesBuyerIdentityMatches } from "@/lambda/domains/fiscal-compliance/core/sales-buyer-identity";
const source = (value?: string) => ({ buyer: { kind: "IDENTIFIED", party: { identifiers: value ? [{ scheme: "UNCLASSIFIED", value }] : [] } } }) as Parameters<typeof salesBuyerIdentityMatches>[0];
test("declared IFU preserves leading zeros and must match immutable source", () => {
 expect(salesBuyerIdentityMatches(source("0012345678901"), { kind: "BJ_IFU", ifu: "0012345678901" })).toBe(true);
 expect(salesBuyerIdentityMatches(source("0012345678901"), { kind: "BJ_IFU", ifu: "0012345678902" })).toBe(false);
 expect(salesBuyerIdentityMatches(source("123"), { kind: "BJ_IFU", ifu: "123" })).toBe(false);
});
test("no IFU needs no separate declaration and cannot discard an issued identifier", () => {
 expect(salesBuyerIdentityMatches(source(), { kind: "NO_IFU" })).toBe(true);
 expect(salesBuyerIdentityMatches(source("0012345678901"), { kind: "NO_IFU" })).toBe(false);
});
