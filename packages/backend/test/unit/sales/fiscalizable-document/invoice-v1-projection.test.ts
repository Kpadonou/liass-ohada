import { OrganizationRepository } from "@/lambda/shared/repositories/organization-repository";
import { OrganizationFiscalRules } from "@/lambda/shared/services/organization-fiscal-rules";
import { TenantAccessService } from "@/lambda/shared/services/tenant-access-service";
import { projectSalesInvoiceV1 } from "@/lambda/domains/sales/references/sales-invoice-v1-projection";
import { SalesV1LocalPreparation } from "@/lambda/domains/fiscal-compliance/core/sales-v1-local-preparation";
import { FiscalRepository, boundedFiscalItem } from "@/lambda/domains/fiscal-compliance/core/fiscal-repository";
import { SalesV1DurablePreparation } from "@/lambda/domains/fiscal-compliance/core/sales-v1-durable-preparation";
import { SalesV1RealEvidenceReader } from "@/lambda/domains/fiscal-compliance/core/sales-v1-real-evidence-reader";
import { OrganizationFiscalRepository } from "@/lambda/shared/repositories/organization-fiscal-repository";
import { salesBeninSyntheticPreparation } from "@/lambda/domains/fiscal-compliance/core/sales-benin-synthetic-preparation";
import { salesBeninSyntheticWorkflow } from "@/lambda/domains/sales/references/sales-benin-synthetic-workflow";
import { DefiniteFiscalRejection } from "@/lambda/domains/fiscal-compliance/core/synthetic-fiscal-orchestrator";
import { salesBeninRealTestWorkflow, salesRealTestConfigurationSchema } from "@/lambda/domains/sales/references/sales-benin-real-test-workflow";
import { FiscalAttemptStore } from "@/lambda/domains/fiscal-compliance/persistence/fiscal-attempt-store";
import { canonicalBeninRequest } from "@/lambda/domains/fiscal-compliance/providers/benin-emecef/invoice-dtos";
import { FiscalService } from "@/lambda/domains/fiscal-compliance/core/fiscal-service";
import { SalesTreatmentService } from "@/lambda/domains/sales/authority/sales-treatment-service";
import { SalesInvoiceService as Invoices } from "@/lambda/domains/sales/invoices/sales-invoice-service";
import { SalesInvoiceRepository } from "@/lambda/domains/sales/invoices/sales-invoice-repository";
import { OrganizationLegalIdentityService as Legal } from "@/lambda/shared/services/organization-legal-identity-service";
import { SalesTimezoneService as Timezone } from "@/lambda/domains/sales/authority/sales-timezone-service";
import { ProductAccessService } from "@/lambda/shared/services/product-access-service";
import * as legalReviewer from "@/lambda/shared/authorization/legal-review";
import { FiscalizableDocumentV1Schema } from "@liass-ohada/shared/fiscal-compliance";
import { canonical, clean, hash } from "@/lambda/shared/authority/integrity";
import { KeyFactory as K } from "@/lambda/shared/key-builder";
import {
  GetItemCommand,
  PutItemCommand,
  ScanCommand,
  QueryCommand,
  TransactWriteItemsCommand,
  type TransactWriteItemsCommandInput,
} from "@aws-sdk/client-dynamodb";
import type {
  SalesInvoice,
  SalesDraftInvoice,
} from "@liass-ohada/shared/sales";
import { marshall, unmarshall } from "@aws-sdk/util-dynamodb";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { SalesCustomerService as Customers } from "@/lambda/domains/sales/customers/sales-customer-service";
import { SalesCatalogItemService as Catalog } from "@/lambda/domains/sales/catalog/sales-catalog-item-service";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import {
  legal,
  timezone,
  artifact,
  id,
} from "../../issuance-authority/fixtures";
import { installStore, records, sdk, orgId, uuid } from "./real-source";

const key = (item: Record<string, unknown>) => `${item.PK}|${item.SK}`;
function rule(group: "A" | "B", aib = "NONE") {
  const bytes = canonical({
    protocol: "LIASS-SALES-BJ-PROJECTION-SCOPE-1",
    version: 1,
    country: "BJ",
    currency: "XOF",
    documentType: "FV",
    aib,
    taxGroup: group,
    commercialTreatment: {
      kind: "VAT",
      label: "Synthetic commercial tax",
      ratePercent: group === "A" ? "0" : "18",
      effect: "ADDED_TO_NET",
    },
  });
  return {
    reference: `synthetic-${group}`,
    version: "1",
    bytes,
    digest: hash(bytes),
  };
}
const rules = [rule("A"), rule("B")];
const transactions: TransactWriteItemsCommandInput[] = [];
let beforeTransaction:
  | ((input: TransactWriteItemsCommandInput) => void)
  | undefined;
let afterTransaction:
  | ((input: TransactWriteItemsCommandInput) => void)
  | undefined;
async function setup() {
  beforeTransaction = afterTransaction = undefined;
  transactions.length = 0;
  installStore();
  const salesSettings = {
    PK: K.orgKey(orgId), SK: K.salesSettingsSK(), entityType: "SALES_SETTINGS",
    orgId, defaultCurrency: "XOF", enabledCurrencies: ["XOF"], version: 1,
    createdAt: "2026-11-04T12:00:00.000Z", updatedAt: "2026-11-04T12:00:00.000Z",
  };
  records.set(key(salesSettings), salesSettings);
  jest.spyOn(OrganizationRepository, "getOrganization").mockResolvedValue({ country: "BJ" } as never);
  // SDK transport only; evaluate all observed conditions before applying any put.
  sdk
    .on(TransactWriteItemsCommand)
    .callsFake((input: TransactWriteItemsCommandInput) => {
      transactions.push(input);
      beforeTransaction?.(input);
      const addresses = input.TransactItems!.map((op) => {
        const item = op.Put
          ? unmarshall(op.Put.Item!)
          : unmarshall(op.ConditionCheck!.Key!);
        return `${op.Put?.TableName ?? op.ConditionCheck?.TableName}|${key(item)}`;
      });
      if (new Set(addresses).size !== addresses.length)
        throw Error("Duplicate transaction item");
      const ops = input.TransactItems!.map(
        (op) => op.ConditionCheck ?? op.Put!,
      );
      const invalid = ops.map((op) => {
        const old = records.get(
          key(unmarshall(("Item" in op ? op.Item : op.Key)!)),
        );
        const values = unmarshall(op.ExpressionAttributeValues ?? {});
        return !op.ConditionExpression!.split(" AND ").every((c) => {
          if (c.startsWith("("))
            return (
              old?.accessSource === undefined ||
              old.accessSource !== values[":cabinet"]
            );
          const absent = /^attribute_not_exists\(([^)]+)\)$/.exec(c);
          if (absent) return old?.[absent[1]] === undefined;
          const eq = /^(\S+) = (\S+)$/.exec(c);
          if (!eq) throw Error(`Unhandled condition ${c}`);
          return (
            canonical(
              clean(
                old?.[op.ExpressionAttributeNames?.[eq[1]] ?? eq[1]] ??
                  "ABSENT",
              ),
            ) === canonical(clean(values[eq[2]]))
          );
        });
      });
      if (invalid.some(Boolean))
        throw Object.assign(Error("condition"), {
          name: "TransactionCanceledException",
          CancellationReasons: invalid.map((f) => ({
            Code: f ? "ConditionalCheckFailed" : "None",
          })),
        });
      for (const op of ops)
        if ("Item" in op) {
          const item = unmarshall(op.Item!);
          records.set(key(item), item);
        }
      afterTransaction?.(input);
      return {};
    });
  records.set("grant|review", {
    PK: "grant",
    SK: "review",
    entityType: "GRANT",
  });
  jest.spyOn(legalReviewer, "requireLegalReviewer").mockResolvedValue({
    actor: "reviewer",
    check: {
      ConditionCheck: {
        TableName: "test",
        Key: marshall({ PK: "grant", SK: "review" }),
        ConditionExpression: "entityType = :type",
        ExpressionAttributeValues: marshall({ ":type": "GRANT" }),
      },
    },
  } as never);
  const base = legal();
  const {
    identityDigest,
    acceptanceReference,
    acceptanceVersion,
    evidenceArtifacts,
    ...identity
  } = base;
  const subject = {
    ...identity,
    seller: { ...identity.seller, country: "BJ" },
    factStates: [
      {
        fieldPath: "country",
        state: "VERIFIED",
        evidenceReference: "acceptance",
      },
      ...identity.factStates,
    ],
  };
  const proof = artifact(id, "1", subject);
  const approval = artifact("acceptance", "1", {
    orgId,
    identityReference: id,
    identityVersion: "1",
    identityDigest: proof.digest,
    decision: "ACCEPTED",
    reviewedByUserId: "reviewer",
    selectionBaseVersion: 0,
  });
  await Legal.createRevision(orgId, "reviewer", {
    ...subject,
    identityDigest: proof.digest,
    acceptanceReference,
    acceptanceVersion,
    evidenceArtifacts: [proof, approval],
  });
  await Legal.activate(orgId, "reviewer", id, 0);
  const member = {
    PK: K.orgKey(orgId),
    SK: K.orgUserAccessSK("reviewer"),
    entityType: "USER_ORG_ACCESS",
    orgId,
    userId: "reviewer",
    status: "ACTIVE",
    role: "OWNER",
    workspaceType: "COMPANY",
    accessSource: "DIRECT",
  };
  records.set(key(member), member);
  await Timezone.createRevision(orgId, "reviewer", timezone());
  await Timezone.activate(orgId, "reviewer", id, 0);
  jest.mocked(TenantAccessService.assertUserCanAccessOrg).mockRestore();
  process.env.SALES_FISCAL_REVIEW_AUTHORITIES = JSON.stringify([
    {
      orgId,
      userId: "reviewer",
      authorityReference: "ISOLATED-SYNTHETIC-ONLY",
      authorityVersion: "1",
      rules: rules.map((r) => ({
        id: r.reference,
        version: r.version,
        digest: r.digest,
      })),
    },
  ]);
}
async function issue(
  groups: Array<"A" | "B"> = ["A", "B"],
  withAib = false,
  identified = false,
  automaticReview = false,
  quantities: string[] = [],
) {
  const actualRules = withAib ? [rule("A", "A"), rule("B", "A")] : rules;
  if (!withAib) await OrganizationFiscalRules.approve(orgId, "reviewer", { expectedVersion: 0,
    legalReference: "Synthetic reference", justification: "Isolated test", rules: actualRules });
  const customer = identified
    ? await Customers.create(orgId, "issuer", {
        customerType: "BUSINESS",
        name: "Synthetic buyer",
        taxIdentifier: "0012345678901",
        email: "synthetic@example.invalid",
        billingAddress: {
          line1: "Synthetic street",
          city: "Cotonou",
          country: "BJ",
        },
      })
    : undefined;
  let d = await Invoices.create(orgId, "issuer", {
    currency: "XOF",
    ...(customer ? { customerId: customer.id } : {}),
  });
  for (const [i, g] of groups.entries()) {
    const item = await Catalog.create(orgId, "issuer", {
      itemType: "SERVICE", name: `Synthetic café 😀 漢字 ${g} line`,
      unit: "piece", referenceSellingPrice: {
        amount: i === 0 ? "1000" : "2000", currency: "XOF",
      },
      fiscalClassification: { group: g, status: "DECLARED" as const },
    });
    d = await Invoices.addLine(orgId, "issuer", d.id, {
      expectedVersion: d.version,
      catalogItemId: item.id,
      catalogItemVersion: item.version,
      quantity: quantities[i] ?? (i === 0 ? "2.500000" : "3.250000"),
    });
  }
  if (withAib) {
    const g = JSON.parse(process.env.SALES_FISCAL_REVIEW_AUTHORITIES!);
    g[0].rules = actualRules.map((r) => ({
      id: r.reference,
      version: r.version,
      digest: r.digest,
    }));
    process.env.SALES_FISCAL_REVIEW_AUTHORITIES = JSON.stringify(g);
  }
  const review = await SalesTreatmentService.review(orgId, "reviewer", d.id, {
    expectedVersion: d.version,
    selectionBaseVersion: 0,
    rules: actualRules,
    entries: d.lines.map((l, i) => ({
      sourceLineId: l.id,
      lineKind: "ITEM",
      taxId: "commercial-added-1",
      kind: "VAT",
      label: "Synthetic commercial tax",
      ratePercent: l.taxRate,
      effect: "ADDED_TO_NET",
      ruleId: `synthetic-${groups[i]}`,
      ruleVersion: "1",
      justification: "Isolated synthetic test, no real tax authorization",
    })),
  });
  const commandId = uuid();
  const invoice = await Invoices.issue(orgId, "issuer", d.id, {
    expectedVersion: d.version,
    clientRequestId: commandId,
    issueDate: "2026-10-01",
    ...(automaticReview ? {} : { treatmentReviewReference: review.reviewReference }),
  });
  return { invoice, commandId, review };
}
const project = (source: { invoice: { id: string }; commandId: string }) =>
  projectSalesInvoiceV1({
    orgId,
    invoiceId: source.invoice.id,
    issuanceCommandId: source.commandId,
  });
