import { Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import type { SalesInvoiceSummary } from '@liass-ohada/shared/sales';
import { TranslocoModule, TranslocoService } from '@ngneat/transloco';
import { injectQuery } from '@tanstack/angular-query-experimental';

import { ProductAccessState } from '../../../../core/product-access/product-access.state';
import { LiassButtonComponent } from '../../../../shared/ui/button/button.component';
import { LiassCardComponent } from '../../../../shared/ui/card/card.component';
import { LiassPageHeaderComponent } from '../../../../shared/ui/page-header/page-header.component';
import { LiassSkeletonComponent } from '../../../../shared/ui/skeleton/skeleton.component';
import { LiassStatusChipComponent } from '../../../../shared/ui/status-chip/status-chip.component';
import { SalesCapabilities } from '../../data-access/sales-capabilities';
import { SalesInvoicesQueries } from '../../data-access/sales-invoices.queries';
import { formatExactMoney } from '../../utils/exact-money-display';
import { formatInvoiceDate } from '../../utils/sales-invoice-dates';

const PAGE_SIZE = 50;

@Component({
  selector: 'liass-sales-invoices-page',
  host: { class: 'block' },
  imports: [LiassButtonComponent, LiassCardComponent, LiassPageHeaderComponent, LiassSkeletonComponent, LiassStatusChipComponent, MatIconModule, TranslocoModule],
  templateUrl: './sales-invoices.page.html'
})
export class SalesInvoicesPage {
  protected readonly capabilities = inject(SalesCapabilities);
  private readonly productAccess = inject(ProductAccessState);
  private readonly queries = inject(SalesInvoicesQueries);
  private readonly router = inject(Router);
  private readonly transloco = inject(TranslocoService);

  protected readonly cursor = signal<string | undefined>(undefined);
  protected readonly cursorHistory = signal<string[]>([]);
  protected readonly creating = signal(false);
  protected readonly availability = computed(() => this.productAccess.availability('SALES'));
  protected readonly canLoad = computed(() => this.availability() === 'AVAILABLE' && this.capabilities.canRead());
  protected readonly invoicesQuery = injectQuery(() => this.queries.list({ limit: PAGE_SIZE, cursor: this.cursor() }, this.canLoad()));
  protected readonly invoices = computed(() => this.invoicesQuery.data()?.items ?? []);
  protected readonly hasPrevious = computed(() => this.cursorHistory().length > 0);
  protected readonly hasNext = computed(() => !!this.invoicesQuery.data()?.nextCursor);

  protected money(value: string | null, currency: string): string {
    return value === null ? this.transloco.translate('SALES.COMPOSER.PENDING') : formatExactMoney(value, currency, this.transloco.getActiveLang());
  }

  protected reference(invoice: SalesInvoiceSummary): string { return invoice.id.slice(-8).toUpperCase(); }
  protected invoiceDate(value: string): string {
    return formatInvoiceDate(value, this.transloco.getActiveLang());
  }

  protected async createDraft(): Promise<void> {
    if (this.capabilities.canWrite()) await this.router.navigate(['/sales/invoices/new']);
  }

  protected open(invoice: SalesInvoiceSummary): void { void this.router.navigate(invoice.status === 'DRAFT' ? ['/sales/invoices', invoice.id, 'edit'] : ['/sales/invoices', invoice.id]); }

  protected nextPage(): void {
    const next = this.invoicesQuery.data()?.nextCursor;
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

  protected retry(): void { void this.invoicesQuery.refetch(); }
}
