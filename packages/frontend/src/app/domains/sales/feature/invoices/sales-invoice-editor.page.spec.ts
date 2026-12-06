import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { TranslocoTestingModule } from '@ngneat/transloco';
import { provideTanStackQuery, QueryClient } from '@tanstack/angular-query-experimental';
import { vi } from 'vitest';
import type { SalesDraftInvoice } from '@liass-ohada/shared/sales';
import { SalesInvoiceEditorPage } from './sales-invoice-editor.page';
import { AuthStore } from '../../../identity/data-access/auth.store';
import { FiscalityApi } from '../../../identity/data-access/fiscality.api';
import { ProductAccessState } from '../../../../core/product-access/product-access.state';
import { NotificationService } from '../../../../core/notifications/notification.service';
import { SalesInvoicesApi } from '../../data-access/sales-invoices.api';
import { SalesCustomersApi } from '../../data-access/sales-customers.api';
import { SalesItemsApi } from '../../data-access/sales-items.api';

const timestamp = '2026-12-05T10:00:00.000Z';
const item = {
  id: 'ITEM-1',
  name: 'Article',
  description: 'Catalog description',
  unit: 'box',
  itemType: 'PRODUCT' as const,
  isActive: true,
  version: 1,
  createdAt: timestamp,
  updatedAt: timestamp,
  fiscalClassification: { group: 'B' as const, status: 'DECLARED' as const },
  referenceSellingPrice: { amount: '250', currency: 'XOF', taxBasis: 'EXCLUSIVE' as const },
};
const draft: SalesDraftInvoice = {
  id: 'INV-1',
  status: 'DRAFT',
  version: 1,
  currency: 'XOF',
  lines: [],
  lineCount: 0,
  subtotal: '0',
  taxTotal: '0',
  total: '0',
  createdAt: timestamp,
  updatedAt: timestamp,
};

