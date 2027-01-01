import { canAddAdaptiveCase } from "./budget.js";
import type {
  ApprovedRunEnvelope,
  AttemptDiagnostic,
  DiagnosticCode,
  Diagnostics,
  ExecutionStage,
  Interpretation,
  ModelUsage,
  Outcome,
  PageDiagnostics,
  RunEvent,
  RunState,
  TestCase,
} from "./contracts.js";
import { DIAGNOSTIC_LIMITS, redact, redactStructured } from "./diagnostics.js";

/**
 * What one attempt learned about its own failure. The runner fills this in as
 * it goes; the coordinator turns the attempts of a case into the diagnostics
 * the report carries.
 */
export interface AttemptDiagnosticsDraft {
  /** What this attempt actually tried, in the agent's own words. */
  readonly strategy?: string;
  readonly code?: DiagnosticCode;
  readonly stage?: ExecutionStage;
  readonly intendedAction?: string;
  readonly page?: PageDiagnostics;
  readonly evidenceRef?: string;
  readonly evidenceUnavailableReason?: string;
}

export type AttemptResult =
  | {
      kind: "match";
      expected: string;
      observed: string;
      evidenceRef?: string;
      /** Why a verdict carries no picture, when the policy withheld one. */
      evidenceUnavailableReason?: string;
      actions?: readonly string[];
      /** What this attempt tried, so a successful recovery names its approach. */
      strategy?: string;
      /** How the requirement was interpreted into this action. */
      interpretation?: Interpretation;
      /** For a recovery pass: what was diagnosed, chosen and observed. */
      recovery?: AttemptDiagnostic["recovery"];
    }
  | {
      kind: "mismatch";
      expected: string;
      observed: string;
      evidenceRef?: string;
      evidenceUnavailableReason?: string;
      actions?: readonly string[];
      strategy?: string;
      interpretation?: Interpretation;
      /** For a recovery pass: what was diagnosed, chosen and observed. */
      recovery?: AttemptDiagnostic["recovery"];
    }
  | {
      kind: "interaction_failed";
      reason: string;
      actions?: readonly string[];
      diagnostics?: AttemptDiagnosticsDraft;
      interpretation?: Interpretation;
      /** For a recovery pass: what was diagnosed, chosen and observed. */
      recovery?: AttemptDiagnostic["recovery"];
    }
  | {
      kind: "blocked";
      reason: string;
      actions?: readonly string[];
      diagnostics?: AttemptDiagnosticsDraft;
      interpretation?: Interpretation;
      /** For a recovery pass: what was diagnosed, chosen and observed. */
      recovery?: AttemptDiagnostic["recovery"];
    };

/** How an attempt was reached, and what was actually done differently. */
const STRATEGIES = {
  initial: "First pass: observe, act, observe and compare.",
  recovery:
    "The same attempt again, after the page was reloaded to a clean state. The steps themselves were not varied.",
  confirmation: "The attempt was repeated from a clean state to see whether the same mismatch appeared again.",
} as const;

/** One row of the attempt history, from the result the attempt returned. */
function attemptRecord(
  attempt: number,
  kind: AttemptDiagnostic["kind"],
  result: AttemptResult | null,
  durationMs: number,
): AttemptDiagnostic {
  const draft = result === null || result.kind === "match" || result.kind === "mismatch"
    ? undefined
    : result.diagnostics;
  const explanation =
    result === null
      ? "No attempt was started."
      : result.kind === "interaction_failed" || result.kind === "blocked"
        ? result.reason
        : `Expected ${result.expected}, observed ${result.observed}`;
  // An attempt that reached a verdict names its approach too: a recovery that
  // succeeded by trying something else is only legible if the history says so.
  const chosen =
    result === null
      ? undefined
      : result.kind === "interaction_failed" || result.kind === "blocked"
        ? result.diagnostics?.strategy
        : result.strategy;
  return {
    attempt,
    kind,
    strategy: chosen ?? STRATEGIES[kind],
    outcome: result === null ? "not_started" : result.kind,
    explanation: redact(explanation, DIAGNOSTIC_LIMITS.explanation),
    durationMs: Math.max(0, Math.round(durationMs)),
    ...(draft?.code === undefined ? {} : { code: draft.code }),
    ...(draft?.stage === undefined ? {} : { stage: draft.stage }),
    ...(draft?.page === undefined ? {} : { page: draft.page }),
    ...(draft?.evidenceRef === undefined ? {} : { evidenceRef: draft.evidenceRef }),
    ...(draft?.evidenceUnavailableReason === undefined
      ? {}
      : { evidenceUnavailableReason: draft.evidenceUnavailableReason }),
    ...(result?.recovery === undefined || kind !== "recovery" ? {} : { recovery: redactStructured(result.recovery) }),
  };
}

