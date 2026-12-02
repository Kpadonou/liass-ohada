import { randomUUID } from "node:crypto";
import { z } from "zod";
import { BeninPreparationInputSchema } from "@liass-ohada/shared/fiscal-compliance";
import { canonical, hash } from "@/lambda/shared/authority/integrity";
import { AppError } from "@/lambda/shared/app-error";
import { TenantAccessService } from "@/lambda/shared/services/tenant-access-service";
import { SalesV1LocalPreparation } from "./sales-v1-local-preparation";
import { SalesV1CertificationInternalSchema, SalesV1PreparationSnapshotSchema } from "./sales-v1-persistence-model";
import { FiscalRepository, FiscalWriteConflict } from "./fiscal-repository";

const Request = z.object({ orgId: z.string().min(1).max(200), userId: z.string().min(1).max(200),
  invoiceId: z.string().min(1).max(200), issuanceCommandId: z.string().uuid(),
  clientRequestId: z.string().uuid(), environment: z.literal("TEST"),
  preparation: BeninPreparationInputSchema }).strict();

/** Internal-only synthetic DEV writer. No handler, route, provider action or PROD enablement. */
export class SalesV1DurablePreparation {
  static async get(input: { orgId: string; userId: string; invoiceId: string; environment: "TEST" }) {
    if (process.env.SALES_FISCAL_V1_DURABLE_MODE !== "synthetic-dev-only")
      throw new AppError(403, "FISCAL_PREPARATION_NOT_EDITABLE");
    const request = Request.pick({ orgId: true, userId: true, invoiceId: true, environment: true }).parse(input);
    await TenantAccessService.directOwnerAuthority(request.orgId, request.userId);
    const value = await FiscalRepository.getSalesV1Certification(request.orgId, request.invoiceId);
    if (!value) throw new AppError(404, "FISCAL_CERTIFICATION_NOT_FOUND");
    return value;
  }
  static async create(input: z.input<typeof Request>) {
    if (process.env.SALES_FISCAL_V1_DURABLE_MODE !== "synthetic-dev-only" &&
      !(process.env.STAGE === "dev" && process.env.SALES_FISCAL_V1_DURABLE_MODE === "dev-preparation-only"))
      throw new AppError(403, "FISCAL_PREPARATION_NOT_EDITABLE");
    const request = Request.parse(input);
    const authorityCheck = await TenantAccessService.directOwnerAuthority(request.orgId, request.userId);
    const intentHash = hash(canonical({ kind: "SALES_V1_CREATE", orgId: request.orgId,
      invoiceId: request.invoiceId, issuanceCommandId: request.issuanceCommandId,
      environment: request.environment, preparation: request.preparation }));
    const replay = async () => {
      const command = await FiscalRepository.getCommand(request.orgId, request.clientRequestId);
      if (!command) return undefined;
      if (command.intentHash !== intentHash || command.environment !== "TEST" ||
        command.sourceDocumentType !== "INVOICE" || command.sourceDocumentId !== request.invoiceId)
        throw new AppError(409, "FISCAL_COMMAND_INTENT_CONFLICT");
      return FiscalRepository.getSalesV1Revision(request.orgId, request.invoiceId, command.version);
    };
    const previous = await replay();
    if (previous) return previous;
    const local = await SalesV1LocalPreparation.prepare({ orgId: request.orgId, invoiceId: request.invoiceId,
      issuanceCommandId: request.issuanceCommandId, environment: request.environment, preparation: request.preparation });
    const preparedAt = new Date().toISOString();
    const snapshot = SalesV1PreparationSnapshotSchema.parse({ schemaVersion: 2,
      integrationVersion: "LIASS-SALES-FISCAL-V1-1", environment: "TEST", source: local.document,
      evidence: local.evidence, fiscal: local.fiscal, readiness: local.readiness,
      expected: local.expected,
      preparationDigest: hash(canonical({ sourceDigest: local.document.snapshotDigest,
        classifications: local.evidence.classifications, fiscal: local.fiscal, expected: local.expected })),
      preparedAt });
    const data = SalesV1CertificationInternalSchema.parse({ preparationFormat: "SALES_V1",
      id: randomUUID(), country: "BJ", provider: "BENIN_E_MECEF", environment: "TEST",
      sourceDocumentType: "INVOICE", sourceDocumentId: request.invoiceId,
      sourceVersion: Number(local.document.sourceRevision), sourceDigest: local.document.snapshotDigest,
      status: "PREPARED", totalsComparison: "NOT_RUN", preparationSnapshot: snapshot,
      version: 1, createdAt: preparedAt, updatedAt: preparedAt });
    try {
      await FiscalRepository.saveSalesV1Preparation(request.orgId, data, request.clientRequestId,
        intentHash, request.userId, authorityCheck);
    } catch (error) {
      const committed = await replay();
      if (committed) return committed;
      if (!(error instanceof FiscalWriteConflict)) throw error;
      throw new AppError(409, "FISCAL_CERTIFICATION_ALREADY_EXISTS");
    }
    return data;
  }
}
