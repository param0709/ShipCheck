/**
 * A per-run ceiling on how much a run may lean on an external model provider.
 *
 * Two things are capped: how many times a provider is called, and how many
 * tokens those calls may consume. Both are counted per run and held in one
 * object, so one run can never spend another run's allowance — a fresh
 * `ModelBudget` is made for each run and handed to the few places that can
 * reach a provider.
 *
 * What is NOT capped here is local inference. The pinned MiniLM model runs on
 * the operator's own machine, costs nothing and sends nothing, so it is
 * counted for honesty but never refused: a run with every provider exhausted
 * still ranks controls by meaning.
 *
 * The budget enforces BEFORE a request leaves the machine, and it counts every
 * provider attempt — the first provider, the fallback, a failure, a timeout.
 * An attempt is reserved synchronously, so two requests in flight at once
 * cannot both pass the last remaining slot.
 */

/** A provider attempt's result, as the budget records it. */
import type { ModelUsage } from "@shipcheck/core";

export type { ModelUsage } from "@shipcheck/core";

export type ModelCallKind = "text" | "unavailable" | "timeout" | "error";

export interface ModelBudgetLimits {
  /** The most external provider attempts one run may make. */
  readonly maxExternalCalls: number;
  /** The most tokens (prompt + output) those attempts may consume. */
  readonly maxExternalTokens: number;
}

/**
 * Justified defaults. A run plans at most 25 cases (`BUDGET.maxTotalCases`),
 * and a model is asked at most once per case that a deterministic rule could
 * not resolve, so a ceiling a little below the case cap bounds the cost without
 * starving an ordinary run that needs a few proposals. Tokens: each proposal
 * prompt is capped small (controls and headings only, ~400-char requirement)
 * and the answer at 220 output tokens, so ~1,500 tokens is a generous bound per
 * call; 20,000 covers a dozen calls with headroom. Both are configurable per
 * run and via the environment.
 */
export const MODEL_BUDGET_DEFAULTS: ModelBudgetLimits = {
  maxExternalCalls: 12,
  maxExternalTokens: 20_000,
};

/** Tokens a single provider attempt consumed, and whether the figures are real. */
export interface TokenReading {
  readonly promptTokens: number;
  readonly outputTokens: number;
  /** True when the provider reported the figures; false when they are estimated. */
  readonly measured: boolean;
}


/**
 * What an attempt will cost at worst, declared before it is dispatched. The
 * prompt is estimated when exact tokenisation is unavailable; the output is the
 * hard cap the request itself sends to the provider, so the provider cannot
 * exceed it. The budget reserves `promptTokens + maxOutputTokens` up front and
 * reconciles against the actual usage when the attempt settles.
 */
export interface ReservationRequest {
  readonly promptTokens: number;
  readonly maxOutputTokens: number;
}

/** A reserved slot. Settle it exactly once, with what the attempt did. */
export interface Reservation {
  readonly ok: true;
  settle(outcome: { readonly provider: string; readonly kind: ModelCallKind; readonly tokens?: TokenReading }): void;
}

export interface BudgetRefusal {
  readonly ok: false;
  readonly reason: string;
}

