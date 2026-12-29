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

/**
 * A requirement's coverage verdict, drawn finer than its score status so that
 * each honest state is its own:
 * - `satisfied`      — every case reached an evidence-backed pass, none failed.
 * - `failed`         — at least one case is a confirmed failure.
 * - `partially_verified` — some cases passed, others could not be completed
 *                      (so it is NOT fully verified), none failed.
 * - `inconclusive`   — a case ran but none reached a verdict.
 * - `not_executed`   — a capability applies and a case was scheduled or could
 *                      be, but none actually ran within the budget.
 * - `unsupported`    — no capability applies: decomposition said so, or a case
 *                      interpreted the wording into no action.
 * - `excluded`       — the reviewer deselected it.
 */
export type RequirementVerdict =
  | "satisfied"
  | "failed"
  | "partially_verified"
  | "inconclusive"
  | "not_executed"
  | "unsupported"
  | "excluded";

/** One requirement's journey through the pipeline, for the coverage view. */
export interface RequirementCoverageRow {
  readonly requirementId: string;
  readonly text: string;
  /** True when the requirement came from the PRD (has a source span), not a manual edit. */
  readonly fromDocument: boolean;
  /** Whether a capability was judged to apply at decomposition time. */
  readonly supported: boolean;
  /** How the requirement was interpreted into an action, across its cases. */
  readonly interpretationSource: "rule" | "semantic" | "model" | "none" | "not_run";
  readonly resolvedIntent: string | null;
  readonly cases: number;
  /** Cases that actually ran on the page (reached an attempt). */
  readonly executed: number;
  readonly passed: number;
  readonly failed: number;
  readonly unchecked: number;
  readonly recoveryAttempts: number;
  readonly status: RequirementStatus;
  readonly verdict: RequirementVerdict;
  readonly incompleteReason: string | null;
}

/**
 * Coverage measured several honest ways, each over the document's own total so
 * that leaving a requirement unsupported can never read as higher coverage.
 * Interpretation, execution and conclusive verification are separate questions,
 * and a requirement is conclusive only when every one of its cases reached a
 * verdict — a partly-verified requirement is never counted as fully verified.
 */
export interface CoverageSummary {
  /** The denominator for every ratio: the PRD document's own requirement total. */
  readonly documentTotal: number;
  readonly interpreted: number;
  readonly executed: number;
  readonly conclusive: number;
  readonly satisfied: number;
  readonly failed: number;
  readonly partiallyVerified: number;
  readonly inconclusive: number;
  readonly notExecuted: number;
  readonly unsupported: number;
  readonly excluded: number;
  /** Supported, selected document requirements that did not reach a conclusive verdict. */
  readonly unchecked: number;
  /** Requirements added by hand (no source span); reported apart from document coverage. */
  readonly manuallyAdded: number;
  readonly interpretationCoverage: number | null;
  readonly executionCoverage: number | null;
  readonly conclusiveCoverage: number | null;
  readonly rows: readonly RequirementCoverageRow[];
}

const SOURCE_RANK: Record<"rule" | "semantic" | "model" | "none", number> = {
  model: 3,
  semantic: 2,
  rule: 1,
  none: 0,
};

/**
 * Build the per-requirement coverage and the separate coverage ratios. The
 * denominator is the document's own total throughout; unsupported requirements
 * are counted, never dropped, so coverage cannot be inflated by excluding them.
 */
