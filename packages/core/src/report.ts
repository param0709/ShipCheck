import type {
  Defect,
  Diagnostics,
  ModelUsage,
  Outcome,
  Requirement,
  RunEvent,
  TestCase,
  Viewport,
} from "./contracts.js";
import { accountAttempts, describeAttemptCounts, type AttemptAccounting } from "./diagnostics.js";
import {
  requirementCoverage,
  scoreRequirement,
  scoreRun,
  type CoverageSummary,
  type DocumentCoverage,
  type RequirementStatus,
  type RunScores,
} from "./scoring.js";

/**
 * One report snapshot, built once from measured data and shared by the screen,
 * the assistant and the export. Nothing downstream recomputes a figure, so the
 * three can never disagree.
 */
export interface ReportSnapshot {
  readonly runId: string;
  readonly runNumber: number;
  readonly projectName: string;
  readonly mode: "demo" | "external";
  readonly origin: string;
  readonly state: "finished" | "cancelled";
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly durationMs: number;
  readonly scores: RunScores;
  readonly requirements: readonly ReportRequirement[];
  readonly cases: readonly ReportCase[];
  readonly defects: readonly ReportDefect[];
  readonly unchecked: readonly UncheckedEntry[];
  readonly severity: SeverityCounts;
  readonly categories: readonly CategoryPerformance[];
  readonly summary: string;
  readonly comparison: ReportComparison | null;
  /** Requirement-level coverage, measured several honest ways. */
  readonly coverage: CoverageSummary;
  /** How much the run leaned on a model provider and on local inference. */
  readonly modelUsage: ModelUsage | null;
}

export interface ReportRequirement {
  readonly id: string;
  readonly text: string;
  readonly category: Requirement["category"];
  readonly feature: string;
  readonly linkedCases: number;
  readonly passed: number;
  readonly failed: number;
  readonly unchecked: number;
  readonly status: RequirementStatus;
  readonly defectIds: readonly string[];
  readonly source: string;
  readonly origin: "prd" | "added";
  readonly assumptions: readonly string[];
}

export interface ReportCase {
  readonly id: string;
  readonly title: string;
  readonly requirementIds: readonly string[];
  readonly category: TestCase["category"];
  readonly type: TestCase["type"];
  readonly viewport: Viewport;
  readonly expected: string;
  readonly actual: string;
  readonly status: "passed" | "failed" | "unchecked" | "not_run";
  readonly durationMs: number;
  readonly steps: readonly string[];
  readonly evidenceRef: string | null;
  readonly evidenceUnavailableReason: string | null;
  /**
   * Recovery passes only, and null where a record is too old to say. The first
   * attempt is never one of them.
   */
  readonly recoveryAttempts: number | null;
  /** Every pass over the case, the first and any confirmation included, or null. */
  readonly totalAttempts: number | null;
  /** The one authoritative split, which every surface prints from. */
  readonly attempts: AttemptAccounting;
  /** The sentence every surface prints about those attempts, word for word. */
  readonly attemptSummary: string;
  readonly log: readonly RunEvent[];
  readonly defectIds: readonly string[];
  readonly explanation: string;
  readonly stale: boolean;
  /** Why this case did not reach a verdict, when it did not. */
  readonly diagnostics: Diagnostics | null;
}

export interface ReportDefect extends Defect {
  readonly viewports: readonly Viewport[];
  readonly firstSeenAt: string;
  readonly expected: string;
  readonly observed: string;
  readonly confirmed: boolean;
  readonly evidenceUnavailableReason: string | null;
}

export interface UncheckedEntry {
  readonly caseId: string;
  readonly title: string;
  readonly requirementIds: readonly string[];
  readonly viewport: Viewport;
  readonly reason: string;
  readonly recoveryAttempts: number | null;
  readonly totalAttempts: number | null;
  readonly attempts: AttemptAccounting;
  readonly attemptSummary: string;
  readonly lastEvidenceRef: string | null;
  /** Why no screenshot is shown, whether the policy withheld it or none was taken. */
  readonly evidenceUnavailableReason: string | null;
  readonly dependencies: readonly string[];
  readonly history: readonly string[];
  /**
   * The structured account of where this check stopped: stage, code, the page
   * as it was, every attempt in order, and the evidence that was kept.
   */
  readonly diagnostics: Diagnostics | null;
}

