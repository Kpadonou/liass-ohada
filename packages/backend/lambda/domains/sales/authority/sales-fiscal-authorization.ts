import { ProductAccessService } from "@/lambda/shared/services/product-access-service";
import { EffectiveOrganizationAccessService } from "@/lambda/shared/services/effective-organization-access-service";
import { DomainAuthorizationService } from "@/lambda/shared/services/domain-authorization-service";
import { AppError } from "@/lambda/shared/app-error";

/** Sales owns the actor/tenant/product authorization for Sales fiscal source access. */
export class SalesFiscalAuthorizationService {
  static async authorize(orgId: string, userId: string, write: boolean) {
    const access = await EffectiveOrganizationAccessService.resolveAccess({
      orgId, userId, workspaceOrgId: orgId,
    });
    if (access.accessSource !== "DIRECT" || access.workspaceOrgId !== orgId)
      throw new AppError(403, "DOMAIN_PERMISSION_REQUIRED");
    DomainAuthorizationService.assertPermission(access, write ? "SALES_WRITE" : "SALES_READ");
    await ProductAccessService.requireActiveProductAccess({
      action: write ? "SALES_FISCAL_EXECUTE" : "SALES_FISCAL_READ",
      orgId,
      productCode: "SALES",
    });
  }
}