/** ~4 characters per token is the usual rough rule; used only when a provider reports nothing. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export class ModelBudget {
  readonly #limits: ModelBudgetLimits;
  #calls = 0;
  #inFlight = 0;
  #reservedTokens = 0;
  #promptTokens = 0;
  #outputTokens = 0;
  #measuredTokens = 0;
  #estimatedTokens = 0;
  #local = 0;
  #refusals = 0;
  readonly #byProvider = new Map<string, number>();
  readonly #byOutcome: Record<ModelCallKind, number> = { text: 0, unavailable: 0, timeout: 0, error: 0 };

  constructor(limits: ModelBudgetLimits = MODEL_BUDGET_DEFAULTS) {
    this.#limits = {
      maxExternalCalls: Math.max(0, Math.floor(limits.maxExternalCalls)),
      maxExternalTokens: Math.max(0, Math.floor(limits.maxExternalTokens)),
    };
  }

  get limits(): ModelBudgetLimits {
    return this.#limits;
  }

  /**
   * True when no further external attempt is allowed: calls spent, or the
   * tokens already booked plus those reserved for in-flight attempts have
   * reached the ceiling.
   */
  get exhausted(): boolean {
    return (
      this.#calls + this.#inFlight >= this.#limits.maxExternalCalls ||
      this.#promptTokens + this.#outputTokens + this.#reservedTokens >= this.#limits.maxExternalTokens
    );
  }

  /**
   * Take a slot for one provider attempt, or refuse. The check and both
   * increments happen together and synchronously, so a second caller that has
   * not yet settled still counts against the ceiling — neither the call count
   * nor the token total can be oversubscribed by concurrency.
   *
   * The caller declares the attempt's worst-case cost (estimated prompt plus
   * the request's own maximum output). That whole cost is reserved before the
   * request is dispatched, so the budget can never commit to a request whose
   * worst case would carry it past the ceiling. When the attempt settles, the
   * reservation is released and the actual usage is booked in its place.
   */
  reserve(request: ReservationRequest): Reservation | BudgetRefusal {
    if (this.#calls + this.#inFlight >= this.#limits.maxExternalCalls) {
      this.#refusals += 1;
      return {
        ok: false,
        reason: `The run's model-call budget is spent (${String(this.#limits.maxExternalCalls)} calls), so nothing was sent and planning stayed deterministic.`,
      };
    }
    const cost = Math.max(0, request.promptTokens) + Math.max(0, request.maxOutputTokens);
    if (this.#promptTokens + this.#outputTokens + this.#reservedTokens + cost > this.#limits.maxExternalTokens) {
      this.#refusals += 1;
      return {
        ok: false,
        reason: `The run's model-token budget (${String(this.#limits.maxExternalTokens)} tokens) cannot cover this request's worst case, so nothing was sent and planning stayed deterministic.`,
      };
    }
    this.#inFlight += 1;
    this.#reservedTokens += cost;
    let settled = false;
    return {
      ok: true,
      settle: (outcome): void => {
        if (settled) return;
        settled = true;
        this.#inFlight -= 1;
        this.#reservedTokens -= cost;
        this.#calls += 1;
        this.#byProvider.set(outcome.provider, (this.#byProvider.get(outcome.provider) ?? 0) + 1);
        this.#byOutcome[outcome.kind] += 1;
        if (outcome.tokens !== undefined) {
          this.#promptTokens += Math.max(0, outcome.tokens.promptTokens);
          this.#outputTokens += Math.max(0, outcome.tokens.outputTokens);
          const total = Math.max(0, outcome.tokens.promptTokens) + Math.max(0, outcome.tokens.outputTokens);
          if (outcome.tokens.measured) this.#measuredTokens += total;
          else this.#estimatedTokens += total;
        }
      },
    };
  }

  /** A local MiniLM inference happened. Counted for the record; never refused. */
  localInference(count = 1): void {
    this.#local += Math.max(0, Math.floor(count));
  }

  usage(): ModelUsage {
    return {
      maxExternalCalls: this.#limits.maxExternalCalls,
      maxExternalTokens: this.#limits.maxExternalTokens,
      externalCalls: this.#calls,
      byProvider: Object.fromEntries(this.#byProvider),
      promptTokens: this.#promptTokens,
      outputTokens: this.#outputTokens,
      totalTokens: this.#promptTokens + this.#outputTokens,
      measuredTokens: this.#measuredTokens,
      estimatedTokens: this.#estimatedTokens,
      localInferences: this.#local,
      refusals: this.#refusals,
      exhausted: this.exhausted,
    };
  }

  /** The by-outcome tally, kept for tests and detailed logging. */
  outcomes(): Readonly<Record<ModelCallKind, number>> {
    return { ...this.#byOutcome };
  }
}

/** Reads Gemini's reported token usage, where it is present. */
export function readGeminiUsage(payload: unknown): TokenReading | null {
  const meta = (payload as { usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number } })
    .usageMetadata;
  if (meta === undefined || typeof meta.promptTokenCount !== "number") return null;
  return {
    promptTokens: meta.promptTokenCount,
    outputTokens: typeof meta.candidatesTokenCount === "number" ? meta.candidatesTokenCount : 0,
    measured: true,
  };
}

/** Reads an OpenAI-shaped (Groq) usage block, where it is present. */
export function readChatUsage(payload: unknown): TokenReading | null {
  const usage = (payload as { usage?: { prompt_tokens?: number; completion_tokens?: number } }).usage;
  if (usage === undefined || typeof usage.prompt_tokens !== "number") return null;
  return {
    promptTokens: usage.prompt_tokens,
    outputTokens: typeof usage.completion_tokens === "number" ? usage.completion_tokens : 0,
    measured: true,
  };
}
