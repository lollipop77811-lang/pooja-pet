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
