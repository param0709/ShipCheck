import { LABELS, SYNONYMS, SYNTHETIC_VALUES, chooseTarget, type ActionPolicy, checkOrigin } from "./actions.js";
import type { ActionResult, BrowserAdapter, CaptureResult } from "./browser-adapter.js";
import type { AttemptDiagnosticsDraft, AttemptResult, CaseRunner } from "./coordinator.js";
import type {
  CaseTarget,
  Control,
  DiagnosticCode,
  ExecutionStage,
  Observation,
  PageDiagnostics,
  Requirement,
  TestCase,
} from "./contracts.js";
import {
  DIAGNOSTIC_LIMITS,
  codeForError,
  codeForRefusal,
  evidenceEligibility,
  pageDiagnosticsFrom,
  redact,
  type EvidenceTrust,
  type PageOwnership,
} from "./diagnostics.js";
import { findThresholds } from "./extract.js";
import { testCaseSchema } from "./contracts.js";
import { cappedPercentDiscount, formatPaise, meetsThreshold, parseRupees, type Paise } from "./money.js";

export interface Ranked<T> {
  readonly item: T;
  readonly score: number;
  readonly tied: boolean;
}

export type RankFn = <T>(
  query: string,
  items: readonly T[],
  key: (item: T) => string,
) => Promise<readonly Ranked<T>[]>;

export interface CaseRunnerOptions {
  readonly adapter: BrowserAdapter;
  /**
   * The same clock the coordinator uses, so the deadline it hands over can be
   * read on the same scale. Defaults to the system clock.
   */
  readonly now?: () => number;
  /**
   * Whether a picture of this site's pages may be stored with a diagnostic.
   * Absent means `unknown`, and `unknown` withholds: masking a field does not
   * remove an address or an order shown as ordinary page text, so only a
   * fixture whose content is known is photographed by default.
   */
  readonly evidenceTrust?: EvidenceTrust;
  readonly rank: RankFn;
  readonly policy: ActionPolicy;
  readonly requirements: readonly Requirement[];
  readonly origin: string;
}

/** What the agent decided to do, chosen from the shared action library alone. */
export type Intent =
  | "coupon_cap"
  | "coupon_drop"
  | "delivery_charge"
  | "catalogue_search"
  | "sort_results"
  | "filter_category"
  | "cart_quantity"
  | "duplicate_line"
  | "field_validation"
  | "responsive_layout";

/**
 * The agent. It reads the requirement, picks one permitted intent, drives the
 * page through the adapter and judges the result against arithmetic it works
 * out from the document. It knows nothing about any particular shop: every
 * control is found by meaning and every expectation comes from the PRD.
 */
export function createCaseRunner(options: CaseRunnerOptions): CaseRunner {
  const byId = new Map(options.requirements.map((requirement) => [requirement.id, requirement]));
  // One rule may lean on a code another rule states; both are in the approved document.
  const documentText = options.requirements.map(requirementText).join(" ");
  // One extra case per requirement at most: a budget is not there to be filled.
  const probed = new Set<string>();

  return {
    async attempt(
      testCase: TestCase,
      attemptIndex = 0,
      deadline = Number.POSITIVE_INFINITY,
      signals: AttemptSignals = {},
    ): Promise<AttemptResult> {
      // A later pass is a recovery, and says so even when it stops before it
      // reaches a step that can name a finer stage.
      const probe: Probe = {
        ownership: "none",
        stage: attemptIndex === 0 ? "case_setup" : "recovery",
      };
      const now = options.now ?? Date.now;
      const trust: EvidenceTrust = options.evidenceTrust ?? "unknown";
      const cancelled = signals.cancelled ?? ((): boolean => false);
      // One gate for every screenshot this attempt might take, whatever the
      // verdict turns out to be. Nothing else reaches the adapter's shutter.
      const gate: CaptureGate = {
        adapter: options.adapter,
        probe,
        policy: options.policy,
        trust,
        deadline,
        now,
        cancelled,
        recoveriesLeft: signals.recoveriesLeft ?? 0,
      };
      // Every exit that is not a verdict carries its diagnostics, collected
      // from what was already seen plus one masked screenshot. Nothing here
      // navigates, presses anything or retries.
      const finish = async (result: AttemptResult): Promise<AttemptResult> => {
        if (result.kind === "match" || result.kind === "mismatch") return result;
        return {
          ...result,
          diagnostics: await collectFailureDiagnostics(gate),
        };
      };

      const requirement = byId.get(testCase.requirementIds[0] ?? "");
      if (requirement === undefined) {
        // No cause is assigned: a missing requirement is a state nobody can see
        // on the page, so the honest code is the unknown one.
        probe.code = "UNKNOWN_EXECUTION_ERROR";
        return finish({
          kind: "blocked",
          reason: "The requirement behind this case is no longer in the project.",
        });
      }
      const offOrigin = checkOrigin(options.policy, options.origin);
      if (offOrigin !== null) {
        probe.stage = "navigation";
        probe.code = "NAVIGATION_BLOCKED";
        // The origin itself was refused, so no page here belongs to this run.
        probe.ownership = "left_origin";
        return finish({ kind: "blocked", reason: offOrigin.detail });
      }

      const text = requirementText(requirement);
      const invalid = checkCaseSpec(requirement, testCase, text);
      if (invalid !== null) {
        probe.code = "TEST_DATA_UNAVAILABLE";
        return finish(invalid);
      }
      probe.stage = "intent_derivation";
      const intent = deriveIntent(requirement, testCase, text);
      if (intent === null) {
        probe.code = "UNSUPPORTED_INTENT";
        return finish({
          kind: "blocked",
          reason: `ShipCheck could not turn “${requirement.text}” into an action it is allowed to take, so nothing was attempted.`,
        });
      }

      probe.intendedAction = intent;
      probe.stage = "interaction";
      const context: Context = {
        ...options,
        requirement,
        testCase,
        text,
        intent,
        documentText,
        trail: [],
        probe,
        gate,
      };
      try {
        const result = await RUNNERS[intent](context);
        const withActions =
          context.trail.length === 0 ? result : { ...result, actions: [...context.trail] };
        return await finish(withActions);
      } catch (error) {
        probe.code = codeForError(error);
        // A browser that has gone owns no page, and a page the run left is not
        // this case's either. Both drop what was read, so neither the counts
        // nor a picture can describe a page this attempt no longer stands on.
        noteOwnershipFromError(probe, error);
        return await finish({
          kind: "interaction_failed",
          reason: describeError(error),
          actions: [...context.trail],
        });
      }
    },

    async reset(): Promise<void> {
      await options.adapter.reset();
    },

    propose(testCase: TestCase, result: AttemptResult): TestCase | null {
      // Only an observation justifies an extra case, and only inside the
      // approved rules: a confirmed money mismatch is worth one boundary probe.
      if (result.kind !== "mismatch") return null;
      if (testCase.type === "boundary") return null;
      const requirementId = testCase.requirementIds[0] ?? "";
      if (probed.has(requirementId)) return null;
      const requirement = byId.get(requirementId);
      if (requirement === undefined) return null;
      const threshold = findThresholds(requirementText(requirement))[0];
      if (threshold === undefined) return null;
      probed.add(requirementId);
      return {
        ...testCase,
        id: `${testCase.id}a`,
        title: `${testCase.title} — at the stated boundary`,
        type: "boundary",
        source: "adaptive",
        adaptiveReason: `the figure was wrong once, so the boundary at ${formatPaise(threshold.amount)} is worth one check`,
        selected: true,
      };
    },
  };
}

/**
 * What the current step was trying to do, and what the page looked like while
 * it tried. Written as the attempt proceeds and read only when it fails, so a
 * stopped check can explain itself without re-opening or re-touching anything.
 */
interface Probe {
  /**
   * Whether this attempt has established that it is looking at an approved
   * page in the current context. It starts at `none`: a check that stops
   * before it reads a page has no page of its own and is never photographed.
   */
  ownership: PageOwnership;
  code?: DiagnosticCode | undefined;
  stage?: ExecutionStage | undefined;
  intendedAction?: string | undefined;
  candidates?: { role: string; name: string; score?: number; tied?: boolean }[] | undefined;
  observation?: Observation | undefined;
}

