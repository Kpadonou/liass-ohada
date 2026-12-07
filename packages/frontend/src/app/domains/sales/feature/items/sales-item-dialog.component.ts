import { AuthStore } from '../../../identity/data-access/auth.store';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import {
  type CreateSalesCatalogItemRequest,
  type SalesCatalogItem,
  type SalesCatalogItemType,
  type UpdateSalesCatalogItemRequest
} from '@liass-ohada/shared/sales';
import { TranslocoModule, TranslocoService } from '@ngneat/transloco';
import { QueryClient } from '@tanstack/angular-query-experimental';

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
}

@Component({
  selector: 'liass-sales-item-dialog',
  imports: [LiassButtonComponent, LiassSearchableSelectComponent, MatDialogModule, MatFormFieldModule, MatInputModule, MatSelectModule, ReactiveFormsModule, TranslocoModule],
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
  private readonly formBuilder = inject(FormBuilder);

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
  protected readonly form = this.formBuilder.nonNullable.group({
    referencePrice: [this.data.item?.referenceSellingPrice?.amount ?? '', [Validators.required, Validators.pattern(/^(0|[1-9]\d{0,17})(\.\d{1,6})?$/)]],
    referenceCurrency: [this.data.item?.referenceSellingPrice?.currency ?? this.data.currency ?? 'XOF', Validators.pattern(/^[A-Z]{3}$/)],
    fiscalGroup: [this.data.item?.fiscalClassification?.group ?? ''],
    itemType: [this.data.item?.itemType ?? 'PRODUCT', Validators.required],
    name: [this.data.item?.name ?? '', [Validators.required, Validators.maxLength(160)]],
    unit: [this.data.item?.unit ?? '', [Validators.required, Validators.maxLength(80)]]
  });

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

  private createPayload(): CreateSalesCatalogItemRequest {
    const raw = this.form.getRawValue();
    return {
      itemType: raw.itemType as SalesCatalogItemType,
      referenceSellingPrice: { amount: raw.referencePrice, currency: raw.referenceCurrency },
      fiscalClassification: raw.fiscalGroup ? { group: raw.fiscalGroup as 'A' | 'B', status: 'DECLARED' } : null,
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
      this.form.reset({
        referencePrice: current.referenceSellingPrice?.amount ?? '',
        referenceCurrency: current.referenceSellingPrice?.currency ?? 'XOF',
        fiscalGroup: current.fiscalClassification?.group ?? '',
        itemType: current.itemType,
        name: current.name,
        unit: current.unit ?? ''
      });
    } catch {
      // The conflict remains visible and the dialog stays open if refresh also fails.
    }
  }
}
