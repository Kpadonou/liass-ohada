import { injectQuery } from '@tanstack/angular-query-experimental';
import { LegalIdentityApi } from '../../../domains/identity/data-access/legal-identity.api';
import { fiscalWorkspaceEligible } from '../../../core/routing/auth.guards';
import { RestaurantOutletContext } from '../../../domains/restaurants/data-access/restaurant-outlet-context';
import {
  ShellRouteContext,
  shellProducts,
  restaurantSections,
  ShellProductNavigation,
} from '../../../core/navigation/product-navigation';
import { RestaurantsCapabilities } from '../../../domains/restaurants/data-access/restaurants-capabilities';
import { Component, computed, inject, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Router } from '@angular/router';
import type { ProductCode } from '@liass-ohada/shared/shared';
import { TranslocoModule } from '@ngneat/transloco';

import { ProductAccessState } from '../../../core/product-access/product-access.state';
import { UiStore, type AppPage } from '../../../core/state/ui.store';
import { AuthStore } from '../../../domains/identity/data-access/auth.store';
import { SalesCapabilities } from '../../../domains/sales/data-access/sales-capabilities';
import { CabinetSettingsCapabilities } from '../../../domains/identity/data-access/cabinet-settings-capabilities';
import { LiassSidebarNavItemComponent } from '../../ui/sidebar-nav-item/sidebar-nav-item.component';

interface ShellNavItem {
  badgeKey?: string;
  disabled?: boolean;
  icon: string;
  labelKey: string;
  page: AppPage;
  productCode?: ProductCode;
  route?: string;
}

const accountingItems: readonly ShellNavItem[] = [
  {
    icon: 'space_dashboard',
    labelKey: 'SHELL.NAV.ACCOUNTING_OVERVIEW',
    page: 'accounting.overview',
    productCode: 'ACCOUNTING',
    route: '/accounting',
  },
  {
    icon: 'event_available',
    labelKey: 'SHELL.NAV.FISCAL_YEAR',
    page: 'accounting.fiscalYear',
    productCode: 'ACCOUNTING',
    route: '/accounting/fiscal-years',
  },
  {
    icon: 'account_balance',
    labelKey: 'SHELL.NAV.GENERAL_LEDGER',
    page: 'accounting.generalLedger',
    productCode: 'ACCOUNTING',
    route: '/accounting/general-ledger',
  },
  {
    icon: 'account_tree',
    labelKey: 'SHELL.NAV.AUXILIARY_LEDGER',
    page: 'accounting.auxiliaryLedger',
    productCode: 'ACCOUNTING',
    route: '/accounting/auxiliary-ledger',
  },
  {
    icon: 'diversity_3',
    labelKey: 'SHELL.NAV.AUXILIARY_BALANCE',
    page: 'accounting.auxiliaryBalance',
    productCode: 'ACCOUNTING',
    route: '/accounting/auxiliary-balance',
  },
  {
    icon: 'history_edu',
    labelKey: 'SHELL.NAV.JOURNAL_BOOK',
    page: 'accounting.journalBook',
    productCode: 'ACCOUNTING',
    route: '/accounting/journal-book',
  },
  {
    icon: 'menu_book',
    labelKey: 'SHELL.NAV.JOURNALS',
    page: 'accounting.journals',
    productCode: 'ACCOUNTING',
    route: '/accounting/journals',
  },
  {
    icon: 'groups',
    labelKey: 'SHELL.NAV.THIRD_PARTIES',
    page: 'accounting.thirdParties',
    productCode: 'ACCOUNTING',
    route: '/accounting/third-parties',
  },
  {
    icon: 'receipt_long',
    labelKey: 'SHELL.NAV.ENTRIES',
    page: 'accounting.entries',
    productCode: 'ACCOUNTING',
    route: '/accounting/entries',
  },
  {
    icon: 'rule',
    labelKey: 'SHELL.NAV.LETTERING',
    page: 'accounting.lettering',
    productCode: 'ACCOUNTING',
    route: '/accounting/lettering',
  },
  {
    icon: 'balance',
    labelKey: 'SHELL.NAV.TRIAL_BALANCE',
    page: 'accounting.trialBalance',
    productCode: 'ACCOUNTING',
    route: '/accounting/trial-balance',
  },
  {
    icon: 'format_list_numbered',
    labelKey: 'SHELL.NAV.CHART_OF_ACCOUNTS',
    page: 'accounting.chartOfAccounts',
    productCode: 'ACCOUNTING',
    route: '/accounting/accounts',
  },
];

