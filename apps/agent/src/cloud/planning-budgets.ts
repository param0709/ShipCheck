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
 * Note on scope (updated for 7C.3A gap 3). This registry bounds one owner's
 * TOKENS per request within a single instance; it is held in process memory, so
 * on its own it is not authoritative across a multi-instance deployment. The
 * authoritative ceiling on the NUMBER of external planning calls per owner now
 * lives in `SharedPlanningBudget` (`shared-planning-budget.ts`), a Firestore-
 * backed gate the routes consult before every external call, so an owner's
 * allowance holds across every instance. Where no shared store backs a path
 * (the stateless serverless demo, or a service started without Firestore),
 * external planning is disabled rather than enforced by an in-memory counter.
 * The authoritative per-run allowance for real validation runs is enforced
 * inside the execution engine (`run-service`, the cloud worker), where a single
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
