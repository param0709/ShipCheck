import type { BrowserAdapter } from "../browser-adapter.js";
import { type AgentModel, readJsonReply } from "./model.js";
import type { PageView, ViewElement } from "./page-view.js";
import type { RequirementSpec } from "./spec.js";
import { type AgentStep, refuseStep } from "./steps.js";
import { type Opinion, auditOpinion, ceilingTested, needsChangedList, normalise, readOpinion, thresholdTested } from "./verify.js";

/**
 * Observe → Plan → Validate → Execute → Verify → Replan, bounded.
 *
 * The model plans from what the page shows and says when it has seen enough.
 * Every step it asks for is checked against the reading it was made from, and a
 * verdict stands only where a second, independent review of the same record
 * reaches it too and the quoted evidence is really there.
 */

const MAX_TURNS = 7;
const MAX_ACTIONS_PER_TURN = 4;
const VIEW_CHARS = 9_000;
const RESERVE_MS = 12_000;

export interface ReplayStep {
  readonly op: AgentStep["op"];
  readonly kind?: ViewElement["kind"];
  readonly name?: string;
  readonly nth?: number;
  readonly value?: string;
}

export interface Investigation {
  readonly verdict: "pass" | "fail" | "unsure";
  readonly reason: string;
  readonly quotes: readonly string[];
  /** What was done, in plain words. */
  readonly actions: readonly string[];
  readonly replay: readonly ReplayStep[];
  readonly turns: number;
  /** The evidence was not reached after real attempts: worth one more try by a different route. */
  readonly stuck?: boolean;
  /** What led nowhere, handed to the next attempt so it starts somewhere new. */
  readonly deadEnds?: readonly string[];
  /** How many times a different route got somewhere after one had led nowhere. */
  readonly recoveries?: number;
  /** Set where no model could be had, so nothing was decided either way. */
  readonly unavailable?: boolean;
}

export interface LoopInput {
  readonly spec: RequirementSpec;
  readonly requirement: string;
  /** The exact input this case was planned around, where it names one. */
  readonly caseNote: string;
  readonly adapter: BrowserAdapter;
  readonly model: AgentModel;
  readonly origin: string;
  readonly deadline: number;
  readonly now: () => number;
  readonly cancelled: () => boolean;
  /** Routes an earlier attempt at this same case found to lead nowhere. */
  readonly prior?: readonly string[];
}

const PLAN_INSTRUCTION = `You are testing a website against ONE requirement, as an anonymous visitor. You see the page as text; every control has a reference like [e7].
Reply with JSON only:
{"note":"<=25 words: what you learned and what you will do","actions":[{"op":"click|type|select|press_enter|back|viewport|wait","ref":"e7","value":"..."}],"finish":null}
or, when the evidence is in:
{"note":"","actions":[],"finish":{"verdict":"pass|fail|unsure","reason":"<=40 words","quotes":["exact text copied from a PAGE"],"check":null}}
Rules:
- Use only refs from the current PAGE. Up to ${String(MAX_ACTIONS_PER_TURN)} actions per turn; stop the list after an action that changes the page.
- Look for the thing before judging it: follow menu links, open tabs and closed sections, page through lists, search. Never judge "missing" from the first page alone.
- For behaviour (search, filter, sort, calculate, refuse bad input) actually DO it, then read the result. For bad input type a clearly invalid value and submit the form.
- To test a limit, threshold or maximum, make the amount large (or small) enough for the limit to apply before judging.
- For a value or price rule, check it where the thing is listed AND on its own page if it has one. Two different values for one thing is a failure.
- After a search, filter or sort, the list must actually have changed before it can show anything. If nothing changed, try a different entry.
- For phone-screen rules use {"op":"viewport","value":"phone"} first.
- A control shown as (disabled) is evidence in itself. Do not try to press it.
- Never pay, order, book, buy, subscribe, delete, cancel or send real applications. They are refused.
- If an action was refused or changed nothing, try a DIFFERENT route. Never repeat it.
- fail only when the page clearly shows the requirement is broken (wrong value, wrong order, item that should not be there, bad input accepted, the thing absent after you reached where it belongs). unsure when you could not get the evidence. Never guess.
- check (optional, and worked out again in code, so only give what you really copied from a PAGE): {"type":"order","values":[values in the order shown],"direction":"asc|desc"} | {"type":"compare","observed":"text holding the figure","observed_number":n,"op":"eq|le|ge|lt|gt","expected_number":n} | {"type":"sum","parts":["£4.00","£12.50"],"total":"£16.50"} for a total or breakdown | {"type":"every","items":["list entries as shown"],"contains":"word","mode":"all|none"} for a filter or facet | {"type":"unique","items":["entries read across pages"],"stated_total":n} for paging.
- Paging: open the next page and read it before judging a list; the last page too when the rule is about all items.
- A rule that depends on a condition (over a threshold, for a type of customer) needs one case where the condition holds AND, to fail it, one where it does not; try both when you can.`;

