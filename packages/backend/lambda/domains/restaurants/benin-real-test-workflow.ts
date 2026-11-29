import { hash, canonical, clean } from "@/lambda/shared/authority/integrity";
import { z } from "zod";
import {
  BeninEMecefTestAdapter,
  BeninEMecefConnectorError,
  BeninInvoiceAttempt,
} from "../fiscal-compliance/providers/benin-emecef/benin-emecef-test-adapter";
import {
  InvoiceRequestDataDtoSchema,
  canonicalBeninRequest,
} from "../fiscal-compliance/providers/benin-emecef/invoice-dtos";
import { FiscalAttemptStore } from "../fiscal-compliance/persistence/fiscal-attempt-store";
import { ConfirmationCapture } from "../fiscal-compliance/persistence/confirmation-capture";
import { ReconciliationEvidenceCapture } from "../fiscal-compliance/persistence/reconciliation-evidence-capture";
import {
  nodeFetchFiscalHttpTransport,
  FiscalHttpTransport,
} from "../fiscal-compliance/providers/http-transport";
import {
  MockFiscalProvider,
  SyntheticFiscalOrchestrator,
  VerifiedFiscalPreparation,
} from "../fiscal-compliance/core/synthetic-fiscal-orchestrator";
import { FiscalAttemptState } from "../fiscal-compliance/core/fiscal-attempt-state";
import { realFiscalTestEnabled } from "../fiscal-compliance/core/test-execution";
import { restaurantBeninPreparation } from "./benin-fiscal-request-mapper";
import { FiscalIssuanceBindingSchema } from "@liass-ohada/shared/shared";
import { reconcileFiscalCalculations } from "../fiscal-compliance/core/fiscal-calculation-reconciliation";
const integer = z.number().int().safe().nonnegative();
export const realTestConfigurationSchema = z
  .object({
    orgId: z.string().min(1),
    fiscalBinding: FiscalIssuanceBindingSchema.optional(),
    operatorUserId: z.string().min(1),
    outletId: z.string().uuid(),
    sessionId: z.string().uuid(),
    invoiceId: z.string().uuid(),
    creditNoteId: z.string().uuid().optional(),
    token: z
      .string()
      .min(1)
      .refine((v) => Boolean(v.trim()) && !/[\r\n]/.test(v)),
    ifu: z.string().min(1),
    nim: z.string().min(1),
    sourceDigest: z.string().regex(/^[a-f0-9]{64}$/),
    classifications: z.unknown(),
    mapping: z.unknown(),
    expectedFiscalTotals: z
      .object({
        ta: integer,
        tb: integer,
        tc: integer,
        td: integer,
        taa: integer,
        tab: integer,
        tac: integer,
        tad: integer,
        tae: integer,
        taf: integer,
        hab: integer,
        had: integer,
        vab: integer,
        vad: integer,
        aib: integer,
        ts: integer,
        total: integer,
      })
      .strict(),
  })
  .strict();
