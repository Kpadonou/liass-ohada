import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import type { SalesCatalogItem } from '@liass-ohada/shared/sales';
import { TranslocoTestingModule } from '@ngneat/transloco';
import { provideTanStackQuery, QueryClient } from '@tanstack/angular-query-experimental';
import { vi } from 'vitest';

import { NotificationService } from '../../../../core/notifications/notification.service';
import { AuthStore } from '../../../identity/data-access/auth.store';
import { SalesItemsApi } from '../../data-access/sales-items.api';
import { SalesItemsQueries } from '../../data-access/sales-items.queries';
import { SalesItemDialogComponent } from './sales-item-dialog.component';

describe('SalesItemDialogComponent', () => {
  const api = { create: vi.fn(), update: vi.fn() };
  const dialogRef = { close: vi.fn() };
  const notification = { error: vi.fn(), success: vi.fn() };
  const queries = {
    detail: vi.fn((id: string) => ({ queryKey: ['sales', 'org-sales', 'items', id] })),
    detailKey: vi.fn((id: string) => ['sales', 'org-sales', 'items', id]),
    rootKey: vi.fn(() => ['sales', 'org-sales', 'items'])
  };

  beforeEach(async () => {
    TestBed.resetTestingModule();
    vi.clearAllMocks();
    await TestBed.configureTestingModule({
      imports: [
        SalesItemDialogComponent,
        TranslocoTestingModule.forRoot({
          langs: { en: translations },
          preloadLangs: true,
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' }
        })
      ],
      providers: [
        provideTanStackQuery(new QueryClient({ defaultOptions: { queries: { retry: false } } })),
        { provide: MAT_DIALOG_DATA, useValue: { mode: 'edit', item: item() } },
        { provide: MatDialogRef, useValue: dialogRef },
        { provide: NotificationService, useValue: notification },
        { provide: AuthStore, useValue: { activeWorkspace: () => ({ country: 'TG' }) } },
        { provide: SalesItemsApi, useValue: api },
        { provide: SalesItemsQueries, useValue: queries }
      ]
    }).compileComponents();
  });

  it('submits only catalog mutable fields with the authoritative expectedVersion', async () => {
    api.update.mockResolvedValue({ data: item({ name: 'Conseil premium', version: 8 }), message: null });
    const fixture = TestBed.createComponent(SalesItemDialogComponent);
    fixture.componentInstance['form'].patchValue({ name: '  Conseil premium  ', unit: ' Heure ' });

    await fixture.componentInstance['submit']();

    expect(api.update).toHaveBeenCalledWith('SI-1', {
      expectedVersion: 7,
      fiscalClassification: null,
      referenceSellingPrice: { amount: '100', currency: 'XOF' },
      additionalSellingPrices: [],
      itemType: 'SERVICE',
      name: 'Conseil premium',
      unit: 'Heure'
    });
    const payload = api.update.mock.calls[0][1];
    for (const excluded of ['id', 'isActive', 'createdAt', 'updatedAt', 'price', 'currency', 'taxRate', 'stock', 'sku', 'barcode']) {
      expect(payload).not.toHaveProperty(excluded);
    }
    expect(dialogRef.close).toHaveBeenCalledWith(expect.objectContaining({ version: 8 }));
  });

  it('keeps invalid required or overlong input in the dialog', async () => {
    const fixture = TestBed.createComponent(SalesItemDialogComponent);
    fixture.componentInstance['form'].patchValue({ name: '', unit: '' });
    fixture.componentInstance['form'].controls.unit.markAsTouched();
    fixture.detectChanges();

    await fixture.componentInstance['submit']();
    fixture.detectChanges();

    expect(api.update).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain('Required.');
    expect(fixture.nativeElement.querySelector('liass-searchable-select[formcontrolname="unit"]')).toBeTruthy();
  });

  it('offers searchable standard units and retains an unlisted existing value without free-text editing', () => {
    const fixture = TestBed.createComponent(SalesItemDialogComponent);
    const component = fixture.componentInstance;
    fixture.detectChanges();

    expect(component['unitOptions']().some((option) => option.value === 'HOUR')).toBe(true);
    expect(component['unitOptions']().find((option) => option.value === 'Heure')?.label).toContain('current unit');
    expect(fixture.nativeElement.querySelector('liass-searchable-select[formcontrolname="unit"]')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('input[formcontrolname="unit"]')).toBeNull();
  });

  it('reloads authoritative data after 409 and retries with its latest version', async () => {
    api.update
      .mockRejectedValueOnce(new HttpErrorResponse({ status: 409, statusText: 'Conflict' }))
      .mockResolvedValueOnce({ data: item({ version: 9 }), message: null });
    const queryClient = TestBed.inject(QueryClient);
    const fetchQuery = vi.spyOn(queryClient, 'fetchQuery').mockResolvedValue(item({ name: 'Concurrent service', version: 8 }));
    const invalidateQueries = vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue(undefined);
    const fixture = TestBed.createComponent(SalesItemDialogComponent);

    await fixture.componentInstance['submit']();

    expect(dialogRef.close).not.toHaveBeenCalled();
    expect(notification.error).toHaveBeenCalledWith('Item changed. Latest data reloaded.');
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ['sales', 'org-sales', 'items'] });
    expect(fixture.componentInstance['form'].controls.name.value).toBe('Concurrent service');

    await fixture.componentInstance['submit']();
    expect(api.update).toHaveBeenLastCalledWith('SI-1', expect.objectContaining({ expectedVersion: 8 }));
  });
  it('creates a TTC-priced catalog item and returns the authoritative record', async () => {
    TestBed.overrideProvider(MAT_DIALOG_DATA, { useValue: { mode: 'create', currency: 'XOF' } });
    api.create.mockResolvedValue({ data: item({ id: 'SI-NEW', version: 1 }), message: null });
    const fixture = TestBed.createComponent(SalesItemDialogComponent);
    fixture.componentInstance['form'].patchValue({ name: 'New service', unit: 'HOUR', referencePrice: '24444' });
    await fixture.componentInstance['submit']();
    expect(api.create).toHaveBeenCalledWith(expect.objectContaining({
      name: 'New service', unit: 'HOUR',
      referenceSellingPrice: { amount: '24444', currency: 'XOF' }
    }));
    expect(dialogRef.close).toHaveBeenCalledWith(expect.objectContaining({ id: 'SI-NEW' }));
  });
  it('stores an additional explicit TTC price in an enabled currency without conversion', async () => {
    TestBed.overrideProvider(MAT_DIALOG_DATA, { useValue: { mode: 'create', currency: 'XOF', enabledCurrencies: ['XOF', 'USD'] } });
    api.create.mockResolvedValue({ data: item({ id: 'SI-MULTI' }), message: null });
    const fixture = TestBed.createComponent(SalesItemDialogComponent);
    const component = fixture.componentInstance;
    component['form'].patchValue({ name: 'Multi-currency service', unit: 'HOUR', referencePrice: '24000' });
    component['addSellingPrice']();
    component['form'].controls.additionalSellingPrices.at(0).patchValue({ currency: 'USD', amount: '17.25' });
    await component['submit']();
    expect(api.create).toHaveBeenCalledWith(expect.objectContaining({
      referenceSellingPrice: { amount: '24000', currency: 'XOF' },
      additionalSellingPrices: [{ amount: '17.25', currency: 'USD' }],
    }));
  });
});

