import { describe, expect, it } from 'vitest';

import { salesUnitLabel } from './sales-unit-label';

const translate = (key: string) =>
  ({ 'SALES.ITEMS.UNITS.UNIT': 'Unité', 'SALES.ITEMS.UNITS.BOX': 'Boîte' } as Record<string, string>)[key] ?? key;

describe('salesUnitLabel', () => {
  it.each(['UNIT', 'unit', 'UNITE', 'unite'])('translates the standard unit alias %s', (unit) => {
    expect(salesUnitLabel(unit, translate)).toBe('Unité');
  });

  it('translates lowercase standard codes and preserves unknown historical labels', () => {
    expect(salesUnitLabel('box', translate)).toBe('Boîte');
    expect(salesUnitLabel('Unite libre', translate)).toBe('Unite libre');
    expect(salesUnitLabel(null, translate)).toBe('—');
  });
});
