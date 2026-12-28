import { describe, expect, it } from "vitest";

import {
  createCaseRunner,
  planTests,
  scoreRun,
  formatPercent,
  type ActionResult,
  type BrowserAdapter,
  type Observation,
  type Outcome,
  type Requirement,
  type SemanticTarget,
  type TestCase,
  type Viewport,
} from "@shipcheck/core";

/**
 * A storefront whose catalogue, wording and order are all arguments. Nothing
 * here is VoltCart: the labels differ, the prices differ, and the coupon rule
 * can be set to the correct behaviour or to a defective one.
 */
interface ShopOptions {
  readonly items: readonly { name: string; price: number; soldOut?: boolean }[];
  readonly addLabel?: string;
  readonly couponLabel?: string;
  readonly applyLabel?: string;
  /** What the shop really does: the cap it applies, in paise. */
  readonly cap?: number;
  readonly percent?: number;
  readonly minimum?: number;
  /** Delivery: the fee below the threshold, and the threshold the shop uses. */
  readonly deliveryFee?: number;
  readonly freeFrom?: number;
}

class Shop implements BrowserAdapter {
  readonly kind = "demo-dom";
  private cart: { name: string; price: number; qty: number }[] = [];
  private coupon = false;

  constructor(private readonly options: ShopOptions) {}

  async open(): Promise<void> {}
  async close(): Promise<void> {}
  async reset(): Promise<void> {
    this.cart = [];
    this.coupon = false;
  }
  async measureOverflow(): Promise<{ horizontalOverflowPx: number }> {
    return { horizontalOverflowPx: 0 };
  }
  async captureMasked(): Promise<{ ref: string }> {
    return { ref: "fixture" };
  }

  private get onSale(): readonly { name: string; price: number; soldOut?: boolean }[] {
    return this.options.items.filter((item) => item.soldOut !== true);
  }

  subtotal(): number {
    return this.cart.reduce((sum, line) => sum + line.price * line.qty, 0);
  }

  private discount(): number {
    const minimum = this.options.minimum ?? 0;
    if (!this.coupon || this.subtotal() < minimum) return 0;
    const percent = this.options.percent ?? 10;
    return Math.min(Math.round((this.subtotal() * percent) / 100), this.options.cap ?? Number.MAX_SAFE_INTEGER);
  }

  private delivery(): number {
    const freeFrom = this.options.freeFrom ?? 0;
    return this.subtotal() >= freeFrom ? 0 : (this.options.deliveryFee ?? 0);
  }

  private money(paise: number): string {
    return `₹${(paise / 100).toLocaleString("en-IN", {
      minimumFractionDigits: paise % 100 === 0 ? 0 : 2,
      maximumFractionDigits: 2,
    })}`;
  }

  async observe(): Promise<Observation> {
    const add = this.options.addLabel ?? "Add to bag";
    const lines = ["Shop"];
    for (const item of this.onSale) lines.push(item.name, this.money(item.price), add);
    // A shop that states how many products it is listing, as most do. It is
    // what makes "this is the whole catalogue" a fact rather than a guess.
    lines.push(
      `Showing ${String(this.onSale.length)} ${this.onSale.length === 1 ? "product" : "products"}`,
    );
    lines.push("Basket");
    for (const line of this.cart) lines.push(`${line.name} × ${String(line.qty)}`);
    lines.push(`Subtotal ${this.money(this.subtotal())}`);
    if (this.discount() > 0) lines.push(`Discount -${this.money(this.discount())}`);
    if (this.options.deliveryFee !== undefined) {
      lines.push(this.delivery() === 0 ? "Delivery Free" : `Delivery ${this.money(this.delivery())}`);
    }
    return {
      origin: "http://shop.test/",
      viewport: "desktop" as Viewport,
      roles: [
        ...this.onSale.flatMap((item) => [
          { role: "heading", name: item.name },
          { role: "button", name: add },
        ]),
        { role: "button", name: this.options.applyLabel ?? "Redeem" },
        { role: "button", name: "Remove" },
      ],
      controls: [
        { role: "textbox", name: this.options.couponLabel ?? "Promo code", value: "", options: [] },
        ...this.cart.map((line) => ({
          role: "spinbutton",
          name: "Quantity",
          value: String(line.qty),
          options: [],
        })),
      ],
      visibleText: lines.join("\n"),
      amountsPaise: [this.subtotal()],
      pageState: "Shop",
      observedAt: new Date().toISOString(),
    };
  }

