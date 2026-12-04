/**
 * Rounding rule (GST & Indian Rupee paise):
 * - All monetary amounts are non-negative safe integer paise (100 paise = ₹1).
 * - All tax rates are non-negative safe integer basis points (500 = 5.00%).
 * - Division uses integer round-half-up (remainder * 2 >= denominator rounds up)
 *   via BigInt arithmetic, never floating point.
 * - For inclusive prices: basePaise = roundHalfUp(amount * 10000 / (10000 + rateBp)),
 *   taxPaise = amount - basePaise, totalPaise = amount.
 * - For exclusive prices: taxPaise = roundHalfUp(amount * rateBp / 10000),
 *   basePaise = amount, totalPaise = amount + taxPaise.
 * - CGST/SGST split: cgstPaise = floor(taxPaise / 2), sgstPaise = taxPaise - cgstPaise
 *   (any odd 1 paisa goes to SGST so cgstPaise + sgstPaise === taxPaise).
 * - NOTE: A chartered accountant must review and approve these rounding rules before launch.
 */

export interface SplitTaxInput {
  amountPaise: number;
  rateBp: number;
  inclusive: boolean;
}

export interface SplitTaxResult {
  basePaise: number;
  taxPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  totalPaise: number;
}

const DECIMAL_RUPEES_REGEX = /^\d+(?:\.\d{1,2})?$/;

export function assertPaise(n: number): number {
  if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 0) {
    throw new RangeError(
      `Expected a non-negative safe integer paise amount, received: ${String(n)}`
    );
  }
  return n;
}

function assertBasisPoints(rateBp: number): number {
  if (typeof rateBp !== "number" || !Number.isSafeInteger(rateBp) || rateBp < 0) {
    throw new RangeError(
      `Expected a non-negative safe integer basis points rate, received: ${String(rateBp)}`
    );
  }
  return rateBp;
}

function roundHalfUpDiv(numerator: bigint, denominator: bigint): number {
  const quotient = numerator / denominator;
  const remainder = numerator % denominator;
  const rounded = remainder * 2n >= denominator ? quotient + 1n : quotient;
  const result = Number(rounded);
  if (!Number.isSafeInteger(result)) {
    throw new RangeError("Calculated paise amount exceeds MAX_SAFE_INTEGER");
  }
  return result;
}

export function splitTax({
  amountPaise,
  rateBp,
  inclusive,
}: SplitTaxInput): SplitTaxResult {
  const amount = assertPaise(amountPaise);
  const rate = assertBasisPoints(rateBp);

  let basePaise: number;
  let taxPaise: number;
  let totalPaise: number;

  if (inclusive) {
    basePaise = roundHalfUpDiv(
      BigInt(amount) * 10000n,
      BigInt(10000 + rate)
    );
    taxPaise = amount - basePaise;
    totalPaise = amount;
  } else {
    taxPaise = roundHalfUpDiv(BigInt(amount) * BigInt(rate), 10000n);
    basePaise = amount;
    totalPaise = amount + taxPaise;
  }

  assertPaise(totalPaise);

  const cgstPaise = Number(BigInt(taxPaise) / 2n);
  const sgstPaise = taxPaise - cgstPaise;

  return {
    basePaise,
    taxPaise,
    cgstPaise,
    sgstPaise,
    totalPaise,
  };
}

export function formatRupees(paise: number): string {
  const safePaise = BigInt(assertPaise(paise));
  const whole = safePaise / 100n;
  const fraction = safePaise % 100n;

  const wholeStr = whole.toString();
  const fracStr = fraction.toString().padStart(2, "0");

  if (wholeStr.length <= 3) {
    return `₹${wholeStr}.${fracStr}`;
  }

  const last3 = wholeStr.slice(-3);
  const prefix = wholeStr.slice(0, -3);
  const pairs: string[] = [];

  for (let i = prefix.length; i > 0; i -= 2) {
    const start = Math.max(0, i - 2);
    pairs.unshift(prefix.slice(start, i));
  }

  return `₹${pairs.join(",")},${last3}.${fracStr}`;
}

export function rupeesToPaise(text: string): number {
  if (typeof text !== "string") {
    throw new TypeError("Rupee amount must be a decimal string");
  }

  const trimmed = text.trim();
  if (!DECIMAL_RUPEES_REGEX.test(trimmed)) {
    throw new RangeError(
      `Invalid rupee amount "${text}". Expected a non-negative decimal string with up to 2 decimal places.`
    );
  }

  const [wholePart, fracPart = ""] = trimmed.split(".");
  const paddedFrac = fracPart.padEnd(2, "0");
  const paiseBig = BigInt(wholePart) * 100n + BigInt(paddedFrac);
  const paise = Number(paiseBig);

  return assertPaise(paise);
}

export type DiscountType = "PERCENT" | "AMOUNT";
export type GstScheme = "REGULAR" | "COMPOSITION" | "UNREGISTERED";
export type BillDocumentType = "TAX_INVOICE" | "BILL_OF_SUPPLY";

