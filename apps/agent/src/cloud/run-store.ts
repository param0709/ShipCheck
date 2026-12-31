import { randomUUID } from "node:crypto";

import type { Progress, RunEvent, RunSnapshot } from "@shipcheck/core";

import { CLAIMABLE_STATES, canTransition, isTerminal, type RunState } from "./lifecycle.js";

/** What the browser asked for, as the engine will receive it. */
export interface ExecutionRequest {
  readonly origin: string;
  readonly envelope: unknown;
  readonly cases: readonly unknown[];
  readonly requirements: readonly unknown[];
  readonly allowModelPlanning: boolean;
  /** Separate approval to send page content to a model. Absent means denied. */
  readonly allowPageContext?: boolean;
  /** Which wording the person agreed to, kept with the run as the record of consent. */
  readonly pageContextConsent?: string;
}

export interface RunRecord {
  readonly runId: string;
  /** Server-verified owner. A run id alone never grants access. */
  readonly ownerId: string;
  readonly state: RunState;
  readonly createdAt: string;
  readonly updatedAt: string;
  /** The caller's own key for this submission, so a retry is not a second run. */
  readonly idempotencyKey: string;
  readonly origin: string;
  readonly revision: number;
  /** Where the request body lives. Inline for small ones, a reference for large. */
  readonly request: ExecutionRequest | null;
  readonly requestRef: string | null;
  readonly dispatch: {
    readonly attempts: number;
    readonly executionName: string | null;
    readonly operationName: string | null;
    readonly lastError: string | null;
  };
  readonly claim: {
    readonly workerId: string;
    readonly claimedAt: string;
    /** Rises with every claim; an older worker's writes are refused. */
    readonly fencingToken: number;
  } | null;
  readonly progress: Progress | null;
  readonly lastSequence: number;
  readonly deadlineAt: string;
  readonly cancelRequestedAt: string | null;
  readonly result: RunResult | null;
  readonly terminalAt: string | null;
  /**
   * When this record may be deleted. Set once the run ends, and read by the
   * database's own TTL policy, so a finished run does not sit in the database
   * for ever. Null while the run is still going.
   */
  readonly purgeAt: string | null;
  readonly failureReason: string | null;
}

export interface RunResult {
  readonly status: "completed" | "cancelled" | "failed";
  readonly counts: { readonly passed: number; readonly failed: number; readonly unchecked: number };
  readonly runState: string;
  readonly rankerMode: "semantic" | "limited";
  /** Inline for a small snapshot, a storage reference for a large one. */
  readonly snapshot: RunSnapshot | null;
  readonly snapshotRef: string | null;
  readonly evidenceIncluded: boolean;
  readonly durationMs: number;
}

export interface NewRun {
  /**
   * The identifier to use. The orchestrator mints it so that an offloaded
   * request can be stored under the run's own prefix before the record exists;
   * a store that is given none mints its own.
   */
  readonly runId?: string;
  readonly ownerId: string;
  readonly idempotencyKey: string;
  readonly request: ExecutionRequest;
  /**
   * Where the request was put, when it is too large to keep in the record. A
   * Firestore document is bounded, and a plan of many cases can exceed it, so
   * the orchestrator writes the request to the private bucket and keeps only
   * this reference. The worker reads whichever of the two is present.
   */
  readonly requestRef?: string | null;
  readonly deadlineMs: number;
}

export interface ClaimedRun {
  readonly record: RunRecord;
  readonly fencingToken: number;
}

/**
 * What admission costs: how many runs may be going at once, and how many of
 * those may belong to one person. Both are checked inside the same
 * transaction that creates the run, so two backend instances cannot each
 * decide there was room.
 */
export interface AdmissionLimits {
  readonly maxActiveRuns: number;
  readonly maxActiveRunsPerUser: number;
}

export type Admission =
  | { readonly kind: "created"; readonly record: RunRecord }
  | { readonly kind: "duplicate"; readonly record: RunRecord }
  | { readonly kind: "busy"; readonly scope: "platform" | "owner"; readonly detail: string };

/**
 * One active run's hold on capacity. It is released when the run reaches a
 * terminal state, and recovered if that release never happened — a hold whose
 * run is gone, finished or past its deadline is not a hold at all.
 */
export interface Reservation {
  readonly runId: string;
  readonly ownerId: string;
  readonly deadlineAt: string;
  readonly createdAt: string;
}

/**
 * Durable state for runs. Everything the orchestrator and the worker know
 * about a run passes through here, so that a backend restart, a second
 * instance or a retried dispatch cannot invent a different story.
 *
 * Implementations: an in-memory one, used by tests and by a single-process
 * local deployment, and a Firestore one for production. Both honour the same
 * rules, and the tests that matter run against both wherever possible.
 */