  private async ok(): Promise<ActionResult> {
    return { ok: true, observation: await this.observe() };
  }

  async click(target: SemanticTarget): Promise<ActionResult> {
    const add = this.options.addLabel ?? "Add to bag";
    if (target.name === add) {
      const item = this.onSale[target.nth ?? 0];
      if (item !== undefined) this.cart.push({ name: item.name, price: item.price, qty: 1 });
      return this.ok();
    }
    if (target.name === (this.options.applyLabel ?? "Redeem")) {
      this.coupon = true;
      return this.ok();
    }
    if (/remove/i.test(target.name)) {
      this.cart.shift();
      return this.ok();
    }
    return { ok: false, refusal: "target_not_found", detail: target.name };
  }

  async fill(target: SemanticTarget, value: string): Promise<ActionResult> {
    if (target.role === "spinbutton") {
      const line = this.cart[0];
      if (line !== undefined) line.qty = Number(value);
    }
    return this.ok();
  }

  async selectOption(): Promise<ActionResult> {
    return this.ok();
  }
}

/**
 * A stand-in for the semantic ranker: shared words, which is enough for
 * "coupon code" to find "Promo code" and for "add to cart" to find "Add to
 * bag". The real ranker is exercised in tests/ranker.test.ts.
 */
const MEANS_THE_SAME: readonly (readonly string[])[] = [
  ["add", "put", "bag", "basket", "cart"],
  ["apply", "redeem", "use"],
  ["coupon", "promo", "voucher", "discount"],
  ["remove", "delete", "clear"],
];

const rank = async <T,>(query: string, items: readonly T[], key: (item: T) => string) => {
  const words = (text: string): string[] => text.toLowerCase().split(/[^a-z0-9₹.]+/u).filter(Boolean);
  const expand = (word: string): string[] => [
    word,
    ...MEANS_THE_SAME.filter((group) => group.includes(word)).flat(),
  ];
  const wanted = new Set(words(query).flatMap(expand));
  return items
    .map((item) => {
      const have = words(key(item));
      const shared = have.filter((word) => wanted.has(word)).length;
      return { item, score: shared === 0 ? 0.05 : Math.min(1, 0.4 + shared * 0.3), tied: false };
    })
    .sort((a, b) => b.score - a.score);
};

function rule(id: string, text: string, expected: string): Requirement {
  return {
    id,
    sourceSpans: [{ page: 1, sourceId: id, text: `${text}. ${expected}` }],
    text,
    feature: "Cart",
    category: "business_rules",
    precondition: "",
    expected,
    constraints: [],
    assumptions: [],
    support: "supported",
    supportReason: "",
    mandatory: false,
    selected: true,
  };
}

function runner(shop: Shop, requirements: readonly Requirement[]) {
  return createCaseRunner({
    adapter: shop,
    rank,
    policy: {
      approvedOrigin: "http://shop.test/",
      allowedActions: ["observe", "add_to_cart", "apply_coupon", "fill_field", "capture_evidence"],
    },
    requirements,
    origin: "http://shop.test/",
  });
}

function caseWithTarget(requirement: Requirement, amountPaise: number): TestCase {
  const plan = planTests({
    requirements: [requirement],
    categories: ["business_rules"],
    viewports: ["desktop"],
  });
  const found = plan.cases.find((entry) => entry.target?.amountPaise === amountPaise);
  if (found === undefined) {
    throw new Error(
      `no case at ${String(amountPaise)}; planned ${plan.cases
        .map((entry) => `${entry.title} [${String(entry.target?.amountPaise ?? "none")}]`)
        .join(" | ")}`,
    );
  }
  return found;
}

const CAP_250 = rule(
  "R01",
  "Cap the SAVE10 discount at ₹250",
  "SAVE10 takes 10 percent off the cart subtotal when that subtotal is ₹3,000 or more, capped at ₹250.",
);

