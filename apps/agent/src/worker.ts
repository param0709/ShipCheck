import { RunService, type RunWindow } from "./run-service.js";
import { fileJobSource, fileResultSink, workerJobSchema, type JobSource, type ResultSink } from "./worker-io.js";
import { ConfigError, readEnv, workerEnvSchema } from "./container-config.js";
import { createLogger, type Logger } from "./logging.js";
import { checkModelAssets } from "./model-assets.js";
import { buildWorkerServices } from "./cloud/wiring.js";
import { runCloudJob } from "./cloud/cloud-worker.js";
import { parseAuthorisedOrigins } from "./cloud/destination.js";
import { parseTesters } from "./cloud/page-context.js";

/**
 * Exit codes, chosen so an orchestrator can tell the two kinds of failure
 * apart. A website that turns out to be wrong is a successful job: the result
 * says what was wrong with it, and the worker exits 0. Only the worker's own
 * machinery failing is a failed job.
 */
export const EXIT = {
  /** The job ran to completion. Its findings are in the result. */
  completed: 0,
  /** The job itself could not be read, parsed or validated. */
  invalidInput: 64,
  /** Execution machinery failed: no browser, no model, a crash. */
  infrastructure: 70,
  /** The configuration is not usable. */
  configuration: 78,
  /** The worker was asked to stop before the job finished. */
  cancelled: 75,
} as const;

export interface WorkerOutcome {
  readonly code: number;
  readonly result: Record<string, unknown>;
}

/**
 * One job, start to finish, through the production execution engine. There is
 * no HTTP server here and no second copy of the engine: the same RunService
 * the desktop build uses assembles the same coordinator, adapter, ranker and
 * proposer, and this entrypoint only feeds it a job and writes down what came
 * back.
 */