test("normal issuance automatically captures the selected approved review for declared A/B lines", async () => {
  const source = await issue(["A", "B"], false, false, true);
  expect(source.invoice.treatmentReviewReference).toBe(source.review.reviewReference);
  expect(source.invoice.lineTreatmentSnapshot?.entries).toHaveLength(2);
  await expect(project(source)).resolves.toHaveProperty("document");
  await expect(Invoices.issue(orgId, "issuer", source.invoice.id, {
    expectedVersion: source.invoice.version - 1, clientRequestId: source.commandId, issueDate: "2026-10-01",
  })).resolves.toEqual(source.invoice);
});
beforeEach(setup);
test("single-owner organization approval produces an immutable Sales source", async () => {
  let draft = await Invoices.create(orgId, "reviewer", { currency: "XOF" });
  const ownerItem = await Catalog.create(orgId, "reviewer", { itemType: "SERVICE",
    name: "Synthetic owner case", unit: "piece",
    referenceSellingPrice: { amount: "1000", currency: "XOF" },
    fiscalClassification: { group: "A", status: "DECLARED" } });
  draft = await Invoices.addLine(orgId, "reviewer", draft.id, { expectedVersion: draft.version,
    catalogItemId: ownerItem.id, catalogItemVersion: ownerItem.version, quantity: "2" });
  if (draft.status !== "DRAFT") throw Error("Expected draft");
  await OrganizationFiscalRules.approve(orgId, "reviewer", { expectedVersion: 0,
    legalReference: "Synthetic reference", justification: "Isolated test", rules: [rules[0]] });
  const commandId = uuid();
  await expect(Invoices.issue(orgId, "reviewer", draft.id, { expectedVersion: draft.version,
    clientRequestId: uuid() })).rejects.toThrow("SALES_INVOICE_REVIEW_UPDATED_TOTALS");
  const reviewedDraft = await Invoices.get(orgId, draft.id);
  const invoice = await Invoices.issue(orgId, "reviewer", draft.id, { expectedVersion: reviewedDraft.version,
    clientRequestId: commandId, issueDate: "2026-10-01" });
  const result = await project({ invoice, commandId });
  expect(result.evidence.classifications[0].declaredGroup).toBe("A");
  expect(invoice.treatmentReviewReference).toBeDefined();
  await OrganizationFiscalRules.revoke(orgId, "reviewer", 1);
  await expect(Invoices.issue(orgId, "reviewer", draft.id, { expectedVersion: reviewedDraft.version,
    clientRequestId: commandId, issueDate: "2026-10-01" })).resolves.toEqual(invoice);
});
afterEach(() => {
  delete process.env.SALES_FISCAL_REVIEW_AUTHORITIES;
  delete process.env.SALES_FISCAL_ORGANIZATION_RULE_APPROVALS;
  delete process.env.SALES_FISCAL_V1_DURABLE_MODE;
  delete process.env.FISCAL_SYNTHETIC_STORAGE;
  delete process.env.SALES_FISCAL_V1_REAL_READ_ENABLED;
  jest.useRealTimers();
  jest.restoreAllMocks();
  sdk.reset();
});
afterAll(() => sdk.restore());

async function durableInput(source: { invoice: { id: string }; commandId: string }) {
  const projected = await project(source);
  return { orgId, userId: "reviewer", invoiceId: source.invoice.id,
    issuanceCommandId: source.commandId, clientRequestId: uuid(), environment: "TEST" as const,
    preparation: { documentType: "FV" as const, tradeClassification: "DOMESTIC" as const,
      classificationEvidence: "synthetic local", aib: "NONE" as const,
      buyerIdentity: { kind: "NO_IFU" as const }, operator: { name: "synthetic" },
      lines: projected.evidence.classifications.map(c => ({ sourceLineId: c.sourceLineId,
        taxGroup: c.declaredGroup, classificationEvidence: `${c.ruleReference}:${c.ruleVersion}:${c.ruleDigest}` })),
      paymentDeclaration: [{ method: "VIREMENT" as const, amountMinor: projected.document.totals.totalMinor }] } };
}

async function salesCase02Fixture(provider: Record<string, unknown>) {
  const source = await issue(["B"], false, false, false, ["1"]);
  const request = await durableInput(source);
  process.env.SALES_FISCAL_V1_DURABLE_MODE = "synthetic-dev-only";
  process.env.FISCAL_SYNTHETIC_STORAGE = "1";
  await SalesV1DurablePreparation.create(request);
  installAttemptWrites();
  const principal = { orgId, actorId: "reviewer" };
  const identity = { orgId, environment: "TEST" as const, sourceDomain: "sales",
    sourceDocumentType: "INVOICE", sourceDocumentId: source.invoice.id,
    jurisdiction: "BJ", obligation: "NORMALIZE" };
  const authorize = jest.fn(async () => {});
  const workflow = () => salesBeninSyntheticWorkflow({ invoiceId: source.invoice.id,
    sellerIfu: "synthetic-seller-only", operatorUserId: "reviewer",
    provider: provider as never, authorize });
  return { source, principal, identity, authorize, workflow };
}

function installAttemptWrites() {
  // Only the fiscal attempt item uses this CAS transport; Sales setup retains
  // its existing PutItem behavior for commercial and authority revisions.
  sdk.on(PutItemCommand).callsFake(input => {
    const item = unmarshall(input.Item!);
    if (item.entityType !== "FISCAL_ATTEMPT_EFFECT") throw Error("Unexpected fiscal test write");
    const prior = records.get(key(item));
    const values = unmarshall(input.ExpressionAttributeValues ?? {});
    const valid = input.ConditionExpression === "attribute_not_exists(PK) AND attribute_not_exists(SK)"
      ? !prior
      : prior?.version === values[":version"] && prior?.orgId === values[":org"] &&
        prior?.entityType === values[":type"];
    if (!valid) throw Object.assign(Error("conditional write rejected"),
      { name: "ConditionalCheckFailedException" });
    records.set(key(item), item);
    return {};
  });
}

