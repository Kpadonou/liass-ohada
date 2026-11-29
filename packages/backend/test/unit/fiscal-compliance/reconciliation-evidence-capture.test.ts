import { ReconciliationEvidenceCapture } from "@/lambda/domains/fiscal-compliance/persistence/reconciliation-evidence-capture";
import type { BeninInvoiceMismatchEvidence } from "@/lambda/domains/fiscal-compliance/providers/benin-emecef/benin-emecef-test-adapter";

const binding = { orgId: "org-test", invoiceId: "0857cb1a-b121-4f85-887c-fdab4d5b6556",
  uid: "26033546-f4ab-4b37-a594-57c765ab66bc" };
const evidence: BeninInvoiceMismatchEvidence = { schemaVersion: 1, fields: [{
  path: "items[0].taxSpecific", itemIndex: 0, quantity: 2, itemCode: "line-1",
  expected: { present: true, type: "number", value: 2000 },
  actual: { present: false, type: "missing" },
}] };

test("stores only sanitized versioned evidence under restricted object settings", async () => {
  const send = jest.fn(async (command) => command.input);
  const capture = new ReconciliationEvidenceCapture("private-bucket", { send } as never);
  const reference = await capture.save(binding, evidence);
  expect(reference).toMatch(/^[a-f0-9]{64}$/);
  const input = send.mock.calls[0][0].input;
  expect(input).toMatchObject({ Bucket: "private-bucket", Key: `reconciliation/v1/${reference}`,
    ServerSideEncryption: "AES256", IfNoneMatch: "*" });
  const body = JSON.parse(input.Body);
  expect(body).toMatchObject({ kind: "BENIN_TEST_INVOICE_MISMATCH", schemaVersion: 1, evidence });
  expect(input.Body).not.toContain("credential");
  expect(input.Body).not.toContain(binding.uid);
});

test("rejects sensitive paths, inconsistent observations and oversized evidence before storage", async () => {
  const send = jest.fn();
  const capture = new ReconciliationEvidenceCapture("private-bucket", { send } as never);
  for (const unsafe of [
    { ...evidence, fields: [{ ...evidence.fields[0], path: "client.name" }] },
    { ...evidence, fields: [{ ...evidence.fields[0], actual: { present: false, type: "missing", value: null } }] },
    { ...evidence, fields: Array(20).fill({ ...evidence.fields[0], itemCode: "x".repeat(80) }) },
  ]) await expect(capture.save(binding, unsafe as BeninInvoiceMismatchEvidence))
    .rejects.toThrow("FISCAL_RECONCILIATION_CAPTURE_INVALID");
  expect(send).not.toHaveBeenCalled();
});

test("storage failure returns a bounded error without provider or artifact contents", async () => {
  const capture = new ReconciliationEvidenceCapture("private-bucket", {
    send: jest.fn(async () => { throw new Error("secret storage detail"); }),
  } as never);
  await expect(capture.save(binding, evidence)).rejects.toThrow("FISCAL_RECONCILIATION_CAPTURE_FAILED");
});
