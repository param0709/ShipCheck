import {
  Coordinator,
  freshPageRunner,
  EventBuffer,
  createCaseRunner,
  type ApprovedRunEnvelope,
  type CaseRunner,
  type Progress,
  type RankFn,
  type Requirement,
  type RunEvent,
  type RunSnapshot,
  type TestCase,
} from "@shipcheck/core";
import {
  createHttpProposalTransport,
  createIntentProposer,
  createLexicalRanker,
} from "@shipcheck/intelligence";

import { writeHeaders } from "./cloud-transport.js";
import { DomAdapter } from "../demo/dom-adapter.js";
import { launchCapability } from "../local/runtime.js";

export interface RunReading {
  readonly progress: Progress;
  readonly events: readonly RunEvent[];
  readonly gap: boolean;
  readonly snapshot: RunSnapshot | null;
  readonly rankerMode: "semantic" | "limited";
  readonly rankerReason: string;
  readonly error: string | null;
  /** True once the run has ended, however it ended. Polling can stop. */
  readonly ended: boolean;
  /**
   * Set when the run has a report that could not be fetched. The result is not
   * lost and the run must not be repeated: the fetch can simply be tried
   * again.
   */
  readonly reportUnavailable: string | null;
}

/** What a particular kind of run can actually be asked to do. */
export interface RunControls {
  readonly pause: boolean;
  readonly cancel: boolean;
}

export interface RunSession {
  readonly kind: "demo" | "external" | "cloud";
  /** The durable run this session is watching, where there is one. */
  readonly runId?: string;
  /**
   * Which controls this run honours. A cloud run is carried out by a worker in
   * another container, which cannot be paused, so offering a Pause button that
   * silently did nothing was a lie told by the interface.
   */
  readonly controls: RunControls;
  read: () => Promise<RunReading>;
  /** Rejects with a reason the person can act on when the control fails. */
  control: (action: "pause" | "resume" | "cancel") => Promise<void>;
  /** Fetches a report that a previous read could not get. */
  fetchReport?: () => Promise<RunSnapshot | null>;
}

export interface RunInput {
  readonly mode: "demo" | "external";
  /**
   * Whether this page may ask a model which capability a requirement calls for.
   * It is the person's own choice, given once per session, and it changes
   * nothing else: without it the run is entirely deterministic. The page never
   * holds a key — the request goes to this project's own server function.
   */
  readonly allowModelPlanning?: boolean;
  readonly pageContextConsent?: string;
  /**
   * Where the run will happen. "cloud" submits it to the hosted service, which
   * dispatches an isolated worker; this page then only watches it. "local"
   * drives the person's own Chrome through the desktop agent.
   */
  readonly runtime?: "cloud" | "local";
  readonly frame: HTMLIFrameElement | null;
  readonly origin: string;
  readonly envelope: ApprovedRunEnvelope;
  readonly cases: readonly TestCase[];
  readonly requirements: readonly Requirement[];
  /**
   * The execution this submission belongs to. The same id twice is the same
   * execution — a double click or a retry — and a new id is a new one.
   */
  readonly attempt?: string;
}

export async function startRun(input: RunInput): Promise<RunSession> {
  if (input.mode === "demo") return startDemoRun(input);
  if (input.runtime === "cloud") return startCloudRun(input);
  return startExternalRun(input);
}

/**
 * The in-page runtime. It builds the same coordinator and the same agent the
 * service uses and hands them the iframe adapter instead of Chrome.
 */