export interface SeverityCounts {
  readonly high: number;
  readonly medium: number;
  readonly low: number;
}

export interface CategoryPerformance {
  readonly category: TestCase["category"];
  readonly total: number;
  readonly passed: number;
  readonly failed: number;
  readonly unchecked: number;
}

export interface ReportComparison {
  readonly previousRunNumber: number;
  /** Cases present in both runs with identical inputs. Only these are compared. */
  readonly comparedCaseIds: readonly string[];
  readonly improved: readonly string[];
  readonly regressed: readonly string[];
  readonly unchanged: readonly string[];
  /** Cases carried over from the earlier run that this run did not test again. */
  readonly staleCaseIds: readonly string[];
  readonly scopeChanges: readonly string[];
}

export interface ReportInput {
  readonly runId: string;
  readonly runNumber: number;
  readonly projectName: string;
  readonly mode: "demo" | "external";
  readonly origin: string;
  readonly state: "finished" | "cancelled";
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly durationMs: number;
  readonly requirements: readonly Requirement[];
  readonly cases: readonly TestCase[];
  readonly outcomes: readonly Outcome[];
  readonly events: readonly RunEvent[];
  /**
   * What the source document itself held. Carried from extraction so that
   * document fulfilment keeps its own denominator whatever the reviewer did to
   * the plan afterwards.
   */
  readonly documentCoverage?: DocumentCoverage;
  readonly previous?: ReportSnapshot | null;
  /** Cases this run did not re-test, whose results come from the earlier run. */
  readonly staleCaseIds?: readonly string[];
  /** The run's model usage, carried from the snapshot where it was recorded. */
  readonly modelUsage?: ModelUsage | null;
}

const CATEGORY_WORDS: Record<TestCase["category"], string> = {
  functional: "Functional",
  responsive: "Responsive",
  business_rules: "Business rule",
  regression: "Regression",
  form_validation: "Form validation",
  end_to_end: "End to end",
};

export function categoryLabel(category: TestCase["category"]): string {
  return CATEGORY_WORDS[category];
}

/** Collapses wording so the same symptom seen twice groups into one defect. */
function symptomKey(outcome: Outcome): string {
  const clean = (text: string): string => text.trim().toLowerCase().replace(/\s+/gu, " ");
  return `${clean(outcome.expected)}→${clean(outcome.observed)}`;
}

// Any currency ShipCheck reads, not only rupees: a wrong figure is a wrong
// figure whichever market it is in.
const MONEY =
  /[₹$€£¥]|\b(?:inr|usd|eur|gbp|aed|cad|aud|jpy|rs\.?)\b|\brupee|\bdollar|\beuro|\bprice|\bdiscount|\btotal|\bsubtotal|\bdelivery charge|\bamount/iu;

/**
 * Severity describes reach, never fulfilment. A wrong amount of money or a
 * journey that cannot be completed is high; a reproducible error with a way
 * around it is medium; anything else confirmed is low.
 */
export function severityOf(outcome: Outcome, testCase: TestCase): Defect["severity"] {
  const text = `${outcome.expected} ${outcome.observed}`;
  if (MONEY.test(text)) return "high";
  if (testCase.category === "end_to_end" || outcome.observed.trim() === "") return "high";
  if (testCase.category === "form_validation" || testCase.category === "business_rules") {
    return "medium";
  }
  if (testCase.category === "responsive") return "low";
  return "medium";
}

function severityReason(severity: Defect["severity"]): string {
  if (severity === "high") return "A monetary result is wrong or a core journey cannot be completed.";
  if (severity === "medium") return "A reproducible functional error with limited reach or a workaround.";
  return "A minor confirmed discrepancy with limited impact.";
}

