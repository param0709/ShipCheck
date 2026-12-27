import { describe, expect, it } from "vitest";
import {
  formatPercent,
  scoreRun,
  type Outcome,
  type Requirement,
  type TestCase,
} from "@shipcheck/core";

function requirement(id: string, selected = true): Requirement {
  return {
    id,
    sourceSpans: [{ page: 1, sourceId: id, text: `source ${id}` }],
    text: `Requirement ${id}`,
    feature: "cart",
    category: "functional",
    precondition: "",
    expected: "something observable",
    constraints: [],
    assumptions: [],
    support: "supported",
    supportReason: "",
    mandatory: false,
    selected,
  };
}

function testCase(id: string, requirementIds: string[]): TestCase {
  return {
    id,
    requirementIds,
    title: `Case ${id}`,
    type: "positive",
    category: "functional",
    viewport: "desktop",
    preconditions: [],
    allowedSteps: [],
    expectedOutcome: "observable result",
    selected: true,
    source: "approved",
  };
}

function outcome(caseId: string, status: Outcome["status"]): Outcome {
  return {
    caseId,
    status,
    expected: "x",
    observed: "y",
    durationMs: 100,
    retries: 0,
    confirmed: status === "failed",
    explanation: "",
  };
}

describe("scoring", () => {
  it("matches the documented 10-requirement example", () => {
    const requirements = Array.from({ length: 10 }, (_, index) =>
      requirement(`R${String(index + 1).padStart(2, "0")}`),
    );
    const cases = requirements.map((item, index) => testCase(`TC${index}`, [item.id]));
    const outcomes = cases.map((item, index) =>
      outcome(item.id, index < 7 ? "passed" : index < 9 ? "failed" : "unchecked"),
    );
    const scores = scoreRun(requirements, cases, outcomes);
    expect(formatPercent(scores.approvedScope)).toBe("70%");
    expect(formatPercent(scores.prdFulfilment)).toBe("70%");
  });

  it("matches the documented 20-case example", () => {
    const requirements = [requirement("R01")];
    const cases = Array.from({ length: 20 }, (_, index) => testCase(`TC${index}`, ["R01"]));
    const outcomes = cases.map((item, index) =>
      outcome(item.id, index < 16 ? "passed" : index < 19 ? "failed" : "unchecked"),
    );
    const scores = scoreRun(requirements, cases, outcomes);
    expect(formatPercent(scores.shareOfScheduledPassed)).toBe("80%");
    expect(formatPercent(scores.verifiedPassRate, 2)).toBe("84.21%");
    expect(formatPercent(scores.verificationCoverage)).toBe("95%");
  });

  it("separates approved scope from PRD fulfilment when requirements are excluded", () => {
    const requirements = Array.from({ length: 15 }, (_, index) =>
      requirement(`R${index}`, index < 10),
    );
    const cases = requirements.slice(0, 10).map((item, index) => testCase(`TC${index}`, [item.id]));
    const outcomes = cases.map((item, index) => outcome(item.id, index < 8 ? "passed" : "failed"));
    const scores = scoreRun(requirements, cases, outcomes);
    expect(formatPercent(scores.approvedScope)).toBe("80%");
    expect(formatPercent(scores.prdFulfilment, 2)).toBe("53.33%");
    expect(scores.excludedCount).toBe(5);
  });

  it("lets a failure dominate and never credits incomplete coverage", () => {
    const requirements = [requirement("R01"), requirement("R02")];
    const cases = [
      testCase("TC1", ["R01"]),
      testCase("TC2", ["R01"]),
      testCase("TC3", ["R02"]),
      testCase("TC4", ["R02"]),
    ];
    const outcomes = [
      outcome("TC1", "passed"),
      outcome("TC2", "failed"),
      outcome("TC3", "passed"),
      outcome("TC4", "unchecked"),
    ];
    const scores = scoreRun(requirements, cases, outcomes);
    expect(scores.failed).toBe(1);
    expect(scores.uncheckedRequirements).toBe(1);
    expect(scores.satisfied).toBe(0);
  });

  it("shows N/A rather than a zero-denominator percentage", () => {
    const scores = scoreRun([requirement("R01")], [testCase("TC1", ["R01"])], []);
    expect(formatPercent(scores.verifiedPassRate)).toBe("N/A");
    expect(scores.uncheckedCases).toBe(1);
  });
});