/**
 * The diagnostics for one case: what it meant to do, how far it got, what the
 * page looked like, and every attempt in order. Only the last attempt's
 * screenshot is carried, so a case can never grow without bound; the attempts
 * that had one say so in place of the image.
 */
function buildDiagnostics(
  testCase: TestCase,
  history: readonly AttemptDiagnostic[],
  summary: {
    readonly stage: ExecutionStage;
    readonly code: DiagnosticCode;
    readonly explanation: string;
    readonly expected: string;
    readonly observed: string;
    readonly durationMs: number;
    readonly intendedAction?: string;
  },
): Diagnostics {
  const kept = history.slice(-DIAGNOSTIC_LIMITS.attempts);
  const lastWithEvidence = [...kept].reverse().find((entry) => entry.evidenceRef !== undefined);
  const attempts: AttemptDiagnostic[] = kept.map((entry) => {
    if (entry.evidenceRef === undefined || entry === lastWithEvidence) return entry;
    const rest: AttemptDiagnostic = {
      attempt: entry.attempt,
      kind: entry.kind,
      strategy: entry.strategy,
      outcome: entry.outcome,
      evidenceUnavailableReason:
        "A screenshot was captured for this attempt; only the last one is kept, to bound the size of the report.",
      ...(entry.code === undefined ? {} : { code: entry.code }),
      ...(entry.stage === undefined ? {} : { stage: entry.stage }),
      ...(entry.explanation === undefined ? {} : { explanation: entry.explanation }),
      ...(entry.durationMs === undefined ? {} : { durationMs: entry.durationMs }),
      ...(entry.page === undefined ? {} : { page: entry.page }),
    };
    return rest;
  });
  const last = kept.at(-1);

  return {
    caseId: testCase.id,
    requirementIds: [...testCase.requirementIds],
    stage: summary.stage,
    code: summary.code,
    explanation: redact(summary.explanation, DIAGNOSTIC_LIMITS.explanation),
    expected: summary.expected,
    observed: summary.observed,
    attemptCount: history.length,
    attempts,
    durationMs: Math.max(0, Math.round(summary.durationMs)),
    ...(summary.intendedAction === undefined ? {} : { intendedAction: summary.intendedAction }),
    ...(lastWithEvidence?.evidenceRef === undefined
      ? {}
      : { evidenceRef: lastWithEvidence.evidenceRef, evidenceAttempt: lastWithEvidence.attempt }),
    ...(lastWithEvidence === undefined && last?.evidenceUnavailableReason !== undefined
      ? { evidenceUnavailableReason: last.evidenceUnavailableReason }
      : {}),
    ...(last?.page === undefined ? {} : { page: last.page }),
  };
}

/**
 * A case no attempt was ever made on: the run's time ran out before it, or
 * something it depends on was blocked. It still says what it meant to do, that
 * nothing was attempted, and why there is no evidence, rather than appearing
 * as an unexplained blank.
 */
function notStartedDiagnostics(
  testCase: TestCase,
  code: DiagnosticCode,
  explanation: string,
): Diagnostics {
  return {
    caseId: testCase.id,
    requirementIds: [...testCase.requirementIds],
    stage: "case_setup",
    code,
    explanation: redact(explanation, DIAGNOSTIC_LIMITS.explanation),
    expected: testCase.expectedOutcome,
    observed: "",
    attemptCount: 0,
    attempts: [],
    durationMs: 0,
    evidenceUnavailableReason:
      "No attempt was started for this check, so there was no page to photograph.",
  };
}

