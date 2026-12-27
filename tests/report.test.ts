import { describe, expect, it } from "vitest";
import {
  buildReport,
  compareRuns,
  executiveSummary,
  formatPercent,
  groupDefects,
  scoreRun,
  wordCount,
  type Outcome,
  type Requirement,
  type ReportSnapshot,
  type RunEvent,
  type TestCase,
} from "@shipcheck/core";

function requirement(id: string, patch: Partial<Requirement> = {}): Requirement {
  return {
    id,
    sourceSpans: [{ page: 1, sourceId: id, text: `source ${id}` }],
    text: `Requirement ${id}`,
    feature: "checkout",
    category: "business_rules",
    precondition: "",
    expected: "an observable result",
    constraints: [],
    assumptions: [],
    support: "supported",
    supportReason: "",
    mandatory: false,
    selected: true,
    ...patch,
  };
}

function testCase(id: string, requirementIds: string[], patch: Partial<TestCase> = {}): TestCase {
  return {
    id,
    requirementIds,
    title: `Case ${id}`,
    type: "positive",
    category: "business_rules",
    viewport: "desktop",
    preconditions: ["Start with an empty cart"],
    allowedSteps: ["Apply SAVE10 at checkout"],
    expectedOutcome: "the discount is capped",
    selected: true,
    source: "approved",
    ...patch,
  };
}

function outcome(caseId: string, patch: Partial<Outcome> = {}): Outcome {
  return {
    caseId,
    status: "failed",
    expected: "₹200 off a subtotal of ₹3,000",
    observed: "₹300 off",
    durationMs: 1200,
    retries: 0,
    confirmed: true,
    explanation: "The same mismatch appeared again from a clean state.",
    ...patch,
  };
}

function event(caseId: string, patch: Partial<RunEvent> = {}): RunEvent {
  return {
    runId: "run-1",
    sequence: 1,
    caseId,
    state: "running",
    at: "2026-12-27T09:00:00.000Z",
    action: `Working through ${caseId}`,
    attempt: 0,
    kind: "action",
    ...patch,
  };
}

function report(patch: Partial<Parameters<typeof buildReport>[0]> = {}): ReportSnapshot {
  return buildReport({
    runId: "run-1",
    runNumber: 1,
    projectName: "VoltCart",
    mode: "demo",
    origin: "https://example.test",
    state: "finished",
    startedAt: "2026-12-27T09:00:00.000Z",
    finishedAt: "2026-12-27T09:02:36.000Z",
    durationMs: 156_000,
    requirements: [requirement("R01")],
    cases: [testCase("TC01", ["R01"])],
    outcomes: [outcome("TC01")],
    events: [event("TC01")],
    ...patch,
  });
}

describe("defect grouping", () => {
  it("groups two cases with the same symptom and keeps a distinct one apart", () => {
    const cases = [
      testCase("TC01", ["R01"]),
      testCase("TC02", ["R01"], { viewport: "mobile" }),
      testCase("TC03", ["R02"], { category: "form_validation", title: "Reject invalid email" }),
    ];
    const outcomes = [
      outcome("TC01"),
      outcome("TC02"),
      outcome("TC03", { expected: "the entry is refused", observed: "the entry was accepted" }),
    ];
    const defects = groupDefects(cases, outcomes, [event("TC01", { status: "failed" })]);
    expect(defects).toHaveLength(2);
    const grouped = defects.find((defect) => defect.caseIds.length === 2);
    expect(grouped?.caseIds).toEqual(["TC01", "TC02"]);
    expect(grouped?.viewports).toEqual(["desktop", "mobile"]);
    expect(defects.flatMap((defect) => defect.caseIds)).toHaveLength(3);
  });

  it("labels a wrong amount of money high and a form slip medium", () => {
    const defects = groupDefects(
      [testCase("TC01", ["R01"]), testCase("TC03", ["R02"], { category: "form_validation" })],
      [
        outcome("TC01"),
        outcome("TC03", { expected: "the entry is refused", observed: "the entry was accepted" }),
      ],
      [],
    );
    expect(defects.map((defect) => defect.severity)).toEqual(["high", "medium"]);
    expect(defects[0]?.reproductionSteps.length).toBeGreaterThan(1);
  });

  it("explains a missing screenshot instead of leaving the panel blank", () => {
    const [defect] = groupDefects([testCase("TC01", ["R01"])], [outcome("TC01")], []);
    expect(defect?.evidenceRefs).toEqual([]);
    expect(defect?.evidenceUnavailableReason).toMatch(/no screenshot/i);
  });
});

describe("executive summary", () => {
  it("stays inside 100 words and drops whole sentences rather than cutting one", () => {
    const scores = scoreRun(
      Array.from({ length: 12 }, (_, index) => requirement(`R${index}`)),
      Array.from({ length: 12 }, (_, index) => testCase(`TC${index}`, [`R${index}`])),
      Array.from({ length: 12 }, (_, index) =>
        outcome(`TC${index}`, { status: index < 4 ? "passed" : "failed" }),
      ),
    );
    const longTitle = `a very long defect title ${"word ".repeat(40)}`.trim();
    const defects = groupDefects(
      [testCase("TC01", ["R01"], { title: longTitle })],
      [outcome("TC01", { observed: longTitle })],
      [],
    );
    const summary = executiveSummary({
      projectName: "VoltCart",
      scores,
      defects,
      unchecked: [],
      cancelled: true,
    });
    expect(wordCount(summary)).toBeLessThanOrEqual(100);
    expect(summary).not.toMatch(/…|\.\.\./u);
    expect(summary.endsWith(".")).toBe(true);
    // The qualification about the cancelled run survives; the long defect line is dropped whole.
    expect(summary).toContain("cancelled");
  });

  it("never offers a release verdict", () => {
    expect(report().summary).not.toMatch(/ship|release|go\/no-go|ready to launch|safe to/i);
  });
});

