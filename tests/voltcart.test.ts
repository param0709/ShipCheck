import { describe, expect, it } from "vitest";
import {
  CATEGORIES,
  EMPTY_STATE,
  PRODUCTS,
  deliveryCharge,
  discount,
  formatPaise,
  isValidEmail,
  isValidPincode,
  reduce,
  subtotal,
  total,
  visibleProducts,
  type ShopAction,
  type ShopState,
} from "@shipcheck/voltcart";
import { VOLTCART_GOLD } from "./qa/voltcart-gold.js";

function run(actions: readonly ShopAction[], from: ShopState = EMPTY_STATE): ShopState {
  return actions.reduce(reduce, from);
}

describe("VoltCart catalogue", () => {
  it("has ten synthetic products in two categories", () => {
    expect(PRODUCTS).toHaveLength(10);
    expect(CATEGORIES).toEqual(["Audio", "Accessories"]);
    expect(new Set(PRODUCTS.map((p) => p.id)).size).toBe(10);
  });

  it("prices the two products the plan names", () => {
    expect(PRODUCTS.find((p) => p.name === "Studio headphones")?.price).toBe(300_000);
    expect(PRODUCTS.find((p) => p.name === "Wireless earbuds")?.price).toBe(120_000);
    expect(formatPaise(300_000)).toBe("₹3,000");
  });
});

describe("ordinary shopping paths work", () => {
  it("searches, opens a product, adds it and reaches a confirmed order", () => {
    const state = run([
      { type: "search", query: "Studio" },
      { type: "add", productId: "vc-01" },
      { type: "placeOrder" },
    ]);
    expect(subtotal(state)).toBe(300_000);
    expect(state.order?.total).toBe(total(state));
  });

  it("applies SAVE10 above the threshold and refuses it below", () => {
    const applied = run([
      { type: "add", productId: "vc-02" },
      { type: "applyCoupon", code: "save10" },
    ]);
    expect(applied.coupon).toBe("SAVE10");

    const refused = run([
      { type: "add", productId: "vc-10" },
      { type: "applyCoupon", code: "SAVE10" },
    ]);
    expect(refused.coupon).toBeNull();
    expect(discount(refused)).toBe(0);
  });

  it("resets to a clean shop", () => {
    const dirty = run([{ type: "add", productId: "vc-01" }, { type: "applyCoupon", code: "SAVE10" }]);
    expect(reduce(dirty, { type: "reset" })).toEqual(EMPTY_STATE);
  });

  it("never lets an out-of-stock product into the cart", () => {
    expect(run([{ type: "add", productId: "vc-05" }]).lines).toHaveLength(0);
  });
});

describe("the seeded differences are observable from the UI alone", () => {
  it("R01 · search is case sensitive", () => {
    expect(visibleProducts({ ...EMPTY_STATE, query: "Studio" })).toHaveLength(1);
    expect(visibleProducts({ ...EMPTY_STATE, query: "studio" })).toHaveLength(0);
  });

  it("R02 · a quantity below one is accepted", () => {
    const state = run([
      { type: "add", productId: "vc-01" },
      { type: "setQuantity", productId: "vc-01", quantity: 0 },
    ]);
    expect(state.lines[0]?.quantity).toBe(0);
  });

  it("R03 · the ₹200 cap is not applied", () => {
    const state = run([{ type: "add", productId: "vc-01" }, { type: "applyCoupon", code: "SAVE10" }]);
    expect(subtotal(state)).toBe(300_000);
    expect(discount(state)).toBe(30_000); // the PRD says ₹200
  });

  it("R04 · an address with no dot in the domain is accepted", () => {
    expect(isValidEmail("someone@example.com")).toBe(true);
    expect(isValidEmail("a@b")).toBe(true); // the PRD says this is rejected
    expect(isValidEmail("no-at-sign")).toBe(false);
  });

  it("R05 · price sorting compares text, not numbers", () => {
    const sorted = visibleProducts({ ...EMPTY_STATE, sort: "price-low-high" });
    const prices = sorted.map((product) => product.price);
    const ascending = [...prices].sort((a, b) => a - b);
    expect(prices).not.toEqual(ascending);
  });

  it("R06 · the category filter leaks one accessory into Audio", () => {
    const audio = visibleProducts({ ...EMPTY_STATE, category: "Audio" });
    expect(audio.some((product) => product.category === "Accessories")).toBe(true);
  });

  it("R07 · delivery is free from ₹999 rather than ₹1,000", () => {
    const at999 = { ...EMPTY_STATE, lines: [{ productId: "x", name: "x", unitPrice: 99_900, quantity: 1 }] };
    expect(deliveryCharge(at999)).toBe(0); // the PRD says ₹99
    const at500 = { ...EMPTY_STATE, lines: [{ productId: "x", name: "x", unitPrice: 50_000, quantity: 1 }] };
    expect(deliveryCharge(at500)).toBe(9_900);
  });

  it("R08 · adding the same product twice makes a second line", () => {
    const state = run([{ type: "add", productId: "vc-01" }, { type: "add", productId: "vc-01" }]);
    expect(state.lines).toHaveLength(2);
  });

  it("R09 · a coupon survives the subtotal falling below the threshold", () => {
    const state = run([
      { type: "add", productId: "vc-01" },
      { type: "applyCoupon", code: "SAVE10" },
      { type: "remove", productId: "vc-01" },
      { type: "add", productId: "vc-10" },
    ]);
    expect(state.coupon).toBe("SAVE10");
    expect(subtotal(state)).toBeLessThan(50_000);
    expect(discount(state)).toBeGreaterThan(0); // the PRD says the coupon is dropped
  });

  it("R10 · a five-digit pincode is accepted", () => {
    expect(isValidPincode("560001")).toBe(true);
    expect(isValidPincode("56001")).toBe(true); // the PRD says six digits
    expect(isValidPincode("5600")).toBe(false);
  });
});

describe("the gold list stays out of the product", () => {
  it("names exactly ten independent defects, one per requirement", () => {
    expect(VOLTCART_GOLD).toHaveLength(10);
    const requirements = VOLTCART_GOLD.map((defect) => defect.requirement);
    expect(new Set(requirements).size).toBe(10);
  });
});
