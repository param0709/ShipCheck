import type { ProposalReply, ProposalTransport } from "./proposer.js";
import {
  type ModelBudget,
  type TokenReading,
  estimateTokens,
  readChatUsage,
  readGeminiUsage,
} from "./model-budget.js";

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
  /**
   * An authoritative, cross-instance allowance consulted before EVERY provider
   * attempt — each fallback and each retry included, not once per request.
   * It returns true when this attempt may be made, false when the account's
   * shared allowance is spent, in which case the chain stops without sending.
   * Absent means no shared ceiling is enforced on this path (the local
   * per-request budget still applies).
   */
  readonly reserveExternalCall?: () => Promise<boolean>;
}

/** Any bounded piece of work for a provider: what it is told, and what it is given. */
export interface ModelTask {
  readonly instruction: string;
  readonly prompt: string;
  /** How long an answer may be. A proposal needs far less than an explanation. */
  readonly maxOutputTokens?: number;
  /** Whether the answer must be JSON. A proposal is; prose is not. */
  readonly json?: boolean;
}

export type ChainReply =
  | { readonly kind: "text"; readonly text: string; readonly provider: "gemini" | "groq"; readonly model: string }
  | { readonly kind: "unavailable"; readonly reason: string };

export interface ProviderTextChain {
  ask(task: ModelTask, signal?: AbortSignal): Promise<ChainReply>;
  /** Which providers are configured, for honest health reporting. */
  readonly providers: readonly ("gemini" | "groq")[];
}

/**
 * The two providers, in order, for any bounded task. One implementation of the
 * HTTP calls, the timeouts and the failure sentences, used by the engine's
 * intent planning and by the service's own model routes alike.
 *
 * Consent is checked here, at the boundary itself, as well as wherever a
 * proposer is built: without it nothing leaves the machine, whatever keys it
 * holds.
 */
/** A provider attempt's reply together with any token usage it reported. */
interface ProviderAttempt {
  readonly reply: ChainReply;
  readonly usage: TokenReading | null;
}

