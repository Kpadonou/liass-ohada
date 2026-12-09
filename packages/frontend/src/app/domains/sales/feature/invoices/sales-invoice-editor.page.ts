import { Location } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  Component,
  ElementRef,
  HostListener,
  QueryList,
  ViewChildren,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators, type ValidatorFn } from '@angular/forms';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { TranslocoModule, TranslocoService } from '@ngneat/transloco';
import { injectQuery, QueryClient } from '@tanstack/angular-query-experimental';
import { firstValueFrom } from 'rxjs';
import {
  SalesInvoiceQuantitySchema,
  SalesInvoiceUnitPriceSchema,
  SalesInvoiceTaxRateSchema,
  CreateSalesInvoiceRequestSchema,
  salesCommercialSubtotal,
  salesInclusiveLineAmounts,
  type CreateSalesInvoiceRequest,
  type SalesInvoice,
  type SalesDraftInvoiceLine,
  type SalesCustomer,
} from '@liass-ohada/shared/sales';
import type { SalesCatalogItem } from '@liass-ohada/shared/sales-multicurrency';
import { AuthStore } from '../../../identity/data-access/auth.store';
import { FiscalityApi, fiscalityKey } from '../../../identity/data-access/fiscality.api';
import { ProductAccessState } from '../../../../core/product-access/product-access.state';
import { safeMessageFromError } from '../../../../core/notifications/notification-message';
import { NotificationService } from '../../../../core/notifications/notification.service';
import { LiassPageHeaderComponent } from '../../../../shared/ui/page-header/page-header.component';
import { LiassConfirmationDialogComponent } from '../../../../shared/ui/confirmation-dialog/confirmation-dialog.component';
import { LiassCardComponent } from '../../../../shared/ui/card/card.component';
import { LiassButtonComponent } from '../../../../shared/ui/button/button.component';
import { LiassSkeletonComponent } from '../../../../shared/ui/skeleton/skeleton.component';
import { LiassSearchableSelectComponent } from '../../../../shared/ui/searchable-select/searchable-select.component';
import { LiassStatusChipComponent } from '../../../../shared/ui/status-chip/status-chip.component';
import { SalesInvoicesApi } from '../../data-access/sales-invoices.api';
import { SalesInvoicesQueries } from '../../data-access/sales-invoices.queries';
import { SalesCustomersQueries } from '../../data-access/sales-customers.queries';
import { SalesItemsQueries } from '../../data-access/sales-items.queries';
import { SalesSettingsQueries } from '../../data-access/sales-settings.queries';
import { SalesCapabilities } from '../../data-access/sales-capabilities';
import { salesApprovedRate } from '../../utils/sales-approved-rate';
import { formatExactMoney } from '../../utils/exact-money-display';
import { salesUnitLabel } from '../../utils/sales-unit-label';
import {
  salesInvoiceErrorCode,
  isAmbiguousSalesInvoiceIssueFailure,
  isSalesInvoiceVersionConflict,
} from '../../utils/sales-invoice-errors';
import { SalesCustomerDialogComponent } from '../customers/sales-customer-dialog.component';
import { SalesItemDialogComponent } from '../items/sales-item-dialog.component';
import {
  SalesInvoiceIssueDialogComponent,
  type SalesInvoiceIssueDialogResult,
} from './sales-invoice-issue-dialog.component';

