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
  safe = safe.replace(new RegExp(`(?:${keys})\\s*[=:]\\s*"?[^\\s"&,;)]+`, "giu"), "(redacted)");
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
 * How many passes a case took, split by what each pass was. One initial pass,
 * then recoveries, then at most one confirmation repeat: the three always add
 * up to the total, so no screen can disagree with another about them.
 */
export function attemptCounts(attempts: readonly { readonly kind: string }[]): {
  readonly total: number;
  readonly initial: number;
  readonly recoveries: number;
  readonly confirmations: number;
} {
  return {
    total: attempts.length,
    initial: attempts.filter((entry) => entry.kind === "initial").length,
    recoveries: attempts.filter((entry) => entry.kind === "recovery").length,
    confirmations: attempts.filter((entry) => entry.kind === "confirmation").length,
  };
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
