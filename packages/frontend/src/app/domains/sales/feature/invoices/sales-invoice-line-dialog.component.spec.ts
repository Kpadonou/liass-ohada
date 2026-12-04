import { describe, expect, it } from 'vitest';

import { invoiceLineUnitPatch } from './sales-invoice-line-dialog.component';

describe('invoiceLineUnitPatch', () => {
  it('omits an untouched unit', () => {
    expect(invoiceLineUnitPatch('hour', false)).toEqual({});
  });

  it('uses null to explicitly clear a modified unit', () => {
    expect(invoiceLineUnitPatch('   ', true)).toEqual({ unit: null });
  });

  it('sends a trimmed replacement unit', () => {
    expect(invoiceLineUnitPatch(' day ', true)).toEqual({ unit: 'day' });
  });
});

import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { TranslocoTestingModule } from '@ngneat/transloco';
import { provideTanStackQuery, QueryClient, queryOptions } from '@tanstack/angular-query-experimental';
import { vi } from 'vitest';
import { AuthStore } from '../../../identity/data-access/auth.store';
import { FiscalityApi } from '../../../identity/data-access/fiscality.api';
import { SalesInvoiceLineDialogComponent } from './sales-invoice-line-dialog.component';
import { SalesInvoicesApi } from '../../data-access/sales-invoices.api';
import { SalesInvoicesQueries } from '../../data-access/sales-invoices.queries';
import { SalesItemsQueries } from '../../data-access/sales-items.queries';
import { NotificationService } from '../../../../core/notifications/notification.service';
import type { SalesCatalogItem, SalesInvoice } from '@liass-ohada/shared/sales';
import { salesApprovedRate } from '../../utils/sales-approved-rate';
import type { OrganizationRulesViewSchema } from '@liass-ohada/shared/shared';
import type { z } from 'zod';

describe('approved organization rates in the Sales line editor', () => {
  let country: string;
  let view: z.infer<typeof OrganizationRulesViewSchema>;
  const rules = vi.fn();
  const api = { addLine: vi.fn(), updateLine: vi.fn() };
  const invoice = { id: 'draft', version: 7 } as SalesInvoice;
  const data: { invoice: SalesInvoice; line?: unknown } = { invoice };
  beforeEach(async () => {
    vi.clearAllMocks(); country = 'BJ'; data.line = undefined;
    view = { version: 1, status: 'APPROVED', canManage: false, rules: [
      { group: 'A', treatment: 'VAT', label: 'Synthetic A', ratePercent: '0' },
      { group: 'B', treatment: 'VAT', label: 'Synthetic B', ratePercent: '18' }
    ] };
    rules.mockImplementation(async () => view);
    api.addLine.mockResolvedValue({ data: invoice }); api.updateLine.mockResolvedValue({ data: invoice });
    await TestBed.configureTestingModule({
      imports: [SalesInvoiceLineDialogComponent, TranslocoTestingModule.forRoot({ langs: { en: {} }, preloadLangs: true,
        translocoConfig: { availableLangs: ['en'], defaultLang: 'en', missingHandler: { logMissingKey: false, useFallbackTranslation: false, allowEmpty: false } } })],
      providers: [
        provideTanStackQuery(new QueryClient({ defaultOptions: { queries: { retry: false } } })),
        { provide: AuthStore, useValue: { activeWorkspace: () => ({ country }) } },
        { provide: FiscalityApi, useValue: { context: () => ({ org: 'org', user: 'issuer', revision: 1 }), current: () => true, rules } },
        { provide: MAT_DIALOG_DATA, useValue: data }, { provide: MatDialogRef, useValue: { close: vi.fn() } },
        { provide: SalesInvoicesApi, useValue: api },
        { provide: NotificationService, useValue: { success: vi.fn(), error: vi.fn() } },
        { provide: SalesInvoicesQueries, useValue: {} },
        { provide: SalesItemsQueries, useValue: { list: () => queryOptions({ queryKey: ['items'], queryFn: async () => ({ items: [] }) }) } }
      ]
    }).compileComponents();
  });
  async function editor() {
    const fixture = TestBed.createComponent(SalesInvoiceLineDialogComponent);
    fixture.detectChanges();
    await vi.waitFor(() => expect(fixture.componentInstance['rulesQuery'].isPending()).toBe(country !== 'BJ'));
    fixture.detectChanges();
    return fixture;
  }
  function item(group: 'A' | 'B') { return { id: group, isActive: true, fiscalClassification: { group, status: 'DECLARED' } } as SalesCatalogItem; }
  it.each(['A', 'B'] as const)('applies approved rate when catalog group %s is selected and sends exact draft values', async group => {
    const fixture = await editor(), component = fixture.componentInstance;
    component['setMode']('catalog'); component['selectItem'](item(group));
    fixture.detectChanges();
    expect(component['form'].controls.taxRate.value).toBe(group === 'A' ? '0' : '18');
    expect(fixture.nativeElement.querySelector('input[formControlName="taxRate"]').readOnly).toBe(true);
    component['form'].patchValue({ unitPrice: '1000', quantity: '2' });
    await component['submit']();
    expect(api.addLine).toHaveBeenCalledWith('draft', expect.objectContaining({ expectedVersion: 7, catalogItemId: group, taxRate: group === 'A' ? '0' : '18', quantity: '2', unitPrice: '1000' }));
  });
  it('updates manual group changes and corrects an existing draft mismatch before save', async () => {
    data.line = { id: 'line', description: 'Existing', quantity: '1', unitPrice: '1000', taxRate: '0', fiscalClassification: { group: 'B', status: 'DECLARED' } };
    const fixture = await editor(), component = fixture.componentInstance;
    expect(component['form'].controls.taxRate.value).toBe('18');
    component['form'].controls.fiscalGroup.setValue('A');
    expect(component['form'].controls.taxRate.value).toBe('0');
    component['form'].controls.fiscalGroup.setValue('B');
    await component['submit']();
    expect(api.updateLine).toHaveBeenCalledWith('draft', 'line', expect.objectContaining({ expectedVersion: 7, taxRate: '18' }));
  });
  it.each(['MISSING', 'REVOKED'] as const)('blocks %s rules without displaying a fabricated rate', async status => {
    view.status = status;
    const fixture = await editor(), component = fixture.componentInstance;
    component['selectItem'](item('B')); fixture.detectChanges();
    expect(component['form'].controls.taxRate.value).toBe('');
    expect(component['ruleError']()).toContain('MISSING');
    await component['submit'](); expect(api.addLine).not.toHaveBeenCalled();
  });
  it('rechecks revocation and read failures at save', async () => {
    const fixture = await editor(), component = fixture.componentInstance;
    component['setMode']('catalog'); component['selectItem'](item('B'));
    view.status = 'REVOKED';
    await component['submit'](); expect(api.addLine).not.toHaveBeenCalled();
    expect(component['ruleError']()).toContain('MISSING');
    rules.mockRejectedValue(Error('unavailable'));
    await component['submit'](); expect(component['ruleError']()).toContain('UNAVAILABLE');
  });
  it('retains non-BJ commercial rates without fetching Benin rules', async () => {
    const fixture = await (async () => { country = 'TG'; return editor(); })();
    const component = fixture.componentInstance;
    component['form'].controls.taxRate.setValue('7.5'); component['selectItem'](item('B'));
    expect(component['form'].controls.taxRate.value).toBe('7.5'); expect(rules).not.toHaveBeenCalled();
    expect(salesApprovedRate({ ...view, rules: [view.rules[1], view.rules[1]] }, 'B')).toBeUndefined();
  });
});