export type RealTestConfiguration = z.infer<typeof realTestConfigurationSchema>;
/** Real TEST provider uses the same durable orchestrator, with a separate evidence origin. */
export function restaurantBeninRealTestWorkflow(
  config: RealTestConfiguration,
  authorize: ConstructorParameters<typeof SyntheticFiscalOrchestrator>[2],
  capture = new ConfirmationCapture(process.env.FISCAL_DIAGNOSTIC_BUCKET ?? ""),
  transport: FiscalHttpTransport = nodeFetchFiscalHttpTransport,
  evidenceCapture = new ReconciliationEvidenceCapture(process.env.FISCAL_DIAGNOSTIC_BUCKET ?? ""),
) {
  if (!realFiscalTestEnabled()) throw new Error("FISCAL_EXECUTION_DISABLED");
  let active: FiscalAttemptState | undefined;
  const provider: MockFiscalProvider = {
    kind: "BENIN_EMECEF_TEST",
    async createInvoice(prepared: VerifiedFiscalPreparation) {
      const payload = z
        .object({
          invoice: InvoiceRequestDataDtoSchema,
          expected: z
            .object({ total: integer, itemTotals: z.array(integer) })
            .strict(),
        })
        .strict()
        .parse(prepared.payload);
      if (
        hash(canonicalBeninRequest(clean(payload))) !==
          prepared.requestDigest ||
        prepared.sourceDigest !== config.sourceDigest ||
        payload.invoice.ifu !== config.ifu ||
        prepared.total !== config.expectedFiscalTotals.total ||
        !prepared.fiscalGroupTotals ||
        config.expectedFiscalTotals.ta !== 0 ||
        config.expectedFiscalTotals.tb !== 18 ||
        config.expectedFiscalTotals.tc !== 0 ||
        config.expectedFiscalTotals.td !== 18 ||
        config.expectedFiscalTotals.taa !==
          (prepared.fiscalGroupTotals.A?.gross ?? 0) ||
        config.expectedFiscalTotals.tab !==
          (prepared.fiscalGroupTotals.B?.gross ?? 0) ||
        config.expectedFiscalTotals.tac !==
          (prepared.fiscalGroupTotals.C?.gross ?? 0) ||
        config.expectedFiscalTotals.tad !==
          (prepared.fiscalGroupTotals.D?.gross ?? 0) ||
        config.expectedFiscalTotals.tae !==
          (prepared.fiscalGroupTotals.E?.gross ?? 0) ||
        config.expectedFiscalTotals.taf !== 0 ||
        config.expectedFiscalTotals.hab !==
          (prepared.fiscalGroupTotals.B?.net ?? 0) ||
        config.expectedFiscalTotals.had !==
          (prepared.fiscalGroupTotals.D?.net ?? 0) ||
        config.expectedFiscalTotals.vab !==
          (prepared.fiscalGroupTotals.B?.tax ?? 0) ||
        config.expectedFiscalTotals.vad !==
          (prepared.fiscalGroupTotals.D?.tax ?? 0) ||
        config.expectedFiscalTotals.aib !== prepared.fiscalAdditionalTotals?.aib ||
        config.expectedFiscalTotals.ts !== prepared.fiscalAdditionalTotals?.ts
      )
        throw new Error("FISCAL_CONFIGURATION_MISMATCH");
      await verifyContext();
      const created = await adapter.createInvoice(
        input,
        new BeninInvoiceAttempt(),
        payload.invoice,
        payload.expected,
      );
      const calculationReconciliation = reconcileFiscalCalculations(config.expectedFiscalTotals, created);
      // Keep UID when a detailed fiscal total differs. This does not permit confirmation.
      return {
        ...created,
        providerContextDigest: hash(
          canonical(["TEST", config.ifu, config.nim]),
        ),
        fiscalTotalsDigest: hash(canonical(config.expectedFiscalTotals)),
        calculationReconciliation,
        reconciled: created.reconciled && calculationReconciliation.status === "MATCH",
      };
    },
    async verifyBeforeConfirm(uid, prepared) {
      const pending = z.object({ invoice: InvoiceRequestDataDtoSchema,
        expected: z.object({ total: integer, itemTotals: z.array(integer) }).strict() }).strict().parse(prepared.payload);
      await verifyContext();
      try {
        await adapter.verifyDurableInvoice(input, uid, pending.invoice, pending.expected);
        return [];
      } catch (error) {
        if (error instanceof BeninEMecefConnectorError &&
          error.reconciliationDiagnostic?.classification === "INVOICE_DETAIL_MISMATCH")
          return error.reconciliationDiagnostic.mismatchFields;
        throw error;
      }
    },
    async confirmInvoice(uid, state, prepared) {
      if (
        !state ||
        state.execution !== "REAL_TEST" ||
        !state.diagnostic ||
        state.sourceDigest !== config.sourceDigest ||
        state.fiscalTotalsDigest !==
          hash(canonical(config.expectedFiscalTotals)) ||
        state.providerContextDigest !==
          hash(canonical(["TEST", config.ifu, config.nim])) ||
        !prepared || prepared.requestDigest !== state.requestDigest
      )
        throw new Error("FISCAL_REAL_RESERVATION_REQUIRED");
      active = state;
      provider.diagnostic = {
        ...state.diagnostic,
        mutationMayHaveExecuted: false,
      };
      const confirmationStarted = performance.now();
      try {
        await verifyContext();
        const result = await adapter.confirmDurableInvoice(input, state);
        if (result.nim !== config.nim) {
          provider.diagnostic = {
            ...provider.diagnostic!,
            category: "RESPONSE_VALIDATION",
          };
          throw new Error("FISCAL_SECURITY_CONTEXT_MISMATCH");
        }
        const {
          uid: _,
          errorCode: _code,
          errorDesc: _desc,
          refundWithAibPayment: _refund,
          ...security
        } = result;
        return security;
      } catch (error) {
        if (error instanceof Error && "mutationDiagnostic" in error) {
          const details = (
            error as import("../fiscal-compliance/providers/benin-emecef/benin-emecef-test-adapter").BeninEMecefConnectorError
          ).mutationDiagnostic;
          if (details && provider.diagnostic?.category !== "CAPTURE_FAILURE") {
            const {
              operation: _,
              environment: __,
              sent: ___,
              validationPaths,
              ...safe
            } = details;
            provider.diagnostic = {
              ...provider.diagnostic!,
              ...safe,
              durationMs: provider.diagnostic?.durationMs ?? safe.durationMs,
              ...(validationPaths
                ? { validationPaths: [...validationPaths] }
                : {}),
            };
          } else if (!details) {
            const failure =
              error as import("../fiscal-compliance/providers/benin-emecef/benin-emecef-test-adapter").BeninEMecefConnectorError;
            provider.diagnostic = {
              ...provider.diagnostic!,
              category:
                failure.code === "AUTHENTICATION_FAILED" ||
                failure.code === "ACCESS_FORBIDDEN"
                  ? "AUTHENTICATION"
                  : failure.code === "MALFORMED_RESPONSE"
                    ? "RESPONSE_VALIDATION"
                    : failure.httpStatus
                      ? "HTTP"
                      : "TRANSPORT",
              ...(failure.httpStatus ? { httpStatus: failure.httpStatus } : {}),
              durationMs: Math.round(performance.now() - confirmationStarted),
            };
          }
        }
        throw new Error("FISCAL_CONFIRMATION_OUTCOME_UNKNOWN");
      }
    },
    getInvoice: (uid) => adapter.getInvoice(input, uid),
    async verifyInvoice(uid, prepared, purpose) {
      if (prepared.sourceDigest !== config.sourceDigest)
        throw new Error("FISCAL_REAL_RESERVATION_REQUIRED");
      await verifyContext();
      const pending = z.object({ invoice: InvoiceRequestDataDtoSchema,
        expected: z.object({ total: integer, itemTotals: z.array(integer) }).strict() }).strict().parse(prepared.payload);
      try {
        // Confirmation reconciles the exact reserved UID and immutable details.
        // Global pending-list membership is required only for cancellation.
        return purpose === "CANCEL"
          ? await adapter.verifyPendingDurableInvoice(input, uid, pending.invoice, pending.expected)
          : await adapter.verifyDurableInvoice(input, uid, pending.invoice, pending.expected);
      } catch (error) {
        const evidence = error instanceof BeninEMecefConnectorError &&
          error.reconciliationDiagnostic?.classification === "INVOICE_DETAIL_MISMATCH"
          ? error.reconciliationDiagnostic.evidence : undefined;
        if (evidence) {
          try {
            const reference = await evidenceCapture.save({ orgId: config.orgId, invoiceId: config.invoiceId, uid }, evidence);
            console.error(JSON.stringify({ event: "FISCAL_TEST_RECONCILIATION_EVIDENCE_CAPTURED",
              invoiceId: config.invoiceId, reference }));
          } catch {
            console.error(JSON.stringify({ event: "FISCAL_TEST_RECONCILIATION_CAPTURE_FAILED", invoiceId: config.invoiceId }));
          }
        }
        // Allowlisted metadata only: never log the response, message, token or request.
        const failure = error instanceof BeninEMecefConnectorError ? error : undefined;
        console.error(JSON.stringify({ event: "FISCAL_TEST_RECONCILIATION_FAILED",
          invoiceId: config.invoiceId, environment: "TEST",
          code: failure?.code ?? "INTERNAL",
          httpStatus: failure?.httpStatus,
          classification: failure?.reconciliationDiagnostic?.classification,
          mismatchFields: failure?.reconciliationDiagnostic?.mismatchFields,
          providerOperation: failure?.providerDiagnostic?.operation,
          providerErrorCode: failure?.providerDiagnostic?.providerErrorCode,
        }));
        throw error;
      }
    },
    async cancelInvoice(uid, state) {
      if (state.execution !== "REAL_TEST" || state.status !== "CANCEL_IN_FLIGHT" ||
        state.uid !== uid || state.sourceDigest !== config.sourceDigest)
        throw new Error("FISCAL_REAL_RESERVATION_REQUIRED");
      active = state;
      provider.diagnostic = { ...state.diagnostic!, mutationMayHaveExecuted: false };
      try {
        const result = await adapter.cancelInvoice(input, uid);
        const { uid: _, errorCode: _code, errorDesc: _desc,
          refundWithAibPayment: _refund, ...cancelSecurity } = result;
        if (cancelSecurity.nim !== config.nim) {
          provider.diagnostic = { ...provider.diagnostic!, category: "RESPONSE_VALIDATION" };
          throw new Error("FISCAL_SECURITY_CONTEXT_MISMATCH");
        }
        return cancelSecurity;
      } catch (error) {
        const details = error instanceof Error && "mutationDiagnostic" in error
          ? (error as import("../fiscal-compliance/providers/benin-emecef/benin-emecef-test-adapter").BeninEMecefConnectorError).mutationDiagnostic
          : undefined;
        if (details) {
          const { operation: _, environment: __, sent: ___, validationPaths, ...safe } = details;
          provider.diagnostic = { ...provider.diagnostic!, ...safe,
            ...(validationPaths ? { validationPaths: [...validationPaths] } : {}) };
        }
        throw new Error("FISCAL_CANCELLATION_OUTCOME_UNKNOWN");
      }
    },
  };
  let context: unknown;
  const adapter = new BeninEMecefTestAdapter({
    transport: async (request) => {
      if (request.method === "PUT" && active?.diagnostic)
        provider.diagnostic = {
          ...provider.diagnostic!,
          mutationMayHaveExecuted: true,
        };
      const started = performance.now();
      let response;
      try {
        response = await transport(request);
      } catch {
        if (request.method === "PUT" && active?.diagnostic)
          provider.diagnostic = {
            reference: active.diagnostic.reference,
            captured: false,
            mutationMayHaveExecuted: true,
            category: "TRANSPORT",
            durationMs: Math.round(performance.now() - started),
          };
        throw new Error("FISCAL_TRANSPORT_FAILED");
      }
      const durationMs = Math.round(performance.now() - started);
      if (request.url.endsWith("/api/info/status") && response.status === 200) {
        try {
          context = JSON.parse(response.body);
        } catch {
          context = undefined;
        }
      }
      if (request.method === "PUT") {
        if (!active?.diagnostic ||
          !(request.url.endsWith("/confirm") || request.url.endsWith("/cancel")))
          throw new Error("FISCAL_CAPTURE_SCOPE_DENIED");
        try {
          await capture.save(active.diagnostic.reference, response);
          provider.diagnostic = {
            reference: active.diagnostic.reference,
            captured: true,
            mutationMayHaveExecuted: true,
            httpStatus: response.status,
            durationMs,
          };
        } catch {
          provider.diagnostic = {
            reference: active.diagnostic.reference,
            captured: false,
            mutationMayHaveExecuted: true,
            category: "CAPTURE_FAILURE",
            httpStatus: response.status,
            durationMs,
          };
          throw new Error("FISCAL_CAPTURE_FAILED");
        }
      }
      return response;
    },
  });
  const input = { environment: "TEST" as const, credential: config.token };
  async function verifyContext() {
    const status = await adapter.getStatus(input);
    const parsed = z
      .object({ ifu: z.string(), nim: z.string() })
      .safeParse(context);
    if (
      !status.serviceAvailable ||
      !parsed.success ||
      parsed.data.ifu !== config.ifu ||
      parsed.data.nim !== config.nim
    )
      throw new Error("FISCAL_PROVIDER_CONTEXT_MISMATCH");
  }
  const prepare = restaurantBeninPreparation(
    config.outletId,
    config.sessionId,
    config.classifications,
    config.mapping,
    undefined,
    config.creditNoteId ? config.invoiceId : undefined,
  );
  return new SyntheticFiscalOrchestrator(
    new FiscalAttemptStore(),
    provider,
    authorize,
    async (principal, identity) => {
      const result = await prepare(principal, identity);
      if (result.sourceDigest !== config.sourceDigest)
        throw new Error("FISCAL_SOURCE_MISMATCH");
      return result;
    },
    true,
    config.fiscalBinding,
  );
}