export interface RunStore {
  /**
   * Admits a run: in one atomic step it recovers abandoned capacity, enforces
   * the platform and per-owner limits, honours this owner's idempotency key,
   * creates the record and takes its hold on capacity. Nothing here is a
   * read followed by a write, because two instances doing that would both
   * find room.
   */
  admit(run: NewRun, limits: AdmissionLimits): Promise<Admission>;
  /** The holds on capacity as they stand, for health and for reconciliation. */
  reservations(): Promise<readonly Reservation[]>;
  /**
   * Drops holds whose run is gone, finished or past its deadline. Admission
   * does this too; reconciliation does it so that a deployment with nobody
   * submitting still recovers.
   */
  recoverCapacity(now: Date): Promise<number>;
  get(runId: string): Promise<RunRecord | null>;
  listByOwner(ownerId: string, limit: number): Promise<readonly RunRecord[]>;
  /**
   * Moves a run from one of the expected states to another, atomically.
   * Returns null when the run is not in one of those states, which is how a
   * duplicate or late caller is refused rather than overwriting the truth.
   */
  transition(
    runId: string,
    from: readonly RunState[],
    to: RunState,
    patch?: RunPatch,
  ): Promise<RunRecord | null>;
  /** Takes the run for a worker, raising its fencing token. */
  claim(runId: string, workerId: string): Promise<ClaimedRun | null>;
  /** Appends ordered events. A stale fencing token is refused. */
  appendEvents(runId: string, events: readonly RunEvent[], fencingToken: number): Promise<number>;
  readEvents(runId: string, afterSequence: number, limit: number): Promise<readonly RunEvent[]>;
  saveProgress(runId: string, progress: Progress, fencingToken: number): Promise<boolean>;
  /** Records the final outcome. Refused once the run is terminal. */
  publishResult(runId: string, result: RunResult, fencingToken: number): Promise<RunRecord | null>;
  /** Runs past their deadline and not yet in a terminal state. */
  stale(now: Date, limit: number): Promise<readonly RunRecord[]>;
  /** Every run that has not reached a terminal state, across all owners. */
  active(limit: number): Promise<readonly RunRecord[]>;
}

export interface RunPatch {
  readonly dispatch?: Partial<RunRecord["dispatch"]>;
  readonly failureReason?: string | null;
  readonly cancelRequestedAt?: string | null;
  readonly result?: RunResult | null;
  readonly requestRef?: string | null;
  readonly request?: ExecutionRequest | null;
}

export function newRunId(): string {
  // Globally unique and opaque: it carries no owner, no origin and no order.
  return `run_${randomUUID().replace(/-/g, "")}`;
}

/** When a run that ended now may be deleted. */
export function purgeAfter(endedAt: string): string {
  return new Date(Date.parse(endedAt) + RUN_RETENTION_MS).toISOString();
}

function applyPatch(record: RunRecord, to: RunState, patch: RunPatch | undefined, now: string): RunRecord {
  return {
    ...record,
    state: to,
    updatedAt: now,
    terminalAt: isTerminal(to) ? (record.terminalAt ?? now) : record.terminalAt,
    purgeAt: isTerminal(to) ? (record.purgeAt ?? purgeAfter(now)) : record.purgeAt,
    dispatch: { ...record.dispatch, ...(patch?.dispatch ?? {}) },
    failureReason: patch?.failureReason === undefined ? record.failureReason : patch.failureReason,
    cancelRequestedAt:
      patch?.cancelRequestedAt === undefined ? record.cancelRequestedAt : patch.cancelRequestedAt,
    result: patch?.result === undefined ? record.result : patch.result,
    requestRef: patch?.requestRef === undefined ? record.requestRef : patch.requestRef,
    request: patch?.request === undefined ? record.request : patch.request,
  };
}

/** The words the person sees when there is no room. One place, both stores. */
/**
 * How long an idempotency pointer is honoured. Long enough that every retry a
 * client could sensibly make lands on the same execution, short enough that
 * the same test tomorrow is a new one.
 */
/** How long a finished run and its events are kept before deletion. */
export const RUN_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export const IDEMPOTENCY_RETENTION_MS = 24 * 60 * 60 * 1000;

export const BUSY_PLATFORM =
  "ShipCheck is already testing a site. Runs are queued one at a time while the trial budget lasts.";
export const BUSY_OWNER = "You already have a run going. Wait for it to finish, or stop it first.";

/**
 * Whether a hold on capacity is no longer real: its run is gone, it has
 * finished, or its own deadline has passed. A hold is never trusted past the
 * deadline of the run that took it, so a crash between the terminal write and
 * the release cannot wedge the platform.
 */
