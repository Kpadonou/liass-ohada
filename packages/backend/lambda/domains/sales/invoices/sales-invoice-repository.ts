import { salesTreatmentFields } from "@liass-ohada/shared/sales";
import { verifyTreatmentBinding } from "../authority/sales-treatment-integrity";
import {
  salesAuthorityFields,
  SalesCalculationBinding,
} from "@liass-ohada/shared/sales";
import { TransactWriteItem } from "@aws-sdk/client-dynamodb";
import {
  admission,
  canonical,
  clean,
} from "@/lambda/shared/authority/integrity";
import { verifyIssuedAuthority } from "../authority/sales-issuance-authority-service";
import {
  AttributeValue,
  ConditionalCheckFailedException,
  GetItemCommand,
  PutItemCommand,
  QueryCommand,
  TransactWriteItemsCommand,
} from "@aws-sdk/client-dynamodb";
import { marshall, unmarshall } from "@aws-sdk/util-dynamodb";
import {
  SalesDraftSaveSchema,
  SalesInvoiceIssueDateSchema,
  SalesInvoice,
  SalesInvoiceCustomerSnapshotSchema,
  SalesInvoiceLineSchema,
  SalesResolvedDraftLineSchema,
  SalesPendingRuleDraftLineSchema,
  SalesPendingInclusiveDraftLineSchema,
  SalesDraftInvoiceLine,
  SalesInvoiceListResponse,
  SalesInvoiceSchema,
  SalesInvoiceSummary,
  SalesInvoiceSummarySchema,
  SalesIssuedInvoice,
} from "@liass-ohada/shared/sales";
import { z } from "zod";
import { AppError } from "@/lambda/shared/app-error";
import { config, dynamoClient } from "@/lambda/shared/dynamo-client";
import { KeyFactory } from "@/lambda/shared/key-builder";
import { SalesInvoiceCalculator } from "./sales-invoice-calculator";

const MinorAmountSchema = z.string().regex(/^\d+$/);

const SalesResolvedLinePersistenceSchema = SalesResolvedDraftLineSchema.omit({
  subtotal: true,
  taxAmount: true,
  total: true,
})
  .extend({
    subtotalMinor: MinorAmountSchema,
    taxAmountMinor: MinorAmountSchema,
    totalMinor: MinorAmountSchema,
  })
  .strict();

const SalesPendingLinePersistenceSchema = SalesPendingRuleDraftLineSchema.omit({
  subtotal: true, taxAmount: true, total: true,
}).extend({ subtotalMinor: MinorAmountSchema, taxAmountMinor: z.null(), totalMinor: z.null() }).strict();
const SalesPendingInclusiveLinePersistenceSchema = SalesPendingInclusiveDraftLineSchema.omit({
  subtotal: true, taxAmount: true, total: true,
}).extend({ subtotalMinor: z.null(), taxAmountMinor: z.null(), totalMinor: MinorAmountSchema }).strict();

const SalesDraftLinePersistenceSchema = z.union([SalesResolvedLinePersistenceSchema, SalesPendingLinePersistenceSchema, SalesPendingInclusiveLinePersistenceSchema]);
const SalesIssuedLinePersistenceSchema = SalesInvoiceLineSchema.omit({
  subtotal: true, taxAmount: true, total: true,
}).extend({ subtotalMinor: MinorAmountSchema, taxAmountMinor: MinorAmountSchema, totalMinor: MinorAmountSchema }).strict();

