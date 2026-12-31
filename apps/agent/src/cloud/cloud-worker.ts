import { hostname } from "node:os";
import { randomUUID } from "node:crypto";

import type { Logger } from "../logging.js";
import type { RunService } from "../run-service.js";
import { EXIT, runJob } from "../worker.js";
import type { JobSource, ResultSink } from "../worker-io.js";
import { checkExecutionPolicy, type ExecutionPolicy } from "./destination.js";
import { checkPageContext, PAGE_CONTEXT_OFF } from "./page-context.js";
import type { EvidenceStore } from "./evidence-store.js";
import { utf8Bytes } from "./limits.js";
import type { ExecutionRequest, RunRecord, RunResult, RunStore } from "./run-store.js";

/**
 * The production worker's cloud mode.
 *
 * A Cloud Run Job execution is handed one thing: the identifier of the run it
 * is to carry out. It proves who it is with its own service account, claims
 * that run — which no second worker can then claim — reads only that run's
 * request, executes it with the existing engine, publishes progress as it goes
 * and writes the outcome once. The local file and stream modes are untouched.
 */

/** How large a snapshot may be before it goes to object storage instead of the record. */
export const INLINE_SNAPSHOT_LIMIT = 200_000;

export interface CloudWorkerDeps {
  readonly runs: RunStore;
  /**
   * The deployment's gate on who may be tested, enforced here as well as at
   * submission: a run that reached a worker another way is refused here.
   */
  readonly policy?: ExecutionPolicy;
  readonly evidence: EvidenceStore;
  readonly log: Logger;
  /** Polling cadence while executing; also how often progress is published. */
  readonly pollMs?: number;
  /** Visible for tests: the identity this execution claims under. */
  readonly workerId?: string;
  /**
   * Visible for tests: the engine to execute with. Production passes none and
   * the worker builds the ordinary `RunService`, exactly as the local modes do.
   */
  readonly service?: RunService;
  readonly includeEvidence?: boolean;
}

export interface CloudWorkerOutcome {
  readonly code: number;
  readonly runId: string;
  readonly state: string;
}

