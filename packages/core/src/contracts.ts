import { z } from "zod";

import { CURRENCY_CODES } from "./money.js";

export const idSchema = z.string().min(1).max(64);

export const modeSchema = z.enum(["demo", "external"]);
export const viewportSchema = z.enum(["desktop", "mobile"]);

export const VIEWPORT_SIZES = {
  desktop: { width: 1440, height: 900 },
  mobile: { width: 390, height: 844 },
} as const;

export const categorySchema = z.enum([
  "functional",
  "responsive",
  "business_rules",
  "regression",
  "form_validation",
  "end_to_end",
]);

export const caseTypeSchema = z.enum([
  "positive",
  "negative",
  "boundary",
  "edge_case",
  "multi_step",
  "state_consistency",
]);

/**
 * What the document appears to be about. It labels the review screen and
 * chooses which sample wording to show; it never decides what the engine is
 * allowed to do. `.catch` keeps a record written when the only value was
 * "ecommerce" readable, and keeps an unknown value from failing a whole run.
 */
export const domainSchema = z
  .enum(["ecommerce", "jobs", "support", "content", "booking", "general"])
  .catch("general")
  .default("general");

export const projectSchema = z.object({
  id: idSchema,
  name: z.string().min(1).max(120),
  description: z.string().max(2000).optional(),
  mode: modeSchema,
  approvedOrigin: z.string().url(),
  authorisationConfirmed: z.boolean(),
  domain: domainSchema,
  revision: z.number().int().nonnegative(),
});

export const sourceSpanSchema = z.object({
  page: z.number().int().positive(),
  sourceId: z.string().max(64),
  text: z.string(),
});

export const requirementSchema = z.object({
  id: idSchema,
  /**
   * The marker the document itself used ("R01", "3", "2.1", ""), kept so a
   * reviewer can find the item in the original. Defaulted, so a plan written
   * before ShipCheck recorded it still parses.
   */
  originalNumber: z.string().max(32).default(""),
  /** The heading this sat under, where the document used one. */
  section: z.string().max(120).default(""),
  /** How sure the reading is, 0 to 1. Shown to the reviewer, never acted on. */
  confidence: z.number().min(0).max(1).default(1),
  sourceSpans: z.array(sourceSpanSchema),
  text: z.string().min(1),
  feature: z.string(),
  category: categorySchema,
  precondition: z.string(),
  expected: z.string().min(1),
  constraints: z.array(z.string()),
  assumptions: z.array(z.string()),
  /** "supported" | "unsupported" blocks approval while mandatory. */
  support: z.enum(["supported", "unsupported", "ambiguous"]),
  supportReason: z.string(),
  mandatory: z.boolean(),
  selected: z.boolean(),
});

/**
 * What a case must be run against. The rule in the document (for example "a
 * subtotal of ₹999 or more") and the input one case uses (exactly ₹999) are
 * different things, so they are stored separately and never re-derived from
 * whatever the page happened to show.
 */
export const caseTargetSchema = z.object({
  kind: z.literal("cart_subtotal"),
  /**
   * The figure in the smallest unit its own currency has: paise for rupees,
   * cents for dollars, whole yen for yen. The cart must reach it exactly,
   * before any discount. The field keeps its original name so that reports
   * written before ShipCheck read any currency but rupees still parse.
   */
  amountPaise: z.number().int().nonnegative(),
  comparison: z.literal("exactly"),
  basis: z.literal("before_discounts"),
  /** Defaulted, so a record written when every figure was rupees still parses. */
  currency: z.enum(CURRENCY_CODES).default("INR"),
  /**
   * Every currency the document's mark could have meant, when it names more
   * than one. A bare dollar sign is recorded as ambiguous and is settled by
   * the shop's own evidence at run time, never by assumption.
   */
  ambiguousCurrency: z.array(z.enum(CURRENCY_CODES)).default([]),
  /** The rule this input was derived from, and the operator that rule states. */
  sourceRuleId: idSchema,
  ruleOperator: z.enum(["at_least", "greater_than"]),
  ruleAmountPaise: z.number().int().nonnegative(),
});

