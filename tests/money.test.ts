import { describe, expect, it } from "vitest";
import {
  cappedPercentDiscount,
  formatPaise,
  meetsThreshold,
  parseRupees,
  percentOf,
} from "@shipcheck/core";

const SAVE10 = { percent: 10, cap: 20_000, threshold: 50_000, operator: "at_least" } as const;

describe("money", () => {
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
  });
});
