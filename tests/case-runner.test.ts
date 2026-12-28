import { describe, expect, it } from "vitest";

import {
  catalogueItems,
  controlPositions,
  countOccurrences,
  couponRule,
  deriveIntent,
  labelledAmount,
  lineWith,
  newMessage,
  productNames,
  requirementText,
  searchTerm,
  statedFee,
  type Observation,
  type Requirement,
  type TestCase,
} from "@shipcheck/core";

function shop(lines: readonly string[], extras: Partial<Observation> = {}): Observation {
  return {
    origin: "http://shop.test/",
    viewport: "desktop",
    roles: [],
    controls: [],
    visibleText: lines.join("\n"),
    amountsPaise: [],
    pageState: "Shop",
    observedAt: new Date().toISOString(),
    ...extras,
  };
}

function requirement(text: string, overrides: Partial<Requirement> = {}): Requirement {
  return {
    id: "R01",
    sourceSpans: [],
    text,
    feature: "Cart",
    category: "business_rules",
    precondition: "",
    expected: text,
    constraints: [],
    assumptions: [],
    support: "supported",
    supportReason: "",
    mandatory: false,
    selected: true,
    ...overrides,
  };
}

const aCase: TestCase = {
  id: "TC01",
  requirementIds: ["R01"],
  title: "a case",
  type: "positive",
  category: "business_rules",
  viewport: "desktop",
  preconditions: [],
  allowedSteps: [],
  expectedOutcome: "it holds",
  selected: true,
  source: "approved",
};

describe("reading a requirement", () => {
  it("takes the coupon arithmetic from the document and nowhere else", () => {
    const rule = couponRule(
      "The coupon SAVE10 takes 10 percent off the cart subtotal when that subtotal is ₹500 or more. The discount is capped at ₹200.",
    );
    expect(rule).toEqual({ code: "SAVE10", percent: 10, cap: 20_000, threshold: 50_000, operator: "at_least" });
  });

  it("returns nothing when the document states no percentage", () => {
    expect(couponRule("A coupon may be applied at checkout.")).toBeNull();
  });

  it("never mistakes the threshold for the charge", () => {
    const text = "Delivery costs ₹99 when the cart subtotal is below ₹1,000. Delivery is free when the subtotal is ₹1,000 or more.";
    expect(statedFee(text, 100_000)).toBe(9900);
  });

  it("finds the term the document asks to search for", () => {
    expect(searchTerm("a search for “studio” returns the Studio headphones")).toBe("studio");
    expect(searchTerm("searching is possible")).toBeNull();
  });

  it("chooses one intent per requirement, from the wording", () => {
    expect(deriveIntent(requirement("The coupon SAVE10 is capped at ₹200"), aCase)).toBe("coupon_cap");
    expect(
      deriveIntent(requirement("If an applied coupon's condition stops being met the discount is no longer applied"), aCase),
    ).toBe("coupon_drop");
    expect(deriveIntent(requirement("Delivery costs ₹99 below ₹1,000"), aCase)).toBe("delivery_charge");
    expect(deriveIntent(requirement("The delivery pincode is exactly six digits"), aCase)).toBe("field_validation");
    expect(deriveIntent(requirement("A shopper can search the catalogue by product name"), aCase)).toBe(
      "catalogue_search",
    );
    expect(deriveIntent(requirement("Choosing a category shows only products in that category"), aCase)).toBe(
      "filter_category",
    );
    expect(deriveIntent(requirement("Adding a product already in the cart increases that line's quantity"), aCase)).toBe(
      "duplicate_line",
    );
    expect(deriveIntent(requirement("Choosing “Price: low to high” orders the visible products"), aCase)).toBe(
      "sort_results",
    );
    expect(deriveIntent(requirement("The page looks nice"), aCase)).toBeNull();
  });

  it("joins the wording a rule depends on", () => {
    expect(requirementText(requirement("Cap it", { constraints: ["₹500 or more"] }))).toContain("₹500 or more");
  });
});

describe("reading a page", () => {
  const lines = [
    "VoltCart",
    "Cart: 0 lines · ₹0",
    "Search products",
    "Category",
    "All",
    "Audio",
    "Accessories",
    "Reset shop",
    "Studio headphones",
    "Audio",
    "₹3,000",
    "Add to cart",
    "Replacement ear pads",
    "Accessories",
    "₹999",
    "Add to cart",
    "Subtotal",
    "₹999",
    "Discount",
    "-₹99.90",
    "Delivery pincode",
    "Delivery",
    "₹0",
  ];
  const observation = shop(lines, {
    controls: [
      { role: "searchbox", name: "Search products", value: "", options: [] },
      { role: "combobox", name: "Category", value: "All", options: ["All", "Audio", "Accessories"] },
      { role: "textbox", name: "Delivery pincode", value: "", options: [] },
    ],
    roles: [
      { role: "button", name: "Reset shop" },
      { role: "img", name: "Studio headphones" },
      { role: "button", name: "Add to cart" },
      { role: "img", name: "Replacement ear pads" },
      { role: "button", name: "Add to cart" },
    ],
  });

  it("tells a product from the shop's own furniture", () => {
    const names = productNames(observation);
    expect(names).toContain("Studio headphones");
    expect(names).toContain("Replacement ear pads");
    // A field, its label and the options it offers are not products.
    for (const furniture of ["Search products", "Category", "All", "Audio", "Accessories", "Delivery pincode"]) {
      expect(names).not.toContain(furniture);
    }
  });

  it("pairs each product with its own price, and counts no ledger line as one", () => {
    // A subtotal and a delivery charge look exactly like prices and are not
    // products; they are excluded by their labels, not by their shape.
    expect(catalogueItems(observation)).toEqual([
      { name: "Studio headphones", price: 300_000 },
      { name: "Replacement ear pads", price: 99_900 },
    ]);
  });

  it("knows which copy of a repeated control belongs to which product", () => {
    const positions = controlPositions(observation, "Add to cart");
    expect(positions.get("Studio headphones")).toBe(0);
    expect(positions.get("Replacement ear pads")).toBe(1);
  });

  it("reads the figure on a labelled row, not the first row that mentions the word", () => {
    expect(labelledAmount(observation.visibleText, /sub ?total/i)).toBe(99_900);
    expect(labelledAmount(observation.visibleText, /discount/i)).toBe(-9990);
    // "Delivery pincode" mentions delivery and carries no figure.
    expect(lineWith(observation.visibleText, /delivery/i)).toBe("Delivery ₹0");
    expect(labelledAmount(observation.visibleText, /delivery/i)).toBe(0);
  });

  it("counts how often a product is named", () => {
    expect(countOccurrences(observation.visibleText, "Studio headphones")).toBe(1);
  });

  it("notices only a message that complains, and only a new one", () => {
    const before = "Email address\nPlace order";
    expect(newMessage(before, "Email address\nEnter a valid email address.\nPlace order")).toBe(
      "Enter a valid email address.",
    );
    expect(newMessage(before, "Email address\nOrder placed.\nPlace order")).toBeNull();
    expect(newMessage(before, before)).toBeNull();
  });
});
