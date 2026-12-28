import type { ActionRefusal } from "./browser-adapter.js";
import type {
  DiagnosticCode,
  ExecutionStage,
  Observation,
  PageDiagnostics,
} from "./contracts.js";

/**
 * Turning a stopped check into something actionable. Nothing here opens a page,
 * presses anything or retries: it only describes what was already seen, inside
 * fixed bounds, with anything that could carry a secret removed.
 */

/** Caps, so one bad page can never fill a report or a run's memory. */
export const DIAGNOSTIC_LIMITS = {
  explanation: 600,
  reason: 300,
  url: 300,
  title: 200,
  candidates: 5,
  attempts: 8,
} as const;

const SECRET_KEYS = [
  "cap",
  "token",
  "secret",
  "key",
  "password",
  "pwd",
  "auth",
  "session",
  "sig",
  "signature",
  "code",
  "otp",
  "access_token",
  "id_token",
  "api_key",
  "apikey",
  "bearer",
  "cookie",
];

/**
 * Origin and path only. A capability token, a session id or a reset code lives
 * in the query, the fragment or the userinfo, so all three are dropped rather
 * than filtered. A long opaque path segment is masked for the same reason.
 */
export function sanitiseUrl(candidate: string): string {
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return "(not a usable address)";
  }
  const segments = url.pathname.split("/").map((segment) => {
    if (segment.length < 24) return segment;
    return /^[A-Za-z0-9._~-]+$/.test(segment) ? "(redacted)" : segment.slice(0, 12);
  });
  const path = segments.join("/");
  return `${url.origin}${path}`.slice(0, DIAGNOSTIC_LIMITS.url);
}

/**
 * Removes anything shaped like a credential from free text, then caps it. Used
 * on every explanation and reason before it reaches a report or an event.
 */