/**
 * One row of the history as an outcome carries it: what the pass was and how it
 * ended, without the page facts or the screenshot, which stay with the
 * diagnostics of the case that stopped rather than being written twice.
 */
function leanAttempt(entry: AttemptDiagnostic): AttemptDiagnostic {
  return {
    attempt: entry.attempt,
    kind: entry.kind,
    strategy: entry.strategy,
    outcome: entry.outcome,
    ...(entry.code === undefined ? {} : { code: entry.code }),
    ...(entry.stage === undefined ? {} : { stage: entry.stage }),
    ...(entry.explanation === undefined ? {} : { explanation: entry.explanation }),
    ...(entry.durationMs === undefined ? {} : { durationMs: entry.durationMs }),
    ...(entry.recovery === undefined ? {} : { recovery: entry.recovery }),
  };
}

/**
 * A verdict's evidence as the report carries it: the picture when the policy
 * allowed one, and otherwise the sentence saying why it did not.
 */
function evidenceOf(result: {
  readonly evidenceRef?: string;
  readonly evidenceUnavailableReason?: string;
}): { evidenceRef?: string; evidenceUnavailableReason?: string } {
  if (result.evidenceRef !== undefined) return { evidenceRef: result.evidenceRef };
  if (result.evidenceUnavailableReason !== undefined) {
    return { evidenceUnavailableReason: result.evidenceUnavailableReason };
  }
  return {};
}

/** The code the last attempt settled on, or the honest unknown. */
function codeOf(result: AttemptResult | null, fallback: DiagnosticCode = "UNKNOWN_EXECUTION_ERROR"): DiagnosticCode {
  if (result === null) return fallback;
  if (result.kind === "match" || result.kind === "mismatch") return fallback;
  return result.diagnostics?.code ?? fallback;
}

function stageOf(result: AttemptResult | null, fallback: ExecutionStage): ExecutionStage {
  if (result === null) return fallback;
  if (result.kind === "match" || result.kind === "mismatch") return fallback;
  return result.diagnostics?.stage ?? fallback;
}

function intendedActionOf(result: AttemptResult | null): string | undefined {
  if (result === null || result.kind === "match" || result.kind === "mismatch") return undefined;
  return result.diagnostics?.intendedAction;
}

export interface CaseRunner {
  /**
   * One observe, act, observe and compare pass. It never retries by itself and
   * it must give up by `deadline`, which already accounts for both time limits.
   */
  attempt(
    testCase: TestCase,
    attempt: number,
    deadline: number,
    signals?: {
      /** True once the run has been cancelled. */
      readonly cancelled?: () => boolean;
      /** Recoveries this case may still attempt after this one. */
      readonly recoveriesLeft?: number;
      readonly onAction?: (action: string) => void;
    },
  ): Promise<AttemptResult>;
  /** Returns the site to a known state before a repeat. */
  reset(): Promise<void>;
  /** May propose one extra case when an observation justifies it. */
  propose?(testCase: TestCase, result: AttemptResult): TestCase | null;
}

export interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

export const systemClock: Clock = {
  now: () => Date.now(),
  sleep: (ms) =>
    new Promise((resolve) => {
      setTimeout(resolve, ms);
    }),
};

export interface CoordinatorOptions {
  readonly runId: string;
  readonly envelope: ApprovedRunEnvelope;
  readonly cases: readonly TestCase[];
  readonly runner: CaseRunner;
  readonly clock?: Clock;
  readonly emit?: (event: RunEvent) => void;
  /**
   * The run's model-usage snapshot, read once at the end. A function, not a
   * value, because the budget fills up during the run. Absent on a run that
   * cannot reach a provider at all.
   */
  readonly modelUsage?: () => ModelUsage;
}

export interface RunSnapshot {
  readonly runId: string;
  readonly projectId: string;
  readonly revision: number;
  readonly state: Extract<RunState, "finished" | "cancelled">;
  readonly cases: readonly TestCase[];
  readonly outcomes: readonly Outcome[];
  readonly events: readonly RunEvent[];
  readonly activeMs: number;
  readonly addedCases: number;
  readonly startedAt: string;
  readonly finishedAt: string;
  /** How much this run leaned on a model provider and on local inference. */
  readonly modelUsage?: ModelUsage;
}

