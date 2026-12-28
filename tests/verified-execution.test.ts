import { describe, expect, it } from "vitest";

import {
  createCaseRunner,
  type ActionResult,
  type BrowserAdapter,
  type Observation,
  type Requirement,
  type SemanticTarget,
  planTests,
  type TestCase,
  type Viewport,
} from "@shipcheck/core";

/**
 * A shop with two prices that matter: one item at exactly the ₹999 boundary
 * and one far above it. It implements only what the rules under test touch,
 * and it is deliberately correct, so any wrong answer comes from the agent.
 */
class FixtureShop implements BrowserAdapter {
  readonly kind = "demo-dom";
  protected cart: { name: string; price: number; qty: number }[] = [];
  protected coupon = false;

  protected static readonly ITEMS = [
    { name: "Studio headphones", price: 300_000 },
    { name: "Replacement ear pads", price: 99_900 },
    { name: "Braided cable", price: 49_900 },
  ] as const;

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

  subtotal(): number {
    return this.cart.reduce((sum, line) => sum + line.price * line.qty, 0);
  }

  protected discount(): number {
    if (!this.coupon || this.subtotal() < 99_900) return 0;
    return Math.min(Math.round(this.subtotal() / 10), 25_000);
  }

  protected delivery(): number {
    return this.subtotal() >= 99_900 ? 0 : 9_900;
  }