interface Context extends CaseRunnerOptions {
  readonly documentText: string;
  readonly requirement: Requirement;
  readonly testCase: TestCase;
  readonly text: string;
  readonly intent: Intent;
  /** What has been done on the page so far, in order, safe to publish. */
  readonly trail: string[];
  /** Diagnostic state for this attempt. Never read on a successful path. */
  readonly probe: Probe;
  /** The one gate every screenshot of this attempt passes through. */
  readonly gate: CaptureGate;
}

/** What the coordinator tells an attempt about the run around it. */
export interface AttemptSignals {
  /** True once the run has been cancelled; read, never remembered. */
  readonly cancelled?: () => boolean;
  /** Recoveries this case may still attempt after this one. */
  readonly recoveriesLeft?: number;
}

/** Records the step about to be taken, and clears the last step's verdict. */
function beginStep(
  context: Context,
  intendedAction: string,
  stage: ExecutionStage = "interaction",
): void {
  context.probe.intendedAction = intendedAction;
  context.probe.stage = stage;
  context.probe.code = undefined;
  context.probe.candidates = undefined;
}

/** Names the cause of the step that just failed. Only ever called with evidence. */
function markFailure(
  context: Context,
  code: DiagnosticCode,
  extras: {
    readonly stage?: ExecutionStage;
    readonly candidates?: readonly { role: string; name: string; score?: number; tied?: boolean }[];
  } = {},
): void {
  context.probe.code = code;
  if (extras.stage !== undefined) context.probe.stage = extras.stage;
  if (extras.candidates !== undefined) context.probe.candidates = [...extras.candidates];
}

/**
 * One observation, remembered so a later failure can describe the page, and
 * the one place ownership is established. The address the page reports is
 * checked against the approval every time, so a redirect that happened between
 * two steps takes the attempt's ownership away rather than being photographed.
 */
async function observeWithProbe(context: Context): Promise<Observation> {
  const observation = await context.adapter.observe();
  takeOwnership(context.probe, context.policy, observation);
  return observation;
}

/** Ownership follows the page actually in front of the attempt, never a hope. */
function takeOwnership(probe: Probe, policy: ActionPolicy, observation: Observation): void {
  // Once an attempt has touched a sign-in or a payment, nothing later in the
  // same attempt wins the right to photograph it back.
  if (probe.ownership === "unsafe_context") {
    probe.observation = observation;
    return;
  }
  if (checkOrigin(policy, observation.origin) === null) {
    probe.observation = observation;
    probe.ownership = "owned";
    return;
  }
  // Not the site under test: the facts and any picture of it are dropped.
  probe.observation = undefined;
  probe.ownership = "left_origin";
}

/** What a thrown error says about whether a page is still there to photograph. */
function noteOwnershipFromError(probe: Probe, error: unknown): void {
  const message = (error instanceof Error ? error.message : String(error)).toLowerCase();
  if (message.includes("not open") || message.includes("closed") || message.includes("not available")) {
    probe.observation = undefined;
    probe.ownership = "browser_gone";
    return;
  }
  if (message.includes("outside the approved origin")) {
    probe.observation = undefined;
    probe.ownership = "left_origin";
  }
}

/**
 * What a stopped attempt knows, without touching the page again beyond at most
 * one masked screenshot of a page this attempt owns. Counts come from the
 * observation already taken, so an attempt that never observed anything
 * reports no counts at all rather than zeroes it did not measure.
 *
 * Diagnostic collection is best effort and can never change a verdict: if it
 * fails in a way nobody foresaw, that is reported in place of the evidence and
 * the execution failure behind it is returned untouched.
 */
async function collectFailureDiagnostics(gate: CaptureGate): Promise<AttemptDiagnosticsDraft> {
  const probe = gate.probe;
  let page: PageDiagnostics | undefined;
  try {
    const observation = probe.observation;
    page =
      observation === undefined
        ? undefined
        : pageDiagnosticsFrom(observation, {
            products: catalogueItems(observation).length,
            ...(probe.candidates === undefined ? {} : { candidates: probe.candidates }),
          });
  } catch (error) {
    // Never silent, and never fatal: the facts are dropped, not the failure.
    return {
      ...(probe.code === undefined ? {} : { code: probe.code }),
      ...(probe.stage === undefined ? {} : { stage: probe.stage }),
      ...(probe.intendedAction === undefined ? {} : { intendedAction: probe.intendedAction }),
      evidenceUnavailableReason: redact(
        `The page facts could not be read for this diagnostic: ${describeError(error)}`,
        DIAGNOSTIC_LIMITS.reason,
      ),
    };
  }

  const evidence = await captureEvidence(gate);
  return {
    ...(probe.code === undefined ? {} : { code: probe.code }),
    ...(probe.stage === undefined ? {} : { stage: probe.stage }),
    ...(probe.intendedAction === undefined ? {} : { intendedAction: probe.intendedAction }),
    ...(page === undefined ? {} : { page }),
    ...evidence,
  };
}

/* ----------------------------------------------------------------------- */
/* The one capture path                                                      */
/* ----------------------------------------------------------------------- */

/** A screenshot is worth waiting a few seconds for, and never longer. */
const CAPTURE_BUDGET_MS = 5_000;
/** Below this there is no point starting: a capture needs room to finish. */
const CAPTURE_FLOOR_MS = 200;
/** Time held back for each recovery this case may still attempt. */
const RECOVERY_RESERVE_MS = 2_000;
/** A data URL longer than this is dropped rather than carried through a report. */
const MAX_EVIDENCE_CHARS = 1_500_000;

/** A value from a capture nobody is waiting for any more. */
const DISCARDED = Symbol("discarded");
const TIMED_OUT = Symbol("timed_out");
const CANCELLED = Symbol("cancelled");

/** What a capture produced, in the shape every surface reads it in. */
export interface EvidenceOutcome {
  readonly evidenceRef?: string;
  readonly evidenceUnavailableReason?: string;
}

/**
 * How much capture work an adapter still has outstanding. One adapter drives
 * one page, so one capture at a time is the whole invariant: a capture that
 * has not settled still holds the page, whether or not anyone is waiting for
 * it, and no second shutter is allowed while it does.
 */
export interface CaptureActivity {
  /** Captures started whose promise has not settled yet. Never above one. */
  readonly active: number;
  /** The most that were ever outstanding at once. Never above one. */
  readonly peak: number;
  /** Captures whose answer arrived too late to be used, and was dropped. */
  readonly abandoned: number;
  /** Captures that were never started, with the reason counted once each. */
  readonly skipped: number;
}

interface MutableActivity {
  active: number;
  peak: number;
  abandoned: number;
  skipped: number;
  /**
   * Held from the moment a caller passes the cheap checks until its capture
   * either starts or is given up. It is taken and released without awaiting
   * anything in between, so two callers cannot both pass the check and then
   * both start a capture across an await.
   */
  reserved: boolean;
}

const ACTIVITY = new WeakMap<BrowserAdapter, MutableActivity>();

function activityOf(adapter: BrowserAdapter): MutableActivity {
  const found = ACTIVITY.get(adapter);
  if (found !== undefined) return found;
  const fresh: MutableActivity = {
    active: 0,
    peak: 0,
    abandoned: 0,
    skipped: 0,
    reserved: false,
  };
  ACTIVITY.set(adapter, fresh);
  return fresh;
}

/** The outstanding capture work for one adapter, as a reading, not a handle. */
export function captureActivity(adapter: BrowserAdapter): CaptureActivity {
  const { active, peak, abandoned, skipped } = activityOf(adapter);
  return { active, peak, abandoned, skipped };
}

/** Everything a capture is allowed to depend on, read at the moment it runs. */
interface CaptureGate {
  readonly adapter: BrowserAdapter;
  readonly probe: Probe;
  readonly policy: ActionPolicy;
  readonly trust: EvidenceTrust;
  readonly deadline: number;
  readonly now: () => number;
  readonly cancelled: () => boolean;
  /** Recoveries this case may still attempt, whose time must be left alone. */
  readonly recoveriesLeft: number;
}

/**
 * The only way a screenshot is ever taken, whatever the verdict: a match, a
 * mismatch, a confirmation, a recovery or a diagnostic all come through here.
 * Every condition is checked at the moment of capture rather than remembered
 * from earlier in the attempt, and a refusal is a sentence a reader can act on
 * rather than silence.
 *
 * The time a capture may take is fixed here as an absolute moment. Nothing
 * after this point may move it: the checks that follow spend it, and what is
 * left over is all the adapter gets.
 */
