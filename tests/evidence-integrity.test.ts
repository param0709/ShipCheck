import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  accountAttempts,
  captureActivity,
  buildReport,
  Coordinator,
  createCaseRunner,
  describeAttemptCounts,
  evidenceEligibility,
  type ActionResult,
  type ApprovedRunEnvelope,
  type AttemptResult,
  type BrowserAdapter,
  type CaptureOptions,
  type CaptureResult,
  type CaseRunner,
  type Clock,
  type Observation,
  type Outcome,
  type Requirement,
  type SemanticTarget,
  type TestCase,
} from "@shipcheck/core";

/* ----------------------------------------------------------------------- */
/* A shop that can be told where it is and what a capture should do          */
/* ----------------------------------------------------------------------- */

type CaptureMode = "ok" | "refuse" | "throw" | "hang" | "late" | "reject_late";

class Shop implements BrowserAdapter {
  readonly kind = "demo-dom";
  readonly log: string[] = [];
  captures = 0;
  opened = 0;
  /** Every bound the runner asked this adapter to honour. */
  readonly budgets: number[] = [];
  origin = "http://shop.test/";
  #capture: CaptureMode = "ok";
  #ref = "data:image/jpeg;base64,FIRST";
  #items: readonly { readonly name: string; readonly price: number }[] = [
    { name: "Braided Cable", price: 99_900 },
  ];
  #buttons: readonly string[] = ["Add to cart"];
  #textboxes: readonly string[] = [];

  setCapture(mode: CaptureMode): void {
    this.#capture = mode;
  }
  setEvidence(ref: string): void {
    this.#ref = ref;
  }
  setOrigin(origin: string): void {
    this.origin = origin;
  }

  async open(): Promise<void> {
    this.opened += 1;
    this.log.push("open");
  }
  async reset(): Promise<void> {
    this.log.push("reset");
  }
  async close(): Promise<void> {
    this.log.push("close");
  }
  async measureOverflow(): Promise<{ horizontalOverflowPx: number }> {
    return { horizontalOverflowPx: 0 };
  }

  async captureMasked(options: CaptureOptions = {}): Promise<CaptureResult> {
    this.captures += 1;
    this.log.push("capture");
    if (options.timeoutMs !== undefined) this.budgets.push(options.timeoutMs);
    switch (this.#capture) {
      case "refuse":
        return { unavailableReason: "Screenshot unavailable: the page was blank" };
      case "throw":
        throw new Error("The browser is not open");
      case "hang":
        return new Promise(() => {
          /* never settles */
        });
      case "late":
        // Answers long after anyone is waiting: the answer must be discarded.
        return new Promise((resolve) => {
          setTimeout(() => {
            resolve({ ref: "data:image/jpeg;base64,TOO-LATE" });
          }, 1_500);
        });
      case "reject_late":
        return new Promise((_resolve, reject) => {
          setTimeout(() => {
            reject(new Error("the page went away"));
          }, 1_500);
        });
      default:
        return { ref: this.#ref };
    }
  }

  async observe(): Promise<Observation> {
    const lines = ["Shop"];
    for (const item of this.#items) {
      lines.push(item.name, `₹${(item.price / 100).toLocaleString("en-IN")}`);
    }
    lines.push("Subtotal ₹0");
    return {
      origin: this.origin,
      viewport: "desktop",
      roles: [
        ...this.#items.map((item) => ({ role: "heading", name: item.name })),
        ...this.#buttons.map((name) => ({ role: "button", name })),
      ],
      controls: this.#textboxes.map((name) => ({ role: "textbox", name, value: "", options: [] })),
      visibleText: lines.join("\n"),
      amountsPaise: [],
      pageState: "Shop",
      observedAt: new Date().toISOString(),
    };
  }

  async click(target: SemanticTarget): Promise<ActionResult> {
    this.log.push("click");
    if (this.#buttons.includes(target.name)) return { ok: true, observation: await this.observe() };
    return { ok: false, refusal: "target_not_found", detail: `No button named “${target.name}”` };
  }
  async fill(): Promise<ActionResult> {
    return { ok: true, observation: await this.observe() };
  }
  async selectOption(): Promise<ActionResult> {
    return { ok: true, observation: await this.observe() };
  }
}

const rank = async <T,>(query: string, items: readonly T[], key: (item: T) => string) =>
  items
    .map((item) => ({
      item,
      score: key(item).toLowerCase().includes(query.toLowerCase().split(" ")[0] ?? "") ? 1 : 0.1,
      tied: false,
    }))
    .sort((a, b) => b.score - a.score);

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

const COUPON = requirement({
  id: "R01",
  text: "Apply the coupon SAVE10 for 10 percent off",
  expected: "The coupon SAVE10 takes 10 percent off the cart subtotal when it is ₹999 or more.",
});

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
  options: {
    readonly requirements?: readonly Requirement[];
    readonly trust?: "trusted" | "unknown";
    readonly origin?: string;
    readonly approved?: string;
    /** The run's clock, where a test drives one, so the deadline reads true. */
    readonly now?: () => number;
  } = {},
): CaseRunner {
  return createCaseRunner({
    adapter,
    rank,
    evidenceTrust: options.trust ?? "trusted",
    ...(options.now === undefined ? {} : { now: options.now }),
    policy: {
      approvedOrigin: options.approved ?? "http://shop.test",
      allowedActions: ["observe", "add_to_cart", "apply_coupon"],
    },
    requirements: options.requirements ?? [COUPON],
    origin: options.origin ?? "http://shop.test/",
  });
}

