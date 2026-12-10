import { salesLineAmounts, salesCommercialSubtotal, salesInclusiveLineAmounts } from "@liass-ohada/shared/sales";
import { SalesCalculationBinding } from "@liass-ohada/shared/sales";
import {
  SalesInvoiceLine,
  SalesDraftInvoiceLine,
  SalesInvoiceQuantitySchema,
  SalesInvoiceTaxRateSchema,
  SalesInvoiceUnitPriceSchema,
  SalesDraftFinancialStateSchema,
} from "@liass-ohada/shared/sales";
import { resolveSalesCurrency } from "./sales-currency";
import { AppError } from "@/lambda/shared/app-error";

interface DecimalValue {
  coefficient: bigint;
  scale: number;
}

const powerOfTen = (exponent: number): bigint => 10n ** BigInt(exponent);

const parseDecimal = (value: string): DecimalValue => {
  const [whole, fraction = ""] = value.split(".");
  return {
    coefficient: BigInt(`${whole}${fraction}`),
    scale: fraction.length,
  };
};

const normalizeDecimal = (value: string): string => {
  const [whole, fraction = ""] = value.split(".");
  const normalizedFraction = fraction.replace(/0+$/, "");
  return normalizedFraction ? `${whole}.${normalizedFraction}` : whole;
};

const formatMinorUnits = (minor: bigint, scale: number): string => {
  if (scale === 0) return minor.toString();
  const digits = minor.toString().padStart(scale + 1, "0");
  const whole = digits.slice(0, -scale);
  const fraction = digits.slice(-scale).replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole;
};

const moneyToMinorUnits = (value: string, scale: number): bigint => {
  const decimal = parseDecimal(value);
  if (decimal.scale > scale) {
    throw new Error("Calculated money exceeds the currency scale");
  }
  return decimal.coefficient * powerOfTen(scale - decimal.scale);
};

export interface CalculateSalesInvoiceLineInput {
  fiscalClassification?: SalesInvoiceLine["fiscalClassification"];
  fiscalClassificationSource?: SalesInvoiceLine["fiscalClassificationSource"];
  catalogItemId?: string;
  createdAt: string;
  description: string;
  id: string;
  position: number;
  quantity: string;
  taxRate: string;
  unit?: string;
  unitPrice: string;
  updatedAt: string;
}

export class SalesInvoiceCalculator {
  static calculateInclusiveLine(currency: string, input: Omit<CalculateSalesInvoiceLineInput, "taxRate"> & {
    sellingUnitPrice: string; taxRate: string;
  }, binding?: SalesCalculationBinding): SalesInvoiceLine {
    const { minorUnits } = resolveSalesCurrency(currency, binding);
    const quantity = normalizeDecimal(SalesInvoiceQuantitySchema.parse(input.quantity));
    const sellingUnitPrice = normalizeDecimal(SalesInvoiceUnitPriceSchema.parse(input.sellingUnitPrice));
    const taxRate = normalizeDecimal(SalesInvoiceTaxRateSchema.parse(input.taxRate));
    const amounts = salesInclusiveLineAmounts(quantity, sellingUnitPrice, taxRate, minorUnits);
    const q = parseDecimal(quantity);
    const netMinor = moneyToMinorUnits(amounts.subtotal, minorUnits);
    const exponent = 6 + q.scale - minorUnits;
    const numerator = exponent >= 0 ? netMinor * powerOfTen(exponent) : netMinor / powerOfTen(-exponent);
    const coefficient = numerator / q.coefficient + ((numerator % q.coefficient) * 2n >= q.coefficient ? 1n : 0n);
    const unitPrice = formatMinorUnits(coefficient, 6);
    if (salesCommercialSubtotal(quantity, unitPrice, minorUnits) !== amounts.subtotal)
      throw new AppError(422, "SALES_INCLUSIVE_PRICE_PRECISION_UNSUPPORTED");
    const { sellingUnitPrice: _sellingUnitPrice, ...attributes } = input;
    return { ...attributes, sellingPrice: { amount: sellingUnitPrice, taxBasis: "INCLUSIVE" },
      quantity, unitPrice, taxRate, ...amounts };
  }
  static calculateCommercialSubtotal(
    currency: string, quantity: string, unitPrice: string,
    binding?: SalesCalculationBinding,
  ): string {
    const { minorUnits } = resolveSalesCurrency(currency, binding);
    return salesCommercialSubtotal(
      SalesInvoiceQuantitySchema.parse(quantity),
      SalesInvoiceUnitPriceSchema.parse(unitPrice), minorUnits,
    );
  }

