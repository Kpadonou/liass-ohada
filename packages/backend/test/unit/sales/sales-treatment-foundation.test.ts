import { ApproveOrganizationRulesSchema } from "@liass-ohada/shared/shared";
import { OrganizationFiscalRules } from "@/lambda/shared/services/organization-fiscal-rules";
import {
  DynamoDBClient,
  GetItemCommand,
  PutItemCommand,
  TransactWriteItemsCommand,
} from "@aws-sdk/client-dynamodb";
import { marshall, unmarshall } from "@aws-sdk/util-dynamodb";
import { mockClient } from "aws-sdk-client-mock";
import {
  SalesTreatmentService,
  validateTreatmentReview,
  verifyTreatmentBinding,
} from "@/lambda/domains/sales/authority/sales-treatment-service";
import { SalesInvoiceRepository } from "@/lambda/domains/sales/invoices/sales-invoice-repository";
import { SalesInvoiceService } from "@/lambda/domains/sales/invoices/sales-invoice-service";
import { publicSalesResponse } from "@/lambda/domains/sales/invoices/public-sales-response";
import { TenantAccessService } from "@/lambda/shared/services/tenant-access-service";
import { canonical, hash, clean } from "@/lambda/shared/authority/integrity";
import { calculationBinding } from "@/lambda/domains/sales/authority/commercial-policy";
import {
  mockAuthorities,
  opaqueChecks,
  withIssuedAuthority,
} from "../issuance-authority/fixtures";
import { KeyFactory } from "@/lambda/shared/key-builder";

const db = mockClient(DynamoDBClient);
const org = "org-123",
  actor = "reviewer",
  timestamp = "2026-11-30T09:00:00.000Z";
const ruleBytes = canonical({
  scope: "SYNTHETIC commercial treatment only",
  version: "1",
});
const rule = {
  reference: "synthetic-rule",
  version: "1",
  bytes: ruleBytes,
  digest: hash(ruleBytes),
};
const assignment = {
  orgId: org,
  userId: actor,
  authorityReference: "DEV-SYNTHETIC-REVIEW",
  authorityVersion: "1",
  rules: [{ id: rule.reference, version: "1", digest: rule.digest }],
};
const draft = {
  id: "SINV-1",
  status: "DRAFT" as const,
  currency: "XOF",
  calculationBinding: calculationBinding("XOF"),
  version: 2,
  lines: [
    {
      id: "line-1",
      position: 1,
      description: "Synthetic",
      quantity: "3",
      unitPrice: "1000",
      taxRate: "18",
      subtotal: "3000",
      taxAmount: "540",
      total: "3540",
      createdAt: timestamp,
      updatedAt: timestamp,
    },
  ],
  subtotal: "3000",
  taxTotal: "540",
  total: "3540",
  lineCount: 1,
  createdAt: timestamp,
  updatedAt: timestamp,
};
const request = {
  expectedVersion: 2,
  selectionBaseVersion: 0,
  rules: [rule],
  entries: [
    {
      sourceLineId: "line-1",
      lineKind: "ITEM",
      taxId: "commercial-added-1",
      kind: "VAT",
      label: "Synthetic added tax",
      ratePercent: "18",
      effect: "ADDED_TO_NET",
      ruleId: rule.reference,
      ruleVersion: "1",
      justification: "Synthetic test fixture; no legal applicability claim",
    },
  ],
};
let rows: Map<string, Record<string, unknown>>;
let capturedTransactions: Array<
  NonNullable<
    ConstructorParameters<typeof TransactWriteItemsCommand>[0]["TransactItems"]
  >
