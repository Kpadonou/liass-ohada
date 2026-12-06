import { OrganizationRepository } from "@/lambda/shared/repositories/organization-repository";
import { TenantAccessService } from "@/lambda/shared/services/tenant-access-service";
import { SalesAutomaticPreparation } from "../references/sales-automatic-preparation";
import {
  SalesTreatmentService,
  verifyTreatmentBinding,
} from "../authority/sales-treatment-service";
import {
  calculationBinding,
  assertCalculationBinding,
} from "../authority/commercial-policy";
import {
  SalesIssuanceAuthorityService,
  verifyIssuedAuthority,
} from "../authority/sales-issuance-authority-service";
import { randomUUID, createHash } from "crypto";
import type { SalesInvoiceLine, SalesDraftInvoiceLine } from "@liass-ohada/shared/sales";
import { SalesDraftInvoiceSchema, SalesIssuedInvoiceSchema } from "@liass-ohada/shared/sales";
import { OrganizationFiscalRules } from "@/lambda/shared/services/organization-fiscal-rules";
import { BeninSalesProjectionScopeSchema } from "@liass-ohada/shared/fiscal-compliance";
import { SalesV1DurablePreparation } from "../../fiscal-compliance/core/sales-v1-durable-preparation";
import {
  AddSalesInvoiceLineRequest,
  AddSalesInvoiceLineRequestSchema,
  CreateSalesInvoiceRequest,
  CreateSalesInvoiceRequestSchema,
  IssueSalesInvoiceRequest,
  IssueSalesInvoiceRequestSchema,
  ListSalesInvoicesRequest,
  ListSalesInvoicesRequestSchema,
  SalesInvoice,
  SalesInvoiceCustomerSnapshot,
  SalesInvoiceListResponse,
  SalesInvoiceListResponseSchema,
  SalesInvoiceSchema,
  SalesDraftInvoice,
  SalesIssuedInvoice,
  UpdateSalesInvoiceLineRequest,
  UpdateSalesInvoiceLineRequestSchema,
  UpdateSalesInvoiceRequest,
  UpdateSalesInvoiceRequestSchema,
} from "@liass-ohada/shared/sales";
import { z } from "zod";
import { AppError } from "@/lambda/shared/app-error";
import { SalesCatalogItemService } from "../catalog/sales-catalog-item-service";
import { SalesCustomerService } from "../customers/sales-customer-service";
import { SalesSettingsService } from "../settings/sales-settings-service";
import { resolveSalesCurrency } from "./sales-currency";
import { SalesInvoiceCalculator } from "./sales-invoice-calculator";
import {
  formatSalesInvoiceNumber,
  nextSalesInvoiceSequence,
} from "./sales-invoice-number";
import {
  SalesInvoiceIssueIdempotencyRecord,
  SalesInvoiceIssueTransactionError,
  SalesInvoiceRepository,
  SalesInvoiceWriteConflictError,
} from "./sales-invoice-repository";

const OrganizationIdSchema = z.string().min(1);
const EntityIdSchema = z.string().trim().min(1).max(200);
const MAX_INVOICE_LINES = 100;
const MAX_ISSUE_SEQUENCE_ATTEMPTS = 4;

type AuditAction =
  | "SALES_INVOICE_DRAFT_CREATED"
  | "SALES_INVOICE_DRAFT_UPDATED"
  | "SALES_INVOICE_LINE_ADDED"
  | "SALES_INVOICE_LINE_UPDATED"
  | "SALES_INVOICE_LINE_REMOVED"
  | "SALES_INVOICE_ISSUED";

const audit = (input: {
  action: AuditAction;
  actorUserId: string;
  currency: string;
  invoiceId: string;
  lineCount: number;
  lineId?: string;
  orgId: string;
  resultingVersion: number;
  timestamp: string;
  invoiceNumber?: string;
  issueDate?: string;
}) => console.info("[SALES_INVOICE_AUDIT]", input);

const customerSnapshot = async (
  orgId: string,
  customerId: string,
): Promise<SalesInvoiceCustomerSnapshot> => {
  const customer = await SalesCustomerService.get(orgId, customerId);
  if (!customer.isActive) {
    throw new AppError(409, "SALES_CUSTOMER_INACTIVE");
  }
  return {
    name: customer.name,
    email: customer.email,
    phone: customer.phone,
    taxIdentifier: customer.taxIdentifier,
    ...(customer.fiscalIdentity ? { fiscalIdentity: customer.fiscalIdentity } : {}),
    billingAddress: customer.billingAddress,
  };
};

