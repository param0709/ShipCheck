import { describe, expect, it } from "vitest";

import {
  InMemoryEvidenceStore,
  InMemoryRunStore,
  Orchestrator,
  RecordingDispatcher,
  publicRun,
  canTransition,
  createLogger,
  isRestrictedAddress,
  isRestrictedHostname,
  checkDestination,
  checkDestinationShape,
  isTerminal,
  runCloudJob,
  type ExecutionRequest,
  type RunStore,
} from "@shipcheck/agent";

/**
 * Orchestration, without a cloud project: the in-memory store honours the same
 * rules as the Firestore one, so the behaviour that matters — one worker per
 * run, atomic state moves, fencing, idempotent submission, late results
 * refused — is exercised here rather than described.
 */

const quiet = createLogger("error", {}, () => undefined);

const ENVELOPE = {
  projectId: "p1",
  revision: 2,
  approvedOrigin: "https://shop.example",
  caseIds: ["TC01"],
  viewports: ["desktop"],
  allowedActions: ["observe", "add_to_cart"],
  maxInitialCases: 20,
  maxAdaptiveCases: 5,
  maxTotalCases: 25,
  caseTimeLimitMs: 60_000,
  runTimeLimitMs: 900_000,
};

const CASE = {
  id: "TC01",
  requirementIds: ["R1"],
  title: "Delivery is free over the stated threshold",
  type: "positive",
  category: "business_rules",
  viewport: "desktop",
  preconditions: [],
  allowedSteps: ["observe", "add_to_cart"],
  expectedOutcome: "Delivery is free.",
  selected: true,
  source: "approved",
};

const REQUIREMENT = {
  id: "R1",
  sourceSpans: [{ page: 1, sourceId: "s1", text: "Free delivery over US$25.00." }],
  text: "Free delivery on orders of US$25.00 or more",
  feature: "Delivery",
  category: "business_rules",
  precondition: "A cart with items",
  expected: "Delivery is free at or above US$25.00",
  constraints: ["Delivery otherwise costs US$4.95"],
  assumptions: [],
  support: "supported",
  supportReason: "The site has a cart.",
  mandatory: true,
  selected: true,
};

function runRequest(origin = "https://shop.example"): Record<string, unknown> {
  return {
    origin,
    envelope: { ...ENVELOPE, approvedOrigin: origin },
    cases: [CASE],
    requirements: [REQUIREMENT],
    allowModelPlanning: false,
  };
}

/**
 * These tests are about orchestration, so they run as a deployment that has
 * been authorised for its fixture. The gate itself — closed by default — is
 * proved in `cloud-safety.test.ts`.
 */
const OPEN: { externalExecutionEnabled: boolean; authorisedOrigins: readonly string[] } = {
  externalExecutionEnabled: true,
  authorisedOrigins: [],
};

/** Every public name resolves to one ordinary address, unless a test says otherwise. */
const publicDns = async (): Promise<readonly string[]> => ["93.184.216.34"];

function build(options: { readonly dispatcher?: RecordingDispatcher; readonly limits?: Record<string, number> } = {}) {
  const runs = new InMemoryRunStore();
  const evidence = new InMemoryEvidenceStore();
  const dispatcher = options.dispatcher ?? new RecordingDispatcher();
  const orchestrator = new Orchestrator({
    runs,
    evidence,
    dispatcher,
    log: quiet,
    policy: OPEN,
    resolve: publicDns,
    ...(options.limits === undefined ? {} : { limits: options.limits as never }),
  });
  return { runs, evidence, dispatcher, orchestrator };
}