test("real Sales evidence read is default closed and rejects absent, stale, and tampered proof", async () => {
  jest.spyOn(ProductAccessService, "requireActiveProductAccess").mockResolvedValue({ status: "ACTIVE" } as never);
  const source = await issue(["A", "B"]);
  const fiscalBinding = { environment: "TEST" as const,
    connectionId: "22222222-2222-4222-8222-222222222222", policyVersion: 1 };
  const input = { orgId, userId: "reviewer", invoiceId: source.invoice.id,
    sellerIfu: "verified-test-only", fiscalBinding };
  await expect(SalesV1RealEvidenceReader.read(input)).rejects.toThrow("SALES_REAL_EVIDENCE_READ_DISABLED");
  process.env.SALES_FISCAL_V1_REAL_READ_ENABLED = "1";
  process.env.STAGE = "dev";
  try {
    await expect(SalesV1RealEvidenceReader.read(input)).rejects.toThrow("SALES_REAL_EVIDENCE_MISSING");
    process.env.SALES_FISCAL_V1_DURABLE_MODE = "synthetic-dev-only";
    await SalesV1DurablePreparation.create(await durableInput(source));
    const bound = jest.spyOn(OrganizationFiscalRepository, "resolveBoundIssuanceConnection")
      .mockRejectedValue(Error("PLATFORM_FISCAL_CREDENTIAL_INVALID"));
    await expect(SalesV1RealEvidenceReader.read(input)).rejects.toThrow("PLATFORM_FISCAL_CREDENTIAL_INVALID");
    expect(bound).toHaveBeenCalledTimes(1);
    await expect(SalesV1RealEvidenceReader.read({ ...input, orgId: "another-org" }))
      .rejects.toThrow();
    const certificationKey = `${K.orgKey(orgId)}|${K.fiscalCertificationSK("TEST", "INVOICE", source.invoice.id)}`;
    const item = records.get(certificationKey)!;
    const data = item.data as { preparationSnapshot: { evidence: { sourceBytes: string } } };
    data.preparationSnapshot.evidence.sourceBytes += "tampered";
    await expect(SalesV1RealEvidenceReader.read(input)).rejects.toThrow();
    expect(bound).toHaveBeenCalledTimes(1);
  } finally {
    delete process.env.STAGE;
  }
});

test("real Sales evidence never promotes an unbound seller IFU into eligibility", async () => {
  jest.spyOn(ProductAccessService, "requireActiveProductAccess").mockResolvedValue({ status: "ACTIVE" } as never);
  const source = await issue(["A", "B"]);
  process.env.SALES_FISCAL_V1_DURABLE_MODE = "synthetic-dev-only";
  await SalesV1DurablePreparation.create(await durableInput(source));
  process.env.SALES_FISCAL_V1_REAL_READ_ENABLED = "1";
  process.env.STAGE = "dev";
  const fiscalBinding = { environment: "TEST" as const,
    connectionId: "22222222-2222-4222-8222-222222222222", policyVersion: 1 };
  const sellerIfu = "synthetic-ifu-only";
  jest.spyOn(OrganizationFiscalRepository, "resolveBoundIssuanceConnection")
    .mockResolvedValue({ data: { connectionId: fiscalBinding.connectionId, taxpayerIfu: sellerIfu } } as never);
  jest.spyOn(Legal, "readFiscalTaxpayerAuthority").mockResolvedValue({ ifu: sellerIfu,
    binding: { reference: id, version: "1", digest: "a".repeat(64), selectionVersion: 1 } } as never);
  try {
    await expect(SalesV1RealEvidenceReader.read({ orgId, userId: "reviewer", invoiceId: source.invoice.id,
      sellerIfu, fiscalBinding })).rejects.toThrow("SALES_REAL_SELLER_BINDING_MISMATCH");
    expect([...records.values()].filter(v => v.entityType === "FISCAL_ATTEMPT_EFFECT")).toHaveLength(0);
  } finally {
    delete process.env.STAGE;
  }
});

test("Sales real TEST composition requires a binding and remains disabled independently of Restaurants", () => {
  const totals = Object.fromEntries(["ta", "tb", "tc", "td", "taa", "tab", "tac", "tad", "tae", "taf", "hab", "had", "vab", "vad", "aib", "ts", "total"].map(k => [k, 0]));
  const config = { orgId, operatorUserId: "reviewer", invoiceId: "11111111-1111-4111-8111-111111111111",
    token: "test-only-token", ifu: "unverified", nim: "unverified", sourceDigest: "a".repeat(64),
    expectedFiscalTotals: totals };
  expect(salesRealTestConfigurationSchema.safeParse(config).success).toBe(false);
  const withBinding = { ...config, fiscalBinding: { environment: "TEST",
    connectionId: "22222222-2222-4222-8222-222222222222", policyVersion: 1,
    issuancePointId: "33333333-3333-4333-8333-333333333333" } };
  // The Sales gate must win even when the shared Restaurants TEST gate is on.
  process.env.FISCAL_REAL_TEST_ENABLED = "1";
  process.env.FISCAL_EXECUTION_MODE = "REAL_TEST";
  process.env.STAGE = "dev";
  try {
    expect(() => salesBeninRealTestWorkflow(withBinding as never, async () => {}))
      .toThrow("SALES_REAL_TEST_EXECUTION_DISABLED");
    expect([...records.values()].filter(v => v.entityType === "FISCAL_ATTEMPT_EFFECT")).toHaveLength(0);
  } finally {
    delete process.env.FISCAL_REAL_TEST_ENABLED;
    delete process.env.FISCAL_EXECUTION_MODE;
    delete process.env.STAGE;
  }
});

test("Sales maps TTC invoices to the shared offline lifecycle", async () => {
  const source = await issue(["A", "B"]), base = await durableInput(source);
  const request = { ...base, preparation: { ...base.preparation, paymentDeclaration: [
    { method: "VIREMENT" as const, amountMinor: "2500" },
    { method: "CARTEBANCAIRE" as const, amountMinor: "6500" },
  ] } };
  process.env.SALES_FISCAL_V1_DURABLE_MODE = "synthetic-dev-only";
  process.env.FISCAL_SYNTHETIC_STORAGE = "1";
  const durable = await SalesV1DurablePreparation.create(request);
  installAttemptWrites();
  const principal = { orgId, actorId: "reviewer" };
  const identity = { orgId, environment: "TEST" as const, sourceDomain: "sales",
    sourceDocumentType: "INVOICE", sourceDocumentId: source.invoice.id,
    jurisdiction: "BJ", obligation: "NORMALIZE" };
  const preparation = salesBeninSyntheticPreparation({ invoiceId: source.invoice.id,
    sellerIfu: "synthetic-seller-only", operatorUserId: "reviewer" });
  const prepared = await preparation(principal, identity);
  const payload = prepared.payload as { invoice: { items: Array<{ price: number; quantity: number; taxGroup: string }>; payment: Array<{ amount: number }> };
    expected: { itemTotals: number[]; total: number } };
  expect(payload.invoice.items.map(v => [v.price, v.quantity, v.taxGroup])).toEqual([
    [1000, 2.5, "A"], [2000, 3.25, "B"]]);
  expect(payload.expected).toEqual({ itemTotals: [2500, 6500], total: 9000 });
  expect(payload.invoice.payment).toEqual([
    { name: "VIREMENT", amount: 2500 }, { name: "CARTEBANCAIRE", amount: 6500 }]);
  expect(prepared.sourceDigest).toBe(durable.sourceDigest);
  const calls: string[] = [];
  const security = { dateTime: "synthetic-date", qrCode: "synthetic-qr", codeMECeFDGI: "synthetic-code",
    counters: "1/1", nim: "synthetic-device" };
  const provider = { kind: "MOCK" as const,
    async createInvoice(p: typeof prepared) { calls.push("CREATE"); expect(p.requestDigest).toBe(prepared.requestDigest);
      return { uid: "synthetic-uid", total: p.total, reconciled: true }; },
    async getInvoice(uid: string) { calls.push("GET"); expect(uid).toBe("synthetic-uid"); return payload.invoice; },
    async verifyInvoice(uid: string, p: typeof prepared) {
      const observed = await this.getInvoice(uid);
      if (canonicalBeninRequest(clean(observed)) !== canonicalBeninRequest(clean((p.payload as typeof payload).invoice)))
        throw Error("synthetic detail mismatch");
      return observed;
    },
    async confirmInvoice(uid: string) { calls.push("CONFIRM"); expect(uid).toBe("synthetic-uid"); return security; },
  };
  const authorize = jest.fn(async () => {});
  const workflow = () => salesBeninSyntheticWorkflow({ invoiceId: source.invoice.id,
    sellerIfu: "synthetic-seller-only", operatorUserId: "reviewer", provider, authorize });
  expect(() => salesBeninSyntheticWorkflow({ invoiceId: source.invoice.id,
    sellerIfu: "synthetic-seller-only", operatorUserId: "reviewer",
    provider: { ...provider, kind: "BENIN_EMECEF_TEST" }, authorize })).toThrow("FISCAL_WORKFLOW_DISABLED");
  const created = await workflow().create(principal, identity, "attempt-sales", "create-sales");
  expect(created.state.status).toBe("CREATED");
  expect((await preparation(principal, identity)).payload).toEqual(prepared.payload);
  const observed = await workflow().reconcile(principal, identity);
  expect(observed).toMatchObject({ statusChanged: false, observation: payload.invoice });
  expect((await new FiscalAttemptStore().read(identity))?.status).toBe("CREATED");
  await workflow().confirm(principal, identity, "confirm-sales", { confirm: true });
  expect((await new FiscalAttemptStore().read(identity))?.security).toEqual(security);
  expect(calls).toEqual(["CREATE", "GET", "CONFIRM"]);
  expect(authorize).toHaveBeenCalledTimes(3);
  await expect(workflow().create(principal, identity, "other-attempt", "another-create")).rejects.toThrow();
});

