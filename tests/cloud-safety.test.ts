import { describe, expect, it } from "vitest";
import { createProviderTextChain } from "@shipcheck/intelligence";

import {
  EVIDENCE_LIMIT_BYTES,
  EvidenceTooLarge,
  InMemoryEvidenceStore,
  InMemoryRunStore,
  Orchestrator,
  UnconfiguredDispatcher,
  browserArguments,
  createLogger,
  objectPath,
  runCloudJob,
  splitBrowserArgs,
  type EvidenceStore,
} from "@shipcheck/agent";

/**
 * The safeguards that must not quietly lapse: the browser's sandbox, the
 * arguments a deployment may pass it, what happens with no cloud configuration
 * at all, how storage failures are reported, and the provider boundary.
 */

const quiet = createLogger("error", {}, () => undefined);

const REQUEST = {
  origin: "https://shop.example",
  envelope: {
    projectId: "p",
    revision: 1,
    approvedOrigin: "https://shop.example",
    caseIds: ["TC01"],
    viewports: ["desktop"],
    allowedActions: ["observe"],
    maxInitialCases: 20,
    maxAdaptiveCases: 5,
    maxTotalCases: 25,
    caseTimeLimitMs: 60_000,
    runTimeLimitMs: 900_000,
  },
  cases: [
    {
      id: "TC01",
      requirementIds: ["R1"],
      title: "A rule holds",
      type: "positive",
      category: "business_rules",
      viewport: "desktop",
      preconditions: [],
      allowedSteps: ["observe"],
      expectedOutcome: "It holds.",
      selected: true,
      source: "approved",
    },
  ],
  requirements: [
    {
      id: "R1",
      sourceSpans: [{ page: 1, sourceId: "s", text: "Free delivery over US$25.00." }],
      text: "Free delivery on orders of US$25.00 or more",
      feature: "Delivery",
      category: "business_rules",
      precondition: "",
      expected: "Delivery is free at or above US$25.00",
      constraints: [],
      assumptions: [],
      support: "supported",
      supportReason: "",
      mandatory: true,
      selected: true,
    },
  ],
  allowModelPlanning: false,
};

describe("the browser's sandbox", () => {
  it("is on by default, and nothing silently turns it off", () => {
    const chosen = browserArguments("", false);
    expect(chosen.sandbox).toBe(true);
    expect(chosen.refusal).toBeNull();
  });

  it("refuses --no-sandbox unless the deployment says so in as many words", () => {
    const refused = browserArguments("--no-sandbox", false);
    expect(refused.refusal).toContain("SHIPCHECK_ALLOW_UNSANDBOXED");
    expect(refused.sandbox).toBe(true);

    const acknowledged = browserArguments("--no-sandbox", true);
    expect(acknowledged.refusal).toBeNull();
    expect(acknowledged.sandbox).toBe(false);
  });

  it("refuses arguments that would undo the browser's own protections", () => {
    for (const argument of [
      "--disable-web-security",
      "--ignore-certificate-errors",
      "--remote-debugging-port=9222",
      "--user-data-dir=/tmp/profile",
      "--allow-running-insecure-content",
    ]) {
      const chosen = browserArguments(argument, true);
      expect(chosen.refusal, argument).not.toBeNull();
    }
  });

  it("keeps an argument whose value contains a space in one piece", () => {
    expect(splitBrowserArgs('--a --b="x y z" --c')).toEqual(["--a", "--b=x y z", "--c"]);
  });
});

describe("a deployment with no cloud configuration", () => {
  it("refuses to start a run and says what is missing", async () => {
    const runs = new InMemoryRunStore();
    const orchestrator = new Orchestrator({
      runs,
      evidence: new InMemoryEvidenceStore(),
      dispatcher: new UnconfiguredDispatcher(),
      log: quiet,
      policy: { externalExecutionEnabled: true, authorisedOrigins: [] },
      resolve: async () => ["93.184.216.34"],
      limits: { maxDispatchAttempts: 1 },
    });
    const accepted = await orchestrator.submit({ ownerId: "user-a", request: REQUEST });
    expect(accepted.kind).toBe("accepted");
    if (accepted.kind !== "accepted") return;
    const record = await runs.get(accepted.record.runId);
    expect(record?.state).toBe("failed");
    expect(record?.failureReason).toContain("no worker job configured");
    expect(record?.dispatch.lastError).toContain("Set the project, the region and the job name.");
  });
});