>;
let draftSpy: jest.SpyInstance;
const rowKey = (v: Record<string, unknown>) => canonical([v.PK, v.SK]);
const ownerFence = {
  ConditionCheck: {
    TableName: "test",
    Key: marshall({ PK: "OWNER", SK: "reviewer" }),
    ConditionExpression: "attribute_exists(PK)",
  },
};
beforeEach(() => {
  jest.restoreAllMocks();
  db.reset();
  rows = new Map();
  capturedTransactions = [];
  process.env.SALES_FISCAL_REVIEW_AUTHORITIES = JSON.stringify([assignment]);
  jest
    .spyOn(TenantAccessService, "directOwnerAuthority")
    .mockResolvedValue(ownerFence);
  draftSpy = jest
    .spyOn(SalesInvoiceRepository, "get")
    .mockResolvedValue(clean(draft));
  db.on(GetItemCommand).callsFake((input) => {
    const item = rows.get(rowKey(unmarshall(input.Key)));
    return item ? { Item: marshall(item) } : {};
  });
  db.on(PutItemCommand).callsFake((input) => {
    const item = unmarshall(input.Item);
    rows.set(rowKey(item), item);
    return {};
  });
  db.on(TransactWriteItemsCommand).callsFake((input) => {
    capturedTransactions.push(input.TransactItems);
    for (const op of input.TransactItems)
      if (op.Put) {
        const item = unmarshall(op.Put.Item);
        rows.set(rowKey(item), item);
      }
    return {};
  });
});
afterEach(() => {
  delete process.env.SALES_FISCAL_REVIEW_AUTHORITIES;
  delete process.env.SALES_FISCAL_ORGANIZATION_RULE_APPROVALS;
});
test("single owner issues from a pinned organization rule without a fictional reviewer; revocation fences capture", async () => {
  const bytes = canonical({ protocol: "LIASS-SALES-BJ-PROJECTION-SCOPE-1", version: 1,
    country: "BJ", currency: "XOF", documentType: "FV", aib: "NONE", taxGroup: "B",
    commercialTreatment: { kind: "VAT", label: "Synthetic added tax", ratePercent: "18", effect: "ADDED_TO_NET" } });
  const approvedRule = { reference: "owner-rule-b", version: "1", bytes, digest: hash(bytes) };
  const approval = { orgId: org, ownerUserId: actor, approvalReference: "owner-approved-rules",
    approvalVersion: "1", approvedAt: timestamp, rules: [approvedRule] };
  const saved = await OrganizationFiscalRules.approve(org, actor, { expectedVersion: 0, legalReference: "Synthetic legal reference", justification: "Isolated test", rules: [approvedRule] });
  const classified = clean({ ...draft, lines: [{ ...draft.lines[0],
    fiscalClassification: { group: "B", status: "DECLARED" } }] });
  draftSpy.mockResolvedValue(classified);
  await SalesTreatmentService.review(org, actor, draft.id, {
    expectedVersion: classified.version, selectionBaseVersion: 0, rules: [approvedRule],
    entries: [{ sourceLineId: classified.lines[0].id, lineKind: "ITEM", taxId: "commercial-added-1",
      kind: "VAT", label: "Synthetic added tax", ratePercent: "18", effect: "ADDED_TO_NET",
      ruleId: approvedRule.reference, ruleVersion: approvedRule.version,
      justification: "Historical organization-approved evidence fixture" }],
  }, saved);
  const selected = await SalesTreatmentService.captureSelected(org, classified, actor, new Date().toISOString());
  expect(selected.lineTreatmentSnapshot.entries).toHaveLength(1);
  const persisted = await SalesTreatmentService.resolve(org, draft.id, selected.treatmentReviewReference);
  expect(persisted.organizationRuleApproval).toEqual(saved);
  expect(persisted.reviewer).toBe(actor);
  expect(selected.checks).toHaveLength(3);
  await OrganizationFiscalRules.revoke(org, actor, 1);
  await expect(SalesTreatmentService.capture(org, classified, selected.treatmentReviewReference,
    actor, new Date().toISOString())).rejects.toThrow("SALES_ORGANIZATION_RULE_APPROVAL_UNAVAILABLE");
});
async function reviewed() {
  return SalesTreatmentService.review(org, actor, draft.id, request);
}
async function capture(id: string) {
  return SalesTreatmentService.capture(
    org,
    draft,
    id,
    "issuer",
    new Date().toISOString(),
  );
}