/** The diagnostics of a result that did not reach a verdict. */
function diagnosticsOf(result: AttemptResult) {
  return "diagnostics" in result ? result.diagnostics : undefined;
}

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

/* ----------------------------------------------------------------------- */
/* A. Evidence ownership                                                    */
/* ----------------------------------------------------------------------- */

describe("a screenshot belongs to the attempt that earned it", () => {
  it("takes none when the requirement behind the case has gone", async () => {
    const shop = new Shop();
    const result = await runnerFor(shop, { requirements: [requirement({ id: "R99", text: "x" })] }).attempt(
      makeCase(),
      0,
      Number.POSITIVE_INFINITY,
    );
    expect(diagnosticsOf(result)?.evidenceRef).toBeUndefined();
    expect(diagnosticsOf(result)?.evidenceUnavailableReason).toContain("before it had read a page");
    expect(shop.captures).toBe(0);
  });

  it("takes none when the approved input no longer belongs to the rule", async () => {
    const shop = new Shop();
    const target = {
      kind: "cart_subtotal" as const,
      amountPaise: 50_000,
      comparison: "exactly" as const,
      basis: "before_discounts" as const,
      currency: "INR" as const,
      sourceRuleId: "R01",
      ruleOperator: "at_least" as const,
      ruleAmountPaise: 50_000,
    };
    // The requirement states ₹999, so a case approved against ₹500 is invalid.
    const result = await runnerFor(shop).attempt(makeCase({ target }), 0, Number.POSITIVE_INFINITY);
    expect(diagnosticsOf(result)?.code).toBe("TEST_DATA_UNAVAILABLE");
    expect(diagnosticsOf(result)?.evidenceRef).toBeUndefined();
    expect(shop.captures).toBe(0);
  });

  it("takes none when the origin itself was refused", async () => {
    const shop = new Shop();
    const result = await runnerFor(shop, { origin: "http://elsewhere.test/" }).attempt(
      makeCase(),
      0,
      Number.POSITIVE_INFINITY,
    );
    expect(diagnosticsOf(result)?.code).toBe("NAVIGATION_BLOCKED");
    expect(diagnosticsOf(result)?.evidenceUnavailableReason).toContain("left the approved origin");
    expect(shop.captures).toBe(0);
  });

  it("drops the page it had read when the page turns out to be somewhere else", async () => {
    const shop = new Shop();
    const runner = runnerFor(shop);
    // The first observation is of the approved shop; then it redirects away.
    shop.setOrigin("http://attacker.test/landing");
    const result = await runner.attempt(makeCase(), 0, Number.POSITIVE_INFINITY);
    const diagnostics = diagnosticsOf(result);
    expect(diagnostics?.evidenceRef).toBeUndefined();
    expect(diagnostics?.evidenceUnavailableReason).toContain("not the one under test");
    // Nothing about that page is described either, not even its counts.
    expect(diagnostics?.page).toBeUndefined();
    expect(shop.captures).toBe(0);
  });

  it("says the browser had gone rather than inventing a reason", async () => {
    const shop = new Shop();
    shop.setCapture("throw");
    const result = await runnerFor(shop).attempt(makeCase(), 0, Number.POSITIVE_INFINITY);
    expect(diagnosticsOf(result)?.evidenceUnavailableReason).toContain("The browser is not open");
    // The execution failure itself is untouched by the screenshot's trouble.
    expect(diagnosticsOf(result)?.code).toBe("INPUT_NOT_FOUND");
  });

  it("never lets one case's picture stand as another's, across resets", async () => {
    const clock = new TestClock();
    const shop = new Shop();
    const cases = [makeCase({ id: "TC01" }), makeCase({ id: "TC02", requirementIds: ["R01"] })];
    const seen: string[] = [];
    const runner = runnerFor(shop, { requirements: [COUPON], now: () => clock.now() });
    const watching: CaseRunner = {
      async attempt(testCase, attempt, deadline) {
        shop.setEvidence(`data:image/jpeg;base64,${testCase.id}-${String(attempt)}`);
        const result = await runner.attempt(testCase, attempt, deadline);
        const ref = diagnosticsOf(result)?.evidenceRef;
        if (ref !== undefined) seen.push(ref);
        return result;
      },
      reset: () => runner.reset(),
    };
    const snapshot = await new Coordinator({
      runId: "run1",
      envelope: envelopeFor(cases),
      cases,
      runner: watching,
      clock,
    }).run();

    for (const outcome of snapshot.outcomes) {
      const ref = outcome.diagnostics?.evidenceRef;
      expect(ref).toBeDefined();
      expect(ref).toContain(outcome.caseId);
      // The screenshot says which attempt it came from, so its provenance is
      // readable rather than assumed. (Task 7E.2: the last pass that looked at
      // the page is the second; a third that would only have repeated the
      // first is no longer run, and a stop that looks at nothing has no picture.)
      const looked = outcome.attempts.filter((attempt) => !(attempt.explanation ?? "").includes("has been tried on this page"));
      expect(outcome.diagnostics?.evidenceAttempt).toBe(looked.length - 1);
      expect(outcome.diagnostics?.evidenceAttempt).toBe(1);
    }
    expect(seen.every((ref) => /TC0[12]-\d/.test(ref))).toBe(true);
  });

  it("explains a cancelled case instead of leaving it blank", async () => {
    const clock = new TestClock();
    const cases = [makeCase({ id: "TC01" }), makeCase({ id: "TC02" }), makeCase({ id: "TC03" })];
    let coordinator: Coordinator | null = null;
    const runner: CaseRunner = {
      async attempt(testCase) {
        clock.advance(100);
        if (testCase.id === "TC01") coordinator?.cancel();
        await Promise.resolve();
        return { kind: "interaction_failed", reason: "nothing matched" };
      },
      async reset() {
        await Promise.resolve();
      },
    };
    coordinator = new Coordinator({ runId: "run1", envelope: envelopeFor(cases), cases, runner, clock });
    const snapshot = await coordinator.run();

    expect(snapshot.state).toBe("cancelled");
    const diagnostics = snapshot.outcomes[0]?.diagnostics;
    expect(diagnostics?.stage).toBe("cancelled");
    expect(diagnostics?.attempts.length).toBeGreaterThan(0);
  });
});