describe("accepting a run", () => {
  it("persists it, dispatches one worker and never opens a browser here", async () => {
    const { orchestrator, dispatcher, runs } = build();
    const outcome = await orchestrator.submit({ ownerId: "user-a", request: runRequest() });
    expect(outcome.kind).toBe("accepted");
    if (outcome.kind !== "accepted") return;
    expect(outcome.record.state).toBe("dispatching");
    expect(dispatcher.dispatched).toEqual([outcome.record.runId]);
    const stored = await runs.get(outcome.record.runId);
    expect(stored?.ownerId).toBe("user-a");
    expect(stored?.dispatch.executionName).toContain(outcome.record.runId);
  });

  it("treats a repeated submission as the same run, not a second one", async () => {
    const { orchestrator, dispatcher } = build();
    const first = await orchestrator.submit({ ownerId: "user-a", request: runRequest() });
    const second = await orchestrator.submit({ ownerId: "user-a", request: runRequest() });
    expect(first.kind).toBe("accepted");
    expect(second.kind).toBe("accepted");
    if (first.kind !== "accepted" || second.kind !== "accepted") return;
    expect(second.duplicate).toBe(true);
    expect(second.record.runId).toBe(first.record.runId);
    expect(dispatcher.dispatched).toHaveLength(1);
  });

  it("refuses a second run while one is going, so the trial budget holds", async () => {
    const { orchestrator } = build();
    await orchestrator.submit({ ownerId: "user-a", request: runRequest() });
    const second = await orchestrator.submit({
      ownerId: "user-a",
      idempotencyKey: "another",
      request: runRequest("https://other.example"),
    });
    expect(second.kind).toBe("busy");
  });

  it("refuses an address that is not the approved origin", async () => {
    const { orchestrator } = build();
    const outcome = await orchestrator.submit({
      ownerId: "user-a",
      request: { ...runRequest(), origin: "https://elsewhere.example" },
    });
    expect(outcome.kind).toBe("invalid");
  });

  it("refuses a local, private or internal destination with an explanation", async () => {
    const { orchestrator } = build();
    for (const origin of ["http://localhost:3000", "http://192.168.1.10", "http://metadata.google.internal"]) {
      const outcome = await orchestrator.submit({
        ownerId: "user-a",
        idempotencyKey: origin,
        request: runRequest(origin),
      });
      expect(outcome.kind).toBe("refused_destination");
      if (outcome.kind !== "refused_destination") continue;
      expect(outcome.refusal.detail).toContain("local ShipCheck app");
    }
  });

  it("refuses a public name that resolves to a private address", async () => {
    const runs = new InMemoryRunStore();
    const orchestrator = new Orchestrator({
      runs,
      evidence: new InMemoryEvidenceStore(),
      dispatcher: new RecordingDispatcher(),
      log: quiet,
      policy: OPEN,
      // The classic rebinding answer: a public name, a private address.
      resolve: async () => ["169.254.169.254"],
    });
    const outcome = await orchestrator.submit({ ownerId: "user-a", request: runRequest() });
    expect(outcome.kind).toBe("refused_destination");
  });
});

describe("a request too large for a record", () => {
  it("goes to the private bucket under the run's own prefix, and the worker can read it", async () => {
    const { orchestrator, runs, evidence } = build();
    const many = Array.from({ length: 600 }, (_, index) => ({
      ...CASE,
      id: `TC${String(index).padStart(3, "0")}`,
      title: `${CASE.title} — ${"a long enough title to make this request exceed the inline limit".repeat(12)} ${String(index)}`,
    }));
    const request = { ...runRequest(), cases: many, envelope: { ...ENVELOPE, caseIds: many.map((entry) => entry.id) } };
    const accepted = await orchestrator.submit({ ownerId: "user-a", request });
    expect(accepted.kind).toBe("accepted");
    if (accepted.kind !== "accepted") return;
    const record = await runs.get(accepted.record.runId);
    expect(record?.request).toBeNull();
    expect(record?.requestRef).toContain(`runs/${accepted.record.runId}/request/request.json`);
    const stored = await evidence.get(record?.requestRef ?? "");
    expect(stored).not.toBeNull();
    expect(JSON.parse(stored?.body.toString("utf8") ?? "{}").cases).toHaveLength(600);
  });
});