test("review stores immutable artifacts, fenced selection and trusted exact resolver", async () => {
  const result = await reviewed();
  const review = await SalesTreatmentService.resolve(
    org,
    draft.id,
    result.reviewReference,
  );
  expect(review.entries).toHaveLength(1);
  expect(review.artifacts).toHaveLength(3);
  expect(result.digest).toBe(hash(canonical(review)));
  expect(capturedTransactions.map((t) => t.length)).toEqual([3, 5]);
  expect(capturedTransactions[0][2].Put?.ConditionExpression).toContain(
    "attribute_not_exists",
  );
  expect(
    capturedTransactions[1][1].ConditionCheck?.ConditionExpression,
  ).toContain("#version");
  expect(
    [...rows.values()].every(
      (r) =>
        Buffer.byteLength(JSON.stringify(marshall(r))) <=
        (r.entityType === "SALES_FISCAL_REVIEW_REVISION" ? 131072 : 4096),
    ),
  ).toBe(true);
  const snapshot = await capture(result.reviewReference);
  expect(snapshot.lineTreatmentDigest).toBe(
    hash(canonical(snapshot.lineTreatmentSnapshot)),
  );
  expect(snapshot.checks).toHaveLength(2);
});
test("empty authority configuration denies review without writes", async () => {
  delete process.env.SALES_FISCAL_REVIEW_AUTHORITIES;
  await expect(reviewed()).rejects.toThrow();
  expect(rows.size).toBe(0);
});
test("ordinary owner permission alone cannot approve an unpinned rule", async () => {
  const altered = clean(request);
  altered.rules[0].bytes = canonical({ other: true });
  altered.rules[0].digest = hash(altered.rules[0].bytes);
  await expect(
    SalesTreatmentService.review(org, actor, draft.id, altered),
  ).rejects.toThrow();
  expect(rows.size).toBe(0);
});
test.each(["missing", "duplicate", "rate", "zero", "version"])(
  "rejects invalid draft treatment %s",
  async (kind) => {
    const altered = clean(request);
    if (kind === "missing") altered.entries = [];
    if (kind === "duplicate") altered.entries.push(altered.entries[0]);
    if (kind === "rate") altered.entries[0].ratePercent = "0";
    if (kind === "zero")
      draftSpy.mockResolvedValue({
        ...draft,
        lines: [{ ...draft.lines[0], unitPrice: "0" }],
      });
    if (kind === "version") altered.expectedVersion = 1;
    await expect(
      SalesTreatmentService.review(org, actor, draft.id, altered),
    ).rejects.toThrow();
    expect(rows.size).toBe(0);
  },
);
test("snapshot cannot use changed draft, other tenant/invoice, or self-issuance", async () => {
  const { reviewReference: id } = await reviewed();
  await expect(
    SalesTreatmentService.capture(
      org,
      { ...draft, total: "3541" },
      id,
      "issuer",
      new Date().toISOString(),
    ),
  ).rejects.toThrow();
  await expect(
    SalesTreatmentService.resolve("another-org", draft.id, id),
  ).rejects.toThrow();
  await expect(
    SalesTreatmentService.resolve(org, "other-invoice", id),
  ).rejects.toThrow();
  await expect(
    SalesTreatmentService.capture(
      org,
      draft,
      id,
      actor,
      new Date().toISOString(),
    ),
  ).rejects.toThrow();
});
test("revoked configured reviewer blocks new capture while historical resolver remains available", async () => {
  const { reviewReference: id } = await reviewed();
  process.env.SALES_FISCAL_REVIEW_AUTHORITIES = "[]";
  await expect(capture(id)).rejects.toThrow();
  await expect(
    SalesTreatmentService.resolve(org, draft.id, id),
  ).resolves.toBeDefined();
});
test("owner revocation blocks capture", async () => {
  const { reviewReference: id } = await reviewed();
  jest
    .mocked(TenantAccessService.directOwnerAuthority)
    .mockRejectedValue(new Error("revoked"));
  await expect(capture(id)).rejects.toThrow("revoked");
});
test("disabled review rejects new issuance without deleting immutable evidence", async () => {
  const { reviewReference: id } = await reviewed();
  await SalesTreatmentService.disable(org, actor, draft.id, id, 1);
  await expect(capture(id)).rejects.toThrow();
  await expect(
    SalesTreatmentService.resolve(org, draft.id, id),
  ).resolves.toBeDefined();
});
test("tampered approval or unavailable artifacts cannot pass resolver validation", async () => {
  const { reviewReference: id } = await reviewed();
  const original = await SalesTreatmentService.resolve(org, draft.id, id);
  const r = clean(original);
  r.artifacts[2].bytes = canonical({ decision: "ACCEPTED" });
  r.artifacts[2].digest = hash(r.artifacts[2].bytes);
  r.entries[0].approvalDigest = r.artifacts[2].digest;
  expect(() => validateTreatmentReview(r, org, draft.id)).toThrow();
  expect(() =>
    validateTreatmentReview(
      { ...original, artifacts: original.artifacts.slice(1) },
      org,
      draft.id,
    ),
  ).toThrow();
});
test("oversized revision fails before persistence", async () => {
  const many = clean(request);
  many.rules.push({
    reference: "unused",
    version: "1",
    bytes: canonical({ body: "x".repeat(65536) }),
    digest: "0".repeat(64),
  });
  await expect(
    SalesTreatmentService.review(org, actor, draft.id, many),
  ).rejects.toThrow();
  expect(rows.size).toBe(0);
});
test("issued invoice and receipt include identical treatment binding in one transaction", async () => {
  const { reviewReference: id } = await reviewed();
  const treatment = await capture(id);
  const issued = withIssuedAuthority({
    ...draft,
    ...treatment,
    status: "ISSUED",
    invoiceNumber: "00000001",
    issueDate: "2026-11-30",
    issuedAt: treatment.lineTreatmentSnapshot.capturedAt,
    version: 3,
  });
  // Remove transaction-only checks from the aggregate.
  const { checks, ...invoice } = issued;
  verifyTreatmentBinding(invoice, org);
  await SalesInvoiceRepository.issueAtomically({
    orgId: org,
    invoice,
    issuedByUserId: "issuer",
    clientRequestId: "11111111-1111-4111-8111-111111111111",
    originalExpectedVersion: 2,
    previousSequenceExists: false,
    previousSequenceValue: "0",
    nextSequenceValue: "1",
    authorityChecks: opaqueChecks(),
    treatmentChecks: checks,
  });
  const tx = capturedTransactions.at(-1)!;
  expect(tx).toHaveLength(7);
  const saved = unmarshall(tx[1].Put!.Item!);
  const receipt = unmarshall(tx[2].Put!.Item!);
  expect(saved.lineTreatmentDigest).toBe(receipt.lineTreatmentDigest);
  expect(saved.treatmentReviewReference).toBe(receipt.treatmentReviewReference);
  expect(saved.totalMinor).toBe("3540");
  expect(publicSalesResponse(invoice)).not.toHaveProperty(
    "lineTreatmentSnapshot",
  );
  expect(() =>
    verifyTreatmentBinding(
      { ...invoice, lineTreatmentDigest: "0".repeat(64) },
      org,
    ),
  ).toThrow();
  await expect(
    SalesInvoiceRepository.issueAtomically({
      orgId: org,
      invoice,
      issuedByUserId: "issuer",
      clientRequestId: "11111111-1111-4111-8111-111111111111",
      originalExpectedVersion: 2,
      previousSequenceExists: false,
      previousSequenceValue: "0",
      nextSequenceValue: "1",
      authorityChecks: opaqueChecks(),
    }),
  ).rejects.toThrow();
});
test("service issuance binds review and replay uses original receipt without current reviewer lookup", async () => {
  mockAuthorities();
  jest.spyOn(console, "info").mockImplementation(() => undefined);
  const { reviewReference: id } = await reviewed();
  jest
    .spyOn(SalesInvoiceRepository, "getSequence")
    .mockResolvedValue({ exists: false, lastValue: "0" });
  const receiptRead = jest
    .spyOn(SalesInvoiceRepository, "getIssueIdempotency")
    .mockResolvedValue(undefined);
  const issue = jest
    .spyOn(SalesInvoiceRepository, "issueAtomically")
    .mockResolvedValue();
  const req = {
    expectedVersion: 2,
    clientRequestId: "11111111-1111-4111-8111-111111111111",
    issueDate: "2026-11-30",
    treatmentReviewReference: id,
  };
  const invoice = await SalesInvoiceService.issue(org, "issuer", draft.id, req);
  expect(issue.mock.calls[0][0].treatmentChecks).toHaveLength(2);
  receiptRead.mockResolvedValue({
    PK: KeyFactory.orgKey(org),
    SK: KeyFactory.salesInvoiceIssueIdempotencySK(req.clientRequestId),
    entityType: "SALES_INVOICE_ISSUE_IDEMPOTENCY",
    orgId: org,
    clientRequestId: req.clientRequestId,
    invoiceId: draft.id,
    issueDate: invoice.issueDate,
    originalExpectedVersion: 2,
    invoiceNumber: invoice.invoiceNumber,
    createdAt: invoice.issuedAt,
    issuanceAuthorityDigest: invoice.issuanceAuthorityDigest,
    lineTreatmentDigest: invoice.lineTreatmentDigest,
    treatmentReviewReference: id,
  });
  draftSpy.mockResolvedValue(invoice);
  process.env.SALES_FISCAL_REVIEW_AUTHORITIES = "[]";
  await expect(
    SalesInvoiceService.issue(org, "issuer", draft.id, req),
  ).resolves.toEqual(invoice);
  await expect(
    SalesTreatmentService.readIssued(org, draft.id, req.clientRequestId),
  ).resolves.toHaveProperty("invoice", invoice);
  receiptRead.mockResolvedValueOnce(undefined);
  await expect(
    SalesTreatmentService.readIssued(org, draft.id, req.clientRequestId),
  ).rejects.toThrow("SALES_TREATMENT_RECEIPT_INTEGRITY");
  await expect(
    SalesInvoiceService.issue(org, "issuer", draft.id, {
      ...req,
      treatmentReviewReference: undefined,
    }),
  ).rejects.toThrow();
});

