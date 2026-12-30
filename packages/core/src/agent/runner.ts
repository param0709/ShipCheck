import type { BrowserAdapter } from "../browser-adapter.js";
import { guardAdapter } from "../safety-guard.js";
import type { AttemptSignals } from "../case-runner.js";
import type { Interpretation, Requirement, TestCase } from "../contracts.js";
import type { AttemptResult, CaseRunner } from "../coordinator.js";
import type { EvidenceOutcome } from "../case-runner.js";
import { type Investigation, type LoopInput, type ReplayStep, investigate, review } from "./loop.js";
import type { AgentModel } from "./model.js";
import { type RequirementSpec, fallbackSpec, understandRequirements } from "./spec.js";
import { refuseStep } from "./steps.js";
import { normalise, quoteFound } from "./verify.js";

/**
 * The AI-planned runner, wrapped round the deterministic one.
 *
 * The deterministic engine is tried first; its verdict is kept only where an
 * independent review of what it did agrees. Where it reaches none, or the two
 * disagree, the planned investigation runs from a fresh page. A verdict the two
 * methods contradict each other on is not reported at all.
 */
export interface AgentRunnerOptions {
  readonly inner: CaseRunner;
  readonly adapter: BrowserAdapter;
  readonly model: AgentModel;
  readonly requirements: readonly Requirement[];
  readonly origin: string;
  readonly now?: () => number;
  /** A screenshot taken under the run's own evidence policy, for a failure. */
  readonly capture?: (deadline: number) => Promise<EvidenceOutcome>;
}

const INTERPRETATION: Interpretation = { intent: "agent_plan", source: "model" };
const PLANNED = "AI-planned browser test, confirmed by an independent second review.";
const DETERMINISTIC_SHARE_MS = 22_000;

