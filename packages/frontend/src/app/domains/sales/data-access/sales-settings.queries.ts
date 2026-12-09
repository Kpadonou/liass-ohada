import { Injectable, inject } from '@angular/core';
import { queryOptions } from '@tanstack/angular-query-experimental';
import { AuthStore } from '../../identity/data-access/auth.store';
import { SalesSettingsApi } from './sales-settings.api';

@Injectable({ providedIn: 'root' })
export class SalesSettingsQueries {
  private readonly api = inject(SalesSettingsApi);
  private readonly auth = inject(AuthStore);
  key() { return ['sales', this.auth.effectiveOrgId() || 'no-active-tenant', 'settings'] as const; }
  settings(enabled = true) { return queryOptions({ queryKey: this.key(), queryFn: () => this.api.get(), enabled: enabled && !!this.auth.effectiveOrgId(), staleTime: 60_000 }); }
}