export function createProviderTextChain(
  config: ProviderChainConfig,
  consent: ProviderConsent = {},
  budget?: ModelBudget,
): ProviderTextChain {
  const fetchImpl = config.fetchImpl ?? fetch;
  const geminiKey = config.geminiKey?.trim() ?? "";
  const groqKey = config.groqKey?.trim() ?? "";
  const geminiModel =
    config.geminiModel?.trim() === "" || config.geminiModel === undefined
      ? DEFAULT_GEMINI_MODEL
      : config.geminiModel;
  const groqModel =
    config.groqModel?.trim() === "" || config.groqModel === undefined ? DEFAULT_GROQ_MODEL : config.groqModel;

  const askGemini = async (task: ModelTask, signal?: AbortSignal): Promise<ProviderAttempt> => {
    const response = await fetchImpl(`${GEMINI_ROOT}/models/${geminiModel}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": geminiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: task.instruction }] },
        contents: [{ role: "user", parts: [{ text: task.prompt }] }],
        generationConfig: {
          temperature: 0,
          maxOutputTokens: task.maxOutputTokens ?? MAX_OUTPUT_TOKENS,
          ...(task.json === false ? {} : { responseMimeType: "application/json" }),
        },
      }),
      ...(signal === undefined ? {} : { signal }),
    });
    if (!response.ok) {
      logFailure("gemini", response.status, await response.text());
      return { reply: { kind: "unavailable", reason: "Gemini could not answer this time." }, usage: null };
    }
    const payload: unknown = await response.json();
    const usage = readGeminiUsage(payload);
    const text = readGeminiText(payload);
    return {
      reply:
        text === null
          ? { kind: "unavailable", reason: "Gemini returned no text." }
          : { kind: "text", text, provider: "gemini", model: geminiModel },
      usage,
    };
  };

  const askGroq = async (task: ModelTask, signal?: AbortSignal): Promise<ProviderAttempt> => {
    const response = await fetchImpl(GROQ_URL, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${groqKey}` },
      body: JSON.stringify({
        model: groqModel,
        temperature: 0,
        max_completion_tokens: task.maxOutputTokens ?? MAX_OUTPUT_TOKENS,
        ...(task.json === false ? {} : { response_format: { type: "json_object" } }),
        messages: [
          { role: "system", content: task.instruction },
          { role: "user", content: task.prompt },
        ],
      }),
      ...(signal === undefined ? {} : { signal }),
    });
    if (!response.ok) {
      logFailure("groq", response.status, await response.text());
      return { reply: { kind: "unavailable", reason: "Groq could not answer this time." }, usage: null };
    }
    const payload: unknown = await response.json();
    const usage = readChatUsage(payload);
    const text = readChatText(payload);
    return {
      reply:
        text === null
          ? { kind: "unavailable", reason: "Groq returned no text." }
          : { kind: "text", text, provider: "groq", model: groqModel },
      usage,
    };
  };

  const providers: ("gemini" | "groq")[] = [];
  if (geminiKey !== "") providers.push("gemini");
  if (groqKey !== "") providers.push("groq");

  return {
    providers,
    async ask(task, signal): Promise<ChainReply> {
      if (consent.consent !== true) {
        return {
          kind: "unavailable",
          reason:
            "No one approved sending a request to a model provider, so nothing was sent.",
        };
      }
      const reasons: string[] = [];
      // The prompt is estimated before dispatch (exact tokenisation is not
      // available here); the output is the hard cap the request sends to the
      // provider. Their sum is the worst case the budget reserves up front.
      const promptEstimate = estimateTokens(task.instruction) + estimateTokens(task.prompt);
      const maxOutput = task.maxOutputTokens ?? MAX_OUTPUT_TOKENS;
      // Tokens a provider did not report are estimated from the prompt it was
      // sent and the answer it gave, and marked as estimated, not measured.
      const estimateFor = (text: string | null): TokenReading => ({
        promptTokens: promptEstimate,
        outputTokens: text === null ? 0 : estimateTokens(text),
        measured: false,
      });
      for (const [key, provider, ask] of [
        [geminiKey, "gemini", askGemini],
        [groqKey, "groq", askGroq],
      ] as const) {
        if (key === "") continue;
        // The authoritative shared allowance is reserved before EACH attempt —
        // this provider, the next one on fallback, and any retry — so the
        // number of provider requests can never exceed the account's allowance,
        // even across separate service instances. A spent allowance is not
        // transient, so the chain stops deterministically, exactly as a spent
        // local budget does below.
        if (consent.reserveExternalCall !== undefined && !(await consent.reserveExternalCall())) {
          reasons.push("The shared planning allowance for this account is spent, so nothing further was sent.");
          break;
        }
        // The budget is checked before the request leaves the machine. Every
        // attempt is counted — a success, a fallback, a failure or a timeout —
        // so a reservation is settled on every path out of the try.
        const reservation = budget?.reserve({ promptTokens: promptEstimate, maxOutputTokens: maxOutput });
        if (reservation !== undefined && reservation.ok === false) {
          reasons.push(reservation.reason);
          // A spent budget is not transient: no later provider would fare
          // differently, so the chain stops here and stays deterministic.
          break;
        }
        try {
          const { reply, usage } = await ask(task, signal);
          const tokens =
            usage ?? estimateFor(reply.kind === "text" ? reply.text : null);
          reservation?.settle({ provider, kind: reply.kind === "text" ? "text" : "unavailable", tokens });
          if (reply.kind === "text") return reply;
          reasons.push(reply.reason);
        } catch (error) {
          if (error instanceof Error && error.name === "AbortError") {
            // A timeout or cancellation is still an attempt that was made.
            reservation?.settle({ provider, kind: "timeout", tokens: estimateFor(null) });
            throw error;
          }
          reservation?.settle({ provider, kind: "error", tokens: estimateFor(null) });
          logFailure("transport", null, String(error));
          reasons.push("A provider could not be reached.");
        }
      }
      return {
        kind: "unavailable",
        reason:
          reasons.length === 0
            ? "No model provider is configured, so the answer came from the records alone."
            : reasons.join(" "),
      };
    },
  };
}

/**
 * A transport that asks the configured providers in turn for one intent
 * proposal. Nothing but the bounded prompt this project assembled is sent.
 */
export function createProviderProposalTransport(
  config: ProviderChainConfig,
  consent: ProviderConsent = {},
  budget?: ModelBudget,
): ProposalTransport {
  const chain = createProviderTextChain(config, consent, budget);
  return {
    async ask(call, signal): Promise<ProposalReply> {
      const reply = await chain.ask(
        { instruction: call.instruction, prompt: call.prompt, json: true },
        signal,
      );
      if (reply.kind === "text") return { kind: "text", text: reply.text };
      return {
        kind: "unavailable",
        reason:
          reply.reason === "No one approved sending a request to a model provider, so nothing was sent."
            ? "No one approved sending a planning request for this run, so nothing was sent and " +
              "intent planning stayed deterministic."
            : reply.reason,
      };
    },
  };
}

/** True when this machine has at least one provider key configured. */
export function hasProviderKeys(config: ProviderChainConfig): boolean {
  return (config.geminiKey?.trim() ?? "") !== "" || (config.groqKey?.trim() ?? "") !== "";
}