test("Sales Case 02 B1 fixture reconciles through shared CREATE, GET and CONFIRM", async () => {
  const calls: string[] = [];
  const provider = { kind: "MOCK" as const,
    async createInvoice(prepared: { total: number }) { calls.push("CREATE"); return {
      uid: "case02-synthetic-uid", total: prepared.total, reconciled: true }; },
    async getInvoice() { calls.push("GET"); return { observed: true }; },
    async verifyInvoice() { calls.push("GET"); return { observed: true, exact: true }; },
    async confirmInvoice() { calls.push("CONFIRM"); return { dateTime: "synthetic-date",
      qrCode: "synthetic-qr", codeMECeFDGI: "synthetic-code", counters: "1/1", nim: "synthetic-device" }; },
  };
  const { source, principal, identity, workflow } = await salesCase02Fixture(provider);
  const prepare = salesBeninSyntheticPreparation({ invoiceId: source.invoice.id,
    sellerIfu: "synthetic-seller-only", operatorUserId: "reviewer" });
  const mapped = await prepare(principal, identity);
  expect(mapped.total).toBe(1000);
  expect(mapped.fiscalGroupTotals).toEqual({ B: { gross: 1000, net: 847, tax: 153 } });
  expect(mapped.fiscalAdditionalTotals).toEqual({ aib: 0, ts: 0 });
  expect((mapped.payload as { invoice: { items: unknown[]; payment: unknown[] } }).invoice).toMatchObject({
    items: [{ price: 1000, quantity: 1, taxGroup: "B" }], payment: [{ name: "VIREMENT", amount: 1000 }],
  });
  const created = await workflow().create(principal, identity, "case02-attempt", "case02-create");
  expect(created.state.status).toBe("CREATED");
  const observation = await workflow().reconcile(principal, identity);
  expect(observation.observation).toEqual({ observed: true, exact: true });
  await workflow().confirm(principal, identity, "case02-confirm", { confirm: true });
  const state = await new FiscalAttemptStore().read(identity);
  expect(state).toMatchObject({ status: "CONFIRMED", expectedTotal: 1000,
    security: { qrCode: "synthetic-qr", codeMECeFDGI: "synthetic-code" } });
  expect(calls).toEqual(["CREATE", "GET", "CONFIRM"]);
});

test("Sales shared lifecycle records definite CREATE rejection without retry", async () => {
  const calls: string[] = [];
  const provider = { kind: "MOCK" as const,
    async createInvoice() { calls.push("CREATE"); throw new DefiniteFiscalRejection("rejected"); },
    async getInvoice() { calls.push("GET"); return {}; },
    async confirmInvoice() { calls.push("CONFIRM"); return {}; },
  };
  const { principal, identity, workflow } = await salesCase02Fixture(provider);
  const result = await workflow().create(principal, identity, "reject-attempt", "reject-create");
  expect(result.state).toMatchObject({ status: "FAILED", failedOperation: "CREATE" });
  expect(calls).toEqual(["CREATE"]);
  await expect(workflow().create(principal, identity, "reject-replay", "reject-replay-create")).rejects.toThrow();
  expect(calls).toEqual(["CREATE"]);
});

test("Sales shared lifecycle fences interrupted CREATE as unknown outcome", async () => {
  const calls: string[] = [];
  const provider = { kind: "MOCK" as const,
    async createInvoice() { calls.push("CREATE"); throw new Error("transport interrupted"); },
    async getInvoice() { calls.push("GET"); return {}; },
    async confirmInvoice() { calls.push("CONFIRM"); return {}; },
  };
  const { principal, identity, workflow } = await salesCase02Fixture(provider);
  const result = await workflow().create(principal, identity, "timeout-attempt", "timeout-create");
  expect(result.state).toMatchObject({ status: "UNKNOWN_OUTCOME", uncertainOperation: "CREATE" });
  await expect(workflow().create(principal, identity, "timeout-retry", "timeout-retry-create")).rejects.toThrow();
  expect(calls).toEqual(["CREATE"]);
});

test("Sales exact GET reconciliation mismatch is surfaced without confirmation", async () => {
  const calls: string[] = [];
  const provider = { kind: "MOCK" as const,
    async createInvoice(prepared: { total: number }) { calls.push("CREATE"); return {
      uid: "mismatch-uid", total: prepared.total, reconciled: true }; },
    async getInvoice() { calls.push("GET"); return {}; },
    async verifyInvoice() { calls.push("GET"); throw Object.assign(new Error("detail mismatch"), {
      reconciliationDiagnostic: { classification: "INVOICE_DETAIL_MISMATCH" } }); },
    async confirmInvoice() { calls.push("CONFIRM"); return {}; },
  };
  const { principal, identity, workflow } = await salesCase02Fixture(provider);
  await workflow().create(principal, identity, "mismatch-attempt", "mismatch-create");
  await expect(workflow().reconcile(principal, identity)).rejects.toThrow("FISCAL_INVOICE_DETAIL_MISMATCH");
  expect((await new FiscalAttemptStore().read(identity))?.status).toBe("CREATED");
  expect(calls).toEqual(["CREATE", "GET"]);
});

test("Sales provider mapping rejects authentic unrepresentable TTC prices before reservation", async () => {
  const draft = await draftFor(3);
  const review = await SalesTreatmentService.review(orgId, "reviewer", draft.id, reviewRequest(draft));
  const source = await issueReviewed(draft, review.reviewReference), input = await durableInput(source);
  process.env.SALES_FISCAL_V1_DURABLE_MODE = "synthetic-dev-only";
  process.env.FISCAL_SYNTHETIC_STORAGE = "1";
  await SalesV1DurablePreparation.create(input);
  const principal = { orgId, actorId: "reviewer" };
  const identity = { orgId, environment: "TEST" as const, sourceDomain: "sales",
    sourceDocumentType: "INVOICE", sourceDocumentId: source.invoice.id, jurisdiction: "BJ", obligation: "NORMALIZE" };
  const prepare = salesBeninSyntheticPreparation({ invoiceId: source.invoice.id,
    sellerIfu: "synthetic", operatorUserId: "reviewer" });
  await expect(prepare(principal, identity)).rejects.toThrow("FISCAL_PRICE_UNREPRESENTABLE");
  expect([...records.values()].filter(v => v.entityType === "FISCAL_ATTEMPT_EFFECT")).toHaveLength(0);
});

test("Sales provider mapping rejects authentic sub-milli quantities before reservation", async () => {
  let draft = await Invoices.create(orgId, "issuer", { currency: "XOF" });
  const tinyItem = await Catalog.create(orgId, "issuer", { itemType: "SERVICE",
    name: "Synthetic tiny quantity", unit: "piece",
    referenceSellingPrice: { amount: "1000000", currency: "XOF" } });
  draft = await Invoices.addLine(orgId, "issuer", draft.id, { expectedVersion: draft.version,
    catalogItemId: tinyItem.id, catalogItemVersion: tinyItem.version, quantity: "0.000001" });
  if (draft.status !== "DRAFT") throw Error("Expected synthetic draft");
  const review = await SalesTreatmentService.review(orgId, "reviewer", draft.id, reviewRequest(draft));
  const source = await issueReviewed(draft, review.reviewReference);
  process.env.SALES_FISCAL_V1_DURABLE_MODE = "synthetic-dev-only";
  await SalesV1DurablePreparation.create(await durableInput(source));
  const prepare = salesBeninSyntheticPreparation({ invoiceId: source.invoice.id,
    sellerIfu: "synthetic", operatorUserId: "reviewer" });
  await expect(prepare({ orgId, actorId: "reviewer" }, { orgId, environment: "TEST",
    sourceDomain: "sales", sourceDocumentType: "INVOICE", sourceDocumentId: source.invoice.id,
    jurisdiction: "BJ", obligation: "NORMALIZE" })).rejects.toThrow("FISCAL_QUANTITY_UNREPRESENTABLE");
  expect([...records.values()].filter(v => v.entityType === "FISCAL_ATTEMPT_EFFECT")).toHaveLength(0);
});

test("durable V1 uses the single fiscal obligation, four atomic operations and replay", async () => {
  const source = await issue(["A", "B"]), projected = await project(source);
  const input = await durableInput(source);
  await expect(SalesV1DurablePreparation.create(input)).rejects.toThrow("FISCAL_PREPARATION_NOT_EDITABLE");
  process.env.SALES_FISCAL_V1_DURABLE_MODE = "synthetic-dev-only";
  const before = transactions.length;
  const first = await SalesV1DurablePreparation.create(input);
  expect(first).toMatchObject({ preparationFormat: "SALES_V1", status: "PREPARED", version: 1,
    sourceDigest: projected.document.snapshotDigest });
  expect(first.preparationSnapshot.source).toEqual(projected.document);
  expect(first.preparationSnapshot.evidence).toEqual(projected.evidence);
  expect(await SalesV1DurablePreparation.get({ orgId, userId: "reviewer",
    invoiceId: source.invoice.id, environment: "TEST" })).toEqual(first);
  await expect(SalesV1DurablePreparation.get({ orgId: "other-org", userId: "reviewer",
    invoiceId: source.invoice.id, environment: "TEST" })).rejects.toThrow();
  const stored = [...records.values()].find(v => v.entityType === "FISCAL_CERTIFICATION")!;
  const itemBytes = Buffer.byteLength(JSON.stringify(marshall(stored)), "utf8");
  expect(itemBytes).toBeLessThanOrEqual(350 * 1024);
  expect(() => boundedFiscalItem({ ...stored, oversized: "x".repeat(350 * 1024) }))
    .toThrow("FISCAL_SNAPSHOT_TOO_LARGE");
  const tx = transactions[before].TransactItems!;
  expect(tx).toHaveLength(4);
  expect(tx.slice(0, 3).map(op => unmarshall(op.Put!.Item!).entityType)).toEqual([
    "FISCAL_CERTIFICATION", "FISCAL_HISTORY", "FISCAL_COMMAND"]);
  expect(tx[3].ConditionCheck).toBeDefined();
  const rows = canonical([...records.entries()]);
  expect(await SalesV1DurablePreparation.create(input)).toEqual(first);
  expect(transactions).toHaveLength(before + 1);
  expect(canonical([...records.entries()])).toBe(rows);
  await expect(SalesV1DurablePreparation.create({ ...input, clientRequestId: uuid() }))
    .rejects.toThrow("FISCAL_CERTIFICATION_ALREADY_EXISTS");
  await expect(FiscalRepository.getCertification(orgId, { environment: "TEST", sourceDocumentType: "INVOICE",
    sourceDocumentId: source.invoice.id })).rejects.toThrow("FISCAL_CERTIFICATION_ALREADY_EXISTS");
  expect(canonical([...records.entries()])).toBe(rows);
});