describe("the same rule, a correct shop and a defective one", () => {
  const items = [{ name: "Turntable", price: 300_000 }];

  it("passes on a shop that applies the stated cap", async () => {
    const shop = new Shop({ items, cap: 25_000, minimum: 300_000 });
    const result = await runner(shop, [CAP_250]).attempt(caseWithTarget(CAP_250, 300_000));
    if (result.kind === "interaction_failed" || result.kind === "blocked") throw new Error(result.reason);
    expect(result).toMatchObject({ kind: "match", expected: "₹250 off a subtotal of ₹3,000" });
  });

  it("fails on a shop that gives ₹300, and says both figures", async () => {
    const shop = new Shop({ items, cap: 30_000, minimum: 300_000 });
    const result = await runner(shop, [CAP_250]).attempt(caseWithTarget(CAP_250, 300_000));
    expect(result).toMatchObject({ kind: "mismatch", observed: "₹300 off" });
  });
});

describe("the rule decides the assertion, not the shop", () => {
  const items = [{ name: "Ear pads", price: 99_900 }];
  const ORIGINAL = rule(
    "R07",
    "Charge delivery below ₹1,000",
    "Delivery costs ₹99 when the cart subtotal is below ₹1,000, and is free from ₹1,000.",
  );

  it("catches free delivery at ₹999 under the ₹1,000 rule", async () => {
    const shop = new Shop({ items, deliveryFee: 9_900, freeFrom: 50_000 });
    const result = await runner(shop, [ORIGINAL]).attempt(caseWithTarget(ORIGINAL, 99_900));
    expect(result).toMatchObject({ kind: "mismatch", expected: "₹99 delivery on a subtotal of ₹999 (below ₹1,000)" });
    expect("observed" in result ? result.observed : "").toBe("free delivery");
  });

  it("passes the same cart once the rule itself says ₹999", async () => {
    const updated = rule(
      "R07",
      "Charge delivery below ₹999",
      "Delivery costs ₹99 when the cart subtotal is below ₹999, and is free from ₹999.",
    );
    const shop = new Shop({ items, deliveryFee: 9_900, freeFrom: 99_900 });
    const result = await runner(shop, [updated]).attempt(caseWithTarget(updated, 99_900));
    expect(result).toMatchObject({ kind: "match", expected: "free delivery on a subtotal of ₹999 (below ₹999)" });
  });
});

describe("reaching a total on a catalogue that was never designed for it", () => {
  it("builds a total that needs two different products", async () => {
    const twoItems = rule(
      "R09",
      "Free delivery from ₹1,500",
      "Delivery is free when the subtotal is ₹1,500 or more, and costs ₹99 below ₹1,500.",
    );
    const shop = new Shop({
      items: [
        { name: "Ear pads", price: 99_900 },
        { name: "Cable", price: 50_100 },
        { name: "Turntable", price: 300_000 },
      ],
      deliveryFee: 9_900,
      freeFrom: 150_000,
    });
    const result = await runner(shop, [twoItems]).attempt(caseWithTarget(twoItems, 150_000));
    expect(shop.subtotal()).toBe(150_000);
    expect(result).toMatchObject({ kind: "match" });
  });

  it("leaves an impossible total unchecked and names the nearest the shop can make", async () => {
    const impossible = rule(
      "R10",
      "Free delivery from ₹777",
      "Delivery is free when the subtotal is ₹777 or more, and costs ₹49 below ₹777.",
    );
    const shop = new Shop({ items: [{ name: "Turntable", price: 300_000 }], deliveryFee: 4_900, freeFrom: 77_700 });
    const result = await runner(shop, [impossible]).attempt(caseWithTarget(impossible, 77_700));
    // An unreachable figure is settled before anything is pressed, so the case
    // stops rather than being retried against the same arithmetic.
    expect(result.kind).toBe("blocked");
    expect("diagnostics" in result ? result.diagnostics?.code : undefined).toBe(
      "CART_TARGET_UNREACHABLE",
    );
    expect("reason" in result ? result.reason : "").toContain("the nearest any cart can make is ₹3,000");
    expect(shop.subtotal()).toBe(0);
  });

  it("will not use a product that is sold out", async () => {
    const exact = rule(
      "R11",
      "Free delivery from ₹999",
      "Delivery is free when the subtotal is ₹999 or more, and costs ₹99 below ₹999.",
    );
    const shop = new Shop({
      items: [
        { name: "Ear pads", price: 99_900, soldOut: true },
        { name: "Turntable", price: 300_000 },
      ],
      deliveryFee: 9_900,
      freeFrom: 99_900,
    });
    const result = await runner(shop, [exact]).attempt(caseWithTarget(exact, 99_900));
    // The only product at that price is sold out, so the figure cannot be
    // reached at all and nothing is added to the cart.
    expect(result.kind).toBe("blocked");
    expect("diagnostics" in result ? result.diagnostics?.code : undefined).toBe(
      "CART_TARGET_UNREACHABLE",
    );
    expect(shop.subtotal()).toBe(0);
  });
});