  async observe(): Promise<Observation> {
    const lines = ["VoltCart"];
    for (const item of FixtureShop.ITEMS) {
      lines.push(item.name, `₹${(item.price / 100).toLocaleString("en-IN")}`, "Add to cart");
    }
    // The listing states its own size, which is what lets "the whole
    // catalogue was seen" be a fact rather than an assumption.
    lines.push(
      `Showing ${String(FixtureShop.ITEMS.length)} ${FixtureShop.ITEMS.length === 1 ? "product" : "products"}`,
    );
    lines.push("Cart");
    for (const line of this.cart) lines.push(`${line.name} × ${String(line.qty)}`);
    lines.push(`Subtotal ₹${(this.subtotal() / 100).toLocaleString("en-IN")}`);
    if (this.discount() > 0) {
      lines.push(
        `Discount -₹${(this.discount() / 100).toLocaleString("en-IN", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })}`,
      );
    }
    lines.push(this.delivery() === 0 ? "Delivery Free" : `Delivery ₹${String(this.delivery() / 100)}`);
    return {
      origin: "http://shop.test/",
      viewport: "desktop" as Viewport,
      roles: [
        // Each card names its product and then offers its own control, the way
        // a rendered shop does, so the nth control can be tied to a product.
        ...FixtureShop.ITEMS.flatMap((item) => [
          { role: "heading", name: item.name },
          { role: "button", name: "Add to cart" },
        ]),
        { role: "button", name: "Apply" },
        { role: "button", name: "Remove" },
      ],
      controls: [
        { role: "textbox", name: "Coupon code", value: "", options: [] },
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
    if (/add to/i.test(target.name)) {
      const item = FixtureShop.ITEMS[target.nth ?? 0];
      if (item !== undefined) this.cart.push({ ...item, qty: 1 });
      return this.ok();
    }
    if (/apply/i.test(target.name)) {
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

const rank = async <T,>(query: string, items: readonly T[], key: (item: T) => string) =>
  items
    .map((item) => ({ item, score: key(item).toLowerCase().includes(query.toLowerCase()) ? 1 : 0.1, tied: false }))
    .sort((a, b) => b.score - a.score);

function requirement(over: Partial<Requirement> & Pick<Requirement, "id" | "text" | "expected">): Requirement {
  return {
    // The whole rule block, as the extractor records it.
    sourceSpans: [{ page: 1, sourceId: "s", text: `${over.text}. ${over.expected}` }],
    feature: "Cart",
    category: "business_rules",
    precondition: "",
    constraints: [],
    assumptions: [],
    support: "supported",
    supportReason: "",
    mandatory: false,
    selected: true,
    ...over,
  };
}

const COUPON = requirement({
  id: "R01",
  text: "Cap the SAVE10 discount at ₹250",
  expected:
    "The coupon SAVE10 takes 10 percent off the cart subtotal when that subtotal is ₹999 or more. The discount is capped at ₹250. On ₹999 the discount is ₹99.90.",
});

const DELIVERY = requirement({
  id: "R02",
  text: "Charge delivery below ₹999",
  expected:
    "Delivery costs ₹99 when the cart subtotal is below ₹999. Delivery is free when the subtotal is ₹999 or more. Exactly ₹999 qualifies for free delivery.",
});

/** The ₹999 boundary case the plan produced for one rule, as a PM would approve it. */
function boundaryCaseFor(requirement: Requirement): TestCase {
  const plan = planTests({
    requirements: [requirement],
    categories: ["business_rules"],
    viewports: ["desktop"],
  });
  const found = plan.cases.find(
    (testCase) => testCase.type === "boundary" && testCase.target?.amountPaise === 99_900,
  );
  if (found === undefined) {
    throw new Error(`no ₹999 boundary case was planned; got ${plan.cases.map((c) => c.title).join(" | ")}`);
  }
  return found;
}

function runnerFor(shop: FixtureShop, requirements: readonly Requirement[]) {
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

describe("the runner checks the case it was handed", () => {
  it("refuses an approved input the rule no longer states", async () => {
    const shop = new FixtureShop();
    const approved = boundaryCaseFor(DELIVERY);
    // The PM edits the rule after approval: ₹999 becomes ₹1,500. A rerun sends
    // the old case back, and it must not be run at a figure nobody approved.
    const edited = requirement({
      id: "R02",
      text: "Charge delivery below ₹1,500",
      expected:
        "Delivery costs ₹99 when the cart subtotal is below ₹1,500. Delivery is free when the subtotal is ₹1,500 or more.",
    });
    const result = await runnerFor(shop, [edited]).attempt(approved);

    expect(result).toMatchObject({ kind: "interaction_failed" });
    expect("reason" in result ? result.reason : "").toContain("₹999");
    expect(shop.subtotal()).toBe(0);
  });

  it("reports the requested and the observed amount when the cart cannot be made", async () => {
    const shop = new FixtureShop();
    const impossible = requirement({
      id: "R03",
      text: "Free delivery from ₹1,000",
      expected: "Delivery is free when the subtotal is ₹1,000 or more, and costs ₹99 below ₹1,000.",
    });
    const testCase = planTests({
      requirements: [impossible],
      categories: ["business_rules"],
      viewports: ["desktop"],
    }).cases.find((entry) => entry.target?.amountPaise === 100_000);
    expect(testCase).toBeDefined();
    if (testCase === undefined) return;

    const result = await runnerFor(shop, [impossible]).attempt(testCase);
    // ₹1,000 cannot be composed from this catalogue, which a bounded search
    // settles before the browser is touched, so the case stops there.
    expect(result.kind).toBe("blocked");
    expect("reason" in result ? result.reason : "").toContain("₹1,000");
    expect("diagnostics" in result ? result.diagnostics?.code : undefined).toBe(
      "CART_TARGET_UNREACHABLE",
    );
  });
});

describe("a case is run on the cart it was approved for", () => {
  it("tests the SAVE10 cap on exactly ₹999, not on whatever is cheapest to reach", async () => {
    const shop = new FixtureShop();
    const runner = runnerFor(shop, [COUPON]);
    const testCase = boundaryCaseFor(COUPON);
    const result = await runner.attempt(testCase);

    expect({ subtotal: shop.subtotal(), result }).toMatchObject({
      subtotal: 99_900,
      result: { kind: "match", expected: "₹99.90 off a subtotal of ₹999" },
    });
  });

  it("tests free delivery on exactly ₹999, not on a cart below the threshold", async () => {
    const shop = new FixtureShop();
    const runner = runnerFor(shop, [DELIVERY]);
    const testCase = boundaryCaseFor(DELIVERY);
    const result = await runner.attempt(testCase);

    expect({ subtotal: shop.subtotal(), result }).toMatchObject({ subtotal: 99_900, result: { kind: "match" } });
  });
});

/**
 * A catalogue with a sort control. `behaviour` decides what the shop does with
 * the choice: sort it after a delay, sort it wrongly, or ignore it.
 */
class SortableShop implements BrowserAdapter {
  readonly kind = "demo-dom";
  private sorted: "no" | "yes" | "wrong" = "no";
  private pending = 0;

  constructor(private readonly behaviour: "delayed" | "wrong" | "ignored") {}

  async open(): Promise<void> {}
  async close(): Promise<void> {}
  async reset(): Promise<void> {
    this.sorted = "no";
    this.pending = 0;
  }
  async measureOverflow(): Promise<{ horizontalOverflowPx: number }> {
    return { horizontalOverflowPx: 0 };
  }
  async captureMasked(): Promise<{ ref: string }> {
    return { ref: "fixture" };
  }

  private order(): readonly { name: string; price: number }[] {
    const items = [
      { name: "Desk speaker", price: 249_900 },
      { name: "Braided cable", price: 49_900 },
      { name: "Carry case", price: 79_900 },
    ];
    if (this.sorted === "yes") return [...items].sort((a, b) => a.price - b.price);
    if (this.sorted === "wrong") return [...items].sort((a, b) => b.price - a.price);
    return items;
  }

  async observe(): Promise<Observation> {
    // The page takes a moment to re-order, as a real one does.
    if (this.pending > 0) {
      this.pending -= 1;
      if (this.pending === 0) this.sorted = this.behaviour === "wrong" ? "wrong" : "yes";
    }
    const lines = ["Shop"];
    for (const item of this.order()) {
      lines.push(item.name, `₹${(item.price / 100).toLocaleString("en-IN")}`);
    }
    return {
      origin: "http://shop.test/",
      viewport: "desktop" as Viewport,
      roles: this.order().map((item) => ({ role: "heading", name: item.name })),
      controls: [
        {
          role: "combobox",
          name: "Arrange by",
          value: this.sorted === "no" ? "relevance" : "asc",
          options: ["Relevance", "Cheapest first", "Dearest first"],
        },
      ],
      visibleText: lines.join("\n"),
      amountsPaise: this.order().map((item) => item.price),
      pageState: "Shop",
      observedAt: new Date().toISOString(),
    };
  }

  async click(): Promise<ActionResult> {
    return { ok: true, observation: await this.observe() };
  }
  async fill(): Promise<ActionResult> {
    return { ok: true, observation: await this.observe() };
  }
  async selectOption(_target: SemanticTarget, value: string): Promise<ActionResult> {
    if (this.behaviour !== "ignored" && /cheap/i.test(value)) this.pending = 2;
    return { ok: true, observation: await this.observe() };
  }
}

const SORT = requirement({
  id: "R04",
  text: "Sort by price, low to high",
  expected: "Choosing the cheapest-first option lists the products by price, cheapest first.",
  category: "functional",
});

function sortCase(): TestCase {
  return {
    id: "TC10",
    requirementIds: ["R04"],
    title: "Sort by price, low to high: the ordinary case",
    type: "positive",
    category: "functional",
    viewport: "desktop",
    preconditions: [],
    allowedSteps: [],
    expectedOutcome: "the products are listed cheapest first",
    selected: true,
    source: "approved",
  };
}

describe("sorting is judged on a list that settled", () => {
  it("passes a correct list that takes a moment to re-order", async () => {
    const result = await runnerFor(new SortableShop("delayed"), [SORT]).attempt(sortCase());
    expect(result).toMatchObject({ kind: "match" });
  });

  it("fails a list that is visibly in the wrong order", async () => {
    const result = await runnerFor(new SortableShop("wrong"), [SORT]).attempt(sortCase());
    expect(result).toMatchObject({ kind: "mismatch" });
    expect("observed" in result ? result.observed : "").toContain("₹2,499");
  });

  it("leaves a choice the shop ignored unchecked, with the reason", async () => {
    const result = await runnerFor(new SortableShop("ignored"), [SORT]).attempt(sortCase());
    expect(result.kind).toBe("interaction_failed");
    expect("reason" in result ? result.reason : "").toContain("changed neither the control nor the page");
  });
});

/**
 * The counts are not the test. Two runs can report one passed case each and
 * mean entirely different things, so the regression test is written against
 * the input that was actually used.
 */
describe("a wrong input fails the test even when the counts look the same", () => {
  it("passes only when the cart really was the approved ₹999", async () => {
    const shop = new FixtureShop();
    const testCase = boundaryCaseFor(DELIVERY);
    const result = await runnerFor(shop, [DELIVERY]).attempt(testCase);

    // Both halves matter: one passed case, on ₹999 and on nothing else.
    expect(result.kind).toBe("match");
    expect(shop.subtotal()).toBe(testCase.target?.amountPaise);
    expect("actions" in result ? (result.actions ?? []).join(" ") : "").toContain(
      "Read the subtotal before any discount: ₹999.",
    );
  });

  it("will not count a pass earned on a cart nobody approved", async () => {
    // The same shop with the ₹999 product gone. The old engine reached for the
    // nearest cart it could build and reported a result; this one does not.
    class WithoutEarPads extends FixtureShop {
      override async observe(): Promise<Observation> {
        const seen = await super.observe();
        return {
          ...seen,
          // The shop lists one product fewer, and says so: its own figure
          // still matches what the page shows, so this is a whole catalogue
          // that simply cannot reach the approved figure.
          visibleText: seen.visibleText
            .split("\n")
            .filter((line) => !/Replacement ear pads|₹999/.test(line))
            .map((line) =>
              /^Showing \d+ products?$/.test(line)
                ? `Showing ${String(FixtureShop.ITEMS.length - 1)} products`
                : line,
            )
            .join("\n"),
          roles: seen.roles.filter((entry) => entry.name !== "Replacement ear pads"),
        };
      }
    }
    const shop = new WithoutEarPads();
    const result = await runnerFor(shop, [DELIVERY]).attempt(boundaryCaseFor(DELIVERY));

    // Without the ₹999 product the approved subtotal is unreachable, and the
    // old engine's nearest-cart shortcut stays gone: nothing is added.
    expect(result.kind).toBe("blocked");
    expect("diagnostics" in result ? result.diagnostics?.code : undefined).toBe(
      "CART_TARGET_UNREACHABLE",
    );
    expect(shop.subtotal()).toBe(0);
  });
});
