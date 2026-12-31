import { type AgentAsk, type AgentModel, type AgentReply, type AgentRole, redact, redactPersonal } from "@shipcheck/core";

import {
  type ModelBudget,
  type ModelBudgetLimits,
  type TokenReading,
  estimateTokens,
  readChatUsage,
  readGeminiUsage,
} from "./model-budget.js";
import { DEFAULT_GEMINI_MODEL, DEFAULT_GROQ_MODEL, type ProviderChainConfig } from "./providers.js";

/**
 * The models behind the AI-planned runner, used within free-tier quotas.
 *
 * Requests are spaced per model, a model that says it is busy or spent is left
 * alone for as long as it asks, and the reviewing role prefers a different
 * model from the planning one. Nothing is sent without consent, and every
 * attempt is counted against the run's own budget.
 */

const GEMINI_ROOT = "https://generativelanguage.googleapis.com/v1beta";
const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
export const SECOND_GEMINI_MODEL = "gemini-3.1-flash-lite";
/**
 * Further free-tier models, used only once the two above are spent or busy:
 * each has its own daily allowance.
 */
export const RESERVE_GEMINI_MODELS = ["gemini-3-flash-preview", "gemma-4-26b-a4b-it", "gemma-4-31b-it"] as const;
export const RESERVE_GROQ_MODELS = ["qwen/qwen3.8-27b", "openai/gpt-oss-20b"] as const;

/** A planned investigation needs far more than a single proposal does. */
export const AGENT_BUDGET_DEFAULTS: ModelBudgetLimits = {
  maxExternalCalls: 300,
  maxExternalTokens: 1_500_000,
};

interface Candidate {
  readonly provider: "gemini" | "groq";
  readonly model: string;
}

interface Pace {
  readyAt: number;
  off: boolean;
}

export interface AgentModelOptions {
  readonly consent: boolean;
  readonly budget?: ModelBudget;
  readonly fetchImpl?: typeof fetch;
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
  /** The least time between two requests to one model. */
  readonly spacingMs?: number;
}

/** Quota belongs to the account, so every run in this process shares it. */
const shared = new Map<string, Pace>();
const TIMEOUT_MS = 20_000;
const ATTEMPTS = 4;
const SPACING_MS = 4_300;
/** Groq's free tier allows 8,000 tokens a minute, so only small requests go there. */
const GROQ_PROMPT_CEILING = 5_000;

export function resetAgentPacing(): void {
  shared.clear();
}

const seconds = (text: string): number | null => {
  const found = /"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/u.exec(text);
  return found === null ? null : Number(found[1]);
};

