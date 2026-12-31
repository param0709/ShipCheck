import { checkTargetIsSafe, isIrreversible, riskyAddress } from "../actions.js";
import type { PageView, ViewElement } from "./page-view.js";

/**
 * The whole vocabulary the agent may act with. Every step names an element the
 * page reading handed out, or nothing at all; there is no selector, address or
 * script a model could supply.
 */
export type AgentStep =
  | { readonly op: "click"; readonly ref: string }
  | { readonly op: "type"; readonly ref: string; readonly value: string }
  | { readonly op: "select"; readonly ref: string; readonly value: string }
  | { readonly op: "press_enter"; readonly ref: string }
  | { readonly op: "back" }
  | { readonly op: "viewport"; readonly value: "phone" | "desktop" }
  | { readonly op: "wait" };

export interface PerformResult {
  readonly ok: boolean;
  readonly detail: string;
  /** The site tried to send data and the request was stopped. */
  readonly blockedSend?: boolean;
}

export interface SafetyContext {
  readonly origin: string;
}

/** Words that commit money, a place or a record. A button saying one is never pressed. */
const HARD = /\b(?:pay(?:ment)?|order|buy|purchase|book|reserve|reservation|donate|checkout|check out|confirm|transfer|delete|cancel|close account|withdraw|enrol|enroll|subscribe|claim|pledge|vote|renew|upgrade|top ?up|start (?:my )?(?:trial|policy|cover|membership|subscription)|switch (?:now|my))\b/iu;
/** Words that send something to the site. Pressed only to prove a bad entry is refused. */
const SOFT = /\b(?:submit|send|apply|join|register|sign ?up|request|post|share|upload|publish|create account|save)\b/iu;
/** Uses of those words that only change what is shown. */
const HARMLESS = /\b(?:apply (?:the )?(?:filters?|sort(?:ing)?|coupon|code|discount|voucher|promo)|add to (?:cart|basket|bag)|view (?:your )?(?:basket|cart|bag|order summary)|search|filter|sort|show|compare|calculate|check (?:availability|price|postcode|delivery)|(?:get|see|view) (?:a )?(?:quote|price|results|estimate))\b/iu;

const CARD_LIKE = /\b(?:\d[ -]?){13,19}\b/u;
const SECRET_FIELD = /password|passcode|card (?:number|details)|cvv|cvc|security code|sort code|account number|iban/iu;

/**
 * A name that only changes what is shown. A harmless phrase does not excuse a
 * committing word beside it ("compare and buy").
 */
export function showsOnly(name: string): boolean {
  if (!HARMLESS.test(name)) return false;
  const rest = name.replace(new RegExp(HARMLESS.source, "giu"), " ");
  return !HARD.test(rest) && !SOFT.test(rest);
}

/** The one change a test may make on a site: what is in the visitor's own basket. */
const BASKET = /\b(?:add(?: \w+)? to (?:cart|basket|bag)|apply (?:the )?(?:coupon|code|discount|voucher|promo(?: code)?)|update (?:the )?(?:cart|basket|bag|quantity))\b/iu;

export function changesBasket(name: string): boolean {
  if (!BASKET.test(name)) return false;
  const rest = name.replace(new RegExp(BASKET.source, "giu"), " ");
  return !HARD.test(rest) && !SOFT.test(rest);
}

function roleOf(element: ViewElement): string {
  return element.kind === "link" ? "link" : "button";
}

/** The button the browser would press if Enter were pressed in this form. */
function senderOf(view: PageView, form: number): ViewElement | undefined {
  return view.elements.find((entry) => entry.form === form && entry.submits);
}

function refuseSending(view: PageView, element: ViewElement, name: string, context: SafetyContext): string | null {
  const form = view.forms.find((entry) => entry.index === element.form);
  if (form !== undefined) {
    try {
      if (new URL(form.action).origin !== context.origin) return `“${name}” would send a form to another site. ShipCheck never does.`;
    } catch {
      return `“${name}” would send a form to an address that cannot be read.`;
    }
  }
  if (changesBasket(name)) return null;
  const shows = showsOnly(name);
  if (!shows && HARD.test(name)) return `“${name}” would commit something that cannot be taken back. ShipCheck never presses it.`;
  // No exception for trying a bad entry: a faulty site accepts it, and then a
  // real record exists.
  if ((!shows && SOFT.test(name)) || form?.method === "post") return `“${name}” would send an entry to the site. ShipCheck never does.`;
  // A form that takes someone's contact details is an entry, whatever its button says.
  const contact = view.elements.some((entry) => entry.form === element.form && (entry.inputType === "email" || entry.inputType === "tel"));
  if (contact && !shows) return `“${name}” would send contact details to the site. ShipCheck never does.`;
  return null;
}

/** Why a step is refused, or null where it may be taken. */
export function refuseStep(step: AgentStep, view: PageView, context: SafetyContext): string | null {
  if (step.op === "back" || step.op === "viewport" || step.op === "wait") return null;
  const element = view.elements.find((entry) => entry.ref === step.ref);
  if (element === undefined) return `There is no ${step.ref} on the page as it stands.`;
  if (element.disabled) return `“${element.name}” is disabled.`;
  if (step.op === "type") {
    if (element.kind !== "input") return `${step.ref} is not a field that takes text.`;
    if (element.inputType === "password" || element.inputType === "file" || SECRET_FIELD.test(element.name)) {
      return `“${element.name}” asks for a credential or payment detail. ShipCheck never fills it.`;
    }
    if (step.value.length > 120 || CARD_LIKE.test(step.value)) return "That value is not a safe test value.";
    return null;
  }
  if (step.op === "select") return element.kind === "select" ? null : `${step.ref} is not a list to choose from.`;
  if (step.op === "press_enter") {
    if (element.kind !== "input") return `${step.ref} is not a field.`;
    if (element.form < 0) return null;
    const sender = senderOf(view, element.form);
    if (sender === undefined) {
      const form = view.forms.find((entry) => entry.index === element.form);
      return form?.method === "post" ? "Pressing Enter would send this form to the site." : null;
    }
    if (isIrreversible({ role: "button", name: sender.name })) return `Pressing Enter would press “${sender.name}”.`;
    return refuseSending(view, sender, sender.name, context);
  }
  if (element.name === "" && element.submits) return "An unnamed button that sends a form is never pressed.";
  const unsafe = checkTargetIsSafe({ role: roleOf(element), name: element.name });
  if (unsafe !== null) return unsafe.detail;
  if (element.kind === "link") {
    if (/^(?:pay|confirm|delete|donate|transfer|unsubscribe|cancel|withdraw)\b/iu.test(element.name) || riskyAddress(element.href)) return `“${element.name}” may commit something that cannot be taken back.`;
    return null;
  }
  if (element.kind === "tab" || element.kind === "summary" || element.kind === "checkbox" || element.kind === "radio" || element.kind === "input" || element.kind === "select") return null;
  if (element.submits) return refuseSending(view, element, element.name, context);
  if (showsOnly(element.name) || changesBasket(element.name)) return null;
  if (HARD.test(element.name)) return `“${element.name}” would commit something that cannot be taken back. ShipCheck never presses it.`;
  if (SOFT.test(element.name)) return `“${element.name}” would send an entry to the site. ShipCheck never does.`;
  return null;
}
