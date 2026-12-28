import { describe, expect, it } from "vitest";

import {
  buildReport,
  codeForError,
  codeForRefusal,
  Coordinator,
  createCaseRunner,
  pageDiagnosticsFrom,
  redact,
  sanitiseUrl,
  type ActionResult,
  type ApprovedRunEnvelope,
  type AttemptResult,
  type BrowserAdapter,
  type CaseRunner,
  type Clock,
  type Observation,
  type Requirement,
  type SemanticTarget,
  type TestCase,
  type Viewport,
} from "@shipcheck/core";

/* ----------------------------------------------------------------------- */
/* Synthetic fixtures                                                       */
/* ----------------------------------------------------------------------- */

interface ShopShape {
  readonly items?: readonly { readonly name: string; readonly price: number }[];
  readonly buttons?: readonly string[];
  readonly textboxes?: readonly string[];
  /** What a screenshot request does: return one, refuse, throw, or never answer. */
  readonly capture?: "ok" | "refuse" | "throw" | "hang" | "secret";
}

class SyntheticShop implements BrowserAdapter {
  readonly kind = "demo-dom";
  opened = 0;
  captures = 0;
  /** Every adapter call in order, so capture timing can be checked. */
  readonly log: string[] = [];
  readonly #shape: ShopShape;
  #ref = "data:image/jpeg;base64,AAAA";
  #capture: ShopShape["capture"];

  constructor(shape: ShopShape = {}) {
    this.#shape = shape;
    this.#capture = shape.capture;
  }

  /** Each capture is distinct, so a borrowed screenshot would be visible. */
  setEvidence(ref: string): void {
    this.#ref = ref;
  }

  /** What the next capture should do, so one run can change behaviour. */
  setCapture(mode: ShopShape["capture"]): void {
    this.#capture = mode;
  }

  async open(): Promise<void> {
    this.opened += 1;
    this.log.push("open");
  }
  async close(): Promise<void> {}
  async reset(): Promise<void> {
    this.log.push("reset");
  }
  async measureOverflow(): Promise<{ horizontalOverflowPx: number }> {
    return { horizontalOverflowPx: 0 };
  }

  async captureMasked(): Promise<{ ref: string } | { unavailableReason: string }> {
    this.captures += 1;
    this.log.push("capture");
    switch (this.#capture) {
      case "refuse":
        return { unavailableReason: "Screenshot unavailable: the page was blank" };
      case "throw":
        throw new Error("The browser is not open");
      case "hang":
        return new Promise(() => {
          /* never settles, as a wedged page would not */
        });
      case "secret":
        return {
          unavailableReason:
            "Screenshot unavailable at http://shop.test/checkout?cap=9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d4c&token=supersecretvalue",
        };
      default:
        return { ref: this.#ref };
    }
  }

  async observe(): Promise<Observation> {
    const items = this.#shape.items ?? [];
    const lines = ["Shop"];
    for (const item of items) {
      lines.push(item.name, `₹${(item.price / 100).toLocaleString("en-IN")}`);
    }
    // The shop states its own catalogue size, as a real listing does.
    lines.push(`Showing ${String(items.length)} ${items.length === 1 ? "product" : "products"}`);
    lines.push("Subtotal ₹0");
    return {
      origin: "http://shop.test/",
      viewport: "desktop" as Viewport,
      roles: [
        ...items.map((item) => ({ role: "heading", name: item.name })),
        ...(this.#shape.buttons ?? []).map((name) => ({ role: "button", name })),
      ],
      controls: (this.#shape.textboxes ?? []).map((name) => ({
        role: "textbox",
        name,
        value: "",
        options: [],
      })),
      visibleText: lines.join("\n"),
      amountsPaise: [],
      pageState: "Shop",
      observedAt: new Date().toISOString(),
    };
  }