export const testCaseSchema = z.object({
  id: idSchema,
  requirementIds: z.array(idSchema).min(1),
  title: z.string().min(1),
  type: caseTypeSchema,
  category: categorySchema,
  viewport: viewportSchema,
  preconditions: z.array(z.string()),
  allowedSteps: z.array(z.string()),
  expectedOutcome: z.string().min(1),
  selected: z.boolean(),
  source: z.enum(["approved", "adaptive"]),
  adaptiveReason: z.string().optional(),
  target: caseTargetSchema.optional(),
});

/** A control as a shopper sees it, including what a select offers. */
export const controlSchema = z.object({
  role: z.string(),
  name: z.string(),
  value: z.string(),
  options: z.array(z.string()),
});

/**
 * One product as the page itself describes it, collected by the adapter from
 * the most structured source it could find. It is a candidate, not a fact: the
 * catalogue reader validates every one of these against what is really on
 * screen before it is counted.
 */
export const productCardSchema = z.object({
  name: z.string().max(200),
  /** The price exactly as written, mark and all. Parsed in the core. */
  priceText: z.string().max(80).optional(),
  /** A struck-through or "was" price, where the page shows one. */
  originalPriceText: z.string().max(80).optional(),
  availability: z.enum(["in_stock", "out_of_stock", "unknown"]).optional(),
  /** The control that adds this product, by its accessible name. */
  controlName: z.string().max(200).optional(),
  variants: z.array(z.string().max(80)).max(12).optional(),
  source: z.enum(["jsonld", "microdata", "container", "card"]),
});

const factText = z.string().max(700);
const pageFieldSchema = z.object({ entity: factText, label: factText, value: factText });
/** The shape `readPageFacts` returns, bounded so no page can grow a record without end. */
export const pageFactsSchema = z.object({
  fields: z.array(pageFieldSchema).max(300),
  statements: z.array(z.object({ entity: factText, text: factText })).max(300),
  items: z
    .array(
      z.object({
        group: z.number().int().nonnegative(),
        under: factText,
        title: factText,
        text: factText,
        controls: z.array(z.object({ role: factText, name: factText, nth: z.number().int().nonnegative() })).max(8),
        fields: z.array(pageFieldSchema).max(24),
      }),
    )
    .max(200),
  inputs: z
    .array(
      z.object({
        role: factText,
        name: factText,
        group: factText,
        form: z.number().int(),
        type: factText,
        nth: z.number().int().nonnegative(),
        value: factText,
        checked: z.boolean(),
        disabled: z.boolean(),
        required: z.boolean(),
        complaint: factText,
        options: z.array(factText).max(80),
      }),
    )
    .max(100),
  buttons: z
    .array(
      z.object({
        name: factText,
        nth: z.number().int().nonnegative(),
        form: z.number().int(),
        submits: z.boolean(),
        action: factText,
        after: factText,
        afterRole: factText,
        afterNth: z.number().int().nonnegative(),
        disabled: z.boolean(),
      }),
    )
    .max(150)
    .optional(),
  menu: z.array(factText).max(80),
  titles: z.array(factText).max(4),
});