const JUDGE_INSTRUCTION = `You independently audit a website test. You get ONE requirement, the steps a tester took with what changed, and the page as it ended. Decide from this record only.
Reply with JSON only: {"verdict":"pass|fail|unsure","reason":"<=40 words","quotes":["exact page text"],"check":null}
- quotes: text that was on a page (including what appeared or disappeared), never a step description.
- A step marked NOT TAKEN was stopped by the tester's own rules or because the control is disabled. It is no fault of the site.
- pass: EVERY stated condition is shown to hold by the record. A similar or partial thing is not enough. A control being present does not show that it works.
- fail: the record clearly shows a condition is broken. Check exact figures, names, units, order (compare numbers as numbers, watch for 1,100 sorting before 850), every item for "every/all/only" rules, and whether bad input was really refused (a success message or acceptance is a failure).
- A search, filter or sort that changed nothing proves nothing. A limit is untested until an amount large enough to meet it has been tried.
- unsure: the needed page, action or data is not in the record, a list has more pages that were not read, or the step that shows the behaviour did not happen.
- check (optional, recomputed in code): {"type":"order","values":[...],"direction":"asc|desc"} | {"type":"compare","observed":"...","observed_number":n,"op":"eq|le|ge|lt|gt","expected_number":n} | {"type":"sum","parts":[...],"total":"..."} | {"type":"every","items":[...],"contains":"word","mode":"all|none"} | {"type":"unique","items":[...],"stated_total":n}.`;

function renderView(view: PageView, limit: number): string {
  const path = (() => {
    try {
      const url = new URL(view.url);
      return `${url.pathname}${url.search}${url.hash}`;
    } catch {
      return view.url;
    }
  })();
  const head = `Address: ${path}  Title: ${view.title.slice(0, 120)}  Screen width: ${String(view.width)}px${view.overflowPx > 0 ? `  SIDEWAYS OVERFLOW ${String(view.overflowPx)}px` : "  no sideways overflow"}${view.busy ? "  (still loading)" : ""}`;
  let body = view.lines.join("\n");
  if (body.length > limit) body = view.lines.map((line) => (line.length > 120 ? `${line.slice(0, 119)}…` : line)).join("\n");
  if (body.length > limit) body = `${body.slice(0, limit)}\n… (page continues, not shown)`;
  return `${head}\n${body}`;
}

const stripped = (view: PageView): string[] => view.lines.map((line) => line.replace(/\[e\d+\]\s*/gu, "").trim());

