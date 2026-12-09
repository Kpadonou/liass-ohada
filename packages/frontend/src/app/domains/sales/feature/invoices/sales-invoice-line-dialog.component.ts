import { Component, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { TranslocoModule, TranslocoService } from '@ngneat/transloco';
import { injectQuery, QueryClient } from '@tanstack/angular-query-experimental';
import { SalesInvoiceQuantitySchema, type SalesInvoice, type SalesInvoiceLine } from '@liass-ohada/shared/sales';
import type { SalesCatalogItem } from '@liass-ohada/shared/sales-multicurrency';
import { NotificationService } from '../../../../core/notifications/notification.service';
import { LiassButtonComponent } from '../../../../shared/ui/button/button.component';
import { LiassSkeletonComponent } from '../../../../shared/ui/skeleton/skeleton.component';
import { SalesInvoicesApi } from '../../data-access/sales-invoices.api';
import { SalesInvoicesQueries } from '../../data-access/sales-invoices.queries';
import { SalesItemsQueries } from '../../data-access/sales-items.queries';

export interface SalesInvoiceLineDialogData { invoice: SalesInvoice; line?: SalesInvoiceLine; }

@Component({
  selector: 'liass-sales-invoice-line-dialog',
  imports: [LiassButtonComponent, LiassSkeletonComponent, MatDialogModule, MatFormFieldModule, MatInputModule, ReactiveFormsModule, TranslocoModule],
  templateUrl: './sales-invoice-line-dialog.component.html'
})
export class SalesInvoiceLineDialogComponent {
  protected readonly data = inject<SalesInvoiceLineDialogData>(MAT_DIALOG_DATA);
  private readonly api = inject(SalesInvoicesApi);
  private readonly dialogRef = inject<MatDialogRef<SalesInvoiceLineDialogComponent, SalesInvoice | null>>(MatDialogRef);
  private readonly invoiceQueries = inject(SalesInvoicesQueries);
  private readonly itemQueries = inject(SalesItemsQueries);
  private readonly queryClient = inject(QueryClient);
  private readonly notification = inject(NotificationService);
  private readonly transloco = inject(TranslocoService);
  private readonly formBuilder = inject(FormBuilder);
  protected readonly isEdit = !!this.data.line;
  protected readonly selectedItem = signal<SalesCatalogItem | null>(null);
  protected readonly cursor = signal<string | undefined>(undefined);
  protected readonly cursorHistory = signal<string[]>([]);
  protected readonly submitting = signal(false);
  protected readonly errorMessage = signal<string | null>(null);
  protected readonly itemsQuery = injectQuery(() => this.itemQueries.list({ limit: 25, cursor: this.cursor() }, !this.isEdit));
  protected readonly items = computed(() => this.itemsQuery.data()?.items ?? []);
  protected readonly hasPrevious = computed(() => this.cursorHistory().length > 0);
  protected readonly hasNext = computed(() => !!this.itemsQuery.data()?.nextCursor);
  protected readonly form = this.formBuilder.nonNullable.group({
    quantity: [this.data.line?.quantity ?? '1', [Validators.required,
      (control: { value: string }) => SalesInvoiceQuantitySchema.safeParse(control.value).success ? null : { decimal: true }]]
  });
  protected selectItem(item: SalesCatalogItem): void {
    if (item.isActive && item.referenceSellingPrice?.currency === this.data.invoice.currency) this.selectedItem.set(item);
  }
  protected nextPage(): void {
    const next = this.itemsQuery.data()?.nextCursor;
    if (!next) return;
    this.cursorHistory.update(history => [...history, this.cursor() ?? '']);
    this.cursor.set(next);
  }
  protected previousPage(): void {
    const history = [...this.cursorHistory()];
    const previous = history.pop();
    this.cursorHistory.set(history);
    this.cursor.set(previous || undefined);
  }
  protected async submit(): Promise<void> {
    if (this.form.invalid || this.submitting() || (!this.isEdit && !this.selectedItem())) {
      this.form.markAllAsTouched();
      if (!this.isEdit && !this.selectedItem()) this.errorMessage.set(this.transloco.translate('SALES.INVOICES.VALIDATION.ITEM_REQUIRED'));
      return;
    }
    this.submitting.set(true);
    this.errorMessage.set(null);
    try {
      const result = this.isEdit
        ? await this.api.updateLine(this.data.invoice.id, this.data.line!.id,
          { expectedVersion: this.data.invoice.version, quantity: this.form.controls.quantity.value })
        : await this.api.addLine(this.data.invoice.id,
          { expectedVersion: this.data.invoice.version, catalogItemId: this.selectedItem()!.id,
            catalogItemVersion: this.selectedItem()!.version, quantity: this.form.controls.quantity.value });
      await Promise.all([
        this.queryClient.invalidateQueries({ queryKey: this.invoiceQueries.detailKey(this.data.invoice.id) }),
        this.queryClient.invalidateQueries({ queryKey: this.invoiceQueries.rootKey() })
      ]);
      this.notification.success(result.message ?? this.transloco.translate(this.isEdit ? 'SALES.INVOICES.NOTIFICATIONS.LINE_UPDATED' : 'SALES.INVOICES.NOTIFICATIONS.LINE_ADDED'));
      this.dialogRef.close(result.data);
    } catch (error) {
      const message = error instanceof Error ? error.message : this.transloco.translate('SALES.INVOICES.ERRORS.LINE_ADD_FAILED');
      this.errorMessage.set(message);
      this.notification.error(message);
    } finally { this.submitting.set(false); }
  }
  protected cancel(): void { if (!this.submitting()) this.dialogRef.close(null); }
}
