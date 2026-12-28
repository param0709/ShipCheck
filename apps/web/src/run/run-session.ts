import {
  Coordinator,
  EventBuffer,
  createCaseRunner,
  type ApprovedRunEnvelope,
  type AttemptResult,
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
}

export interface RunSession {
  readonly kind: "demo" | "external";
  read: () => Promise<RunReading>;
  control: (action: "pause" | "resume" | "cancel") => Promise<void>;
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
  readonly frame: HTMLIFrameElement | null;
  readonly origin: string;
  readonly envelope: ApprovedRunEnvelope;
  readonly cases: readonly TestCase[];
  readonly requirements: readonly Requirement[];
}

export async function startRun(input: RunInput): Promise<RunSession> {
  return input.mode === "demo" ? startDemoRun(input) : startExternalRun(input);
}

/**
 * The in-page runtime. It builds the same coordinator and the same agent the
 * Mac runner uses and hands them the iframe adapter instead of Chrome.
 */
async function startDemoRun(input: RunInput): Promise<RunSession> {
  const frame = input.frame;
  if (frame === null) throw new Error("The demo needs a frame to test in.");
  const adapter = new DomAdapter(frame);

  // This page carries no model weights, so ranking matches on wording and says
  // so rather than pretending a model ran. The Mac runner loads the model, and
  // the runtime that would need it never enters this bundle.
  const ranker = createLexicalRanker(
    "Limited functionality: this page carries no model, so controls are matched on wording alone. The Mac runner loads the model and ranks by meaning.",
  );

  const rank: RankFn = (query, items, key) => ranker.rank(query, items, key);
  // Only with the person's consent, and only through the server function that
  // holds the keys. The engine validates whatever comes back before acting.
  const proposer =
    input.allowModelPlanning === true
      ? createIntentProposer({ transport: createHttpProposalTransport("/api/intent") })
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
  // so one case can never inherit another's cart.
  const runner: CaseRunner = {
    async attempt(testCase: TestCase, attempt: number, deadline: number): Promise<AttemptResult> {
      await adapter.open(input.origin, testCase.viewport);
      return agent.attempt(testCase, attempt, deadline);
    },
    async reset(): Promise<void> {
      await adapter.reset();
    },
    ...(agent.propose === undefined ? {} : { propose: agent.propose.bind(agent) }),
  };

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
    }),
  });
  if (!started.ok) {
    const detail = (await started.json().catch(() => ({}))) as { detail?: string };
    throw new Error(
      detail.detail ??
        "The local ShipCheck agent refused the run. Start it with npm run start:local and open the link it prints.",
    );
  }

  // The agent's own buffer is bounded, so a page that falls far behind is told
  // that it missed some activity rather than shown a seamless story.
  const held: RunEvent[] = [];
  let nextSequence = 0;
  let gap = false;

  return {
    kind: "external",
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
      };
    },
    control: async (action) => {
      await fetch("/api/run/control", { method: "POST", headers, body: JSON.stringify({ action }) });
    },
  };
}
