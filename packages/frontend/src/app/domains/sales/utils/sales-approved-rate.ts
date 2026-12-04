import { OrganizationRulesViewSchema } from '@liass-ohada/shared/shared';
import type { z } from 'zod';

/** Presentation mapping only. Platform owns approval and Sales issuance revalidates it. */
export function salesApprovedRate(view: z.infer<typeof OrganizationRulesViewSchema> | undefined, group: string): string | undefined {
  if (view?.status !== 'APPROVED') return undefined;
  const candidates = view.rules.filter(rule => rule.group === group);
  return candidates.length === 1 ? candidates[0].ratePercent : undefined;
}
