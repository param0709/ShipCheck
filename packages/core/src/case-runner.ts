import { guardAdapter } from "./safety-guard.js";
import { diagnose, planRecovery, rationaleFor, type RecoveryCause, type RecoveryMove, type RecoveryView } from "./recovery.js";
import { checkTargetIsSafe, isIrreversible } from "./actions.js";
import { coverage, stems } from "./evidence.js";
import { validateRecoveryChoice, type RecoveryOption } from "./intents.js";
import { LABELS, SYNONYMS, SYNTHETIC_VALUES, chooseTarget, type ActionPolicy, checkOrigin } from "./actions.js";
import type { SemanticTarget, ActionResult, BrowserAdapter, CaptureResult } from "./browser-adapter.js";
import type { AttemptDiagnosticsDraft, AttemptResult, CaseRunner } from "./coordinator.js";
import type {
  CaseTarget,
  Control,
  DiagnosticCode,
  ExecutionStage,
  Interpretation,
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
  sanitiseUrl,
  redact,
  type EvidenceTrust,
  type PageOwnership,
} from "./diagnostics.js";
import { findThresholds } from "./extract.js";
import { readAssertion, stateOf, type Assertion, type Claim } from "./assertion.js";
import { codeButton } from "./code-control.js";
import { controlFamilies, familyCandidates, type ControlFamily } from "./control-families.js";
import { runAssertion, type Hands } from "./assertion-runner.js";
import type { Discovery, DiscoveredCapability, CapabilityKind } from "./discovery.js";
import {
  deriveIntentFrom,
  revealedBy,
  subjectOf,
  INTENT_CAPABILITY,
  type Intent,
  type IntentDerivation,
} from "./intents.js";
import {
  assessCompleteness,
  readCatalogue,
  type CatalogueCompleteness,
  type CatalogueProduct,
  type CatalogueReading,
} from "./catalogue.js";
import {
  GENERIC_INTENTS,
  GENERIC_INTENT_EXEMPLARS,
  proposalRequestFor,
  validateProposal,
  type IntentProposer,
} from "./intents.js";
import {
  DEFAULT_FEASIBILITY_LIMITS,
  assessCartTarget,
  type FeasibilityStatus,
} from "./feasibility.js";
import { testCaseSchema } from "./contracts.js";
import {
  cappedPercentDiscount,
  currencyMarks,
  formatMoney,
  meetsThreshold,
  parseMoney,
  type CurrencyCode,
  type Money,
  type Paise,
} from "./money.js";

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
  /**
   * An optional AI provider that may propose a structured intent where the
   * deterministic reading of a requirement finds none. It is never trusted: its
   * answer is validated against the approved requirement, the typed schema, the
   * controls actually on the page and the remaining budget, and it may only
   * propose from the generic capabilities. A provider that fails, times out or
   * answers nonsense changes nothing — the deterministic path simply stands.
   */
  readonly proposer?: IntentProposer;
  /**
   * The run's website-discovery map. When present, every observation of an
   * approved, in-context page is fed into it, so the run builds up a structured
   * picture of the site's capabilities and items as it goes. It is run-scoped —
   * one per run, never shared between runs — and consuming it never changes a
   * verdict: it informs interpretation and test-data selection, and the verdict
   * still rests on what the page actually did.
   */
  readonly discovery?: Discovery;
}

/** The most a provider is given to answer, inside the case's own deadline. */
const PROPOSAL_TIMEOUT_MS = 8_000;
/**
 * Below this confidence a deterministic interpretation is reviewed by the model
 * where one is available: the broad catch-alls (a bare "something is shown", a
 * cue several intents share) sit under it, the strong rules (coupons, delivery,
 * a clear sort) at or above it, so quota is spent only where it is in doubt.
 */
const INTENT_REVIEW_CONFIDENCE = 0.75;

/**
 * How many steps one attempt may take on the page. This is the action budget:
 * it is counted in steps actually taken, and it is what a proposal is checked
 * against. It is not the number of recoveries left, which is a different thing
 * entirely — a recovery is another attempt, not another action.
 */
export const ACTION_ALLOWANCE = 24;

/**
 * What the agent decided to do, chosen from the shared action library alone.
 * The capabilities themselves live in `intents.ts`, which is also where a
 * requirement is turned into one.
 */
export type { Intent } from "./intents.js";

/**
 * The agent. It reads the requirement, picks one permitted intent, drives the
 * page through the adapter and judges the result against arithmetic it works
 * out from the document. It knows nothing about any particular shop: every
 * control is found by meaning and every expectation comes from the PRD.
 */
/**
 * The least cosine (or lexical-overlap) score the best-matching capability must
 * clear before a requirement with no deterministic rule is resolved by meaning.
 * Below it, or on a tie, nothing is chosen and the requirement stays honestly
 * unsupported. Deliberately the same floor the control chooser uses.
 */
export const SEMANTIC_INTENT_THRESHOLD = 0.3;

/**
 * How far the best capability must lead the second before a semantic match is
 * trusted. Computed from the scores themselves, not from the ranker's own tie
 * flag, so a ranker that scores several capabilities equally — as a crude one
 * does — never resolves a requirement it cannot actually tell apart.
 */
export const SEMANTIC_INTENT_MARGIN = 0.1;

/**
 * How much a capability's lexical agreement with the requirement adds to its
 * semantic score when the two are combined. Kept small, so meaning leads and
 * shared wording only sharpens the choice between competing capabilities — it
 * can never carry a capability the semantic floor has already rejected.
 */
export const SEMANTIC_INTENT_LEXICAL_WEIGHT = 0.2;

const SEMANTIC_STOP_WORDS = new Set([
  "the", "a", "an", "and", "or", "but", "to", "of", "in", "on", "at", "by", "for", "with", "from",
  "that", "this", "these", "those", "it", "its", "is", "are", "be", "been", "being", "can", "could",
  "should", "would", "will", "shall", "may", "might", "must", "do", "does", "did", "done", "has",
  "have", "had", "so", "as", "into", "only", "any", "each", "every", "their", "they", "them", "he",
  "she", "his", "her", "you", "your", "user", "users", "page", "when", "then", "than", "which",
  "what", "who", "whom", "where", "while", "all", "some", "one", "up", "out", "off", "over",
]);

/** Content tokens of a phrase: lowercased words of 3+ letters, stop words dropped. */
function semanticTokens(text: string): Set<string> {
  const tokens = new Set<string>();
  for (const raw of text.toLowerCase().split(/[^a-z]+/)) {
    if (raw.length >= 3 && !SEMANTIC_STOP_WORDS.has(raw)) tokens.add(raw);
  }
  return tokens;
}

// The content tokens each capability's exemplars use, built once. A secondary,
// low-weight signal: how much of a requirement's own wording a capability also
// speaks in — never a keyword list the rules consult, only an agreement check.
const EXEMPLAR_TOKENS: Partial<Record<Intent, Set<string>>> = {};
for (const intent of GENERIC_INTENTS) {
  const phrases = GENERIC_INTENT_EXEMPLARS[intent];
  if (phrases === undefined) continue;
  const bag = new Set<string>();
  for (const phrase of phrases) for (const token of semanticTokens(phrase)) bag.add(token);
  EXEMPLAR_TOKENS[intent] = bag;
}

interface IntentSignal {
  readonly intent: Intent;
  /** The best cosine (or lexical-overlap) across the capability's exemplars. */
  readonly semantic: number;
  /** Semantic score lifted a little where the requirement's own words agree. */
  readonly combined: number;
}

/**
 * Resolve a requirement to a generic capability by meaning, when no rule fired.
 *
 * Each capability is described by several plain-language phrasings, not one
 * gloss. The requirement is ranked against every phrasing with the same ranker
 * that chooses controls — MiniLM where present, a lexical overlap where not —
 * and a capability's semantic score is the best of its phrasings (the closest
 * way of saying the same thing). A small lexical-agreement term then lifts the
 * score where the requirement and the capability share real words, which
 * sharpens the choice between near-neighbours like navigate and locate.
 *
 * A match is trusted only when the best capability clears the semantic floor
 * AND leads the runner-up by the margin; otherwise nothing is chosen and the
 * requirement stays honestly unsupported. The floor is on the pure semantic
 * score, so lexical agreement can never rescue a capability meaning has
 * rejected, and the floor itself is unchanged from the single-gloss classifier.
 */
export async function classifyIntentSemantically(rank: RankFn, text: string): Promise<Intent | null> {
  const intents = GENERIC_INTENTS.filter(
    (intent): intent is Intent => GENERIC_INTENT_EXEMPLARS[intent] !== undefined,
  );
  if (intents.length === 0) return null;

  const entries = intents.flatMap((intent) =>
    (GENERIC_INTENT_EXEMPLARS[intent] ?? []).map((phrase) => ({ intent, phrase })),
  );
  const ranked = await rank(text, entries, (entry) => entry.phrase);

  // Best exemplar score per capability (max pooling over its phrasings).
  const bestSemantic = new Map<Intent, number>();
  for (const row of ranked) {
    const current = bestSemantic.get(row.item.intent);
    if (current === undefined || row.score > current) bestSemantic.set(row.item.intent, row.score);
  }

  const textTokens = semanticTokens(text);
  const signals: IntentSignal[] = [];
  for (const intent of intents) {
    const semantic = bestSemantic.get(intent) ?? 0;
    const bag = EXEMPLAR_TOKENS[intent];
    let shared = 0;
    if (bag !== undefined) for (const token of textTokens) if (bag.has(token)) shared += 1;
    const lexical = textTokens.size === 0 ? 0 : shared / textTokens.size;
    signals.push({ intent, semantic, combined: semantic + SEMANTIC_INTENT_LEXICAL_WEIGHT * lexical });
  }
  signals.sort((a, b) => b.combined - a.combined);

  const best = signals[0];
  // The semantic floor is on meaning alone — lexical agreement cannot lift a
  // capability past it. Unchanged from the single-gloss classifier, so this is
  // better representation, not a lowered bar.
  if (best === undefined || best.semantic < SEMANTIC_INTENT_THRESHOLD) return null;
  const second = signals[1];
  // The best must clearly lead the rest. A requirement that matches several
  // capabilities equally is ambiguous and stays unresolved — honestly
  // unsupported rather than forced into the first of a set of equals.
  if (second !== undefined && best.combined - second.combined < SEMANTIC_INTENT_MARGIN) return null;
  return best.intent;
}

/**
 * Which capability a kind of control lets the engine test. Only specific,
 * interactive controls map to an intent: a bare landmark or a block of repeated
 * content is too generic to decide how a requirement should be tested (every
 * page has headings), and letting it do so picked a heading over the filter the
 * requirement actually named. Those kinds still enrich the map and relevance
 * ranking; they just never settle an interpretation on their own.
 */
const CAPABILITY_INTENT: Partial<Record<CapabilityKind, Intent>> = {
  search: "search_content",
  filter: "filter_content",
  sort: "sort_content",
  navigation: "navigate",
  pagination: "navigate",
};

/**
 * Context-aware interpretation (§4): combine the requirement's words with the
 * capabilities the run has actually observed on the site. When the rules and
 * the local semantic classifier have both found nothing, a requirement that
 * clearly names a capability the site was seen to have — a city filter for
 * "narrow the opportunities to a city", a search box, a sort control — is read
 * as a way to test that capability. This determines HOW to test, never what the
 * expected behaviour is: the capability is a fact about the page, the verdict
 * still rests on what the page does, and the absence of a capability here simply
 * leaves the requirement for the next step to resolve, never marks it a defect.
 */
export function interpretWithDiscovery(
  discovery: Discovery,
  text: string,
): { readonly intent: Intent; readonly capability: DiscoveredCapability } | null {
  for (const capability of discovery.relevantTo(text, { strict: true })) {
    const intent = CAPABILITY_INTENT[capability.kind];
    if (intent !== undefined) return { intent, capability };
  }
  return null;
}

