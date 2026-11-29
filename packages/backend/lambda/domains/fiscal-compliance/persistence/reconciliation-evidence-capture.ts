import { createHash } from "node:crypto";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { z } from "zod";
import type { BeninInvoiceMismatchEvidence } from "../providers/benin-emecef/benin-emecef-test-adapter";

const observation = z.object({ present: z.boolean(), type: z.enum(["missing", "null", "number"]),
  value: z.number().finite().nullable().optional() }).strict().superRefine((v, ctx) => {
    if ((v.type === "missing" && (v.present || Object.hasOwn(v, "value"))) ||
      (v.type === "null" && (!v.present || v.value !== null)) ||
      (v.type === "number" && (!v.present || typeof v.value !== "number")))
      ctx.addIssue({ code: "custom", message: "Invalid field observation" });
  });
const artifactSchema = z.object({ schemaVersion: z.literal(1), fields: z.array(z.object({
  path: z.string().regex(/^items\[(0|[1-9]\d*)\]\.(taxSpecific|price|quantity)$/),
  itemIndex: z.number().int().nonnegative().max(20000),
  quantity: z.number().finite().positive(),
  itemCode: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/).optional(),
  expected: observation, actual: observation,
}).strict()).min(1).max(20) }).strict().superRefine((v, ctx) => {
  for (const field of v.fields)
    if (!field.path.startsWith(`items[${field.itemIndex}].`))
      ctx.addIssue({ code: "custom", message: "Item index mismatch" });
});

/** Separate sanitized artifact. The bucket enforces private access, encryption and 7-day prefix expiration. */
export class ReconciliationEvidenceCapture {
  constructor(private readonly bucket: string, private readonly client = new S3Client({ maxAttempts: 1 })) {}

  async save(binding: { orgId: string; invoiceId: string; uid: string }, evidence: BeninInvoiceMismatchEvidence) {
    if (!this.bucket || !/^[A-Za-z0-9_-]{1,200}$/.test(binding.orgId) ||
      !z.string().uuid().safeParse(binding.invoiceId).success || !z.string().uuid().safeParse(binding.uid).success)
      throw new Error("FISCAL_RECONCILIATION_CAPTURE_INVALID");
    const parsed = artifactSchema.safeParse(evidence);
    if (!parsed.success || Buffer.byteLength(JSON.stringify(parsed.data), "utf8") > 4096)
      throw new Error("FISCAL_RECONCILIATION_CAPTURE_INVALID");
    const reference = createHash("sha256").update(JSON.stringify([
      "RECONCILIATION_EVIDENCE_V1", binding.orgId, binding.invoiceId, binding.uid,
    ])).digest("hex");
    const body = JSON.stringify({ kind: "BENIN_TEST_INVOICE_MISMATCH", schemaVersion: 1,
      capturedAt: new Date().toISOString(), evidence: parsed.data });
    if (Buffer.byteLength(body, "utf8") > 4608) throw new Error("FISCAL_RECONCILIATION_CAPTURE_INVALID");
    try {
      await this.client.send(new PutObjectCommand({ Bucket: this.bucket,
        Key: `reconciliation/v1/${reference}`, Body: body, ContentType: "application/json",
        ServerSideEncryption: "AES256", IfNoneMatch: "*" }));
    } catch { throw new Error("FISCAL_RECONCILIATION_CAPTURE_FAILED"); }
    return reference;
  }
}