/** The steps a person would follow to see the same thing, from the approved plan. */
export function reproductionSteps(
  testCase: TestCase,
  outcome: Outcome,
  origin = "",
): readonly string[] {
  const size = testCase.viewport === "mobile" ? "390 × 844" : "1440 × 900";
  const where = origin === "" ? "the site" : origin;
  const steps: string[] = [`Open ${where} in a browser window of ${size}.`];
  for (const precondition of testCase.preconditions) {
    if (precondition.trim() !== "") steps.push(precondition);
  }
  const taken = outcome.actions ?? [];
  if (taken.length > 0) {
    // What the agent actually did, in order, with the products and amounts it
    // used. Anything typed is described rather than quoted.
    for (const action of taken) steps.push(action);
  } else {
    const variant = variantOf(testCase);
    steps.push(
      variant === ""
        ? `Work through ${subjectOf(testCase).toLowerCase()}.`
        : `Work through ${subjectOf(testCase).toLowerCase()}, taking ${variant}.`,
    );
  }
  steps.push(`Compare what the page shows with: ${outcome.expected}.`);
  steps.push(`What ShipCheck saw instead: ${outcome.observed === "" ? "nothing" : outcome.observed}.`);
  return steps;
}

/**
 * Groups confirmed failures that describe the same behaviour. Two cases join
 * one defect only when the expected and the observed wording both match, so a
 * different root behaviour always stays its own entry.
 */
export function groupDefects(
  cases: readonly TestCase[],
  outcomes: readonly Outcome[],
  events: readonly RunEvent[],
  origin = "",
): readonly ReportDefect[] {
  const byId = new Map(cases.map((testCase) => [testCase.id, testCase]));
  const groups = new Map<string, Outcome[]>();
  for (const outcome of outcomes) {
    if (outcome.status !== "failed") continue;
    if (!byId.has(outcome.caseId)) continue;
    const key = symptomKey(outcome);
    const existing = groups.get(key);
    if (existing === undefined) groups.set(key, [outcome]);
    else existing.push(outcome);
  }

  const defects: ReportDefect[] = [];
  for (const members of groups.values()) {
    const first = members[0];
    if (first === undefined) continue;
    const firstCase = byId.get(first.caseId);
    if (firstCase === undefined) continue;
    const severity = severityOf(first, firstCase);
    const memberCases = members
      .map((outcome) => byId.get(outcome.caseId))
      .filter((testCase): testCase is TestCase => testCase !== undefined);
    const requirementIds = [...new Set(memberCases.flatMap((testCase) => testCase.requirementIds))];
    const evidenceRefs = members
      .map((outcome) => outcome.evidenceRef)
      .filter((ref): ref is string => ref !== undefined);
    const seenAt =
      events.find((event) => event.caseId === first.caseId && event.status === "failed")?.at ??
      events.find((event) => event.caseId === first.caseId)?.at ??
      "";
    defects.push({
      id: "",
      caseIds: members.map((outcome) => outcome.caseId),
      requirementIds,
      title: defectTitle(firstCase, first),
      mismatch: `Expected ${first.expected}; observed ${first.observed}.`,
      severity,
      severityJustification: severityReason(severity),
      reproductionSteps: [...reproductionSteps(firstCase, first, origin)],
      evidenceRefs,
      viewports: [...new Set(memberCases.map((testCase) => testCase.viewport))],
      firstSeenAt: seenAt,
      expected: first.expected,
      observed: first.observed,
      confirmed: members.every((outcome) => outcome.confirmed),
      evidenceUnavailableReason:
        evidenceRefs.length > 0
          ? null
          : (members.find((outcome) => outcome.evidenceUnavailableReason !== undefined)
              ?.evidenceUnavailableReason ??
            "No screenshot was captured for this check, so the observed values below are the evidence."),
    });
  }
  const order: Record<Defect["severity"], number> = { high: 0, medium: 1, low: 2 };
  // Numbered after sorting, so the identifiers a person reads run in order.
  return defects
    .sort((a, b) => order[a.severity] - order[b.severity])
    .map((defect, index) => ({ ...defect, id: `DEF-${String(index + 1).padStart(2, "0")}` }));
}

/** The behaviour, not the plan's wording: what was being checked, then what happened. */
function subjectOf(testCase: TestCase): string {
  const parts = testCase.title.split(": ");
  const subject = parts.length > 1 ? parts.slice(0, -1).join(": ") : testCase.title;
  return subject.charAt(0).toUpperCase() + subject.slice(1);
}

