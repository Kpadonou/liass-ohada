import { Component, effect, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatSelectModule } from '@angular/material/select';
import { HttpErrorResponse } from '@angular/common/http';
import { TranslocoModule } from '@ngneat/transloco';
import { injectQuery, injectMutation, QueryClient } from '@tanstack/angular-query-experimental';
import { OrganizationProfileApi } from '../../data-access/organization-profile.api';
import { LiassPageHeaderComponent } from '../../../../shared/ui/page-header/page-header.component';
import { LiassCardComponent } from '../../../../shared/ui/card/card.component';
import { LiassButtonComponent } from '../../../../shared/ui/button/button.component';
import { LiassStatusChipComponent } from '../../../../shared/ui/status-chip/status-chip.component';
@Component({selector: 'liass-organization-profile', templateUrl: './organization-profile.page.html',
  imports: [ReactiveFormsModule, MatFormFieldModule, MatInputModule, MatCheckboxModule, MatSelectModule, TranslocoModule,
    LiassPageHeaderComponent, LiassCardComponent, LiassButtonComponent, LiassStatusChipComponent]})
export class OrganizationProfilePage {
  readonly api = inject(OrganizationProfileApi);
  private readonly client = inject(QueryClient);
  readonly saved = signal<string | null>(null);
  readonly timezoneChoice = new FormControl('', {nonNullable:true});
  readonly timezoneSearch = new FormControl('', {nonNullable:true});
  readonly timezoneAccepted = new FormControl(false, {nonNullable:true});
  readonly timezoneQuery = injectQuery(() => { const context = this.api.context(); return {queryKey:['identity','issuance-timezone',...context],enabled:!!context[0]&&!!context[1],queryFn:()=>this.api.timezone(context)}; });
  readonly timezoneMutation = injectMutation(() => ({mutationFn:(input:{context:ReturnType<OrganizationProfileApi['context']>;timezone:string;expectedVersion:number})=>this.api.confirmTimezone(input.context,{timezone:input.timezone,expectedVersion:input.expectedVersion,explicitlyAccepted:true}),onSuccess:async()=>{this.timezoneAccepted.setValue(false);await this.timezoneQuery.refetch();}}));
  timezoneOptions() { const q=this.timezoneSearch.value.toLowerCase(); return (this.timezoneQuery.data()?.supportedTimezones??[]).filter(v=>v.toLowerCase().includes(q)).slice(0,100); }
  timezoneErrorKey() { const error=this.timezoneMutation.error(); const status=error instanceof HttpErrorResponse?error.status:0; return status===403?'ORG_PROFILE.TIMEZONE_OWNER':status===422||status===400?'ORG_PROFILE.TIMEZONE_INVALID':'ORG_PROFILE.TIMEZONE_CONFLICT'; }
  confirmTimezone() { const current=this.timezoneQuery.data(); if(!current?.canManage||!this.timezoneAccepted.value||!this.timezoneChoice.value||this.timezoneMutation.isPending()) return; this.timezoneMutation.mutate({context:this.api.context(),timezone:this.timezoneChoice.value,expectedVersion:current.version}); }
  readonly legalValidationVisible = signal(false);
  private legalSubmitting = false;
  legalErrorKey() { const error = this.legalMutation.error(); const status = error instanceof HttpErrorResponse ? error.status : 0;
    return status === 409 ? 'ORG_PROFILE.CONFLICT' : status === 403 ? 'ORG_PROFILE.FORBIDDEN'
      : status === 400 || status === 422 ? 'ORG_PROFILE.LEGAL_VALIDATION' : 'ORG_PROFILE.SAVE_ERROR'; }
  isSaved() { return this.saved() === JSON.stringify(this.api.context()); }
  readonly fields = ['email', 'phone', 'address', 'city', 'postalCode'] as const;
  readonly form = new FormGroup({ email: new FormControl('', {nonNullable: true, validators: [Validators.email, Validators.maxLength(254)]}),
    phone: new FormControl('', {nonNullable: true, validators: Validators.maxLength(500)}),
    address: new FormControl('', {nonNullable: true, validators: Validators.maxLength(500)}),
    city: new FormControl('', {nonNullable: true, validators: Validators.maxLength(500)}),
    postalCode: new FormControl('', {nonNullable: true, validators: Validators.maxLength(500)}) });
  readonly legalForm = new FormGroup({line1: new FormControl('', {nonNullable:true,validators:[Validators.required,Validators.pattern(/\S/),Validators.maxLength(300)]}),
    city: new FormControl('', {nonNullable:true,validators:Validators.maxLength(160)}),
    postalCode: new FormControl('', {nonNullable:true,validators:Validators.maxLength(32)}),
    attested: new FormControl(false,{nonNullable:true,validators:Validators.requiredTrue})});
  readonly query = injectQuery(() => { const context = this.api.context(); return {
    queryKey: ['identity', 'organization-profile', ...context], enabled: !!context[0] && !!context[1],
    queryFn: () => this.api.read(context), staleTime: 60_000 }; });
  readonly mutation = injectMutation(() => ({ mutationFn: (input: {context: ReturnType<OrganizationProfileApi['context']>; body: unknown}) => this.api.update(input.context, input.body),
    onSuccess: (data, input) => { this.client.setQueryData(['identity', 'organization-profile', ...input.context], data); this.saved.set(JSON.stringify(input.context));
      if (JSON.stringify(input.context) === JSON.stringify(this.api.context())) this.form.reset(data.contact); } }));
  readonly legalMutation = injectMutation(() => ({mutationFn: (input: {context: ReturnType<OrganizationProfileApi['context']>; body: unknown}) => this.api.update(input.context,input.body),
    onSettled: () => { this.legalSubmitting = false; },
    onSuccess: async (data,input) => { const queryKey = ['identity','organization-profile',...input.context] as const;
      this.client.setQueryData(queryKey,data);
      if (JSON.stringify(input.context) === JSON.stringify(this.api.context())) {
        this.legalValidationVisible.set(false); this.legalForm.markAsPristine(); this.legalForm.controls.attested.setValue(false);
      }
      await this.client.invalidateQueries({queryKey}); }}));
  private formContext = "";
  constructor() { effect(() => { const data = this.query.data(); const context = JSON.stringify(this.api.context());
    const changedContext = context !== this.formContext;
    if (changedContext) { this.form.reset(); this.legalForm.reset(); this.timezoneChoice.reset(); this.timezoneAccepted.setValue(false); }
    this.formContext = context;
    if (!this.form.dirty) this.form.reset(data?.contact ?? {email:'',phone:'',address:'',city:'',postalCode:''});
    const address = data?.legalIdentity?.authority?.seller.address;
    if (!this.legalForm.dirty && data?.legalIdentity?.authority) this.legalForm.reset({line1:address?.lines.join('\n') ?? '',city:address?.city ?? '',postalCode:address?.postalCode ?? '',attested:false});
    if (data?.canManage) this.form.enable(); else this.form.disable(); });
    effect(() => { const setting=this.timezoneQuery.data(); const country=this.query.data()?.organization.country; if(setting&&!this.timezoneChoice.dirty) this.timezoneChoice.setValue(setting.timezone??(country==='BJ'?'Africa/Porto-Novo':''),{emitEvent:false}); }); }
  save() { const data = this.query.data(); if (!data?.canManage || this.form.invalid || this.mutation.isPending()) return;
    this.saved.set(null); this.mutation.mutate({context: this.api.context(), body: {expectedVersion: data.version, contact: this.form.getRawValue()}}); }
  visibleMissingEvidence(legal: {addressTrust?: string; missingEvidence: Array<'name' | 'ifu' | 'address'>}) {
    return legal.addressTrust === 'ORGANIZATION_ATTESTED'
      ? legal.missingEvidence.filter(item => item !== 'address')
      : legal.missingEvidence;
  }
  saveLegal() { const data = this.query.data();
    if (this.legalForm.invalid) { this.legalValidationVisible.set(true); this.legalForm.markAllAsTouched(); return; }
    if (!data?.canManage || !data.legalIdentity?.selectionVersion || this.legalSubmitting || this.legalMutation.isPending()) return;
    this.legalValidationVisible.set(false);
    this.legalSubmitting = true;
    const value = this.legalForm.getRawValue();
    const lines = value.line1.split('\n').map(v=>v.trim()).filter(Boolean);
    this.legalMutation.mutate({context:this.api.context(),body:{legalAddress:{expectedSelectionVersion:data.legalIdentity.selectionVersion,
      address:{lines,...(value.city.trim()?{city:value.city.trim()}:{}),...(value.postalCode.trim()?{postalCode:value.postalCode.trim()}:{})},attested:true}}}); }
}