export class SalesInvoiceService {
  static async create(
    orgId: string,
    actorUserId: string,
    input: CreateSalesInvoiceRequest,
  ): Promise<SalesInvoice> {
    const tenantId = OrganizationIdSchema.parse(orgId);
    const request = CreateSalesInvoiceRequestSchema.parse(input);
    const command = request.clientRequestId ? {
      requestId: request.clientRequestId,
      resultingVersion: 1,
      requestHash: createHash("sha256").update(JSON.stringify(request)).digest("hex"),
    } : undefined;
    const draftId = `SINV-${request.clientRequestId ?? randomUUID()}`;
    if (command) {
      const previous = await SalesInvoiceRepository.get(tenantId, draftId);
      if (previous) {
        if (previous.draftSave?.requestId === command.requestId && previous.draftSave.requestHash === command.requestHash && previous.version === command.resultingVersion) return previous;
        throw new AppError(409, "SALES_INVOICE_CREATE_CONFLICT");
      }
    }
    const currency = request.currency ?? (await this.defaultCurrency(tenantId));
    calculationBinding(currency);
    const snapshot = request.customerId
      ? await customerSnapshot(tenantId, request.customerId)
      : undefined;
    const now = new Date().toISOString();
    let invoice = SalesDraftInvoiceSchema.parse({
      draftSave: command,
      draftIssueDate: request.draftIssueDate,
      id: draftId,
      status: "DRAFT",
      calculationBinding: calculationBinding(currency),
      currency,
      ...(request.customerId && snapshot
        ? { customerId: request.customerId, customerSnapshot: snapshot }
        : {}),
      lines: [],
      subtotal: "0",
      taxTotal: "0",
      total: "0",
      lineCount: 0,
      version: 1,
      createdAt: now,
      updatedAt: now,
    });

    if (request.lines) {
      const lines = await this.composeLines(tenantId, invoice, request.lines, now);
      invoice = SalesDraftInvoiceSchema.parse({ ...invoice, lines, lineCount: lines.length,
        ...SalesInvoiceCalculator.calculateDraftTotals(currency, lines, invoice.calculationBinding) });
    }
    try {
      await SalesInvoiceRepository.create(tenantId, invoice);
    } catch (error) {
      if (error instanceof SalesInvoiceWriteConflictError) {
        if (command) {
          const previous = await SalesInvoiceRepository.get(tenantId, draftId);
          if (previous?.draftSave?.requestId === command.requestId && previous.draftSave.requestHash === command.requestHash && previous.version === command.resultingVersion) return previous;
        }
        throw new AppError(409, "SALES_INVOICE_CREATE_CONFLICT");
      }
      throw error;
    }
    audit({
      action: "SALES_INVOICE_DRAFT_CREATED",
      actorUserId,
      currency,
      invoiceId: invoice.id,
      lineCount: invoice.lineCount,
      orgId: tenantId,
      resultingVersion: 1,
      timestamp: now,
    });
    return invoice;
  }

  static async get(orgId: string, invoiceId: string): Promise<SalesInvoice> {
    const invoice = await SalesInvoiceRepository.get(
      OrganizationIdSchema.parse(orgId),
      EntityIdSchema.parse(invoiceId),
    );
    if (!invoice) throw new AppError(404, "SALES_INVOICE_NOT_FOUND");
    return invoice;
  }

  static async list(
    orgId: string,
    input: ListSalesInvoicesRequest,
  ): Promise<SalesInvoiceListResponse> {
    const request = ListSalesInvoicesRequestSchema.parse(input);
    return SalesInvoiceListResponseSchema.parse(
      await SalesInvoiceRepository.list(
        OrganizationIdSchema.parse(orgId),
        request,
      ),
    );
  }