function item(overrides: Partial<SalesCatalogItem> = {}): SalesCatalogItem {
  return {
    id: 'SI-1', itemType: 'SERVICE', name: 'Conseil', unit: 'Heure',
    referenceSellingPrice: { amount: '100', currency: 'XOF' },
    isActive: true, version: 7, createdAt: '2026-08-01T10:00:00.000Z', updatedAt: '2026-08-01T10:00:00.000Z',
    ...overrides
  };
}

const translations = {
  COMMON: { ACTIONS: { CANCEL: 'Cancel', CREATE: 'Create', SAVE: 'Save' }, VALIDATION: { REQUIRED: 'Required.' } },
  SALES: { ITEMS: {
    DIALOG: { CREATE_TITLE: 'New item', EDIT_TITLE: 'Edit item', SUBTITLE: 'Catalog details' },
    ERRORS: { CONFLICT: 'Item changed. Latest data reloaded.', CREATE_FAILED: 'Create failed.', UPDATE_FAILED: 'Update failed.' },
    FORM: {
      DESCRIPTION: 'Description', TYPE: 'Type', MAX_LENGTH: 'Maximum length exceeded.', NAME: 'Name',
      UNIT: 'Unit', UNIT_HINT: 'Choose a standard unit.', UNIT_PLACEHOLDER: 'Search for a unit', EXISTING_UNIT: 'current unit'
      , PRIMARY_TTC_PRICE: 'Primary TTC selling price', PRIMARY_TTC_HINT: 'Organization default currency.',
      ADDITIONAL_PRICES: 'Additional currency prices', ADDITIONAL_PRICES_HINT: 'No conversion.',
      PRICE_CURRENCY: 'Currency', PRICE_CURRENCY_PLACEHOLDER: 'Search currency', ADDITIONAL_TTC_PRICE: 'TTC price',
      REMOVE_PRICE: 'Remove price', ADD_PRICE: 'Add price'
    },
    UNITS: { UNIT: 'Unit', PIECE: 'Piece', PACK: 'Pack', BOX: 'Box', KG: 'Kilogram', G: 'Gram', TON: 'Tonne', L: 'Litre', ML: 'Millilitre', M: 'Metre', M2: 'Square metre', M3: 'Cubic metre', HOUR: 'Hour', DAY: 'Day', MONTH: 'Month', SERVICE: 'Service', SESSION: 'Session', TRIP: 'Trip' },
    NOTIFICATIONS: { CREATED: 'Item created.', UPDATED: 'Item updated.' },
    TYPES: { PRODUCT: 'Article', SERVICE: 'Service' }
  } }
};
