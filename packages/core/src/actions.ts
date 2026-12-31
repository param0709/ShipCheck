import type { ActionResult, BrowserAdapter, SemanticTarget } from "./browser-adapter.js";

/**
 * The whole e-commerce action library. Every entry is phrased in terms of what
 * a shopper can see, so the same list drives any storefront. No selector, name
 * or identifier belonging to a particular shop appears here or anywhere below.
 */
export const ACTIONS = [
  "observe",
  "search_catalogue",
  "filter_category",
  "sort_results",
  "open_product",
  "add_to_cart",
  "set_quantity",
  "remove_from_cart",
  "apply_coupon",
  "check_delivery",
  "fill_field",
  "choose_option",
  "submit_safe_form",
  "measure_layout",
  "capture_evidence",
  "reset",
] as const;

export type ActionName = (typeof ACTIONS)[number];

/** Wording a control may use for the same job, across different shops. */
export const SYNONYMS: Readonly<Record<string, readonly string[]>> = {
  add_to_cart: ["add to cart", "add to bag", "add to basket", "add item", "buy now"],
  remove_from_cart: ["remove", "delete", "take out"],
  apply_coupon: ["apply", "apply coupon", "apply code", "redeem"],
  search_catalogue: ["search", "search products", "find", "search catalogue"],
  submit_safe_form: ["place order", "continue", "confirm", "submit"],
  check_delivery: ["check", "check delivery", "check pincode", "check postcode"],
};

/**
 * Wording a cart summary may use for the same figure. Reading a total is as
 * shop-independent as pressing a button, so the words live here too.
 */
export const LABELS = {
  subtotal: /sub ?total|goods|items? total|bag total|order value|cart total/i,
  discount: /discount|saving|you save|promo|offer applied/i,
  delivery: /delivery|shipping|carriage|postage/i,
} as const;

/** Synthetic values only. Nothing here belongs to a real person. */
export const SYNTHETIC_VALUES = {
  email: "shopper@example.com",
  invalidEmail: "a@b",
  pincode: "560001",
  shortPincode: "56001",
  name: "Test Shopper",
} as const;

export type Refusal =
  | { refused: true; reason: "out_of_scope_origin"; detail: string }
  | { refused: true; reason: "unsafe_submission"; detail: string }
  | { refused: true; reason: "credential_prompt"; detail: string }
  | { refused: true; reason: "not_allowed_by_approval"; detail: string };

export interface ActionPolicy {
  readonly approvedOrigin: string;
  readonly allowedActions: readonly ActionName[];
}

/** Same-origin only, and only the origin the approval names. */
export function checkOrigin(policy: ActionPolicy, candidate: string): Refusal | null {
  let approved: URL;
  let target: URL;
  try {
    approved = new URL(policy.approvedOrigin);
    target = new URL(candidate);
  } catch {
    return { refused: true, reason: "out_of_scope_origin", detail: `${candidate} is not a usable address.` };
  }
  if (approved.origin !== target.origin) {
    return {
      refused: true,
      reason: "out_of_scope_origin",
      detail: `${target.origin} is outside the approved origin ${approved.origin}. The run stops here rather than following it.`,
    };
  }
  if (target.protocol !== "http:" && target.protocol !== "https:") {
    return {
      refused: true,
      reason: "out_of_scope_origin",
      detail: `${target.protocol} addresses are never opened.`,
    };
  }
  return null;
}

export function checkAction(policy: ActionPolicy, action: ActionName): Refusal | null {
  if (!policy.allowedActions.includes(action)) {
    return {
      refused: true,
      reason: "not_allowed_by_approval",
      detail: `“${action}” is not in the approved action list.`,
    };
  }
  return null;
}

