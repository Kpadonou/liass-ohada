import {
  RESTAURANTS_RECEIPT_PERMISSIONS,
  RESTAURANTS_CLOSURE_PERMISSIONS,
  RESTAURANTS_PAYMENT_PERMISSIONS,
  RESTAURANTS_CHECKOUT_PERMISSIONS,
  RESTAURANTS_STAFF_SELF_PERMISSIONS,
  RESTAURANTS_PREPARATION_PERMISSIONS,
  restaurantsPermissionsForRole,
  RESTAURANTS_TRANSACTION_PERMISSIONS,
  RESTAURANTS_SERVICE_PERMISSIONS,
} from "@liass-ohada/shared/shared";
import type { AccountingAccessMode } from "@liass-ohada/shared/shared";
import {
  ACCOUNTING_PRODUCT_MODULE_PERMISSIONS,
  SALES_PERMISSIONS,
  FISCAL_COMPLIANCE_PERMISSIONS,
  isWritePermission,
} from "../authorization/domain-permission";
import type { DomainPermission } from "../authorization/domain-permission";
import { AppError } from "../app-error";

export interface DomainPermissionContext {
  accessMode: AccountingAccessMode;
  permissions?: readonly DomainPermission[];
}

const ACCOUNTING_PRODUCT_READ_PERMISSIONS =
  ACCOUNTING_PRODUCT_MODULE_PERMISSIONS.filter((permission) =>
    permission.endsWith("_READ"),
  );

export class DomainAuthorizationService {
  static permissionsForAccessMode(
    accessMode: AccountingAccessMode,
  ): readonly DomainPermission[] {
    return accessMode === "READ_ONLY"
      ? ACCOUNTING_PRODUCT_READ_PERMISSIONS
      : ACCOUNTING_PRODUCT_MODULE_PERMISSIONS;
  }

  static permissionsForDirectOrganizationRole(
    role: string | undefined,
  ): readonly DomainPermission[] {
    // Only direct COMPANY ownership grants commercial and fiscal capabilities.
    // Cabinet roles and every other/unknown direct role keep their existing grants.
    return role === "OWNER"
      ? [
          ...ACCOUNTING_PRODUCT_MODULE_PERMISSIONS,
          ...SALES_PERMISSIONS,
          ...FISCAL_COMPLIANCE_PERMISSIONS,
        ]
      : ACCOUNTING_PRODUCT_MODULE_PERMISSIONS;
  }

  /** No global organization, Accounting, Sales or cabinet role implies this assignment. */
  static permissionsForRestaurantsRole(
    role: unknown,
  ): readonly DomainPermission[] {
    const config = restaurantsPermissionsForRole(role);
    // Service entry grants are always followed by Restaurants-owned outlet checks.
    return role === "OWNER" || role === "MANAGER"
      ? [
          ...config,
          ...RESTAURANTS_TRANSACTION_PERMISSIONS,
          ...RESTAURANTS_CHECKOUT_PERMISSIONS,
          ...RESTAURANTS_PAYMENT_PERMISSIONS,
          ...RESTAURANTS_CLOSURE_PERMISSIONS,
          ...RESTAURANTS_RECEIPT_PERMISSIONS,
          ...RESTAURANTS_SERVICE_PERMISSIONS,
          ...RESTAURANTS_PREPARATION_PERMISSIONS,
          ...RESTAURANTS_STAFF_SELF_PERMISSIONS,
        ]
      : role === "WAITER"
        ? [
            ...config,
            "RESTAURANTS_SESSION_CLOSE_MANAGE",
            "RESTAURANTS_ORDER_CLOSE_MANAGE",
            ...RESTAURANTS_SERVICE_PERMISSIONS,
            "RESTAURANTS_PREPARATION_SERVE_MANAGE",
            ...RESTAURANTS_STAFF_SELF_PERMISSIONS,
          ]
        : role === "CASHIER"
          ? [
              ...config,
              ...RESTAURANTS_CHECKOUT_PERMISSIONS,
              ...RESTAURANTS_PAYMENT_PERMISSIONS,
              ...RESTAURANTS_CLOSURE_PERMISSIONS,
              ...RESTAURANTS_RECEIPT_PERMISSIONS,
              ...RESTAURANTS_STAFF_SELF_PERMISSIONS,
            ]
          : role === "KITCHEN"
            ? [
                ...config,
                "RESTAURANTS_PREPARATION_READ",
                "RESTAURANTS_PREPARATION_START_MANAGE",
                "RESTAURANTS_PREPARATION_READY_MANAGE",
                ...RESTAURANTS_STAFF_SELF_PERMISSIONS,
              ]
            : config;
  }

  static hasPermission(
    grantedPermissions: readonly DomainPermission[],
    requiredPermission: DomainPermission,
  ): boolean {
    // Broad Preparation readers already own the keyed read as well as queues.
    // The reverse implication is deliberately forbidden.
    return (
      grantedPermissions.includes(requiredPermission) ||
      (requiredPermission === "RESTAURANTS_SERVICE_PREPARATION_READ" &&
        grantedPermissions.includes("RESTAURANTS_PREPARATION_READ"))
    );
  }

  static assertPermission<T extends DomainPermissionContext>(
    context: T,
    requiredPermission: DomainPermission,
  ): T {
    const grantedPermissions =
      context.permissions ?? this.permissionsForAccessMode(context.accessMode);

    if (this.hasPermission(grantedPermissions, requiredPermission)) {
      return context;
    }

    if (
      context.accessMode === "READ_ONLY" &&
      isWritePermission(requiredPermission)
    ) {
      throw new AppError(403, "CABINET_DOSSIER_READ_ONLY");
    }

    throw new AppError(403, "DOMAIN_PERMISSION_REQUIRED");
  }
}
