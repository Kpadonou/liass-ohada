import { RestaurantFiscalApi } from '../data-access/restaurant-fiscal.api';
import type { RestaurantFiscalResultResponse } from '@liass-ohada/shared/restaurants';
import {
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { TranslocoModule } from '@ngneat/transloco';
import {
  injectInfiniteQuery,
  injectQuery,
  QueryClient,
  InfiniteData,
} from '@tanstack/angular-query-experimental';
import { AuthStore } from '../../identity/data-access/auth.store';
import { ProductAccessState } from '../../../core/product-access/product-access.state';
import { RestaurantsCapabilities } from '../data-access/restaurants-capabilities';
import { ServiceOrderContext } from '../data-access/restaurant-orders.api';
import {
  RestaurantReceiptApi,
  ReceiptPage,
  ReceiptProgress,
} from '../data-access/restaurant-receipt.api';
import { RestaurantReceiptFlow, receiptKey } from '../data-access/restaurant-receipt-flow';
import { RestaurantReceiptPrint } from '../data-access/restaurant-receipt-print';
import { RestaurantReceiptDocument } from './restaurant-receipt-document.component';
const denied = (error: unknown) =>
  error instanceof HttpErrorResponse && [401, 403].includes(error.status);
@Component({
  selector: 'liass-receipt-view',
  host: { class: 'block min-w-0' },
  imports: [
    MatButtonModule,
    MatIconModule,
    MatProgressBarModule,
    TranslocoModule,
    RestaurantReceiptDocument,
  ],
  template: ` @if (!rejected()) {
    @if (!verified()) {
      <h1 class="mb-4 text-xl font-semibold">{{ 'RESTAURANTS.RECEIPT.TITLE' | transloco }}</h1>
    }
    @if (closed()) {
      <p role="status" class="mb-3 text-sm font-medium">
        {{ 'RESTAURANTS.RECEIPT.TABLE_CLOSED' | transloco }}
      </p>
    }
    @if (building()) {
      <section class="mb-4" aria-live="polite" aria-busy="true">
        <p>{{ 'RESTAURANTS.RECEIPT.PREPARING' | transloco }}</p>
        @if (completedParts()) {
          <p class="text-xs text-app-text-secondary">
            {{ 'RESTAURANTS.RECEIPT.BUILD_PROGRESS' | transloco: { count: completedParts() } }}
          </p>
        }
        <mat-progress-bar
          mode="indeterminate"
          [attr.aria-label]="'RESTAURANTS.RECEIPT.PREPARING' | transloco"
        />
      </section>
    }
    @if (resumeNeeded() && !building()) {
      <section class="mb-4">
        <p role="status">{{ 'RESTAURANTS.RECEIPT.RESUME_COPY' | transloco }}</p>
        <button mat-flat-button type="button" (click)="resume()">
          {{ (error() ? 'RESTAURANTS.RECEIPT.RETRY' : 'RESTAURANTS.RECEIPT.RESUME') | transloco }}
        </button>
      </section>
    }
    @if (error()) {
      <p role="alert" class="mb-3 text-sm">{{ 'RESTAURANTS.RECEIPT.' + error() | transloco }}</p>
    }
    @if (verified() && first.data(); as receipt) {
      <div class="mb-3 flex flex-wrap items-center justify-end gap-2">
        @if (fiscal.isPending() && fiscal.isFetching()) {
          <p role="status" class="text-sm text-app-text-secondary">
            {{ 'RESTAURANTS.RECEIPT.FISCAL_LOADING' | transloco }}
          </p>
        }
        @if (fiscal.isError() && !fiscalDenied()) {
          <p role="status" class="text-sm text-app-text-secondary">
            {{ (fiscalProvenanceUnavailable() ? 'RESTAURANTS.RECEIPT.FISCAL_NO_PROVENANCE' : 'RESTAURANTS.RECEIPT.FISCAL_READ_ERROR') | transloco }}
          </p>
        }
        @if (canFiscalize() && !fiscal.data()?.workState && fiscal.data()?.status === 'NOT_STARTED') {
          <button mat-flat-button type="button" [disabled]="fiscalBusy()" (click)="initiateFiscal()">
            <mat-icon>receipt_long</mat-icon>{{ 'RESTAURANTS.RECEIPT.FISCAL_CREATE' | transloco }}
          </button>
        }
        @if (canFiscalize() && !fiscal.data()?.workState && fiscal.data()?.status === 'CREATED') {
          <button mat-flat-button type="button" [disabled]="fiscalBusy() || fiscalConfirmLocked()" (click)="confirmFiscal()">
            <mat-icon>verified</mat-icon>{{ 'RESTAURANTS.RECEIPT.FISCAL_CONFIRM' | transloco }}
          </button>
        }
        @if (fiscalBusy()) { <p role="status">{{ 'RESTAURANTS.RECEIPT.FISCAL_WORKING' | transloco }}</p> }
        @if (fiscalActionError()) { <p role="alert">{{ 'RESTAURANTS.RECEIPT.FISCAL_ACTION_ERROR' | transloco }}</p> }
        @if (fiscal.data() || (fiscal.isError() && !fiscalDenied())) {
          <button
            mat-button
            type="button"
            [disabled]="fiscal.isFetching() || printBusy()"
            (click)="fiscal.refetch()"
          >
            <mat-icon>refresh</mat-icon>{{ 'RESTAURANTS.RECEIPT.FISCAL_REFRESH' | transloco }}
          </button>
        }
        @if (printBusy()) {
          <p role="status" class="text-sm">
            {{
              'RESTAURANTS.RECEIPT.PRINT_PROGRESS'
                | transloco: { loaded: loadedCount(), total: receipt.data.partCount }
            }}
          </p>
          <button mat-button type="button" (click)="cancelPrint()">
            {{ 'RESTAURANTS.RECEIPT.CANCEL_PRINT' | transloco }}
          </button>
        } @else {
          <button
            #printButton
            mat-flat-button
            type="button"
            [disabled]="pages.isFetching() || fiscal.isFetching()"
            (click)="print()"
          >
            <mat-icon>print</mat-icon>{{ 'RESTAURANTS.RECEIPT.PRINT' | transloco }}
          </button>
          <button
            mat-button
            type="button"
            [disabled]="pages.isFetching() || fiscal.isFetching()"
            (click)="print('a4')"
          >
            {{ 'RESTAURANTS.RECEIPT.PRINT_A4' | transloco }}
          </button>
        }
      </div>
      @if (printBusy()) {
        <mat-progress-bar
          mode="determinate"
          [value]="receipt.data.partCount ? (loadedCount() / receipt.data.partCount) * 100 : 100"
          [attr.aria-label]="'RESTAURANTS.RECEIPT.PRINT_PREPARING' | transloco"
        />
      }
      <div class="rounded-app-card border border-app-border">
        <liass-receipt-document
          [summary]="receipt.data"
          [parts]="visibleParts()"
          [fiscal]="fiscal.data()"
        />
      </div>
      @if (moreVisible()) {
        <div class="mt-3">
          <p class="mb-2 text-xs text-app-text-secondary">
            {{ 'RESTAURANTS.RECEIPT.PARTIAL' | transloco }}
          </p>
          <button
            mat-stroked-button
            type="button"
            [disabled]="pages.isFetchingNextPage() || printBusy()"
            [attr.aria-busy]="pages.isFetchingNextPage()"
            (click)="more()"
          >
            {{ 'RESTAURANTS.RECEIPT.MORE' | transloco }}
          </button>
        </div>
      }
    } @else if (first.isPending() && !building() && !resumeNeeded()) {
      <p role="status">{{ 'RESTAURANTS.RECEIPT.LOADING' | transloco }}</p>
    }
    @if (first.isError() && !resumeNeeded() && !building()) {
      <button mat-button type="button" (click)="first.refetch()">
        {{ 'RESTAURANTS.RECEIPT.RETRY' | transloco }}
      </button>
    }
  }`,
})
export class RestaurantReceiptView {
  readonly ctx = input.required<ServiceOrderContext>();
  readonly closed = input(false);
  readonly readOnly = input(false);
  readonly expectedReceiptId = input<string>();
  readonly accessDenied = output<void>();
  private readonly client = inject(QueryClient);
  private readonly api = inject(RestaurantReceiptApi);
  private readonly flow = inject(RestaurantReceiptFlow);
  private readonly printer = inject(RestaurantReceiptPrint);
  private readonly caps = inject(RestaurantsCapabilities);
  private readonly auth = inject(AuthStore);
  private readonly entitlement = inject(ProductAccessState);
  private readonly destroy = inject(DestroyRef);
  private live = true;
  private printJob = 0;
  private readonly document = viewChild(RestaurantReceiptDocument);
  private readonly printButton = viewChild('printButton', { read: ElementRef });
  readonly completedParts = signal(0);
  readonly building = signal(false);
  readonly resumeNeeded = signal(false);
  readonly ready = signal(false);
  readonly verified = signal(false);
  readonly rejected = signal(false);
  readonly error = signal('');
  readonly printBusy = signal(false);
  readonly fiscalBusy = signal(false);
  readonly fiscalActionError = signal(false);
  private fiscalLockKey(ctx = this.ctx(), invoiceId = this.first.data()?.data.receiptId) {
    return invoiceId ? `liass:restaurants:fiscal-confirm:${ctx.org}:${invoiceId}` : '';
  }
  private fiscalAttemptKey(ctx = this.ctx(), invoiceId = this.first.data()?.data.receiptId) {
    return invoiceId ? `liass:restaurants:fiscal-attempt:${ctx.org}:${invoiceId}` : '';
  }
  private locked() {
    const key = this.fiscalLockKey();
    try { return !!key && !!localStorage.getItem(key); } catch { return true; }
  }
  readonly fiscalConfirmLocked = signal(false);
  readonly canFiscalize = computed(() => this.verified() && !this.readOnly() &&
    this.caps.canPublishReceipt() && this.current() && !this.fiscal.isPending() && !this.fiscal.isError());
  readonly printAll = signal(false);
  readonly visiblePages = signal(1);
  readonly first = injectQuery(() => ({
    queryKey: [...receiptKey(this.ctx()), 'entry'],
    queryFn: async () => {
      const ctx = this.ctx();
      const page = await this.api.page(ctx);
      if (!this.current(ctx)) throw new Error('Receipt context changed');
      this.validate(page);
      if (page.parts.length && page.parts[0].number !== 1)
        throw new Error('Receipt first page mismatch');
      this.verified.set(true);
      this.resumeNeeded.set(false);
      this.error.set('');
      return page;
    },
    enabled: !this.building() && !this.resumeNeeded() && !this.rejected(),
    retry: false,
    staleTime: Infinity,
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
  }));
  private readonly fiscalApi = inject(RestaurantFiscalApi);
  readonly fiscal = injectQuery(() => ({
    queryKey: [...receiptKey(this.ctx()), 'fiscal', this.first.data()?.data.receiptId],
    queryFn: async (): Promise<RestaurantFiscalResultResponse> => {
      const ctx = this.ctx();
      const receipt = this.first.data()!.data;
      const result = await this.fiscalApi.result(ctx, receipt.receiptId);
      if (
        !this.current(ctx) ||
        (result.normalizedInvoice &&
          (result.normalizedInvoice.digest !== receipt.digest || result.total !== receipt.dueMinor))
      )
        throw new Error('Fiscal publication mismatch');
      return result;
    },
    enabled: this.verified() && !!this.first.data() && !this.rejected(),
    retry: false,
    staleTime: 5000,
    refetchInterval: () => {
      const result = this.client.getQueryData<RestaurantFiscalResultResponse>([...receiptKey(this.ctx()), 'fiscal', this.first.data()?.data.receiptId]);
      if (!result) return false;
      if (result.status === 'UNKNOWN_OUTCOME' || result.status === 'CONFIRMED' ||
        result.status === 'FAILED' || result.status === 'CANCELLED' || result.workState === 'BLOCKED' || result.workState === 'RECONCILIATION_BLOCKED' || result.workState === 'INTERRUPTED') return false;
      return result.workState === 'PENDING' || result.workState === 'CLAIMED' ||
        ['RESERVED', 'CREATE_IN_FLIGHT', 'CONFIRM_IN_FLIGHT', 'CANCEL_IN_FLIGHT'].includes(result.status)
        ? 5000 : false;
    },
  }));
  readonly fiscalDenied = computed(() => denied(this.fiscal.error()));
  readonly fiscalProvenanceUnavailable = computed(() => {
    const error = this.fiscal.error();
    return error instanceof HttpErrorResponse && error.status === 409 &&
      error.error?.error?.code === 'PROVENANCE_UNAVAILABLE';
  });
  async initiateFiscal() {
    if (!this.canFiscalize() || this.fiscalBusy() || this.fiscal.data()?.workState || this.fiscal.data()?.status !== 'NOT_STARTED') return;
    const ctx = this.ctx(), invoiceId = this.first.data()!.data.receiptId;
    this.fiscalBusy.set(true);
    this.fiscalActionError.set(false);
    try {
      const attemptId = crypto.randomUUID();
      localStorage.setItem(this.fiscalAttemptKey(ctx, invoiceId), attemptId);
      await this.fiscalApi.initiate(ctx, invoiceId, attemptId, crypto.randomUUID());
    } catch {
      if (this.current(ctx)) this.fiscalActionError.set(true);
    } finally {
      if (this.current(ctx)) await this.fiscal.refetch();
      this.fiscalBusy.set(false);
    }
  }
  async confirmFiscal() {
    if (!this.canFiscalize() || this.fiscalBusy() || this.fiscalConfirmLocked() ||
      this.locked() || this.fiscal.data()?.workState || this.fiscal.data()?.status !== 'CREATED') return;
    const ctx = this.ctx(), invoiceId = this.first.data()!.data.receiptId;
    const key = this.fiscalLockKey(ctx, invoiceId);
    try { localStorage.setItem(key, JSON.stringify({ attemptId: localStorage.getItem(this.fiscalAttemptKey(ctx, invoiceId)) ?? 'SERVER_OWNED', commandId: crypto.randomUUID(), state: 'UNCERTAIN' })); }
    catch { this.fiscalActionError.set(true); return; }
    this.fiscalConfirmLocked.set(true);
    this.fiscalBusy.set(true);
    this.fiscalActionError.set(false);
    try {
      const status = await this.fiscalApi.status(ctx, invoiceId);
      if (status.status !== 'CREATED') return;
      await this.fiscalApi.confirm(ctx, invoiceId, JSON.parse(localStorage.getItem(key)!).commandId);
    } catch {
      if (this.current(ctx)) this.fiscalActionError.set(true);
    } finally {
      if (this.current(ctx)) {
        const result = await this.fiscal.refetch();
        if (result.data?.status === 'CONFIRMED' || result.data?.status === 'FAILED') {
          localStorage.removeItem(key);
          this.fiscalConfirmLocked.set(false);
        }
      }
      this.fiscalBusy.set(false);
    }
  }
  readonly pages = injectInfiniteQuery(() => ({
    queryKey: [...receiptKey(this.ctx()), 'parts', this.first.data()?.data.digest ?? ''],
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) => {
      const ctx = this.ctx();
      const result = pageParam
        ? await this.api.page(ctx, pageParam, this.printBusy() ? 8 : 4)
        : this.first.data()!;
      if (!this.current(ctx)) throw new Error('Receipt context changed');
      this.validate(result);
      if (pageParam) {
        const cached = this.client.getQueryData<InfiniteData<ReceiptPage>>([
          ...receiptKey(ctx),
          'parts',
          this.first.data()!.data.digest,
        ]);
        const previous = cached?.pages.at(-1)?.parts.at(-1)?.number ?? 0;
        if (
          result.parts[0]?.number !== previous + 1 ||
          (result.nextCursor && cached?.pages.some((p) => p.nextCursor === result.nextCursor))
        )
          throw new Error('Receipt pagination did not advance');
      }
      if (JSON.stringify(result.data) !== JSON.stringify(this.first.data()!.data))
        throw new Error('Receipt publication changed');
      return result;
    },
    getNextPageParam: (page: ReceiptPage) => page.nextCursor,
    enabled: this.verified() && !this.rejected(),
    retry: false,
    staleTime: Infinity,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
  }));
  readonly loadedCount = computed(
    () => this.pages.data()?.pages.reduce((n, p) => n + p.parts.length, 0) ?? 0,
  );
  readonly visibleParts = computed(
    () =>
      this.pages
        .data()
        ?.pages.slice(0, this.printAll() ? undefined : this.visiblePages())
        .flatMap((p) => p.parts) ?? [],
  );
  readonly moreVisible = computed(
    () => this.visiblePages() < (this.pages.data()?.pages.length ?? 0) || this.pages.hasNextPage(),
  );
  constructor() {
    effect(() => {
      const invoiceId = this.first.data()?.data.receiptId;
      if (!invoiceId) return;
      const status = this.fiscal.data()?.status;
      if (status === 'CONFIRMED' || status === 'FAILED') {
        try { localStorage.removeItem(this.fiscalLockKey()); } catch { /* keep local lock on storage failure */ }
      }
      this.fiscalConfirmLocked.set(this.locked());
    });
    this.destroy.onDestroy(() => {
      this.live = false;
      this.printJob++;
    });
    effect(() => {
      const error = this.first.error() ?? this.pages.error();
      if (denied(error)) this.reject();
      else if (error instanceof HttpErrorResponse && error.status === 404 && !this.ready()) {
        if (!this.readOnly() && !this.resumeNeeded() && !this.error()) void this.resume();
        else if (this.readOnly()) this.error.set('READ_ERROR');
      } else if (this.first.error() && !this.error()) this.error.set('READ_ERROR');
    });
  }
  current(ctx = this.ctx()) {
    return (
      this.live &&
      !this.rejected() &&
      this.caps.canReadReceipt() &&
      this.entitlement.availability('RESTAURANTS') === 'AVAILABLE' &&
      this.auth.effectiveOrgId() === ctx.org &&
      this.auth.currentUserId() === ctx.user &&
      this.auth.contextRevision() === ctx.revision &&
      JSON.stringify(ctx) === JSON.stringify(this.ctx())
    );
  }
  private reject() {
    this.rejected.set(true);
    this.verified.set(false);
    this.printJob++;
    this.accessDenied.emit();
  }
  private validate(page: ReceiptPage) {
    if (this.expectedReceiptId() && page.data.receiptId !== this.expectedReceiptId())
      throw new Error('Receipt target mismatch');
    if (page.data.partCount && !page.parts.length) throw new Error('Missing receipt parts');
    let previous = 0;
    for (const p of page.parts) {
      if (previous && p.number !== previous + 1) throw new Error('Receipt parts out of order');
      previous = p.number;
    }
    const last = page.parts.at(-1)?.number ?? 0;
    if (last > page.data.partCount || (!page.nextCursor && last !== page.data.partCount))
      throw new Error('Incomplete receipt page');
  }
  async resume() {
    if (this.readOnly() || this.building() || !this.current() || !this.caps.canPublishReceipt())
      return;
    const ctx = this.ctx();
    this.building.set(true);
    this.error.set('');
    this.resumeNeeded.set(false);
    try {
      const done = await this.flow.resume(
        ctx,
        () => this.current(ctx),
        (value: ReceiptProgress) => {
          if (value.state === 'BUILDING') this.completedParts.set(value.partCount);
        },
      );
      if (!this.current(ctx)) return;
      this.ready.set(done);
      this.resumeNeeded.set(!done);
      if (done) {
        await this.first.refetch();
        await this.client.invalidateQueries({
          predicate: (query) =>
            query.queryKey[0] === 'restaurants' &&
            query.queryKey[1] === ctx.org &&
            query.queryKey[3] === ctx.outlet &&
            (query.queryKey.includes('business-days/current') ||
              (query.queryKey.includes('documents') && query.queryKey.includes('invoices'))),
        });
      }
    } catch (error) {
      if (this.current(ctx)) {
        if (denied(error)) this.reject();
        else {
          this.error.set('PUBLICATION_ERROR');
          this.resumeNeeded.set(true);
        }
      }
    } finally {
      if (this.live) this.building.set(false);
    }
  }
  async more() {
    if (!this.current() || this.pages.isFetching() || this.printBusy()) return;
    this.error.set('');
    if (this.visiblePages() < (this.pages.data()?.pages.length ?? 0)) {
      this.visiblePages.update((n) => n + 1);
      return;
    }
    const ctx = this.ctx();
    const result = await this.pages.fetchNextPage();
    if (!this.current(ctx)) return;
    if (result.isError) {
      if (denied(result.error)) this.reject();
      else this.error.set('READ_ERROR');
    } else this.visiblePages.update((n) => n + 1);
  }
  cancelPrint() {
    this.printJob++;
    this.printBusy.set(false);
    this.printAll.set(false);
  }
  async print(paper: 'thermal' | 'a4' = 'thermal') {
    if (
      !this.current() ||
      this.printBusy() ||
      !this.verified() ||
      this.pages.isFetching() ||
      this.fiscal.isFetching()
    )
      return;
    const ctx = this.ctx(),
      job = ++this.printJob;
    this.error.set('');
    try {
      if (this.pages.hasNextPage()) this.printBusy.set(true);
      let requests = 0,
        next = this.pages.hasNextPage();
      while (next && this.current(ctx) && job === this.printJob) {
        if (++requests > this.first.data()!.data.partCount + 1)
          throw new Error('Receipt pagination budget');
        const result = await this.pages.fetchNextPage();
        if (result.isError) throw result.error;
        next = result.hasNextPage;
      }
      if (!this.current(ctx) || job !== this.printJob) return;
      if (next) throw new Error('Receipt is incomplete');
      await this.document()?.readyForPrint();
      this.printAll.set(true);
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );
      if (
        this.current(ctx) &&
        job === this.printJob &&
        this.document() &&
        this.loadedCount() === this.first.data()!.data.partCount
      )
        this.printer.print(this.document()!.element.nativeElement, paper);
    } catch (error) {
      if (this.current(ctx)) {
        if (denied(error)) this.reject();
        else this.error.set('PRINT_ERROR');
      }
    } finally {
      if (this.live && job === this.printJob) {
        this.printAll.set(false);
        this.printBusy.set(false);
        this.printButton()?.nativeElement.focus({ preventScroll: true });
      }
    }
  }
}
@Component({
  selector: 'liass-restaurant-receipt',
  host: { class: 'block min-w-0' },
  imports: [RestaurantReceiptView, RouterLink, MatButtonModule, TranslocoModule],
  template: `<div class="mx-auto max-w-2xl">
    <nav class="mb-3">
      <a mat-button routerLink="/restaurants/checkout">{{
        'RESTAURANTS.RECEIPT.BACK' | transloco
      }}</a>
    </nav>
    @if (allowed()) {
      @for (item of contexts(); track item.key) {
        <liass-receipt-view
          [ctx]="item.ctx"
          [closed]="afterClose"
          (accessDenied)="deniedIdentity.set(identity())"
        />
      }
    } @else {
      <p role="alert">{{ 'RESTAURANTS.RECEIPT.ACCESS' | transloco }}</p>
    }
  </div>`,
})
export class RestaurantReceiptPage {
  private readonly auth = inject(AuthStore);
  private readonly caps = inject(RestaurantsCapabilities);
  private readonly access = inject(ProductAccessState);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly params = toSignal(this.route.paramMap, {
    initialValue: this.route.snapshot.paramMap,
  });
  readonly afterClose =
    this.router.getCurrentNavigation()?.extras.state?.['checkoutClosed'] === true;
  readonly identity = computed(() =>
    JSON.stringify([
      this.auth.effectiveOrgId(),
      this.auth.currentUserId(),
      this.auth.contextRevision(),
      this.params().get('outletId'),
      this.params().get('sessionId'),
    ]),
  );
  readonly deniedIdentity = signal('');
  readonly allowed = computed(
    () =>
      this.caps.canReadReceipt() &&
      this.access.availability('RESTAURANTS') === 'AVAILABLE' &&
      this.identity() !== this.deniedIdentity(),
  );
  readonly contexts = computed(() => [
    {
      key: this.identity(),
      ctx: {
        org: this.auth.effectiveOrgId()!,
        user: this.auth.currentUserId()!,
        revision: this.auth.contextRevision(),
        outlet: this.params().get('outletId') ?? '',
        session: this.params().get('sessionId') ?? '',
      },
    },
  ]);
}