test("durable V1 resolves a lost successful response and refuses changed command intent", async () => {
  const source = await issue(), input = await durableInput(source);
  process.env.SALES_FISCAL_V1_DURABLE_MODE = "synthetic-dev-only";
  let lost = false;
  afterTransaction = tx => {
    if (!lost && tx.TransactItems?.length === 4 &&
      unmarshall(tx.TransactItems[0].Put!.Item!).entityType === "FISCAL_CERTIFICATION") {
      lost = true;
      throw Error("synthetic response lost after commit");
    }
  };
  const first = await SalesV1DurablePreparation.create(input);
  expect(lost).toBe(true);
  expect(await SalesV1DurablePreparation.create(input)).toEqual(first);
  await expect(SalesV1DurablePreparation.create({ ...input,
    preparation: { ...input.preparation, classificationEvidence: "different claim" } }))
    .rejects.toThrow("FISCAL_COMMAND_INTENT_CONFLICT");
  expect([...records.values()].filter(v => v.entityType === "FISCAL_CERTIFICATION")).toHaveLength(1);
});

test("legacy and V1 creation race on the same obligation key", async () => {
  const source = await issue(), input = await durableInput(source);
  process.env.SALES_FISCAL_V1_DURABLE_MODE = "synthetic-dev-only";
  const legacy = { environment: "TEST" as const, sourceDocumentType: "INVOICE" as const,
    sourceDocumentId: source.invoice.id, clientRequestId: uuid(), preparation: { lines: [] } };
  const outcomes = await Promise.allSettled([
    SalesV1DurablePreparation.create(input), FiscalService.prepare(orgId, "reviewer", legacy),
  ]);
  expect(outcomes.filter(v => v.status === "fulfilled")).toHaveLength(1);
  expect(outcomes.filter(v => v.status === "rejected")).toHaveLength(1);
  expect([...records.values()].filter(v => v.entityType === "FISCAL_CERTIFICATION")).toHaveLength(1);
  expect([...records.values()].filter(v => v.entityType === "FISCAL_HISTORY")).toHaveLength(1);
  expect([...records.values()].filter(v => v.entityType === "FISCAL_COMMAND")).toHaveLength(1);
});

test("durable V1 enforces owner membership at commit and rejects tampered historical replay", async () => {
  const source = await issue(), input = await durableInput(source);
  process.env.SALES_FISCAL_V1_DURABLE_MODE = "synthetic-dev-only";
  const member = records.get(`${K.orgKey(orgId)}|${K.orgUserAccessSK("reviewer")}`)!;
  beforeTransaction = tx => {
    if (tx.TransactItems?.length === 4) member.status = "REVOKED";
  };
  await expect(SalesV1DurablePreparation.create(input)).rejects.toThrow();
  expect([...records.values()].filter(v => v.entityType === "FISCAL_CERTIFICATION")).toHaveLength(0);
  beforeTransaction = undefined;
  member.status = "ACTIVE";
  const first = await SalesV1DurablePreparation.create(input);
  const row = [...records.values()].find(v => v.entityType === "FISCAL_HISTORY")!;
  const data = row.data as Record<string, unknown>;
  const snapshot = data.preparationSnapshot as Record<string, unknown>;
  const evidence = snapshot.evidence as Record<string, unknown>;
  evidence.canonicalDocument = "tampered";
  await expect(SalesV1DurablePreparation.create(input)).rejects.toThrow();
  await expect(SalesV1DurablePreparation.get({ orgId, userId: "reviewer",
    invoiceId: source.invoice.id, environment: "TEST" })).resolves.toEqual(first);
  const current = [...records.values()].find(v => v.entityType === "FISCAL_CERTIFICATION")!;
  const currentSnapshot = (current.data as Record<string, unknown>).preparationSnapshot as Record<string, unknown>;
  const fiscal = currentSnapshot.fiscal as Record<string, unknown>;
  const lines = fiscal.lines as Array<Record<string, unknown>>;
  lines[0].taxGroup = "C";
  await expect(SalesV1DurablePreparation.get({ orgId, userId: "reviewer",
    invoiceId: source.invoice.id, environment: "TEST" })).rejects.toThrow();
  lines[0].taxGroup = "A";
  currentSnapshot.source = { tampered: true };
  await expect(SalesV1DurablePreparation.get({ orgId, userId: "reviewer",
    invoiceId: source.invoice.id, environment: "TEST" })).rejects.toThrow();
  expect(first.sourceDigest).toBe(first.preparationSnapshot.source.snapshotDigest);
});

test("local Fiscal Compliance preparation consumes authentic A/B issuance without writing or enabling execution", async () => {
  const source = await issue(["A", "B"]);
  const projected = await project(source);
  const input = {
    orgId, invoiceId: source.invoice.id, issuanceCommandId: source.commandId, environment: "TEST" as const,
    preparation: {
      documentType: "FV" as const, tradeClassification: "DOMESTIC" as const,
      classificationEvidence: "Synthetic local review only", aib: "NONE" as const,
      buyerIdentity: { kind: "NO_IFU" as const }, operator: { name: "Synthetic operator" },
      lines: projected.evidence.classifications.map(c => ({ sourceLineId: c.sourceLineId,
        taxGroup: c.declaredGroup, classificationEvidence: `${c.ruleReference}:${c.ruleVersion}:${c.ruleDigest}` })),
      paymentDeclaration: [{ method: "VIREMENT" as const, amountMinor: projected.document.totals.totalMinor }],
    },
  };
  const before = canonical([...records.entries()]);
  const first = await SalesV1LocalPreparation.prepare(input);
  const replay = await SalesV1LocalPreparation.prepare(input);
  expect(first.document).toEqual(projected.document);
  expect(first.evidence).toEqual(projected.evidence);
  expect(first.expected.itemTotalsMinor).toEqual(projected.document.lines.map(l => l.totalMinor));
  expect(first.expected.itemTotalsMinor.reduce((s, n) => s + BigInt(n), 0n).toString()).toBe(first.expected.totalMinor);
  expect(first.readiness).toMatchObject({ localInputsComplete: false, providerMutationEnabled: false });
  expect(replay).toEqual(first);
  expect(canonical([...records.entries()])).toBe(before);
  for (const changed of [
    { ...input, preparation: { ...input.preparation, aib: "A" as const } },
    { ...input, preparation: { ...input.preparation, documentType: "EV" as const } },
    { ...input, preparation: { ...input.preparation, lines: input.preparation.lines.map((l, i) => i ? l : { ...l, taxGroup: "B" as const }) } },
    { ...input, preparation: { ...input.preparation, lines: input.preparation.lines.map((l, i) => i ? l : { ...l, classificationEvidence: "unbound claim" }) } },
    { ...input, preparation: { ...input.preparation, paymentDeclaration: [{ method: "VIREMENT" as const, amountMinor: "1" }] } },
    { ...input, preparation: { ...input.preparation, buyerIdentity: { kind: "BJ_IFU" as const, ifu: "UNVERIFIED", evidence: "claim" } } },
  ]) await expect(SalesV1LocalPreparation.prepare(changed)).rejects.toThrow();
  await expect(SalesV1LocalPreparation.prepare({ ...input, orgId: "other-org" })).rejects.toThrow();
  await expect(SalesV1LocalPreparation.prepare({ ...input, issuanceCommandId: uuid() })).rejects.toThrow();
  const legacy = jest.spyOn(FiscalRepository, "getCertification").mockResolvedValue({} as never);
  await expect(SalesV1LocalPreparation.prepare(input)).rejects.toThrow("FISCAL_CERTIFICATION_ALREADY_EXISTS");
  legacy.mockRestore();
  expect(canonical([...records.entries()])).toBe(before);
});

