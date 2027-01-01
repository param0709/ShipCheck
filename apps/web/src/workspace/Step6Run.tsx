import { useEffect, useRef, useState } from "react";
import {
  formatElapsed,
  percentProcessed,
  VIEWPORT_SIZES,
  type Progress,
  type RunEvent,
  type RunSnapshot,
} from "@shipcheck/core";

import { refreshRuntime, useRuntime, useRuntimeProbing } from "../local/runtime.js";
import { ServiceUnavailableError, startRun, watchCloudRun, type RunSession } from "../run/run-session.js";
import { approvalKey, executionAttempt } from "../run/attempt.js";
import { useSession } from "./session.js";
import { ServiceUnavailable } from "./ServiceUnavailable.js";

const IDLE: Progress = {
  processed: 0,
  scheduled: 0,
  passed: 0,
  failed: 0,
  unchecked: 0,
  state: "approved",
  currentCaseId: null,
  currentAction: "Getting ready",
  activeMs: 0,
};

const STATE_LABEL: Record<Progress["state"], string> = {
  draft: "Not started",
  analysed: "Not started",
  reviewed: "Not started",
  approved: "Starting",
  running: "Running",
  pause_requested: "Pausing",
  paused: "Paused",
  finished: "Finished",
  cancelled: "Cancelled",
};

const ICON: Record<RunEvent["kind"], string> = {
  state: "●",
  action: "▸",
  observation: "⚠",
  retry: "↻",
  result: "✓",
};

function clockTime(iso: string): string {
  const at = new Date(iso);
  return [at.getHours(), at.getMinutes(), at.getSeconds()]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
}