describe("a boundary is a boundary, down to the rupee", () => {
  const items = [
    { name: "Ear pads", price: 99_900 },
    { name: "Ear pads mini", price: 99_800 },
  ];

  it("qualifies at the amount itself when the rule says 'or more'", async () => {
    const inclusive = rule(
      "R12",
      "Free delivery from ₹999",
      "Delivery is free when the subtotal is ₹999 or more, and costs ₹99 below ₹999.",
    );
    const shop = new Shop({ items, deliveryFee: 9_900, freeFrom: 99_900 });
    const result = await runner(shop, [inclusive]).attempt(caseWithTarget(inclusive, 99_900));
    expect(result).toMatchObject({ kind: "match", observed: "free delivery" });
  });

  it("does not qualify one rupee under, and the shop that charges is right", async () => {
    const inclusive = rule(
      "R12",
      "Free delivery from ₹999",
      "Delivery is free when the subtotal is ₹999 or more, and costs ₹99 below ₹999.",
    );
    const shop = new Shop({ items, deliveryFee: 9_900, freeFrom: 99_900 });
    const result = await runner(shop, [inclusive]).attempt(caseWithTarget(inclusive, 99_800));
    expect(result).toMatchObject({ kind: "match", expected: "₹99 delivery on a subtotal of ₹998 (from ₹999)" });
  });

  it("treats 'more than' as excluding the amount itself", async () => {
    const exclusive = rule(
      "R13",
      "Free delivery over ₹999",
      "Delivery is free when the subtotal is more than ₹999, and costs ₹99 otherwise.",
    );
    // The shop gives free delivery at exactly ₹999, which this rule forbids.
    const shop = new Shop({ items, deliveryFee: 9_900, freeFrom: 99_900 });
    const result = await runner(shop, [exclusive]).attempt(caseWithTarget(exclusive, 99_900));
    expect(result).toMatchObject({ kind: "mismatch", expected: "₹99 delivery on a subtotal of ₹999 (over ₹999)" });
  });
});

describe("counts say what was verified, and nothing more", () => {
  const cases: TestCase[] = [
    { ...caseWithTarget(CAP_250, 300_000), id: "TC01" },
    { ...caseWithTarget(CAP_250, 299_900), id: "TC02" },
  ];

  it("reports 0% coverage and N/A for a run where nothing could be verified", () => {
    const outcomes: Outcome[] = cases.map((testCase) => ({
      caseId: testCase.id,
      status: "unchecked",
      expected: testCase.expectedOutcome,
      observed: "",
      durationMs: 10,
      retries: 0,
      confirmed: false,
      explanation: "The catalogue cannot make that subtotal.",
    }));
    const scores = scoreRun([CAP_250], cases, outcomes);

    expect(scores.verificationCoverage).toBe(0);
    expect(formatPercent(scores.verificationCoverage)).toBe("0%");
    expect(scores.verifiedPassRate).toBeNull();
    expect(formatPercent(scores.verifiedPassRate)).toBe("N/A");
    expect(scores.approvedScope).toBe(0);
  });

  it("gives a partial selection no credit for the rest of the document", () => {
    const other = rule("R02", "Reject invalid email addresses", "An invalid email address is refused.");
    const outcomes: Outcome[] = [
      {
        caseId: "TC01",
        status: "passed",
        expected: "e",
        observed: "o",
        durationMs: 10,
        retries: 0,
        confirmed: false,
        explanation: "",
      },
    ];
    const scores = scoreRun([CAP_250, { ...other, selected: false }], [cases[0] as TestCase], outcomes);

    expect(scores.verifiedPassRate).toBe(1);
    // One of the two requirements in the document was never in scope, so the
    // PRD score is a half, not a whole.
    expect(scores.prdFulfilment).toBe(0.5);
    expect(scores.excludedCount).toBe(1);
  });
});