describe("storage", () => {
  it("refuses an object above the limit rather than truncating it", async () => {
    const store = new InMemoryEvidenceStore();
    await expect(
      store.put({
        runId: "run_1",
        kind: "evidence",
        name: "huge.png",
        body: Buffer.alloc(EVIDENCE_LIMIT_BYTES + 1),
        contentType: "image/png",
      }),
    ).rejects.toBeInstanceOf(EvidenceTooLarge);
  });

  it("never lets a client's text choose a path", () => {
    expect(objectPath("run_1", "evidence", "../../etc/passwd")).toBe("runs/run_1/evidence/.._.._etc_passwd");
    expect(objectPath("run_1", "evidence", "a/b.png")).toBe("runs/run_1/evidence/a_b.png");
  });

  it("reports a failed run honestly when the request cannot be read back", async () => {
    const runs = new InMemoryRunStore();
    const broken: EvidenceStore = {
      put: async () => {
        throw new Error("the bucket refused the write");
      },
      refFor: (runId, kind, name) => `memory:${objectPath(runId, kind, name)}`,
      get: async () => null,
      deleteRun: async () => 0,
    };
    const { record } = await runs.submit({
      ownerId: "user-a",
      idempotencyKey: "k",
      request: REQUEST as never,
      requestRef: "memory:runs/x/request/request.json",
      deadlineMs: 60_000,
    });
    await runs.transition(record.runId, ["created"], "queued");
    const outcome = await runCloudJob(record.runId, { runs, evidence: broken, log: quiet, pollMs: 10 });
    expect(outcome.code).toBe(64);
    const stored = await runs.get(record.runId);
    expect(stored?.state).toBe("failed");
  });
});

describe("the provider boundary", () => {
  it("sends nothing without consent", async () => {
    const chain = createProviderTextChain(
      { geminiKey: "not-a-real-key", fetchImpl: async () => new Response("{}", { status: 200 }) },
      { allowed: false },
    );
    const reply = await chain.ask({ instruction: "i", prompt: "p" });
    expect(reply.kind).toBe("unavailable");
    if (reply.kind !== "unavailable") return;
    expect(reply.reason).toContain("approved");
  });

  it("says a provider is unavailable rather than inventing an answer", async () => {
    const chain = createProviderTextChain(
      {
        geminiKey: "k",
        groqKey: "k",
        fetchImpl: async () => new Response("upstream is down", { status: 503 }),
      },
      { allowed: true },
    );
    const reply = await chain.ask({ instruction: "i", prompt: "p" });
    expect(reply.kind).toBe("unavailable");
    if (reply.kind !== "unavailable") return;
    // The raw body never travels back to a browser.
    expect(reply.reason).not.toContain("upstream is down");
  });

  it("answers plainly when no provider is configured at all", async () => {
    const chain = createProviderTextChain({}, { allowed: true });
    const reply = await chain.ask({ instruction: "i", prompt: "p" });
    expect(reply.kind).toBe("unavailable");
  });
});

describe("cancelling a run that is already executing", () => {
  it("winds the engine down and ends the run as cancelled", async () => {
    const runs = new InMemoryRunStore();
    const evidence = new InMemoryEvidenceStore();
    const { record } = await runs.submit({
      ownerId: "user-a",
      idempotencyKey: "k",
      request: REQUEST as never,
      deadlineMs: 60_000,
    });
    await runs.transition(record.runId, ["created"], "queued");

    // An engine that keeps going until it is stopped: the point of the test is
    // the worker's own cancellation path, not the browser's.
    let stopped = false;
    let sequence = 0;
    const service = {
      async start() {
        return { runId: "r1" };
      },
      since() {
        sequence += 1;
        return {
          events: [
            {
              sequence,
              at: new Date().toISOString(),
              kind: "case_started",
              detail: `step ${String(sequence)}`,
            },
          ],
          nextSequence: sequence + 1,
          progress: {
            processed: 0,
            scheduled: 1,
            passed: 0,
            failed: 0,
            unchecked: 0,
            state: "running",
            currentCaseId: "TC01",
            currentAction: "Reading the page",
            activeMs: sequence * 50,
          },
          snapshot: null,
          error: stopped ? "the run was stopped" : null,
        };
      },
      async stop() {
        stopped = true;
      },
    } as unknown as Parameters<typeof runCloudJob>[1]["service"];

    const finished = runCloudJob(record.runId, {
      runs,
      evidence,
      log: quiet,
      pollMs: 25,
      workerId: "worker-1",
      // Authorised for this fixture, so the worker's own re-check of the gate
      // passes and the test is about cancellation.
      policy: { externalExecutionEnabled: true, authorisedOrigins: [] },
      ...(service === undefined ? {} : { service }),
    });

    // Once the worker holds the run, the person asks for it to stop.
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const held = await runs.get(record.runId);
      if (held?.claim !== null) break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const held = await runs.get(record.runId);
    expect(held?.state).toBe("running");
    await runs.transition(record.runId, ["running"], "cancellation_requested", {
      cancelRequestedAt: new Date().toISOString(),
    });

    const outcome = await finished;
    expect(outcome.code).toBe(75);
    const ended = await runs.get(record.runId);
    expect(ended?.state).toBe("cancelled");
    expect(ended?.terminalAt).not.toBeNull();
    // The progress and events published before the stop are still there.
    expect(ended?.lastSequence).toBeGreaterThan(0);
    expect((await runs.readEvents(record.runId, -1, 100)).length).toBeGreaterThan(0);
  }, 20_000);
});
