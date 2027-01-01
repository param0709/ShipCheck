import {
  Coordinator,
  Discovery,
  freshPageRunner,
  EventBuffer,
  approvedRunEnvelopeSchema,
  captureVerdictEvidence,
  createAgentRunner,
  createCaseRunner,
  requirementSchema,
  testCaseSchema,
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
  createIntentProposer,
  AGENT_BUDGET_DEFAULTS,
  createAgentModel,
  createProviderProposalTransport,
  hasProviderKeys,
  ModelBudget,
  MODEL_BUDGET_DEFAULTS,
  type ModelBudgetLimits,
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
  /**
   * Whether the person approved asking a model to plan an intent for a
   * requirement ShipCheck cannot read deterministically. It travels with the
   * run itself rather than being inferred from whether this machine happens to
   * hold a key, and it defaults to denied: a request that says nothing about
   * consent is a request without it.
   */
  allowModelPlanning: z.boolean().default(false),
  /**
   * Whether the person also approved sending what the site's pages show to a
   * model provider, which the AI-planned tester needs. It is separate from
   * planning consent, which covers only a requirement's wording and control
   * names, and it defaults to denied.
   */
  allowPageContext: z.boolean().optional(),
  /** The wording version the person agreed to. The service accepts only the current one. */
  pageContextConsent: z.string().max(40).optional(),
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
    // One budget for this run, and only this run. It bounds the external model
    // calls and tokens, counts the local MiniLM inferences, and never leaks
    // into another run because it is made here and handed to this run alone.
    const providerConfig = {
      geminiKey: process.env["GEMINI_API_KEY"] ?? "",
      geminiModel: process.env["GEMINI_MODEL"] ?? "",
      groqKey: process.env["GROQ_API_KEY"] ?? "",
      groqModel: process.env["GROQ_MODEL"] ?? "",
    };
    // The AI-planned tester needs both consents and a provider to talk to.
    if (request.allowPageContext === true && (!request.allowModelPlanning || !hasProviderKeys(providerConfig))) {
      throw new Error("AI-assisted testing was requested, but its worker has no configured model provider or planning consent. No test was started.");
    }
    const agentic = request.allowModelPlanning && request.allowPageContext === true && hasProviderKeys(providerConfig);
    const modelBudget = new ModelBudget(agentic ? agentBudgetLimitsFromEnv() : modelBudgetLimitsFromEnv());
    this.#ranker = await createRanker({
      modelPath: process.env["SHIPCHECK_MODEL_PATH"] ?? "models",
      budget: modelBudget,
    });
    const ranker = this.#ranker;
    const rank: RankFn = (query, items, key) => ranker.rank(query, items, key);

    // Intent planning may ask a model, but only on a machine that has been
    // given a key, and only through the bounded request the engine assembles.
    // Without a key the engine is exactly as deterministic as it was before:
    // no provider, no network call, no difference in behaviour.
    // Two things are needed, and consent is the first of them: a machine with
    // a key but no consent asks nothing, and the engine runs exactly as it
    // does offline. The transport itself refuses as well, so consent is
    // enforced where the request would leave the machine and not only here.
    const consented = request.allowModelPlanning;
    const configured = hasProviderKeys(providerConfig) || this.#transport !== undefined;
    // The AI-planned runner reads requirements and pages itself, so the
    // narrower proposer would only spend quota twice.
    const proposer =
      consented && configured && !agentic
        ? createIntentProposer({
            transport:
              this.#transport ??
              createProviderProposalTransport(providerConfig, { consent: true }, modelBudget),
          })
        : undefined;

    // One website-discovery map for this run, and only this run. Every observed
    // approved page feeds it, so later cases interpret against the capabilities
    // the run has actually seen. It is never shared between runs.
    const discovery = new Discovery();
    // A real site may show an address or an order as ordinary page text,
    // which masking a field does not remove, so diagnostics keep no picture
    // of it unless the person running the agent has said its content is safe.
    const evidenceTrust = process.env["SHIPCHECK_EVIDENCE_TRUST"] === "trusted" ? "trusted" : "unknown";
    const rules = createCaseRunner({
      adapter,
      evidenceTrust,
      rank,
      policy,
      requirements: request.requirements as Requirement[],
      origin: request.origin,
      discovery,
      ...(proposer === undefined ? {} : { proposer }),
    });

    const agent: CaseRunner = agentic
      ? createAgentRunner({
          inner: rules,
          adapter,
          model: createAgentModel(providerConfig, { consent: true, budget: modelBudget }),
          requirements: request.requirements as Requirement[],
          origin: request.origin,
          capture: (deadline) => captureVerdictEvidence({ adapter, policy, trust: evidenceTrust, deadline }),
        })
      : rules;

    // One decorator, shared with the hosted runner, so every signal the
    // coordinator sends travels on untouched.
    const runner: CaseRunner = freshPageRunner({ inner: agent, adapter, origin: request.origin });

    const coordinator = new Coordinator({
      runId: this.#runId,
      envelope: request.envelope as ApprovedRunEnvelope,
      cases: request.cases as TestCase[],
      runner,
      emit: (event) => {
        this.#buffer.push(event);
      },
      modelUsage: () => modelBudget.usage(),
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

/**
 * The run's model budget, from the environment where it is set, else the
 * justified defaults. A blank or unparseable value falls back rather than
 * failing a run, because a run must never be blocked by a misconfigured limit.
 */
function modelBudgetLimitsFromEnv(): ModelBudgetLimits {
  const read = (name: string, fallback: number): number => {
    const raw = process.env[name];
    if (raw === undefined || raw.trim() === "") return fallback;
    const value = Number.parseInt(raw, 10);
    return Number.isFinite(value) && value >= 0 ? value : fallback;
  };
  return {
    maxExternalCalls: read("SHIPCHECK_MODEL_MAX_CALLS", MODEL_BUDGET_DEFAULTS.maxExternalCalls),
    maxExternalTokens: read("SHIPCHECK_MODEL_MAX_TOKENS", MODEL_BUDGET_DEFAULTS.maxExternalTokens),
  };
}

function agentBudgetLimitsFromEnv(): ModelBudgetLimits {
  const read = (name: string, fallback: number): number => {
    const value = Number.parseInt(process.env[name] ?? "", 10);
    return Number.isFinite(value) && value >= 0 ? value : fallback;
  };
  return {
    maxExternalCalls: read("SHIPCHECK_AGENT_MAX_CALLS", AGENT_BUDGET_DEFAULTS.maxExternalCalls),
    maxExternalTokens: read("SHIPCHECK_AGENT_MAX_TOKENS", AGENT_BUDGET_DEFAULTS.maxExternalTokens),
  };
}
