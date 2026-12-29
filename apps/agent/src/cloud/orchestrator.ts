import { createHash } from "node:crypto";

import type { Progress, RunEvent } from "@shipcheck/core";

import type { Logger } from "../logging.js";
import { startRunSchema } from "../run-service.js";
import { checkDestination, type DestinationRefusal } from "./destination.js";
import type { JobDispatcher } from "./dispatcher.js";
import type { EvidenceStore } from "./evidence-store.js";
import { isTerminal, type RunState } from "./lifecycle.js";
import { newRunId, type ExecutionRequest, type RunRecord, type RunStore } from "./run-store.js";

/**
 * The orchestration the cloud service performs: accept a run, persist it,
 * start exactly one worker for it, answer the browser's questions about it,
 * stop it when asked, and tidy up after a worker that never started or never
 * finished.
 *
 * Nothing here executes a test. The engine runs in the worker, in its own
 * container, and this process never opens a browser.
 */

export interface OrchestratorLimits {
  /** Active runs across the whole platform. One, to start with. */
  readonly maxActiveRuns: number;
  /** Active runs for one person. */
  readonly maxActiveRunsPerUser: number;
  /** Wall-clock budget for a whole run, including waiting for a worker. */
  readonly runDeadlineMs: number;
  /** How long a dispatched run may go unclaimed before it is reconsidered. */
  readonly dispatchGraceMs: number;
  /** How many times a run may be dispatched before it is called failed. */
  readonly maxDispatchAttempts: number;
  /** Events kept per run, and the most returned in one read. */
  readonly eventPageSize: number;
}

/**
 * How large an execution request may be before it is stored in the bucket
 * rather than in the run's record. Firestore bounds a document at about a
 * megabyte, and the margin below that is deliberate.
 */
export const REQUEST_INLINE_LIMIT = 400_000;

export const DEFAULT_LIMITS: OrchestratorLimits = {
  maxActiveRuns: 1,
  maxActiveRunsPerUser: 1,
  runDeadlineMs: 20 * 60 * 1000,
  dispatchGraceMs: 3 * 60 * 1000,
  maxDispatchAttempts: 2,
  eventPageSize: 200,
};

export interface SubmitInput {
  readonly ownerId: string;
  /** The caller's key for this submission. A retry carries the same one. */
  readonly idempotencyKey?: string;
  readonly request: unknown;
}

export type SubmitOutcome =
  | { readonly kind: "accepted"; readonly record: RunRecord; readonly duplicate: boolean }
  | { readonly kind: "invalid"; readonly detail: string }
  | { readonly kind: "refused_destination"; readonly refusal: DestinationRefusal }
  | { readonly kind: "busy"; readonly detail: string };

export class Orchestrator {
  readonly #runs: RunStore;
  readonly #dispatcher: JobDispatcher;
  readonly #evidence: EvidenceStore;
  readonly #log: Logger;
  readonly #limits: OrchestratorLimits;
  readonly #resolve: ((hostname: string) => Promise<readonly string[]>) | undefined;

  constructor(options: {
    readonly runs: RunStore;
    readonly dispatcher: JobDispatcher;
    readonly evidence: EvidenceStore;
    readonly log: Logger;
    readonly limits?: Partial<OrchestratorLimits>;
    readonly resolve?: (hostname: string) => Promise<readonly string[]>;
  }) {
    this.#runs = options.runs;
    this.#dispatcher = options.dispatcher;
    this.#evidence = options.evidence;
    this.#log = options.log;
    this.#limits = { ...DEFAULT_LIMITS, ...(options.limits ?? {}) };
    this.#resolve = options.resolve;
  }

  get limits(): OrchestratorLimits {
    return this.#limits;
  }

