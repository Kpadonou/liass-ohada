import { FiscalityApi, fiscalityKey } from '../../../identity/data-access/fiscality.api';
import { salesApprovedRate } from '../../utils/sales-approved-rate';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AuthStore } from '../../../identity/data-access/auth.store';
import { Component, computed, effect, inject, signal } from '@angular/core';
import { AbstractControl, FormBuilder, ReactiveFormsModule, type ValidationErrors, type ValidatorFn, Validators } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import {
  SalesInvoiceQuantitySchema,
  SalesInvoiceTaxRateSchema,
  SalesInvoiceUnitPriceSchema,
  type AddSalesInvoiceLineRequest,
  type SalesCatalogItem,
  type SalesInvoice,
  type SalesInvoiceLine,
  type UpdateSalesInvoiceLineRequest
} from '@liass-ohada/shared/sales';
import { TranslocoModule, TranslocoService } from '@ngneat/transloco';
import { injectQuery, QueryClient } from '@tanstack/angular-query-experimental';
import type { ZodType } from 'zod';

import { safeMessageFromError } from '../../../../core/notifications/notification-message';
import { NotificationService } from '../../../../core/notifications/notification.service';
import { LiassButtonComponent } from '../../../../shared/ui/button/button.component';
import { LiassSkeletonComponent } from '../../../../shared/ui/skeleton/skeleton.component';
import { SalesInvoicesApi } from '../../data-access/sales-invoices.api';
import { SalesInvoicesQueries } from '../../data-access/sales-invoices.queries';
import { SalesItemsQueries } from '../../data-access/sales-items.queries';
import { isSalesInvoiceVersionConflict, salesInvoiceErrorCode } from '../../utils/sales-invoice-errors';

export interface SalesInvoiceLineDialogData {
  invoice: SalesInvoice;
  line?: SalesInvoiceLine;
}

const PAGE_SIZE = 25;

export function invoiceLineUnitPatch(
  unit: string,
  dirty: boolean
): Pick<UpdateSalesInvoiceLineRequest, 'unit'> {
  if (!dirty) return {};
  const trimmed = unit.trim();
  return { unit: trimmed || null };
}

@Component({
  selector: 'liass-sales-invoice-line-dialog',
  imports: [MatSelectModule, LiassButtonComponent, LiassSkeletonComponent, MatButtonToggleModule, MatDialogModule, MatFormFieldModule, MatIconModule, MatInputModule, ReactiveFormsModule, TranslocoModule],
  templateUrl: './sales-invoice-line-dialog.component.html'
})
export class SalesInvoiceLineDialogComponent {
  protected readonly data = inject<SalesInvoiceLineDialogData>(MAT_DIALOG_DATA);
  protected readonly isBenin = inject(AuthStore).activeWorkspace()?.country === 'BJ';
  private readonly fiscality = inject(FiscalityApi);
  private readonly api = inject(SalesInvoicesApi);
  private readonly dialogRef = inject<MatDialogRef<SalesInvoiceLineDialogComponent, SalesInvoice | null>>(MatDialogRef);
  private readonly invoiceQueries = inject(SalesInvoicesQueries);
  private readonly itemQueries = inject(SalesItemsQueries);
  private readonly notification = inject(NotificationService);
  private readonly queryClient = inject(QueryClient);
  private readonly transloco = inject(TranslocoService);
  private readonly formBuilder = inject(FormBuilder);

  protected readonly isEdit = !!this.data.line;
  protected readonly sourceMode = signal<'catalog' | 'free'>(this.data.line?.catalogItemId ? 'catalog' : 'free');
  protected readonly selectedItem = signal<SalesCatalogItem | null>(null);
  protected readonly cursor = signal<string | undefined>(undefined);
  protected readonly cursorHistory = signal<string[]>([]);
  protected readonly submitting = signal(false);
  protected readonly errorMessage = signal<string | null>(null);
  protected readonly itemsQuery = injectQuery(() => this.itemQueries.list(
    { limit: PAGE_SIZE, cursor: this.cursor() }, !this.isEdit && this.sourceMode() === 'catalog'
  ));
  protected readonly items = computed(() => this.itemsQuery.data()?.items ?? []);
  protected readonly hasPrevious = computed(() => this.cursorHistory().length > 0);
  protected readonly hasNext = computed(() => !!this.itemsQuery.data()?.nextCursor);
  protected readonly form = this.formBuilder.nonNullable.group({
    fiscalGroup: [this.data.line?.fiscalClassification?.group ?? ''],
    description: [this.data.line?.description ?? '', [Validators.maxLength(2000)]],
    unit: [this.data.line?.unit ?? '', [Validators.maxLength(80)]],
    quantity: [this.data.line?.quantity ?? '1', [Validators.required, zodValidator(SalesInvoiceQuantitySchema)]],
    unitPrice: [this.data.line?.unitPrice ?? '0', [Validators.required, zodValidator(SalesInvoiceUnitPriceSchema)]],
    taxRate: [this.data.line?.taxRate ?? '0', [Validators.required, zodValidator(SalesInvoiceTaxRateSchema)]]
  });

