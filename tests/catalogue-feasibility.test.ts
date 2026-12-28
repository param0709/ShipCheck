import { describe, expect, it } from "vitest";

import {
  assessCartTarget,
  readCatalogue,
  type CatalogueProduct,
  type Observation,
  type ProductCard,
} from "@shipcheck/core";

function observationOf(over: Partial<Observation> = {}): Observation {
  return {
    origin: "http://shop.test/",
    viewport: "desktop",
    roles: [],
    controls: [],
    visibleText: "",
    amountsPaise: [],
    pageState: "Shop",
    observedAt: new Date().toISOString(),
    ...over,
  };
}

function card(over: Partial<ProductCard> & Pick<ProductCard, "name">): ProductCard {
  return { source: "container", ...over };
}

describe("reading what a page is selling", () => {
  it("believes the structure a site publishes about itself, once it is visible", () => {
    const reading = readCatalogue(
      observationOf({
        visibleText: "wireless earbuds\n$24.99\nstudio headphones\n$149.00",
        currencyMarks: ["$"],
        cards: [
          card({ name: "wireless earbuds", priceText: "$24.99", source: "jsonld", controlName: "Add" }),
          card({ name: "studio headphones", priceText: "$149.00", source: "jsonld" }),
        ],
      }),
    );
    expect(reading.provenance).toBe("jsonld");
    expect(reading.confidence).toBeGreaterThan(0.9);
    expect(reading.products.map((product) => product.name)).toEqual([
      "wireless earbuds",
      "studio headphones",
    ]);
    expect(reading.products[0]?.price).toEqual({ amount: 2_499, currency: "USD" });
    // A dollar sign alone names three currencies, and the reading says so.
    expect(reading.currencyAmbiguous).toEqual(["USD", "CAD", "AUD"]);
    expect(reading.notes.join(" ")).toContain("not certain");
  });

  it("leaves out a product the page's data claims but nobody can see", () => {
    const reading = readCatalogue(
      observationOf({
        visibleText: "wireless earbuds\n$24.99",
        cards: [
          card({ name: "wireless earbuds", priceText: "$24.99", source: "jsonld" }),
          card({ name: "phantom speaker", priceText: "$999.00", source: "jsonld" }),
        ],
      }),
    );
    expect(reading.products).toHaveLength(1);
    expect(reading.notes.join(" ")).toContain("could not be found on the page itself");
  });

  it("reads decimal commas and a mark written after the digits", () => {
    const reading = readCatalogue(
      observationOf({
        visibleText: "kopfhörer kabellos\n1.234,56 €\nladekabel\n19,99 €",
        currencyMarks: ["€"],
        cards: [
          card({ name: "kopfhörer kabellos", priceText: "1.234,56 €", originalPriceText: "1.499,00 €" }),
          card({ name: "ladekabel", priceText: "19,99 €" }),
        ],
      }),
    );
    expect(reading.currency).toBe("EUR");
    expect(reading.products[0]?.price).toEqual({ amount: 123_456, currency: "EUR" });
    expect(reading.products[0]?.originalPrice).toEqual({ amount: 149_900, currency: "EUR" });
  });

  it("falls back to the page's own words, and never counts a total as a price", () => {
    const reading = readCatalogue(
      observationOf({
        visibleText: [
          "braided cable",
          "₹999",
          "travel charger",
          "₹1,299",
          "Subtotal ₹2,298",
          "Delivery ₹49",
          "Order total ₹2,347",
        ].join("\n"),
        currencyMarks: ["₹"],
      }),
    );
    expect(reading.provenance).toBe("text");
    expect(reading.products.map((product) => product.price?.amount)).toEqual([99_900, 129_900]);
    expect(reading.products.map((product) => product.name)).not.toContain("Subtotal ₹2,298");
  });

  it("counts a product listed twice once, and keeps what a cart would charge", () => {
    const reading = readCatalogue(
      observationOf({
        visibleText: "travel charger\n₹1,299\ntravel charger\n₹1,099",
        currencyMarks: ["₹"],
        cards: [
          card({ name: "travel charger", priceText: "₹1,299" }),
          card({ name: "travel charger", priceText: "₹1,099" }),
        ],
      }),
    );
    expect(reading.products).toHaveLength(1);
    expect(reading.products[0]?.price?.amount).toBe(109_900);
    expect(reading.products[0]?.originalPrice?.amount).toBe(129_900);
  });

  it("reports no products rather than inventing one when the page shows none", () => {
    const reading = readCatalogue(observationOf({ visibleText: "Loading products…" }));
    expect(reading.products).toEqual([]);
    expect(reading.provenance).toBe("none");
  });
});