export const observationSchema = z.object({
  origin: z.string().url(),
  viewport: viewportSchema,
  roles: z.array(z.object({ role: z.string(), name: z.string() })),
  controls: z.array(controlSchema),
  visibleText: z.string(),
  amountsPaise: z.array(z.number().int()),
  pageState: z.string(),
  /**
   * Product candidates the adapter could read from structure rather than
   * prose. Absent where the adapter does not collect them, which is why every
   * reader falls back to the page's own text.
   */
  cards: z.array(productCardSchema).max(120).optional(),
  /** Currency marks and codes seen anywhere on the page, as written. */
  currencyMarks: z.array(z.string().max(16)).max(12).optional(),
  /** True while the page says it is still working: aria-busy, a spinner. */
  busy: z.boolean().optional(),
  /** `document.readyState`, where the adapter can see it. */
  documentState: z.string().max(32).optional(),
  /** Headings, in order, for navigation and content checks. */
  headings: z.array(z.string().max(200)).max(60).optional(),
  /** Validation or status messages the page is showing right now. */
  messages: z.array(z.string().max(300)).max(40).optional(),
  /** Controls the page shows as disabled, by accessible name. */
  disabledControls: z.array(z.string().max(200)).max(60).optional(),
  /**
   * Controls that show content the page is holding back: a collapsed section
   * (aria-expanded false), an unselected tab, a closed details block. Pressing
   * one changes what is shown and commits nothing.
   */
  disclosures: z.array(z.object({ role: z.string().max(40), name: z.string().max(200), kind: z.enum(["control", "details"]) })).max(30).optional(),
  /**
   * Groups of repeated siblings the page shows: a result list, a catalogue, a
   * set of cards. A search or a filter is judged against these items, so that
   * a verdict rests on the list itself rather than on the page's whole text,
   * which holds the query that was just typed.
   */
  repeatedGroups: z.array(z.array(z.string().max(200)).max(60)).max(8).optional(),
  /**
   * What the page states, bound: each value under its own label and inside its
   * own item, with the controls a form offers. Absent where an adapter cannot
   * read structure, and then a claim about a value cannot be settled.
   */
  facts: pageFactsSchema.optional(),
  evidenceRef: z.string().optional(),
  evidenceUnavailableReason: z.string().optional(),
  observedAt: z.string().datetime(),
});

export const runStateSchema = z.enum([
  "draft",
  "analysed",
  "reviewed",
  "approved",
  "running",
  "pause_requested",
  "paused",
  "finished",
  "cancelled",
]);

export const eventSchema = z.object({
  runId: idSchema,
  sequence: z.number().int().nonnegative(),
  caseId: idSchema.optional(),
  state: runStateSchema,
  at: z.string().datetime(),
  action: z.string(),
  reason: z.string().optional(),
  attempt: z.number().int().nonnegative(),
  /** Drives the icon in the live activity list. */
  kind: z.enum(["state", "action", "observation", "retry", "result"]),
  /** Drives the chip at the end of an activity line. */
  status: z.enum(["running", "passed", "failed", "unchecked"]).optional(),
  observation: observationSchema.optional(),
});

/**
 * Why a check did not reach a verdict, in a form a machine can group and a
 * person can read. Codes are assigned only where the evidence supports one;
 * anything else stays `UNKNOWN_EXECUTION_ERROR` rather than guessing.
 */
export const diagnosticCodeSchema = z.enum([
  "UNSUPPORTED_INTENT",
  "EMPTY_CATALOGUE",
  "PRODUCT_NOT_FOUND",
  "CONTROL_NOT_FOUND",
  "INPUT_NOT_FOUND",
  "AMBIGUOUS_CONTROL",
  "TEST_DATA_UNAVAILABLE",
  "PAGE_LOAD_TIMEOUT",
  "NAVIGATION_BLOCKED",
  "AUTHENTICATION_REQUIRED",
  "EXECUTION_TIMEOUT",
  "CART_TARGET_UNREACHABLE",
  "UNKNOWN_EXECUTION_ERROR",
]);

/** How far the attempt got before it stopped. */
export const executionStageSchema = z.enum([
  "case_setup",
  "intent_derivation",
  "navigation",
  "observation",
  "interaction",
  "comparison",
  "recovery",
  "cancelled",
]);

/**
 * Bounded, sanitised facts about the page the attempt was looking at. Every
 * count is optional on purpose: an absent count means nothing was collected,
 * while a zero means the page really offered none. Raw HTML and unrestricted
 * page text are never stored here.
 */