async function captureEvidence(gate: CaptureGate): Promise<EvidenceOutcome> {
  const activity = activityOf(gate.adapter);
  const skip = (reason: string): EvidenceOutcome => {
    activity.skipped += 1;
    return { evidenceUnavailableReason: reason };
  };

  if (gate.cancelled()) {
    return skip("The run was cancelled, so no screenshot was taken.");
  }
  const allowed = evidenceEligibility({ ownership: gate.probe.ownership, trust: gate.trust });
  if (!allowed.eligible) return skip(allowed.reason);
  // One adapter, one page, one shutter. A capture that has not settled still
  // holds that page, so nothing is ever started beside it; an answer nobody
  // waited for does not release it either, only the operation settling does.
  if (activity.active > 0 || activity.reserved) {
    return skip("A previous screenshot had not finished, so no new one was started.");
  }
  const budget = captureBudget(gate);
  if (budget === null) {
    return skip(
      gate.recoveriesLeft > 0
        ? "The time left in this case was kept for another attempt, so no screenshot was taken."
        : "No time was left in this case's limit, so no screenshot was taken.",
    );
  }
  // Taken here, with nothing awaited between the check above and this line, so
  // two callers can never both believe the adapter is free.
  activity.reserved = true;
  // From now on the capture may use time up to this moment and no further.
  const until = gate.now() + budget;

  try {
    // The page in front of the attempt right now, not the one it last read: a
    // redirect between the observation and the shutter loses ownership here.
    // It is bounded by the same deadline, because it is the capture's own time
    // it is spending.
    const verified = await verifyOwnership(gate, until);
    if (verified !== null) return skip(verified);
    // Cancellation and the clock are both read again: either may have changed
    // while the page was being confirmed.
    if (gate.cancelled()) {
      return skip("The run was cancelled, so no screenshot was taken.");
    }
    const left = until - gate.now();
    if (left < CAPTURE_FLOOR_MS) {
      return skip(
        "Confirming which page was on screen used the time this screenshot had, so none was taken.",
      );
    }
    return await boundedCapture(gate, left, activity);
  } catch (error) {
    return {
      evidenceUnavailableReason: redact(
        `Screenshot unavailable: ${describeError(error)}`,
        DIAGNOSTIC_LIMITS.reason,
      ),
    };
  } finally {
    // Released on every exit. A capture that actually started has taken the
    // outstanding slot instead, and keeps it until it settles.
    activity.reserved = false;
  }
}

/** The time a capture may take, or null when it may not run at all. */
function captureBudget(gate: CaptureGate): number | null {
  if (!Number.isFinite(gate.deadline)) return CAPTURE_BUDGET_MS;
  const remaining = gate.deadline - gate.now();
  // A recovery that may still be attempted keeps its time: evidence is
  // best-effort and never worth the attempt that could have succeeded.
  const usable = remaining - gate.recoveriesLeft * RECOVERY_RESERVE_MS;
  if (usable < CAPTURE_FLOOR_MS) return null;
  return Math.min(CAPTURE_BUDGET_MS, usable);
}

/**
 * Asks the adapter where it actually is, inside the capture's own deadline. An
 * adapter that cannot say keeps the ownership the attempt established, which
 * is all it can offer; one that can is believed over anything remembered, and
 * one that does not answer in time has told us nothing we may photograph.
 */
