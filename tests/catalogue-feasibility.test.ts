import { describe, expect, it } from "vitest";

import {
  DEFAULT_FEASIBILITY_LIMITS,
  assessCartTarget,
  assessCompleteness,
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

describe("what a feasibility answer is allowed to claim", () => {
  it("does not call a figure impossible when its own quantity bound did the cutting", () => {
    // Eleven ₹100 products reach ₹1,100; ShipCheck's own ceiling is ten.
    const stock = [product("Sticker", 10_000)];
    const target = { amount: 110_000, currency: "INR" } as const;

    const bounded = assessCartTarget(stock, target);
    expect(bounded.status).toBe("search_exhausted");
    expect(bounded.explanation).toContain("a limit of its own");
    expect(bounded.explanation).toContain("not a proof");

    const allowed = assessCartTarget(stock, target, {
      quantityPerProduct: { value: 11, source: "approval" },
      distinctProducts: { value: 4, source: "internal" },
      units: { value: 11, source: "approval" },
      combinations: { value: 200_000, source: "internal" },
    });
    expect(allowed.status).toBe("feasible");
    expect(allowed.lines).toEqual([
      { name: "Sticker", unitPrice: { amount: 10_000, currency: "INR" }, quantity: 11 },
    ]);
  });

  it("does not call a figure impossible when a fifth distinct product would have reached it", () => {
    // These five prices reach ₹3,537 only by taking one of each: no cart of
    // four or fewer of them sums to that figure at any quantity.
    const five = [
      product("A", 15_300),
      product("B", 42_500),
      product("C", 47_300),
      product("D", 121_000),
      product("E", 127_600),
    ];
    const target = { amount: 353_700, currency: "INR" } as const;

    const bounded = assessCartTarget(five, target);
    expect(bounded.status).toBe("search_exhausted");
    expect(bounded.explanation).toContain("4 distinct products");

    const allowed = assessCartTarget(five, target, {
      quantityPerProduct: { value: 10, source: "internal" },
      distinctProducts: { value: 5, source: "approval" },
      units: { value: 10, source: "internal" },
      combinations: { value: 200_000, source: "internal" },
    });
    expect(allowed.status).toBe("feasible");
    expect(allowed.lines).toHaveLength(5);
  });

  it("does prove a figure impossible when the website itself caps the quantity", () => {
    const stock = [product("Ticket", 10_000)];
    const answer = assessCartTarget(stock, { amount: 50_000, currency: "INR" }, {
      quantityPerProduct: { value: 2, source: "site", reason: "the page allows at most two per customer" },
      distinctProducts: { value: 4, source: "internal" },
      units: { value: 10, source: "internal" },
      combinations: { value: 200_000, source: "internal" },
    });
    expect(answer.status).toBe("infeasible");
    expect(answer.explanation).toContain("No combination");
  });

  it("will not prove anything from a catalogue it did not finish reading", () => {
    const answer = assessCartTarget(VOLTCART, { amount: 50_000, currency: "INR" }, DEFAULT_FEASIBILITY_LIMITS, {
      complete: false,
      reason: "the page was still loading when it was read",
    });
    expect(answer.status).toBe("insufficient_information");
    expect(answer.explanation).toContain("still loading");
    expect(answer.explanation).toContain("not known");
  });

  it("will not prove anything while some products on the page show no price", () => {
    const mixed = [product("Priced", 39_900), { ...product("Mystery", 0), price: null }];
    const answer = assessCartTarget(mixed, { amount: 50_000, currency: "INR" });
    expect(answer.status).toBe("insufficient_information");
    expect(answer.explanation).toContain("no price");
  });

  it("still considers a product whose stock the page never stated", () => {
    const unknown = [{ ...product("Unstated", 25_000), available: null }];
    const answer = assessCartTarget(unknown, { amount: 50_000, currency: "INR" });
    expect(answer.status).toBe("feasible");
    expect(answer.lines[0]?.quantity).toBe(2);
  });

  it("says which work limit it stopped at when the budget is exhausted", () => {
    const many = Array.from({ length: 40 }, (_, index) => product(`Item ${String(index)}`, 1_000 + index));
    const answer = assessCartTarget(many, { amount: 999_999, currency: "INR" }, {
      quantityPerProduct: { value: 10, source: "internal" },
      distinctProducts: { value: 4, source: "internal" },
      units: { value: 10, source: "internal" },
      combinations: { value: 500, source: "internal" },
    });
    expect(answer.status).toBe("search_exhausted");
    expect(answer.explanation).toContain("500 combinations examined");
    expect(answer.lines).toEqual([]);
  });

  it("names the nearest reachable subtotal even when it is above the figure", () => {
    // ₹300 each against a ₹500 target: one is ₹300, two is ₹600, and ₹600 is nearer.
    const answer = assessCartTarget([product("Mug", 30_000)], { amount: 50_000, currency: "INR" });
    expect(answer.status).toBe("infeasible");
    expect(answer.nearest).toEqual({ amount: 60_000, currency: "INR" });
    expect(answer.explanation).toContain("₹600");
  });

  it("does not offer a nearest figure as if it were proven best when the search was cut short", () => {
    const answer = assessCartTarget([product("Sticker", 10_000)], { amount: 110_000, currency: "INR" });
    expect(answer.status).toBe("search_exhausted");
    expect(answer.explanation).toContain("The closest it reached was");
    expect(answer.explanation).not.toContain("the nearest any cart can make");
  });

  it("reads only the products priced in the currency the figure is in", () => {
    const mixed = [product("Cable", 25_000, "USD"), product("Charger", 25_000)];
    const answer = assessCartTarget(mixed, { amount: 50_000, currency: "INR" });
    expect(answer.status).toBe("feasible");
    expect(answer.lines).toEqual([
      { name: "Charger", unitPrice: { amount: 25_000, currency: "INR" }, quantity: 2 },
    ]);
  });

  it("accepts the older numeric limits a caller may still pass", () => {
    const answer = assessCartTarget(VOLTCART, { amount: 99_900, currency: "INR" }, {
      maxQuantityPerProduct: 10,
      maxDistinctProducts: 4,
      maxUnits: 10,
      maxCombinations: 200_000,
    });
    expect(answer.status).toBe("feasible");
  });
});

/* ----------------------------------------------------------------------- */

/**
 * Whether the whole catalogue was seen is a question with three answers, and
 * only one of them lets ShipCheck say what a shop cannot do.
 */
describe("how much of the catalogue was seen", () => {
  const twoProducts = [
    card({ name: "Harbour Mug", priceText: "US$12.50" }),
    card({ name: "Linen Apron", priceText: "US$25.00" }),
  ];
  const TEXT = "Harbour Mug\nUS$12.50\nLinen Apron\nUS$25.00";
  const shop = (over: Partial<Observation> = {}): Observation =>
    observationOf({ visibleText: TEXT, cards: twoProducts, ...over });

  it("calls a catalogue complete only where its own figure says everything was read", () => {
    const observation = shop({ visibleText: `${TEXT}\nShowing 2 products` });
    const answer = assessCompleteness(observation, readCatalogue(observation));
    expect(answer.state).toBe("complete");
    expect(answer.reason).toContain("all 2");
  });

  it("accepts a finite inventory a trustworthy source supplies", () => {
    const observation = shop();
    expect(assessCompleteness(observation, readCatalogue(observation), { knownTotal: 2 }).state).toBe(
      "complete",
    );
    // A larger inventory than the page showed is evidence of more, not of less.
    expect(assessCompleteness(observation, readCatalogue(observation), { knownTotal: 9 }).state).toBe(
      "partial",
    );
    // A figure below what was read means neither can be relied on.
    expect(assessCompleteness(observation, readCatalogue(observation), { knownTotal: 1 }).state).toBe(
      "unknown",
    );
  });

  it("knows nothing about a settled page that states no figure at all", () => {
    // An endless list looks exactly like this on its first screen: no "next",
    // no spinner, a price on every card, and no idea what is below the fold.
    const observation = shop();
    const answer = assessCompleteness(observation, readCatalogue(observation));
    expect(answer.state).toBe("unknown");
    expect(answer.reason).toContain("how many products");
  });

  it("knows nothing when the page states two different figures", () => {
    const observation = shop({ visibleText: `${TEXT}\nShowing 2 products\n48 products in all` });
    const answer = assessCompleteness(observation, readCatalogue(observation));
    expect(answer.state).toBe("unknown");
    expect(answer.reason).toContain("more than one figure");
  });

  it("calls a page with a next-page or load-more control partial", () => {
    for (const name of ["Next page", "Load more", "Show all 40 products", "2", "Next ›"]) {
      const observation = shop({ roles: [{ role: name === "2" ? "link" : "button", name }] });
      const answer = assessCompleteness(observation, readCatalogue(observation));
      expect(answer.state, name).toBe("partial");
      expect(answer.reason, name).toContain(name);
    }
  });

  it("calls a page that reports more products than it lists partial", () => {
    const observation = shop({ visibleText: `${TEXT}\nShowing 48 products` });
    const answer = assessCompleteness(observation, readCatalogue(observation));
    expect(answer.state).toBe("partial");
    expect(answer.reason).toContain("48");
  });

  it("calls a filtered catalogue partial, whatever figure it states", () => {
    const filtered = shop({
      visibleText: `${TEXT}\nShowing 2 products`,
      controls: [{ role: "combobox", name: "Category", value: "Kitchen", options: ["All", "Kitchen"] }],
    });
    expect(assessCompleteness(filtered, readCatalogue(filtered)).state).toBe("partial");

    const unfiltered = shop({
      visibleText: `${TEXT}\nShowing 2 products`,
      controls: [{ role: "combobox", name: "Category", value: "All", options: ["All", "Kitchen"] }],
    });
    expect(assessCompleteness(unfiltered, readCatalogue(unfiltered)).state).toBe("complete");

    // A sort order changes the order of a catalogue, not its membership.
    const sorted = shop({
      visibleText: `${TEXT}\nShowing 2 products`,
      controls: [
        { role: "combobox", name: "Sort by", value: "Price: low to high", options: ["Relevance", "Price: low to high"] },
      ],
    });
    expect(assessCompleteness(sorted, readCatalogue(sorted)).state).toBe("complete");
  });

  it("knows nothing about a page that was still arriving or had nothing to read", () => {
    const arriving = shop({ visibleText: `${TEXT}\nShowing 2 products` });
    expect(assessCompleteness(arriving, readCatalogue(arriving), { settled: false }).state).toBe(
      "unknown",
    );
    const bare = observationOf({});
    expect(assessCompleteness(bare, readCatalogue(bare)).state).toBe("unknown");
  });

  it("calls a counted catalogue with unpriced products partial", () => {
    const observation = shop({
      visibleText: `${TEXT}\nCopper Kettle\nShowing 3 products`,
      cards: [...twoProducts, card({ name: "Copper Kettle" })],
    });
    const answer = assessCompleteness(observation, readCatalogue(observation));
    expect(answer.state).toBe("partial");
    expect(answer.reason).toMatch(/showed no price/);
  });
});

describe("what a partial catalogue can and cannot prove", () => {
  const products: readonly CatalogueProduct[] = [
    { name: "Harbour Mug", price: { amount: 1250, currency: "USD" }, provenance: "container", confidence: 0.9, priceAmbiguous: false },
    { name: "Linen Apron", price: { amount: 2500, currency: "USD" }, provenance: "container", confidence: 0.9, priceAmbiguous: false },
  ];

  it("proves a figure impossible only where the catalogue was read whole", () => {
    const whole = assessCartTarget(products, { amount: 8000, currency: "USD" }, DEFAULT_FEASIBILITY_LIMITS, {
      state: "complete",
    });
    expect(whole.status).toBe("infeasible");
    expect(whole.explanation).toContain("No combination of the products on sale");
  });

  it("says a figure is not known where the page itself offers more", () => {
    for (const state of ["partial", "unknown"] as const) {
      const answer = assessCartTarget(products, { amount: 8000, currency: "USD" }, DEFAULT_FEASIBILITY_LIMITS, {
        state,
        reason: "the page offers “Next page”, so it is showing only part of the catalogue",
      });
      expect(answer.status, state).toBe("insufficient_information");
      expect(answer.explanation, state).toContain("not read in full");
      // No claim about the nearest cart the shop can make, only the nearest
      // among the products that were actually read.
      expect(answer.explanation, state).toContain("says nothing about the rest");
      expect(answer.explanation, state).not.toContain("the nearest any cart can make");
    }
  });

  it("still builds a cart that the part it read can reach", () => {
    const answer = assessCartTarget(products, { amount: 3750, currency: "USD" }, DEFAULT_FEASIBILITY_LIMITS, {
      state: "partial",
      reason: "the page offers “Next page”, so it is showing only part of the catalogue",
    });
    expect(answer.status).toBe("feasible");
    expect(answer.lines).toHaveLength(2);
  });
});