const topLevelItems: readonly ShellNavItem[] = [
  {
    icon: 'dashboard',
    labelKey: 'SHELL.NAV.DASHBOARD',
    page: 'dashboard',
    route: '/dashboard',
  },
  {
    badgeKey: 'SHELL.NAV.SYCEBNL_BADGE',
    icon: 'folder_managed',
    labelKey: 'SHELL.NAV.PROJECTS',
    page: 'projects',
    productCode: 'ACCOUNTING',
    route: '/projects',
  },
  {
    icon: 'payments',
    labelKey: 'SHELL.NAV.TREASURY',
    page: 'treasury',
    productCode: 'ACCOUNTING',
    route: '/treasury',
  },
  {
    disabled: true,
    icon: 'analytics',
    labelKey: 'SHELL.NAV.REPORTS',
    page: 'reports',
  },
  {
    disabled: true,
    icon: 'admin_panel_settings',
    labelKey: 'SHELL.NAV.ADMINISTRATION',
    page: 'administration',
  },
];

const dashboardItems: readonly ShellNavItem[] = topLevelItems.slice(0, 1);
const secondaryItems: readonly ShellNavItem[] = topLevelItems.slice(1);
const salesItems: readonly ShellNavItem[] = [
  {
    icon: 'group',
    labelKey: 'SHELL.NAV.SALES_CUSTOMERS',
    page: 'sales.customers',
    productCode: 'SALES',
    route: '/sales/customers',
  },
  {
    icon: 'category',
    labelKey: 'SHELL.NAV.SALES_ITEMS',
    page: 'sales.items',
    productCode: 'SALES',
    route: '/sales/items',
  },
  {
    icon: 'receipt_long',
    labelKey: 'SHELL.NAV.SALES_INVOICES',
    page: 'sales.invoices',
    productCode: 'SALES',
    route: '/sales/invoices',
  },
  {
    icon: 'settings',
    labelKey: 'SHELL.NAV.SALES_SETTINGS',
    page: 'sales.settings',
    productCode: 'SALES',
    route: '/sales/settings',
  },
];
const cabinetItems: readonly ShellNavItem[] = [
  {
    icon: 'dashboard',
    labelKey: 'SHELL.NAV.CABINET_DASHBOARD',
    page: 'cabinet.dashboard',
    route: '/cabinet/dashboard',
  },
  {
    icon: 'folder_managed',
    labelKey: 'SHELL.NAV.CLIENT_DOSSIERS',
    page: 'cabinet.dossiers',
    route: '/cabinet/dossiers',
  },
  {
    icon: 'group',
    labelKey: 'SHELL.NAV.TEAM',
    page: 'cabinet.team',
    route: '/cabinet/team',
  },
  {
    icon: 'assignment',
    labelKey: 'SHELL.NAV.MISSIONS',
    page: 'cabinet.missions',
    route: '/cabinet/works',
  },
  {
    icon: 'event_upcoming',
    labelKey: 'SHELL.NAV.DEADLINES',
    page: 'cabinet.deadlines',
    route: '/cabinet/deadlines',
  },
  {
    icon: 'settings',
    labelKey: 'SHELL.NAV.CABINET_SETTINGS',
    page: 'cabinet.settings',
    route: '/cabinet/settings',
  },
];

