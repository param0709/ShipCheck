import type { Progress, RunEvent } from "@shipcheck/core";

import { CLAIMABLE_STATES, canTransition, isTerminal, type RunState } from "./lifecycle.js";
import {
  newRunId,
  type ClaimedRun,
  type NewRun,
  type RunPatch,
  type RunRecord,
  type RunResult,
  type RunStore,
} from "./run-store.js";

/**
 * The production run store: Firestore in Native mode, through the official
 * SDK and Application Default Credentials.
 *
 * Every state change happens inside a transaction that reads the run first and
 * refuses the change unless the run is in one of the states the caller
 * expected. That is what makes a duplicate dispatch, a second worker or a late
 * result harmless rather than destructive — each of them asks for a move the
 * run no longer offers, and is told no.
 *
 * Layout:
 *   runs/{runId}                      the record below
 *   runs/{runId}/events/{sequence}    one document per event, ordered by id
 *   idempotency/{ownerId}:{key}       a pointer, so a retry finds its run
 */
export interface FirestoreLike {
  collection(path: string): CollectionLike;
  doc(path: string): DocumentLike;
  runTransaction<T>(updateFunction: (transaction: TransactionLike) => Promise<T>): Promise<T>;
}

export interface CollectionLike {
  doc(id: string): DocumentLike;
  where(field: string, operator: string, value: unknown): QueryLike;
  orderBy(field: string, direction?: "asc" | "desc"): QueryLike;
  limit(count: number): QueryLike;
}

export interface QueryLike {
  where(field: string, operator: string, value: unknown): QueryLike;
  orderBy(field: string, direction?: "asc" | "desc"): QueryLike;
  limit(count: number): QueryLike;
  get(): Promise<{ readonly docs: readonly { data(): unknown; readonly id: string }[] }>;
}

export interface DocumentLike {
  get(): Promise<{ readonly exists: boolean; data(): unknown }>;
  set(value: unknown): Promise<unknown>;
  collection(path: string): CollectionLike;
}

export interface TransactionLike {
  get(target: DocumentLike | QueryLike): Promise<{ readonly exists?: boolean; data?(): unknown; readonly docs?: readonly { data(): unknown }[] }>;
  set(target: DocumentLike, value: unknown): unknown;
}

/** Opens the production client. Imported late so a local build never loads it. */
export async function openFirestore(project: string, databaseId?: string): Promise<FirestoreLike> {
  const { Firestore } = await import("@google-cloud/firestore");
  const client = new Firestore({
    projectId: project,
    ...(databaseId === undefined || databaseId === "" ? {} : { databaseId }),
    ignoreUndefinedProperties: true,
  });
  return client as unknown as FirestoreLike;
}

const EVENT_ID_WIDTH = 12;

function eventId(sequence: number): string {
  // Zero-padded so that document id order is event order.
  return String(sequence).padStart(EVENT_ID_WIDTH, "0");
}

export class FirestoreRunStore implements RunStore {
  readonly #db: FirestoreLike;
  readonly #root: string;

  constructor(db: FirestoreLike, root = "runs") {
    this.#db = db;
    this.#root = root;
  }

