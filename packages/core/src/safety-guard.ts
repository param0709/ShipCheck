import { checkTargetIsSafe, isIrreversible } from "./actions.js";
import type { ViewElement } from "./agent/page-view.js";
import type { AgentStep, PerformResult } from "./agent/steps.js";
import type { ActionResult, BrowserAdapter, SemanticTarget } from "./browser-adapter.js";
import type { Observation } from "./contracts.js";

/**
 * One gate in front of every press, whichever runner asks for it and whichever
 * adapter is behind it. A control is refused on its own name: a payment, a
 * credential, or a step that commits something outside the test (an order, a
 * booking, a deletion, a cancellation, a donation, a sign-up). Pressing Enter in
 * a field sends that field's form, so it is refused where the form's own send
 * button would be. Nothing here chooses a control; it only refuses one.
 */
export function guardAdapter(adapter: BrowserAdapter): BrowserAdapter {
  if ((adapter as { readonly guarded?: boolean }).guarded === true) return adapter;
  const refuse = (detail: string): ActionResult => ({ ok: false, refusal: "unsafe_submission", detail });
  const click = async (target: SemanticTarget): Promise<ActionResult> => {
    const unsafe = checkTargetIsSafe(target);
    if (unsafe !== null) return unsafe.reason === "credential_prompt" ? { ok: false, refusal: "credential_prompt", detail: unsafe.detail } : refuse(unsafe.detail);
    return adapter.click(target);
  };
  const enter = adapter.enter === undefined
    ? undefined
    : async (target: SemanticTarget): Promise<ActionResult> => {
      const sender = sendsWith(await adapter.observe(), target);
      if (sender !== null) return refuse(`Pressing Enter in “${target.name}” would send its form with “${sender}”, which commits something that cannot be taken back. ShipCheck never does.`);
      return (adapter.enter as (one: SemanticTarget) => Promise<ActionResult>).call(adapter, target);
    };
  const perform = adapter.perform === undefined
    ? undefined
    : async (step: AgentStep, element?: ViewElement): Promise<PerformResult> => {
      if (step.op === "click" || step.op === "press_enter") {
        if (element === undefined) return { ok: false, detail: "No element was given for that step." };
        const unsafe = checkTargetIsSafe({ role: element.kind === "link" ? "link" : "button", name: element.name });
        if (unsafe !== null) return { ok: false, detail: unsafe.detail };
      }
      return (adapter.perform as (one: AgentStep, two?: ViewElement) => Promise<PerformResult>).call(adapter, step, element);
    };
  return new Proxy(adapter, {
    get(original, property, receiver) {
      if (property === "guarded") return true;
      if (property === "click") return click;
      if (property === "enter") return enter;
      if (property === "perform") return perform;
      const value: unknown = Reflect.get(original, property, receiver);
      return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(original) : value;
    },
  });
}

/** The irreversible button that Enter in this field would press, if there is one. */
function sendsWith(observation: Observation, target: SemanticTarget): string | null {
  const facts = observation.facts;
  if (facts === undefined) return null;
  const input = facts.inputs.find((entry) => entry.name === target.name);
  if (input === undefined || input.form < 0) return null;
  const sender = (facts.buttons ?? []).find((button) => button.form === input.form && button.submits);
  return sender !== undefined && isIrreversible({ role: "button", name: sender.name }) ? sender.name : null;
}