@Component({
  selector: 'liass-app-sidebar',
  imports: [LiassSidebarNavItemComponent, MatIconModule, MatTooltipModule, TranslocoModule],
  templateUrl: './app-sidebar.component.html',
})
export class AppSidebarComponent {
  private readonly restaurantOutlet = inject(RestaurantOutletContext);
  protected readonly routeContext = inject(ShellRouteContext);
  private readonly restaurantsCapabilities = inject(RestaurantsCapabilities);
  protected readonly productNavigation = inject(ShellProductNavigation);
  private readonly collapsedNavigationGroups = signal<ReadonlySet<string>>(new Set());
  protected readonly currentProduct = computed(
    () =>
      this.productNavigation.activeProduct()?.code ??
      this.productNavigation.routeProduct() ??
      'ACCOUNTING',
  );
  private readonly allRestaurantGroups = computed(() => [
    {
      id: 'restaurants-overview',
      labelKey: 'SHELL.NAV.RESTAURANTS',
      showHeading: false,
      items: this.restaurantsCapabilities.canManageSetup()
        ? [
            {
              icon: 'space_dashboard',
              labelKey: 'RESTAURANTS.UX.NAV.overview',
              page: 'restaurants' as const,
              route: '/restaurants',
              productCode: 'RESTAURANTS' as const,
            },
          ]
        : [],
    },
    {
      id: 'restaurants-service',
      labelKey: 'RESTAURANTS.SERVICE.GROUP',
      showHeading: true,
      items: [
        ...(this.restaurantsCapabilities.canReadService?.()
          ? [
              {
                icon: 'table_restaurant',
                labelKey: 'RESTAURANTS.UX.PAGES.service.TITLE',
                page: 'restaurants' as const,
                route: '/restaurants/service',
                productCode: 'RESTAURANTS' as const,
              },
            ]
          : []),
        ...(this.restaurantsCapabilities.canReadKitchen?.()
          ? [
              {
                icon: 'soup_kitchen',
                labelKey: 'RESTAURANTS.KITCHEN.TITLE',
                page: 'restaurants' as const,
                route: '/restaurants/kitchen',
                productCode: 'RESTAURANTS' as const,
              },
            ]
          : []),
      ],
    },
    {
      id: 'restaurants-cash',
      labelKey: 'RESTAURANTS.CASH.GROUP',
      showHeading: true,
      items: [
        ...(this.restaurantsCapabilities.canReadCheckout?.()
          ? [
              {
                icon: 'point_of_sale',
                labelKey: 'RESTAURANTS.CHECKOUT.TITLE',
                page: 'restaurants' as const,
                route: '/restaurants/checkout',
                productCode: 'RESTAURANTS' as const,
              },
            ]
          : []),
        ...(this.restaurantsCapabilities.canReadCheckout?.()
          ? [
              {
                icon: 'account_balance_wallet',
                labelKey: 'RESTAURANTS.CASH.MY_CASH',
                page: 'restaurants' as const,
                route: '/restaurants/cash',
                productCode: 'RESTAURANTS' as const,
              },
            ]
          : []),
        ...(this.restaurantsCapabilities.canManageSetup()
          ? [
              {
                icon: 'summarize',
                labelKey: 'RESTAURANTS.CASH.DAY_REVIEW',
                page: 'restaurants' as const,
                route: '/restaurants/cash/day',
                productCode: 'RESTAURANTS' as const,
              },
            ]
          : []),
      ],
    },
    {
      id: 'restaurants-configuration',
      labelKey: 'RESTAURANTS.UX.CONFIGURATION',
      showHeading: true,
      items: [
        ...(this.restaurantsCapabilities.canManageInventory?.()
          ? [
              {
                icon: 'inventory_2',
                labelKey: 'RESTAURANTS_INVENTORY.TITLE',
                page: 'restaurants' as const,
                route: '/restaurants/inventory',
                productCode: 'RESTAURANTS' as const,
              },
            ]
          : []),
        ...(this.restaurantsCapabilities.canManageSetup()
          ? restaurantSections.map((section) => ({
              icon: section.icon,
              labelKey: 'RESTAURANTS.UX.NAV.' + section.kind,
              page: 'restaurants' as const,
              route: '/restaurants/' + section.path,
              productCode: 'RESTAURANTS' as const,
            }))
          : []),
        ...(this.restaurantsCapabilities.canManageMenu()
          ? [
              {
                icon: 'restaurant_menu',
                labelKey: 'RESTAURANTS.UX.NAV.menu',
                page: 'restaurants' as const,
                route: '/restaurants/menu',
                productCode: 'RESTAURANTS' as const,
              },
            ]
          : []),
        ...(this.restaurantsCapabilities.canReadStaff?.()
          ? [
              {
                icon: 'groups',
                labelKey: 'RESTAURANTS.UX.NAV.team',
                page: 'restaurants' as const,
                route: '/restaurants/setup/team',
                productCode: 'RESTAURANTS' as const,
              },
            ]
          : []),
      ],
    },
  ]);
  protected readonly restaurantGroups = computed(() =>
    this.restaurantOutlet.id() && this.restaurantOutlet.available()
      ? this.allRestaurantGroups()
      : [],
  );
  protected readonly accountingItems = accountingItems;
  protected readonly cabinetItems = cabinetItems;
  protected readonly dashboardItems = computed<readonly ShellNavItem[]>(() =>
    this.currentProduct() === 'SALES'
      ? [
          {
            ...dashboardItems[0],
            page: 'sales.dashboard',
            productCode: 'SALES',
            route: shellProducts.find((product) => product.code === 'SALES')!.route,
          },
        ]
      : dashboardItems,
  );
  protected readonly secondaryItems = secondaryItems;
  protected readonly salesItems = salesItems;
  protected readonly showRestaurantsNavigation = computed(
    () =>
      !!this.authStore.effectiveOrgId() &&
      this.productAccessState.availability('RESTAURANTS') === 'AVAILABLE',
  );
  protected readonly authStore = inject(AuthStore);
  private readonly cabinetSettingsCapabilities = inject(CabinetSettingsCapabilities);
  private readonly productAccessState = inject(ProductAccessState);
  private readonly salesCapabilities = inject(SalesCapabilities);
  protected readonly uiStore = inject(UiStore);
  protected readonly showFiscality = computed(() => fiscalWorkspaceEligible(this.authStore));
  protected readonly showOrganization = computed(() => {
    const w = this.authStore.activeWorkspace(); return !!w && w.orgId === this.authStore.effectiveOrgId() && w.status === 'ACTIVE' && w.workspaceType === 'COMPANY' && w.accessSource === 'DIRECT';
  });
  protected readonly sharedSettingsItems = computed(() => [
    ...(this.showOrganization() ? [this.organizationItem] : []),
    ...(this.showFiscality() ? [this.fiscalityItem] : []),
  ]);
  private readonly legalApi = inject(LegalIdentityApi);
  protected readonly legalCapability = injectQuery(() => ({queryKey:['identity','legal-review-capability',...this.legalApi.context()], queryFn:()=>this.legalApi.capability(), enabled:!!this.authStore.currentUserId(), staleTime:60000}));
  protected readonly legalReviewItem: ShellNavItem = {page:'platform.legal-review',route:'/platform/legal-review',icon:'fact_check',labelKey:'LEGAL_UI.REVIEW_TITLE'};
  protected readonly organizationItem: ShellNavItem = {page: 'settings.organization', route: '/settings/organization', icon: 'business', labelKey: 'ORG_PROFILE.TITLE'};
  protected readonly fiscalityItem: ShellNavItem = {
    page: 'settings.fiscality',
    route: '/settings/fiscality',
    icon: 'verified_user',
    labelKey: 'FISCALITY.TITLE',
  };
  protected readonly cabinetMode = computed(() => this.authStore.isCabinetContext());
  protected readonly visibleCabinetItems = computed(() =>
    cabinetItems.filter(
      (item) =>
        (item.page !== 'cabinet.team' || this.authStore.canViewCabinetTeam()) &&
        (item.page !== 'cabinet.settings' ||
          this.cabinetSettingsCapabilities.canManageCabinetSettings()),
    ),
  );
  private readonly router = inject(Router);

