import { z } from "zod";

import { ACTIONS, checkOrigin, checkTargetIsSafe, type ActionName, type ActionPolicy } from "./actions.js";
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
  "sort_content",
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
  "sort_content",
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
  sort_content: "a control that reorders a list",
  verify_validation_message: "a field that reports what is wrong",
  verify_control_state: "a control whose enabled state can be read",
};

/**
 * A plain-language gloss of what each generic capability *does*, written in the
 * verbs a requirement tends to use. Used only for semantic matching when no
 * deterministic rule fires: the requirement's wording is ranked against these
 * by meaning, so a paraphrase the rules do not spell out can still resolve to
 * the right capability — without a site-specific word anywhere in the list.
 */
export const GENERIC_INTENT_MEANINGS: Readonly<Partial<Record<Intent, string>>> = {
  navigate: "open, visit, reach or go to another page, screen, section, tab or link and arrive somewhere new",
  locate_content: "find, see, view or read a specific piece of information shown on a page",
  search_content: "search for, look up or find an item in a list by typing words into a search box",
  filter_content: "narrow, filter, limit, restrict or refine a list so it shows only matching items",
  sort_content: "sort, order, arrange or rank a list by a field such as date, name, price or relevance",
  verify_validation_message:
    "check the error, warning or validation message a form shows when the input is wrong",
  verify_control_state:
    "check whether a button or control is enabled, disabled, greyed out or changes state",
};

/**
 * Several plain-language descriptions of what each generic capability *does*,
 * each a different way a person might phrase that intent. One short gloss is a
 * noisy semantic anchor; a small set of varied phrasings covers far more of the
 * paraphrase space, so the closest phrasing lifts a genuine match's score and
 * widens its lead over the competing intents. These describe the *capability*
 * in the abstract — they are deliberately NOT drawn from any requirement,
 * fixture or evaluation sentence, and name no site, product or domain.
 */
export const GENERIC_INTENT_EXEMPLARS: Readonly<Partial<Record<Intent, readonly string[]>>> = {
  navigate: [
    "go to another page or screen",
    "open a link that leads somewhere new",
    "reach a section or area from the menu",
    "move to a different part of the site",
    "follow a link through to its destination page",
  ],
  locate_content: [
    "read the information shown on the page",
    "see the details described about an item",
    "find a specific piece of text that is displayed",
    "view the description or summary of something",
    "the information a reader needs is present and legible",
    "learn what something involves from what is written",
  ],
  search_content: [
    "type words into a search box to find something",
    "look up an item by entering its name",
    "search a list for a matching entry",
    "enter a query and get back matching results",
    "find an entry by searching for a few words",
  ],
  filter_content: [
    "narrow a list to only the matching items",
    "filter results down by a category or attribute",
    "restrict what is shown so unrelated items drop away",
    "refine the list to one chosen group",
    "show only the entries that belong to a selection",
    "pare the results down to a single kind",
  ],
  sort_content: [
    "arrange a list in order by a field",
    "sort the results by date, name or price",
    "rank items from newest to oldest",
    "order the entries by how recent they are",
    "reorder a list by a chosen attribute",
  ],
  verify_validation_message: [
    "an error message appears when the input is wrong",
    "the form warns about a missing or invalid field",
    "a validation message explains what needs fixing",
    "entering bad data brings up a correction prompt",
    "a required field that is left empty is called out",
  ],
  verify_control_state: [
    "a button stays switched off until a condition is met",
    "a control is greyed out or inactive for now",
    "an action becomes available only after a step is done",
    "a control is enabled or disabled depending on the state",
    "the submit control unlocks once the form is valid",
  ],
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
  /** A rule only applies when these words are present. */
  readonly requires?: RegExp;
  readonly confidence: number;
}

/**
 * Wording that shows the list on the page is a list of goods for sale. The
 * commerce capabilities check things only a shop has — a catalogue, a cart, a
 * price — so they ask for this before claiming a requirement. Without it,
 * "search jobs by title" was read as a catalogue check and the engine looked
 * for products on a jobs board.
 */
const COMMERCE_CONTEXT =
  /\b(?:product|products|catalogue|catalog|shop|store|storefront|cart|basket|bag|checkout|price|priced|pricing|sku|merchandise|stock|item for sale)\b/u;