  static async update(
    orgId: string,
    actorUserId: string,
    invoiceId: string,
    input: UpdateSalesInvoiceRequest,
  ): Promise<SalesInvoice> {
    const tenantId = OrganizationIdSchema.parse(orgId);
    const id = EntityIdSchema.parse(invoiceId);
    const request = UpdateSalesInvoiceRequestSchema.parse(input);
    const current = await this.get(tenantId, id);
    const command = request.clientRequestId ? {
      requestId: request.clientRequestId,
      resultingVersion: request.expectedVersion + 1,
      requestHash: createHash("sha256").update(JSON.stringify(request)).digest("hex"),
    } : undefined;
    if (command && current.draftSave?.requestId === command.requestId) {
      if (current.draftSave.requestHash !== command.requestHash || current.version !== command.resultingVersion) throw new AppError(409, "SALES_INVOICE_VERSION_CONFLICT");
      return current;
    }
    this.assertDraftEditable(current);
    this.assertVersion(current, request.expectedVersion);

    let nextCustomerId = current.customerId;
    let nextSnapshot = current.customerSnapshot;
    let customerWasSubmitted = false;
    if (Object.prototype.hasOwnProperty.call(request, "customerId")) {
      customerWasSubmitted = true;
      if (request.customerId === null) {
        nextCustomerId = undefined;
        nextSnapshot = undefined;
      } else if (request.customerId) {
        nextCustomerId = request.customerId;
        nextSnapshot = await customerSnapshot(tenantId, request.customerId);
      }
    }

    let nextCurrency = current.currency;
    if (request.currency) {
      if (current.calculationBinding) calculationBinding(request.currency);
      else resolveSalesCurrency(request.currency);
      if (request.currency !== current.currency && current.lineCount > 0) {
        throw new AppError(409, "INVOICE_CURRENCY_LOCKED");
      }
      nextCurrency = request.currency;
    }

    if (!customerWasSubmitted && nextCurrency === current.currency && !request.lines && !request.draftIssueDate) {
      return current;
    }

    const now = new Date().toISOString();
    const {
      customerId: _currentCustomerId,
      customerSnapshot: _currentCustomerSnapshot,
      ...currentWithoutCustomer
    } = current;
    let next = SalesDraftInvoiceSchema.parse({
      ...currentWithoutCustomer,
      currency: nextCurrency,
      draftIssueDate: request.draftIssueDate ?? current.draftIssueDate,
      draftSave: command,
      ...(current.calculationBinding
        ? { calculationBinding: calculationBinding(nextCurrency) }
        : {}),
      ...(nextCustomerId && nextSnapshot
        ? { customerId: nextCustomerId, customerSnapshot: nextSnapshot }
        : {}),
      version: current.version + 1,
      updatedAt: now,
    });
    if (request.lines) {
      const lines = await this.composeLines(tenantId, next, request.lines, now);
      next = SalesDraftInvoiceSchema.parse({ ...next, lines, lineCount: lines.length,
        ...SalesInvoiceCalculator.calculateDraftTotals(next.currency, lines, next.calculationBinding) });
    }
    try {
      await this.persist(tenantId, next, request.expectedVersion);
    } catch (error) {
      if (command && error instanceof AppError && error.messageCode === "SALES_INVOICE_VERSION_CONFLICT") {
        const accepted = await this.get(tenantId, id);
        if (accepted.version === command.resultingVersion && accepted.draftSave?.requestId === command.requestId && accepted.draftSave.requestHash === command.requestHash) return accepted;
      }
      throw error;
    }
    audit({
      action: "SALES_INVOICE_DRAFT_UPDATED",
      actorUserId,
      currency: next.currency,
      invoiceId: id,
      lineCount: next.lineCount,
      orgId: tenantId,
      resultingVersion: next.version,
      timestamp: now,
    });
    return next;
  }