export function createAgentRunner(options: AgentRunnerOptions): CaseRunner {
  const { inner, model } = options;
  // Every press passes the same gate the rule-based runner's do.
  const adapter = guardAdapter(options.adapter);
  const now = options.now ?? Date.now;
  const byId = new Map(options.requirements.map((one) => [one.id, one]));
  let specs: Promise<ReadonlyMap<string, RequirementSpec>> | null = null;
  const owner = new Map<string, "inner" | "agent">();
  const reported = new Map<string, { readonly found: Investigation; readonly result: AttemptResult }>();
  const settled = new Map<string, Investigation>();

  const restart = async (testCase: TestCase): Promise<void> => {
    await adapter.forget?.(options.origin);
    await adapter.open(options.origin, testCase.viewport);
  };

  const observedOf = (found: Investigation): string =>
    `${found.reason}${found.quotes.length === 0 ? "" : ` Seen on the page: ${found.quotes.map((quote) => `“${quote.slice(0, 120)}”`).join("; ")}`}`.slice(0, 600);

  const toResult = async (testCase: TestCase, found: Investigation, deadline: number): Promise<AttemptResult> => {
    const actions = [...found.actions];
    if (found.verdict === "unsure") {
      return {
        kind: "blocked",
        reason: `Not judged: ${found.reason}`,
        ...(actions.length === 0 ? {} : { actions }),
        interpretation: INTERPRETATION,
        diagnostics: { code: "TEST_DATA_UNAVAILABLE", stage: "comparison", strategy: PLANNED },
      };
    }
    const evidence = found.verdict === "fail" && options.capture !== undefined ? await options.capture(deadline) : {};
    return {
      kind: found.verdict === "pass" ? "match" : "mismatch",
      expected: testCase.expectedOutcome,
      observed: observedOf(found),
      ...evidence,
      ...(actions.length === 0 ? {} : { actions }),
      strategy: PLANNED,
      interpretation: INTERPRETATION,
    };
  };

  /** Walks a defect's own steps again and looks for the same evidence. No model is asked. */
  const replay = async (testCase: TestCase, found: Investigation, spec: RequirementSpec): Promise<boolean> => {
    const seen: string[] = [];
    const typedForms = new Set<number>();
    let view = await adapter.view!();
    const read = (): void => {
      seen.push(normalise(view.title), normalise(view.lines.join("\n")), view.overflowPx > 0 ? `sideways overflow ${String(view.overflowPx)}px` : "no sideways overflow");
    };
    read();
    for (const recorded of found.replay as readonly ReplayStep[]) {
      let step;
      let element;
      if (recorded.kind !== undefined) {
        element = view.elements.filter((entry) => entry.kind === recorded.kind && entry.name === recorded.name)[recorded.nth ?? 0];
        if (element === undefined) return false;
        step = { op: recorded.op, ref: element.ref, ...(recorded.value === undefined ? {} : { value: recorded.value }) };
      } else {
        step = { op: recorded.op, ...(recorded.value === undefined ? {} : { value: recorded.value }) };
      }
      const typed = step as Parameters<typeof refuseStep>[0];
      if (refuseStep(typed, view, { expectsRejection: spec.expectsRejection, typedForms, origin: new URL(options.origin).origin }) !== null) return false;
      const result = await adapter.perform!(typed, element);
      if (!result.ok) return false;
      if (recorded.op === "type" && element !== undefined) typedForms.add(element.form);
      view = await adapter.view!();
      read();
    }
    const corpus = seen.join("\n");
    return found.quotes.every((quote) => quoteFound(quote, corpus));
  };

  const caseNote = (testCase: TestCase): string =>
    [testCase.title, testCase.expectedOutcome].join(" — ").slice(0, 300);

  return {
    async attempt(testCase: TestCase, attemptIndex = 0, deadline = Number.POSITIVE_INFINITY, signals: AttemptSignals = {}): Promise<AttemptResult> {
      const requirement = byId.get(testCase.requirementIds[0] ?? "");
      if (adapter.view === undefined || adapter.perform === undefined || requirement === undefined) {
        return inner.attempt(testCase, attemptIndex, deadline, signals);
      }
      const cancelled = signals.cancelled ?? ((): boolean => false);
      specs ??= understandRequirements(model, options.requirements, deadline - 25_000);
      const spec = (await specs).get(requirement.id) ?? fallbackSpec(requirement);

      // The coordinator repeats a mismatch once from a clean state.
      const before = reported.get(testCase.id);
      if (attemptIndex > 0 && owner.get(testCase.id) === "agent" && before?.result.kind === "mismatch") {
        const same = await replay(testCase, before.found, spec).catch(() => false);
        return same ? before.result : { kind: "interaction_failed", reason: "The same steps did not show the same evidence a second time." };
      }
      if (attemptIndex > 0 && owner.get(testCase.id) === "inner") return inner.attempt(testCase, attemptIndex, deadline, signals);

      if (spec.testable !== "yes") {
        const why = spec.testable === "ambiguous"
          ? "it states nothing that can be measured on the page"
          : spec.testable === "needs_irreversible"
            ? "seeing the outcome would mean taking a step that cannot be undone, which ShipCheck never does"
            : "it depends on something outside the public site, such as an account, a message or a person";
        owner.set(testCase.id, "agent");
        return {
          kind: "blocked",
          reason: `Not judged: ${why}.${spec.untestableReason === "" ? "" : ` ${spec.untestableReason}`}`,
          interpretation: INTERPRETATION,
          diagnostics: { code: "UNSUPPORTED_INTENT", stage: "intent_derivation", strategy: PLANNED },
        };
      }

      const key = testCase.target === undefined ? `${requirement.id}|${testCase.viewport}` : testCase.id;
      const reuse = settled.get(key);
      if (reuse !== undefined && reuse.verdict !== "fail") {
        owner.set(testCase.id, "agent");
        return toResult(testCase, reuse, deadline);
      }

      const first = await inner.attempt(testCase, 0, Math.min(deadline, now() + DETERMINISTIC_SHARE_MS), signals);
      const firstVerdict = first.kind === "match" ? "pass" : first.kind === "mismatch" ? "fail" : null;
      if (cancelled()) return first;
      const input: LoopInput = {
        spec,
        requirement: `${requirement.text} Expected: ${requirement.expected}`,
        caseNote: caseNote(testCase),
        adapter,
        model,
        origin: new URL(options.origin).origin,
        deadline,
        now,
        cancelled,
      };
      // The cheap second opinion first: one look at what the rules did.
      if (firstVerdict !== null && (first.kind === "match" || first.kind === "mismatch")) {
        const opinion = await review(input, first.actions ?? [], firstVerdict).catch(() => ({ agrees: false, unavailable: false }));
        if (opinion.agrees) {
          owner.set(testCase.id, "inner");
          return first;
        }
      }
      await restart(testCase);
      const found = await investigate(input);
      // With no model to be had, a failure the rules reached stands and is
      // confirmed as usual. A pass nobody else has looked at does not.
      if (found.unavailable === true && first.kind === "mismatch") {
        owner.set(testCase.id, "inner");
        return first;
      }
      if (firstVerdict !== null) {
        if (found.verdict === firstVerdict) {
          owner.set(testCase.id, "inner");
          return first;
        }
        if (found.verdict !== "unsure") {
          owner.set(testCase.id, "agent");
          return {
            kind: "blocked",
            reason: `Not judged: the rule-based test and the AI-planned test reached opposite results (${first.kind === "match" || first.kind === "mismatch" ? first.observed.slice(0, 200) : ""} against ${found.reason.slice(0, 200)}).`,
            actions: [...found.actions],
            interpretation: INTERPRETATION,
            diagnostics: { code: "TEST_DATA_UNAVAILABLE", stage: "comparison", strategy: PLANNED },
          };
        }
      }
      // A verdict only the rules reached, that the investigation could neither
      // confirm nor refute, has had no second opinion and is not reported.
      owner.set(testCase.id, "agent");
      const result = await toResult(testCase, found, deadline);
      settled.set(key, found);
      reported.set(testCase.id, { found, result });
      return result;
    },
    async reset(): Promise<void> {
      await inner.reset();
    },
  };
}
