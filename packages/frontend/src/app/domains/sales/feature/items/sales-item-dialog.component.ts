import { AuthStore } from '../../../identity/data-access/auth.store';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatExpansionModule } from '@angular/material/expansion';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import {
  type CreateSalesCatalogItemRequest,
  type SalesCatalogItem,
  type SalesCatalogItemType,
  type UpdateSalesCatalogItemRequest
} from '@liass-ohada/shared/sales-multicurrency';
import { TranslocoModule, TranslocoService } from '@ngneat/transloco';
import { QueryClient } from '@tanstack/angular-query-experimental';
import { injectQuery } from '@tanstack/angular-query-experimental';
import type { BeninTaxGroupCode } from '@liass-ohada/shared/fiscal-compliance';

import { safeMessageFromError } from '../../../../core/notifications/notification-message';
import { NotificationService } from '../../../../core/notifications/notification.service';
import { LiassButtonComponent } from '../../../../shared/ui/button/button.component';
import {
  LiassSearchableSelectComponent,
  type LiassSearchableSelectOption,
} from '../../../../shared/ui/searchable-select/searchable-select.component';
import { SalesItemsApi } from '../../data-access/sales-items.api';
import { SalesItemsQueries } from '../../data-access/sales-items.queries';

export interface SalesItemDialogData {
  mode: 'create' | 'edit';
  item?: SalesCatalogItem;
  currency?: string;
  enabledCurrencies?: string[];
}

@Component({
  selector: 'liass-sales-item-dialog',
  imports: [LiassButtonComponent, LiassSearchableSelectComponent, MatDialogModule, MatExpansionModule, MatFormFieldModule, MatInputModule, MatSelectModule, ReactiveFormsModule, TranslocoModule],
  templateUrl: './sales-item-dialog.component.html'
})
export class SalesItemDialogComponent {
  protected readonly isBenin = inject(AuthStore).activeWorkspace()?.country === 'BJ';
  private readonly api = inject(SalesItemsApi);
  protected readonly data = inject<SalesItemDialogData>(MAT_DIALOG_DATA);
  private readonly dialogRef = inject<MatDialogRef<SalesItemDialogComponent, SalesCatalogItem | null>>(MatDialogRef);
  private readonly notification = inject(NotificationService);
  private readonly queryClient = inject(QueryClient);
  private readonly queries = inject(SalesItemsQueries);
  private readonly transloco = inject(TranslocoService);
  private readonly formBuilder = inject(FormBuilder).nonNullable;

  protected readonly errorMessage = signal<string | null>(null);
  protected readonly submitting = signal(false);
  protected readonly isEdit = this.data.mode === 'edit';
  private readonly unitCodes = [
    'UNIT', 'PIECE', 'PACK', 'BOX', 'KG', 'G', 'TON', 'L', 'ML', 'M', 'M2', 'M3',
    'HOUR', 'DAY', 'MONTH', 'SERVICE', 'SESSION', 'TRIP',
  ] as const;
  protected readonly unitOptions = computed<LiassSearchableSelectOption[]>(() => {
    const options: LiassSearchableSelectOption[] = this.unitCodes.map((unit) => ({
      value: unit,
      labelKey: `SALES.ITEMS.UNITS.${unit}`,
    }));
    const current = this.data.item?.unit;
    if (current && !this.unitCodes.some((unit) => unit === current)) {
      options.unshift({
        value: current,
        label: `${current} · ${this.transloco.translate('SALES.ITEMS.FORM.EXISTING_UNIT')}`,
      });
    }
    return options;
  });
  private readonly authoritativeItem = signal(this.data.item);
  protected readonly form = this.formBuilder.group({
    referencePrice: [this.data.item?.referenceSellingPrice?.amount ?? '', [Validators.required, Validators.pattern(/^(0|[1-9]\d{0,17})(\.\d{1,6})?$/)]],
    additionalSellingPrices: this.formBuilder.array((this.data.item?.additionalSellingPrices ?? []).map((price) => this.priceForm(price.currency, price.amount))),
    fiscalGroup: [this.data.item?.fiscalClassification?.group ?? '', this.isBenin ? Validators.required : []],
    itemType: [this.data.item?.itemType ?? 'PRODUCT', Validators.required],
    name: [this.data.item?.name ?? '', [Validators.required, Validators.maxLength(160)]],
    unit: [this.data.item?.unit ?? '', [Validators.required, Validators.maxLength(80)]]
  });
  protected readonly taxReferenceQuery = injectQuery(() => ({
    queryKey: ['fiscal-compliance', 'references', 'BJ', 'tax-groups'],
    queryFn: () => this.api.beninTaxReference(), enabled: this.isBenin, retry: false,
    staleTime: 5 * 60 * 1000,
  }));
  protected readonly fiscalGroups = computed(() => this.taxReferenceQuery.data()?.groups.filter(group => group.selectable) ?? []);
  protected readonly primaryCurrency = computed(() => this.authoritativeItem()?.referenceSellingPrice?.currency ?? this.data.currency ?? 'XOF');
  protected readonly availableCurrencies = [...new Set(this.data.enabledCurrencies ?? [this.data.currency ?? 'XOF'])];
  protected unusedCurrencies(): string[] { return this.availableCurrencies.filter((currency) =>
    currency !== this.primaryCurrency() && !this.form.controls.additionalSellingPrices.controls.some((price) => price.controls.currency.value === currency),
  ); }
  protected currencyOptions(index: number): LiassSearchableSelectOption[] {
    const current = this.form.controls.additionalSellingPrices.at(index).controls.currency.value;
    const usedByOtherRows = new Set(this.form.controls.additionalSellingPrices.controls
      .filter((_price, row) => row !== index)
      .map((price) => price.controls.currency.value));
    return [...new Set([...this.availableCurrencies.filter((currency) => currency !== this.primaryCurrency() && !usedByOtherRows.has(currency)), ...(current ? [current] : [])])]
      .map((currency) => ({ value: currency, label: currency }));
  }

