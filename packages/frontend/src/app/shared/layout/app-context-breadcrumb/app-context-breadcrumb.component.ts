import { restaurantMemberMode } from '../../../domains/restaurants/data-access/restaurant-access-state';
import { RestaurantOutletContext } from '../../../domains/restaurants/data-access/restaurant-outlet-context';
import { ShellRouteContext } from '../../../core/navigation/product-navigation';
import { Component, computed, inject } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { TranslocoModule } from '@ngneat/transloco';

import { UiStore, type AppPage } from '../../../core/state/ui.store';
import { AuthStore } from '../../../domains/identity/data-access/auth.store';

const pageLabelKeys: Record<AppPage, string> = {
  'platform.legal-review': 'LEGAL_UI.REVIEW_TITLE',
  'settings.organization': 'ORG_PROFILE.TITLE',
  'settings.fiscality': 'FISCALITY.TITLE',
  administration: 'SHELL.PAGES.ADMINISTRATION',
  'accounting.auxiliaryBalance': 'SHELL.PAGES.AUXILIARY_BALANCE',
  'accounting.auxiliaryLedger': 'SHELL.PAGES.AUXILIARY_LEDGER',
  'accounting.chartOfAccounts': 'SHELL.PAGES.CHART_OF_ACCOUNTS',
  'accounting.entries': 'SHELL.PAGES.ENTRIES',
  'accounting.fiscalYear': 'SHELL.PAGES.FISCAL_YEAR',
  'accounting.generalLedger': 'SHELL.PAGES.GENERAL_LEDGER',
  'accounting.journalBook': 'SHELL.PAGES.JOURNAL_BOOK',
  'accounting.journals': 'SHELL.PAGES.JOURNALS',
  'accounting.lettering': 'SHELL.PAGES.LETTERING',
  'accounting.overview': 'SHELL.PAGES.ACCOUNTING_OVERVIEW',
  'accounting.thirdParties': 'SHELL.PAGES.THIRD_PARTIES',
  'accounting.trialBalance': 'SHELL.PAGES.TRIAL_BALANCE',
  'cabinet.collaborators': 'SHELL.PAGES.CABINET_COLLABORATORS',
  'cabinet.dashboard': 'SHELL.PAGES.CABINET_DASHBOARD',
  'cabinet.deadlines': 'SHELL.PAGES.CABINET_DEADLINES',
  'cabinet.dossiers': 'SHELL.PAGES.CLIENT_DOSSIERS',
  'cabinet.missions': 'SHELL.PAGES.CABINET_MISSIONS',
  'cabinet.settings': 'SHELL.PAGES.CABINET_SETTINGS',
  'cabinet.team': 'SHELL.PAGES.CABINET_COLLABORATORS',
  dashboard: 'SHELL.PAGES.DASHBOARD',
  projects: 'SHELL.NAV.PROJECTS',
  reports: 'SHELL.NAV.REPORTS',
  restaurants: 'SHELL.NAV.RESTAURANTS',
  'sales.dashboard': 'SHELL.PAGES.DASHBOARD',
  'sales.customers': 'SHELL.PAGES.SALES_CUSTOMERS',
  'sales.items': 'SHELL.PAGES.SALES_ITEMS',
  'sales.invoices': 'SHELL.PAGES.SALES_INVOICES',
  'sales.settings': 'SHELL.NAV.SALES_SETTINGS',
  treasury: 'SHELL.NAV.TREASURY',
};
const cabinetOperationsPages = new Set<AppPage>([
  'cabinet.dashboard',
  'cabinet.deadlines',
  'cabinet.missions',
]);

@Component({
  selector: 'liass-app-context-breadcrumb',
  imports: [MatIconModule, TranslocoModule],
  templateUrl: './app-context-breadcrumb.component.html',
})
export class AppContextBreadcrumbComponent {
  protected readonly routeContext = inject(ShellRouteContext);
  private readonly authStore = inject(AuthStore);
  private readonly restaurantOutlet = inject(RestaurantOutletContext);
  private readonly uiStore = inject(UiStore);

  protected readonly restaurantContext = computed(
    () => this.uiStore.currentPage() === 'restaurants',
  );
  protected readonly contextNames = computed(() => {
    if (cabinetOperationsPages.has(this.uiStore.currentPage())) {
      return [this.authStore.activeWorkspaceDisplayName()].filter(
        (value): value is string => !!value,
      );
    }

    const workspaceName = this.authStore.activeWorkspaceDisplayName();
    const dossierName = this.authStore.activeDossierDisplayName();
    const outletName = this.restaurantContext() ? this.restaurantOutlet.outlet()?.name : null;

    return [
      workspaceName,
      this.authStore.isDossierContext() ? dossierName : null,
      outletName,
    ].filter((value): value is string => !!value);
  });
  protected readonly salesContext = computed(() => this.uiStore.currentPage().startsWith('sales.'));
  protected readonly pageLabelKey = computed(() => {
    if (!this.restaurantContext()) return pageLabelKeys[this.uiStore.currentPage()];

    const restaurantPage = this.routeContext.restaurantKey();
    if (restaurantPage === 'cash') return 'RESTAURANTS.CASH.MY_CASH';
    if (restaurantPage === 'cashDay') return 'RESTAURANTS.CASH.DAY_REVIEW';
    if (
      restaurantPage === 'overview' &&
      restaurantMemberMode(this.authStore.activeWorkspace(), this.authStore.effectiveOrgId()) !==
        'management'
    )
      return 'RESTAURANTS.ACCESS_LIFECYCLE.BREADCRUMB';

    return 'RESTAURANTS.UX.PAGES.' + restaurantPage + '.TITLE';
  });
}
