import { checkPageContext, PAGE_CONTEXT_OFF } from "./page-context.js";
import { createHash } from "node:crypto";

import type { Progress, RunEvent } from "@shipcheck/core";

import type { Logger } from "../logging.js";
import { startRunSchema } from "../run-service.js";
import {
  checkDestination,
  checkExecutionPolicy,
  type DestinationRefusal,
  type ExecutionPolicy,
} from "./destination.js";
import type { JobDispatcher } from "./dispatcher.js";
import type { EvidenceStore } from "./evidence-store.js";
import { utf8Bytes } from "./limits.js";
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
  /**
   * How long a claimed run may go without a word from its worker before the
   * worker is presumed gone. The worker publishes progress every poll, so this
   * is many polls, not one.
   */
  readonly workerSilenceMs: number;
}

/** What one reconciliation sweep did. Every field is a count of real moves. */
export interface ReconcileReport {
  readonly queued: number;
  readonly dispatched: number;
  readonly requeued: number;
  readonly timedOut: number;
  readonly failed: number;
  readonly cancelled: number;
  readonly abandonedWorkers: number;
  readonly capacityReleased: number;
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
  workerSilenceMs: 3 * 60 * 1000,
};

export interface SubmitInput {
  readonly ownerId: string;
  /** The caller's key for this submission. A retry carries the same one. */
  readonly idempotencyKey?: string;
  /**
   * The page's identifier for this deliberate attempt. Two presses of the
   * same button carry the same one, so the second is a duplicate; testing the
   * same site again tomorrow carries a new one, so it is a new run.
   */
  readonly attempt?: string;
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
  readonly #policy: ExecutionPolicy;

  constructor(options: {
    readonly runs: RunStore;
    readonly dispatcher: JobDispatcher;
    readonly evidence: EvidenceStore;
    readonly log: Logger;
    readonly limits?: Partial<OrchestratorLimits>;
    readonly resolve?: (hostname: string) => Promise<readonly string[]>;
    /**
     * Whether this deployment may test addresses of its own choosing, and
     * which origins it is authorised for while it may not. Closed by default.
     */
    readonly policy?: ExecutionPolicy;
  }) {
    this.#runs = options.runs;
    this.#dispatcher = options.dispatcher;
    this.#evidence = options.evidence;
    this.#log = options.log;
    this.#limits = { ...DEFAULT_LIMITS, ...(options.limits ?? {}) };
    this.#resolve = options.resolve;
    this.#policy = options.policy ?? { externalExecutionEnabled: false, authorisedOrigins: [] };
  }

  get limits(): OrchestratorLimits {
    return this.#limits;
  }

