import type { Progress, RunEvent } from "@shipcheck/core";

import { CLAIMABLE_STATES, canTransition, isTerminal, type RunState } from "./lifecycle.js";
import {
  BUSY_OWNER,
  BUSY_PLATFORM,
  IDEMPOTENCY_RETENTION_MS,
  abandoned,
  purgeAfter,
  newRunId,
  type Admission,
  type AdmissionLimits,
  type Reservation,
  type ClaimedRun,
  type NewRun,
  type RunPatch,
  type RunRecord,
  type RunResult,
  type RunStore,
} from "./run-store.js";
import { MAX_EVENTS_PER_APPEND, boundEvent } from "./limits.js";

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
 *   control/capacity                  the holds active runs have on capacity
 *
 * Admission is one transaction over the pointer, the capacity document and the
 * runs the holds name. Firestore aborts and retries a transaction whose reads
 * were written by somebody else, so two service instances submitting at the
 * same moment cannot both find room: one of them loses the race on the
 * capacity document and is told the platform is busy.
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


function readReservations(data: unknown): readonly Reservation[] {
  const entries = (data as { entries?: Record<string, Reservation> } | null)?.entries ?? {};
  return Object.values(entries).filter(
    (entry): entry is Reservation =>
      typeof entry?.runId === "string" && typeof entry?.ownerId === "string",
  );
}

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

  #capacityDoc(): DocumentLike {
    return this.#db.collection("control").doc("capacity");
  }

  async reservations(): Promise<readonly Reservation[]> {
    const held = await this.#capacityDoc().get();
    return readReservations(held.exists ? held.data() : null);
  }

  async recoverCapacity(now = new Date()): Promise<number> {
    return this.#db.runTransaction(async (transaction) => {
      const document = this.#capacityDoc();
      const held = await transaction.get(document);
      const entries = readReservations(held.data?.() ?? null);
      if (entries.length === 0) return 0;
      const kept: Reservation[] = [];
      for (const entry of entries) {
        const run = await transaction.get(this.#runDoc(entry.runId));
        const record = (run.data?.() as RunRecord | undefined) ?? null;
        if (!abandoned(record, entry, now)) kept.push(entry);
      }
      if (kept.length === entries.length) return 0;
      transaction.set(document, { entries: Object.fromEntries(kept.map((entry) => [entry.runId, entry])) });
      return entries.length - kept.length;
    });
  }

  async admit(run: NewRun, limits: AdmissionLimits): Promise<Admission> {
    const pointer = this.#db.collection("idempotency").doc(`${run.ownerId}:${run.idempotencyKey}`);
    const capacity = this.#capacityDoc();
    const now = new Date();
    return this.#db.runTransaction(async (transaction) => {
      // Every read happens before every write, as Firestore requires.
      const existing = await transaction.get(pointer);
      const held = existing.data?.() as { runId?: string; expiresAt?: string } | undefined;
      // A pointer past its retention is ignored here rather than waited on:
      // Firestore's TTL deletion is best-effort and can lag by a day, and a
      // person running the same test again must not be handed an old report.
      const fresh =
        held?.expiresAt === undefined || Date.parse(held.expiresAt) > now.getTime();
      const existingId = fresh ? held?.runId : undefined;
      if (existingId !== undefined) {
        const pointed = await transaction.get(this.#runDoc(existingId));
        const record = pointed.data?.() as RunRecord | undefined;
        if (record !== undefined) return { kind: "duplicate" as const, record };
      }
      const capacityHeld = await transaction.get(capacity);
      const entries = readReservations(capacityHeld.data?.() ?? null);
      const live: Reservation[] = [];
      for (const entry of entries) {
        const run_ = await transaction.get(this.#runDoc(entry.runId));
        const record = (run_.data?.() as RunRecord | undefined) ?? null;
        if (!abandoned(record, entry, now)) live.push(entry);
      }
      if (live.length >= limits.maxActiveRuns) {
        return { kind: "busy" as const, scope: "platform" as const, detail: BUSY_PLATFORM };
      }
      if (live.filter((entry) => entry.ownerId === run.ownerId).length >= limits.maxActiveRunsPerUser) {
        return { kind: "busy" as const, scope: "owner" as const, detail: BUSY_OWNER };
      }

      const record = this.#newRecord(run, now);
      const reservation: Reservation = {
        runId: record.runId,
        ownerId: record.ownerId,
        deadlineAt: record.deadlineAt,
        createdAt: record.createdAt,
      };
      transaction.set(this.#runDoc(record.runId), record);
      transaction.set(pointer, {
        runId: record.runId,
        ownerId: record.ownerId,
        createdAt: record.createdAt,
        // Retention: a pointer is only useful while a retry might arrive.
        expiresAt: new Date(now.getTime() + IDEMPOTENCY_RETENTION_MS).toISOString(),
      });
      transaction.set(capacity, {
        entries: Object.fromEntries([...live, reservation].map((entry) => [entry.runId, entry])),
      });
      return { kind: "created" as const, record };
    });
  }

  #newRecord(run: NewRun, now: Date): RunRecord {
    return {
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
      // Oldest first, so a bounded sweep covers the runs most in need of it and
      // the next sweep sees the same order rather than an arbitrary one.
      .orderBy("createdAt", "asc")
      .limit(Math.max(1, limit))
      .get();
    return answer.docs.map((document) => document.data() as RunRecord);
  }

  async stale(now: Date, limit: number): Promise<readonly RunRecord[]> {
    const answer = await this.#db
      .collection(this.#root)
      .where("terminalAt", "==", null)
      .where("deadlineAt", "<=", now.toISOString())
      .orderBy("deadlineAt", "asc")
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
      // Read the capacity document before any write, because a terminal move
      // releases this run's hold in the very same transaction.
      const capacity = this.#capacityDoc();
      const entries = isTerminal(to)
        ? readReservations((await transaction.get(capacity)).data?.() ?? null)
        : [];
      const now = new Date().toISOString();
      const next: RunRecord = {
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
      transaction.set(document, next);
      if (isTerminal(to)) {
        transaction.set(capacity, {
          entries: Object.fromEntries(
            entries.filter((entry) => entry.runId !== runId).map((entry) => [entry.runId, entry]),
          ),
        });
      }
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
    // One transaction is bounded, so a long window is written in several.
    let written = -1;
    for (let from = 0; from < events.length; from += MAX_EVENTS_PER_APPEND) {
      const batch = events.slice(from, from + MAX_EVENTS_PER_APPEND);
      written = await this.#appendBatch(runId, batch, fencingToken);
      if (written === -1) return -1;
    }
    return written;
  }

  async #appendBatch(runId: string, events: readonly RunEvent[], fencingToken: number): Promise<number> {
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
        // Bounded in UTF-8 bytes, which is what the database counts.
        transaction.set(document.collection("events").doc(eventId(event.sequence)), boundEvent(event));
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
      const capacity = this.#capacityDoc();
      const entries = readReservations((await transaction.get(capacity)).data?.() ?? null);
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
        updatedAt: now,
        terminalAt: now,
        // Retention starts the moment the run ends, and the database's TTL
        // policy reads this field.
        purgeAt: record.purgeAt ?? purgeAfter(now),
      };
      transaction.set(document, next);
      // The run has ended, so it holds no capacity: released with the result.
      transaction.set(capacity, {
        entries: Object.fromEntries(
          entries.filter((entry) => entry.runId !== runId).map((entry) => [entry.runId, entry]),
        ),
      });
      return next;
    });
  }
}