  #runDoc(runId: string): DocumentLike {
    return this.#db.collection(this.#root).doc(runId);
  }

  async submit(run: NewRun): Promise<{ record: RunRecord; created: boolean }> {
    const pointer = this.#db.collection("idempotency").doc(`${run.ownerId}:${run.idempotencyKey}`);
    const now = new Date();
    return this.#db.runTransaction(async (transaction) => {
      const existing = await transaction.get(pointer);
      const existingId = (existing.data?.() as { runId?: string } | undefined)?.runId;
      if (existingId !== undefined) {
        const held = await transaction.get(this.#runDoc(existingId));
        const record = held.data?.() as RunRecord | undefined;
        if (record !== undefined) return { record, created: false };
      }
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
      transaction.set(this.#runDoc(record.runId), record);
      transaction.set(pointer, { runId: record.runId, createdAt: record.createdAt });
      return { record, created: true };
    });
  }

  async get(runId: string): Promise<RunRecord | null> {
    const held = await this.#runDoc(runId).get();
    return held.exists ? ((held.data() as RunRecord) ?? null) : null;
  }

  async listByOwner(ownerId: string, limit: number): Promise<readonly RunRecord[]> {
    const answer = await this.#db
      .collection(this.#root)
      .where("ownerId", "==", ownerId)
      .orderBy("createdAt", "desc")
      .limit(Math.max(1, limit))
      .get();
    return answer.docs.map((document) => document.data() as RunRecord);
  }

  async active(limit: number): Promise<readonly RunRecord[]> {
    const answer = await this.#db
      .collection(this.#root)
      .where("terminalAt", "==", null)
      .limit(Math.max(1, limit))
      .get();
    return answer.docs.map((document) => document.data() as RunRecord);
  }

  async stale(now: Date, limit: number): Promise<readonly RunRecord[]> {
    const answer = await this.#db
      .collection(this.#root)
      .where("terminalAt", "==", null)
      .where("deadlineAt", "<=", now.toISOString())
      .limit(Math.max(1, limit))
      .get();
    return answer.docs.map((document) => document.data() as RunRecord);
  }

  async transition(
    runId: string,
    from: readonly RunState[],
    to: RunState,
    patch?: RunPatch,
  ): Promise<RunRecord | null> {
    return this.#db.runTransaction(async (transaction) => {
      const document = this.#runDoc(runId);
      const held = await transaction.get(document);
      const record = held.data?.() as RunRecord | undefined;
      if (record === undefined) return null;
      if (!from.includes(record.state)) return null;
      if (!canTransition(record.state, to)) return null;
      const now = new Date().toISOString();
      const next: RunRecord = {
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
      transaction.set(document, next);
      return next;
    });
  }

  async claim(runId: string, workerId: string): Promise<ClaimedRun | null> {
    return this.#db.runTransaction(async (transaction) => {
      const document = this.#runDoc(runId);
      const held = await transaction.get(document);
      const record = held.data?.() as RunRecord | undefined;
      if (record === undefined) return null;
      if (!CLAIMABLE_STATES.includes(record.state)) return null;
      if (record.claim !== null && record.claim.workerId !== workerId) return null;
      const fencingToken = (record.claim?.fencingToken ?? 0) + 1;
      const now = new Date().toISOString();
      const next: RunRecord = {
        ...record,
        state: record.state === "cancellation_requested" ? record.state : "running",
        updatedAt: now,
        claim: { workerId, claimedAt: now, fencingToken },
      };
      transaction.set(document, next);
      return { record: next, fencingToken };
    });
  }

  async appendEvents(runId: string, events: readonly RunEvent[], fencingToken: number): Promise<number> {
    if (events.length === 0) return -1;
    return this.#db.runTransaction(async (transaction) => {
      const document = this.#runDoc(runId);
      const held = await transaction.get(document);
      const record = held.data?.() as RunRecord | undefined;
      if (record === undefined) return -1;
      if (record.claim === null || record.claim.fencingToken !== fencingToken) return -1;
      if (isTerminal(record.state)) return record.lastSequence;
      let last = record.lastSequence;
      for (const event of events) {
        if (event.sequence <= last) continue;
        // The sequence is the document id, so a replayed event overwrites
        // itself rather than appearing twice.
        transaction.set(document.collection("events").doc(eventId(event.sequence)), event);
        last = event.sequence;
      }
      transaction.set(document, { ...record, lastSequence: last, updatedAt: new Date().toISOString() });
      return last;
    });
  }

  async readEvents(runId: string, afterSequence: number, limit: number): Promise<readonly RunEvent[]> {
    const answer = await this.#runDoc(runId)
      .collection("events")
      .orderBy("sequence", "asc")
      .where("sequence", ">", afterSequence)
      .limit(Math.max(1, limit))
      .get();
    return answer.docs.map((document) => document.data() as RunEvent);
  }

  async saveProgress(runId: string, progress: Progress, fencingToken: number): Promise<boolean> {
    return this.#db.runTransaction(async (transaction) => {
      const document = this.#runDoc(runId);
      const held = await transaction.get(document);
      const record = held.data?.() as RunRecord | undefined;
      if (record === undefined) return false;
      if (record.claim === null || record.claim.fencingToken !== fencingToken) return false;
      if (isTerminal(record.state)) return false;
      transaction.set(document, { ...record, progress, updatedAt: new Date().toISOString() });
      return true;
    });
  }

  async publishResult(runId: string, result: RunResult, fencingToken: number): Promise<RunRecord | null> {
    return this.#db.runTransaction(async (transaction) => {
      const document = this.#runDoc(runId);
      const held = await transaction.get(document);
      const record = held.data?.() as RunRecord | undefined;
      if (record === undefined) return null;
      if (record.claim === null || record.claim.fencingToken !== fencingToken) return null;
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
      const next: RunRecord = { ...record, state: to, result, updatedAt: now, terminalAt: now };
      transaction.set(document, next);
      return next;
    });
  }
}