/* ----------------------------------------------------------------------- */
/* Feasibility                                                               */
/* ----------------------------------------------------------------------- */

function product(name: string, amount: number, currency: "INR" | "USD" = "INR"): CatalogueProduct {
  return {
    name,
    price: { amount, currency },
    originalPrice: null,
    available: null,
    variants: [],
    controlName: null,
    provenance: "card",
    confidence: 0.7,
    ambiguousCurrency: [],
    priceAmbiguous: false,
  };
}

const VOLTCART = [
  product("Braided Cable", 39_900),
  product("Travel Charger", 49_900),
  product("Desk Lamp", 79_900),
  product("Wireless Mouse", 89_900),
  product("Earbuds", 99_900),
  product("Keyboard", 120_000),
  product("Monitor Stand", 159_900),
  product("Headphones", 249_900),
  product("Chair Mat", 300_000),
  product("Standing Desk", 450_000),
];

describe("whether the cart a case needs can be built", () => {
  it("finds an exact cart from a single product", () => {
    const answer = assessCartTarget(VOLTCART, { amount: 99_900, currency: "INR" });
    expect(answer.status).toBe("feasible");
    expect(answer.lines).toEqual([
      { name: "Earbuds", unitPrice: { amount: 99_900, currency: "INR" }, quantity: 1 },
    ]);
  });

  it("finds an exact cart that needs three different products", () => {
    // ₹1,197 is three cables and nothing else; ₹1,696 needs two kinds.
    const answer = assessCartTarget(VOLTCART, { amount: 39_900 + 49_900 + 79_900, currency: "INR" });
    expect(answer.status).toBe("feasible");
    expect(answer.lines.length).toBeGreaterThanOrEqual(2);
    const total = answer.lines.reduce((sum, line) => sum + line.unitPrice.amount * line.quantity, 0);
    expect(total).toBe(169_700);
  });

  it("proves the two unreachable benchmark figures are unreachable, with the nearest miss", () => {
    for (const target of [50_000, 100_000]) {
      const answer = assessCartTarget(VOLTCART, { amount: target, currency: "INR" });
      expect(answer.status).toBe("infeasible");
      expect(answer.nearest).not.toBeNull();
      expect(answer.nearest?.amount).not.toBe(target);
      expect(answer.explanation).toContain("No combination");
      // It never offers the neighbouring figure as if it would do.
      expect(answer.lines).toEqual([]);
    }
  });

  it("says it does not know when the page gave it nothing to work with", () => {
    expect(assessCartTarget([], { amount: 50_000, currency: "INR" }).status).toBe(
      "insufficient_information",
    );
    const unpriced = [{ ...product("Mystery", 0), price: null }];
    expect(assessCartTarget(unpriced, { amount: 50_000, currency: "INR" }).status).toBe(
      "insufficient_information",
    );
  });

  it("never converts a currency to reach a figure", () => {
    const answer = assessCartTarget([product("Cable", 50_000, "USD")], {
      amount: 50_000,
      currency: "INR",
    });
    expect(answer.status).toBe("insufficient_information");
    expect(answer.explanation).toContain("never converts");
  });

  it("says the search ran out rather than claiming a figure is impossible", () => {
    const many = Array.from({ length: 40 }, (_, index) => product(`Item ${String(index)}`, 1_000 + index));
    const answer = assessCartTarget(
      many,
      { amount: 999_999, currency: "INR" },
      { maxQuantityPerProduct: 10, maxDistinctProducts: 4, maxUnits: 10, maxCombinations: 500 },
    );
    expect(answer.status).toBe("search_exhausted");
    expect(answer.explanation).toContain("not a proof");
  });

  it("leaves a product that is out of stock out of the cart it proposes", () => {
    const stock = [
      { ...product("Sold Out", 50_000), available: false },
      product("In Stock", 25_000),
    ];
    const answer = assessCartTarget(stock, { amount: 50_000, currency: "INR" });
    expect(answer.status).toBe("feasible");
    expect(answer.lines[0]?.name).toBe("In Stock");
    expect(answer.lines[0]?.quantity).toBe(2);
  });
});