test.each([["A"], ["B"], ["A", "B"]] as Array<Array<"A" | "B">>)(
  "actual reviewed issuance produces complete V1 %j with independent bytes",
  async (...groups) => {
    const source = await issue(groups);
    const before = canonical([...records.entries()]);
    const result = await project(source);
    expect(
      FiscalizableDocumentV1Schema.safeParse(result.document).success,
    ).toBe(true);
    expect(result.document.sourceProof.algorithm).toBe(
      "LIASS-SALES-ISSUED-SOURCE-2",
    );
    expect(result.document.projectionVersion).toBe("LIASS-SALES-FDV1-2");
    expect(result.document.issueDate).toBe("2026-11-04");
    expect(result.document.issuedAt.slice(0, 10)).toBe("2026-11-04");
    expect(result.document.lines.map((l) => l.quantity)).toEqual(
      groups.length === 1 ? ["2.5"] : ["2.5", "3.25"],
    );
    expect(result.evidence.classifications.map((c) => c.declaredGroup)).toEqual(
      groups,
    );
    expect(result.readiness.providerMutationEnabled).toBe(false);
    expect(Object.isFrozen(result.document.lines[0])).toBe(true);
    if (groups.length === 2) {
      const path = resolve("test/fixtures/sales-invoice-v1-mixed.json");
      const evidence = {
        origin: "ISOLATED_SYNTHETIC_LOCAL_TEST",
        document: result.document,
        evidence: result.evidence,
        readiness: result.readiness,
      };
      if (process.env.CAPTURE_SALES_V1_FIXTURE === "1") {
        mkdirSync(resolve("test/fixtures"), { recursive: true });
        writeFileSync(path, JSON.stringify(evidence, null, 2) + "\n");
      }
      expect(evidence).toEqual(JSON.parse(readFileSync(path, "utf8")));
    }
    expect(canonical([...records.entries()])).toBe(before);
    const names = [
      "publicationBytes",
      "sourceBytes",
      "sourceProofBytes",
      "projectionBytes",
      "snapshotBytes",
      "canonicalDocument",
    ] as const;
    const raw = names.map((n) => result.evidence[n]);
    const oracle = JSON.parse(
      execFileSync(
        "python3",
        [resolve("test/helpers/fiscal-canonical-oracle.py")],
        {
          input: JSON.stringify(raw.map((b) => JSON.parse(b))),
          encoding: "utf8",
        },
      ),
    );
    raw.forEach((b, i) => {
      expect(oracle[i].bytes).toBe(b);
      expect(oracle[i].digest).toBe(hash(b));
    });
    expect(result.document.snapshotDigest).toBe(oracle[4].digest);
    expect(result.document.sourceProof.digest).toBe(oracle[1].digest);
    expect(result.document.issuanceEvidence.digest).toBe(oracle[0].digest);
    expect(result.document.projectionEvidenceDigest).toBe(oracle[3].digest);
    const projection = JSON.parse(result.evidence.projectionBytes).payload;
    expect(projection.excluded).toEqual([]);
    expect(projection.included).toHaveLength(groups.length);
    expect(result.document.totals.totalMinor).toBe(source.invoice.total);
    for (const l of result.document.lines) {
      expect(l.sourceCoordinates).toEqual([{ sourceLineId: l.lineId }]);
      expect(BigInt(l.netMinor) + BigInt(l.taxes[0].amountMinor)).toBe(
        BigInt(l.totalMinor),
      );
    }
  },
);
test("deterministic replay and source line/map order preserve every proof", async () => {
  const s = await issue();
  const a = await project(s);
  const row = [...records.values()].find((r) => r.id === s.invoice.id)!;
  row.lines = (row.lines as unknown[]).reverse();
  expect(await project(s)).toEqual(a);
  process.env.SALES_FISCAL_REVIEW_AUTHORITIES = "[]";
  expect(await project(s)).toEqual(a); // historical approval survives current grant changes
});
test.each([
  "missing-receipt",
  "missing-review",
  "changed-description",
  "changed-lifecycle",
  "changed-amounts",
  "changed-rate",
  "duplicate-position",
  "extra-property",
  "trimmed-string",
  "tampered-authority",
  "missing-draft-proof",
])("rejects %s", async (kind) => {
  const s = await issue();
  const row = [...records.values()].find((r) => r.id === s.invoice.id)!;
  if (kind === "missing-receipt")
    records.delete(
      `${K.orgKey(orgId)}|${K.salesInvoiceIssueIdempotencySK(s.commandId)}`,
    );
  if (kind === "missing-review")
    records.delete(
      `${K.orgKey(orgId)}|${K.salesFiscalReviewRevisionSK(s.review.reviewReference)}`,
    );
  if (kind === "changed-lifecycle") row.updatedAt = "2026-11-03T00:00:00.000Z";
  if (kind === "changed-description")
    (row.lines as Array<Record<string, unknown>>)[0].description = "altered";
  if (kind === "changed-amounts") {
    (row.lines as Array<Record<string, unknown>>)[0].subtotalMinor = "999";
  }
  if (kind === "changed-rate")
    (row.lines as Array<Record<string, unknown>>)[0].taxRate = "18";
  if (kind === "duplicate-position")
    (row.lines as Array<Record<string, unknown>>)[1].position = 1;
  if (kind === "extra-property") row.future = "unsupported";
  if (kind === "trimmed-string")
    (row.lines as Array<Record<string, unknown>>)[0].description = " padded ";
  if (kind === "tampered-authority")
    row.issuanceAuthorityDigest = "0".repeat(64);
  if (kind === "missing-draft-proof") {
    const r = records.get(
      `${K.orgKey(orgId)}|${K.salesFiscalReviewRevisionSK(s.review.reviewReference)}`,
    )!;
    delete (r.review as Record<string, unknown>).draftBytes;
    r.configurationDigest = hash(canonical(r.review));
  }
  await expect(project(s)).rejects.toThrow();
});
test("AIB-bearing pinned rules remain ineligible", async () => {
  await expect(issue(["A", "B"], true)).rejects.toThrow();
});
test("no review or wrong tenant/receipt never manufactures a document", async () => {
  const d = await Invoices.create(orgId, "issuer", { currency: "XOF" });
  await expect(
    projectSalesInvoiceV1({
      orgId,
      invoiceId: d.id,
      issuanceCommandId: uuid(),
    }),
  ).rejects.toThrow();
  const s = await issue();
  await expect(
    projectSalesInvoiceV1({
      orgId: "other",
      invoiceId: s.invoice.id,
      issuanceCommandId: s.commandId,
    }),
  ).rejects.toThrow();
  await expect(
    projectSalesInvoiceV1({
      orgId,
      invoiceId: s.invoice.id,
      issuanceCommandId: uuid(),
    }),
  ).rejects.toThrow();
});
test("unauthorized review cannot create authentic eligible source", async () => {
  delete process.env.SALES_FISCAL_REVIEW_AUTHORITIES;
  await expect(issue()).rejects.toThrow();
  expect(
    [...records.values()].some(
      (r) => r.entityType === "SALES_INVOICE_ISSUE_IDEMPOTENCY",
    ),
  ).toBe(false);
});

test("frozen customer identifier remains UNCLASSIFIED without IFU verification claims", async () => {
  const s = await issue(["A", "B"], false, true);
  const result = await project(s);
  expect(result.document.buyer.party?.identifiers).toEqual([
    { scheme: "UNCLASSIFIED", value: "0012345678901" },
  ]);
  expect(result.document.buyer.party).not.toHaveProperty("email");
  expect(result.document.buyer.party?.address?.lines).toEqual([
    "Synthetic street",
  ]);
});
test("shared contract rejects economic and structural inconsistencies", async () => {
  const s = await issue();
  const { document } = await project(s);
  const bad = clean(document);
  bad.totals.totalMinor = "1";
  expect(FiscalizableDocumentV1Schema.safeParse(bad).success).toBe(false);
  const positions = clean(document);
  positions.lines[1].position = positions.lines[0].position;
  expect(FiscalizableDocumentV1Schema.safeParse(positions).success).toBe(false);
});

// Representative producer evidence uses actual services/repositories and the
// same bounded, condition-evaluating SDK transport as the small golden fixture.
async function draftFor(count: number, largeNumbers = false) {
  let d = await Invoices.create(orgId, "issuer", { currency: "XOF" });
  for (let i = 0; i < count; i++) {
    const item = await Catalog.create(orgId, "issuer", {
      itemType: "SERVICE", name: `Representative ${i}: café 😀 漢字 quoted line`,
      unit: "piece", referenceSellingPrice: { amount: largeNumbers
        ? "999999999999999999.999999" : ["1000.2", "2000.01", "500000.5"][i % 3], currency: "XOF" },
    });
    d = await Invoices.addLine(orgId, "issuer", d.id, {
      expectedVersion: d.version,
      catalogItemId: item.id,
      catalogItemVersion: item.version,
      quantity: largeNumbers
        ? "999999999999999999.999999"
        : ["2.5", "3.25", "0.000001"][i % 3],
    });
  }
  if (d.status !== "DRAFT") throw Error("Expected draft");
  return d;
}
function reviewRequest(d: SalesDraftInvoice, selectionBaseVersion = 0) {
  return {
    expectedVersion: d.version,
    selectionBaseVersion,
    rules,
    entries: d.lines.map((l) => ({
      sourceLineId: l.id,
      lineKind: "ITEM",
      taxId: "commercial-added-1",
      kind: "VAT",
      label: "Synthetic commercial tax",
      ratePercent: l.taxRate,
      effect: "ADDED_TO_NET",
      ruleId: `synthetic-${l.taxRate === "0" ? "A" : "B"}`,
      ruleVersion: "1",
      justification: "Synthetic producer evidence only",
    })),
  };
}
async function issueReviewed(d: SalesDraftInvoice, reviewReference: string) {
  const commandId = uuid();
  const request = {
    expectedVersion: d.version,
    clientRequestId: commandId,
    issueDate: "2026-10-01",
    treatmentReviewReference: reviewReference,
  };
  const invoice = await Invoices.issue(orgId, "issuer", d.id, request);
  return { invoice, commandId, review: { reviewReference }, request };
}
function revision(reference: string) {
  const r = records.get(
    `${K.orgKey(orgId)}|${K.salesFiscalReviewRevisionSK(reference)}`,
  );
  if (!r) throw Error("Missing actual review revision");
  return r;
}
const marshalledBytes = (v: object) =>
  Buffer.byteLength(JSON.stringify(marshall(v)), "utf8");
