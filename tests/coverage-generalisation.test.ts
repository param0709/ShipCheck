import { describe, expect, it } from "vitest";

import {
  createCaseRunner,
  requirementCoverage,
  GENERIC_INTENT_EXEMPLARS,
  type ActionResult,
  type AttemptResult,
  type BrowserAdapter,
  type Interpretation,
  type Observation,
  type Outcome,
  type Ranked,
  type Requirement,
  type SettleReport,
  type TestCase,
} from "@shipcheck/core";

const LOCATE_EXEMPLARS = new Set(GENERIC_INTENT_EXEMPLARS.locate_content ?? []);
const FILTER_EXEMPLARS = new Set(GENERIC_INTENT_EXEMPLARS.filter_content ?? []);

/**
 * Requirement coverage (R2) and requirement generalisation (R3).
 *
 * R2 is pure and deterministic, exercised directly against the scorer. R3 is
 * exercised through the real case runner with a controlled ranker — never a
 * real model — so the semantic fallback's gate can be shown to resolve a clear
 * match and to refuse an ambiguous one. The deterministic rules and the verdict
 * are untouched throughout.
 */

/* --------------------------------- R2 ---------------------------------- */

function requirement(over: Partial<Requirement> & Pick<Requirement, "id" | "text">): Requirement {
  return {
    expected: over.text,
    sourceSpans: [{ page: 1, sourceId: over.id, text: over.text }],
    feature: "Area",
    category: "functional",
    precondition: "",
    constraints: [],
    assumptions: [],
    support: "supported",
    supportReason: "",
    mandatory: false,
    selected: true,
    ...over,
  } as Requirement;
}

function testCase(id: string, requirementId: string): TestCase {
  return {
    id,
    requirementIds: [requirementId],
    title: id,
    type: "positive",
    category: "functional",
    viewport: "desktop",
    preconditions: [],
    allowedSteps: ["observe", "act", "observe", "compare"],
    expectedOutcome: "ok",
    selected: true,
    source: "approved",
  };
}

function outcome(
  caseId: string,
  status: Outcome["status"],
  extra: Partial<Outcome> = {},
): Outcome {
  return {
    caseId,
    status,
    expected: "ok",
    observed: status,
    durationMs: 10,
    retries: 0,
    confirmed: status === "failed",
    explanation: "",
    attempts: [],
    ...extra,
  } as Outcome;
}

const interp = (source: Interpretation["source"], intent: string | null = "locate_content"): Interpretation => ({
  intent,
  source,
});

