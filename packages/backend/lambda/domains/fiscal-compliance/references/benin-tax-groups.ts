import { BeninFiscalReferenceCatalogSchema, type BeninFiscalReferenceCatalog } from "@liass-ohada/shared/fiscal-compliance";

const annex = {
  title: "Auto-déclaration SFE avec e-MECeF, annexe 1",
  kind: "DGI_SELF_DECLARATION" as const,
  version: "repository source register, reviewed 2026-11-25",
  location: "packages/backend/docs/fiscal-compliance/dgi-reference/certification/Auto_declaration_de_SFE_avec_e-MECeF.docx",
  sha256: "7d2d9f68904124c4490c4b944b7af0d9419e4f9ad62bf71a099639c449a34120",
};
const api = {
  title: "e-MECeF API OpenAPI snapshot",
  kind: "DGI_SWAGGER" as const,
  version: "2026-10-08",
  location: "packages/backend/docs/fiscal-compliance/dgi-reference/api/benin-emecef-openapi-2026-10-08.json",
  sha256: "d9de3f90a6ed78bb1ce970e81cfbacca780a999ddc09690c9acd893e47b47438",
};
const historicalApi = {
  title: "e-MECeF API v1.0",
  kind: "DGI_API_DOCUMENT" as const,
  version: "2021-01-15",
  location: "packages/backend/docs/fiscal-compliance/dgi-reference/api/e-MECeF_API_v1.0.pdf",
  sha256: "45d8fa9cf87a391f1a68057bb6b1eec41c45b3ba5431720982ece875a0e6c3b7",
};
const cgi = {
  title: "Code général des impôts du Bénin 2026, article 241",
  kind: "BENIN_CGI" as const,
  version: "2026 edition",
  location: "https://apisiteweb.impots.bj/media/6adcbd46ab83b_B%C3%A9nin-Code%20G%C3%A9n%C3%A9ral%20des%20Imp%C3%B4ts%202026.pdf#page=116",
};

const catalog = {
  country: "BJ",
  catalogId: "BENIN_DGI_TAX_GROUPS",
  catalogVersion: "2026-12-10.1",
  maintainedBy: "FISCAL_COMPLIANCE",
  sourceReviewedAt: "2026-12-10",
  sources: [annex, api, cgi],
  groups: [
    { code: "A", label: "EXO", description: "Exonéré selon l’annexe 1 de l’auto-déclaration SFE.", treatment: "EXEMPTION", rate: { value: 0, basis: "HISTORICAL_DGI_EXAMPLE", source: historicalApi }, selectable: true, clarificationRequired: false, sources: [annex, api] },
    { code: "B", label: "TAX", description: "Taxable; ordinary VAT applies to operations legally subject to VAT. Current general rate is 18%; eligibility and exemptions remain subject to the CGI.", treatment: "ORDINARY_VAT", rate: { value: 18, basis: "OFFICIAL_LEGAL_RULE", source: cgi }, selectable: true, clarificationRequired: true, sources: [annex, api, cgi] },
    { code: "C", label: "EXP", description: "Exportation de produits taxables. Do not infer export eligibility or a domestic VAT treatment from this classification alone.", treatment: "EXPORT", rate: { value: 0, basis: "HISTORICAL_DGI_EXAMPLE", source: historicalApi }, selectable: true, clarificationRequired: true, sources: [annex, api] },
    { code: "D", label: "MP", description: "TVA régime d’exception. The historical 18% example does not establish universal eligibility or calculation rules.", treatment: "EXCEPTIONAL", rate: { value: 18, basis: "HISTORICAL_DGI_EXAMPLE", source: historicalApi }, selectable: true, clarificationRequired: true, sources: [annex, api] },
    { code: "E", label: "TPS", description: "Régime fiscal TPS. No universal VAT rate or eligibility rule is assigned by this reference.", treatment: "TPS", selectable: true, clarificationRequired: true, sources: [annex, api] },
    { code: "F", label: "RES", description: "Réservé selon le registre DGI du dépôt; distinct from specific tax and stay tax.", treatment: "RESERVED", selectable: false, clarificationRequired: true, sources: [annex, api] },
  ],
} satisfies BeninFiscalReferenceCatalog;

/** Versioned, platform-maintained reference. Updates require a source review and version change. */
export const BENIN_DGI_TAX_GROUPS: BeninFiscalReferenceCatalog = BeninFiscalReferenceCatalogSchema.parse(catalog);