  protected async submit(): Promise<void> {
    if (this.form.invalid || this.submitting()) {
      this.form.markAllAsTouched();
      return;
    }
    this.submitting.set(true);
    this.errorMessage.set(null);
    try {
      const result = this.isEdit
        ? await this.api.update(this.data.item!.id, this.updatePayload())
        : await this.api.create(this.createPayload());
      const fallback = this.isEdit ? 'SALES.ITEMS.NOTIFICATIONS.UPDATED' : 'SALES.ITEMS.NOTIFICATIONS.CREATED';
      this.notification.success(result.message ?? this.transloco.translate(fallback));
      this.dialogRef.close(result.data);
    } catch (error) {
      const conflict = this.isEdit && error instanceof HttpErrorResponse && error.status === 409;
      const fallback = conflict
        ? 'SALES.ITEMS.ERRORS.CONFLICT'
        : this.isEdit ? 'SALES.ITEMS.ERRORS.UPDATE_FAILED' : 'SALES.ITEMS.ERRORS.CREATE_FAILED';
      const fallbackMessage = this.transloco.translate<string>(fallback);
      const message = conflict ? fallbackMessage : safeMessageFromError(error) ?? fallbackMessage;
      this.errorMessage.set(message);
      this.notification.error(message);
      if (conflict && this.data.item) await this.reloadAfterConflict(this.data.item.id);
    } finally {
      this.submitting.set(false);
    }
  }

  protected cancel(): void { if (!this.submitting()) this.dialogRef.close(null); }

  protected addSellingPrice(): void {
    if (this.unusedCurrencies().length) this.form.controls.additionalSellingPrices.push(this.priceForm());
  }

  protected removeSellingPrice(index: number): void {
    this.form.controls.additionalSellingPrices.removeAt(index);
  }

  private createPayload(): CreateSalesCatalogItemRequest {
    const raw = this.form.getRawValue();
    return {
      itemType: raw.itemType as SalesCatalogItemType,
      referenceSellingPrice: { amount: raw.referencePrice, currency: this.primaryCurrency() },
      additionalSellingPrices: raw.additionalSellingPrices.map((price) => ({ amount: price.amount, currency: price.currency })),
      fiscalClassification: raw.fiscalGroup ? { group: raw.fiscalGroup as BeninTaxGroupCode, status: 'DECLARED' } : null,
      name: raw.name.trim(),
      unit: raw.unit.trim()
    };
  }

  private updatePayload(): UpdateSalesCatalogItemRequest {
    return { ...this.createPayload(), expectedVersion: this.authoritativeItem()!.version };
  }

  private async reloadAfterConflict(itemId: string): Promise<void> {
    await this.queryClient.invalidateQueries({ queryKey: this.queries.rootKey() });
    await this.queryClient.invalidateQueries({ queryKey: this.queries.detailKey(itemId) });
    try {
      const current = await this.queryClient.fetchQuery(this.queries.detail(itemId));
      this.authoritativeItem.set(current);
      this.form.controls.additionalSellingPrices.clear();
      for (const price of current.additionalSellingPrices ?? []) {
        this.form.controls.additionalSellingPrices.push(this.priceForm(price.currency, price.amount));
      }
      this.form.reset({
        referencePrice: current.referenceSellingPrice?.amount ?? '',
        fiscalGroup: current.fiscalClassification?.group ?? '',
        itemType: current.itemType,
        name: current.name,
        unit: current.unit ?? '',
      });
    } catch {
      // The conflict remains visible and the dialog stays open if refresh also fails.
    }
  }

  private priceForm(currency = '', amount = '') {
    return this.formBuilder.group({
      amount: [amount, [Validators.required, Validators.pattern(/^(0|[1-9]\d{0,17})(\.\d{1,6})?$/)]],
      currency: [currency, Validators.required],
    });
  }
}
