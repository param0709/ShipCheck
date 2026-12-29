import { ModelBudget, MODEL_BUDGET_DEFAULTS, type ModelBudgetLimits } from "@shipcheck/intelligence";

/**
 * A server-side external-planning allowance, held per owner, for the HTTP
 * planning routes (`/api/intent`, `/api/assistant`).
 *
 * The defect this closes: each of those routes used to build a FRESH
 * `ModelBudget` for every request, so a client could reset a run's whole
 * allowance simply by issuing another request — the per-run ceiling the main
 * execution service enforces was not enforced on the browser-facing planning
 * paths at all. An untrusted browser counter is no defence: the limit has to be
 * kept on the server.
 *
 * Here the budget for an owner is created once and reused across every planning
 * request that owner makes within a rolling window, so the owner's calls and
 * tokens accumulate against ONE allowance. Issuing more requests cannot reset
 * it; it only draws the allowance down faster. When it is spent the provider
 * chain degrades to deterministic local planning (it returns `unavailable`),
 * exactly as a spent per-run budget does inside the engine.
 *
 * The window exists so an owner who stops planning for a while is not locked
 * out forever: after `windowMs` of inactivity the next request starts a fresh
 * allowance. While an owner keeps issuing requests the window keeps sliding and
 * the same budget keeps being drawn down, which is the property that matters.
 *
 * The key is the authenticated owner id, established server-side from the
 * session cookie — never anything the client sends in a body or header.
 *
 * Note on scope. This registry governs the stateful planning service. A
 * stateless serverless planning function (the hosted browser-demo
 * `api/intent.ts` / `api/assistant.ts`) cannot share a per-owner allowance
 * across its own invocations without an external shared store, which would be
 * disproportionate infrastructure for a demonstration path; those functions are
 * bounded per request and are not the path a real cloud validation run plans
 * through. The authoritative per-run allowance for real runs is enforced inside
 * the execution engine (`run-service`, the cloud worker), where a single
 * `ModelBudget` is made per run and never reset.
 */
export class PlanningBudgets {
  readonly #byOwner = new Map<string, { budget: ModelBudget; touched: number }>();
  readonly #limits: ModelBudgetLimits;
  readonly #windowMs: number;
  readonly #now: () => number;

  constructor(options: { limits?: ModelBudgetLimits; windowMs?: number; now?: () => number } = {}) {
    this.#limits = options.limits ?? MODEL_BUDGET_DEFAULTS;
    // One run's worth of planning. The main execution service caps a run at
    // 15 minutes (`BUDGET.runTimeLimitMs`); the same span bounds a window here,
    // so an owner's planning for one run draws on one allowance.
    this.#windowMs = options.windowMs ?? 15 * 60 * 1000;
    this.#now = options.now ?? Date.now;
  }

  /**
   * The shared budget for this owner. The same object is returned for every
   * request within the window, so a second request cannot reset the first's
   * accounting; a new object is only ever made after a full window of silence.
   */
  for(ownerId: string): ModelBudget {
    const now = this.#now();
    this.#prune(now);
    const existing = this.#byOwner.get(ownerId);
    if (existing !== undefined) {
      existing.touched = now;
      return existing.budget;
    }
    const budget = new ModelBudget(this.#limits);
    this.#byOwner.set(ownerId, { budget, touched: now });
    return budget;
  }

  /** Owners with a live budget right now — for tests and logging only. */
  get size(): number {
    this.#prune(this.#now());
    return this.#byOwner.size;
  }

  #prune(now: number): void {
    for (const [ownerId, entry] of this.#byOwner) {
      if (now - entry.touched >= this.#windowMs) this.#byOwner.delete(ownerId);
    }
  }
}
