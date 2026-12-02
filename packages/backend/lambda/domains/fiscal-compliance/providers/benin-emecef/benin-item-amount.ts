/** Provider quantity precision and whole-XOF half-up line amount. */
export function beninItemAmount(price: number, quantity: number): bigint {
  if (!Number.isSafeInteger(price) || price < 0 || !Number.isFinite(quantity) || quantity <= 0)
    throw new Error("BENIN_ITEM_AMOUNT_INVALID");
  const fixed = quantity.toFixed(3);
  if (Number(fixed) !== quantity) throw new Error("BENIN_ITEM_QUANTITY_UNREPRESENTABLE");
  const quantityMilli = BigInt(fixed.replace(".", ""));
  return (BigInt(price) * quantityMilli + 500n) / 1000n;
}