  /** Complete draft save: resolve catalog provenance, calculate, then conditionally persist once. */
  private static async composeLines(
    orgId: string, invoice: SalesDraftInvoice,
    inputs: NonNullable<CreateSalesInvoiceRequest["lines"]>, now: string,
  ): Promise<SalesDraftInvoiceLine[]> {
    assertCalculationBinding(invoice.calculationBinding, invoice.currency);
    const benin = invoice.currency === "XOF" &&
      (await OrganizationRepository.getOrganization(orgId))?.country === "BJ";
    let approvedRules: Awaited<ReturnType<typeof OrganizationFiscalRules.current>>["approval"]["rules"] | undefined;
    const seen = new Set<string>();
    const lines: SalesDraftInvoiceLine[] = [];
    for (const [index, input] of inputs.entries()) {
      const existing = input.id ? invoice.lines.find(line => line.id === input.id) : undefined;
      if (input.id && (!existing || seen.has(input.id))) throw new AppError(400, "ERROR_INVALID_INPUT");
      if (input.id) seen.add(input.id);
      if (existing && existing.catalogItemId !== input.catalogItemId) throw new AppError(400, "ERROR_INVALID_INPUT");
      let classification = input.fiscalClassification;
      let source = existing?.fiscalClassificationSource;
      let unit = input.unit;
      if (input.catalogItemId && !existing) {
        const item = await SalesCatalogItemService.get(orgId, input.catalogItemId);
        if (!item.isActive) throw new AppError(409, "SALES_ITEM_INACTIVE");
        unit ??= item.unit;
        if (classification === undefined) classification = item.fiscalClassification;
        if (item.fiscalClassification) source = { catalogItemId: item.id, catalogItemVersion: item.version, group: item.fiscalClassification.group };
      }
      if (existing && classification === undefined) classification = existing.fiscalClassification;
      if (source && classification?.group !== source.group) throw new AppError(409, "SALES_TREATMENT_DECLARATION_MISMATCH");
      const metadata = {
        id: existing?.id ?? `SIL-${randomUUID()}`, position: index + 1,
        catalogItemId: input.catalogItemId, fiscalClassification: classification,
        fiscalClassificationSource: source, description: input.description, unit,
        quantity: input.quantity, unitPrice: input.unitPrice,
        createdAt: existing?.createdAt ?? now, updatedAt: now,
      };
      if (benin && classification?.status === "DECLARED") {
        if (approvedRules === undefined) {
          try { approvedRules = (await OrganizationFiscalRules.current(orgId)).approval.rules; }
          catch (error) {
            if (!(error instanceof AppError) || error.messageCode !== "SALES_ORGANIZATION_RULE_APPROVAL_UNAVAILABLE") throw error;
            approvedRules = [];
          }
        }
        const candidates = approvedRules.filter(rule => {
          const scope = BeninSalesProjectionScopeSchema.parse(JSON.parse(rule.bytes));
          return scope.taxGroup === classification.group;
        });
        if (candidates.length > 1) throw new AppError(409, "SALES_ORGANIZATION_RULE_SELECTION_AMBIGUOUS");
        if (candidates.length === 0) {
          lines.push({ ...metadata, fiscalClassification: classification,
            taxResolution: "PENDING_RULE", taxRate: null, taxAmount: null, total: null,
            subtotal: SalesInvoiceCalculator.calculateCommercialSubtotal(invoice.currency, input.quantity, input.unitPrice, invoice.calculationBinding) });
          continue;
        }
        const scope = BeninSalesProjectionScopeSchema.parse(JSON.parse(candidates[0].bytes));
        lines.push({ ...SalesInvoiceCalculator.calculateLine(invoice.currency, {
          ...metadata, taxRate: scope.commercialTreatment.ratePercent,
        }, invoice.calculationBinding), taxResolution: "RESOLVED" });
        continue;
      }
      if (input.taxRate === null) throw new AppError(400, "ERROR_INVALID_INPUT");
      lines.push({ ...SalesInvoiceCalculator.calculateLine(invoice.currency, {
        ...metadata, taxRate: input.taxRate,
      }, invoice.calculationBinding), taxResolution: "RESOLVED" });
    }
    return lines;
  }

  static async addLine(
    orgId: string,
    actorUserId: string,
    invoiceId: string,
    input: AddSalesInvoiceLineRequest,
  ): Promise<SalesInvoice> {
    const tenantId = OrganizationIdSchema.parse(orgId);
    const id = EntityIdSchema.parse(invoiceId);
    const request = AddSalesInvoiceLineRequestSchema.parse(input);
    const current = await this.get(tenantId, id);
    this.assertDraftEditable(current);
    this.assertVersion(current, request.expectedVersion);
    if (current.lineCount >= MAX_INVOICE_LINES) {
      throw new AppError(409, "MAX_INVOICE_LINES_EXCEEDED");
    }

    let description = request.description;
    let unit = request.unit;
    let fiscalClassification = request.fiscalClassification;
    let fiscalClassificationSource: SalesInvoiceLine["fiscalClassificationSource"];
    if (request.catalogItemId) {
      const item = await SalesCatalogItemService.get(
        tenantId,
        request.catalogItemId,
      );
      if (!item.isActive) throw new AppError(409, "SALES_ITEM_INACTIVE");
      description ??= item.name;
      unit ??= item.unit;
      if (item.fiscalClassification) {
        fiscalClassificationSource = { catalogItemId: item.id, catalogItemVersion: item.version, group: item.fiscalClassification.group };
        if (fiscalClassification === undefined) fiscalClassification = item.fiscalClassification;
      }
    }
    if (!description) throw new AppError(400, "ERROR_INVALID_INPUT");

    const now = new Date().toISOString();
    assertCalculationBinding(current.calculationBinding, current.currency);
    const inputs: NonNullable<CreateSalesInvoiceRequest["lines"]> = current.lines.map(line => ({
      id: line.id, catalogItemId: line.catalogItemId, fiscalClassification: line.fiscalClassification,
      description: line.description, unit: line.unit, quantity: line.quantity,
      unitPrice: line.unitPrice, taxRate: line.taxRate,
    }));
    inputs.push({ catalogItemId: request.catalogItemId, fiscalClassification,
      description, unit, quantity: request.quantity, unitPrice: request.unitPrice,
      taxRate: request.taxRate ?? (fiscalClassification ? null : "0") });
    const lines = await this.composeLines(tenantId, current, inputs, now);
    const line = lines[lines.length - 1];
    const next = this.withLines(current, lines, now);
    await this.persist(tenantId, next, request.expectedVersion);
    audit({
      action: "SALES_INVOICE_LINE_ADDED",
      actorUserId,
      currency: next.currency,
      invoiceId: id,
      lineCount: next.lineCount,
      lineId: line.id,
      orgId: tenantId,
      resultingVersion: next.version,
      timestamp: now,
    });
    return next;
  }