function Chip({ status }: { readonly status: NonNullable<RunEvent["status"]> }): JSX.Element {
  const tone =
    status === "passed"
      ? "bg-[#ECFDF3] text-[#027A48]"
      : status === "failed"
        ? "bg-[#FEF3F2] text-[#B42318]"
        : status === "unchecked"
          ? "bg-[#FFFAEB] text-[#B54708]"
          : "bg-[#EFF4FF] text-action";
  const label =
    status === "running" ? "Running" : status.charAt(0).toUpperCase() + status.slice(1);
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${tone}`}>{label}</span>;
}

function Counter({
  value,
  label,
  tone,
  mark,
}: {
  readonly value: number;
  readonly label: string;
  readonly tone: string;
  readonly mark: string;
}): JSX.Element {
  return (
    <div className="flex items-center gap-3">
      <span aria-hidden="true" className={`grid h-7 w-7 place-items-center rounded-full text-sm ${tone}`}>
        {mark}
      </span>
      <span className="text-2xl font-bold">{value}</span>
      <span className="text-sm text-muted">{label}</span>
    </div>
  );
}

/** How often a healthy run is read. */
const POLL_MS = 400;

/** The slowest a struggling run is read, after backing off. */
const MAX_POLL_MS = 5_000;

/** Interpolate the worker's measured active time between reports. Counts and
 * current actions remain entirely server-owned, and a completed run uses
 * the final measured duration. A disconnected page stops estimating. */
function useElapsed(progress: Progress, connected: boolean): number {
  const active = connected && (progress.state === "running" || progress.state === "pause_requested");
  const [elapsed, setElapsed] = useState(progress.activeMs);
  useEffect(() => {
    if (!active) {
      setElapsed(progress.activeMs);
      return;
    }
    const received = performance.now();
    setElapsed((previous) => Math.max(previous, progress.activeMs));
    const id = globalThis.setInterval(() => {
      const estimate = progress.activeMs + Math.min(5_000, performance.now() - received);
      setElapsed((previous) => Math.max(previous, estimate));
    }, 200);
    return () => globalThis.clearInterval(id);
  }, [active, progress.activeMs, progress.currentCaseId]);
  return active ? Math.max(progress.activeMs, elapsed) : progress.activeMs;
}

export function Step6Run(): JSX.Element {
  const session = useSession();
  const runtime = useRuntime();
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const runRef = useRef<RunSession | null>(null);
  const startedRef = useRef(false);

  const [progress, setProgress] = useState<Progress>(IDLE);
  const [events, setEvents] = useState<readonly RunEvent[]>([]);
  const [gap, setGap] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  /** Set when the run finished but its report could not be fetched. */
  const [reportProblem, setReportProblem] = useState<string | null>(null);
  const [fetchingReport, setFetchingReport] = useState(false);
  /** Set when a control the person pressed did not take effect. */
  const [controlProblem, setControlProblem] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false);
  /** Set when the run could not be submitted because the service was unreachable. */
  const [submitProblem, setSubmitProblem] = useState<string | null>(null);
  /** Counts the person's retries, so the run is submitted again. */
  const [submission, setSubmission] = useState(0);
  /** Set while a running test cannot be read. */
  const [lostContact, setLostContact] = useState<string | null>(null);
  const retryReadRef = useRef<(() => void) | null>(null);
  const probing = useRuntimeProbing();
  const elapsed = useElapsed(progress, lostContact === null && failure === null);

  const envelope = session.envelope;

  // A test of somebody's site runs in the cloud service (or in the local app's
  // own tab). If neither can take it, nothing runs: there is no fallback.
  const blocked = session.mode === "external" && runtime !== "cloud" && runtime !== "connected";

  // Where the run will happen is not known until the page has asked its own
  // server. Starting before then would run a local engine on a cloud page.
  const runtimeKnown = runtime !== "checking";

  useEffect(() => {
    if (envelope === null || startedRef.current || blocked || !runtimeKnown) return;
    startedRef.current = true;

    let ticking = 0;
    let delay = POLL_MS;
    let stopped = false;

    const finish = (snapshot: RunSnapshot): void => {
      if (ticking !== 0) globalThis.clearTimeout(ticking);
      ticking = 0;
      session.finishRun(snapshot);
    };

    // A run this page did not start — after a reload, or in a second tab — is
    // followed, never started again.
    const begin =
      session.cloudRunId === null
        ? startRun({
            mode: session.mode,
            // Where this run will actually happen. In the cloud the engine
            // runs in an isolated worker and this page only follows it.
            runtime: runtime === "cloud" ? "cloud" : "local",
            // The same consent the assistant asks for, and nothing beyond it.
            allowModelPlanning: session.aiConsent,
            ...(runtime === "cloud" && session.pageContextConsent !== null ? { pageContextConsent: session.pageContextConsent } : {}),
            frame: frameRef.current,
            origin: session.url,
            envelope,
            cases: session.cases,
            requirements: session.requirements,
            // Held against this approval, so a refresh or a second tab joins
            // the same execution instead of starting another.
            attempt: executionAttempt(approvalKey(envelope)),
          })
        : Promise.resolve(watchCloudRun(session.cloudRunId));

    void begin
      .then((run) => {
        runRef.current = run;
        if (stopped) {
          // A demo or desktop run lives in this page, so leaving ends it. A
          // cloud run does not: it carries on in its own worker and this page
          // picks it up again on the next visit.
          if (run.kind !== "cloud") void run.control("cancel");
          return;
        }
        // Real counts on a real clock. Nothing here advances on its own.
        //
        // One read at a time, and the next is scheduled only once the last has
        // settled. A fixed interval over an asynchronous read let slow reads
        // overlap, so an older answer could land after a newer one and the
        // progress bar went backwards. A failure backs off instead of
        // hammering a service that is already struggling, and reaching the end
        // stops the loop rather than polling a finished run for ever.
        let generation = 0;
        const tick = (): void => {
          if (stopped) return;
          const mine = (generation += 1);
          void run
            .read()
            .then((reading) => {
              if (stopped || mine !== generation) return;
              delay = POLL_MS;
              setLostContact(null);
              setProgress(reading.progress);
              setEvents(reading.events);
              setGap(reading.gap);
              setReportProblem(reading.reportUnavailable);
              if (reading.error !== null) setFailure(reading.error);
              session.setRanker(reading.rankerMode, reading.rankerReason);
              if (reading.snapshot !== null) {
                finish(reading.snapshot);
                return;
              }
              // A run that has ended with no report to fetch has nothing left
              // to say, so the loop stops and the screen explains itself.
              if (reading.ended && reading.reportUnavailable === null && reading.error !== null) {
                return;
              }
              schedule();
            })
            .catch((error: unknown) => {
              if (stopped || mine !== generation) return;
              setLostContact(error instanceof Error ? error.message : "Lost contact with the run.");
              // Back off, so a service that is struggling is not hammered.
              delay = Math.min(delay * 2, MAX_POLL_MS);
              schedule();
            });
        };
        const schedule = (): void => {
          if (stopped) return;
          ticking = globalThis.setTimeout(tick, delay);
        };
        retryReadRef.current = () => {
          if (ticking !== 0) globalThis.clearTimeout(ticking);
          delay = POLL_MS;
          tick();
        };
        tick();
      })
      .catch((error: unknown) => {
        if (error instanceof ServiceUnavailableError) {
          setSubmitProblem(error.message);
          return;
        }
        setFailure(error instanceof Error ? error.message : "The run could not start.");
      });

    return () => {
      stopped = true;
      if (ticking !== 0) globalThis.clearTimeout(ticking);
      if (runRef.current?.kind !== "cloud") void runRef.current?.control("cancel");
    };
    // The run is bound to one approval and must not restart on every render,
    // so the store's own setters are deliberately not dependencies. Nor is the
    // runtime itself: only whether it is known yet, because a later change —
    // signing in, say — must not tear down a run that is already going.
  }, [envelope, blocked, runtimeKnown, submission]);

  if (envelope === null) {
    return (
      <div className="max-w-3xl">
        <h1 className="text-3xl font-bold tracking-tight">Nothing is approved</h1>
        <p className="mt-2 text-sm text-muted">
          A run needs an approved plan. Go back to step 5 and approve one.
        </p>
      </div>
    );
  }

  // Nothing has started and nothing will until the service answers.
  if (blocked && runtimeKnown && runRef.current === null) {
    return (
      <div className="max-w-3xl space-y-4">
        <h1 className="text-3xl font-bold tracking-tight">Your run has not started</h1>
        <ServiceUnavailable
          message="ShipCheck could not reach its cloud service, so your approved plan has not been run. Nothing has been tested and no result has been made up. Your plan is kept in this tab. Press Retry."
          retrying={probing}
          onRetry={() => {
            void refreshRuntime();
          }}
        />
      </div>
    );
  }

  if (submitProblem !== null) {
    return (
      <div className="max-w-3xl space-y-4">
        <h1 className="text-3xl font-bold tracking-tight">Your run is not confirmed</h1>
        <ServiceUnavailable
          message={submitProblem}
          retrying={false}
          onRetry={() => {
            startedRef.current = false;
            setSubmitProblem(null);
            setFailure(null);
            setSubmission((count) => count + 1);
          }}
        />
      </div>
    );
  }

  const percent = percentProcessed(progress);
  const running = progress.state === "running" || progress.state === "pause_requested";
  const over = progress.state === "finished" || progress.state === "cancelled";
  const current = session.cases.find((testCase) => testCase.id === progress.currentCaseId);
  const size = VIEWPORT_SIZES[current?.viewport ?? "desktop"];

  return (
    <div className="max-w-3xl">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <h1 className="text-3xl font-bold tracking-tight">Running validation</h1>
          <span
            role="status"
            className="flex items-center gap-2 rounded-full bg-[#EFF4FF] px-3 py-1 text-sm font-medium text-action"
          >
            <span aria-hidden="true">●</span>
            {STATE_LABEL[progress.state]}
          </span>
        </div>
        <div className="flex items-center gap-3">
          {/* A control is only shown where the run actually honours it. A
              cloud run is carried out by a worker of its own, which cannot be
              paused, and a Pause button that silently did nothing was a lie
              told by the interface. */}
          {runRef.current?.controls.pause === true ? (
            <button
              type="button"
              disabled={over}
              onClick={() => {
                const paused = progress.state === "paused" || progress.state === "pause_requested";
                void runRef.current?.control(paused ? "resume" : "pause").catch((error: unknown) => {
                  setControlProblem(
                    error instanceof Error ? error.message : "That control did not take effect.",
                  );
                });
              }}
              className="rounded-card border border-hairline px-4 py-2 text-sm font-semibold disabled:opacity-40"
            >
              {progress.state === "paused" || progress.state === "pause_requested" ? "Resume" : "Pause"}
            </button>
          ) : null}
          <button
            type="button"
            disabled={over || stopping}
            onClick={() => {
              setControlProblem(null);
              setStopping(true);
              void runRef.current
                ?.control("cancel")
                .catch((error: unknown) => {
                  // A cancel that failed used to pass in silence, so the
                  // person watched a run they believed they had stopped carry
                  // on to the end.
                  setControlProblem(
                    error instanceof Error ? error.message : "This run was not stopped.",
                  );
                })
                .finally(() => {
                  setStopping(false);
                });
            }}
            className="text-sm font-semibold text-muted underline disabled:opacity-40"
          >
            {stopping ? "Stopping…" : "Stop this run"}
          </button>
        </div>
      </div>

      {controlProblem === null ? null : (
        <p role="alert" className="mt-4 rounded-card border border-[#FDA29B] bg-[#FEF3F2] px-4 py-3 text-sm text-[#B42318]">
          {controlProblem}
        </p>
      )}

      {reportProblem === null ? null : (
        <div role="alert" className="mt-4 rounded-card border border-[#FDA29B] bg-[#FEF3F2] px-4 py-3 text-sm text-[#B42318]">
          <p>{reportProblem}</p>
          <button
            type="button"
            disabled={fetchingReport}
            onClick={() => {
              setFetchingReport(true);
              void runRef.current
                ?.fetchReport?.()
                .then((snapshot) => {
                  if (snapshot !== null) {
                    setReportProblem(null);
                    session.finishRun(snapshot);
                  }
                })
                .catch(() => {
                  // The message already stands; nothing new to say.
                })
                .finally(() => {
                  setFetchingReport(false);
                });
            }}
            className="mt-2 rounded-card border border-[#FDA29B] px-3 py-1 font-semibold disabled:opacity-40"
          >
            {fetchingReport ? "Fetching…" : "Fetch the report again"}
          </button>
        </div>
      )}

      <div className="mt-6 flex flex-wrap items-baseline justify-between gap-3">
        <p className="flex items-baseline gap-3">
          <span className="text-3xl font-bold">{percent}%</span>
          <span className="text-sm text-muted">
            {progress.processed} of {progress.scheduled} tests complete
          </span>
        </p>
        <p className="text-sm text-muted">
          <span aria-hidden="true">⏱ </span>
          {formatElapsed(elapsed)} elapsed
        </p>
      </div>
      <div
        role="progressbar"
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="Tests complete"
        className="mt-3 h-2 w-full overflow-hidden rounded-full bg-[#EAECF0]"
      >
        <div className="h-full rounded-full bg-action transition-[width]" style={{ width: `${String(percent)}%` }} />
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-3 rounded-card bg-[#EFF4FF] px-4 py-3">
        <span aria-hidden="true" className={running && lostContact === null ? "animate-spin text-action motion-reduce:animate-none" : "text-action"}>
          ↻
        </span>
        <span className="font-mono text-sm">{progress.currentCaseId ?? "—"}</span>
        <span className="text-sm">{progress.currentAction}</span>
        <span className="ml-auto text-sm text-muted">
          {current?.viewport === "mobile" ? "Mobile" : "Desktop"} · {size.width} × {size.height}
        </span>
      </div>

      <div className="mt-6 grid gap-4 border-y border-hairline py-5 sm:grid-cols-3">
        <Counter value={progress.passed} label="Passed" tone="bg-[#ECFDF3] text-[#027A48]" mark="✓" />
        <Counter value={progress.failed} label="Failed" tone="bg-[#FEF3F2] text-[#B42318]" mark="✕" />
        <Counter value={progress.unchecked} label="Unchecked" tone="bg-[#FFFAEB] text-[#B54708]" mark="–" />
      </div>

      {over && progress.processed > 0 && progress.unchecked === progress.processed ? (
        <p role="status" className="mt-4 rounded-card bg-[#FFFAEB] px-4 py-3 text-sm text-[#B54708]">
          None of the completed tests could be verified. Open the report to see the specific reason for each unchecked result.
        </p>
      ) : null}

      <div className="mt-6 flex items-center justify-between gap-4">
        <h2 className="text-xl font-bold">Live activity</h2>
        <span
          className={`rounded-full px-3 py-1 text-xs font-medium ${running ? "bg-[#ECFDF3] text-[#027A48]" : "bg-[#F2F4F7] text-muted"}`}
        >
          {lostContact !== null ? "Reconnecting" : running ? "Live" : STATE_LABEL[progress.state]}
        </span>
      </div>

      {gap ? (
        <p role="status" className="mt-3 rounded-card bg-[#FFFAEB] px-4 py-2 text-sm text-[#B54708]">
          Earlier activity has scrolled out of this view. The run itself is unaffected and the report
          will hold every result.
        </p>
      ) : null}
      {lostContact === null ? null : (
        <div role="alert" className="mt-3 flex flex-wrap items-center gap-3 rounded-card bg-[#FFFAEB] px-4 py-2 text-sm text-[#B54708]">
          <p>{lostContact} The run carries on in the service; this page keeps trying.</p>
          <button
            type="button"
            onClick={() => {
              retryReadRef.current?.();
            }}
            className="rounded-card border border-[#FEC84B] px-3 py-1 font-semibold"
          >
            Retry now
          </button>
        </div>
      )}
      {failure === null ? null : (
        <p role="alert" className="mt-3 rounded-card bg-[#FEF3F2] px-4 py-2 text-sm text-[#B42318]">
          {failure}
        </p>
      )}

      <ul aria-live="polite" aria-label="Live activity" className="mt-3">
        {events.map((event) => (
          <li
            key={event.sequence}
            className="flex items-center gap-4 border-b border-hairline py-3 text-sm last:border-0"
          >
            <span className="font-mono text-xs text-muted">{clockTime(event.at)}</span>
            <span aria-hidden="true" className="text-muted">
              {ICON[event.kind]}
            </span>
            <span className="w-12 shrink-0 font-mono text-xs text-muted">{event.caseId ?? ""}</span>
            <span className="min-w-0 flex-1">{event.action}</span>
            {event.status === undefined || event.kind !== "result" ? null : <Chip status={event.status} />}
          </li>
        ))}
      </ul>

      {over ? (
        <div className="mt-6 flex items-center gap-4">
          <button
            type="button"
            onClick={() => {
              session.goTo(7);
            }}
            className="rounded-card bg-action px-4 py-2 text-sm font-semibold text-white"
          >
            See the report
          </button>
          <p className="text-sm text-muted">
            {progress.state === "cancelled"
              ? "Cancelled. Only the tests that finished are in the report."
              : "Every approved test was processed."}
          </p>
        </div>
      ) : null}

      {/* In the demo the shop runs for real, off to the side. It is never a
          video or a mock-up, and on an external run the page is in a real browser. */}
      {session.mode === "demo" ? (
        <div aria-hidden="true" className="pointer-events-none fixed left-[-20000px] top-0 overflow-hidden">
          <iframe ref={frameRef} title="Test subject" />
        </div>
      ) : null}
    </div>
  );
}