/* ----------------------------------------------------------------------- */
/* B. Privacy                                                               */
/* ----------------------------------------------------------------------- */

describe("what a picture of a page may carry", () => {
  it("keeps no picture of a site whose content is not known to be safe", async () => {
    const shop = new Shop();
    const result = await runnerFor(shop, { trust: "unknown" }).attempt(
      makeCase(),
      0,
      Number.POSITIVE_INFINITY,
    );
    const diagnostics = diagnosticsOf(result);
    expect(diagnostics?.evidenceRef).toBeUndefined();
    expect(diagnostics?.evidenceUnavailableReason).toContain("not known to be safe to store");
    expect(shop.captures).toBe(0);
    // The counts are still collected: they carry no page content.
    expect(diagnostics?.page?.products).toBe(1);
  });

  it("states the policy for each combination of ownership and trust", () => {
    expect(evidenceEligibility({ ownership: "owned", trust: "trusted" }).eligible).toBe(true);
    expect(evidenceEligibility({ ownership: "owned", trust: "unknown" }).eligible).toBe(false);
    expect(evidenceEligibility({ ownership: "none", trust: "trusted" }).eligible).toBe(false);
    const unsafe = evidenceEligibility({ ownership: "unsafe_context", trust: "trusted" });
    expect(unsafe.eligible).toBe(false);
    if (unsafe.eligible) throw new Error("a sign-in was photographed");
    expect(unsafe.reason).toContain("never photographs");
  });

  it("leaves a document's own figures alone while removing credentials", async () => {
    const { redact } = await import("@shipcheck/core");
    // "cap" is a token name in a URL and a word in the PRD; only one goes.
    expect(redact("The discount is capped at ₹200 for SAVE10.")).toContain("capped at ₹200");
    expect(redact("opened http://shop.test/c?cap=abc123&token=zzz")).not.toContain("abc123");
  });

  it("describes a typed value without quoting it", async () => {
    const shop = new Shop();
    const result = await runnerFor(shop, {
      requirements: [
        requirement({
          id: "R01",
          text: "A delivery pincode must be six digits, and a shorter one is rejected",
          expected: "A five digit pincode is refused with a visible message.",
        }),
      ],
    }).attempt(makeCase({ category: "form_validation" }), 0, Number.POSITIVE_INFINITY);
    const actions = ("actions" in result ? result.actions : []) ?? [];
    expect(JSON.stringify(actions)).not.toContain("56001");
  });
});

