import { z } from "zod";

import type { Observation, Requirement, TestCase } from "./contracts.js";

/**
 * What ShipCheck can set out to do on a page. The commerce capabilities came
 * first and are unchanged; the generic ones below them are what makes a
 * library, a timetable or a booking form testable with the same engine.
 */
export const INTENTS = [
  // Commerce, as before.
  "coupon_cap",
  "coupon_drop",
  "delivery_charge",
  "catalogue_search",
  "sort_results",
  "filter_category",
  "cart_quantity",
  "duplicate_line",
  "field_validation",
  "responsive_layout",
  // Generic website capabilities.
  "navigate",
  "locate_content",
  "search_content",
  "filter_content",
  "verify_validation_message",
  "verify_control_state",
] as const;

export type Intent = (typeof INTENTS)[number];

/** The generic capabilities, which never assume a shop. */
export const GENERIC_INTENTS: readonly Intent[] = [
  "navigate",
  "locate_content",
  "search_content",
  "filter_content",
  "verify_validation_message",
  "verify_control_state",
  "responsive_layout",
];

/** What an intent needs from the page before it can even be attempted. */
export const INTENT_CAPABILITY: Readonly<Record<Intent, string>> = {
  coupon_cap: "a cart with a coupon field",
  coupon_drop: "a cart with a coupon field",
  delivery_charge: "a cart that shows a delivery charge",
  catalogue_search: "a search control over a list of products",
  sort_results: "a control that reorders the list",
  filter_category: "a control that narrows the list",
  cart_quantity: "a cart line with a quantity",
  duplicate_line: "a cart that shows its lines",
  field_validation: "a field that validates what is typed",
  responsive_layout: "a page that can be measured at a viewport",
  navigate: "a link or button that opens another page",
  locate_content: "content a reader can see on the page",
  search_content: "a search control over a list",
  filter_content: "a control that narrows or reorders a list",
  verify_validation_message: "a field that reports what is wrong",
  verify_control_state: "a control whose enabled state can be read",
};

/** How an intent was arrived at, so a reader can see why the agent did this. */
export interface IntentDerivation {
  readonly intent: Intent | null;
  /** 0 to 1. A rule match is confident; a weak signal is not. */
  readonly confidence: number;
  readonly reason: string;
  /** What the step is about: a term to search for, a page to open, a field. */
  readonly subject: string | null;
}

interface Rule {
  readonly intent: Intent;
  readonly when: RegExp;
  /** A rule only applies when these words are absent. */
  readonly unless?: RegExp;
  readonly confidence: number;
}

/**
 * Commerce first, in the order the engine has always used them, so an
 * e-commerce document derives exactly the intent it did before. The generic
 * rules below only see wording the commerce rules did not claim.
 */
const RULES: readonly Rule[] = [
  { intent: "coupon_drop", when: /coupon|promo|voucher|discount/u, confidence: 0.9 },
  { intent: "coupon_cap", when: /coupon|promo|voucher|discount/u, confidence: 0.9 },
  { intent: "field_validation", when: /(delivery|shipping).*(pincode|postcode)|(pincode|postcode).*(delivery|shipping)/u, confidence: 0.85 },
  { intent: "delivery_charge", when: /delivery charge|delivery costs|delivery is free|free delivery|shipping is free/u, confidence: 0.9 },
  { intent: "duplicate_line", when: /already in the cart|twice|one line/u, confidence: 0.85 },
  { intent: "cart_quantity", when: /quantity/u, confidence: 0.8 },
  { intent: "catalogue_search", when: /search/u, unless: /library|article|booking|timetable|recipe/u, confidence: 0.75 },
  { intent: "sort_results", when: /sort|cheapest|low to high|order by price/u, confidence: 0.8 },
  { intent: "filter_category", when: /categor/u, confidence: 0.75 },
  { intent: "field_validation", when: /email|pincode|postcode|valid|rejected|required/u, confidence: 0.7 },
  // Generic capabilities.
  { intent: "verify_validation_message", when: /error message|validation message|warns|shows an error|is rejected/u, confidence: 0.8 },
  { intent: "verify_control_state", when: /disabled|enabled|greyed out|cannot be pressed|is not clickable/u, confidence: 0.8 },
  { intent: "search_content", when: /search|look up|find a|query/u, confidence: 0.7 },
  { intent: "filter_content", when: /filter|narrow|refine|only show|sort|order by/u, confidence: 0.7 },
  // Opening something comes before seeing something: a requirement that says
  // a page opens is about the act, not about what is already on screen.
  {
    intent: "navigate",
    when: /open(?:s|ing)|navigat|goes to|go to|takes (?:you|the user) to|links? to|menu|tab/u,
    confidence: 0.7,
  },
  { intent: "locate_content", when: /shows|displays|is visible|appears|lists|contains/u, confidence: 0.6 },
];

/**
 * One typed intent from a requirement, with how certain the reading is. The
 * rules are wording-based and deterministic; where none fits, the answer is
 * null and the caller may ask a model for a structured proposal, which is then
 * validated against the page before anything is done with it.
 */