/**
 * Commerce first, in the order the engine has always used them, so an
 * e-commerce document derives exactly the intent it did before. The generic
 * rules below only see wording the commerce rules did not claim.
 */
const RULES: readonly Rule[] = [
  { intent: "coupon_drop", when: /coupon|promo|voucher|discount|\bcode\b[^.]*\b\d{1,2}\s?(?:%|per ?cent)\s+off\b/u, confidence: 0.9 },
  // A code that takes a percentage off is a coupon, whatever the shop calls it.
  { intent: "coupon_cap", when: /coupon|promo|voucher|discount|\bcode\b[^.]*\b\d{1,2}\s?(?:%|per ?cent)\s+off\b/u, confidence: 0.9 },
  { intent: "field_validation", when: /(delivery|shipping).*(pincode|postcode)|(pincode|postcode).*(delivery|shipping)/u, confidence: 0.85 },
  { intent: "delivery_charge", when: /delivery charge|delivery costs|delivery is free|free delivery|shipping is free|\b(?:charged|charges?|costs?|pays?)\b[^\n]{0,30}?\bfor (?:delivery|shipping)\b|\b(?:delivery|shipping) (?:fees?|costs?|is charged)\b/u, confidence: 0.9 },
  { intent: "duplicate_line", when: /already in the cart|twice|one line/u, confidence: 0.85 },
  { intent: "cart_quantity", when: /quantity/u, requires: COMMERCE_CONTEXT, confidence: 0.8 },
  { intent: "catalogue_search", when: /search/u, requires: COMMERCE_CONTEXT, confidence: 0.75 },
  {
    intent: "sort_results",
    when: /sort|cheapest|low to high|order by price/u,
    requires: COMMERCE_CONTEXT,
    confidence: 0.8,
  },
  { intent: "filter_category", when: /categor/u, requires: COMMERCE_CONTEXT, confidence: 0.75 },
  // Field validation is about a field that checks what is TYPED into it. A
  // validation cue (valid/invalid/rejected/required/accepts) names it directly;
  // a field-name cue (email, pincode, postcode, zip) counts only in an entry or
  // validation context, so a post-action notification — "confirmed by email",
  // "emails a receipt", "sign up by email" — is NOT read as field validation.
  // It stays uninterpreted here and is judged honestly (unsupported / the
  // semantic layer), rather than mislabelled a form-field check.
  {
    intent: "field_validation",
    when: /\b(?:valid|invalid|validation|rejected|required|accepts?)\b|\b(?:enter(?:ed)?|type[ds]?|input|provided?|field|blank|empty)\b[^.]{0,40}\b(?:e-?mail|pin ?code|post ?code|zip)\b|\b(?:e-?mail|pin ?code|post ?code|zip)\b[^.]{0,40}\b(?:field|format|address|blank|empty)\b/u,
    confidence: 0.7,
  },
  // Generic capabilities.
  { intent: "verify_validation_message", when: /error message|validation message|warns|shows an error|is rejected/u, confidence: 0.8 },
  { intent: "verify_control_state", when: /disabled|enabled|greyed out|cannot be pressed|is not clickable/u, confidence: 0.8 },
  { intent: "search_content", when: /search|look up|find a|query/u, confidence: 0.7 },
  // Narrowing a list is often written without the word "filter": "choosing a
  // city shows only the roles in that city" is a filter, and reading it as a
  // content check meant the engine answered it by finding the word "city" on
  // the page and calling the requirement satisfied, missing a real defect.
  {
    intent: "filter_content",
    when: /(?:choos(?:e|es|ing)|select(?:s|ing)?|pick(?:s|ing)?|filter(?:s|ing)?|set(?:s|ting)?)\b[^.]*\bonly\b/u,
    confidence: 0.8,
  },
  // Opening something comes before seeing something: a requirement that says
  // a page opens is about the act, not about what is already on screen.
  {
    intent: "navigate",
    when: /open(?:s|ing)|navigat|goes to|go to|takes (?:you|the user) to|links? to|menu|tab/u,
    confidence: 0.7,
  },
  // Reordering a list is its own capability: "sort by newest first" is judged
  // on the order of the items, not on which items are shown. It is read before
  // the filter rule, which would otherwise claim the word "sort".
  {
    intent: "sort_content",
    when: /\bsort(?:s|ing|ed)?\b|order(?:s|ed|ing)? (?:by|the list)|\b(?:newest|oldest|most recent|alphabetical|a to z|z to a)\b/u,
    confidence: 0.75,
  },
  // Explicit filter verbs are a clear enough cue to resolve without AI review.
  { intent: "filter_content", when: /filter|narrow|refine|only show|order by/u, confidence: 0.8 },
  { intent: "locate_content", when: /\b(?:shows|shown|displays|displayed|visible|appears?|lists?|listed|contains?)\b|once (?:the )?\w+ (?:has )?loaded/u, confidence: 0.6 },
];