/* ----------------------------------------------------------------------- */
/* C. Deadlines and resources                                               */
/* ----------------------------------------------------------------------- */

describe("a capture is bounded and cleans up after itself", () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown): void => {
    unhandled.push(reason);
  };
  beforeEach(() => {
    unhandled.length = 0;
    process.on("unhandledRejection", onUnhandled);
  });
  afterEach(() => {
    process.off("unhandledRejection", onUnhandled);
  });

  it("asks the adapter to stop itself inside the time the case has left", async () => {
    const shop = new Shop();
    await runnerFor(shop).attempt(makeCase(), 0, Date.now() + 1_200);
    const budget = shop.budgets[0] ?? -1;
    expect(budget).toBeGreaterThan(0);
    // Never more than the case has left, and never more than the fixed bound.
    expect(budget).toBeLessThanOrEqual(1_200);
    expect(budget).toBeLessThanOrEqual(5_000);
  });

  it("keeps the whole capture budget inside what a recovery still needs", async () => {
    const shop = new Shop();
    shop.setCapture("hang");
    const started = Date.now();
    const result = await runnerFor(shop).attempt(makeCase(), 0, started + 600);
    const spent = Date.now() - started;
    expect(diagnosticsOf(result)?.evidenceUnavailableReason).toContain("did not arrive within");
    // The attempt gives the time back rather than running past the deadline it
    // was handed, so the recovery that follows still has its own budget.
    expect(spent).toBeLessThan(2_000);
  });

  it("discards a screenshot that arrives after it was given up on", async () => {
    const shop = new Shop();
    shop.setCapture("late");
    const first = await runnerFor(shop).attempt(makeCase({ id: "TC01" }), 0, Date.now() + 800);
    expect(diagnosticsOf(first)?.evidenceRef).toBeUndefined();
    expect(diagnosticsOf(first)?.evidenceUnavailableReason).toContain("did not arrive");
    // The page is still held until the answer really lands, and when it does
    // it is dropped where it stands rather than written into the result.
    expect(captureActivity(shop).active).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 1_600));
    expect(captureActivity(shop).active).toBe(0);
    expect(captureActivity(shop).abandoned).toBe(1);
    expect(JSON.stringify(first)).not.toContain("TOO-LATE");
  }, 20_000);

  it("observes a late failure instead of letting it escape as an unhandled rejection", async () => {
    const shop = new Shop();
    shop.setCapture("reject_late");
    const result = await runnerFor(shop).attempt(makeCase(), 0, Date.now() + 800);
    expect(diagnosticsOf(result)?.evidenceRef).toBeUndefined();
    await new Promise((resolve) => setTimeout(resolve, 1_600));
    expect(unhandled).toEqual([]);
  }, 20_000);

  it("survives repeated capture timeouts without piling up work or changing a verdict", async () => {
    const shop = new Shop();
    shop.setCapture("hang");
    const runner = runnerFor(shop);
    for (let index = 0; index < 5; index += 1) {
      const result = await runner.attempt(
        makeCase({ id: `TC0${String(index)}` }),
        0,
        Date.now() + 800,
      );
      expect(result.kind).toBe("interaction_failed");
      expect(diagnosticsOf(result)?.code).toBe("INPUT_NOT_FOUND");
      expect(diagnosticsOf(result)?.evidenceRef).toBeUndefined();
    }
    // Five failures, one capture. A capture that has not settled still holds
    // the page, so the adapter is never asked again while it does: the work
    // behind a wedged page cannot grow with the number of cases.
    const activity = captureActivity(shop);
    expect(shop.captures).toBe(1);
    expect(activity.peak).toBe(1);
    expect(activity.active).toBe(1);
    expect(activity.skipped).toBe(4);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(unhandled).toEqual([]);
  }, 30_000);

  it("takes no screenshot at all once the case's own time is gone", async () => {
    const shop = new Shop();
    const result = await runnerFor(shop).attempt(makeCase(), 0, Date.now() - 1);
    expect(diagnosticsOf(result)?.evidenceUnavailableReason).toContain("No time was left");
    expect(shop.captures).toBe(0);
  });
});

