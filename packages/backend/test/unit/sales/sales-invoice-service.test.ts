import { OrganizationRepository } from "@/lambda/shared/repositories/organization-repository";
import { TenantAccessService } from "@/lambda/shared/services/tenant-access-service";
import { calculationBinding } from "@/lambda/domains/sales/authority/commercial-policy";
import { mockAuthorities } from "../issuance-authority/fixtures";
import { SalesInvoiceService } from "@/lambda/domains/sales/invoices/sales-invoice-service";
import {
  SalesInvoiceRepository,
  SalesInvoiceIssueTransactionError,
  SalesInvoiceWriteConflictError,
} from "@/lambda/domains/sales/invoices/sales-invoice-repository";
import { SalesCustomerService } from "@/lambda/domains/sales/customers/sales-customer-service";
import { SalesCatalogItemService } from "@/lambda/domains/sales/catalog/sales-catalog-item-service";
import { SalesSettingsMulticurrencyService } from "@/lambda/domains/sales/settings/sales-settings-multicurrency-service";
import { SalesInvoiceCalculator } from "@/lambda/domains/sales/invoices/sales-invoice-calculator";
import { SalesV1DurablePreparation } from "@/lambda/domains/fiscal-compliance/core/sales-v1-durable-preparation";
import { SalesTreatmentService } from "@/lambda/domains/sales/authority/sales-treatment-service";
import { OrganizationFiscalRules } from "@/lambda/shared/services/organization-fiscal-rules";
import { AppError } from "@/lambda/shared/app-error";
import type { SalesInvoice } from "@liass-ohada/shared/sales";

const timestamp = "2026-08-28T10:00:00.000Z";
const customer = {
  id: "SC-1",
  customerType: "BUSINESS" as const,
  name: "ABC SARL",
  email: "billing@example.com",
  phone: "+22900000000",
  taxIdentifier: "IFU-1",
  billingAddress: { city: "Cotonou", country: "BJ" as const },
  isActive: true,
  version: 1,
  createdAt: timestamp,
  updatedAt: timestamp,
};
const item = {
  id: "SI-1",
  itemType: "SERVICE" as const,
  name: "Conseil",
  unit: "Heure",
  isActive: true,
  version: 1,
  createdAt: timestamp,
  updatedAt: timestamp,
};
const draft = {
  calculationBinding: calculationBinding("EUR"),
  id: "SINV-1",
  status: "DRAFT" as const,
  currency: "EUR",
  customerId: "SC-1",
  customerSnapshot: { name: "ABC SARL" },
  lines: [],
  subtotal: "0",
  taxTotal: "0",
  total: "0",
  lineCount: 0,
  version: 1,
  createdAt: timestamp,
  updatedAt: timestamp,
};