export function abandoned(record: RunRecord | null, held: Reservation, now: Date): boolean {
  if (record === null) return true;
  if (record.terminalAt !== null || isTerminal(record.state)) return true;
  return Date.parse(held.deadlineAt) <= now.getTime();
}

/**
 * The in-memory store. Complete in behaviour, not in durability: a restart
 * forgets everything, which is exactly why production uses Firestore. Tests
 * use this so that orchestration, fencing and recovery can be exercised
 * without a cloud project.
 */
export class InMemoryRunStore implements RunStore {
  readonly #runs = new Map<string, RunRecord>();
  readonly #events = new Map<string, RunEvent[]>();
  /** Idempotency pointers: key → run id, with the moment the pointer lapses. */
  readonly #keys = new Map<string, { runId: string; expiresAt: number }>();
  readonly #held = new Map<string, Reservation>();
  /**
   * One queue of admissions, so that two callers in the same process are
   * serialised exactly as Firestore serialises two instances. Without it this
   * store would be more permissive than production, and a test passing here
   * would prove nothing about there.
   */
  #gate: Promise<unknown> = Promise.resolve();

  /**
   * The clock. Injectable so that a test can prove what happens a day later
   * without waiting a day, and without faking the global clock out from under
   * everything else in the process.
   */
  readonly #now: () => Date;

  constructor(now: () => Date = () => new Date()) {
    this.#now = now;
  }

  async reservations(): Promise<readonly Reservation[]> {
    return [...this.#held.values()];
  }

  async recoverCapacity(now = new Date()): Promise<number> {
    let dropped = 0;
    for (const [runId, held] of [...this.#held]) {
      const record = this.#runs.get(runId);
      if (abandoned(record ?? null, held, now)) {
        this.#held.delete(runId);
        dropped += 1;
      }
    }
    return dropped;
  }

  async admit(run: NewRun, limits: AdmissionLimits): Promise<Admission> {
    const queued = this.#gate.then(() => this.#admit(run, limits));
    // The next caller waits for this one whatever its answer was.
    this.#gate = queued.catch(() => undefined);
    return queued;
  }

  async #admit(run: NewRun, limits: AdmissionLimits): Promise<Admission> {
    const now = this.#now();
    const existing = this.#pointed(`${run.ownerId}:${run.idempotencyKey}`, now);
    if (existing !== null) return { kind: "duplicate", record: existing };
    await this.recoverCapacity(now);
    const held = [...this.#held.values()];
    if (held.length >= limits.maxActiveRuns) {
      return { kind: "busy", scope: "platform", detail: BUSY_PLATFORM };
    }
    if (held.filter((entry) => entry.ownerId === run.ownerId).length >= limits.maxActiveRunsPerUser) {
      return { kind: "busy", scope: "owner", detail: BUSY_OWNER };
    }
    const { record } = await this.submit(run);
    this.#held.set(record.runId, {
      runId: record.runId,
      ownerId: record.ownerId,
      deadlineAt: record.deadlineAt,
      createdAt: record.createdAt,
    });
    return { kind: "created", record };
  }