  static async updateLine(
    orgId: string,
    actorUserId: string,
    invoiceId: string,
    lineId: string,
    input: UpdateSalesInvoiceLineRequest,
  ): Promise<SalesInvoice> {
    const tenantId = OrganizationIdSchema.parse(orgId);
    const id = EntityIdSchema.parse(invoiceId);
    const targetLineId = EntityIdSchema.parse(lineId);
    const request = UpdateSalesInvoiceLineRequestSchema.parse(input);
    const current = await this.get(tenantId, id);
    this.assertDraftEditable(current);
    this.assertVersion(current, request.expectedVersion);
    const existing = current.lines.find((line) => line.id === targetLineId);
    if (!existing) throw new AppError(404, "SALES_INVOICE_LINE_NOT_FOUND");

    const now = new Date().toISOString();
    assertCalculationBinding(current.calculationBinding, current.currency);
    const inputs: NonNullable<CreateSalesInvoiceRequest["lines"]> = current.lines.map(line => ({
      id: line.id, catalogItemId: line.catalogItemId,
      fiscalClassification: line.id === targetLineId
        ? request.fiscalClassification === undefined ? line.fiscalClassification : request.fiscalClassification
        : line.fiscalClassification,
      description: line.id === targetLineId ? request.description ?? line.description : line.description,
      unit: line.id === targetLineId ? request.unit === null ? undefined : request.unit ?? line.unit : line.unit,
      quantity: line.id === targetLineId ? request.quantity ?? line.quantity : line.quantity,
      unitPrice: line.id === targetLineId ? request.unitPrice ?? line.unitPrice : line.unitPrice,
      taxRate: line.id === targetLineId ? request.taxRate ?? line.taxRate : line.taxRate,
    }));
    const lines = await this.composeLines(tenantId, current, inputs, now);
    const updated = lines.find(line => line.id === targetLineId);
    if (!updated) throw new AppError(409, "SALES_INVOICE_LINE_NOT_FOUND");
    const next = this.withLines(current, lines, now);
    await this.persist(tenantId, next, request.expectedVersion);
    audit({
      action: "SALES_INVOICE_LINE_UPDATED",
      actorUserId,
      currency: next.currency,
      invoiceId: id,
      lineCount: next.lineCount,
      lineId: targetLineId,
      orgId: tenantId,
      resultingVersion: next.version,
      timestamp: now,
    });
    return next;
  }

  static async removeLine(
    orgId: string,
    actorUserId: string,
    invoiceId: string,
    lineId: string,
    expectedVersion: number,
  ): Promise<SalesInvoice> {
    const tenantId = OrganizationIdSchema.parse(orgId);
    const id = EntityIdSchema.parse(invoiceId);
    const targetLineId = EntityIdSchema.parse(lineId);
    const current = await this.get(tenantId, id);
    this.assertDraftEditable(current);
    this.assertVersion(current, expectedVersion);
    if (!current.lines.some((line) => line.id === targetLineId)) {
      throw new AppError(404, "SALES_INVOICE_LINE_NOT_FOUND");
    }
    const now = new Date().toISOString();
    const next = this.withLines(
      current,
      current.lines.filter((line) => line.id !== targetLineId),
      now,
    );
    await this.persist(tenantId, next, expectedVersion);
    audit({
      action: "SALES_INVOICE_LINE_REMOVED",
      actorUserId,
      currency: next.currency,
      invoiceId: id,
      lineCount: next.lineCount,
      lineId: targetLineId,
      orgId: tenantId,
      resultingVersion: next.version,
      timestamp: now,
    });
    return next;
  }

