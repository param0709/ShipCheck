import type { ProposalCall, ProposalReply, ProposalTransport } from "./proposer.js";

/**
 * Talking to a model provider from a machine that holds the keys.
 *
 * The browser never uses this: it posts to this project's own server function,
 * which holds the keys. This is for the local agent, which runs on the
 * operator's own machine and is itself the server for that run. Keys are read
 * from the environment by the caller and never logged, never recorded in a
 * report, and never sent anywhere but the provider.
 *
 * Two providers, in order, because a busy model is an ordinary event: Gemini
 * Flash first, then Groq. If neither answers, the caller is told it is
 * unavailable and the engine carries on without a model.
 */

const GEMINI_ROOT = "https://generativelanguage.googleapis.com/v1beta";
const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";

/** A proposal is a small object; there is no reason to allow a long answer. */
const MAX_OUTPUT_TOKENS = 220;

export interface ProviderChainConfig {
  readonly geminiKey?: string;
  readonly geminiModel?: string;
  readonly groqKey?: string;
  readonly groqModel?: string;
  readonly fetchImpl?: typeof fetch;
}

export const DEFAULT_GEMINI_MODEL = "gemini-flash-lite-latest";
export const DEFAULT_GROQ_MODEL = "openai/gpt-oss-120b";

/** The provider's own words stay here, in the operator's log. */
function logFailure(provider: string, status: number | null, detail: string): void {
  const head = detail.replace(/\s+/gu, " ").slice(0, 300);
  console.error(`[intent] ${provider} ${status === null ? "network" : String(status)}: ${head}`);
}

function readGeminiText(payload: unknown): string | null {
  const candidates = (payload as { candidates?: readonly { content?: { parts?: readonly { text?: string }[] } }[] })
    .candidates;
  if (!Array.isArray(candidates) || candidates.length === 0) return null;
  const parts: readonly { readonly text?: string }[] = candidates[0]?.content?.parts ?? [];
  const text = parts
    .map((part) => part.text ?? "")
    .join("")
    .trim();
  return text === "" ? null : text;
}

function readChatText(payload: unknown): string | null {
  const choices = (payload as { choices?: readonly { message?: { content?: unknown } }[] }).choices;
  if (!Array.isArray(choices) || choices.length === 0) return null;
  const content = choices[0]?.message?.content;
  if (typeof content !== "string" || content.trim() === "") return null;
  return content.trim();
}

/**
 * A transport that asks the configured providers in turn. Nothing but the
 * bounded prompt this project assembled is sent.
 */
/** What the caller must state before any request may leave this machine. */
export interface ProviderConsent {
  /**
   * Whether the person approved sending a bounded planning request to a
   * provider for this run. False or absent means nothing is sent, whatever
   * keys the machine holds: the check lives here, at the boundary itself, as
   * well as wherever the proposer is built.
   */
  readonly consent?: boolean;
}

export function createProviderProposalTransport(
  config: ProviderChainConfig,
  consent: ProviderConsent = {},
): ProposalTransport {
  const fetchImpl = config.fetchImpl ?? fetch;
  const geminiKey = config.geminiKey?.trim() ?? "";
  const groqKey = config.groqKey?.trim() ?? "";

  const askGemini = async (call: ProposalCall, signal: AbortSignal): Promise<ProposalReply> => {
    const model = config.geminiModel?.trim() === "" || config.geminiModel === undefined
      ? DEFAULT_GEMINI_MODEL
      : config.geminiModel;
    const response = await fetchImpl(`${GEMINI_ROOT}/models/${model}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": geminiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: call.instruction }] },
        contents: [{ role: "user", parts: [{ text: call.prompt }] }],
        generationConfig: {
          temperature: 0,
          maxOutputTokens: MAX_OUTPUT_TOKENS,
          responseMimeType: "application/json",
        },
      }),
      signal,
    });
    if (!response.ok) {
      logFailure("gemini", response.status, await response.text());
      return { kind: "unavailable", reason: "Gemini could not answer this time." };
    }
    const text = readGeminiText(await response.json());
    return text === null ? { kind: "unavailable", reason: "Gemini returned no text." } : { kind: "text", text };
  };

  const askGroq = async (call: ProposalCall, signal: AbortSignal): Promise<ProposalReply> => {
    const response = await fetchImpl(GROQ_URL, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${groqKey}` },
      body: JSON.stringify({
        model: config.groqModel?.trim() === "" || config.groqModel === undefined
          ? DEFAULT_GROQ_MODEL
          : config.groqModel,
        temperature: 0,
        max_completion_tokens: MAX_OUTPUT_TOKENS,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: call.instruction },
          { role: "user", content: call.prompt },
        ],
      }),
      signal,
    });
    if (!response.ok) {
      logFailure("groq", response.status, await response.text());
      return { kind: "unavailable", reason: "Groq could not answer this time." };
    }
    const text = readChatText(await response.json());
    return text === null ? { kind: "unavailable", reason: "Groq returned no text." } : { kind: "text", text };
  };

  return {
    async ask(call, signal): Promise<ProposalReply> {
      if (consent.consent !== true) {
        return {
          kind: "unavailable",
          reason:
            "No one approved sending a planning request for this run, so nothing was sent and " +
            "intent planning stayed deterministic.",
        };
      }
      const reasons: string[] = [];
      for (const [key, ask] of [
        [geminiKey, askGemini],
        [groqKey, askGroq],
      ] as const) {
        if (key === "") continue;
        try {
          const reply = await ask(call, signal);
          if (reply.kind === "text") return reply;
          reasons.push(reply.reason);
        } catch (error) {
          if (error instanceof Error && error.name === "AbortError") throw error;
          logFailure("transport", null, String(error));
          reasons.push("A provider could not be reached.");
        }
      }
      return {
        kind: "unavailable",
        reason:
          reasons.length === 0
            ? "No model provider is configured on this machine, so intent planning stayed deterministic."
            : reasons.join(" "),
      };
    },
  };
}

/** True when this machine has at least one provider key configured. */
export function hasProviderKeys(config: ProviderChainConfig): boolean {
  return (config.geminiKey?.trim() ?? "") !== "" || (config.groqKey?.trim() ?? "") !== "";
}
