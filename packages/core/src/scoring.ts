import type { Outcome, Requirement, TestCase } from "./contracts.js";

export type RequirementStatus = "satisfied" | "failed" | "unchecked" | "excluded";

export interface RequirementScore {
  readonly requirementId: string;
  readonly status: RequirementStatus;
  readonly passed: number;
  readonly failed: number;
  readonly unchecked: number;
}

/**
 * A confirmed failure dominates. Otherwise a requirement is satisfied only when it
 * has at least one meaningful check and no incomplete coverage. Missing coverage is
 * never credit.
 */
export function scoreRequirement(
  requirement: Requirement,
  cases: readonly TestCase[],
  outcomes: ReadonlyMap<string, Outcome>,
): RequirementScore {
  const linked = cases.filter((testCase) => testCase.requirementIds.includes(requirement.id));
  if (!requirement.selected) {
    return { requirementId: requirement.id, status: "excluded", passed: 0, failed: 0, unchecked: 0 };
  }
  let passed = 0;
  let failed = 0;
  let unchecked = 0;
  for (const testCase of linked) {
    if (!testCase.selected) continue;
    const outcome = outcomes.get(testCase.id);
    if (outcome === undefined) {
      unchecked += 1;
      continue;
    }
    if (outcome.status === "passed") passed += 1;
    else if (outcome.status === "failed") failed += 1;
    else unchecked += 1;
  }
  const status: RequirementStatus =
    failed > 0 ? "failed" : passed > 0 && unchecked === 0 ? "satisfied" : "unchecked";
  return { requirementId: requirement.id, status, passed, failed, unchecked };
}

/**
 * What the document itself held, recorded at extraction and carried with the
 * plan from then on. It is the denominator for document fulfilment, and it
 * does not move when the reviewer edits, merges, deselects or deletes a
 * requirement, or when the execution budget leaves some of them unplanned.
 */
export interface DocumentCoverage {
  /** Every requirement the document holds, read or not. */
  readonly total: number;
  /** Requirements the document holds that the budget did not plan. */
  readonly unplanned: number;
}

export interface RunScores {
  /** Satisfied approved requirements over approved requirements. */
  readonly approvedScope: number | null;
  /**
   * Satisfied original requirements over every requirement the document holds.
   * Three requirements left out of an eighteen-item document can never read as
   * complete fulfilment, however many of the other fifteen passed.
   */
  readonly prdFulfilment: number | null;
  /** Every requirement the document holds. The fulfilment denominator. */
  readonly documentTotal: number;
  /**
   * Requirements the document holds that are not in the plan at all, because
   * the budget did not reach them or the reviewer removed them.
   */
  readonly documentUnaddressed: number;
  /** Satisfied requirements that came from the PDF rather than from an edit. */
  readonly satisfiedOriginals: number;
  readonly approvedCount: number;
  readonly originalCount: number;
  readonly excludedCount: number;
  readonly satisfied: number;
  readonly failed: number;
  readonly uncheckedRequirements: number;
  /** passed / (passed + failed); null when nothing was verified. */
  readonly verifiedPassRate: number | null;
  /** (passed + failed) / scheduled cases. */
  readonly verificationCoverage: number | null;
  /** passed / scheduled cases. Never labelled as the pass rate. */
  readonly shareOfScheduledPassed: number | null;
  readonly scheduledCases: number;
  readonly passedCases: number;
  readonly failedCases: number;
  readonly uncheckedCases: number;
}

function ratio(numerator: number, denominator: number): number | null {
  return denominator === 0 ? null : numerator / denominator;
}

export function scoreRun(
  requirements: readonly Requirement[],
  cases: readonly TestCase[],
  outcomes: readonly Outcome[],
  coverage?: DocumentCoverage,
): RunScores {
  const byCase = new Map(outcomes.map((outcome) => [outcome.caseId, outcome]));
  const scores = requirements.map((requirement) => scoreRequirement(requirement, cases, byCase));

  const byRequirement = new Map(scores.map((score) => [score.requirementId, score]));
  // An item typed in by hand has no source span, so it counts towards the
  // approved scope only. The PRD score keeps its own, stable denominator.
  const originals = requirements.filter((requirement) => requirement.sourceSpans.length > 0);
  const satisfiedOriginals = originals.filter(
    (requirement) => byRequirement.get(requirement.id)?.status === "satisfied",
  ).length;
  // The document's own total, where extraction recorded it. Without it the
  // denominator would be whatever survived editing, so deleting the three
  // requirements that could not be checked would read as full fulfilment.
  // `max` guards a record whose total predates this field or was written
  // before a reviewer added requirements of their own.
  const documentTotal = Math.max(coverage?.total ?? originals.length, originals.length);

  const approved = scores.filter((score) => score.status !== "excluded");
  const satisfied = approved.filter((score) => score.status === "satisfied").length;
  const failed = approved.filter((score) => score.status === "failed").length;
  const uncheckedRequirements = approved.filter((score) => score.status === "unchecked").length;

  const scheduled = cases.filter((testCase) => testCase.selected);
  let passedCases = 0;
  let failedCases = 0;
  for (const testCase of scheduled) {
    const outcome = byCase.get(testCase.id);
    if (outcome?.status === "passed") passedCases += 1;
    else if (outcome?.status === "failed") failedCases += 1;
  }
  const uncheckedCases = scheduled.length - passedCases - failedCases;
  const verified = passedCases + failedCases;

  return {
    approvedScope: ratio(satisfied, approved.length),
    prdFulfilment: ratio(satisfiedOriginals, documentTotal),
    documentTotal,
    documentUnaddressed: documentTotal - originals.length,
    approvedCount: approved.length,
    originalCount: originals.length,
    excludedCount: requirements.length - approved.length,
    satisfied,
    satisfiedOriginals,
    failed,
    uncheckedRequirements,
    verifiedPassRate: ratio(passedCases, verified),
    verificationCoverage: ratio(verified, scheduled.length),
    shareOfScheduledPassed: ratio(passedCases, scheduled.length),
    scheduledCases: scheduled.length,
    passedCases,
    failedCases,
    uncheckedCases,
  };
}

/** Rounds for display only, and shows "N/A" for a zero denominator. */
export function formatPercent(value: number | null, decimals = 0): string {
  if (value === null) return "N/A";
  return `${(value * 100).toFixed(decimals)}%`;
}
