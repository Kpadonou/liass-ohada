import { BENIN_DGI_TAX_GROUPS } from "@/lambda/domains/fiscal-compliance/references/benin-tax-groups";
import { handler } from "@/lambda/domains/fiscal-compliance/handlers/get-tax-reference";
import { BeninFiscalReferenceCatalogSchema } from "@liass-ohada/shared/fiscal-compliance";

test("catalog contains every DGI group with source-backed, distinct treatment", () => {
  expect(BeninFiscalReferenceCatalogSchema.parse(BENIN_DGI_TAX_GROUPS)).toEqual(BENIN_DGI_TAX_GROUPS);
  expect(BENIN_DGI_TAX_GROUPS.groups.map(group => group.code)).toEqual(["A", "B", "C", "D", "E", "F"]);
  expect(BENIN_DGI_TAX_GROUPS.groups.map(group => group.treatment)).toEqual([
    "EXEMPTION", "ORDINARY_VAT", "EXPORT", "EXCEPTIONAL", "TPS", "RESERVED",
  ]);
  expect(BENIN_DGI_TAX_GROUPS.groups.find(group => group.code === "F")).toMatchObject({ selectable: false, clarificationRequired: true });
  expect(BENIN_DGI_TAX_GROUPS.groups.find(group => group.code === "F")).not.toHaveProperty("rate");
  for (const group of BENIN_DGI_TAX_GROUPS.groups) {
    expect(group.sources.length).toBeGreaterThan(0);
    if (group.code === "B") expect(group.rate).toMatchObject({ value: 18, basis: "OFFICIAL_LEGAL_RULE", source: { kind: "BENIN_CGI" } });
    else if (group.rate) expect(group.rate.basis).toBe("HISTORICAL_DGI_EXAMPLE");
  }
  expect(BENIN_DGI_TAX_GROUPS.groups.find(group => group.code === "E")).not.toHaveProperty("rate");
});

test("commercial calculator only supports declared A/B XOF treatments", () => {
  const { beninSalesCommercialRate } = require("@liass-ohada/shared/fiscal-compliance");
  expect(beninSalesCommercialRate("A", "XOF", BENIN_DGI_TAX_GROUPS)).toBe("0");
  expect(beninSalesCommercialRate("B", "XOF", BENIN_DGI_TAX_GROUPS)).toBe("18");
  for (const group of ["C", "D", "E", "F"] as const) expect(beninSalesCommercialRate(group, "XOF", BENIN_DGI_TAX_GROUPS)).toBeUndefined();
  expect(beninSalesCommercialRate("B", "EUR", BENIN_DGI_TAX_GROUPS)).toBeUndefined();
});

test("catalog rejects duplicate and invented group F rate assignments", () => {
  const duplicate = { ...BENIN_DGI_TAX_GROUPS, groups: [...BENIN_DGI_TAX_GROUPS.groups.slice(0, 5), BENIN_DGI_TAX_GROUPS.groups[0]] };
  expect(BeninFiscalReferenceCatalogSchema.safeParse(duplicate).success).toBe(false);
  const f = BENIN_DGI_TAX_GROUPS.groups.find(group => group.code === "F")!;
  const invented = { ...BENIN_DGI_TAX_GROUPS, groups: BENIN_DGI_TAX_GROUPS.groups.map(group => group.code === "F" ? { ...group, rate: { value: 0, basis: "HISTORICAL_DGI_EXAMPLE", source: BENIN_DGI_TAX_GROUPS.sources[1] } } : group) };
  expect(BeninFiscalReferenceCatalogSchema.safeParse(invented).success).toBe(false);
  expect(f).toMatchObject({ treatment: "RESERVED", selectable: false });
});

test("reference endpoint returns the shared catalog without tenant or product lookup", async () => {
  const result = await handler({
    headers: {},
    requestContext: { authorizer: { jwt: { claims: { sub: "user-1" } } } },
    queryStringParameters: null,
    pathParameters: null,
    body: null,
  } as never);
  expect(result.statusCode).toBe(200);
  expect(JSON.parse(result.body!)).toEqual({ data: BENIN_DGI_TAX_GROUPS });
});