export function redact(text: string, limit: number = DIAGNOSTIC_LIMITS.explanation): string {
  let safe = text;
  // key=value and "key": "value" pairs, whatever quoting the source used.
  const keys = SECRET_KEYS.join("|");
  // A key only counts as one when it stands as a word and is followed by a
  // value, so a document's own "capped at ₹200" is never mistaken for a token.
  safe = safe.replace(new RegExp(`\\b(?:${keys})\\s*[=:]\\s*"?[^\\s"&,;)]+`, "giu"), "(redacted)");
  // Bearer tokens and long opaque runs that no sentence would contain.
  safe = safe.replace(/\bBearer\s+[\w.-]+/giu, "(redacted)");
  safe = safe.replace(/\b[A-Fa-f0-9]{32,}\b/gu, "(redacted)");
  safe = safe.replace(/\b[A-Za-z0-9_-]{40,}\b/gu, "(redacted)");
  // Any address inside the text keeps its origin and path only.
  safe = safe.replace(/https?:\/\/[^\s"'<>)]+/giu, (match) => sanitiseUrl(match));
  safe = safe.trim();
  return safe.length > limit ? `${safe.slice(0, limit - 1)}…` : safe;
}

export interface PageDiagnosticsExtras {
  /** How many products the catalogue reader found, when it was asked. */
  readonly products?: number;
  /** The controls that were weighed, best first. */
  readonly candidates?: readonly {
    readonly role: string;
    readonly name: string;
    readonly score?: number;
    readonly tied?: boolean;
  }[];
}

const INPUT_ROLES = new Set([
  "textbox",
  "searchbox",
  "combobox",
  "spinbutton",
  "listbox",
  "slider",
  "checkbox",
  "radio",
]);

/**
 * Counts, not content. Every field is left out when it was not collected, so a
 * reader can tell "the page offered none" from "nobody looked".
 */
export function pageDiagnosticsFrom(
  observation: Observation,
  extras: PageDiagnosticsExtras = {},
): PageDiagnostics {
  const buttons = observation.roles.filter((entry) => entry.role === "button").length;
  const inputs = observation.controls.filter(
    (control) => INPUT_ROLES.has(control.role) || control.options.length > 0,
  ).length;
  const candidates = (extras.candidates ?? [])
    .slice(0, DIAGNOSTIC_LIMITS.candidates)
    .map((candidate) => ({
      role: candidate.role.slice(0, 40),
      name: redact(candidate.name, 120),
      ...(candidate.score === undefined ? {} : { score: Math.round(candidate.score * 1000) / 1000 }),
      ...(candidate.tied === undefined ? {} : { tied: candidate.tied }),
    }));

  return {
    url: sanitiseUrl(observation.origin),
    pageTitle: redact(observation.pageState, DIAGNOSTIC_LIMITS.title),
    documentState: observation.visibleText.trim() === "" ? "empty" : "interactive",
    interactiveElements: observation.roles.length,
    inputFields: inputs,
    buttons,
    ...(extras.products === undefined ? {} : { products: extras.products }),
    ...(candidates.length === 0 ? {} : { candidates }),
  };
}

/** The refusal codes the adapters already return, mapped one to one. */
export function codeForRefusal(refusal: ActionRefusal): DiagnosticCode {
  switch (refusal) {
    case "target_not_found":
      return "CONTROL_NOT_FOUND";
    case "ambiguous_target":
      return "AMBIGUOUS_CONTROL";
    case "out_of_scope_origin":
      return "NAVIGATION_BLOCKED";
    case "credential_prompt":
      return "AUTHENTICATION_REQUIRED";
    case "unsafe_submission":
      return "NAVIGATION_BLOCKED";
    case "budget_exhausted":
      return "EXECUTION_TIMEOUT";
    default:
      return "UNKNOWN_EXECUTION_ERROR";
  }
}

/**
 * Only the signals a thrown error really carries. Anything else keeps the
 * unknown code: a guessed cause is worse than an honest "not classified".
 */
export function codeForError(error: unknown): DiagnosticCode {
  const message = (error instanceof Error ? error.message : String(error)).toLowerCase();
  if (message.includes("timeout") || message.includes("timed out")) return "PAGE_LOAD_TIMEOUT";
  if (message.includes("not open") || message.includes("closed")) return "UNKNOWN_EXECUTION_ERROR";
  if (message.includes("outside the approved origin")) return "NAVIGATION_BLOCKED";
  return "UNKNOWN_EXECUTION_ERROR";
}

/** What a reader needs to know about a code, in one sentence each. */
export const CODE_SUMMARIES: Readonly<Record<DiagnosticCode, string>> = {
  UNSUPPORTED_INTENT: "ShipCheck could not turn this requirement into an action it is allowed to take.",
  EMPTY_CATALOGUE: "No products could be read from the page, so nothing could be put in a cart.",
  PRODUCT_NOT_FOUND: "The product this case needs was not among the ones read from the page.",
  CONTROL_NOT_FOUND: "No visible control matched what this step needed.",
  INPUT_NOT_FOUND: "No field was available to type into.",
  AMBIGUOUS_CONTROL: "Two controls were equally plausible, and ShipCheck never guesses between them.",
  TEST_DATA_UNAVAILABLE: "The document does not state a figure this check depends on.",
  PAGE_LOAD_TIMEOUT: "The page did not settle in time.",
  NAVIGATION_BLOCKED: "The step would have left the approved origin, so it was stopped.",
  AUTHENTICATION_REQUIRED: "The step reached a sign-in or credential prompt, which ShipCheck never fills.",
  EXECUTION_TIMEOUT: "The time limit for this case ran out before it reached a verdict.",
  UNKNOWN_EXECUTION_ERROR:
    "This stop has no code of its own, so the explanation above is the whole of what is known.",
};

/** What the person can do about it. Advice only, never a verdict. */
export const CODE_NEXT_STEPS: Readonly<Record<DiagnosticCode, string>> = {
  UNSUPPORTED_INTENT:
    "Reword the requirement so it names a visible outcome, or deselect it and check it by hand.",
  EMPTY_CATALOGUE:
    "Check that products are visible without signing in, and that prices are shown on the page itself.",
  PRODUCT_NOT_FOUND: "Name a product that appears on the page, or widen the requirement's wording.",
  CONTROL_NOT_FOUND: "Check that the control is visible at this viewport and has a readable label.",
  INPUT_NOT_FOUND: "Check that the field is present and labelled before the step that needs it.",
  AMBIGUOUS_CONTROL: "Give the two controls different accessible names, then run the case again.",
  TEST_DATA_UNAVAILABLE: "Add the missing figure to the document and re-approve the plan.",
  PAGE_LOAD_TIMEOUT: "Try a page that finishes loading faster, or run the case again when the site is quiet.",
  NAVIGATION_BLOCKED: "Approve the origin the step needed, or keep the journey inside one origin.",
  AUTHENTICATION_REQUIRED: "Test a page that does not require signing in.",
  EXECUTION_TIMEOUT: "Reduce the number of approved cases, or test a faster page.",
  UNKNOWN_EXECUTION_ERROR:
    "Read the reason above, then follow the same steps by hand on the page to see what happened.",
};

/**
 * The one place attempt figures are worked out, so the screen, the export and
 * the assistant can never disagree about them.
 *
 * A record written before attempts were tracked carries only the old `retries`
 * field, which counted every failed pass, the first one included. That cannot
 * be turned into a split without inventing figures, so such a record reports
 * nothing it does not know: the counts are null and `knownPasses` says what
 * the old field actually recorded.
 */
export interface AttemptAccounting {
  readonly initial: number | null;
  readonly recoveries: number | null;
  readonly confirmations: number | null;
  readonly total: number | null;
  /** True only when a full attempt history stands behind the figures. */
  readonly complete: boolean;
  /** For a legacy record: the failed passes the old field counted. */
  readonly knownPasses: number | null;
}

/** An attempt history is the only thing a split may be derived from. */
export function accountAttempts(source: {
  readonly retries?: number;
  readonly attempts?: readonly { readonly kind: string }[] | undefined;
  readonly started?: boolean;
}): AttemptAccounting {
  const attempts = source.attempts;
  if (attempts === undefined) {
    if (source.started === false) {
      return { initial: 0, recoveries: 0, confirmations: 0, total: 0, complete: true, knownPasses: null };
    }
    return {
      initial: null,
      recoveries: null,
      confirmations: null,
      total: null,
      complete: false,
      knownPasses: source.retries ?? null,
    };
  }
  const initial = attempts.filter((entry) => entry.kind === "initial").length;
  const recoveries = attempts.filter((entry) => entry.kind === "recovery").length;
  const confirmations = attempts.filter((entry) => entry.kind === "confirmation").length;
  // The three kinds are the whole enum, so they always add up to the history.
  const total = attempts.length;
  return {
    initial,
    recoveries,
    confirmations,
    total,
    complete: initial + recoveries + confirmations === total,
    knownPasses: null,
  };
}

/**
 * The sentence every surface prints, word for word, so the screen and the PDF
 * cannot describe the same case differently.
 */
export function describeAttemptCounts(accounting: AttemptAccounting): string {
  const { total, initial, recoveries, confirmations } = accounting;
  if (total === null || initial === null || recoveries === null || confirmations === null) {
    const passes = accounting.knownPasses;
    return passes === null
      ? "How many attempts this check took was not recorded."
      : `How many attempts this check took was not recorded; the earlier record counted ${plural(passes, "failed pass", "failed passes")} in total.`;
  }
  if (total === 0) return "No attempt was started for this check.";
  const parts = [
    `${String(initial)} initial`,
    plural(recoveries, "recovery", "recoveries"),
    ...(confirmations === 0 ? [] : [plural(confirmations, "confirmation", "confirmations")]),
  ];
  const tail =
    recoveries === 0
      ? "The check did not reach a point where a recovery was possible."
      : "Each recovery reloaded the page and repeated the same steps; none reached a stable observation.";
  return `${plural(total, "attempt", "attempts")} in total: ${parts.join(", ")}. ${tail}`;
}

/** A count and its noun, in the number the count calls for. */
export function plural(count: number, one: string, many: string): string {
  return `${String(count)} ${count === 1 ? one : many}`;
}

/** Where an attempt stopped, in words a reader can follow. */
export const STAGE_LABELS: Readonly<Record<ExecutionStage, string>> = {
  case_setup: "while preparing the case",
  intent_derivation: "while working out what to do",
  navigation: "while opening the page",
  observation: "while reading the page",
  interaction: "while acting on the page",
  comparison: "while comparing what it saw",
  recovery: "during a recovery attempt",
  cancelled: "when the run was cancelled",
};

/* ----------------------------------------------------------------------- */
/* Evidence eligibility                                                     */
/* ----------------------------------------------------------------------- */

/**
 * Whether an attempt may be photographed at all. A screenshot is only taken
 * when this attempt has itself established that it is looking at an approved
 * page in the current context, and when the page's content is one a capture
 * may safely carry. Anything else is reported as a reason, never guessed at.
 */
export type EvidenceEligibility =
  | { readonly eligible: true }
  | { readonly eligible: false; readonly reason: string };

/** How much is known about what a page may contain. */
export type EvidenceTrust = "trusted" | "unknown";

/** Why this attempt does or does not own a page it may photograph. */
export type PageOwnership =
  | "none"
  | "owned"
  | "left_origin"
  | "unsafe_context"
  | "browser_gone"
  | "cancelled";

const OWNERSHIP_REASONS: Readonly<Record<Exclude<PageOwnership, "owned">, string>> = {
  none: "This check stopped before it had read a page of its own, so there was nothing to photograph.",
  left_origin:
    "The step left the approved origin, so no screenshot was taken: the page on screen was not the one under test.",
  unsafe_context:
    "The step reached a sign-in or payment context, which ShipCheck never photographs.",
  browser_gone: "The browser was no longer open, so no screenshot could be taken.",
  cancelled: "The run was cancelled, so no screenshot was taken.",
};

/**
 * The capture policy. `trusted` is for a synthetic fixture whose content is
 * known, such as the demonstration shop. `unknown` is the default and the
 * right answer for any real site: its pages may show an address or an order,
 * which masking input fields does not remove, so diagnostics carry no picture
 * unless the operator has said the content is safe to keep.
 */
export function evidenceEligibility(input: {
  readonly ownership: PageOwnership;
  readonly trust: EvidenceTrust;
}): EvidenceEligibility {
  if (input.ownership !== "owned") {
    return { eligible: false, reason: OWNERSHIP_REASONS[input.ownership] };
  }
  if (input.trust !== "trusted") {
    return {
      eligible: false,
      reason:
        "No screenshot was kept: this page's content is not known to be safe to store, and a picture of it could carry " +
        "personal information that masking a field does not remove.",
    };
  }
  return { eligible: true };
}