describe("one worker, and only one", () => {
  it("lets the first worker claim a run and refuses the second", async () => {
    const { orchestrator, runs } = build();
    const accepted = await orchestrator.submit({ ownerId: "user-a", request: runRequest() });
    if (accepted.kind !== "accepted") throw new Error("not accepted");
    const runId = accepted.record.runId;

    const first = await runs.claim(runId, "worker-1");
    expect(first?.record.state).toBe("running");
    const second = await runs.claim(runId, "worker-2");
    expect(second).toBeNull();
  });

  it("refuses the writes of a worker whose claim has been superseded", async () => {
    const runs = new InMemoryRunStore();
    const { record } = await runs.submit({
      ownerId: "user-a",
      idempotencyKey: "k",
      request: runRequest() as unknown as ExecutionRequest,
      deadlineMs: 60_000,
    });
    await runs.transition(record.runId, ["created"], "queued");
    await runs.transition(record.runId, ["queued"], "dispatching");
    const first = await runs.claim(record.runId, "worker-1");
    expect(first).not.toBeNull();
    // The same worker reconnecting raises the token; the old one is stale.
    const again = await runs.claim(record.runId, "worker-1");
    expect(again?.fencingToken).toBe((first?.fencingToken ?? 0) + 1);
    const stale = await runs.appendEvents(
      record.runId,
      [{ sequence: 0, at: "now", kind: "run_started", detail: "x" } as never],
      first?.fencingToken ?? 0,
    );
    expect(stale).toBe(-1);
  });
});

describe("cancellation", () => {
  it("ends a queued run immediately", async () => {
    const dispatcher = new RecordingDispatcher();
    dispatcher.answerWith(() => ({
      operationName: null,
      executionName: null,
      ambiguous: false,
      error: "Cloud Run answered 429.",
    }));
    const { orchestrator, runs } = build({ dispatcher });
    const accepted = await orchestrator.submit({ ownerId: "user-a", request: runRequest() });
    if (accepted.kind !== "accepted") throw new Error("not accepted");
    const record = await runs.get(accepted.record.runId);
    expect(record?.state).toBe("queued");
    const cancelled = await orchestrator.cancel(accepted.record.runId, "user-a");
    expect(cancelled?.state).toBe("cancelled");
  });

  it("asks a running worker to stop, and tells the platform too", async () => {
    const { orchestrator, runs, dispatcher } = build();
    const accepted = await orchestrator.submit({ ownerId: "user-a", request: runRequest() });
    if (accepted.kind !== "accepted") throw new Error("not accepted");
    await runs.claim(accepted.record.runId, "worker-1");
    const asked = await orchestrator.cancel(accepted.record.runId, "user-a");
    expect(asked?.state).toBe("cancellation_requested");
    expect(dispatcher.cancelled).toHaveLength(1);
  });

  it("refuses to act on a run belonging to somebody else", async () => {
    const { orchestrator } = build();
    const accepted = await orchestrator.submit({ ownerId: "user-a", request: runRequest() });
    if (accepted.kind !== "accepted") throw new Error("not accepted");
    expect(await orchestrator.cancel(accepted.record.runId, "user-b")).toBeNull();
    expect(await orchestrator.owned(accepted.record.runId, "user-b")).toBeNull();
    expect(await orchestrator.events(accepted.record.runId, "user-b", -1)).toBeNull();
  });
});