export const pageDiagnosticsSchema = z.object({
  /** Origin and path only. Query strings, fragments and userinfo are dropped. */
  url: z.string().max(300).optional(),
  pageTitle: z.string().max(200).optional(),
  documentState: z.string().max(40).optional(),
  interactiveElements: z.number().int().nonnegative().optional(),
  products: z.number().int().nonnegative().optional(),
  inputFields: z.number().int().nonnegative().optional(),
  buttons: z.number().int().nonnegative().optional(),
  /** The controls that were weighed, best first, with their scores when ranked. */
  candidates: z
    .array(
      z.object({
        role: z.string().max(40),
        name: z.string().max(120),
        score: z.number().optional(),
        tied: z.boolean().optional(),
      }),
    )
    .max(5)
    .optional(),
});

/** One pass over a case: the first one, or a recovery, or the confirmation repeat. */
export const attemptDiagnosticSchema = z.object({
  attempt: z.number().int().nonnegative(),
  kind: z.enum(["initial", "recovery", "confirmation"]),
  /** What was actually done differently, in plain words. Never a guess. */
  strategy: z.string().max(240),
  outcome: z.enum(["match", "mismatch", "interaction_failed", "blocked", "not_started"]),
  code: diagnosticCodeSchema.optional(),
  stage: executionStageSchema.optional(),
  explanation: z.string().max(600).optional(),
  durationMs: z.number().int().nonnegative().optional(),
  evidenceRef: z.string().optional(),
  evidenceUnavailableReason: z.string().max(300).optional(),
  page: pageDiagnosticsSchema.optional(),
  /**
   * For a recovery pass: why the pass before it stopped, what was chosen in
   * its place and why, how it differs from everything already tried, and what
   * the page did when it was tried. Written from what was observed, never
   * from what was hoped.
   */
  recovery: z
    .object({
      cause: z.enum(["content_absent", "control_absent", "ambiguous", "not_settled", "stale", "data_unusable", "unsupported", "unknown"]),
      initialFailure: z.string().max(300),
      chosen: z.string().max(80),
      rationale: z.string().max(400),
      difference: z.string().max(300),
      stateChange: z.string().max(400),
      proposedBy: z.enum(["rules", "model"]),
    })
    .optional(),
});

/** Everything known about why one case ended without a verdict. */
export const diagnosticsSchema = z.object({
  caseId: idSchema,
  requirementIds: z.array(idSchema),
  stage: executionStageSchema,
  code: diagnosticCodeSchema,
  explanation: z.string().max(600),
  /** The action the agent meant to take, from the shared action library. */
  intendedAction: z.string().max(200).optional(),
  expected: z.string(),
  observed: z.string(),
  attemptCount: z.number().int().nonnegative(),
  attempts: z.array(attemptDiagnosticSchema).max(8),
  durationMs: z.number().int().nonnegative(),
  evidenceRef: z.string().optional(),
  /** Which attempt the kept screenshot was taken during, so its provenance is plain. */
  evidenceAttempt: z.number().int().nonnegative().optional(),
  evidenceUnavailableReason: z.string().max(300).optional(),
  page: pageDiagnosticsSchema.optional(),
});

/** How a requirement was turned into an action the engine could take. */
export const interpretationSchema = z.object({
  /** The capability it resolved to, or null where none did. */
  intent: z.string().nullable(),
  /**
   * Where the resolution came from: a deterministic wording rule, a local
   * semantic match, an external model proposal, or nothing (unsupported).
   */
  source: z.enum(["rule", "semantic", "model", "none"]),
});