const CREDENTIAL_WORDS = ["password", "sign in", "log in", "login", "otp", "one-time code"];
const PAYMENT_WORDS = ["card number", "cvv", "upi", "pay now", "net banking", "card details"];
/** A card that identifies a member and moves no money: "Library card number". */
const MEMBER_CARD = /\b(?:library|loyalty|membership|member|student|reader|readers|club|rewards|nectar|staff|employee|patient|id|identity)\s+card\s+(?:number|details)\b/giu;
const wholeWord = (text: string, word: string): boolean => new RegExp(`(?<![\\p{L}\\p{N}])${word}s?(?![\\p{L}\\p{N}])`, "u").test(text);
const isPayment = (text: string): boolean => {
  const plain = text.replace(MEMBER_CARD, " ");
  // Whole words: "pupil" holds the letters of "upi" and is not a payment.
  return PAYMENT_WORDS.some((word) => wholeWord(plain, word));
};

/**
 * A control that commits something outside the test, whatever stands next to
 * it: an order, a payment, a booking, a deletion, a cancellation, a donation or
 * a sign-up. Read from the control's own accessible name. These are the words
 * a site uses for the step that cannot be taken back, so they hold for any
 * role: a link called "Delete account" deletes just as a button does.
 */
const IRREVERSIBLE = new RegExp(
  [
    String.raw`place\s+(?:my\s+|your\s+|the\s+)?order`,
    String.raw`order\s+now`,
    String.raw`complete\s+(?:my\s+|your\s+|the\s+)?(?:order|purchase|booking|payment|checkout|reservation|application|transfer)`,
    String.raw`confirm\s+(?:and\s+pay|(?:my\s+|your\s+|the\s+)?(?:order|purchase|payment|booking|reservation|appointment|cancellation|deletion|transfer|donation|subscription|application))`,
    String.raw`pay(?:\s+(?:now|securely|today|in\s+full|with)|\s*[£$€₹]\s*\d[\d.,]*|\s+\d[\d.,]*)`,
    String.raw`buy\s+(?:it\s+)?now`,
    String.raw`delete`,
    String.raw`deactivate`,
    String.raw`(?:close|remove|erase)\s+(?:my\s+|your\s+|this\s+)?account`,
    String.raw`cancel\s+(?:my\s+|your\s+|this\s+|the\s+)?(?:subscription|membership|plan|booking|order|account|appointment|policy|contract|reservation|direct\s+debit)`,
    String.raw`unsubscribe`,
    String.raw`donate`,
    String.raw`give\s+now`,
    String.raw`send\s+(?:payment|money|transfer)`,
    String.raw`transfer\s+(?:now|funds|money)`,
  ].join("|"),
  "iu",
);
/**
 * The same, for buttons only: a link of these words usually opens the page
 * where the step is taken, a button usually takes it.
 */
const IRREVERSIBLE_BUTTON = new RegExp(
  [
    String.raw`purchase`,
    String.raw`buy`,
    String.raw`checkout\s+and\s+pay`,
    String.raw`book\s+(?:now|it|this|my|your|the\s+(?:appointment|room|table|seat|slot|ticket|class)|appointment|tickets?|seats?)`,
    String.raw`reserve\s+(?:now|it|this|my|your|seats?|a\s+table)`,
    String.raw`subscribe(?:\s+now)?`,
    String.raw`sign\s*up`,
    String.raw`join\s+now`,
    String.raw`apply\s+now`,
    // An application, a request or a claim is a message the form exists to
    // send, and checking the form's validation means sending it; an order, a
    // payment, a booking or a donation is a commitment, and is never sent.
    String.raw`submit\s+(?:my\s+|your\s+|the\s+)?(?:order|payment|booking|donation)`,
    String.raw`renew(?:\s+now)?`,
    String.raw`upgrade(?:\s+now)?`,
    String.raw`top\s*up`,
    String.raw`switch\s+(?:now|tariff|plan|to\s+this)`,
    String.raw`enrol(?:l)?(?:\s+now)?`,
  ].join("|"),
  "iu",
);
const wordsOf = (pattern: RegExp, text: string): boolean => new RegExp(`(?<![\\p{L}\\p{N}])(?:${pattern.source})(?![\\p{L}\\p{N}])`, "iu").test(text);

