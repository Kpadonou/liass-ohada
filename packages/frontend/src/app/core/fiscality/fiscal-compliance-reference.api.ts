import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import {
  BeninFiscalReferenceCatalogSchema,
  type BeninFiscalReferenceCatalog,
} from '@liass-ohada/shared/fiscal-compliance';
import { firstValueFrom } from 'rxjs';
import { z } from 'zod';

import { environment } from '../../../environments/environment';

@Injectable({ providedIn: 'root' })
export class FiscalComplianceReferenceApi {
  private readonly apiBaseUrl = environment.apiBaseUrl.replace(/\/$/, '');
  private readonly http = inject(HttpClient);

  async beninTaxReference(): Promise<BeninFiscalReferenceCatalog> {
    const response = await firstValueFrom(
      this.http.get<unknown>(`${this.apiBaseUrl}/fiscal-compliance/references/benin/tax-groups`),
    );
    return z.object({ data: BeninFiscalReferenceCatalogSchema }).parse(response).data;
  }
}