  private readonly rulesContext = this.fiscality.context();
  protected readonly rulesQuery = injectQuery(() => ({
    queryKey: [...fiscalityKey(this.rulesContext, 'TEST'), 'rules'],
    queryFn: () => this.fiscality.rules(this.rulesContext),
    enabled: this.isBenin && this.fiscality.current(this.rulesContext),
    staleTime: 0,
    retry: false
  }));
  protected readonly ruleError = signal<string | null>(null);

  constructor() {
    this.form.controls.fiscalGroup.valueChanges.pipe(takeUntilDestroyed()).subscribe(() => this.applyApprovedRate());
    effect(() => {
      this.rulesQuery.data(); this.rulesQuery.isPending(); this.rulesQuery.isError();
      this.applyApprovedRate();
    });
  }

  private applyApprovedRate(): void {
    const group = this.form.controls.fiscalGroup.value;
    if (!this.isBenin || !group) { this.ruleError.set(null); return; }
    const rate = salesApprovedRate(this.rulesQuery.data(), group);
    if (rate !== undefined && this.fiscality.current(this.rulesContext)) {
      this.form.controls.taxRate.setValue(rate, { emitEvent: false });
      this.ruleError.set(null);
    } else {
      this.form.controls.taxRate.setValue('', { emitEvent: false });
      this.ruleError.set(this.transloco.translate(this.rulesQuery.isPending()
        ? 'SALES.INVOICES.FISCAL_RATE.LOADING' : this.rulesQuery.isError()
        ? 'SALES.INVOICES.FISCAL_RATE.UNAVAILABLE' : 'SALES.INVOICES.FISCAL_RATE.MISSING'));
    }
  }

  protected retryRules(): void { void this.rulesQuery.refetch(); }

  protected setMode(mode: 'catalog' | 'free'): void {
    if (this.isEdit) return;
    this.sourceMode.set(mode);
    this.selectedItem.set(null);
    this.form.controls.fiscalGroup.setValue('');
    this.form.controls.fiscalGroup.markAsPristine();
    this.errorMessage.set(null);
  }

  protected selectItem(item: SalesCatalogItem): void {
    if (item.isActive) {
      this.selectedItem.set(item);
      this.form.controls.fiscalGroup.setValue(item.fiscalClassification?.group ?? '');
      this.form.controls.fiscalGroup.markAsPristine();
    }
  }

  protected nextPage(): void {
    const next = this.itemsQuery.data()?.nextCursor;
    if (!next) return;
    this.cursorHistory.update((history) => [...history, this.cursor() ?? '']);
    this.cursor.set(next);
  }

  protected previousPage(): void {
    const history = [...this.cursorHistory()];
    const previous = history.pop();
    this.cursorHistory.set(history);
    this.cursor.set(previous || undefined);
  }