export function createCaseRunner(given: CaseRunnerOptions): CaseRunner {
  // Every press any runner makes goes through one safety gate, so no fallback
  // anywhere can press an order, a payment, a booking or a deletion.
  const options: CaseRunnerOptions = { ...given, adapter: guardAdapter(given.adapter) };
  const byId = new Map(options.requirements.map((requirement) => [requirement.id, requirement]));
  // One rule may lean on a code another rule states; both are in the approved document.
  const documentText = options.requirements.map(requirementText).join(" ");
  // One extra case per requirement at most: a budget is not there to be filled.
  const probed = new Set<string>();
  // What each case has already learned about itself. A recovery is only worth
  // making when it can be made differently, and that is decided from here.
  const memory = new Map<string, CaseMemory>();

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
        // A screenshot presses nothing, and its bookkeeping belongs to the
        // adapter itself, so the gate holds the adapter unwrapped.
        adapter: given.adapter,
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

      // The case's own state, carried between passes: what has been tried,
      // what the page looked like, and why the last pass stopped.
      const learned = memory.get(testCase.id) ?? {
        tried: [],
        progress: [],
        signature: null,
        lastCode: null,
      };
      memory.set(testCase.id, learned);
      const strategy = chooseStrategy(learned, attemptIndex);
      probe.strategy = strategy.label;

      // A recovery that would repeat an identical pass against an identical
      // page is not a recovery. It is stopped here, with what was tried.
      if (strategy.kind === "exhausted") {
        probe.code = learned.lastCode ?? "UNKNOWN_EXECUTION_ERROR";
        probe.stage = "recovery";
        return finish({
          kind: "blocked",
          reason:
            `Every approach ShipCheck is allowed to take has been tried on this page: ` +
            `${learned.tried.join(", ")}. The page has not changed between attempts, so trying again ` +
            `would repeat exactly what has already been seen.` +
            (learned.lastReason === undefined ? "" : ` The last attempt stopped because: ${learned.lastReason}`),
          diagnostics: { strategy: strategy.label },
        });
      }

      let proposalNote: string | null = null;
      let accepted: { readonly subject?: string; readonly controls: readonly string[] } | null = null;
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
      const derivation = deriveIntentFrom(requirement, testCase, text);
      let intent = derivation.intent;
      let interpretationSource: Interpretation["source"] = intent === null ? "none" : "rule";
      // One place to consult an external model, so every path that reaches a
      // provider carries the same consent, budget and safety validation. A
      // refused proposal is recorded but NEVER acted on: a rejected or unsafe
      // model answer must not become permission to take a prohibited action, so
      // the requirement stays unresolved rather than falling to a local guess.
      const consultModel = async (): Promise<void> => {
        const proposed = await proposeIntent({
          proposer: options.proposer,
          adapter: options.adapter,
          policy: options.policy,
          probe,
          requirement,
          testCase,
          now: options.now ?? Date.now,
          deadline: gate.deadline,
        });
        if (proposed !== null && proposed.refusal === undefined) {
          intent = proposed.intent;
          interpretationSource = "model";
          probe.strategy = strategy.label;
          proposalNote = proposed.note;
          accepted = proposed.detail;
        } else if (proposed?.refusal !== undefined) {
          proposalNote = proposed.refusal;
        }
      };
      // The whole requirement, read into typed claims. The capability above says
      // how it can be tested; this says what has to be true, and it is what the
      // verdict is worked out from.
      const assertion = readAssertion(requirement.text, requirement.expected);
      if (intent === null && isExact(assertion)) {
        intent = intentOf(assertion);
        interpretationSource = "rule";
      }
      if (strategy.kind === "reinterpret_intent") {
        // Deliberate replanning. The first pass already tried the deterministic
        // rules and the local semantic classifier and neither resolved, so this
        // pass consults the model where consent, a provider and budget allow —
        // the model assists a replanning step justified by the prior stop.
        await consultModel();
      } else if (intent === null) {
        // Ordinary interpretation, local-first and in this order:
        //  1. deterministic rules (above) — tried, returned null.
        //  2. local semantic meaning — rank the generic capabilities against the
        //     requirement's own words with the same ranker that chooses controls
        //     (MiniLM where present, a lexical overlap where not, never a keyword
        //     list), gated by a score and a margin over several phrasings per
        //     capability. A confident local reading resolves here and NO external
        //     provider is consulted at all.
        //  3. an optional external model proposal, only when the local reading
        //     was not confident enough to resolve.
        //  4. otherwise the requirement stays honestly unsupported.
        const semantic = await classifyIntentSemantically(options.rank, text);
        if (semantic !== null) {
          intent = semantic;
          interpretationSource = "semantic";
        } else {
          //  2b. context-aware local interpretation: if the run has observed a
          //  capability the requirement clearly names, read it as a way to test
          //  that capability. Still local — no provider — so it keeps the
          //  local-first ordering and runs before any external model.
          const contextual =
            options.discovery === undefined ? null : interpretWithDiscovery(options.discovery, text);
          if (contextual !== null) {
            intent = contextual.intent;
            interpretationSource = "semantic";
            proposalNote =
              `Interpreted from a capability ShipCheck observed on the site: ` +
              `${contextual.capability.kind.replace("_", " ")} “${contextual.capability.label}”.`;
          } else {
            await consultModel();
          }
        }
      }
      // A confident but possibly wrong deterministic reading must not bypass AI
      // review. Where the deterministic rules resolved only weakly (a broad
      // catch-all such as "something is shown", or a cue that several intents
      // share) and a model is available, the model is asked and a proposal it
      // makes — validated against the page the run is actually on, so it can
      // name no invented control — overrides the weak reading. A strong
      // deterministic reading (a coupon, a delivery rule, a clear sort) is kept
      // without a call, so quota is spent only where interpretation is in
      // doubt. The model never authorises an action here; it only proposes an
      // interpretation, which the same validation and safety gates then check.
      if (
        strategy.kind !== "reinterpret_intent" &&
        interpretationSource === "rule" &&
        derivation.confidence < INTENT_REVIEW_CONFIDENCE &&
        options.proposer?.propose !== undefined
      ) {
        await consultModel();
      }
      if (intent === null) {
        probe.code = "UNSUPPORTED_INTENT";
        return finish({
          kind: "blocked",
          reason:
            `ShipCheck could not turn “${requirement.text}” into an action it is allowed to take, so nothing was attempted. ` +
            `Its capabilities are ${Object.values(INTENT_CAPABILITY).slice(0, 3).join(", ")} and others like them; ` +
            `this requirement names none of them.`,
          diagnostics: { strategy: strategy.label },
          interpretation: { intent: null, source: "none" },
        });
      }
      const interpretation: Interpretation = { intent, source: interpretationSource };

      probe.intendedAction = intent;
      probe.stage = "interaction";
      // A pass whose job is to wait does that first, before anything is read.
      // Nothing here presses anything: it is a read of a page that may still
      // be filling in, bounded by the case's own deadline.
      const context: Context = {
        ...options,
        requirement,
        testCase,
        text,
        intent,
        documentText,
        trail: [],
        ...(signals.onAction === undefined ? {} : { onAction: signals.onAction }),
        nav: { depth: 0, lastKey: null },
        probe,
        gate,
        strategy,
        avoid: [...learned.avoidControls ?? []],
        // A repeat that confirms a mismatch gives the evidence time; a pass
        // recovering from a stop gives the whole page time before reading it.
        patience:
          strategy.kind !== "wait_for_content"
            ? "none"
            : learned.lastOutcome === "mismatch" || learned.lastOutcome === "match"
              ? "evidence"
              : "page",
        ...(accepted === null ? {} : { proposal: accepted }),
        money: caseCurrency(testCase, text),
        reveal: { pages: new Set<string>(), opened: 0, grew: 0, names: [] },
        firstSeen: {},
        sawBusy: { value: false },
        cameThrough: { value: null },
      };
      if (proposalNote !== null) note(context, proposalNote);
      try {
        // Observe where the pass starts, then make this pass's move before the
        // ordinary steps run: the move is what makes it a different attempt.
        // A first pass reads nothing extra: its first reading is kept as it happens.
        const start = attemptIndex === 0 ? null : await observeWithProbe(context);
        let stateChange = "";
        let proposedBy: "rules" | "model" = "rules";
        let chosen: string = strategy.move ?? strategy.kind;
        let rationale = strategy.move === undefined || strategy.cause === undefined ? "" : rationaleFor(strategy.move, strategy.cause);
        learned.via = null;
        const path = learned.verdictPath;
        if (strategy.replay === true && path !== undefined) {
          if (path.via !== null && start !== null) stateChange = await walkAgain(context, learned, path.via);
        } else if (strategy.kind === "wait_for_content") stateChange = changeBetween(start ?? await observeWithProbe(context), await waitForContent(context), "after waiting");
        else if (strategy.kind === "relocate" && start !== null) stateChange = await relocate(context, learned, start);
        else if (strategy.kind === "reacquire") stateChange = "Every control was found again by its role and name from a fresh reading of the page.";
        else if (strategy.kind === "model_proposal" && start !== null) {
          const asked = await recoverByModel(context, learned, start);
          stateChange = asked.change;
          proposedBy = asked.by;
          if (asked.chosen !== null) chosen = asked.chosen;
          if (asked.why !== "") rationale = `${rationale} The model's reason: ${asked.why}`;
        }
        const result = await carryOut(context, assertion);
        if (strategy.kind === "reveal_hidden") {
          stateChange = context.reveal.opened === 0
            ? "No closed section could be opened safely, so the page read the same as before."
            : `Opened ${String(context.reveal.opened)} closed ${context.reveal.opened === 1 ? "section" : "sections"} (${context.reveal.names.slice(0, 4).map((name) => `“${name}”`).join(", ")}), and the page showed ${String(context.reveal.grew)} more characters of text.`;
        }
        const first = start ?? context.firstSeen.value;
        const last = probe.observation ?? first;
        learned.view = {
          disclosures: Math.max(last === undefined ? 0 : safeDisclosures(last).length, first === undefined ? 0 : safeDisclosures(first).length),
          places: first === undefined ? 0 : placesOn(first, learned.visited ?? []).length,
          proposer: options.proposer?.proposeRecovery !== undefined,
          catalogue: OWN_RUNNERS.has(intent) && intent !== "responsive_layout" || CATALOGUE_RUNNERS.has(intent) && intent !== "field_validation",
          busy: context.sawBusy.value,
        };
        const previous = learned.lastReason;
        const previousCode = learned.lastCode;
        if (result.kind === "match" || result.kind === "mismatch") learned.verdictPath = { strategy, via: learned.via ?? null };
        remember(learned, strategy, probe, result);
        const recovery = attemptIndex === 0 || strategy.cause === undefined || strategy.replay === true
          ? undefined
          : {
            cause: strategy.cause,
            initialFailure: `${previousCode ?? "UNKNOWN_EXECUTION_ERROR"}: ${previous ?? "the last pass stopped without a reason"}`.slice(0, 300),
            chosen: chosen.slice(0, 80),
            rationale: rationale.slice(0, 400),
            difference: `Not tried before on this case: ${strategy.label}`.slice(0, 300),
            stateChange: (stateChange === "" ? "Nothing on the page changed as a result of this move." : stateChange).slice(0, 400),
            proposedBy,
          };
        const withActions =
          context.trail.length === 0 ? result : { ...result, actions: [...context.trail] };
        // A verdict carries the approach that reached it, so a recovery that
        // worked by doing something different can be told from a repeat.
        const named =
          withActions.kind === "match" || withActions.kind === "mismatch"
            ? { ...withActions, strategy: strategy.label, interpretation, ...(recovery === undefined ? {} : { recovery }) }
            : { ...withActions, interpretation, ...(recovery === undefined ? {} : { recovery }) };
        return await finish(named);
      } catch (error) {
        probe.code = codeForError(error);
        // A browser that has gone owns no page, and a page the run left is not
        // this case's either. Both drop what was read, so neither the counts
        // nor a picture can describe a page this attempt no longer stands on.
        noteOwnershipFromError(probe, error);
        const failed: AttemptResult = {
          kind: "interaction_failed",
          reason: describeError(error),
          actions: [...context.trail],
          interpretation,
        };
        remember(learned, strategy, probe, failed);
        return await finish(failed);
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
        adaptiveReason: `the figure was wrong once, so the boundary at ${formatMoney({ amount: threshold.amount, currency: threshold.currency })} is worth one check`,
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
  /** What the feasibility layer concluded, where this case asked it. */
  feasibility?: FeasibilityStatus | undefined;
  /** Whether the catalogue behind that conclusion was seen whole. */
  catalogueCompleteness?: CatalogueCompleteness | undefined;
  /** The strategy this attempt is following, named for the record. */
  strategy?: string | undefined;
  /** Steps this attempt has taken on the page, against its action budget. */
  actionsTaken?: number | undefined;
  /** Controls this attempt found to lead nowhere: an error page, or a page already seen. */
  deadEnds?: string[] | undefined;
}

interface Context extends CaseRunnerOptions {
  readonly onAction?: (action: string) => void;
  /** How much time this pass gives the page: none beyond the usual, its evidence, or the whole page. */
  readonly patience: "none" | "evidence" | "page";
  readonly documentText: string;
  readonly requirement: Requirement;
  readonly testCase: TestCase;
  readonly text: string;
  readonly intent: Intent;
  /** What has been done on the page so far, in order, safe to publish. */
  readonly trail: string[];
  /** Real navigation depth from the entry page: how many page transitions this
   * attempt has made, NOT how many actions it has taken. Mutated as pages are
   * observed, so same-page actions (filling, sorting, filtering) do not inflate
   * the depth that bounds discovery. */
  readonly nav: { depth: number; lastKey: string | null };
  /** Diagnostic state for this attempt. Never read on a successful path. */
  readonly probe: Probe;
  /** The one gate every screenshot of this attempt passes through. */
  readonly gate: CaptureGate;
  /** What this pass is doing differently from the one before it. */
  readonly strategy: Strategy;
  /** Controls an earlier pass already tried, to be reached past where possible. */
  readonly avoid: readonly string[];
  /** What a validated model proposal added to this pass, if one was accepted. */
  readonly proposal?: { readonly subject?: string; readonly controls: readonly string[] };
  /** The currency every figure in this case is read, compared and written in. */
  readonly money: MoneyContext;
  /** What a pass that opens closed sections has opened so far, page by page. */
  readonly reveal: { readonly pages: Set<string>; opened: number; grew: number; readonly names: string[] };
  /** The first page this pass read, where it started. */
  readonly firstSeen: { value?: Observation };
  /** Whether any page this pass read said it was still loading. */
  readonly sawBusy: { value: boolean };
  /** The link a recovery went through to the page this pass works from, so a fresh cart can be reached the same way. */
  readonly cameThrough: { value: { readonly role: string; readonly name: string } | null };
}

/**
 * Which currency this case is about. It starts from the approved input, which
 * carries the currency the document was written in, and is settled from the
 * shop's own evidence where the document's mark named more than one. Nothing
 * is ever converted, and an unsettled mark stops the case rather than
 * guessing: a dollar sign is not evidence of United States dollars.
 */
interface MoneyContext {
  currency: CurrencyCode;
  /** Candidates left, where the figure's mark named several. Empty when settled. */
  ambiguous: readonly CurrencyCode[];
  /** Whether the page's own evidence settled it. */
  settled: boolean;
  /**
   * Whether the requirement states any figure at all. A rule that names no
   * amount — adding the same product twice, say — compares nothing the
   * document wrote against the page, so the page's own currency is simply the
   * one its prices are read in.
   */
  stated: boolean;
}

/* ----------------------------------------------------------------------- */
/* What a case has learned about itself                                      */
/* ----------------------------------------------------------------------- */

/**
 * One pass's plan. A recovery exists to do something different, so each kind
 * names a different thing to change: wait for content that had not arrived,
 * reach for another control, read the page another way, or read the
 * requirement again. "exhausted" means there is nothing left to change, and
 * the case stops rather than repeating itself.
 */
export type StrategyKind =
  | "direct"
  | "wait_for_content"
  | "alternative_control"
  | "alternative_extraction"
  | "reinterpret_intent"
  | "reveal_hidden"
  | "relocate"
  | "reacquire"
  | "model_proposal"
  | "exhausted";

export interface Strategy {
  readonly kind: StrategyKind;
  /** One line for the record, in the words a reader can follow. */
  readonly label: string;
  /** For a recovery: the cause diagnosed from the last pass, and the move that answers it. */
  readonly cause?: RecoveryCause;
  readonly move?: RecoveryMove;
  /** A confirmation that walks again the path a recovery found, rather than looking for a new one. */
  readonly replay?: boolean;
}

/** Case-local state, kept between the passes of one case and nothing wider. */
export interface CaseMemory {
  /** Strategy labels already attempted, in order. */
  tried: string[];
  /** What has been verified so far, as short sentences. */
  progress: string[];
  /** A fingerprint of the page the last pass saw. */
  signature: string | null;
  /** Why the last pass stopped, where it named a cause. */
  lastCode: DiagnosticCode | null;
  /** Controls a later pass should reach past, because they were already tried. */
  avoidControls?: string[];
  /** How the last pass ended: a verdict being confirmed is not a stop being recovered from. */
  lastOutcome?: AttemptResult["kind"];
  /** Whether the last pass learned a control to reach past that was not known before. */
  learnedAvoid?: boolean;
  /** Why the last pass stopped, in its own words, for the record of a case that gives up. */
  lastReason?: string;
  /** What the last page offered a recovery to work with. */
  view?: RecoveryView;
  /** Pages a relocation already went to, by the name of the link that led there. */
  visited?: string[];
  /** The control this pass's move pressed to get where it worked from, if any. */
  via?: { readonly role: string; readonly name: string } | null;
  /** The move and the control that led to the last verdict, for its confirmation to walk again. */
  verdictPath?: { readonly strategy: Strategy; readonly via: { readonly role: string; readonly name: string } | null };
}

const STRATEGY_LABELS: Readonly<Record<StrategyKind, string>> = {
  direct: "First pass: observe the page, act on it, observe again and compare.",
  wait_for_content:
    "The page had not finished filling in, so this pass waited for its content to settle before reading it again.",
  alternative_control:
    "The control the first pass reached for did not work, so this pass reached for the next most plausible one.",
  alternative_extraction:
    "The products could not be read the first way, so this pass read the page's own text instead of its structured data.",
  reinterpret_intent:
    "The requirement did not resolve to a step the first time, so this pass read it again before acting.",
  reveal_hidden:
    "The evidence was not on the page as first shown, so this pass opened the sections the page holds closed before reading it.",
  relocate:
    "The evidence was not on the page the first pass read, so this pass went to another page of the site that fits the rule's words.",
  reacquire:
    "The page replaced what the last pass was holding, so this pass found every control again from a fresh reading.",
  model_proposal:
    "No rule-based approach was left, so a model was asked to choose one of the safe moves the page offers, which was checked before use.",
  exhausted: "Every approach this run is allowed to take had already been tried on an unchanged page.",
};

const MOVE_KIND: Readonly<Record<RecoveryMove, StrategyKind>> = {
  reveal_hidden: "reveal_hidden",
  relocate: "relocate",
  wait_for_content: "wait_for_content",
  alternative_control: "alternative_control",
  alternative_extraction: "alternative_extraction",
  reacquire: "reacquire",
  reinterpret_intent: "reinterpret_intent",
  model_proposal: "model_proposal",
};

const NO_VIEW: RecoveryView = { disclosures: 0, places: 0, proposer: false, catalogue: false };

/**
 * The next thing worth trying, chosen from what the last pass actually met.
 * A strategy is never repeated against a page that has not changed, which is
 * what stops a recovery from being the same attempt twice.
 */
const REPLAYED: ReadonlySet<StrategyKind> = new Set<StrategyKind>(["relocate", "model_proposal", "reveal_hidden"]);

export function chooseStrategy(memory: CaseMemory, attemptIndex: number): Strategy {
  if (attemptIndex === 0) return { kind: "direct", label: STRATEGY_LABELS.direct };
  // A mismatch reached by a recovery's move is confirmed by making the same
  // move again from a clean state: looking somewhere new would not be a repeat.
  if (memory.lastOutcome === "mismatch" && memory.verdictPath !== undefined && REPLAYED.has(memory.verdictPath.strategy.kind)) {
    return { ...memory.verdictPath.strategy, replay: true };
  }
  const cause = diagnose(memory.lastCode, memory.lastReason);
  const catalogue = memory.lastCode === "EMPTY_CATALOGUE" || memory.lastCode === "PRODUCT_NOT_FOUND" || (memory.view?.catalogue ?? false);
  const view: RecoveryView = { ...(memory.view ?? NO_VIEW), catalogue };
  const tried = new Set(
    (Object.keys(MOVE_KIND) as RecoveryMove[]).filter((move) => memory.tried.includes(STRATEGY_LABELS[MOVE_KIND[move]])),
  );
  // Reaching for another control is only different from the last pass when
  // the last pass learned which control to reach past.
  if (memory.learnedAvoid === false) tried.add("alternative_control");
  const next = planRecovery(cause, view, tried)[0];
  if (next === undefined) return { kind: "exhausted", label: STRATEGY_LABELS.exhausted };
  const kind = MOVE_KIND[next];
  return { kind, label: STRATEGY_LABELS[kind], cause, move: next };
}

/** A fingerprint of a page: enough to tell "unchanged" from "different". */
export function observationSignature(observation: Observation | undefined): string | null {
  if (observation === undefined) return null;
  return [
    observation.pageState,
    String(observation.roles.length),
    String(observation.controls.length),
    String((observation.cards ?? []).length),
    String(observation.visibleText.length),
  ].join("|");
}

/** Writes this pass into the case's memory, for the next one to reason from. */
function remember(memory: CaseMemory, strategy: Strategy, probe: Probe, result: AttemptResult): void {
  const signature = observationSignature(probe.observation);
  // A page that has changed since the last pass is a justified reason to try an
  // approach again: what was unsuccessful was tried against a different page.
  // An unchanged page keeps the whole history, so nothing is repeated on it.
  const changed = signature !== null && memory.signature !== null && signature !== memory.signature;
  if (changed) memory.tried.length = 0;
  if (!memory.tried.includes(strategy.label)) memory.tried.push(strategy.label);
  memory.signature = signature ?? memory.signature;
  memory.lastCode = probe.code ?? null;
  memory.lastOutcome = result.kind;
  if (result.kind === "blocked" || result.kind === "interaction_failed") memory.lastReason = result.reason;
  if (result.kind === "match" || result.kind === "mismatch") {
    memory.progress.push(`Reached a verdict: ${result.kind}.`);
    memory.learnedAvoid = false;
    return;
  }
  // A control that has just failed is the one a later pass should reach past,
  // and so is every control this pass found to lead nowhere.
  const candidates = probe.candidates ?? [];
  const first = candidates[0]?.name;
  const before = new Set(memory.avoidControls ?? []);
  const learned = [...(first === undefined ? [] : [first]), ...(probe.deadEnds ?? [])];
  if (learned.length > 0) memory.avoidControls = [...new Set([...before, ...learned])];
  // What has been learned makes reaching for another control a different
  // attempt from the one already made, so it may be made again; with nothing
  // learned it stays tried, and the case is not run the same way twice.
  memory.learnedAvoid = learned.some((name) => !before.has(name));
  if (memory.learnedAvoid) {
    memory.tried = memory.tried.filter((label) => label !== STRATEGY_LABELS.alternative_control);
  }
}

/** What the coordinator tells an attempt about the run around it. */
export interface AttemptSignals {
  /** True once the run has been cancelled; read, never remembered. */
  readonly cancelled?: () => boolean;
  /** Recoveries this case may still attempt after this one. */
  readonly recoveriesLeft?: number;
  /** Actual execution stage, for the live progress view. */
  readonly onAction?: (action: string) => void;
}

/** Records the step about to be taken, and clears the last step's verdict. */
function beginStep(
  context: Context,
  intendedAction: string,
  stage: ExecutionStage = "interaction",
): void {
  context.onAction?.(intendedAction.replace(/_/gu, " "));
  context.probe.intendedAction = intendedAction;
  context.probe.stage = stage;
  context.probe.code = undefined;
  context.probe.candidates = undefined;
  context.probe.actionsTaken = (context.probe.actionsTaken ?? 0) + 1;
}

/** What is left of this attempt's action budget, in steps it may still take. */
function actionsLeft(probe: Probe): number {
  return Math.max(0, ACTION_ALLOWANCE - (probe.actionsTaken ?? 0));
}

/**
 * Refuses a step once the attempt has spent its action budget. The budget is
 * bounded so that no page, and no proposal about one, can keep an attempt
 * acting indefinitely.
 */
function outOfActions(context: Context): AttemptResult | null {
  if (actionsLeft(context.probe) > 0) return null;
  markFailure(context, "EXECUTION_TIMEOUT");
  return {
    kind: "interaction_failed",
    reason:
      `This attempt reached its limit of ${String(ACTION_ALLOWANCE)} steps on the page before it could ` +
      `finish, so nothing further was done.`,
  };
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
/**
 * Waits for the page to fill in, for a pass whose job is to wait. Bounded by
 * the case's own deadline and by the adapter's readiness, never by a fixed
 * sleep, and cancellation ends it at once.
 */
/** Whether a page offers anything a person can search with. */
function hasSearchControl(observation: Observation): boolean {
  return observation.controls.some(
    (control) =>
      control.role === "searchbox" ||
      (control.role === "textbox" && /search|find|look/i.test(control.name)),
  );
}

async function waitForContent(context: Context): Promise<Observation> {
  const settle = context.adapter.settle?.bind(context.adapter);
  const now = context.now ?? Date.now;
  const left = Math.max(0, context.gate.deadline - now());
  if (settle !== undefined && left > 0) {
    const report = await settle({ timeoutMs: Math.min(5_000, left), expect: "content" });
    note(
      context,
      report.settled
        ? `Waited ${String(report.waitedMs)}ms for the page to finish loading before reading it again.`
        : `Waited ${String(report.waitedMs)}ms for the page, which was still ${report.reason.replace(/_/gu, " ")}.`,
    );
  }
  return observeWithProbe(context);
}

/* ----------------------------------------------------------------------- */
/* Recovery moves                                                           */
/* ----------------------------------------------------------------------- */

/** Links that lead away from the site's content, or into an account or a commitment. */
const NOT_A_PLACE = /\b(?:log ?(?:in|out)|sign ?(?:in|up|out)|register|my account|account|delete|remove|unsubscribe|subscribe|cancel|download|print|add|skip to|privacy|cookies?|terms|accessibility statement|facebook|twitter|instagram|linkedin|youtube|tiktok|x\.com)\b/iu;
/** Disclosures that open the site's own chrome rather than its content. */
const CHROME = /\b(?:menu|navigation|nav|cookies?|account|basket|bag|cart|trolley|search|language|currency|country|filters?|sort)\b/iu;

/** The other pages a relocation could go to from here, safest and most distinct first. */
function placesOn(observation: Observation, visited: readonly string[]): { readonly role: string; readonly name: string }[] {
  const own = new Set([observation.pageState, ...(observation.headings ?? []).slice(0, 1)].map((name) => name.trim().toLowerCase()));
  const seen = new Set<string>();
  return observation.roles
    .filter((entry) => entry.role === "link" && entry.name.trim() !== "" && entry.name.trim().length <= 60)
    .filter((entry) => !NOT_A_PLACE.test(entry.name) && !isIrreversible(entry) && checkTargetIsSafe({ role: entry.role, name: entry.name }) === null)
    .filter((entry) => !visited.includes(entry.name) && !own.has(entry.name.trim().toLowerCase()))
    .filter((entry) => {
      const key = entry.name.trim().toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 40);
}

/** Closed sections on this page that can be opened without committing anything. */
function safeDisclosures(observation: Observation): NonNullable<Observation["disclosures"]> {
  return (observation.disclosures ?? []).filter(
    (entry) => entry.kind === "details" || (!CHROME.test(entry.name) && !isIrreversible(entry) && checkTargetIsSafe({ role: entry.role, name: entry.name }) === null),
  );
}

/** In a pass that opens closed sections, each page is opened once, the first time it is read. */
async function revealOn(context: Context, observation: Observation): Promise<Observation> {
  const key = navIdentity(observation);
  if (context.reveal.pages.has(key)) return observation;
  context.reveal.pages.add(key);
  const closed = safeDisclosures(observation);
  if (closed.length === 0) return observation;
  let opened = 0;
  if (closed.some((entry) => entry.kind === "details") && context.adapter.openDetails !== undefined) {
    const count = await context.adapter.openDetails();
    opened += count;
    if (count > 0) context.reveal.names.push(...closed.filter((entry) => entry.kind === "details").map((entry) => entry.name));
  }
  for (const entry of closed.filter((one) => one.kind === "control").slice(0, 6)) {
    // Opening sections must never eat the steps the check itself needs.
    if (actionsLeft(context.probe) <= 4) break;
    context.probe.actionsTaken = (context.probe.actionsTaken ?? 0) + 1;
    const pressed = await context.adapter.click({ role: entry.role, name: entry.name, nth: 0 });
    if (pressed.ok) {
      opened += 1;
      context.reveal.names.push(entry.name);
    }
  }
  if (opened === 0) return observation;
  const after = await context.adapter.observe();
  context.reveal.opened += opened;
  context.reveal.grew += Math.max(0, after.visibleText.length - observation.visibleText.length);
  note(context, `Opened ${String(opened)} closed ${opened === 1 ? "section" : "sections"} on “${observation.pageState}” so that what they hold could be read.`);
  return after;
}

/** What changed between two readings, in one sentence. */
function changeBetween(before: Observation, after: Observation, when: string): string {
  if (before.visibleText === after.visibleText) return `The page read the same ${when}.`;
  return `The page changed ${when}: ${String(before.visibleText.length)} characters of text became ${String(after.visibleText.length)}.`;
}

/** Whether a page reached by a relocation holds what the case needs, more than where it started. */
function fitsNeed(context: Context, start: Observation, seen: Observation, catalogue: boolean): boolean {
  if (catalogue) {
    return (seen.cards ?? []).length > 0 || seen.roles.some((entry) => entry.role === "button" && /\badd\b/iu.test(entry.name));
  }
  const wanted = stems(`${context.requirement.text}`).filter((word) => word.length >= 4);
  const there = coverage(wanted, seen.visibleText);
  return there > coverage(wanted, start.visibleText) && there * wanted.length >= 2;
}

/**
 * Goes to another page of the site, the one whose link best fits the rule's
 * own words, and keeps it only where it holds more of what the case needs than
 * the page the first pass read. At most three pages are tried, inside the
 * action budget; one that fits nothing is left, and the pass starts again where
 * the first one did.
 */
async function relocate(context: Context, learned: CaseMemory, start: Observation): Promise<string> {
  const visited = learned.visited ?? [];
  learned.visited = visited;
  const places = placesOn(start, visited);
  if (places.length === 0) return "No other page of the site was linked from where the pass started.";
  const catalogue = learned.view?.catalogue === true || learned.lastCode === "EMPTY_CATALOGUE" || learned.lastCode === "PRODUCT_NOT_FOUND";
  const ranked = await context.rank(context.requirement.text, places, (entry) => entry.name);
  const tried: string[] = [];
  for (const { item } of ranked.slice(0, 3)) {
    if (actionsLeft(context.probe) <= 6) break;
    visited.push(item.name);
    tried.push(item.name);
    context.probe.actionsTaken = (context.probe.actionsTaken ?? 0) + 1;
    const went = await context.adapter.click({ role: item.role, name: item.name, nth: 0 });
    if (!went.ok) continue;
    const seen = (await settled(context)) ?? (await observeWithProbe(context));
    if (checkOrigin(context.policy, seen.origin) !== null) {
      await context.adapter.reset();
      continue;
    }
    if (fitsNeed(context, start, seen, catalogue)) {
      learned.via = { role: item.role, name: item.name };
      context.cameThrough.value = learned.via;
      note(context, `Went to “${seen.pageState}” by its link “${item.name}”, which ${catalogue ? "lists products" : "holds more of what the rule names"}, and worked from there.`);
      return `Moved from “${start.pageState}” to “${seen.pageState}” by the link “${item.name}”; that page ${catalogue ? "lists products, where the first page listed none" : "names more of what the rule is about than the first page did"}.`;
    }
    await context.adapter.reset();
  }
  return tried.length === 0
    ? "There were steps left for nothing but the check itself, so no other page was tried."
    : `Tried ${tried.map((name) => `“${name}”`).join(", ")}; none held more of what the case needs, so the pass began where the first one did.`;
}

/**
 * A confirmation's half of a recovery: the control the recovery pressed is
 * pressed again from a clean start, after the same safety and origin checks,
 * so the repeat reads the same page the verdict came from.
 */
async function walkAgain(context: Context, learned: CaseMemory, via: { readonly role: string; readonly name: string }): Promise<string> {
  const refused = checkTargetIsSafe({ role: via.role, name: via.name });
  if (refused !== null) return `“${via.name}” is not pressed again: ${refused.detail}`;
  context.probe.actionsTaken = (context.probe.actionsTaken ?? 0) + 1;
  const went = await context.adapter.click({ role: via.role, name: via.name, nth: 0 });
  if (!went.ok) return `“${via.name}”, which the verdict was reached through, could not be pressed again (${went.detail}).`;
  const seen = (await settled(context)) ?? (await observeWithProbe(context));
  if (checkOrigin(context.policy, seen.origin) !== null) {
    await context.adapter.reset();
    return `“${via.name}” now leaves the site, so the repeat began where the first pass did.`;
  }
  learned.via = via;
  context.cameThrough.value = via;
  note(context, `Pressed “${via.name}” again, the way the verdict being confirmed was reached, and worked from “${seen.pageState}”.`);
  return `Walked again through “${via.name}” to “${seen.pageState}”.`;
}

/**
 * The last recovery: a model is shown the requirement, why the last pass
 * stopped, the page's headings and a list of moves the engine has already
 * checked as safe, and may choose one of them by its id. Nothing else it says
 * is used. Without a model, or with an answer that is not one of the ids, the
 * pass runs on the rules alone.
 */
async function recoverByModel(context: Context, learned: CaseMemory, start: Observation): Promise<{ readonly change: string; readonly by: "rules" | "model"; readonly chosen: string | null; readonly why: string }> {
  const proposer = context.proposer;
  if (proposer?.proposeRecovery === undefined || context.probe.ownership !== "owned") return { change: "No model could be asked, so the pass ran on the rules alone.", by: "rules", chosen: null, why: "" };
  const places = placesOn(start, learned.visited ?? []);
  const ranked = places.length === 0 ? [] : (await context.rank(context.requirement.text, places, (entry) => entry.name)).slice(0, 8).map((entry) => entry.item);
  const options: RecoveryOption[] = [
    ...ranked.map((entry, at) => ({ id: `link-${String(at + 1)}`, move: "open_link" as const, name: entry.name, role: entry.role })),
    ...safeDisclosures(start).filter((entry) => entry.kind === "control").slice(0, 6).map((entry, at) => ({ id: `section-${String(at + 1)}`, move: "open_section" as const, name: entry.name, role: entry.role })),
    { id: "wait", move: "wait", name: "", role: "" },
  ];
  const request = {
    requirement: context.requirement.text.slice(0, 400),
    expected: context.requirement.expected.slice(0, 400),
    stoppedBecause: (learned.lastReason ?? "").slice(0, 300),
    headings: (start.headings ?? []).slice(0, 10),
    options,
  };
  const left = context.gate.deadline - (context.now ?? Date.now)();
  if (left <= PROPOSAL_TIMEOUT_MS / 4) return { change: "Too little time was left to ask a model, so the pass ran on the rules alone.", by: "rules", chosen: null, why: "" };
  let answer: unknown = null;
  try {
    answer = await withTimeout(proposer.proposeRecovery(request), Math.min(PROPOSAL_TIMEOUT_MS, left));
  } catch {
    answer = null;
  }
  const verdict = validateRecoveryChoice(answer, request);
  if (!verdict.accepted) {
    note(context, verdict.reason);
    return { change: `${verdict.reason} The pass ran on the rules alone.`, by: "rules", chosen: null, why: "" };
  }
  const { option } = verdict;
  if (option.move === "wait") return { change: changeBetween(start, await waitForContent(context), "after the wait the model chose"), by: "model", chosen: "model: wait", why: verdict.why };
  context.probe.actionsTaken = (context.probe.actionsTaken ?? 0) + 1;
  if (option.move === "open_link") (learned.visited ??= []).push(option.name);
  const pressed = await context.adapter.click({ role: option.role, name: option.name, nth: 0 });
  if (!pressed.ok) return { change: `The model chose “${option.name}”, but it could not be pressed (${pressed.detail}).`, by: "model", chosen: `model: ${option.move}`, why: verdict.why };
  const seen = (await settled(context)) ?? (await observeWithProbe(context));
  if (checkOrigin(context.policy, seen.origin) !== null) {
    await context.adapter.reset();
    return { change: `The model chose “${option.name}”, which left the site, so the pass went back to where it started.`, by: "model", chosen: `model: ${option.move}`, why: verdict.why };
  }
  learned.via = { role: option.role, name: option.name };
  if (option.move === "open_link") context.cameThrough.value = learned.via;
  note(context, `A model chose “${option.name}” from the safe moves ShipCheck offered; it was pressed, and the check carried on from there.`);
  return { change: `${option.move === "open_link" ? "Moved" : "Opened a section"}: ${changeBetween(start, seen, `after “${option.name}” was pressed`)}`, by: "model", chosen: `model: ${option.move}`, why: verdict.why };
}

/**
 * Reads the catalogue, and gives a page that is plainly still arriving one
 * bounded chance to arrive before it is called empty. A spinner, a document
 * that is not ready, or a page with no products yet is not evidence of an empty
 * shop; it is evidence that nothing has been seen yet.
 */
/** The currency a case's figures are in, before the page has been read. */
function caseCurrency(testCase: TestCase, text: string): MoneyContext {
  const target = testCase.target;
  if (target !== undefined) {
    // Both fields are defaulted by the schema, and a record written before
    // ShipCheck read any currency but rupees carries neither.
    const currency: CurrencyCode = target.currency ?? "INR";
    const ambiguous = target.ambiguousCurrency ?? [];
    return {
      currency,
      ambiguous: ambiguous.length > 1 ? ambiguous : [],
      settled: ambiguous.length <= 1,
      stated: true,
    };
  }
  // No approved input: the requirement's own wording is the only evidence. A
  // threshold says most; failing that, any figure the rule writes says which
  // currency it is in ("up to a maximum discount of $30").
  const threshold = findThresholds(text)[0];
  const figure =
    threshold ??
    [...text.matchAll(new RegExp(`${markPattern()}\\s?[0-9][0-9.,]*|[0-9][0-9.,]*\\s?${markPattern()}`, "giu"))]
      .map((match) => parseMoney(match[0].replace(/\s/gu, "")))
      .map((parsed) => (parsed === null ? undefined : { currency: parsed.money.currency, ambiguous: parsed.ambiguous }))
      .find((entry) => entry !== undefined);
  if (figure === undefined) return { currency: "INR", ambiguous: [], settled: false, stated: false };
  return {
    currency: figure.currency,
    ambiguous: figure.ambiguous.length > 1 ? figure.ambiguous : [],
    settled: figure.ambiguous.length <= 1,
    stated: true,
  };
}

/** An amount in this case's currency, written the way that market writes it. */
function shown(context: Context, amount: number): string {
  return formatMoney({ amount, currency: context.money.currency });
}

/**
 * Settles an ambiguous mark from what the shop itself publishes. A document
 * that said "$500" against a page that prices everything in US dollars is
 * about US dollars; against a page whose mark is just as ambiguous it stays
 * unsettled, and the case is reported unchecked rather than judged.
 */
function settleCurrency(context: Context, reading: CatalogueReading): void {
  if (context.money.settled) return;
  const evidence = reading.currency;
  if (evidence === null) return;
  if (!context.money.stated) {
    // Nothing the document wrote is compared with the page, so whichever
    // currency the shop prices in is the one its figures are read in.
    context.money.currency = evidence;
    context.money.ambiguous = [];
    context.money.settled = true;
    return;
  }
  if (context.money.ambiguous.length === 0) return;
  if (reading.currencyAmbiguous.length > 1) {
    // The page writes its prices with the very mark the document used, and
    // offers no other. Both sides then speak of the same money — the shop's
    // own — and figures are compared as written, never converted. A page
    // whose mark is different, or that prices in more than one currency, is
    // not settled here and stays unjudged. (Task 7E.2: Param's decision on
    // 30 Dec 2026; until then a bare mark on both sides was left unchecked.)
    const same =
      reading.currencyAmbiguous.length === context.money.ambiguous.length &&
      reading.currencyAmbiguous.every((code) => context.money.ambiguous.includes(code)) &&
      !reading.notes.some((line) => /prices products in .+ and /u.test(line));
    if (!same || !context.money.ambiguous.includes(evidence)) return;
    context.money.currency = evidence;
    context.money.ambiguous = [];
    context.money.settled = true;
    note(
      context,
      `The document and the shop write amounts with the same mark, and the shop uses no other, so figures were compared as written; nothing was converted.`,
    );
    return;
  }
  if (!context.money.ambiguous.includes(evidence)) return;
  context.money.currency = evidence;
  context.money.ambiguous = [];
  context.money.settled = true;
  note(
    context,
    `The document's figure carried an ambiguous currency mark; the shop prices in ${evidence}, so that is what was used.`,
  );
}

/** Lets what the page shows settle the currency, where the case has not. */
function settleFrom(context: Context, observation: Observation): void {
  if (context.money.settled) return;
  settleCurrency(context, readCatalogue(observation, context.money.stated ? context.money.currency : undefined));
}

/**
 * Why this case cannot be judged while its currency is in doubt. Null when
 * there is no doubt left.
 */
function currencyDoubt(context: Context, reading: CatalogueReading): string | null {
  if (context.money.settled) {
    // The figure is certain; the page still has to agree with it.
    if (reading.currency !== null && reading.currency !== context.money.currency) {
      return (
        `This case is about ${context.money.currency} and the shop prices in ${reading.currency}. ` +
        `ShipCheck never converts between currencies, so the rule was not judged on figures it was not written for.`
      );
    }
    return null;
  }
  return (
    `The document wrote this figure with a mark that could mean ` +
    `${context.money.ambiguous.join(" or ")}, and the page does not settle which. ` +
    `Guessing a currency would decide the outcome, so nothing was judged.`
  );
}

async function observeCatalogue(
  context: Context,
  prefer?: "structure" | "text",
): Promise<{ readonly observation: Observation; readonly reading: CatalogueReading }> {
  let observation = await observeWithProbe(context);
  let reading = readCatalogue(observation, context.money.currency, prefer);
  const unsettled =
    observation.busy === true ||
    (observation.documentState !== undefined && observation.documentState !== "complete");
  if (reading.products.length === 0 && unsettled) {
    note(context, "The page was still loading, so ShipCheck waited for it before reading the catalogue.");
    observation = await waitForContent(context);
    reading = readCatalogue(observation, context.money.currency, prefer);
  }
  settleCurrency(context, reading);
  return { observation, reading };
}

/**
 * Asks an AI provider for a structured intent, and accepts it only if it
 * survives validation. Nothing of the page travels but accessible names and
 * headings — no markup, no values, no text a person typed. The model's own
 * reasoning is not kept: only the typed proposal and one plain sentence
 * saying it was checked. A model never decides a verdict; it only suggests
 * which of ShipCheck's own capabilities to try.
 */
async function proposeIntent(input: {
  readonly proposer: IntentProposer | undefined;
  readonly adapter: BrowserAdapter;
  readonly policy: ActionPolicy;
  readonly probe: Probe;
  readonly requirement: Requirement;
  readonly testCase: TestCase;
  readonly now: () => number;
  readonly deadline: number;
}): Promise<{
  readonly intent: Intent;
  readonly note: string;
  readonly detail: { readonly subject?: string; readonly controls: readonly string[] };
  readonly refusal?: string;
} | null> {
  const { proposer } = input;
  if (proposer === undefined) return null;
  const timeLeftMs = input.deadline - input.now();
  if (timeLeftMs <= PROPOSAL_TIMEOUT_MS / 4) return null;

  let observation: Observation;
  try {
    observation = await input.adapter.observe();
  } catch {
    return null;
  }
  takeOwnership(input.probe, input.policy, observation);
  // A page this run does not own is not described to anyone, provider included.
  if (input.probe.ownership !== "owned") return null;

  const request = proposalRequestFor(input.requirement, observation, GENERIC_INTENTS);
  let answer: unknown;
  try {
    answer = await withTimeout(proposer.propose(request), Math.min(PROPOSAL_TIMEOUT_MS, timeLeftMs));
  } catch {
    // Unavailable, slow or broken: the deterministic path carries on alone.
    return null;
  }

  const verdict = validateProposal(answer, {
    observation,
    policy: input.policy,
    permitted: GENERIC_INTENTS,
    objective: `${input.requirement.text} ${input.requirement.expected}`,
    allowedSteps: input.testCase.allowedSteps,
    actionsLeft: actionsLeft(input.probe),
    timeLeftMs: input.deadline - input.now(),
  });
  if (!verdict.accepted) {
    return {
      intent: "locate_content",
      note: "",
      detail: { controls: [] },
      refusal: verdict.reason,
    };
  }
  return {
    intent: verdict.proposal.intent,
    note: verdict.note,
    detail: {
      ...(verdict.proposal.subject === undefined ? {} : { subject: verdict.proposal.subject }),
      controls: verdict.proposal.controls,
    },
  };
}

/** Bounds a provider call without leaving a timer or a listener behind. */
async function withTimeout<T>(work: Promise<T>, budgetMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new Error("The provider did not answer in time."));
        }, Math.max(1, budgetMs));
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** A page's navigation identity — its path and primary heading — used to count
 * genuine page transitions. Query strings are ignored so paginating or filtering
 * the same list is not counted as going a level deeper. */
function navIdentity(observation: Observation): string {
  let path = "";
  try {
    path = new URL(observation.origin).pathname.toLowerCase().replace(/\/+$/u, "");
  } catch {
    path = observation.origin.trim().toLowerCase();
  }
  const heading = (observation.headings ?? [])[0]?.trim().toLowerCase() ?? "";
  return `${path}|${heading}`;
}

async function observeWithProbe(context: Context): Promise<Observation> {
  let observation = await context.adapter.observe();
  if (context.strategy.kind === "reveal_hidden") observation = await revealOn(context, observation);
  context.firstSeen.value ??= observation;
  if (observation.busy === true || /\b(?:loading|please wait|fetching)\b/iu.test(observation.visibleText.slice(0, 4000))) context.sawBusy.value = true;
  takeOwnership(context.probe, context.policy, observation);
  // Feed the run's discovery map, but ONLY from a page this attempt owns — an
  // approved page in the current context. A sign-in, a payment or an off-origin
  // page is never recorded, so discovery cannot be contaminated by a page the
  // run does not stand on. Recording never changes this attempt's verdict.
  if (context.discovery !== undefined && context.probe.ownership === "owned") {
    // Real navigation depth: a transition is a change of page identity (its path
    // and primary heading), not an action on the same page. Filling a field,
    // sorting or filtering keeps the depth; opening a new page increases it.
    const navKey = navIdentity(observation);
    if (context.nav.lastKey !== null && navKey !== context.nav.lastKey) {
      context.nav.depth += 1;
    }
    context.nav.lastKey = navKey;
    context.discovery.observe(observation, {
      depth: context.nav.depth,
      url: observation.origin,
    });
  }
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
      ...(probe.strategy === undefined ? {} : { strategy: probe.strategy }),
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
    ...(probe.strategy === undefined ? {} : { strategy: probe.strategy }),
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
 * A verdict screenshot for a runner outside this module, under exactly the same
 * policy: trusted content only, the approved origin, a masked capture and a
 * bounded wait.
 */
export async function captureVerdictEvidence(options: {
  readonly adapter: BrowserAdapter;
  readonly policy: ActionPolicy;
  readonly trust: EvidenceTrust;
  readonly deadline: number;
  readonly now?: () => number;
}): Promise<EvidenceOutcome> {
  return captureEvidence({
    adapter: options.adapter,
    probe: { ownership: "owned", stage: "comparison" },
    policy: options.policy,
    trust: options.trust,
    deadline: options.deadline,
    now: options.now ?? Date.now,
    cancelled: () => false,
    recoveriesLeft: 0,
  });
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

/**
 * On a pass whose job is to reach for a different control, the ones an earlier
 * pass already tried are dropped — but only while something else remains, so
 * this never turns a working control into a missing one.
 */
function reachPast<T>(
  context: Context,
  ranked: readonly Ranked<T>[],
  name: (item: T) => string,
): readonly Ranked<T>[] {
  const preferred = preferProposed(context, ranked, name);
  if (context.strategy.kind !== "alternative_control" || context.avoid.length === 0) return preferred;
  const kept = preferred.filter((entry) => !context.avoid.includes(name(entry.item)));
  return kept.length > 0 ? kept : preferred;
}

/**
 * Narrows the ranking to the controls a validated proposal named, where the
 * page really offers them and they stand on their own merits. A model may
 * recommend; it may not vouch. Every score is left exactly as the ranker
 * produced it, so the minimum-score gate, the ambiguity check and the safety
 * refusals all still apply to what it suggested, and a control the ranker
 * found irrelevant stays irrelevant however confidently it was proposed.
 */
function preferProposed<T>(
  context: Context,
  ranked: readonly Ranked<T>[],
  name: (item: T) => string,
): readonly Ranked<T>[] {
  const wanted = context.proposal?.controls ?? [];
  if (wanted.length === 0) return ranked;
  const lower = new Set(wanted.map((entry) => entry.trim().toLowerCase()));
  const named = ranked.filter((entry) => lower.has(name(entry.item).trim().toLowerCase()));
  if (named.length === 0) return ranked;
  // The suggestion breaks a tie and nothing more. Candidates stay in the
  // ranker's own order, with a proposed control ahead of anything the page
  // finds equally plausible, so a suggestion the page scores lower than its
  // own best control is simply not the control that gets used.
  return [...ranked].sort((left, right) => {
    if (left.score !== right.score) return right.score - left.score;
    const leftNamed = lower.has(name(left.item).trim().toLowerCase());
    const rightNamed = lower.has(name(right.item).trim().toLowerCase());
    if (leftNamed === rightNamed) return 0;
    return leftNamed ? -1 : 1;
  });
}

/** Records one safe action. Values a person typed are described, never quoted. */
function note(context: Context, sentence: string): void {
  context.trail.push(sentence);
}

/* ----------------------------------------------------------------------- */
/* Generic capabilities: no shop assumed                                     */
/* ----------------------------------------------------------------------- */

/** What this step is about, from the document's words. */
function subjectFor(context: Context): string | null {
  // A validated proposal may name the subject more plainly than the sentence
  // did; it has already been checked against the page by this point.
  return context.proposal?.subject ?? subjectOf(context.text) ?? subjectOf(context.testCase.title);
}

/**
 * Opens what the requirement names and checks the page really changed to it.
 * A link is followed only inside the approved origin; the adapter refuses
 * anything else, and that refusal is reported rather than worked around.
 */
/**
 * Navigation, judged on arriving somewhere.
 *
 * A word in the title, in a heading or in a menu that every page carries is not
 * arrival: the menu said that before the link was pressed. What is judged is
 * the destination — the address, the document's own title, a heading that was
 * not there before, or content that is new to this page.
 */
/** Words that name a kind of result rather than one result in particular. */
const GENERIC_RESULT =
  /^(?:a |an |the )?(?:course|role|job|item|result|product|article|listing|entry|record|option|post|row|card)s?$/u;

/**
 * The control that opens the first result on the page: a catalogue lists its
 * items each with its own button or link, so opening "a course" means opening
 * the first one, by the control named after it. Returns that control's name,
 * or null where the list is not made of named controls.
 */
function firstResultControl(observation: Observation, subject: string): string | null {
  const list = resultList(observation);
  if (list === null || list.length === 0) return null;
  const first = list[0];
  if (first === undefined) return null;
  const lines = first.split("\n").map((line) => line.trim()).filter((line) => line !== "");
  const pressable = new Set(
    observation.roles.filter((entry) => entry.role === "link" || entry.role === "button").map((entry) => entry.name),
  );
  // A control whose name is one of the item's own lines opens that item. The
  // item's leading line is its name, so it is tried first.
  for (const line of lines) {
    for (const name of pressable) {
      if (name.trim() !== "" && (mentions(name, line) || mentions(line, name)) && !GENERIC_RESULT.test(name.trim().toLowerCase())) {
        return name;
      }
    }
  }
  // Otherwise a control that repeats on every item — "View ${subject}" — is
  // the opener, and the first such control is pressed.
  const opener = [...pressable].find(
    (name) => mentions(name, subject) || /\b(view|open|details?|more|read)\b/iu.test(name),
  );
  return opener ?? null;
}

/** Whether this page already lets the attempt act on its subject: a pressable
 * control names it, a listed result can be opened, or its text is on the page.
 * When true, there is nothing to navigate toward — the runner acts here. */
function canActHere(observation: Observation, subject: string): boolean {
  const pressable = observation.roles.filter((r) => r.role === "link" || r.role === "button");
  if (pressable.some((r) => mentions(r.name, subject) || mentions(subject, r.name))) return true;
  if (GENERIC_RESULT.test(subject.trim().toLowerCase()) && firstResultControl(observation, subject) !== null) {
    return true;
  }
  return mentions(observation.visibleText, subject) || (observation.headings ?? []).some((h) => mentions(h, subject));
}

/**
 * Active, discovery-driven navigation (§3 gap 1). When the subject cannot be
 * acted on where the attempt stands, consult the run's discovery map for a
 * navigation capability relevant to the requirement, and follow it toward the
 * right page — an unfamiliar homepage to the relevant listing, and on toward a
 * detail. Bounded by a small hop count, the attempt's own action budget, and
 * discovery's limits/deadline; it never teleports (it follows only a link or
 * button present on the page it is on), never repeats a section, and falls back
 * to today's behaviour when no discovery map is attached. It records each hop in
 * the trail with the capability's provenance, so the journey is real activity,
 * not a label.
 */
async function reachRelevantPage(context: Context, subject: string): Promise<void> {
  const discovery = context.discovery;
  if (discovery === undefined) return;
  const pressedSections = new Set<string>();
  const maxHops = 3;
  for (let hop = 0; hop < maxHops; hop += 1) {
    // Leave at least one action for the real step this positioning serves.
    if (actionsLeft(context.probe) <= 1 || discovery.exhausted()) return;
    const here = await observeWithProbe(context);
    if (canActHere(here, subject)) return;
    const pressableNames = here.roles
      .filter((r) => r.role === "link" || r.role === "button")
      .map((r) => r.name);
    const relevant = discovery.relevantTo(`${subject} ${context.text}`, { kind: "navigation" });
    const next = relevant.find(
      (cap) =>
        !pressedSections.has(cap.label.toLowerCase()) &&
        pressableNames.some((name) => mentions(name, cap.label) || mentions(cap.label, name)),
    );
    if (next === undefined) return;
    pressedSections.add(next.label.toLowerCase());
    note(
      context,
      `Follow the “${next.label}” ${next.kind.replace("_", " ")} ShipCheck observed on the site, toward “${subject}”.`,
    );
    const failed = await clickBestOf(context, ["link", "button"], next.label);
    if (failed !== null) return; // could not follow it — let the main runner diagnose from here.
    await settled(context);
  }
}

/** A concrete result to open, taken from a structured item ShipCheck actually
 * observed (R5 data → execution): the item's own detail link, or its title, if a
 * control by that name is pressable on the current page. Returns null when the
 * discovery map offers nothing openable here, so the live heuristic stays in
 * charge and nothing is invented. */
function discoveredResultControl(context: Context, observation: Observation): string | null {
  const discovery = context.discovery;
  if (discovery === undefined) return null;
  const pressable = observation.roles
    .filter((r) => r.role === "link" || r.role === "button")
    .map((r) => r.name);
  for (const item of discovery.items()) {
    const candidate = item.detailLink ?? item.title;
    if (candidate.trim() === "") continue;
    const match = pressable.find((name) => mentions(name, candidate) || mentions(candidate, name));
    if (match !== undefined) {
      note(context, `Open “${match}”, an item ShipCheck observed on the listing (${item.provenance}).`);
      return match;
    }
  }
  return null;
}

/** A digit or a currency/percent mark — the shape of a figure a value carries. */
function hasFigure(text: string): boolean {
  return /[0-9]/u.test(text) || /[$£€₹¥₩₽%]/u.test(text);
}

/**
 * Whatever is left of a line once the named thing and the words that join a
 * label to its value are taken out. "Salary: £95,000" leaves "£95,000";
 * "Salary" on its own leaves nothing.
 */
function remainderAfter(line: string, term: string): string {
  const wanted = term.toLowerCase().trim();
  const singular = wanted.endsWith("s") ? wanted.slice(0, -1) : wanted;
  let rest = line;
  for (const form of new Set([wanted, singular, `${singular}s`])) {
    if (form.length < 2) continue;
    rest = rest.replace(new RegExp(form.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"), "giu"), " ");
  }
  return rest.replace(/[\s:：.,;–—-]+/gu, " ").trim();
}

/**
 * Whether the required destination content is observably present as a VALUE,
 * not merely as a label. "Opening a role shows its salary" is satisfied only
 * when a salary figure is on the page — a "Salary" heading or an empty field
 * does not prove a value exists. The reader is deliberately generic: it reads
 * the page's own content lines (headings and control names are already
 * excluded by contentLines), finds where the reveal is named, and asks whether
 * a value sits with it — on the same line, or on the line that follows it, as a
 * label/value pair renders. No reveal-specific or fixture-specific knowledge.
 */
function revealValuePresent(observation: Observation, reveal: string): boolean {
  const lines = [
    ...contentLines(observation),
    ...(observation.cards ?? []).flatMap((card) =>
      [card.name, card.priceText ?? ""].filter((part) => part.trim() !== ""),
    ),
    ...(observation.repeatedGroups ?? []).flat(),
    ...(observation.messages ?? []),
  ].map((line) => line.trim());
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (line === undefined || !mentions(line, reveal)) continue;
    const remainder = remainderAfter(line, reveal);
    // Same line: a figure, or any substantive value beside the label.
    if (remainder !== "" && (hasFigure(remainder) || /[a-z0-9]{2,}/iu.test(remainder))) return true;
    // Label on its own line: the value renders on the next line. Require a
    // figure there so the next field's label is not mistaken for the value.
    const next = lines[index + 1];
    if (remainder === "" && next !== undefined && hasFigure(next)) return true;
  }
  return false;
}

async function runNavigate(context: Context): Promise<AttemptResult> {
  const subject = subjectFor(context);
  if (subject === null) {
    markFailure(context, "TEST_DATA_UNAVAILABLE", { stage: "case_setup" });
    return { kind: "blocked", reason: "The requirement names nothing to open, so nothing was pressed." };
  }
  // Active discovery: if the subject is not reachable where we stand, follow a
  // relevant observed section toward it before judging arrival.
  await reachRelevantPage(context, subject);
  const before = await observeWithProbe(context);
  const beforeHeadings = new Set((before.headings ?? []).map((heading) => heading.toLowerCase()));
  const beforeItems = contentLines(before);

  // "Opening a course" names a kind of result, not one in particular. The
  // thing to open is then the first item the list offers, by its own control,
  // and the detail it opens is judged against that item. This is the short
  // "open a result, then read its detail" sequence a catalogue needs.
  const opened = GENERIC_RESULT.test(subject.trim().toLowerCase())
    ? firstResultControl(before, subject) ?? discoveredResultControl(context, before)
    : null;
  const target = opened ?? subject;
  // Links and buttons compete on merit. Trying links first meant a menu link
  // was pressed in preference to the control beside the thing being opened.
  const pressed = await clickBestOf(context, ["link", "button"], target);
  if (pressed !== null) return pressed;
  note(context, `Open “${target}”.`);

  const acted = (await settled(context)) ?? (await observeWithProbe(context));
  // A page part-way through a navigation can show the intended heading on its
  // way to somewhere else, so where it is still arriving it is read again and
  // the verdict is worked out from the destination it actually reached.
  const after = await finalObservation(context, acted, (seen) =>
    [seen.origin, seen.pageState, ...(seen.headings ?? [])].join("\n"),
  );
  if (after === null) return notSettled(context, `where it was going after “${subject}” was pressed`);
  // What the requirement says should be on screen once the action has been
  // taken. "Opening a role shows the salary range" names two things, and a
  // panel that opens in place shows the second without the address moving at
  // all, so arrival is judged on either.
  // Read the reveal from the requirement's own clauses, not the flattened
  // concatenation of every field, so the object cannot run on across a
  // sentence boundary that the join erased.
  const reveals = revealedBy(context.requirement.text) ?? revealedBy(context.requirement.expected);
  // Where a specific result was opened, "arrived" is judged against that
  // item's own name — the generic word "course" is on every row — and the
  // thing the requirement says the detail should show.
  const opensSubject = opened ?? subject;
  // Arrival is about reaching the destination the requirement names, judged on
  // the subject ALONE. The content the requirement says the destination should
  // then show is verified separately below: a page that happens to mention a
  // salary is not the role page, and a figure cannot stand in for arriving.
  const matches = (text: string): boolean => mentions(text, opensSubject);
  const movedAddress = after.origin !== before.origin;
  // An address that moved is not an arrival: the destination has to be the one
  // the requirement names. A query parameter the site added to the same page,
  // or a hash that belongs to something else, is not evidence of arriving.
  const addressAbout = movedAddress && addressIsAbout(before.origin, after.origin, subject);
  const movedTitle = after.pageState !== before.pageState && matches(after.pageState);
  const newHeading = (after.headings ?? []).some(
    (heading) => matches(heading) && !beforeHeadings.has(heading.toLowerCase()),
  );
  const newContent = contentLines(after).filter((line) => !beforeItems.includes(line));
  const contentAbout = newContent.some((line) => matches(line));
  // Opening a listed result in place (no address change) reveals its detail
  // region on the same page. Its title often already showed in the list, so
  // the honest arrival signal is structural: pressing the opener brought a
  // detail's worth of new content onto the page. This says nothing about WHAT
  // the detail shows, so it is allowed only where the requirement also names
  // the content to show — the value is then checked independently below, and
  // must be present for the verdict to pass. It never helps a plain
  // navigation-only requirement, which must reach its page by other evidence.
  const detailOpenedInPlace = reveals !== null && after.origin === before.origin && newContent.length > 0;
  // Same-page and single-page sites arrive without the address moving at all,
  // so a title, a heading or content about the destination counts as much as
  // an address does.
  const arrived = addressAbout || movedTitle || newHeading || contentAbout || detailOpenedInPlace;
  // Where the requirement also names content the destination must show, that
  // content is established independently, from the destination's own observed
  // value — never inferred from arriving. A label or heading alone is not a
  // value (contentLines already drops headings and control names).
  const contentVerified = reveals === null || revealValuePresent(after, reveals);
  // The verdict needs BOTH when both are required: reaching the page AND the
  // page showing the required value. Either one alone is not the requirement.
  const satisfied = arrived && contentVerified;
  // A moved address that did not arrive is a non-arrival, fragment or not: the
  // engine now presses the control that best matches the subject, so pressing
  // the wrong thing is no longer the likely cause. Where the fragment did
  // reveal the destination, "arrived" is already true above.
  const wentElsewhere = movedAddress && !arrived;
  // The destination was already on screen before anything was pressed, so
  // nothing here can show that pressing it did something.
  const alreadyThere =
    !movedAddress && !movedTitle && !newHeading && newContent.length === 0 && matches(before.visibleText);

  if (alreadyThere && !arrived) {
    markFailure(context, "AMBIGUOUS_CONTROL", { stage: "comparison" });
    return {
      kind: "interaction_failed",
      reason:
        `“${subject}” was already on the page before the link was pressed and nothing about the page ` +
        `changed afterwards, so whether it opened anything could not be told from what is shown.`,
    };
  }

  const reveal = reveals !== null ? `, showing ${reveals}` : "";
  return compare(
    context,
    opened !== null
      ? `opening “${opensSubject}” shows its detail${reveal === "" ? "" : `${reveal}`}`
      : `opening “${opensSubject}” arrives at that page`,
    wentElsewhere
      ? `the address moved to ${sanitiseUrl(after.origin)}, which is not “${opensSubject}”`
      : // Reached the destination, but the required value is not shown there:
        // the arrival is real, the content is missing, so the requirement is
        // not met. Said plainly so a clean-state replay can confirm it.
        arrived && !contentVerified
        ? `“${opensSubject}” opened but no ${reveals ?? "required detail"} value was shown there`
        : addressAbout
          ? `the address moved to ${sanitiseUrl(after.origin)}${reveal}`
          : movedTitle
            ? `the page is now titled “${after.pageState}”${reveal}`
            : newHeading
              ? `a detail for “${opensSubject}” appeared${reveal}`
              : satisfied
                ? `content about “${opensSubject}”${reveal} appeared`
                : `the page did not change`,
    satisfied,
    after,
  );
}

async function runLocateContent(context: Context): Promise<AttemptResult> {
  const subject = subjectFor(context);
  if (subject === null) {
    markFailure(context, "TEST_DATA_UNAVAILABLE", { stage: "case_setup" });
    return {
      kind: "blocked",
      reason: "The requirement names nothing specific to look for on the page.",
    };
  }
  const found = (seen: Observation): boolean =>
    [
      seen.visibleText,
      seen.pageState,
      ...(seen.headings ?? []),
      ...seen.roles.map((entry) => entry.name),
    ]
      .join("\n")
      .toLowerCase()
      .includes(subject.toLowerCase());
  const read = await readForVerdict(context, found);
  if (!("observation" in read)) return read;
  const observation = read.observation;
  const haystack = [
    observation.visibleText,
    observation.pageState,
    ...(observation.headings ?? []),
    ...observation.roles.map((entry) => entry.name),
  ]
    .join("\n")
    .toLowerCase();
  const needle = subject.toLowerCase();
  const shown = haystack.includes(needle);
  if (shown) {
    return compare(context, `“${subject}” is visible on the page`, `“${subject}” is visible`, true, observation);
  }
  // The literal phrase is not on the page. That is NOT proof of a defect: the
  // same words can be split across a table's cells, held behind a control, or
  // rendered in a form this reader did not parse. A locate check can confirm
  // that something is shown; it cannot, from a failed phrase match alone,
  // establish that the site is broken. So before any verdict, the subject's
  // own significant words are looked for individually; if they are all present
  // the claim is met, and if they are not the case is UNCHECKED with a
  // specific reason — never reported as a defect on missing evidence.
  const words = [...new Set(needle.match(/[\p{L}\p{N}][\p{L}\p{N}'-]*/gu) ?? [])].filter(
    (word) => word.length >= 3 && !LOCATE_STOPWORDS.has(word),
  );
  const present = words.filter((word) => haystack.includes(word));
  if (words.length > 0 && present.length === words.length) {
    return compare(
      context,
      `“${subject}” is visible on the page`,
      `every part of “${subject}” is shown on the page`,
      true,
      observation,
    );
  }
  const missing = words.filter((word) => !haystack.includes(word));
  markFailure(context, "TEST_DATA_UNAVAILABLE", { stage: "comparison" });
  return {
    kind: "blocked",
    reason:
      `“${subject}” was not found on the page as written` +
      (missing.length === 0
        ? ""
        : ` (nothing matching ${missing.slice(0, 4).map((word) => `“${word}”`).join(", ")})`) +
      `. Its words may be split across the page, held behind a control, or rendered in a way this ` +
      `reader did not parse, so whether it is shown could not be confirmed. Missing evidence is not ` +
      `treated as a defect.`,
  };
}

/** Words too common to tell one locate subject from another. */
const LOCATE_STOPWORDS = new Set<string>([
  "the", "a", "an", "and", "or", "of", "to", "in", "on", "at", "for", "from", "with", "its", "their",
  "page", "shows", "show", "shown", "displays", "displayed", "visible", "appears", "lists", "listed",
  "that", "this", "it", "is", "are", "was", "were", "has", "have",
]);

/**
 * Searches any list, not only a catalogue: the term comes from the document,
 * and the check is that the results answer it rather than that a product
 * appeared. Where nothing on the page matches the term to begin with, the
 * case is unchecked rather than failed, because the shop is not at fault.
 */

/* ----------------------------------------------------------------------- */
/* What a page is really showing, so a verdict rests on evidence             */
/* ----------------------------------------------------------------------- */

/** Words a page uses to say something worked, which is never a validation. */
const SUCCESS_WORDS = /\b(thank you|thanks|success|successful|saved|sent|received|confirmed|welcome|on its way|we'll be in touch)\b/iu;

/** Words a page uses to say nothing matched, which is a real answer. */
const NOTHING_FOUND =
  /\b(no results?|nothing (?:found|matches|matched)|0 results?|no matches|not found|no items?|no \w+ match(?:es|ed)?)\b/iu;

/**
 * The lines of a page that are its content rather than its furniture: not a
 * control's name, value or option, not a heading, and not the term that was
 * just typed. These are the items a result list is made of, and they are what
 * a search or a filter has to be judged against — never the page's own text as
 * a whole, which contains the query itself and would pass a broken search.
 */
function contentLines(observation: Observation, exclude: readonly string[] = []): readonly string[] {
  const furniture = new Set<string>();
  for (const control of observation.controls) {
    // A checkbox or a radio is labelled with the thing it selects, which is
    // content: a result a person can tick is still a result.
    if (control.role === "checkbox" || control.role === "radio") continue;
    furniture.add(control.name.trim().toLowerCase());
    if (control.value.trim() !== "") furniture.add(control.value.trim().toLowerCase());
    for (const option of control.options) furniture.add(option.trim().toLowerCase());
  }
  for (const heading of observation.headings ?? []) furniture.add(heading.trim().toLowerCase());
  for (const entry of observation.roles) {
    if (entry.role === "button" || entry.role === "link") furniture.add(entry.name.trim().toLowerCase());
  }
  for (const entry of exclude) furniture.add(entry.trim().toLowerCase());

  return observation.visibleText
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length >= 2 && line.length <= 160)
    .filter((line) => !furniture.has(line.toLowerCase()));
}

/**
 * The list a search or a filter is about: the group of repeated items that
 * mentions what was asked for, or failing that the page's longest list. Judging
 * a search on the page's whole text would pass a search that did nothing, since
 * the text holds the query itself.
 */
/** Every character a group holds, used only to compare one group with another. */
function text(items: readonly string[]): string {
  return items.join("");
}

function resultList(observation: Observation, term?: string): readonly string[] | null {
  // A page's whole sections repeat too. They are not a result list, and one of
  // them will usually contain the search term somewhere in its text, so a
  // group whose entries are blocks of a page rather than single items is not
  // eligible: an item reads as one line.
  const groups = (observation.repeatedGroups ?? []).filter((items) =>
    items.every(
      (item) =>
        item.trim().length <= 200 && item.split("\n").filter((line) => line.trim() !== "").length <= 4,
    ),
  );
  if (groups.length === 0) return null;
  if (term !== undefined) {
    const naming = groups.find((items) => items.some((item) => mentions(item, term)));
    if (naming !== undefined) return naming;
  }
  // The longest list, and between lists of the same length the fuller one: a
  // card and the line of detail inside it repeat the same number of times, and
  // the card is the item a reader would call a result.
  const longest = [...groups].sort(
    (a, b) => b.length - a.length || text(b).length - text(a).length,
  )[0];
  return longest ?? null;
}

/**
 * What the list holds after the action. Where the page published a result
 * group before, that group is the list, and afterwards membership is decided
 * by which of those items are still visible — a list narrowed to a single item
 * is no longer a repeated group, and falling back to the page's whole text
 * there would count its furniture as results.
 */
function itemsAfter(
  beforeGroup: readonly string[] | null,
  beforeItems: readonly string[],
  after: Observation,
  term: string | undefined,
): readonly string[] {
  const group = resultList(after, term);
  if (beforeGroup === null) return group ?? contentLines(after, term === undefined ? [] : [term]);
  // The group found afterwards is only the same list if it still holds one of
  // the items, or something the search was for. A page whose list shrank to
  // one item leaves other repeated pairs behind — a count and a notice, say —
  // and those are not results.
  const sameList =
    group !== null &&
    (group.some((line) => beforeItems.includes(line)) ||
      (term !== undefined && group.some((line) => mentions(line, term))));
  if (sameList && group !== null) return group;
  return beforeItems.filter((line) => after.visibleText.includes(line));
}

/**
 * Whether the address really moved to the destination the requirement names.
 * Only the path and the fragment are read: a site that adds a tracking
 * parameter to the page you are already on has not taken you anywhere, and
 * neither has a fragment that belongs to something else.
 */

function addressIsAbout(before: string, after: string, subject: string): boolean {
  const place = (url: string): string => {
    try {
      const parsed = new URL(url);
      return `${parsed.pathname} ${decodeURIComponent(parsed.hash)}`.toLowerCase();
    } catch {
      return url.toLowerCase();
    }
  };
  const went = place(after);
  if (went === place(before)) return false;
  const words = keyWords(subject);
  if (words.length === 0) return false;
  return words.some((word) => went.includes(word));
}

/** The words of a phrase that carry its meaning, for matching against text. */
function keyWords(text: string): string[] {
  const common = new Set([
    "the", "and", "for", "with", "from", "that", "this", "page", "area", "section", "link",
    "open", "opens", "show", "shows", "shown", "view", "site", "must", "able", "reach",
  ]);
  return [
    ...new Set(
      text
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter((word) => word.length >= 3 && !common.has(word)),
    ),
  ];
}

/**
 * The number a page states about its own list ("4 items", "12 results"). It is
 * evidence that something happened when it changes, and nothing at all when
 * the page states none.
 */
function reportedCount(observation: Observation): number | null {
  const match = /\b([0-9][0-9,]*)\s+(items?|results?|products?|matches|entries|titles?)\b/iu.exec(
    observation.visibleText,
  );
  if (match === null) return null;
  const value = Number.parseInt((match[1] ?? "").replace(/,/g, ""), 10);
  return Number.isSafeInteger(value) ? value : null;
}

/**
 * Whether a line is about the thing that was asked for. A chooser usually
 * offers "Audiobooks" while each item calls itself an "Audiobook", so one
 * trailing s either way is not a different word.
 */
function mentions(line: string, term: string): boolean {
  const text = line.toLowerCase();
  const wanted = term.toLowerCase().trim();
  if (wanted === "") return false;
  if (text.includes(wanted)) return true;
  const other = wanted.endsWith("s") ? wanted.slice(0, -1) : `${wanted}s`;
  return other.length >= 4 && text.includes(other);
}

/**
 * Whether a failed step is a step that was required. A page may offer a search
 * box with no button beside it, and that missing button is not a failure; a
 * control that was found and would not work is. The difference is the cause the
 * step recorded, so nothing is discarded silently.
 */
function optionalControlMissing(result: AttemptResult | null): boolean {
  if (result === null) return false;
  const code = "diagnostics" in result ? result.diagnostics?.code : undefined;
  return code === "CONTROL_NOT_FOUND";
}

/**
 * Searching, judged on the results and not on the page's own words.
 *
 * The term appearing somewhere in the text proves nothing: the search box holds
 * it, and a page that ignores the search entirely still shows it. What is
 * judged is the result list — which items matched, which unrelated items
 * survived, and whether anything moved at all. Where the page offers nothing a
 * reader could call a result, the answer is unchecked rather than a pass.
 */
/**
 * A phrase is usable as a search term only if it reads like one. A document
 * sentence can be picked up whole by the subject patterns ("a job title lists
 * the roles whose title c…"), and typing that into a search box tests nothing.
 */
function termLike(phrase: string | null): string | null {
  if (phrase === null) return null;
  const trimmed = phrase.trim().replace(/^(?:a|an|the)\s+/iu, "");
  if (trimmed.length < 2 || trimmed.length > 28) return null;
  if (trimmed.split(/\s+/u).length > 3) return null;
  if (/\b(?:lists?|shows?|displays?|contains?|includes?|whose|which|that)\b/iu.test(trimmed)) return null;
  return trimmed;
}

/**
 * When a document names the KIND of thing to search for rather than a value
 * ("searching for a job title…"), a value is taken from the page's own data
 * and recorded, so the reader can see what was actually typed. The longest word
 * of the first result is used: it is the most distinctive thing on offer, and
 * its letter case is the page's own, which is what a case-insensitivity rule
 * needs.
 */
function termFromPage(observation: Observation): string | null {
  const items = resultList(observation) ?? contentLines(observation, []);
  for (const line of items) {
    // The first substantial word of an item, not the longest: an item's text
    // runs its name together with whatever the page prints beside it, and the
    // name comes first. The longest word is as likely to be a category.
    const word = /[A-Za-z][A-Za-z'’-]{3,}/u.exec(line)?.[0];
    if (word !== undefined) return word;
  }
  return null;
}

/**
 * True where the requirement is about what happens when nothing matches: "a
 * word no article uses", "a term that matches nothing". Such a rule can only
 * be tested with a term the page really does not hold.
 */
function wantsNothingFound(text: string): boolean {
  return /\bno\s+\w+\s+(?:uses?|holds?|contains?|matches?|mentions?)\b|\b(?:nothing|no results?|no matches)\b/iu.test(
    text,
  );
}

/**
 * A term the page does not hold, so that "nothing matched" can be tested. It
 * is deliberately nonsense, and it is recorded, because a reader should see
 * that the search was given something unfindable on purpose.
 */
function termFoundNowhere(observation: Observation): string {
  const held = observation.visibleText.toLowerCase();
  for (let length = 8; length <= 12; length += 1) {
    const candidate = "zq".repeat(length).slice(0, length);
    if (!held.includes(candidate)) return candidate;
  }
  return "zqzqzqzqzqzq";
}

/** True where the requirement says letter case must make no difference. */
function casingMatters(text: string): boolean {
  return /\b(?:capitalisation|capitalization|letter case|case[- ]insensitiv|upper ?case|lower ?case|whatever the case)\b/iu.test(
    text,
  );
}

/** The same word written the other way round, for testing that case is ignored. */
function otherCasing(term: string): string {
  const lower = term.toLowerCase();
  return lower === term ? term.toUpperCase() : lower;
}

async function runSearchContent(context: Context): Promise<AttemptResult> {
  const wording = `${context.text} ${context.requirement.expected}`;
  const stated = searchTerm(context.text) ?? termLike(subjectFor(context));
  const start = await observeWithProbe(context);
  // A rule about an empty result is tested with a term the page cannot match,
  // whatever the document happened to name.
  const unfindable = wantsNothingFound(wording) ? termFoundNowhere(start) : null;
  const term = unfindable ?? stated ?? termFromPage(start);
  if (term === null) {
    markFailure(context, "TEST_DATA_UNAVAILABLE", { stage: "case_setup" });
    return {
      kind: "blocked",
      reason: "The document names no term to search for, and the page offers nothing to search for either.",
    };
  }
  if (unfindable !== null) {
    note(
      context,
      `The rule is about a search that matches nothing, so “${term}”, which the page does not hold, was searched for.`,
    );
  } else if (stated === null) {
    note(
      context,
      `The document names no term to search for, so “${term}” was taken from what the page already lists.`,
    );
  }
  const before = start;
  // A rule about capitalisation is only tested by typing the other
  // capitalisation. Everything below still judges by meaning, so an item that
  // answers the term must survive the search whichever way it was typed.
  const typedTerm =
    unfindable === null && casingMatters(wording) && /[A-Za-z]/u.test(term)
      ? otherCasing(term)
      : term;
  if (typedTerm !== term) {
    note(context, `“${term}” was typed as “${typedTerm}”, because the rule says letter case must not matter.`);
  }
  const beforeGroup = resultList(before, term);
  const beforeItems = beforeGroup ?? contentLines(before, [term]);
  const beforeCount = reportedCount(before);

  const typed = await fillByMeaning(context, "search", typedTerm);
  if (typed !== null) return typed;
  // A search box often needs its own button; where there is none, or where
  // nothing on the page is a search button, typing is enough. A button that is
  // a search submit and will not work is a failure, and is not quietly dropped.
  const pressed = await clickByMeaning(context, "button", "search");
  const noSearchButton =
    context.probe.code === "CONTROL_NOT_FOUND" || optionalControlMissing(pressed);
  if (pressed !== null && !noSearchButton) return pressed;
  if (noSearchButton) context.probe.code = undefined;

  const acted = (await settled(context)) ?? (await observeWithProbe(context));
  // Nothing below is worked out until the results themselves have stopped
  // moving: a search that briefly shows the right rows before replacing them
  // must not be read in the moment that flatters it.
  const after = await finalObservation(context, acted, (seen) =>
    [...itemsAfter(beforeGroup, beforeItems, seen, term), String(reportedCount(seen))].join("\n"),
  );
  if (after === null) return notSettled(context, `its results after the search for “${term}”`);
  const afterItems = itemsAfter(beforeGroup, beforeItems, after, term);
  const matching = afterItems.filter((line) => mentions(line, term));
  // Every result on the page now, not only the ones that were there before: a
  // search that brings in something unrelated has not answered the term.
  const unrelated = afterItems.filter((line) => !mentions(line, term));
  const removed = beforeItems.filter((line) => !afterItems.includes(line));
  const added = afterItems.filter((line) => !beforeItems.includes(line));
  const arrivedUnrelated = added.filter((line) => !mentions(line, term));
  const couldMatch = beforeItems.filter((line) => mentions(line, term));
  const saysNothingFound = NOTHING_FOUND.test(after.visibleText);
  const afterCount = reportedCount(after);
  // Did the search run at all? Only the page's own list or its own count can
  // say so. The term echoed back as a heading is the page talking about
  // itself, and proves nothing about what it did.
  const changed = removed.length > 0 || added.length > 0;
  const countMoved = beforeCount !== null && afterCount !== null && beforeCount !== afterCount;
  const executed = changed || countMoved || saysNothingFound;
  // The term really is in the box, which is what makes an unchanged list of
  // nothing but matching results believable rather than a coincidence.
  const termHeld = after.controls.some(
    (control) =>
      (control.role === "searchbox" || control.role === "textbox" || control.role === "combobox") &&
      control.value !== undefined &&
      mentions(control.value, typedTerm),
  );
  // "only the matching results remain" is a stronger requirement than "the
  // matching results are shown", and it is judged more strictly.
  const onlyMatching = /\bonly\b/iu.test(context.text) || /\bonly\b/iu.test(context.requirement.expected);

  if (afterItems.length === 0 && !saysNothingFound) {
    markFailure(context, "EMPTY_CATALOGUE", { stage: "comparison" });
    return {
      kind: "interaction_failed",
      reason:
        `After searching for “${term}” the page showed nothing a reader could call a result, ` +
        `and it did not say that nothing matched, so whether the search worked is not known.`,
    };
  }

  // Nothing on the page could have matched, so an empty result is the correct
  // answer and the page has to say so rather than show the old list.
  if (couldMatch.length === 0) {
    const emptied = saysNothingFound || matching.length === 0;
    const held = unrelated.filter((line) => beforeItems.includes(line));
    const honest = emptied && (saysNothingFound || held.length === 0);
    return compare(
      context,
      `a search for “${term}”, which nothing on this page matches, reports that nothing matched`,
      saysNothingFound
        ? "the page said nothing matched"
        : held.length === 0
          ? "the list was emptied"
          : `${String(held.length)} unrelated result${held.length === 1 ? "" : "s"} stayed on the page`,
      honest,
      after,
    );
  }

  // A list that was already nothing but matching results has nothing to
  // remove, so it is allowed to stay as it was — but only where there is
  // independent evidence that the search ran: the term is in the box, and the
  // page did not simply ignore it.
  const alreadyOnlyMatching = unrelated.length === 0 && matching.length === beforeItems.length;

  if (!executed && !alreadyOnlyMatching) {
    if (!termHeld) {
      markFailure(context, "AMBIGUOUS_CONTROL", { stage: "comparison" });
      return {
        kind: "interaction_failed",
        reason:
          `The page did not take “${term}” into its search box, and nothing about its results changed, ` +
          `so whether a search happened at all could not be told from what is shown.`,
      };
    }
    // The term was entered, the page did nothing, and results that do not
    // answer it are still listed. That is a finding about the page.
    return compare(
      context,
      onlyMatching
        ? `a search for “${term}” leaves only the results that match it`
        : `a search for “${term}” lists the results that match it`,
      `the list did not change and ${String(unrelated.length)} result${unrelated.length === 1 ? "" : "s"} that ` +
        `${unrelated.length === 1 ? "does" : "do"} not answer “${term}” ${unrelated.length === 1 ? "is" : "are"} still listed`,
      false,
      after,
    );
  }

  if (!executed && alreadyOnlyMatching && !termHeld) {
    markFailure(context, "AMBIGUOUS_CONTROL", { stage: "comparison" });
    return {
      kind: "interaction_failed",
      reason:
        `Everything on the page already answered “${term}” before the search, the list did not change, ` +
        `and the box does not hold the term, so whether the search ran could not be told from what is shown.`,
    };
  }

  // An item that answers the term and was listed before must still be listed.
  // A search that drops one has not answered the term, whatever else it shows,
  // and this is how a search that only matches one capitalisation is caught.
  const droppedMatches = couldMatch.filter((line) => !afterItems.includes(line));
  const worked =
    matching.length > 0 &&
    arrivedUnrelated.length === 0 &&
    droppedMatches.length === 0 &&
    (!onlyMatching || unrelated.length === 0);
  const observed =
    droppedMatches.length > 0
      ? `${String(droppedMatches.length)} result${droppedMatches.length === 1 ? "" : "s"} that ` +
        `answer${droppedMatches.length === 1 ? "s" : ""} “${term}” ${droppedMatches.length === 1 ? "was" : "were"} ` +
        `no longer listed after the search`
      : matching.length === 0
      ? removed.length === 0
        ? "the list did not change and nothing matching was shown"
        : "the matching items were removed instead of shown"
      : arrivedUnrelated.length > 0
        ? `${String(arrivedUnrelated.length)} unrelated result${arrivedUnrelated.length === 1 ? "" : "s"} ` +
          `appeared that ${arrivedUnrelated.length === 1 ? "was" : "were"} not listed before`
        : unrelated.length === 0
          ? `${String(matching.length)} matching result${matching.length === 1 ? "" : "s"} and nothing unrelated`
          : `${String(matching.length)} matching and ${String(unrelated.length)} unrelated result${unrelated.length === 1 ? "" : "s"} still listed`;

  return compare(
    context,
    onlyMatching
      ? `a search for “${term}” leaves only the results that match it`
      : `a search for “${term}” lists the results that match it`,
    observed,
    worked,
    after,
  );
}

/**
 * Filtering, judged on what the list holds afterwards.
 *
 * A label changing is not a filter working. What is judged is the control's own
 * value, and then the items: a narrowing filter removes items and adds none,
 * and where the requirement says only one kind should remain, every item that
 * stays has to be of that kind. Where the page gives no way to tell one item
 * from another, the answer is unchecked.
 */
/**
 * Lines that are really the page's items, not its furniture. A filter's own
 * chosen option reads exactly like a matching item — "Audiobooks" is the
 * control's value, not a thing in the list — and counting it as one is how a
 * filter comes to look as though it kept an item it never held.
 */
function withoutControlText(
  lines: readonly string[],
  observation: Observation,
  chosen: string | null,
): string[] {
  const furniture = new Set<string>();
  for (const control of observation.controls) {
    // A chooser's own name, value and options are the control, not the list.
    // A checkbox beside a result, by contrast, *is* the result, and its label
    // has to stay or every item disappears.
    if (control.role !== "combobox" && control.role !== "listbox") continue;
    furniture.add(control.name.trim().toLowerCase());
    if (control.value !== undefined && control.value !== "") {
      furniture.add(control.value.trim().toLowerCase());
    }
    for (const option of control.options ?? []) furniture.add(option.trim().toLowerCase());
  }
  if (chosen !== null) furniture.add(chosen.trim().toLowerCase());
  return lines.filter((line) => !furniture.has(line.trim().toLowerCase()));
}

/**
 * Reorders a list and judges the order. The requirement names the ordering it
 * wants ("newest first", "A to Z"); the control is found by the option that
 * matches those words, the option is chosen, and the items are read once the
 * page has settled. The order is checked against a key read from the items
 * themselves — a date where the ordering is about time, otherwise the item's
 * own leading text — so a site that sorts dates as if they were words is
 * caught rather than trusted.
 */
async function runSortContent(context: Context): Promise<AttemptResult> {
  const wording = `${context.text} ${context.requirement.expected}`;
  const want = sortIntent(wording);
  const facet = await findChoice(context, want.option, want.pattern);
  if ("refusal" in facet) return facet.refusal;
  const option = facet.options[0];
  if (option === undefined) {
    markFailure(context, "CONTROL_NOT_FOUND");
    return { kind: "interaction_failed", reason: `No option matched “${want.option}”.` };
  }
  const before = await observeWithProbe(context);
  const beforeGroup = resultList(before) ?? contentLines(before);
  const picked = await pickValue(context, facet.control, option);
  if (picked !== null) return picked;
  note(context, `Choose “${option}”.`);

  const acted = (await settled(context)) ?? (await observeWithProbe(context));
  const after = await finalObservation(context, acted, (seen) =>
    (resultList(seen) ?? contentLines(seen)).join("\n"),
  );
  if (after === null) return notSettled(context, `its order after “${option}” was chosen`);
  const items = resultList(after) ?? contentLines(after);
  if (items.length < 2) {
    markFailure(context, "EMPTY_CATALOGUE", { stage: "comparison" });
    return {
      kind: "interaction_failed",
      reason: `Fewer than two items were listed after choosing “${option}”, so there is no order to judge.`,
    };
  }
  const keys = items.map((item) => (want.kind === "date" ? dateKey(item) : textKey(item)));
  const readable = keys.filter((key): key is number | string => key !== null);
  if (readable.length < 2) {
    markFailure(context, "AMBIGUOUS_CONTROL", { stage: "comparison" });
    return {
      kind: "interaction_failed",
      reason:
        want.kind === "date"
          ? `The items do not show a date, so whether “${option}” ordered them by date could not be judged.`
          : `The items show nothing to order by, so whether “${option}” ordered them could not be judged.`,
    };
  }
  const sorted = orderedBy(readable, want.direction);
  const sameOrder = beforeGroup.join("\n") === items.join("\n");
  const shownKeys = readable.slice(0, 4).map((key) => String(key)).join(", ");
  // Whether the list already read in the wanted order BEFORE the control was
  // used. A broken control that does nothing leaves an already-ordered list
  // exactly as a working one would, so an end state that is sorted says nothing
  // about the control when the start was sorted too. The order of the start is
  // read the same way as the end, on a list of the same length, so a filtered
  // or paginated change is not mistaken for an untouched list.
  const beforeKeys = beforeGroup
    .map((item) => (want.kind === "date" ? dateKey(item) : textKey(item)))
    .filter((key): key is number | string => key !== null);
  const beforeSorted = beforeKeys.length >= 2 && orderedBy(beforeKeys, want.direction);
  if (sorted && beforeSorted && beforeGroup.length === items.length) {
    markFailure(context, "TEST_DATA_UNAVAILABLE", { stage: "comparison" });
    return {
      kind: "blocked",
      reason:
        `The list already read in the wanted order before “${option}” was chosen ` +
        `(${beforeKeys.slice(0, 4).map((key) => String(key)).join(", ")}), so a sorted ` +
        `order afterwards does not show whether the control sorts the list or does ` +
        `nothing. No pass is recorded on evidence that does not test the control.`,
    };
  }
  return compare(
    context,
    `choosing “${option}” lists the items ${want.phrase}`,
    sorted
      ? `the items read ${shownKeys}, in the right order`
      : sameOrder
        ? `the order did not change, and reads ${shownKeys}`
        : `the items read ${shownKeys}, which is not ${want.phrase}`,
    sorted,
    after,
  );
}

/** What a sort requirement asks for: the option to choose and how to check it. */
function sortIntent(wording: string): {
  readonly option: string;
  readonly pattern: RegExp;
  readonly kind: "date" | "text";
  readonly direction: "asc" | "desc";
  readonly phrase: string;
} {
  const lower = wording.toLowerCase();
  if (/\b(newest|most recent|latest|recently (?:published|added|posted))\b/u.test(lower)) {
    return { option: "newest first", pattern: /new|recent|latest/iu, kind: "date", direction: "desc", phrase: "newest first" };
  }
  if (/\b(oldest|earliest)\b/u.test(lower)) {
    return { option: "oldest first", pattern: /old|earliest/iu, kind: "date", direction: "asc", phrase: "oldest first" };
  }
  if (/\bz to a\b|descending|reverse alphabetical/u.test(lower)) {
    return { option: "Z to A", pattern: /z to a|descending|reverse/iu, kind: "text", direction: "desc", phrase: "from Z to A" };
  }
  // Alphabetical by default: "sort by title", "A to Z".
  return { option: "A to Z", pattern: /a to z|alphabetical|title|name|ascending/iu, kind: "text", direction: "asc", phrase: "from A to Z" };
}

/** A date read from an item's text, as a sortable number, or null. */
function dateKey(item: string): number | null {
  const iso = /\b(\d{4})-(\d{2})-(\d{2})\b/u.exec(item);
  if (iso !== null) return Number(`${iso[1]}${iso[2]}${iso[3]}`);
  const parsed = Date.parse(item);
  return Number.isNaN(parsed) ? null : parsed;
}

/** The leading words of an item, lowercased, for an alphabetical order. */
function textKey(item: string): string | null {
  const first = item.split("\n").map((line) => line.trim()).find((line) => line !== "");
  if (first === undefined) return null;
  return first.toLowerCase();
}

/** True where the keys, in the order given, run the way the direction asks. */
function orderedBy(keys: readonly (number | string)[], direction: "asc" | "desc"): boolean {
  for (let index = 1; index < keys.length; index += 1) {
    const previous = keys[index - 1];
    const current = keys[index];
    if (previous === undefined || current === undefined) continue;
    const rising = current >= previous;
    if (direction === "asc" ? !rising : current > previous) return false;
  }
  return true;
}

async function runFilterContent(context: Context): Promise<AttemptResult> {
  const named = subjectFor(context);
  const pattern = named === null ? /./u : new RegExp(escapeForPattern(named), "iu");
  const facet = await findChoice(context, named ?? "filter", pattern);
  if ("refusal" in facet) return facet.refusal;

  // Every value the filter offers is checked, not one of them: a filter that
  // works for the first value and not the second is a filter that does not
  // work, and which value was tried would otherwise be luck. The number is
  // bounded so a long list of values cannot exhaust the run's budget.
  const values = facet.options.slice(0, FILTER_VALUES);
  const passed: string[] = [];
  for (const value of values) {
    const before = await observeWithProbe(context);
    const beforeGroup = resultList(before, named ?? undefined);
    const beforeItems = withoutControlText(beforeGroup ?? contentLines(before), before, null);
    const picked = await pickValue(context, facet.control, value);
    if (picked !== null) return picked;
    note(context, `Choose “${value}”.`);
    const judged = await judgeFilter(context, {
      control: facet.control,
      option: value,
      // The items say what they are by the value chosen, not by the name of
      // the thing being chosen: a role declares "Mumbai", never "city".
      subject: named !== null && mentions(value, named) ? named : value,
      beforeGroup,
      beforeItems,
      last: value === values[values.length - 1],
    });
    if (judged !== null) return judged;
    passed.push(value);
  }

  return compare(
    context,
    passed.length === 1
      ? `choosing “${passed[0] ?? ""}” leaves the items that belong to it and no others`
      : `every value the filter offers leaves the items that belong to it and no others`,
    passed.length === 1
      ? `every item left says it is “${passed[0] ?? ""}”`
      : `all ${String(passed.length)} values (${passed.map((value) => `“${value}”`).join(", ")}) left only the items that belong to them`,
    true,
  );
}

/** How many of a filter's values one case will try. */
const FILTER_VALUES = 4;

/**
 * Judges one value of a filter. Returns the verdict where the page answered
 * that value wrongly or could not be judged, and null where it answered it
 * correctly, so the caller can try the next value.
 */
async function judgeFilter(
  context: Context,
  chosen: {
    readonly control: Control;
    readonly option: string;
    readonly subject: string | null;
    readonly beforeGroup: readonly string[] | null;
    readonly beforeItems: readonly string[];
    readonly last: boolean;
  },
): Promise<AttemptResult | null> {
  const { option, subject, beforeGroup, beforeItems } = chosen;
  const acted = (await settled(context)) ?? (await observeWithProbe(context));
  // A filter that briefly shows the right subset while the page is still
  // drawing is not a filter that worked: the list is judged once it has
  // stopped moving.
  const after = await finalObservation(context, acted, (seen) =>
    withoutControlText(itemsAfter(beforeGroup, beforeItems, seen, subject ?? undefined), seen, option).join("\n"),
  );
  if (after === null) return notSettled(context, `its list after “${option}” was chosen`);
  const afterItems = withoutControlText(
    itemsAfter(beforeGroup, beforeItems, after, subject ?? undefined),
    after,
    option,
  );
  const control = after.controls.find((entry) => entry.name === chosen.control.name);
  const took = control === undefined || control.value === "" ? null : control.value;
  // The page has to have taken the choice at all before anything it shows can
  // be evidence about that choice.
  if (took !== null && took !== option && !mentions(option, took) && !mentions(took, option)) {
    return compare(
      context,
      `choosing “${option}” applies that filter`,
      `the control still reads “${took}” after the choice`,
      false,
      after,
    );
  }

  const removed = beforeItems.filter((line) => !afterItems.includes(line));
  const added = afterItems.filter((line) => !beforeItems.includes(line));

  if (afterItems.length === 0) {
    // A value that genuinely matches nothing is allowed an empty list, so long
    // as the page says so rather than leaving a reader staring at nothing.
    const nothingMatched = beforeItems.every((line) => subject === null || !mentions(line, subject));
    if (nothingMatched && NOTHING_FOUND.test(after.visibleText)) return null;
    return compare(
      context,
      `choosing “${option}” leaves the items that belong to it`,
      nothingMatched
        ? "nothing matched and the page did not say so"
        : "the list was left empty",
      false,
      after,
    );
  }

  // Without a category to check against there is nothing to verify membership
  // with, so the most that can be said is that the list changed.
  if (subject === null) {
    const moved = removed.length > 0 && added.length === 0;
    if (moved) return null;
    return compare(
      context,
      `choosing “${option}” changes which items the list holds`,
      removed.length === 0 && added.length === 0
        ? "the same items were listed before and after the choice"
        : "the list changed but not in a way that answers the filter",
      false,
      after,
    );
  }

  // A filter is judged on what the remaining items say they are. A list that
  // merely got shorter proves nothing: the wrong items may have gone.
  const declared = afterItems.filter((line) => mentions(line, subject));
  const strays = afterItems.filter((line) => !mentions(line, subject));
  const takenOut = removed.filter((line) => mentions(line, subject));

  if (declared.length === 0) {
    markFailure(context, "AMBIGUOUS_CONTROL", { stage: "comparison" });
    return {
      kind: "interaction_failed",
      reason:
        `The page does not say which category each item belongs to, so whether “${option}” ` +
        `left the right items could not be judged from what is shown.` +
        (removed.length > 0
          ? ` ${String(removed.length)} item${removed.length === 1 ? "" : "s"} did leave the list, but a shorter list is not evidence that the right ones went.`
          : ""),
    };
  }

  if (takenOut.length > 0) {
    return compare(
      context,
      `choosing “${option}” keeps the items that belong to it`,
      `${String(takenOut.length)} item${takenOut.length === 1 ? "" : "s"} that ${takenOut.length === 1 ? "belongs" : "belong"} to “${subject}” left the list`,
      false,
      after,
    );
  }

  if (strays.length > 0) {
    return compare(
      context,
      `choosing “${option}” leaves the items that belong to it and no others`,
      `${String(strays.length)} item${strays.length === 1 ? "" : "s"} that ${strays.length === 1 ? "does" : "do"} not belong stayed on the page after “${option}” was chosen`,
      false,
      after,
    );
  }
  return null;
}

async function runValidationMessage(context: Context): Promise<AttemptResult> {
  const before = await observeWithProbe(context);
  const fields = before.controls.filter(
    (control) => control.role === "textbox" || control.role === "searchbox",
  );
  if (fields.length === 0) {
    markFailure(context, "INPUT_NOT_FOUND");
    return { kind: "interaction_failed", reason: "The page offers no field to type into." };
  }

  // Which field, and which approved synthetic value, the requirement is about.
  const wording = `${context.text} ${context.requirement.expected}`.toLowerCase();
  const subject = subjectFor(context);
  const kind: { readonly query: string; readonly value: string; readonly about: RegExp } =
    /pincode|postcode|post code|zip/u.test(wording)
      ? { query: "pincode", value: SYNTHETIC_VALUES.shortPincode, about: /pin ?code|post ?code|zip/iu }
      : /e-?mail/u.test(wording)
        ? { query: "email", value: SYNTHETIC_VALUES.invalidEmail, about: /e-?mail|address/iu }
        : { query: subject ?? fields[0]?.name ?? "field", value: SYNTHETIC_VALUES.invalidEmail, about: /./u };

  const target = await context.rank(kind.query, fields, (field) => field.name);
  const intended = target[0]?.item;
  if (intended === undefined || (target[0]?.score ?? 0) < 0.25) {
    markFailure(context, "INPUT_NOT_FOUND");
    return {
      kind: "interaction_failed",
      reason: `No field on the page reads like the one “${kind.query}” names, so nothing was typed.`,
    };
  }

  const typed = await fillByMeaning(context, intended.name, kind.value);
  if (typed !== null) return typed;
  const submitted = await clickByMeaning(context, "button", "submit");
  if (submitted !== null && !optionalControlMissing(submitted)) return submitted;

  const after = (await settled(context)) ?? (await observeWithProbe(context));
  const fresh = (after.messages ?? []).filter((entry) => !(before.messages ?? []).includes(entry));
  const message = newMessage(before.visibleText, after.visibleText) ?? fresh[0] ?? null;
  const success = message !== null && SUCCESS_WORDS.test(message);
  const aboutField =
    message !== null &&
    (kind.about.test(message) ||
      mentions(message, intended.name) ||
      /\b(invalid|not valid|required|must|enter a|cannot|too short|too long|check)\b/iu.test(message));
  const refused = message !== null && !success && aboutField;

  return compare(
    context,
    `“${kind.value}” is refused by “${intended.name}” with a message that says so`,
    message === null
      ? "no message appeared and the entry was accepted"
      : success
        ? `the page answered “${message}”, which reports success rather than refusing the entry`
        : aboutField
          ? `“${message}” appeared`
          : `“${message}” appeared, which does not say anything about “${intended.name}”`,
    refused,
    after,
  );
}

/**
 * The state of a control, read from the page rather than assumed.
 *
 * A control that is not on the page has no state to read, and a page that
 * reports no disabled controls at all is not evidence that this one is enabled
 * unless the control itself was seen.
 */
async function runControlState(context: Context): Promise<AttemptResult> {
  const subject = subjectFor(context);
  if (subject === null) {
    markFailure(context, "TEST_DATA_UNAVAILABLE", { stage: "case_setup" });
    return { kind: "blocked", reason: "The requirement names no control whose state could be read." };
  }
  const observation = (await settled(context)) ?? (await observeWithProbe(context));
  const disabled = observation.disabledControls ?? [];
  const present = observation.roles.some((entry) => mentions(entry.name, subject));
  const isDisabled = disabled.some((name) => mentions(name, subject));
  if (!present && !isDisabled) {
    markFailure(context, "CONTROL_NOT_FOUND");
    return {
      kind: "interaction_failed",
      reason: `No control named anything like “${subject}” was on the page, so its state could not be read.`,
    };
  }
  if (observation.disabledControls === undefined) {
    // The adapter did not report control states at all, so "not disabled"
    // would be an assumption rather than an observation.
    markFailure(context, "UNKNOWN_EXECUTION_ERROR", { stage: "observation" });
    return {
      kind: "interaction_failed",
      reason:
        `Whether “${subject}” can be pressed was not reported by this browser, so its state was not read.`,
    };
  }

  const wording = `${context.text} ${context.requirement.expected}`;
  const wantsDisabled = /disabled|greyed|cannot be pressed|not clickable|stays? (?:disabled|unavailable)/iu.test(
    wording,
  );
  const matched = wantsDisabled ? isDisabled : !isDisabled;
  if (!matched) {
    return compare(
      context,
      `“${subject}” is ${wantsDisabled ? "not available to press" : "available to press"}`,
      isDisabled ? `“${subject}” is shown as unavailable` : `“${subject}” is available`,
      false,
      observation,
    );
  }

  // "Stays disabled UNTIL a topic is chosen" is two rules in one sentence, and
  // the second is the one a person cares about: the control has to become
  // usable once the condition is met. Where the condition names something the
  // page offers a choice of, it is met and the state read again.
  const until = /\b(?:until|unless|before)\b\s+(?:a|an|the)?\s*([A-Za-z][\w' -]{2,40}?)(?:\s+(?:is|are|has|have)\b|[,.]|$)/iu
    .exec(wording)?.[1]
    ?.trim();
  if (wantsDisabled && until !== undefined) {
    const facet = await findChoice(context, until, new RegExp(escapeForPattern(until), "iu"));
    if (!("refusal" in facet)) {
      const value = facet.options[0];
      if (value !== undefined) {
        const picked = await pickValue(context, facet.control, value);
        if (picked === null) {
          note(context, `Choose “${value}” so that ${until} is chosen.`);
          const met = (await settled(context)) ?? (await observeWithProbe(context));
          const stillDisabled = (met.disabledControls ?? []).some((name) => mentions(name, subject));
          return compare(
            context,
            `“${subject}” cannot be pressed until ${until} is chosen, and can be pressed afterwards`,
            stillDisabled
              ? `“${subject}” was still unavailable after “${value}” was chosen`
              : `“${subject}” was unavailable, and became available once “${value}” was chosen`,
            !stillDisabled,
            met,
          );
        }
      }
    }
    note(context, `The page offers no way to make ${until} true, so only the starting state was read.`);
  }

  return compare(
    context,
    `“${subject}” is ${wantsDisabled ? "not available to press" : "available to press"}`,
    isDisabled ? `“${subject}” is shown as unavailable` : `“${subject}” is available`,
    matched,
    observation,
  );
}


/** Which way of reading the page this pass should use. */
function extractionPreference(context: Context): "structure" | "text" | undefined {
  return context.strategy.kind === "alternative_extraction" ? "text" : undefined;
}

/** A document's words become a pattern, with nothing of theirs taken as syntax. */
function escapeForPattern(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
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
  navigate: runNavigate,
  locate_content: runLocateContent,
  search_content: runSearchContent,
  filter_content: runFilterContent,
  sort_content: runSortContent,
  verify_validation_message: runValidationMessage,
  verify_control_state: runControlState,
};

/** Rules about a cart or a layout, which have runners of their own. */
const OWN_RUNNERS: ReadonlySet<Intent> = new Set<Intent>(["coupon_cap", "coupon_drop", "delivery_charge", "cart_quantity", "duplicate_line", "responsive_layout"]);
/** Shop wordings whose runners know a catalogue, used where the rule is not read whole. */
const CATALOGUE_RUNNERS: ReadonlySet<Intent> = new Set<Intent>(["catalogue_search", "sort_results", "filter_category", "field_validation"]);

/** Whether an assertion says enough on its own to choose how it is tested. */
function isExact(assertion: Assertion): boolean {
  if (assertion.claims.length === 0 || assertion.unresolved.length + assertion.introduced.length > 0) return false;
  // A rule that names the thing each condition is about, and gives a figure
  // for at least one of them, is precise enough to check as it is written.
  return assertion.place !== null || assertion.action.kind !== "none" ||
    (assertion.claims.every((claim) => claim.kind === "attribute" && claim.entity !== null) && assertion.claims.some((claim) => claim.kind === "attribute" && claim.expected !== null)) ||
    // "The Storytime event is free": one named thing in a state the page prints.
    assertion.claims.every((claim) => claim.kind === "statement" && claim.entity !== null && stateOf(claim.text) !== null);
}

/** The capability a resolved assertion is an instance of. */
function intentOf(assertion: Assertion): Intent {
  const byClaim: Partial<Record<Claim["kind"], Intent>> = {
    order: "sort_content",
    state: "verify_control_state",
    refusal: "verify_validation_message",
    membership: assertion.action.kind === "search" ? "search_content" : "filter_content",
    arrival: "navigate",
  };
  const first = assertion.claims[0];
  return (first === undefined ? undefined : byClaim[first.kind]) ?? (assertion.action.kind === "none" && assertion.place === null ? "locate_content" : "navigate");
}

/**
 * Carries out the requirement. Where it was read into claims, those claims are
 * what is judged. Where it was not, only a capability that can be judged on what
 * the page did may still run: finding a topic word is not evidence for a rule
 * nobody could read.
 */
async function carryOut(context: Context, assertion: Assertion): Promise<AttemptResult> {
  const { intent } = context;
  if (OWN_RUNNERS.has(intent)) return RUNNERS[intent](context);
  if (CATALOGUE_RUNNERS.has(intent) && (assertion.claims.length === 0 || (assertion.unresolved.length > 0 && !assertion.claims.some((claim) => claim.kind === "refusal")))) return RUNNERS[intent](context);
  if (assertion.claims.length > 0) return runAssertion(handsFor(context), assertion);
  markFailure(context, "TEST_DATA_UNAVAILABLE", { stage: "case_setup" });
  return {
    kind: "blocked",
    reason:
      `ShipCheck could not work out exactly what “${context.requirement.text}” says must be true, ` +
      `so nothing on the page could prove it or disprove it. Say what should be shown, and where.`,
  };
}

function handsFor(context: Context): Hands {
  return {
    adapter: context.adapter,
    policy: context.policy,
    discovery: context.discovery,
    now: context.now ?? Date.now,
    observe: () => observeWithProbe(context),
    async settled() {
      const begun = (context.now ?? Date.now)();
      const read = (await settled(context)) ?? (await observeWithProbe(context));
      return finalObservation(context, read, (seen) => seen.visibleText, begun);
    },
    async act(step, run) {
      const spent = outOfActions(context);
      if (spent !== null) return spent;
      beginStep(context, step);
      return resultToFailure(context, await run());
    },
    note: (sentence) => note(context, sentence),
    avoid: new Set(context.avoid),
    patience: context.patience,
    deadEnd(name, why) {
      context.probe.deadEnds = [...new Set([...(context.probe.deadEnds ?? []), name])];
      note(context, `“${name}” led nowhere (${why}), so it was not followed again.`);
    },
    async waitForChange(limitMs) {
      // Only a page that could still be drawing is worth watching: an adapter
      // with no live page to settle has nothing that could arrive later.
      if (context.adapter.settle === undefined) return false;
      const now = context.now ?? Date.now;
      const begun = now();
      const was = (await observeWithProbe(context)).visibleText;
      const until = Math.min(begun + limitMs, context.gate.deadline - READINESS_FLOOR_MS);
      while (now() < until && !context.gate.cancelled()) {
        await new Promise((resolve) => setTimeout(resolve, READINESS_POLL_MS));
        if ((await observeWithProbe(context)).visibleText !== was) {
          note(context, `The page changed ${String(now() - begun)}ms after it was first read, so it was read again once it had.`);
          return true;
        }
      }
      note(context, `ShipCheck waited ${String(now() - begun)}ms for the page to show more, and it did not change.`);
      return false;
    },
    about: `${context.requirement.text} ${context.requirement.expected}`,
    actionsLeft: () => actionsLeft(context.probe),
    verdict: (expected, observed, matched, evidence) => compare(context, expected, observed, matched, evidence),
    stop(code, reason, final = false) {
      markFailure(context, code, { stage: "comparison" });
      return { kind: final ? "blocked" : "interaction_failed", reason };
    },
  };
}

export function deriveIntent(
  requirement: Requirement,
  testCase: TestCase,
  text = requirementText(requirement),
): Intent | null {
  return deriveIntentFrom(requirement, testCase, text).intent;
}

/** The same reading, with the confidence and the reason behind it. */
export function readIntent(
  requirement: Requirement,
  testCase: TestCase,
  text = requirementText(requirement),
): IntentDerivation {
  return deriveIntentFrom(requirement, testCase, text);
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
        `This case was approved against ${formatMoney({ amount: target.ruleAmountPaise, currency: target.currency })} in ` +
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

/**
 * Puts the approved cart together and reads the subtotal back from the page.
 * Returns the verified subtotal, or an unchecked result naming what was asked
 * for and what the shop actually showed. It never settles for a near miss.
 */
const CART_LINK = /\b(?:basket|bag|cart|trolley)\b/iu;
const NOT_CART = /\b(?:add|remove|empty|clear|delete|checkout|pay)\b/iu;

/**
 * The page where the cart's figures are shown. Many shops show the subtotal on
 * the cart's own page, not beside the products, so where this page shows none
 * the link or button that opens the cart is followed, once. It is found by
 * its own name ("Basket (2)", "Your bag", "View cart") and passes the safety
 * gate like any other press; nothing is chosen for standing nearby.
 */
async function cartObservation(context: Context): Promise<Observation> {
  const here = await observeWithProbe(context);
  if (labelledMoney(context, here.visibleText, LABELS.subtotal) !== null) return here;
  const opener = here.roles.find((entry) => (entry.role === "link" || entry.role === "button") && CART_LINK.test(entry.name) && !NOT_CART.test(entry.name) && entry.name.length <= 40);
  if (opener === undefined || outOfActions(context) !== null) return here;
  context.probe.actionsTaken = (context.probe.actionsTaken ?? 0) + 1;
  const went = await context.adapter.click({ role: opener.role, name: opener.name, nth: 0 });
  if (!went.ok) return here;
  const there = (await settled(context)) ?? (await observeWithProbe(context));
  if (checkOrigin(context.policy, there.origin) !== null) return here;
  note(context, `The subtotal is not shown beside the products, so the cart was opened with “${opener.name}”.`);
  return there;
}

async function buildCartTo(context: Context, target: CaseTarget): Promise<{ subtotal: Paise } | AttemptResult> {
  const { observation: start, reading } = await observeCatalogue(context, extractionPreference(context));
  // The approved figure, in the currency the document wrote it in. The page's
  // own evidence has just settled an ambiguous mark, if there was one.
  const doubt = currencyDoubt(context, reading);
  if (doubt !== null) {
    markFailure(context, "AMBIGUOUS_CONTROL", { stage: "case_setup" });
    return { kind: "interaction_failed", reason: doubt };
  }
  const wanted: Money = { amount: target.amountPaise, currency: context.money.currency };
  // Whether this cart can be built at all is settled before anything is
  // pressed, against the products the page is really offering. A page that had
  // not finished arriving cannot support a proof that a figure is out of reach.
  const completeness = assessCompleteness(start, reading, { settled: !stillArriving(start) });
  context.probe.catalogueCompleteness = completeness.state;
  // A product the page plainly gives no add control of its own, a sold-out
  // card say, is not on sale, so no cart is planned around it.
  const shut = await unaddableNames(context, start);
  const feasibility = assessCartTarget(reading.products.filter((product) => !shut.has(product.name)), wanted, DEFAULT_FEASIBILITY_LIMITS, {
    state: completeness.state,
    complete: completeness.state === "complete",
    ...(completeness.reason === "" ? {} : { reason: completeness.reason }),
  });
  context.probe.feasibility = feasibility.status;
  if (feasibility.status !== "feasible") {
    // Four different situations, never reported as one: nothing could be read
    // from the page, the figure cannot be composed from what is on sale, or
    // the bounded search stopped before it had looked everywhere. Only the
    // second is a statement about the shop.
    markFailure(
      context,
      feasibility.status === "insufficient_information" && reading.products.length === 0
        ? "EMPTY_CATALOGUE"
        : feasibility.status === "infeasible"
          ? "CART_TARGET_UNREACHABLE"
          : "UNKNOWN_EXECUTION_ERROR",
    );
    return {
      kind: feasibility.status === "infeasible" ? "blocked" : "interaction_failed",
      reason:
        `This case asks for a subtotal of exactly ${formatMoney(wanted)} before discounts. ` +
        feasibility.explanation,
    };
  }

  // Each line of the approved cart in turn: add the product, then set its
  // quantity where more than one is needed.
  for (const line of feasibility.lines) {
    const catalogue = await observeWithProbe(context);
    const added = await addProduct(
      context,
      catalogue,
      (price) => price === line.unitPrice.amount,
      line.name,
    );
    if (added !== null) return added;

    if (line.quantity > 1) {
      const withLine = await observeWithProbe(context);
      const spin = withLine.controls.find((control) => control.role === "spinbutton");
      if (spin === undefined) {
        // No quantity control, so the product is added again, once for each
        // copy still wanted — which is what a shopper would do. The subtotal
        // has to rise by the product's own price each time, or the cart is not
        // counting the copies and the figure the rule needs was never reached.
        let before = labelledMoney(context, withLine.visibleText, LABELS.subtotal);
        for (let copy = 1; copy < line.quantity; copy += 1) {
          const list = await observeWithProbe(context);
          const more = await addProduct(context, list, (price) => price === line.unitPrice.amount, line.name);
          if (more !== null) return more;
          const now = await observeWithProbe(context);
          const after_ = labelledMoney(context, now.visibleText, LABELS.subtotal);
          // A cart kept on its own page shows no subtotal beside the products:
          // the copies are then counted once, at the end, where the subtotal
          // read from the cart must equal the figure the case asks for.
          if (before === null && after_ === null) continue;
          if (before === null || after_ === null || after_ !== before + line.unitPrice.amount) {
            return {
              kind: "interaction_failed",
              reason:
                `Reaching ${formatMoney(wanted)} needs ${String(line.quantity)} of “${line.name}”, and the cart ` +
                `offers no quantity to set. Adding it again left the subtotal at ` +
                `${after_ === null ? "no figure" : shown(context, after_)}, so the copies were not counted.`,
            };
          }
          before = after_;
        }
        note(context, `Add “${line.name}” ${String(line.quantity)} times, the cart having no quantity control.`);
        continue;
      }
      const raised = await context.adapter.fill(
        { role: spin.role, name: spin.name, nth: 0 },
        String(line.quantity),
      );
      const failure = resultToFailure(context, raised);
      if (failure !== null) return failure;
      note(context, `Set the quantity of “${line.name}” to ${String(line.quantity)}.`);
    }
  }

  const after = await cartObservation(context);
  const subtotal = labelledMoney(context, after.visibleText, LABELS.subtotal);
  if (subtotal === null) {
    return { kind: "interaction_failed", reason: "The cart showed no subtotal, so the setup could not be verified." };
  }
  note(context, `Read the subtotal before any discount: ${shown(context, subtotal)}.`);
  if (subtotal !== target.amountPaise) {
    return {
      kind: "interaction_failed",
      reason:
        `This case asks for a subtotal of exactly ${shown(context, target.amountPaise)}, ` +
        `and the cart settled at ${shown(context, subtotal)}. The rule was not judged on a cart it was not written for.`,
    };
  }
  return { subtotal };
}

/* ----------------------------------------------------------------------- */
/* Intents                                                                  */
/* ----------------------------------------------------------------------- */

async function runCouponCap(context: Context): Promise<AttemptResult> {
  const rule = couponRule(context.text, context.money.currency);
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
  } else if (rule.cap !== Number.MAX_SAFE_INTEGER) {
    // A rule with a ceiling states two things: the percentage below it and
    // the ceiling above it. Both are checked, each on a cart built for it.
    return runCappedCouponBothSides(context, rule);
  } else {
    const start = await observeWithProbe(context);
    const added = await addProduct(context, start, (price) => meetsThreshold(price, rule.threshold, rule.operator));
    if (added !== null) return added;
    const afterAdd = await cartObservation(context);
    const read = labelledMoney(context, afterAdd.visibleText, LABELS.subtotal);
    if (read === null) {
      return { kind: "interaction_failed", reason: "No subtotal was visible after adding a product." };
    }
    subtotal = read;
  }

  const applied = await applyCoupon(context, rule.code);
  if (applied !== null) return applied;

  const after = await observeWithProbe(context);
  const observed = labelledMoney(context, after.visibleText, LABELS.discount);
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
    `${shown(context, expected)} off a subtotal of ${shown(context, subtotal)}`,
    `${shown(context, Math.abs(observed))} off`,
    Math.abs(observed) === expected,
  );
}

/**
 * A capped percentage, checked on both sides of the point where the cap
 * starts to bind. A cart below that point shows whether the percentage is
 * right; a cart well past it shows whether the ceiling holds. A
 * pass needs both; either one wrong is the defect, named; a cart that cannot
 * be raised past the point leaves the ceiling unchecked rather than assumed.
 */
async function runCappedCouponBothSides(context: Context, rule: CouponRule): Promise<AttemptResult> {
  // The smallest subtotal at which the percentage would exceed the cap.
  const bindsAt = Math.floor((rule.cap * 100) / rule.percent) + 1;
  const qualifies = (amount: number): boolean => meetsThreshold(amount, rule.threshold, rule.operator);

  const start = await observeWithProbe(context);
  settleFrom(context, start);
  // Only products that can actually be added: a sold-out card is no cart.
  const shut = await unaddableNames(context, start);
  const items = catalogueItems(start, extractionPreference(context), context.money.currency).filter((item) => item.price > 0 && !shut.has(item.name));
  const below = items.find((item) => qualifies(item.price) && item.price < bindsAt);
  if (items.length === 0) {
    // No product at all is a page without the catalogue, not a catalogue
    // without a fitting product: another page of the site may hold it.
    markFailure(context, "EMPTY_CATALOGUE", { stage: "case_setup" });
    return { kind: "interaction_failed", reason: `No products could be read from this page, so no cart could be built to check ${rule.code}.` };
  }
  if (below === undefined) {
    markFailure(context, "TEST_DATA_UNAVAILABLE", { stage: "case_setup" });
    return {
      kind: "blocked",
      reason: `No listed product qualifies for ${rule.code} while staying below ${shown(context, bindsAt)}, where its cap would start to apply, so the percentage could not be checked on its own.`,
    };
  }
  const first = await addProduct(context, start, (price) => price === below.price, below.name);
  if (first !== null) return first;
  const applied = await applyCoupon(context, rule.code);
  if (applied !== null) return applied;

  const low = await observeWithProbe(context);
  const lowSubtotal = labelledMoney(context, low.visibleText, LABELS.subtotal);
  const lowDiscount = labelledMoney(context, low.visibleText, LABELS.discount);
  if (lowSubtotal === null || lowDiscount === null) {
    return { kind: "interaction_failed", reason: `No subtotal and discount could be read after applying ${rule.code}.` };
  }
  const lowExpected = cappedPercentDiscount(lowSubtotal, rule);
  note(context, `Below the cap: ${shown(context, Math.abs(lowDiscount))} off ${shown(context, lowSubtotal)}, where the rule gives ${shown(context, lowExpected)}.`);
  if (Math.abs(lowDiscount) !== lowExpected) {
    return compare(
      context,
      `${shown(context, lowExpected)} off a subtotal of ${shown(context, lowSubtotal)} (below the cap)`,
      `${shown(context, Math.abs(lowDiscount))} off`,
      false,
    );
  }

  // The ceiling is checked in a cart of its own, opened afresh the way every
  // attempt is, holding the dearest product that passes the point on its own:
  // the further a cart is past the point, the wider the gap between a capped
  // discount and an uncapped one, so the check cannot be mistaken. Where no
  // single product gets there, enough of the dearest one does, by its own
  // quantity, within the bound any cart line is given.
  const dearest = [...items].filter((item) => qualifies(item.price)).sort((a, b) => b.price - a.price)[0];
  const quantity = dearest === undefined ? Infinity : Math.max(1, Math.ceil(bindsAt / dearest.price));
  if (dearest === undefined || quantity > MAX_LINE_QUANTITY) {
    markFailure(context, "CART_TARGET_UNREACHABLE", { stage: "case_setup" });
    return {
      kind: "blocked",
      reason: `${rule.code} took the right ${String(rule.percent)}% below its cap, but no cart within reach passes ${shown(context, bindsAt)}, so the cap itself was not checked.`,
    };
  }
  await context.adapter.forget?.(context.origin);
  await context.adapter.open(context.origin, context.testCase.viewport);
  let fresh = await observeWithProbe(context);
  const through = context.cameThrough.value;
  if (through !== null && outOfActions(context) === null) {
    // The products were reached through another page; the fresh cart is filled the same way.
    context.probe.actionsTaken = (context.probe.actionsTaken ?? 0) + 1;
    const went = await context.adapter.click({ role: through.role, name: through.name, nth: 0 });
    if (went.ok) {
      const there = (await settled(context)) ?? (await observeWithProbe(context));
      if (checkOrigin(context.policy, there.origin) === null) fresh = there;
    }
  }
  const kept = labelledMoney(context, fresh.visibleText, LABELS.subtotal);
  if (kept !== null && kept > 0) {
    return {
      kind: "interaction_failed",
      reason: `${rule.code} took the right ${String(rule.percent)}% below its cap, but the cart kept ${shown(context, kept)} after the page was opened again, so the cap could not be checked in a cart of its own.`,
    };
  }
  const raised = await addProduct(context, fresh, (price) => price === dearest.price, dearest.name);
  if (raised !== null) return raised;
  if (quantity > 1) {
    const set = await setLineQuantity(context, dearest.name, quantity);
    if (set !== null) return set;
  }
  const reapplied = await applyCoupon(context, rule.code);
  if (reapplied !== null) return reapplied;

  const high = await observeWithProbe(context);
  const highSubtotal = labelledMoney(context, high.visibleText, LABELS.subtotal);
  const highDiscount = labelledMoney(context, high.visibleText, LABELS.discount);
  if (highSubtotal === null || highDiscount === null) {
    return { kind: "interaction_failed", reason: "No subtotal and discount could be read once the cart passed the cap." };
  }
  if (highSubtotal < bindsAt) {
    return {
      kind: "interaction_failed",
      reason: `The cart settled at ${shown(context, highSubtotal)}, short of ${shown(context, bindsAt)}, so the cap was not reached.`,
    };
  }
  const highExpected = cappedPercentDiscount(highSubtotal, rule);
  return compare(
    context,
    `${shown(context, lowExpected)} off ${shown(context, lowSubtotal)}, and no more than ${shown(context, rule.cap)} off ${shown(context, highSubtotal)}`,
    `${shown(context, Math.abs(lowDiscount))} off ${shown(context, lowSubtotal)}, and ${shown(context, Math.abs(highDiscount))} off ${shown(context, highSubtotal)}`,
    Math.abs(highDiscount) === highExpected,
  );
}

/** The most of one product a case will put in a cart to reach a figure. */
const MAX_LINE_QUANTITY = 10;

/**
 * Sets one cart line's quantity: the quantity control named after that
 * product where the cart names them, the only one where there is only one.
 * A cart with several lines and no way to tell whose quantity is whose is not
 * guessed at.
 */
async function setLineQuantity(context: Context, name: string, quantity: number): Promise<AttemptResult | null> {
  const spent = outOfActions(context);
  if (spent !== null) return spent;
  beginStep(context, "set_quantity");
  const cart = await observeWithProbe(context);
  const spins = distinct(cart.controls.filter((control) => control.role === "spinbutton"));
  const family = controlFamilies(spins, catalogueItems(cart, undefined, context.money.currency).map((item) => item.name))[0];
  const own = family?.members.get(name) ?? (spins.length === 1 ? spins[0]?.name : undefined);
  if (own === undefined) {
    markFailure(context, "CONTROL_NOT_FOUND");
    return { kind: "interaction_failed", reason: `The cart offers no quantity that can be told to belong to “${name}”.` };
  }
  const failure = resultToFailure(context, await context.adapter.fill({ role: "spinbutton", name: own, exact: true, nth: 0 }, String(quantity)));
  if (failure === null) note(context, `Set the quantity of “${name}” to ${String(quantity)}.`);
  return failure;
}

async function runCouponDrop(context: Context): Promise<AttemptResult> {
  const rule = couponRule(context.text, context.money.currency) ?? couponRule(context.documentText, context.money.currency);
  if (rule === null) {
    markFailure(context, "TEST_DATA_UNAVAILABLE", { stage: "case_setup" });
    return { kind: "blocked", reason: "The document does not state the coupon this rule depends on." };
  }
  const start = await observeWithProbe(context);
  // A cart that can stop qualifying: one cheap line, raised until it qualifies
  // and then lowered again, which is the case the document describes.
  const cheap = catalogueItems(start, extractionPreference(context), context.money.currency)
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

  const qualifying = labelledMoney(context, (await observeWithProbe(context)).visibleText, LABELS.subtotal) ?? 0;
  if (!meetsThreshold(qualifying, rule.threshold, rule.operator)) {
    return {
      kind: "interaction_failed",
      reason: `The cart could not be brought to ${shown(context, rule.threshold)}, so the coupon has nothing to qualify for.`,
    };
  }

  const applied = await applyCoupon(context, rule.code);
  if (applied !== null) return applied;
  const taken = labelledMoney(context, (await observeWithProbe(context)).visibleText, LABELS.discount);
  if (taken === null || taken === 0) {
    return {
      kind: "interaction_failed",
      reason: `${rule.code} took nothing off, so there is no discount to watch for.`,
    };
  }

  const reduced = await reduceCartBelow(context, rule.threshold, rule.operator);
  if (reduced !== null) return reduced;

  const after = await observeWithProbe(context);
  const subtotal = labelledMoney(context, after.visibleText, LABELS.subtotal) ?? 0;
  const discount = labelledMoney(context, after.visibleText, LABELS.discount);
  const observed = discount === null ? 0 : Math.abs(discount);
  const says = /coupon/i.test(after.visibleText) && /remov|no longer/i.test(after.visibleText);
  return compare(
    context,
    `no discount once the subtotal of ${shown(context, subtotal)} no longer meets ${shown(context, rule.threshold)}, and a note that the coupon was removed`,
    observed === 0
      ? says
        ? "no discount, and the cart says so"
        : "no discount, but the cart never says the coupon was removed"
      : `${shown(context, observed)} still taken off`,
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
    const subtotal = labelledMoney(context, observation.visibleText, LABELS.subtotal);
    if (subtotal === null) return { kind: "interaction_failed", reason: "The cart shows no subtotal." };
    if (!meetsThreshold(subtotal, threshold, operator)) return null;

    const spin = observation.controls.find(
      (control) => control.role === "spinbutton" && Number(control.value) > 1,
    );
    // Which line gives way does not matter to the rule, so the first will do.
    const result =
      spin === undefined
        ? await context.adapter.click({ role: "button", name: removeLabel(observation), nth: 0, basket: true })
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
  const fee = statedFee(context.text, threshold?.amount, context.money.currency);
  if (threshold === undefined) {
    markFailure(context, "TEST_DATA_UNAVAILABLE", { stage: "case_setup" });
    return { kind: "blocked", reason: "The document does not state a delivery threshold." };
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
    const read = labelledMoney(context, (await cartObservation(context)).visibleText, LABELS.subtotal);
    if (read === null) return { kind: "interaction_failed", reason: "No subtotal was visible." };
    // A delivery charge is a fact about a cart with something in it.
    if (read === 0) return { kind: "interaction_failed", reason: "The cart was still empty after the product was added, so no delivery charge could be judged." };
    subtotal = read;
  }

  const after = await observeWithProbe(context);
  const charged = labelledMoney(context, after.visibleText, LABELS.delivery);
  const free = /free/i.test(lineWith(after.visibleText, LABELS.delivery) ?? "");
  const qualifies = meetsThreshold(subtotal, threshold.amount, threshold.operator);
  // A cart that prints no delivery line says nothing about delivery either way.
  if (charged === null && !free) return { kind: "interaction_failed", reason: "No delivery line was visible in the cart, so what delivery costs was never read." };
  const observed = free ? 0 : (charged ?? 0);
  if (!qualifies && fee === null) {
    // "Delivery is free on baskets of $40 or more" says only that a smaller
    // basket is not free. Any charge holds; how much is not the rule's to say.
    return compare(
      context,
      `a delivery charge on a subtotal of ${shown(context, subtotal)} (${threshold.phrase})`,
      observed === 0 ? "free delivery" : `${shown(context, observed)} delivery`,
      observed > 0,
    );
  }
  const expected = qualifies ? 0 : (fee ?? 0);
  return compare(
    context,
    `${expected === 0 ? "free delivery" : `${shown(context, expected)} delivery`} on a subtotal of ${shown(context, subtotal)} (${threshold.phrase})`,
    observed === 0 ? "free delivery" : `${shown(context, observed)} delivery`,
    observed === expected,
  );
}

async function runSearch(context: Context): Promise<AttemptResult> {
  const start = await observeWithProbe(context);
  // "Catalogue" is not only a shop's word for it. A page that offers no priced
  // products at all is not a catalogue in the commerce sense, so a search
  // requirement there is a search of content, and is run as one. Nothing about
  // the shop path changes: a shop still has products to find.
  if (readCatalogue(start, context.money.currency).products.length === 0 && hasSearchControl(start)) {
    note(context, "The page offers no products, so the search was run against its content instead.");
    return runSearchContent(context);
  }
  const term = searchTerm(context.text);
  if (term === null) {
    markFailure(context, "TEST_DATA_UNAVAILABLE", { stage: "case_setup" });
    return { kind: "blocked", reason: "The document names no term to search for." };
  }
  const expectedName = productContaining(start, term, context.money.currency);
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
  const prices = catalogueItems(after, undefined, context.money.currency)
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
      ? `the prices read ${prices.slice(0, 4).map((price) => shown(context, price)).join(", ")}, in ascending order`
      : `the prices read ${prices.slice(0, 4).map((price) => shown(context, price)).join(", ")}`,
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
  const subtotalBefore = labelledMoney(context, withLine.visibleText, LABELS.subtotal);
  const spin = withLine.controls.find((control) => control.role === "spinbutton");
  if (spin === undefined || subtotalBefore === null) {
    return { kind: "interaction_failed", reason: "The cart offered no quantity control to change." };
  }
  const result = await context.adapter.fill({ role: spin.role, name: spin.name }, "0");
  if (!result.ok) return { kind: "interaction_failed", reason: result.detail };

  const after = await observeWithProbe(context);
  const subtotalAfter = labelledMoney(context, after.visibleText, LABELS.subtotal);
  const held = subtotalAfter !== null && subtotalAfter >= subtotalBefore;
  return compare(
    context,
    "a quantity below 1 is not accepted, so the line total does not drop below one unit",
    held
      ? `the subtotal stayed at ${shown(context, subtotalAfter)}`
      : `the subtotal fell to ${shown(context, subtotalAfter ?? 0)}`,
    held,
  );
}

async function runDuplicateLine(context: Context): Promise<AttemptResult> {
  const start = await observeWithProbe(context);
  settleFrom(context, start);
  const name = firstProductName(start, context.money.currency);
  if (name === null) {
    markFailure(context, "PRODUCT_NOT_FOUND");
    return { kind: "interaction_failed", reason: "No product name could be read." };
  }
  const baseline = countOccurrences(start.visibleText, name);

  for (let i = 0; i < 2; i += 1) {
    const added = await addProduct(context, start, () => true, name);
    if (added !== null) return added;
  }

  // Lines are counted where the cart is shown. A page that shows no cart
  // beside the products has only a message saying the product was added,
  // and a message is not a cart line, so the cart's own page is opened.
  const here = await observeWithProbe(context);
  const inline = labelledMoney(context, here.visibleText, LABELS.subtotal) !== null;
  const after = inline ? here : await cartObservation(context);
  const opened = !inline && after.origin !== here.origin;
  if (!inline && !opened) {
    markFailure(context, "CONTROL_NOT_FOUND");
    return { kind: "interaction_failed", reason: "No cart could be seen after the product was added twice, so its lines were not counted." };
  }
  const lines = opened ? countOccurrences(after.visibleText, name) : countOccurrences(after.visibleText, name) - baseline;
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

/**
 * A responsive requirement that names a specific transformation — a navigation
 * that collapses behind a menu button, dishes that stack into a single column,
 * columns that reflow — asks for more than the absence of sideways overflow.
 * Measuring overflow cannot establish that the stated transformation happened,
 * so a layout with no overflow is not evidence that it did. The overflow
 * measurement still settles a general "fits the screen / no sideways scroll"
 * claim, and sideways overflow still fails any responsive claim outright.
 */
const SPECIFIC_RESPONSIVE =
  /\b(?:collapse[sd]?|hidden behind|behind a (?:menu|hamburger|button)|hamburger|menu button|toggle[sd]?|stack(?:s|ed|ing)?|single column|one column|two columns?|multi-?column|reflow[sd]?|wrap(?:s|ped)? (?:into|onto)|turns? into|becomes? a (?:list|column|menu)|side by side)\b/iu;

async function runResponsive(context: Context): Promise<AttemptResult> {
  const { horizontalOverflowPx } = await context.adapter.measureOverflow();
  const observation = await observeWithProbe(context);
  // Sideways overflow fails any responsive claim, whatever the stated detail.
  if (horizontalOverflowPx > 0) {
    return compare(
      context,
      `nothing overflows the ${observation.viewport} viewport sideways`,
      `${String(horizontalOverflowPx)} px of sideways overflow was measured`,
      false,
    );
  }
  // No overflow, but the claim is about a specific transformation ShipCheck did
  // not observe. Missing evidence must not pass as satisfied: return unchecked.
  if (SPECIFIC_RESPONSIVE.test(context.text)) {
    markFailure(context, "TEST_DATA_UNAVAILABLE", { stage: "comparison" });
    return {
      kind: "blocked",
      reason:
        `This requirement names a specific responsive behaviour, and the only ` +
        `thing ShipCheck measured at the ${observation.viewport} viewport is that ` +
        `the layout does not overflow sideways. No sideways overflow does not ` +
        `establish that the stated layout change happened, so no pass or defect ` +
        `is recorded on evidence that does not test the claim.`,
    };
  }
  // A general "fits the screen" claim: no sideways overflow satisfies it.
  return compare(
    context,
    `nothing overflows the ${observation.viewport} viewport sideways`,
    "no sideways overflow was measured",
    true,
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
  /**
   * The reading the verdict rests on, where there is one. A page that still
   * reports itself busy supports no verdict at all — not a defect, because
   * "nothing happened" would be a finding about the clock, and not a pass
   * either, because what it is about to show is not known yet. One bounded
   * readiness check is spent on it; a verdict survives only where the page
   * then settled with the same thing on it, never on a result worked out
   * before the wait.
   */
  evidenceOf?: Observation,
): Promise<AttemptResult> {
  if (evidenceOf !== undefined && stillArriving(evidenceOf)) {
    const settledNow = await finalObservation(context, evidenceOf, (seen) => seen.visibleText);
    if (settledNow === null || settledNow.visibleText !== evidenceOf.visibleText) {
      markFailure(context, "PAGE_LOAD_TIMEOUT", { stage: "observation" });
      return {
        kind: "interaction_failed",
        reason:
          `The page was still reporting itself busy when this was read, and ` +
          `${settledNow === null ? "it had not settled before the time for this case ran out" : "what it showed then is not what it settled on"}, ` +
          `so “${observed}” is not evidence about ${expected} either way.`,
      };
    }
  }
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

/** How a catalogue offers its add control: one copy per product, or one named after each. */
type AddChoice =
  | {
      readonly kind: "refused";
      readonly ranked: readonly Ranked<{ readonly role: string; readonly name: string; readonly family?: ControlFamily }>[];
      readonly refusal: { readonly reason: "ambiguous" | "none"; readonly detail: string };
    }
  | {
      readonly kind: "chosen";
      readonly items: readonly CatalogueItem[];
      readonly chosen: Extract<ReturnType<typeof chooseTarget>, { target: unknown }>;
      readonly family: ControlFamily | undefined;
    };

async function addChoice(context: Context, catalogue: Observation): Promise<AddChoice> {
  const items = catalogueItems(catalogue, undefined, context.money.currency);
  const buttons = distinct(catalogue.roles.filter((entry) => entry.role === "button"));
  // Copies of one action named after their own products are ranked once, as
  // the action; which copy is pressed then follows from the product wanted.
  const families = controlFamilies(buttons, items.map((entry) => entry.name));
  const ranked = await context.rank(
    SYNONYMS["add_to_cart"]?.[0] ?? "add to cart",
    familyCandidates(buttons, families),
    (entry) => entry.name,
  );
  const chosen = chooseTarget(ranked, 0.3);
  if ("refused" in chosen) return { kind: "refused", ranked, refusal: chosen };
  const family = ranked.find((entry) => entry.item.name === chosen.target.name && entry.item.role === chosen.target.role)?.item.family;
  return { kind: "chosen", items, chosen, family };
}

/**
 * The listed products the page plainly gives no add control of their own — a
 * sold-out card, say — so a case never builds its plan around a product it
 * cannot add. Where the page does not say which control is whose, nothing is
 * ruled out, and adding says so when it comes to it.
 */
async function unaddableNames(context: Context, catalogue: Observation): Promise<ReadonlySet<string>> {
  const choice = await addChoice(context, catalogue);
  if (choice.kind === "refused") return new Set();
  const family = choice.family;
  if (family !== undefined) return new Set(choice.items.filter((item) => !family.members.has(item.name)).map((item) => item.name));
  // One copy for every product: each card offers it, whatever the page's
  // labels say, which is how adding itself reads such a page.
  const copies = catalogue.roles.filter((entry) => entry.name === choice.chosen.target.name).length;
  const positions = controlPositions(catalogue, choice.chosen.target.name);
  if (positions.size === 0 || copies >= choice.items.length) return new Set();
  return new Set(choice.items.filter((item) => !positions.has(item.name)).map((item) => item.name));
}

/** Adds a product, choosing by price where the rule needs a particular one. */
async function addProduct(
  context: Context,
  catalogue: Observation,
  wanted: (price: Paise) => boolean,
  named?: string,
): Promise<AttemptResult | null> {
  const spent = outOfActions(context);
  if (spent !== null) return spent;
  beginStep(context, "add_to_cart");
  settleFrom(context, catalogue);
  const choice = await addChoice(context, catalogue);
  if (choice.kind === "refused") return refusedTarget(context, choice.ranked, choice.refusal, "CONTROL_NOT_FOUND");
  const { items, chosen, family } = choice;
  if (family !== undefined) {
    const item =
      named === undefined
        ? items.find((entry) => wanted(entry.price) && family.members.has(entry.name))
        : items.find((entry) => entry.name === named);
    const control = item === undefined ? undefined : family.members.get(item.name);
    if (item === undefined || control === undefined) {
      markFailure(context, "PRODUCT_NOT_FOUND");
      return {
        kind: "interaction_failed",
        reason:
          named === undefined
            ? `No listed product that this case needs offers “${family.label}”.`
            : `“${named}” offers no “${family.label}” of its own.`,
      };
    }
    const result = await context.adapter.click({ role: family.role, name: control, exact: true, nth: 0, basket: true });
    const failure = resultToFailure(context, result);
    if (failure === null) note(context, `Add one “${item.name}” at ${shown(context, item.price)} to the cart.`);
    return failure;
  }

  // Each card's own price, so the product chosen is the one the rule needs.
  // Which copy of the control belongs to which product comes from the order of
  // the page itself, so a sold-out card cannot shift every position after it.
  const positions = controlPositions(catalogue, chosen.target.name);
  const item =
    named === undefined
      ? items.find((entry) => wanted(entry.price) && (positions.size === 0 || positions.has(entry.name)))
      : items.find((entry) => entry.name === named);
  // Where the page does not name each card next to its own control — a product
  // whose name is a heading rather than a label, say — the card's place in the
  // catalogue is used instead, but only where every product really does offer
  // this control. Guessing the first copy would add the wrong product.
  const copies = catalogue.roles.filter((entry) => entry.name === chosen.target.name).length;
  const byOrder = item === undefined || copies !== items.length ? undefined : items.indexOf(item);
  const nth = (item === undefined ? undefined : positions.get(item.name)) ?? byOrder ?? 0;
  if (item !== undefined && positions.size > 0 && !positions.has(item.name) && byOrder === undefined) {
    return {
      kind: "interaction_failed",
      reason:
        `The page offers ${String(copies)} “${chosen.target.name}” controls for ` +
        `${String(items.length)} products, so which one belongs to “${item.name}” could not be told.`,
    };
  }

  // A control is pressed to add a product only on evidence that it adds one
  // (its own name says so) and only for a product that was identified. Being
  // the best of a poor set of matches is not evidence: on a page with no
  // products, "Accept cookies" can rank first against "add to cart".
  if (item === undefined) {
    markFailure(context, items.length === 0 ? "EMPTY_CATALOGUE" : "PRODUCT_NOT_FOUND");
    return { kind: "interaction_failed", reason: items.length === 0 ? "No products could be read from this page, so nothing was added." : "No listed product that this case needs could be matched to its own add control, so nothing was pressed." };
  }
  if (!ADDS.test(chosen.target.name ?? "")) {
    markFailure(context, "CONTROL_NOT_FOUND");
    return { kind: "interaction_failed", reason: `“${chosen.target.name ?? ""}” does not say it adds anything to a cart, so it was not pressed.` };
  }
  const result = await context.adapter.click({ ...chosen.target, nth, basket: true });
  const failure = resultToFailure(context, result);
  if (failure === null) note(context, `Add one “${item.name}” at ${shown(context, item.price)} to the cart.`);
  return failure;
}

/** Words a control uses when it puts a product in a cart. */
const ADDS = /\b(?:add|adds|basket|bag|cart|trolley|order|reserve|pick)\b|\+/iu;

async function applyCoupon(context: Context, code: string): Promise<AttemptResult | null> {
  const used: { field?: SemanticTarget } = {};
  // A code is entered in the cart: where the products page shows no cart, the cart is opened first.
  await cartObservation(context);
  const typed = await fillByMeaning(context, "coupon code", code, used);
  if (typed !== null) return typed;
  return sendCode(context, code, used.field);
}

/**
 * Presses the button that sends the code just typed. Which button that is comes
 * from what the page says each button is for (see `code-control.ts`), never
 * from where it stands; where the page does not say, nothing is pressed.
 */
async function sendCode(context: Context, code: string, used: SemanticTarget | undefined): Promise<AttemptResult | null> {
  const spent = outOfActions(context);
  if (spent !== null) return spent;
  const observation = await observeWithProbe(context);
  const field = observation.controls.find((control) => control.name === used?.name && control.role === used.role);
  if (field === undefined) {
    markFailure(context, "INPUT_NOT_FOUND");
    return { kind: "interaction_failed", reason: "The field that was filled in could not be found again." };
  }
  const choice = codeButton(observation, field, code, context.policy);
  if (choice.kind === "unsafe") {
    markFailure(context, "NAVIGATION_BLOCKED");
    context.probe.ownership = "unsafe_context";
    return { kind: "blocked", reason: choice.reason };
  }
  if (choice.kind === "none") {
    markFailure(context, "CONTROL_NOT_FOUND");
    return { kind: "interaction_failed", reason: choice.reason };
  }
  beginStep(context, `press ${choice.name}`);
  const failure = resultToFailure(context, await context.adapter.click({ role: "button", name: choice.name, exact: true, strict: true, nth: choice.nth, basket: true }));
  if (failure === null) note(context, `Press “${choice.name}” to send the code: ${choice.because}.`);
  return failure;
}

async function fillByMeaning(
  context: Context,
  query: string,
  value: string,
  used?: { field?: SemanticTarget },
): Promise<AttemptResult | null> {
  const spent = outOfActions(context);
  if (spent !== null) return spent;
  beginStep(context, "fill_field");
  const observation = await observeWithProbe(context);
  const fields = observation.controls.filter(
    (control) => control.role === "textbox" || control.role === "searchbox",
  );
  if (fields.length === 0) {
    markFailure(context, "INPUT_NOT_FOUND");
    return { kind: "interaction_failed", reason: `No field to type “${query}” into.` };
  }
  const ranked = reachPast(context, await context.rank(query, fields, (field) => field.name), (field) => field.name);
  const chosen = chooseTarget(ranked, 0.25);
  if ("refused" in chosen) return refusedTarget(context, ranked, chosen, "INPUT_NOT_FOUND");
  const failure = resultToFailure(context, await context.adapter.fill(chosen.target, value));
  if (used !== undefined) used.field = chosen.target;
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
  return clickBestOf(context, [role], query);
}

/**
 * Presses the control that best answers the query, considering every role
 * given. A person opening a thing does not care whether the site built it as a
 * link or a button, and trying links first meant a menu link called "Open
 * roles" was pressed in preference to the "View role" button beside each role,
 * which answered the requirement. The control that was pressed is recorded, so
 * a recovery pass reaches past it instead of pressing the same wrong thing
 * three times.
 */
async function clickBestOf(
  context: Context,
  roles: readonly string[],
  query: string,
): Promise<AttemptResult | null> {
  const spent = outOfActions(context);
  if (spent !== null) return spent;
  beginStep(context, `press ${query}`);
  const observation = await observeWithProbe(context);
  const candidates = distinct(observation.roles.filter((entry) => roles.includes(entry.role)));
  if (candidates.length === 0) {
    markFailure(context, "CONTROL_NOT_FOUND");
    return {
      kind: "interaction_failed",
      reason: `No ${roles.join(" or ")} to press for “${query}”.`,
    };
  }
  const ranked = reachPast(context, await context.rank(query, candidates, (entry) => entry.name), (entry) => entry.name);
  const chosen = chooseTarget(ranked, 0.3);
  if ("refused" in chosen) return refusedTarget(context, ranked, chosen, "CONTROL_NOT_FOUND");
  // Remembered whatever happens next: if this attempt ends without a verdict,
  // the control that was pressed is the one to reach past.
  context.probe.candidates = [
    { role: chosen.target.role ?? roles[0] ?? "button", name: chosen.target.name ?? query },
  ];
  return resultToFailure(context, await context.adapter.click({ ...chosen.target, nth: 0 }));
}

/**
 * Finds the control that answers the query and the values worth trying on it,
 * without choosing any of them yet. A filter is checked value by value, so the
 * control is found once and used repeatedly.
 */
async function findChoice(
  context: Context,
  query: string,
  optionPattern: RegExp,
): Promise<{ control: Control; options: readonly string[] } | { refusal: AttemptResult }> {
  const observation = await observeWithProbe(context);
  const selects = observation.controls.filter((control) => control.options.length > 1);
  const facet = pickFacet(selects, query, optionPattern);
  if (facet === null) {
    markFailure(context, "CONTROL_NOT_FOUND");
    return { refusal: { kind: "interaction_failed", reason: `No control offers “${query}”.` } };
  }
  if (facet.options.length === 0) {
    markFailure(context, "CONTROL_NOT_FOUND");
    return { refusal: { kind: "interaction_failed", reason: `No option matched “${query}”.` } };
  }
  const ranked = await context.rank(query, facet.options, (option) => option);
  return { control: facet.control, options: ranked.map((entry) => entry.item) };
}

/** Chooses one value on a control that findChoice has already located. */
async function pickValue(
  context: Context,
  control: Control,
  value: string,
): Promise<AttemptResult | null> {
  const spent = outOfActions(context);
  if (spent !== null) return spent;
  beginStep(context, `choose ${value}`);
  const result = await context.adapter.selectOption({ role: control.role, name: control.name }, value);
  return resultToFailure(context, result);
}

/**
 * The control a choice should act on, and the values worth trying on it. A
 * facet word can appear in a placeholder option — "All levels" holds "level" —
 * so a control is read as named by its value only when a real, non-placeholder
 * option matches; otherwise, where the control's own name matches, every real
 * option it offers is a value to try.
 */
function pickFacet(
  selects: readonly Control[],
  query: string,
  optionPattern: RegExp,
): { control: Control; options: readonly string[] } | null {
  const real = (control: Control): readonly string[] =>
    control.options.filter((option) => !PLACEHOLDER_OPTION.test(option));
  const byOption = selects.find((select) => real(select).some((option) => optionPattern.test(option)));
  if (byOption !== undefined) {
    return { control: byOption, options: real(byOption).filter((option) => optionPattern.test(option)) };
  }
  const byName = selects.find((select) => optionPattern.test(select.name) || mentions(select.name, query));
  if (byName !== undefined) return { control: byName, options: real(byName) };
  return null;
}

/** An option that stands for "no choice made", which filters nothing. */
const PLACEHOLDER_OPTION = /^\s*(?:all\b|any\b|every\b|none\b|-+|choose|select|please)/iu;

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
  const facet = pickFacet(selects, query, optionPattern);
  if (facet === null || facet.options.length === 0) {
    markFailure(context, "CONTROL_NOT_FOUND");
    return { refusal: { kind: "interaction_failed", reason: `No control offers “${query}”.` } };
  }
  const candidate = facet.control;
  const ranked = await context.rank(query, facet.options, (option) => option);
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
/** A page that says it is still working, or whose document is not ready. */
function stillArriving(observation: Observation): boolean {
  return (
    observation.busy === true ||
    saysLoading(observation) ||
    (observation.documentState !== undefined && observation.documentState !== "complete")
  );
}

/** A line that says, in words and on its own, that the content is on its way. */
const LOADING_LINE =
  /^(?:loading|please wait|fetching|one moment|just a moment|getting|retrieving|searching)\b[^.!?]{0,50}(?:\.{3}|…)$|^(?:loading|please wait|one moment please)$/iu;
function saysLoading(observation: Observation): boolean {
  return observation.visibleText.split("\n").some((line) => LOADING_LINE.test(line.trim()));
}

/** Below this, there is no time left to wait for anything. */
const READINESS_FLOOR_MS = 400;

/** How long a still-arriving page is given to say it has finished. */
const READINESS_WAIT_MS = 5_000;

/** A page that says in words that it is loading is given this long in all, the waiting already done included. */
const READING_LIMIT_MS = 10_000;

/** How often it is asked, while that lasts. */
const READINESS_POLL_MS = 150;

/**
 * The last word on a page that is still arriving. Where the page says it is
 * still working, one bounded readiness check is spent and the page is read
 * again, so no verdict rests on a half-drawn screen. A page that keeps saying
 * it is busy is not rejected out of hand: background activity is not the
 * content under test, so where the part being tested has stopped changing
 * across two reads, that reading is final. Where it is still moving, or there
 * is no time left to find out, the answer is null and the caller returns
 * unchecked.
 *
 * Callers recompute their verdict from what this returns. A boolean worked out
 * before the wait describes a page that no longer exists.
 */
async function finalObservation(
  context: Context,
  reading: Observation,
  signature: (observation: Observation) => string,
  begun?: number,
): Promise<Observation | null> {
  if (!stillArriving(reading)) return reading;
  const now = context.now ?? Date.now;
  if (context.gate.deadline - now() <= READINESS_FLOOR_MS) return null;

  // One bounded readiness check, recorded in the case's own actions, and then
  // a bounded poll: a page that takes a second or two to draw its answer is an
  // ordinary page, not an unverifiable one. The adapter's own settle can
  // report content while the page still says it is working, so what the page
  // says about itself is what decides.
  let waited = await waitForContent(context);
  if (!stillArriving(waited)) return waited;

  // Time already spent waiting for the same page counts towards the bound.
  const until = Math.min(context.gate.deadline - READINESS_FLOOR_MS, saysLoading(waited) && begun !== undefined ? begun + READING_LIMIT_MS : now() + READINESS_WAIT_MS);
  while (now() < until) {
    // Cancellation and the case's own deadline still bound every wait.
    if (context.gate.cancelled()) return null;
    await new Promise((resolve) => setTimeout(resolve, READINESS_POLL_MS));
    waited = await observeWithProbe(context);
    if (!stillArriving(waited)) return waited;
  }

  // Still arriving after a bounded wait. Whatever it is loading, the page has
  // not told anyone it has finished, so nothing on it is final: a second
  // reading that happens to match the first is a page caught twice mid-draw,
  // not a settled one. The signature is read all the same, so the caller's
  // diagnostic can say the content was still moving when it was.
  const again = await observeWithProbe(context);
  if (signature(again) !== signature(waited)) {
    note(context, "The part of the page under test was still changing when it was read again.");
  }
  return null;
}

/** What a still-loading page would have shown, said once and said plainly. */
function notSettled(context: Context, what: string): AttemptResult {
  markFailure(context, "PAGE_LOAD_TIMEOUT", { stage: "observation" });
  return {
    kind: "interaction_failed",
    reason:
      `The page was still changing ${what} when the time for this case ran out, so what it would ` +
      `finally have shown is not known. Nothing is reported as right or wrong on a page that had ` +
      `not finished arriving.`,
  };
}

/**
 * Reads the page for something a verdict depends on, and refuses to judge a
 * page that has not finished arriving. Absent content on a page that is still
 * loading is not a defect: it is a page that has not been seen yet. One bounded
 * wait is spent on it, and if it is still arriving afterwards the case is
 * returned unchecked instead of failed.
 */
async function readForVerdict(
  context: Context,
  present: (observation: Observation) => boolean,
): Promise<{ readonly observation: Observation } | AttemptResult> {
  let observation = (await settled(context)) ?? (await observeWithProbe(context));
  if (present(observation) || !stillArriving(observation)) return { observation };

  observation = await waitForContent(context);
  if (present(observation) || !stillArriving(observation)) return { observation };

  markFailure(context, "PAGE_LOAD_TIMEOUT", { stage: "observation" });
  return {
    kind: "interaction_failed",
    reason:
      "The page was still loading when the time for this case ran out, so what it would have shown " +
      "is not known. Nothing is reported as missing on a page that had not finished arriving.",
  };
}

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
  // The page's own cards say which control sits in which card: a card whose
  // title is the product and which holds exactly one copy of the control owns
  // that copy. Where the cards say so, that is the answer, because reading the
  // accessibility tree in order takes whatever was named last — a "Sort"
  // select or a "Details" link — for the product.
  const carded = new Map<string, number>();
  for (const item of observation.facts?.items ?? []) {
    const own = item.controls.filter((control) => control.name === controlName);
    const only = own[0];
    if (only === undefined || own.length !== 1 || item.title.trim() === "") continue;
    if (!carded.has(item.title) && ![...carded.values()].includes(only.nth)) carded.set(item.title, only.nth);
  }
  if (carded.size > 0) return carded;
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
export function couponRule(text: string, currency: CurrencyCode = "INR"): CouponRule | null {
  const code = /\b([A-Z][A-Z0-9]{3,15})\b/.exec(text.replace(/[“”]/g, ""))?.[1];
  const percent = /(\d{1,2})\s?(?:%|per ?cent)/i.exec(text)?.[1];
  if (code === undefined || percent === undefined) return null;
  // However the ceiling is worded: "capped at ₹500", "up to a maximum
  // discount of $30", "at most £20 off", "no more than €40".
  const cap = new RegExp(`(?:capped at|(?:up to )?an? (?:maximum|max\\.?)(?: discount)?(?: of)?|(?:up to |to )?a cap of|at most|no more than)\\s*(${markPattern()}\\s?[0-9][0-9.,]*|[0-9][0-9.,]*\\s?${markPattern()})`, "i").exec(
    text,
  )?.[1];
  const thresholds = findThresholds(text);
  const threshold = thresholds[0];
  return {
    code,
    percent: Number.parseInt(percent, 10),
    cap:
      cap === undefined
        ? Number.MAX_SAFE_INTEGER
        : (minorOf(cap, currency) ?? Number.MAX_SAFE_INTEGER),
    threshold: threshold?.amount ?? 0,
    operator: threshold?.operator ?? "at_least",
  };
}

/** The charge a document states, which is never the threshold itself. */
export function statedFee(
  text: string,
  threshold?: Paise,
  currency: CurrencyCode = "INR",
): Paise | null {
  const pattern = new RegExp(`(${markPattern()}\\s?[0-9][0-9.,]*|[0-9][0-9.,]*\\s?${markPattern()})`, "giu");
  for (const match of text.matchAll(pattern)) {
    const amount = minorOf(match[1] ?? "", currency);
    if (amount === null) continue;
    if (threshold !== undefined && amount === threshold) continue;
    return amount;
  }
  return null;
}

/** Every currency mark, as one non-capturing group safe to embed anywhere. */
function markPattern(): string {
  const marks = currencyMarks()
    .map(({ mark }) => mark.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .filter((mark) => mark !== "")
    .join("|");
  return `(?:${marks})`;
}

/** A written figure in one currency's minor units, or null if it is another's. */
function minorOf(written: string, currency: CurrencyCode): number | null {
  const parsed = parseMoney(written.replace(/\s/g, ""), currency);
  if (parsed === null || parsed.money.currency !== currency) return null;
  return parsed.money.amount;
}

export function searchTerm(text: string): string | null {
  const quoted = /[“"]([^“”"]{2,30})[”"]/.exec(text)?.[1];
  if (quoted !== undefined && !quoted.includes(" ")) return quoted;
  // "Searching the help centre for refund" names the term as surely as
  // "searching for refund" does, so what sits between the verb and "for" is
  // stepped over.
  return /search(?:es|ing)?\b[^.]{0,40}?\bfor\s+([a-z0-9]{3,20})\b/i.exec(text)?.[1] ?? null;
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
export function catalogueItems(
  observation: Observation,
  prefer?: "structure" | "text",
  currency: CurrencyCode = "INR",
): CatalogueItem[] {
  // One reader for every site: structured data where the page publishes it,
  // its own components next, its words last. Reading in one currency keeps
  // this path exactly as it was for an INR shop.
  return readCatalogue(observation, currency, prefer)
    .products.filter(
      (product): product is CatalogueProduct & { price: Money } =>
        product.price !== null && product.price.currency === currency,
    )
    .filter((product) => product.available !== false)
    .map((product) => ({ name: product.name, price: product.price.amount }));
}

/** The first thing that is really a product: it has a name and a price. */
function firstProductName(observation: Observation, currency: CurrencyCode): string | null {
  return catalogueItems(observation, undefined, currency)[0]?.name ?? null;
}

function productContaining(observation: Observation, term: string, currency: CurrencyCode): string | null {
  const lower = term.toLowerCase();
  return catalogueItems(observation, undefined, currency).find((item) => item.name.toLowerCase().includes(lower))?.name ?? null;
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
  let withFigure: string | null = null;
  for (const [index, line] of lines.entries()) {
    if (!label.test(line)) continue;
    const next = lines[index + 1];
    const joined = next !== undefined && carriesFigure(next) ? `${line} ${next}` : line;
    if (!carriesFigure(joined)) {
      fallback ??= line;
      continue;
    }
    // A shop's own policy sentence mentions the charge and the word "free" in
    // the same breath. A summary line states one figure and nothing else, and
    // only a summary line is evidence of what this cart was charged.
    if (isSummaryLine(joined)) return joined;
    withFigure ??= joined;
  }
  return withFigure ?? fallback;
}

/** A currency figure, in any currency ShipCheck reads, or the word "free". */
function carriesFigure(line: string): boolean {
  return new RegExp(`(?:${markPattern()}\\s?[0-9]|[0-9][0-9.,]*\\s?${markPattern()}|\\bfree\\b)`, "iu").test(line);
}

/**
 * A line from a cart summary rather than a sentence of prose: short, and
 * nothing beyond a label, a figure and the punctuation between them.
 */
function isSummaryLine(line: string): boolean {
  if (line.length > 48) return false;
  if (/[.!?]\s+\S/u.test(line)) return false;
  const words = line
    .replace(new RegExp(`${markPattern()}\\s?[0-9][0-9.,]*|[0-9][0-9.,]*\\s?${markPattern()}`, "giu"), " ")
    .replace(/[^\p{L}\s]/gu, " ")
    .trim()
    .split(/\s+/u)
    .filter((word) => word !== "");
  return words.length <= 4;
}

/** The amount sitting on the line a label names, as integer paise. */
export function labelledAmount(visibleText: string, label: RegExp): Paise | null {
  return labelledMinor(visibleText, label, "INR");
}

/**
 * A labelled figure from the page, in the smallest unit of the currency this
 * case is about. A page priced in another currency reads as nothing here
 * rather than as a number that would be compared across currencies.
 */
function labelledMoney(context: Context, visibleText: string, label: RegExp): number | null {
  return labelledMinor(visibleText, label, context.money.currency);
}

export function labelledMinor(
  visibleText: string,
  label: RegExp,
  currency: CurrencyCode,
): number | null {
  const line = lineWith(visibleText, label);
  if (line === null) return null;
  const pattern = new RegExp(
    `(-?)\\s*(${currencyMarks()
      .map(({ mark }) => mark.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("|")})?\\s?([0-9][0-9.,]*)\\s*(${currencyMarks()
      .map(({ mark }) => mark.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("|")})?`,
    "iu",
  );
  const match = pattern.exec(line);
  if (match === null) return null;
  const written = `${match[2] ?? ""}${match[3] ?? ""}${match[4] ?? ""}`;
  const parsed = parseMoney(written, currency);
  // A figure the page wrote in another currency is not this case's figure.
  if (parsed === null || parsed.money.currency !== currency) return null;
  return match[1] === "-" ? -parsed.money.amount : parsed.money.amount;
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