export async function runJob(options: {
  readonly source: JobSource;
  readonly sink: ResultSink;
  readonly log: Logger;
  readonly service?: RunService;
  readonly pollMs?: number;
  readonly includeEvidence?: boolean;
  /**
   * Called on every poll while the run is going, with the engine's own window
   * of events and progress. A cloud worker uses this to publish durable
   * progress and to notice that somebody asked the run to stop; answering
   * "cancel" winds the run down exactly as a signal would.
   */
  readonly onPoll?: (window: RunWindow) => Promise<"continue" | "cancel">;
}): Promise<WorkerOutcome> {
  const { source, sink, log } = options;
  const startedAt = Date.now();

  let job;
  try {
    job = workerJobSchema.parse(await source.read());
  } catch (error) {
    const detail =
      error instanceof Error && error.name === "ZodError"
        ? "the job does not match the execution request contract"
        : error instanceof Error
          ? error.message
          : "unknown";
    log.error("the job was refused", { detail });
    const result = {
      version: 1 as const,
      status: "rejected" as const,
      reason: detail,
      durationMs: Date.now() - startedAt,
    };
    await sink.write(result);
    return { code: EXIT.invalidInput, result };
  }

  const jobLog = log.with({ jobId: job.jobId, revision: job.envelope.revision });
  jobLog.info("job accepted", { cases: job.cases.length, requirements: job.requirements.length });

  const service = options.service ?? new RunService();
  let cancelled = false;
  const stop = (): void => {
    cancelled = true;
    // The orchestrator's signal must not become an unhandled rejection: a
    // browser that is already shutting down often refuses a second close, and
    // that is not the job's outcome. The `finally` below stops the service
    // again and reports anything that genuinely failed.
    void service.stop().catch((error: unknown) => {
      jobLog.warn("stopping the engine reported a problem", {
        detail: error instanceof Error ? error.message : "unknown",
      });
    });
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);

  try {
    const { runId } = await service.start({
      origin: job.origin,
      envelope: job.envelope,
      cases: job.cases,
      requirements: job.requirements,
      allowModelPlanning: job.allowModelPlanning,
      ...(job.allowPageContext === true ? { allowPageContext: true } : {}),
    });
    jobLog.info("execution started", { runId });

    const poll = options.pollMs ?? 250;
    let window = service.since(-1);
    while (window.snapshot === null && window.error === null && !cancelled) {
      // Publish the initial window too: advancing its cursor first silently
      // dropped the first events (including the first case's action).
      if (options.onPoll !== undefined) {
        const verdict = await options.onPoll(window);
        if (verdict === "cancel" && !cancelled) {
          // A durable cancellation is as binding as a signal from the platform.
          jobLog.info("a cancellation was requested while the job was running");
          cancelled = true;
          await service.stop().catch(() => undefined);
        }
      }
      if (cancelled) break;
      await new Promise((resolve) => setTimeout(resolve, poll));
      // The buffer cursor is the next available sequence, whereas since()
      // takes the last sequence actually seen.
      window = service.since(window.nextSequence - 1);
    }
    // One last publication, so the final events are not lost behind the poll.
    if (options.onPoll !== undefined) await options.onPoll(window).catch(() => "continue");

    if (cancelled && window.snapshot === null) {
      jobLog.warn("the job was stopped before it finished");
      const result = {
        version: 1 as const,
        status: "cancelled" as const,
        jobId: job.jobId,
        runId,
        durationMs: Date.now() - startedAt,
      };
      await sink.write(result);
      return { code: EXIT.cancelled, result };
    }

    if (window.error !== null) {
      // The engine itself stopped: that is this worker's failure, not the
      // website's, and an orchestrator should see a failed job.
      jobLog.error("execution failed", { detail: window.error });
      const result = {
        version: 1 as const,
        status: "failed" as const,
        jobId: job.jobId,
        runId,
        reason: window.error,
        durationMs: Date.now() - startedAt,
      };
      await sink.write(result);
      return { code: EXIT.infrastructure, result };
    }

    const snapshot = window.snapshot;
    if (snapshot === null) {
      const result = {
        version: 1 as const,
        status: "failed" as const,
        jobId: job.jobId,
        runId,
        reason: "The run produced no snapshot.",
        durationMs: Date.now() - startedAt,
      };
      await sink.write(result);
      return { code: EXIT.infrastructure, result };
    }

    // Pictures travel with the result only where the evidence policy already
    // allows them to be kept. Everywhere else the result says they were
    // withheld rather than carrying a page's contents into storage.
    const keepEvidence = options.includeEvidence ?? false;
    const outcomes = snapshot.outcomes.map((outcome) =>
      keepEvidence ? outcome : withoutPictures(outcome),
    );
    const counts = {
      passed: outcomes.filter((outcome) => outcome.status === "passed").length,
      failed: outcomes.filter((outcome) => outcome.status === "failed").length,
      unchecked: outcomes.filter((outcome) => outcome.status === "unchecked").length,
    };
    jobLog.info("job finished", { ...counts, state: snapshot.state, ms: Date.now() - startedAt });

    const result = {
      version: 1 as const,
      status: "completed" as const,
      jobId: job.jobId,
      runId,
      runState: snapshot.state,
      counts,
      evidenceIncluded: keepEvidence,
      rankerMode: window.rankerMode,
      snapshot: { ...snapshot, outcomes },
      durationMs: Date.now() - startedAt,
    };
    await sink.write(result);
    // Findings are not failures: a website with defects is a job that worked.
    return { code: EXIT.completed, result };
  } catch (error) {
    jobLog.error("the worker could not run the job", { detail: error });
    const result = {
      version: 1 as const,
      status: "failed" as const,
      jobId: job.jobId,
      reason: error instanceof Error ? error.message : "unknown",
      durationMs: Date.now() - startedAt,
    };
    await sink.write(result);
    return { code: EXIT.infrastructure, result };
  } finally {
    process.off("SIGTERM", stop);
    process.off("SIGINT", stop);
    // Chromium, its profile directory and the model runtime are released
    // before this process leaves, whatever happened above. A failure to close
    // is reported, never thrown: the job's exit code states the job's outcome,
    // and a browser that would not shut down cleanly does not change it.
    try {
      await service.stop();
    } catch (error) {
      jobLog.warn("releasing the engine reported a problem", {
        detail: error instanceof Error ? error.message : "unknown",
      });
    }
  }
}