const SalesInvoiceItemBaseSchema = z
  .object({
    draftSave: SalesDraftSaveSchema.optional(),
    draftIssueDate: SalesInvoiceIssueDateSchema.optional(),
    ...salesAuthorityFields,
    ...salesTreatmentFields,
    PK: z.string().min(1),
    SK: z.string().startsWith("SALES_INVOICE#"),
    entityType: z.literal("SALES_INVOICE"),
    orgId: z.string().min(1),
    id: z.string().min(1),
    currency: z.string().regex(/^[A-Z]{3}$/),
    customerId: z.string().min(1).optional(),
    customerSnapshot: SalesInvoiceCustomerSnapshotSchema.optional(),
    lines: z.array(SalesIssuedLinePersistenceSchema).max(100),
    subtotalMinor: MinorAmountSchema,
    taxTotalMinor: MinorAmountSchema,
    totalMinor: MinorAmountSchema,
    lineCount: z.number().int().min(0).max(100),
    version: z.number().int().positive(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

const SalesDraftInvoiceItemSchema = SalesInvoiceItemBaseSchema.extend({
  status: z.literal("DRAFT"),
  taxResolution: z.enum(["RESOLVED", "PENDING_RULE", "PENDING_RULE_TTC"]).optional(),
  lines: z.array(SalesDraftLinePersistenceSchema).max(100),
  subtotalMinor: MinorAmountSchema.nullable(),
  taxTotalMinor: MinorAmountSchema.nullable(),
  totalMinor: MinorAmountSchema.nullable(),
}).strict();

const SalesIssuedInvoiceItemSchema = SalesInvoiceItemBaseSchema.extend({
  status: z.literal("ISSUED"),
  invoiceNumber: z.string().regex(/^0*[1-9]\d*$/),
  issueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  issuedAt: z.string().datetime(),
  issuedByUserId: z.string().min(1),
}).strict();

const SalesInvoiceItemSchema = z.union([
  SalesDraftInvoiceItemSchema,
  SalesIssuedInvoiceItemSchema,
]);

type SalesInvoiceItem = z.infer<typeof SalesInvoiceItemSchema>;

const SalesInvoiceSummaryItemSchema = z.union([
  SalesDraftInvoiceItemSchema.omit({ lines: true }).strict(),
  SalesIssuedInvoiceItemSchema.omit({ lines: true }).strict(),
]);

const SalesInvoiceSequenceItemSchema = z
  .object({
    PK: z.string().min(1),
    SK: z.literal("SALES_INVOICE_SEQUENCE#DEFAULT"),
    entityType: z.literal("SALES_INVOICE_SEQUENCE"),
    orgId: z.string().min(1),
    lastValue: z.string().regex(/^(?:0|[1-9]\d*)$/),
    updatedAt: z.string().datetime(),
  })
  .strict();

const SalesInvoiceIssueIdempotencyItemSchema = z
  .object({
    issuanceAuthorityDigest: salesAuthorityFields.issuanceAuthorityDigest,
    lineTreatmentDigest: salesTreatmentFields.lineTreatmentDigest,
    treatmentReviewReference: salesTreatmentFields.treatmentReviewReference,
    PK: z.string().min(1),
    SK: z.string().startsWith("SALES_INVOICE_ISSUE_IDEMPOTENCY#"),
    entityType: z.literal("SALES_INVOICE_ISSUE_IDEMPOTENCY"),
    orgId: z.string().min(1),
    clientRequestId: z.string().uuid(),
    invoiceId: z.string().min(1),
    issueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    originalExpectedVersion: z.number().int().positive(),
    invoiceNumber: z.string().regex(/^0*[1-9]\d*$/),
    createdAt: z.string().datetime(),
  })
  .strict();

export type SalesInvoiceIssueIdempotencyRecord = z.infer<
  typeof SalesInvoiceIssueIdempotencyItemSchema
>;

export class SalesInvoiceWriteConflictError extends Error {
  constructor() {
    super("Sales invoice conditional write failed");
    this.name = "SalesInvoiceWriteConflictError";
  }
}

export type SalesInvoiceIssueTransactionFailure =
  | "SEQUENCE_CONTENTION"
  | "INVOICE_CONFLICT"
  | "IDEMPOTENCY_CONFLICT"
  | "AUTHORITY_CONFLICT"
  | "UNKNOWN_TRANSACTION_CANCELLATION";

export class SalesInvoiceIssueTransactionError extends Error {
  constructor(public readonly failure: SalesInvoiceIssueTransactionFailure) {
    super(`Sales Invoice issue transaction failed: ${failure}`);
    this.name = "SalesInvoiceIssueTransactionError";
  }
}

const isConditionalFailure = (error: unknown): boolean =>
  error instanceof ConditionalCheckFailedException ||
  (error as { name?: string } | undefined)?.name ===
    "ConditionalCheckFailedException";

const toPersistenceLine = (
  currency: string,
  line: SalesInvoice["lines"][number],
  binding?: SalesCalculationBinding,
) => {
  const { subtotal, taxAmount, total, ...attributes } = line;
  return {
    ...attributes,
    subtotalMinor: subtotal === null ? null : SalesInvoiceCalculator.toMinorUnits(currency, subtotal, binding),
    taxAmountMinor: taxAmount === null ? null : SalesInvoiceCalculator.toMinorUnits(currency, taxAmount, binding),
    totalMinor: total === null ? null : SalesInvoiceCalculator.toMinorUnits(currency, total, binding),
  };
};

const toLine = (
  currency: string,
  line: z.infer<typeof SalesDraftLinePersistenceSchema> | z.infer<typeof SalesIssuedLinePersistenceSchema>,
  binding?: SalesCalculationBinding,
): SalesDraftInvoiceLine | z.infer<typeof SalesInvoiceLineSchema> => {
  const { subtotalMinor, taxAmountMinor, totalMinor, ...attributes } = line;
  const values = {
    ...attributes,
    subtotal: subtotalMinor === null ? null : SalesInvoiceCalculator.fromMinorUnits(currency, subtotalMinor, binding),
    taxAmount: taxAmountMinor === null ? null : SalesInvoiceCalculator.fromMinorUnits(currency, taxAmountMinor, binding),
    total: totalMinor === null ? null : SalesInvoiceCalculator.fromMinorUnits(currency, totalMinor, binding),
  };
  return "taxResolution" in line && line.taxResolution === "PENDING_RULE_TTC"
    ? SalesPendingInclusiveDraftLineSchema.parse(values)
    : "taxResolution" in line && line.taxResolution === "PENDING_RULE"
      ? SalesPendingRuleDraftLineSchema.parse(values)
      : SalesResolvedDraftLineSchema.parse(values);
};

const toInvoice = (item: SalesInvoiceItem): SalesInvoice =>
  SalesInvoiceSchema.parse({
    ...authorityMetadata(item),
    draftSave: item.draftSave,
    draftIssueDate: item.draftIssueDate,
    id: item.id,
    status: item.status,
    ...(item.status === "DRAFT" ? { taxResolution: item.taxResolution } : {}),
    currency: item.currency,
    customerId: item.customerId,
    customerSnapshot: item.customerSnapshot,
    lines: item.lines
      .map((line) => toLine(item.currency, line, item.calculationBinding))
      .sort((left, right) => left.position - right.position),
    subtotal: item.subtotalMinor === null ? null : SalesInvoiceCalculator.fromMinorUnits(
      item.currency, item.subtotalMinor, item.calculationBinding,
    ),
    taxTotal: item.taxTotalMinor === null ? null : SalesInvoiceCalculator.fromMinorUnits(
      item.currency, item.taxTotalMinor, item.calculationBinding,
    ),
    total: item.totalMinor === null ? null : SalesInvoiceCalculator.fromMinorUnits(
      item.currency, item.totalMinor, item.calculationBinding,
    ),
    lineCount: item.lineCount,
    version: item.version,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    ...(item.status === "ISSUED"
      ? {
          invoiceNumber: item.invoiceNumber,
          issueDate: item.issueDate,
          issuedAt: item.issuedAt,
        }
      : {}),
  });

const toSummary = (
  item: z.infer<typeof SalesInvoiceSummaryItemSchema>,
): SalesInvoiceSummary =>
  SalesInvoiceSummarySchema.parse({
    id: item.id,
    status: item.status,
    ...(item.status === "DRAFT" ? { taxResolution: item.taxResolution } : {}),
    currency: item.currency,
    customerId: item.customerId,
    customerName: item.customerSnapshot?.name,
    subtotal: item.subtotalMinor === null ? null : SalesInvoiceCalculator.fromMinorUnits(
      item.currency, item.subtotalMinor, item.calculationBinding,
    ),
    taxTotal: item.taxTotalMinor === null ? null : SalesInvoiceCalculator.fromMinorUnits(
      item.currency, item.taxTotalMinor, item.calculationBinding,
    ),
    total: item.totalMinor === null ? null : SalesInvoiceCalculator.fromMinorUnits(
      item.currency, item.totalMinor, item.calculationBinding,
    ),
    lineCount: item.lineCount,
    version: item.version,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    ...(item.status === "ISSUED"
      ? {
          invoiceNumber: item.invoiceNumber,
          issueDate: item.issueDate,
        }
      : {}),
  });

const decodeCursor = (
  cursor: string | undefined,
  orgId: string,
): Record<string, AttributeValue> | undefined => {
  if (!cursor) return undefined;
  try {
    const decoded = JSON.parse(Buffer.from(cursor, "base64").toString("utf8"));
    if (!decoded || typeof decoded !== "object" || Array.isArray(decoded)) {
      throw new Error("Invalid cursor payload");
    }
    const key = unmarshall(decoded);
    if (
      key.PK !== KeyFactory.orgKey(orgId) ||
      typeof key.SK !== "string" ||
      !key.SK.startsWith(KeyFactory.salesInvoicePrefix())
    ) {
      throw new Error("Cursor is outside the invoice collection");
    }
    return decoded;
  } catch {
    throw new AppError(400, "ERROR_INVALID_CURSOR");
  }
};

const encodeCursor = (
  key: Record<string, unknown> | undefined,
): string | undefined =>
  key ? Buffer.from(JSON.stringify(key)).toString("base64") : undefined;

export class SalesInvoiceRepository {
  static buildItem(
    orgId: string,
    invoice: SalesInvoice,
    issuedByUserId?: string,
  ): SalesInvoiceItem {
    const built = SalesInvoiceItemSchema.parse({
      PK: KeyFactory.orgKey(orgId),
      SK: KeyFactory.salesInvoiceSK(invoice.id),
      entityType: "SALES_INVOICE",
      orgId,
      ...authorityMetadata(invoice),
      ...(invoice.draftSave ? { draftSave: invoice.draftSave } : {}),
      ...(invoice.draftIssueDate ? { draftIssueDate: invoice.draftIssueDate } : {}),
      id: invoice.id,
      status: invoice.status,
      ...(invoice.status === "DRAFT" && invoice.taxResolution ? { taxResolution: invoice.taxResolution } : {}),
      currency: invoice.currency,
      customerId: invoice.customerId,
      customerSnapshot: invoice.customerSnapshot,
      lines: invoice.lines.map((line) =>
        toPersistenceLine(invoice.currency, line, invoice.calculationBinding),
      ),
      subtotalMinor: invoice.subtotal === null ? null : SalesInvoiceCalculator.toMinorUnits(
        invoice.currency, invoice.subtotal, invoice.calculationBinding,
      ),
      taxTotalMinor: invoice.taxTotal === null ? null : SalesInvoiceCalculator.toMinorUnits(
        invoice.currency, invoice.taxTotal, invoice.calculationBinding,
      ),
      totalMinor: invoice.total === null ? null : SalesInvoiceCalculator.toMinorUnits(
        invoice.currency, invoice.total, invoice.calculationBinding,
      ),
      lineCount: invoice.lineCount,
      version: invoice.version,
      createdAt: invoice.createdAt,
      updatedAt: invoice.updatedAt,
      ...(invoice.status === "ISSUED"
        ? {
            invoiceNumber: invoice.invoiceNumber,
            issueDate: invoice.issueDate,
            issuedAt: invoice.issuedAt,
            issuedByUserId,
          }
        : {}),
    });
    if (invoice.calculationBinding) admission(built, 358400);
    return built;
  }

  static async create(orgId: string, invoice: SalesInvoice): Promise<void> {
    await this.put(
      this.buildItem(orgId, invoice),
      "attribute_not_exists(PK) AND attribute_not_exists(SK)",
    );
  }

  static async get(
    orgId: string,
    invoiceId: string,
    strictFiscal = false,
  ): Promise<SalesInvoice | undefined> {
    const result = await dynamoClient.send(
      new GetItemCommand({
        TableName: config.TABLE_NAME,
        Key: {
          PK: { S: KeyFactory.orgKey(orgId) },
          SK: { S: KeyFactory.salesInvoiceSK(invoiceId) },
        },
        ConsistentRead: true,
      }),
    );
    if (!result.Item) return undefined;
    const raw = unmarshall(result.Item);
    const item = SalesInvoiceItemSchema.parse(raw);
    if (
      strictFiscal &&
      (canonical(clean(raw)) !== canonical(clean(item)) ||
        [
          item.subtotalMinor,
          item.taxTotalMinor,
          item.totalMinor,
          ...item.lines.flatMap((l) => [
            l.subtotalMinor,
            l.taxAmountMinor,
            l.totalMinor,
          ]),
        ].some((v) => v === null || !/^(0|[1-9]\d*)$/.test(v)))
    )
      throw new AppError(409, "SALES_TREATMENT_SOURCE_CONFLICT");
    if (item.orgId !== orgId || item.id !== invoiceId) return undefined;
    return toInvoice(item);
  }

  static async list(
    orgId: string,
    input: { limit?: number; cursor?: string },
  ): Promise<SalesInvoiceListResponse> {
    const result = await dynamoClient.send(
      new QueryCommand({
        TableName: config.TABLE_NAME,
        KeyConditionExpression: "PK = :pk AND begins_with(SK, :prefix)",
        ExpressionAttributeNames: {
          "#status": "status",
          "#version": "version",
        },
        ExpressionAttributeValues: marshall({
          ":pk": KeyFactory.orgKey(orgId),
          ":prefix": KeyFactory.salesInvoicePrefix(),
        }),
        ProjectionExpression:
          "PK, SK, entityType, orgId, id, #status, taxResolution, currency, customerId, customerSnapshot, subtotalMinor, taxTotalMinor, totalMinor, lineCount, #version, createdAt, updatedAt, invoiceNumber, issueDate, issuedAt, issuedByUserId",
        Limit: input.limit ?? 50,
        ExclusiveStartKey: decodeCursor(input.cursor, orgId),
        ScanIndexForward: true,
      }),
    );

    return {
      items: (result.Items ?? [])
        .map((raw) => SalesInvoiceSummaryItemSchema.parse(unmarshall(raw)))
        .filter(
          (item) =>
            item.orgId === orgId &&
            item.PK === KeyFactory.orgKey(orgId) &&
            item.SK === KeyFactory.salesInvoiceSK(item.id),
        )
        .map(toSummary),
      nextCursor: encodeCursor(result.LastEvaluatedKey),
    };
  }

  static async update(
    orgId: string,
    invoice: SalesInvoice,
    expectedVersion: number,
  ): Promise<void> {
    await this.put(
      this.buildItem(orgId, invoice),
      "#entityType = :entityType AND #version = :expectedVersion",
      {
        "#entityType": "entityType",
        "#version": "version",
      },
      {
        ":entityType": { S: "SALES_INVOICE" },
        ":expectedVersion": { N: String(expectedVersion) },
      },
    );
  }

  static async getSequence(
    orgId: string,
  ): Promise<{ exists: boolean; lastValue: string }> {
    const result = await dynamoClient.send(
      new GetItemCommand({
        TableName: config.TABLE_NAME,
        Key: marshall({
          PK: KeyFactory.orgKey(orgId),
          SK: KeyFactory.salesInvoiceSequenceSK(),
        }),
        ConsistentRead: true,
      }),
    );
    if (!result.Item) return { exists: false, lastValue: "0" };
    const item = SalesInvoiceSequenceItemSchema.parse(unmarshall(result.Item));
    if (item.orgId !== orgId)
      throw new Error("SALES Invoice sequence tenant mismatch");
    return { exists: true, lastValue: item.lastValue };
  }

  static async getIssueIdempotency(
    orgId: string,
    clientRequestId: string,
  ): Promise<SalesInvoiceIssueIdempotencyRecord | undefined> {
    const result = await dynamoClient.send(
      new GetItemCommand({
        TableName: config.TABLE_NAME,
        Key: marshall({
          PK: KeyFactory.orgKey(orgId),
          SK: KeyFactory.salesInvoiceIssueIdempotencySK(clientRequestId),
        }),
        ConsistentRead: true,
      }),
    );
    if (!result.Item) return undefined;
    const record = SalesInvoiceIssueIdempotencyItemSchema.parse(
      unmarshall(result.Item),
    );
    if (record.orgId !== orgId || record.clientRequestId !== clientRequestId) {
      throw new Error("SALES Invoice idempotency tenant mismatch");
    }
    return record;
  }

  static treatmentDraftCheck(
    orgId: string,
    invoiceId: string,
    expectedVersion: number,
  ): TransactWriteItem {
    return {
      ConditionCheck: {
        TableName: config.TABLE_NAME,
        Key: marshall({
          PK: KeyFactory.orgKey(orgId),
          SK: KeyFactory.salesInvoiceSK(invoiceId),
        }),
        ConditionExpression:
          "entityType = :type AND orgId = :org AND #status = :draft AND #version = :version",
        ExpressionAttributeNames: {
          "#status": "status",
          "#version": "version",
        },
        ExpressionAttributeValues: marshall({
          ":type": "SALES_INVOICE",
          ":org": orgId,
          ":draft": "DRAFT",
          ":version": expectedVersion,
        }),
      },
    };
  }

  static async issueAtomically(input: {
    orgId: string;
    invoice: SalesIssuedInvoice;
    issuedByUserId: string;
    clientRequestId: string;
    originalExpectedVersion: number;
    previousSequenceExists: boolean;
    previousSequenceValue: string;
    nextSequenceValue: string;
    authorityChecks?: TransactWriteItem[];
    treatmentChecks?: TransactWriteItem[];
  }): Promise<void> {
    {
      verifyIssuedAuthority(input.invoice, input.orgId);
      verifyTreatmentBinding(input.invoice, input.orgId);
      if (
        !(input.invoice.lineTreatmentSnapshot ? [1, 2, 3] : [0]).includes(input.treatmentChecks?.length ?? 0)
      )
        throw new AppError(409, "SALES_TREATMENT_CHECKS_REQUIRED");
      if (input.authorityChecks?.length !== 2)
        throw new AppError(409, "SALES_AUTHORITY_CHECKS_REQUIRED");
    }
    const sequence = SalesInvoiceSequenceItemSchema.parse({
      PK: KeyFactory.orgKey(input.orgId),
      SK: KeyFactory.salesInvoiceSequenceSK(),
      entityType: "SALES_INVOICE_SEQUENCE",
      orgId: input.orgId,
      lastValue: input.nextSequenceValue,
      updatedAt: input.invoice.issuedAt,
    });
    const idempotency = SalesInvoiceIssueIdempotencyItemSchema.parse({
      PK: KeyFactory.orgKey(input.orgId),
      SK: KeyFactory.salesInvoiceIssueIdempotencySK(input.clientRequestId),
      entityType: "SALES_INVOICE_ISSUE_IDEMPOTENCY",
      orgId: input.orgId,
      issuanceAuthorityDigest: input.invoice.issuanceAuthorityDigest,
      lineTreatmentDigest: input.invoice.lineTreatmentDigest,
      treatmentReviewReference: input.invoice.treatmentReviewReference,
      clientRequestId: input.clientRequestId,
      invoiceId: input.invoice.id,
      issueDate: input.invoice.issueDate,
      originalExpectedVersion: input.originalExpectedVersion,
      invoiceNumber: input.invoice.invoiceNumber,
      createdAt: input.invoice.issuedAt,
    });
    const sequenceCondition = !input.previousSequenceExists
      ? "attribute_not_exists(PK) AND attribute_not_exists(SK)"
      : "#entityType = :sequenceType AND lastValue = :previousValue";

    try {
      admission(
        this.buildItem(input.orgId, input.invoice, input.issuedByUserId),
        358400,
      );
      admission(idempotency, 8192);
      await dynamoClient.send(
        new TransactWriteItemsCommand({
          TransactItems: [
            {
              Put: {
                TableName: config.TABLE_NAME,
                Item: marshall(sequence),
                ConditionExpression: sequenceCondition,
                ...(!input.previousSequenceExists
                  ? {}
                  : {
                      ExpressionAttributeNames: { "#entityType": "entityType" },
                      ExpressionAttributeValues: marshall({
                        ":sequenceType": "SALES_INVOICE_SEQUENCE",
                        ":previousValue": input.previousSequenceValue,
                      }),
                    }),
              },
            },
            {
              Put: {
                TableName: config.TABLE_NAME,
                Item: marshall(
                  this.buildItem(
                    input.orgId,
                    input.invoice,
                    input.issuedByUserId,
                  ),
                  { removeUndefinedValues: true },
                ),
                ConditionExpression:
                  "#entityType = :invoiceType AND #status = :draft AND #version = :expectedVersion",
                ExpressionAttributeNames: {
                  "#entityType": "entityType",
                  "#status": "status",
                  "#version": "version",
                },
                ExpressionAttributeValues: marshall({
                  ":invoiceType": "SALES_INVOICE",
                  ":draft": "DRAFT",
                  ":expectedVersion": input.originalExpectedVersion,
                }),
              },
            },
            {
              Put: {
                TableName: config.TABLE_NAME,
                Item: marshall(idempotency, { removeUndefinedValues: true }),
                ConditionExpression:
                  "attribute_not_exists(PK) AND attribute_not_exists(SK)",
              },
            },
            ...(input.authorityChecks ?? []),
            ...(input.treatmentChecks ?? []),
          ],
        }),
      );
    } catch (error) {
      const transactionError = error as {
        name?: string;
        CancellationReasons?: Array<{ Code?: string }>;
      };
      if (transactionError.name !== "TransactionCanceledException") throw error;
      const failedIndex = transactionError.CancellationReasons?.findIndex(
        (reason) => reason.Code === "ConditionalCheckFailed",
      );
      const failure: SalesInvoiceIssueTransactionFailure =
        failedIndex !== undefined && failedIndex >= 3
          ? "AUTHORITY_CONFLICT"
          : failedIndex === 0
            ? "SEQUENCE_CONTENTION"
            : failedIndex === 1
              ? "INVOICE_CONFLICT"
              : failedIndex === 2
                ? "IDEMPOTENCY_CONFLICT"
                : "UNKNOWN_TRANSACTION_CANCELLATION";
      throw new SalesInvoiceIssueTransactionError(failure);
    }
  }

  private static async put(
    item: SalesInvoiceItem,
    conditionExpression: string,
    expressionAttributeNames?: Record<string, string>,
    expressionAttributeValues?: Record<string, AttributeValue>,
  ): Promise<void> {
    try {
      await dynamoClient.send(
        new PutItemCommand({
          TableName: config.TABLE_NAME,
          Item: marshall(item, { removeUndefinedValues: true }),
          ConditionExpression: conditionExpression,
          ExpressionAttributeNames: expressionAttributeNames,
          ExpressionAttributeValues: expressionAttributeValues,
        }),
      );
    } catch (error) {
      if (isConditionalFailure(error)) {
        throw new SalesInvoiceWriteConflictError();
      }
      throw error;
    }
  }
}

function authorityMetadata(value: {
  calculationBinding?: unknown;
  issuanceAuthoritySnapshot?: unknown;
  issuanceAuthorityDigest?: string;
  lineTreatmentSnapshot?: unknown;
  lineTreatmentDigest?: string;
  treatmentReviewReference?: string;
}) {
  return Object.fromEntries(
    Object.entries({
      calculationBinding: value.calculationBinding,
      issuanceAuthoritySnapshot: value.issuanceAuthoritySnapshot,
      issuanceAuthorityDigest: value.issuanceAuthorityDigest,
      lineTreatmentSnapshot: value.lineTreatmentSnapshot,
      lineTreatmentDigest: value.lineTreatmentDigest,
      treatmentReviewReference: value.treatmentReviewReference,
    }).filter(([, v]) => v !== undefined),
  );
}