describe("SalesInvoiceService", () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    mockAuthorities();
    jest.spyOn(OrganizationRepository, "getOrganization").mockResolvedValue({ country: "BJ" } as NonNullable<Awaited<ReturnType<typeof OrganizationRepository.getOrganization>>>);
    jest.spyOn(TenantAccessService, "assertUserCanAccessOrg").mockResolvedValue({ displayName: "Operator" } as Awaited<ReturnType<typeof TenantAccessService.assertUserCanAccessOrg>>);
    jest.spyOn(console, "info").mockImplementation(() => undefined);
    jest.spyOn(SalesInvoiceRepository, "create").mockResolvedValue();
    jest.spyOn(SalesInvoiceRepository, "update").mockResolvedValue();
    jest.spyOn(SalesSettingsMulticurrencyService, "getSalesSettings").mockResolvedValue({
      orgId: "org-123",
      defaultCurrency: "XOF",
      enabledCurrencies: ["XOF", "USD", "EUR"],
      version: 1,
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    jest.spyOn(SalesCustomerService, "get").mockResolvedValue(customer);
    jest.spyOn(SalesCatalogItemService, "get").mockResolvedValue(item);
  });

  test("saves and reloads 48888 XOF with pending B; only reviewed approved amounts issue", async () => {
    let persisted: SalesInvoice | undefined;
    jest.spyOn(SalesInvoiceRepository, "issueAtomically").mockResolvedValue();
    jest.spyOn(SalesInvoiceRepository, "get").mockImplementation(async () => persisted);
    jest.spyOn(SalesInvoiceRepository, "create").mockImplementation(async (_org, invoice) => { persisted = invoice; });
    jest.spyOn(SalesInvoiceRepository, "update").mockImplementation(async (_org, invoice) => { persisted = invoice; });
    jest.spyOn(SalesCatalogItemService, "get").mockResolvedValue({ ...item, name: "LENOVO THINK PAD",
      unit: "UNITE", referenceSellingPrice: { amount: "24444", currency: "XOF" }, fiscalClassification: { group: "B", status: "DECLARED" } });
    const rules = jest.spyOn(OrganizationFiscalRules, "current").mockRejectedValue(
      new AppError(409, "SALES_ORGANIZATION_RULE_APPROVAL_UNAVAILABLE"));
    const created = await SalesInvoiceService.create("org-123", "user-1", {
      clientRequestId: "97471a75-55ae-45c9-83df-725f76082f6c", currency: "XOF", customerId: "SC-1",
      lines: [{ catalogItemId: "SI-1", catalogItemVersion: 1, quantity: "2" }],
    });
    expect(created).toMatchObject({ status: "DRAFT", taxResolution: "PENDING_RULE_TTC",
      subtotal: null, taxTotal: null, total: "48888", lines: [{ fiscalClassification: { group: "B" },
        quantity: "2", unitPrice: "24444", taxResolution: "PENDING_RULE_TTC", taxRate: null,
        subtotal: null, taxAmount: null, total: "48888" }] });
    expect(await SalesInvoiceService.get("org-123", created.id)).toEqual(created);
    const issueRequest = { expectedVersion: 1, clientRequestId: "243dc17a-6c2b-4e2d-87b8-2ad2ae9f12da" };
    jest.spyOn(SalesInvoiceRepository, "getIssueIdempotency").mockResolvedValue(undefined);
    await expect(SalesInvoiceService.issue("org-123", "user-1", created.id, issueRequest))
      .rejects.toMatchObject({ messageCode: "SALES_ORGANIZATION_RULE_APPROVAL_UNAVAILABLE" });
    expect(SalesInvoiceRepository.issueAtomically).not.toHaveBeenCalled();
    rules.mockResolvedValue({
      approval: { orgId: "org-123", ownerUserId: "owner", approvalReference: "approval", approvalVersion: "1",
        approvedAt: timestamp, legalReference: "Synthetic test", justification: "Test",
        rules: [{ reference: "rule", version: "1", digest: "a".repeat(64), bytes: JSON.stringify({
          protocol: "LIASS-SALES-BJ-PROJECTION-SCOPE-1", version: 1, country: "BJ", currency: "XOF",
          documentType: "FV", aib: "NONE", taxGroup: "B",
          commercialTreatment: { kind: "VAT", label: "Synthetic", ratePercent: "18", effect: "ADDED_TO_NET" },
        }) }] },
      check: { ConditionCheck: { TableName: "test", Key: { PK: { S: "ORG#org-123" } },
        ConditionExpression: "#status = :status AND #version = :version",
        ExpressionAttributeNames: { "#status": "status", "#version": "version" },
        ExpressionAttributeValues: { ":type": { S: "PLATFORM_FISCAL_RULES_CURRENT" }, ":org": { S: "org-123" },
          ":status": { S: "APPROVED" }, ":digest": { S: "a".repeat(64) }, ":version": { N: "1" } } } },
    });
    await expect(SalesInvoiceService.issue("org-123", "user-1", created.id, issueRequest))
      .rejects.toMatchObject({ messageCode: "SALES_INVOICE_REVIEW_UPDATED_TOTALS" });
    const reviewed = await SalesInvoiceService.get("org-123", created.id);
    expect(reviewed).toMatchObject({ status: "DRAFT", version: 2, taxResolution: "RESOLVED",
      subtotal: "41431", taxTotal: "7457", total: "48888",
      lines: [{ taxRate: "18", taxAmount: "7457", total: "48888" }] });
    expect(SalesInvoiceRepository.issueAtomically).not.toHaveBeenCalled();
    await expect(SalesInvoiceService.issue("org-123", "user-1", created.id, issueRequest))
      .rejects.toMatchObject({ messageCode: "SALES_INVOICE_VERSION_CONFLICT" });
    jest.spyOn(SalesInvoiceRepository, "getSequence").mockResolvedValue({ exists: true, lastValue: "2" });
    jest.spyOn(SalesTreatmentService, "captureSelected").mockResolvedValue({
      lineTreatmentSnapshot: { protocol: "LIASS-SALES-LINE-TREATMENT-1", version: 1, orgId: "org-123",
        documentType: "INVOICE", documentId: created.id, reviewedDraftVersion: 2,
        issuedSourceVersion: 3, issuanceEventReference: `${created.id}:3`, capturedAt: timestamp,
        entries: [{ sourceLineId: reviewed.lines[0].id, lineKind: "ITEM", taxId: "commercial-added-1",
          kind: "VAT", label: "Synthetic", ratePercent: "18", effect: "ADDED_TO_NET",
          ruleId: "rule", ruleVersion: "1", evidenceReference: "e", evidenceVersion: "1",
          evidenceDigest: "a".repeat(64), approvalReference: "p", approvalVersion: "1", approvalDigest: "b".repeat(64) }] },
      lineTreatmentDigest: "a".repeat(64), treatmentReviewReference: "243dc17a-6c2b-4e2d-87b8-2ad2ae9f12da", checks: [],
    });
    jest.spyOn(SalesInvoiceRepository, "issueAtomically").mockImplementation(async ({ invoice }) => { persisted = invoice; });
    const issued = await SalesInvoiceService.issue("org-123", "user-1", created.id, {
      ...issueRequest, expectedVersion: 2,
      clientRequestId: "343dc17a-6c2b-4e2d-87b8-2ad2ae9f12da",
    });
    expect(issued).toMatchObject({ status: "ISSUED", subtotal: "41431", taxTotal: "7457", total: "48888",
      lines: [{ taxRate: "18", taxAmount: "7457", total: "48888" }] });
    expect(issued).not.toHaveProperty("taxResolution");
    expect(issued.lines[0]).not.toHaveProperty("taxResolution");
    await expect(SalesInvoiceService.update("org-123", "user-1", created.id, {
      expectedVersion: issued.version, lines: [{ id: issued.lines[0].id,
        catalogItemId: "SI-1", catalogItemVersion: 1, quantity: "3" }],
    })).rejects.toMatchObject({ messageCode: "SALES_INVOICE_NOT_EDITABLE" });
  });

  test("keeps EUR TTC pending when the only approved fiscal scope is XOF", async () => {
    let persisted: SalesInvoice | undefined;
    jest.spyOn(SalesInvoiceRepository, "get").mockImplementation(async () => persisted);
    jest.spyOn(SalesInvoiceRepository, "create").mockImplementation(async (_org, invoice) => { persisted = invoice; });
    jest.spyOn(SalesCatalogItemService, "get").mockResolvedValue({ ...item,
      name: "HP Elite Book", referenceSellingPrice: { amount: "300", currency: "EUR" },
      fiscalClassification: { group: "B", status: "DECLARED" } });
    jest.spyOn(OrganizationFiscalRules, "current").mockResolvedValue({
      approval: { rules: [{ bytes: JSON.stringify({
        protocol: "LIASS-SALES-BJ-PROJECTION-SCOPE-1", version: 1, country: "BJ", currency: "XOF",
        documentType: "FV", aib: "NONE", taxGroup: "B",
        commercialTreatment: { kind: "VAT", label: "Synthetic", ratePercent: "18", effect: "ADDED_TO_NET" },
      }) }] },
    } as never);

    const created = await SalesInvoiceService.create("org-123", "user-1", {
      clientRequestId: "97471a75-55ae-45c9-83df-725f76082f6c", currency: "EUR", customerId: "SC-1",
      lines: [{ catalogItemId: "SI-1", catalogItemVersion: 1, quantity: "1" }],
    });

    expect(created).toMatchObject({ status: "DRAFT", currency: "EUR", taxResolution: "PENDING_RULE_TTC",
      customerSnapshot: { name: "ABC SARL" }, subtotal: null, taxTotal: null, total: "300",
      lines: [{ description: "HP Elite Book", sellingPrice: { amount: "300", taxBasis: "INCLUSIVE" },
        fiscalClassification: { group: "B" }, taxResolution: "PENDING_RULE_TTC", taxRate: null,
        subtotal: null, taxAmount: null, total: "300" }] });
    expect(await SalesInvoiceService.get("org-123", created.id)).toEqual(created);
  });

  test("mixed classified and unclassified lines retain every commercial subtotal", async () => {
    jest.spyOn(SalesCatalogItemService, "get").mockImplementation(async (_org, id) => id === "SI-2"
      ? { ...item, id, name: "Delivery", referenceSellingPrice: { amount: "100", currency: "XOF" } }
      : { ...item, referenceSellingPrice: { amount: "24444", currency: "XOF" }, fiscalClassification: { group: "B", status: "DECLARED" } });
    jest.spyOn(OrganizationFiscalRules, "current").mockRejectedValue(
      new AppError(409, "SALES_ORGANIZATION_RULE_APPROVAL_UNAVAILABLE"));
    const result = await SalesInvoiceService.create("org-123", "user-1", {
      currency: "XOF", lines: [
        { catalogItemId: "SI-1", catalogItemVersion: 1, quantity: "2" },
        { catalogItemId: "SI-2", catalogItemVersion: 1, quantity: "1" },
      ],
    });
    expect(result).toMatchObject({ taxResolution: "PENDING_RULE_TTC", subtotal: null, taxTotal: null, total: "48988" });
    expect(result.lines).toMatchObject([
      { taxResolution: "PENDING_RULE_TTC", subtotal: null, taxAmount: null, total: "48888" },
      { taxResolution: "RESOLVED", subtotal: "100", taxAmount: "0", total: "100" },
    ]);
  });

  test("TTC-first catalog price keeps gross amount while approval is missing", async () => {
    let persisted: SalesInvoice | undefined;
    jest.spyOn(SalesInvoiceRepository, "get").mockImplementation(async () => persisted);
    jest.spyOn(SalesInvoiceRepository, "create").mockImplementation(async (_org, invoice) => { persisted = invoice; });
    jest.spyOn(SalesInvoiceRepository, "update").mockImplementation(async (_org, invoice) => { persisted = invoice; });
    jest.spyOn(SalesInvoiceRepository, "issueAtomically").mockImplementation(async ({ invoice }) => { persisted = invoice; });
    jest.spyOn(SalesInvoiceRepository, "getIssueIdempotency").mockResolvedValue(undefined);
    jest.spyOn(SalesInvoiceRepository, "getSequence").mockResolvedValue({ exists: true, lastValue: "1" });
    jest.spyOn(SalesCatalogItemService, "get").mockResolvedValue({ ...item,
      fiscalClassification: { group: "B", status: "DECLARED" },
      referenceSellingPrice: { amount: "24444", currency: "XOF" } });
    const rules = jest.spyOn(OrganizationFiscalRules, "current").mockRejectedValue(
      new AppError(409, "SALES_ORGANIZATION_RULE_APPROVAL_UNAVAILABLE"));
    const result = await SalesInvoiceService.create("org-123", "user-1", {
      currency: "XOF", lines: [{ catalogItemId: "SI-1", catalogItemVersion: 1, quantity: "2" }],
    });
    expect(result).toMatchObject({ taxResolution: "PENDING_RULE_TTC", subtotal: null,
      taxTotal: null, total: "48888", lines: [{ sellingPrice: { amount: "24444", taxBasis: "INCLUSIVE" },
        subtotal: null, taxRate: null, taxAmount: null, total: "48888" }] });
    expect(await SalesInvoiceService.get("org-123", result.id)).toEqual(result);
    const issueRequest = { expectedVersion: 1, clientRequestId: "443dc17a-6c2b-4e2d-87b8-2ad2ae9f12da" };
    await expect(SalesInvoiceService.issue("org-123", "user-1", result.id, issueRequest))
      .rejects.toMatchObject({ messageCode: "SALES_ORGANIZATION_RULE_APPROVAL_UNAVAILABLE" });
    rules.mockResolvedValue({
      approval: { orgId: "org-123", ownerUserId: "owner", approvalReference: "approval", approvalVersion: "1",
        approvedAt: timestamp, legalReference: "Synthetic test", justification: "Test",
        rules: [{ reference: "rule", version: "1", digest: "a".repeat(64), bytes: JSON.stringify({
          protocol: "LIASS-SALES-BJ-PROJECTION-SCOPE-1", version: 1, country: "BJ", currency: "XOF",
          documentType: "FV", aib: "NONE", taxGroup: "B",
          commercialTreatment: { kind: "VAT", label: "Synthetic", ratePercent: "18", effect: "ADDED_TO_NET" },
        }) }] },
      check: { ConditionCheck: { TableName: "test", Key: { PK: { S: "ORG#org-123" } },
        ConditionExpression: "#status = :status AND #version = :version",
        ExpressionAttributeNames: { "#status": "status", "#version": "version" },
        ExpressionAttributeValues: { ":type": { S: "PLATFORM_FISCAL_RULES_CURRENT" }, ":org": { S: "org-123" },
          ":status": { S: "APPROVED" }, ":digest": { S: "a".repeat(64) }, ":version": { N: "1" } } } },
    });
    await expect(SalesInvoiceService.issue("org-123", "user-1", result.id, issueRequest))
      .rejects.toMatchObject({ messageCode: "SALES_INVOICE_REVIEW_UPDATED_TOTALS" });
    const reviewed = await SalesInvoiceService.get("org-123", result.id);
    expect(reviewed).toMatchObject({ status: "DRAFT", version: 2, taxResolution: "RESOLVED",
      subtotal: "41431", taxTotal: "7457", total: "48888",
      lines: [{ sellingPrice: { amount: "24444", taxBasis: "INCLUSIVE" },
        subtotal: "41431", taxAmount: "7457", total: "48888" }] });
    await expect(SalesInvoiceService.issue("org-123", "user-1", result.id, issueRequest))
      .rejects.toMatchObject({ messageCode: "SALES_INVOICE_VERSION_CONFLICT" });
    jest.spyOn(SalesTreatmentService, "captureSelected").mockResolvedValue({
      lineTreatmentSnapshot: { protocol: "LIASS-SALES-LINE-TREATMENT-1", version: 1, orgId: "org-123",
        documentType: "INVOICE", documentId: result.id, reviewedDraftVersion: 2,
        issuedSourceVersion: 3, issuanceEventReference: `${result.id}:3`, capturedAt: timestamp,
        entries: [{ sourceLineId: reviewed.lines[0].id, lineKind: "ITEM", taxId: "commercial-added-1",
          kind: "VAT", label: "Synthetic", ratePercent: "18", effect: "ADDED_TO_NET",
          ruleId: "rule", ruleVersion: "1", evidenceReference: "e", evidenceVersion: "1",
          evidenceDigest: "a".repeat(64), approvalReference: "p", approvalVersion: "1", approvalDigest: "b".repeat(64) }] },
      lineTreatmentDigest: "a".repeat(64), treatmentReviewReference: "243dc17a-6c2b-4e2d-87b8-2ad2ae9f12da", checks: [],
    });
    const issued = await SalesInvoiceService.issue("org-123", "user-1", result.id, {
      expectedVersion: 2, clientRequestId: "543dc17a-6c2b-4e2d-87b8-2ad2ae9f12da",
    });
    expect(issued).toMatchObject({ status: "ISSUED", subtotal: "41431", taxTotal: "7457", total: "48888" });
    expect(issued.lines[0]).toMatchObject({ sellingPrice: { amount: "24444", taxBasis: "INCLUSIVE" } });
    await expect(SalesInvoiceService.update("org-123", "user-1", result.id, { expectedVersion: issued.version,
      lines: [{ id: issued.lines[0].id, catalogItemId: "SI-1", catalogItemVersion: 1, quantity: "2" }] }))
      .rejects.toMatchObject({ messageCode: "SALES_INVOICE_NOT_EDITABLE" });
  });

  test("legacy add and edit endpoints preserve pending draft treatment and versions", async () => {
    let persisted: SalesInvoice | undefined;
    jest.spyOn(SalesInvoiceRepository, "get").mockImplementation(async () => persisted);
    jest.spyOn(SalesInvoiceRepository, "create").mockImplementation(async (_org, invoice) => { persisted = invoice; });
    jest.spyOn(SalesInvoiceRepository, "update").mockImplementation(async (_org, invoice) => { persisted = invoice; });
    jest.spyOn(SalesCatalogItemService, "get").mockResolvedValue({ ...item,
      referenceSellingPrice: { amount: "24444", currency: "XOF" }, fiscalClassification: { group: "B", status: "DECLARED" } });
    jest.spyOn(OrganizationFiscalRules, "current").mockRejectedValue(
      new AppError(409, "SALES_ORGANIZATION_RULE_APPROVAL_UNAVAILABLE"));
    const created = await SalesInvoiceService.create("org-123", "user-1", {
      currency: "XOF", lines: [{ catalogItemId: "SI-1", catalogItemVersion: 1, quantity: "2" }],
    });
    const edited = await SalesInvoiceService.updateLine("org-123", "user-1", created.id,
      created.lines[0].id, { expectedVersion: 1, quantity: "3" });
    expect(edited).toMatchObject({ version: 2, taxResolution: "PENDING_RULE_TTC", subtotal: null,
      taxTotal: null, total: "73332", lines: [{ fiscalClassification: { group: "B" },
        quantity: "3", taxRate: null, taxAmount: null, total: "73332" }] });
    await expect(SalesInvoiceService.addLine("org-123", "user-1", created.id, {
      expectedVersion: 1, catalogItemId: "SI-1", catalogItemVersion: 1, quantity: "1",
    })).rejects.toMatchObject({ messageCode: "SALES_INVOICE_VERSION_CONFLICT" });
    const added = await SalesInvoiceService.addLine("org-123", "user-1", created.id, {
      expectedVersion: 2, catalogItemId: "SI-1", catalogItemVersion: 1, quantity: "1",
    });
    expect(added).toMatchObject({ version: 3, taxResolution: "PENDING_RULE_TTC", subtotal: null,
      taxTotal: null, total: "97776" });
    expect(added.lines[0]).toMatchObject({ fiscalClassification: { group: "B" }, taxRate: null });
    expect(added.lines[1]).toMatchObject({ taxResolution: "PENDING_RULE_TTC", subtotal: null, taxAmount: null, total: "24444" });
    expect(persisted).toEqual(added);
  });

  test("creates a customer-optional DRAFT using supplied or settings currency", async () => {
    const explicit = await SalesInvoiceService.create("org-123", "user-1", {
      currency: "EUR",
    });
    expect(explicit).toMatchObject({
      status: "DRAFT",
      currency: "EUR",
      lines: [],
      lineCount: 0,
      subtotal: "0",
      taxTotal: "0",
      total: "0",
      version: 1,
    });
    expect(SalesSettingsMulticurrencyService.getSalesSettings).toHaveBeenCalledTimes(1);

    const defaulted = await SalesInvoiceService.create("org-123", "user-1", {});
    expect(defaulted.currency).toBe("XOF");
    expect(SalesSettingsMulticurrencyService.getSalesSettings).toHaveBeenCalledWith(
      "org-123",
    );
    expect(SalesSettingsMulticurrencyService.getSalesSettings).toHaveBeenCalledTimes(2);
  });

  test("fails cleanly when settings are missing or contain unsupported currency", async () => {
    jest
      .spyOn(SalesSettingsMulticurrencyService, "getSalesSettings")
      .mockResolvedValueOnce(null);
    await expect(
      SalesInvoiceService.create("org-123", "user-1", {}),
    ).rejects.toMatchObject({ messageCode: "SALES_SETTINGS_NOT_FOUND" });
    jest.spyOn(SalesSettingsMulticurrencyService, "getSalesSettings").mockResolvedValueOnce({
      orgId: "org-123",
      defaultCurrency: "ZZZ",
      enabledCurrencies: ["ZZZ"],
      version: 1,
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    await expect(
      SalesInvoiceService.create("org-123", "user-1", {}),
    ).rejects.toMatchObject({ messageCode: "UNSUPPORTED_CURRENCY" });
  });

  test("snapshots an active customer and rejects a newly selected inactive customer", async () => {
    const created = await SalesInvoiceService.create("org-123", "user-1", {
      customerId: "SC-1",
      currency: "EUR",
    });
    expect(created.customerSnapshot).toEqual({
      name: "ABC SARL",
      email: "billing@example.com",
      phone: "+22900000000",
      taxIdentifier: "IFU-1",
      billingAddress: { city: "Cotonou", country: "BJ" },
    });
    jest.spyOn(SalesCustomerService, "get").mockResolvedValueOnce({
      ...customer,
      isActive: false,
    });
    await expect(
      SalesInvoiceService.create("org-123", "user-1", {
        customerId: "SC-1",
        currency: "EUR",
      }),
    ).rejects.toMatchObject({ messageCode: "SALES_CUSTOMER_INACTIVE" });
  });

  test("reads snapshots without dereferencing changed, inactive, or missing sources", async () => {
    jest.spyOn(SalesInvoiceRepository, "get").mockResolvedValue(draft);
    const result = await SalesInvoiceService.get("org-123", "SINV-1");
    expect(result.customerSnapshot?.name).toBe("ABC SARL");
    expect(SalesCustomerService.get).not.toHaveBeenCalled();
    expect(SalesCatalogItemService.get).not.toHaveBeenCalled();
  });

  test("changes, refreshes, and clears customer snapshots through versioned PATCH", async () => {
    const get = jest.spyOn(SalesInvoiceRepository, "get");
    get.mockResolvedValueOnce(draft);
    jest.spyOn(SalesCustomerService, "get").mockResolvedValueOnce({
      ...customer,
      name: "ABC INDUSTRIES SARL",
    });
    const refreshed = await SalesInvoiceService.update(
      "org-123",
      "user-1",
      "SINV-1",
      { expectedVersion: 1, customerId: "SC-1" },
    );
    expect(refreshed).toMatchObject({
      customerId: "SC-1",
      customerSnapshot: { name: "ABC INDUSTRIES SARL" },
      version: 2,
    });

    get.mockResolvedValueOnce({ ...refreshed, updatedAt: timestamp });
    const cleared = await SalesInvoiceService.update(
      "org-123",
      "user-1",
      "SINV-1",
      { expectedVersion: 2, customerId: null },
    );
    expect(cleared).not.toHaveProperty("customerId");
    expect(cleared).not.toHaveProperty("customerSnapshot");
    expect(cleared.version).toBe(3);
  });

  test("allows currency change only before lines exist", async () => {
    jest.spyOn(SalesInvoiceRepository, "get").mockResolvedValueOnce(draft);
    await expect(
      SalesInvoiceService.update("org-123", "user-1", "SINV-1", {
        expectedVersion: 1,
        currency: "USD",
      }),
    ).resolves.toMatchObject({ currency: "USD", version: 2 });

    jest.spyOn(SalesInvoiceRepository, "get").mockResolvedValueOnce({
      ...draft,
      lines: [invoiceLine()],
      lineCount: 1,
      subtotal: "10",
      total: "10",
    });
    await expect(
      SalesInvoiceService.update("org-123", "user-1", "SINV-1", {
        expectedVersion: 1,
        currency: "USD",
      }),
    ).rejects.toMatchObject({ messageCode: "INVOICE_CURRENCY_LOCKED" });
  });

  test("adds catalog-backed lines with authoritative snapshots, totals, ordering, and versions", async () => {
    const get = jest.spyOn(SalesInvoiceRepository, "get");
    get.mockResolvedValueOnce(draft);
    jest.spyOn(SalesCatalogItemService, "get").mockResolvedValueOnce({
      ...item, referenceSellingPrice: { amount: "50", currency: "EUR" },
    });
    const catalog = await SalesInvoiceService.addLine(
      "org-123",
      "user-1",
      "SINV-1",
      {
        expectedVersion: 1,
        catalogItemId: "SI-1",
        catalogItemVersion: 1,
        quantity: "2",
      },
    );
    expect(catalog.lines[0]).toMatchObject({
      catalogItemId: "SI-1",
      description: "Conseil",
      unit: "Heure",
      taxRate: "0",
      total: "100",
    });
  });

  test("rejects inactive Catalog references but never rechecks a snapshotted source on line update", async () => {
    jest.spyOn(SalesInvoiceRepository, "get").mockResolvedValueOnce(draft);
    jest.spyOn(SalesCatalogItemService, "get").mockResolvedValueOnce({
      ...item,
      isActive: false,
    });
    await expect(
      SalesInvoiceService.addLine("org-123", "user-1", "SINV-1", {
        expectedVersion: 1,
        catalogItemId: "SI-1",
        quantity: "1",
        catalogItemVersion: 1,
      }),
    ).rejects.toMatchObject({ messageCode: "SALES_ITEM_INACTIVE" });

    const existing = {
      ...draft,
      lines: [invoiceLine()],
      lineCount: 1,
      subtotal: "10",
      total: "10",
    };
    jest.spyOn(SalesInvoiceRepository, "get").mockResolvedValueOnce(existing);
    const updated = await SalesInvoiceService.updateLine(
      "org-123",
      "user-1",
      "SINV-1",
      "SIL-1",
      { expectedVersion: 1, quantity: "2" },
    );
    expect(updated.lines[0]).toMatchObject({
      catalogItemId: "SI-1",
      description: "Old name",
      subtotal: "20",
    });
    expect(SalesCatalogItemService.get).toHaveBeenCalledTimes(1);
  });

  test("updates and removes lines while recalculating the whole aggregate", async () => {
    const current = {
      ...draft,
      lines: [invoiceLine(), { ...invoiceLine(), id: "SIL-2", position: 2 }],
      lineCount: 2,
      subtotal: "20",
      total: "20",
    };
    const get = jest.spyOn(SalesInvoiceRepository, "get");
    get.mockResolvedValueOnce(current);
    const updated = await SalesInvoiceService.updateLine(
      "org-123",
      "user-1",
      "SINV-1",
      "SIL-1",
      { expectedVersion: 1, quantity: "2" },
    );
    expect(updated).toMatchObject({
      subtotal: "30",
      taxTotal: "0",
      total: "30",
      version: 2,
    });

    get.mockResolvedValueOnce({ ...updated, updatedAt: timestamp });
    const removed = await SalesInvoiceService.removeLine(
      "org-123",
      "user-1",
      "SINV-1",
      "SIL-1",
      2,
    );
    expect(removed).toMatchObject({
      lineCount: 1,
      subtotal: "10",
      taxTotal: "0",
      total: "10",
      version: 3,
    });
  });

  test("preserves the catalog unit while changing quantity", async () => {
    const current = {
      ...draft,
      lines: [invoiceLine()],
      lineCount: 1,
      subtotal: "10",
      total: "10",
    };
    const get = jest.spyOn(SalesInvoiceRepository, "get");
    get.mockResolvedValueOnce(current);

    const omitted = await SalesInvoiceService.updateLine(
      "org-123",
      "user-1",
      "SINV-1",
      "SIL-1",
      { expectedVersion: 1, quantity: "2" },
    );
    expect(omitted.lines[0]?.unit).toBe("Heure");

    expect(omitted.lines[0]?.quantity).toBe("2");
  });

  test("enforces aggregate versions, conditional conflicts, missing lines, and the 100-line bound", async () => {
    jest.spyOn(SalesInvoiceRepository, "get").mockResolvedValue(draft);
    await expect(
      SalesInvoiceService.update("org-123", "user-1", "SINV-1", {
        expectedVersion: 2,
        currency: "USD",
      }),
    ).rejects.toMatchObject({ messageCode: "SALES_INVOICE_VERSION_CONFLICT" });
    await expect(
      SalesInvoiceService.removeLine(
        "org-123",
        "user-1",
        "SINV-1",
        "missing",
        1,
      ),
    ).rejects.toMatchObject({ messageCode: "SALES_INVOICE_LINE_NOT_FOUND" });

    jest.spyOn(SalesInvoiceRepository, "get").mockResolvedValueOnce({
      ...draft,
      lines: Array.from({ length: 100 }, (_, index) => ({
        ...invoiceLine(),
        id: `SIL-${index}`,
        position: index + 1,
      })),
      lineCount: 100,
      subtotal: "1000",
      total: "1000",
    });
    await expect(
      SalesInvoiceService.addLine("org-123", "user-1", "SINV-1", {
        expectedVersion: 1,
        catalogItemId: "SI-1",
        catalogItemVersion: 1,
        quantity: "1",
      }),
    ).rejects.toMatchObject({ messageCode: "MAX_INVOICE_LINES_EXCEEDED" });

    jest
      .spyOn(SalesInvoiceRepository, "update")
      .mockRejectedValueOnce(new SalesInvoiceWriteConflictError());
    await expect(
      SalesInvoiceService.update("org-123", "user-1", "SINV-1", {
        expectedVersion: 1,
        currency: "USD",
      }),
    ).rejects.toMatchObject({ messageCode: "SALES_INVOICE_VERSION_CONFLICT" });
  });

  test("logs only safe mutation metadata", async () => {
    const info = jest
      .spyOn(console, "info")
      .mockImplementation(() => undefined);
    await SalesInvoiceService.create("org-123", "user-1", {
      customerId: "SC-1",
      currency: "EUR",
    });
    expect(info).toHaveBeenCalledWith(
      "[SALES_INVOICE_AUDIT]",
      expect.not.objectContaining({
        customerName: expect.anything(),
        email: expect.anything(),
        description: expect.anything(),
      }),
    );
  });

  test("DEV issuance commits preparation intent before a blocked continuation and resumes it", async () => {
    process.env.STAGE = "dev";
    const current = { ...draft, currency: "XOF", calculationBinding: calculationBinding("XOF"), lines: [{ ...invoiceLine(), fiscalClassification: { group: "B" as const, status: "DECLARED" as const } }], lineCount: 1 };
    jest.spyOn(OrganizationFiscalRules, "current").mockResolvedValue({
      approval: { orgId: "org-123", ownerUserId: "owner", approvalReference: "approval", approvalVersion: "1",
        approvedAt: timestamp, legalReference: "Synthetic test", justification: "Test",
        rules: [{ reference: "rule", version: "1", digest: "a".repeat(64), bytes: JSON.stringify({
          protocol: "LIASS-SALES-BJ-PROJECTION-SCOPE-1", version: 1, country: "BJ", currency: "XOF",
          documentType: "FV", aib: "NONE", taxGroup: "B",
          commercialTreatment: { kind: "VAT", label: "Synthetic", ratePercent: "0", effect: "ADDED_TO_NET" },
        }) }] },
      check: { ConditionCheck: { TableName: "test", Key: { PK: { S: "ORG#org-123" } },
        ConditionExpression: "#status = :status AND #version = :version",
        ExpressionAttributeNames: { "#status": "status", "#version": "version" },
        ExpressionAttributeValues: { ":type": { S: "PLATFORM_FISCAL_RULES_CURRENT" }, ":org": { S: "org-123" },
          ":status": { S: "APPROVED" }, ":digest": { S: "a".repeat(64) }, ":version": { N: "1" } } } },
    });
    jest.spyOn(SalesInvoiceRepository, "getIssueIdempotency").mockResolvedValue(undefined);
    jest.spyOn(SalesInvoiceRepository, "get").mockResolvedValue(current);
    jest.spyOn(SalesInvoiceRepository, "getSequence").mockResolvedValue({ exists: false, lastValue: "0" });
    const write = jest.spyOn(SalesInvoiceRepository, "issueAtomically").mockResolvedValue();
    const selected = jest.spyOn(SalesTreatmentService, "captureSelected").mockResolvedValue({
      lineTreatmentSnapshot: { protocol: "LIASS-SALES-LINE-TREATMENT-1", version: 1, orgId: "org-123", documentType: "INVOICE", documentId: "SINV-1", reviewedDraftVersion: 1, issuedSourceVersion: 2, issuanceEventReference: "INVOICE:SINV-1:2", capturedAt: timestamp, entries: [{ sourceLineId: invoiceLine().id, lineKind: "ITEM", taxId: "commercial-added-1", kind: "VAT", label: "Synthetic", ratePercent: "0", effect: "ADDED_TO_NET", ruleId: "rule", ruleVersion: "1", evidenceReference: "e", evidenceVersion: "1", evidenceDigest: "a".repeat(64), approvalReference: "p", approvalVersion: "1", approvalDigest: "b".repeat(64) }] },
      lineTreatmentDigest: "a".repeat(64), treatmentReviewReference: "243dc17a-6c2b-4e2d-87b8-2ad2ae9f12da", checks: [],
    } as unknown as Awaited<ReturnType<typeof SalesTreatmentService.captureSelected>>);
    const prepare = jest.spyOn(SalesV1DurablePreparation, "create").mockRejectedValue(Error("missing approved evidence"));
    const commandId = "243dc17a-6c2b-4e2d-87b8-2ad2ae9f12da";
    const preparation = { lines: [], aib: "NONE" as const };
    try {
      const issued = await SalesInvoiceService.issue("org-123", "user-1", "SINV-1", {
        expectedVersion: 1, clientRequestId: commandId, issueDate: "2026-09-08", fiscalPreparation: preparation });
      expect(issued.status).toBe("ISSUED");
      expect(selected).toHaveBeenCalledTimes(1);
      expect(write.mock.calls[0][0].invoice.fiscalPreparationIntent).toEqual({ commandId, requestedBy: "user-1", preparation });
      expect(write.mock.invocationCallOrder[0]).toBeLessThan(prepare.mock.invocationCallOrder[0]);
      await SalesInvoiceService['resumeFiscalPreparation']("org-123", issued);
      expect(prepare).toHaveBeenCalledTimes(2);
      expect(prepare.mock.calls[0][0]).toEqual(prepare.mock.calls[1][0]);
    } finally { delete process.env.STAGE; }
  });

  test("issues a customer-optional zero-total Draft without live reload or recalculation", async () => {
    const current = {
      ...draft,
      customerId: undefined,
      customerSnapshot: undefined,
      lines: [invoiceLine()],
      lineCount: 1,
      subtotal: "0",
      taxTotal: "0",
      total: "0",
    };
    jest
      .spyOn(SalesInvoiceRepository, "getIssueIdempotency")
      .mockResolvedValue(undefined);
    jest.spyOn(SalesInvoiceRepository, "get").mockResolvedValue(current);
    jest.spyOn(SalesInvoiceRepository, "getSequence").mockResolvedValue({
      exists: false,
      lastValue: "0",
    });
    const transact = jest
      .spyOn(SalesInvoiceRepository, "issueAtomically")
      .mockResolvedValue();
    const totals = jest.spyOn(SalesInvoiceCalculator, "calculateTotals");
    const lines = jest.spyOn(SalesInvoiceCalculator, "calculateInclusiveLine");

    const result = await SalesInvoiceService.issue(
      "org-123",
      "user-1",
      "SINV-1",
      {
        expectedVersion: 1,
        clientRequestId: "243dc17a-6c2b-4e2d-87b8-2ad2ae9f12da",
      },
    );

    expect(result).toMatchObject({
      status: "ISSUED",
      invoiceNumber: "00000001",
      issueDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      version: 2,
      total: "0",
    });
    expect(result.issuedAt).toMatch(/Z$/);
    expect(transact).toHaveBeenCalledWith(
      expect.objectContaining({
        orgId: "org-123",
        issuedByUserId: "user-1",
        previousSequenceExists: false,
        previousSequenceValue: "0",
        nextSequenceValue: "1",
      }),
    );
    expect(SalesCustomerService.get).not.toHaveBeenCalled();
    expect(SalesCatalogItemService.get).not.toHaveBeenCalled();
    expect(SalesSettingsMulticurrencyService.getSalesSettings).not.toHaveBeenCalled();
    expect(totals).not.toHaveBeenCalled();
    expect(lines).not.toHaveBeenCalled();
  });

  test("replays the exact idempotent Issue before stale-version checks", async () => {
    const issued = {
      ...draft,
      calculationBinding: undefined, // Legacy receipt fixture predates authority capture.
      status: "ISSUED" as const,
      lines: [invoiceLine()],
      lineCount: 1,
      invoiceNumber: "00000042",
      issueDate: "2026-09-08",
      issuedAt: timestamp,
      version: 2,
    };
    jest
      .spyOn(SalesInvoiceRepository, "getIssueIdempotency")
      .mockResolvedValue({
        PK: "ORG#org-123",
        SK: "SALES_INVOICE_ISSUE_IDEMPOTENCY#243dc17a-6c2b-4e2d-87b8-2ad2ae9f12da",
        entityType: "SALES_INVOICE_ISSUE_IDEMPOTENCY",
        orgId: "org-123",
        clientRequestId: "243dc17a-6c2b-4e2d-87b8-2ad2ae9f12da",
        invoiceId: "SINV-1",
        issueDate: "2026-09-08",
        originalExpectedVersion: 1,
        invoiceNumber: "00000042",
        createdAt: timestamp,
      });
    jest.spyOn(SalesInvoiceRepository, "get").mockResolvedValue(issued);
    const transact = jest.spyOn(SalesInvoiceRepository, "issueAtomically");

    await expect(
      SalesInvoiceService.issue("org-123", "user-1", "SINV-1", {
        expectedVersion: 1,
        clientRequestId: "243dc17a-6c2b-4e2d-87b8-2ad2ae9f12da",
        issueDate: "2026-09-08",
      }),
    ).resolves.toEqual(issued);
    expect(transact).not.toHaveBeenCalled();
  });

  test("rejects idempotency key reuse with different Invoice semantics", async () => {
    jest
      .spyOn(SalesInvoiceRepository, "getIssueIdempotency")
      .mockResolvedValue({
        PK: "ORG#org-123",
        SK: "SALES_INVOICE_ISSUE_IDEMPOTENCY#243dc17a-6c2b-4e2d-87b8-2ad2ae9f12da",
        entityType: "SALES_INVOICE_ISSUE_IDEMPOTENCY",
        orgId: "org-123",
        clientRequestId: "243dc17a-6c2b-4e2d-87b8-2ad2ae9f12da",
        invoiceId: "SINV-other",
        issueDate: "2026-09-08",
        originalExpectedVersion: 1,
        invoiceNumber: "00000042",
        createdAt: timestamp,
      });
    await expect(
      SalesInvoiceService.issue("org-123", "user-1", "SINV-1", {
        expectedVersion: 1,
        clientRequestId: "243dc17a-6c2b-4e2d-87b8-2ad2ae9f12da",
        issueDate: "2026-09-08",
      }),
    ).rejects.toMatchObject({
      messageCode: "SALES_INVOICE_IDEMPOTENCY_KEY_REUSED",
    });
  });

  test("retries bounded sequence contention and allocates the reloaded candidate", async () => {
    const current = {
      ...draft,
      lines: [invoiceLine()],
      lineCount: 1,
      subtotal: "10",
      total: "10",
    };
    jest
      .spyOn(SalesInvoiceRepository, "getIssueIdempotency")
      .mockResolvedValue(undefined);
    jest.spyOn(SalesInvoiceRepository, "get").mockResolvedValue(current);
    jest
      .spyOn(SalesInvoiceRepository, "getSequence")
      .mockResolvedValueOnce({ exists: true, lastValue: "41" })
      .mockResolvedValueOnce({ exists: true, lastValue: "42" });
    const transact = jest
      .spyOn(SalesInvoiceRepository, "issueAtomically")
      .mockRejectedValueOnce(
        new SalesInvoiceIssueTransactionError("SEQUENCE_CONTENTION"),
      )
      .mockResolvedValueOnce();

    const result = await SalesInvoiceService.issue(
      "org-123",
      "user-1",
      "SINV-1",
      {
        expectedVersion: 1,
        clientRequestId: "243dc17a-6c2b-4e2d-87b8-2ad2ae9f12da",
        issueDate: "2026-09-08",
      },
    );
    expect(result.invoiceNumber).toBe("00000043");
    expect(transact).toHaveBeenCalledTimes(2);
  });

  test("concurrent same-request loser resolves through the winning idempotency record", async () => {
    const current = {
      ...draft,
      lines: [invoiceLine()],
      lineCount: 1,
      subtotal: "10",
      total: "10",
    };
    const issued = {
      ...current,
      calculationBinding: undefined, // Legacy receipt fixture predates authority capture.
      status: "ISSUED" as const,
      invoiceNumber: "00000042",
      issueDate: "2026-09-08",
      issuedAt: timestamp,
      version: 2,
    };
    const record = {
      PK: "ORG#org-123",
      SK: "SALES_INVOICE_ISSUE_IDEMPOTENCY#243dc17a-6c2b-4e2d-87b8-2ad2ae9f12da",
      entityType: "SALES_INVOICE_ISSUE_IDEMPOTENCY" as const,
      orgId: "org-123",
      clientRequestId: "243dc17a-6c2b-4e2d-87b8-2ad2ae9f12da",
      invoiceId: "SINV-1",
      issueDate: "2026-09-08",
      originalExpectedVersion: 1,
      invoiceNumber: "00000042",
      createdAt: timestamp,
    };
    jest
      .spyOn(SalesInvoiceRepository, "getIssueIdempotency")
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(record);
    jest
      .spyOn(SalesInvoiceRepository, "get")
      .mockResolvedValueOnce(current)
      .mockResolvedValueOnce(issued);
    jest.spyOn(SalesInvoiceRepository, "getSequence").mockResolvedValue({
      exists: true,
      lastValue: "41",
    });
    jest
      .spyOn(SalesInvoiceRepository, "issueAtomically")
      .mockRejectedValue(
        new SalesInvoiceIssueTransactionError("IDEMPOTENCY_CONFLICT"),
      );

    await expect(
      SalesInvoiceService.issue("org-123", "user-1", "SINV-1", {
        expectedVersion: 1,
        clientRequestId: "243dc17a-6c2b-4e2d-87b8-2ad2ae9f12da",
        issueDate: "2026-09-08",
      }),
    ).resolves.toEqual(issued);
  });

  test("stops after four sequence-contention attempts", async () => {
    jest.spyOn(console, "warn").mockImplementation(() => undefined);
    const current = {
      ...draft,
      lines: [invoiceLine()],
      lineCount: 1,
      subtotal: "10",
      total: "10",
    };
    jest
      .spyOn(SalesInvoiceRepository, "getIssueIdempotency")
      .mockResolvedValue(undefined);
    jest.spyOn(SalesInvoiceRepository, "get").mockResolvedValue(current);
    jest.spyOn(SalesInvoiceRepository, "getSequence").mockResolvedValue({
      exists: true,
      lastValue: "41",
    });
    const transact = jest
      .spyOn(SalesInvoiceRepository, "issueAtomically")
      .mockRejectedValue(
        new SalesInvoiceIssueTransactionError("SEQUENCE_CONTENTION"),
      );

    await expect(
      SalesInvoiceService.issue("org-123", "user-1", "SINV-1", {
        expectedVersion: 1,
        clientRequestId: "243dc17a-6c2b-4e2d-87b8-2ad2ae9f12da",
        issueDate: "2026-09-08",
      }),
    ).rejects.toMatchObject({
      messageCode: "SALES_INVOICE_SEQUENCE_CONTENTION",
    });
    expect(transact).toHaveBeenCalledTimes(4);
  });

  test("requires lines, protects reviewed version, and rejects a new request for ISSUED", async () => {
    jest
      .spyOn(SalesInvoiceRepository, "getIssueIdempotency")
      .mockResolvedValue(undefined);
    const get = jest.spyOn(SalesInvoiceRepository, "get");
    get.mockResolvedValueOnce(draft);
    await expect(
      SalesInvoiceService.issue("org-123", "user-1", "SINV-1", {
        expectedVersion: 1,
        clientRequestId: "243dc17a-6c2b-4e2d-87b8-2ad2ae9f12da",
        issueDate: "2026-09-08",
      }),
    ).rejects.toMatchObject({ messageCode: "SALES_INVOICE_HAS_NO_LINES" });

    get.mockResolvedValueOnce({
      ...draft,
      lines: [invoiceLine()],
      lineCount: 1,
    });
    await expect(
      SalesInvoiceService.issue("org-123", "user-1", "SINV-1", {
        expectedVersion: 2,
        clientRequestId: "8066c596-a236-41cf-9061-9ea5a54eab46",
        issueDate: "2026-09-08",
      }),
    ).rejects.toMatchObject({ messageCode: "SALES_INVOICE_VERSION_CONFLICT" });

    get.mockResolvedValueOnce({
      ...draft,
      status: "ISSUED",
      lines: [invoiceLine()],
      lineCount: 1,
      invoiceNumber: "00000001",
      issueDate: "2026-09-08",
      issuedAt: timestamp,
      version: 2,
    });
    await expect(
      SalesInvoiceService.issue("org-123", "user-1", "SINV-1", {
        expectedVersion: 2,
        clientRequestId: "4ca3d105-a325-478a-b3bd-4c4174f47e20",
        issueDate: "2026-09-08",
      }),
    ).rejects.toMatchObject({ messageCode: "SALES_INVOICE_ALREADY_ISSUED" });
  });

  test("rejects every S2A mutation once the Invoice is ISSUED", async () => {
    const issued = {
      ...draft,
      status: "ISSUED" as const,
      lines: [invoiceLine()],
      lineCount: 1,
      invoiceNumber: "00000001",
      issueDate: "2026-09-08",
      issuedAt: timestamp,
      version: 2,
    };
    jest.spyOn(SalesInvoiceRepository, "get").mockResolvedValue(issued);
    await expect(
      SalesInvoiceService.update("org-123", "user-1", "SINV-1", {
        expectedVersion: 2,
        currency: "USD",
      }),
    ).rejects.toMatchObject({ messageCode: "SALES_INVOICE_NOT_EDITABLE" });
    await expect(
      SalesInvoiceService.addLine("org-123", "user-1", "SINV-1", {
        expectedVersion: 2,
        catalogItemId: "SI-1",
        catalogItemVersion: 1,
        quantity: "1",
      }),
    ).rejects.toMatchObject({ messageCode: "SALES_INVOICE_NOT_EDITABLE" });
    await expect(
      SalesInvoiceService.updateLine("org-123", "user-1", "SINV-1", "SIL-1", {
        expectedVersion: 2,
        quantity: "2",
      }),
    ).rejects.toMatchObject({ messageCode: "SALES_INVOICE_NOT_EDITABLE" });
    await expect(
      SalesInvoiceService.removeLine("org-123", "user-1", "SINV-1", "SIL-1", 2),
    ).rejects.toMatchObject({ messageCode: "SALES_INVOICE_NOT_EDITABLE" });
    expect(SalesInvoiceRepository.update).not.toHaveBeenCalled();
  });
});

function invoiceLine() {
  return {
    id: "SIL-1",
    position: 1,
    catalogItemId: "SI-1",
    catalogItemVersion: 1,
    description: "Old name",
    unit: "Heure",
    quantity: "1",
    unitPrice: "10",
    sellingPrice: { amount: "10", taxBasis: "INCLUSIVE" as const },
    taxRate: "0",
    subtotal: "10",
    taxAmount: "0",
    total: "10",
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

describe('Sales complete draft composer', () => {
  const clientRequestId = '97471a75-55ae-45c9-83df-725f76082f6c';
  const line = { catalogItemId: 'SI-1', catalogItemVersion: 1, quantity: '2.5' };
  beforeEach(() => {
    jest.restoreAllMocks(); mockAuthorities();
    jest.spyOn(console, 'info').mockImplementation(() => undefined);
    jest.spyOn(SalesCustomerService, 'get').mockResolvedValue(customer);
    jest.spyOn(SalesCatalogItemService, 'get').mockResolvedValue({ ...item, referenceSellingPrice: { amount: '10.01', currency: 'EUR' }, fiscalClassification: { group: 'B', status: 'DECLARED' } });
    jest.spyOn(SalesInvoiceRepository, 'create').mockResolvedValue();
    jest.spyOn(SalesInvoiceRepository, 'update').mockResolvedValue();
    jest.spyOn(SalesSettingsMulticurrencyService, 'getSalesSettings').mockResolvedValue({
      orgId: 'org-123', defaultCurrency: 'XOF', enabledCurrencies: ['XOF', 'EUR', 'USD'],
      version: 1, createdAt: timestamp, updatedAt: timestamp,
    });
  });
  test('creates all lines, catalog provenance and calculated totals in one write; exact retry returns saved result', async () => {
    const get = jest.spyOn(SalesInvoiceRepository, 'get').mockResolvedValue(undefined);
    const input = { clientRequestId, currency: 'EUR', customerId: 'SC-1', draftIssueDate: '2026-12-05', lines: [line] };
    const result = await SalesInvoiceService.create('org-123', 'user-1', input);
    expect(result).toMatchObject({ id: `SINV-${clientRequestId}`, version: 1, lineCount: 1, subtotal: '25.03', taxTotal: '0', total: '25.03', draftIssueDate: '2026-12-05' });
    expect(result.lines[0]).toMatchObject({ unit: 'Heure', fiscalClassification: { group: 'B' }, fiscalClassificationSource: { catalogItemId: 'SI-1', catalogItemVersion: 1 } });
    expect(SalesInvoiceRepository.create).toHaveBeenCalledTimes(1);
    get.mockResolvedValue(result);
    expect(await SalesInvoiceService.create('org-123', 'user-1', input)).toEqual(result);
    expect(SalesInvoiceRepository.create).toHaveBeenCalledTimes(1);
    await expect(SalesInvoiceService.create('org-123', 'user-1', { ...input, lines: [{ ...line, quantity: '3' }] })).rejects.toMatchObject({ messageCode: 'SALES_INVOICE_CREATE_CONFLICT' });
  });
  test('resolves a nine-line draft without sequential catalog lookups', async () => {
    jest.spyOn(SalesInvoiceRepository, 'get').mockResolvedValue(undefined);
    const catalogGet = jest.spyOn(SalesCatalogItemService, 'get');
    const result = await SalesInvoiceService.create('org-123', 'user-1', {
      clientRequestId,
      currency: 'EUR',
      lines: Array.from({ length: 9 }, (_, index) => ({
        ...line,
        quantity: String(index + 1),
      })),
    });
    expect(result.lineCount).toBe(9);
    expect(catalogGet).toHaveBeenCalledTimes(1);
    expect(SalesInvoiceRepository.create).toHaveBeenCalledTimes(1);
  });
  test('concurrent same-intent save resolves the winning conditional write', async () => {
    let accepted: Awaited<ReturnType<typeof SalesInvoiceService.update>> | undefined;
    jest.spyOn(SalesInvoiceRepository, 'get').mockImplementation(async () => accepted ?? draft);
    jest.spyOn(SalesInvoiceRepository, 'update').mockImplementation(async (_org, next) => { accepted = next; throw new SalesInvoiceWriteConflictError(); });
    const result = await SalesInvoiceService.update('org-123', 'user-1', draft.id, { expectedVersion: 1, clientRequestId, lines: [line] });
    expect(result).toEqual(accepted);
    expect(SalesInvoiceRepository.update).toHaveBeenCalledTimes(1);
  });
  test('failed catalog resolution writes nothing; no empty draft or partial accepted lines', async () => {
    jest.spyOn(SalesInvoiceRepository, 'get').mockResolvedValue(undefined);
    jest.spyOn(SalesCatalogItemService, 'get').mockRejectedValue(new Error('unavailable'));
    await expect(SalesInvoiceService.create('org-123', 'user-1', { clientRequestId, currency: 'EUR', lines: [line] })).rejects.toThrow('unavailable');
    expect(SalesInvoiceRepository.create).not.toHaveBeenCalled();
  });
  test('resolves an explicitly saved additional TTC catalog price in invoice currency', async () => {
    jest.spyOn(SalesInvoiceRepository, 'get').mockResolvedValue(undefined);
    jest.spyOn(SalesCatalogItemService, 'get').mockResolvedValue({
      ...item,
      referenceSellingPrice: { amount: '10000', currency: 'XOF' },
      additionalSellingPrices: [{ amount: '12.5', currency: 'EUR' }],
    });
    const invoice = await SalesInvoiceService.create('org-123', 'user-1', {
      clientRequestId, currency: 'EUR', lines: [line],
    });
    expect(invoice.lines[0]).toMatchObject({ unitPrice: '12.5', sellingPrice: { amount: '12.5', taxBasis: 'INCLUSIVE' }, total: '31.25' });
  });
  test('keeps the captured catalog terms after a rename, repricing and reclassification', async () => {
    let saved: SalesInvoice | undefined;
    jest.spyOn(SalesInvoiceRepository, 'get').mockImplementation(async () => saved);
    jest.spyOn(SalesInvoiceRepository, 'create').mockImplementation(async (_org, invoice) => { saved = invoice; });
    jest.spyOn(SalesInvoiceRepository, 'update').mockImplementation(async (_org, invoice) => { saved = invoice; });
    const original = await SalesInvoiceService.create('org-123', 'user-1', {
      currency: 'EUR', lines: [line]
    });
    expect(original.lines[0]).toMatchObject({ catalogItemId: 'SI-1', catalogItemVersion: 1,
      description: 'Conseil', unit: 'Heure', sellingPrice: { amount: '10.01' },
      fiscalClassification: { group: 'B' }, total: '25.03' });
    const lookup = jest.spyOn(SalesCatalogItemService, 'get').mockResolvedValue({
      ...item, version: 2, name: 'Renamed', unit: 'day',
      referenceSellingPrice: { amount: '99', currency: 'EUR' },
      fiscalClassification: { group: 'A', status: 'DECLARED' }
    });
    lookup.mockClear();
    const edited = await SalesInvoiceService.update('org-123', 'user-1', original.id, {
      expectedVersion: 1, lines: [{ ...line, id: original.lines[0].id, quantity: '3' }]
    });
    expect(lookup).not.toHaveBeenCalled();
    expect(edited.lines[0]).toMatchObject({ catalogItemVersion: 1,
      description: 'Conseil', unit: 'Heure', sellingPrice: { amount: '10.01' },
      fiscalClassification: { group: 'B' }, quantity: '3', total: '30.03' });
    expect(await SalesInvoiceService.get('org-123', original.id)).toEqual(edited);
    await expect(SalesInvoiceService.update('org-123', 'user-1', original.id, {
      expectedVersion: 2, lines: [{ ...line, id: edited.lines[0].id, catalogItemVersion: 2, quantity: '3' }]
    })).rejects.toMatchObject({ messageCode: 'SALES_ITEM_VERSION_CONFLICT' });
  });
  test('replaces draft atomically, preserves line identity and explicit unclassified intent, rejects stale versions', async () => {
    const get = jest.spyOn(SalesInvoiceRepository, 'get').mockResolvedValue(draft);
    await expect(SalesInvoiceService.update('org-123', 'user-1', draft.id, { expectedVersion: 1, clientRequestId, lines: [{ ...line, catalogItemVersion: 2 }] })).rejects.toMatchObject({ messageCode: 'SALES_ITEM_VERSION_CONFLICT' });
    const next = await SalesInvoiceService.update('org-123', 'user-1', draft.id, { expectedVersion: 1, clientRequestId, lines: [line] });
    expect(next.version).toBe(2);
    expect(SalesInvoiceRepository.update).toHaveBeenCalledTimes(1);
    get.mockResolvedValue(next);
    expect(await SalesInvoiceService.update('org-123', 'user-1', draft.id, { expectedVersion: 1, clientRequestId, lines: [line] })).toEqual(next);
    await expect(SalesInvoiceService.update('org-123', 'user-1', draft.id, { expectedVersion: 1, clientRequestId: '37471a75-55ae-45c9-83df-725f76082f6c', lines: [line] })).rejects.toMatchObject({ messageCode: 'SALES_INVOICE_VERSION_CONFLICT' });
    const edited = await SalesInvoiceService.update('org-123', 'user-1', draft.id, { expectedVersion: 2, lines: [{ ...line, id: next.lines[0].id, quantity: '3' }] });
    expect(edited.lines[0].id).toBe(next.lines[0].id);
    expect(edited.lines[0].createdAt).toBe(next.lines[0].createdAt);
  });
});