/** The same outcome with any embedded picture replaced by a note. */
function withoutPictures<T extends Record<string, unknown>>(outcome: T): T {
  const copy: Record<string, unknown> = { ...outcome };
  const diagnostics = copy["diagnostics"];
  if (diagnostics !== null && typeof diagnostics === "object") {
    const next: Record<string, unknown> = { ...(diagnostics as Record<string, unknown>) };
    if (typeof next["evidenceRef"] === "string") {
      next["evidenceRef"] = undefined;
      next["evidenceUnavailableReason"] =
        "The picture was taken but not written with this result, because this job did not ask for evidence to be included.";
    }
    copy["diagnostics"] = next;
  }
  if (typeof copy["evidenceRef"] === "string") copy["evidenceRef"] = undefined;
  return copy as T;
}

/** The container entrypoint: read the configuration, run one job, exit. */
export async function main(): Promise<number> {
  let env;
  try {
    env = readEnv(workerEnvSchema, process.env);
  } catch (error) {
    process.stderr.write(`${error instanceof ConfigError ? error.message : String(error)}\n`);
    return EXIT.configuration;
  }
  const log = createLogger(env.LOG_LEVEL, {
    component: "worker",
    ...(env.SHIPCHECK_JOB_ID === undefined ? {} : { workerJobId: env.SHIPCHECK_JOB_ID }),
  });
  // Cloud mode: a Cloud Run Job execution is handed one opaque run id and
  // nothing else. It claims that run, reads only that run's request and
  // publishes its progress and outcome where the service can see them. The
  // file and stream modes below are untouched.
  const runId = env.SHIPCHECK_RUN_ID;
  if (runId !== undefined) {
    const model = checkModelAssets(env.SHIPCHECK_MODEL_PATH);
    if (model.problems.length > 0) {
      log.error("the ranking model is not usable", {
        modelPath: env.SHIPCHECK_MODEL_PATH,
        problems: model.problems,
      });
      return EXIT.configuration;
    }
    const services = await buildWorkerServices(env, log);
    if (services === null) {
      log.error("cloud mode needs a Google Cloud project, a database and a bucket");
      return EXIT.configuration;
    }
    const outcome = await runCloudJob(runId, {
      runs: services.runs,
      evidence: services.evidence,
      log,
      includeEvidence: env.SHIPCHECK_EVIDENCE_TRUST === "trusted",
      // The same gate the service applies, applied again here. A worker takes
      // nothing about who may be tested on trust from a record.
      policy: {
        externalExecutionEnabled: env.SHIPCHECK_EXTERNAL_EXECUTION_ENABLED,
        authorisedOrigins: parseAuthorisedOrigins(env.SHIPCHECK_AUTHORISED_ORIGINS),
        pageContext: { mode: env.SHIPCHECK_AI_PAGE_CONTEXT, testers: parseTesters(env.SHIPCHECK_AI_PAGE_CONTEXT_TESTERS) },
      },
    });
    log.info("cloud job finished", { runId: outcome.runId, state: outcome.state, code: outcome.code });
    return outcome.code;
  }

  // The image carries the model: a job that cannot find it would rank by
  // keyword and report its findings as though a model had run. That is not a
  // job this worker will take.
  const model = checkModelAssets(env.SHIPCHECK_MODEL_PATH);
  if (model.problems.length > 0) {
    log.error("the ranking model is not usable", {
      modelPath: env.SHIPCHECK_MODEL_PATH,
      problems: model.problems,
    });
    return EXIT.configuration;
  }

  const outcome = await runJob({
    source: fileJobSource(env.SHIPCHECK_JOB_FILE),
    sink: fileResultSink(env.SHIPCHECK_RESULT_FILE),
    log,
    includeEvidence: env.SHIPCHECK_EVIDENCE_TRUST === "trusted",
  });
  return outcome.code;
}