function defectTitle(testCase: TestCase, outcome: Outcome): string {
  const subject = subjectOf(testCase);
  if (outcome.observed.trim() === "") return subject;
  // Long enough to name the behaviour, cut on a word so nothing reads as elided.
  const observed =
    outcome.observed.length > 80
      ? outcome.observed.slice(0, 80).replace(/\s+\S*$/u, "")
      : outcome.observed;
  return `${subject} — ${observed}`;
}

function variantOf(testCase: TestCase): string {
  const parts = testCase.title.split(": ");
  return parts.length > 1 ? (parts.at(-1) ?? "") : "";
}

function sourceOf(requirement: Requirement): string {
  const first = requirement.sourceSpans[0];
  if (first === undefined) return "Added by hand in this session";
  const pages = [...new Set(requirement.sourceSpans.map((span) => span.page))].sort((a, b) => a - b);
  return `PRD page ${pages.join(", ")} · ${first.sourceId}`;
}

/**
 * At most 100 words, built only from figures this run measured, and never a
 * release verdict. Whole sentences are dropped to stay inside the cap, so no
 * qualification is ever cut in half.
 */
export function executiveSummary(input: {
  readonly projectName: string;
  readonly scores: RunScores;
  readonly defects: readonly ReportDefect[];
  readonly unchecked: readonly UncheckedEntry[];
  readonly cancelled: boolean;
}): string {
  const { scores, defects, unchecked } = input;
  const sentences: string[] = [];
  sentences.push(
    `${input.projectName} satisfied ${scores.satisfied} of ${scores.approvedCount} approved requirements.`,
  );
  sentences.push(
    `${scores.passedCases} of ${scores.scheduledCases} tests passed and ${scores.failedCases} failed.`,
  );
  if (defects.length > 0) {
    const named = defects.slice(0, 2).map((defect) => defect.title.toLowerCase());
    sentences.push(
      defects.length === 1
        ? `One defect was confirmed: ${named[0]}.`
        : `${defects.length} defects were confirmed, including ${named.join(" and ")}.`,
    );
  }
  if (unchecked.length > 0) {
    sentences.push(
      `${unchecked.length} ${unchecked.length === 1 ? "check" : "checks"} could not be completed and ${unchecked.length === 1 ? "is" : "are"} reported as unchecked, not as a pass.`,
    );
  }
  if (scores.excludedCount > 0) {
    sentences.push(`${scores.excludedCount} requirements were excluded from this scope.`);
  }
  if (input.cancelled) {
    sentences.push("The run was cancelled, so the remaining tests were never started.");
  }

  const kept: string[] = [];
  let words = 0;
  for (const sentence of sentences) {
    const count = sentence.split(/\s+/u).filter((word) => word !== "").length;
    if (words + count > 100) continue;
    kept.push(sentence);
    words += count;
  }
  return kept.join(" ");
}

export function wordCount(text: string): number {
  return text.split(/\s+/u).filter((word) => word !== "").length;
}

/**
 * Compares two runs on cases that exist in both with the same requirement,
 * title and viewport. Anything else is a scope change, reported as such rather
 * than counted as a result.
 */
export function compareRuns(
  previous: ReportSnapshot,
  current: Pick<ReportSnapshot, "cases" | "requirements">,
  staleCaseIds: readonly string[] = [],
): ReportComparison {
  const before = new Map(previous.cases.map((item) => [item.id, item]));
  const comparedCaseIds: string[] = [];
  const improved: string[] = [];
  const regressed: string[] = [];
  const unchanged: string[] = [];

  for (const item of current.cases) {
    const earlier = before.get(item.id);
    if (earlier === undefined) continue;
    const sameInputs =
      earlier.title === item.title &&
      earlier.viewport === item.viewport &&
      earlier.requirementIds.join() === item.requirementIds.join();
    if (!sameInputs) continue;
    if (staleCaseIds.includes(item.id)) continue;
    comparedCaseIds.push(item.id);
    if (earlier.status === item.status) unchanged.push(item.id);
    else if (item.status === "passed") improved.push(item.id);
    else if (earlier.status === "passed") regressed.push(item.id);
    else unchanged.push(item.id);
  }

  const scopeChanges: string[] = [];
  const added = current.cases.filter((item) => !before.has(item.id));
  const removed = previous.cases.filter(
    (item) => !current.cases.some((candidate) => candidate.id === item.id),
  );
  if (added.length > 0) scopeChanges.push(`${added.length} test(s) added since run ${previous.runNumber}`);
  if (removed.length > 0) {
    scopeChanges.push(`${removed.length} test(s) from run ${previous.runNumber} are no longer in scope`);
  }
  const changedRequirements = current.requirements.filter((requirement) => {
    const earlier = previous.requirements.find((item) => item.id === requirement.id);
    return earlier !== undefined && earlier.text !== requirement.text;
  });
  if (changedRequirements.length > 0) {
    scopeChanges.push(
      `${changedRequirements.length} requirement(s) edited, so earlier results for them are not comparable`,
    );
  }

  return {
    previousRunNumber: previous.runNumber,
    comparedCaseIds,
    improved,
    regressed,
    unchanged,
    staleCaseIds: [...staleCaseIds],
    scopeChanges,
  };
}