export interface BillDiscountInput {
  type: DiscountType;
  value: number;
}

export interface BillServiceChargeInput {
  rateBp: number;
  taxRateBp: number;
}

export interface CalculateBillLineInput {
  lineId: string;
  unitPricePaise: number;
  addonPricesPaise: number[];
  qty: number;
  taxRateBp: number;
  lineDiscount?: BillDiscountInput;
}

export interface CalculateBillInput {
  lines: CalculateBillLineInput[];
  orderDiscount?: BillDiscountInput;
  pricesIncludeGst: boolean;
  gstScheme: GstScheme;
  serviceCharge?: BillServiceChargeInput;
  roundOff: boolean;
}

export interface CalculateBillLineOutput {
  lineId: string;
  grossPaise: number;
  lineDiscountPaise: number;
  orderDiscountPaise: number;
  totalDiscountPaise: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  taxPaise: number;
  totalPaise: number;
  taxRateBp: number;
}

export interface BillTaxSummaryEntry {
  rateBp: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  taxPaise: number;
}

export interface CalculateBillTotals {
  grossPaise: number;
  discountPaise: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  serviceChargePaise: number;
  serviceChargeTaxPaise: number;
  roundOffPaise: number;
  grandTotalPaise: number;
}

export interface CalculateBillOutput {
  lines: CalculateBillLineOutput[];
  taxSummary: BillTaxSummaryEntry[];
  totals: CalculateBillTotals;
  documentType: BillDocumentType;
}

function assertPositiveQty(qty: number): number {
  if (typeof qty !== "number" || !Number.isSafeInteger(qty) || qty < 1) {
    throw new RangeError(
      `Expected a positive integer qty >= 1, received: ${String(qty)}`
    );
  }
  return qty;
}

function computeDiscountPaise(
  basePaise: number,
  discount: BillDiscountInput | undefined
): number {
  if (!discount || basePaise === 0) {
    return 0;
  }
  if (discount.type === "PERCENT") {
    const bp = assertBasisPoints(discount.value);
    const computed = roundHalfUpDiv(BigInt(basePaise) * BigInt(bp), 10000n);
    return Math.min(basePaise, computed);
  }
  const fixed = assertPaise(discount.value);
  return Math.min(basePaise, fixed);
}

function apportionLargestRemainder(
  totalToDistribute: number,
  weights: number[]
): number[] {
  const shares = weights.map(() => 0);
  if (totalToDistribute === 0 || weights.length === 0) {
    return shares;
  }

  const totalWeight = weights.reduce((acc, w) => acc + BigInt(w), 0n);
  if (totalWeight === 0n) {
    return shares;
  }

  const totalBig = BigInt(totalToDistribute);
  const remainders: Array<{ index: number; rem: bigint }> = [];
  let allocated = 0n;

  for (let i = 0; i < weights.length; i++) {
    const numerator = totalBig * BigInt(weights[i]);
    const quotient = numerator / totalWeight;
    const rem = numerator % totalWeight;
    shares[i] = Number(quotient);
    allocated += quotient;
    remainders.push({ index: i, rem });
  }

  let leftover = Number(totalBig - allocated);
  if (leftover > 0) {
    remainders.sort((a, b) => {
      if (a.rem !== b.rem) {
        return a.rem > b.rem ? -1 : 1;
      }
      return a.index - b.index;
    });
    for (let k = 0; k < leftover; k++) {
      shares[remainders[k].index] += 1;
    }
  }

  return shares;
}