@Component({
  selector: 'liass-sales-invoice-editor',
  host: { class: 'block' },
  imports: [
    ReactiveFormsModule,
    TranslocoModule,
    RouterLink,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    LiassPageHeaderComponent,
    LiassCardComponent,
    LiassButtonComponent,
    LiassSkeletonComponent,
    LiassSearchableSelectComponent,
    LiassStatusChipComponent,
  ],
  templateUrl: './sales-invoice-editor.page.html',
})
export class SalesInvoiceEditorPage {
  @ViewChildren('invoiceItemSelect') private invoiceItemSelects!: QueryList<LiassSearchableSelectComponent>;
  @ViewChildren('invoiceItemRow', { read: ElementRef }) private invoiceItemRows!: QueryList<ElementRef<HTMLElement>>;
  private readonly location = inject(Location);
  private readonly fb = inject(FormBuilder).nonNullable;
  private readonly auth = inject(AuthStore);
  private readonly api = inject(SalesInvoicesApi);
  private readonly queries = inject(SalesInvoicesQueries);
  private readonly customers = inject(SalesCustomersQueries);
  private readonly items = inject(SalesItemsQueries);
  private readonly settingsQueries = inject(SalesSettingsQueries);
  private readonly fiscality = inject(FiscalityApi);
  private readonly access = inject(ProductAccessState);
  protected readonly capabilities = inject(SalesCapabilities);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly dialog = inject(MatDialog);
  private readonly cache = inject(QueryClient);
  private readonly notifications = inject(NotificationService);
  private readonly i18n = inject(TranslocoService);
  private readonly initialOrg = this.auth.effectiveOrgId();
  private readonly initialUser = this.auth.currentUserId();
  private readonly initialRevision = this.auth.contextRevision();
  private readonly rulesContext = this.fiscality.context();
  protected readonly invoiceId = this.route.snapshot.paramMap.get('invoiceId') ?? '';
  protected readonly isBenin = this.auth.activeWorkspace()?.country === 'BJ';
  protected readonly allowed = computed(
    () =>
      this.capabilities.canWrite() &&
      this.access.availability('SALES') === 'AVAILABLE' &&
      this.auth.effectiveOrgId() === this.initialOrg &&
      this.auth.currentUserId() === this.initialUser &&
      this.auth.contextRevision() === this.initialRevision,
  );
  protected readonly accessResolving = computed(() =>
    !this.auth.hydrated() || this.auth.loading() ||
    this.auth.workspaceLoading() || !this.auth.workspacesLoaded() ||
    this.access.availability('SALES') === 'UNKNOWN',
  );
  protected readonly invoiceQuery = injectQuery(() =>
    this.queries.detail(this.invoiceId, this.allowed() && !!this.invoiceId),
  );
  protected readonly saved = signal<SalesInvoice | null>(null);
  protected readonly busy = signal(false);
  protected readonly locked = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly customerCursor = signal<string | undefined>(undefined);
  protected readonly itemCursor = signal<string | undefined>(undefined);
  private readonly createdCustomers = signal<SalesCustomer[]>([]);
  private readonly createdItems = signal<SalesCatalogItem[]>([]);
  private readonly selectedItems = signal<SalesCatalogItem[]>([]);
  protected readonly customersQuery = injectQuery(() =>
    this.customers.list({ limit: 50, cursor: this.customerCursor() }, this.allowed()),
  );
  protected readonly itemsQuery = injectQuery(() =>
    this.items.list({ limit: 50, cursor: this.itemCursor() }, this.allowed()),
  );
  protected readonly settingsQuery = injectQuery(() => this.settingsQueries.settings(this.allowed()));
  protected readonly enabledCurrencies = computed(() => {
    this.value();
    const currencies = this.settingsQuery.data()?.settings.enabledCurrencies ?? [];
    const current = this.form.controls.currency.value;
    return [...new Set([...currencies, ...(current ? [current] : [])])];
  });
  protected currencyLocked(): boolean { return (this.saved()?.lineCount ?? 0) > 0 || this.form.controls.lines.controls.some(line => !!line.controls.catalogItemId.value); }
  protected readonly rulesQuery = injectQuery(() => ({
    queryKey: [...fiscalityKey(this.rulesContext, 'TEST'), 'rules'],
    queryFn: () => this.fiscality.rules(this.rulesContext),
    enabled: this.allowed() && this.isBenin && this.fiscality.current(this.rulesContext),
    retry: false,
    staleTime: 0,
  }));
  private leaving = false;
  protected readonly form = this.fb.group({
    customerId: ['', Validators.required],
    currency: ['XOF', [Validators.required, Validators.pattern(/^[A-Z]{3}$/)]],
    lines: this.fb.array([this.lineForm()]),
  });
  private readonly value = toSignal(this.form.valueChanges, {
    initialValue: this.form.getRawValue(),
  });
  protected readonly customerDetail = injectQuery(() =>
    this.customers.detail(this.value().customerId ?? '', this.allowed()),
  );
  protected readonly customerOptions = computed(() => {
    const values = new Map(
      [...(this.customersQuery.data()?.items ?? []), ...this.createdCustomers()]
        .filter((c) => c.isActive)
        .map((c) => [c.id, { value: c.id, label: c.name }]),
    );
    const selected = this.customerDetail.data();
    if (selected) values.set(selected.id, { value: selected.id, label: selected.name });
    const saved = this.saved();
    if (saved?.customerId && saved.customerSnapshot?.name && !values.has(saved.customerId)) {
      values.set(saved.customerId, { value: saved.customerId, label: saved.customerSnapshot.name });
    }
    return [...values.values()];
  });
  protected readonly itemOptions = computed(() =>
    (this.value(), [...new Map([
      ...(this.itemsQuery.data()?.items ?? []).filter(i => i.isActive && this.priceForCurrency(i, this.form.controls.currency.value)).map(i => [i.id, { value: i.id, label: i.name + (i.fiscalClassification ? ` (${i.fiscalClassification.group})` : '') }] as const),
      ...(this.saved()?.lines ?? []).flatMap(l => l.catalogItemId ? [[l.catalogItemId, { value: l.catalogItemId, label: l.description + (l.fiscalClassification ? ` (${l.fiscalClassification.group})` : '') }] as const] : []),
      ...this.selectedItems().map(i => [i.id, { value: i.id, label: i.name + (i.fiscalClassification ? ` (${i.fiscalClassification.group})` : '') }] as const),
      ...this.createdItems().map(i => [i.id, { value: i.id, label: i.name + (i.fiscalClassification ? ` (${i.fiscalClassification.group})` : '') }] as const),
    ]).values()]),
  );
  protected readonly preview = computed(() => {
    this.value();
    const saved = this.saved();
    if (saved?.status === 'DRAFT' && this.form.pristine &&
      saved.lines.length === this.form.controls.lines.length &&
      saved.lines.every((line, index) => {
        const row = this.form.controls.lines.at(index).getRawValue();
        return row.id === line.id && row.catalogItemId === line.catalogItemId &&
          row.catalogItemVersion === line.catalogItemVersion && row.quantity === line.quantity;
      })) return { subtotal: saved.subtotal, taxTotal: saved.taxTotal, total: saved.total,
        lineTotals: saved.lines.map(line => line.total) };
    try {
      const payload = this.payload();
      if (!/^[A-Z]{3}$/.test(payload.currency ?? "")) return null;
      if (!payload.lines?.length) return null;
      const scale =
        this.saved()?.calculationBinding?.minorUnitScale ??
        new Intl.NumberFormat('en', {
          style: 'currency',
          currency: payload.currency,
        }).resolvedOptions().maximumFractionDigits!;
      const minor = (s: string) => {
        const [w, f = ''] = s.split('.');
        return BigInt(w + f.padEnd(scale, '0'));
      };
      const sum = { subtotal: 0n, taxTotal: 0n, total: 0n };
      let commercialTtcSubtotal = 0n;
      let completeCommercialLineCount = 0;
      let hasIncompleteLine = false;
      let pendingHT = false;
      const lineTotals: Array<string | null> = [];
      for (const [index, line] of (payload.lines ?? []).entries()) {
        const raw = this.form.controls.lines.at(index).getRawValue();
        if (!raw.catalogItemId || !raw.catalogItemVersion ||
          !SalesInvoiceQuantitySchema.safeParse(line.quantity).success ||
          !SalesInvoiceUnitPriceSchema.safeParse(raw.unitPrice).success) {
          hasIncompleteLine = true;
          lineTotals.push(null);
          continue;
        }
        const price = raw.unitPrice;
        const rate = raw.group && this.isBenin ? (raw.taxRate || null) : '0';
        if (rate === null) {
          const total = salesCommercialSubtotal(line.quantity, price, scale);
          const amount = minor(total);
          commercialTtcSubtotal += amount;
          completeCommercialLineCount += 1;
          sum.total += amount; lineTotals.push(total); pendingHT = true;
          continue;
        }
        const amounts = salesInclusiveLineAmounts(line.quantity, price, rate, scale);
        const lineTtcAmount = minor(amounts.total);
        commercialTtcSubtotal += lineTtcAmount;
        completeCommercialLineCount += 1;
        sum.subtotal += minor(amounts.subtotal);
        sum.taxTotal += minor(amounts.taxAmount);
        sum.total += lineTtcAmount;
        lineTotals.push(amounts.total);
      }
      const format = (v: bigint) => {
        if (!scale) return v.toString();
        const digits = v.toString().padStart(scale + 1, '0');
        return `${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
      };
      if (hasIncompleteLine) {
        return {
          subtotal: null,
          taxTotal: null,
          total: null,
          lineTotals,
          provisionalTtcSubtotal: completeCommercialLineCount ? format(commercialTtcSubtotal) : null,
        };
      }
      return {
        subtotal: pendingHT ? null : format(sum.subtotal),
        taxTotal: pendingHT ? null : format(sum.taxTotal),
        total: format(sum.total),
        lineTotals,
      };
    } catch {
      return null;
    }
  });
  private attempt: { request: CreateSalesInvoiceRequest; expectedVersion?: number } | null = null;
  private hydrated = false;

  constructor() {
    effect(() => {
      const invoice = this.invoiceQuery.data();
      if (invoice && !this.hydrated) {
        this.hydrated = true;
        if (invoice.status === 'ISSUED') {
          this.leaving = true;
          void this.router.navigate(['/sales/invoices', invoice.id], { replaceUrl: true });
          return;
        }
        this.hydrate(invoice);
      }
    });
    effect(() => {
      if (!this.allowed() || this.saved()?.status === 'ISSUED' || this.locked() || this.busy())
        this.form.disable({ emitEvent: false });
      else {
        this.form.enable({ emitEvent: false });
        if ((this.saved()?.lineCount ?? 0) > 0 || this.form.controls.lines.controls.some(line => !!line.controls.catalogItemId.value))
          this.form.controls.currency.disable({ emitEvent: false });
      }
    });
    effect(() => {
      const settings = this.settingsQuery.data()?.settings;
      if (settings && !this.invoiceId && this.form.pristine) this.form.controls.currency.setValue(settings.defaultCurrency, { emitEvent: false });
    });
    effect(() => {
      this.rulesQuery.data();
      this.applyRates();
    });
    this.form.valueChanges.pipe(takeUntilDestroyed()).subscribe(() => this.applyRates());
    this.form.controls.customerId.valueChanges.pipe(takeUntilDestroyed()).subscribe((customerId) => {
      const selected = [
        ...(this.customersQuery.data()?.items ?? []),
        ...this.createdCustomers(),
      ].find((customer) => customer.id === customerId);
      if (selected) this.cache.setQueryData(this.customers.detailKey(customerId), selected);
    });
    this.form.controls.currency.valueChanges.pipe(takeUntilDestroyed()).subscribe((currency) => {
      for (const line of this.form.controls.lines.controls) {
        if (!line.controls.id.value && line.controls.catalogItemId.value) {
          const price = this.itemsQuery
            .data()
            ?.items.find(
              (item) => item.id === line.controls.catalogItemId.value,
            );
          line.controls.unitPrice.setValue(
            price ? this.priceForCurrency(price, currency) ?? '' : '',
          );
        }
      }
    });
  }

  private lineForm(line?: SalesDraftInvoiceLine) {
    const form = this.fb.group({
      id: [line?.id ?? ''],
      catalogItemId: [line?.catalogItemId ?? '', Validators.required],
      catalogItemVersion: [line?.catalogItemVersion ?? 0],
      description: [line?.description ?? '', [Validators.required, Validators.maxLength(2000)]],
      unit: [line?.unit ?? '', Validators.maxLength(80)],
      group: [line?.fiscalClassification?.group ?? ''],
      quantity: [
        line?.quantity ?? '1',
        [Validators.required, decimalValidator(SalesInvoiceQuantitySchema)],
      ],
      unitPrice: [
        line?.sellingPrice?.amount ?? line?.unitPrice ?? '',
        [Validators.required, decimalValidator(SalesInvoiceUnitPriceSchema)],
      ],
      taxRate: [
        line?.taxResolution === 'PENDING_RULE' || line?.taxResolution === 'PENDING_RULE_TTC' ? '' : line?.taxRate ?? '0',
        this.isBenin ? [] : [Validators.required, decimalValidator(SalesInvoiceTaxRateSchema)],
      ],
    });
    form.controls.group.valueChanges.subscribe((group) => {
      if (!group && this.isBenin) form.controls.taxRate.setValue('0');
    });
    form.controls.catalogItemId.valueChanges.subscribe(() => {
      const index = this.form.controls.lines.controls.indexOf(form);
      if (index >= 0) this.selectItem(index);
    });
    return form;
  }
  protected addLine(): void {
    if (!this.busy() && !this.locked() && this.form.controls.lines.length < 100) {
      this.form.controls.lines.push(this.lineForm());
      this.form.markAsDirty();
      window.setTimeout(() => {
        this.invoiceItemRows?.last?.nativeElement.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
        this.invoiceItemSelects?.last?.focusInput({ preventScroll: true });
      });
    }
  }
  protected removeLine(index: number): void {
    if (!this.busy() && !this.locked() && this.form.controls.lines.length > 1) {
      this.form.controls.lines.removeAt(index);
      this.form.markAsDirty();
    }
  }
  protected selectItem(index: number): void {
    const form = this.form.controls.lines.at(index);
    const item = [...(this.itemsQuery.data()?.items ?? []), ...this.createdItems(), ...this.selectedItems()]
      .find((i) => i.id === form.controls.catalogItemId.value);
    if (!item) {
      form.patchValue({ catalogItemVersion: 0, description: '', unit: '', group: '', unitPrice: '', taxRate: '' }, { emitEvent: false });
      return;
    }
    this.selectedItems.update(values => [...values.filter(value => value.id !== item.id), item]);
    const price = this.priceForCurrency(item, this.form.controls.currency.value);
    form.patchValue({
      description: item.name,
      catalogItemVersion: item.version,
      unit: item.unit ?? '',
      group: item.fiscalClassification?.group ?? '',
      unitPrice: price ?? '',
      taxRate: '0',
    });
  }
  protected rateMissing(index: number): boolean {
    this.value();
    this.rulesQuery.data();
    const group = this.form.controls.lines.at(index).controls.group.value;
    return (
      this.isBenin &&
      !!group &&
      (!this.fiscality.current(this.rulesContext) ||
        salesApprovedRate(this.rulesQuery.data(), group) === undefined)
    );
  }
  protected hasMissingFiscalRules(): boolean {
    this.value();
    this.rulesQuery.data();
    return this.form.controls.lines.controls.some((_line, index) => this.rateMissing(index));
  }
  protected priceUnavailable(index: number): boolean {
    const line = this.form.controls.lines.at(index).getRawValue();
    return !!line.catalogItemId && !line.unitPrice;
  }
  protected pendingReviewAvailable(): boolean {
    this.rulesQuery.data();
    const invoice = this.saved();
    return invoice?.status === 'DRAFT' && invoice.taxResolution === 'PENDING_RULE_TTC' &&
      invoice.lines.some(line => line.fiscalClassification?.status === 'DECLARED') &&
      invoice.lines.every(line => !line.fiscalClassification ||
        salesApprovedRate(this.rulesQuery.data(), line.fiscalClassification.group) !== undefined);
  }
  private applyRates(): void {
    if (!this.isBenin) return;
    for (const line of this.form.controls.lines.controls) {
      const group = line.controls.group.value;
      // Unclassified is an explicit commercial-only choice. Never clear a classification.
      if (!group) continue;
      const rate = this.fiscality.current(this.rulesContext)
        ? salesApprovedRate(this.rulesQuery.data(), group)
        : undefined;
      if (line.controls.taxRate.value !== (rate ?? '')) line.controls.taxRate.setValue(rate ?? '');
    }
  }
  protected money(value: string | null): string {
    return value === null ? this.i18n.translate('SALES.COMPOSER.PENDING') : formatExactMoney(value, this.form.controls.currency.value, this.i18n.getActiveLang());
  }
  protected unitLabel(unit: string): string {
    return salesUnitLabel(unit, (key) => this.i18n.translate(key));
  }
  private payload(): CreateSalesInvoiceRequest {
    const raw = this.form.getRawValue();
    return {
      customerId: raw.customerId,
      currency: raw.currency,
      lines: raw.lines.map((line) => ({
        ...(line.id ? { id: line.id } : {}),
        catalogItemId: line.catalogItemId,
        catalogItemVersion: line.catalogItemVersion,
        quantity: line.quantity,
      })),
    };
  }
  private hydrate(invoice: SalesInvoice): void {
    if (invoice.lines.some(line => !line.sellingPrice)) {
      this.locked.set(true);
      this.error.set(this.i18n.translate('SALES.COMPOSER.LEGACY_PRICE_REQUIRES_MIGRATION'));
    }
    this.selectedItems.set([]);
    this.saved.set(invoice);
    this.form.patchValue({
      customerId: invoice.customerId ?? '',
      currency: invoice.currency,
    });
    this.form.controls.lines.clear();
    if (!invoice.lines.length) this.form.controls.lines.push(this.lineForm());
    for (const line of invoice.lines) this.form.controls.lines.push(this.lineForm(line));
    this.form.markAsPristine();
  }
  protected async save(issue = false): Promise<void> {
    if (!this.allowed() || this.busy() || (this.locked() && !this.attempt)) return;
    this.busy.set(true);
    try {
      await this.performSave(issue);
    } finally {
      this.busy.set(false);
    }
  }
  private async performSave(issue: boolean): Promise<void> {
    if (!this.attempt) {
      this.form.markAllAsTouched();
      if (this.form.invalid || !CreateSalesInvoiceRequestSchema.safeParse(this.payload()).success) {
        this.error.set(this.i18n.translate('SALES.COMPOSER.INVALID'));
        return;
      }
      if (this.isBenin && this.form.getRawValue().lines.some(l => !!l.group)) {
        const view = await this.rulesQuery.refetch().catch(() => null);
        if (view?.data && !view.isError) this.applyRates();
        const stale = view?.data?.status === 'APPROVED' && this.form.getRawValue().lines.some(l => {
          if (!l.group || !l.taxRate) return false;
          return salesApprovedRate(view.data, l.group) !== l.taxRate;
        });
        if (stale) {
          this.error.set(this.i18n.translate('SALES.INVOICES.FISCAL_RATE.CHANGED'));
          return;
        }
      }
      if (!this.allowed()) return;
      this.attempt = {
        request: { ...this.payload(), clientRequestId: crypto.randomUUID() },
        expectedVersion: this.saved()?.version,
      };
    }
    if (!this.allowed()) return;
    this.busy.set(true);
    this.locked.set(true);
    this.error.set(null);
    try {
      const attempt = this.attempt;
      const result = this.saved()
        ? await this.api.update(this.saved()!.id, {
            ...attempt.request,
            expectedVersion: attempt.expectedVersion!,
          })
        : await this.api.create(attempt.request);
      if (!this.allowed()) return;
      this.attempt = null;
      this.locked.set(false);
      if (result.data.status === 'ISSUED') {
        this.leaving = true;
        await this.router.navigate(['/sales/invoices', result.data.id]);
        return;
      }
      this.hydrate(result.data);
      this.cache.setQueryData(this.queries.detailKey(result.data.id), result.data);
      void this.cache.invalidateQueries({ queryKey: this.queries.rootKey() });
      this.notifications.success(
        result.message ?? this.i18n.translate('SALES.INVOICES.NOTIFICATIONS.UPDATED'),
      );
      // Keep the mounted form; reload/deep links now resume the accepted draft.
      if (!this.invoiceId) this.location.replaceState(`/sales/invoices/${result.data.id}/edit`);
      if (issue && result.data.status === 'DRAFT' && result.data.taxResolution !== 'PENDING_RULE' && result.data.taxResolution !== 'PENDING_RULE_TTC') await this.issue(result.data);
    } catch (error) {
      const ambiguous = !(error instanceof HttpErrorResponse) || error.status === 408 || isAmbiguousSalesInvoiceIssueFailure(error);
      const attemptedCreateId = !this.saved() ? this.attempt?.request.clientRequestId : undefined;
      if (!ambiguous) this.attempt = null;
      const conflict =
        isSalesInvoiceVersionConflict(error) ||
        salesInvoiceErrorCode(error) === 'SALES_INVOICE_CREATE_CONFLICT';
      const staleCatalog = salesInvoiceErrorCode(error) === 'SALES_ITEM_VERSION_CONFLICT';
      if (staleCatalog) void this.itemsQuery.refetch();
      this.locked.set(ambiguous || conflict);
      if (attemptedCreateId && (ambiguous || conflict))
        this.location.replaceState(`/sales/invoices/SINV-${attemptedCreateId}/edit`);
      this.error.set(
        this.i18n.translate(
          ambiguous
            ? 'SALES.COMPOSER.AMBIGUOUS'
            : conflict
              ? 'SALES.INVOICES.ERRORS.CONFLICT'
              : staleCatalog
                ? 'SALES.COMPOSER.STALE_ITEM'
              : 'SALES.COMPOSER.SAVE_FAILED',
        ) +
          ' ' +
          (safeMessageFromError(error) ?? ''),
      );
    } finally {
      this.busy.set(false);
    }
  }
  private async issue(invoice: SalesInvoice): Promise<void> {
    if (invoice.status !== 'DRAFT' || !this.allowed()) return;
    const ref = this.dialog.open(SalesInvoiceIssueDialogComponent, {
      data: invoice,
      disableClose: true,
      panelClass: 'liass-dialog-panel',
      width: '680px',
      maxWidth: 'calc(100vw - 24px)',
    });
    const result = (await firstValueFrom(
      ref.afterClosed(),
    )) as SalesInvoiceIssueDialogResult | null;
    if (!this.allowed()) return;
    if (result?.kind === 'issued') {
      this.form.markAsPristine();
      this.leaving = true;
      await this.router.navigate(['/sales/invoices', result.invoice.id]);
    } else if (result?.kind === 'refresh') {
      if (result.reason === 'updated-totals') {
        try {
          const refreshed = await this.api.get(invoice.id);
          if (refreshed.status === 'DRAFT') {
            this.hydrate(refreshed);
            this.cache.setQueryData(this.queries.detailKey(refreshed.id), refreshed);
            this.locked.set(false);
            this.error.set(this.i18n.translate('SALES.COMPOSER.REVIEW_UPDATED_TOTALS'));
            return;
          }
        } catch { /* Keep the current draft visible and require a safe reload. */ }
      }
      this.locked.set(true);
      this.error.set(this.i18n.translate('SALES.INVOICES.ERRORS.CONFLICT'));
    }
  }
  protected reload(): void {
    window.location.reload();
  }
  protected nextCustomers(): void {
    this.customerCursor.set(this.customersQuery.data()?.nextCursor);
  }
  protected nextItems(): void {
    this.itemCursor.set(this.itemsQuery.data()?.nextCursor);
  }
  protected async createCustomer(): Promise<void> {
    const result = (await firstValueFrom(
      this.dialog
        .open(SalesCustomerDialogComponent, {
          data: { mode: 'create' },
          disableClose: true,
          panelClass: 'liass-dialog-panel',
          width: '720px',
          maxWidth: 'calc(100vw - 24px)',
        })
        .afterClosed(),
    )) as SalesCustomer | null;
    if (result && this.allowed()) {
      this.createdCustomers.update(values => [...values.filter(value => value.id !== result.id), result]);
      this.cache.setQueryData(this.customers.detailKey(result.id), result);
      this.form.controls.customerId.setValue(result.id);
      void this.customersQuery.refetch();
    }
  }
  protected async createItem(index: number): Promise<void> {
    const result = (await firstValueFrom(
      this.dialog.open(SalesItemDialogComponent, {
        data: { mode: 'create', currency: this.form.controls.currency.value, enabledCurrencies: this.settingsQuery.data()?.settings.enabledCurrencies }, disableClose: true, panelClass: 'liass-dialog-panel',
        width: '720px', maxWidth: 'calc(100vw - 24px)',
      }).afterClosed(),
    )) as SalesCatalogItem | null;
    if (result && this.allowed()) {
      this.createdItems.update(values => [...values.filter(value => value.id !== result.id), result]);
      if (!this.priceForCurrency(result, this.form.controls.currency.value)) {
        this.error.set(this.i18n.translate('SALES.COMPOSER.PRICE_CURRENCY_MISMATCH'));
        return;
      }
      this.form.controls.lines.at(index).controls.catalogItemId.setValue(result.id);
      this.selectItem(index);
      void this.itemsQuery.refetch();
    }
  }
  private priceForCurrency(item: SalesCatalogItem, currency: string) {
    return [item.referenceSellingPrice, ...(item.additionalSellingPrices ?? [])].find(price => price?.currency === currency)?.amount;
  }
  protected back(): void {
    void this.router.navigate(['/sales/invoices']);
  }
  @HostListener('window:beforeunload', ['$event'])
  beforeUnload(event: BeforeUnloadEvent): void {
    if (this.form.dirty || this.locked() || this.busy()) event.preventDefault();
  }
  async canLeave(): Promise<boolean> {
    if (this.leaving) return true;
    if (this.busy()) return false;
    if (!this.form.dirty && !this.locked()) return true;
    return !!(await firstValueFrom(
      this.dialog
        .open(LiassConfirmationDialogComponent, {
          data: {
            titleKey: 'SALES.COMPOSER.LEAVE_TITLE',
            descriptionKey: 'SALES.COMPOSER.LEAVE_HINT',
            confirmKey: 'SALES.COMPOSER.LEAVE',
            cancelKey: 'COMMON.ACTIONS.CANCEL',
            tone: 'warning',
          },
          panelClass: 'liass-dialog-panel',
          width: '480px',
          maxWidth: 'calc(100vw - 24px)',
        })
        .afterClosed(),
    ));
  }
}

function decimalValidator(schema: {
  safeParse(value: unknown): { success: boolean };
}): ValidatorFn {
  return (control) => (schema.safeParse(control.value).success ? null : { decimal: true });
}