async function verifyIndependent(
  result: Awaited<ReturnType<typeof projectSalesInvoiceV1>>,
  invoice: SalesInvoice,
) {
  const byteNames = [
    "publicationBytes",
    "sourceBytes",
    "sourceProofBytes",
    "projectionBytes",
    "snapshotBytes",
    "canonicalDocument",
  ] as const;
  const raw = byteNames.map((n) => result.evidence[n]);
  const oracle: Array<{ bytes: string; digest: string }> = JSON.parse(
    execFileSync(
      "python3",
      [resolve("test/helpers/fiscal-canonical-oracle.py")],
      {
        input: JSON.stringify(raw.map((b) => JSON.parse(b))),
        encoding: "utf8",
        maxBuffer: 4 * 1024 * 1024,
      },
    ),
  );
  for (let i = 0; i < raw.length; i++) {
    expect(oracle[i].bytes).toBe(raw[i]);
    expect(oracle[i].digest).toBe(hash(raw[i]));
  }
  expect(result.document.sourceProof.digest).toBe(oracle[1].digest);
  expect(result.document.issuanceEvidence.digest).toBe(oracle[0].digest);
  expect(result.document.projectionEvidenceDigest).toBe(oracle[3].digest);
  expect(result.document.snapshotDigest).toBe(oracle[4].digest);
  const amounts: Array<{
    netMinor: string;
    taxMinor: string;
    totalMinor: string;
  }> = JSON.parse(
    execFileSync(
      "python3",
      [resolve("test/helpers/sales-commercial-oracle.py")],
      { input: JSON.stringify(invoice.lines), encoding: "utf8" },
    ),
  );
  result.document.lines.forEach((l, i) => {
    expect({
      netMinor: l.netMinor,
      taxMinor: l.taxes[0].amountMinor,
      totalMinor: l.totalMinor,
    }).toEqual(amounts[i]);
    expect(invoice.lines[i].subtotal).toBe(amounts[i].netMinor);
    expect(invoice.lines[i].taxAmount).toBe(amounts[i].taxMinor);
    expect(invoice.lines[i].total).toBe(amounts[i].totalMinor);
    expect(l.sourceCoordinates).toEqual([
      { sourceLineId: invoice.lines[i].id },
    ]);
  });
  expect(result.document.totals).toEqual(
    amounts.reduce(
      (s, a) => ({
        netMinor: String(BigInt(s.netMinor) + BigInt(a.netMinor)),
        taxMinor: String(BigInt(s.taxMinor) + BigInt(a.taxMinor)),
        totalMinor: String(BigInt(s.totalMinor) + BigInt(a.totalMinor)),
      }),
      { netMinor: "0", taxMinor: "0", totalMinor: "0" },
    ),
  );
  const evidence = JSON.parse(result.evidence.projectionBytes).payload;
  expect(evidence.included.map((v: { lineId: string }) => v.lineId)).toEqual(
    invoice.lines.map((l) => l.id).sort(),
  );
  expect(evidence.excluded).toEqual([]);
  for (const included of evidence.included) {
    const line = result.document.lines.find(
      (l) => l.lineId === included.lineId,
    )!;
    expect(included.coordinates).toEqual([
      [line.lineId, false, "", false, "", false, 0, false, 0],
    ]);
    expect(included.allocatedQuantity).toBe(line.quantity);
    expect(included.allocatedTotalMinor).toBe(line.totalMinor);
  }
}

test("30-line review at exactly 128 KiB projects with exact money/bytes and +1 byte rejects atomically", async () => {
  const d = await draftFor(30);
  const baseline = await SalesTreatmentService.review(
    orgId,
    "reviewer",
    d.id,
    reviewRequest(d),
  );
  const baselineBytes = marshalledBytes(revision(baseline.reviewReference));
  const padded = reviewRequest(d, 1);
  let remaining = 131072 - baselineBytes;
  expect(remaining).toBeGreaterThan(0);
  for (const e of padded.entries) {
    const add = Math.min(remaining, 2000 - e.justification.length);
    e.justification += "x".repeat(add);
    remaining -= add;
  }
  expect(remaining).toBe(0);
  const accepted = await SalesTreatmentService.review(
    orgId,
    "reviewer",
    d.id,
    padded,
  );
  expect(marshalledBytes(revision(accepted.reviewReference))).toBe(131072);
  const overflow = clean(padded);
  overflow.selectionBaseVersion = 2;
  overflow.entries.find((e) => e.justification.length < 2000)!.justification +=
    "x";
  const before = canonical([...records.entries()]),
    calls = transactions.length;
  await expect(
    SalesTreatmentService.review(orgId, "reviewer", d.id, overflow),
  ).rejects.toThrow("AUTHORITY_ITEM_TOO_LARGE");
  expect(canonical([...records.entries()])).toBe(before);
  expect(transactions.length).toBe(calls);
  const source = await issueReviewed(d, accepted.reviewReference);
  const gets = sdk.commandCalls(GetItemCommand).length;
  const result = await project(source);
  const reads = sdk.commandCalls(GetItemCommand).slice(gets);
  expect(reads).toHaveLength(3);
  expect(reads.every((c) => c.args[0].input.ConsistentRead)).toBe(true);
  expect(sdk.commandCalls(ScanCommand)).toHaveLength(0);
  expect(sdk.commandCalls(QueryCommand)).toHaveLength(0);
  await verifyIndependent(result, source.invoice);
  const writes = transactions.length;
  expect(await Invoices.issue(orgId, "issuer", d.id, source.request)).toEqual(
    source.invoice,
  );
  expect(await project(source)).toEqual(result);
  expect(transactions.length).toBe(writes);
  const tx = transactions.find((t) => t.TransactItems?.length === 7)!;
  expect(tx.TransactItems).toHaveLength(7);
  expect(Buffer.byteLength(JSON.stringify(tx))).toBeLessThan(4 * 1024 * 1024);
  expect(
    marshalledBytes(
      records.get(`${K.orgKey(orgId)}|${K.salesInvoiceSK(d.id)}`)!,
    ),
  ).toBeLessThanOrEqual(358400);
  process.env.SALES_FISCAL_V1_DURABLE_MODE = "synthetic-dev-only";
  const durable = await SalesV1DurablePreparation.create(await durableInput(source));
  const fiscalItem = records.get(`${K.orgKey(orgId)}|${K.fiscalCertificationSK("TEST", "INVOICE", d.id)}`)!;
  expect(durable.preparationSnapshot.source.totals).toEqual(result.document.totals);
  expect(marshalledBytes(fiscalItem)).toBeLessThanOrEqual(350 * 1024);
  const metrics = {
    lines: 30,
    reviewBytes: 131072,
    invoiceBytes: marshalledBytes(
      records.get(`${K.orgKey(orgId)}|${K.salesInvoiceSK(d.id)}`)!,
    ),
    receiptBytes: marshalledBytes(
      records.get(
        `${K.orgKey(orgId)}|${K.salesInvoiceIssueIdempotencySK(source.commandId)}`,
      )!,
    ),
    envelopeBytes: Buffer.byteLength(result.evidence.canonicalDocument),
    sourceBytes: Buffer.byteLength(result.evidence.sourceBytes),
    projectionBytes: Buffer.byteLength(result.evidence.projectionBytes),
    fiscalItemBytes: marshalledBytes(fiscalItem),
    transactionOperations: 7,
    transactionJsonBytes: Buffer.byteLength(JSON.stringify(tx)),
    projectionStrongReads: reads.length,
    totals: result.document.totals,
  };
  console.log("SALES_V1_NEAR_LIMIT_EVIDENCE", metrics);
}, 15000);

test("100-line commercial boundary remains valid when bounded fiscal review is oversized", async () => {
  const d = await draftFor(100);
  const before = canonical([...records.entries()]);
  await expect(
    SalesTreatmentService.review(orgId, "reviewer", d.id, reviewRequest(d)),
  ).rejects.toThrow("AUTHORITY_ITEM_TOO_LARGE");
  expect(canonical([...records.entries()])).toBe(before);
  await expect(
    Invoices.addLine(orgId, "issuer", d.id, {
      expectedVersion: d.version,
      catalogItemId: d.lines[0].catalogItemId!,
      catalogItemVersion: d.lines[0].catalogItemVersion!,
      quantity: "1",
    }),
  ).rejects.toThrow("MAX_INVOICE_LINES_EXCEEDED");
  const commandId = uuid();
  const invoice = await Invoices.issue(orgId, "issuer", d.id, {
    expectedVersion: d.version,
    clientRequestId: commandId,
    issueDate: "2026-10-01",
  });
  expect(invoice.lines).toHaveLength(100);
  expect(invoice).not.toHaveProperty("lineTreatmentSnapshot");
  await expect(
    projectSalesInvoiceV1({
      orgId,
      invoiceId: d.id,
      issuanceCommandId: commandId,
    }),
  ).rejects.toThrow();
}, 15000);

test("maximum source decimal precision keeps values above safe Number range exact", async () => {
  const d = await draftFor(2, true);
  const r = await SalesTreatmentService.review(
    orgId,
    "reviewer",
    d.id,
    reviewRequest(d),
  );
  const source = await issueReviewed(d, r.reviewReference);
  const result = await project(source);
  expect(BigInt(result.document.totals.totalMinor)).toBeGreaterThan(
    BigInt(Number.MAX_SAFE_INTEGER),
  );
  await verifyIndependent(result, source.invoice);
});

