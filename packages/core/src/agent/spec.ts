import { z } from "zod";

import type { Requirement } from "../contracts.js";
import { type AgentModel, readJsonReply } from "./model.js";

/**
 * A requirement, understood before any page is opened. Reading it first, and
 * apart from the site, is what stops the expectation being fitted to whatever
 * the page happens to show.
 */
export interface RequirementSpec {
  readonly id: string;
  readonly objective: string;
  readonly entities: readonly string[];
  readonly preconditions: readonly string[];
  readonly constraints: readonly string[];
  readonly expected: string;
  /** Statements that must each be observably true for the requirement to hold. */
  readonly assertions: readonly string[];
  readonly needsInteraction: boolean;
  readonly needsPhoneViewport: boolean;
  /** The rule speaks about every item of a list, or about their order. */
  readonly universal: boolean;
  /** The rule is that a bad entry is refused. */
  readonly expectsRejection: boolean;
  readonly testable: "yes" | "ambiguous" | "needs_irreversible" | "needs_external";
  readonly untestableReason: string;
}

const strings = z.array(z.string().max(300)).max(8).catch([]);
const specSchema = z.object({
  id: z.string(),
  objective: z.string().max(300).catch(""),
  entities: strings,
  preconditions: strings,
  constraints: strings,
  expected: z.string().max(400).catch(""),
  assertions: strings,
  needs_interaction: z.boolean().catch(false),
  needs_phone_viewport: z.boolean().catch(false),
  universal: z.boolean().catch(false),
  expects_rejection: z.boolean().catch(false),
  testable: z.enum(["yes", "ambiguous", "needs_irreversible", "needs_external"]).catch("yes"),
  untestable_reason: z.string().max(300).catch(""),
});

export const UNDERSTAND_INSTRUCTION = `You analyse website requirements for an automated tester that browses a public site as an anonymous visitor. For EACH requirement, work only from its words.
Reply with JSON only: {"requirements":[{"id","objective","entities":[],"preconditions":[],"constraints":[],"expected","assertions":[],"needs_interaction","needs_phone_viewport","universal","expects_rejection","testable","untestable_reason"}]}
- assertions: the separate observable facts that must ALL hold, keeping every figure, name, unit and condition exactly as written. Add none that the requirement does not state.
- needs_interaction: true if the visitor must click, type, choose or submit something to see the behaviour.
- needs_phone_viewport: true only if it is about how the page looks or behaves on a phone or narrow screen.
- universal: true if it speaks about every/all/each/only items of a list, or about ordering or filtering a list.
- expects_rejection: true if the rule is that an invalid or incomplete entry is refused.
- testable: "yes" if a visitor can observe it. "ambiguous" if it states nothing measurable (for example "should feel fast" or "looks professional"). "needs_irreversible" if seeing the outcome requires actually paying, ordering, booking, buying, transferring, cancelling, deleting or enrolling. "needs_external" if it requires a real account login, an email or text inbox, the post, staff action or waiting days. A rule about what is shown BEFORE such a step, or about a form refusing bad input, is "yes".`;

const digitsIn = (text: string): string[] => (text.replace(/(\d),(?=\d{3})/gu, "$1").match(/\d+(?:\.\d+)?/gu) ?? []);

/** Drops any assertion carrying a figure the requirement never stated. */
export function ground(source: string, assertions: readonly string[]): readonly string[] {
  const stated = new Set(digitsIn(source));
  return assertions.filter((assertion) => digitsIn(assertion).every((figure) => stated.has(figure)));
}

/** What is known without a model: the requirement's own words. */
export function fallbackSpec(requirement: Requirement): RequirementSpec {
  const text = `${requirement.text} ${requirement.expected}`;
  return {
    id: requirement.id,
    objective: requirement.text,
    entities: [],
    preconditions: requirement.precondition === "" ? [] : [requirement.precondition],
    constraints: requirement.constraints,
    expected: requirement.expected,
    assertions: [requirement.expected],
    needsInteraction: false,
    needsPhoneViewport: /\bphone|mobile (?:screen|view|device)|narrow screen/iu.test(text),
    universal: /\b(?:every|all|each|only|sort|order)/iu.test(text),
    expectsRejection: /\b(?:reject|refuse|invalid|not accept|must not accept|error message|validation)/iu.test(text),
    testable: isSubjective(requirement.text) ? "ambiguous" : "yes",
    untestableReason: "",
  };
}

/**
 * A wish about how something comes across has nothing to measure, whatever a
 * model makes of it, unless it also states a figure or quotes some wording.
 */
const SUBJECTIVE = /\b(?:should|must|ought to) (?:feel|sound|seem)\b|\b(?:tempting|welcoming|intuitive|pleasant|delightful|appealing|attractive|trustworthy|engaging|user[- ]friendly)\b/iu;

export function isSubjective(text: string): boolean {
  return SUBJECTIVE.test(text) && !/\d|[“"'‘][^“”"'‘’]{3,}[”"'’]/u.test(text);
}

const BATCH = 10;

/** Understands a whole document's requirements in a few requests. */
export async function understandRequirements(
  model: AgentModel,
  requirements: readonly Requirement[],
  deadline?: number,
): Promise<ReadonlyMap<string, RequirementSpec>> {
  const out = new Map<string, RequirementSpec>();
  for (let start = 0; start < requirements.length; start += BATCH) {
    const batch = requirements.slice(start, start + BATCH);
    const prompt = batch
      .map((one) => `ID ${one.id}\nRequirement: ${one.text.slice(0, 500)}\nExpected: ${one.expected.slice(0, 400)}`)
      .join("\n\n");
    const reply = await model.ask({
      role: "understand",
      instruction: UNDERSTAND_INSTRUCTION,
      prompt,
      maxOutputTokens: 3_000,
      ...(deadline === undefined ? {} : { deadline }),
    });
    if (reply.kind !== "text") continue;
    const parsed = readJsonReply(reply.text) as { requirements?: unknown[] } | null;
    for (const entry of parsed?.requirements ?? []) {
      const read = specSchema.safeParse(entry);
      if (!read.success) continue;
      const source = batch.find((one) => one.id === read.data.id);
      if (source === undefined) continue;
      const value = read.data;
      const grounded = ground(`${source.text} ${source.expected} ${source.constraints.join(" ")} ${source.precondition}`, value.assertions);
      out.set(source.id, {
        id: source.id,
        objective: value.objective || source.text,
        entities: value.entities,
        preconditions: value.preconditions,
        constraints: value.constraints,
        expected: value.expected || source.expected,
        assertions: grounded.length > 0 ? grounded : [source.expected],
        needsInteraction: value.needs_interaction,
        needsPhoneViewport: value.needs_phone_viewport,
        universal: value.universal,
        expectsRejection: value.expects_rejection,
        testable: value.testable === "yes" && isSubjective(source.text) ? "ambiguous" : value.testable,
        untestableReason: value.untestable_reason,
      });
    }
  }
  return out;
}
