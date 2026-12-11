import { FiscalIssuancePoints } from '../../../../core/fiscality/fiscal-issuance-points';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { MatDialog, MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { TranslocoService, TranslocoTestingModule } from '@ngneat/transloco';
import { QueryClient } from '@tanstack/angular-query-experimental';
import { FiscalityPage } from './fiscality.page';
import { FiscalConnectionDialogComponent } from './fiscal-connection-dialog.component';
import { FiscalVerificationDialogComponent } from './fiscal-verification-dialog.component';
import { FiscalityApi } from '../../data-access/fiscality.api';
import { FiscalComplianceReferenceApi } from '../../../../core/fiscality/fiscal-compliance-reference.api';
import { NotificationService } from '../../../../core/notifications/notification.service';
import fr from '../../../../../../public/assets/i18n/fr.json';
import en from '../../../../../../public/assets/i18n/en.json';

const context = { org: 'org-a', user: 'owner', revision: 1 };
const connection = {
  connectionId: crypto.randomUUID(),
  label: 'Connexion de test',
  environment: 'TEST',
  version: 1,
  credentialStatus: 'ABSENT',
  updatedAt: '2026-11-07T12:00:00.000Z',
};
const current = signal(true);
const api = {
  context: () => context,
  current: () => current(),
  approval: vi.fn(),
  profile: vi.fn(),
  selectProfile: vi.fn(),
  list: vi.fn(),
  change: vi.fn(),
  verify: vi.fn(),
  issuancePolicy: vi.fn(),
  saveIssuancePolicy: vi.fn(),
};
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const notification = { success: vi.fn(), error: vi.fn(), info: vi.fn() };
const source = {
  title: 'Bénin CGI 2026', kind: 'BENIN_CGI', version: '2026 edition',
  location: 'https://example.test/cgi-2026.pdf',
};
const referenceApi = { beninTaxReference: vi.fn() };
const reference = {
  country: 'BJ', catalogId: 'BENIN_DGI_TAX_GROUPS', catalogVersion: '2026-12-10.1',
  maintainedBy: 'FISCAL_COMPLIANCE', sourceReviewedAt: '2026-12-10', sources: [source],
  groups: [
    { code: 'A', label: 'EXO', description: 'Exempt under Annex 1 of the SFE self-declaration.', treatment: 'EXEMPTION', rate: { value: 0, basis: 'HISTORICAL_DGI_EXAMPLE', source: { ...source, kind: 'DGI_API_DOCUMENT', version: '2021-01-15' } }, selectable: true, clarificationRequired: false, sources: [source] },
    { code: 'B', label: 'TAX', description: 'Taxable; ordinary VAT applies to operations legally subject to VAT. Current general rate is 18%; eligibility and exemptions remain subject to the CGI.', treatment: 'ORDINARY_VAT', rate: { value: 18, basis: 'OFFICIAL_LEGAL_RULE', source }, selectable: true, clarificationRequired: true, sources: [source] },
    { code: 'C', label: 'EXP', description: 'Export of taxable products. Do not infer export eligibility or domestic VAT treatment from this classification alone.', treatment: 'EXPORT', rate: { value: 0, basis: 'HISTORICAL_DGI_EXAMPLE', source: { ...source, kind: 'DGI_API_DOCUMENT', version: '2021-01-15' } }, selectable: true, clarificationRequired: true, sources: [source] },
    { code: 'D', label: 'MP', description: 'Exceptional VAT regime. The historical 18% example does not establish universal eligibility or calculation rules.', treatment: 'EXCEPTIONAL', rate: { value: 18, basis: 'HISTORICAL_DGI_EXAMPLE', source: { ...source, kind: 'DGI_API_DOCUMENT', version: '2021-01-15' } }, selectable: true, clarificationRequired: true, sources: [source] },
    { code: 'E', label: 'TPS', description: 'TPS tax regime. No universal VAT rate or eligibility rule is assigned by this reference.', treatment: 'TPS', selectable: true, clarificationRequired: true, sources: [source] },
    { code: 'F', label: 'RES', description: 'Reserved according to the DGI deposit register; distinct from specific tax and stay tax.', treatment: 'RESERVED', selectable: false, clarificationRequired: true, sources: [source] },
  ],
};
const translations = () =>
  TranslocoTestingModule.forRoot({
    langs: { fr, en },
    translocoConfig: { availableLangs: ['fr', 'en'], defaultLang: 'fr', reRenderOnLangChange: true },
    preloadLangs: true,
  });
beforeEach(() => {
  vi.resetAllMocks();
  current.set(true);
  client.clear();
  referenceApi.beninTaxReference.mockResolvedValue(reference);
  api.approval.mockResolvedValue({ status: 'UNAVAILABLE', approval: null });
  api.profile.mockResolvedValue({
    country: 'BJ',
    selected: null,
    regimes: [
      {
        id: 'ORDINARY_VAT',
        version: 1,
        taxRateBasisPoints: 1800,
        basis: 'NET_SALE',
      },
      {
        id: 'RESTAURANT_VAT_ON_MARGIN',
        version: 1,
        taxRateBasisPoints: 1800,
        marginBasisPoints: 3310,
        basis: 'PERIOD_NET_SALES',
        reference: 'BJ-ARRETE-658-C-2024-03-25',
      },
    ],
    canManage: true,
  });
  api.selectProfile.mockResolvedValue({
    country: 'BJ',
    rule: { id: 'ORDINARY_VAT', version: 1, taxRateBasisPoints: 1800, basis: 'NET_SALE' },
    revision: crypto.randomUUID(),
  });
  api.list.mockResolvedValue({ connections: [connection], canManage: true, environment: 'TEST' });
  api.issuancePolicy.mockResolvedValue(null);
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: vi.fn().mockResolvedValue(undefined) },
  });
  TestBed.configureTestingModule({
    imports: [
      FiscalityPage,
      FiscalConnectionDialogComponent,
      FiscalVerificationDialogComponent,
      translations(),
    ],
    providers: [
      { provide: FiscalityApi, useValue: api },
      { provide: FiscalComplianceReferenceApi, useValue: referenceApi },
      { provide: FiscalIssuancePoints, useValue: { list: async () => ({ items: [] }) } },
      { provide: QueryClient, useValue: client },
      { provide: NotificationService, useValue: notification },
    ],
  });
});
it('shows the shared A–F reference in a read-only three-column table', async () => {
  const fixture = TestBed.createComponent(FiscalityPage);
  fixture.detectChanges();
  await vi.waitFor(() => {
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('liass-fiscal-tax-groups tbody tr')).toHaveLength(6);
  });
  const table = fixture.nativeElement.querySelector('liass-fiscal-tax-groups table');
  expect([...table.querySelectorAll('thead th')].map((cell: HTMLElement) => cell.textContent.trim()))
    .toEqual(['Groupe', 'Désignation', 'Traitement TVA de référence']);
  const text = fixture.nativeElement.querySelector('liass-fiscal-tax-groups').textContent;
  expect(text).toContain('Exonération');
  expect(text).toContain('Exemple historique DGI : 18 %');
  expect(text).toContain('aucun taux n’est déduit de l’exemple historique');
  expect(text).toContain('ne définit pas une règle de calcul actuelle universelle');
  expect(text).toContain('aucun taux universel');
  for (const group of reference.groups) expect(text).not.toContain(group.description);
  expect(text).toContain('18 %');
  expect(text).toContain('Exemple historique DGI : 0 %');
  expect(text).toContain('Exemple historique DGI : 18 %');
  expect(text).toContain('Réservé — non sélectionnable');
  expect(text).toContain('2026-12-10.1');
  expect(fixture.nativeElement.querySelector('liass-fiscal-tax-groups input, liass-fiscal-tax-groups textarea, liass-fiscal-tax-groups mat-select, liass-fiscal-tax-groups mat-checkbox')).toBeNull();
  expect(text).not.toMatch(/Approuver les règles|Révoquer les règles|Justification|Référence légale/);
  expect(fixture.nativeElement.textContent).toContain('Régime fiscal');
  expect(en.FISCALITY.TAX_GROUPS.TITLE).toBe('Taxation groups — Benin');
  expect(en.FISCALITY.TAX_GROUPS.TREATMENT).toBe('Reference VAT treatment');
  expect(en.FISCALITY.TAX_GROUPS.TREATMENTS.ORDINARY_VAT).toContain('{{rate}}%');
});
it('switches reference designations and fiscal regime labels between French and English', async () => {
  const profile = await api.profile();
  api.profile.mockResolvedValue({
    ...profile,
    regimes: [...profile.regimes, { id: 'TPS', version: 1, taxRateBasisPoints: 0, basis: 'DECLARED' }],
  });
  const fixture = TestBed.createComponent(FiscalityPage);
  fixture.detectChanges();
  await vi.waitFor(() => {
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('liass-fiscal-tax-groups tbody tr')).toHaveLength(6);
  });
  const transloco = TestBed.inject(TranslocoService);
  transloco.setActiveLang('en');
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  const section = fixture.nativeElement.querySelector('liass-fiscal-tax-groups');
  expect(section.textContent).toContain('Exemption');
  expect(section.textContent).toContain('Taxable operations');
  expect(section.textContent).toContain('no rate is inferred from the historical example');
  expect(section.textContent).toContain('does not define a universal current calculation rule');
  expect(section.textContent).not.toContain(reference.groups[1].description);
  const regimeSelect = fixture.nativeElement.querySelector('mat-select') as HTMLElement;
  regimeSelect.click();
  fixture.detectChanges();
  await fixture.whenStable();
  expect(document.body.textContent).toContain('Simplified business tax (TPS)');
  expect([...section.querySelectorAll('thead th')].map((cell: HTMLElement) => cell.textContent.trim()))
    .toEqual(['Group', 'Designation', 'Reference VAT treatment']);
});
it('shows translated loading feedback while waiting for the shared reference', async () => {
  let resolveReference!: (catalog: typeof reference) => void;
  referenceApi.beninTaxReference.mockImplementationOnce(
    () => new Promise<typeof reference>((resolve) => { resolveReference = resolve; }),
  );
  const fixture = TestBed.createComponent(FiscalityPage);
  fixture.detectChanges();
  const section = fixture.nativeElement.querySelector('liass-fiscal-tax-groups');
  expect(section.textContent).toContain('Chargement de la référence fiscale');
  expect(section.querySelector('table')).toBeNull();
  resolveReference(reference);
  await vi.waitFor(() => {
    fixture.detectChanges();
    expect(section.querySelectorAll('table tbody tr')).toHaveLength(6);
  });
});
it('shows no substitute tax data when the shared reference is unavailable and permits retry', async () => {
  referenceApi.beninTaxReference.mockRejectedValueOnce(new Error('not deployed'));
  const fixture = TestBed.createComponent(FiscalityPage);
  fixture.detectChanges();
  await vi.waitFor(() => {
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('liass-fiscal-tax-groups [role="alert"]')).toBeTruthy();
  });
  const section = fixture.nativeElement.querySelector('liass-fiscal-tax-groups');
  expect(section.textContent).toContain('La référence officielle est momentanément indisponible');
  expect(section.querySelector('table')).toBeNull();
  expect(section.textContent).not.toContain('18 %');
  expect(referenceApi.beninTaxReference).toHaveBeenCalledTimes(1);
  (section.querySelector('liass-button button') as HTMLButtonElement | null)?.click();
  await vi.waitFor(() => {
    fixture.detectChanges();
    expect(referenceApi.beninTaxReference).toHaveBeenCalledTimes(2);
    expect(section.querySelector('table tbody tr')).toBeTruthy();
  });
});
it('renders the complete accessible four-step guide and official DGI actions', async () => {
  const fixture = TestBed.createComponent(FiscalityPage);
  fixture.detectChanges();
  await vi.waitFor(() => {
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('mat-expansion-panel')).toHaveLength(4);
  });
  expect(
    fixture.nativeElement
      .querySelectorAll('mat-expansion-panel-header')[0]
      .getAttribute('aria-expanded'),
  ).toBe('true');
  expect(fixture.nativeElement.textContent).toContain('Créer votre accès contribuable');
  expect(fixture.nativeElement.textContent).toContain('Compléter le formulaire');
  expect(
    fixture.nativeElement.querySelector('a[href="https://sygmef.impots.bj/emcf/registration"]'),
  ).toBeTruthy();
  expect(fixture.nativeElement.querySelector('a[href="https://e-mecef.impots.bj/"]')).toBeTruthy();
  const guide = fixture.nativeElement.querySelector('liass-card');
  expect(fr.FISCALITY.GUIDE.STEP_2.OUTLETS).toContain('points de vente');
  expect(fr.FISCALITY.GUIDE.STEP_2.OUTLETS).toContain('e-MCF (J’ai un SFE)');
  expect(fr.FISCALITY.GUIDE.STEP_4.CONNECTION).toContain('Ajouter une connexion');
  expect(fr.FISCALITY.GUIDE.STEP_4.AFTER).toContain("l'état de votre connexion");
  expect(guide.textContent).not.toMatch(/PRODUCTION|TEST/);
});
it('saves the selected issuance point with the current policy version', async () => {
  const point = 'a6320943-0f8f-4bca-8306-3df496124771';
  const fixture = TestBed.createComponent(FiscalityPage);
  fixture.detectChanges();
  fixture.componentInstance.policyPoint.setValue(point);
  fixture.componentInstance.loadPolicy();
  await vi.waitFor(() => {
    fixture.detectChanges();
    expect(api.issuancePolicy).toHaveBeenCalledWith(context, point);
    expect(fixture.componentInstance.issuancePolicy.isPending()).toBe(false);
    expect(fixture.componentInstance.canManage()).toBe(true);
  });
  fixture.componentInstance.policyConnection.setValue(connection.connectionId);
  fixture.componentInstance.policyEnabled.setValue(true);
  api.saveIssuancePolicy.mockResolvedValue({ issuancePointId: point, connectionId: connection.connectionId,
    environment: 'TEST', enabled: true, version: 1, updatedAt: '2026-11-25T00:00:00.000Z', updatedBy: 'owner' });
  await fixture.componentInstance.savePolicy();
  expect(api.saveIssuancePolicy).toHaveBeenCalledWith(context, { issuancePointId: point,
    connectionId: connection.connectionId, environment: 'TEST', enabled: true, expectedVersion: 0 });
  expect(notification.success).toHaveBeenCalled();
});
it('displays and copies authoritative registered references including country of origin', async () => {
  api.approval.mockResolvedValue({
    status: 'REGISTERED',
    approval: {
      approvalLetterReference: 'DGI-REF',
      softwareName: 'Liass-OHADA',
      softwareVersion: '1.0',
      countryOfOrigin: 'Bénin',
      publisher: { name: 'Publisher', email: 'publisher@example.test', phone: '+229 00' },
      supplier: { name: 'Supplier', email: 'supplier@example.test', phone: '+229 01' },
      version: 1,
      updatedAt: '2026-11-07T12:00:00.000Z',
    },
  });
  const fixture = TestBed.createComponent(FiscalityPage);
  fixture.detectChanges();
  await vi.waitFor(() => {
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Bénin');
  });
  await fixture.componentInstance.copyReference('DGI-REF');
  expect(navigator.clipboard.writeText).toHaveBeenCalledWith('DGI-REF');
  expect(notification.success).toHaveBeenCalled();
});
it('keeps the enrollment guide available when the reference registry read fails', async () => {
  api.approval.mockRejectedValue(new Error('private backend detail'));
  const fixture = TestBed.createComponent(FiscalityPage);
  fixture.detectChanges();
  await vi.waitFor(() => {
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain(
      'La configuration fiscale n’a pas pu être chargée',
    );
  });
  expect(fixture.nativeElement.textContent).toContain('Créer votre accès contribuable');
  expect(fixture.nativeElement.textContent).not.toContain('private backend detail');
});
it('keeps DEV on TEST without exposing an environment selector', async () => {
  const fixture = TestBed.createComponent(FiscalityPage);
  fixture.detectChanges();
  await vi.waitFor(() => expect(api.list).toHaveBeenCalled());
  expect(fixture.componentInstance.environment()).toBe('TEST');
  expect(api.list.mock.calls[0][1]).toBe('TEST');
  expect(fixture.nativeElement.textContent).not.toContain('Production');
});
it('lets an owner select an approved country regime without exposing editable tax rules', async () => {
  const fixture = TestBed.createComponent(FiscalityPage);
  fixture.detectChanges();
  await vi.waitFor(() => {
    fixture.detectChanges();
    expect(fixture.componentInstance.profile.data()?.regimes).toHaveLength(2);
  });
  expect(fr.FISCALITY.PROFILE.REGIMES.ORDINARY_VAT).toBe('TVA de droit commun (18 %)');
  expect(fr.FISCALITY.PROFILE.REGIMES.RESTAURANT_VAT_ON_MARGIN).toBe(
    'Restauration · TVA sur marge',
  );
  expect(fixture.nativeElement.querySelector('input[type=number]')).toBeFalsy();
  fixture.componentInstance.selectedRegime.set('ORDINARY_VAT');
  await fixture.componentInstance.saveProfile();
  expect(api.selectProfile).toHaveBeenCalledWith(context, { regime: 'ORDINARY_VAT' });
  expect(notification.success).toHaveBeenCalledWith('Régime fiscal enregistré.');
});
it('provides French and English labels for every supported fiscal regime', () => {
  const supportedRegimeIds = ['ORDINARY_VAT', 'TPS', 'RESTAURANT_VAT_ON_MARGIN'] as const;
  for (const id of supportedRegimeIds) {
    expect(fr.FISCALITY.PROFILE.REGIMES[id], `Missing French label for ${id}`).toBeTruthy();
    expect(en.FISCALITY.PROFILE.REGIMES[id], `Missing English label for ${id}`).toBeTruthy();
    expect(fr.FISCALITY.PROFILE.REGIMES[id]).not.toBe(`FISCALITY.PROFILE.REGIMES.${id}`);
    expect(en.FISCALITY.PROFILE.REGIMES[id]).not.toBe(`FISCALITY.PROFILE.REGIMES.${id}`);
  }
  expect(fr.FISCALITY.PROFILE.REGIMES.TPS).toBe('Taxe professionnelle synthétique (TPS)');
  expect(en.FISCALITY.PROFILE.REGIMES.TPS).toBe('Simplified business tax (TPS)');
});
it('keeps profile selection read-only for company members', async () => {
  api.profile.mockResolvedValue({
    ...(await api.profile()),
    selected: { regime: 'ORDINARY_VAT', revision: crypto.randomUUID() },
    canManage: false,
  });
  const fixture = TestBed.createComponent(FiscalityPage);
  fixture.detectChanges();
  await vi.waitFor(() => {
    fixture.detectChanges();
    expect(fixture.componentInstance.profile.data()?.canManage).toBe(false);
  });
  expect(fixture.nativeElement.querySelector('mat-select').classList).toContain('mat-mdc-select-disabled');
  expect(fixture.nativeElement.textContent).not.toContain('Enregistrer le régime');
});
afterEach(() => {
  TestBed.resetTestingModule();
  client.clear();
});
it('shows truthful unavailable approval and blocked issuance with canonical table/mobile structure', async () => {
  const fixture = TestBed.createComponent(FiscalityPage);
  fixture.detectChanges();
  await vi.waitFor(() => {
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Connexion de test');
  });
  expect(fixture.nativeElement.textContent).toContain('Références officielles non enregistrées');
  expect(fixture.nativeElement.textContent).toContain('Émission fiscale non activée');
  expect(fixture.nativeElement.querySelector('table.liass-data-table')).toBeTruthy();
  expect(fixture.nativeElement.querySelector('input[type=password]')).toBeFalsy();
  expect(fixture.nativeElement.querySelector('a[download]')).toBeFalsy();
});
it('reuses a fresh cached collection on remount', async () => {
  const fixture = TestBed.createComponent(FiscalityPage);
  fixture.detectChanges();
  await vi.waitFor(() => {
    fixture.detectChanges();
    expect(fixture.componentInstance.connections().length).toBe(1);
  });
  fixture.destroy();
  const second = TestBed.createComponent(FiscalityPage);
  second.detectChanges();
  expect(second.componentInstance.connections().length).toBe(1);
  expect(api.list).toHaveBeenCalledTimes(1);
});
it('hides management actions for read-only company members', async () => {
  api.list.mockResolvedValue({ connections: [connection], canManage: false, environment: 'TEST' });
  const fixture = TestBed.createComponent(FiscalityPage);
  fixture.detectChanges();
  await vi.waitFor(() => {
    fixture.detectChanges();
    expect(fixture.componentInstance.connections().length).toBe(1);
  });
  expect(fixture.nativeElement.querySelector('button[aria-label="Actions"]')).toBeFalsy();
  expect(fixture.nativeElement.querySelector('#fiscal-connections [liassCardActions] liass-button')).toBeFalsy();
  expect(fixture.nativeElement.textContent).toContain(
    'seuls les propriétaires de l’entreprise peuvent la modifier',
  );
});
it('distinguishes a loading failure from read-only access while keeping actions fail-closed', async () => {
  api.list.mockRejectedValue(new Error('private backend detail'));
  const fixture = TestBed.createComponent(FiscalityPage);
  fixture.detectChanges();
  await vi.waitFor(() => {
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain(
      'La configuration fiscale n’a pas pu être chargée',
    );
  });
  expect(fixture.nativeElement.querySelector('#fiscal-connections [liassCardActions] liass-button')).toBeFalsy();
  expect(fixture.nativeElement.textContent).not.toContain('seuls les propriétaires');
  expect(fixture.nativeElement.textContent).not.toContain('private backend detail');
});
it('clears token before submission and never places it in query or mutation cache', async () => {
  const ref = { close: vi.fn(), disableClose: false };
  TestBed.overrideProvider(MAT_DIALOG_DATA, {
    useValue: { context, environment: 'TEST', kind: 'STORE_CREDENTIAL', connection },
  });
  TestBed.overrideProvider(MatDialogRef, { useValue: ref });
  const fixture = TestBed.createComponent(FiscalConnectionDialogComponent);
  fixture.detectChanges();
  const token = 'a.b.synthetic';
  fixture.componentInstance.form.controls.token.setValue(token);
  let resolve!: (value: unknown) => void;
  api.change.mockImplementation(() => new Promise((done) => (resolve = done)));
  const pending = fixture.componentInstance.submit();
  expect(fixture.componentInstance.form.controls.token.value).toBe('');
  expect(JSON.stringify(client.getQueryCache().getAll())).not.toContain(token);
  expect(client.getMutationCache().getAll()).toHaveLength(0);
  resolve({
    data: { ...connection, credentialStatus: 'STORED_UNVERIFIED' },
    message: 'Enregistré',
  });
  await pending;
  expect(ref.close).toHaveBeenCalledWith(true);
});
it('verify respects owner/storage/environment restrictions and exposes in-progress state', async () => {
  const fixture = TestBed.createComponent(FiscalityPage);
  fixture.detectChanges();
  await vi.waitFor(() => {
    fixture.detectChanges();
    expect(fixture.componentInstance.canManage()).toBe(true);
  });
  const eligible = {
    ...connection,
    credentialStatus: 'STORED_UNVERIFIED' as const,
    environment: 'TEST' as const,
  };
  let reject!: (error: unknown) => void;
  api.verify.mockImplementation(() => new Promise((_, fail) => (reject = fail)));
  const pending = fixture.componentInstance.verify(eligible);
  expect(fixture.componentInstance.verifying()).toBe(eligible.connectionId);
  expect(api.verify.mock.calls[0][1]).not.toHaveProperty('token');
  expect(client.getMutationCache().getAll()).toHaveLength(0);
  reject(new Error());
  await pending;
  expect(fixture.componentInstance.verifying()).toBeNull();
  expect(notification.error).toHaveBeenCalled();
  api.verify.mockClear();
  await fixture.componentInstance.verify({ ...eligible, environment: 'PRODUCTION' });
  await fixture.componentInstance.verify({ ...eligible, credentialStatus: 'ABSENT' });
  expect(api.verify).not.toHaveBeenCalled();
});
const technicalResult = (status = 'VERIFIED_TEST') => ({
  operationId: crypto.randomUUID(),
  environment: 'TEST',
  configurationVersion: 1,
  status,
  startedAt: '2026-11-07T12:00:00.000Z',
  completedAt: '2026-11-07T12:00:00.000Z',
  tokenValidUntil: '2026-11-08T12:00:00.000Z',
  inProgress: false,
  applicable: true,
  checks: {
    credentialStored: true,
    technicallyVerified: status === 'VERIFIED_TEST',
    notExpired: true,
    ifuConsistency: 'MATCH',
    nimCorrespondence: 'MATCH',
    emcfAssociation: 'UNVERIFIED',
    legalSellerAuthority: 'APPROVED',
    timezoneAuthority: 'UNVERIFIED',
    establishmentBinding: 'UNVERIFIED',
    sfeApprovalReferences: 'UNVERIFIED',
    sfeVersionApplicability: 'UNVERIFIED',
    executionAuthorized: false,
    issuanceEligible: false,
    productionEligible: false,
  },
});
it.each([
  ['VERIFIED_TEST', 'TEST techniquement vérifié'],
  ['PROVIDER_UNAVAILABLE', 'DGI momentanément indisponible'],
  ['VERIFICATION_NOT_ENABLED', 'Vérification non activée'],
])(
  'renders the actual verification result %s separately from saved credentials',
  async (status, label) => {
    const latestAttempt = technicalResult(status);
    api.list.mockResolvedValue({
      connections: [
        { ...connection, credentialStatus: 'STORED_UNVERIFIED', verification: { latestAttempt } },
      ],
      canManage: true,
      environment: 'TEST',
    });
    const fixture = TestBed.createComponent(FiscalityPage);
    fixture.detectChanges();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain(label);
    });
    expect(fixture.nativeElement.textContent).toContain('Émission fiscale non activée');
    expect(fixture.nativeElement.textContent).toContain('Jeton enregistré');
    expect(client.getMutationCache().getAll()).toHaveLength(0);
  },
);
it('disabled verification gives informational feedback, not a false success', async () => {
  const fixture = TestBed.createComponent(FiscalityPage);
  fixture.detectChanges();
  await vi.waitFor(() => {
    fixture.detectChanges();
    expect(fixture.componentInstance.canManage()).toBe(true);
  });
  api.verify.mockResolvedValue({
    data: technicalResult('VERIFICATION_NOT_ENABLED'),
    message: 'Vérification non activée',
  });
  await fixture.componentInstance.verify({
    ...connection,
    environment: 'TEST',
    credentialStatus: 'STORED_UNVERIFIED',
  });
  expect(notification.info).toHaveBeenCalledWith('Vérification non activée');
  expect(notification.success).not.toHaveBeenCalled();
});
it('details distinguish last successful evidence from latest failure and use the Benin display timezone', () => {
  TestBed.overrideProvider(MAT_DIALOG_DATA, {
    useValue: {
      ...connection,
      verification: {
        latestAttempt: technicalResult('PROVIDER_UNAVAILABLE'),
        lastVerified: technicalResult(),
      },
    },
  });
  const fixture = TestBed.createComponent(FiscalVerificationDialogComponent);
  fixture.detectChanges();
  expect(fixture.nativeElement.textContent).toContain('DGI momentanément indisponible');
  expect(fixture.nativeElement.textContent).toContain('Dernière réussite technique');
  expect(fixture.componentInstance.date('2026-11-07T12:00:00.000Z')).toContain('13:00');
  expect(fixture.nativeElement.textContent).toContain('n’active aucune émission fiscale');
});
