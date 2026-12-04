import { describe, expect, it } from "vitest";
import {
  assertPaise,
  calculateBill,
  formatRupees,
  rupeesToPaise,
  splitTax,
  type GstScheme,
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

describe("calculateBill", () => {
  it("calculates exclusive and inclusive bills with mixed 5% food and 18% beverage rates", () => {
    // Exclusive: 2x ₹200 food (5%) + 1x ₹100 + ₹20 addon beverage (18%)
    const excl = calculateBill({
      lines: [
        {
          lineId: "food-1",
          unitPricePaise: 20000,
          addonPricesPaise: [],
          qty: 2,
          taxRateBp: 500,
        },
        {
          lineId: "bev-1",
          unitPricePaise: 10000,
          addonPricesPaise: [2000],
          qty: 1,
          taxRateBp: 1800,
        },
      ],
      pricesIncludeGst: false,
      gstScheme: "REGULAR",
      roundOff: false,
    });

    expect(excl.documentType).toBe("TAX_INVOICE");
    expect(excl.totals).toEqual({
      grossPaise: 52000,
      discountPaise: 0,
      taxablePaise: 52000,
      cgstPaise: 2080, // 1000 + 1080
      sgstPaise: 2080, // 1000 + 1080
      serviceChargePaise: 0,
      serviceChargeTaxPaise: 0,
      roundOffPaise: 0,
      grandTotalPaise: 56160,
    });
    expect(excl.taxSummary).toEqual([
      { rateBp: 500, taxablePaise: 40000, cgstPaise: 1000, sgstPaise: 1000, taxPaise: 2000 },
      { rateBp: 1800, taxablePaise: 12000, cgstPaise: 1080, sgstPaise: 1080, taxPaise: 2160 },
    ]);

    // Inclusive: ₹210.00 (5%) -> base ₹200 + ₹10 tax; ₹118.00 (18%) -> base ₹100 + ₹18 tax
    const incl = calculateBill({
      lines: [
        { lineId: "food-1", unitPricePaise: 21000, addonPricesPaise: [], qty: 1, taxRateBp: 500 },
        { lineId: "bev-1", unitPricePaise: 11800, addonPricesPaise: [], qty: 1, taxRateBp: 1800 },
      ],
      pricesIncludeGst: true,
      gstScheme: "REGULAR",
      roundOff: false,
    });
    expect(incl.totals.taxablePaise).toBe(30000);
    expect(incl.totals.cgstPaise).toBe(1400);
    expect(incl.totals.sgstPaise).toBe(1400);
    expect(incl.totals.grandTotalPaise).toBe(32800);
  });

  it("applies line and order discounts together and apportions uneven percent order discounts via largest-remainder", () => {
    // 3 equal lines of ₹100.00 (10000 paise) -> sum = 30000 paise.
    // 1% order discount = 300 paise? Let's use 10000 * 3 lines = 30000, orderDiscount 333 bp (3.33%)
    // 30000 * 333 / 10000 = 999 paise; 999 / 3 = 333 each.
    // To force uneven remainder across 3 equal lines: 10001 paise? No, 10000 * 3 = 30000, 1000 bp = 3000.
    // Use lines of 10000, 10000, 10000 with orderDiscount AMOUNT 100 paise -> 34, 33, 33 = 100!
    // Or PERCENT 33 bp on 30000 -> 99 -> 33 each; PERCENT 1000 bp (10%) on 10001, 10001, 10001 -> sum 30003 -> 10% = 3000 paise -> 1000, 1000, 1000!
    // Let's use 10003, 10003, 10004 (sum = 30010), 10% = 3001 paise -> shares must sum to 3001!
    const bill = calculateBill({
      lines: [
        {
          lineId: "l1",
          unitPricePaise: 11003,
          addonPricesPaise: [],
          qty: 1,
          taxRateBp: 500,
          lineDiscount: { type: "AMOUNT", value: 1000 }, // net = 10003
        },
        {
          lineId: "l2",
          unitPricePaise: 10003,
          addonPricesPaise: [],
          qty: 1,
          taxRateBp: 500,
        },
        {
          lineId: "l3",
          unitPricePaise: 10004,
          addonPricesPaise: [],
          qty: 1,
          taxRateBp: 500,
        },
      ],
      orderDiscount: { type: "PERCENT", value: 1000 }, // 10% of 30010 = 3001
      pricesIncludeGst: false,
      gstScheme: "REGULAR",
      roundOff: false,
    });

    const orderShares = bill.lines.map((l) => l.orderDiscountPaise);
    expect(orderShares.reduce((a, b) => a + b, 0)).toBe(3001);
    expect(bill.totals.discountPaise).toBe(4001); // 1000 line + 3001 order
    expect(bill.totals.taxablePaise).toBe(31010 - 4001);
  });

  it("caps discounts larger than the bill and rejects qty 0", () => {
    const capped = calculateBill({
      lines: [
        {
          lineId: "l1",
          unitPricePaise: 10000,
          addonPricesPaise: [],
          qty: 1,
          taxRateBp: 500,
          lineDiscount: { type: "AMOUNT", value: 50000 },
        },
        {
          lineId: "l2",
          unitPricePaise: 10000,
          addonPricesPaise: [],
          qty: 1,
          taxRateBp: 500,
        },
      ],
      orderDiscount: { type: "AMOUNT", value: 99999 },
      pricesIncludeGst: false,
      gstScheme: "REGULAR",
      roundOff: false,
    });

    expect(capped.totals.discountPaise).toBe(20000);
    expect(capped.totals.taxablePaise).toBe(0);
    expect(capped.totals.grandTotalPaise).toBe(0);

    expect(() =>
      calculateBill({
        lines: [
          {
            lineId: "bad",
            unitPricePaise: 10000,
            addonPricesPaise: [],
            qty: 0,
            taxRateBp: 500,
          },
        ],
        pricesIncludeGst: false,
        gstScheme: "REGULAR",
        roundOff: false,
      })
    ).toThrow(RangeError);
  });

  it("handles COMPOSITION and UNREGISTERED schemes as BILL_OF_SUPPLY with 0 tax", () => {
    for (const scheme of ["COMPOSITION", "UNREGISTERED"] as const) {
      const bill = calculateBill({
        lines: [
          { lineId: "l1", unitPricePaise: 20000, addonPricesPaise: [], qty: 1, taxRateBp: 1800 },
        ],
        pricesIncludeGst: true,
        gstScheme: scheme,
        serviceCharge: { rateBp: 1000, taxRateBp: 1800 },
        roundOff: false,
      });

      expect(bill.documentType).toBe("BILL_OF_SUPPLY");
      expect(bill.totals.cgstPaise).toBe(0);
      expect(bill.totals.sgstPaise).toBe(0);
      expect(bill.totals.serviceChargePaise).toBe(2000);
      expect(bill.totals.serviceChargeTaxPaise).toBe(0);
      expect(bill.totals.grandTotalPaise).toBe(22000);
      expect(bill.taxSummary).toEqual([
        { rateBp: 0, taxablePaise: 20000, cgstPaise: 0, sgstPaise: 0, taxPaise: 0 },
      ]);
    }
  });

  it("computes service charge on taxable value and applies nearest-rupee roundOff (up, down, and .50)", () => {
    // 10000 taxable + 5% SC (500 paise) + 18% tax on SC (90 paise) = 10590 -> with 5% item tax (500) = 11090
    const withSc = calculateBill({
      lines: [
        { lineId: "l1", unitPricePaise: 10000, addonPricesPaise: [], qty: 1, taxRateBp: 500 },
      ],
      pricesIncludeGst: false,
      gstScheme: "REGULAR",
      serviceCharge: { rateBp: 500, taxRateBp: 1800 },
      roundOff: false,
    });
    expect(withSc.totals.serviceChargePaise).toBe(500);
    expect(withSc.totals.serviceChargeTaxPaise).toBe(90);
    expect(withSc.totals.grandTotalPaise).toBe(11090);

    // Round down: 10049 -> 10000 (-49)
    const down = calculateBill({
      lines: [{ lineId: "l1", unitPricePaise: 10049, addonPricesPaise: [], qty: 1, taxRateBp: 0 }],
      pricesIncludeGst: false,
      gstScheme: "REGULAR",
      roundOff: true,
    });
    expect(down.totals.roundOffPaise).toBe(-49);
    expect(down.totals.grandTotalPaise).toBe(10000);

    // Round up at .50: 10050 -> 10100 (+50)
    const half = calculateBill({
      lines: [{ lineId: "l1", unitPricePaise: 10050, addonPricesPaise: [], qty: 1, taxRateBp: 0 }],
      pricesIncludeGst: false,
      gstScheme: "REGULAR",
      roundOff: true,
    });
    expect(half.totals.roundOffPaise).toBe(50);
    expect(half.totals.grandTotalPaise).toBe(10100);

    // Round up: 10051 -> 10100 (+49)
    const up = calculateBill({
      lines: [{ lineId: "l1", unitPricePaise: 10051, addonPricesPaise: [], qty: 1, taxRateBp: 0 }],
      pricesIncludeGst: false,
      gstScheme: "REGULAR",
      roundOff: true,
    });
    expect(up.totals.roundOffPaise).toBe(49);
    expect(up.totals.grandTotalPaise).toBe(10100);
  });

  it("satisfies accounting invariants across 1,000 randomized bills", () => {
    // Deterministic LCG PRNG for reproducible property test
    let seed = 133742;
    const nextInt = (maxExclusive: number): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed % maxExclusive;
    };

    const rates = [0, 500, 1200, 1800, 2800];
    const schemes: GstScheme[] = ["REGULAR", "COMPOSITION", "UNREGISTERED"];

    for (let i = 0; i < 1000; i++) {
      const lineCount = 1 + nextInt(6);
      const lines = Array.from({ length: lineCount }, (_, idx) => ({
        lineId: `line-${idx}`,
        unitPricePaise: nextInt(100_000),
        addonPricesPaise: Array.from({ length: nextInt(3) }, () => nextInt(10_000)),
        qty: 1 + nextInt(5),
        taxRateBp: rates[nextInt(rates.length)],
        ...(nextInt(2) === 1
          ? {
              lineDiscount:
                nextInt(2) === 0
                  ? ({ type: "PERCENT", value: nextInt(5000) } as const)
                  : ({ type: "AMOUNT", value: nextInt(20_000) } as const),
            }
          : {}),
      }));

      const bill = calculateBill({
        lines,
        ...(nextInt(2) === 1
          ? {
              orderDiscount:
                nextInt(2) === 0
                  ? ({ type: "PERCENT", value: nextInt(5000) } as const)
                  : ({ type: "AMOUNT", value: nextInt(50_000) } as const),
            }
          : {}),
        pricesIncludeGst: nextInt(2) === 1,
        gstScheme: schemes[nextInt(schemes.length)],
        ...(nextInt(2) === 1
          ? { serviceCharge: { rateBp: nextInt(1500), taxRateBp: 1800 } }
          : {}),
        roundOff: nextInt(2) === 1,
      });

      const t = bill.totals;
      const lineTax = t.cgstPaise + t.sgstPaise;
      expect(t.grandTotalPaise).toBe(
        t.taxablePaise + lineTax + t.serviceChargePaise + t.serviceChargeTaxPaise + t.roundOffPaise
      );

      for (const val of [
        t.grossPaise,
        t.discountPaise,
        t.taxablePaise,
        t.cgstPaise,
        t.sgstPaise,
        t.serviceChargePaise,
        t.serviceChargeTaxPaise,
        t.grandTotalPaise,
      ]) {
        expect(Number.isSafeInteger(val)).toBe(true);
        expect(val).toBeGreaterThanOrEqual(0);
      }
      expect(Number.isSafeInteger(t.roundOffPaise)).toBe(true);
      expect(t.roundOffPaise).toBeGreaterThanOrEqual(-49);
      expect(t.roundOffPaise).toBeLessThanOrEqual(50);
    }
  });
});