export function calculateBill(input: CalculateBillInput): CalculateBillOutput {
  const isRegularScheme = input.gstScheme === "REGULAR";
  const documentType: BillDocumentType = isRegularScheme
    ? "TAX_INVOICE"
    : "BILL_OF_SUPPLY";

  // 1 & 2. Line gross and line-level discount
  const preOrderLines = input.lines.map((line) => {
    const qty = assertPositiveQty(line.qty);
    const unit = assertPaise(line.unitPricePaise);
    let addonsSum = 0;
    for (const addonPrice of line.addonPricesPaise) {
      addonsSum += assertPaise(addonPrice);
    }
    const unitWithAddons = assertPaise(unit + addonsSum);
    const grossBig = BigInt(unitWithAddons) * BigInt(qty);
    const grossPaise = assertPaise(Number(grossBig));
    const lineDiscountPaise = computeDiscountPaise(grossPaise, line.lineDiscount);
    const netAfterLineDiscount = grossPaise - lineDiscountPaise;
    const effectiveRateBp = isRegularScheme
      ? assertBasisPoints(line.taxRateBp)
      : (assertBasisPoints(line.taxRateBp), 0);

    return {
      lineId: line.lineId,
      grossPaise,
      lineDiscountPaise,
      netAfterLineDiscount,
      effectiveRateBp,
    };
  });

  // 3. Order discount apportioned via largest-remainder method
  const sumLineNets = preOrderLines.reduce(
    (sum, l) => sum + l.netAfterLineDiscount,
    0
  );
  const totalOrderDiscountPaise = computeDiscountPaise(
    sumLineNets,
    input.orderDiscount
  );
  const orderDiscountShares = apportionLargestRemainder(
    totalOrderDiscountPaise,
    preOrderLines.map((l) => l.netAfterLineDiscount)
  );

  // 4. Per-line tax via splitTax and grouped tax summary
  const summaryByRate = new Map<number, BillTaxSummaryEntry>();
  let totalGrossPaise = 0;
  let totalDiscountPaise = 0;
  let totalTaxablePaise = 0;
  let totalCgstPaise = 0;
  let totalSgstPaise = 0;

  const linesOutput: CalculateBillLineOutput[] = preOrderLines.map((line, i) => {
    const orderDiscountPaise = orderDiscountShares[i];
    const netAfterDiscounts = line.netAfterLineDiscount - orderDiscountPaise;
    const totalLineDiscount = line.lineDiscountPaise + orderDiscountPaise;

    const tax = splitTax({
      amountPaise: netAfterDiscounts,
      rateBp: line.effectiveRateBp,
      inclusive: input.pricesIncludeGst,
    });

    totalGrossPaise += line.grossPaise;
    totalDiscountPaise += totalLineDiscount;
    totalTaxablePaise += tax.basePaise;
    totalCgstPaise += tax.cgstPaise;
    totalSgstPaise += tax.sgstPaise;

    const existingSummary = summaryByRate.get(line.effectiveRateBp);
    if (existingSummary) {
      existingSummary.taxablePaise += tax.basePaise;
      existingSummary.cgstPaise += tax.cgstPaise;
      existingSummary.sgstPaise += tax.sgstPaise;
      existingSummary.taxPaise += tax.taxPaise;
    } else {
      summaryByRate.set(line.effectiveRateBp, {
        rateBp: line.effectiveRateBp,
        taxablePaise: tax.basePaise,
        cgstPaise: tax.cgstPaise,
        sgstPaise: tax.sgstPaise,
        taxPaise: tax.taxPaise,
      });
    }

    return {
      lineId: line.lineId,
      grossPaise: line.grossPaise,
      lineDiscountPaise: line.lineDiscountPaise,
      orderDiscountPaise,
      totalDiscountPaise: totalLineDiscount,
      taxablePaise: tax.basePaise,
      cgstPaise: tax.cgstPaise,
      sgstPaise: tax.sgstPaise,
      taxPaise: tax.taxPaise,
      totalPaise: tax.totalPaise,
      taxRateBp: line.effectiveRateBp,
    };
  });

  const taxSummary = Array.from(summaryByRate.values()).sort(
    (a, b) => a.rateBp - b.rateBp
  );

  // 5. Service charge on total taxable value
  let serviceChargePaise = 0;
  let serviceChargeTaxPaise = 0;
  if (input.serviceCharge) {
    const scRateBp = assertBasisPoints(input.serviceCharge.rateBp);
    const scTaxRateBp = isRegularScheme
      ? assertBasisPoints(input.serviceCharge.taxRateBp)
      : (assertBasisPoints(input.serviceCharge.taxRateBp), 0);

    serviceChargePaise = roundHalfUpDiv(
      BigInt(totalTaxablePaise) * BigInt(scRateBp),
      10000n
    );
    const scTax = splitTax({
      amountPaise: serviceChargePaise,
      rateBp: scTaxRateBp,
      inclusive: false,
    });
    serviceChargeTaxPaise = scTax.taxPaise;
  }

  // 6. Grand total & optional nearest-rupee round-off (50 paise rounds up)
  const preRoundGrandTotal =
    totalTaxablePaise +
    totalCgstPaise +
    totalSgstPaise +
    serviceChargePaise +
    serviceChargeTaxPaise;

  let roundOffPaise = 0;
  let grandTotalPaise = preRoundGrandTotal;
  if (input.roundOff) {
    const remainder = preRoundGrandTotal % 100;
    grandTotalPaise =
      remainder >= 50
        ? preRoundGrandTotal + (100 - remainder)
        : preRoundGrandTotal - remainder;
    roundOffPaise = grandTotalPaise - preRoundGrandTotal;
  }

  return {
    lines: linesOutput,
    taxSummary,
    totals: {
      grossPaise: assertPaise(totalGrossPaise),
      discountPaise: assertPaise(totalDiscountPaise),
      taxablePaise: assertPaise(totalTaxablePaise),
      cgstPaise: assertPaise(totalCgstPaise),
      sgstPaise: assertPaise(totalSgstPaise),
      serviceChargePaise: assertPaise(serviceChargePaise),
      serviceChargeTaxPaise: assertPaise(serviceChargeTaxPaise),
      roundOffPaise,
      grandTotalPaise: assertPaise(grandTotalPaise),
    },
    documentType,
  };
}