  static calculateDraftTotals(
    currency: string, lines: readonly SalesDraftInvoiceLine[],
    binding?: SalesCalculationBinding,
  ): { subtotal: string | null; taxTotal: string | null; total: string | null; taxResolution: "RESOLVED" | "PENDING_RULE" | "PENDING_RULE_TTC" } {
    const { minorUnits } = resolveSalesCurrency(currency, binding);
    for (const line of lines) {
      SalesDraftFinancialStateSchema.parse({
        description: line.description, quantity: line.quantity, unitPrice: line.unitPrice,
        currency, subtotal: line.subtotal,
        status: line.taxResolution ?? "RESOLVED",
        ...(line.taxResolution === "PENDING_RULE" || line.taxResolution === "PENDING_RULE_TTC" ? { fiscalClassification: line.fiscalClassification ?? null } : {}),
        taxRate: line.taxRate, taxAmount: line.taxAmount, total: line.total,
      });
    }
    const inclusivePending = lines.some(line => line.taxResolution === "PENDING_RULE_TTC");
    const exclusivePending = lines.some(line => line.taxResolution === "PENDING_RULE");
    if (inclusivePending) return {
      subtotal: null, taxTotal: null, taxResolution: "PENDING_RULE_TTC",
      total: exclusivePending ? null : formatMinorUnits(lines.reduce((sum, line) => {
        if (line.total === null) throw new Error("Known TTC line total required");
        return sum + moneyToMinorUnits(line.total, minorUnits);
      }, 0n), minorUnits),
    };
    const subtotal = lines.reduce((sum, line) => {
      if (line.subtotal === null) throw new Error("Known HT line subtotal required");
      return sum + moneyToMinorUnits(line.subtotal, minorUnits);
    }, 0n);
    if (exclusivePending)
      return { subtotal: formatMinorUnits(subtotal, minorUnits), taxTotal: null, total: null, taxResolution: "PENDING_RULE" };
    const taxTotal = lines.reduce((sum, line) => {
      if (line.taxAmount === null) throw new Error("Resolved draft has missing tax amount");
      return sum + moneyToMinorUnits(line.taxAmount, minorUnits);
    }, 0n);
    return { subtotal: formatMinorUnits(subtotal, minorUnits), taxTotal: formatMinorUnits(taxTotal, minorUnits),
      total: formatMinorUnits(subtotal + taxTotal, minorUnits), taxResolution: "RESOLVED" };
  }
  static calculateLine(
    currency: string,
    input: CalculateSalesInvoiceLineInput,
    binding?: SalesCalculationBinding,
  ): SalesInvoiceLine {
    const { minorUnits } = resolveSalesCurrency(currency, binding);
    const quantity = normalizeDecimal(
      SalesInvoiceQuantitySchema.parse(input.quantity),
    );
    const unitPrice = normalizeDecimal(
      SalesInvoiceUnitPriceSchema.parse(input.unitPrice),
    );
    const taxRate = normalizeDecimal(
      SalesInvoiceTaxRateSchema.parse(input.taxRate),
    );

    return {
      ...input,
      quantity,
      unitPrice,
      taxRate,
      ...salesLineAmounts(quantity, unitPrice, taxRate, minorUnits),
    };
  }

  static calculateTotals(
    currency: string,
    lines: readonly SalesInvoiceLine[],
    binding?: SalesCalculationBinding,
  ): { subtotal: string; taxTotal: string; total: string } {
    const { minorUnits } = resolveSalesCurrency(currency, binding);
    const sums = lines.reduce(
      (result, line) => ({
        subtotal:
          result.subtotal + moneyToMinorUnits(line.subtotal, minorUnits),
        taxTotal:
          result.taxTotal + moneyToMinorUnits(line.taxAmount, minorUnits),
        total: result.total + moneyToMinorUnits(line.total, minorUnits),
      }),
      { subtotal: 0n, taxTotal: 0n, total: 0n },
    );
    return {
      subtotal: formatMinorUnits(sums.subtotal, minorUnits),
      taxTotal: formatMinorUnits(sums.taxTotal, minorUnits),
      total: formatMinorUnits(sums.total, minorUnits),
    };
  }

  static toMinorUnits(
    currency: string,
    value: string,
    binding?: SalesCalculationBinding,
  ): string {
    return moneyToMinorUnits(
      value,
      resolveSalesCurrency(currency, binding).minorUnits,
    ).toString();
  }

  static fromMinorUnits(
    currency: string,
    value: string,
    binding?: SalesCalculationBinding,
  ): string {
    return formatMinorUnits(
      BigInt(value),
      resolveSalesCurrency(currency, binding).minorUnits,
    );
  }
}