function difference(before: PageView, after: PageView): string {
  const had = new Set(stripped(before));
  const has = new Set(stripped(after));
  const added = [...has].filter((line) => !had.has(line));
  const removed = [...had].filter((line) => !has.has(line));
  const moved = before.url !== after.url ? `went to ${new URL(after.url).pathname}${new URL(after.url).hash}; ` : "";
  if (added.length === 0 && removed.length === 0) {
    return stripped(before).join("|") === stripped(after).join("|") ? `${moved}no visible change` : `${moved}the same lines in a different order: ${stripped(after).slice(0, 25).join(" / ").slice(0, 700)}`;
  }
  const list = (lines: readonly string[]): string => lines.slice(0, 14).map((line) => line.slice(0, 140)).join(" / ");
  return `${moved}${added.length > 0 ? `appeared: ${list(added)}` : ""}${removed.length > 0 ? `${added.length > 0 ? " ; " : ""}disappeared: ${list(removed.slice(0, 6))}` : ""}`.slice(0, 1_200);
}

function specBlock(input: LoopInput): string {
  const spec = input.spec;
  return [
    `REQUIREMENT: ${input.requirement}`,
    `MUST ALL HOLD:\n${spec.assertions.map((one) => `- ${one}`).join("\n")}`,
    spec.preconditions.length > 0 ? `PRECONDITIONS: ${spec.preconditions.join("; ")}` : "",
    spec.constraints.length > 0 ? `CONSTRAINTS: ${spec.constraints.join("; ")}` : "",
    input.caseNote === "" ? "" : `THIS CASE: ${input.caseNote}`,
  ].filter((one) => one !== "").join("\n");
}

const toStep = (raw: Record<string, unknown>): AgentStep | null => {
  const op = raw["op"];
  const ref = typeof raw["ref"] === "string" ? raw["ref"].replace(/[[\]]/gu, "") : "";
  const value = typeof raw["value"] === "string" ? raw["value"] : typeof raw["value"] === "number" ? String(raw["value"]) : "";
  if (op === "click" || op === "press_enter") return ref === "" ? null : { op, ref };
  if (op === "type" || op === "select") return ref === "" ? null : { op, ref, value };
  if (op === "back" || op === "wait") return { op };
  if (op === "viewport") return { op, value: value === "desktop" ? "desktop" : "phone" };
  return null;
};

const describe = (step: AgentStep, element: ViewElement | undefined): string => {
  const named = element === undefined ? "" : ` “${element.name.slice(0, 60)}”`;
  switch (step.op) {
    case "click": return `Press the ${element?.kind ?? "control"}${named}.`;
    case "type": return `Type “${step.value.slice(0, 60)}” into${named}.`;
    case "select": return `Choose “${step.value.slice(0, 60)}” in${named}.`;
    case "press_enter": return `Press Enter in${named}.`;
    case "back": return "Go back.";
    case "viewport": return `View at ${step.value} width.`;
    case "wait": return "Wait for the page.";
  }
};

export interface Review {
  readonly agrees: boolean;
  readonly unavailable: boolean;
}

/**
 * One independent reading of what a rule-based test did and where it ended.
 * It is told the steps and shown the page, never the verdict, so agreement
 * means something.
 */
export async function review(input: LoopInput, actions: readonly string[], verdict: "pass" | "fail"): Promise<Review> {
  const view = await input.adapter.view!();
  const phone = view.width <= 500;
  if (input.spec.needsPhoneViewport && !phone) return { agrees: false, unavailable: false };
  if (input.spec.needsInteraction && actions.length === 0) return { agrees: false, unavailable: false };
  const shown = renderView(view, VIEW_CHARS);
  const reply = await input.model.ask({
    role: "judge",
    instruction: JUDGE_INSTRUCTION,
    prompt: [
      specBlock(input),
      actions.length === 0 ? "The tester took no steps." : `STEPS TAKEN:\n${actions.join("\n")}`,
      `PAGE AT THE END:\n${shown}`,
    ].join("\n\n"),
    maxOutputTokens: 900,
    deadline: input.deadline,
  });
  if (reply.kind !== "text") return { agrees: false, unavailable: true };
  const opinion = readOpinion(readJsonReply(reply.text));
  if (opinion === null || opinion.verdict !== verdict) return { agrees: false, unavailable: false };
  const corpus = [normalise(view.title), normalise(view.lines.join("\n")), normalise(shown.split("\n")[0]!), view.overflowPx > 0 ? `sideways overflow ${String(view.overflowPx)}px` : "no sideways overflow"].join("\n");
  const holds = auditOpinion(opinion, corpus).problem === null && (verdict === "fail" || ceilingTested(input.requirement, corpus));
  return { agrees: holds, unavailable: false };
}