export function requirementCoverage(
  requirements: readonly Requirement[],
  cases: readonly TestCase[],
  outcomes: readonly Outcome[],
  coverage?: DocumentCoverage,
): CoverageSummary {
  const byCase = new Map(outcomes.map((outcome) => [outcome.caseId, outcome]));
  const rows: RequirementCoverageRow[] = [];

  for (const requirement of requirements) {
    const linked = cases.filter(
      (testCase) => testCase.selected && testCase.requirementIds.includes(requirement.id),
    );
    const score = scoreRequirement(requirement, cases, byCase);

    let executed = 0;
    let recoveryAttempts = 0;
    let bestSource: "rule" | "semantic" | "model" | "none" | null = null;
    let resolvedIntent: string | null = null;
    for (const testCase of linked) {
      const outcome = byCase.get(testCase.id);
      if (outcome === undefined) continue;
      const attempts = outcome.attempts ?? [];
      const ran = outcome.status !== "unchecked" || attempts.length > 0;
      if (ran) executed += 1;
      // Recoveries are the attempts after the first; the confirmation repeat is
      // not a recovery, so only "recovery" rows are counted.
      recoveryAttempts += attempts.filter((attempt) => attempt.kind === "recovery").length;
      const source = outcome.interpretation?.source;
      if (source !== undefined && (bestSource === null || SOURCE_RANK[source] > SOURCE_RANK[bestSource])) {
        bestSource = source;
        resolvedIntent = outcome.interpretation?.intent ?? null;
      }
    }

    const supported = requirement.support !== "unsupported";
    const ranAny = executed > 0;
    // "none" is recorded only when a case genuinely interpreted the wording into
    // no action. A scheduled case that never ran leaves bestSource null, and
    // that is "not_run" — never conflated with "no capability applies".
    const interpretationSource: RequirementCoverageRow["interpretationSource"] =
      bestSource ?? (ranAny ? "none" : "not_run");
    // Unsupported means no capability applies: either decomposition said so, or
    // a case interpreted the requirement and resolved to no action at all. A
    // case that was merely never executed does NOT make a requirement unsupported.
    const unsupported = !supported || bestSource === "none";
    const fromDocument = requirement.sourceSpans.length > 0;

    let verdict: RequirementVerdict;
    let incompleteReason: string | null = null;
    if (!requirement.selected || score.status === "excluded") {
      verdict = "excluded";
    } else if (unsupported) {
      verdict = "unsupported";
      incompleteReason = supported
        ? "No capability matched this requirement's wording, so no action was attempted."
        : requirement.supportReason;
    } else if (score.failed > 0) {
      verdict = "failed";
    } else if (score.passed > 0 && score.unchecked === 0) {
      verdict = "satisfied";
    } else if (score.passed > 0) {
      // Some cases passed, others could not be completed: not fully verified.
      verdict = "partially_verified";
      incompleteReason = `Only ${String(score.passed)} of ${String(linked.length)} cases reached a verdict; the rest could not be completed.`;
    } else if (ranAny) {
      verdict = "inconclusive";
      incompleteReason = "A case ran but no evidence-backed verdict was reached.";
    } else {
      verdict = "not_executed";
      incompleteReason =
        linked.length === 0
          ? "No case was planned for this requirement within the run's budget."
          : "A case was scheduled for this requirement but did not run.";
    }

    rows.push({
      requirementId: requirement.id,
      text: requirement.text,
      fromDocument,
      supported,
      interpretationSource,
      resolvedIntent,
      cases: linked.length,
      executed,
      passed: score.passed,
      failed: score.failed,
      unchecked: score.unchecked,
      recoveryAttempts,
      status: score.status,
      verdict,
      incompleteReason,
    });
  }

  // The denominator is the PRD's own total, fixed at extraction and never moved
  // by a manual add, remove, deselect or edit. It falls back to the count of
  // requirements that still carry a source span only when no document total was
  // recorded. Manually added requirements are reported separately and never
  // enlarge this denominator.
  const originals = requirements.filter((requirement) => requirement.sourceSpans.length > 0);
  const documentTotal = coverage?.total ?? originals.length;

  // Coverage ratios are over the PRD document only; manually added requirements
  // are counted apart so they can neither inflate nor dilute document coverage.
  const documentRows = rows.filter((row) => row.fromDocument);
  const count = (predicate: (row: RequirementCoverageRow) => boolean): number =>
    documentRows.filter(predicate).length;

  const interpreted = count(
    (row) =>
      row.interpretationSource === "rule" ||
      row.interpretationSource === "semantic" ||
      row.interpretationSource === "model",
  );
  const executed = count((row) => row.executed > 0);
  const satisfied = count((row) => row.verdict === "satisfied");
  const failed = count((row) => row.verdict === "failed");
  const partiallyVerified = count((row) => row.verdict === "partially_verified");
  const inconclusive = count((row) => row.verdict === "inconclusive");
  const notExecuted = count((row) => row.verdict === "not_executed");
  const unsupportedCount = count((row) => row.verdict === "unsupported");
  const excluded = count((row) => row.verdict === "excluded");
  const conclusive = satisfied + failed;
  const manuallyAdded = rows.length - documentRows.length;

  return {
    documentTotal,
    interpreted,
    executed,
    conclusive,
    satisfied,
    failed,
    partiallyVerified,
    inconclusive,
    notExecuted,
    unsupported: unsupportedCount,
    excluded,
    // Legacy roll-up for the summary line: supported, selected requirements that
    // did not reach a conclusive verdict.
    unchecked: partiallyVerified + inconclusive + notExecuted,
    manuallyAdded,
    interpretationCoverage: ratio(interpreted, documentTotal),
    executionCoverage: ratio(executed, documentTotal),
    conclusiveCoverage: ratio(conclusive, documentTotal),
    rows,
  };
}