describe("results arriving late or twice", () => {
  it("only advertises a report when a snapshot or storage reference exists", async () => {
    const { orchestrator } = build();
    const accepted = await orchestrator.submit({ ownerId: "user-a", request: runRequest() });
    if (accepted.kind !== "accepted") throw new Error("not accepted");
    const result = {
      status: "failed" as const,
      counts: { passed: 0, failed: 0, unchecked: 1 },
      runState: "failed",
      rankerMode: "limited" as const,
      snapshot: null,
      snapshotRef: null,
      evidenceIncluded: false,
      durationMs: 10,
    };
    const failed = { ...accepted.record, state: "failed" as const, result };
    expect(publicRun(accepted.record)["hasReport"]).toBe(false);
    expect(publicRun(failed)["hasReport"]).toBe(false);
    const stored = publicRun({ ...failed, result: { ...result, snapshotRef: "private/report.json" } });
    expect(stored["hasReport"]).toBe(true);
    expect(JSON.stringify(stored)).not.toContain("private/report.json");
  });

  it("never reopens a run that has already ended", async () => {
    const { orchestrator, runs } = build();
    const accepted = await orchestrator.submit({ ownerId: "user-a", request: runRequest() });
    if (accepted.kind !== "accepted") throw new Error("not accepted");
    const claim = await runs.claim(accepted.record.runId, "worker-1");
    const fencing = claim?.fencingToken ?? 0;
    const result = {
      status: "completed" as const,
      counts: { passed: 1, failed: 0, unchecked: 0 },
      runState: "finished",
      rankerMode: "semantic" as const,
      snapshot: null,
      snapshotRef: null,
      evidenceIncluded: false,
      durationMs: 10,
    };
    expect(await runs.publishResult(accepted.record.runId, result, fencing)).not.toBeNull();
    // A retried worker, or a duplicate delivery, changes nothing.
    expect(await runs.publishResult(accepted.record.runId, result, fencing)).toBeNull();
    const stored = await runs.get(accepted.record.runId);
    expect(stored?.state).toBe("completed");
    expect(isTerminal(stored?.state ?? "created")).toBe(true);
  });

  it("ends a run as cancelled when the result lands after a cancellation", async () => {
    const { orchestrator, runs } = build();
    const accepted = await orchestrator.submit({ ownerId: "user-a", request: runRequest() });
    if (accepted.kind !== "accepted") throw new Error("not accepted");
    const claim = await runs.claim(accepted.record.runId, "worker-1");
    await orchestrator.cancel(accepted.record.runId, "user-a");
    const published = await runs.publishResult(
      accepted.record.runId,
      {
        status: "completed",
        counts: { passed: 0, failed: 0, unchecked: 1 },
        runState: "finished",
        rankerMode: "semantic",
        snapshot: null,
        snapshotRef: null,
        evidenceIncluded: false,
        durationMs: 5,
      },
      claim?.fencingToken ?? 0,
    );
    expect(published?.state).toBe("cancelled");
  });
});

describe("recovery", () => {
  it("requeues a dispatch nobody ever claimed, then gives up honestly", async () => {
    const dispatcher = new RecordingDispatcher();
    dispatcher.answerWith(() => ({
      operationName: "operations/x",
      executionName: null,
      ambiguous: true,
      error: "the call timed out",
    }));
    const { orchestrator, runs } = build({ dispatcher, limits: { dispatchGraceMs: 0, maxDispatchAttempts: 2 } });
    const accepted = await orchestrator.submit({ ownerId: "user-a", request: runRequest() });
    if (accepted.kind !== "accepted") throw new Error("not accepted");

    const first = await orchestrator.reconcile(new Date(Date.now() + 1_000));
    expect(first.requeued).toBe(1);
    expect(dispatcher.dispatched).toHaveLength(2);

    await orchestrator.reconcile(new Date(Date.now() + 2_000));
    const stored = await runs.get(accepted.record.runId);
    expect(stored?.state).toBe("failed");
    expect(stored?.failureReason).toContain("No worker ever started");
  });

  it("times out a run that passed its deadline", async () => {
    const { orchestrator, runs } = build({ limits: { runDeadlineMs: 1 } });
    const accepted = await orchestrator.submit({ ownerId: "user-a", request: runRequest() });
    if (accepted.kind !== "accepted") throw new Error("not accepted");
    const outcome = await orchestrator.reconcile(new Date(Date.now() + 60_000));
    expect(outcome.timedOut).toBe(1);
    expect((await runs.get(accepted.record.runId))?.state).toBe("timed_out");
  });

  it("survives a backend restart, because nothing about a run is in this process", async () => {
    const runs: RunStore = new InMemoryRunStore();
    const evidence = new InMemoryEvidenceStore();
    const first = new Orchestrator({ runs, evidence, dispatcher: new RecordingDispatcher(), log: quiet, policy: OPEN, resolve: publicDns });
    const accepted = await first.submit({ ownerId: "user-a", request: runRequest() });
    if (accepted.kind !== "accepted") throw new Error("not accepted");

    // A new process, with the same durable store behind it.
    const second = new Orchestrator({ runs, evidence, dispatcher: new RecordingDispatcher(), log: quiet, policy: OPEN, resolve: publicDns });
    const seen = await second.owned(accepted.record.runId, "user-a");
    expect(seen?.runId).toBe(accepted.record.runId);
    const claim = await runs.claim(accepted.record.runId, "worker-1");
    await runs.saveProgress(
      accepted.record.runId,
      { processed: 1, scheduled: 2, passed: 1, failed: 0, unchecked: 0, state: "running", currentCaseId: "TC01", currentAction: "Reading", activeMs: 10 },
      claim?.fencingToken ?? 0,
    );
    const window = await second.events(accepted.record.runId, "user-a", -1);
    expect(window?.record.progress?.passed).toBe(1);
  });
});