test("atomic review selection failure returns no success and preserves only immutable revision", async () => {
  db.on(TransactWriteItemsCommand).callsFake((input) => {
    if (input.TransactItems?.length === 5)
      throw new Error("conditional draft/reviewer conflict");
    for (const op of input.TransactItems ?? [])
      if (op.Put) {
        const item = unmarshall(op.Put.Item!);
        rows.set(rowKey(item), item);
      }
    return {};
  });
  await expect(reviewed()).rejects.toThrow(
    "conditional draft/reviewer conflict",
  );
  expect([...rows.values()].map((r) => r.entityType)).toEqual([
    "SALES_FISCAL_REVIEW_REVISION",
  ]);
});
test("Platform authority fence denies cabinet/non-owner access and checks canonical membership at commit", async () => {
  jest.mocked(TenantAccessService.directOwnerAuthority).mockRestore();
  const access = jest.spyOn(TenantAccessService, "assertUserCanAccessOrg");
  access.mockResolvedValue({
    role: "OWNER",
    workspaceType: "COMPANY",
    accessSource: "CABINET",
  });
  await expect(
    TenantAccessService.directOwnerAuthority(org, actor),
  ).rejects.toThrow();
  access.mockResolvedValue({ role: "MEMBER", workspaceType: "COMPANY" });
  await expect(
    TenantAccessService.directOwnerAuthority(org, actor),
  ).rejects.toThrow();
  access.mockResolvedValue({ role: "OWNER", workspaceType: "COMPANY" });
  const check = await TenantAccessService.directOwnerAuthority(org, actor);
  expect(check.ConditionCheck?.Key?.SK.S).toBe(
    KeyFactory.orgUserAccessSK(actor),
  );
  expect(check.ConditionCheck?.ConditionExpression).toContain(
    "#status = :active",
  );
  expect(check.ConditionCheck?.ConditionExpression).toContain("#role = :owner");
});

test("business rule declarations require explicit consent and reject unsupported treatments", () => {
  const declaration = { expectedVersion: 0, explicitlyApproved: true, legalReference: "Synthetic reference", justification: "Synthetic test only",
    rules: [{ group: "A", treatment: "VAT", label: "Synthetic tax", ratePercent: "0" }] };
  expect(ApproveOrganizationRulesSchema.safeParse(declaration).success).toBe(true);
  expect(ApproveOrganizationRulesSchema.safeParse({ ...declaration, explicitlyApproved: false }).success).toBe(false);
  expect(ApproveOrganizationRulesSchema.safeParse({ ...declaration, rules: [{ ...declaration.rules[0], group: "B" }] }).success).toBe(false);
  expect(ApproveOrganizationRulesSchema.safeParse({ ...declaration, rules: [declaration.rules[0], declaration.rules[0]] }).success).toBe(false);
});
