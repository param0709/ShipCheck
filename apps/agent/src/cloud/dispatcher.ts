import type { Logger } from "../logging.js";

/**
 * Starting the one worker that will carry out a run.
 *
 * The only thing that travels to the worker is the run's own identifier. The
 * request, the document, the approved envelope, any provider key and the
 * caller's session stay where they are: the worker authenticates with its own
 * service account and reads what it is allowed to read. Nothing sensitive goes
 * through a command line or an environment override, both of which are visible
 * to anyone who can describe the execution.
 */
export interface DispatchOutcome {
  /** What the platform calls this attempt. An operation is not an execution. */
  readonly operationName: string | null;
  /** The execution, where the platform named one in its answer. */
  readonly executionName: string | null;
  /**
   * True when the call failed in a way that leaves it unknown whether a worker
   * was started — a timeout, a dropped connection, a 5xx. The orchestrator
   * must not assume either way.
   */
  readonly ambiguous: boolean;
  readonly error: string | null;
}

export interface JobDispatcher {
  /** Starts one execution of the production worker job for this run. */
  dispatch(runId: string): Promise<DispatchOutcome>;
  /** Asks the platform to stop an execution, where the name is known. */
  cancel(executionName: string): Promise<boolean>;
  /** What this dispatcher targets, for health reporting. */
  describe(): string;
}

/** A dispatcher that records calls. Tests drive orchestration through it. */
export class RecordingDispatcher implements JobDispatcher {
  readonly dispatched: string[] = [];
  readonly cancelled: string[] = [];
  #answer: (runId: string) => DispatchOutcome = (runId) => ({
    operationName: `operations/local-${runId}`,
    executionName: `executions/local-${runId}`,
    ambiguous: false,
    error: null,
  });

  answerWith(answer: (runId: string) => DispatchOutcome): void {
    this.#answer = answer;
  }

  async dispatch(runId: string): Promise<DispatchOutcome> {
    this.dispatched.push(runId);
    return this.#answer(runId);
  }

  async cancel(executionName: string): Promise<boolean> {
    this.cancelled.push(executionName);
    return true;
  }

  describe(): string {
    return "recording dispatcher (no platform call)";
  }
}

export interface CloudRunJobOptions {
  readonly project: string;
  readonly location: string;
  readonly job: string;
  readonly log: Logger;
  /** Overridden in tests; production uses Application Default Credentials. */
  readonly request?: (url: string, init: { method: string; body?: string }) => Promise<{
    readonly ok: boolean;
    readonly status: number;
    readonly json: () => Promise<unknown>;
    readonly text: () => Promise<string>;
  }>;
  readonly timeoutMs?: number;
}

/**
 * The production dispatcher: Cloud Run Jobs, started through the v2 API with
 * Application Default Credentials. The answer is a long-running operation, and
 * its name is not the execution's name — the execution appears in the
 * operation's metadata, and both are recorded separately so that a later
 * cancellation addresses the right thing.
 */
export class CloudRunJobDispatcher implements JobDispatcher {
  readonly #options: CloudRunJobOptions;
  #authorisedRequest: CloudRunJobOptions["request"] | null;

  constructor(options: CloudRunJobOptions) {
    this.#options = options;
    this.#authorisedRequest = options.request ?? null;
  }

  get #base(): string {
    const { project, location, job } = this.#options;
    return `https://${location}-run.googleapis.com/v2/projects/${project}/locations/${location}/jobs/${job}`;
  }

  async #call(url: string, init: { method: string; body?: string }): ReturnType<
    NonNullable<CloudRunJobOptions["request"]>
  > {
    if (this.#authorisedRequest === null) {
      // Imported here so a build that never dispatches does not load the SDK.
      const { GoogleAuth } = await import("google-auth-library");
      const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/cloud-platform"] });
      const client = await auth.getClient();
      this.#authorisedRequest = async (target, request) => {
        const answer = await client.request<unknown>({
          url: target,
          method: request.method as "POST",
          ...(request.body === undefined ? {} : { data: JSON.parse(request.body) }),
          timeout: this.#options.timeoutMs ?? 20_000,
          // The client throws on a non-2xx by default; we want the status.
          validateStatus: () => true,
        });
        return {
          ok: answer.status >= 200 && answer.status < 300,
          status: answer.status,
          json: async () => answer.data,
          text: async () => JSON.stringify(answer.data),
        };
      };
    }
    const send = this.#authorisedRequest;
    if (send === undefined || send === null) throw new Error("No authorised request is available.");
    return send(url, init);
  }

  async dispatch(runId: string): Promise<DispatchOutcome> {
    const body = JSON.stringify({
      overrides: {
        containerOverrides: [
          {
            // The run's identifier and nothing else. Everything the worker
            // needs, it reads for itself once it has proved who it is.
            env: [{ name: "SHIPCHECK_RUN_ID", value: runId }],
          },
        ],
        taskCount: 1,
      },
    });
    try {
      const answer = await this.#call(`${this.#base}:run`, { method: "POST", body });
      if (!answer.ok) {
        const detail = `Cloud Run answered ${String(answer.status)}.`;
        // 4xx is a definite refusal; 5xx leaves it unknown.
        return {
          operationName: null,
          executionName: null,
          ambiguous: answer.status >= 500,
          error: detail,
        };
      }
      const payload = (await answer.json()) as {
        name?: string;
        metadata?: { name?: string };
        response?: { name?: string };
      };
      return {
        operationName: payload.name ?? null,
        executionName: payload.response?.name ?? payload.metadata?.name ?? null,
        ambiguous: false,
        error: null,
      };
    } catch (error) {
      // A timeout or a dropped connection: a worker may well be starting.
      this.#options.log.warn("the dispatch call did not answer", {
        detail: error instanceof Error ? error.message : "unknown",
      });
      return {
        operationName: null,
        executionName: null,
        ambiguous: true,
        error: error instanceof Error ? error.message : "unknown",
      };
    }
  }

  async cancel(executionName: string): Promise<boolean> {
    // An execution name, not an operation name: cancelling an operation would
    // leave the worker running.
    const url = `https://${this.#options.location}-run.googleapis.com/v2/${executionName}:cancel`;
    try {
      const answer = await this.#call(url, { method: "POST", body: "{}" });
      return answer.ok;
    } catch {
      return false;
    }
  }

  describe(): string {
    const { project, location, job } = this.#options;
    return `cloud run job ${job} in ${location} (project ${project})`;
  }
}
