import { checkSubmission, checkTargetIsSafe, type ActionPolicy } from "./actions.js";
import type { Observation } from "./contracts.js";
import type { PageButton, PageInput } from "./page-facts.js";

/**
 * Which button sends a typed coupon code, decided on evidence and nothing else.
 *
 * Standing next to the field is not evidence. A cart puts "Place order",
 * "Subscribe" and "Empty cart" beside a coupon field as readily as "Apply", and
 * pressing one of those does something nobody approved. So a button is pressed
 * only where the page itself says what it is for:
 *
 * - its own words say it takes a code ("Apply coupon", "Redeem voucher"); or
 * - its words say only "Apply" or "Redeem", and it is the button this very
 *   field is followed by, in the same form where there are forms; or
 * - its words are neutral ("Go", "OK"), and it is the submit button of a form
 *   that holds this field and no other, so sending it can only send the code.
 *
 * Position is used for one thing: to tell apart two buttons that have each
 * already shown what they are for. Whatever passes is then held to the rules
 * every submission is held to, and a button that would send a form holding a
 * payment or a password is refused whatever it is called.
 */

const NOUN = "(?:coupon|promo(?:tion(?:al)?)?|voucher|discount|offer|code)";
const PURPOSE = new RegExp(
  `^(?:apply|redeem|use|add|claim|activate|submit|validate|check|enter)(?: (?:my|your|this|the|a|an))*(?: ${NOUN}){1,3}(?: (?:to|on) (?:my |your |this |the )?(?:order|cart|basket|bag|booking|total))?$`,
  "u",
);
const BARE = /^(?:apply|redeem)$/u;
const NEUTRAL = /^(?:go|ok|okay|submit|enter|send|update|→|›|»|✓)$/u;
/** A field is a code field by its own name, and a postcode is not one. */
const CODE_FIELD = /\b(?:coupon|promo(?:tion(?:al)?)?|voucher|discount|offer|code)\b/iu;
const OTHER_CODE = /\b(?:post(?:al)?|zip|pin|area|country|dialling|sort|security|verification|access|booking|order|tracking|gift card)\s*code\b/iu;
/** An address that a form sends to, saying that sending it commits to something. */
const COMMITS = /\b(?:order|orders|checkout|pay|payment|purchase|buy|subscribe|signup|register|delete|remove|cancel|confirm|book|donate)\b/iu;

export type CodeButton =
  | { readonly kind: "press"; readonly name: string; readonly nth: number; readonly because: string }
  | { readonly kind: "none"; readonly reason: string }
  | { readonly kind: "unsafe"; readonly reason: string };

const plain = (name: string, code: string): string =>
  name.toLowerCase().replaceAll(code.toLowerCase(), "code").replace(/[^\p{L}\p{N}→›»✓]+/gu, " ").trim();

interface Seen {
  readonly button: PageButton;
  readonly follows: boolean;
}

/** The page's buttons and which of them come next after the field. */
function buttonsOf(observation: Observation, field: { readonly name: string; readonly role: string }): { readonly seen: Seen[]; readonly input: PageInput | undefined } {
  const inputs = observation.facts?.inputs ?? [];
  const buttons = observation.facts?.buttons ?? [];
  const input = inputs.find((entry) => entry.name === field.name && entry.value !== "") ?? inputs.find((entry) => entry.name === field.name);
  if (buttons.length > 0) {
    return { input, seen: buttons.map((button) => ({ button, follows: input !== undefined && button.after === input.name && button.afterNth === input.nth && button.afterRole === input.role })) };
  }
  // A page read without its structure still has its controls in order. Where
  // the reading does not even place the field, "Apply" has only its own word to
  // go by, and a second button with that word leaves the choice unmade below.
  const at = observation.roles.findIndex((entry) => entry.name === field.name && entry.role === field.role);
  const next = at === -1 ? -1 : observation.roles.findIndex((entry, index) => index > at && /^(?:textbox|searchbox|combobox|spinbutton)$/u.test(entry.role));
  const counts = new Map<string, number>();
  const seen = observation.roles.flatMap((entry, index): Seen[] => {
    if (entry.role !== "button") return [];
    const nth = counts.get(entry.name) ?? 0;
    counts.set(entry.name, nth + 1);
    const button: PageButton = { name: entry.name, nth, form: -1, submits: false, action: "", after: "", afterRole: "", afterNth: 0, disabled: false };
    return [{ button, follows: at === -1 || (index > at && (next === -1 || index < next)) }];
  });
  return { seen, input: undefined };
}

export function codeButton(
  observation: Observation,
  field: { readonly name: string; readonly role: string },
  code: string,
  policy: ActionPolicy,
): CodeButton {
  const none = (why: string): CodeButton => ({ kind: "none", reason: `No button on the page shows that it sends “${field.name}”${why}, so nothing was pressed and the code was never sent.` });
  if (!CODE_FIELD.test(field.name) || OTHER_CODE.test(field.name)) return none(", and the field itself does not say it takes a coupon code");
  const { seen, input } = buttonsOf(observation, field);
  const form = input?.form ?? -1;
  const inputs = observation.facts?.inputs ?? [];
  const held = (index: number): readonly PageInput[] => (index === -1 ? [] : inputs.filter((entry) => entry.form === index));

  const known = seen.flatMap(({ button, follows }) => {
    const words = plain(button.name, code);
    if (PURPOSE.test(words)) return [{ button, follows, because: "its name says it takes the code", rank: 2 }];
    if (BARE.test(words) && follows && button.form === form) return [{ button, follows, because: "it applies the field it follows", rank: 1 }];
    if (NEUTRAL.test(words) && form !== -1 && button.form === form && button.submits && held(form).length === 1 && !COMMITS.test(button.action.replace(/[/_.?=&-]+/gu, " "))) {
      return [{ button, follows, because: "it submits a form that holds only the code", rank: 1 }];
    }
    return [];
  });
  // Evidence first; then the field's own form, then the field's own place.
  const fit = (entry: (typeof known)[number]): number => entry.rank * 4 + (entry.button.form === form ? 2 : 0) + (entry.follows ? 1 : 0);
  const ranked = [...known].sort((left, right) => fit(right) - fit(left));
  const best = ranked[0];
  if (best === undefined) return none("");
  const rival = ranked[1];
  if (rival !== undefined && fit(rival) === fit(best)) {
    return { kind: "none", reason: `“${best.button.name}” and “${rival.button.name}” could each send “${field.name}”, so neither was pressed.` };
  }

  const { button } = best;
  const target = { role: "button", name: button.name };
  // Sending a code is what "apply_coupon" approves. An approval without it has
  // to allow submitting a form instead; either way the label must be safe.
  const approved = policy.allowedActions.includes("apply_coupon") ? { ...policy, allowedActions: [...policy.allowedActions, "submit_safe_form" as const] } : policy;
  const refusal = checkTargetIsSafe(target) ?? checkSubmission(approved, button.name);
  if (refusal !== null) return { kind: "unsafe", reason: refusal.detail };
  if (button.submits) {
    const taking = held(button.form).find((entry) => /^password$/iu.test(entry.type) || checkTargetIsSafe({ role: entry.role, name: entry.name }) !== null);
    if (taking !== undefined) {
      return { kind: "unsafe", reason: `“${button.name}” would send a form that also asks for “${taking.name}”. ShipCheck never submits one.` };
    }
    if (/^[a-z][\w+.-]*:/iu.test(button.action)) {
      return { kind: "unsafe", reason: `“${button.name}” would send the code to ${button.action}, which is outside the approved site.` };
    }
  }
  return { kind: "press", name: button.name, nth: button.nth, because: best.because };
}
