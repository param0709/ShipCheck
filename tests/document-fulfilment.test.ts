import { describe, expect, it } from "vitest";
import {
  MAX_REQUIREMENTS,
  extractRequirements,
  formatPercent,
  scoreRun,
  type Outcome,
  type Requirement,
  type TestCase,
} from "@shipcheck/core";

/**
 * A document's fulfilment is measured against the document. These tests exist
 * because it was measured against whatever survived the reviewer's editing, so
 * an eighteen-item PRD with three items left out and fifteen passes read as
 * complete.
 */

function caseFor(requirementId: string, selected = true): TestCase {
  return {
    id: `C-${requirementId}`,
    requirementIds: [requirementId],
    title: `Check ${requirementId}`,
    type: "positive",
    category: "functional",
    viewport: "desktop",
    preconditions: [],
    allowedSteps: [],
    expectedOutcome: "It works.",
    selected,
    source: "approved",
  };
}

function passed(requirementId: string): Outcome {
  return {
    caseId: `C-${requirementId}`,
    status: "passed",
    expected: "It works.",
    observed: "It worked.",
    retries: 0,
    startedAt: new Date(0).toISOString(),
    finishedAt: new Date(1000).toISOString(),
  };
}

const eighteen = Array.from(
  { length: 18 },
  (_, index) => `${String(index + 1)}. Rule ${String(index + 1)} is shown on the page.`,
).join("\n");

describe("an omitted requirement is never credited", () => {
  it("reads fifteen of eighteen as fifteen of eighteen", () => {
    const extraction = extractRequirements([{ page: 1, text: eighteen }]);
    expect(extraction.requirements).toHaveLength(MAX_REQUIREMENTS);
    expect(extraction.overflow).toHaveLength(3);

    const cases = extraction.requirements.map((requirement) => caseFor(requirement.id));
    const outcomes = extraction.requirements.map((requirement) => passed(requirement.id));
    const scores = scoreRun(extraction.requirements, cases, outcomes, {
      total: extraction.documentTotal,
      unplanned: extraction.overflow.length,
    });

    // Every planned case passed, so the approved scope is complete.
    expect(scores.approvedScope).toBe(1);
    // The document is not, and must not say it is.
    expect(scores.documentTotal).toBe(18);
    expect(scores.prdFulfilment).toBeCloseTo(15 / 18, 5);
    expect(formatPercent(scores.prdFulfilment)).not.toBe("100%");
    expect(scores.documentUnaddressed).toBe(3);
  });

  const mutations: readonly {
    readonly label: string;
    readonly apply: (requirements: readonly Requirement[]) => readonly Requirement[];
    readonly satisfied: number;
  }[] = [
    {
      label: "a requirement the reviewer deleted",
      apply: (requirements) => requirements.slice(0, 14),
      satisfied: 14,
    },
    {
      label: "a requirement the reviewer deselected",
      apply: (requirements) =>
        requirements.map((requirement, index) =>
          index === 0 ? { ...requirement, selected: false } : requirement,
        ),
      satisfied: 14,
    },
    {
      label: "two requirements the reviewer merged into one",
      apply: (requirements) => [
        {
          ...(requirements[0] as Requirement),
          sourceSpans: [
            ...(requirements[0]?.sourceSpans ?? []),
            ...(requirements[1]?.sourceSpans ?? []),
          ],
        },
        ...requirements.slice(2),
      ],
      satisfied: 14,
    },
  ];

  for (const mutation of mutations) {
    it(`keeps the denominator at eighteen after ${mutation.label}`, () => {
      const extraction = extractRequirements([{ page: 1, text: eighteen }]);
      const requirements = mutation.apply(extraction.requirements);
      const cases = requirements.map((requirement) => caseFor(requirement.id));
      const outcomes = requirements
        .filter((requirement) => requirement.selected)
        .map((requirement) => passed(requirement.id));
      const scores = scoreRun(requirements, cases, outcomes, {
        total: extraction.documentTotal,
        unplanned: extraction.overflow.length,
      });

      expect(scores.documentTotal).toBe(18);
      expect(scores.satisfiedOriginals).toBe(mutation.satisfied);
      expect(scores.prdFulfilment).toBeCloseTo(mutation.satisfied / 18, 5);
      expect(formatPercent(scores.prdFulfilment)).not.toBe("100%");
    });
  }

  it("still reaches complete fulfilment when every requirement really is satisfied", () => {
    const text = Array.from(
      { length: 4 },
      (_, index) => `${String(index + 1)}. Rule ${String(index + 1)} is shown on the page.`,
    ).join("\n");
    const extraction = extractRequirements([{ page: 1, text }]);
    const cases = extraction.requirements.map((requirement) => caseFor(requirement.id));
    const outcomes = extraction.requirements.map((requirement) => passed(requirement.id));
    const scores = scoreRun(extraction.requirements, cases, outcomes, {
      total: extraction.documentTotal,
      unplanned: 0,
    });
    expect(scores.prdFulfilment).toBe(1);
    expect(scores.documentUnaddressed).toBe(0);
  });

  it("does not credit a requirement typed in by hand towards the document", () => {
    const extraction = extractRequirements([
      { page: 1, text: "1. Rule one is shown.\n2. Rule two is shown." },
    ]);
    const byHand: Requirement = {
      ...(extraction.requirements[0] as Requirement),
      id: "N01",
      sourceSpans: [],
    };
    const requirements = [...extraction.requirements, byHand];
    const cases = requirements.map((requirement) => caseFor(requirement.id));
    const outcomes = requirements.map((requirement) => passed(requirement.id));
    const scores = scoreRun(requirements, cases, outcomes, {
      total: extraction.documentTotal,
      unplanned: 0,
    });
    expect(scores.documentTotal).toBe(2);
    expect(scores.prdFulfilment).toBe(1);
    expect(scores.approvedCount).toBe(3);
  });

  it("never credits an unverified requirement, whatever the denominator", () => {
    const extraction = extractRequirements([
      { page: 1, text: "1. Rule one is shown.\n2. Rule two is shown." },
    ]);
    const cases = extraction.requirements.map((requirement) => caseFor(requirement.id));
    // Only the first ran.
    const scores = scoreRun(extraction.requirements, cases, [passed("R01")], {
      total: extraction.documentTotal,
      unplanned: 0,
    });
    expect(scores.satisfied).toBe(1);
    expect(scores.uncheckedRequirements).toBe(1);
    expect(scores.prdFulfilment).toBeCloseTo(0.5, 5);
  });
});
