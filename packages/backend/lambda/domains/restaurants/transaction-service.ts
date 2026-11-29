import { readCompanyFiscalProfile } from "@/lambda/shared/authority/fiscal-profiles/company-profile";
import {
  calculateRestaurantFiscalLine,
  resolveRestaurantFiscalTreatment,
} from "./fiscal-treatment";
import { config } from "@/lambda/shared/dynamo-client";
import { RestaurantServiceAccess } from "./service-access";
import { RestaurantPreparationService as Preparation } from "./preparation-service";
import { ResponsibleStaff } from "./responsible-staff";
import { InventorySales } from "./inventory-sales";
import { InventoryEffects } from "./inventory-effects";
import {
  EMPTY_DRAFT_REASON,
  pureEmptyDraftHeader,
  qualifyPureEmptyDraft,
} from "./empty-draft";
import { randomUUID } from "crypto";
import { TransactWriteItem } from "@aws-sdk/client-dynamodb";
import { marshall } from "@aws-sdk/util-dynamodb";
import * as contracts from "@liass-ohada/shared/restaurants";
import { restaurantQuantityAmountMinor } from "@liass-ohada/shared/restaurant-quantity";
import { KeyFactory as K } from "@/lambda/shared/key-builder";
import { AppError } from "@/lambda/shared/app-error";
import {
  RestaurantKind,
  RestaurantParents,
  entitySK,
  entityTypes,
} from "./restaurant-model";
import {
  RestaurantsRepository,
  RestaurantSnapshot,
} from "./restaurant-repository";
import { restaurantsTableName } from "./restaurant-storage";
import {
  RestaurantTransactionsRepository as R,
  transactionFingerprint as fingerprint,
} from "./transaction-repository";
import {
  TransactionKey,
  TransactionKind,
  TransactionRow,
  TransactionScope,
} from "./transaction-model";

export interface RestaurantTransactionContext extends TransactionScope {
  actorId: string;
}
export const transactionRequestSchemas: {
  OPEN_SESSION: typeof contracts.OpenGuestSessionRequestSchema;
  CLOSE_SESSION: typeof contracts.CloseGuestSessionRequestSchema;
  REPLACE_RESPONSIBLE_STAFF: typeof contracts.ReplaceGuestSessionResponsibleStaffRequestSchema;
  CREATE_ORDER: typeof contracts.CreateRestaurantOrderRequestSchema;
  ADD_ITEM: typeof contracts.AddRestaurantDraftItemRequestSchema;
  EDIT_ITEM: typeof contracts.EditRestaurantDraftItemRequestSchema;
  CANCEL_ITEM: typeof contracts.CancelRestaurantItemRequestSchema;
  SUBMIT_ORDER: typeof contracts.SubmitRestaurantOrderRequestSchema;
  CANCEL_ORDER: typeof contracts.CancelRestaurantOrderRequestSchema;
  CLOSE_ORDER: typeof contracts.CloseRestaurantOrderRequestSchema;
} = {
  OPEN_SESSION: contracts.OpenGuestSessionRequestSchema,
  CLOSE_SESSION: contracts.CloseGuestSessionRequestSchema,
  REPLACE_RESPONSIBLE_STAFF:
    contracts.ReplaceGuestSessionResponsibleStaffRequestSchema,
  CREATE_ORDER: contracts.CreateRestaurantOrderRequestSchema,
  ADD_ITEM: contracts.AddRestaurantDraftItemRequestSchema,
  EDIT_ITEM: contracts.EditRestaurantDraftItemRequestSchema,
  CANCEL_ITEM: contracts.CancelRestaurantItemRequestSchema,
  SUBMIT_ORDER: contracts.SubmitRestaurantOrderRequestSchema,
  CANCEL_ORDER: contracts.CancelRestaurantOrderRequestSchema,
  CLOSE_ORDER: contracts.CloseRestaurantOrderRequestSchema,
} as const;
export type RestaurantTransactionCommand =
  keyof typeof transactionRequestSchemas;
type Business =
  | contracts.GuestSession
  | contracts.RestaurantOrder
  | contracts.RestaurantOrderItem;
const fail = (code = "RESTAURANTS_TRANSACTION_STATE", status = 409): never => {
  throw new AppError(status, code);
};
const safeMoney = (value: bigint): number =>
  value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER)
    ? fail("RESTAURANTS_TRANSACTION_MONEY", 400)
    : Number(value);
const meta = (pk: string): TransactionKey => ({
  PK: pk,
  SK: K.restaurantTransactionMetaSK(),
});
const day = (t: string) => t.slice(0, 10).replace(/-/g, "");

