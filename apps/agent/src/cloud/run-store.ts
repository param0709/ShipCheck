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
 * Durable state for runs. Everything the orchestrator and the worker know
 * about a run passes through here, so that a backend restart, a second
 * instance or a retried dispatch cannot invent a different story.
 *
 * Implementations: an in-memory one, used by tests and by a single-process
 * local deployment, and a Firestore one for production. Both honour the same
 * rules, and the tests that matter run against both wherever possible.
 */
export interface RunStore {
  /** Creates a run, or returns the existing one for this owner's key. */
  submit(run: NewRun): Promise<{ record: RunRecord; created: boolean }>;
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

function applyPatch(record: RunRecord, to: RunState, patch: RunPatch | undefined, now: string): RunRecord {
  return {
    ...record,
    state: to,
    updatedAt: now,
    terminalAt: isTerminal(to) ? (record.terminalAt ?? now) : record.terminalAt,
    dispatch: { ...record.dispatch, ...(patch?.dispatch ?? {}) },
    failureReason: patch?.failureReason === undefined ? record.failureReason : patch.failureReason,
    cancelRequestedAt:
      patch?.cancelRequestedAt === undefined ? record.cancelRequestedAt : patch.cancelRequestedAt,
    result: patch?.result === undefined ? record.result : patch.result,
    requestRef: patch?.requestRef === undefined ? record.requestRef : patch.requestRef,
    request: patch?.request === undefined ? record.request : patch.request,
  };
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
  readonly #keys = new Map<string, string>();

  async submit(run: NewRun): Promise<{ record: RunRecord; created: boolean }> {
    const key = `${run.ownerId}:${run.idempotencyKey}`;
    const existingId = this.#keys.get(key);
    if (existingId !== undefined) {
      const existing = this.#runs.get(existingId);
      if (existing !== undefined) return { record: existing, created: false };
    }
    const now = new Date();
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
      failureReason: null,
    };
    this.#runs.set(record.runId, record);
    this.#keys.set(key, record.runId);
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