export interface Progress {
  readonly processed: number;
  readonly scheduled: number;
  readonly passed: number;
  readonly failed: number;
  readonly unchecked: number;
  readonly state: RunState;
  readonly currentCaseId: string | null;
  readonly currentAction: string;
  readonly activeMs: number;
}

export class EnvelopeViolation extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EnvelopeViolation";
  }
}

/**
 * Runs one approved plan and nothing else: a case at a time, two recovery
 * attempts, one clean repeat before a mismatch counts as a defect, hard limits
 * on time, and no question asked of the person once it has started.
 */
export class Coordinator {
  readonly #options: CoordinatorOptions;
  readonly #clock: Clock;
  readonly #queue: TestCase[];
  readonly #deselected: readonly TestCase[];
  readonly #outcomes: Outcome[] = [];
  readonly #events: RunEvent[] = [];
  readonly #blockedRequirements = new Set<string>();
  #sequence = 0;
  #state: RunState = "approved";
  #currentCaseId: string | null = null;
  #currentAction = "Waiting to start";
  #activeMs = 0;
  #caseStarted: number | null = null;
  #addedCases = 0;
  #pauseRequested = false;
  #cancelled = false;
  #startedAt = "";
  #pendingInterpretation: Interpretation | undefined;

  constructor(options: CoordinatorOptions) {
    this.#options = options;
    this.#clock = options.clock ?? systemClock;

    const selected = options.cases.filter((testCase) => testCase.selected);
    const approved = new Set(options.envelope.caseIds);
    const viewports = new Set<string>(options.envelope.viewports);

    for (const testCase of selected) {
      if (!approved.has(testCase.id)) {
        throw new EnvelopeViolation(`${testCase.id} is not in the approved envelope.`);
      }
      if (!viewports.has(testCase.viewport)) {
        throw new EnvelopeViolation(`${testCase.id} uses a viewport that was not approved.`);
      }
    }
    if (selected.length > options.envelope.maxInitialCases) {
      throw new EnvelopeViolation("The plan holds more cases than the envelope approved.");
    }

    this.#queue = selected.map((testCase) => ({ ...testCase }));
    // Kept so adaptation can see what the plan deliberately left out.
    this.#deselected = options.cases.filter((testCase) => !testCase.selected).map((testCase) => ({ ...testCase }));
  }

  get progress(): Progress {
    let passed = 0;
    let failed = 0;
    let unchecked = 0;
    for (const outcome of this.#outcomes) {
      if (outcome.status === "passed") passed += 1;
      else if (outcome.status === "failed") failed += 1;
      else unchecked += 1;
    }
    return {
      processed: this.#outcomes.length,
      scheduled: this.#queue.length,
      passed,
      failed,
      unchecked,
      state: this.#state,
      currentCaseId: this.#currentCaseId,
      currentAction: this.#currentAction,
      activeMs: this.#activeMs + (this.#caseStarted === null ? 0 : Math.max(0, this.#clock.now() - this.#caseStarted)),
    };
  }

  get events(): readonly RunEvent[] {
    return this.#events;
  }

  get outcomes(): readonly Outcome[] {
    return this.#outcomes;
  }

  get cases(): readonly TestCase[] {
    return this.#queue;
  }

  /** Takes effect at the next case boundary, never in the middle of an action. */
  pause(): void {
    if (this.#state === "running") {
      this.#pauseRequested = true;
      this.#setState("pause_requested");
    }
  }

  resume(): void {
    if (this.#state === "paused" || this.#state === "pause_requested") {
      this.#pauseRequested = false;
      this.#setState("running");
    }
  }

  cancel(): void {
    this.#cancelled = true;
    this.#pauseRequested = false;
  }