  static async issue(
    orgId: string,
    actorUserId: string,
    invoiceId: string,
    input: IssueSalesInvoiceRequest,
  ): Promise<SalesIssuedInvoice> {
    const tenantId = OrganizationIdSchema.parse(orgId);
    const userId = EntityIdSchema.parse(actorUserId);
    const id = EntityIdSchema.parse(invoiceId);
    const request = IssueSalesInvoiceRequestSchema.parse(input);
    if (request.fiscalPreparation && process.env.STAGE !== "dev")
      throw new AppError(403, "FISCAL_PREPARATION_NOT_EDITABLE");
    const existing = await SalesInvoiceRepository.getIssueIdempotency(
      tenantId,
      request.clientRequestId,
    );
    if (existing)
      return this.resolveIssueReplay(tenantId, id, request, existing);

    let authority:
      | Awaited<ReturnType<typeof SalesIssuanceAuthorityService.capture>>
      | undefined;
    for (
      let attempt = 1;
      attempt <= MAX_ISSUE_SEQUENCE_ATTEMPTS;
      attempt += 1
    ) {
      const current = await this.get(tenantId, id);
      if (current.status === "ISSUED") {
        throw new AppError(409, "SALES_INVOICE_ALREADY_ISSUED");
      }
      this.assertVersion(current, request.expectedVersion);
      if (current.lineCount < 1 || current.lines.length < 1) {
        throw new AppError(409, "SALES_INVOICE_HAS_NO_LINES");
      }
      const beninJurisdiction = (await OrganizationRepository.getOrganization(tenantId))?.country === "BJ";
      if (beninJurisdiction && current.lines.some(line => line.fiscalClassification?.status === "DECLARED")) {
        const refreshed = await this.composeLines(tenantId, current, current.lines.map(line => ({
          id: line.id, catalogItemId: line.catalogItemId, fiscalClassification: line.fiscalClassification,
          description: line.description, unit: line.unit, quantity: line.quantity,
          unitPrice: line.unitPrice, taxRate: line.taxRate,
        })), new Date().toISOString());
        const totals = SalesInvoiceCalculator.calculateDraftTotals(current.currency, refreshed, current.calculationBinding);
        const changed = refreshed.some((line, index) =>
          line.taxResolution !== (current.lines[index].taxResolution ?? "RESOLVED") || line.taxRate !== current.lines[index].taxRate ||
          line.subtotal !== current.lines[index].subtotal || line.taxAmount !== current.lines[index].taxAmount ||
          line.total !== current.lines[index].total);
        if (changed) {
          const revised = SalesDraftInvoiceSchema.parse({ ...current, lines: refreshed, ...totals,
            version: current.version + 1, updatedAt: new Date().toISOString() });
          await this.persist(tenantId, revised, current.version);
          throw new AppError(409, "SALES_INVOICE_REVIEW_UPDATED_TOTALS");
        }
      }
      if (current.taxResolution === "PENDING_RULE" || current.lines.some(line => line.taxResolution === "PENDING_RULE"))
        throw new AppError(409, "SALES_ORGANIZATION_RULE_APPROVAL_UNAVAILABLE");
      if (current.taxTotal === null || current.total === null || current.lines.some(line => line.taxRate === null || line.taxAmount === null || line.total === null))
        throw new AppError(409, "SALES_INVOICE_REVIEW_UPDATED_TOTALS");

      const sequence = await SalesInvoiceRepository.getSequence(tenantId);
      const nextSequenceValue = nextSalesInvoiceSequence(sequence.lastValue);
      const invoiceNumber = formatSalesInvoiceNumber(nextSequenceValue);
      const issuedAt =
        authority?.issuanceAuthoritySnapshot.issuedAt ??
        new Date().toISOString();
      authority ??= await SalesIssuanceAuthorityService.capture({
        orgId: tenantId,
        documentType: "INVOICE",
        documentId: id,
        issuedSourceVersion: current.version + 1,
        issuedAt,
        issueDate: request.issueDate,
        currency: current.currency,
        calculationBinding: current.calculationBinding,
      });
      const hasFiscalDeclaration = beninJurisdiction && current.lines.some((line) => line.fiscalClassification?.status === "DECLARED");
      if (request.fiscalPreparation && !hasFiscalDeclaration)
        throw new AppError(409, "SALES_TREATMENT_DECLARATION_REQUIRED");
      if (hasFiscalDeclaration && (current.currency !== "XOF" || current.lines.some((line) => !line.fiscalClassification || line.fiscalClassification.status !== "DECLARED")))
        throw new AppError(409, "SALES_TREATMENT_DECLARATION_INCOMPLETE");
      const treatment = request.treatmentReviewReference
        ? await SalesTreatmentService.capture(
            tenantId,
            current,
            request.treatmentReviewReference,
            userId,
            issuedAt,
          )
        : hasFiscalDeclaration
          ? await SalesTreatmentService.captureSelected(tenantId, current, userId, issuedAt)
          : undefined;
      let fiscalOperatorSnapshot;
      if (treatment && process.env.STAGE === "dev") {
        try {
          const access = await TenantAccessService.assertUserCanAccessOrg({ orgId: tenantId, userId });
          if (access.displayName?.trim()) fiscalOperatorSnapshot = { id: userId, name: access.displayName.trim() };
        } catch { /* Missing operator authority leaves preparation blocked. */ }
      }
      const { taxResolution: _draftTaxResolution, ...completeDraft } = current;
      const issued = SalesIssuedInvoiceSchema.parse({
        ...completeDraft,
        lines: current.lines.map(({ taxResolution: _lineTaxResolution, ...line }) => line),
        status: "ISSUED",
        ...(fiscalOperatorSnapshot ? { fiscalOperatorSnapshot } : {}),
        ...(process.env.STAGE === "dev" && (request.fiscalPreparation || treatment) ? { fiscalPreparationIntent: {
          commandId: request.clientRequestId, requestedBy: userId, ...(request.fiscalPreparation ? { preparation: request.fiscalPreparation } : { automatic: true, status: "PENDING" }),
        } } : {}),
        issuanceAuthoritySnapshot: authority.issuanceAuthoritySnapshot,
        issuanceAuthorityDigest: authority.issuanceAuthorityDigest,
        ...(treatment
          ? {
              lineTreatmentSnapshot: treatment.lineTreatmentSnapshot,
              lineTreatmentDigest: treatment.lineTreatmentDigest,
              treatmentReviewReference: treatment.treatmentReviewReference,
            }
          : {}),
        invoiceNumber,
        issueDate: request.issueDate,
        issuedAt,
        version: current.version + 1,
        updatedAt: issuedAt,
      });

      try {
        await SalesInvoiceRepository.issueAtomically({
          orgId: tenantId,
          authorityChecks: authority.checks,
          treatmentChecks: treatment?.checks,
          invoice: issued,
          issuedByUserId: userId,
          clientRequestId: request.clientRequestId,
          originalExpectedVersion: request.expectedVersion,
          previousSequenceExists: sequence.exists,
          previousSequenceValue: sequence.lastValue,
          nextSequenceValue,
        });
        audit({
          action: "SALES_INVOICE_ISSUED",
          actorUserId: userId,
          currency: issued.currency,
          invoiceId: id,
          invoiceNumber,
          issueDate: request.issueDate,
          lineCount: issued.lineCount,
          orgId: tenantId,
          resultingVersion: issued.version,
          timestamp: issuedAt,
        });
        await this.resumeFiscalPreparation(tenantId, issued);
        return issued;
      } catch (error) {
        if (!(error instanceof SalesInvoiceIssueTransactionError)) {
          const receipt = await SalesInvoiceRepository.getIssueIdempotency(
            tenantId,
            request.clientRequestId,
          );
          if (receipt)
            return this.resolveIssueReplay(tenantId, id, request, receipt);
          throw error;
        }

        const winner = await SalesInvoiceRepository.getIssueIdempotency(
          tenantId,
          request.clientRequestId,
        );
        if (winner)
          return this.resolveIssueReplay(tenantId, id, request, winner);

        const authoritative = await SalesInvoiceRepository.get(tenantId, id);
        if (!authoritative) throw new AppError(404, "SALES_INVOICE_NOT_FOUND");
        if (authoritative.status === "ISSUED") {
          throw new AppError(409, "SALES_INVOICE_ALREADY_ISSUED");
        }
        this.assertVersion(authoritative, request.expectedVersion);

        if (error.failure === "SEQUENCE_CONTENTION") continue;
        console.error("[SALES_INVOICE_ISSUANCE_INTEGRITY]", {
          event: "ISSUE_TRANSACTION_FAILURE",
          failure: error.failure,
          invoiceId: id,
          orgId: tenantId,
        });
        throw new AppError(409, "SALES_INVOICE_ISSUE_CONCURRENCY_CONFLICT");
      }
    }

    console.warn("[SALES_INVOICE_ISSUANCE_INTEGRITY]", {
      event: "SEQUENCE_CONTENTION_EXHAUSTED",
      invoiceId: id,
      orgId: tenantId,
      attempts: MAX_ISSUE_SEQUENCE_ATTEMPTS,
    });
    throw new AppError(409, "SALES_INVOICE_SEQUENCE_CONTENTION");
  }