/**
 * One typed intent from a requirement, with how certain the reading is. The
 * rules are wording-based and deterministic; where none fits, the answer is
 * null and the caller may ask a model for a structured proposal, which is then
 * validated against the page before anything is done with it.
 */
/**
 * Whether a requirement's text is genuinely about layout at a viewport — the
 * only thing a no-sideways-overflow measurement can verify. Behaviour, value
 * and validation claims are not, even when the extractor filed them under the
 * responsive category.
 */
const LAYOUT_CLAIM =
  /\b(?:layout|responsive|viewport|breakpoint)\b|(?:horizontal|sideways|side-to-side)\s+(?:scroll|overflow)|(?:without|no)\s+(?:horizontal|sideways)\s+scroll|scrolls?\s+sideways|(?:on|at|for|in)\s+(?:a\s+)?(?:mobile|phone|tablet|desktop)\b|(?:mobile|phone|tablet)\s+(?:screen|view|layout|device|width)|\b(?:stacks?|stacked|wraps?|wrapped|reflows?|collapses?|collapsed)\b|fits?\b[^.]*\bscreen|adapts?\b[^.]*\b(?:screen|width|size)/u;
export function readsAsLayoutClaim(lower: string): boolean {
  return LAYOUT_CLAIM.test(lower);
}