test.each(["reviewer-revocation", "review-disable", "draft-race"])(
  "issuance transaction fences %s without partial commercial effects",
  async (kind) => {
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    const d = await draftFor(2);
    const r = await SalesTreatmentService.review(
      orgId,
      "reviewer",
      d.id,
      reviewRequest(d),
    );
    beforeTransaction = (input) => {
      if (input.TransactItems?.length !== 7) return;
      beforeTransaction = undefined;
      if (kind === "reviewer-revocation")
        records.get(
          `${K.orgKey(orgId)}|${K.orgUserAccessSK("reviewer")}`,
        )!.status = "REVOKED";
      if (kind === "review-disable")
        records.get(
          `${K.orgKey(orgId)}|${K.salesFiscalReviewCurrentSK(d.id)}`,
        )!.status = "DISABLED";
      if (kind === "draft-race")
        records.get(`${K.orgKey(orgId)}|${K.salesInvoiceSK(d.id)}`)!.version =
          d.version + 1;
    };
    await expect(issueReviewed(d, r.reviewReference)).rejects.toThrow();
    expect((await SalesInvoiceRepository.get(orgId, d.id))!.status).toBe(
      "DRAFT",
    );
    expect(
      [...records.values()].some(
        (v) => v.entityType === "SALES_INVOICE_ISSUE_IDEMPOTENCY",
      ),
    ).toBe(false);
    expect(
      [...records.values()].some(
        (v) => v.entityType === "SALES_INVOICE_SEQUENCE",
      ),
    ).toBe(false);
  },
);

test("lost issuance response resolves original receipt; replay and changed intent cannot mint another invoice", async () => {
  const d = await draftFor(2);
  const r = await SalesTreatmentService.review(
    orgId,
    "reviewer",
    d.id,
    reviewRequest(d),
  );
  let injected = false;
  afterTransaction = (input) => {
    if (input.TransactItems?.length === 7) {
      afterTransaction = undefined;
      injected = true;
      throw new Error("Injected response lost after atomic commit");
    }
  };
  const source = await issueReviewed(d, r.reviewReference);
  expect(injected).toBe(true);
  const first = await project(source),
    writes = transactions.length;
  process.env.SALES_FISCAL_REVIEW_AUTHORITIES = "[]";
  records.get(`${K.orgKey(orgId)}|${K.orgUserAccessSK("reviewer")}`)!.status =
    "REVOKED";
  expect(await Invoices.issue(orgId, "issuer", d.id, source.request)).toEqual(
    source.invoice,
  );
  expect(await project(source)).toEqual(first);
  await expect(Invoices.issue(orgId, "issuer", d.id, {
    ...source.request, issueDate: "2026-10-02",
  })).resolves.toEqual(source.invoice);
  await expect(
    Invoices.issue(orgId, "issuer", d.id, {
      ...source.request,
      treatmentReviewReference: uuid(),
    }),
  ).rejects.toThrow("SALES_INVOICE_IDEMPOTENCY_KEY_REUSED");
  expect(transactions.length).toBe(writes);
  expect(
    [...records.values()].filter(
      (v) => v.entityType === "SALES_INVOICE_ISSUE_IDEMPOTENCY",
    ),
  ).toHaveLength(1);
});

test("competing issuance intents for one draft produce one committed invoice", async () => {
  const d = await draftFor(2);
  const r = await SalesTreatmentService.review(
    orgId,
    "reviewer",
    d.id,
    reviewRequest(d),
  );
  const results = await Promise.allSettled([
    issueReviewed(d, r.reviewReference),
    issueReviewed(d, r.reviewReference),
  ]);
  expect(results.filter((v) => v.status === "fulfilled")).toHaveLength(1);
  expect(results.filter((v) => v.status === "rejected")).toHaveLength(1);
  expect(
    [...records.values()].filter(
      (v) => v.entityType === "SALES_INVOICE_ISSUE_IDEMPOTENCY",
    ),
  ).toHaveLength(1);
  const winner = results.find(
    (
      v,
    ): v is PromiseFulfilledResult<Awaited<ReturnType<typeof issueReviewed>>> =>
      v.status === "fulfilled",
  )!;
  await expect(project(winner.value)).resolves.toHaveProperty("document");
});

test("foreign tenant grant, review and receipt cannot authorize or resolve a source", async () => {
  const d = await draftFor(2);
  const assignments = JSON.parse(process.env.SALES_FISCAL_REVIEW_AUTHORITIES!);
  assignments[0].orgId = "foreign";
  const configured = process.env.SALES_FISCAL_REVIEW_AUTHORITIES!;
  process.env.SALES_FISCAL_REVIEW_AUTHORITIES = JSON.stringify(assignments);
  await expect(
    SalesTreatmentService.review(orgId, "reviewer", d.id, reviewRequest(d)),
  ).rejects.toThrow();
  process.env.SALES_FISCAL_REVIEW_AUTHORITIES = configured;
  const r = await SalesTreatmentService.review(
    orgId,
    "reviewer",
    d.id,
    reviewRequest(d),
  );
  const source = await issueReviewed(d, r.reviewReference);
  const receipt = records.get(
    `${K.orgKey(orgId)}|${K.salesInvoiceIssueIdempotencySK(source.commandId)}`,
  )!;
  receipt.orgId = "foreign";
  await expect(project(source)).rejects.toThrow();
  receipt.orgId = orgId;
  const immutable = revision(r.reviewReference);
  immutable.orgId = "foreign";
  await expect(project(source)).rejects.toThrow();
});

test.each(["AIB-5", "group-C", "specific-tax", "unknown-scope"])(
  "unsupported pinned declaration stays blocked: %s",
  async (kind) => {
    const d = await draftFor(2),
      request = reviewRequest(d);
    const altered = request.rules.map((r) => {
      const value = JSON.parse(r.bytes);
      if (kind === "AIB-5") value.aib = "B";
      if (kind === "group-C") value.taxGroup = "C";
      if (kind === "specific-tax") value.taxSpecificMinor = "10";
      if (kind === "unknown-scope") delete value.taxGroup;
      const bytes = canonical(value);
      return { ...r, bytes, digest: hash(bytes) };
    });
    const assignments = JSON.parse(
      process.env.SALES_FISCAL_REVIEW_AUTHORITIES!,
    );
    assignments[0].rules = altered.map((r) => ({
      id: r.reference,
      version: r.version,
      digest: r.digest,
    }));
    process.env.SALES_FISCAL_REVIEW_AUTHORITIES = JSON.stringify(assignments);
    const r = await SalesTreatmentService.review(orgId, "reviewer", d.id, {
      ...request,
      rules: altered,
    });
    const source = await issueReviewed(d, r.reviewReference);
    await expect(project(source)).rejects.toThrow();
  },
);

test.each(["member-role", "revoked", "cabinet", "wrong-workspace"])(
  "canonical membership denies review: %s",
  async (kind) => {
    const d = await draftFor(2);
    const member = records.get(
      `${K.orgKey(orgId)}|${K.orgUserAccessSK("reviewer")}`,
    )!;
    if (kind === "member-role") member.role = "MEMBER";
    if (kind === "revoked") member.status = "REVOKED";
    if (kind === "cabinet") member.accessSource = "CABINET";
    if (kind === "wrong-workspace") member.workspaceType = "ACCOUNTING_FIRM";
    const before = canonical([...records.entries()]);
    await expect(
      SalesTreatmentService.review(orgId, "reviewer", d.id, reviewRequest(d)),
    ).rejects.toThrow();
    expect(canonical([...records.entries()])).toBe(before);
  },
);

test("self-issuance and a different invoice's review cannot authorize publication", async () => {
  const a = await draftFor(2),
    b = await draftFor(2);
  const ar = await SalesTreatmentService.review(
    orgId,
    "reviewer",
    a.id,
    reviewRequest(a),
  );
  const br = await SalesTreatmentService.review(
    orgId,
    "reviewer",
    b.id,
    reviewRequest(b),
  );
  await expect(
    Invoices.issue(orgId, "reviewer", a.id, {
      expectedVersion: a.version,
      clientRequestId: uuid(),
      issueDate: "2026-10-01",
      treatmentReviewReference: ar.reviewReference,
    }),
  ).rejects.toThrow("SALES_TREATMENT_SELF_ISSUANCE_DENIED");
  await expect(issueReviewed(a, br.reviewReference)).rejects.toThrow(
    "SALES_TREATMENT_SELECTION_CONFLICT",
  );
  expect(
    [...records.values()].filter(
      (v) => v.entityType === "SALES_INVOICE_ISSUE_IDEMPOTENCY",
    ),
  ).toHaveLength(0);
});

test("malformed Unicode and duplicate-key rule artifacts cannot be normalized into trusted evidence", async () => {
  const source = await issue();
  const item = records.get(
    `${K.orgKey(orgId)}|${K.salesInvoiceSK(source.invoice.id)}`,
  )!;
  (item.lines as Array<Record<string, unknown>>)[0].description = "bad\ud800";
  await expect(project(source)).rejects.toThrow();
  const d = await draftFor(2),
    request = reviewRequest(d);
  const altered = request.rules.map((r) =>
    r.reference === "synthetic-A"
      ? {
          ...r,
          bytes: '{"taxGroup":"B","taxGroup":"A"}',
          digest: hash('{"taxGroup":"B","taxGroup":"A"}'),
        }
      : r,
  );
  const assignments = JSON.parse(process.env.SALES_FISCAL_REVIEW_AUTHORITIES!);
  assignments[0].rules = altered.map((r) => ({
    id: r.reference,
    version: r.version,
    digest: r.digest,
  }));
  process.env.SALES_FISCAL_REVIEW_AUTHORITIES = JSON.stringify(assignments);
  await expect(
    SalesTreatmentService.review(orgId, "reviewer", d.id, {
      ...request,
      rules: altered,
    }),
  ).rejects.toThrow("AUTHORITY_ARTIFACT_INVALID");
});