export function deriveIntentFrom(
  requirement: Requirement,
  testCase: TestCase,
  text: string,
): IntentDerivation {
  const lower = text.toLowerCase();
  if (requirement.category === "responsive" || testCase.viewport === "mobile") {
    return {
      intent: "responsive_layout",
      confidence: 0.9,
      reason: "The requirement is about layout at a viewport, which is measured rather than clicked.",
      subject: null,
    };
  }
  for (const rule of RULES) {
    if (!rule.when.test(lower)) continue;
    if (rule.unless?.test(lower) === true) continue;
    if (rule.intent === "coupon_drop" && !/no longer|removed|stops being met|drop/u.test(lower)) continue;
    if (rule.intent === "coupon_cap" && /no longer|removed|stops being met|drop/u.test(lower)) continue;
    return {
      intent: rule.intent,
      confidence: rule.confidence,
      reason: `The requirement's wording matches ${rule.intent.replace(/_/gu, " ")}.`,
      subject: subjectOf(text),
    };
  }
  return {
    intent: null,
    confidence: 0,
    reason: "No permitted capability matched the wording of this requirement.",
    subject: subjectOf(text),
  };
}

/**
 * What the step is about, taken from the document's own words: a quoted
 * phrase, a named page or section, or the thing a verb points at. Never
 * invented, and null where the document names nothing.
 */
export function subjectOf(text: string): string | null {
  const quoted = /[“"']([^“”"']{2,60})[”"']/u.exec(text);
  if (quoted?.[1] !== undefined) return quoted[1].trim();
  const named = /\b(?:the|a)\s+([A-Za-z][\w' -]{2,40}?)\s+(?:page|section|tab|screen|list|menu|results?)\b/iu.exec(text);
  if (named?.[1] !== undefined) return named[1].trim();
  const after = /\b(?:search(?:ing)? for|look up|filter by|sort by|opens?|shows?|displays?)\s+([A-Za-z][\w' -]{2,40})/iu.exec(text);
  if (after?.[1] !== undefined) return after[1].trim();
  return null;
}

/* ----------------------------------------------------------------------- */
/* Proposals from a model, and what it takes for one to be allowed           */
/* ----------------------------------------------------------------------- */

/**
 * The only shape a model may answer in. Anything else — prose, a different
 * schema, a control the page does not have — is rejected without being run.
 */
export const intentProposalSchema = z.object({
  intent: z.enum(INTENTS),
  /** Controls the model believes the step needs, by accessible name. */
  controls: z.array(z.string().max(120)).max(4).default([]),
  subject: z.string().max(120).optional(),
  /** One short sentence. Private reasoning is never stored. */
  rationale: z.string().max(240).optional(),
});

export type IntentProposal = z.infer<typeof intentProposalSchema>;

export type ProposalVerdict =
  | { readonly accepted: true; readonly proposal: IntentProposal; readonly note: string }
  | { readonly accepted: false; readonly reason: string };

export interface ProposalContext {
  readonly observation: Observation;
  readonly allowedActions: readonly string[];
  /** Intents this run is permitted to attempt at all. */
  readonly permitted: readonly Intent[];
  /** Actions still available in the budget; zero means nothing may be done. */
  readonly actionsLeft: number;
  /** Milliseconds left in the case; zero or less means nothing may be done. */
  readonly timeLeftMs: number;
}

/**
 * A proposal is data from a model, which is data from outside, so it is held
 * to the same bar as anything a page says: it must parse, name a capability
 * this run permits, and refer only to controls the page actually shows. It can
 * never decide a verdict — it only chooses which permitted step to try next.
 */
export function validateProposal(raw: unknown, context: ProposalContext): ProposalVerdict {
  if (context.actionsLeft <= 0 || context.timeLeftMs <= 0) {
    return { accepted: false, reason: "No action budget was left, so no proposal could be acted on." };
  }
  const parsed = intentProposalSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      accepted: false,
      reason: "The model's answer did not match the structure a proposal must have, so it was ignored.",
    };
  }
  const proposal = parsed.data;
  if (!context.permitted.includes(proposal.intent)) {
    return {
      accepted: false,
      reason: `“${proposal.intent}” is not a capability this run is allowed to attempt, so it was ignored.`,
    };
  }
  const names = new Set(
    [
      ...context.observation.roles.map((entry) => entry.name),
      ...context.observation.controls.map((control) => control.name),
    ].map((name) => name.trim().toLowerCase()),
  );
  const invented = proposal.controls.filter((name) => !names.has(name.trim().toLowerCase()));
  if (invented.length > 0) {
    return {
      accepted: false,
      reason: `The model named ${invented.map((name) => `“${name}”`).join(", ")}, which ${invented.length === 1 ? "is" : "are"} not on the page, so the proposal was ignored.`,
    };
  }
  return {
    accepted: true,
    proposal,
    note: `A model proposed ${proposal.intent.replace(/_/gu, " ")}, which was checked against the page and the approved rules before anything was done.`,
  };
}

/** What a model is given: never raw markup, never a credential, never a person. */
export interface ProposalRequest {
  readonly requirement: string;
  readonly expected: string;
  /** Accessible names only, capped, so no page content travels wholesale. */
  readonly controls: readonly string[];
  readonly headings: readonly string[];
  readonly permitted: readonly Intent[];
}

export interface IntentProposer {
  /** Answers with whatever the provider returned, parsed as JSON or not. */
  propose(request: ProposalRequest): Promise<unknown>;
}

/** The request for a page, holding it to names and headings alone. */
export function proposalRequestFor(
  requirement: Requirement,
  observation: Observation,
  permitted: readonly Intent[],
): ProposalRequest {
  return {
    requirement: requirement.text.slice(0, 400),
    expected: requirement.expected.slice(0, 400),
    controls: [
      ...new Set(
        [
          ...observation.controls.map((control) => control.name),
          ...observation.roles.filter((entry) => entry.role === "button" || entry.role === "link").map((entry) => entry.name),
        ]
          .map((name) => name.trim())
          .filter((name) => name !== ""),
      ),
    ].slice(0, 25),
    headings: (observation.headings ?? []).slice(0, 10),
    permitted,
  };
}