/* ----------------------------------------------------------------------- */
/* D. Attempt accounting                                                    */
/* ----------------------------------------------------------------------- */

describe("attempt figures are counted once and shared", () => {
  it("counts a history by what each pass was, and the parts always add up", () => {
    const history = [
      { kind: "initial" },
      { kind: "recovery" },
      { kind: "recovery" },
      { kind: "confirmation" },
    ];
    const counted = accountAttempts({ retries: 3, attempts: history });
    expect(counted).toMatchObject({ initial: 1, recoveries: 2, confirmations: 1, total: 4, complete: true });
    expect((counted.initial ?? 0) + (counted.recoveries ?? 0) + (counted.confirmations ?? 0)).toBe(
      counted.total,
    );
  });

  it("says nothing it does not know about a record with no history", () => {
    const legacy = accountAttempts({ retries: 3 });
    expect(legacy).toMatchObject({ initial: null, recoveries: null, total: null, complete: false });
    expect(legacy.knownPasses).toBe(3);
    expect(describeAttemptCounts(legacy)).toContain("was not recorded");
    // The one thing it may not do is reconstruct a figure from `retries`.
    expect(describeAttemptCounts(legacy)).not.toContain("initial");
  });

  it("reports a case nothing was attempted on as a measured zero", () => {
    const none = accountAttempts({ started: false });
    expect(none).toMatchObject({ initial: 0, recoveries: 0, confirmations: 0, total: 0, complete: true });
    expect(describeAttemptCounts(none)).toBe("No attempt was started for this check.");
  });

  it("writes every count in the number its noun calls for", () => {
    expect(
      describeAttemptCounts(accountAttempts({ attempts: [{ kind: "initial" }, { kind: "recovery" }] })),
    ).toContain("2 attempts in total: 1 initial, 1 recovery");
    expect(describeAttemptCounts(accountAttempts({ attempts: [{ kind: "initial" }] }))).toContain(
      "1 attempt in total: 1 initial, 0 recoveries",
    );
  });

  it("never shows NaN, undefined or a negative count for an old report", () => {
    const legacy: Outcome = {
      caseId: "TC01",
      status: "unchecked",
      expected: "the rule holds",
      observed: "",
      durationMs: 3_000,
      retries: 2,
      confirmed: false,
      explanation: "The interaction could not be completed",
    };
    const cases = [makeCase({ id: "TC01" })];
    const report = buildReport({
      runId: "old",
      runNumber: 1,
      projectName: "Shop",
      mode: "external",
      origin: "http://shop.test",
      state: "finished",
      startedAt: new Date(1_700_000_000_000).toISOString(),
      finishedAt: new Date(1_700_000_060_000).toISOString(),
      durationMs: 60_000,
      requirements: [COUPON],
      cases,
      outcomes: [legacy],
      events: [],
    });
    const entry = report.unchecked[0];
    expect(entry?.totalAttempts).toBeNull();
    expect(entry?.recoveryAttempts).toBeNull();
    expect(entry?.attemptSummary).not.toMatch(/NaN|undefined|-\d/);
    expect(report.cases[0]?.attemptSummary).toBe(entry?.attemptSummary);
  });

  it("tells one initial pass from its recoveries and its confirmation in a finished run", async () => {
    const clock = new TestClock();
    const cases = [makeCase({ id: "TC01" })];
    const flipping: CaseRunner = {
      async attempt(_testCase, attempt) {
        clock.advance(100);
        await Promise.resolve();
        // A mismatch first, then a match on the confirmation repeat.
        return attempt === 0
          ? { kind: "mismatch", expected: "₹99 off", observed: "₹300 off" }
          : { kind: "match", expected: "₹99 off", observed: "₹99 off" };
      },
      async reset() {
        await Promise.resolve();
      },
    };
    const snapshot = await new Coordinator({
      runId: "run1",
      envelope: envelopeFor(cases),
      cases,
      runner: flipping,
      clock,
    }).run();

    const counted = accountAttempts({
      retries: snapshot.outcomes[0]?.retries ?? 0,
      ...(snapshot.outcomes[0]?.diagnostics?.attempts === undefined
        ? {}
        : { attempts: snapshot.outcomes[0].diagnostics.attempts }),
    });
    expect(counted).toMatchObject({ initial: 1, recoveries: 0, confirmations: 1, total: 2 });
    expect(describeAttemptCounts(counted)).toContain("1 confirmation");
  });

  it("counts a passing case too, and writes its history without a picture in it", async () => {
    const clock = new TestClock();
    const cases = [makeCase({ id: "TC01" })];
    const passing: CaseRunner = {
      async attempt() {
        clock.advance(500);
        await Promise.resolve();
        return {
          kind: "match",
          expected: "₹99 off",
          observed: "₹99 off",
          evidenceRef: "data:image/jpeg;base64,PASS",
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
      runner: passing,
      clock,
    }).run();

    const outcome = snapshot.outcomes[0];
    expect(outcome?.status).toBe("passed");
    // A verdict still has no diagnostics: there is nothing to diagnose.
    expect(outcome?.diagnostics).toBeUndefined();
    // But its passes are counted, so no screen has to say "not recorded".
    expect(outcome?.attempts).toHaveLength(1);
    expect(outcome?.attempts?.[0]?.kind).toBe("initial");
    // The history is lean: the case's own screenshot is held once, not twice.
    expect(JSON.stringify(outcome?.attempts)).not.toContain("base64");

    const report = buildReport({
      runId: "run1",
      runNumber: 1,
      projectName: "Shop",
      mode: "external",
      origin: "http://shop.test",
      state: "finished",
      startedAt: snapshot.startedAt,
      finishedAt: snapshot.finishedAt,
      durationMs: snapshot.activeMs,
      requirements: [COUPON],
      cases,
      outcomes: snapshot.outcomes,
      events: snapshot.events,
    });
    expect(report.cases[0]?.attemptSummary).toContain("1 attempt in total: 1 initial, 0 recoveries");
    expect(report.cases[0]?.attemptSummary).not.toContain("not recorded");
  });

  it("gives a case the run never started a zero and an explanation", async () => {
    const clock = new TestClock();
    const cases = [makeCase({ id: "TC01", requirementIds: ["R05"] }), makeCase({ id: "TC02", requirementIds: ["R05"] })];
    const blocking: CaseRunner = {
      async attempt() {
        clock.advance(100);
        await Promise.resolve();
        return { kind: "blocked", reason: "Checkout needs a sign-in ShipCheck will not perform." };
      },
      async reset() {
        await Promise.resolve();
      },
    };
    const snapshot = await new Coordinator({
      runId: "run1",
      envelope: envelopeFor(cases),
      cases,
      runner: blocking,
      clock,
    }).run();

    const dependent = snapshot.outcomes.find((outcome) => outcome.caseId === "TC02");
    expect(dependent?.diagnostics?.attemptCount).toBe(0);
    expect(dependent?.diagnostics?.code).toBe("UNKNOWN_EXECUTION_ERROR");
    expect(dependent?.diagnostics?.evidenceUnavailableReason).toContain("No attempt was started");
    expect(
      describeAttemptCounts(
        accountAttempts({ retries: dependent?.retries ?? 0, attempts: dependent?.diagnostics?.attempts }),
      ),
    ).toBe("No attempt was started for this check.");
  });
});

/* ----------------------------------------------------------------------- */
/* E. Reporting                                                             */
/* ----------------------------------------------------------------------- */

describe("the report says the same thing wherever it is read", () => {
  async function reportFor(outcome: Outcome) {
    const cases = [makeCase({ id: "TC01" })];
    return buildReport({
      runId: "run1",
      runNumber: 1,
      projectName: "Shop",
      mode: "external",
      origin: "http://shop.test",
      state: "finished",
      startedAt: new Date(1_700_000_000_000).toISOString(),
      finishedAt: new Date(1_700_000_060_000).toISOString(),
      durationMs: 60_000,
      requirements: [COUPON],
      cases,
      outcomes: [outcome],
      events: [],
    });
  }

  it("carries one attempt sentence for the case and the unchecked entry alike", async () => {
    const shop = new Shop();
    const clock = new TestClock();
    const cases = [makeCase({ id: "TC01" })];
    const runner = runnerFor(shop, { now: () => clock.now() });
    const snapshot = await new Coordinator({
      runId: "run1",
      envelope: envelopeFor(cases),
      cases,
      runner,
      clock,
    }).run();
    const outcome = snapshot.outcomes[0];
    expect(outcome).toBeDefined();
    if (outcome === undefined) return;
    const report = await reportFor(outcome);

    expect(report.cases[0]?.attemptSummary).toBe(report.unchecked[0]?.attemptSummary);
    expect(report.unchecked[0]?.attemptSummary).toContain("3 attempts in total: 1 initial, 2 recoveries");
    expect(report.unchecked[0]?.attempts.complete).toBe(true);
  });

  it("holds a long explanation and a missing measurement without inventing either", async () => {
    const long = "y".repeat(2_000);
    const report = await reportFor({
      caseId: "TC01",
      status: "unchecked",
      expected: "the rule holds",
      observed: "",
      durationMs: 1_000,
      retries: 1,
      confirmed: false,
      explanation: long,
      diagnostics: {
        caseId: "TC01",
        requirementIds: ["R01"],
        stage: "interaction",
        code: "CONTROL_NOT_FOUND",
        explanation: long.slice(0, 600),
        expected: "the rule holds",
        observed: "",
        attemptCount: 1,
        attempts: [
          {
            attempt: 0,
            kind: "initial",
            strategy: "First pass: observe, act, observe and compare.",
            outcome: "interaction_failed",
          },
        ],
        durationMs: 1_000,
        page: { interactiveElements: 4, buttons: 0 },
        evidenceUnavailableReason: "No screenshot was taken.",
      },
    });

    const entry = report.unchecked[0];
    expect(entry?.diagnostics?.explanation.length).toBeLessThanOrEqual(600);
    // A count nobody measured stays absent rather than being shown as zero.
    expect(entry?.diagnostics?.page?.products).toBeUndefined();
    expect(entry?.diagnostics?.page?.buttons).toBe(0);
    expect(entry?.lastEvidenceRef).toBeNull();
    expect(entry?.attemptSummary).toContain("1 attempt in total");
  });
});