  async run(): Promise<RunSnapshot> {
    if (this.#startedAt !== "") throw new Error("A coordinator runs once.");
    this.#startedAt = new Date(this.#clock.now()).toISOString();
    this.#setState("running");

    const caseLimit = this.#options.envelope.caseTimeLimitMs;
    const runLimit = this.#options.envelope.runTimeLimitMs;

    for (let index = 0; index < this.#queue.length; index += 1) {
      const testCase = this.#queue[index];
      if (testCase === undefined) continue;
      if (this.#cancelled) break;

      if (this.#pauseRequested) {
        this.#setState("paused");
        while (this.#pauseRequested && !this.#cancelled) {
          await this.#clock.sleep(25);
        }
        if (this.#cancelled) break;
        // Resuming checks the same preconditions a fresh case would.
        this.#currentAction = "Checking the site is where the next case expects it";
        await this.#options.runner.reset();
        this.#setState("running");
      }

      if (this.#activeMs >= runLimit) {
        this.#record(testCase, {
          status: "unchecked",
          expected: testCase.expectedOutcome,
          observed: "",
          explanation: `The run reached its ${String(runLimit / 1000)} second limit before this case started.`,
          durationMs: 0,
          retries: 0,
          confirmed: false,
          diagnostics: notStartedDiagnostics(
            testCase,
            "EXECUTION_TIMEOUT",
            `The run reached its ${String(runLimit / 1000)} second limit before this case started.`,
          ),
        });
        continue;
      }

      if (testCase.requirementIds.some((id) => this.#blockedRequirements.has(id))) {
        this.#record(testCase, {
          status: "unchecked",
          expected: testCase.expectedOutcome,
          observed: "",
          explanation: "Something this requirement depends on was blocked earlier in the run.",
          durationMs: 0,
          retries: 0,
          confirmed: false,
          // No code in the set names a blocked dependency, and inventing one
          // would claim more than is known, so the honest unknown stands.
          diagnostics: notStartedDiagnostics(
            testCase,
            "UNKNOWN_EXECUTION_ERROR",
            "Something this requirement depends on was blocked earlier in the run, so this check was not attempted.",
          ),
        });
        continue;
      }

      const started = this.#clock.now();
      this.#caseStarted = started;
      try {
        await this.#runCase(testCase, caseLimit, runLimit, started);
      } finally {
        this.#activeMs += Math.max(0, this.#clock.now() - started);
        this.#caseStarted = null;
      }
    }

    this.#currentCaseId = null;
    this.#currentAction = this.#cancelled ? "Cancelled" : "Finished";
    const state = this.#cancelled ? "cancelled" : "finished";
    this.#setState(state);

    return Object.freeze({
      runId: this.#options.runId,
      projectId: this.#options.envelope.projectId,
      revision: this.#options.envelope.revision,
      state,
      cases: this.#queue.map((testCase) => ({ ...testCase })),
      outcomes: [...this.#outcomes],
      events: [...this.#events],
      activeMs: this.#activeMs,
      addedCases: this.#addedCases,
      startedAt: this.#startedAt,
      finishedAt: new Date(this.#clock.now()).toISOString(),
      ...(this.#options.modelUsage === undefined ? {} : { modelUsage: this.#options.modelUsage() }),
    });
  }

  async #runCase(testCase: TestCase, caseLimit: number, runLimit: number, started: number): Promise<void> {
    this.#currentCaseId = testCase.id;
    // How this case's requirement was interpreted, from whichever pass resolved
    // it, carried onto the outcome for coverage reporting.
    this.#pendingInterpretation = undefined;
    const spent = (): number => this.#clock.now() - started;
    const outOfTime = (): boolean => spent() >= caseLimit || this.#activeMs + spent() >= runLimit;
    // Neither limit may be crossed, so an attempt is handed the earlier of the two.
    const deadline = (): number =>
      started + Math.min(caseLimit, Math.max(0, runLimit - this.#activeMs));

    let retries = 0;
    let last: AttemptResult | null = null;
    // Every pass is recorded in order, so a reader can tell the first attempt
    // from the recoveries that followed it and see what each one did.
    const history: AttemptDiagnostic[] = [];

    // The first pass, then at most two recovery attempts.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (this.#cancelled || outOfTime()) break;
      this.#currentAction =
        attempt === 0
          ? `Working through ${shortTitle(testCase)}`
          : `Trying ${shortTitle(testCase)} another way`;
      this.#emit(testCase.id, "running", this.#currentAction, attempt, attempt === 0 ? "action" : "retry", "running");
      const attemptStarted = this.#clock.now();
      last = await this.#options.runner.attempt(testCase, attempt, deadline(), {
        cancelled: () => this.#cancelled,
        // The passes still permitted after this one, whose time evidence
        // collection is not allowed to spend.
        recoveriesLeft: Math.max(0, 2 - attempt),
        onAction: (action) => { this.#currentAction = redact(action, DIAGNOSTIC_LIMITS.explanation); },
      });
      if (last.interpretation !== undefined) this.#pendingInterpretation = last.interpretation;
      history.push(
        attemptRecord(
          attempt,
          attempt === 0 ? "initial" : "recovery",
          last,
          this.#clock.now() - attemptStarted,
        ),
      );
      if (last.kind !== "interaction_failed") break;
      retries += 1;
      if (attempt < 2) await this.#options.runner.reset();
    }

    if (this.#cancelled) {
      const explanation = "The run was cancelled before this case finished.";
      this.#record(testCase, {
        status: "unchecked",
        expected: testCase.expectedOutcome,
        observed: "",
        explanation,
        durationMs: spent(),
        retries,
        confirmed: false,
        diagnostics: buildDiagnostics(testCase, history, {
          stage: "cancelled",
          code: codeOf(last),
          explanation,
          expected: testCase.expectedOutcome,
          observed: "",
          durationMs: spent(),
          ...(intendedActionOf(last) === undefined ? {} : { intendedAction: intendedActionOf(last) as string }),
        }),
      }, history);
      return;
    }

    if (last === null || last.kind === "interaction_failed") {
      const explanation =
        last === null
          ? `No attempt fitted inside the ${String(caseLimit / 1000)} second limit for a case.`
          : `The interaction could not be completed after ${String(retries)} attempts: ${last.reason}`;
      this.#record(testCase, {
        status: "unchecked",
        expected: testCase.expectedOutcome,
        observed: "",
        explanation,
        durationMs: spent(),
        retries,
        confirmed: false,
        ...(last?.actions === undefined ? {} : { actions: [...last.actions] }),
        diagnostics: buildDiagnostics(testCase, history, {
          stage: stageOf(last, last === null ? "case_setup" : "interaction"),
          code: codeOf(last, last === null ? "EXECUTION_TIMEOUT" : "UNKNOWN_EXECUTION_ERROR"),
          explanation,
          expected: testCase.expectedOutcome,
          observed: "",
          durationMs: spent(),
          ...(intendedActionOf(last) === undefined ? {} : { intendedAction: intendedActionOf(last) as string }),
        }),
      }, history);
      return;
    }

