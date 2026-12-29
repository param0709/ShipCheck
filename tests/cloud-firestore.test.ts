import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { FirestoreRunStore, type FirestoreLike } from "../apps/agent/src/cloud/firestore-store.js";
import {
  EVENT_LIMIT_BYTES,
  MAX_EVENTS_PER_APPEND,
  utf8Bytes,
} from "../apps/agent/src/cloud/limits.js";
import { FirestoreDouble, type DeclaredIndex } from "./support/firestore-double.js";
import type { ExecutionRequest } from "../apps/agent/src/cloud/run-store.js";

/**
 * The Firestore store against a double that enforces the database's own rules:
 * reads before writes, aborted transactions on contention, the document and
 * transaction limits in UTF-8 bytes, and a refusal for any query the deployed
 * index definitions do not cover.
 *
 * No Firestore emulator is reachable from this container — the emulator is
 * served from `dl.google.com`, which the network policy refuses — so none of
 * this is offered as proof of the real database's behaviour. It proves the
 * shape of our transactions and that the index file in this repository covers
 * every query the store makes.
 */

/** The indexes this repository deploys, read from the file that deploys them. */
const DEPLOYED: readonly DeclaredIndex[] = (
  JSON.parse(readFileSync(new URL("../firestore.indexes.json", import.meta.url), "utf8")) as {
    indexes: DeclaredIndex[];
  }
).indexes;

const REQUEST = {
  origin: "https://shop.example",
  envelope: { revision: 3 },
  cases: [],
  requirements: [],
  allowModelPlanning: false,
} as unknown as ExecutionRequest;

function store(db: FirestoreLike = new FirestoreDouble(DEPLOYED)): {
  db: FirestoreDouble;
  runs: FirestoreRunStore;
} {
  const double = db as FirestoreDouble;
  return { db: double, runs: new FirestoreRunStore(double, "runs") };
}

const LIMITS = { maxActiveRuns: 1, maxActiveRunsPerUser: 1 };

describe("admission in one transaction", () => {
  it("admits one of two simultaneous submissions and makes the other retry", async () => {
    const { db, runs } = store();
    // The second submission's transaction commits while the first is still
    // deciding, so the first must notice and run again.
    let interfered = false;
    db.onCommit = async () => {
      if (interfered) return;
      interfered = true;
      const other = new FirestoreRunStore(db, "runs");
      await other.admit(
        { ownerId: "user-b", idempotencyKey: "kb", request: REQUEST, deadlineMs: 60_000 },
        LIMITS,
      );
    };
    const outcome = await runs.admit(
      { ownerId: "user-a", idempotencyKey: "ka", request: REQUEST, deadlineMs: 60_000 },
      LIMITS,
    );
    db.onCommit = null;
    expect(db.retries).toBeGreaterThan(0);
    // One run, and the loser is told the platform is busy rather than both
    // being admitted.
    expect(outcome.kind).toBe("busy");
    expect((await runs.reservations()).length).toBe(1);
  });

  it("reads everything before it writes anything", async () => {
    // The double throws on a read after a write, so this passing is the proof.
    const { runs } = store();
    const first = await runs.admit(
      { ownerId: "user-a", idempotencyKey: "k1", request: REQUEST, deadlineMs: 60_000 },
      { maxActiveRuns: 4, maxActiveRunsPerUser: 4 },
    );
    expect(first.kind).toBe("created");
    if (first.kind !== "created") return;
    await runs.transition(first.record.runId, ["created"], "queued");
    await runs.claim(first.record.runId, "worker-1");
  });

  it("releases capacity and sets a retention date in the terminal transaction", async () => {
    const { runs } = store();
    const admitted = await runs.admit(
      { ownerId: "user-a", idempotencyKey: "k1", request: REQUEST, deadlineMs: 60_000 },
      LIMITS,
    );
    if (admitted.kind !== "created") throw new Error("not created");
    const ended = await runs.transition(admitted.record.runId, ["created"], "failed", {
      failureReason: "no worker",
    });
    expect(ended?.terminalAt).not.toBeNull();
    expect(ended?.purgeAt).not.toBeNull();
    expect(Date.parse(ended?.purgeAt ?? "")).toBeGreaterThan(Date.parse(ended?.terminalAt ?? ""));
    expect((await runs.reservations()).length).toBe(0);
  });
});