/** Called only after the existing tenant/ProductAccess/command-permission wrapper authorizes the request. */
export class RestaurantTransactionsService {
  static async session(scope: TransactionScope, id: string) {
    const row = await R.get(
      scope,
      meta(K.restaurantSessionPK(scope.orgId, scope.outletId, id)),
      "SESSION",
    );
    if (
      !row ||
      !("guestSessionId" in row.data) ||
      row.data.guestSessionId !== id
    )
      return fail("RESTAURANTS_NOT_FOUND", 404);
    return row as TransactionRow & { data: contracts.GuestSession };
  }
  static async order(scope: TransactionScope, id: string) {
    const row = await R.get(
      scope,
      meta(K.restaurantOrderPK(scope.orgId, scope.outletId, id)),
      "ORDER",
    );
    if (!row || !("orderId" in row.data) || row.data.orderId !== id)
      return fail("RESTAURANTS_NOT_FOUND", 404);
    if ("acceptedLineCount" in row.data && row.data.acceptedLineCount)
      await InventorySales.resume(scope, id);
    return row as TransactionRow & { data: contracts.RestaurantOrder };
  }
  static async line(scope: TransactionScope, orderId: string, itemId: string) {
    const row = await R.get(
      scope,
      {
        PK: K.restaurantOrderPK(scope.orgId, scope.outletId, orderId),
        SK: K.restaurantOrderItemSK(itemId),
      },
      "LINE",
    );
    if (
      !row ||
      !("itemId" in row.data) ||
      row.data.itemId !== itemId ||
      row.data.orderId !== orderId
    )
      return fail("RESTAURANTS_NOT_FOUND", 404);
    return row as TransactionRow & { data: contracts.RestaurantOrderItem };
  }
  static async activeTable(scope: TransactionScope, tableId: string) {
    const row = await R.get(
      scope,
      {
        PK: K.restaurantOccupancyPK(scope.orgId, scope.outletId, tableId),
        SK: K.restaurantOccupancySK(),
      },
      "OCCUPANCY",
    );
    if (!row) return { data: null };
    if (
      !("guestSessionId" in row.data) ||
      !("areaId" in row.data) ||
      row.data.tableId !== tableId
    )
      return fail("RESTAURANTS_TRANSACTION_INTEGRITY");
    const session = await this.session(scope, row.data.guestSessionId);
    if (
      session.data.tableId !== tableId ||
      session.data.areaId !== row.data.areaId ||
      session.data.status !== "OPEN"
    )
      return fail("RESTAURANTS_TRANSACTION_INTEGRITY");
    return { data: session.data };
  }
  private static async config(
    scope: TransactionScope,
    checks: Map<string, RestaurantSnapshot>,
    kind: RestaurantKind,
    parents: RestaurantParents,
    id?: string,
  ) {
    const sk = entitySK(kind, parents, id);
    const cached = checks.get(sk);
    if (cached) return cached;
    const row = await RestaurantsRepository.get(scope.orgId, kind, parents, id);
    if (!row) return fail("RESTAURANTS_NOT_FOUND", 404);
    if (!row.data.isActive) return fail("RESTAURANTS_PARENT_INACTIVE");
    const raced = checks.get(sk);
    if (raced && raced.data.version !== row.data.version)
      return fail("RESTAURANTS_CONFIGURATION_CHANGED");
    checks.set(sk, row);
    return row;
  }
  private static async foundation(
    scope: TransactionScope,
    checks: Map<string, RestaurantSnapshot>,
  ) {
    const root = await this.config(scope, checks, "restaurant", {});
    const outlet = await this.config(
      scope,
      checks,
      "outlet",
      {},
      scope.outletId,
    );
    if (
      !("restaurantId" in outlet.data) ||
      outlet.data.restaurantId !== root.data.id
    )
      return fail("RESTAURANTS_NOT_FOUND", 404);
    const menu = await this.config(scope, checks, "menu", {
      outletId: scope.outletId,
    });
    if (!("currency" in menu.data) || menu.data.outletId !== scope.outletId)
      return fail("RESTAURANTS_NOT_FOUND", 404);
    return menu as RestaurantSnapshot & { data: contracts.Menu };
  }
  private static async prepareLine(
    ctx: RestaurantTransactionContext,
    checks: Map<string, RestaurantSnapshot>,
    orderId: string,
    selected: {
      itemId: string;
      expectedVersion: number;
      fiscalException?: { group: "B" | "C" | "D"; evidenceReference: string };
      specificTaxMinor?: number;
      specificTaxKind?: "SPECIFIC";
    },
    menu: RestaurantSnapshot & { data: contracts.Menu },
    currency: string,
    now: string,
    submissionId: string,
    companyTax: Awaited<ReturnType<typeof readCompanyFiscalProfile>>,
    draft?: TransactionRow & { data: contracts.RestaurantOrderItem },
  ) {
    const line = draft ?? (await this.line(ctx, orderId, selected.itemId));
    if (
      line.data.status !== "DRAFT" ||
      line.data.version !== selected.expectedVersion
    )
      return fail("RESTAURANTS_WRITE_CONFLICT");
    const category = await this.config(
      ctx,
      checks,
      "category",
      { outletId: ctx.outletId },
      line.data.categoryId,
    );
    const item = await this.config(
      ctx,
      checks,
      "item",
      { outletId: ctx.outletId, categoryId: line.data.categoryId },
      line.data.menuItemId,
    );
    if (
      !("menuId" in category.data) ||
      category.data.menuId !== menu.data.id ||
      !("price" in item.data) ||
      item.data.menuId !== menu.data.id ||
      item.data.version !== line.data.expectedMenuItemVersion ||
      item.data.availability !== "AVAILABLE"
    )
      return fail("RESTAURANTS_CONFIGURATION_CHANGED");
    if (item.data.price.currency !== currency)
      return fail("RESTAURANTS_CURRENCY_MISMATCH", 400);
    const station = item.data.preparationStationId
      ? await this.config(
          ctx,
          checks,
          "station",
          { outletId: ctx.outletId },
          item.data.preparationStationId,
        )
      : undefined;
    let amount: number;
    try {
      amount = restaurantQuantityAmountMinor(
        item.data.price.amountMinor,
        line.data.quantity,
      );
    } catch {
      return fail("RESTAURANTS_TRANSACTION_MONEY", 400);
    }
    if (currency !== "XOF")
      return fail("RESTAURANTS_FISCAL_CURRENCY_UNSUPPORTED", 422);
    let treatment: ReturnType<typeof resolveRestaurantFiscalTreatment>;
    let amounts: ReturnType<typeof calculateRestaurantFiscalLine>;
    let specificTaxMinor = selected.specificTaxMinor;
    try {
      if (item.data.specificTaxUnitMinor !== undefined) {
        const configured = restaurantQuantityAmountMinor(item.data.specificTaxUnitMinor, line.data.quantity);
        if (specificTaxMinor !== undefined && specificTaxMinor !== configured)
          return fail("RESTAURANTS_FISCAL_TREATMENT_UNSUPPORTED", 422);
        specificTaxMinor = configured;
      }
      treatment = resolveRestaurantFiscalTreatment({
        classification: item.data.fiscalClassification,
        company: companyTax,
        exception: selected.fiscalException,
      });
      amounts = calculateRestaurantFiscalLine({
        priceTtcMinor: amount,
        specificTaxMinor,
        treatment,
      });
    } catch {
      return fail("RESTAURANTS_FISCAL_TREATMENT_UNSUPPORTED", 422);
    }
    const snapshot = contracts.AcceptedSaleSnapshotSchema.parse({
      menuItemId: item.data.id,
      categoryId: line.data.categoryId,
      menuId: menu.data.id,
      itemVersion: item.data.version,
      categoryVersion: category.data.version,
      menuVersion: menu.data.version,
      name: item.data.name,
      stationId: item.data.preparationStationId,
      stationVersion: station?.data.version,
      quantity: line.data.quantity,
      unitPriceMinor: item.data.price.amountMinor,
      grossMinor: amount,
      subtotalMinor: amounts.netMinor,
      discountMinor: 0,
      taxMinor: amounts.taxMinor,
      ...(specificTaxMinor !== undefined ? {
        specificTaxMinor,
        specificTaxKind: "SPECIFIC",
      } : {}),
      fiscalTreatment: treatment,
      lineTotalMinor: amounts.totalMinor,
      currency: currency,
      acceptedAt: now,
      acceptedBy: ctx.actorId,
      submissionId,
    });

    return { line, snapshot, amount: amounts.totalMinor };
  }
  private static editable(
    order: contracts.RestaurantOrder,
    expectedVersion: number,
  ) {
    if (order.version !== expectedVersion)
      return fail("RESTAURANTS_WRITE_CONFLICT");
    if (order.status !== "DRAFT" && order.status !== "SUBMITTED") return fail();
  }
  /** Technical staging only: no persistence, audit, due or preparation. */
  static stageGuestOrder(
    ctx: RestaurantTransactionContext,
    session: contracts.GuestSession,
    orderId: string,
    lines: {
      itemId: string;
      menuItemId: string;
      categoryId: string;
      quantity: number;
      notes: string;
      expectedMenuItemVersion: number;
    }[],
    waiterId?: string,
  ) {
    const createdAt = new Date().toISOString();
    const order = contracts.RestaurantOrderSchema.parse({
      orgId: ctx.orgId,
      outletId: ctx.outletId,
      schemaVersion: 1,
      orderId,
      orderType: "DINE_IN",
      guestSessionId: session.guestSessionId,
      tableId: session.tableId,
      status: "DRAFT",
      currency: session.currency,
      createdAt,
      createdBy: ctx.actorId,
      waiterId,
      outstandingWorkCount: 0,
      version: 1,
      financialRevision: 0,
      lineCount: lines.length,
      acceptedLineCount: 0,
      draftLineCount: lines.length,
      dueMinor: 0,
      paidMinor: 0,
      reservedMinor: 0,
      pendingPaymentCount: 0,
    });
    return {
      order,
      lines: lines.map((entry) =>
        contracts.RestaurantOrderItemSchema.parse({
          orgId: ctx.orgId,
          outletId: ctx.outletId,
          ...entry,
          schemaVersion: 1,
          orderId,
          status: "DRAFT",
          version: 1,
          createdAt,
        }),
      ),
    };
  }
  static async mutate(
    ctx: RestaurantTransactionContext,
    command: RestaurantTransactionCommand,
    input: unknown,
    ids: { sessionId?: string; orderId?: string; itemId?: string } = {},
    guestApproval?: {
      actions: TransactWriteItem[];
      direct?: (
        | { capability: string; bound?: never }
        | {
            bound: import("./guest-service").BoundGuestOrder;
            capability?: never;
          }
      ) & {
        stage: ReturnType<typeof RestaurantTransactionsService.stageGuestOrder>;
      };
      sessionId: string;
      expiresAt: string;
      policyVersion: number;
      lines: {
        itemId: string;
        menuItemId: string;
        categoryId: string;
        quantity: number;
        notes: string;
        expectedMenuItemVersion: number;
      }[];
    },
    openingAttempt = 0,
  ): Promise<{
    data: Business;
    firstItem?: contracts.RestaurantOrderItem;
    order?: contracts.RestaurantOrder;
  }> {
    if (guestApproval && command !== "SUBMIT_ORDER")
      throw new Error("Invalid approval boundary");
    const startedAt = Date.now();
    contracts.RestaurantIdSchema.parse(ctx.outletId);
    const request = transactionRequestSchemas[command].parse(input);
    let firstItem: contracts.RestaurantOrderItem | undefined;
    let resolvedOrder: contracts.RestaurantOrder | undefined;
    let technicalResolution = false;
    const outcome = (data: Business) => ({
      data,
      ...(firstItem ? { firstItem } : {}),
      ...(resolvedOrder ? { order: resolvedOrder } : {}),
    });
    const owner =
      command === "OPEN_SESSION" || command === "CREATE_ORDER"
        ? "NEW"
        : ["CLOSE_SESSION", "REPLACE_RESPONSIBLE_STAFF"].includes(command)
          ? contracts.RestaurantIdSchema.parse(ids.sessionId)
          : contracts.RestaurantIdSchema.parse(ids.orderId);
    const hash = fingerprint([
      ctx.orgId,
      ctx.outletId,
      command,
      owner,
      request.clientRequestId,
    ]);
    const intent = fingerprint([ctx.actorId, command, ids, request]);
    const commandKey = {
      PK: K.restaurantTransactionCommandPK(
        ctx.orgId,
        ctx.outletId,
        command,
        owner,
        hash,
      ),
      SK: K.restaurantTransactionCommandSK(owner, hash),
    };
    const serviceCommand = [
      "CREATE_ORDER",
      "ADD_ITEM",
      "EDIT_ITEM",
      "CANCEL_ITEM",
      "SUBMIT_ORDER",
    ].includes(command);
    const closureCommand =
      command === "CLOSE_ORDER" || command === "CLOSE_SESSION";
    const authorizeClosure = async () => {
      const access = await RestaurantServiceAccess.authorize(
        ctx,
        ctx.actorId,
        false,
        true,
      );
      if (
        !["OWNER", "MANAGER", "CASHIER", "WAITER"].includes(access.role ?? "")
      )
        return fail("DOMAIN_PERMISSION_REQUIRED", 403);
      return access;
    };
    const closureAccess = closureCommand ? await authorizeClosure() : undefined;
    let closureOrder:
      | Awaited<ReturnType<typeof RestaurantTransactionsService.order>>
      | undefined;
    let closureSession:
      | Awaited<ReturnType<typeof RestaurantTransactionsService.session>>
      | undefined;
    const authorizeClosureScope = async () => {
      if (!["CASHIER", "WAITER"].includes(closureAccess?.role ?? "")) return;
      if (command === "CLOSE_ORDER") {
        closureOrder = await this.order(ctx, owner);
        if (
          closureOrder.data.orderType !== "DINE_IN" ||
          !closureOrder.data.guestSessionId
        )
          return fail("RESTAURANTS_NOT_FOUND", 404);
        closureSession = await this.session(
          ctx,
          closureOrder.data.guestSessionId,
        );
        if (
          closureOrder.data.tableId !== closureSession.data.tableId ||
          closureOrder.data.currency !== closureSession.data.currency
        )
          return fail("RESTAURANTS_NOT_FOUND", 404);
      } else closureSession = await this.session(ctx, owner);
      if (
        closureAccess?.role === "WAITER" &&
        closureSession.data.responsibleStaffId !== ctx.actorId
      )
        return fail("DOMAIN_PERMISSION_REQUIRED", 403);
      // Do not require OPEN before replay: a lost final response must remain recoverable.
    };
    await authorizeClosureScope();
    const direct = guestApproval?.direct;
    const directVerified = direct
      ? direct.capability
        ? await (
            await import("./guest-service")
          ).GuestService.verify(direct.capability)
        : direct.bound
          ? await (
              await import("./guest-service")
            ).GuestService.verifyBound(direct.bound)
          : fail("RESTAURANTS_TRANSACTION_INTEGRITY")
      : undefined;
    if (direct) {
      if (!directVerified || !("principal" in directVerified))
        return fail("DOMAIN_PERMISSION_REQUIRED", 403);
      const p = directVerified.principal;
      if (
        !p.sessionId ||
        !p.rights.includes("ORDER_SUBMIT") ||
        directVerified.context.root.guestOrderingPolicy !== "DIRECT" ||
        p.orgId !== ctx.orgId ||
        p.outletId !== ctx.outletId ||
        p.sessionId !== guestApproval!.sessionId ||
        ctx.actorId !== "guest:" + p.guestHandle
      )
        return fail("DOMAIN_PERMISSION_REQUIRED", 403);
    }
    const replay = async (): Promise<Business | undefined> => {
      // DIRECT's atomic submission record owns durable replay; no second command authority.
      if (direct) return undefined;
      const row = await R.get(ctx, commandKey, "COMMAND");
      if (!row) return undefined;
      if (row.entityType !== "RESTAURANT_TRANSACTION_COMMAND")
        return fail("RESTAURANTS_TRANSACTION_INTEGRITY");
      if (
        !("lookupHash" in row.data) ||
        row.data.lookupHash !== hash ||
        row.data.commandKind !== command ||
        row.data.ownerId !== owner ||
        row.data.fingerprint !== intent
      )
        return fail("RESTAURANTS_IDEMPOTENCY_CONFLICT");
      // A draft-removal replay must never become an accepted-sale reversal grant.
      if (serviceAccess?.staffId && command === "CANCEL_ITEM") {
        const result = contracts.RestaurantOrderItemSchema.parse(
          row.data.result,
        );
        if (result.status !== "CANCELLED" || result.snapshot)
          return fail("DOMAIN_PERMISSION_REQUIRED", 403);
      }
      firstItem = row.data.firstItem;
      resolvedOrder = row.data.resolvedOrder;
      technicalResolution = row.data.technicalResolution ?? false;
      if (
        !technicalResolution &&
        ["SUBMIT_ORDER", "CANCEL_ITEM", "CANCEL_ORDER"].includes(command)
      )
        await InventorySales.resume(ctx, owner);
      return row.data.result;
    };
    const responsibleActor =
      command === "REPLACE_RESPONSIBLE_STAFF"
        ? await ResponsibleStaff.authorize(ctx, ctx.actorId)
        : undefined;
    const serviceAccess =
      (command === "OPEN_SESSION" || serviceCommand) && !direct
        ? await RestaurantServiceAccess.authorize(ctx, ctx.actorId)
        : undefined;
    let serviceOrder:
      | Awaited<ReturnType<typeof RestaurantTransactionsService.order>>
      | undefined;
    let serviceSession:
      | Awaited<ReturnType<typeof RestaurantTransactionsService.session>>
      | undefined;
    // Guest approval stages a draft only in memory. The existing acceptance branch
    // persists the canonical order, lines, effects and request transition together.
    let guestOrder:
      | (TransactionRow & { data: contracts.RestaurantOrder })
      | undefined;
    const guestLines = new Map<
      string,
      TransactionRow & { data: contracts.RestaurantOrderItem }
    >();
    if (guestApproval) {
      serviceSession = await this.session(ctx, guestApproval.sessionId);
      if (
        serviceSession.data.status !== "OPEN" ||
        serviceSession.data.orderCount >= 50
      )
        return fail();
      const staged =
        direct?.stage ??
        this.stageGuestOrder(
          ctx,
          serviceSession.data,
          owner,
          guestApproval.lines,
          serviceAccess?.staffId,
        );
      const data = staged.order;
      if (
        data.orgId !== ctx.orgId ||
        data.outletId !== ctx.outletId ||
        data.orderId !== owner ||
        data.guestSessionId !== guestApproval.sessionId ||
        data.tableId !== serviceSession.data.tableId ||
        data.status !== "DRAFT" ||
        data.version !== 1 ||
        data.createdBy !== ctx.actorId ||
        data.lineCount !== guestApproval.lines.length ||
        staged.lines.length !== guestApproval.lines.length
      )
        return fail();
      guestOrder = R.row(
        ctx,
        meta(K.restaurantOrderPK(ctx.orgId, ctx.outletId, owner)),
        "ORDER",
        data,
      ) as TransactionRow & { data: contracts.RestaurantOrder };
      for (let index = 0; index < staged.lines.length; index++) {
        const line = staged.lines[index],
          intent = guestApproval.lines[index];
        if (
          line.orgId !== ctx.orgId ||
          line.outletId !== ctx.outletId ||
          line.orderId !== owner ||
          line.status !== "DRAFT" ||
          line.version !== 1 ||
          line.itemId !== intent.itemId ||
          line.menuItemId !== intent.menuItemId ||
          line.categoryId !== intent.categoryId ||
          line.quantity !== intent.quantity ||
          line.notes !== intent.notes ||
          line.expectedMenuItemVersion !== intent.expectedMenuItemVersion
        )
          return fail();
        guestLines.set(
          line.itemId,
          R.row(
            ctx,
            { PK: guestOrder.PK, SK: K.restaurantOrderItemSK(line.itemId) },
            "LINE",
            line,
          ) as TransactionRow & { data: contracts.RestaurantOrderItem },
        );
      }
    }
    const authorizeOrderScope = async () => {
      if (!serviceAccess?.staffId || !serviceCommand) return;
      if (command === "CREATE_ORDER") {
        const req = contracts.CreateRestaurantOrderRequestSchema.parse(request);
        if (req.orderType !== "DINE_IN" || !req.guestSessionId)
          return fail("DOMAIN_PERMISSION_REQUIRED", 403);
        serviceSession = await this.session(ctx, req.guestSessionId);
      } else {
        serviceOrder = guestOrder ?? (await this.order(ctx, owner));
        if (
          serviceOrder.data.orderType !== "DINE_IN" ||
          !serviceOrder.data.guestSessionId
        )
          return fail("RESTAURANTS_NOT_FOUND", 404);
        serviceSession = await this.session(
          ctx,
          serviceOrder.data.guestSessionId,
        );
        if (serviceOrder.data.tableId !== serviceSession.data.tableId)
          return fail("RESTAURANTS_NOT_FOUND", 404);
      }
      if (serviceSession.data.status !== "OPEN")
        return fail("RESTAURANTS_NOT_FOUND", 404);
      if (serviceSession.data.finalBillId)
        return fail("RESTAURANTS_TRANSACTION_STATE");
    };
    await authorizeOrderScope();
    const prior = await replay();
    if (prior) {
      console.info("[RESTAURANTS_TRANSACTION]", {
        command,
        result: "REPLAYED",
        latencyMs: Date.now() - startedAt,
      });
      if (command === "OPEN_SESSION")
        await (
          await import("./guest-submissions")
        ).GuestSubmissions.continueOpening(
          contracts.GuestSessionSchema.parse(prior),
        );
      return {
        data: prior,
        ...(firstItem ? { firstItem } : {}),
        ...(resolvedOrder ? { order: resolvedOrder } : {}),
      };
    }
    if (
      closureAccess?.role === "CASHIER" &&
      closureSession?.data.status !== "OPEN"
    )
      return fail("RESTAURANTS_UNPAID_CLOSE");
    const now = new Date().toISOString(),
      commandId = randomUUID();
    const checks = new Map<string, RestaurantSnapshot>();
    const actions: TransactWriteItem[] = [
      ...(closureAccess?.actions ?? []),
      ...(command === "OPEN_SESSION" || serviceAccess?.staffId
        ? (serviceAccess?.actions ?? [])
        : []),
    ];
    if (direct) {
      actions.push({
        ConditionCheck: {
          TableName: config.PLATFORM_TABLE_NAME,
          Key: marshall({
            PK: K.orgKey(ctx.orgId),
            SK: K.productAccessSK("RESTAURANTS"),
          }),
          ConditionExpression:
            "entityType = :type AND orgId = :org AND productCode = :product AND #status = :active",
          ExpressionAttributeNames: { "#status": "status" },
          ExpressionAttributeValues: marshall({
            ":type": "PRODUCT_ACCESS",
            ":org": ctx.orgId,
            ":product": "RESTAURANTS",
            ":active": "ACTIVE",
          }),
        },
      });
    }
    const serviceGuardCount = actions.length;
    if (directVerified && "principal" in directVerified) {
      const p = directVerified.principal;
      await this.config(
        ctx,
        checks,
        "serviceArea",
        { outletId: ctx.outletId },
        p.areaId,
      );
      const table = await this.config(
        ctx,
        checks,
        "table",
        { outletId: ctx.outletId, serviceAreaId: p.areaId },
        p.tableId,
      );
      if (
        table.data.version !== directVerified.context.table.version ||
        table.qrRevoked ||
        table.qrToken !== directVerified.context.tableToken
      )
        return fail("DOMAIN_PERMISSION_REQUIRED", 403);
    }
    if (["CASHIER", "WAITER"].includes(closureAccess?.role ?? ""))
      await this.config(ctx, checks, "outlet", {}, ctx.outletId);
    if (serviceSession) {
      await this.config(ctx, checks, "outlet", {}, ctx.outletId);
      // Create and submit conditionally replace this same session below. Other
      // draft operations need a read guard to reject concurrent session closure.
      if (command !== "CREATE_ORDER" && command !== "SUBMIT_ORDER")
        actions.push({
          ConditionCheck: {
            TableName: restaurantsTableName(),
            Key: marshall({ PK: serviceSession.PK, SK: serviceSession.SK }),
            ...R.conditions(serviceSession),
          },
        });
    }
    const put = (
      kind: TransactionKind,
      key: TransactionKey,
      data: Parameters<typeof R.row>[3],
      previous?: TransactionRow,
    ) => {
      const row = R.row(ctx, key, kind, data);
      actions.push(R.put(row, previous));
      return row;
    };
    const reverseInventory = async (lines: contracts.RestaurantOrderItem[]) => {
      const reversal = await InventorySales.reversal(ctx, owner, lines);
      if (reversal.targets.length) {
        actions.push(
          ...InventoryEffects.stageSale(ctx, {
            orderId: owner,
            submissionId: commandId,
            actorId: ctx.actorId,
            committedAt: now,
            type: "SALE_REVERSAL",
            targets: reversal.targets,
            dependencies: reversal.dependencies,
            originalEvents: reversal.originalEvents,
          }),
        );
        put(
          "SUBMISSION",
          {
            PK: K.restaurantOrderPK(ctx.orgId, ctx.outletId, owner),
            SK: K.restaurantSubmissionSK(commandId),
          },
          {
            orderId: owner,
            submissionId: commandId,
            count: 1,
            fingerprint: intent,
            actorId: ctx.actorId,
            committedAt: now,
            inventoryType: "SALE_REVERSAL",
            inventoryTargets: reversal.targets,
            inventoryReversalOf: reversal.originals,
            inventoryEffectRef: { id: commandId, createdAt: now },
          },
        );
      }
    };
    const locator = (
      kind: TransactionKind,
      pk: string,
      target: contracts.GuestSession | contracts.RestaurantOrder,
      sk?: string,
    ) => {
      const session = "guestSessionId" in target && !("orderId" in target);
      const targetId = session
        ? (target as contracts.GuestSession).guestSessionId
        : (target as contracts.RestaurantOrder).orderId;
      const timestamp = session
        ? (target as contracts.GuestSession).openedAt
        : (target as contracts.RestaurantOrder).createdAt;
      return put(
        kind,
        {
          PK: pk,
          SK: sk ?? K.restaurantTransactionLocatorSK(timestamp, targetId),
        },
        {
          targetId,
          targetKind: session ? "SESSION" : "ORDER",
          timestamp,
          ...(kind === "WAITER" && "waiterId" in target
            ? { waiterId: target.waiterId }
            : {}),
          ...(target.guestSessionId
            ? { guestSessionId: target.guestSessionId }
            : {}),
          ...(target.tableId ? { tableId: target.tableId } : {}),
        },
      );
    };
    const remove = async (
      kind: TransactionKind,
      key: TransactionKey,
      targetId: string,
    ) => {
      const row = await R.get(ctx, key, kind);
      if (!row || !("targetId" in row.data) || row.data.targetId !== targetId)
        return fail("RESTAURANTS_TRANSACTION_INTEGRITY");
      actions.push(R.remove(row));
    };
    const audit = (
      target: contracts.GuestSession | contracts.RestaurantOrder,
      oldState?: string,
      reason?: string,
      responsibility?: {
        tableId: string;
        before: string | null;
        after: string | null;
        beforeDisplayName: string | null;
        afterDisplayName: string | null;
      },
    ) => {
      const isOrder = "orderId" in target;
      const id = isOrder ? target.orderId : target.guestSessionId;
      const pk = isOrder
        ? K.restaurantOrderPK(ctx.orgId, ctx.outletId, id)
        : K.restaurantSessionPK(ctx.orgId, ctx.outletId, id);
      const data = {
        commandId,
        actorId: ctx.actorId,
        action: command,
        targetId: id,
        committedAt: now,
        version: target.version,
        fromState: oldState,
        toState: target.status,
        reason,
        responsibility,
      };
      put(
        "AUDIT",
        { PK: pk, SK: K.restaurantTransactionAuditSK(now, commandId) },
        data,
      );
      return data;
    };
    let result: Business;
    let activity: ReturnType<typeof audit>;
    if (command === "OPEN_SESSION") {
      const req = contracts.OpenGuestSessionRequestSchema.parse(request);
      const responsibleStaffId = req.staffId ?? serviceAccess?.staffId;
      if (!responsibleStaffId && serviceAccess?.role === "WAITER")
        return fail("RESTAURANTS_RESPONSIBLE_STAFF_INELIGIBLE");
      if (
        serviceAccess?.role === "WAITER" &&
        responsibleStaffId !== ctx.actorId
      )
        return fail("DOMAIN_PERMISSION_REQUIRED", 403);
      for (const check of responsibleStaffId
        ? await ResponsibleStaff.assignmentChecks(ctx, responsibleStaffId)
        : []) {
        if (
          !actions.some(
            (a) =>
              JSON.stringify(a.ConditionCheck?.Key) ===
                JSON.stringify(check.ConditionCheck?.Key) &&
              a.ConditionCheck?.TableName === check.ConditionCheck?.TableName,
          )
        )
          actions.push(check);
      }
      const menu = await this.foundation(ctx, checks);
      await this.config(
        ctx,
        checks,
        "serviceArea",
        { outletId: ctx.outletId },
        req.areaId,
      );
      const table = await this.config(
        ctx,
        checks,
        "table",
        { outletId: ctx.outletId, serviceAreaId: req.areaId },
        req.tableId,
      );
      if (
        !("code" in table.data) ||
        table.data.outletId !== ctx.outletId ||
        table.data.serviceAreaId !== req.areaId
      )
        return fail("RESTAURANTS_NOT_FOUND", 404);
      const tableId = req.tableId,
        guestSessionId = randomUUID();
      const occupied = await R.get(
        ctx,
        {
          PK: K.restaurantOccupancyPK(ctx.orgId, ctx.outletId, tableId),
          SK: K.restaurantOccupancySK(),
        },
        "OCCUPANCY",
      );
      if (occupied) return fail("RESTAURANTS_TABLE_OCCUPIED");
      result = contracts.GuestSessionSchema.parse({
        orgId: ctx.orgId,
        outletId: ctx.outletId,
        schemaVersion: 1,
        guestSessionId,
        tableId,
        areaId: req.areaId,
        tableCode: table.data.code,
        tableName: table.data.name,
        currency: menu.data.currency,
        partySize: req.partySize,
        status: "OPEN",
        openedAt: now,
        openedBy: ctx.actorId,
        responsibleStaffId,
        version: 1,
        financialRevision: 0,
        orderCount: 0,
        openOrderCount: 0,
        dueMinor: 0,
        paidMinor: 0,
        reservedMinor: 0,
        pendingPaymentCount: 0,
      });
      put(
        "SESSION",
        meta(K.restaurantSessionPK(ctx.orgId, ctx.outletId, guestSessionId)),
        result,
      );
      put(
        "OCCUPANCY",
        {
          PK: K.restaurantOccupancyPK(ctx.orgId, ctx.outletId, tableId),
          SK: K.restaurantOccupancySK(),
        },
        { guestSessionId, tableId, areaId: req.areaId },
      );
      locator(
        "ACTIVE_SESSION",
        K.restaurantTransactionActivePK(ctx.orgId, ctx.outletId, "GS"),
        result,
      );
      locator(
        "SESSION_HISTORY",
        K.restaurantTransactionHistoryPK(
          ctx.orgId,
          ctx.outletId,
          "GS",
          day(now),
        ),
        result,
      );
      locator(
        "TABLE_SESSION_HISTORY",
        K.restaurantTransactionHistoryPK(
          ctx.orgId,
          ctx.outletId,
          "GS",
          day(now),
          tableId,
        ),
        result,
      );
      activity = audit(
        result,
        undefined,
        undefined,
        serviceAccess?.staffId
          ? {
              tableId,
              before: null,
              after: serviceAccess.staffId,
              beforeDisplayName: null,
              afterDisplayName: serviceAccess.displayName ?? null,
            }
          : undefined,
      );
    } else if (command === "CREATE_ORDER") {
      const req = contracts.CreateRestaurantOrderRequestSchema.parse(request);
      const menu = await this.foundation(ctx, checks);
      const session = req.guestSessionId
        ? (serviceSession ?? (await this.session(ctx, req.guestSessionId)))
        : undefined;
      if (
        session &&
        (session.data.status !== "OPEN" ||
          Boolean(session.data.finalBillId) ||
          session.data.orderCount >= 50 ||
          session.data.currency !== menu.data.currency)
      )
        return fail();
      const orderId = randomUUID();
      if (req.firstItem) {
        const itemInput = req.firstItem;
        const category = await this.config(
          ctx,
          checks,
          "category",
          { outletId: ctx.outletId },
          itemInput.categoryId,
        );
        const item = await this.config(
          ctx,
          checks,
          "item",
          { outletId: ctx.outletId, categoryId: itemInput.categoryId },
          itemInput.menuItemId,
        );
        if (
          !("menuId" in category.data) ||
          category.data.menuId !== menu.data.id ||
          !("price" in item.data) ||
          item.data.menuId !== menu.data.id ||
          item.data.categoryId !== itemInput.categoryId ||
          item.data.version !== itemInput.expectedMenuItemVersion
        )
          return fail("RESTAURANTS_CONFIGURATION_CHANGED");
        firstItem = contracts.RestaurantOrderItemSchema.parse({
          orgId: ctx.orgId,
          outletId: ctx.outletId,
          schemaVersion: 1,
          orderId,
          itemId: randomUUID(),
          ...itemInput,
          status: "DRAFT",
          version: 1,
          createdAt: now,
        });
        put(
          "LINE",
          {
            PK: K.restaurantOrderPK(ctx.orgId, ctx.outletId, orderId),
            SK: K.restaurantOrderItemSK(firstItem.itemId),
          },
          firstItem,
        );
      }
      result = contracts.RestaurantOrderSchema.parse({
        orgId: ctx.orgId,
        outletId: ctx.outletId,
        schemaVersion: 1,
        orderId,
        orderType: req.orderType,
        guestSessionId: session?.data.guestSessionId,
        tableId: session?.data.tableId,
        status: "DRAFT",
        currency: menu.data.currency,
        createdAt: now,
        createdBy: ctx.actorId,
        waiterId: serviceAccess?.staffId,
        outstandingWorkCount: 0,
        version: 1,
        financialRevision: 0,
        lineCount: firstItem ? 1 : 0,
        acceptedLineCount: 0,
        draftLineCount: firstItem ? 1 : 0,
        dueMinor: 0,
        paidMinor: 0,
        reservedMinor: 0,
        pendingPaymentCount: 0,
      });
      put(
        "ORDER",
        meta(K.restaurantOrderPK(ctx.orgId, ctx.outletId, orderId)),
        result,
      );
      locator(
        "ACTIVE_ORDER",
        K.restaurantTransactionActivePK(ctx.orgId, ctx.outletId, "ORD"),
        result,
      );
      locator(
        "ORDER_HISTORY",
        K.restaurantTransactionHistoryPK(
          ctx.orgId,
          ctx.outletId,
          "ORD",
          day(now),
        ),
        result,
      );
      if (result.waiterId)
        locator(
          "WAITER",
          K.restaurantWaiterActivePK(ctx.orgId, ctx.outletId, result.waiterId),
          result,
        );
      if (session) {
        const next = {
          ...session.data,
          orderCount: session.data.orderCount + 1,
          openOrderCount: session.data.openOrderCount + 1,
          version: session.data.version + 1,
        };
        put("SESSION", { PK: session.PK, SK: session.SK }, next, session);
        locator(
          "SESSION_ORDER",
          session.PK,
          result,
          K.restaurantSessionOrderSK(now, orderId),
        );
        locator(
          "OPEN_SESSION_ORDER",
          session.PK,
          result,
          K.restaurantSessionOrderSK(now, orderId, true),
        );
        audit(next, session.data.status);
      }
      activity = audit(result);
    } else if (command === "REPLACE_RESPONSIBLE_STAFF") {
      const req =
        contracts.ReplaceGuestSessionResponsibleStaffRequestSchema.parse(
          request,
        );
      const session = await this.session(ctx, owner);
      if (req.staffId === null)
        return fail("RESTAURANTS_RESPONSIBLE_STAFF_INELIGIBLE");
      if (session.data.version !== req.expectedVersion)
        return fail("RESTAURANTS_WRITE_CONFLICT");
      if (session.data.status !== "OPEN") return fail();
      if (req.staffId !== null)
        await this.config(ctx, checks, "outlet", {}, ctx.outletId);
      actions.push(
        ...(await ResponsibleStaff.checks(ctx, responsibleActor!, req.staffId)),
      );
      const names = await ResponsibleStaff.read(
        ctx,
        [session.data.responsibleStaffId, req.staffId].filter(
          (id): id is string => !!id,
        ),
      );
      result = contracts.GuestSessionSchema.parse({
        ...session.data,
        responsibleStaffId: req.staffId ?? undefined,
        version: session.data.version + 1,
      });
      put("SESSION", { PK: session.PK, SK: session.SK }, result, session);
      activity = audit(result, session.data.status, undefined, {
        tableId: session.data.tableId,
        before: session.data.responsibleStaffId ?? null,
        after: req.staffId,
        beforeDisplayName:
          names.get(session.data.responsibleStaffId ?? "")?.displayName ?? null,
        afterDisplayName: names.get(req.staffId ?? "")?.displayName ?? null,
      });
    } else if (command === "CLOSE_SESSION") {
      const req = contracts.CloseGuestSessionRequestSchema.parse(request),
        session = closureSession ?? (await this.session(ctx, owner));
      if (!session.data.responsibleStaffId && serviceAccess?.role === "WAITER")
        return fail("RESTAURANTS_RESPONSIBLE_STAFF_INELIGIBLE");
      for (const check of session.data.responsibleStaffId
        ? await ResponsibleStaff.assignmentChecks(
            ctx,
            session.data.responsibleStaffId,
          )
        : []) {
        if (
          !actions.some(
            (a) =>
              JSON.stringify(a.ConditionCheck?.Key) ===
                JSON.stringify(check.ConditionCheck?.Key) &&
              a.ConditionCheck?.TableName === check.ConditionCheck?.TableName,
          )
        )
          actions.push(check);
      }
      if (session.data.version !== req.expectedVersion)
        return fail("RESTAURANTS_WRITE_CONFLICT");
      if (
        session.data.status !== "OPEN" ||
        session.data.openOrderCount ||
        session.data.dueMinor !== session.data.paidMinor ||
        session.data.reservedMinor ||
        session.data.pendingPaymentCount
      )
        return fail("RESTAURANTS_UNPAID_CLOSE");
      if (
        session.data.finalBillId &&
        ((req.invoiceCustomer !== undefined &&
          fingerprint(req.invoiceCustomer ?? null) !==
            fingerprint(session.data.invoiceCustomer ?? null)) ||
          (req.invoiceAib !== undefined &&
            (req.invoiceAib ?? null) !== (session.data.invoiceAib ?? null)))
      )
        return fail("RESTAURANTS_TRANSACTION_STATE");
      result = {
        ...session.data,
        ...(req.invoiceCustomer !== undefined
          ? req.invoiceCustomer
            ? { invoiceCustomer: req.invoiceCustomer }
            : { invoiceCustomer: undefined }
          : {}),
        ...(req.invoiceAib !== undefined
          ? req.invoiceAib
            ? { invoiceAib: req.invoiceAib }
            : { invoiceAib: undefined }
          : {}),
        status: "CLOSED",
        closedAt: now,
        closedBy: ctx.actorId,
        version: session.data.version + 1,
      };
      put("SESSION", { PK: session.PK, SK: session.SK }, result, session);
      const pointer = await R.get(
        ctx,
        {
          PK: K.restaurantOccupancyPK(
            ctx.orgId,
            ctx.outletId,
            session.data.tableId,
          ),
          SK: K.restaurantOccupancySK(),
        },
        "OCCUPANCY",
      );
      if (
        !pointer ||
        !("guestSessionId" in pointer.data) ||
        pointer.data.guestSessionId !== owner
      )
        return fail("RESTAURANTS_TRANSACTION_INTEGRITY");
      actions.push(R.remove(pointer));
      await remove(
        "ACTIVE_SESSION",
        {
          PK: K.restaurantTransactionActivePK(ctx.orgId, ctx.outletId, "GS"),
          SK: K.restaurantTransactionLocatorSK(session.data.openedAt, owner),
        },
        owner,
      );
      activity = audit(result, session.data.status);
    } else {
      const order =
        guestOrder ??
        serviceOrder ??
        closureOrder ??
        (await this.order(ctx, owner));
      this.editable(
        order.data,
        (request as { expectedVersion: number }).expectedVersion,
      );
      const next = { ...order.data, version: order.data.version + 1 };
      const terminalize = async (status: "CANCELLED" | "CLOSED") => {
        next.status = status;
        next.resolutionKind = technicalResolution
          ? "TECHNICAL_EMPTY_DRAFT"
          : "BUSINESS";
        next.closedAt = now;
        next.closedBy = ctx.actorId;
        await remove(
          "ACTIVE_ORDER",
          {
            PK: K.restaurantTransactionActivePK(ctx.orgId, ctx.outletId, "ORD"),
            SK: K.restaurantTransactionLocatorSK(next.createdAt, owner),
          },
          owner,
        );
      };
      let delta = 0;
      let financialChanged = false;
      if (command === "ADD_ITEM" || command === "EDIT_ITEM") {
        const req =
          command === "ADD_ITEM"
            ? contracts.AddRestaurantDraftItemRequestSchema.parse(request)
            : contracts.EditRestaurantDraftItemRequestSchema.parse(request);
        const old =
          command === "EDIT_ITEM"
            ? await this.line(
                ctx,
                owner,
                contracts.RestaurantIdSchema.parse(ids.itemId),
              )
            : undefined;
        if (
          old &&
          (old.data.status !== "DRAFT" ||
            old.data.version !==
              contracts.EditRestaurantDraftItemRequestSchema.parse(request)
                .expectedItemVersion)
        )
          return fail("RESTAURANTS_WRITE_CONFLICT");
        if (!old && order.data.lineCount >= 200)
          return fail("RESTAURANTS_TRANSACTION_LIMIT", 400);
        const menu = await this.foundation(ctx, checks);
        const category = await this.config(
          ctx,
          checks,
          "category",
          { outletId: ctx.outletId },
          req.categoryId,
        );
        const item = await this.config(
          ctx,
          checks,
          "item",
          { outletId: ctx.outletId, categoryId: req.categoryId },
          req.menuItemId,
        );
        if (
          !("menuId" in category.data) ||
          category.data.menuId !== menu.data.id ||
          !("price" in item.data) ||
          item.data.menuId !== menu.data.id ||
          item.data.categoryId !== req.categoryId ||
          item.data.version !== req.expectedMenuItemVersion
        )
          return fail("RESTAURANTS_CONFIGURATION_CHANGED");
        const itemId = old?.data.itemId ?? randomUUID();
        result = contracts.RestaurantOrderItemSchema.parse({
          orgId: ctx.orgId,
          outletId: ctx.outletId,
          schemaVersion: 1,
          orderId: owner,
          itemId,
          menuItemId: req.menuItemId,
          categoryId: req.categoryId,
          quantity: req.quantity,
          notes: req.notes,
          expectedMenuItemVersion: req.expectedMenuItemVersion,
          status: "DRAFT",
          version: (old?.data.version ?? 0) + 1,
          createdAt: old?.data.createdAt ?? now,
        });
        put(
          "LINE",
          { PK: order.PK, SK: K.restaurantOrderItemSK(itemId) },
          result,
          old,
        );
        if (!old) {
          next.lineCount++;
          next.draftLineCount++;
        }
      } else if (command === "SUBMIT_ORDER") {
        const req = contracts.SubmitRestaurantOrderRequestSchema.parse(request),
          menu = await this.foundation(ctx, checks),
          submissionId = randomUUID();
        if (menu.data.currency !== order.data.currency)
          return fail("RESTAURANTS_CURRENCY_MISMATCH", 400);
        const companyTax = await readCompanyFiscalProfile(ctx.orgId);
        if (companyTax) actions.push({ ConditionCheck: companyTax.condition });
        const prepared: Awaited<
          ReturnType<typeof RestaurantTransactionsService.prepareLine>
        >[] = [];
        for (let offset = 0; offset < req.items.length; offset += 4) {
          const results = await Promise.allSettled(
            req.items
              .slice(offset, offset + 4)
              .map((selected) =>
                this.prepareLine(
                  ctx,
                  checks,
                  owner,
                  selected,
                  menu,
                  order.data.currency,
                  now,
                  submissionId,
                  companyTax,
                  guestLines.get(selected.itemId),
                ),
              ),
          );
          for (const result of results) {
            if (result.status === "rejected") throw result.reason;
            prepared.push(result.value);
          }
        }
        const inventory = await InventorySales.capture(
          ctx,
          prepared.map(({ line, snapshot }) => ({
            itemId: line.data.itemId,
            menuItemId: line.data.menuItemId,
            categoryId: line.data.categoryId,
            quantity: line.data.quantity,
            stationId: snapshot.stationId,
          })),
        );
        actions.push(...inventory.actions);
        actions.push(
          ...InventoryEffects.stageSale(ctx, {
            orderId: owner,
            submissionId,
            actorId: ctx.actorId,
            committedAt: now,
            targets: inventory.targets,
          }),
        );
        for (const { line, snapshot, amount } of prepared) {
          const work = Preparation.creation(
            ctx,
            { ...line.data, status: "ACCEPTED", snapshot },
            ctx.actorId,
          );
          if (work) {
            actions.push(...work.actions);
            next.outstandingWorkCount = (next.outstandingWorkCount ?? 0) + 1;
          }
          put(
            "LINE",
            { PK: line.PK, SK: line.SK },
            {
              ...line.data,
              status: "ACCEPTED",
              snapshot,
              ...(work ? { latestFireId: work.task.fireId, fireCount: 1 } : {}),
              version: line.data.version + 1,
            },
            guestApproval ? undefined : line,
          );
          delta = safeMoney(BigInt(delta) + BigInt(amount));
        }
        next.status = "SUBMITTED";
        next.acceptedLineCount += req.items.length;
        next.draftLineCount -= req.items.length;
        next.financialRevision++;
        financialChanged = true;
        put(
          "SUBMISSION",
          { PK: order.PK, SK: K.restaurantSubmissionSK(submissionId) },
          {
            orderId: owner,
            submissionId,
            count: req.items.length,
            fingerprint: intent,
            actorId: ctx.actorId,
            committedAt: now,
            inventoryTargets: inventory.targets,
            ...(inventory.targets.length
              ? { inventoryEffectRef: { id: submissionId, createdAt: now } }
              : {}),
          },
        );
        result = next;
      } else if (command === "CANCEL_ITEM") {
        const req = contracts.CancelRestaurantItemRequestSchema.parse(request),
          line = await this.line(
            ctx,
            owner,
            contracts.RestaurantIdSchema.parse(ids.itemId),
          );
        if (serviceAccess?.staffId && line.data.status !== "DRAFT")
          return fail("DOMAIN_PERMISSION_REQUIRED", 403);
        if (line.data.version !== req.expectedItemVersion)
          return fail("RESTAURANTS_WRITE_CONFLICT");
        if (line.data.status === "CANCELLED") return fail();
        if (line.data.status === "ACCEPTED") {
          if (!line.data.snapshot)
            return fail("RESTAURANTS_TRANSACTION_INTEGRITY");
          delta = -line.data.snapshot.lineTotalMinor;
          next.financialRevision++;
          financialChanged = true;
          const work = await Preparation.cancellation(
            ctx,
            line.data,
            ctx.actorId,
            req.reason,
            now,
          );
          actions.push(...work.actions);
          if (work.decrement) {
            if (!next.outstandingWorkCount)
              return fail("RESTAURANTS_TRANSACTION_INTEGRITY");
            next.outstandingWorkCount -= work.decrement;
          }
          await reverseInventory([line.data]);
        } else next.draftLineCount--;
        result = {
          ...line.data,
          status: "CANCELLED",
          cancelledAt: now,
          cancelledBy: ctx.actorId,
          cancellationReason: req.reason,
          version: line.data.version + 1,
        };
        put("LINE", { PK: line.PK, SK: line.SK }, result, line);
        if (pureEmptyDraftHeader(next)) {
          const lines = (await this.allLines(ctx, owner)).map((item) =>
            item.itemId === line.data.itemId
              ? contracts.RestaurantOrderItemSchema.parse(result)
              : item,
          );
          if (!(await qualifyPureEmptyDraft(ctx, next, lines)))
            return fail("RESTAURANTS_TRANSACTION_INTEGRITY");
          technicalResolution = true;
          await terminalize("CANCELLED");
          resolvedOrder = next;
        }
      } else {
        const cancel = command === "CANCEL_ORDER";
        const technicalClose =
          command === "CLOSE_ORDER" &&
          pureEmptyDraftHeader(next) &&
          (await qualifyPureEmptyDraft(
            ctx,
            next,
            await this.allLines(ctx, owner),
          ));
        technicalResolution = technicalClose;
        if (
          next.dueMinor !== next.paidMinor ||
          next.reservedMinor ||
          next.pendingPaymentCount ||
          next.draftLineCount ||
          (next.outstandingWorkCount ?? 0) > 0 ||
          (cancel && next.paidMinor)
        )
          return fail("RESTAURANTS_UNPAID_CLOSE");
        if (
          !cancel &&
          !technicalClose &&
          (next.status !== "SUBMITTED" || !next.acceptedLineCount)
        )
          return fail();
        // Pre-feature station sales have no canonical completion evidence.
        if (!cancel && !technicalClose) {
          const lines = await this.allLines(ctx, owner);
          if (
            lines.some(
              (l) =>
                l.status === "ACCEPTED" &&
                l.snapshot?.stationId &&
                !l.latestFireId,
            )
          )
            return fail("RESTAURANTS_PREPARATION_DEFERRED");
        }
        if (cancel) await reverseInventory(await this.allLines(ctx, owner));
        await terminalize(cancel || technicalClose ? "CANCELLED" : "CLOSED");
        result = next;
      }
      next.dueMinor = safeMoney(BigInt(next.dueMinor) + BigInt(delta));
      if (next.dueMinor < next.paidMinor + next.reservedMinor) return fail();
      put(
        "ORDER",
        { PK: order.PK, SK: order.SK },
        next,
        guestApproval ? undefined : order,
      );
      if (guestApproval) {
        locator(
          "ACTIVE_ORDER",
          K.restaurantTransactionActivePK(ctx.orgId, ctx.outletId, "ORD"),
          next,
        );
        locator(
          "ORDER_HISTORY",
          K.restaurantTransactionHistoryPK(
            ctx.orgId,
            ctx.outletId,
            "ORD",
            day(next.createdAt),
          ),
          next,
        );
        if (next.waiterId)
          locator(
            "WAITER",
            K.restaurantWaiterActivePK(ctx.orgId, ctx.outletId, next.waiterId),
            next,
          );
        locator(
          "SESSION_ORDER",
          serviceSession!.PK,
          next,
          K.restaurantSessionOrderSK(next.createdAt, owner),
        );
        locator(
          "OPEN_SESSION_ORDER",
          serviceSession!.PK,
          next,
          K.restaurantSessionOrderSK(next.createdAt, owner, true),
        );
      }
      const isTerminal =
        next.status === "CLOSED" || next.status === "CANCELLED";
      if (isTerminal && next.waiterId)
        await remove(
          "WAITER",
          {
            PK: K.restaurantWaiterActivePK(
              ctx.orgId,
              ctx.outletId,
              next.waiterId,
            ),
            SK: K.restaurantTransactionLocatorSK(next.createdAt, owner),
          },
          owner,
        );
      if (
        order.data.dueMinor > order.data.paidMinor &&
        next.dueMinor === next.paidMinor
      )
        await remove(
          "UNPAID",
          {
            PK: K.restaurantTransactionActivePK(
              ctx.orgId,
              ctx.outletId,
              "UNPAID",
            ),
            SK: K.restaurantTransactionLocatorSK(next.createdAt, owner),
          },
          owner,
        );
      if (
        order.data.dueMinor === order.data.paidMinor &&
        next.dueMinor > next.paidMinor
      )
        locator(
          "UNPAID",
          K.restaurantTransactionActivePK(ctx.orgId, ctx.outletId, "UNPAID"),
          next,
        );
      if (next.guestSessionId && (financialChanged || isTerminal)) {
        const session =
          serviceSession ??
          closureSession ??
          (await this.session(ctx, next.guestSessionId));
        if (
          session.data.status !== "OPEN" ||
          session.data.currency !== next.currency ||
          (isTerminal && !session.data.openOrderCount)
        )
          return fail();
        const updated = {
          ...session.data,
          dueMinor: safeMoney(BigInt(session.data.dueMinor) + BigInt(delta)),
          openOrderCount:
            session.data.openOrderCount -
            (isTerminal ? 1 : 0) +
            (guestApproval ? 1 : 0),
          orderCount: session.data.orderCount + (guestApproval ? 1 : 0),
          financialRevision:
            session.data.financialRevision + (financialChanged ? 1 : 0),
          version: session.data.version + 1,
        };
        if (updated.dueMinor < updated.paidMinor + updated.reservedMinor)
          return fail();
        // A staff draft mutation previously staged a session read guard. Replace
        // that same-item guard with this conditional write; never target it twice.
        for (let i = actions.length - 1; i >= 0; i--) {
          const guard = actions[i].ConditionCheck?.Key;
          if (guard?.PK?.S === session.PK && guard?.SK?.S === session.SK)
            actions.splice(i, 1);
        }
        put("SESSION", { PK: session.PK, SK: session.SK }, updated, session);
        if (isTerminal)
          await remove(
            "OPEN_SESSION_ORDER",
            {
              PK: session.PK,
              SK: K.restaurantSessionOrderSK(next.createdAt, owner, true),
            },
            owner,
          );
        audit(updated, session.data.status);
      }
      activity = audit(
        next,
        order.data.status,
        technicalResolution
          ? EMPTY_DRAFT_REASON
          : "reason" in request && typeof request.reason === "string"
            ? request.reason
            : undefined,
      );
    }
    put(
      "ACTIVITY",
      {
        PK: K.restaurantTransactionHistoryPK(
          ctx.orgId,
          ctx.outletId,
          "ACT",
          day(now),
        ),
        SK: K.restaurantTransactionLocatorSK(now, commandId),
      },
      activity,
    );
    if (command === "OPEN_SESSION")
      actions.push(
        ...(await (
          await import("./guest-submissions")
        ).GuestSubmissions.bindOpening(
          contracts.GuestSessionSchema.parse(result),
        )),
      );
    if (!direct)
      put("COMMAND", commandKey, {
        commandId,
        commandKind: command,
        ownerId: owner,
        lookupHash: hash,
        fingerprint: intent,
        committedAt: now,
        result,
        ...(firstItem ? { firstItem } : {}),
        ...(resolvedOrder ? { resolvedOrder } : {}),
        ...(technicalResolution ? { technicalResolution: true } : {}),
      });
    if (guestApproval) {
      if (Date.parse(guestApproval.expiresAt) <= Date.now())
        return fail("RESTAURANTS_CONFIGURATION_CHANGED");
      const root = [...checks.values()].find(
        (row) => row.kind === "restaurant",
      );
      if (
        !root ||
        !("guestOrderingPolicy" in root.data) ||
        root.data.guestOrderingPolicy !==
          (direct ? "DIRECT" : "STAFF_APPROVAL") ||
        root.data.version !== guestApproval.policyVersion
      )
        return fail("RESTAURANTS_CONFIGURATION_CHANGED");
      actions.push(...guestApproval.actions);
    }
    for (const [sk, check] of checks)
      actions.push({
        ConditionCheck: {
          TableName: restaurantsTableName(),
          Key: marshall({ PK: K.orgKey(ctx.orgId), SK: sk }),
          ConditionExpression:
            "entityType = :type AND orgId = :org AND #data.#id = :id AND #data.#version = :version AND #data.#active = :active",
          ExpressionAttributeNames: {
            "#data": "data",
            "#id": "id",
            "#version": "version",
            "#active": "isActive",
          },
          ExpressionAttributeValues: marshall({
            ":org": ctx.orgId,
            ":type": entityTypes[check.kind],
            ":id": check.data.id,
            ":version": check.data.version,
            ":active": true,
          }),
        },
      });
    if (
      directVerified &&
      "principal" in directVerified &&
      directVerified.principal.exp <= Math.floor(Date.now() / 1000)
    )
      return fail("DOMAIN_PERMISSION_REQUIRED", 403);
    try {
      // Atomic Guest creation plus acceptance adds creation locators to the
      // established submit transaction (worst case 93 actions for 12 distinct
      // categories/stations with a WAITER). Keep headroom below DynamoDB's 100.
      await R.commit(actions, direct || guestApproval ? 95 : 90);
    } catch (error) {
      const serviceGuardFailed =
        serviceGuardCount > 0 &&
        error &&
        typeof error === "object" &&
        "CancellationReasons" in error &&
        Array.isArray(error.CancellationReasons) &&
        error.CancellationReasons.slice(0, serviceGuardCount).some(
          (reason: { Code?: string }) =>
            reason.Code === "ConditionalCheckFailed",
        );
      if (serviceGuardFailed)
        throw new AppError(403, "DOMAIN_PERMISSION_REQUIRED");
      if (closureAccess) {
        await authorizeClosure();
        await authorizeClosureScope();
      }
      if (serviceAccess)
        await RestaurantServiceAccess.authorize(ctx, ctx.actorId);
      await authorizeOrderScope();
      const committed = await replay();
      if (committed) {
        if (command === "OPEN_SESSION")
          await (
            await import("./guest-submissions")
          ).GuestSubmissions.continueOpening(
            contracts.GuestSessionSchema.parse(committed),
          );
        return outcome(committed);
      }
      const name = error instanceof Error ? error.name : "";
      // A first QR submission may race the opening snapshot. Retry the same canonical
      // command with fresh coordination; occupancy/idempotency still arbitrate one session.
      if (
        command === "OPEN_SESSION" &&
        openingAttempt < 2 &&
        name === "TransactionCanceledException"
      )
        return this.mutate(
          ctx,
          command,
          input,
          ids,
          undefined,
          openingAttempt + 1,
        );
      const reasons =
        error &&
        typeof error === "object" &&
        "CancellationReasons" in error &&
        Array.isArray(error.CancellationReasons)
          ? error.CancellationReasons.slice(0, 90).map((reason: unknown) =>
              reason &&
              typeof reason === "object" &&
              "Code" in reason &&
              typeof reason.Code === "string"
                ? reason.Code
                : "Unknown",
            )
          : [];
      const configurationConflict = reasons.some(
        (code, index) =>
          code === "ConditionalCheckFailed" &&
          index >= actions.length - checks.size,
      );
      const cancellationCategories = [
        ...new Set(
          reasons.filter((code) =>
            [
              "ConditionalCheckFailed",
              "TransactionConflict",
              "ProvisionedThroughputExceeded",
              "ThrottlingError",
              "ValidationError",
              "ItemCollectionSizeLimitExceeded",
            ].includes(code),
          ),
        ),
      ];
      console.warn("[RESTAURANTS_TRANSACTION]", {
        command,
        result: "REJECTED",
        conflictClass: name,
        cancellationCategories,
        latencyMs: Date.now() - startedAt,
      });
      if (
        name === "TransactionCanceledException" ||
        name === "ConditionalCheckFailedException"
      )
        return fail(
          configurationConflict
            ? "RESTAURANTS_CONFIGURATION_CHANGED"
            : command === "OPEN_SESSION"
              ? "RESTAURANTS_TABLE_OCCUPIED"
              : "RESTAURANTS_WRITE_CONFLICT",
        );
      throw error;
    }
    console.info("[RESTAURANTS_TRANSACTION]", {
      command,
      result: "COMMITTED",
      actionCount: actions.length,
      aggregateId: activity.targetId,
      commandId,
      latencyMs: Date.now() - startedAt,
    });
    if (
      !technicalResolution &&
      ["SUBMIT_ORDER", "CANCEL_ITEM", "CANCEL_ORDER"].includes(command)
    )
      await InventorySales.resume(ctx, owner);
    if (command === "OPEN_SESSION")
      await (
        await import("./guest-submissions")
      ).GuestSubmissions.continueOpening(
        contracts.GuestSessionSchema.parse(result),
      );
    return {
      data: result,
      ...(firstItem ? { firstItem } : {}),
      ...(resolvedOrder ? { order: resolvedOrder } : {}),
    };
  }
  static async allLines(
    scope: TransactionScope,
    orderId: string,
  ): Promise<contracts.RestaurantOrderItem[]> {
    const items: contracts.RestaurantOrderItem[] = [];
    let cursor: string | undefined;
    do {
      const page = await R.query(
        scope,
        K.restaurantOrderPK(scope.orgId, scope.outletId, orderId),
        K.restaurantOrderItemPrefix(),
        "LINE",
        { limit: 100, cursor },
      );
      for (const row of page.rows) {
        const line = contracts.RestaurantOrderItemSchema.parse(row.data);
        if (line.orderId !== orderId)
          return fail("RESTAURANTS_TRANSACTION_INTEGRITY");
        items.push(line);
      }
      cursor = page.nextCursor;
      if (items.length > 200) return fail("RESTAURANTS_TRANSACTION_INTEGRITY");
    } while (cursor);
    return items;
  }
}