export const outcomeSchema = z.object({
  caseId: idSchema,
  status: z.enum(["passed", "failed", "unchecked"]),
  expected: z.string(),
  observed: z.string(),
  durationMs: z.number().int().nonnegative(),
  retries: z.number().int().nonnegative(),
  confirmed: z.boolean(),
  evidenceRef: z.string().optional(),
  explanation: z.string(),
  /**
   * What was actually done on the page, in order and in plain words: the
   * product, the quantity, the operation and the amounts. Private values are
   * never written here, only the fact that a field was filled.
   */
  actions: z.array(z.string()).optional(),
  /**
   * Every pass over this case, in order, whatever the verdict: the first
   * attempt, each recovery and any confirmation repeat. It carries no page
   * facts and no screenshot, which belong to the diagnostics of a case that
   * stopped, so the figures can be read from a passing case as cheaply as from
   * a failing one. An empty list means nothing was attempted; the field being
   * absent means this record predates attempt tracking and the figures are not
   * known, which is said rather than reconstructed.
   */
  attempts: z.array(attemptDiagnosticSchema).max(8).optional(),
  /**
   * Why this result carries no screenshot, when the evidence policy withheld
   * one. A verdict can be perfectly sound with no picture behind it, and
   * saying so is better than a blank panel.
   */
  evidenceUnavailableReason: z.string().max(300).optional(),
  /**
   * Why this case did not reach a verdict, when it did not. Optional, so every
   * report, event and outcome written before diagnostics existed still parses.
   */
  diagnostics: diagnosticsSchema.optional(),
  /**
   * How the requirement behind this case was turned into an action, and which
   * capability it resolved to. Carried so the report can measure interpretation
   * coverage honestly. Optional, so records from before this field still parse.
   */
  interpretation: interpretationSchema.optional(),
});

export const defectSchema = z.object({
  id: idSchema,
  caseIds: z.array(idSchema).min(1),
  requirementIds: z.array(idSchema).min(1),
  title: z.string().min(1),
  mismatch: z.string().min(1),
  severity: z.enum(["high", "medium", "low"]),
  severityJustification: z.string(),
  reproductionSteps: z.array(z.string()).min(1),
  evidenceRefs: z.array(z.string()),
});

/** Immutable snapshot bound to one approval. Nothing may run outside it. */
export const approvedRunEnvelopeSchema = z.object({
  projectId: idSchema,
  revision: z.number().int().nonnegative(),
  approvedOrigin: z.string().url(),
  caseIds: z.array(idSchema).min(1),
  viewports: z.array(viewportSchema).min(1),
  allowedActions: z.array(z.string()).min(1),
  maxInitialCases: z.literal(20),
  maxAdaptiveCases: z.literal(5),
  maxTotalCases: z.literal(25),
  caseTimeLimitMs: z.literal(60_000),
  runTimeLimitMs: z.literal(900_000),
});

export type Project = z.infer<typeof projectSchema>;
export type Requirement = z.infer<typeof requirementSchema>;
export type TestCase = z.infer<typeof testCaseSchema>;
export type CaseTarget = z.infer<typeof caseTargetSchema>;
export type Observation = z.infer<typeof observationSchema>;
export type Control = z.infer<typeof controlSchema>;
export type ProductCard = z.infer<typeof productCardSchema>;
export type RunEvent = z.infer<typeof eventSchema>;
export type Outcome = z.infer<typeof outcomeSchema>;
export type DiagnosticCode = z.infer<typeof diagnosticCodeSchema>;
export type ExecutionStage = z.infer<typeof executionStageSchema>;
export type PageDiagnostics = z.infer<typeof pageDiagnosticsSchema>;
export type AttemptDiagnostic = z.infer<typeof attemptDiagnosticSchema>;
export type Diagnostics = z.infer<typeof diagnosticsSchema>;
export type Defect = z.infer<typeof defectSchema>;
export type ApprovedRunEnvelope = z.infer<typeof approvedRunEnvelopeSchema>;
export type Viewport = z.infer<typeof viewportSchema>;
export type RunState = z.infer<typeof runStateSchema>;

/** A run's use of a model provider and of the local MiniLM, for the report. */
export const modelUsageSchema = z.object({
  maxExternalCalls: z.number().int().nonnegative(),
  maxExternalTokens: z.number().int().nonnegative(),
  externalCalls: z.number().int().nonnegative(),
  byProvider: z.record(z.string(), z.number().int().nonnegative()),
  promptTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  totalTokens: z.number().int().nonnegative(),
  measuredTokens: z.number().int().nonnegative(),
  estimatedTokens: z.number().int().nonnegative(),
  localInferences: z.number().int().nonnegative(),
  refusals: z.number().int().nonnegative(),
  exhausted: z.boolean(),
});

export type Interpretation = z.infer<typeof interpretationSchema>;
export type ModelUsage = z.infer<typeof modelUsageSchema>;