describe("every query the store makes", () => {
  it("is covered by the index definitions this repository deploys", async () => {
    const { runs } = store();
    // Each of these throws FAILED_PRECONDITION in the double if the file at
    // firestore.indexes.json does not declare the index it needs.
    await expect(runs.listByOwner("user-a", 20)).resolves.toEqual([]);
    await expect(runs.active(100)).resolves.toEqual([]);
    await expect(runs.stale(new Date(), 100)).resolves.toEqual([]);
  });

  it("is refused when an index is missing, so a gap shows up here", async () => {
    const { runs } = store(new FirestoreDouble([]));
    await expect(runs.listByOwner("user-a", 20)).rejects.toThrow("needs a composite index");
  });

  it("returns a person's runs newest first, bounded by the limit", async () => {
    const { runs } = store();
    const made: string[] = [];
    for (let index = 0; index < 5; index += 1) {
      const admitted = await runs.admit(
        { ownerId: "user-a", idempotencyKey: `k${String(index)}`, request: REQUEST, deadlineMs: 60_000 },
        { maxActiveRuns: 10, maxActiveRunsPerUser: 10 },
      );
      if (admitted.kind !== "created") throw new Error("not created");
      made.push(admitted.record.runId);
      // Distinct createdAt values, which is what the ordering reads.
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    const listed = await runs.listByOwner("user-a", 3);
    expect(listed).toHaveLength(3);
    expect(listed.map((record) => record.runId)).toEqual([...made].reverse().slice(0, 3));
  });
});

describe("events", () => {
  it("writes a long window in several bounded transactions", async () => {
    const { db, runs } = store();
    const admitted = await runs.admit(
      { ownerId: "user-a", idempotencyKey: "k1", request: REQUEST, deadlineMs: 60_000 },
      LIMITS,
    );
    if (admitted.kind !== "created") throw new Error("not created");
    const runId = admitted.record.runId;
    await runs.transition(runId, ["created"], "queued");
    const claim = await runs.claim(runId, "worker-1");
    if (claim === null) throw new Error("not claimed");

    const events = Array.from({ length: MAX_EVENTS_PER_APPEND + 25 }, (_, index) => ({
      sequence: index,
      at: new Date().toISOString(),
      kind: "case_started",
      detail: `step ${String(index)}`,
    }));
    const last = await runs.appendEvents(runId, events as never, claim.fencingToken);
    expect(last).toBe(events.length - 1);
    expect(db.peakWrites).toBeLessThanOrEqual(MAX_EVENTS_PER_APPEND + 1);
    // Every event is there, and each exactly once.
    const read = await runs.readEvents(runId, -1, 1_000);
    expect(read).toHaveLength(events.length);
    expect(read.map((event) => event.sequence)).toEqual(events.map((event) => event.sequence));
  });

  it("cuts an oversized explanation in bytes rather than failing the write", async () => {
    const { runs } = store();
    const admitted = await runs.admit(
      { ownerId: "user-a", idempotencyKey: "k1", request: REQUEST, deadlineMs: 60_000 },
      LIMITS,
    );
    if (admitted.kind !== "created") throw new Error("not created");
    const runId = admitted.record.runId;
    await runs.transition(runId, ["created"], "queued");
    const claim = await runs.claim(runId, "worker-1");
    if (claim === null) throw new Error("not claimed");

    // Rupee signs: three bytes each, so character length would understate it.
    const huge = "₹".repeat(20_000);
    await runs.appendEvents(
      runId,
      [{ sequence: 0, at: new Date().toISOString(), kind: "note", detail: huge }] as never,
      claim.fencingToken,
    );
    const [stored] = await runs.readEvents(runId, -1, 10);
    expect(stored).toBeDefined();
    expect(utf8Bytes(JSON.stringify(stored))).toBeLessThanOrEqual(EVENT_LIMIT_BYTES);
    expect(stored?.detail.endsWith("…")).toBe(true);
  });

  it("refuses an event from a worker that has been fenced out", async () => {
    const { runs } = store();
    const admitted = await runs.admit(
      { ownerId: "user-a", idempotencyKey: "k1", request: REQUEST, deadlineMs: 60_000 },
      LIMITS,
    );
    if (admitted.kind !== "created") throw new Error("not created");
    const runId = admitted.record.runId;
    await runs.transition(runId, ["created"], "queued");
    const first = await runs.claim(runId, "worker-1");
    const second = await runs.claim(runId, "worker-2");
    expect(second).toBeNull();
    const renewed = await runs.claim(runId, "worker-1");
    expect(renewed?.fencingToken).toBe((first?.fencingToken ?? 0) + 1);
    // The older token is refused, so a slow worker cannot overwrite progress.
    expect(
      await runs.appendEvents(
        runId,
        [{ sequence: 0, at: new Date().toISOString(), kind: "note", detail: "late" }] as never,
        first?.fencingToken ?? 0,
      ),
    ).toBe(-1);
  });
});