  protected readonly sidebarExpanded = computed(() => !this.uiStore.sidebarCollapsed());
  protected readonly showSalesNavigation = computed(
    () =>
      !!this.authStore.effectiveOrgId() &&
      this.productAccessState.availability('SALES') === 'AVAILABLE' &&
      this.salesCapabilities.canRead(),
  );

  protected restaurantActive(item: ShellNavItem): boolean {
    const itemPath = item.route?.split(/[?#]/)[0];

    return (
      this.routeContext.url() === itemPath ||
      (item.route === '/restaurants/service' &&
        this.routeContext.url().startsWith('/restaurants/service/'))
    );
  }

  protected currentNavigationItem(items: readonly ShellNavItem[]): ShellNavItem | undefined {
    return items.find((item) => this.uiStore.currentPage() === item.page);
  }

  protected currentRestaurantItem(items: readonly ShellNavItem[]): ShellNavItem | undefined {
    return items.find((item) => this.restaurantActive(item));
  }

  protected navigationGroupExpanded(groupId: string): boolean {
    return !this.collapsedNavigationGroups().has(groupId);
  }

  protected navigationDividerClass(collapsedOnly = false): string {
    const base = 'mx-auto mb-2 h-px bg-slate-200 dark:bg-slate-800';

    return collapsedOnly ? `${base} hidden w-8 lg:block` : `${base} w-full`;
  }

  protected navigationGroupClass(groupId: string): string {
    if (this.navigationGroupExpanded(groupId)) {
      return 'grid gap-1';
    }

    return this.uiStore.sidebarCollapsed() ? 'grid gap-1 hidden lg:grid' : 'grid gap-1 hidden';
  }

  protected toggleNavigationGroup(groupId: string): void {
    this.collapsedNavigationGroups.update((collapsedGroups) => {
      const next = new Set(collapsedGroups);
      if (next.has(groupId)) {
        next.delete(groupId);
      } else {
        next.add(groupId);
      }
      return next;
    });
  }

  protected sidebarHeaderRowClass(): string {
    const hasProduct = !!this.productNavigation.activeProduct();
    const compactLayout = this.sidebarExpanded()
      ? ''
      : hasProduct
        ? 'lg:gap-1.5'
        : 'lg:justify-center';
    const alignment = hasProduct ? 'gap-2' : 'justify-end';

    return `flex shrink-0 items-center py-1 ${alignment} ${compactLayout}`;
  }

  protected productIdentityClass(): string {
    return 'flex min-w-0 flex-1 items-center gap-2';
  }

  protected productIdentityIconClass(): string {
    const compactSize = this.sidebarExpanded() ? '' : 'lg:size-6';

    return `grid size-9 shrink-0 place-items-center rounded-app-control ${compactSize}`;
  }

  protected productIdentityLabelClass(): string {
    return `min-w-0 flex-1 ${this.sidebarExpanded() ? '' : 'lg:sr-only'}`;
  }

  protected sidebarCollapseButtonClass(): string {
    const size = this.sidebarExpanded() ? 'size-9' : 'size-6';

    return `liass-focus-ring hidden shrink-0 place-items-center rounded-app-control text-slate-600 transition hover:bg-slate-100 hover:text-slate-950 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white ${size} lg:grid`;
  }

  protected navigationGroupHeaderClass(hasCurrentPage: boolean): string {
    const activeState = hasCurrentPage
      ? 'text-brand-700 dark:text-brand-300'
      : 'text-app-text-secondary';
    const compactState = this.sidebarExpanded() ? '' : 'lg:hidden';

    return `liass-focus-ring mb-2 flex min-h-9 w-full items-center justify-between rounded-app-control px-3 text-left text-xs font-semibold uppercase tracking-[0.16em] ${activeState} transition hover:bg-slate-100/80 hover:text-slate-900 dark:hover:bg-slate-800/70 dark:hover:text-white ${compactState}`;
  }

  protected sidebarClass(): string {
    const mobileState = this.uiStore.sidebarOpen() ? 'translate-x-0' : '-translate-x-full';
    const desktopWidth = this.uiStore.sidebarCollapsed()
      ? 'lg:w-[var(--spacing-shell-sidebar-collapsed)] lg:px-1'
      : 'lg:w-[var(--spacing-shell-sidebar)] lg:px-2';

    return `fixed left-0 top-[var(--spacing-app-header)] z-50 flex h-[calc(100dvh-var(--spacing-app-header))] w-[var(--spacing-shell-sidebar)] flex-col border-r border-slate-200/80 bg-white/96 px-2 text-slate-950 shadow-app-popover backdrop-blur-xl transition-[transform,width,padding] duration-300 ease-in-out dark:border-slate-800 dark:bg-slate-950/96 dark:text-white lg:translate-x-0 lg:shadow-none ${desktopWidth} ${mobileState}`;
  }

  protected async selectItem(item: ShellNavItem): Promise<void> {
    if (this.itemDisabled(item)) {
      return;
    }

    const selectedProduct = this.currentProduct();
    this.uiStore.setCurrentPage(item.page);
    this.uiStore.closeSidebar();

    if (item.route) {
      let destination = item.route;
      if (
        (item.page === 'settings.organization' ||
          item.page === 'settings.fiscality' ||
          item.page === 'platform.legal-review') &&
        selectedProduct
      )
        destination += '?shellProduct=' + selectedProduct;
      if (
        item.page === 'restaurants' &&
        (item.route.includes('/setup/') ||
          item.route === '/restaurants/menu' ||
          item.route === '/restaurants/service')
      ) {
        const current = this.router.parseUrl(this.router.url).queryParams;
        const target = this.router.parseUrl(item.route);
        if (current['outlet'])
          target.queryParams['outlet'] =
            item.route === '/restaurants/service' ? this.restaurantOutlet.id() : current['outlet'];
        if (
          (item.route.endsWith('/tables') || item.route === '/restaurants/service') &&
          current['area']
        )
          target.queryParams['area'] = current['area'];
        destination = this.router.serializeUrl(target);
      }
      await this.router.navigateByUrl(destination);
    }
  }

  protected itemBadge(item: ShellNavItem): string | null {
    if (this.productUnavailable(item)) {
      return 'SHELL.NAV.UNAVAILABLE';
    }

    return item.badgeKey ?? null;
  }

  protected itemDescription(item: ShellNavItem): string | null {
    return this.productUnavailable(item) ? 'SHELL.NAV.PRODUCT_UNAVAILABLE_FOR_ORGANIZATION' : null;
  }

  protected itemDisabled(item: ShellNavItem): boolean {
    return (item.disabled ?? false) || this.productUnavailable(item);
  }

  private productUnavailable(item: ShellNavItem): boolean {
    return (
      item.productCode !== undefined &&
      this.productAccessState.availability(item.productCode) === 'UNAVAILABLE'
    );
  }
}