export async function investigate(input: LoopInput): Promise<Investigation> {
  const { adapter, model, spec } = input;
  const view0 = await adapter.view!();
  let view = view0;
  const corpus: string[] = [];
  const read = (page: PageView): void => {
    corpus.push(normalise(page.title), normalise(page.lines.join("\n")));
    corpus.push(normalise(renderView(page, 0).split("\n")[0]!));
    corpus.push(page.overflowPx > 0 ? `sideways overflow ${String(page.overflowPx)}px` : "no sideways overflow");
  };
  read(view);
  const history: string[] = [];
  const actions: string[] = [];
  const replay: ReplayStep[] = [];
  const tried = new Set<string>();
  let performed = 0;
  let phone = view.width <= 500;
  let turns = 0;
  let stale = 0;
  let pagesSeen = 1;
  let entered = false;
  let listChanged = false;
  let sendStopped = false;
  /** What has been tried and led nowhere, so a replan is told why and cannot repeat it. */
  const deadEnds: string[] = (input.prior ?? []).map((one) => `(earlier attempt) ${one}`);
  const followed = new Set<string>();
  let recovered = 0;
  const addresses = new Set<string>([view.url]);

  let unavailable = false;
  const give = (verdict: Investigation["verdict"], reason: string, quotes: readonly string[] = []): Investigation => ({ verdict, reason, quotes, actions, replay, turns, ...(verdict === "unsure" && !unavailable && !sendStopped ? { stuck: true, deadEnds: deadEnds.slice(-8) } : {}), ...(recovered > 0 ? { recoveries: recovered } : {}), ...(unavailable ? { unavailable: true } : {}) });

  /** Links on this page that no step has followed yet and that stay on the site: other routes to try. */
  const unexplored = (page: PageView): string => {
    let here: URL;
    try { here = new URL(page.url); } catch { return ""; }
    const found: string[] = [];
    for (const element of page.elements) {
      if (found.length >= 10) break;
      if (element.kind !== "link" || element.disabled || element.name === "" || followed.has(element.name.toLowerCase())) continue;
      if (/^(?:mailto:|tel:|javascript:|#)/iu.test(element.href) || element.href === "") continue;
      try { if (new URL(element.href, here).origin !== here.origin) continue; } catch { continue; }
      if (refuseStep({ op: "click", ref: element.ref }, page, { origin: here.origin }) !== null) continue;
      found.push(`[${element.ref}] “${element.name.slice(0, 50)}” → ${element.href.slice(0, 60)}`);
    }
    return found.length === 0 ? "" : `LINKS NOT FOLLOWED YET (other routes):\n${found.join("\n")}`;
  };

  /** Plans and acts until the planner finishes or the bounds are met. */
  const plan = async (turnLimit: number, objection: string): Promise<Opinion | string> => {
    let note = objection;
    for (let turn = 0; turn < turnLimit; turn += 1) {
      if (input.cancelled()) return "the run was cancelled";
      const last = turn === turnLimit - 1 || input.deadline - input.now() < RESERVE_MS || stale >= 3;
      turns += 1;
      const reply = await model.ask({
        role: "plan",
        instruction: PLAN_INSTRUCTION,
        prompt: [
          specBlock(input),
          history.length === 0 ? "" : `DONE SO FAR:\n${history.slice(-10).join("\n")}`,
          note === "" ? "" : `REVIEWER OBJECTION (investigate with a different approach): ${note}`,
          deadEnds.length === 0 ? "" : `WHAT DID NOT WORK (say why, then take a materially different route, not a variation of the same one):\n${deadEnds.slice(-6).map((one) => `- ${one}`).join("\n")}`,
          deadEnds.length > 0 || stale > 0 || turn >= 2 ? unexplored(view) : "",
          `PAGE:\n${renderView(view, VIEW_CHARS)}`,
          last ? "No more actions are possible. You MUST reply with finish now." : `Turns left: ${String(turnLimit - turn - 1)}.`,
        ].filter((one) => one !== "").join("\n\n"),
        maxOutputTokens: 900,
        deadline: input.deadline,
      });
      note = "";
      if (reply.kind !== "text") {
        unavailable = true;
        return `no model was available (${reply.reason})`;
      }
      const parsed = readJsonReply(reply.text) as { actions?: unknown; finish?: unknown } | null;
      if (parsed === null) {
        history.push("(a reply could not be read)");
        stale += 1;
        continue;
      }
      const wanted = Array.isArray(parsed.actions) ? (parsed.actions as Record<string, unknown>[]).slice(0, MAX_ACTIONS_PER_TURN) : [];
      if (wanted.length === 0 || last) {
        const opinion = readOpinion(parsed.finish);
        if (opinion !== null) return opinion;
        if (last) return "no conclusion was reached within the step limit";
        stale += 1;
        continue;
      }
      const before = view;
      const done: string[] = [];
      for (const raw of wanted) {
        const step = toStep(raw);
        if (step === null) { done.push("(an unreadable step was ignored)"); continue; }
        const element = "ref" in step ? before.elements.find((entry) => entry.ref === step.ref) : undefined;
        const refusal = refuseStep(step, before, { origin: input.origin });
        if (refusal !== null) { done.push(`${describe(step, element)} → NOT TAKEN: ${refusal}`); deadEnds.push(`${describe(step, element)} was refused: ${refusal}`); break; }
        const key = `${stripped(before).join("|")}#${step.op}#${element?.name ?? ""}#${element?.ref ?? ""}#${"value" in step ? step.value : ""}`;
        if (tried.has(key)) { done.push(`${describe(step, element)} → SKIPPED: already done on this same page.`); deadEnds.push(`${describe(step, element)} had already been done on this page`); break; }
        tried.add(key);
        const result = await adapter.perform!(step, element);
        if (result.blockedSend === true) sendStopped = true;
        if (!result.ok) { done.push(`${describe(step, element)} → failed: ${result.detail}`); deadEnds.push(`${describe(step, element)} failed: ${result.detail.slice(0, 120)}`); break; }
        performed += 1;
        if (element !== undefined && element.name !== "") followed.add(element.name.toLowerCase());
        if (step.op === "viewport") phone = step.value === "phone";
        if (step.op === "type" || step.op === "select" || element?.kind === "checkbox" || element?.kind === "radio" || element?.kind === "button") entered = true;
        actions.push(describe(step, element));
        const nth = element === undefined ? 0 : before.elements.filter((entry) => entry.kind === element.kind && entry.name === element.name).indexOf(element);
        replay.push({ op: step.op, ...(element === undefined ? {} : { kind: element.kind, name: element.name, nth }), ...("value" in step ? { value: step.value } : {}) });
        done.push(describe(step, element));
        if (step.op === "click" || step.op === "back" || step.op === "press_enter") {
          const here = await adapter.currentOrigin?.();
          if (here !== undefined && here !== input.origin) break;
          // A navigation throws the references away, so the rest would miss.
          if (element?.kind === "link" || step.op === "back") break;
        }
      }
      view = await adapter.view!();
      read(view);
      if (!addresses.has(view.url)) { addresses.add(view.url); pagesSeen += 1; }
      const changed = difference(before, view);
      // Lines gone or moved after an entry: a list was narrowed or reordered.
      if (entered && (changed.includes("disappeared:") || changed.includes("different order"))) listChanged = true;
      if (changed === "no visible change" && done.length > 0 && !done.some((one) => one.includes("NOT TAKEN") || one.includes("failed"))) deadEnds.push(`${done.join(" Then ")} changed nothing on the page`);
      // A route that changed the page after something had led nowhere is a recovery.
      if (changed !== "no visible change" && deadEnds.length > 0 && stale > 0) recovered += 1;
      stale = changed === "no visible change" ? stale + 1 : 0;
      history.push(`${String(history.length + 1)}. ${done.join(" Then ")} ⇒ ${changed}`);
    }
    return "no conclusion was reached within the step limit";
  };

  const judge = async (): Promise<Opinion | string> => {
    turns += 1;
    const start = renderView(view0, performed === 0 ? 0 : 3_500);
    const reply = await model.ask({
      role: "judge",
      instruction: JUDGE_INSTRUCTION,
      prompt: [
        specBlock(input),
        performed === 0 ? "The tester took no steps." : `PAGE AT THE START:\n${start}\n\nSTEPS TAKEN AND WHAT CHANGED:\n${history.join("\n")}`,
        `PAGE AT THE END:\n${renderView(view, VIEW_CHARS)}`,
        `Pages visited: ${String(pagesSeen)}.`,
      ].join("\n\n"),
      maxOutputTokens: 900,
      deadline: input.deadline,
    });
    if (reply.kind !== "text") {
      unavailable = true;
      return `no second reviewer was available (${reply.reason})`;
    }
    return readOpinion(readJsonReply(reply.text)) ?? "the second review could not be read";
  };

  /** Conditions no opinion can talk its way past. */
  const barred = (verdict: "pass" | "fail"): string | null => {
    if (sendStopped) return "the site tried to send data, which ShipCheck stopped, so what followed is not the site's own answer";
    if (spec.needsPhoneViewport && !phone) return "the rule is about a phone screen and the page was never viewed at that width";
    if (spec.needsInteraction && performed === 0) return "the behaviour was never exercised";
    if (verdict === "pass" && !ceilingTested(input.requirement, corpus.join("\n"))) return "no amount large enough to reach the stated maximum was tried";
    if (verdict === "pass" && !thresholdTested(input.requirement, corpus.join("\n"))) return "no amount that reaches the stated threshold was ever tried, so the rule's effect was not seen";
    if (verdict === "pass" && !spec.expectsRejection && needsChangedList(input.requirement) && !listChanged) return "the search, filter or sort changed nothing, so it shows nothing";
    if (verdict === "pass" && spec.expectsRejection && replay.every((one) => one.op !== "type" && one.op !== "select" && one.op !== "click" && one.op !== "press_enter")) return "no bad entry was ever tried";
    return null;
  };

  let objection = "";
  for (let round = 0; round < 2; round += 1) {
    const planned = await plan(round === 0 ? MAX_TURNS : 3, objection);
    if (typeof planned === "string") return give("unsure", `The check stopped because ${planned}.`);
    const text = corpus.join("\n");
    const first = auditOpinion(planned, text);
    if (planned.verdict === "unsure") return give("unsure", planned.reason === "" ? "The evidence needed could not be reached." : planned.reason, first.quotes);
    const second = await judge();
    if (typeof second === "string") return give("unsure", `The check stopped because ${second}.`, first.quotes);
    const audit = auditOpinion(second, text);
    const problem = first.problem ?? audit.problem ?? barred(planned.verdict);
    if (second.verdict === planned.verdict && problem === null) {
      const quotes = [...new Set([...audit.quotes, ...first.quotes])].slice(0, 4);
      return give(planned.verdict, second.reason || planned.reason, quotes);
    }
    if (process.env["SHIPCHECK_AGENT_DEBUG"] === "true") console.error(`[agent] disagreement ${spec.id}: plan=${JSON.stringify(planned)} judge=${JSON.stringify(second)} problem=${String(problem)}`);
    objection = problem ?? `it judged this "${second.verdict}" because: ${second.reason}`;
    if (input.deadline - input.now() < RESERVE_MS * 1.5) break;
  }
  return give("unsure", `The test and its independent review did not agree on sound evidence (${objection}).`);
}