describe('Sales invoice composer', () => {
  const create = vi.fn(),
    update = vi.fn();
  const rules = vi.fn();
  const org = signal('org-1');
  beforeEach(async () => {
    org.set('org-1');
    create.mockReset();
    update.mockReset();
    rules.mockReset();
    rules.mockResolvedValue({ status: 'APPROVED', rules: [{ group: 'B', ratePercent: '7.5' }] });
    await TestBed.configureTestingModule({
      imports: [
        SalesInvoiceEditorPage,
        TranslocoTestingModule.forRoot({
          langs: { fr: {}, en: {} },
          preloadLangs: true,
          translocoConfig: {
            availableLangs: ['fr', 'en'],
            defaultLang: 'fr',
            missingHandler: {
              logMissingKey: false,
              useFallbackTranslation: false,
              allowEmpty: false,
            },
          },
        }),
      ],
      providers: [
        provideRouter([]),
        provideTanStackQuery(new QueryClient({ defaultOptions: { queries: { retry: false } } })),
        {
          provide: AuthStore,
          useValue: {
            effectiveOrgId: () => org(),
            currentUserId: () => 'user-1',
            contextRevision: () => 1,
            activeWorkspaceType: () => 'COMPANY',
            activeWorkspace: () => ({ country: 'BJ', role: 'OWNER' }),
          },
        },
        { provide: ProductAccessState, useValue: { availability: () => 'AVAILABLE' } },
        {
          provide: FiscalityApi,
          useValue: {
            context: () => ({ org: 'org-1', user: 'user-1', revision: 1 }),
            current: () => org() === 'org-1',
            rules,
          },
        },
        { provide: SalesInvoicesApi, useValue: { create, update, get: vi.fn() } },
        {
          provide: SalesCustomersApi,
          useValue: {
            list: async () => ({ items: [] }),
            get: async () => ({ id: 'C-1', name: 'Client', isActive: true }),
          },
        },
        { provide: SalesItemsApi, useValue: { list: async () => ({ items: [item] }) } },
        { provide: NotificationService, useValue: { success: vi.fn(), error: vi.fn() } },
      ],
    }).compileComponents();
  });
  async function editor() {
    const fixture = TestBed.createComponent(SalesInvoiceEditorPage);
    fixture.detectChanges();
    await new Promise((resolve) => setTimeout(resolve, 10));
    fixture.detectChanges();
    return { fixture, page: fixture.componentInstance };
  }
  function fill(page: SalesInvoiceEditorPage) {
    page['form'].controls.customerId.setValue('C-1');
    page['form'].controls.lines.at(0).controls.catalogItemId.setValue(item.id);
  }
  it('opens without writing and inherits article fields/rule, calculates decimal totals instantly', async () => {
    const { page, fixture } = await editor();
    expect(create).not.toHaveBeenCalled();
    fill(page);
    fixture.detectChanges();
    expect(page['form'].controls.lines.at(0).getRawValue()).toMatchObject({
      description: 'Catalog description',
      unit: 'box',
      group: 'B',
      unitPrice: '250',
      taxRate: '7.5',
    });
    page['form'].controls.lines.at(0).controls.quantity.setValue('2.5');
    expect(page['preview']()).toEqual({ subtotal: '625', taxTotal: '47', total: '672' });
    expect(fixture.nativeElement.querySelector('[formcontrolname="taxRate"]')).toBeNull();
  });
  it('saves the classified 48888 XOF draft with pending tax and restores it', async () => {
    rules.mockResolvedValue({ status: 'UNAVAILABLE', rules: [] });
    const { page, fixture } = await editor();
    fill(page);
    page['form'].controls.lines.at(0).patchValue({ description: 'LENOVO THINK PAD', quantity: '2', unitPrice: '24444' });
    fixture.detectChanges();
    expect(page['rateMissing'](0)).toBe(true);
    expect(page['form'].controls.lines.at(0).controls.group.value).toBe('B');
    expect(page['preview']()).toEqual({ subtotal: '48888', taxTotal: null, total: null });
    const saved: SalesDraftInvoice = { ...draft, customerId: 'C-1', customerSnapshot: { name: 'Client' },
      taxResolution: 'PENDING_RULE', subtotal: '48888', taxTotal: null, total: null, lineCount: 1,
      lines: [{ id: 'L-1', position: 1, catalogItemId: item.id, description: 'LENOVO THINK PAD',
        unit: 'box', quantity: '2', unitPrice: '24444', taxResolution: 'PENDING_RULE',
        fiscalClassification: { group: 'B', status: 'DECLARED' }, taxRate: null,
        subtotal: '48888', taxAmount: null, total: null, createdAt: timestamp, updatedAt: timestamp }] };
    create.mockResolvedValue({ data: saved, message: null });
    await page['save']();
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ lines: [expect.objectContaining({
      description: 'LENOVO THINK PAD', quantity: '2', unitPrice: '24444', taxRate: null,
    })] }));
    expect(page['saved']()).toEqual(saved);
    expect(page['preview']()).toEqual({ subtotal: '48888', taxTotal: null, total: null });
    expect(fixture.nativeElement.textContent).toContain('SALES.INVOICES.FISCAL_RATE.MISSING');
    expect(fixture.nativeElement.querySelector('a[href="/settings/fiscality"]')).not.toBeNull();
    expect(fixture.nativeElement.textContent).toContain('SALES.COMPOSER.PENDING');
    expect(fixture.nativeElement.querySelector('button[disabled]')?.textContent).toBeDefined();
  });
  it('previews fractional quantities and two-decimal currencies with exact half-up arithmetic', async () => {
    const { page } = await editor();
    page['form'].controls.currency.setValue('EUR'); fill(page);
    page['form'].controls.lines.at(0).patchValue({ quantity: '2.5', unitPrice: '10.01' });
    expect(page['preview']()).toEqual({ subtotal: '25.03', taxTotal: '1.88', total: '26.91' });
  });
  it('requires explicit entry for incompatible reference currency and does not convert', async () => {
    const { page } = await editor();
    page['form'].controls.currency.setValue('EUR');
    fill(page);
    expect(page['form'].controls.lines.at(0).controls.unitPrice.value).toBe('');
    expect(page['preview']()).toBeNull();
  });
  it('preserves the exact frozen command after an ambiguous save and retries without duplicate create intent', async () => {
    const { page } = await editor();
    fill(page);
    create.mockRejectedValueOnce(new HttpErrorResponse({ status: 0 }));
    await page['save']();
    expect(page['locked']()).toBe(true);
    const command = structuredClone(create.mock.calls[0][0]);
    create.mockResolvedValue({
      data: { ...draft, customerId: 'C-1', customerSnapshot: { name: 'Client' } },
      message: null,
    });
    await page['save']();
    expect(create.mock.calls[1][0]).toEqual(command);
    expect(page['locked']()).toBe(false);
  });
  it('does not silently overwrite a conflict; keeps form input and requires explicit reload', async () => {
    const { page } = await editor();
    fill(page);
    page['saved'].set(draft);
    update.mockRejectedValue(
      new HttpErrorResponse({ status: 409, error: { code: 'SALES_INVOICE_VERSION_CONFLICT' } }),
    );
    await page['save']();
    expect(page['locked']()).toBe(true);
    expect(page['form'].getRawValue().lines[0].description).toBe('Catalog description');
    await page['save']();
    expect(update).toHaveBeenCalledTimes(1);
  });
  it('preserves an existing unclassified draft rate instead of silently changing its financial meaning', async () => {
    const { page } = await editor();
    page['hydrate']({ ...draft, lineCount: 1, lines: [{ id: 'L-1', position: 1, description: 'Legacy line', quantity: '1', unitPrice: '100', taxRate: '7.5', subtotal: '100', taxAmount: '8', total: '108', createdAt: timestamp, updatedAt: timestamp }] });
    expect(page['form'].controls.lines.at(0).controls.taxRate.value).toBe('7.5');
  });
  it('does not send a command if tenant changes during approval refresh', async () => {
    const { page } = await editor(); fill(page);
    let finish!: (value: unknown) => void;
    rules.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const saving = page['save']();
    org.set('org-2'); finish({ status: 'APPROVED', rules: [{ group: 'B', ratePercent: '7.5' }] });
    await saving; expect(create).not.toHaveBeenCalled();
  });
  it('preserves uncertain successful-response parsing as the same retryable save intent', async () => {
    const { page } = await editor(); fill(page);
    create.mockRejectedValueOnce(new Error('Malformed response'));
    await page['save'](); expect(page['locked']()).toBe(true);
    create.mockResolvedValueOnce({ data: draft }); await page['save']();
    expect(create.mock.calls[1][0]).toEqual(create.mock.calls[0][0]);
  });
  it('saves deliberate free-form unclassified lines commercially without fetching approvals', async () => {
    const { page } = await editor();
    const calls = rules.mock.calls.length;
    page['form'].controls.customerId.setValue('C-1');
    page['form'].controls.lines
      .at(0)
      .patchValue({ description: 'Free service', unitPrice: '100', quantity: '2' });
    create.mockResolvedValue({ data: draft });
    await page['save']();
    expect(create.mock.calls[0][0].lines[0]).toMatchObject({
      fiscalClassification: null,
      taxRate: '0',
      quantity: '2',
    });
    expect(rules.mock.calls.length).toBe(calls);
  });
});