describe("requirement coverage (R2)", () => {
  it("B1: measures interpretation, execution and conclusive coverage separately, over the document total", () => {
    const reqs = [
      requirement({ id: "R01", text: "The price is shown" }),
      requirement({ id: "R02", text: "The list can be filtered" }),
      requirement({ id: "R03", text: "The booking is confirmed", support: "unsupported", supportReason: "Booking flows are out of scope." }),
    ];
    const cases = [testCase("TC01", "R01"), testCase("TC02", "R02")];
    const outcomes = [
      outcome("TC01", "passed", { interpretation: interp("rule"), attempts: [{ attempt: 0, kind: "initial", strategy: "s", outcome: "match", explanation: "", durationMs: 1 }] }),
      outcome("TC02", "unchecked", { interpretation: interp("semantic", "filter_content"), attempts: [{ attempt: 0, kind: "initial", strategy: "s", outcome: "blocked", explanation: "", durationMs: 1 }] }),
    ];
    // The document holds 4 requirements even though only 3 are in the plan.
    const coverage = requirementCoverage(reqs, cases, outcomes, { total: 4, unplanned: 1 });

    expect(coverage.documentTotal).toBe(4);
    // Interpreted: R01 (rule) and R02 (semantic) = 2 of 4.
    expect(coverage.interpreted).toBe(2);
    expect(coverage.interpretationCoverage).toBeCloseTo(0.5, 5);
    // Executed: both ran = 2 of 4.
    expect(coverage.executed).toBe(2);
    // Conclusive: only R01 reached a verdict = 1 of 4.
    expect(coverage.conclusive).toBe(1);
    expect(coverage.conclusiveCoverage).toBeCloseTo(0.25, 5);
    // R03 is unsupported and is counted, never dropped from the denominator.
    expect(coverage.unsupported).toBe(1);
    expect(coverage.unchecked).toBe(1); // R02
  });

  it("B2: a requirement with several cases is conclusive only when all of them reach a verdict", () => {
    const reqs = [requirement({ id: "R01", text: "Search then filter both work" })];
    const cases = [testCase("TC01", "R01"), testCase("TC02", "R01")];
    const partial = requirementCoverage(reqs, cases, [
      outcome("TC01", "passed", { interpretation: interp("rule") }),
      outcome("TC02", "unchecked", { interpretation: interp("rule") }),
    ]);
    // One case passed, one did not: the requirement is partially verified, so
    // NOT conclusive and distinctly not "unchecked-meaning-nothing-ran".
    // (Stricter than the earlier assertion, which lumped this under "unchecked".)
    expect(partial.rows[0]?.verdict).toBe("partially_verified");
    expect(partial.conclusive).toBe(0);
    expect(partial.partiallyVerified).toBe(1);
    expect(partial.rows[0]?.passed).toBe(1);
    expect(partial.rows[0]?.unchecked).toBe(1);

    const whole = requirementCoverage(reqs, cases, [
      outcome("TC01", "passed", { interpretation: interp("rule") }),
      outcome("TC02", "passed", { interpretation: interp("rule") }),
    ]);
    expect(whole.rows[0]?.verdict).toBe("satisfied");
    expect(whole.conclusive).toBe(1);
  });

  it("B3: a failed case makes the requirement conclusive and failed, never satisfied", () => {
    const reqs = [requirement({ id: "R01", text: "The total is right" })];
    const cases = [testCase("TC01", "R01"), testCase("TC02", "R01")];
    const coverage = requirementCoverage(reqs, cases, [
      outcome("TC01", "passed", { interpretation: interp("rule") }),
      outcome("TC02", "failed", { interpretation: interp("rule") }),
    ]);
    expect(coverage.rows[0]?.verdict).toBe("failed");
    expect(coverage.conclusive).toBe(1);
  });

  it("B4: coverage is never inflated by excluding unsupported requirements", () => {
    const reqs = [
      requirement({ id: "R01", text: "The price is shown" }),
      requirement({ id: "R02", text: "Pay by crypto at checkout", support: "unsupported", supportReason: "Payments are out of scope." }),
    ];
    const cases = [testCase("TC01", "R01")];
    const coverage = requirementCoverage(reqs, cases, [outcome("TC01", "passed", { interpretation: interp("rule") })]);
    // Two requirements in the document; one satisfied. Conclusive coverage is
    // 1/2, NOT 1/1 — the unsupported one stays in the denominator.
    expect(coverage.documentTotal).toBe(2);
    expect(coverage.conclusiveCoverage).toBeCloseTo(0.5, 5);
    expect(coverage.rows.find((row) => row.requirementId === "R02")?.verdict).toBe("unsupported");
  });

  it("B5: a supported requirement with a scheduled case but no outcome is not_executed, NOT unsupported", () => {
    // Reproduction of the reported defect: a supported requirement whose only
    // scheduled case produced no outcome used to be classified unsupported,
    // because a missing outcome left the interpretation source "none". It must
    // read "not executed" — the capability applies, the case simply never ran.
    const reqs = [requirement({ id: "R01", text: "The list can be filtered" })];
    const cases = [testCase("TC01", "R01")];
    const coverage = requirementCoverage(reqs, cases, [], { total: 1, unplanned: 0 });
    expect(coverage.rows[0]?.verdict).toBe("not_executed");
    expect(coverage.rows[0]?.supported).toBe(true);
    expect(coverage.rows[0]?.interpretationSource).toBe("not_run");
    expect(coverage.unsupported).toBe(0);
    expect(coverage.notExecuted).toBe(1);
  });

  it("B6: a case that ran but reached no verdict is inconclusive, distinct from not_executed", () => {
    const reqs = [requirement({ id: "R01", text: "The results open" })];
    const cases = [testCase("TC01", "R01")];
    // The case ran (an attempt was made) but ended unchecked.
    const coverage = requirementCoverage(reqs, cases, [
      outcome("TC01", "unchecked", {
        interpretation: interp("rule"),
        attempts: [{ attempt: 0, kind: "initial", strategy: "s", outcome: "blocked", explanation: "", durationMs: 1 }],
      }),
    ], { total: 1, unplanned: 0 });
    expect(coverage.rows[0]?.executed).toBe(1);
    expect(coverage.rows[0]?.verdict).toBe("inconclusive");
    expect(coverage.inconclusive).toBe(1);
    expect(coverage.notExecuted).toBe(0);
  });

  it("B7: every classification is distinguished in one mixed document", () => {
    const reqs = [
      requirement({ id: "R1", text: "Add to cart" }),                     // satisfied
      requirement({ id: "R2", text: "Total is right" }),                  // failed
      requirement({ id: "R3", text: "Search then filter" }),              // partially verified
      requirement({ id: "R4", text: "Results open" }),                    // inconclusive
      requirement({ id: "R5", text: "Sort by date" }),                    // not executed (scheduled, no outcome)
      requirement({ id: "R6", text: "Pay by crypto", support: "unsupported", supportReason: "out of scope" }), // unsupported
      requirement({ id: "R7", text: "Shown plainly", selected: false }),  // excluded
    ];
    const cases = [
      testCase("c1", "R1"), testCase("c2", "R2"),
      testCase("c3a", "R3"), testCase("c3b", "R3"),
      testCase("c4", "R4"), testCase("c5", "R5"), testCase("c6", "R6"),
    ];
    const ran = [{ attempt: 0, kind: "initial" as const, strategy: "s", outcome: "match", explanation: "", durationMs: 1 }];
    const coverage = requirementCoverage(reqs, cases, [
      outcome("c1", "passed", { interpretation: interp("rule"), attempts: ran }),
      outcome("c2", "failed", { interpretation: interp("rule"), attempts: ran }),
      outcome("c3a", "passed", { interpretation: interp("rule"), attempts: ran }),
      outcome("c3b", "unchecked", { interpretation: interp("rule") }),
      outcome("c4", "unchecked", { interpretation: interp("rule"), attempts: ran }),
      // c5 has no outcome → not executed; c6 interprets to nothing → unsupported
    ], { total: 7, unplanned: 0 });
    const v = (id: string) => coverage.rows.find((row) => row.requirementId === id)?.verdict;
    expect(v("R1")).toBe("satisfied");
    expect(v("R2")).toBe("failed");
    expect(v("R3")).toBe("partially_verified");
    expect(v("R4")).toBe("inconclusive");
    expect(v("R5")).toBe("not_executed");
    expect(v("R6")).toBe("unsupported");
    expect(v("R7")).toBe("excluded");
    expect(coverage.satisfied).toBe(1);
    expect(coverage.failed).toBe(1);
    expect(coverage.partiallyVerified).toBe(1);
    expect(coverage.inconclusive).toBe(1);
    expect(coverage.notExecuted).toBe(1);
    expect(coverage.unsupported).toBe(1);
    expect(coverage.excluded).toBe(1);
    expect(coverage.conclusive).toBe(2); // satisfied + failed
    // Every one of the seven is accounted for exactly once.
    expect(
      coverage.satisfied + coverage.failed + coverage.partiallyVerified + coverage.inconclusive +
      coverage.notExecuted + coverage.unsupported + coverage.excluded,
    ).toBe(7);
  });

  it("B8: the PRD denominator is preserved and manually added requirements are reported separately", () => {
    const fromPrd = [
      requirement({ id: "R1", text: "The price is shown" }),
      requirement({ id: "R2", text: "The list can be filtered" }),
    ];
    const added: Requirement = { ...requirement({ id: "ADD1", text: "A reviewer's extra requirement" }), sourceSpans: [] };
    const reqs = [...fromPrd, added];
    const cases = [testCase("c1", "R1"), testCase("cadd", "ADD1")];
    const coverage = requirementCoverage(reqs, cases, [
      outcome("c1", "passed", { interpretation: interp("rule") }),
      outcome("cadd", "passed", { interpretation: interp("rule") }),
    ], { total: 2, unplanned: 0 });
    // The document total stays 2 — the hand-added requirement does not enlarge it.
    expect(coverage.documentTotal).toBe(2);
    expect(coverage.manuallyAdded).toBe(1);
    // Document coverage counts only the two PRD requirements: 1 of 2 satisfied,
    // never 2/3 or 2/2 inflated by the added one.
    expect(coverage.satisfied).toBe(1);
    expect(coverage.conclusiveCoverage).toBeCloseTo(0.5, 5);
    // The added requirement still appears as a row, marked not-from-document.
    expect(coverage.rows.find((row) => row.requirementId === "ADD1")?.fromDocument).toBe(false);
  });

  it("B9: removing or deselecting requirements never shrinks the recorded PRD denominator", () => {
    // Only one PRD requirement survives in the plan, but the document recorded 3.
    const reqs = [requirement({ id: "R1", text: "The price is shown" })];
    const coverage = requirementCoverage(reqs, [testCase("c1", "R1")], [
      outcome("c1", "passed", { interpretation: interp("rule") }),
    ], { total: 3, unplanned: 2 });
    expect(coverage.documentTotal).toBe(3);
    // One satisfied of three recorded — deleting the others cannot read as 100%.
    expect(coverage.conclusiveCoverage).toBeCloseTo(1 / 3, 5);
  });
});