  get policy(): ExecutionPolicy {
    return this.#policy;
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
      ...(parsed.data.allowPageContext === true
        ? { allowPageContext: true, ...(parsed.data.pageContextConsent === undefined ? {} : { pageContextConsent: parsed.data.pageContextConsent }) }
        : {}),
    };
    const unsharable = checkPageContext(parsed.data, this.#policy.pageContext ?? PAGE_CONTEXT_OFF, input.ownerId);
    if (unsharable !== null) return { kind: "invalid", detail: unsharable };

    // The envelope's approved origin and the run's origin must agree, or the
    // approval the person gave is not the approval being executed.
    const approved = (parsed.data.envelope as { approvedOrigin?: string }).approvedOrigin;
    if (approved !== undefined && new URL(approved).origin !== new URL(request.origin).origin) {
      return { kind: "invalid", detail: "The address does not match the approved origin." };
    }

    // The deployment's own gate comes first: it is a question about this
    // deployment, not about the address, and it needs no lookup.
    const gated = checkExecutionPolicy(request.origin, this.#policy);
    if (gated !== null) return { kind: "refused_destination", refusal: gated };

    const refusal = await (this.#resolve === undefined
      ? checkDestination(request.origin)
      : checkDestination(request.origin, this.#resolve));
    if (refusal !== null) return { kind: "refused_destination", refusal };

    // The key a retry of this very submission carries. A deliberate new run
    // carries a new one, which is why the page sends an attempt identifier and
    // the fingerprint below includes it.
    const key = input.idempotencyKey ?? fingerprint(input.ownerId, request, input.attempt);

    // A plan of many cases can be larger than a database document allows, so
    // anything above the limit goes to the private bucket and the record keeps
    // a reference the worker can read with its own identity.
    const serialised = JSON.stringify(request);
    const runId = newRunId();
    let requestRef: string | null = null;
    // Bytes, as the database counts them: a plan whose titles are in a
    // non-Latin script is longer in UTF-8 than its character count suggests.
    if (utf8Bytes(serialised) > REQUEST_INLINE_LIMIT) {
      const stored = await this.#evidence.put({
        runId,
        kind: "request",
        name: "request.json",
        body: Buffer.from(serialised, "utf8"),
        contentType: "application/json",
      });
      requestRef = stored.ref;
    }

    // Admission is one atomic step: capacity recovery, both limits, this
    // owner's idempotency key, the record and its hold on capacity. Two
    // instances cannot each decide there was room.
    const admitted = await this.#runs.admit(
      {
        runId,
        ownerId: input.ownerId,
        idempotencyKey: key,
        request,
        requestRef,
        deadlineMs: this.#limits.runDeadlineMs,
      },
      { maxActiveRuns: this.#limits.maxActiveRuns, maxActiveRunsPerUser: this.#limits.maxActiveRunsPerUser },
    );
    if (admitted.kind === "busy") {
      // The request never became a run, so anything written for it is litter.
      if (requestRef !== null) await this.#evidence.deleteRun(runId).catch(() => 0);
      return { kind: "busy", detail: admitted.detail };
    }
    if (admitted.kind === "duplicate") {
      if (requestRef !== null && admitted.record.runId !== runId) {
        await this.#evidence.deleteRun(runId).catch(() => 0);
      }
      return { kind: "accepted", record: admitted.record, duplicate: true };
    }

    const queued = await this.#runs.transition(admitted.record.runId, ["created"], "queued");
    const record = queued ?? admitted.record;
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
      // The worker may have claimed the run before this answer arrived, so the
      // names are recorded on whichever state the run is in now. Without this
      // the execution name would be lost and cancellation could not reach the
      // platform.
      const names = {
        dispatch: {
          attempts,
          operationName: outcome.operationName,
          executionName: outcome.executionName,
          lastError: null,
        },
      };
      // Each move keeps the run in the state it is already in: this writes the
      // names down, it does not advance the run. Only a worker's claim does
      // that.
      const recorded =
        (await this.#runs.transition(runId, ["dispatching"], "dispatching", names)) ??
        (await this.#runs.transition(runId, ["running"], "running", names)) ??
        (await this.#runs.transition(runId, ["cancellation_requested"], "cancellation_requested", names));
      if (recorded !== null) return recorded;
      // The run has already ended, or moved somewhere the names cannot be
      // written. The record is read back so the caller sees the truth.
      return await this.#runs.get(runId);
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
   * Brings every kind of stuck run to an honest end, in bounded work.
   *
   * This cannot depend on a request staying open — Cloud Run gives no CPU
   * after a response — so it runs from an authenticated endpoint a scheduler
   * calls. Each sweep handles one situation, each is bounded by the store's
   * own page size, and each move is a transition from the state the record is
   * actually in, so a worker that wakes up at the same moment simply loses.
   */
  async reconcile(now = new Date()): Promise<ReconcileReport> {
    const report = {
      queued: 0,
      dispatched: 0,
      requeued: 0,
      timedOut: 0,
      failed: 0,
      cancelled: 0,
      abandonedWorkers: 0,
      capacityReleased: 0,
    };

    // 1. Past the deadline, whatever it was doing. Capacity is released by the
    //    terminal transition itself.
    for (const record of await this.#runs.stale(now, 50)) {
      const ended = await this.#runs.transition(record.runId, [record.state as RunState], "timed_out", {
        failureReason: "The run passed its deadline before it finished.",
      });
      if (ended !== null) report.timedOut += 1;
    }

    for (const record of await this.#runs.active(100)) {
      const idleMs = now.getTime() - Date.parse(record.updatedAt);
      switch (record.state) {
        case "created": {
          // Created but never queued: the instance died between the two.
          const queued = await this.#runs.transition(record.runId, ["created"], "queued");
          if (queued !== null) {
            report.queued += 1;
            const started = await this.dispatch(record.runId);
            if (started !== null) report.dispatched += 1;
          }
          break;
        }
        case "queued": {
          // Queued but never dispatched, or sent back after a refusal.
          if (idleMs < this.#limits.dispatchGraceMs) break;
          if (record.dispatch.attempts >= this.#limits.maxDispatchAttempts) {
            const failed = await this.#runs.transition(record.runId, ["queued"], "failed", {
              failureReason: `A worker could not be started for this run. ${record.dispatch.lastError ?? ""}`.trim(),
            });
            if (failed !== null) report.failed += 1;
            break;
          }
          const started = await this.dispatch(record.runId);
          if (started !== null) report.dispatched += 1;
          break;
        }
        case "dispatching": {
          // Either the answer never came back, or it came back and no worker
          // ever appeared. Both look the same from here, and both are bounded.
          if (record.claim !== null || idleMs < this.#limits.dispatchGraceMs) break;
          if (record.dispatch.attempts >= this.#limits.maxDispatchAttempts) {
            const failed = await this.#runs.transition(record.runId, ["dispatching"], "failed", {
              failureReason: "No worker ever started for this run.",
            });
            if (failed !== null) report.failed += 1;
            break;
          }
          const back = await this.#runs.transition(record.runId, ["dispatching"], "queued");
          if (back !== null) {
            report.requeued += 1;
            const started = await this.dispatch(record.runId);
            if (started !== null) report.dispatched += 1;
          }
          break;
        }
        case "running": {
          // A worker that stopped reporting. Its fencing token is already
          // retired by this move: a straggler cannot publish a result or
          // evidence over an ended run.
          if (idleMs < this.#limits.workerSilenceMs) break;
          const ended = await this.#runs.transition(record.runId, ["running"], "failed", {
            failureReason:
              record.claim === null
                ? "This run was marked running but no worker ever held it."
                : "The worker carrying out this run stopped reporting.",
          });
          if (ended !== null) {
            report.abandonedWorkers += 1;
            report.failed += 1;
            if (record.dispatch.executionName !== null) {
              void this.#dispatcher.cancel(record.dispatch.executionName);
            }
          }
          break;
        }
        case "cancellation_requested": {
          // Nobody is left to notice the request, so it is honoured here.
          const nobodyThere = record.claim === null || idleMs >= this.#limits.workerSilenceMs;
          if (!nobodyThere) break;
          const ended = await this.#runs.transition(
            record.runId,
            ["cancellation_requested"],
            "cancelled",
          );
          if (ended !== null) report.cancelled += 1;
          break;
        }
        default:
          break;
      }
    }

