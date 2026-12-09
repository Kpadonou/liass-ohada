import { SalesFiscalAuthorizationService } from '@/lambda/domains/sales/authority/sales-fiscal-authorization';
import { ProductAccessService } from '@/lambda/shared/services/product-access-service';
import { EffectiveOrganizationAccessService } from '@/lambda/shared/services/effective-organization-access-service';
import { DomainAuthorizationService } from '@/lambda/shared/services/domain-authorization-service';

afterEach(() => jest.restoreAllMocks());

test('Sales fiscal access is direct, tenant-bound, SALES_WRITE and product-active', async () => {
  const resolve = jest.spyOn(EffectiveOrganizationAccessService, 'resolveAccess').mockResolvedValue({
    accessSource: 'DIRECT', workspaceOrgId: 'org-1',
  } as never);
  const permission = jest.spyOn(DomainAuthorizationService, 'assertPermission').mockImplementation((context) => context);
  const product = jest.spyOn(ProductAccessService, 'requireActiveProductAccess').mockResolvedValue({ status: 'ACTIVE' } as never);
  await SalesFiscalAuthorizationService.authorize('org-1', 'user-1', true);
  expect(resolve).toHaveBeenCalledWith({ orgId: 'org-1', userId: 'user-1', workspaceOrgId: 'org-1' });
  expect(permission).toHaveBeenCalledWith({ accessSource: 'DIRECT', workspaceOrgId: 'org-1' }, 'SALES_WRITE');
  expect(product).toHaveBeenCalledWith({ action: 'SALES_FISCAL_EXECUTE', orgId: 'org-1', productCode: 'SALES' });
});

test('Sales fiscal access rejects delegated workspaces before write authorization', async () => {
  jest.spyOn(EffectiveOrganizationAccessService, 'resolveAccess').mockResolvedValue({
    accessSource: 'CABINET', workspaceOrgId: 'client-org',
  } as never);
  const permission = jest.spyOn(DomainAuthorizationService, 'assertPermission');
  await expect(SalesFiscalAuthorizationService.authorize('org-1', 'user-1', true))
    .rejects.toMatchObject({ statusCode: 403, messageCode: 'DOMAIN_PERMISSION_REQUIRED' });
  expect(permission).not.toHaveBeenCalled();
});