    if (last.kind === "blocked") {
      // A figure the catalogue cannot compose is a fact about this case's own
      // input, not about the requirement behind it: the rule's other cases are
      // still worth running, and blocking them would hide real behaviour.
      // Nor is a case that stopped because it had nothing different left to
      // try: that is about this case's own passes, and says nothing of the
      // requirement's other cases.
      if (codeOf(last) !== "CART_TARGET_UNREACHABLE" && stageOf(last, "interaction") !== "recovery") {
        for (const id of testCase.requirementIds) this.#blockedRequirements.add(id);
      }
      this.#record(testCase, {
        status: "unchecked",
        expected: testCase.expectedOutcome,
        observed: "",
        explanation: last.reason,
        durationMs: spent(),
        retries,
        confirmed: false,
        ...(last.actions === undefined ? {} : { actions: [...last.actions] }),
        diagnostics: buildDiagnostics(testCase, history, {
          stage: stageOf(last, "interaction"),
          code: codeOf(last),
          explanation: last.reason,
          expected: testCase.expectedOutcome,
          observed: "",
          durationMs: spent(),
          ...(intendedActionOf(last) === undefined ? {} : { intendedAction: intendedActionOf(last) as string }),
        }),
      }, history);
      return;
    }

    if (last.kind === "match") {
      this.#record(testCase, {
        status: "passed",
        expected: last.expected,
        observed: last.observed,
        explanation: "What the site did matched what the requirement states.",
        durationMs: spent(),
        retries,
        confirmed: false,
        ...evidenceOf(last),
        ...(last.actions === undefined ? {} : { actions: [...last.actions] }),
      }, history);
      this.#maybePropose(testCase, last);
      return;
    }

    // A mismatch is repeated once, from a clean state, before it is reported.
    if (outOfTime()) {
      const explanation =
        "A mismatch was seen but no time was left to repeat it, so it is not reported as a defect.";
      this.#record(testCase, {
        status: "unchecked",
        expected: last.expected,
        observed: last.observed,
        explanation,
        durationMs: spent(),
        retries,
        confirmed: false,
        diagnostics: buildDiagnostics(testCase, history, {
          stage: "comparison",
          code: "EXECUTION_TIMEOUT",
          explanation,
          expected: last.expected,
          observed: last.observed,
          durationMs: spent(),
        }),
      }, history);
      return;
    }

    this.#emit(
      testCase.id,
      "running",
      `Expected ${last.expected}, observed ${last.observed}`,
      retries,
      "observation",
      "running",
    );
    this.#currentAction = `Repeating ${shortTitle(testCase)} from a clean state`;
    this.#emit(testCase.id, "running", this.#currentAction, retries + 1, "retry", "running");
    await this.#options.runner.reset();
    const repeatStarted = this.#clock.now();
    const repeat = await this.#options.runner.attempt(testCase, retries + 1, deadline(), {
      cancelled: () => this.#cancelled,
      recoveriesLeft: 0,
      onAction: (action) => { this.#currentAction = redact(action, DIAGNOSTIC_LIMITS.explanation); },
    });
    if (repeat.interpretation !== undefined) this.#pendingInterpretation = repeat.interpretation;
    history.push(
      attemptRecord(retries + 1, "confirmation", repeat, this.#clock.now() - repeatStarted),
    );

    if (repeat.kind === "mismatch" && repeat.observed === last.observed) {
      this.#record(testCase, {
        status: "failed",
        expected: last.expected,
        observed: last.observed,
        explanation: "The same mismatch appeared again from a clean state.",
        durationMs: spent(),
        retries,
        confirmed: true,
        // The confirmed defect's own picture, or the policy's reason there is
        // none: the second pass is the one a reader is shown.
        ...evidenceOf(repeat.evidenceRef === undefined ? last : repeat),
        // The steps of the replay, which is the run a reader can repeat.
        ...(repeat.actions === undefined ? {} : { actions: [...repeat.actions] }),
      }, history);
      this.#maybePropose(testCase, last);
      return;
    }

    const unconfirmed =
      repeat.kind === "match"
        ? "The mismatch did not appear the second time, so it is not reported as a defect."
        : "The repeat did not reproduce the same observation, so nothing is confirmed.";
    this.#record(testCase, {
      status: "unchecked",
      expected: last.expected,
      observed: last.observed,
      explanation: unconfirmed,
      durationMs: spent(),
      retries,
      confirmed: false,
      diagnostics: buildDiagnostics(testCase, history, {
        stage: "recovery",
        code: codeOf(repeat),
        explanation: unconfirmed,
        expected: last.expected,
        observed: last.observed,
        durationMs: spent(),
        ...(intendedActionOf(repeat) === undefined
          ? {}
          : { intendedAction: intendedActionOf(repeat) as string }),
      }),
    }, history);
  }

  #maybePropose(testCase: TestCase, result: AttemptResult): void {
    const runner = this.#options.runner;
    if (runner.propose === undefined) return;
    const candidate = runner.propose(testCase, result);
    if (candidate === null) return;

    const decision = canAddAdaptiveCase([...this.#queue, ...this.#deselected], candidate);
    if (!decision.ok) {
      this.#emit(testCase.id, "running", `No extra case was added: ${describeRefusal(decision.reason)}`, 0);
      return;
    }
    this.#queue.push({ ...candidate, source: "adaptive", selected: true });
    this.#addedCases += 1;
    this.#emit(
      testCase.id,
      "running",
      `Added ${candidate.id}: ${candidate.adaptiveReason ?? "an observation justified one more check"}`,
      0,
    );
  }

  #record(
    testCase: TestCase,
    outcome: Omit<Outcome, "caseId" | "attempts">,
    history: readonly AttemptDiagnostic[] = [],
  ): void {
    // One place where every explanation is scrubbed, whatever produced it, so
    // nothing shaped like a credential can reach an outcome, an event or an
    // export. Our own wording is unaffected by it.
    const explanation = redact(outcome.explanation, DIAGNOSTIC_LIMITS.explanation);
    // The history every surface counts from, including a case that passed. It
    // is always written, even empty, so a record that carries no field at all
    // is known to be one from before attempts were tracked.
    // Everything an outcome publishes passes one sanitisation boundary, with
    // its structure kept: the actions, what was expected and observed, the
    // diagnostics and every attempt's own words. Our evidence is left alone.
    this.#outcomes.push(
      redactStructured(
        {
          caseId: testCase.id,
          ...outcome,
          explanation,
          attempts: history.map(leanAttempt),
          ...(this.#pendingInterpretation === undefined
            ? {}
            : { interpretation: this.#pendingInterpretation }),
        },
        DIAGNOSTIC_LIMITS.explanation,
      ),
    );
    this.#emit(
      testCase.id,
      "running",
      outcome.status === "unchecked"
        ? `${shortTitle(testCase)}: ${explanation}`
        : `${shortTitle(testCase)}: ${describeStatus(outcome.status)} — ${outcome.observed}`,
      outcome.retries,
      "result",
      outcome.status,
    );
  }

  #emit(
    caseId: string | null,
    state: RunState,
    action: string,
    attempt: number,
    kind: RunEvent["kind"] = "action",
    status?: RunEvent["status"],
  ): void {
    const event: RunEvent = {
      runId: this.#options.runId,
      sequence: this.#sequence,
      state,
      at: new Date(this.#clock.now()).toISOString(),
      // The activity log is published too, and one of these lines quotes what
      // an attempt observed, so it passes the same boundary as an outcome.
      action: redact(action, DIAGNOSTIC_LIMITS.explanation),
      attempt,
      kind,
      ...(status === undefined ? {} : { status }),
      ...(caseId === null ? {} : { caseId }),
    };
    this.#sequence += 1;
    this.#events.push(event);
    this.#options.emit?.(event);
  }

  #setState(state: RunState): void {
    this.#state = state;
    this.#emit(null, state, stateLabel(state), 0, "state");
  }
}