  private static withLines(
    current: SalesDraftInvoice,
    lines: SalesDraftInvoice["lines"],
    timestamp: string,
  ): SalesDraftInvoice {
    return SalesDraftInvoiceSchema.parse({
      ...current,
      lines,
      ...SalesInvoiceCalculator.calculateDraftTotals(
        current.currency,
        lines,
        assertCalculationBinding(current.calculationBinding, current.currency),
      ),
      lineCount: lines.length,
      version: current.version + 1,
      updatedAt: timestamp,
    });
  }

  private static assertDraftEditable(
    invoice: SalesInvoice,
  ): asserts invoice is SalesDraftInvoice {
    if (invoice.status !== "DRAFT") {
      throw new AppError(409, "SALES_INVOICE_NOT_EDITABLE");
    }
  }

  private static async resolveIssueReplay(
    orgId: string,
    invoiceId: string,
    request: IssueSalesInvoiceRequest,
    record: SalesInvoiceIssueIdempotencyRecord,
  ): Promise<SalesIssuedInvoice> {
    if (
      record.invoiceId !== invoiceId ||
      record.issueDate !== request.issueDate ||
      record.originalExpectedVersion !== request.expectedVersion ||
      (request.treatmentReviewReference !== undefined && record.treatmentReviewReference !== request.treatmentReviewReference)
    ) {
      throw new AppError(409, "SALES_INVOICE_IDEMPOTENCY_KEY_REUSED");
    }
    const invoice = await SalesInvoiceRepository.get(orgId, record.invoiceId);
    if (
      !invoice ||
      invoice.status !== "ISSUED" ||
      invoice.invoiceNumber !== record.invoiceNumber
    ) {
      console.error("[SALES_INVOICE_ISSUANCE_INTEGRITY]", {
        event: "IDEMPOTENCY_RECORD_MISMATCH",
        invoiceId: record.invoiceId,
        orgId,
      });
      throw new AppError(500, "SALES_INVOICE_ISSUANCE_INTEGRITY_ERROR");
    }
    if (request.treatmentReviewReference === undefined && record.treatmentReviewReference !== undefined &&
      !invoice.lines.every((line) => line.fiscalClassification?.status === "DECLARED"))
      throw new AppError(409, "SALES_INVOICE_IDEMPOTENCY_KEY_REUSED");
    if (
      record.issuanceAuthorityDigest ||
      invoice.issuanceAuthorityDigest ||
      invoice.issuanceAuthoritySnapshot ||
      invoice.calculationBinding
    ) {
      verifyIssuedAuthority(invoice, orgId);
      if (record.issuanceAuthorityDigest !== invoice.issuanceAuthorityDigest)
        throw new AppError(500, "SALES_INVOICE_IDEMPOTENCY_INTEGRITY_ERROR");
    }
    verifyTreatmentBinding(invoice, orgId);
    if (JSON.stringify(invoice.fiscalPreparationIntent?.preparation) !== JSON.stringify(request.fiscalPreparation))
      throw new AppError(409, "SALES_INVOICE_IDEMPOTENCY_KEY_REUSED");
    if (
      record.lineTreatmentDigest !== invoice.lineTreatmentDigest ||
      record.treatmentReviewReference !== invoice.treatmentReviewReference
    )
      throw new AppError(500, "SALES_TREATMENT_RECEIPT_INTEGRITY");
    await this.resumeFiscalPreparation(orgId, invoice);
    return invoice;
  }

