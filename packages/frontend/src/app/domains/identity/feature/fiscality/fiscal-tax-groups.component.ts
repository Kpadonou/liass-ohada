import { Component, inject } from '@angular/core';
import { TranslocoModule } from '@ngneat/transloco';
import { injectQuery } from '@tanstack/angular-query-experimental';
import { FiscalComplianceReferenceApi } from '../../../../core/fiscality/fiscal-compliance-reference.api';
import { LiassButtonComponent } from '../../../../shared/ui/button/button.component';
import { LiassCardComponent } from '../../../../shared/ui/card/card.component';
import { LiassSkeletonComponent } from '../../../../shared/ui/skeleton/skeleton.component';

@Component({
  selector: 'liass-fiscal-tax-groups',
  imports: [TranslocoModule, LiassButtonComponent, LiassCardComponent, LiassSkeletonComponent],
  templateUrl: './fiscal-tax-groups.component.html',
})
export class FiscalTaxGroupsComponent {
  private readonly api = inject(FiscalComplianceReferenceApi);
  readonly query = injectQuery(() => ({
    queryKey: ['fiscal-compliance', 'references', 'BJ', 'tax-groups'],
    queryFn: () => this.api.beninTaxReference(),
    retry: false,
    staleTime: 5 * 60 * 1000,
  }));

}