async function verifyOwnership(gate: CaptureGate, until: number): Promise<string | null> {
  const ask = gate.adapter.currentOrigin?.bind(gate.adapter);
  if (ask === undefined) return null;
  const allowance = Math.max(0, until - gate.now());
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // A late answer or a late failure is observed here, so a slow adapter can
    // neither hold the case open nor raise an unhandled rejection.
    const asked = ask().then(
      (origin) => origin,
      (error: unknown) => {
        throw error;
      },
    );
    const bounded = new Promise<typeof TIMED_OUT>((resolve) => {
      timer = setTimeout(() => {
        resolve(TIMED_OUT);
      }, allowance);
    });
    const answer = await Promise.race([asked, bounded]);
    if (answer === TIMED_OUT) {
      asked.catch(() => {
        /* observed: a late failure is nobody's business now */
      });
      return "The page could not be confirmed inside this screenshot's time, so none was taken.";
    }
    const refusal = checkOrigin(gate.policy, answer);
    if (refusal !== null) {
      gate.probe.ownership = "left_origin";
      gate.probe.observation = undefined;
      return "The page moved off the approved origin before the screenshot, so none was taken.";
    }
    return null;
  } catch (error) {
    noteOwnershipFromError(gate.probe, error);
    return redact(
      `The page could not be confirmed before the screenshot, so none was taken: ${describeError(error)}`,
      DIAGNOSTIC_LIMITS.reason,
    );
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * One masked screenshot of the page as it stands. Masking is the adapter's
 * own, so an adapter that cannot mask cannot be captured. The adapter is given
 * the bound and is expected to stop itself; the timer here is only a backstop
 * for one that does not, and it fires at the caller's own deadline rather than
 * a moment later, because that deadline is the case's time and not ours to
 * extend. Whatever such a capture finally returns is discarded where it
 * stands, a late rejection included, so a wedged page can never raise an
 * unhandled rejection or reach the case that follows; and because the
 * outstanding slot is held until the adapter's promise really settles, nothing
 * is ever started beside it.
 */
async function boundedCapture(
  gate: CaptureGate,
  budget: number,
  activity: MutableActivity,
): Promise<EvidenceOutcome> {
  let abandoned = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let watch: ReturnType<typeof setInterval> | undefined;

  activity.active += 1;
  activity.peak = Math.max(activity.peak, activity.active);
  // Handlers are attached before anything is awaited, so there is no window in
  // which a rejection is unobserved, and no result can arrive unguarded.
  const guarded: Promise<CaptureResult | typeof DISCARDED> = gate.adapter
    .captureMasked({ timeoutMs: Math.round(budget) })
    .then(
      (shot) => {
        activity.active -= 1;
        if (!abandoned) return shot;
        activity.abandoned += 1;
        return DISCARDED;
      },
      (error: unknown) => {
        activity.active -= 1;
        if (abandoned) {
          activity.abandoned += 1;
          return DISCARDED;
        }
        return {
          unavailableReason: redact(
            `Screenshot unavailable: ${describeError(error)}`,
            DIAGNOSTIC_LIMITS.reason,
          ),
        };
      },
    );
  try {
    const stopped = new Promise<typeof TIMED_OUT | typeof CANCELLED>((resolve) => {
      timer = setTimeout(() => {
        resolve(TIMED_OUT);
      }, budget);
      // Cancellation reaches a capture that is already running: it is dropped
      // at once rather than held until its own bound runs out.
      watch = setInterval(() => {
        if (gate.cancelled()) resolve(CANCELLED);
      }, 25);
    });
    const shot = await Promise.race([guarded, stopped]);
    if (shot === CANCELLED) {
      return {
        evidenceUnavailableReason: "The run was cancelled, so no screenshot was kept.",
      };
    }
    if (shot === TIMED_OUT || shot === DISCARDED) {
      return {
        evidenceUnavailableReason: `The screenshot did not arrive within ${String(
          Math.round(budget),
        )} ms, so none was kept.`,
      };
    }
    if (!("ref" in shot)) {
      return { evidenceUnavailableReason: redact(shot.unavailableReason, DIAGNOSTIC_LIMITS.reason) };
    }
    if (shot.ref.length > MAX_EVIDENCE_CHARS) {
      return {
        evidenceUnavailableReason:
          "The screenshot was larger than the report may carry, so it was dropped.",
      };
    }
    // A cancellation that lands while the picture was being read still wins:
    // nothing collected after the run stopped is kept.
    if (gate.cancelled()) {
      return { evidenceUnavailableReason: "The run was cancelled, so no screenshot was kept." };
    }
    return { evidenceRef: shot.ref };
  } finally {
    // Nothing that arrives after this point may be written anywhere.
    abandoned = true;
    if (timer !== undefined) clearTimeout(timer);
    if (watch !== undefined) clearInterval(watch);
  }
}

/**
 * One refusal from the ranker, named and evidenced: the controls that were
 * weighed and how they scored, so a reader can see why none was chosen.
 */
function refusedTarget(
  context: Context,
  ranked: readonly Ranked<{ readonly role: string; readonly name: string }>[],
  chosen: { readonly reason: "ambiguous" | "none"; readonly detail: string },
  notFound: DiagnosticCode,
): AttemptResult {
  markFailure(context, chosen.reason === "ambiguous" ? "AMBIGUOUS_CONTROL" : notFound, {
    candidates: ranked.slice(0, 5).map((entry) => ({
      role: entry.item.role,
      name: entry.item.name,
      score: entry.score,
      tied: entry.tied,
    })),
  });
  return chosen.reason === "ambiguous"
    ? { kind: "blocked", reason: chosen.detail }
    : { kind: "interaction_failed", reason: chosen.detail };
}

/** Records one safe action. Values a person typed are described, never quoted. */
function note(context: Context, sentence: string): void {
  context.trail.push(sentence);
}

const RUNNERS: Record<Intent, (context: Context) => Promise<AttemptResult>> = {
  coupon_cap: runCouponCap,
  coupon_drop: runCouponDrop,
  delivery_charge: runDeliveryCharge,
  catalogue_search: runSearch,
  sort_results: runSort,
  filter_category: runFilter,
  cart_quantity: runQuantity,
  duplicate_line: runDuplicateLine,
  field_validation: runFieldValidation,
  responsive_layout: runResponsive,
};

export function deriveIntent(
  requirement: Requirement,
  testCase: TestCase,
  text = requirementText(requirement),
): Intent | null {
  const lower = text.toLowerCase();
  if (requirement.category === "responsive" || testCase.viewport === "mobile") return "responsive_layout";
  if (/coupon|promo|voucher|discount/.test(lower)) {
    return /no longer|removed|stops being met|drop/.test(lower) ? "coupon_drop" : "coupon_cap";
  }
  if (/delivery|shipping/.test(lower) && /pincode|postcode/.test(lower)) return "field_validation";
  if (/delivery charge|delivery costs|delivery is free|free delivery|shipping is free/.test(lower)) {
    return "delivery_charge";
  }
  if (/already in the cart|twice|one line/.test(lower)) return "duplicate_line";
  if (/quantity/.test(lower)) return "cart_quantity";
  if (/search/.test(lower)) return "catalogue_search";
  if (/sort|cheapest|low to high|order by price/.test(lower)) return "sort_results";
  if (/categor/.test(lower)) return "filter_category";
  if (/email|pincode|postcode|valid|rejected|required/.test(lower)) return "field_validation";
  return null;
}

export function requirementText(requirement: Requirement): string {
  return [requirement.text, requirement.expected, ...requirement.constraints, ...requirement.sourceSpans.map((span) => span.text)]
    .join(" ")
    .replace(/\s+/g, " ");
}



/**
 * The guard at the runner's door. Every case is checked here, however it
 * arrived: approved in the plan, added by adaptation, or sent back by a rerun.
 * A case whose input no longer matches the rule it came from is not run at a
 * value nobody approved; it is returned unchecked, with both figures named.
 */
export function checkCaseSpec(
  requirement: Requirement,
  testCase: TestCase,
  text = requirementText(requirement),
): AttemptResult | null {
  const parsed = testCaseSchema.safeParse(testCase);
  if (!parsed.success) {
    return {
      kind: "blocked",
      reason: `${testCase.id} is not a valid test case, so nothing was attempted.`,
    };
  }
  const target = testCase.target;
  if (target === undefined) return null;
  if (!testCase.requirementIds.includes(target.sourceRuleId)) {
    return {
      kind: "blocked",
      reason: `${testCase.id} asks for an input taken from ${target.sourceRuleId}, which this case does not test.`,
    };
  }
  const thresholds = findThresholds(text);
  const still = thresholds.some(
    (threshold) =>
      threshold.amount === target.ruleAmountPaise && threshold.operator === target.ruleOperator,
  );
  if (!still) {
    return {
      kind: "interaction_failed",
      reason:
        `This case was approved against ${formatPaise(target.ruleAmountPaise)} in ` +
        `${requirement.id}, and the requirement no longer states that figure. ` +
        `Nothing was run, because the approved input no longer belongs to the rule.`,
    };
  }
  return null;
}

/* ----------------------------------------------------------------------- */
/* Building the cart a case was approved for                                */
/* ----------------------------------------------------------------------- */

interface CartPlan {
  readonly item: CatalogueItem;
  readonly quantity: number;
  readonly second?: CatalogueItem;
}

/**
 * Finds the simplest cart of visible products that reaches the requested
 * subtotal exactly: one item, then one item in a permitted quantity, then a
 * pair. Nothing else is tried, because a cart nobody asked for cannot stand in
 * for the one the case was approved with.
 */
export function cartPlanFor(items: readonly CatalogueItem[], target: Paise, maxQuantity = 10): CartPlan | null {
  const usable = items.filter((item) => item.price > 0);
  const single = usable.find((item) => item.price === target);
  if (single !== undefined) return { item: single, quantity: 1 };

  for (let quantity = 2; quantity <= maxQuantity; quantity += 1) {
    const match = usable.find((item) => item.price * quantity === target);
    if (match !== undefined) return { item: match, quantity };
  }

  for (let i = 0; i < usable.length; i += 1) {
    for (let j = i; j < usable.length; j += 1) {
      const first = usable[i];
      const second = usable[j];
      if (first === undefined || second === undefined) continue;
      if (first.price + second.price === target) return { item: first, quantity: 1, second };
    }
  }
  return null;
}

/** The closest subtotal the catalogue can reach, for an honest "unchecked" reason. */
function nearestReachable(items: readonly CatalogueItem[], target: Paise): Paise | null {
  const reachable = new Set<Paise>();
  for (const item of items) {
    if (item.price <= 0) continue;
    for (let quantity = 1; quantity <= 10; quantity += 1) reachable.add(item.price * quantity);
    for (const other of items) if (other.price > 0) reachable.add(item.price + other.price);
  }
  let best: Paise | null = null;
  for (const amount of reachable) {
    if (best === null || Math.abs(amount - target) < Math.abs(best - target)) best = amount;
  }
  return best;
}

/**
 * Puts the approved cart together and reads the subtotal back from the page.
 * Returns the verified subtotal, or an unchecked result naming what was asked
 * for and what the shop actually showed. It never settles for a near miss.
 */
async function buildCartTo(context: Context, target: CaseTarget): Promise<{ subtotal: Paise } | AttemptResult> {
  const start = await observeWithProbe(context);
  const items = catalogueItems(start);
  const plan = cartPlanFor(items, target.amountPaise);
  if (plan === null) {
    // Three different problems, never reported as one: nothing was read from
    // the page, or products were read but no combination of them reaches the
    // approved subtotal. The second is not a missing product, and no code in
    // the set names it, so it keeps the honest unknown and relies on the
    // explanation, which states both figures.
    markFailure(context, items.length === 0 ? "EMPTY_CATALOGUE" : "UNKNOWN_EXECUTION_ERROR");
    const nearest = nearestReachable(items, target.amountPaise);
    return {
      kind: "interaction_failed",
      reason:
        `This case asks for a subtotal of exactly ${formatPaise(target.amountPaise)} before discounts, ` +
        `and no combination of the products on sale reaches it` +
        `${nearest === null ? "" : `; the nearest the catalogue can make is ${formatPaise(nearest)}`}. ` +
        `Nothing was tested, because a different cart would not answer this rule.`,
    };
  }

  const added = await addProduct(context, start, (price) => price === plan.item.price, plan.item.name);
  if (added !== null) return added;

  if (plan.quantity > 1) {
    const withLine = await observeWithProbe(context);
    const spin = withLine.controls.find((control) => control.role === "spinbutton");
    if (spin === undefined) {
      return {
        kind: "interaction_failed",
        reason:
          `Reaching ${formatPaise(target.amountPaise)} needs ${String(plan.quantity)} of ` +
          `“${plan.item.name}”, and the cart offers no quantity to set.`,
      };
    }
    const raised = await context.adapter.fill(
      { role: spin.role, name: spin.name, nth: 0 },
      String(plan.quantity),
    );
    const failure = resultToFailure(context, raised);
    if (failure !== null) return failure;
    note(context, `Set the quantity of “${plan.item.name}” to ${String(plan.quantity)}.`);
  }

  const second = plan.second;
  if (second !== undefined) {
    const catalogue = await observeWithProbe(context);
    const addedSecond = await addProduct(context, catalogue, (price) => price === second.price, second.name);
    if (addedSecond !== null) return addedSecond;
  }

  const after = await observeWithProbe(context);
  const subtotal = labelledAmount(after.visibleText, LABELS.subtotal);
  if (subtotal === null) {
    return { kind: "interaction_failed", reason: "The cart showed no subtotal, so the setup could not be verified." };
  }
  note(context, `Read the subtotal before any discount: ${formatPaise(subtotal)}.`);
  if (subtotal !== target.amountPaise) {
    return {
      kind: "interaction_failed",
      reason:
        `This case asks for a subtotal of exactly ${formatPaise(target.amountPaise)}, ` +
        `and the cart settled at ${formatPaise(subtotal)}. The rule was not judged on a cart it was not written for.`,
    };
  }
  return { subtotal };
}

/* ----------------------------------------------------------------------- */
/* Intents                                                                  */
/* ----------------------------------------------------------------------- */

async function runCouponCap(context: Context): Promise<AttemptResult> {
  const rule = couponRule(context.text);
  if (rule === null) {
    markFailure(context, "TEST_DATA_UNAVAILABLE", { stage: "case_setup" });
    return { kind: "blocked", reason: "The document does not state a coupon percentage, so nothing can be checked." };
  }
  const target = context.testCase.target;
  let subtotal: Paise;
  if (target !== undefined) {
    // The approved input, reached exactly or not at all.
    const built = await buildCartTo(context, target);
    if ("kind" in built) return built;
    subtotal = built.subtotal;
  } else {
    const start = await observeWithProbe(context);
    const added = await addProduct(context, start, (price) => meetsThreshold(price, rule.threshold, rule.operator));
    if (added !== null) return added;
    const afterAdd = await observeWithProbe(context);
    const read = labelledAmount(afterAdd.visibleText, LABELS.subtotal);
    if (read === null) {
      return { kind: "interaction_failed", reason: "No subtotal was visible after adding a product." };
    }
    subtotal = read;
  }

  const applied = await applyCoupon(context, rule.code);
  if (applied !== null) return applied;

  const after = await observeWithProbe(context);
  const observed = labelledAmount(after.visibleText, LABELS.discount);
  if (observed === null) {
    return { kind: "interaction_failed", reason: `No discount line appeared after applying ${rule.code}.` };
  }
  // Worked out from the approved rule and the verified subtotal, never from
  // the figure the page happens to be showing.
  const expected = meetsThreshold(subtotal, rule.threshold, rule.operator)
    ? cappedPercentDiscount(subtotal, rule)
    : 0;
  return compare(
    context,
    `${formatPaise(expected)} off a subtotal of ${formatPaise(subtotal)}`,
    `${formatPaise(Math.abs(observed))} off`,
    Math.abs(observed) === expected,
  );
}

async function runCouponDrop(context: Context): Promise<AttemptResult> {
  const rule = couponRule(context.text) ?? couponRule(context.documentText);
  if (rule === null) {
    markFailure(context, "TEST_DATA_UNAVAILABLE", { stage: "case_setup" });
    return { kind: "blocked", reason: "The document does not state the coupon this rule depends on." };
  }
  const start = await observeWithProbe(context);
  // A cart that can stop qualifying: one cheap line, raised until it qualifies
  // and then lowered again, which is the case the document describes.
  const cheap = catalogueItems(start)
    .filter((item) => item.price > 0 && !meetsThreshold(item.price, rule.threshold, rule.operator))
    .sort((a, b) => b.price - a.price)[0];

  const added = await addProduct(
    context,
    start,
    cheap === undefined
      ? (price) => meetsThreshold(price, rule.threshold, rule.operator)
      : (price) => price === cheap.price,
  );
  if (added !== null) return added;

  if (cheap !== undefined) {
    const needed = Math.ceil(rule.threshold / cheap.price) + (rule.operator === "greater_than" ? 1 : 0);
    const withLine = await observeWithProbe(context);
    const spin = withLine.controls.find((control) => control.role === "spinbutton");
    if (spin === undefined) {
      return { kind: "interaction_failed", reason: "The cart offers no quantity to raise or lower." };
    }
    const raised = await context.adapter.fill(
      { role: spin.role, name: spin.name, nth: 0 },
      String(Math.min(10, needed)),
    );
    const failure = resultToFailure(context, raised);
    if (failure !== null) return failure;
  }

  const qualifying = labelledAmount((await observeWithProbe(context)).visibleText, LABELS.subtotal) ?? 0;
  if (!meetsThreshold(qualifying, rule.threshold, rule.operator)) {
    return {
      kind: "interaction_failed",
      reason: `The cart could not be brought to ${formatPaise(rule.threshold)}, so the coupon has nothing to qualify for.`,
    };
  }

  const applied = await applyCoupon(context, rule.code);
  if (applied !== null) return applied;
  const taken = labelledAmount((await observeWithProbe(context)).visibleText, LABELS.discount);
  if (taken === null || taken === 0) {
    return {
      kind: "interaction_failed",
      reason: `${rule.code} took nothing off, so there is no discount to watch for.`,
    };
  }

  const reduced = await reduceCartBelow(context, rule.threshold, rule.operator);
  if (reduced !== null) return reduced;

  const after = await observeWithProbe(context);
  const subtotal = labelledAmount(after.visibleText, LABELS.subtotal) ?? 0;
  const discount = labelledAmount(after.visibleText, LABELS.discount);
  const observed = discount === null ? 0 : Math.abs(discount);
  const says = /coupon/i.test(after.visibleText) && /remov|no longer/i.test(after.visibleText);
  return compare(
    context,
    `no discount once the subtotal of ${formatPaise(subtotal)} no longer meets ${formatPaise(rule.threshold)}, and a note that the coupon was removed`,
    observed === 0
      ? says
        ? "no discount, and the cart says so"
        : "no discount, but the cart never says the coupon was removed"
      : `${formatPaise(observed)} still taken off`,
    observed === 0 && says,
  );
}

/** Lowers or removes until the subtotal no longer meets the threshold. */
async function reduceCartBelow(
  context: Context,
  threshold: Paise,
  operator: "at_least" | "greater_than",
): Promise<AttemptResult | null> {
  for (let step = 0; step < 4; step += 1) {
    const observation = await observeWithProbe(context);
    const subtotal = labelledAmount(observation.visibleText, LABELS.subtotal);
    if (subtotal === null) return { kind: "interaction_failed", reason: "The cart shows no subtotal." };
    if (!meetsThreshold(subtotal, threshold, operator)) return null;

    const spin = observation.controls.find(
      (control) => control.role === "spinbutton" && Number(control.value) > 1,
    );
    // Which line gives way does not matter to the rule, so the first will do.
    const result =
      spin === undefined
        ? await context.adapter.click({ role: "button", name: removeLabel(observation), nth: 0 })
        : await context.adapter.fill({ role: spin.role, name: spin.name, nth: 0 }, "1");
    const failure = resultToFailure(context, result);
    if (failure !== null) return failure;
  }
  return {
    kind: "interaction_failed",
    reason: "The cart could not be brought below the threshold the rule depends on.",
  };
}

function removeLabel(observation: Observation): string {
  const words = SYNONYMS["remove_from_cart"] ?? ["remove"];
  const match = observation.roles.find(
    (entry) => entry.role === "button" && words.some((word) => entry.name.toLowerCase() === word),
  );
  return match?.name ?? "Remove";
}

async function runDeliveryCharge(context: Context): Promise<AttemptResult> {
  const threshold = findThresholds(context.text)[0];
  const fee = statedFee(context.text, threshold?.amount);
  if (threshold === undefined || fee === null) {
    markFailure(context, "TEST_DATA_UNAVAILABLE", { stage: "case_setup" });
    return { kind: "blocked", reason: "The document does not state both a delivery threshold and a charge." };
  }

  const target = context.testCase.target;
  let subtotal: Paise;
  if (target !== undefined) {
    const built = await buildCartTo(context, target);
    if ("kind" in built) return built;
    subtotal = built.subtotal;
  } else {
    const start = await observeWithProbe(context);
    const added = await addProduct(context, start, () => true);
    if (added !== null) return added;
    const read = labelledAmount((await observeWithProbe(context)).visibleText, LABELS.subtotal);
    if (read === null) return { kind: "interaction_failed", reason: "No subtotal was visible." };
    subtotal = read;
  }

  const after = await observeWithProbe(context);
  const charged = labelledAmount(after.visibleText, LABELS.delivery);
  const free = /free/i.test(lineWith(after.visibleText, LABELS.delivery) ?? "");
  const expected = meetsThreshold(subtotal, threshold.amount, threshold.operator) ? 0 : fee;
  const observed = free ? 0 : (charged ?? 0);
  return compare(
    context,
    `${expected === 0 ? "free delivery" : `${formatPaise(expected)} delivery`} on a subtotal of ${formatPaise(subtotal)} (${threshold.phrase})`,
    observed === 0 ? "free delivery" : `${formatPaise(observed)} delivery`,
    observed === expected,
  );
}

async function runSearch(context: Context): Promise<AttemptResult> {
  const start = await observeWithProbe(context);
  const term = searchTerm(context.text);
  if (term === null) {
    markFailure(context, "TEST_DATA_UNAVAILABLE", { stage: "case_setup" });
    return { kind: "blocked", reason: "The document names no term to search for." };
  }
  const expectedName = productContaining(start, term);
  if (expectedName === null) {
    return {
      kind: "blocked",
      reason: `Nothing in the catalogue matches “${term}”, so this rule cannot be checked here.`,
    };
  }
  const typed = await fillByMeaning(context, SYNONYMS["search_catalogue"]?.[0] ?? "search", term);
  if (typed !== null) return typed;

  const after = await observeWithProbe(context);
  const found = after.visibleText.toLowerCase().includes(expectedName.toLowerCase());
  return compare(
    context,
    `a search for “${term}” lists “${expectedName}”, because matching ignores letter case`,
    found ? `“${expectedName}” is listed` : `“${expectedName}” is not listed`,
    found,
  );
}

async function runSort(context: Context): Promise<AttemptResult> {
  const chosen = await chooseOption(context, "price low to high", /price|cheap|low/i);
  if ("refusal" in chosen) return chosen.refusal;

  // The control must actually be on the option that was chosen. A select that
  // ignored the choice is a limitation, not a sorted or an unsorted list.
  const after = await settled(context);
  if (after === null) {
    return {
      kind: "interaction_failed",
      reason: `The page kept changing after choosing “${chosen.option}”, so the order was never read from a settled list.`,
    };
  }
  // A select reports its own value, which is rarely the words on the option,
  // so the test is whether anything moved at all: the control's value, or the
  // page under it. Neither changing means the choice did not take.
  const control = after.controls.find(
    (entry) => entry.role === chosen.control.role && entry.name === chosen.control.name,
  );
  const valueMoved = control !== undefined && control.value !== chosen.before.value;
  const pageMoved = after.visibleText !== chosen.before.text;
  if (!valueMoved && !pageMoved) {
    return {
      kind: "interaction_failed",
      reason:
        `Choosing “${chosen.option}” in “${chosen.control.name}” changed neither the control nor the ` +
        `page, so there is no sorted list to judge.`,
    };
  }

  // The prices of the products as they are listed, in that order. Totals and
  // cart lines elsewhere on the page are not part of the ordering.
  const prices = catalogueItems(after)
    .map((item) => item.price)
    .filter((price) => price > 0);
  if (prices.length < 2) {
    return {
      kind: "interaction_failed",
      reason: "Fewer than two products were listed after sorting, so there is no order to judge.",
    };
  }
  const ascending = prices.every((price, index) => index === 0 || price >= (prices[index - 1] ?? 0));
  return compare(
    context,
    `products ordered by price as a number, cheapest first, after choosing “${chosen.option}”`,
    ascending
      ? `the prices read ${prices.slice(0, 4).map(formatPaise).join(", ")}, in ascending order`
      : `the prices read ${prices.slice(0, 4).map(formatPaise).join(", ")}`,
    ascending,
  );
}

async function runFilter(context: Context): Promise<AttemptResult> {
  const picked = await chooseCategory(context);
  if ("refusal" in picked) return picked.refusal;

  const after = await observeWithProbe(context);
  const leaked = picked.others.filter((other) => after.visibleText.includes(other));
  return compare(
    context,
    `only products in “${picked.option}” are listed`,
    leaked.length === 0
      ? `every product shown is in “${picked.option}”`
      : `a product labelled “${leaked.join("”, “")}” is still listed`,
    leaked.length === 0,
  );
}

async function runQuantity(context: Context): Promise<AttemptResult> {
  const start = await observeWithProbe(context);
  const added = await addProduct(context, start, () => true);
  if (added !== null) return added;

  const withLine = await observeWithProbe(context);
  const subtotalBefore = labelledAmount(withLine.visibleText, LABELS.subtotal);
  const spin = withLine.controls.find((control) => control.role === "spinbutton");
  if (spin === undefined || subtotalBefore === null) {
    return { kind: "interaction_failed", reason: "The cart offered no quantity control to change." };
  }
  const result = await context.adapter.fill({ role: spin.role, name: spin.name }, "0");
  if (!result.ok) return { kind: "interaction_failed", reason: result.detail };

  const after = await observeWithProbe(context);
  const subtotalAfter = labelledAmount(after.visibleText, LABELS.subtotal);
  const held = subtotalAfter !== null && subtotalAfter >= subtotalBefore;
  return compare(
    context,
    "a quantity below 1 is not accepted, so the line total does not drop below one unit",
    held
      ? `the subtotal stayed at ${formatPaise(subtotalAfter)}`
      : `the subtotal fell to ${formatPaise(subtotalAfter ?? 0)}`,
    held,
  );
}

async function runDuplicateLine(context: Context): Promise<AttemptResult> {
  const start = await observeWithProbe(context);
  const name = firstProductName(start);
  if (name === null) {
    markFailure(context, "PRODUCT_NOT_FOUND");
    return { kind: "interaction_failed", reason: "No product name could be read." };
  }
  const baseline = countOccurrences(start.visibleText, name);

  for (let i = 0; i < 2; i += 1) {
    const added = await addProduct(context, start, () => true, name);
    if (added !== null) return added;
  }

  const after = await observeWithProbe(context);
  const lines = countOccurrences(after.visibleText, name) - baseline;
  return compare(
    context,
    `one cart line for “${name}” after adding it twice`,
    lines === 1 ? "one cart line" : `${String(Math.max(0, lines))} cart lines`,
    lines === 1,
  );
}

async function runFieldValidation(context: Context): Promise<AttemptResult> {
  const pincode = /pincode|postcode/i.test(context.text);
  const value = pincode ? SYNTHETIC_VALUES.shortPincode : SYNTHETIC_VALUES.invalidEmail;
  const query = pincode ? "delivery pincode" : "email address";
  const before = await observeWithProbe(context);
  const typed = await fillByMeaning(context, query, value);
  if (typed !== null) return typed;

  // Some forms answer as you type and offer nothing to press. Only if nothing
  // has been said yet is a control looked for, and its absence is not a failure.
  let after = await observeWithProbe(context);
  let message = newMessage(before.visibleText, after.visibleText);
  if (message === null) {
    const submitted = await clickByMeaning(
      context,
      "button",
      pincode ? (SYNONYMS["check_delivery"]?.[0] ?? "check") : (SYNONYMS["submit_safe_form"]?.[0] ?? "place order"),
    );
    if (submitted !== null && submitted.kind === "blocked") return submitted;
    after = await observeWithProbe(context);
    message = newMessage(before.visibleText, after.visibleText);
  }

  return compare(
    context,
    `“${value}” is refused with a visible message and the action does not go through`,
    message === null ? "no message appeared and the entry was accepted" : `“${message}” appeared`,
    message !== null,
  );
}

async function runResponsive(context: Context): Promise<AttemptResult> {
  const { horizontalOverflowPx } = await context.adapter.measureOverflow();
  const observation = await observeWithProbe(context);
  return compare(
    context,
    `nothing overflows the ${observation.viewport} viewport sideways`,
    horizontalOverflowPx === 0
      ? "no sideways overflow was measured"
      : `${String(horizontalOverflowPx)} px of sideways overflow was measured`,
    horizontalOverflowPx === 0,
  );
}

/* ----------------------------------------------------------------------- */
/* Shared steps                                                             */
/* ----------------------------------------------------------------------- */

async function compare(
  context: Context,
  expected: string,
  observed: string,
  matched: boolean,
): Promise<AttemptResult> {
  // A verdict's evidence is held to the same policy as a failure's. Where the
  // attempt has not yet established which page it is on, one read-only
  // observation settles it: nothing is navigated or pressed to get a picture.
  if (context.probe.ownership === "none") {
    try {
      await observeWithProbe(context);
    } catch {
      // An unreadable page simply has no evidence; the verdict already stands
      // on the measurement that produced it.
    }
  }
  const evidence = await captureEvidence(context.gate);
  return {
    kind: matched ? "match" : "mismatch",
    expected,
    observed,
    ...evidence,
  };
}

/** Adds a product, choosing by price where the rule needs a particular one. */
async function addProduct(
  context: Context,
  catalogue: Observation,
  wanted: (price: Paise) => boolean,
  named?: string,
): Promise<AttemptResult | null> {
  beginStep(context, "add_to_cart");
  const buttons = distinct(catalogue.roles.filter((entry) => entry.role === "button"));
  const ranked = await context.rank(
    SYNONYMS["add_to_cart"]?.[0] ?? "add to cart",
    buttons,
    (entry) => entry.name,
  );
  const chosen = chooseTarget(ranked, 0.3);
  if ("refused" in chosen) return refusedTarget(context, ranked, chosen, "CONTROL_NOT_FOUND");

  // Each card's own price, so the product chosen is the one the rule needs.
  // Which copy of the control belongs to which product comes from the order of
  // the page itself, so a sold-out card cannot shift every position after it.
  const positions = controlPositions(catalogue, chosen.target.name);
  const item =
    named === undefined
      ? catalogueItems(catalogue).find((entry) => wanted(entry.price) && positions.has(entry.name))
      : catalogueItems(catalogue).find((entry) => entry.name === named);
  const nth = (item === undefined ? undefined : positions.get(item.name)) ?? 0;

  const result = await context.adapter.click({ ...chosen.target, nth });
  const failure = resultToFailure(context, result);
  if (failure === null) {
    note(
      context,
      item === undefined
        ? `Press “${chosen.target.name}” on the first product.`
        : `Add one “${item.name}” at ${formatPaise(item.price)} to the cart.`,
    );
  }
  return failure;
}

async function applyCoupon(context: Context, code: string): Promise<AttemptResult | null> {
  const typed = await fillByMeaning(context, "coupon code", code);
  if (typed !== null) return typed;
  const pressed = await clickByMeaning(context, "button", SYNONYMS["apply_coupon"]?.[0] ?? "apply");
  if (pressed === null) note(context, "Apply the coupon.");
  return pressed;
}

async function fillByMeaning(context: Context, query: string, value: string): Promise<AttemptResult | null> {
  beginStep(context, "fill_field");
  const observation = await observeWithProbe(context);
  const fields = observation.controls.filter(
    (control) => control.role === "textbox" || control.role === "searchbox",
  );
  if (fields.length === 0) {
    markFailure(context, "INPUT_NOT_FOUND");
    return { kind: "interaction_failed", reason: `No field to type “${query}” into.` };
  }
  const ranked = await context.rank(query, fields, (field) => field.name);
  const chosen = chooseTarget(ranked, 0.25);
  if ("refused" in chosen) return refusedTarget(context, ranked, chosen, "INPUT_NOT_FOUND");
  const failure = resultToFailure(context, await context.adapter.fill(chosen.target, value));
  if (failure === null) {
    // What was typed can be private, so the record says which field was used
    // and what kind of value went in, never the value itself.
    note(context, `Type a ${describeValue(query, value)} into “${chosen.target.name}”.`);
  }
  return failure;
}

/** Names the kind of value a field was given, without repeating it. */
function describeValue(query: string, value: string): string {
  if (/coupon|promo|voucher/i.test(query)) return `coupon code (${value})`;
  if (/email/i.test(query)) return "sample email address";
  if (/pincode|postcode|zip/i.test(query)) return "sample pincode";
  if (/phone|mobile/i.test(query)) return "sample phone number";
  if (/name|address/i.test(query)) return "sample entry";
  return "sample value";
}

async function clickByMeaning(context: Context, role: string, query: string): Promise<AttemptResult | null> {
  beginStep(context, `press ${query}`);
  const observation = await observeWithProbe(context);
  const candidates = distinct(observation.roles.filter((entry) => entry.role === role));
  if (candidates.length === 0) {
    markFailure(context, "CONTROL_NOT_FOUND");
    return { kind: "interaction_failed", reason: `No ${role} to press for “${query}”.` };
  }
  const ranked = await context.rank(query, candidates, (entry) => entry.name);
  const chosen = chooseTarget(ranked, 0.3);
  if ("refused" in chosen) return refusedTarget(context, ranked, chosen, "CONTROL_NOT_FOUND");
  return resultToFailure(context, await context.adapter.click({ ...chosen.target, nth: 0 }));
}

async function chooseOption(
  context: Context,
  query: string,
  optionPattern: RegExp,
): Promise<
  | { option: string; control: Control; before: { value: string; text: string } }
  | { refusal: AttemptResult }
> {
  const observation = await observeWithProbe(context);
  const selects = observation.controls.filter((control) => control.options.length > 1);
  const candidate = selects.find((select) => select.options.some((option) => optionPattern.test(option)));
  if (candidate === undefined) {
    markFailure(context, "CONTROL_NOT_FOUND");
    return { refusal: { kind: "interaction_failed", reason: `No control offers “${query}”.` } };
  }
  const ranked = await context.rank(
    query,
    candidate.options.filter((option) => optionPattern.test(option)),
    (option) => option,
  );
  const option = ranked[0]?.item;
  if (option === undefined) {
    markFailure(context, "CONTROL_NOT_FOUND");
    return { refusal: { kind: "interaction_failed", reason: `No option matched “${query}”.` } };
  }
  const before = { value: candidate.value, text: observation.visibleText };
  const result = await context.adapter.selectOption({ role: candidate.role, name: candidate.name }, option);
  const failure = resultToFailure(context, result);
  if (failure !== null) return { refusal: failure };
  return { option, control: candidate, before };
}

/**
 * Waits for the page to stop changing, so a list is read after it has
 * re-ordered rather than during. Returns the settled observation, or null when
 * it never settles, which is a limitation to report and not a result.
 */
async function settled(context: Context, attempts = 5): Promise<Observation | null> {
  let previous = await observeWithProbe(context);
  for (let step = 0; step < attempts; step += 1) {
    const next = await observeWithProbe(context);
    if (next.visibleText === previous.visibleText) return next;
    previous = next;
  }
  return null;
}

/** Finds the control that offers categories and picks the one the rule names. */
async function chooseCategory(
  context: Context,
): Promise<{ option: string; others: string[] } | { refusal: AttemptResult }> {
  const observation = await observeWithProbe(context);
  const selects = observation.controls.filter((control) => control.options.length > 1);
  const lower = context.text.toLowerCase();
  let best: { control: Control; named: string[] } | null = null;
  for (const control of selects) {
    const named = control.options.filter(
      (option) => option.trim() !== "" && !isEveryOption(option) && lower.includes(option.toLowerCase()),
    );
    if (named.length > (best?.named.length ?? 0)) best = { control, named };
  }
  if (best === null || best.named.length === 0) {
    return {
      refusal: {
        kind: "blocked",
        reason: "No control on the page offers the categories this rule names, so nothing was attempted.",
      },
    };
  }
  const option = best.named[0];
  if (option === undefined) {
    markFailure(context, "CONTROL_NOT_FOUND");
    return { refusal: { kind: "interaction_failed", reason: "The category control offered nothing to choose." } };
  }
  const result = await context.adapter.selectOption(
    { role: best.control.role, name: best.control.name },
    option,
  );
  const failure = resultToFailure(context, result);
  if (failure !== null) return { refusal: failure };
  const others = best.control.options.filter(
    (other) => other !== option && other.trim() !== "" && !isEveryOption(other),
  );
  return { option, others };
}

function isEveryOption(option: string): boolean {
  const lower = option.trim().toLowerCase();
  return lower === "all" || lower === "any" || lower === "every";
}

function resultToFailure(context: Context, result: ActionResult): AttemptResult | null {
  if (result.ok) {
    // The page the action itself observed, checked against the approval like
    // any other: an action that landed elsewhere owns nothing.
    takeOwnership(context.probe, context.policy, result.observation);
    context.probe.code = undefined;
    return null;
  }
  markFailure(context, codeForRefusal(result.refusal));
  if (result.refusal === "out_of_scope_origin") {
    context.probe.observation = undefined;
    context.probe.ownership = "left_origin";
  }
  if (result.refusal === "credential_prompt" || result.refusal === "unsafe_submission") {
    // A sign-in or a payment is never photographed, whatever else is known.
    context.probe.ownership = "unsafe_context";
  }
  if (result.refusal === "credential_prompt" || result.refusal === "unsafe_submission") {
    return { kind: "blocked", reason: result.detail };
  }
  if (result.refusal === "out_of_scope_origin") return { kind: "blocked", reason: result.detail };
  return { kind: "interaction_failed", reason: result.detail };
}

function distinct(entries: readonly { role: string; name: string }[]): { role: string; name: string }[] {
  const seen = new Set<string>();
  const out: { role: string; name: string }[] = [];
  for (const entry of entries) {
    if (entry.name === "" || seen.has(entry.name)) continue;
    seen.add(entry.name);
    out.push(entry);
  }
  return out;
}

/**
 * Maps each product to the copy of a repeated control that belongs to it, by
 * walking the page in the order it is written.
 */
export function controlPositions(observation: Observation, controlName: string): Map<string, number> {
  const positions = new Map<string, number>();
  let seen = 0;
  let owner: string | null = null;
  for (const entry of observation.roles) {
    if (entry.name === controlName) {
      if (owner !== null && !positions.has(owner)) positions.set(owner, seen);
      seen += 1;
      continue;
    }
    if (entry.name !== "") owner = entry.name;
  }
  return positions;
}

/* ----------------------------------------------------------------------- */
/* Reading the page and the document                                        */
/* ----------------------------------------------------------------------- */

export interface CouponRule {
  readonly code: string;
  readonly percent: number;
  readonly cap: Paise;
  readonly threshold: Paise;
  readonly operator: "at_least" | "greater_than";
}

/** Everything the arithmetic needs comes from the document, never the page. */
export function couponRule(text: string): CouponRule | null {
  const code = /\b([A-Z][A-Z0-9]{3,15})\b/.exec(text.replace(/[“”]/g, ""))?.[1];
  const percent = /(\d{1,2})\s?(?:%|per ?cent)/i.exec(text)?.[1];
  if (code === undefined || percent === undefined) return null;
  const cap = /capped at\s*(₹\s?[0-9][0-9,]*)/i.exec(text)?.[1];
  const thresholds = findThresholds(text);
  const threshold = thresholds[0];
  return {
    code,
    percent: Number.parseInt(percent, 10),
    cap: cap === undefined ? Number.MAX_SAFE_INTEGER : (parseRupees(cap.replace(/\s/g, "")) ?? Number.MAX_SAFE_INTEGER),
    threshold: threshold?.amount ?? 0,
    operator: threshold?.operator ?? "at_least",
  };
}

/** The charge a document states, which is never the threshold itself. */
export function statedFee(text: string, threshold?: Paise): Paise | null {
  for (const match of text.matchAll(/₹\s?([0-9][0-9,]*(?:\.[0-9]{2})?)/g)) {
    const amount = parseRupees((match[1] ?? "").replace(/\s/g, ""));
    if (amount === null) continue;
    if (threshold !== undefined && amount === threshold) continue;
    return amount;
  }
  return null;
}

export function searchTerm(text: string): string | null {
  const quoted = /[“"]([^“”"]{2,30})[”"]/.exec(text)?.[1];
  if (quoted !== undefined && !quoted.includes(" ")) return quoted;
  return /search(?:es|ing)? for ([a-z0-9]{3,20})/i.exec(text)?.[1] ?? null;
}

/**
 * Lines that read like a product name. A field, its label and the options it
 * offers are the shop's furniture, not products.
 */
export function productNames(observation: Observation): string[] {
  // A product card is often a button itself, so only fields, their labels and
  // the options they offer count as furniture.
  const furniture = new Set<string>();
  for (const control of observation.controls) {
    furniture.add(control.name);
    for (const option of control.options) furniture.add(option);
  }
  return observation.visibleText
    .split("\n")
    .map((line) => line.trim())
    .filter(
      (line) =>
        line.length > 3 &&
        line.length < 60 &&
        !line.includes("₹") &&
        !furniture.has(line) &&
        /^[A-Z][A-Za-z0-9 '’-]+$/.test(line) &&
        line.split(" ").length <= 6,
    );
}

export interface CatalogueItem {
  readonly name: string;
  readonly price: Paise;
}

/**
 * Pairs each product name with the first price shown under it, so a rule that
 * needs a particular price picks the right card rather than a position.
 */
export function catalogueItems(observation: Observation): CatalogueItem[] {
  const lines = observation.visibleText.split("\n").map((line) => line.trim());
  const names = new Set(productNames(observation));
  const items: CatalogueItem[] = [];
  let pending: string | null = null;
  for (const line of lines) {
    if (line === "") continue;
    if (names.has(line)) {
      // The name nearest its price is the product's own.
      pending = line;
      continue;
    }
    const price = /^₹\s?[0-9][0-9,]*(?:\.[0-9]{2})?$/.test(line) ? parseRupees(line) : null;
    if (price !== null && pending !== null) {
      items.push({ name: pending, price });
      pending = null;
    }
  }
  return items;
}

/** The first thing that is really a product: it has a name and a price. */
function firstProductName(observation: Observation): string | null {
  return catalogueItems(observation)[0]?.name ?? null;
}

function productContaining(observation: Observation, term: string): string | null {
  const lower = term.toLowerCase();
  return catalogueItems(observation).find((item) => item.name.toLowerCase().includes(lower))?.name ?? null;
}

export function countOccurrences(haystack: string, needle: string): number {
  if (needle === "") return 0;
  let count = 0;
  let index = haystack.indexOf(needle);
  while (index !== -1) {
    count += 1;
    index = haystack.indexOf(needle, index + needle.length);
  }
  return count;
}

export function lineWith(visibleText: string, label: RegExp): string | null {
  const lines = visibleText.split("\n").map((line) => line.trim());
  let fallback: string | null = null;
  for (const [index, line] of lines.entries()) {
    if (!label.test(line)) continue;
    // "Delivery pincode" also matches /delivery/, so the line that carries a
    // figure wins over the first one that merely mentions the word.
    if (/₹|free/i.test(line)) return line;
    const next = lines[index + 1];
    if (next !== undefined && /₹|free/i.test(next)) return `${line} ${next}`;
    fallback ??= line;
  }
  return fallback;
}

/** The amount sitting on the line a label names, as integer paise. */
export function labelledAmount(visibleText: string, label: RegExp): Paise | null {
  const line = lineWith(visibleText, label);
  if (line === null) return null;
  const match = /(-?)\s*₹\s?([0-9][0-9,]*(?:\.[0-9]{2})?)/.exec(line);
  if (match === null) return null;
  const amount = parseRupees((match[2] ?? "").replace(/\s/g, ""));
  if (amount === null) return null;
  return match[1] === "-" ? -amount : amount;
}

/** A line that appeared only after the action, and reads like a complaint. */
export function newMessage(before: string, after: string): string | null {
  const old = new Set(before.split("\n").map((line) => line.trim()));
  for (const line of after.split("\n").map((entry) => entry.trim())) {
    if (line === "" || old.has(line)) continue;
    if (/valid|invalid|must|required|enter |cannot|not accepted|six digits|check the/i.test(line)) return line;
  }
  return null;
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : "The page did not respond as expected.";
}
