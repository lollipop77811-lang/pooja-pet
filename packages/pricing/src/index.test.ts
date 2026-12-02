import { describe, expect, it } from "vitest";
import {
  assertPaise,
  formatRupees,
  rupeesToPaise,
  splitTax,
} from "./index.js";

describe("assertPaise", () => {
  it("accepts zero and positive safe integers", () => {
    expect(assertPaise(0)).toBe(0);
    expect(assertPaise(1)).toBe(1);
    expect(assertPaise(10_000_000)).toBe(10_000_000);
    expect(assertPaise(Number.MAX_SAFE_INTEGER)).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("throws on non-integers, negatives, NaN, Infinity, and unsafe integers", () => {
    for (const invalid of [
      -1,
      -100,
      0.1,
      1.5,
      NaN,
      Infinity,
      -Infinity,
      Number.MAX_SAFE_INTEGER + 1,
    ]) {
      expect(() => assertPaise(invalid)).toThrow(RangeError);
    }
    // Verify runtime guard against non-number inputs
    expect(() => assertPaise("100" as unknown as number)).toThrow(RangeError);
  });
});

describe("splitTax", () => {
  const rates = [0, 500, 1200, 1800, 2800] as const;

  const tableCases: Array<{
    name: string;
    amountPaise: number;
    rateBp: number;
    inclusive: boolean;
    expected: {
      basePaise: number;
      taxPaise: number;
      cgstPaise: number;
      sgstPaise: number;
      totalPaise: number;
    };
  }> = [
    // Zero amounts
    {
      name: "0 paise exclusive 18%",
      amountPaise: 0,
      rateBp: 1800,
      inclusive: false,
      expected: {
        basePaise: 0,
        taxPaise: 0,
        cgstPaise: 0,
        sgstPaise: 0,
        totalPaise: 0,
      },
    },
    {
      name: "0 paise inclusive 5%",
      amountPaise: 0,
      rateBp: 500,
      inclusive: true,
      expected: {
        basePaise: 0,
        taxPaise: 0,
        cgstPaise: 0,
        sgstPaise: 0,
        totalPaise: 0,
      },
    },
    // 0% rate
    {
      name: "₹100.00 at 0% exclusive",
      amountPaise: 10000,
      rateBp: 0,
      inclusive: false,
      expected: {
        basePaise: 10000,
        taxPaise: 0,
        cgstPaise: 0,
        sgstPaise: 0,
        totalPaise: 10000,
      },
    },
    {
      name: "₹100.00 at 0% inclusive",
      amountPaise: 10000,
      rateBp: 0,
      inclusive: true,
      expected: {
        basePaise: 10000,
        taxPaise: 0,
        cgstPaise: 0,
        sgstPaise: 0,
        totalPaise: 10000,
      },
    },
    // 5% (500 bp)
    {
      name: "₹100.00 at 5% exclusive",
      amountPaise: 10000,
      rateBp: 500,
      inclusive: false,
      expected: {
        basePaise: 10000,
        taxPaise: 500,
        cgstPaise: 250,
        sgstPaise: 250,
        totalPaise: 10500,
      },
    },
    {
      name: "₹105.00 at 5% inclusive",
      amountPaise: 10500,
      rateBp: 500,
      inclusive: true,
      expected: {
        basePaise: 10000,
        taxPaise: 500,
        cgstPaise: 250,
        sgstPaise: 250,
        totalPaise: 10500,
      },
    },
    // 12% (1200 bp)
    {
      name: "₹100.00 at 12% exclusive",
      amountPaise: 10000,
      rateBp: 1200,
      inclusive: false,
      expected: {
        basePaise: 10000,
        taxPaise: 1200,
        cgstPaise: 600,
        sgstPaise: 600,
        totalPaise: 11200,
      },
    },
    {
      name: "₹112.00 at 12% inclusive",
      amountPaise: 11200,
      rateBp: 1200,
      inclusive: true,
      expected: {
        basePaise: 10000,
        taxPaise: 1200,
        cgstPaise: 600,
        sgstPaise: 600,
        totalPaise: 11200,
      },
    },
    // 18% (1800 bp)
    {
      name: "₹100.00 at 18% exclusive",
      amountPaise: 10000,
      rateBp: 1800,
      inclusive: false,
      expected: {
        basePaise: 10000,
        taxPaise: 1800,
        cgstPaise: 900,
        sgstPaise: 900,
        totalPaise: 11800,
      },
    },
    {
      name: "₹118.00 at 18% inclusive",
      amountPaise: 11800,
      rateBp: 1800,
      inclusive: true,
      expected: {
        basePaise: 10000,
        taxPaise: 1800,
        cgstPaise: 900,
        sgstPaise: 900,
        totalPaise: 11800,
      },
    },
    // 28% (2800 bp)
    {
      name: "₹100.00 at 28% exclusive",
      amountPaise: 10000,
      rateBp: 2800,
      inclusive: false,
      expected: {
        basePaise: 10000,
        taxPaise: 2800,
        cgstPaise: 1400,
        sgstPaise: 1400,
        totalPaise: 12800,
      },
    },
    {
      name: "₹128.00 at 28% inclusive",
      amountPaise: 12800,
      rateBp: 2800,
      inclusive: true,
      expected: {
        basePaise: 10000,
        taxPaise: 2800,
        cgstPaise: 1400,
        sgstPaise: 1400,
        totalPaise: 12800,
      },
    },
    // Odd-paise amounts and half-up rounding
    {
      name: "odd paise 101 at 5% exclusive (5.05 -> 5, CGST=2, SGST=3)",
      amountPaise: 101,
      rateBp: 500,
      inclusive: false,
      expected: {
        basePaise: 101,
        taxPaise: 5,
        cgstPaise: 2,
        sgstPaise: 3,
        totalPaise: 106,
      },
    },
    {
      name: "odd paise 110 at 5% exclusive (5.50 -> rounds half-up to 6)",
      amountPaise: 110,
      rateBp: 500,
      inclusive: false,
      expected: {
        basePaise: 110,
        taxPaise: 6,
        cgstPaise: 3,
        sgstPaise: 3,
        totalPaise: 116,
      },
    },
    {
      name: "odd paise 333 at 18% inclusive",
      amountPaise: 333,
      rateBp: 1800,
      inclusive: true,
      expected: {
        basePaise: 282,
        taxPaise: 51,
        cgstPaise: 25,
        sgstPaise: 26,
        totalPaise: 333,
      },
    },
    // ₹1,00,000 (10,000,000 paise)
    {
      name: "₹1,00,000.00 at 18% exclusive",
      amountPaise: 10_000_000,
      rateBp: 1800,
      inclusive: false,
      expected: {
        basePaise: 10_000_000,
        taxPaise: 1_800_000,
        cgstPaise: 900_000,
        sgstPaise: 900_000,
        totalPaise: 11_800_000,
      },
    },
    {
      name: "₹1,00,000.00 at 5% inclusive",
      amountPaise: 10_000_000,
      rateBp: 500,
      inclusive: true,
      expected: {
        basePaise: 9_523_810,
        taxPaise: 476_190,
        cgstPaise: 238_095,
        sgstPaise: 238_095,
        totalPaise: 10_000_000,
      },
    },
  ];

  it.each(tableCases)("$name", ({ amountPaise, rateBp, inclusive, expected }) => {
    expect(splitTax({ amountPaise, rateBp, inclusive })).toEqual(expected);
  });

  it("maintains exact invariants across 0..5000 paise for all GST rates", () => {
    for (const rateBp of rates) {
      for (let amount = 0; amount <= 5000; amount++) {
        const excl = splitTax({ amountPaise: amount, rateBp, inclusive: false });
        expect(excl.basePaise).toBe(amount);
        expect(excl.basePaise + excl.taxPaise).toBe(excl.totalPaise);
        expect(excl.cgstPaise + excl.sgstPaise).toBe(excl.taxPaise);

        const incl = splitTax({ amountPaise: amount, rateBp, inclusive: true });
        expect(incl.totalPaise).toBe(amount);
        expect(incl.basePaise + incl.taxPaise).toBe(amount);
        expect(incl.cgstPaise + incl.sgstPaise).toBe(incl.taxPaise);
      }
    }
  });

  it("throws on non-integer or negative inputs", () => {
    expect(() =>
      splitTax({ amountPaise: 100.5, rateBp: 500, inclusive: false })
    ).toThrow(RangeError);
    expect(() =>
      splitTax({ amountPaise: -10, rateBp: 500, inclusive: true })
    ).toThrow(RangeError);
    expect(() =>
      splitTax({ amountPaise: 100, rateBp: 5.5, inclusive: false })
    ).toThrow(RangeError);
    expect(() =>
      splitTax({ amountPaise: 100, rateBp: -500, inclusive: false })
    ).toThrow(RangeError);
  });
});

describe("formatRupees", () => {
  it("formats paise with Indian digit grouping", () => {
    expect(formatRupees(0)).toBe("₹0.00");
    expect(formatRupees(5)).toBe("₹0.05");
    expect(formatRupees(123450)).toBe("₹1,234.50");
    expect(formatRupees(12345600)).toBe("₹1,23,456.00");
    expect(formatRupees(10_000_000)).toBe("₹1,00,000.00");
    expect(formatRupees(1_000_000_000)).toBe("₹1,00,00,000.00");
  });

  it("throws on invalid paise values", () => {
    expect(() => formatRupees(-1)).toThrow(RangeError);
    expect(() => formatRupees(12.34)).toThrow(RangeError);
  });
});

describe("rupeesToPaise", () => {
  it("parses valid decimal strings without floating-point error", () => {
    expect(rupeesToPaise("0")).toBe(0);
    expect(rupeesToPaise("0.00")).toBe(0);
    expect(rupeesToPaise("0.1")).toBe(10);
    expect(rupeesToPaise("199.5")).toBe(19950);
    expect(rupeesToPaise("199.50")).toBe(19950);
    expect(rupeesToPaise("100000")).toBe(10_000_000);
    expect(rupeesToPaise("  42.05  ")).toBe(4205);
  });

  it("rejects >2 decimals, negatives, commas, and non-numbers", () => {
    for (const invalid of ["1.005", "abc", "-5", "1,000", "", ".5", "5.", "+10"]) {
      expect(() => rupeesToPaise(invalid)).toThrow(RangeError);
    }
  });
});
