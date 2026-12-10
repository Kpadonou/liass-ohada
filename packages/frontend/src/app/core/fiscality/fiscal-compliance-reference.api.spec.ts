import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { environment } from '../../../environments/environment';
import { FiscalComplianceReferenceApi } from './fiscal-compliance-reference.api';

describe('FiscalComplianceReferenceApi', () => {
  let api: FiscalComplianceReferenceApi;
  let http: HttpTestingController;
  const baseUrl = environment.apiBaseUrl.replace(/\/$/, '');
  const source = {
    title: 'DGI tax classification',
    kind: 'DGI_SELF_DECLARATION',
    version: '2026',
    location: 'packages/backend/docs/fiscal-compliance/dgi-reference/register.pdf',
  };
  const catalog = {
    country: 'BJ',
    catalogId: 'BENIN_DGI_TAX_GROUPS',
    catalogVersion: '2026.1',
    maintainedBy: 'FISCAL_COMPLIANCE',
    sourceReviewedAt: '2026-12-10',
    sources: [source],
    groups: [
      {
        code: 'A',
        label: 'EXO',
        description: 'Exempt',
        treatment: 'EXEMPTION',
        selectable: true,
        clarificationRequired: false,
        sources: [source],
      },
      {
        code: 'B',
        label: 'TAX',
        description: 'Taxable',
        treatment: 'ORDINARY_VAT',
        selectable: true,
        clarificationRequired: true,
        sources: [source],
      },
      {
        code: 'C',
        label: 'EXP',
        description: 'Export',
        treatment: 'EXPORT',
        selectable: true,
        clarificationRequired: true,
        sources: [source],
      },
      {
        code: 'D',
        label: 'MP',
        description: 'Exceptional',
        treatment: 'EXCEPTIONAL',
        selectable: true,
        clarificationRequired: true,
        sources: [source],
      },
      {
        code: 'E',
        label: 'TPS',
        description: 'TPS',
        treatment: 'TPS',
        selectable: true,
        clarificationRequired: true,
        sources: [source],
      },
      {
        code: 'F',
        label: 'RES',
        description: 'Reserved',
        treatment: 'RESERVED',
        selectable: false,
        clarificationRequired: true,
        sources: [source],
      },
    ],
  };

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    api = TestBed.inject(FiscalComplianceReferenceApi);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('loads and validates the shared Benin reference contract', async () => {
    const result = api.beninTaxReference();
    const request = http.expectOne(`${baseUrl}/fiscal-compliance/references/benin/tax-groups`);
    expect(request.request.method).toBe('GET');
    request.flush({ data: catalog });
    await expect(result).resolves.toEqual(catalog);
  });

  it('rejects an unavailable or unsupported response instead of substituting fiscal data', async () => {
    const result = api.beninTaxReference();
    http
      .expectOne(`${baseUrl}/fiscal-compliance/references/benin/tax-groups`)
      .flush({ data: { groups: [] } });
    await expect(result).rejects.toThrow();
  });
});