async function startDemoRun(input: RunInput): Promise<RunSession> {
  const frame = input.frame;
  if (frame === null) throw new Error("The demo needs a frame to test in.");
  const adapter = new DomAdapter(frame);

  // This page carries no model weights, so ranking matches on wording and says
  // so rather than pretending a model ran, and the runtime that would need the
  // model never enters this bundle.
  const ranker = createLexicalRanker(
    "Limited functionality: the demo carries no model, so controls are matched on wording alone.",
  );

  const rank: RankFn = (query, items, key) => ranker.rank(query, items, key);
  // Only with the person's consent, and only through the server function that
  // holds the keys. The engine validates whatever comes back before acting.
  const proposer =
    input.allowModelPlanning === true
      ? createIntentProposer({
          transport: createHttpProposalTransport("/api/intent", fetch, { headers: writeHeaders }),
        })
      : undefined;
  const agent = createCaseRunner({
    adapter,
    // The demonstration shop is a fixture in this very bundle: its pages hold
    // nothing but synthetic products, so a masked picture of one is safe to
    // keep with a diagnostic. No real site is trusted this way.
    evidenceTrust: "trusted",
    rank,
    policy: {
      approvedOrigin: input.envelope.approvedOrigin,
      allowedActions: input.envelope.allowedActions as never,
    },
    requirements: input.requirements,
    origin: input.origin,
    ...(proposer === undefined ? {} : { proposer }),
  });

  // Every attempt starts from a freshly loaded page at the case's own viewport,
  // and every signal the coordinator sends travels on with it.
  const runner: CaseRunner = freshPageRunner({ inner: agent, adapter, origin: input.origin });

  const buffer = new EventBuffer(500);
  const coordinator = new Coordinator({
    runId: `run-${String(input.envelope.revision)}`,
    envelope: input.envelope,
    cases: input.cases,
    runner,
    emit: (event) => {
      buffer.push(event);
    },
  });

  let snapshot: RunSnapshot | null = null;
  let error: string | null = null;
  void coordinator
    .run()
    .then((result) => {
      snapshot = result;
    })
    .catch((reason: unknown) => {
      error = reason instanceof Error ? reason.message : "The run stopped unexpectedly.";
    })
    .finally(() => {
      void ranker.dispose();
      void adapter.close();
    });

  return {
    kind: "demo",
    // The demo runs in this page, so it can be paused and stopped.
    controls: { pause: true, cancel: true },
    read: () => {
      const window = buffer.since(-1);
      return Promise.resolve({
        progress: coordinator.progress,
        events: window.events,
        gap: window.gap,
        snapshot,
        rankerMode: ranker.mode,
        rankerReason: ranker.modeReason,
        error,
        ended:
          coordinator.progress.state === "finished" || coordinator.progress.state === "cancelled",
        reportUnavailable: null,
      });
    },
    control: (action) => {
      if (action === "pause") coordinator.pause();
      if (action === "resume") coordinator.resume();
      if (action === "cancel") coordinator.cancel();
      return Promise.resolve();
    },
  };
}

/**
 * The external runtime. The same run happens in the person's own Chrome, driven
 * by the local agent; this page only watches it and may pause or stop it.
 */
async function startExternalRun(input: RunInput): Promise<RunSession> {
  const capability = launchCapability() ?? "";
  const headers = {
    "content-type": "application/json",
    "x-shipcheck-capability": capability,
  };

  const started = await fetch("/api/run", {
    method: "POST",
    headers,
    body: JSON.stringify({
      origin: input.origin,
      envelope: input.envelope,
      cases: input.cases.filter((testCase) => testCase.selected),
      requirements: input.requirements,
      // The person's own choice travels with the run. The agent will not ask a
      // provider anything without it, whatever keys that machine holds.
      allowModelPlanning: input.allowModelPlanning === true,
    }),
  });
  if (!started.ok) {
    const detail = (await started.json().catch(() => ({}))) as { detail?: string };
    throw new Error(
      detail.detail ??
        "The local ShipCheck agent refused the run.",
    );
  }

  // The agent's own buffer is bounded, so a page that falls far behind is told
  // that it missed some activity rather than shown a seamless story.
  const held: RunEvent[] = [];
  let nextSequence = 0;
  let gap = false;

  return {
    kind: "external",
    // The local agent drives one browser on this machine and honours both.
    controls: { pause: true, cancel: true },
    read: async () => {
      const response = await fetch(`/api/run/events?since=${String(nextSequence - 1)}`, { headers });
      if (!response.ok) throw new Error("Lost contact with the local agent.");
      const window = (await response.json()) as {
        events: RunEvent[];
        progress: Progress;
        snapshot: RunSnapshot | null;
        rankerMode: "semantic" | "limited";
        rankerReason: string;
        error: string | null;
      };
      for (const event of window.events) {
        if (event.sequence < nextSequence) continue;
        if (event.sequence > nextSequence) gap = true;
        held.push(event);
        nextSequence = event.sequence + 1;
      }
      if (held.length > 500) {
        held.splice(0, held.length - 500);
        gap = true;
      }
      return {
        progress: window.progress,
        events: [...held],
        gap,
        snapshot: window.snapshot,
        rankerMode: window.rankerMode,
        rankerReason: window.rankerReason,
        error: window.error,
        ended: window.progress.state === "finished" || window.progress.state === "cancelled",
        reportUnavailable: null,
      };
    },
    control: async (action) => {
      await fetch("/api/run/control", { method: "POST", headers, body: JSON.stringify({ action }) });
    },
  };
}

/* ----------------------------------------------------------------------- */
/* The cloud runtime                                                        */
/* ----------------------------------------------------------------------- */

