import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { SalesSettingsResponseSchema, SalesSettingsSchema, UpdateSalesSettingsRequestSchema, type SalesSettings, type UpdateSalesSettingsRequest } from '@liass-ohada/shared/sales-multicurrency';
import { firstValueFrom } from 'rxjs';
import { z } from 'zod';
import { environment } from '../../../../environments/environment';
import { userMessageFromResponse, type ApiMutationResult } from '../../../core/notifications/notification-message';

const Envelope = z.object({ data: SalesSettingsResponseSchema, message: z.unknown().optional() });
const UpdateEnvelope = z.object({ data: SalesSettingsSchema, message: z.unknown().optional() });

@Injectable({ providedIn: 'root' })
export class SalesSettingsApi {
  private readonly http = inject(HttpClient);
  private readonly url = `${environment.apiBaseUrl.replace(/\/$/, '')}/sales/settings`;
  async get() { return Envelope.parse(await firstValueFrom(this.http.get<unknown>(this.url))).data; }
  async update(input: UpdateSalesSettingsRequest): Promise<ApiMutationResult<SalesSettings>> {
    const request = UpdateSalesSettingsRequestSchema.parse(input);
    const response = await firstValueFrom(this.http.patch<unknown>(this.url, request));
    const parsed = UpdateEnvelope.parse(response).data;
    return { data: parsed, message: userMessageFromResponse(response) };
  }
}