describe("report snapshot", () => {
  it("reconciles every tab against the same figures", () => {
    const requirements = [requirement("R01"), requirement("R02"), requirement("R03")];
    const cases = [
      testCase("TC01", ["R01"]),
      testCase("TC02", ["R02"]),
      testCase("TC03", ["R03"]),
    ];
    const outcomes = [
      outcome("TC01", { status: "passed", expected: "a", observed: "a", confirmed: false }),
      outcome("TC02"),
      outcome("TC03", { status: "unchecked", explanation: "The prerequisite was blocked." }),
    ];
    const snapshot = report({ requirements, cases, outcomes, events: cases.map((c) => event(c.id)) });

    expect(snapshot.scores.scheduledCases).toBe(3);
    expect(snapshot.cases.filter((item) => item.status === "failed")).toHaveLength(
      snapshot.scores.failedCases,
    );
    expect(snapshot.unchecked).toHaveLength(snapshot.scores.uncheckedCases);
    expect(snapshot.defects.flatMap((defect) => defect.caseIds)).toEqual(["TC02"]);
    expect(
      snapshot.severity.high + snapshot.severity.medium + snapshot.severity.low,
    ).toBe(snapshot.defects.length);
    expect(snapshot.categories.reduce((total, item) => total + item.total, 0)).toBe(3);
    const failedRequirement = snapshot.requirements.find((item) => item.id === "R02");
    expect(failedRequirement?.status).toBe("failed");
    expect(failedRequirement?.defectIds).toEqual([snapshot.defects[0]?.id]);
    expect(snapshot.unchecked[0]?.reason).toBe("The prerequisite was blocked.");
  });

  it("counts a requirement with no test as unchecked, never as credit", () => {
    const snapshot = report({
      requirements: [requirement("R01"), requirement("R99")],
      cases: [testCase("TC01", ["R01"])],
      outcomes: [outcome("TC01", { status: "passed" })],
    });
    expect(snapshot.scores.satisfied).toBe(1);
    expect(snapshot.scores.uncheckedRequirements).toBe(1);
    expect(formatPercent(snapshot.scores.approvedScope)).toBe("50%");
  });

  it("keeps an item added by hand out of the PRD denominator", () => {
    const snapshot = report({
      requirements: [requirement("R01"), requirement("N01", { sourceSpans: [] })],
      cases: [testCase("TC01", ["R01"]), testCase("TC02", ["N01"])],
      outcomes: [
        outcome("TC01", { status: "passed" }),
        outcome("TC02", { status: "passed" }),
      ],
    });
    expect(snapshot.scores.originalCount).toBe(1);
    expect(formatPercent(snapshot.scores.prdFulfilment)).toBe("100%");
    expect(formatPercent(snapshot.scores.approvedScope)).toBe("100%");
    expect(snapshot.requirements.find((item) => item.id === "N01")?.origin).toBe("added");
  });

  it("shows no finished credit for a cancelled run", () => {
    const snapshot = report({
      state: "cancelled",
      cases: [testCase("TC01", ["R01"]), testCase("TC02", ["R01"])],
      outcomes: [outcome("TC01", { status: "passed" })],
    });
    expect(snapshot.state).toBe("cancelled");
    expect(snapshot.scores.verificationCoverage).toBe(0.5);
    expect(snapshot.summary).toContain("cancelled");
  });
});

describe("comparison with the previous run", () => {
  it("compares only like cases and reports scope changes separately", () => {
    const first = report({
      requirements: [requirement("R01"), requirement("R02")],
      cases: [testCase("TC01", ["R01"]), testCase("TC02", ["R02"])],
      outcomes: [outcome("TC01", { status: "passed" }), outcome("TC02")],
    });
    const second = report({
      runNumber: 2,
      requirements: [requirement("R01"), requirement("R02"), requirement("R03")],
      cases: [
        testCase("TC01", ["R01"]),
        testCase("TC02", ["R02"]),
        testCase("TC03", ["R03"]),
      ],
      outcomes: [
        outcome("TC01", { status: "passed" }),
        outcome("TC02", { status: "passed" }),
        outcome("TC03"),
      ],
      previous: first,
    });
    const comparison = second.comparison;
    expect(comparison?.improved).toEqual(["TC02"]);
    expect(comparison?.unchanged).toEqual(["TC01"]);
    expect(comparison?.comparedCaseIds).not.toContain("TC03");
    expect(comparison?.scopeChanges.join(" ")).toMatch(/1 test\(s\) added/);
  });

  it("never counts an older result as freshly tested", () => {
    const first = report({ outcomes: [outcome("TC01", { status: "passed" })] });
    const comparison = compareRuns(first, { cases: first.cases, requirements: first.requirements }, [
      "TC01",
    ]);
    expect(comparison.comparedCaseIds).toEqual([]);
    expect(comparison.staleCaseIds).toEqual(["TC01"]);
  });

  it("marks an edited requirement as not comparable", () => {
    const first = report();
    const second = report({
      runNumber: 2,
      requirements: [requirement("R01", { text: "Requirement R01, reworded" })],
      previous: first,
    });
    expect(second.comparison?.scopeChanges.join(" ")).toMatch(/requirement\(s\) edited/);
  });
});
