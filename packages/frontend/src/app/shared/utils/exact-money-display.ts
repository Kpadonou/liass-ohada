const CANONICAL_MONEY = /^(?:0|[1-9]\d*)(?:\.(\d+))?$/;

/** Presentation only: groups the integer string and preserves the authoritative fraction verbatim. */
export function formatExactMoney(value: string, currency: string, locale = 'fr'): string {
  const match = CANONICAL_MONEY.exec(value);
  if (!match) return `${value} ${currency}`;

  const [integer, fraction] = value.split('.');
  const formatter = new Intl.NumberFormat(locale || 'fr', {
    maximumFractionDigits: 0,
    useGrouping: true,
  });
  const groupingPattern = formatter.formatToParts(1234567890123n);
  const localeGroupSeparator = groupingPattern.find((part) => part.type === 'group')?.value ?? ',';
  // NARROW NO-BREAK SPACE is technically correct in French but nearly invisible in the UI font.
  const groupSeparator = localeGroupSeparator === '\u202f' ? '\u00a0' : localeGroupSeparator;
  const formattedPattern = formatter.formatToParts(BigInt(`1${'0'.repeat(Math.max(integer.length, 13) - 1)}`));
  const groupSizes = formattedPattern
    .filter((part) => part.type === 'integer')
    .map((part) => Array.from(part.value).length);
  const primaryGroupSize = groupSizes.at(-1) ?? 3;
  const secondaryGroupSize = groupSizes.length > 1 ? groupSizes.at(-2)! : primaryGroupSize;
  const digits = Array.from(integer, (digit) => formatter.format(BigInt(digit)));
  let grouped = digits.join('');
  if (digits.length > primaryGroupSize) {
    const groups: string[] = [];
    let end = digits.length;
    let groupSize = primaryGroupSize;
    while (end > 0) {
      const start = Math.max(0, end - groupSize);
      groups.unshift(digits.slice(start, end).join(''));
      end = start;
      groupSize = secondaryGroupSize;
    }
    grouped = groups.join(groupSeparator);
  }
  const decimalSeparator =
    new Intl.NumberFormat(locale || 'fr').formatToParts(1.1).find((part) => part.type === 'decimal')
      ?.value ?? '.';

  return `${grouped}${fraction === undefined ? '' : `${decimalSeparator}${fraction}`} ${currency}`;
}
