import { describe, expect, it } from "vitest";

import {
  addMoney,
  cappedPercentDiscount,
  majorUnit,
  meetsThreshold,
  percentOf,
  formatMoney,
  formatPaise,
  parseMoney,
  parseRupees,
  type CurrencyCode,
} from "@shipcheck/core";

interface Row {
  readonly input: string;
  readonly hint?: CurrencyCode;
  readonly amount: number | null;
  readonly currency?: CurrencyCode;
  readonly ambiguous?: readonly CurrencyCode[];
}

const ROWS: readonly Row[] = [
  // Rupees, exactly as before.
  { input: "₹999", amount: 99_900, currency: "INR" },
  { input: "₹1,23,456.78", amount: 12_345_678, currency: "INR" },
  { input: "Rs. 1,299", amount: 129_900, currency: "INR" },
  { input: "INR 49", amount: 4_900, currency: "INR" },
  // Dollars, and the ambiguity a dollar sign really carries.
  { input: "$24.99", amount: 2_499, currency: "USD", ambiguous: ["USD", "CAD", "AUD"] },
  { input: "$24.99", hint: "CAD", amount: 2_499, currency: "CAD", ambiguous: ["USD", "CAD", "AUD"] },
  { input: "US$1,250", amount: 125_000, currency: "USD", ambiguous: [] },
  { input: "CA$19.00", amount: 1_900, currency: "CAD", ambiguous: [] },
  { input: "A$19", amount: 1_900, currency: "AUD", ambiguous: [] },
  { input: "1,250.00 USD", amount: 125_000, currency: "USD", ambiguous: [] },
  // Euros: decimal comma, mark after the digits, non-breaking space.
  { input: "1.234,56 €", amount: 123_456, currency: "EUR" },
  { input: "€1.234,56", amount: 123_456, currency: "EUR" },
  { input: "€19,99", amount: 1_999, currency: "EUR" },
  { input: "19,99\u00a0€", amount: 1_999, currency: "EUR" },
  { input: "EUR 1.000", amount: 100_000, currency: "EUR" },
  // Pounds, dirhams and yen.
  { input: "£12.50", amount: 1_250, currency: "GBP" },
  { input: "AED 1,499.00", amount: 149_900, currency: "AED" },
  { input: "¥1,980", amount: 1_980, currency: "JPY" },
  { input: "JPY 1980", amount: 1_980, currency: "JPY" },
  // Not money at all.
  { input: "1,234", amount: null },
  { input: "Braided Cable", amount: null },
  { input: "", amount: null },
];

describe("reading an amount in the currency the page wrote it in", () => {
  for (const row of ROWS) {
    it(`reads ${row.input === "" ? "an empty string" : row.input}${row.hint === undefined ? "" : ` with a ${row.hint} hint`}`, () => {
      const parsed = parseMoney(row.input, row.hint);
      if (row.amount === null) {
        expect(parsed).toBeNull();
        return;
      }
      expect(parsed).not.toBeNull();
      expect(parsed?.money.amount).toBe(row.amount);
      expect(parsed?.money.currency).toBe(row.currency);
      if (row.ambiguous !== undefined) {
        expect(parsed?.ambiguous).toEqual(row.ambiguous);
      }
    });
  }

  it("keeps the rupee helpers exactly as the benchmark relies on them", () => {
    expect(parseRupees("₹999")).toBe(99_900);
    expect(parseRupees("₹1,23,456.78")).toBe(12_345_678);
    expect(formatPaise(99_900)).toBe("₹999");
    expect(formatPaise(12_345_678)).toBe("₹1,23,456.78");
  });

  it("writes each amount back the way its own market writes it", () => {
    expect(formatMoney({ amount: 99_900, currency: "INR" })).toBe("₹999");
    expect(formatMoney({ amount: 2_499, currency: "USD" })).toBe("$24.99");
    expect(formatMoney({ amount: 123_456, currency: "EUR" })).toBe("1.234,56 €");
    expect(formatMoney({ amount: 1_980, currency: "JPY" })).toBe("¥1,980");
    expect(formatMoney({ amount: 1_250, currency: "GBP" })).toBe("£12.50");
  });

  it("never adds two currencies together", () => {
    expect(addMoney([
      { amount: 100, currency: "USD" },
      { amount: 100, currency: "USD" },
    ])).toEqual({ amount: 200, currency: "USD" });
    expect(addMoney([
      { amount: 100, currency: "USD" },
      { amount: 100, currency: "EUR" },
    ])).toBeNull();
  });
});