export function deriveIntentFrom(
  requirement: Requirement,
  testCase: TestCase,
  text: string,
): IntentDerivation {
  const lower = text.toLowerCase();
  // What a case checks and the screen size it is checked at are two different
  // things. A search requirement run at a phone's width is still a search
  // requirement: running it on a narrow screen must not turn it into a
  // measurement of the layout, or the search is never actually exercised.
  //
  // The requirement's category is only trusted to mean "a layout measurement"
  // when the requirement's own words are about layout — fitting a screen, not
  // scrolling sideways, stacking, wrapping, a menu collapsing. A rule the
  // extractor filed under "responsive" whose text is really a behaviour, value
  // or validation claim ("the form refuses a number that does not start with
  // 07", "a number moves within 1 working day") must NOT be run as a layout
  // check and passed on no-overflow alone: that is a false pass, because the
  // verdict never verified what the requirement actually states. Such a rule
  // falls through to the ordinary wording rules, and if none fits it stays
  // unresolved for the semantic/model layer, which is honest.
  if (requirement.category === "responsive" && readsAsLayoutClaim(lower)) {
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
    if (rule.requires !== undefined && !rule.requires.test(lower)) continue;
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
  // What is acted on comes before what is then expected to happen. Without
  // this, "Opening a role shows the salary range" was read as being about the
  // salary range, so the engine looked for a link called that, pressed the
  // nearest thing it could find, and then blamed the page for going somewhere
  // else. The object of the action is what gets pressed.
  const acted =
    /\b(?:open(?:ing|s)?|press(?:ing|es)?|click(?:ing|s)?|select(?:ing|s)?|choos(?:ing|es)?|chose|view(?:ing|s)?|follow(?:ing|s)?)\s+(?:a|an|the)?\s*([A-Za-z][\w' -]{2,40}?)(?=\s+(?:shows?|displays?|lists?|opens?|reveals?|takes?|goes?|arrives?|leaves?|removes?|keeps?|stays?|remain(?:s|ing)?|becomes?|appears?|is|are|must|should|will|from|in|on|with|and|,|\.|$))/iu.exec(
      text,
    );
  if (acted?.[1] !== undefined) {
    // "Opening the Events page" is about the thing called "Events": the kind
    // of thing it is ("page", "tab") is not part of the control's name.
    return acted[1].trim().replace(/\s+(?:page|section|tab|screen|view)$/iu, "").trim();
  }
  // A control is often named by what is written on it: "the send button",
  // "the email field". The word before the kind of control is its name.
  const control =
    /\b(?:the|a|an)?\s*([A-Za-z][\w' -]{1,30}?)\s+(?:button|link|field|box|checkbox|toggle|switch|tab|control)\b/iu.exec(
      text,
    );
  if (control?.[1] !== undefined) return control[1].trim();
  const named = /\b(?:the|a)\s+([A-Za-z][\w' -]{2,40}?)\s+(?:page|section|tab|screen|list|menu|results?)\b/iu.exec(text);
  if (named?.[1] !== undefined) return named[1].trim();
  const after = /\b(?:search(?:ing)? for|look up|filter by|sort by|opens?|shows?|displays?)\s+([A-Za-z][\w' -]{2,40})/iu.exec(text);
  if (after?.[1] !== undefined) return after[1].trim();
  return null;
}

/**
 * What a requirement says should be on screen once the action has been taken:
 * the part after "shows", "displays", "lists" or "reveals". A requirement of
 * the form "opening X shows Y" names two things, and reading only the first
 * leaves the engine unable to tell whether it arrived anywhere.
 */
export function revealedBy(text: string): string | null {
  // "the filtered list shows that course's level" contains the word "list",
  // which is also one of these verbs. Taking the first match read "list" as
  // the verb and "shows that course" as the thing to find, so every match is
  // considered and one whose object is itself a verb is passed over.
  const pattern =
    /\b(shows?|displays?|lists?|reveals?|contains?|includes?)\s+(?:a|an|the|that|its)?\s*([A-Za-z][\w'’ -]{2,60})/giu;
  let found: string | undefined;
  for (const match of text.matchAll(pattern)) {
    let object = match[2]?.trim();
    if (object === undefined || object === "") continue;
    // The object itself can begin with the real verb, because one of these
    // words is also an ordinary noun: "the filtered list shows that course's
    // level" matches on "list" and captures "shows that course's level".
    object = object
      .replace(/^(?:shows?|displays?|lists?|reveals?|contains?|includes?)\s+/iu, "")
      .replace(/^(?:a|an|the|that|its)\s+/iu, "")
      .trim();
    if (object === "") continue;
    found = object;
    break;
  }
  if (found === undefined || found === "") return null;
  // Where the fields were flattened without sentence breaks, the capture can
  // run on into the next clause. Cut it at an embedded reveal verb — a new
  // "shows"/"lists" begins a new clause — and cap it to a short noun phrase,
  // so "salary A role's detail shows its salary" becomes "salary".
  found = (found.split(/\b(?:shows?|displays?|lists?|reveals?|contains?|includes?)\b/iu)[0] ?? found).trim();
  found = found.split(/\s+/u).slice(0, 5).join(" ");
  // Strip a trailing clause that points back at the subject rather than
  // naming something on the page: "the salary range for that role".
  const cleaned = found
    .replace(/\s+(?:for|of|on|in|about) (?:that|this|the) [\w'’ -]+$/iu, "")
    .replace(/[’'][a-z]+$/iu, "")
    .trim();
  return cleaned === "" ? null : cleaned;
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
  /** The approval this run is bound to: its origin and its action list. */
  readonly policy: ActionPolicy;
  /** Intents this run is permitted to attempt at all. */
  readonly permitted: readonly Intent[];
  /**
   * The requirement this case was approved for, in the approver's own words.
   * A proposal that is about something else on the page is refused, however
   * well formed it is: an easier objective is not this case's objective.
   */
  readonly objective: string;
  /** Steps the plan permits for this case, where the plan named any. */
  readonly allowedSteps?: readonly string[];
  /** Steps still available in this attempt's own budget, not its recoveries. */
  readonly actionsLeft: number;
  /** Milliseconds left in the case; zero or less means nothing may be done. */
  readonly timeLeftMs: number;
}

/**
 * The approved actions each capability needs before it can be attempted. A
 * proposal whose capability needs an action this run was not approved for is
 * refused, so a model can never widen the approval it was given.
 */
/**
 * Words a plan uses for "do something here", as opposed to naming the action
 * itself. A plan that holds none of these, and names no action either, is a
 * plan to look and compare, and nothing may be pressed under it.
 */
const ACTING_STEPS = new Set([
  "act",
  "action",
  "interact",
  "press",
  "click",
  "choose",
  "select",
  "fill",
  "type",
  "search",
  "apply",
]);

/**
 * The control roles each capability can actually be carried out with. A model
 * may name a real, enabled, safe control and still be naming the wrong kind of
 * thing: a link is not a filter, and a filter is not a search box. An empty
 * list means the capability presses nothing, so no control is appropriate.
 */
export const INTENT_ROLES: Readonly<Record<Intent, readonly string[]>> = {
  coupon_cap: ["textbox", "button", "searchbox"],
  coupon_drop: ["textbox", "button", "searchbox", "spinbutton"],
  delivery_charge: ["textbox", "button", "combobox"],
  catalogue_search: ["searchbox", "textbox", "button"],
  sort_results: ["combobox", "listbox", "button", "radio"],
  filter_category: ["combobox", "listbox", "checkbox", "radio", "button", "link"],
  cart_quantity: ["spinbutton", "textbox", "button"],
  duplicate_line: ["button"],
  field_validation: ["textbox", "searchbox", "combobox", "button"],
  responsive_layout: [],
  navigate: ["link", "button"],
  locate_content: [],
  search_content: ["searchbox", "textbox", "button"],
  filter_content: ["combobox", "listbox", "checkbox", "radio", "button"],
  sort_content: ["combobox", "listbox", "button", "radio"],
  verify_validation_message: ["textbox", "searchbox", "combobox", "button"],
  verify_control_state: ["button", "link", "checkbox", "combobox", "textbox", "searchbox", "spinbutton", "radio"],
};

export const INTENT_ACTIONS: Readonly<Record<Intent, readonly ActionName[]>> = {
  coupon_cap: ["observe", "add_to_cart", "apply_coupon"],
  coupon_drop: ["observe", "add_to_cart", "apply_coupon", "set_quantity"],
  delivery_charge: ["observe", "add_to_cart", "check_delivery"],
  catalogue_search: ["observe", "search_catalogue"],
  sort_results: ["observe", "sort_results"],
  filter_category: ["observe", "filter_category"],
  cart_quantity: ["observe", "add_to_cart", "set_quantity"],
  duplicate_line: ["observe", "add_to_cart"],
  field_validation: ["observe", "fill_field"],
  responsive_layout: ["observe", "measure_layout"],
  navigate: ["observe", "open_product"],
  locate_content: ["observe"],
  search_content: ["observe", "search_catalogue"],
  filter_content: ["observe", "filter_category"],
  sort_content: ["observe", "sort_results"],
  verify_validation_message: ["observe", "fill_field"],
  verify_control_state: ["observe"],
};

/** Words too common to tell one objective from another. */
const COMMON = new Set([
  "page",
  "pages",
  "site",
  "user",
  "users",
  "shows",
  "show",
  "shown",
  "that",
  "this",
  "with",
  "when",
  "then",
  "from",
  "they",
  "their",
  "there",
  "visible",
  "content",
  "button",
  "field",
  "value",
  "after",
  "before",
  "where",
  "which",
  "while",
  "about",
]);

/** The words that actually identify what a sentence is about. */
function significantWords(text: string): readonly string[] {
  return [
    ...new Set(
      text
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter((word) => word.length >= 4 && !COMMON.has(word)),
    ),
  ];
}

/**
 * Whether a proposed subject is about the approved objective. Every word that
 * identifies the subject has to be in the requirement the approver read; a
 * subject drawn from somewhere else on the page is a different objective, and
 * answering it would report a pass for a requirement nobody tested.
 */
export function subjectMatchesObjective(subject: string, objective: string): boolean {
  const wanted = subject.trim().toLowerCase();
  if (wanted === "") return false;
  const words = significantWords(subject);
  if (words.length === 0) {
    // A short subject carries no word long enough to weigh — "XL", "4K", "€".
    // It is legitimate where the requirement itself says it, and is checked
    // literally rather than waved through: a subject that identifies nothing
    // was being accepted as relevant to everything.
    return new RegExp(`(^|[^\\p{L}\\p{N}])${wanted.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}([^\\p{L}\\p{N}]|$)`, "iu").test(
      objective,
    );
  }
  const inObjective = new Set(significantWords(objective));
  return words.every((word) => inObjective.has(word));
}

/**
 * A proposal is data from a model, which is data from outside, so it is held
 * to the same bar as anything a page says: it must parse, name a capability
 * this run permits, and refer only to controls the page actually shows. It can
 * never decide a verdict — it only chooses which permitted step to try next.
 */
export function validateProposal(raw: unknown, context: ProposalContext): ProposalVerdict {
  // Budget first: a proposal that could not be acted on is not worth reading.
  if (context.actionsLeft <= 0) {
    return { accepted: false, reason: "No action budget was left, so no proposal could be acted on." };
  }
  if (context.timeLeftMs <= 0) {
    return { accepted: false, reason: "No time was left in this case, so no proposal could be acted on." };
  }

  // The page it describes has to be the page this run is allowed to be on.
  const offOrigin = checkOrigin(context.policy, context.observation.origin);
  if (offOrigin !== null) {
    return {
      accepted: false,
      reason: `The page observed is outside the approved origin, so no proposal about it was acted on.`,
    };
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

  // The approval, not the model, decides which actions may be taken.
  const needed = INTENT_ACTIONS[proposal.intent];
  const missing = needed.filter((action) => !context.policy.allowedActions.includes(action));
  if (missing.length > 0) {
    return {
      accepted: false,
      reason:
        `“${proposal.intent}” needs ${missing.map((action) => `“${action}”`).join(", ")}, ` +
        `which this run was not approved for, so it was ignored.`,
    };
  }
  // The plan's own steps, where it named any. A plan writes them either as
  // action names or as the shape of a pass ("observe, act, observe, compare"),
  // so both are honoured: named actions bound the proposal exactly, and a plan
  // with no acting step at all permits nothing but looking.
  const steps = (context.allowedSteps ?? []).map((step) => step.trim().toLowerCase());
  if (steps.length > 0) {
    const named = steps.filter(
      (step): step is ActionName =>
        (ACTIONS as readonly string[]).includes(step) && step !== "observe",
    );
    const acting = steps.some((step) => ACTING_STEPS.has(step));
    const wanted = needed.filter((action) => action !== "observe");
    const outside =
      named.length > 0
        ? wanted.filter((action) => !named.includes(action))
        : acting
          ? []
          : wanted;
    if (outside.length > 0) {
      return {
        accepted: false,
        reason:
          `“${proposal.intent}” needs ${outside.map((action) => `“${action}”`).join(", ")}, ` +
          `which the approved plan did not list for this case, so it was ignored.`,
      };
    }
  }

  // Controls are checked against what a person can actually see and use.
  const seen = new Map<string, { readonly role: string; readonly name: string }>();
  for (const entry of [...context.observation.roles, ...context.observation.controls]) {
    seen.set(entry.name.trim().toLowerCase(), { role: entry.role, name: entry.name });
  }
  const invented = proposal.controls.filter((name) => !seen.has(name.trim().toLowerCase()));
  if (invented.length > 0) {
    return {
      accepted: false,
      reason: `The model named ${invented.map((name) => `“${name}”`).join(", ")}, which ${invented.length === 1 ? "is" : "are"} not on the page, so the proposal was ignored.`,
    };
  }
  const disabled = context.observation.disabledControls ?? [];
  const unusable = proposal.controls.filter((name) =>
    disabled.some((entry) => entry.trim().toLowerCase() === name.trim().toLowerCase()),
  );
  if (unusable.length > 0) {
    return {
      accepted: false,
      reason: `${unusable.map((name) => `“${name}”`).join(", ")} cannot be used on this page right now, so the proposal was ignored.`,
    };
  }
  // A control has to be the kind of thing the capability needs. A real,
  // enabled, safe control of the wrong kind is still the wrong control, even
  // where the subject the model named is exactly the right one.
  const roles = INTENT_ROLES[proposal.intent];
  if (roles.length > 0) {
    for (const name of proposal.controls) {
      const role = seen.get(name.trim().toLowerCase())?.role ?? "";
      if (!roles.includes(role)) {
        return {
          accepted: false,
          reason:
            `“${name}” is a ${role === "" ? "control of an unknown kind" : role} and ` +
            `“${proposal.intent}” needs ${roles.slice(0, 3).join(", ")}, so the proposal was ignored.`,
        };
      }
    }
  } else if (proposal.controls.length > 0) {
    return {
      accepted: false,
      reason: `“${proposal.intent}” presses nothing, so naming a control for it was ignored.`,
    };
  }

  // Nothing that takes a credential or a payment is ever proposed into use.
  for (const name of proposal.controls) {
    const unsafe = checkTargetIsSafe({ role: seen.get(name.trim().toLowerCase())?.role ?? "button", name });
    if (unsafe !== null) {
      return {
        accepted: false,
        reason: `“${name}” is a control ShipCheck never touches, so the proposal was ignored.`,
      };
    }
  }

  // The objective is the approver's, not the model's. A subject taken from
  // elsewhere on the page would answer a requirement nobody approved.
  if (proposal.subject !== undefined && !subjectMatchesObjective(proposal.subject, context.objective)) {
    return {
      accepted: false,
      reason:
        `The model proposed working on “${proposal.subject}”, which the approved requirement does not mention, ` +
        `so the proposal was ignored.`,
    };
  }

  return {
    accepted: true,
    proposal,
    note: `A model proposed ${proposal.intent.replace(/_/gu, " ")}, which was checked against the page, the approved actions and the approved requirement before anything was done.`,
  };
}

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
  /**
   * Asked only when every rule-based recovery is spent: which ONE of the safe
   * moves the engine listed should be tried next. Optional; a proposer without
   * it leaves recovery deterministic.
   */
  proposeRecovery?(request: RecoveryRequest): Promise<unknown>;
}

/** One safe move the engine found on the page, already checked against the safety gate. */
export interface RecoveryOption {
  readonly id: string;
  readonly move: "open_link" | "open_section" | "wait";
  /** The control's accessible name, exactly as the page gives it. Empty for a wait. */
  readonly name: string;
  readonly role: string;
}

/** What a model is told when it is asked to choose a recovery: names and headings, never page text. */
export interface RecoveryRequest {
  readonly requirement: string;
  readonly expected: string;
  /** Why the last pass stopped, in the engine's own words. */
  readonly stoppedBecause: string;
  readonly headings: readonly string[];
  readonly options: readonly RecoveryOption[];
}

/**
 * A model's recovery answer is accepted only as the id of one option the
 * engine itself listed. It cannot name a control, a page or a value of its
 * own, cannot widen what is safe, and says nothing about the verdict.
 */
export function validateRecoveryChoice(
  answer: unknown,
  request: RecoveryRequest,
): { readonly accepted: true; readonly option: RecoveryOption; readonly why: string } | { readonly accepted: false; readonly reason: string } {
  if (typeof answer !== "object" || answer === null) return { accepted: false, reason: "The model gave no structured answer, so no move was taken on its word." };
  const record = answer as Record<string, unknown>;
  const choice = typeof record["choice"] === "string" ? record["choice"].trim() : "";
  const option = request.options.find((entry) => entry.id === choice);
  if (option === undefined) return { accepted: false, reason: `The model chose “${choice.slice(0, 40)}”, which is not one of the moves offered, so it was ignored.` };
  if (option.move !== "wait" && checkTargetIsSafe({ role: option.role, name: option.name }) !== null) {
    return { accepted: false, reason: `“${option.name}” is a control ShipCheck never touches, so the choice was ignored.` };
  }
  const why = typeof record["why"] === "string" ? record["why"].replace(/\s+/gu, " ").trim().slice(0, 200) : "";
  return { accepted: true, option, why };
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