  private static async resumeFiscalPreparation(orgId: string, invoice: SalesIssuedInvoice) {
    const intent = invoice.fiscalPreparationIntent;
    if (!intent || process.env.STAGE !== "dev") return;
    if (intent.automatic) { await SalesAutomaticPreparation.resume(orgId, invoice); return; }
    if (!intent.preparation) return;
    try {
      await SalesV1DurablePreparation.create({ orgId, userId: intent.requestedBy, invoiceId: invoice.id,
        issuanceCommandId: intent.commandId, clientRequestId: intent.commandId,
        environment: "TEST", preparation: intent.preparation });
    } catch {
      console.info("[SALES_FISCAL_PREPARATION_PENDING]", { orgId, invoiceId: invoice.id });
    }
  }

  private static assertVersion(
    invoice: SalesInvoice,
    expectedVersion: number,
  ): void {
    if (invoice.version !== expectedVersion) {
      throw new AppError(409, "SALES_INVOICE_VERSION_CONFLICT");
    }
  }

  private static async persist(
    orgId: string,
    invoice: SalesInvoice,
    expectedVersion: number,
  ): Promise<void> {
    try {
      await SalesInvoiceRepository.update(orgId, invoice, expectedVersion);
    } catch (error) {
      if (error instanceof SalesInvoiceWriteConflictError) {
        throw new AppError(409, "SALES_INVOICE_VERSION_CONFLICT");
      }
      throw error;
    }
  }

  private static async defaultCurrency(orgId: string): Promise<string> {
    const settings = await SalesSettingsService.getSalesSettings(orgId);
    if (!settings) throw new AppError(409, "SALES_SETTINGS_NOT_FOUND");
    return settings.defaultCurrency;
  }
}