export interface CloudRunView {
  readonly runId: string;
  readonly origin: string;
  readonly createdAt: string;
  readonly state: string;
  readonly stateDetail: string;
  readonly progress: Progress;
  readonly failureReason: string | null;
  readonly rankerMode: "semantic" | "limited" | null;
  readonly hasReport: boolean;
}

const TERMINAL = new Set(["completed", "cancelled", "failed", "timed_out"]);

/** The service could not be reached, so trying the same submission again is safe. */
export class ServiceUnavailableError extends Error {}

/**
 * A run in the hosted service. The page submits it, then follows it by cursor:
 * each read asks for the events after the last sequence it saw, so a reconnect,
 * a refresh or a second tab picks up exactly where it is and nothing is
 * counted twice. Nothing here is simulated — every number comes from the
 * worker's own published progress.
 */
export async function startCloudRun(input: RunInput): Promise<RunSession> {
  const unreachable = new ServiceUnavailableError(
    "ShipCheck could not reach its cloud service, so the run was not confirmed. No result has been made up. Press Retry: if the service did receive it, you rejoin that same run rather than starting a second one.",
  );
  const started = await fetch("/api/cloud/runs", {
    method: "POST",
    headers: writeHeaders(),
    body: JSON.stringify({
      run: {
        origin: input.origin,
        envelope: input.envelope,
        cases: input.cases.filter((testCase) => testCase.selected),
        requirements: input.requirements,
        allowModelPlanning: input.allowModelPlanning === true || input.pageContextConsent !== undefined,
        ...(input.pageContextConsent === undefined ? {} : { allowPageContext: true, pageContextConsent: input.pageContextConsent }),
      },
      // Which execution this is. Without it the service would have to guess
      // from the request alone, and a deliberate rerun would be answered with
      // yesterday's report.
      ...(input.attempt === undefined ? {} : { attempt: input.attempt }),
    }),
  }).catch(() => {
    throw unreachable;
  });
  if (!started.ok) {
    const body = (await started.json().catch(() => ({}))) as { detail?: string; error?: string };
    // A refusal carries the service's reason. A server failure without one is
    // an outage.
    if (started.status >= 500 && body.detail === undefined) throw unreachable;
    throw new Error(
      body.detail ??
        (started.status === 401
          ? "Sign in to run a test on the hosted service."
          : "The hosted service refused this run."),
    );
  }
  const accepted = (await started.json().catch(() => null)) as { run?: CloudRunView } | null;
  if (typeof accepted?.run?.runId !== "string") throw unreachable;
  return watchCloudRun(accepted.run.runId);
}

/**
 * Watches a run that already exists — the same path a reload or another tab
 * takes, which is why nothing about progress lives in this page's memory.
 */