  /**
   * Accepts a run, or says plainly why not. Submission is idempotent: the same
   * owner sending the same key twice gets the same run, not a second one.
   */
  async submit(input: SubmitInput): Promise<SubmitOutcome> {
    const parsed = startRunSchema.safeParse(input.request);
    if (!parsed.success) {
      return { kind: "invalid", detail: parsed.error.issues[0]?.message ?? "The run request is not valid." };
    }
    const request: ExecutionRequest = {
      origin: parsed.data.origin,
      envelope: parsed.data.envelope,
      cases: parsed.data.cases,
      requirements: parsed.data.requirements,
      allowModelPlanning: parsed.data.allowModelPlanning,
    };

    // The envelope's approved origin and the run's origin must agree, or the
    // approval the person gave is not the approval being executed.
    const approved = (parsed.data.envelope as { approvedOrigin?: string }).approvedOrigin;
    if (approved !== undefined && new URL(approved).origin !== new URL(request.origin).origin) {
      return { kind: "invalid", detail: "The address does not match the approved origin." };
    }

    const refusal = await (this.#resolve === undefined
      ? checkDestination(request.origin)
      : checkDestination(request.origin, this.#resolve));
    if (refusal !== null) return { kind: "refused_destination", refusal };

    const key = input.idempotencyKey ?? fingerprint(input.ownerId, request);
    const existing = await this.#runs.listByOwner(input.ownerId, 20);
    const duplicate = existing.find((record) => record.idempotencyKey === key);
    if (duplicate !== undefined) return { kind: "accepted", record: duplicate, duplicate: true };

    const mine = existing.filter((record) => !isTerminal(record.state));
    if (mine.length >= this.#limits.maxActiveRunsPerUser) {
      return {
        kind: "busy",
        detail: "You already have a run going. Wait for it to finish, or stop it first.",
      };
    }
    // One execution at a time across the platform, to start with: a Cloud Run
    // service instance limit does not limit jobs the service launches, so the
    // limit has to be kept here.
    const everyone = await this.#runs.active(this.#limits.maxActiveRuns + 1);
    if (everyone.length >= this.#limits.maxActiveRuns) {
      return {
        kind: "busy",
        detail: "ShipCheck is already testing a site. Runs are queued one at a time while the trial budget lasts.",
      };
    }

    // A plan of many cases can be larger than a database document allows, so
    // anything above the limit goes to the private bucket and the record keeps
    // a reference the worker can read with its own identity.
    const serialised = JSON.stringify(request);
    const runId = newRunId();
    let requestRef: string | null = null;
    if (serialised.length > REQUEST_INLINE_LIMIT) {
      const stored = await this.#evidence.put({
        runId,
        kind: "request",
        name: "request.json",
        body: Buffer.from(serialised, "utf8"),
        contentType: "application/json",
      });
      requestRef = stored.ref;
    }

    const submitted = await this.#runs.submit({
      runId,
      ownerId: input.ownerId,
      idempotencyKey: key,
      request,
      requestRef,
      deadlineMs: this.#limits.runDeadlineMs,
    });
    if (!submitted.created) return { kind: "accepted", record: submitted.record, duplicate: true };

    const queued = await this.#runs.transition(submitted.record.runId, ["created"], "queued");
    const record = queued ?? submitted.record;
    this.#log.info("run accepted", { runId: record.runId, state: record.state });

    // Dispatch happens now, but the run does not depend on this request staying
    // open: whatever happens here, reconciliation can finish the job.
    const dispatched = await this.dispatch(record.runId);
    return { kind: "accepted", record: dispatched ?? record, duplicate: false };
  }

  /**
   * Starts one worker for a queued run. Safe to call twice: the state move to
   * `dispatching` is the lock, so a second caller finds nothing to do.
   */
  async dispatch(runId: string): Promise<RunRecord | null> {
    const claimed = await this.#runs.transition(runId, ["queued"], "dispatching", {
      dispatch: { lastError: null },
    });
    if (claimed === null) return null;

    const attempts = claimed.dispatch.attempts + 1;
    const outcome = await this.#dispatcher.dispatch(runId);
    if (outcome.error === null) {
      this.#log.info("worker dispatched", {
        runId,
        attempts,
        // An operation is not an execution; both are recorded as themselves.
        operation: outcome.operationName,
        execution: outcome.executionName,
      });
      return await this.#runs.transition(runId, ["dispatching"], "dispatching", {
        dispatch: {
          attempts,
          operationName: outcome.operationName,
          executionName: outcome.executionName,
          lastError: null,
        },
      });
    }

    if (outcome.ambiguous) {
      // It is unknown whether a worker started. The run stays dispatching, and
      // reconciliation decides later: a worker that claims it wins, and one
      // that never appears sends the run back to the queue.
      this.#log.warn("the dispatch answer was ambiguous", { runId, attempts });
      return await this.#runs.transition(runId, ["dispatching"], "dispatching", {
        dispatch: { attempts, lastError: outcome.error },
      });
    }

    // A definite refusal: back to the queue, or failed once the attempts run out.
    if (attempts >= this.#limits.maxDispatchAttempts) {
      this.#log.error("the worker could not be started", { runId, attempts, detail: outcome.error });
      return await this.#runs.transition(runId, ["dispatching"], "failed", {
        dispatch: { attempts, lastError: outcome.error },
        failureReason: `A worker could not be started for this run. ${outcome.error ?? ""}`.trim(),
      });
    }
    return await this.#runs.transition(runId, ["dispatching"], "queued", {
      dispatch: { attempts, lastError: outcome.error },
    });
  }

  /** A run the caller owns, or null. A run id alone proves nothing. */
  async owned(runId: string, ownerId: string): Promise<RunRecord | null> {
    const record = await this.#runs.get(runId);
    if (record === null || record.ownerId !== ownerId) return null;
    return record;
  }

  async history(ownerId: string, limit = 20): Promise<readonly RunRecord[]> {
    return this.#runs.listByOwner(ownerId, limit);
  }

  /** Events after a cursor, for a page that may have missed some or reconnected. */
  async events(
    runId: string,
    ownerId: string,
    afterSequence: number,
  ): Promise<{ readonly record: RunRecord; readonly events: readonly RunEvent[] } | null> {
    const record = await this.owned(runId, ownerId);
    if (record === null) return null;
    const events = await this.#runs.readEvents(runId, afterSequence, this.#limits.eventPageSize);
    return { record, events };
  }

  /**
   * Asks a run to stop. Before a worker has it, that is immediate. Once a
   * worker has it, the durable request is what stops it: the worker sees the
   * state and winds down, and the platform execution is cancelled too so that
   * a wedged container cannot keep burning time.
   */
  async cancel(runId: string, ownerId: string): Promise<RunRecord | null> {
    const record = await this.owned(runId, ownerId);
    if (record === null) return null;
    if (isTerminal(record.state)) return record;
    const now = new Date().toISOString();
    if (record.state === "created" || record.state === "queued") {
      return (
        (await this.#runs.transition(runId, ["created", "queued"], "cancelled", {
          cancelRequestedAt: now,
          failureReason: null,
        })) ?? record
      );
    }
    const asked = await this.#runs.transition(
      runId,
      ["dispatching", "running"],
      "cancellation_requested",
      { cancelRequestedAt: now },
    );
    const execution = record.dispatch.executionName;
    if (execution !== null) void this.#dispatcher.cancel(execution);
    return asked ?? (await this.#runs.get(runId));
  }

  /**
   * Brings stale runs to an honest end. This is the part that cannot depend on
   * a request staying open, so it runs from an authenticated endpoint that a
   * scheduler calls; the runbook says how to set that up.
   */
  async reconcile(now = new Date()): Promise<{ readonly timedOut: number; readonly requeued: number }> {
    let timedOut = 0;
    let requeued = 0;
    for (const record of await this.#runs.stale(now, 50)) {
      const ended = await this.#runs.transition(
        record.runId,
        [record.state as RunState],
        "timed_out",
        { failureReason: "The run passed its deadline before it finished." },
      );
      if (ended !== null) timedOut += 1;
    }
    // A run that was dispatched but never claimed: the worker never started.
    const unclaimed = await this.unclaimed(now);
    for (const record of unclaimed) {
      if (record.dispatch.attempts >= this.#limits.maxDispatchAttempts) {
        await this.#runs.transition(record.runId, ["dispatching"], "failed", {
          failureReason: "No worker ever started for this run.",
        });
        continue;
      }
      const back = await this.#runs.transition(record.runId, ["dispatching"], "queued");
      if (back !== null) {
        requeued += 1;
        await this.dispatch(record.runId);
      }
    }
    return { timedOut, requeued };
  }

  /** Dispatched long enough ago that a worker should have claimed it by now. */
  async unclaimed(now = new Date()): Promise<readonly RunRecord[]> {
    const all = await this.#runs.active(100);
    return all.filter(
      (record) =>
        record.state === "dispatching" &&
        record.claim === null &&
        now.getTime() - Date.parse(record.updatedAt) >= this.#limits.dispatchGraceMs,
    );
  }

  /** A stored object belonging to a run the caller owns. */
  async object(
    runId: string,
    ownerId: string,
    ref: string,
  ): Promise<{ readonly body: Buffer; readonly contentType: string } | null> {
    const record = await this.owned(runId, ownerId);
    if (record === null) return null;
    // The reference must belong to this run: a client cannot name another's.
    if (!ref.includes(`runs/${runId}/`)) return null;
    return this.#evidence.get(ref);
  }

  /**
   * The approved plan a run was started with: its own owner may read it back,
   * which is how a reloaded page picks a run up again. It is their own data;
   * nobody else can reach it, and no other route returns it.
   */
  async plan(runId: string, ownerId: string): Promise<ExecutionRequest | null> {
    const record = await this.owned(runId, ownerId);
    if (record === null) return null;
    if (record.request !== null) return record.request;
    if (record.requestRef === null) return null;
    const stored = await this.#evidence.get(record.requestRef);
    if (stored === null) return null;
    try {
      return JSON.parse(stored.body.toString("utf8")) as ExecutionRequest;
    } catch {
      return null;
    }
  }

  /**
   * A stored screenshot or other evidence of a run, by the name the report
   * gives it. The store spells the reference, so no client-supplied text ever
   * reaches a storage path.
   */
  async evidence(
    runId: string,
    ownerId: string,
    name: string,
  ): Promise<{ readonly body: Buffer; readonly contentType: string } | null> {
    const record = await this.owned(runId, ownerId);
    if (record === null) return null;
    return this.#evidence.get(this.#evidence.refFor(runId, "evidence", name));
  }

  /** What the health endpoint says about orchestration. */
  describe(): Record<string, unknown> {
    return {
      dispatcher: this.#dispatcher.describe(),
      limits: this.#limits,
    };
  }
}

/** A stable key for a submission, so a retry of the same run is not a new one. */
export function fingerprint(ownerId: string, request: ExecutionRequest): string {
  return createHash("sha256")
    .update(ownerId)
    .update(JSON.stringify([request.origin, request.envelope, request.cases, request.requirements]))
    .digest("hex")
    .slice(0, 32);
}

/** Progress a page can read when no worker has written any yet. */
export function idleProgress(): Progress {
  return {
    processed: 0,
    scheduled: 0,
    passed: 0,
    failed: 0,
    unchecked: 0,
    state: "approved",
    currentCaseId: null,
    currentAction: "Waiting for a worker",
    activeMs: 0,
  };
}
