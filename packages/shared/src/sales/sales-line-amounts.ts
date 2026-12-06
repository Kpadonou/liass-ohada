/** Pure decimal-string arithmetic. Currency scale is supplied by the caller's policy. */
export function salesLineAmounts(
  quantity: string,
  unitPrice: string,
  taxRate: string,
  scale: number,
) {
  const decimal = (value: string) => {
    const [whole, fraction = ''] = value.split('.');
    return { n: BigInt(whole + fraction), scale: fraction.length };
  };
  const round = (n: bigint, from: number, to: number) => {
    if (from <= to) return n * 10n ** BigInt(to - from);
    const divisor = 10n ** BigInt(from - to);
    return n / divisor + ((n % divisor) * 2n >= divisor ? 1n : 0n);
  };
  const format = (n: bigint) => {
    if (!scale) return n.toString();
    const digits = n.toString().padStart(scale + 1, '0');
    const fraction = digits.slice(-scale).replace(/0+$/, '');
    return digits.slice(0, -scale) + (fraction ? '.' + fraction : '');
  };
  const q = decimal(quantity),
    p = decimal(unitPrice),
    r = decimal(taxRate);
  const subtotal = round(q.n * p.n, q.scale + p.scale, scale);
  const tax = round(subtotal * r.n, r.scale + 2, 0);
  return { subtotal: format(subtotal), taxAmount: format(tax), total: format(subtotal + tax) };
}

/** Exact commercial subtotal without making any assertion about tax treatment. */
export function salesCommercialSubtotal(quantity: string, unitPrice: string, scale: number): string {
  const decimal = (value: string) => {
    const [whole, fraction = ''] = value.split('.');
    return { n: BigInt(whole + fraction), scale: fraction.length };
  };
  const q = decimal(quantity), p = decimal(unitPrice);
  const product = q.n * p.n;
  const from = q.scale + p.scale;
  const minor = from <= scale ? product * 10n ** BigInt(scale - from) : (() => {
    const divisor = 10n ** BigInt(from - scale);
    return product / divisor + ((product % divisor) * 2n >= divisor ? 1n : 0n);
  })();
  if (!scale) return minor.toString();
  const digits = minor.toString().padStart(scale + 1, '0');
  const fraction = digits.slice(-scale).replace(/0+$/, '');
  return digits.slice(0, -scale) + (fraction ? '.' + fraction : '');
}