  protected async submit(): Promise<void> {
    const freeDescriptionMissing = !this.isEdit && this.sourceMode() === 'free' && !this.form.controls.description.value.trim();
    const catalogMissing = !this.isEdit && this.sourceMode() === 'catalog' && !this.selectedItem();
    if (this.form.invalid || freeDescriptionMissing || catalogMissing || this.submitting()) {
      this.form.markAllAsTouched();
      if (freeDescriptionMissing || catalogMissing) this.errorMessage.set(this.transloco.translate(freeDescriptionMissing ? 'SALES.INVOICES.VALIDATION.DESCRIPTION_REQUIRED' : 'SALES.INVOICES.VALIDATION.ITEM_REQUIRED'));
      return;
    }
    this.submitting.set(true);
    this.errorMessage.set(null);
    try {
      if (this.isBenin && this.form.controls.fiscalGroup.value) {
        // Refresh at save; no stale cached approval may silently supply a rate.
        let view;
        try { view = await this.fiscality.rules(this.rulesContext); }
        catch { this.ruleError.set(this.transloco.translate('SALES.INVOICES.FISCAL_RATE.UNAVAILABLE')); return; }
        const rate = salesApprovedRate(view, this.form.controls.fiscalGroup.value);
        if (rate === undefined) { this.ruleError.set(this.transloco.translate('SALES.INVOICES.FISCAL_RATE.MISSING')); return; }
        if (this.form.controls.taxRate.value !== rate) {
          this.form.controls.taxRate.setValue(rate);
          this.ruleError.set(this.transloco.translate('SALES.INVOICES.FISCAL_RATE.CHANGED'));
          return;
        }
        this.ruleError.set(null);
      }

      const result = this.isEdit
        ? await this.api.updateLine(this.data.invoice.id, this.data.line!.id, this.updatePayload())
        : await this.api.addLine(this.data.invoice.id, this.addPayload());
      this.notification.success(result.message ?? this.transloco.translate(this.isEdit ? 'SALES.INVOICES.NOTIFICATIONS.LINE_UPDATED' : 'SALES.INVOICES.NOTIFICATIONS.LINE_ADDED'));
      this.dialogRef.close(result.data);
    } catch (error) {
      const code = salesInvoiceErrorCode(error);
      const key = isSalesInvoiceVersionConflict(error) ? 'SALES.INVOICES.ERRORS.CONFLICT'
        : code === 'SALES_ITEM_INACTIVE' ? 'SALES.INVOICES.ERRORS.ITEM_INACTIVE'
        : code === 'SALES_ITEM_NOT_FOUND' ? 'SALES.INVOICES.ERRORS.ITEM_NOT_FOUND'
        : code === 'MAX_INVOICE_LINES_EXCEEDED' ? 'SALES.INVOICES.ERRORS.MAX_LINES'
        : this.isEdit ? 'SALES.INVOICES.ERRORS.LINE_UPDATE_FAILED' : 'SALES.INVOICES.ERRORS.LINE_ADD_FAILED';
      const knownDomainError = isSalesInvoiceVersionConflict(error) || code === 'SALES_ITEM_INACTIVE' || code === 'SALES_ITEM_NOT_FOUND' || code === 'MAX_INVOICE_LINES_EXCEEDED';
      const message = knownDomainError
        ? this.transloco.translate<string>(key) ?? key
        : safeMessageFromError(error) ?? this.transloco.translate<string>(key) ?? key;
      this.errorMessage.set(message);
      this.notification.error(message);
      if (code === 'SALES_ITEM_INACTIVE' || code === 'SALES_ITEM_NOT_FOUND') {
        await this.queryClient.invalidateQueries({ queryKey: this.itemQueries.rootKey() });
      }
      if (isSalesInvoiceVersionConflict(error)) {
        await Promise.all([
          this.queryClient.invalidateQueries({ queryKey: this.invoiceQueries.detailKey(this.data.invoice.id) }),
          this.queryClient.invalidateQueries({ queryKey: this.invoiceQueries.rootKey() })
        ]);
      }
    } finally { this.submitting.set(false); }
  }

  protected cancel(): void { if (!this.submitting()) this.dialogRef.close(null); }

  private addPayload(): AddSalesInvoiceLineRequest {
    const raw = this.form.getRawValue();
    const catalogItemId = this.sourceMode() === 'catalog' ? this.selectedItem()!.id : undefined;
    return {
      expectedVersion: this.data.invoice.version,
      ...(catalogItemId ? { catalogItemId } : {}),
      ...(!catalogItemId || this.form.controls.fiscalGroup.dirty ? { fiscalClassification: raw.fiscalGroup ? { group: raw.fiscalGroup as 'A' | 'B', status: 'DECLARED' as const } : null } : {}),
      ...((this.sourceMode() === 'free' || this.form.controls.description.dirty) && raw.description.trim() ? { description: raw.description.trim() } : {}),
      ...(this.form.controls.unit.dirty && raw.unit.trim() ? { unit: raw.unit.trim() } : {}),
      quantity: raw.quantity,
      unitPrice: raw.unitPrice,
      taxRate: raw.taxRate
    };
  }

  private updatePayload(): UpdateSalesInvoiceLineRequest {
    const raw = this.form.getRawValue();
    return {
      expectedVersion: this.data.invoice.version,
      description: raw.description.trim(),
      ...(this.form.controls.fiscalGroup.dirty ? { fiscalClassification: raw.fiscalGroup ? { group: raw.fiscalGroup as 'A' | 'B', status: 'DECLARED' as const } : null } : {}),
      ...invoiceLineUnitPatch(raw.unit, this.form.controls.unit.dirty),
      quantity: raw.quantity,
      unitPrice: raw.unitPrice,
      taxRate: raw.taxRate
    };
  }
}

function zodValidator(schema: ZodType): ValidatorFn {
  return (control: AbstractControl): ValidationErrors | null => schema.safeParse(control.value).success ? null : { decimal: true };
}
