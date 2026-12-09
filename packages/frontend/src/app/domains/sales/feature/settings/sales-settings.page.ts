import { Component, computed, effect, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import { TranslocoModule, TranslocoService } from '@ngneat/transloco';
import { injectQuery, QueryClient } from '@tanstack/angular-query-experimental';
import { SalesCapabilities } from '../../data-access/sales-capabilities';
import { SalesSettingsApi } from '../../data-access/sales-settings.api';
import { SalesSettingsQueries } from '../../data-access/sales-settings.queries';
import { LiassButtonComponent } from '../../../../shared/ui/button/button.component';
import { LiassCardComponent } from '../../../../shared/ui/card/card.component';
import { LiassPageHeaderComponent } from '../../../../shared/ui/page-header/page-header.component';
import { LiassSkeletonComponent } from '../../../../shared/ui/skeleton/skeleton.component';
import { NotificationService } from '../../../../core/notifications/notification.service';
import { safeMessageFromError } from '../../../../core/notifications/notification-message';
import { ProductAccessState } from '../../../../core/product-access/product-access.state';

@Component({ selector: 'liass-sales-settings-page', host: { class: 'block' }, imports: [ReactiveFormsModule, MatFormFieldModule, MatSelectModule, TranslocoModule, LiassButtonComponent, LiassCardComponent, LiassPageHeaderComponent, LiassSkeletonComponent], templateUrl: './sales-settings.page.html' })
export class SalesSettingsPage {
  private readonly capabilities = inject(SalesCapabilities);
  private readonly queries = inject(SalesSettingsQueries);
  private readonly api = inject(SalesSettingsApi);
  private readonly cache = inject(QueryClient);
  private readonly notification = inject(NotificationService);
  private readonly i18n = inject(TranslocoService);
  private readonly fb = inject(FormBuilder).nonNullable;
  private readonly productAccess = inject(ProductAccessState);
  protected readonly availability = computed(() => this.productAccess.availability('SALES'));
  protected readonly canRead = computed(() => this.capabilities.canRead());
  protected readonly canLoad = computed(() => this.availability() === 'AVAILABLE' && this.canRead());
  protected readonly canWrite = computed(() => this.capabilities.canWrite());
  protected readonly query = injectQuery(() => this.queries.settings(this.canLoad()));
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly form = this.fb.group({ defaultCurrency: ['', Validators.required], enabledCurrencies: this.fb.control<string[]>([], Validators.required) });
  protected readonly currencies = computed(() => this.query.data()?.availableCurrencies ?? []);
  protected formValid(): boolean { return this.form.valid && this.form.controls.enabledCurrencies.value.includes(this.form.controls.defaultCurrency.value); }
  protected readonly currencyLabel = (code: string) => `${code} · ${new Intl.DisplayNames([this.i18n.getActiveLang()], { type: 'currency' }).of(code) ?? code}`;
  constructor() { effect(() => { const settings = this.query.data()?.settings; if (settings && !this.form.dirty) this.form.reset({ defaultCurrency: settings.defaultCurrency, enabledCurrencies: settings.enabledCurrencies }); }); }
  protected applySettings(): void {
    const settings = this.query.data()?.settings;
    if (settings) this.form.reset({ defaultCurrency: settings.defaultCurrency, enabledCurrencies: settings.enabledCurrencies });
  }
  protected async save(): Promise<void> {
    const current = this.query.data()?.settings;
    if (!current || !this.canWrite() || this.form.invalid || this.saving()) return;
    this.saving.set(true); this.error.set(null);
    try {
      const result = await this.api.update({ expectedVersion: current.version, ...this.form.getRawValue() });
      const response = this.query.data()!;
      this.cache.setQueryData(this.queries.key(), { ...response, settings: result.data });
      this.form.markAsPristine();
      this.notification.success(result.message ?? this.i18n.translate('SALES.SETTINGS.SAVED'));
    } catch (error) {
      this.error.set(safeMessageFromError(error) ?? this.i18n.translate('SALES.SETTINGS.SAVE_FAILED'));
      await this.query.refetch(); this.applySettings();
    } finally { this.saving.set(false); }
  }
  protected retry(): void { void this.query.refetch(); }
}
