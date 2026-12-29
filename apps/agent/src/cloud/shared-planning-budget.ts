import type { FirestoreLike } from "./firestore-store.js";

/**
 * Authoritative, shared enforcement of external-planning allowance (§2A, gap 3).
 *
 * The defect this closes: `PlanningBudgets` holds an owner's allowance in one
 * process's memory. A cloud service can run on several instances, so an owner
 * whose next request lands on another instance would get a fresh in-memory
 * allowance — the per-owner ceiling was authoritative only within one process,
 * not across the deployment.
 *
 * This gate is the authority. Before any external planning call, a route asks
 * `reserveCall(ownerId)`; the gate records the call in a store SHARED by every
 * instance (Firestore in production), within a rolling per-owner window, and
 * answers whether the call is permitted. When the window allowance is spent the
 * gate answers `false` and the route degrades to deterministic local planning —
 * exactly as a spent per-run budget does inside the engine. Because the count
 * lives in the shared store, issuing more requests, from any instance, cannot
 * reset it.
 *
 * Two owners never share a window (the key is the authenticated owner id), so
 * independent owners keep independent allowances. One owner's planning for one
 * run draws on one window; after a full window of inactivity the next call
 * starts fresh, so an owner is never locked out forever.
 *
 * Where no shared store can back this gate — a stateless serverless function,
 * or a service started without Firestore — external planning is DISABLED rather
 * than enforced by an in-memory counter that another instance would not see.
 * The route then stays local-first. This is the "disable where enforcement
 * cannot be guaranteed" half of the requirement.
 */
export interface SharedPlanningBudget {
  /**
   * Atomically record one external planning call for this owner in the current
   * window. Returns true when the call is within the window allowance (and has
   * now been counted), false when the allowance is already spent.
   */
  reserveCall(ownerId: string): Promise<boolean>;
  /** A one-line description for the health endpoint and logs. */
  describe(): string;
}

export interface SharedPlanningLimits {
  /** External calls one owner may make within a window. */
  readonly maxCallsPerWindow: number;
  /** The rolling window, in milliseconds. One run's worth of planning. */
  readonly windowMs: number;
}

/** Defaults: one run's planning. Matches the engine's per-run call ceiling and
 * its 15-minute run deadline. */
export const SHARED_PLANNING_DEFAULTS: SharedPlanningLimits = {
  maxCallsPerWindow: 12,
  windowMs: 15 * 60 * 1000,
};

interface WindowRecord {
  readonly windowStart: number;
  readonly calls: number;
}

function reserveWithin(
  record: WindowRecord | null,
  now: number,
  limits: SharedPlanningLimits,
): { permitted: boolean; next: WindowRecord } {
  let windowStart = record?.windowStart ?? now;
  let calls = record?.calls ?? 0;
  if (now - windowStart >= limits.windowMs) {
    windowStart = now;
    calls = 0;
  }
  if (calls >= limits.maxCallsPerWindow) {
    return { permitted: false, next: { windowStart, calls } };
  }
  return { permitted: true, next: { windowStart, calls: calls + 1 } };
}

function readRecord(data: unknown): WindowRecord | null {
  if (typeof data !== "object" || data === null) return null;
  const raw = data as Record<string, unknown>;
  const windowStart = raw["windowStart"];
  const calls = raw["calls"];
  if (typeof windowStart !== "number" || typeof calls !== "number") return null;
  return { windowStart, calls };
}

/**
 * The production gate. The count lives in a Firestore document per owner, read
 * and written inside one transaction, so two instances reserving at once cannot
 * both slip past the ceiling: the store serialises them.
 */
export class FirestoreSharedPlanningBudget implements SharedPlanningBudget {
  readonly #db: FirestoreLike;
  readonly #limits: SharedPlanningLimits;
  readonly #now: () => number;
  readonly #collection: string;

  constructor(
    db: FirestoreLike,
    options: { limits?: SharedPlanningLimits; now?: () => number; collection?: string } = {},
  ) {
    this.#db = db;
    this.#limits = options.limits ?? SHARED_PLANNING_DEFAULTS;
    this.#now = options.now ?? Date.now;
    this.#collection = options.collection ?? "planning-budgets";
  }

  async reserveCall(ownerId: string): Promise<boolean> {
    const doc = this.#db.collection(this.#collection).doc(ownerId);
    return this.#db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(doc);
      const current = snapshot.exists === true && snapshot.data !== undefined ? readRecord(snapshot.data()) : null;
      const { permitted, next } = reserveWithin(current, this.#now(), this.#limits);
      if (permitted) transaction.set(doc, next);
      return permitted;
    });
  }

  describe(): string {
    return `firestore, ${String(this.#limits.maxCallsPerWindow)} external planning calls per owner per ${String(
      Math.round(this.#limits.windowMs / 60000),
    )} min`;
  }
}

/**
 * The gate for a single-instance deployment and for tests. One object is the
 * shared store; passing the SAME instance to two in-process services models the
 * durable store exactly — both see one allowance. It is authoritative only for
 * the instances that share the object, which is why a multi-instance deployment
 * uses the Firestore gate instead.
 */
export class InMemorySharedPlanningBudget implements SharedPlanningBudget {
  readonly #windows = new Map<string, WindowRecord>();
  readonly #limits: SharedPlanningLimits;
  readonly #now: () => number;

  constructor(options: { limits?: SharedPlanningLimits; now?: () => number } = {}) {
    this.#limits = options.limits ?? SHARED_PLANNING_DEFAULTS;
    this.#now = options.now ?? Date.now;
  }

  async reserveCall(ownerId: string): Promise<boolean> {
    const { permitted, next } = reserveWithin(this.#windows.get(ownerId) ?? null, this.#now(), this.#limits);
    if (permitted) this.#windows.set(ownerId, next);
    return permitted;
  }

  describe(): string {
    return `in-memory (single instance), ${String(this.#limits.maxCallsPerWindow)} external planning calls per owner`;
  }
}