/**
 * Attempt figures for one case, from the one shared calculation. A record
 * written before attempts were tracked says so rather than having figures
 * reconstructed from the old `retries` field, which counted the first failed
 * pass as well and so cannot be split without inventing numbers.
 */
function accountingFor(outcome: Outcome | undefined): AttemptAccounting {
  // No outcome at all means nothing ran: a measured zero, not an unknown.
  if (outcome === undefined) return accountAttempts({ started: false });
  // The outcome's own history first: it is written for every case the engine
  // ran, a passing one included. The diagnostics' copy is the fallback for a
  // record that carries one but no outcome-level history.
  const attempts = outcome.attempts ?? outcome.diagnostics?.attempts;
  return accountAttempts({
    retries: outcome.retries,
    ...(attempts === undefined ? {} : { attempts }),
  });
}

export function buildReport(input: ReportInput): ReportSnapshot {
  const byCase = new Map(input.outcomes.map((outcome) => [outcome.caseId, outcome]));
  const scheduled = input.cases.filter((testCase) => testCase.selected);
  const scores = scoreRun(
    input.requirements,
    input.cases,
    input.outcomes,
    input.documentCoverage,
  );
  const defects = groupDefects(input.cases, input.outcomes, input.events, input.origin);
  const defectsByCase = new Map<string, string[]>();
  for (const defect of defects) {
    for (const caseId of defect.caseIds) {
      const list = defectsByCase.get(caseId) ?? [];
      list.push(defect.id);
      defectsByCase.set(caseId, list);
    }
  }

  const stale = new Set(input.staleCaseIds ?? []);
  const cases: ReportCase[] = input.cases.map((testCase) => {
    const outcome = byCase.get(testCase.id);
    const accounting = accountingFor(outcome);
    const log = input.events.filter((event) => event.caseId === testCase.id);
    const observation = [...log].reverse().find((event) => event.observation !== undefined)?.observation;
    return {
      id: testCase.id,
      title: testCase.title,
      requirementIds: testCase.requirementIds,
      category: testCase.category,
      type: testCase.type,
      viewport: testCase.viewport,
      expected: outcome?.expected ?? testCase.expectedOutcome,
      actual: outcome?.observed ?? "",
      status: outcome?.status ?? (testCase.selected ? "unchecked" : "not_run"),
      durationMs: outcome?.durationMs ?? 0,
      // The steps a reader can follow: the preconditions, then what was
      // actually done. The planner's internal step names are not published.
      steps: [...testCase.preconditions, ...(outcome?.actions ?? [])],
      // Only this case's own log and outcome are consulted, so a screenshot
      // can never be borrowed from the case before it.
      evidenceRef:
        outcome?.evidenceRef ?? outcome?.diagnostics?.evidenceRef ?? observation?.evidenceRef ?? null,
      evidenceUnavailableReason:
        outcome?.evidenceUnavailableReason ??
        outcome?.diagnostics?.evidenceUnavailableReason ??
        observation?.evidenceUnavailableReason ??
        null,
      // `retries` counted the passes that failed, the first one included, so
      // the attempt history is the only honest source for a split. Where there
      // is none, every figure here is null and the summary says so.
      recoveryAttempts: accounting.recoveries,
      totalAttempts: accounting.total,
      attempts: accounting,
      attemptSummary: describeAttemptCounts(accounting),
      log,
      defectIds: defectsByCase.get(testCase.id) ?? [],
      explanation: outcome?.explanation ?? "",
      stale: stale.has(testCase.id),
      diagnostics: outcome?.diagnostics ?? null,
    };
  });

  const defectsByRequirement = new Map<string, string[]>();
  for (const defect of defects) {
    for (const requirementId of defect.requirementIds) {
      const list = defectsByRequirement.get(requirementId) ?? [];
      list.push(defect.id);
      defectsByRequirement.set(requirementId, list);
    }
  }

  const requirements: ReportRequirement[] = input.requirements.map((requirement) => {
    const score = scoreRequirement(requirement, input.cases, byCase);
    const linked = input.cases.filter((testCase) =>
      testCase.requirementIds.includes(requirement.id),
    ).length;
    return {
      id: requirement.id,
      text: requirement.text,
      category: requirement.category,
      feature: requirement.feature,
      linkedCases: linked,
      passed: score.passed,
      failed: score.failed,
      unchecked: score.unchecked,
      status: score.status,
      defectIds: defectsByRequirement.get(requirement.id) ?? [],
      source: sourceOf(requirement),
      origin: requirement.sourceSpans.length > 0 ? "prd" : "added",
      assumptions: requirement.assumptions,
    };
  });

  const unchecked: UncheckedEntry[] = cases
    .filter((item) => item.status === "unchecked")
    .map((item) => ({
      caseId: item.id,
      title: item.title,
      requirementIds: item.requirementIds,
      viewport: item.viewport,
      reason: item.explanation === "" ? "The run ended before this check was reached." : item.explanation,
      recoveryAttempts: item.recoveryAttempts,
      totalAttempts: item.totalAttempts,
      attempts: item.attempts,
      attemptSummary: item.attemptSummary,
      lastEvidenceRef: item.evidenceRef,
      evidenceUnavailableReason: item.evidenceUnavailableReason,
      dependencies: item.requirementIds.filter((requirementId) =>
        requirements.some(
          (requirement) => requirement.id === requirementId && requirement.failed > 0,
        ),
      ),
      history: item.log.map((event) => `${event.at} · ${event.action}`),
      diagnostics: item.diagnostics,
    }));

  const severity: SeverityCounts = {
    high: defects.filter((defect) => defect.severity === "high").length,
    medium: defects.filter((defect) => defect.severity === "medium").length,
    low: defects.filter((defect) => defect.severity === "low").length,
  };

  const categories: CategoryPerformance[] = [];
  for (const testCase of scheduled) {
    let entry = categories.find((item) => item.category === testCase.category);
    if (entry === undefined) {
      entry = { category: testCase.category, total: 0, passed: 0, failed: 0, unchecked: 0 };
      categories.push(entry);
    }
    const status = byCase.get(testCase.id)?.status ?? "unchecked";
    const next: CategoryPerformance = {
      category: entry.category,
      total: entry.total + 1,
      passed: entry.passed + (status === "passed" ? 1 : 0),
      failed: entry.failed + (status === "failed" ? 1 : 0),
      unchecked: entry.unchecked + (status === "unchecked" ? 1 : 0),
    };
    categories.splice(categories.indexOf(entry), 1, next);
  }
  categories.sort((a, b) => b.total - a.total);

  const summary = executiveSummary({
    projectName: input.projectName,
    scores,
    defects,
    unchecked,
    cancelled: input.state === "cancelled",
  });

  const coverage = requirementCoverage(
    input.requirements,
    input.cases,
    input.outcomes,
    input.documentCoverage,
  );

  const previous = input.previous ?? null;
  const comparison =
    previous === null
      ? null
      : compareRuns(previous, { cases, requirements }, input.staleCaseIds ?? []);

  return {
    runId: input.runId,
    runNumber: input.runNumber,
    projectName: input.projectName,
    mode: input.mode,
    origin: input.origin,
    state: input.state,
    startedAt: input.startedAt,
    finishedAt: input.finishedAt,
    durationMs: input.durationMs,
    scores,
    requirements,
    cases,
    defects,
    unchecked,
    severity,
    categories,
    summary,
    comparison,
    coverage,
    modelUsage: input.modelUsage ?? null,
  };
}

/** m:ss for a duration a person reads, never a bare millisecond count. */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
}
