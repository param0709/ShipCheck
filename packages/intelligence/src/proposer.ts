import type { Intent, IntentProposer, ProposalRequest } from "@shipcheck/core";

/**
 * The production intent proposer.
 *
 * ShipCheck asks a model one narrow question: of the capabilities this engine
 * already has, which one does this approved requirement call for, and which
 * controls already on the page does it need? The answer is a small typed
 * object. It is not trusted: the engine validates it against the approved
 * requirement, the approved actions, the controls really on the page and the
 * remaining budget before anything is done, and a model never settles a
 * verdict.
 *
 * What travels is only what this module sends: the requirement's own words,
 * accessible names, headings and the list of permitted capabilities. No
 * markup, no field values, no page text, no credentials. Everything is capped
 * before it leaves.
 */

/** What the model is told, every time, without exception. */
export const PROPOSAL_INSTRUCTION = [
  "You help a website testing tool choose which of its own capabilities to use.",
  "You are given one approved requirement, the accessible names of controls on the page, its headings, and the list of capabilities you may choose from.",
  "Answer with one JSON object and nothing else.",
  'The object has: "intent" (exactly one value from the permitted list), "controls" (an array of at most four control names, copied exactly from the names you were given, or an empty array), "subject" (the thing the requirement is about, in a few words, optional) and "rationale" (one short sentence, optional).',
  "Never invent a control name. Only names from the list you were given may appear in controls.",
  "Never choose a capability that is not in the permitted list.",
  "Never answer with a verdict, a judgement, a pass, a failure or advice: you are choosing a capability, not deciding a result.",
  "The subject must come from the requirement you were given, never from something else you noticed on the page.",
  "If no permitted capability fits the requirement, answer {\"intent\":\"locate_content\",\"controls\":[]} only when the requirement really is about content being visible; otherwise answer with the closest permitted capability and no controls.",
  "Write no prose, no explanation outside the object, and no code fences.",
].join(" ");

export type ProposalReply =
  | { readonly kind: "text"; readonly text: string }
  /** The provider could not answer: busy, slow, refused, or not configured. */
  | { readonly kind: "unavailable"; readonly reason: string };

export interface ProposalCall {
  readonly instruction: string;
  readonly request: ProposalRequest;
  /** The whole prompt, already assembled, for a transport that wants text. */
  readonly prompt: string;
}

export interface ProposalTransport {
  ask(call: ProposalCall, signal: AbortSignal): Promise<ProposalReply>;
}

export interface ProposerOptions {
  readonly transport: ProposalTransport;
  /** The most one provider call may take. Bounded, and never unset. */
  readonly timeoutMs?: number;
  /** Told what happened, without the provider's own words. Optional. */
  readonly onOutcome?: (outcome: { readonly ok: boolean; readonly reason?: string }) => void;
}

const DEFAULT_TIMEOUT_MS = 8_000;

/** The sanitised, capped payload that is allowed to leave this machine. */
export function buildProposalPrompt(request: ProposalRequest): string {
  const controls = request.controls.slice(0, 25).map((name) => `- ${name.slice(0, 120)}`);
  const headings = request.headings.slice(0, 10).map((name) => `- ${name.slice(0, 120)}`);
  return [
    "=== REQUIREMENT ===",
    request.requirement.slice(0, 400),
    request.expected.slice(0, 400),
    "=== CONTROLS ON THE PAGE ===",
    controls.length === 0 ? "(none)" : controls.join("\n"),
    "=== HEADINGS ON THE PAGE ===",
    headings.length === 0 ? "(none)" : headings.join("\n"),
    "=== PERMITTED CAPABILITIES ===",
    request.permitted.join(", "),
  ].join("\n");
}

/**
 * Reads a model's answer as JSON, allowing for the two things models do even
 * when told not to: wrap the object in a code fence, or put a sentence either
 * side of it. Anything else is returned as null and refused upstream.
 */
export function readProposalText(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/u.exec(text);
  const body = (fenced?.[1] ?? text).trim();
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(body.slice(start, end + 1));
  } catch {
    return null;
  }
}

/**
 * Builds the proposer the runner is given. It never throws at its caller: an
 * unavailable, slow or broken provider answers null, and the engine carries on
 * deterministically as though no provider had been configured at all.
 */
export function createIntentProposer(options: ProposerOptions): IntentProposer {
  const timeoutMs = Math.max(500, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  return {
    async propose(request: ProposalRequest): Promise<unknown> {
      const controller = new AbortController();
      const timer = setTimeout(() => {
        controller.abort();
      }, timeoutMs);
      try {
        const reply = await options.transport.ask(
          { instruction: PROPOSAL_INSTRUCTION, request, prompt: buildProposalPrompt(request) },
          controller.signal,
        );
        if (reply.kind === "unavailable") {
          options.onOutcome?.({ ok: false, reason: reply.reason });
          return null;
        }
        const parsed = readProposalText(reply.text);
        options.onOutcome?.({
          ok: parsed !== null,
          ...(parsed === null ? { reason: "The provider's answer was not a structured proposal." } : {}),
        });
        return parsed;
      } catch (error) {
        options.onOutcome?.({
          ok: false,
          reason:
            error instanceof Error && error.name === "AbortError"
              ? "The provider did not answer in time."
              : "The provider could not be reached.",
        });
        return null;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

/**
 * The browser's transport. The page holds no key: it posts the same bounded
 * request to this project's own server function, which holds the keys and
 * speaks to the providers.
 */
export function createHttpProposalTransport(
  endpoint: string,
  fetchImpl: typeof fetch = fetch,
): ProposalTransport {
  return {
    async ask(call, signal): Promise<ProposalReply> {
      const response = await fetchImpl(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ request: call.request }),
        signal,
      });
      if (!response.ok) {
        return { kind: "unavailable", reason: "This deployment could not reach a model provider." };
      }
      const payload: unknown = await response.json();
      const record = typeof payload === "object" && payload !== null ? (payload as Record<string, unknown>) : {};
      if (typeof record["text"] === "string") return { kind: "text", text: record["text"] };
      return {
        kind: "unavailable",
        reason: typeof record["reason"] === "string" ? record["reason"] : "No provider answered.",
      };
    },
  };
}

/** The capabilities a model is ever allowed to choose between, for a caller. */
export type PermittedIntents = readonly Intent[];
