import {
  Coordinator,
  EventBuffer,
  approvedRunEnvelopeSchema,
  createCaseRunner,
  requirementSchema,
  testCaseSchema,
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
  createIntentProposer,
  createProviderProposalTransport,
  hasProviderKeys,
  type ProposalTransport,
  type Ranker,
  createRanker,
} from "@shipcheck/intelligence";
import { z } from "zod";

import { PlaywrightAdapter } from "./playwright-adapter.js";

export const startRunSchema = z.object({
  origin: z.string().url(),
  envelope: approvedRunEnvelopeSchema,
  cases: z.array(testCaseSchema).min(1),
  requirements: z.array(requirementSchema).min(1),
});

export type StartRunRequest = z.infer<typeof startRunSchema>;

export interface RunWindow {
  readonly runId: string;
  readonly events: readonly RunEvent[];
  readonly gap: boolean;
  readonly nextSequence: number;
  readonly progress: Progress;
  readonly snapshot: RunSnapshot | null;
  readonly rankerMode: "semantic" | "limited";
  readonly rankerReason: string;
  readonly error: string | null;
}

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

/**
 * One run at a time, on this machine, in a throwaway Chrome profile. The
 * coordinator and the agent are the same ones the in-page demo uses; only the
 * adapter underneath them is different.
 */
export class RunService {
  #coordinator: Coordinator | null = null;
  /**
   * How intent proposals reach a provider. In production this is built from
   * the machine's own keys; a test supplies a controlled transport here and
   * exercises the same construction, the same proposer and the same runner.
   */
  #transport: ProposalTransport | undefined;
  #adapter: PlaywrightAdapter | null = null;
  #ranker: Ranker | null = null;
  #buffer = new EventBuffer(500);
  #snapshot: RunSnapshot | null = null;
  #error: string | null = null;
  #runId = "";

  /** Visible for tests that drive the real wiring without a real provider. */
  useProposalTransport(transport: ProposalTransport): void {
    this.#transport = transport;
  }

  get busy(): boolean {
    return this.#coordinator !== null && this.#snapshot === null && this.#error === null;
  }

  async start(request: StartRunRequest): Promise<{ runId: string }> {
    if (this.busy) throw new Error("A run is already going on this machine.");

    this.#buffer = new EventBuffer(500);
    this.#snapshot = null;
    this.#error = null;
    this.#runId = `run-${String(request.envelope.revision)}-${String(Date.now())}`;

    const policy = {
      approvedOrigin: request.envelope.approvedOrigin,
      allowedActions: request.envelope.allowedActions as never,
    };
    const adapter = new PlaywrightAdapter(policy, {
      headless: process.env["SHIPCHECK_HEADLESS"] === "true",
    });
    this.#adapter = adapter;
    this.#ranker = await createRanker({ modelPath: process.env["SHIPCHECK_MODEL_PATH"] ?? "models" });
    const ranker = this.#ranker;
    const rank: RankFn = (query, items, key) => ranker.rank(query, items, key);

    // Intent planning may ask a model, but only on a machine that has been
    // given a key, and only through the bounded request the engine assembles.
    // Without a key the engine is exactly as deterministic as it was before:
    // no provider, no network call, no difference in behaviour.
    const providerConfig = {
      geminiKey: process.env["GEMINI_API_KEY"] ?? "",
      geminiModel: process.env["GEMINI_MODEL"] ?? "",
      groqKey: process.env["GROQ_API_KEY"] ?? "",
      groqModel: process.env["GROQ_MODEL"] ?? "",
    };
    const proposer = hasProviderKeys(providerConfig)
      ? createIntentProposer({
          transport: this.#transport ?? createProviderProposalTransport(providerConfig),
        })
      : this.#transport === undefined
        ? undefined
        : createIntentProposer({ transport: this.#transport });

    const agent = createCaseRunner({
      adapter,
      // A real site may show an address or an order as ordinary page text,
      // which masking a field does not remove, so diagnostics keep no picture
      // of it unless the person running the agent has said its content is safe.
      evidenceTrust: process.env["SHIPCHECK_EVIDENCE_TRUST"] === "trusted" ? "trusted" : "unknown",
      rank,
      policy,
      requirements: request.requirements as Requirement[],
      origin: request.origin,
      ...(proposer === undefined ? {} : { proposer }),
    });

    const runner: CaseRunner = {
      async attempt(testCase: TestCase, attempt: number, deadline: number): Promise<AttemptResult> {
        await adapter.open(request.origin, testCase.viewport);
        return agent.attempt(testCase, attempt, deadline);
      },
      async reset(): Promise<void> {
        await adapter.reset();
      },
      ...(agent.propose === undefined ? {} : { propose: agent.propose.bind(agent) }),
    };

    const coordinator = new Coordinator({
      runId: this.#runId,
      envelope: request.envelope as ApprovedRunEnvelope,
      cases: request.cases as TestCase[],
      runner,
      emit: (event) => {
        this.#buffer.push(event);
      },
    });
    this.#coordinator = coordinator;

    void coordinator
      .run()
      .then((snapshot) => {
        this.#snapshot = snapshot;
      })
      .catch((error: unknown) => {
        this.#error = error instanceof Error ? error.message : "The run stopped unexpectedly.";
      })
      .finally(() => {
        void adapter.close();
        void ranker.dispose();
      });

    return { runId: this.#runId };
  }

  since(sequence: number): RunWindow {
    const window = this.#buffer.since(sequence);
    return {
      runId: this.#runId,
      events: window.events,
      gap: window.gap,
      nextSequence: window.nextSequence,
      progress: this.#coordinator?.progress ?? IDLE,
      snapshot: this.#snapshot,
      rankerMode: this.#ranker?.mode ?? "limited",
      rankerReason: this.#ranker?.modeReason ?? "No run has started yet.",
      error: this.#error,
    };
  }

  control(action: "pause" | "resume" | "cancel"): Progress {
    const coordinator = this.#coordinator;
    if (coordinator === null) throw new Error("No run is going.");
    if (action === "pause") coordinator.pause();
    if (action === "resume") coordinator.resume();
    if (action === "cancel") coordinator.cancel();
    return coordinator.progress;
  }

  async stop(): Promise<void> {
    this.#coordinator?.cancel();
    await this.#adapter?.close();
  }
}