/** Case titles carry the whole requirement; the activity log needs the point. */
export function shortTitle(testCase: { readonly title: string }): string {
  const title = testCase.title;
  if (title.length <= 60) return title;
  const tail = title.slice(title.lastIndexOf(": ") + 2);
  return tail.length > 0 && tail.length < title.length ? tail : `${title.slice(0, 57)}…`;
}

function describeStatus(status: Outcome["status"]): string {
  if (status === "passed") return "matched the requirement";
  if (status === "failed") return "confirmed mismatch";
  return "unchecked";
}

function describeRefusal(
  reason: "initial_cap" | "adaptive_cap" | "total_cap" | "duplicate" | "deselected",
): string {
  switch (reason) {
    case "duplicate":
      return "the same check is already in the plan";
    case "deselected":
      return "that check was taken out of the plan, and adaptation does not put it back";
    case "adaptive_cap":
      return "the five extra checks are used up";
    case "total_cap":
      return "the run is at its twenty-five case limit";
    default:
      return "the plan is already at its limit";
  }
}

function stateLabel(state: RunState): string {
  switch (state) {
    case "running":
      return "Testing";
    case "pause_requested":
      return "Pausing at the next safe point";
    case "paused":
      return "Paused";
    case "finished":
      return "Finished";
    case "cancelled":
      return "Cancelled";
    default:
      return state;
  }
}

/** Progress is reported, never simulated: the denominator can grow mid-run. */
export function percentProcessed(progress: Progress): number {
  if (progress.state === "finished") return 100;
  if (progress.scheduled === 0) return 0;
  return Math.min(99, Math.floor((progress.processed / progress.scheduled) * 100));
}

export function formatElapsed(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${String(minutes)}:${rest.toString().padStart(2, "0")}`;
}