export function watchCloudRun(runId: string): RunSession {
  const held: RunEvent[] = [];
  let nextSequence = -1;
  let gap = false;
  let snapshot: RunSnapshot | null = null;
  let rankerMode: "semantic" | "limited" = "limited";
  let rankerReason = "The worker reports which ranking it used once it starts.";
  let reportUnavailable: string | null = null;

  /**
   * Fetches the published report. A failure here is not a failed run: the
   * worker finished and the result is stored, so the person is told it can be
   * fetched again rather than being invited to run the whole thing once more.
   */
  const getReport = async (): Promise<RunSnapshot | null> => {
    const response = await fetch(`/api/cloud/runs/${encodeURIComponent(runId)}/report`, {
      headers: { accept: "application/json" },
    });
    if (!response.ok) {
      reportUnavailable =
        response.status === 401
          ? "Your session has expired, so the finished report could not be fetched. Sign in and try again — the run is done and nothing has to be repeated."
          : "The finished report could not be fetched. The run is done and the result is stored, so this can be tried again.";
      return null;
    }
    const body = (await response.json()) as { snapshot: RunSnapshot | null };
    reportUnavailable = null;
    snapshot = body.snapshot;
    return snapshot;
  };

  return {
    kind: "cloud",
    // A worker in another container cannot be paused. Offering a Pause button
    // that silently did nothing was a lie told by the interface.
    controls: { pause: false, cancel: true },
    fetchReport: getReport,
    runId,
    read: async () => {
      const response = await fetch(
        `/api/cloud/runs/${encodeURIComponent(runId)}/events?since=${String(nextSequence)}`,
        { headers: { accept: "application/json" } },
      ).catch(() => {
        throw new Error("Lost contact with the hosted service.");
      });
      if (!response.ok) {
        throw new Error(
          response.status === 401
            ? "Your session has expired. Sign in again to follow this run."
            : "Lost contact with the hosted service.",
        );
      }
      const window = (await response.json()) as {
        run: CloudRunView;
        events: RunEvent[];
        nextSequence: number;
        gap?: boolean;
      };
      // The service says when retention has removed events between the cursor
      // and what it can still serve.
      if (window.gap === true) gap = true;
      for (const event of window.events) {
        // Ordered by the worker's own sequence, so a duplicated or replayed
        // read changes nothing.
        if (event.sequence <= nextSequence) continue;
        if (event.sequence > nextSequence + 1) gap = true;
        held.push(event);
        nextSequence = event.sequence;
      }
      if (held.length > 500) {
        held.splice(0, held.length - 500);
        gap = true;
      }
      if (window.run.rankerMode !== null) {
        rankerMode = window.run.rankerMode;
        rankerReason =
          window.run.rankerMode === "semantic"
            ? "The worker loaded the local model and ranked controls by meaning."
            : "The worker had no usable model, so controls were matched on wording alone.";
      }
      if (snapshot === null && window.run.hasReport) {
        // One attempt per read. A failure is recorded and retried on the next
        // read rather than leaving the page polling for a report it already
        // knows exists.
        await getReport().catch(() => {
          reportUnavailable =
            "The finished report could not be fetched. The run is done and the result is stored, so this can be tried again.";
          return null;
        });
      }
      const ended = TERMINAL.has(window.run.state);
      return {
        progress: window.run.progress,
        events: [...held],
        gap,
        snapshot,
        rankerMode,
        rankerReason,
        ended,
        reportUnavailable,
        error:
          window.run.failureReason ??
          (ended && !window.run.hasReport && window.run.state !== "cancelled"
            ? `This run ended without a report: ${window.run.stateDetail}`
            : null),
      };
    },
    control: async (action) => {
      // The hosted service has one control: stop. Pausing a worker in another
      // container is not something this page can honestly offer.
      if (action !== "cancel") {
        throw new Error(
          "A cloud run is carried out by a worker of its own and cannot be paused. It can be stopped.",
        );
      }
      const response = await fetch(`/api/cloud/runs/${encodeURIComponent(runId)}/cancel`, {
        method: "POST",
        headers: writeHeaders(),
      });
      // A cancel that failed used to pass silently, so the person watched a
      // run they believed they had stopped carry on to the end.
      if (response.ok) return;
      if (response.status === 409) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(
          body.error === "already_finished"
            ? "This run had already finished, so there was nothing to stop."
            : "This run could not be stopped because it is no longer in a state that can be stopped.",
        );
      }
      throw new Error(
        response.status === 401
          ? "Your session has expired, so the run was not stopped. Sign in again."
          : "The hosted service did not stop this run. It is still going.",
      );
    },
  };
}

/**
 * The runs this person has, newest first, for picking one up again. A failed
 * read is reported as a failed read: returning an empty list made a service
 * that could not be reached look like a person who had never run anything.
 */
export type RunHistory =
  | { readonly ok: true; readonly runs: readonly CloudRunView[] }
  | { readonly ok: false; readonly reason: string };

export async function cloudRunHistory(limit?: number): Promise<RunHistory> {
  let response: Response;
  try {
    response = await fetch(
      limit === undefined ? "/api/cloud/runs" : `/api/cloud/runs?limit=${String(limit)}`,
      { headers: { accept: "application/json" } },
    );
  } catch {
    return { ok: false, reason: "ShipCheck could not be reached, so your earlier runs are not listed here." };
  }
  if (!response.ok) {
    return {
      ok: false,
      reason:
        response.status === 401
          ? "Sign in to see the runs you have already started."
          : "Your earlier runs could not be listed. This says nothing about whether you have any.",
    };
  }
  const body = (await response.json()) as { runs: CloudRunView[] };
  return { ok: true, runs: body.runs };
}

/** The approved plan a run is carrying out, so a reloaded page can follow it. */
export async function cloudRunPlan(runId: string): Promise<{
  readonly origin: string;
  readonly envelope: ApprovedRunEnvelope;
  readonly cases: readonly TestCase[];
  readonly requirements: readonly Requirement[];
} | null> {
  const response = await fetch(`/api/cloud/runs/${encodeURIComponent(runId)}/plan`, {
    headers: { accept: "application/json" },
  });
  if (!response.ok) return null;
  const body = (await response.json()) as {
    plan: {
      origin: string;
      envelope: ApprovedRunEnvelope;
      cases: TestCase[];
      requirements: Requirement[];
    };
  };
  return body.plan;
}
