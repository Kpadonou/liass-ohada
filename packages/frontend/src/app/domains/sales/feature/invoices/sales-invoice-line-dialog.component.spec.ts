import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { TranslocoTestingModule } from '@ngneat/transloco';
import { provideTanStackQuery, QueryClient, queryOptions } from '@tanstack/angular-query-experimental';
import { describe, expect, it, vi } from 'vitest';
import { SalesInvoiceLineDialogComponent } from './sales-invoice-line-dialog.component';
import { SalesInvoicesApi } from '../../data-access/sales-invoices.api';
import { SalesInvoicesQueries } from '../../data-access/sales-invoices.queries';
import { SalesItemsQueries } from '../../data-access/sales-items.queries';
import { NotificationService } from '../../../../core/notifications/notification.service';
import type { SalesInvoice } from '@liass-ohada/shared/sales';

describe('catalog-only invoice line editor', () => {
  const invoice = { id: 'draft', version: 7, currency: 'XOF' } as SalesInvoice;
  const api = { addLine: vi.fn(), updateLine: vi.fn() };
  async function editor(line?: { id: string; quantity: string; description: string }) {
    vi.clearAllMocks();
    api.addLine.mockResolvedValue({ data: invoice });
    api.updateLine.mockResolvedValue({ data: invoice });
    await TestBed.configureTestingModule({
      imports: [SalesInvoiceLineDialogComponent, TranslocoTestingModule.forRoot({ langs: { en: {} }, preloadLangs: true,
        translocoConfig: { availableLangs: ['en'], defaultLang: 'en', missingHandler: { logMissingKey: false, useFallbackTranslation: false, allowEmpty: false } } })],
      providers: [
        provideTanStackQuery(new QueryClient({ defaultOptions: { queries: { retry: false } } })),
        { provide: MAT_DIALOG_DATA, useValue: { invoice, line } },
        { provide: MatDialogRef, useValue: { close: vi.fn() } },
        { provide: SalesInvoicesApi, useValue: api },
        { provide: NotificationService, useValue: { success: vi.fn(), error: vi.fn() } },
        { provide: SalesInvoicesQueries, useValue: { rootKey: () => ['invoices'], detailKey: () => ['invoice', 'draft'] } },
        { provide: SalesItemsQueries, useValue: { list: () => queryOptions({ queryKey: ['items'], queryFn: async () => ({ items: [] }) }) } }
      ]
    }).compileComponents();
    const fixture = TestBed.createComponent(SalesInvoiceLineDialogComponent);
    fixture.detectChanges();
    return fixture.componentInstance;
  }
  it('adds only a selected catalog version and quantity', async () => {
    const component = await editor();
    component['selectItem']({ id: 'item', version: 3, isActive: true,
      referenceSellingPrice: { amount: '24444', currency: 'XOF' } } as never);
    component['form'].controls.quantity.setValue('2');
    await component['submit']();
    expect(api.addLine).toHaveBeenCalledWith('draft', {
      expectedVersion: 7, catalogItemId: 'item', catalogItemVersion: 3, quantity: '2'
    });
  });
  it('edits quantity without sending price or classification', async () => {
    const component = await editor({ id: 'line', quantity: '1', description: 'Item' });
    component['form'].controls.quantity.setValue('3');
    await component['submit']();
    expect(api.updateLine).toHaveBeenCalledWith('draft', 'line', { expectedVersion: 7, quantity: '3' });
  });
});
