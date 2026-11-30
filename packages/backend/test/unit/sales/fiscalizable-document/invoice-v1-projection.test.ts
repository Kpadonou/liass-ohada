import { projectSalesInvoiceV1 } from "@/lambda/domains/sales/references/sales-invoice-v1-projection";
import { SalesTreatmentService } from "@/lambda/domains/sales/authority/sales-treatment-service";
import { SalesInvoiceService as Invoices } from "@/lambda/domains/sales/invoices/sales-invoice-service";
import { SalesInvoiceRepository } from "@/lambda/domains/sales/invoices/sales-invoice-repository";
import { OrganizationLegalIdentityService as Legal } from "@/lambda/shared/services/organization-legal-identity-service";
import { SalesTimezoneService as Timezone } from "@/lambda/domains/sales/authority/sales-timezone-service";
import * as legalReviewer from "@/lambda/shared/authorization/legal-review";
import { FiscalizableDocumentV1Schema } from "@liass-ohada/shared/fiscal-compliance";
import { canonical, clean, hash } from "@/lambda/shared/authority/integrity";
import { KeyFactory as K } from "@/lambda/shared/key-builder";
import {
  GetItemCommand,
  TransactWriteItemsCommand,
  type TransactWriteItemsCommandInput,
} from "@aws-sdk/client-dynamodb";
import { marshall, unmarshall } from "@aws-sdk/util-dynamodb";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { SalesCustomerService as Customers } from "@/lambda/domains/sales/customers/sales-customer-service";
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
async function setup() {
  installStore();
  // SDK transport only; evaluate all observed conditions before applying any put.
  sdk
    .on(TransactWriteItemsCommand)
    .callsFake((input: TransactWriteItemsCommandInput) => {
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
  await Timezone.createRevision(orgId, "reviewer", timezone());
  await Timezone.activate(orgId, "reviewer", id, 0);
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
) {
  const customer = identified
    ? await Customers.create(orgId, "issuer", {
        customerType: "BUSINESS",
        name: "Synthetic buyer",
        taxIdentifier: "DECLARED-NOT-VERIFIED",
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
  for (const [i, g] of groups.entries())
    d = await Invoices.addLine(orgId, "issuer", d.id, {
      expectedVersion: d.version,
      description: `Synthetic café 😀 漢字 ${g}\nline`,
      quantity: i === 0 ? "2.500000" : "3.250000",
      unitPrice: i === 0 ? "1000.000000" : "2000",
      taxRate: g === "A" ? "0.0000" : "18.0000",
    });
  const actualRules = withAib ? [rule("A", "A"), rule("B", "A")] : rules;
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
    treatmentReviewReference: review.reviewReference,
  });
  return { invoice, commandId, review };
}
const project = (source: Awaited<ReturnType<typeof issue>>) =>
  projectSalesInvoiceV1({
    orgId,
    invoiceId: source.invoice.id,
    issuanceCommandId: source.commandId,
  });
beforeEach(setup);
afterEach(() => {
  delete process.env.SALES_FISCAL_REVIEW_AUTHORITIES;
  jest.useRealTimers();
  jest.restoreAllMocks();
  sdk.reset();
});
afterAll(() => sdk.restore());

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
    expect(result.document.issueDate).toBe("2026-10-01");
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
  const s = await issue(["A", "B"], true);
  await expect(project(s)).rejects.toThrow();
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
    { scheme: "UNCLASSIFIED", value: "DECLARED-NOT-VERIFIED" },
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
