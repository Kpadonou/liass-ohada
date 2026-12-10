import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { TranslocoService, TranslocoTestingModule } from '@ngneat/transloco';
import { provideTanStackQuery, QueryClient } from '@tanstack/angular-query-experimental';
import { vi } from 'vitest';
import { of } from 'rxjs';
import type { SalesDraftInvoice } from '@liass-ohada/shared/sales';
import { SalesInvoiceEditorPage } from './sales-invoice-editor.page';
import { AuthStore } from '../../../identity/data-access/auth.store';
import { ProductAccessState } from '../../../../core/product-access/product-access.state';
import { NotificationService } from '../../../../core/notifications/notification.service';
import { SalesInvoicesApi } from '../../data-access/sales-invoices.api';
import { SalesCustomersApi } from '../../data-access/sales-customers.api';
import { SalesItemsApi } from '../../data-access/sales-items.api';
import { SalesSettingsApi } from '../../data-access/sales-settings.api';

const timestamp = '2026-12-05T10:00:00.000Z';
const item = {
  id: 'ITEM-1',
  name: 'Article',
  unit: 'box',
  itemType: 'PRODUCT' as const,
  isActive: true,
  version: 1,
  createdAt: timestamp,
  updatedAt: timestamp,
  fiscalClassification: { group: 'B' as const, status: 'DECLARED' as const },
  referenceSellingPrice: { amount: '250', currency: 'XOF' },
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

function pendingDraftLine(id: string, position: number, quantity: string): SalesDraftInvoice['lines'][number] {
  return {
    id,
    position,
    catalogItemId: item.id,
    catalogItemVersion: item.version,
    description: item.name,
    unit: item.unit,
    quantity,
    unitPrice: item.referenceSellingPrice.amount,
    sellingPrice: { amount: item.referenceSellingPrice.amount, taxBasis: 'INCLUSIVE' },
    fiscalClassification: { group: 'B', status: 'DECLARED' },
    taxResolution: 'PENDING_RULE_TTC',
    taxRate: null,
    subtotal: null,
    taxAmount: null,
    total: String(Number(quantity) * Number(item.referenceSellingPrice.amount)),
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

describe('Sales invoice composer', () => {
  const create = vi.fn(),
    update = vi.fn();
  const customerRecords: Array<{ id: string; name: string; isActive: boolean }> = [];
  let customerReadFails = false;
  const org = signal('org-1');
  beforeEach(async () => {
    org.set('org-1');
    customerRecords.splice(0);
    customerReadFails = false;
    TestBed.resetTestingModule();
    create.mockReset();
    update.mockReset();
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
            hydrated: () => true,
            loading: () => false,
            workspaceLoading: () => false,
            workspacesLoaded: () => true,
            effectiveOrgId: () => org(),
            currentUserId: () => 'user-1',
            contextRevision: () => 1,
            activeWorkspaceType: () => 'COMPANY',
            activeWorkspace: () => ({ country: 'BJ', role: 'OWNER' }),
          },
        },
        { provide: ProductAccessState, useValue: { availability: () => 'AVAILABLE' } },
        { provide: SalesInvoicesApi, useValue: { create, update, get: vi.fn() } },
        {
          provide: SalesCustomersApi,
          useValue: {
            list: async () => ({ items: [...customerRecords] }),
            get: async (id: string) => {
              if (customerReadFails) throw new Error('Customer unavailable');
              return customerRecords.find((customer) => customer.id === id) ?? { id, name: 'Client', isActive: true };
            },
          },
        },
        { provide: SalesItemsApi, useValue: { list: async () => ({ items: [item] }), beninTaxReference: async () => ({ country: 'BJ', catalogId: 'BENIN_DGI_TAX_GROUPS', catalogVersion: '2026-12-10.1', maintainedBy: 'FISCAL_COMPLIANCE', sourceReviewedAt: '2026-12-10', sources: [], groups: [{ code: 'A', label: 'EXO', description: 'Exempt', treatment: 'EXEMPTION', selectable: true, clarificationRequired: false, sources: [] }, { code: 'B', label: 'TAX', description: 'Taxable', treatment: 'ORDINARY_VAT', rate: { value: 18, basis: 'OFFICIAL_LEGAL_RULE', source: { title: 'CGI', kind: 'BENIN_CGI', version: '2026', location: 'official' } }, selectable: true, clarificationRequired: true, sources: [] }, { code: 'C', label: 'EXP', description: 'Export', treatment: 'EXPORT', selectable: true, clarificationRequired: true, sources: [] }, { code: 'D', label: 'MP', description: 'Exceptional', treatment: 'EXCEPTIONAL', selectable: true, clarificationRequired: true, sources: [] }, { code: 'E', label: 'TPS', description: 'TPS', treatment: 'TPS', selectable: true, clarificationRequired: true, sources: [] }, { code: 'F', label: 'RES', description: 'Reserved', treatment: 'RESERVED', selectable: false, clarificationRequired: true, sources: [] }] }) } },
        { provide: SalesSettingsApi, useValue: { get: async () => ({ settings: { orgId: 'org-1', defaultCurrency: 'XOF', enabledCurrencies: ['XOF', 'EUR'], version: 1, createdAt: timestamp, updatedAt: timestamp }, availableCurrencies: ['XOF', 'EUR'] }) } },
        { provide: NotificationService, useValue: { success: vi.fn(), error: vi.fn() } },
      ],
    }).compileComponents();
  });
  async function editor() {
    const fixture = TestBed.createComponent(SalesInvoiceEditorPage);
    fixture.detectChanges();
    if (fixture.componentInstance['isBenin']) await vi.waitFor(() => expect(fixture.componentInstance['taxReferenceQuery'].isSuccess()).toBe(true));
    await vi.waitFor(() => expect(fixture.componentInstance['itemsQuery'].isSuccess()).toBe(true));
    await vi.waitFor(() => expect(fixture.componentInstance['settingsQuery'].isSuccess()).toBe(true));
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
      description: 'Article',
      unit: 'box',
      group: 'B',
      unitPrice: '250',
      taxRate: '18',
    });
    page['form'].controls.lines.at(0).controls.quantity.setValue('2.5');
    expect(page['preview']()).toEqual({ subtotal: '530', taxTotal: '95', total: '625', lineTotals: ['625'] });
    expect(fixture.nativeElement.querySelector('[formcontrolname="taxRate"]')).toBeNull();
  });
  it('saves the classified 48888 XOF draft with shared-reference tax and restores it', async () => {
    const { page, fixture } = await editor();
    fill(page);
    page['form'].controls.lines.at(0).patchValue({ description: 'LENOVO THINK PAD', quantity: '2', unitPrice: '24444' });
    fixture.detectChanges();
    expect(page['rateMissing'](0)).toBe(false);
    expect(page['form'].controls.lines.at(0).controls.group.value).toBe('B');
    expect(page['preview']()).toEqual({ subtotal: '41431', taxTotal: '7457', total: '48888', lineTotals: ['48888'] });
    const saved: SalesDraftInvoice = { ...draft, customerId: 'C-1', customerSnapshot: { name: 'Client' },
      taxResolution: 'RESOLVED', subtotal: '41431', taxTotal: '7457', total: '48888', lineCount: 1,
      lines: [{ id: 'L-1', position: 1, catalogItemId: item.id, catalogItemVersion: 1, description: 'LENOVO THINK PAD',
        unit: 'box', quantity: '2', unitPrice: '20715.5', sellingPrice: { amount: '24444', taxBasis: 'INCLUSIVE' }, taxResolution: 'RESOLVED',
        fiscalClassification: { group: 'B', status: 'DECLARED' }, taxRate: '18',
        subtotal: '41431', taxAmount: '7457', total: '48888', createdAt: timestamp, updatedAt: timestamp }] };
    create.mockResolvedValue({ data: saved, message: null });
    await page['save']();
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ lines: [{
      catalogItemId: item.id, catalogItemVersion: 1, quantity: '2'
    }] }));
    expect(page['saved']()).toEqual(saved);
    expect(page['preview']()).toEqual({ subtotal: '41431', taxTotal: '7457', total: '48888', lineTotals: ['48888'] });
    expect(fixture.nativeElement.textContent).not.toContain('SALES.COMPOSER.TAX_PENDING_INDICATOR');
    expect(fixture.nativeElement.textContent).not.toContain('SALES.COMPOSER.TAX_RULES_PENDING');
    expect(fixture.nativeElement.textContent).not.toContain('SALES.INVOICES.FISCAL_RATE.MISSING');
    expect(fixture.nativeElement.querySelectorAll('a[href="/settings/fiscality"]')).toHaveLength(0);
    expect(fixture.nativeElement.textContent).not.toContain('SALES.COMPOSER.PENDING');
  });
  it('keeps a saved and rehydrated EUR TTC draft pending while preserving its 300 EUR total', async () => {
    const eurItem = { ...item, name: 'HP Elite Book', referenceSellingPrice: { amount: '300', currency: 'EUR' } };
    TestBed.overrideProvider(SalesItemsApi, { useValue: { list: async () => ({ items: [eurItem] }), beninTaxReference: async () => ({ country: 'BJ', catalogId: 'BENIN_DGI_TAX_GROUPS', catalogVersion: '2026-12-10.1', maintainedBy: 'FISCAL_COMPLIANCE', sourceReviewedAt: '2026-12-10', sources: [], groups: [
      { code: 'A', label: 'EXO', description: 'Exempt', treatment: 'EXEMPTION', selectable: true, clarificationRequired: false, sources: [] },
      { code: 'B', label: 'TAX', description: 'Taxable', treatment: 'ORDINARY_VAT', rate: { value: 18, basis: 'OFFICIAL_LEGAL_RULE', source: { title: 'CGI', kind: 'BENIN_CGI', version: '2026', location: 'official' } }, selectable: true, clarificationRequired: true, sources: [] },
      { code: 'C', label: 'EXP', description: 'Export', treatment: 'EXPORT', selectable: true, clarificationRequired: true, sources: [] },
      { code: 'D', label: 'MP', description: 'Exceptional', treatment: 'EXCEPTIONAL', selectable: true, clarificationRequired: true, sources: [] },
      { code: 'E', label: 'TPS', description: 'TPS', treatment: 'TPS', selectable: true, clarificationRequired: true, sources: [] },
      { code: 'F', label: 'RES', description: 'Reserved', treatment: 'RESERVED', selectable: false, clarificationRequired: true, sources: [] }
    ] }) } });
    const saved: SalesDraftInvoice = {
      ...draft, currency: 'EUR', customerId: 'C-1', customerSnapshot: { name: 'DOSSA' },
      taxResolution: 'PENDING_RULE_TTC', subtotal: null, taxTotal: null, total: '300', lineCount: 1,
      lines: [{ id: 'LINE-1', position: 1, catalogItemId: eurItem.id, catalogItemVersion: eurItem.version,
        description: 'HP Elite Book', unit: 'box', quantity: '1', unitPrice: '300',
        sellingPrice: { amount: '300', taxBasis: 'INCLUSIVE' },
        fiscalClassification: { group: 'B', status: 'DECLARED' }, taxResolution: 'PENDING_RULE_TTC',
        taxRate: null, subtotal: null, taxAmount: null, total: '300', createdAt: timestamp, updatedAt: timestamp }],
    };
    create.mockResolvedValue({ data: saved, message: null });
    const { fixture, page } = await editor();
    page['form'].controls.currency.setValue('EUR');
    fill(page);
    expect(page['form'].controls.lines.at(0).getRawValue()).toMatchObject({
      description: 'HP Elite Book', group: 'B', unitPrice: '300',
    });
    expect(page['preview']()).toMatchObject({ subtotal: null, taxTotal: null, total: '300.00' });

    await page['save']();
    fixture.detectChanges();
    expect(page['saved']()).toEqual(saved);
    expect(page['preview']()).toMatchObject({ subtotal: null, taxTotal: null, total: '300' });
    expect(fixture.nativeElement.textContent).toContain('SALES.COMPOSER.PENDING');
    expect(fixture.nativeElement.textContent).toContain('300');

    page['hydrate'](structuredClone(saved));
    fixture.detectChanges();
    expect(page['preview']()).toMatchObject({ subtotal: null, taxTotal: null, total: '300' });
    expect(page['rateMissing'](0)).toBe(true);
  });
  it('inherits a TTC reference price and calculates tax from the shared reference', async () => {
    TestBed.overrideProvider(SalesItemsApi, { useValue: { beninTaxReference: async () => ({ country: 'BJ', catalogId: 'BENIN_DGI_TAX_GROUPS', catalogVersion: '2026-12-10.1', maintainedBy: 'FISCAL_COMPLIANCE', sourceReviewedAt: '2026-12-10', sources: [], groups: [
      { code: 'A', label: 'EXO', description: 'Exempt', treatment: 'EXEMPTION', selectable: true, clarificationRequired: false, sources: [] },
      { code: 'B', label: 'TAX', description: 'Taxable', treatment: 'ORDINARY_VAT', rate: { value: 18, basis: 'OFFICIAL_LEGAL_RULE', source: { title: 'CGI', kind: 'BENIN_CGI', version: '2026', location: 'official' } }, selectable: true, clarificationRequired: true, sources: [] },
      { code: 'C', label: 'EXP', description: 'Export', treatment: 'EXPORT', selectable: true, clarificationRequired: true, sources: [] },
      { code: 'D', label: 'MP', description: 'Exceptional', treatment: 'EXCEPTIONAL', selectable: true, clarificationRequired: true, sources: [] },
      { code: 'E', label: 'TPS', description: 'TPS', treatment: 'TPS', selectable: true, clarificationRequired: true, sources: [] },
      { code: 'F', label: 'RES', description: 'Reserved', treatment: 'RESERVED', selectable: false, clarificationRequired: true, sources: [] }
    ] }), list: async () => ({ items: [{ ...item,
      name: 'LENOVO THINK PAD', referenceSellingPrice: { amount: '24444', currency: 'XOF' } }] }) } });
    const { page, fixture } = await editor();
    fill(page);
    const line = page['form'].controls.lines.at(0);
    line.controls.quantity.setValue('2');
    fixture.detectChanges();
    expect(line.getRawValue()).toMatchObject({ description: 'LENOVO THINK PAD', group: 'B',
      unitPrice: '24444' });
    expect(page['preview']()).toEqual({ subtotal: '41431', taxTotal: '7457', total: '48888',
      lineTotals: ['48888'] });
    expect(fixture.nativeElement.querySelector('[formcontrolname="unit"]')).toBeNull();
    expect(fixture.nativeElement.querySelector('[formcontrolname="taxRate"]')).toBeNull();
  });
  it('shows the TTC subtotal of complete lines when another line is incomplete without enabling issue', async () => {
    const { page, fixture } = await editor();
    fill(page);
    page['form'].controls.lines.at(0).controls.quantity.setValue('2');
    page['form'].controls.lines.push(page['lineForm']());
    fixture.detectChanges();

    expect(page['preview']()).toEqual({
      subtotal: null,
      taxTotal: null,
      total: null,
      lineTotals: ['500', null],
      provisionalTtcSubtotal: '500',
    });
    expect(fixture.nativeElement.textContent).toContain('SALES.COMPOSER.PROVISIONAL_TTC_SUBTOTAL');
    expect(fixture.nativeElement.textContent).toContain('500');
    expect(fixture.nativeElement.textContent).toContain('SALES.COMPOSER.INCOMPLETE_PARTIAL_TOTALS');
    const issueButtons = fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>;
    const issueButton = Array.from(issueButtons)
      .find((button) => button.textContent?.includes('SALES.INVOICES.ACTIONS.ISSUE'));
    expect(issueButton?.disabled).toBe(true);
    await page['save']();
    expect(create).not.toHaveBeenCalled();
  });
  it('preserves fractional TTC totals when Benin EUR tax calculation is unsupported', async () => {
    const { page } = await editor();
    page['form'].controls.currency.setValue('EUR'); fill(page);
    page['form'].controls.lines.at(0).patchValue({ quantity: '2.5', unitPrice: '10.01' });
    expect(page['preview']()).toEqual({ subtotal: null, taxTotal: null, total: '25.03', lineTotals: ['25.03'] });
  });
  it('formats displayed money with currency grouping and the active language decimal separator', async () => {
    const { page } = await editor();
    const i18n = TestBed.inject(TranslocoService);

    expect(page['money']('1234567')).toBe('1 234 567 XOF');
    page['form'].controls.currency.setValue('EUR');
    expect(page['money']('24444.50')).toBe('24 444,50 EUR');

    i18n.setActiveLang('en');
    expect(page['money']('1234567.50')).toBe('1,234,567.50 EUR');
  });
  it('shows access loading until authentication hydration resolves', async () => {
    const hydrated = signal(false);
    const workspacesLoaded = signal(false);
    TestBed.overrideProvider(AuthStore, { useValue: {
      hydrated: () => hydrated(), loading: () => false, workspaceLoading: () => false,
      workspacesLoaded: () => workspacesLoaded(), effectiveOrgId: () => org(),
      currentUserId: () => 'user-1', contextRevision: () => 1,
      activeWorkspaceType: () => 'COMPANY', activeWorkspace: () => ({ country: 'BJ', role: 'OWNER' }),
    } });
    const { fixture, page } = await editor();
    expect(page['accessResolving']()).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('SALES.INVOICES.ACCESS.CHECKING');
    expect(fixture.nativeElement.textContent).not.toContain('SALES.INVOICES.ACCESS.UNAVAILABLE_DESCRIPTION');
    hydrated.set(true);
    fixture.detectChanges();
    expect(page['accessResolving']()).toBe(true);
    workspacesLoaded.set(true);
    fixture.detectChanges();
    expect(page['accessResolving']()).toBe(false);
  });
  it('translates known unit codes and keeps an unknown historical value unchanged', async () => {
    const { page } = await editor();
    const i18n = TestBed.inject(TranslocoService);
    i18n.setTranslation({ SALES: { ITEMS: { UNITS: { UNIT: 'Unité' } } } }, 'fr');
    expect(page['unitLabel']('UNIT')).toBe('Unité');
    expect(page['unitLabel']('UNITE')).toBe('Unité');
    expect(page['unitLabel']('Unite custom')).toBe('Unite custom');
  });
  it('requires explicit entry for incompatible reference currency and does not convert', async () => {
    const { page } = await editor();
    page['form'].controls.currency.setValue('EUR');
    fill(page);
    expect(page['form'].controls.lines.at(0).controls.unitPrice.value).toBe('');
    expect(page['preview']()).toMatchObject({
      subtotal: null,
      taxTotal: null,
      total: null,
      lineTotals: [null],
      provisionalTtcSubtotal: null,
    });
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
  it('preserves the same create intent after a server 500 with an ambiguous outcome', async () => {
    const { page } = await editor();
    fill(page);
    create.mockRejectedValueOnce(new HttpErrorResponse({ status: 500 }));
    await page['save']();

    expect(page['locked']()).toBe(true);
    const command = structuredClone(create.mock.calls[0][0]);
    expect(page['attempt']?.request).toEqual(command);

    create.mockResolvedValueOnce({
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
    expect(page['form'].getRawValue().lines[0].description).toBe('Article');
    await page['save']();
    expect(update).toHaveBeenCalledTimes(1);
  });
  it('locks an older HT draft rather than silently presenting its price as TTC', async () => {
    const { page } = await editor();
    page['hydrate']({ ...draft, lineCount: 1, lines: [{ id: 'L-1', position: 1, description: 'Legacy line', quantity: '1', unitPrice: '100', taxRate: '18', subtotal: '100', taxAmount: '8', total: '108', createdAt: timestamp, updatedAt: timestamp }] });
    expect(page['locked']()).toBe(true);
    expect(page['error']()).toBeTruthy();
  });
  it('does not send a command if tenant changes before save', async () => {
    const { page } = await editor(); fill(page);
    org.set('org-2');
    await page['save'](); expect(create).not.toHaveBeenCalled();
  });
  it('preserves uncertain successful-response parsing as the same retryable save intent', async () => {
    const { page } = await editor(); fill(page);
    create.mockRejectedValueOnce(new Error('Malformed response'));
    await page['save'](); expect(page['locked']()).toBe(true);
    create.mockResolvedValueOnce({ data: draft }); await page['save']();
    expect(create.mock.calls[1][0]).toEqual(create.mock.calls[0][0]);
  });
  it('does not save a free-form line without a catalog item', async () => {
    const { page } = await editor();
    page['form'].controls.customerId.setValue('C-1');
    page['form'].controls.lines
      .at(0)
      .patchValue({ description: 'Free service', unitPrice: '100', quantity: '2' });
    await page['save']();
    expect(create).not.toHaveBeenCalled();
  });
  it('keeps other rows while adding and selecting a newly created item', async () => {
    const { page } = await editor();
    fill(page);
    page['addLine']();
    const created = { ...item, id: 'ITEM-NEW', name: 'New service', version: 4,
      referenceSellingPrice: { amount: '500', currency: 'XOF' } };
    vi.spyOn(page['dialog'], 'open').mockReturnValue({ afterClosed: () => of(created) } as never);
    await page['createItem'](1);
    expect(page['form'].controls.lines.at(1).getRawValue()).toMatchObject({
      catalogItemId: 'ITEM-NEW', catalogItemVersion: 4, description: 'New service', unitPrice: '500'
    });
    expect(page['form'].controls.lines.at(0).controls.catalogItemId.value).toBe(item.id);
    expect(page['itemOptions']()).toContainEqual({ value: 'ITEM-NEW', label: 'New service (B)' });
    expect(page['preview']()?.total).toBe('750');
    page['removeLine'](0);
    expect(page['form'].controls.lines.length).toBe(1);
    expect(page['form'].controls.lines.at(0).controls.catalogItemId.value).toBe('ITEM-NEW');
  });
  it('appends repeated additions, preserves existing line state, scrolls to and focuses the new row', async () => {
    const { page, fixture } = await editor();
    const section = fixture.nativeElement.querySelector('section[formarrayname="lines"]') as HTMLElement;
    expect(section.querySelector('h2')?.parentElement?.querySelector('liass-button')).toBeTruthy();
    expect(section.querySelectorAll('liass-button').length).toBe(2); // Add Line and the single row action.
    expect(section.querySelector('h2')?.parentElement?.className).toContain('sticky');
    fill(page);
    const originalLine = page['form'].controls.lines.at(0);
    originalLine.controls.quantity.setValue('2');

    page['addLine']();
    fixture.detectChanges();
    const firstNewRow = section.querySelectorAll<HTMLElement>('[data-testid="invoice-line-row"]')[1];
    const firstScrollIntoView = vi.fn();
    firstNewRow.scrollIntoView = firstScrollIntoView;
    await new Promise((resolve) => setTimeout(resolve, 1));
    expect(page['form'].controls.lines.at(0)).toBe(originalLine);
    expect(firstScrollIntoView).toHaveBeenCalledWith({ block: 'nearest', behavior: 'smooth' });
    expect(document.activeElement).toBe(section.querySelectorAll('liass-searchable-select input')[1]);

    page['form'].controls.lines.at(1).controls.quantity.setValue('5');
    page['addLine']();
    fixture.detectChanges();
    const secondNewRow = section.querySelectorAll<HTMLElement>('[data-testid="invoice-line-row"]')[2];
    const secondScrollIntoView = vi.fn();
    secondNewRow.scrollIntoView = secondScrollIntoView;
    await new Promise((resolve) => setTimeout(resolve, 1));

    const selectors = Array.from(section.querySelectorAll('liass-searchable-select input'));
    expect(selectors).toHaveLength(3);
    expect(secondScrollIntoView).toHaveBeenCalledWith({ block: 'nearest', behavior: 'smooth' });
    expect(document.activeElement).toBe(selectors[2]);
    expect(page['form'].controls.lines.at(0)).toBe(originalLine);
    expect(page['form'].controls.lines.at(1).controls.quantity.value).toBe('5');
    expect(originalLine.controls.quantity.value).toBe('2');

    page['removeLine'](1);
    expect(page['form'].controls.lines.length).toBe(2);
    expect(page['form'].controls.lines.at(0)).toBe(originalLine);
    expect(originalLine.controls.quantity.value).toBe('2');
  });
  it('saves appended line order and restores that order from the saved draft', async () => {
    const { page, fixture } = await editor();
    const saved: SalesDraftInvoice = {
      ...draft,
      customerId: 'C-1',
      customerSnapshot: { name: 'Client' },
      lineCount: 2,
      taxResolution: 'PENDING_RULE_TTC',
      subtotal: null,
      taxTotal: null,
      total: '750',
      lines: [pendingDraftLine('L-1', 1, '2'), pendingDraftLine('L-2', 2, '1')],
    };
    page['hydrate'](saved);
    page['addLine']();
    fixture.detectChanges();
    await new Promise((resolve) => setTimeout(resolve, 1));
    page['form'].controls.lines.at(2).controls.catalogItemId.setValue(item.id);
    page['form'].controls.lines.at(2).controls.quantity.setValue('3');

    const updated: SalesDraftInvoice = {
      ...saved,
      version: 2,
      lineCount: 3,
      total: '1500',
      lines: [pendingDraftLine('L-1', 1, '2'), pendingDraftLine('L-2', 2, '1'), pendingDraftLine('L-NEW', 3, '3')],
    };
    update.mockResolvedValue({ data: updated, message: null });
    await page['save']();

    expect(update).toHaveBeenCalledWith('INV-1', expect.objectContaining({
      expectedVersion: saved.version,
      lines: [
        { id: 'L-1', catalogItemId: item.id, catalogItemVersion: item.version, quantity: '2' },
        { id: 'L-2', catalogItemId: item.id, catalogItemVersion: item.version, quantity: '1' },
        { catalogItemId: item.id, catalogItemVersion: item.version, quantity: '3' },
      ],
    }));
    expect(page['saved']()?.lines.map((line) => line.id)).toEqual(['L-1', 'L-2', 'L-NEW']);

    page['hydrate'](updated);
    expect(page['form'].controls.lines.controls.map((line) => line.controls.id.value)).toEqual(['L-1', 'L-2', 'L-NEW']);
    expect(page['form'].controls.lines.controls.map((line) => line.controls.quantity.value)).toEqual(['2', '1', '3']);
  });
  it('keeps a selected item readable when the catalog page changes', async () => {
    const { page } = await editor();
    fill(page);
    page['itemCursor'].set('another-page');
    expect(page['itemOptions']()).toContainEqual({ value: item.id, label: 'Article (B)' });
    expect(page['form'].controls.lines.at(0).controls.unitPrice.value).toBe('250');
  });
  it('selects a newly created customer without changing the item row', async () => {
    const { page, fixture } = await editor();
    fill(page);
    const created = { id: 'C-NEW', name: 'New customer', isActive: true };
    vi.spyOn(page['dialog'], 'open').mockReturnValue({ afterClosed: () => of(created) } as never);
    await page['createCustomer']();
    expect(page['form'].controls.customerId.value).toBe('C-NEW');
    expect(page['customerOptions']()).toContainEqual({ value: 'C-NEW', label: 'New customer' });
    expect(page['form'].controls.lines.at(0).controls.catalogItemId.value).toBe(item.id);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('liass-searchable-select input')?.value).toBe('New customer');
  });
  it('keeps the selected customer name visible after pagination and on draft reload', async () => {
    customerRecords.push({ id: 'C-DOSSA', name: 'DOSSA', isActive: true });
    const { page, fixture } = await editor();
    page['form'].controls.customerId.setValue('C-DOSSA');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('liass-searchable-select input')?.value).toBe('DOSSA');

    customerRecords.splice(0, customerRecords.length, { id: 'C-OTHER', name: 'Autre client', isActive: true });
    page['customerCursor'].set('next-cursor');
    fixture.detectChanges();
    await new Promise((resolve) => setTimeout(resolve, 10));
    fixture.detectChanges();
    expect(page['customerOptions']()).toContainEqual({ value: 'C-DOSSA', label: 'DOSSA' });
    expect(fixture.nativeElement.querySelector('liass-searchable-select input')?.value).toBe('DOSSA');

    customerReadFails = true;
    page['hydrate']({ ...draft, customerId: 'C-1', customerSnapshot: { name: 'Client sauvegardé' } });
    fixture.detectChanges();
    await new Promise((resolve) => setTimeout(resolve, 10));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('liass-searchable-select input')?.value).toBe('Client sauvegardé');
    expect(fixture.nativeElement.querySelector('liass-searchable-select input')?.value).not.toBe('C-1');
  });
  it('leaves invoice selections unchanged when creation is canceled', async () => {
    const { page } = await editor();
    fill(page);
    vi.spyOn(page['dialog'], 'open').mockReturnValue({ afterClosed: () => of(null) } as never);
    await page['createCustomer']();
    await page['createItem'](0);
    expect(page['form'].controls.customerId.value).toBe('C-1');
    expect(page['form'].controls.lines.at(0).controls.catalogItemId.value).toBe(item.id);
  });
  it('renders a saved commercial snapshot even if the current item has changed', async () => {
    const { page, fixture } = await editor();
    const saved: SalesDraftInvoice = { ...draft, lineCount: 1, customerId: 'C-1', customerSnapshot: { name: 'Client' },
      total: '48888', subtotal: null, taxTotal: null, taxResolution: 'PENDING_RULE_TTC',
      lines: [{ id: 'L-1', position: 1, catalogItemId: item.id, catalogItemVersion: 1,
        description: 'LENOVO THINK PAD', unit: 'UNITE', quantity: '2', unitPrice: '24444',
        sellingPrice: { amount: '24444', taxBasis: 'INCLUSIVE' }, taxResolution: 'PENDING_RULE_TTC',
        fiscalClassification: { group: 'B', status: 'DECLARED' }, taxRate: null,
        subtotal: null, taxAmount: null, total: '48888', createdAt: timestamp, updatedAt: timestamp }] };
    page['hydrate'](saved);
    fixture.detectChanges();
    expect(page['preview']()).toEqual({ subtotal: null, taxTotal: null, total: '48888', lineTotals: ['48888'] });
    expect(page['itemOptions']()).toContainEqual({ value: item.id, label: 'LENOVO THINK PAD (B)' });
    expect(fixture.nativeElement.textContent).toContain('48');
  });
  it('explains a stale catalog version without replacing the selected price', async () => {
    const { page } = await editor();
    fill(page);
    create.mockRejectedValue(new HttpErrorResponse({
      status: 409, error: { code: 'SALES_ITEM_VERSION_CONFLICT' }
    }));
    await page['save']();
    expect(page['error']()).toContain('SALES.COMPOSER.STALE_ITEM');
    expect(page['form'].controls.lines.at(0).controls.unitPrice.value).toBe('250');
    expect(page['locked']()).toBe(false);
  });
});
