/** Display a translated standard unit while leaving the persisted snapshot untouched. */
export function salesUnitLabel(
  unit: string | null | undefined,
  translate: (key: string) => string,
  emptyLabel = '—',
): string {
  if (!unit) return emptyLabel;
  const normalized = unit.toUpperCase();
  const code = normalized === 'UNITE' ? 'UNIT' : normalized;
  const key = `SALES.ITEMS.UNITS.${code}`;
  const translated = translate(key);
  return translated === key ? unit : translated;
}