  /**
   * The run a live idempotency pointer names, or null. A pointer past its
   * retention is forgotten here, exactly as the Firestore store ignores one
   * past `expiresAt`, so the same request tomorrow is a new execution.
   */
  #pointed(key: string, now: Date): RunRecord | null {
    const pointer = this.#keys.get(key);
    if (pointer === undefined) return null;
    if (pointer.expiresAt <= now.getTime()) {
      this.#keys.delete(key);
      return null;
    }
    return this.#runs.get(pointer.runId) ?? null;
  }

  /** Creates the record. Admission is what decides whether it may be created. */
  async submit(run: NewRun): Promise<{ record: RunRecord; created: boolean }> {
    const key = `${run.ownerId}:${run.idempotencyKey}`;
    const now = this.#now();
    const existing = this.#pointed(key, now);
    if (existing !== null) return { record: existing, created: false };
    const record: RunRecord = {
      runId: run.runId ?? newRunId(),
      ownerId: run.ownerId,
      state: "created",
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      idempotencyKey: run.idempotencyKey,
      origin: run.request.origin,
      revision: Number((run.request.envelope as { revision?: number }).revision ?? 0),
      request: run.requestRef == null ? run.request : null,
      requestRef: run.requestRef ?? null,
      dispatch: { attempts: 0, executionName: null, operationName: null, lastError: null },
      claim: null,
      progress: null,
      lastSequence: -1,
      deadlineAt: new Date(now.getTime() + run.deadlineMs).toISOString(),
      cancelRequestedAt: null,
      result: null,
      terminalAt: null,
      purgeAt: null,
      failureReason: null,
    };
    this.#runs.set(record.runId, record);
    this.#keys.set(key, {
      runId: record.runId,
      expiresAt: now.getTime() + IDEMPOTENCY_RETENTION_MS,
    });
    this.#events.set(record.runId, []);
    return { record, created: true };
  }

  async get(runId: string): Promise<RunRecord | null> {
    return this.#runs.get(runId) ?? null;
  }

  async listByOwner(ownerId: string, limit: number): Promise<readonly RunRecord[]> {
    return [...this.#runs.values()]
      .filter((record) => record.ownerId === ownerId)
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .slice(0, limit);
  }

  async transition(
    runId: string,
    from: readonly RunState[],
    to: RunState,
    patch?: RunPatch,
  ): Promise<RunRecord | null> {
    const record = this.#runs.get(runId);
    if (record === undefined) return null;
    if (!from.includes(record.state)) return null;
    if (!canTransition(record.state, to)) return null;
    const next = applyPatch(record, to, patch, new Date().toISOString());
    this.#runs.set(runId, next);
    // A run that has ended holds no capacity. Released here, with the same
    // write, so no reconciliation is needed for the ordinary case.
    if (isTerminal(to)) this.#held.delete(runId);
    return next;
  }

  async claim(runId: string, workerId: string): Promise<ClaimedRun | null> {
    const record = this.#runs.get(runId);
    if (record === undefined) return null;
    if (!CLAIMABLE_STATES.includes(record.state)) return null;
    // A second worker for the same run is refused: the first claim stands
    // until the run reaches a terminal state.
    if (record.claim !== null && record.claim.workerId !== workerId) return null;
    const fencingToken = (record.claim?.fencingToken ?? 0) + 1;
    const to: RunState = record.state === "cancellation_requested" ? record.state : "running";
    const next: RunRecord = {
      ...record,
      state: to,
      updatedAt: new Date().toISOString(),
      claim: { workerId, claimedAt: new Date().toISOString(), fencingToken },
    };
    this.#runs.set(runId, next);
    return { record: next, fencingToken };
  }

  async appendEvents(runId: string, events: readonly RunEvent[], fencingToken: number): Promise<number> {
    const record = this.#runs.get(runId);
    if (record === undefined) return -1;
    if (record.claim === null || record.claim.fencingToken !== fencingToken) return -1;
    if (isTerminal(record.state)) return record.lastSequence;
    const held = this.#events.get(runId) ?? [];
    let last = record.lastSequence;
    for (const event of events) {
      // Ordered and deduplicated by the event's own sequence number.
      if (event.sequence <= last) continue;
      held.push(event);
      last = event.sequence;
    }
    this.#events.set(runId, held);
    this.#runs.set(runId, { ...record, lastSequence: last, updatedAt: new Date().toISOString() });
    return last;
  }

  async readEvents(runId: string, afterSequence: number, limit: number): Promise<readonly RunEvent[]> {
    return (this.#events.get(runId) ?? [])
      .filter((event) => event.sequence > afterSequence)
      .slice(0, limit);
  }

  async saveProgress(runId: string, progress: Progress, fencingToken: number): Promise<boolean> {
    const record = this.#runs.get(runId);
    if (record === undefined) return false;
    if (record.claim === null || record.claim.fencingToken !== fencingToken) return false;
    if (isTerminal(record.state)) return false;
    this.#runs.set(runId, { ...record, progress, updatedAt: new Date().toISOString() });
    return true;
  }

  async publishResult(runId: string, result: RunResult, fencingToken: number): Promise<RunRecord | null> {
    const record = this.#runs.get(runId);
    if (record === undefined) return null;
    if (record.claim === null || record.claim.fencingToken !== fencingToken) return null;
    // A late result never reopens or overwrites a run that has already ended.
    if (isTerminal(record.state)) return null;
    const to: RunState =
      result.status === "completed"
        ? record.state === "cancellation_requested"
          ? "cancelled"
          : "completed"
        : result.status === "cancelled"
          ? "cancelled"
          : "failed";
    const now = new Date().toISOString();
    const next: RunRecord = {
      ...record,
      state: to,
      result,
      progress: result.snapshot === null ? record.progress : record.progress,
      updatedAt: now,
      terminalAt: now,
    };
    this.#runs.set(runId, next);
    this.#held.delete(runId);
    return next;
  }

  async active(limit: number): Promise<readonly RunRecord[]> {
    return [...this.#runs.values()].filter((record) => !isTerminal(record.state)).slice(0, limit);
  }

  async stale(now: Date, limit: number): Promise<readonly RunRecord[]> {
    return [...this.#runs.values()]
      .filter((record) => !isTerminal(record.state) && Date.parse(record.deadlineAt) <= now.getTime())
      .slice(0, limit);
  }
}