    // 2. Holds on capacity whose run is gone, finished or past its deadline.
    //    The ordinary case is released by the terminal write itself; this is
    //    for the crash between the two.
    report.capacityReleased = await this.#runs.recoverCapacity(now);
    if (
      report.timedOut + report.failed + report.cancelled + report.requeued + report.capacityReleased >
      0
    ) {
      this.#log.info("reconciliation", { ...report });
    }
    return report;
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
    // The reference must belong to this run. Compared against the prefix the
    // store itself spells, and anchored to the start, so a reference that
    // merely mentions this run somewhere in it cannot reach another's object.
    const mine = this.#evidence.refFor(runId, "snapshot", "x");
    const prefix = mine.slice(0, mine.lastIndexOf("/snapshot/") + 1);
    if (!ref.startsWith(prefix)) return null;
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
      externalExecution: this.#policy.externalExecutionEnabled ? "enabled" : "disabled",
      authorisedOrigins: this.#policy.authorisedOrigins.length,
    };
  }
}

/** A stable key for a submission, so a retry of the same run is not a new one. */
export function fingerprint(ownerId: string, request: ExecutionRequest, attempt?: string): string {
  return createHash("sha256")
    .update(ownerId)
    .update(attempt ?? "")
    .update(
      JSON.stringify([
        request.origin,
        request.envelope,
        request.cases,
        request.requirements,
        // Consent is part of what was asked for: the same plan with consent
        // given is not the same submission as one without it.
        request.allowModelPlanning,
        ...(request.allowPageContext === true ? ["page-context", request.pageContextConsent ?? ""] : []),
      ]),
    )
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