export function createAgentModel(config: ProviderChainConfig, options: AgentModelOptions): AgentModel {
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const spacing = options.spacingMs ?? SPACING_MS;
  const geminiKey = config.geminiKey?.trim() ?? "";
  const groqKey = config.groqKey?.trim() ?? "";
  const primary = config.geminiModel?.trim() || DEFAULT_GEMINI_MODEL;
  const second = primary === SECOND_GEMINI_MODEL ? DEFAULT_GEMINI_MODEL : SECOND_GEMINI_MODEL;
  const groq = config.groqModel?.trim() || DEFAULT_GROQ_MODEL;
  const cache = new Map<string, AgentReply>();

  const pool = (role: AgentRole): readonly Candidate[] => {
    const asGemini = (model: string): Candidate => ({ provider: "gemini", model });
    const asGroq = (model: string): Candidate => ({ provider: "groq", model });
    const [flash, ...gemma] = RESERVE_GEMINI_MODELS;
    const quick = geminiKey === "" ? [] : (role === "judge" ? [second, primary] : [primary, second]).map(asGemini);
    const others = groqKey === "" ? [] : [groq, ...RESERVE_GROQ_MODELS].map(asGroq);
    const reserve = geminiKey === "" ? [] : [flash].map(asGemini);
    const slow = geminiKey === "" ? [] : gemma.map(asGemini);
    return [...quick, ...reserve, ...others, ...slow];
  };
  const pace = (model: string): Pace => {
    let found = shared.get(model);
    if (found === undefined) {
      found = { readyAt: 0, off: false };
      shared.set(model, found);
    }
    return found;
  };

  const usable = (one: Candidate, promptTokens: number): boolean => !pace(one.model).off && (one.provider === "gemini" || promptTokens <= GROQ_PROMPT_CEILING);

  const send = async (candidate: Candidate, request: AgentAsk, signal: AbortSignal): Promise<{ readonly status: number; readonly body: string; readonly retryAfter: number | null }> => {
    const gemini = candidate.provider === "gemini";
    const response = await fetchImpl(gemini ? `${GEMINI_ROOT}/models/${candidate.model}:generateContent` : GROQ_URL, {
      method: "POST",
      headers: gemini
        ? { "content-type": "application/json", "x-goog-api-key": geminiKey }
        : { "content-type": "application/json", authorization: `Bearer ${groqKey}` },
      body: JSON.stringify(
        gemini
          ? {
              systemInstruction: { parts: [{ text: request.instruction }] },
              contents: [{ role: "user", parts: [{ text: request.prompt }] }],
              generationConfig: {
                temperature: 0,
                // Thinking is billed inside the output allowance.
                maxOutputTokens: request.maxOutputTokens + (candidate.model.startsWith("gemma") ? 1_800 : 700),
                responseMimeType: "application/json",
                // Gemma takes no thinking level.
                ...(candidate.model.startsWith("gemma") ? {} : { thinkingConfig: { thinkingLevel: request.role === "plan" && candidate.model.includes("lite") ? "minimal" : "low" } }),
              },
            }
          : {
              model: candidate.model,
              temperature: 0,
              max_completion_tokens: request.maxOutputTokens + 700,
              // Only the gpt-oss models take an effort level of "low".
              ...(candidate.model.includes("gpt-oss") ? { reasoning_effort: "low" } : {}),
              response_format: { type: "json_object" },
              messages: [
                { role: "system", content: request.instruction },
                { role: "user", content: request.prompt },
              ],
            },
      ),
      signal,
    });
    const header = Number(response.headers.get("retry-after") ?? "");
    return { status: response.status, body: await response.text(), retryAfter: Number.isFinite(header) && header > 0 ? header : null };
  };

  const read = (candidate: Candidate, body: string): { readonly text: string | null; readonly usage: TokenReading | null } => {
    let payload: unknown;
    try {
      payload = JSON.parse(body);
    } catch {
      return { text: null, usage: null };
    }
    if (candidate.provider === "gemini") {
      const parts = (payload as { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[] }).candidates?.[0]?.content?.parts ?? [];
      const text = parts.filter((part) => part.thought !== true).map((part) => part.text ?? "").join("").trim();
      return { text: text === "" ? null : text, usage: readGeminiUsage(payload) };
    }
    const content = (payload as { choices?: { message?: { content?: unknown } }[] }).choices?.[0]?.message?.content;
    return { text: typeof content === "string" && content.trim() !== "" ? content.trim() : null, usage: readChatUsage(payload) };
  };

  return {
    async ask(given: AgentAsk): Promise<AgentReply> {
      if (!options.consent) return { kind: "unavailable", reason: "no one approved sending page content to a model provider" };
      // Page text can carry a credential (a token in a link, a key on a
      // settings page). It is removed before anything leaves the machine.
      const request: AgentAsk = { ...given, prompt: redactPersonal(redact(given.prompt, Number.MAX_SAFE_INTEGER)) };
      const key = `${request.role}\u0000${request.instruction}\u0000${request.prompt}`;
      const known = cache.get(key);
      if (known !== undefined) return known;
      const promptTokens = estimateTokens(request.instruction) + estimateTokens(request.prompt);
      const deadline = request.deadline ?? Number.POSITIVE_INFINITY;
      const failed = new Set<string>();
      let reason = "no model provider is configured";

      for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
        const open = pool(request.role).filter((one) => usable(one, promptTokens));
        if (open.length === 0) break;
        const wait = (one: Candidate): number => Math.max(0, pace(one.model).readyAt - now()) + (failed.has(one.model) ? 2_000 : 0);
        // The preferred model unless it would keep us waiting noticeably longer.
        const soonest = [...open].sort((a, b) => wait(a) - wait(b))[0]!;
        const chosen = wait(open[0]!) <= wait(soonest) + 1_500 ? open[0]! : soonest;
        const delay = Math.max(0, pace(chosen.model).readyAt - now());
        if (now() + delay + 2_500 > deadline) {
          reason = "the model quota left no room before this case's time limit";
          break;
        }
        const state = pace(chosen.model);
        // Booked before sleeping, so a concurrent caller queues behind.
        state.readyAt = now() + delay + (chosen.provider === "groq" ? Math.max(spacing, (promptTokens / 8_000) * 60_000) : spacing);
        if (delay > 0) await sleep(delay);

        const reservation = options.budget?.reserve({ promptTokens, maxOutputTokens: request.maxOutputTokens + 700 });
        if (reservation !== undefined && !reservation.ok) return { kind: "unavailable", reason: reservation.reason };
        const spent = (text: string | null): TokenReading => ({ promptTokens, outputTokens: text === null ? 0 : estimateTokens(text), measured: false });
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), Math.max(1_000, Math.min(TIMEOUT_MS, deadline - now())));
        try {
          const { status, body, retryAfter } = await send(chosen, request, controller.signal);
          const { text, usage } = status === 200 ? read(chosen, body) : { text: null, usage: null };
          reservation?.settle({ provider: chosen.provider, kind: text === null ? "unavailable" : "text", tokens: usage ?? spent(text) });
          if (text !== null) {
            const reply: AgentReply = { kind: "text", text, model: chosen.model };
            if (cache.size >= 300) cache.clear();
            cache.set(key, reply);
            return reply;
          }
          failed.add(chosen.model);
          reason = status === 429 ? "the free-tier quota is used up for now" : `the provider answered ${String(status)}`;
          // The operator's log: which limit was met and how long it asks for.
          const limit = [...body.matchAll(/"(?:quotaId|quotaValue|retryDelay)"\s*:\s*"([^"]*)"/gu)].map((found) => found[1]).join(" ");
          console.error(`[agent] ${chosen.model} ${String(status)}: ${limit === "" ? body.replace(/\s+/gu, " ").slice(0, 160) : limit}`);
          // Too large for this model's minute allowance: nothing to wait out.
          if (status === 429 && body.includes("Request too large")) continue;
          if (status === 429) {
            const asked = retryAfter ?? seconds(body);
            if (/PerDay|per day|\(RPD\)|\(TPD\)/u.test(body) || (asked ?? 0) > 600) state.off = true;
            else state.readyAt = Math.max(state.readyAt, now() + ((asked ?? 30) + 1) * 1_000);
          } else if (status === 404 || status === 401 || status === 403) state.off = true;
          else if (status >= 500) state.readyAt = Math.max(state.readyAt, now() + 12_000);
        } catch (error) {
          reservation?.settle({ provider: chosen.provider, kind: error instanceof Error && error.name === "AbortError" ? "timeout" : "error", tokens: spent(null) });
          failed.add(chosen.model);
          reason = "the provider could not be reached in time";
        } finally {
          clearTimeout(timer);
        }
      }
      return { kind: "unavailable", reason };
    },
  };
}