describe("the worker's own view", () => {
  it("does nothing when the run has already ended", async () => {
    const runs = new InMemoryRunStore();
    const evidence = new InMemoryEvidenceStore();
    const { record } = await runs.submit({
      ownerId: "user-a",
      idempotencyKey: "k",
      request: runRequest() as unknown as ExecutionRequest,
      deadlineMs: 60_000,
    });
    await runs.transition(record.runId, ["created"], "cancelled");
    const outcome = await runCloudJob(record.runId, { runs, evidence, log: quiet, pollMs: 1 });
    expect(outcome.code).toBe(0);
    expect(outcome.state).toBe("cancelled");
  });

  it("does nothing when another worker already holds the run", async () => {
    const runs = new InMemoryRunStore();
    const evidence = new InMemoryEvidenceStore();
    const { record } = await runs.submit({
      ownerId: "user-a",
      idempotencyKey: "k",
      request: runRequest() as unknown as ExecutionRequest,
      deadlineMs: 60_000,
    });
    await runs.transition(record.runId, ["created"], "queued");
    await runs.claim(record.runId, "worker-1");
    const outcome = await runCloudJob(record.runId, {
      runs,
      evidence,
      log: quiet,
      pollMs: 1,
      workerId: "worker-2",
    });
    expect(outcome.code).toBe(0);
  });

  it("refuses a run it cannot find", async () => {
    const outcome = await runCloudJob("run_missing", {
      runs: new InMemoryRunStore(),
      evidence: new InMemoryEvidenceStore(),
      log: quiet,
      pollMs: 1,
    });
    expect(outcome.code).toBe(64);
  });
});

describe("the lifecycle itself", () => {
  it("allows only the moves a run may really make", () => {
    expect(canTransition("queued", "dispatching")).toBe(true);
    expect(canTransition("dispatching", "queued")).toBe(true);
    expect(canTransition("completed", "running")).toBe(false);
    expect(canTransition("cancelled", "completed")).toBe(false);
    expect(canTransition("running", "queued")).toBe(false);
  });
});

describe("the destination policy", () => {
  it("knows which addresses a public website can never be at", () => {
    for (const address of [
      "127.0.0.1",
      "10.0.0.5",
      "172.16.4.1",
      "192.168.0.1",
      "169.254.169.254",
      "::1",
      "fe80::1",
      "fd00::1",
      "::ffff:127.0.0.1",
      "100.64.0.1",
    ]) {
      expect(isRestrictedAddress(address), address).toBe(true);
    }
    expect(isRestrictedAddress("93.184.216.34")).toBe(false);
    expect(isRestrictedAddress("2606:2800:220:1::1")).toBe(false);
  });

  it("knows which names are internal", () => {
    for (const name of ["localhost", "metadata.google.internal", "api.svc", "shop", "thing.local"]) {
      expect(isRestrictedHostname(name), name).toBe(true);
    }
    expect(isRestrictedHostname("shop.example")).toBe(false);
  });

  it("refuses a credential in the address and a scheme that is not the web", () => {
    expect(checkDestinationShape("https://user:secret@shop.example")?.reason).toBe("credentials_in_url");
    expect(checkDestinationShape("file:///etc/passwd")?.reason).toBe("scheme");
    expect(checkDestinationShape("https://shop.example/catalogue")).toBeNull();
  });

  it("refuses a name that cannot be resolved rather than trying it", async () => {
    const refusal = await checkDestination("https://shop.example", async () => {
      throw new Error("nxdomain");
    });
    expect(refusal?.reason).toBe("unresolvable");
  });
});
