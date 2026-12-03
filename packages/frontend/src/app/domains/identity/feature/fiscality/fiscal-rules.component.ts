import { Component, inject, signal, effect } from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { TranslocoModule } from '@ngneat/transloco';
import { injectQuery } from '@tanstack/angular-query-experimental';
import { FiscalityApi, fiscalityKey } from '../../data-access/fiscality.api';
import { LiassCardComponent } from '../../../../shared/ui/card/card.component';
import { LiassButtonComponent } from '../../../../shared/ui/button/button.component';
import { LiassSkeletonComponent } from '../../../../shared/ui/skeleton/skeleton.component';
@Component({ selector: 'liass-fiscal-rules', imports: [ReactiveFormsModule, MatFormFieldModule, MatInputModule, MatSelectModule, MatCheckboxModule, TranslocoModule, LiassCardComponent, LiassButtonComponent, LiassSkeletonComponent], template: `
<liass-card [title]="'FISCALITY.RULES.TITLE' | transloco" [description]="'FISCALITY.RULES.DESCRIPTION' | transloco">
@if (query.isPending()) { <liass-skeleton [lines]="3" /> }
@else if (query.isError()) { <p role="alert">{{ 'FISCALITY.RULES.ERROR' | transloco }}</p><liass-button (pressed)="query.refetch()">{{ 'FISCALITY.RULES.RELOAD' | transloco }}</liass-button> }
@else if (query.data(); as data) {
<p class="mb-3 text-sm">{{ 'FISCALITY.RULES.' + data.status | transloco }} · {{ 'FISCALITY.RULES.VERSION' | transloco }} {{ data.version }} · {{ data.date }}</p>
@for (rule of data.rules; track rule.group) { <p class="text-sm">{{ rule.group }} · {{ rule.label }} · {{ rule.ratePercent }} %</p> }
@if (data.legalReference) { <p class="mb-3 break-words text-sm">{{ data.legalReference }} · {{ data.justification }}</p> }
@if (data.canManage) {
<div class="mt-4 grid gap-3 sm:grid-cols-2">
<mat-form-field appearance="outline"><mat-label>{{ 'FISCALITY.RULES.GROUP' | transloco }}</mat-label><mat-select [formControl]="group"><mat-option value="A">A</mat-option><mat-option value="B">B</mat-option></mat-select></mat-form-field>
<mat-form-field appearance="outline"><mat-label>{{ 'FISCALITY.RULES.TREATMENT' | transloco }}</mat-label><mat-select [formControl]="treatment"><mat-option value="VAT">{{ 'FISCALITY.RULES.VAT' | transloco }}</mat-option><mat-option value="OTHER">{{ 'FISCALITY.RULES.OTHER' | transloco }}</mat-option></mat-select></mat-form-field>
<mat-form-field appearance="outline"><mat-label>{{ 'FISCALITY.RULES.LABEL' | transloco }}</mat-label><input matInput [formControl]="label" maxlength="160" /></mat-form-field>
<mat-form-field appearance="outline"><mat-label>{{ 'FISCALITY.RULES.RATE' | transloco }}</mat-label><input matInput [value]="group.value === 'A' ? '0' : '18'" readonly /></mat-form-field>
<mat-form-field appearance="outline"><mat-label>{{ 'FISCALITY.RULES.REFERENCE' | transloco }}</mat-label><textarea matInput [formControl]="reference" maxlength="2000"></textarea></mat-form-field>
<mat-form-field appearance="outline"><mat-label>{{ 'FISCALITY.RULES.JUSTIFICATION' | transloco }}</mat-label><textarea matInput [formControl]="justification" maxlength="2000"></textarea></mat-form-field>
</div>
<mat-checkbox [formControl]="approved">{{ 'FISCALITY.RULES.CONSENT' | transloco }}</mat-checkbox>
<div class="mt-3 flex flex-wrap gap-3"><liass-button [loading]="busy()" [disabled]="busy() || !approved.value || !label.value.trim() || !reference.value.trim() || !justification.value.trim()" (pressed)="save(false)">{{ 'FISCALITY.RULES.APPROVE' | transloco }}</liass-button>
@if (data.status === 'APPROVED') { <liass-button tone="danger" variant="outline" [disabled]="busy()" (pressed)="save(true)">{{ 'FISCALITY.RULES.REVOKE' | transloco }}</liass-button> }</div>
}
}
@if (error()) { <p role="alert" class="mt-3 text-sm text-danger-600">{{ 'FISCALITY.RULES.ERROR' | transloco }}</p> }
</liass-card>` })
export class FiscalRulesComponent {
  private readonly api = inject(FiscalityApi);
  readonly query = injectQuery(() => { const context = this.api.context(); return { queryKey: [...fiscalityKey(context, 'GLOBAL'), 'rules'], queryFn: () => this.api.rules(context), enabled: !!context.org && !!context.user, retry: false }; });
  readonly group = new FormControl<'A' | 'B'>('A', { nonNullable: true });
  readonly treatment = new FormControl<'VAT' | 'OTHER'>('VAT', { nonNullable: true });
  readonly label = new FormControl('', { nonNullable: true });
  readonly reference = new FormControl('', { nonNullable: true });
  readonly justification = new FormControl('', { nonNullable: true });
  readonly approved = new FormControl(false, { nonNullable: true });
  readonly busy = signal(false); readonly error = signal(false);
  constructor() {
    effect(() => { this.api.context(); this.label.setValue(''); this.reference.setValue(''); this.justification.setValue(''); this.approved.setValue(false); this.error.set(false); });
  }
  async save(revoke: boolean) {
    const context = this.api.context(), data = this.query.data();
    if (!data || this.busy()) return;
    this.busy.set(true); this.error.set(false);
    try {
      const rules = data.rules.filter(r => r.group !== this.group.value);
      rules.push({ group: this.group.value, treatment: this.treatment.value, label: this.label.value, ratePercent: this.group.value === 'A' ? '0' : '18' });
      await this.api.changeRules(context, revoke ? { expectedVersion: data.version } : { expectedVersion: data.version, legalReference: this.reference.value, justification: this.justification.value, explicitlyApproved: this.approved.value, rules }, revoke);
      if (this.api.current(context)) { this.approved.setValue(false); await this.query.refetch(); }
    } catch { if (this.api.current(context)) { this.error.set(true); await this.query.refetch(); } }
    finally { this.busy.set(false); }
  }
}
