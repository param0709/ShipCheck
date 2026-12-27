import { useEffect, useRef, useState } from "react";
import {
  formatElapsed,
  percentProcessed,
  VIEWPORT_SIZES,
  type Progress,
  type RunEvent,
  type RunSnapshot,
} from "@shipcheck/core";

import { startRun, type RunSession } from "../run/run-session.js";
import { useSession } from "./session.js";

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

export function Step6Run(): JSX.Element {
  const session = useSession();
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const runRef = useRef<RunSession | null>(null);
  const startedRef = useRef(false);

  const [progress, setProgress] = useState<Progress>(IDLE);
  const [events, setEvents] = useState<readonly RunEvent[]>([]);
  const [gap, setGap] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const envelope = session.envelope;

  useEffect(() => {
    if (envelope === null || startedRef.current) return;
    startedRef.current = true;

    let ticking = 0;
    let stopped = false;

    const finish = (snapshot: RunSnapshot): void => {
      if (ticking !== 0) globalThis.clearInterval(ticking);
      ticking = 0;
      session.finishRun(snapshot);
    };

    void startRun({
      mode: session.mode,
      frame: frameRef.current,
      origin: session.url,
      envelope,
      cases: session.cases,
      requirements: session.requirements,
    })
      .then((run) => {
        runRef.current = run;
        if (stopped) {
          void run.control("cancel");
          return;
        }
        // Real counts on a real clock. Nothing here advances on its own.
        const read = (): void => {
          void run
            .read()
            .then((reading) => {
              setProgress(reading.progress);
              setEvents(reading.events);
              setGap(reading.gap);
              if (reading.error !== null) setFailure(reading.error);
              session.setRanker(reading.rankerMode, reading.rankerReason);
              if (reading.snapshot !== null) finish(reading.snapshot);
            })
            .catch((error: unknown) => {
              setFailure(error instanceof Error ? error.message : "Lost contact with the run.");
            });
        };
        ticking = globalThis.setInterval(read, 400);
        read();
      })
      .catch((error: unknown) => {
        setFailure(error instanceof Error ? error.message : "The run could not start.");
      });

    return () => {
      stopped = true;
      if (ticking !== 0) globalThis.clearInterval(ticking);
      void runRef.current?.control("cancel");
    };
    // The run is bound to one approval and must not restart on every render,
    // so the store's own setters are deliberately not dependencies.
  }, [envelope]);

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
          <button
            type="button"
            disabled={over}
            onClick={() => {
              const paused = progress.state === "paused" || progress.state === "pause_requested";
              void runRef.current?.control(paused ? "resume" : "pause");
            }}
            className="rounded-card border border-hairline px-4 py-2 text-sm font-semibold disabled:opacity-40"
          >
            {progress.state === "paused" || progress.state === "pause_requested" ? "Resume" : "Pause"}
          </button>
          <button
            type="button"
            disabled={over}
            onClick={() => {
              void runRef.current?.control("cancel");
            }}
            className="text-sm font-semibold text-muted underline disabled:opacity-40"
          >
            Cancel
          </button>
        </div>
      </div>

      <div className="mt-6 flex flex-wrap items-baseline justify-between gap-3">
        <p className="flex items-baseline gap-3">
          <span className="text-3xl font-bold">{percent}%</span>
          <span className="text-sm text-muted">
            {progress.processed} of {progress.scheduled} tests complete
          </span>
        </p>
        <p className="text-sm text-muted">
          <span aria-hidden="true">⏱ </span>
          {formatElapsed(progress.activeMs)} elapsed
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
        <span aria-hidden="true" className="text-action">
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

      <div className="mt-6 flex items-center justify-between gap-4">
        <h2 className="text-xl font-bold">Live activity</h2>
        <span
          className={`rounded-full px-3 py-1 text-xs font-medium ${running ? "bg-[#ECFDF3] text-[#027A48]" : "bg-[#F2F4F7] text-muted"}`}
        >
          {running ? "Live" : STATE_LABEL[progress.state]}
        </span>
      </div>

      {gap ? (
        <p role="status" className="mt-3 rounded-card bg-[#FFFAEB] px-4 py-2 text-sm text-[#B54708]">
          Earlier activity has scrolled out of this view. The run itself is unaffected and the report
          will hold every result.
        </p>
      ) : null}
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
          video or a mock-up, and on an external run the page is in Chrome. */}
      {session.mode === "demo" ? (
        <div aria-hidden="true" className="pointer-events-none fixed left-[-20000px] top-0 overflow-hidden">
          <iframe ref={frameRef} title="Test subject" />
        </div>
      ) : null}
    </div>
  );
}