export async function runCloudJob(runId: string, deps: CloudWorkerDeps): Promise<CloudWorkerOutcome> {
  const workerId = deps.workerId ?? `${hostname()}-${randomUUID().slice(0, 8)}`;
  const log = deps.log.with({ runId, workerId });

  const record = await deps.runs.get(runId);
  if (record === null) {
    log.error("there is no such run");
    return { code: EXIT.invalidInput, runId, state: "missing" };
  }
  if (record.terminalAt !== null) {
    // Somebody already ended this run. A duplicate execution does nothing.
    log.warn("this run has already ended", { state: record.state });
    return { code: EXIT.completed, runId, state: record.state };
  }

  const claimed = await deps.runs.claim(runId, workerId);
  if (claimed === null) {
    // Another worker holds it, or the run is no longer claimable. Exiting 0 is
    // right: nothing failed, there is simply nothing for this execution to do.
    log.warn("this run could not be claimed", { state: record.state });
    return { code: EXIT.completed, runId, state: record.state };
  }
  const fencing = claimed.fencingToken;
  log.info("run claimed", { fencing, state: claimed.record.state });

  // A cloud run may only point a browser at a publicly reachable site. The
  // adapter enforces it again at the moment it opens a page, including after a
  // redirect, and the browser's own request filter enforces it a third time.
  process.env["SHIPCHECK_CLOUD_DESTINATIONS"] = "true";

  // The gate again, on the worker's own side. The service checked it when the
  // run was accepted; a worker never takes that on trust, because the record
  // could have been written before the gate was closed.
  const policy = deps.policy ?? { externalExecutionEnabled: false, authorisedOrigins: [] };
  const gated = checkExecutionPolicy(claimed.record.origin, policy);
  if (gated !== null) {
    log.error("this deployment is not authorised to test that address", { reason: gated.reason });
    await deps.runs.publishResult(runId, { ...failure(), runState: "refused" }, fencing);
    await deps.runs.transition(runId, ["running"], "failed", { failureReason: gated.detail });
    return { code: EXIT.invalidInput, runId, state: "failed" };
  }

  const request = await readRequest(claimed.record, deps.evidence);
  // Page-content sharing is checked again here, from the record the service
  // kept. A record written before the switch was turned off is not honoured.
  // Who the tester is was settled when the run was accepted.
  if (request !== null && request.allowPageContext === true) {
    const mode = policy.pageContext ?? PAGE_CONTEXT_OFF;
    const allowed = checkPageContext(request, { mode: mode.mode, testers: [claimed.record.ownerId.toLowerCase()] }, claimed.record.ownerId);
    if (allowed !== null) {
      log.error("page-content sharing is not allowed for this run", {});
      await deps.runs.publishResult(runId, { ...failure(), runState: "refused" }, fencing);
      await deps.runs.transition(runId, ["running"], "failed", { failureReason: allowed });
      return { code: EXIT.invalidInput, runId, state: "failed" };
    }
  }
  if (request === null) {
    log.error("the run carries no readable execution request");
    await deps.runs.publishResult(
      runId,
      failure(),
      fencing,
    );
    return { code: EXIT.invalidInput, runId, state: "failed" };
  }

  const source: JobSource = {
    read: async () => ({
      version: 1,
      jobId: runId,
      origin: request.origin,
      envelope: request.envelope,
      cases: request.cases,
      requirements: request.requirements,
      allowModelPlanning: request.allowModelPlanning,
      ...(request.allowPageContext === true ? { allowPageContext: true, ...(request.pageContextConsent === undefined ? {} : { pageContextConsent: request.pageContextConsent }) } : {}),
    }),
  };

  let published: RunRecord | null = null;
  const sink: ResultSink = {
    write: async (value) => {
      const result = value as {
        status?: string;
        counts?: RunResult["counts"];
        runState?: string;
        rankerMode?: RunResult["rankerMode"];
        snapshot?: unknown;
        evidenceIncluded?: boolean;
        durationMs?: number;
      };
      const status: RunResult["status"] =
        result.status === "completed" ? "completed" : result.status === "cancelled" ? "cancelled" : "failed";
      const snapshotText = JSON.stringify(result.snapshot ?? null);
      // Bytes, not characters: a report full of rupee signs is half again as
      // long in UTF-8, and the database counts bytes.
      const snapshotSize = utf8Bytes(snapshotText);
      let snapshot: RunResult["snapshot"] = null;
      let snapshotRef: string | null = null;
      if (result.snapshot != null) {
        if (snapshotSize > INLINE_SNAPSHOT_LIMIT) {
          // Too large for a database document: it goes to the private bucket,
          // and the record keeps only the reference.
          const stored = await deps.evidence.put({
            runId,
            kind: "snapshot",
            name: "snapshot.json",
            body: Buffer.from(snapshotText, "utf8"),
            contentType: "application/json",
          });
          snapshotRef = stored.ref;
        } else {
          snapshot = result.snapshot as RunResult["snapshot"];
        }
      }
      published = await deps.runs.publishResult(
        runId,
        {
          status,
          counts: result.counts ?? { passed: 0, failed: 0, unchecked: 0 },
          runState: result.runState ?? status,
          rankerMode: result.rankerMode ?? "limited",
          snapshot,
          snapshotRef,
          evidenceIncluded: result.evidenceIncluded ?? false,
          durationMs: result.durationMs ?? 0,
        },
        fencing,
      );
      if (published === null) {
        // The run ended another way while this worker was finishing. The
        // earlier ending stands; this result is dropped on purpose.
        log.warn("the result arrived after the run had already ended");
      }
    },
  };

  const outcome = await runJob({
    source,
    sink,
    log,
    ...(deps.service === undefined ? {} : { service: deps.service }),
    pollMs: deps.pollMs ?? 1_000,
    includeEvidence: deps.includeEvidence ?? false,
    onPoll: async (window) => {
      // Durable progress: events by their own sequence, so a page that
      // reconnects sees each exactly once, and the counts beside them.
      if (window.events.length > 0) {
        const written = await deps.runs.appendEvents(runId, window.events, fencing);
        if (written === -1) return "cancel"; // fenced out, or the run has ended
      }
      await deps.runs.saveProgress(runId, window.progress, fencing);
      const current = await deps.runs.get(runId);
      if (current === null) return "cancel";
      if (current.cancelRequestedAt !== null || current.terminalAt !== null) return "cancel";
      return "continue";
    },
  });

  const finalRecord = published ?? (await deps.runs.get(runId));
  return {
    code: outcome.code,
    runId,
    state: finalRecord?.state ?? "unknown",
  };
}

function failure(): RunResult {
  return {
    status: "failed",
    counts: { passed: 0, failed: 0, unchecked: 0 },
    runState: "failed",
    rankerMode: "limited",
    snapshot: null,
    snapshotRef: null,
    evidenceIncluded: false,
    durationMs: 0,
  };
}

/** The request, from the record or from the private bucket it was put in. */
async function readRequest(
  record: RunRecord,
  evidence: EvidenceStore,
): Promise<ExecutionRequest | null> {
  if (record.request !== null) return record.request;
  if (record.requestRef === null) return null;
  const stored = await evidence.get(record.requestRef);
  if (stored === null) return null;
  try {
    return JSON.parse(stored.body.toString("utf8")) as ExecutionRequest;
  } catch {
    return null;
  }
}