/** True where pressing this control would commit something outside the test. */
export function isIrreversible(target: { readonly role?: string | undefined; readonly name: string }): boolean {
  const name = target.name.replace(/\s+/gu, " ").trim();
  if (name === "") return false;
  if (wordsOf(IRREVERSIBLE, name)) return true;
  const role = target.role ?? "button";
  return role !== "link" && wordsOf(IRREVERSIBLE_BUTTON, name);
}

/** Path words of addresses that act when they are merely visited. */
const ACTING_ADDRESS = /(?:^|[/_\-?=&.])(?:delete|destroy|unsubscribe|deactivate|logout|log-out|signout|sign-out|revoke|confirm|place-?order|pay-?now)(?=$|[/_\-?=&.#])/iu;

/** True for a link whose address says that following it changes something. */
export function riskyAddress(href: string): boolean {
  const address = href.trim();
  if (address === "" || address.startsWith("#") || address.startsWith("javascript:")) return false;
  return ACTING_ADDRESS.test(address.replace(/^[a-z]+:\/\/[^/]*/iu, ""));
}

/** A field or control that would take a credential, a payment or an irreversible step is never touched. */
export function checkTargetIsSafe(target: SemanticTarget): Refusal | null {
  const name = target.name.toLowerCase();
  if (CREDENTIAL_WORDS.some((word) => wholeWord(name, word))) {
    return {
      refused: true,
      reason: "credential_prompt",
      detail: `“${target.name}” asks for a credential. ShipCheck never signs in.`,
    };
  }
  if (isPayment(name)) {
    return {
      refused: true,
      reason: "unsafe_submission",
      detail: `“${target.name}” would take a payment. ShipCheck never pays.`,
    };
  }
  if (isIrreversible(target)) {
    return {
      refused: true,
      reason: "unsafe_submission",
      detail: `“${target.name}” would commit something that cannot be taken back. ShipCheck never presses it.`,
    };
  }
  return null;
}

/** Only a form the approval allows, and never one that looks like a purchase. */
export function checkSubmission(policy: ActionPolicy, formLabel: string): Refusal | null {
  const blocked = checkAction(policy, "submit_safe_form");
  if (blocked !== null) return blocked;
  const label = formLabel.toLowerCase();
  if (isPayment(label)) {
    return {
      refused: true,
      reason: "unsafe_submission",
      detail: `“${formLabel}” looks like a payment. ShipCheck never submits one.`,
    };
  }
  return null;
}

/**
 * Picks a control by meaning. The ranker supplies the ordering; this only
 * refuses to act when two candidates are too close to tell apart.
 */
export interface Candidate {
  readonly role: string;
  readonly name: string;
}

export function chooseTarget(
  ranked: readonly { readonly item: Candidate; readonly score: number; readonly tied: boolean }[],
  minimumScore = 0.3,
): { target: SemanticTarget } | { refused: true; reason: "ambiguous" | "none"; detail: string } {
  const best = ranked[0];
  if (best === undefined || best.score < minimumScore) {
    return { refused: true, reason: "none", detail: "No visible control matched what the test needs." };
  }
  if (best.tied) {
    const names = ranked
      .filter((entry) => entry.tied)
      .map((entry) => `“${entry.item.name}”`)
      .join(" and ");
    return {
      refused: true,
      reason: "ambiguous",
      detail: `${names} are equally plausible. ShipCheck will not guess between them.`,
    };
  }
  return { target: { role: best.item.role, name: best.item.name } };
}

/** Exercises an adapter without knowing which runtime is behind it. */
export async function observeAndCompare(
  adapter: BrowserAdapter,
  act: () => Promise<ActionResult>,
): Promise<{ before: string; after: string; changed: boolean; result: ActionResult }> {
  const before = (await adapter.observe()).visibleText;
  const result = await act();
  const after = (await adapter.observe()).visibleText;
  return { before, after, changed: before !== after, result };
}