/**
 * The rupee arithmetic the VoltCart benchmark rests on, asserted exactly as it
 * was before ShipCheck read any currency but rupees. Nothing here is new
 * behaviour: it is the coverage that must not drift while the engine grows.
 */
describe("the rupee arithmetic the benchmark depends on", () => {
  const SAVE10 = { percent: 10, cap: 20_000, threshold: 50_000, operator: "at_least" } as const;

  it("parses rupees into integer paise", () => {
    expect(parseRupees("₹3,000")).toBe(300_000);
    expect(parseRupees("₹1,200")).toBe(120_000);
    expect(parseRupees("Rs. 499.50")).toBe(49_950);
    expect(parseRupees("free")).toBeNull();
  });

  it("formats paise back with the rupee sign", () => {
    expect(formatPaise(300_000)).toBe("₹3,000");
    expect(formatPaise(49_950)).toBe("₹499.50");
  });

  it("keeps 'or more' distinct from 'above'", () => {
    expect(meetsThreshold(50_000, 50_000, "at_least")).toBe(true);
    expect(meetsThreshold(50_000, 50_000, "greater_than")).toBe(false);
    expect(meetsThreshold(49_900, 50_000, "at_least")).toBe(false);
    expect(meetsThreshold(50_100, 50_000, "greater_than")).toBe(true);
  });

  it("applies SAVE10 with its ₹200 ceiling", () => {
    expect(cappedPercentDiscount(100_000, SAVE10)).toBe(10_000); // ₹100 off ₹1,000
    expect(cappedPercentDiscount(200_000, SAVE10)).toBe(20_000); // ₹200 off ₹2,000
    expect(cappedPercentDiscount(300_000, SAVE10)).toBe(20_000); // still ₹200 off ₹3,000
    expect(cappedPercentDiscount(49_900, SAVE10)).toBe(0); // below the ₹500 threshold
  });

  it("rounds half up on paise", () => {
    expect(percentOf(12_345, 10)).toBe(1235);
    expect(percentOf(99_900, 10)).toBe(9_990);
    expect(percentOf(5, 10)).toBe(1); // 0.5 rounds up, never down
  });
});

/**
 * The same arithmetic in another currency's minor units. The rules are about
 * integers, so a cap, a threshold and a percentage behave identically whatever
 * the mark in front of them — and ShipCheck still never converts.
 */
describe("the same arithmetic away from rupees", () => {
  it("applies a cap and a threshold in cents exactly as it does in paise", () => {
    const save10 = { percent: 10, cap: 2_000, threshold: 5_000, operator: "at_least" } as const;
    expect(cappedPercentDiscount(10_000, save10)).toBe(1_000); // $10.00 off $100.00
    expect(cappedPercentDiscount(30_000, save10)).toBe(2_000); // the $20.00 ceiling holds
    expect(cappedPercentDiscount(4_999, save10)).toBe(0); // a cent below the threshold
  });

  it("keeps inclusivity in any currency", () => {
    expect(meetsThreshold(2_500, 2_500, "at_least")).toBe(true);
    expect(meetsThreshold(2_500, 2_500, "greater_than")).toBe(false);
    expect(meetsThreshold(2_499, 2_500, "at_least")).toBe(false);
  });

  it("writes one whole unit of each currency in its own minor units", () => {
    expect(majorUnit("INR")).toBe(100);
    expect(majorUnit("USD")).toBe(100);
    expect(majorUnit("JPY")).toBe(1);
  });
});
