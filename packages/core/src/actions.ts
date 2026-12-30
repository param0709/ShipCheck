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

/** A field or control that would take a credential or a payment is never touched. */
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