  async click(target: SemanticTarget): Promise<ActionResult> {
    this.log.push("click");
    if ((this.#shape.buttons ?? []).includes(target.name)) {
      return { ok: true, observation: await this.observe() };
    }
    return { ok: false, refusal: "target_not_found", detail: `No button named “${target.name}”` };
  }
  async fill(): Promise<ActionResult> {
    this.log.push("fill");
    return { ok: true, observation: await this.observe() };
  }
  async selectOption(): Promise<ActionResult> {
    return { ok: true, observation: await this.observe() };
  }
}

/** Plain wording match, so a tie can be forced on demand. */
const rank = async <T,>(query: string, items: readonly T[], key: (item: T) => string) =>
  items
    .map((item) => ({
      item,
      score: key(item).toLowerCase().includes(query.toLowerCase().split(" ")[0] ?? "") ? 1 : 0.1,
      tied: false,
    }))
    .sort((a, b) => b.score - a.score);

/** Every candidate equally plausible: the refusal ShipCheck must never guess past. */
const tiedRank = async <T,>(_query: string, items: readonly T[], key: (item: T) => string) =>
  items.map((item) => ({ item, score: 0.9, tied: true, name: key(item) }));

function requirement(over: Partial<Requirement> & Pick<Requirement, "id" | "text">): Requirement {
  return {
    sourceSpans: [{ page: 1, sourceId: "s", text: over.text }],
    expected: over.expected ?? over.text,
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

function makeCase(over: Partial<TestCase> = {}): TestCase {
  return {
    id: "TC01",
    requirementIds: ["R01"],
    title: "a case",
    type: "positive",
    category: "business_rules",
    viewport: "desktop",
    preconditions: [],
    allowedSteps: [],
    expectedOutcome: "the rule holds",
    selected: true,
    source: "approved",
    ...over,
  };
}

function runnerFor(
  adapter: BrowserAdapter,
  requirements: readonly Requirement[],
  ranker: typeof rank = rank,
  now?: () => number,
  evidenceTrust: "trusted" | "unknown" = "trusted",
): CaseRunner {
  return createCaseRunner({
    adapter,
    rank: ranker,
    evidenceTrust,
    ...(now === undefined ? {} : { now }),
    policy: { approvedOrigin: "http://shop.test", allowedActions: ["observe", "add_to_cart", "apply_coupon"] },
    requirements,
    origin: "http://shop.test/",
  });
}

/** Stocked, pressable, and with no field for a coupon: a failure on an owned page. */
function ownedPageFailure(capture: ShopShape["capture"] = "ok"): SyntheticShop {
  return new SyntheticShop({
    items: [{ name: "Braided Cable", price: 99_900 }],
    buttons: ["Add to cart"],
    textboxes: [],
    ...(capture === undefined ? {} : { capture }),
  });
}

const COUPON = requirement({
  id: "R01",
  text: "Apply the coupon SAVE10 for 10 percent off",
  expected: "The coupon SAVE10 takes 10 percent off the cart subtotal when it is ₹999 or more.",
});

/* ----------------------------------------------------------------------- */

describe("sanitising what a diagnostic may carry", () => {
  it("keeps the origin and path of an address and drops everything that could be a secret", () => {
    expect(sanitiseUrl("http://127.0.0.1:4317/workspace?cap=abc123&next=/x#frag")).toBe(
      "http://127.0.0.1:4317/workspace",
    );
    expect(sanitiseUrl("https://user:pass@shop.test/cart")).toBe("https://shop.test/cart");
    expect(sanitiseUrl("not a url")).toBe("(not a usable address)");
  });

  it("masks an opaque path segment that is long enough to be a token", () => {
    expect(sanitiseUrl("https://shop.test/reset/9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d4c")).toBe(
      "https://shop.test/reset/(redacted)",
    );
  });

  it("removes credentials, tokens and cookies from free text", () => {
    const text = redact(
      'Failed with token=9f8e7d6c5b4a3f2e, password: hunter2, cookie=abc, Bearer eyJhbGciOiJIUzI1NiJ9.payload',
    );
    expect(text).not.toContain("9f8e7d6c5b4a3f2e");
    expect(text).not.toContain("hunter2");
    expect(text).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(text).toContain("(redacted)");
  });

  it("caps its own length", () => {
    expect(redact("x".repeat(5000)).length).toBeLessThanOrEqual(600);
  });
});

describe("page diagnostics", () => {
  it("tells a measured zero from a count nobody collected", async () => {
    const observation = await new SyntheticShop({ buttons: [] }).observe();
    const page = pageDiagnosticsFrom(observation);
    expect(page.buttons).toBe(0);
    expect(page.interactiveElements).toBe(0);
    // Products are only counted where a catalogue reader was asked to look.
    expect(page.products).toBeUndefined();
    expect(pageDiagnosticsFrom(observation, { products: 0 }).products).toBe(0);
  });

  it("records the candidates that were weighed, with their scores, and no page text", async () => {
    const observation = await new SyntheticShop({ buttons: ["Add to cart", "Buy now"] }).observe();
    const page = pageDiagnosticsFrom(observation, {
      candidates: [{ role: "button", name: "Add to cart", score: 0.91, tied: false }],
    });
    expect(page.candidates?.[0]).toMatchObject({ role: "button", name: "Add to cart", score: 0.91 });
    expect(JSON.stringify(page)).not.toContain("Subtotal");
  });
});

describe("failure codes", () => {
  it("maps every refusal the adapters already return", () => {
    expect(codeForRefusal("target_not_found")).toBe("CONTROL_NOT_FOUND");
    expect(codeForRefusal("ambiguous_target")).toBe("AMBIGUOUS_CONTROL");
    expect(codeForRefusal("credential_prompt")).toBe("AUTHENTICATION_REQUIRED");
    expect(codeForRefusal("out_of_scope_origin")).toBe("NAVIGATION_BLOCKED");
    expect(codeForRefusal("budget_exhausted")).toBe("EXECUTION_TIMEOUT");
  });

  it("keeps the unknown code for an error that names no cause", () => {
    expect(codeForError(new Error("Timeout 30000ms exceeded"))).toBe("PAGE_LOAD_TIMEOUT");
    expect(codeForError(new Error("something went sideways"))).toBe("UNKNOWN_EXECUTION_ERROR");
  });
});

describe("a stopped attempt explains itself", () => {
  it("names an unsupported intent and photographs nothing, because it read no page", async () => {
    const shop = new SyntheticShop();
    const runner = runnerFor(shop, [
      requirement({ id: "R01", text: "The booking page must show the total fare before payment" }),
    ]);
    const result = await runner.attempt(makeCase({ category: "functional" }), 0, Number.POSITIVE_INFINITY);

    expect(result.kind).toBe("blocked");
    if (result.kind !== "blocked") throw new Error("expected blocked");
    expect(result.diagnostics?.code).toBe("UNSUPPORTED_INTENT");
    expect(result.diagnostics?.stage).toBe("intent_derivation");
    // Nothing was read, so there is no page of this attempt's own to show, and
    // whatever the browser happens to be displaying is not it.
    expect(result.diagnostics?.evidenceRef).toBeUndefined();
    expect(result.diagnostics?.evidenceUnavailableReason).toContain("before it had read a page");
    expect(shop.captures).toBe(0);
    // Evidence is never a reason to open a page.
    expect(shop.opened).toBe(0);
  });

  it("tells an empty catalogue from a cart that cannot be built", async () => {
    const target = {
      kind: "cart_subtotal" as const,
      amountPaise: 99_900,
      comparison: "exactly" as const,
      basis: "before_discounts" as const,
      currency: "INR" as const,
      sourceRuleId: "R01",
      ruleOperator: "at_least" as const,
      ruleAmountPaise: 99_900,
    };
    const requirementWithThreshold = requirement({
      id: "R01",
      text: "Apply the coupon SAVE10 for 10 percent off when the subtotal is ₹999 or more",
      expected: "The coupon SAVE10 takes 10 percent off when the cart subtotal is ₹999 or more.",
    });

    const empty = new SyntheticShop({ items: [], buttons: ["Add to cart"] });
    const first = await runnerFor(empty, [requirementWithThreshold]).attempt(
      makeCase({ target }),
      0,
      Number.POSITIVE_INFINITY,
    );
    expect(first.kind).toBe("interaction_failed");
    if (first.kind !== "interaction_failed") throw new Error("expected interaction_failed");
    expect(first.diagnostics?.code).toBe("EMPTY_CATALOGUE");
    expect(first.diagnostics?.page?.products).toBe(0);

    const stocked = new SyntheticShop({
      items: [{ name: "Braided Cable", price: 12_345 }],
      buttons: ["Add to cart"],
    });
    const second = await runnerFor(stocked, [requirementWithThreshold]).attempt(
      makeCase({ target }),
      0,
      Number.POSITIVE_INFINITY,
    );
    if (second.kind !== "blocked") throw new Error("expected blocked");
    // Products were read; a bounded search over them completed and proved that
    // none combines to the approved subtotal. That is a statement about the
    // shop, not a missing product, and it ends the case rather than being
    // retried against arithmetic that cannot change.
    expect(second.diagnostics?.code).toBe("CART_TARGET_UNREACHABLE");
    expect(second.diagnostics?.page?.products).toBe(1);
    expect(second.reason).toContain("No combination of the products on sale reaches exactly ₹999");
    expect(second.reason).toContain("the nearest any cart can make is ₹987.60");
  });

  it("names a missing field when there is nothing to type a coupon into", async () => {
    const shop = new SyntheticShop({ items: [{ name: "Braided Cable", price: 99_900 }], buttons: ["Add to cart"], textboxes: [] });
    const result = await runnerFor(shop, [COUPON]).attempt(makeCase(), 0, Number.POSITIVE_INFINITY);
    if (result.kind !== "interaction_failed") throw new Error(`expected interaction_failed, got ${result.kind}`);
    expect(result.diagnostics?.code).toBe("INPUT_NOT_FOUND");
    expect(result.diagnostics?.page?.inputFields).toBe(0);
  });

  it("names a missing control when no button can be pressed", async () => {
    const shop = new SyntheticShop({ items: [{ name: "Braided Cable", price: 99_900 }], buttons: [] });
    const result = await runnerFor(shop, [COUPON]).attempt(makeCase(), 0, Number.POSITIVE_INFINITY);
    expect(result.kind === "interaction_failed" || result.kind === "blocked").toBe(true);
    const diagnostics = "diagnostics" in result ? result.diagnostics : undefined;
    expect(diagnostics?.code).toBe("CONTROL_NOT_FOUND");
    expect(diagnostics?.page?.buttons).toBe(0);
  });

  it("names an ambiguous match and shows what it weighed", async () => {
    const shop = new SyntheticShop({
      items: [{ name: "Braided Cable", price: 99_900 }],
      buttons: ["Add to cart", "Add to bag"],
      textboxes: ["Coupon code"],
    });
    const result = await runnerFor(shop, [COUPON], tiedRank).attempt(
      makeCase(),
      0,
      Number.POSITIVE_INFINITY,
    );
    const diagnostics = "diagnostics" in result ? result.diagnostics : undefined;
    expect(diagnostics?.code).toBe("AMBIGUOUS_CONTROL");
    expect(diagnostics?.page?.candidates?.length).toBeGreaterThan(1);
    expect(diagnostics?.page?.candidates?.[0]?.tied).toBe(true);
  });
});

describe("evidence collection never changes the outcome", () => {
  it("records the adapter's own reason when a screenshot is refused", async () => {
    const shop = ownedPageFailure("refuse");
    const result = await runnerFor(shop, [COUPON]).attempt(
      makeCase(),
      0,
      Number.POSITIVE_INFINITY,
    );

    expect(result.kind).toBe("interaction_failed");
    const diagnostics = "diagnostics" in result ? result.diagnostics : undefined;
    expect(diagnostics?.evidenceRef).toBeUndefined();
    expect(diagnostics?.evidenceUnavailableReason).toContain("the page was blank");
  });

  it("reports a thrown capture instead of swallowing it, and keeps the verdict", async () => {
    const shop = ownedPageFailure("throw");
    const result = await runnerFor(shop, [COUPON]).attempt(
      makeCase(),
      0,
      Number.POSITIVE_INFINITY,
    );

    // The execution failure is the one that is reported; the screenshot's own
    // trouble is recorded beside it and never replaces it.
    expect(result.kind).toBe("interaction_failed");
    const diagnostics = "diagnostics" in result ? result.diagnostics : undefined;
    expect(diagnostics?.code).toBe("INPUT_NOT_FOUND");
    expect(diagnostics?.evidenceUnavailableReason).toContain("The browser is not open");
    expect(shop.opened).toBe(0);
  });

  it("redacts a capture reason that carries a token", async () => {
    const shop = ownedPageFailure("secret");
    const result = await runnerFor(shop, [COUPON]).attempt(
      makeCase(),
      0,
      Number.POSITIVE_INFINITY,
    );
    const reason = ("diagnostics" in result ? result.diagnostics?.evidenceUnavailableReason : "") ?? "";
    expect(reason).not.toContain("supersecretvalue");
    expect(reason).not.toContain("9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d4c");
    expect(reason).toContain("(redacted)");
  });

  it("gives up on a screenshot rather than overrun the case deadline", async () => {
    const shop = ownedPageFailure("hang");
    const result = await runnerFor(shop, [COUPON]).attempt(makeCase(), 0, Date.now() - 1);
    const diagnostics = "diagnostics" in result ? result.diagnostics : undefined;
    expect(diagnostics?.evidenceUnavailableReason).toContain("No time was left");
    expect(shop.captures).toBe(0);
  });
});

/* ----------------------------------------------------------------------- */
/* Across a whole run                                                       */
/* ----------------------------------------------------------------------- */

class TestClock implements Clock {
  #t = 1_700_000_000_000;
  now(): number {
    return this.#t;
  }
  advance(ms: number): void {
    this.#t += ms;
  }
  async sleep(ms: number): Promise<void> {
    this.#t += ms;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

function envelopeFor(cases: readonly TestCase[]): ApprovedRunEnvelope {
  return {
    projectId: "p1",
    revision: 1,
    approvedOrigin: "http://shop.test",
    caseIds: cases.map((testCase) => testCase.id),
    viewports: ["desktop"],
    allowedActions: ["observe"],
    maxInitialCases: 20,
    maxAdaptiveCases: 5,
    maxTotalCases: 25,
    caseTimeLimitMs: 60_000,
    runTimeLimitMs: 900_000,
  };
}

/** Fails every time, with its own evidence for each pass. */
class FailingRunner implements CaseRunner {
  readonly #clock: TestClock;
  readonly #ms: number;
  constructor(clock: TestClock, ms = 1000) {
    this.#clock = clock;
    this.#ms = ms;
  }
  async attempt(testCase: TestCase, attempt: number, deadline: number): Promise<AttemptResult> {
    const available = Math.max(0, deadline - this.#clock.now());
    this.#clock.advance(Math.min(this.#ms, available));
    await Promise.resolve();
    return {
      kind: "interaction_failed",
      reason: "no visible control matched",
      diagnostics: {
        code: "CONTROL_NOT_FOUND",
        stage: "interaction",
        intendedAction: "add_to_cart",
        evidenceRef: `shot-${testCase.id}-${String(attempt)}`,
        page: { buttons: 0, interactiveElements: 3, products: 2 },
      },
    };
  }
  async reset(): Promise<void> {
    await Promise.resolve();
  }
}

describe("the attempt history of a case", () => {
  it("separates the first pass from the recoveries and names what each one did", async () => {
    const clock = new TestClock();
    const cases = [makeCase({ id: "TC01" })];
    const snapshot = await new Coordinator({
      runId: "run1",
      envelope: envelopeFor(cases),
      cases,
      runner: new FailingRunner(clock),
      clock,
    }).run();

    const diagnostics = snapshot.outcomes[0]?.diagnostics;
    expect(diagnostics?.code).toBe("CONTROL_NOT_FOUND");
    expect(diagnostics?.attemptCount).toBe(3);
    expect(diagnostics?.attempts.map((entry) => entry.kind)).toEqual(["initial", "recovery", "recovery"]);
    expect(diagnostics?.attempts[0]?.strategy).toContain("First pass");
    expect(diagnostics?.attempts[1]?.strategy).toContain("reloaded");
    expect(diagnostics?.attempts[1]?.strategy).toContain("not varied");
    expect(diagnostics?.attempts.every((entry) => entry.outcome === "interaction_failed")).toBe(true);
    expect(diagnostics?.page?.buttons).toBe(0);
  });

  it("keeps one screenshot per case and says what happened to the others", async () => {
    const clock = new TestClock();
    const cases = [makeCase({ id: "TC01" })];
    const snapshot = await new Coordinator({
      runId: "run1",
      envelope: envelopeFor(cases),
      cases,
      runner: new FailingRunner(clock),
      clock,
    }).run();

    const diagnostics = snapshot.outcomes[0]?.diagnostics;
    const refs = diagnostics?.attempts.map((entry) => entry.evidenceRef) ?? [];
    expect(refs.filter((ref) => ref !== undefined)).toEqual(["shot-TC01-2"]);
    expect(diagnostics?.evidenceRef).toBe("shot-TC01-2");
    expect(diagnostics?.attempts[0]?.evidenceUnavailableReason).toContain("only the last one is kept");
  });

  it("never carries a screenshot from one case into another", async () => {
    const clock = new TestClock();
    const cases = [makeCase({ id: "TC01" }), makeCase({ id: "TC02", requirementIds: ["R02"] })];
    const snapshot = await new Coordinator({
      runId: "run1",
      envelope: envelopeFor(cases),
      cases,
      runner: new FailingRunner(clock),
      clock,
    }).run();

    for (const outcome of snapshot.outcomes) {
      expect(outcome.diagnostics?.evidenceRef).toBe(`shot-${outcome.caseId}-2`);
      for (const attempt of outcome.diagnostics?.attempts ?? []) {
        if (attempt.evidenceRef !== undefined) expect(attempt.evidenceRef).toContain(outcome.caseId);
      }
    }
  });

  it("calls a case that never fitted the limit a timeout, not a mystery", async () => {
    const clock = new TestClock();
    const cases = [makeCase({ id: "TC01" })];
    const snapshot = await new Coordinator({
      runId: "run1",
      envelope: envelopeFor(cases),
      cases,
      // Every attempt wants more than the case limit allows.
      runner: new FailingRunner(clock, 70_000),
      clock,
    }).run();

    const diagnostics = snapshot.outcomes[0]?.diagnostics;
    expect(snapshot.outcomes[0]?.status).toBe("unchecked");
    expect(diagnostics?.attempts.length).toBeGreaterThanOrEqual(1);
    expect(diagnostics?.explanation).toContain("could not be completed");
  });

  it("leaves a passing case exactly as it was, with its evidence and no diagnostics", async () => {
    const clock = new TestClock();
    const cases = [makeCase({ id: "TC01" })];
    const passing: CaseRunner = {
      async attempt() {
        clock.advance(500);
        await Promise.resolve();
        return { kind: "match", expected: "₹99 off", observed: "₹99 off", evidenceRef: "shot-pass" };
      },
      async reset() {
        await Promise.resolve();
      },
    };
    const snapshot = await new Coordinator({
      runId: "run1",
      envelope: envelopeFor(cases),
      cases,
      runner: passing,
      clock,
    }).run();

    expect(snapshot.outcomes[0]?.status).toBe("passed");
    expect(snapshot.outcomes[0]?.evidenceRef).toBe("shot-pass");
    expect(snapshot.outcomes[0]?.diagnostics).toBeUndefined();
  });
});

describe("the report carries the diagnostics through", () => {
  it("puts the code, the page facts and the attempts in the unchecked entry", async () => {
    const clock = new TestClock();
    const cases = [makeCase({ id: "TC01" })];
    const snapshot = await new Coordinator({
      runId: "run1",
      envelope: envelopeFor(cases),
      cases,
      runner: new FailingRunner(clock),
      clock,
    }).run();

    const report = buildReport({
      runId: "run1",
      projectName: "Shop",
      origin: "http://shop.test",
      requirements: [requirement({ id: "R01", text: "Apply the coupon SAVE10" })],
      cases,
      outcomes: snapshot.outcomes,
      events: snapshot.events,
      startedAt: snapshot.startedAt,
      finishedAt: snapshot.finishedAt,
      activeMs: snapshot.activeMs,
      mode: "external",
      rankerMode: "limited",
      rankerReason: "wording alone",
    });

    const entry = report.unchecked[0];
    expect(entry?.diagnostics?.code).toBe("CONTROL_NOT_FOUND");
    expect(entry?.diagnostics?.attempts).toHaveLength(3);
    expect(entry?.diagnostics?.page?.products).toBe(2);
    expect(report.cases[0]?.diagnostics?.intendedAction).toBe("add_to_cart");
    expect(report.cases[0]?.evidenceRef).toBe("shot-TC01-2");
  });
});

describe("when the evidence is taken", () => {
  it("captures before the page is reloaded, and touches nothing afterwards", async () => {
    const clock = new TestClock();
    const shop = new SyntheticShop({ items: [], buttons: ["Add to cart"] });
    const target = {
      kind: "cart_subtotal" as const,
      amountPaise: 99_900,
      comparison: "exactly" as const,
      basis: "before_discounts" as const,
      currency: "INR" as const,
      sourceRuleId: "R01",
      ruleOperator: "at_least" as const,
      ruleAmountPaise: 99_900,
    };
    const requirements = [
      requirement({
        id: "R01",
        text: "Apply the coupon SAVE10 for 10 percent off when the subtotal is ₹999 or more",
        expected: "The coupon SAVE10 takes 10 percent off when the cart subtotal is ₹999 or more.",
      }),
    ];
    const cases = [makeCase({ id: "TC01", target })];

    const snapshot = await new Coordinator({
      runId: "run1",
      envelope: envelopeFor(cases),
      cases,
      runner: runnerFor(shop, requirements, rank, () => clock.now()),
      clock,
    }).run();

    expect(snapshot.outcomes[0]?.diagnostics?.code).toBe("EMPTY_CATALOGUE");
    // A capture always comes before the reload that would destroy the state.
    const firstCapture = shop.log.indexOf("capture");
    const firstReset = shop.log.indexOf("reset");
    expect(firstCapture).toBeGreaterThanOrEqual(0);
    expect(firstCapture).toBeLessThan(firstReset);
    // Collecting diagnostics opens nothing and presses nothing.
    expect(shop.opened).toBe(0);
    expect(shop.log.at(-1)).toBe("capture");
  });
});

describe("a screenshot that timed out", () => {
  it("leaves no evidence of its own and none of the next case's", async () => {
    const shop = ownedPageFailure("hang");
    const runner = runnerFor(shop, [COUPON]);

    // A deadline comfortably above the floor a capture needs, so one is begun,
    // and far below what a wedged page would take, so it times out.
    const first = await runner.attempt(makeCase({ id: "TC01" }), 0, Date.now() + 800);
    const firstDiagnostics = "diagnostics" in first ? first.diagnostics : undefined;
    expect(firstDiagnostics?.evidenceRef).toBeUndefined();
    expect(firstDiagnostics?.evidenceUnavailableReason).toContain("did not arrive within");
    expect(shop.captures).toBe(1);

    // The next case is told plainly that the browser still owes a picture, and
    // is given nothing: not an empty frame, and certainly not the first case's.
    shop.setCapture("ok");
    shop.setEvidence("data:image/jpeg;base64,SECOND");
    const second = await runner.attempt(makeCase({ id: "TC02" }), 0, Number.POSITIVE_INFINITY);
    const secondDiagnostics = "diagnostics" in second ? second.diagnostics : undefined;
    expect(secondDiagnostics?.evidenceRef).toBeUndefined();
    expect(secondDiagnostics?.evidenceUnavailableReason).toContain("had not finished");
    expect(shop.captures).toBe(1);
    // The first case stays without evidence: nothing was backfilled into it.
    expect(firstDiagnostics?.evidenceRef).toBeUndefined();
  });
});

describe("a report written before diagnostics existed", () => {
  const legacyOutcome = {
    caseId: "TC01",
    status: "unchecked" as const,
    expected: "the rule holds",
    observed: "",
    durationMs: 3_000,
    retries: 2,
    confirmed: false,
    explanation: "The interaction could not be completed after 2 attempts: the control never appeared",
  };

  it("still parses, still builds a report, and says nothing it does not know", async () => {
    const { outcomeSchema } = await import("@shipcheck/core");
    const parsed = outcomeSchema.safeParse(legacyOutcome);
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.diagnostics).toBeUndefined();

    const cases = [makeCase({ id: "TC01" })];
    const report = buildReport({
      runId: "old",
      projectName: "Shop",
      origin: "http://shop.test",
      requirements: [requirement({ id: "R01", text: "Apply the coupon SAVE10" })],
      cases,
      outcomes: [legacyOutcome],
      events: [],
      startedAt: new Date(1_700_000_000_000).toISOString(),
      finishedAt: new Date(1_700_000_060_000).toISOString(),
      activeMs: 60_000,
      mode: "external",
      rankerMode: "limited",
      rankerReason: "wording alone",
    });

    const entry = report.unchecked[0];
    expect(entry?.diagnostics).toBeNull();
    expect(entry?.reason).toContain("the control never appeared");
    // Without a history there is no honest split to show: the old `retries`
    // field counted failed passes, the first one included, so nothing is
    // reconstructed from it and the summary says what it does say.
    expect(entry?.recoveryAttempts).toBeNull();
    expect(entry?.totalAttempts).toBeNull();
    expect(entry?.attempts.complete).toBe(false);
    expect(entry?.attemptSummary).toContain("was not recorded");
    expect(entry?.attemptSummary).toContain("2 failed passes");
    expect(report.cases[0]?.evidenceRef).toBeNull();
    expect(report.cases[0]?.evidenceUnavailableReason).toBeNull();
  });
});

describe("secrets never reach a finished report", () => {
  it("redacts a token that an attempt put in its own reason", async () => {
    const clock = new TestClock();
    const cases = [makeCase({ id: "TC01" })];
    const leaky: CaseRunner = {
      async attempt() {
        clock.advance(100);
        await Promise.resolve();
        return {
          kind: "interaction_failed",
          reason:
            "the control never appeared at http://shop.test/cart?cap=9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d4c&token=supersecretvalue",
          diagnostics: { code: "CONTROL_NOT_FOUND", stage: "interaction" },
        };
      },
      async reset() {
        await Promise.resolve();
      },
    };
    const snapshot = await new Coordinator({
      runId: "run1",
      envelope: envelopeFor(cases),
      cases,
      runner: leaky,
      clock,
    }).run();

    // The diagnostics, the outcome's own explanation and every event alike.
    const serialised = JSON.stringify(snapshot);
    expect(serialised).not.toContain("supersecretvalue");
    expect(serialised).not.toContain("9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d4c");
    expect(JSON.stringify(snapshot.outcomes[0]?.diagnostics)).toContain("(redacted)");
    expect(snapshot.outcomes[0]?.explanation).toContain("(redacted)");

    const report = buildReport({
      runId: "run1",
      projectName: "Shop",
      origin: "http://shop.test",
      requirements: [requirement({ id: "R01", text: "Apply the coupon SAVE10" })],
      cases,
      outcomes: snapshot.outcomes,
      events: snapshot.events,
      startedAt: snapshot.startedAt,
      finishedAt: snapshot.finishedAt,
      activeMs: snapshot.activeMs,
      mode: "external",
      rankerMode: "limited",
      rankerReason: "wording alone",
    });
    expect(JSON.stringify(report)).not.toContain("supersecretvalue");
  });
});