/* --------------------------------- R3 ---------------------------------- */

class ContentPage implements BrowserAdapter {
  readonly kind = "demo-dom";
  readonly #lines: readonly string[];
  constructor(lines: readonly string[]) {
    this.#lines = lines;
  }
  async open(): Promise<void> {}
  async close(): Promise<void> {}
  async reset(): Promise<void> {}
  async measureOverflow(): Promise<{ horizontalOverflowPx: number }> {
    return { horizontalOverflowPx: 0 };
  }
  async captureMasked(): Promise<{ unavailableReason: string }> {
    return { unavailableReason: "no shot in fixture" };
  }
  async settle(): Promise<SettleReport> {
    return { settled: true, waitedMs: 1, reason: "stable" };
  }
  async observe(): Promise<Observation> {
    return {
      origin: "http://fixture.test/",
      viewport: "desktop",
      roles: [],
      controls: [],
      visibleText: this.#lines.join("\n"),
      amountsPaise: [],
      pageState: "Fixture",
      observedAt: new Date().toISOString(),
      headings: [...this.#lines],
      messages: [],
      disabledControls: [],
      cards: [],
      repeatedGroups: [],
      currencyMarks: [],
    };
  }
  async click(): Promise<ActionResult> {
    return { ok: true, observation: await this.observe() };
  }
  async fill(): Promise<ActionResult> {
    return { ok: true, observation: await this.observe() };
  }
  async selectOption(): Promise<ActionResult> {
    return { ok: true, observation: await this.observe() };
  }
}

/** A ranker whose scores the test sets per candidate description substring. */
function rankerFrom(scoreFor: (description: string) => number) {
  return async <T>(_query: string, items: readonly T[], key: (item: T) => string): Promise<readonly Ranked<T>[]> =>
    [...items]
      .map((item) => ({ item, score: scoreFor(key(item)), tied: false }))
      .sort((a, b) => b.score - a.score);
}

// A requirement no deterministic rule matches: no shop word, no search, no
// navigation verb, no validation word. Pre-R3 this was always unsupported.
const paraphrase = requirement({
  id: "R10",
  text: "A first-time arrival can tell what the membership tier includes",
  expected: "The membership tier's contents are plain on the page.",
});

function runnerWith(rank: ReturnType<typeof rankerFrom>) {
  return createCaseRunner({
    adapter: new ContentPage(["Membership tier", "The membership tier includes priority support"]),
    rank,
    policy: { approvedOrigin: "http://fixture.test/", allowedActions: ["observe"] },
    requirements: [paraphrase],
    origin: "http://fixture.test/",
    evidenceTrust: "trusted",
  });
}

describe("requirement generalisation (R3)", () => {
  it("C1: a paraphrase no rule matches is now resolved by meaning, and says it was semantic", async () => {
    // The "read / see content" capability's phrasings score clearly highest.
    const rank = rankerFrom((description) => (LOCATE_EXEMPLARS.has(description) ? 0.72 : 0.12));
    const result: AttemptResult = await runnerWith(rank).attempt(testCase("TC10", "R10"), 0, Date.now() + 20_000);
    // It was interpreted and attempted, not refused as unsupported.
    const code = "diagnostics" in result ? result.diagnostics?.code : undefined;
    expect(code).not.toBe("UNSUPPORTED_INTENT");
    expect(result.interpretation?.source).toBe("semantic");
    expect(result.interpretation?.intent).toBe("locate_content");
  });

  it("C2: an ambiguous requirement — several capabilities equally plausible — is refused, not guessed", async () => {
    // Two capabilities tie at the top: the margin gate refuses.
    const rank = rankerFrom((description) =>
      LOCATE_EXEMPLARS.has(description) || FILTER_EXEMPLARS.has(description) ? 0.7 : 0.1,
    );
    const result: AttemptResult = await runnerWith(rank).attempt(testCase("TC10", "R10"), 0, Date.now() + 20_000);
    expect(result.kind).toBe("blocked");
    expect("diagnostics" in result ? result.diagnostics?.code : undefined).toBe("UNSUPPORTED_INTENT");
    expect(result.interpretation?.source).toBe("none");
  });

  it("C3: a weak best match is refused — a low score is not a resolution", async () => {
    const rank = rankerFrom(() => 0.15); // nothing clears the threshold
    const result: AttemptResult = await runnerWith(rank).attempt(testCase("TC10", "R10"), 0, Date.now() + 20_000);
    expect(result.kind).toBe("blocked");
    expect("diagnostics" in result ? result.diagnostics?.code : undefined).toBe("UNSUPPORTED_INTENT");
    expect(result.interpretation?.source).toBe("none");
  });

  it("C4: a commerce requirement a rule already matches is untouched by the fallback", async () => {
    // If the fallback ever ran here it would be visible as source "semantic";
    // it must not, because the rule resolves first as "rule".
    const commerce = requirement({
      id: "R20",
      text: "Applying the coupon SAVE10 reduces the subtotal",
      expected: "The subtotal drops when SAVE10 is applied.",
    });
    const runner = createCaseRunner({
      adapter: new ContentPage(["Coupon", "Subtotal"]),
      rank: rankerFrom(() => 0.99),
      policy: { approvedOrigin: "http://fixture.test/", allowedActions: ["observe", "apply_coupon"] },
      requirements: [commerce],
      origin: "http://fixture.test/",
      evidenceTrust: "trusted",
    });
    const result = await runner.attempt(testCase("TC20", "R20"), 0, Date.now() + 20_000);
    expect(result.interpretation?.source).toBe("rule");
  });
});
