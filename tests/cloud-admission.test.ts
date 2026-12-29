import { describe, expect, it } from "vitest";

import {
  InMemoryEvidenceStore,
  InMemoryRunStore,
  Orchestrator,
  RecordingDispatcher,
  createLogger,
  IDEMPOTENCY_RETENTION_MS,
} from "@shipcheck/agent";

/**
 * Admission: who gets to run, how many at once, and what a repeated request
 * means. Every one of these is decided in a single atomic step, because two
 * service instances decide it at the same time in production.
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

function request(origin = "https://shop.example"): Record<string, unknown> {
  return {
    origin,
    envelope: { ...ENVELOPE, approvedOrigin: origin },
    cases: [CASE],
    requirements: [REQUIREMENT],
    allowModelPlanning: false,
  };
}

function build(limits: Record<string, number> = {}) {
  const runs = new InMemoryRunStore();
  const orchestrator = new Orchestrator({
    runs,
    evidence: new InMemoryEvidenceStore(),
    dispatcher: new RecordingDispatcher(),
    log: quiet,
    policy: { externalExecutionEnabled: true, authorisedOrigins: [] },
    resolve: async () => ["93.184.216.34"],
    ...(Object.keys(limits).length === 0 ? {} : { limits: limits as never }),
  });
  return { runs, orchestrator };
}

describe("simultaneous submissions", () => {
  it("admits one run and refuses the rest when they arrive together", async () => {
    const { runs, orchestrator } = build({ maxActiveRuns: 1, maxActiveRunsPerUser: 1 });
    // Four different people, pressing at the same moment.
    const outcomes = await Promise.all(
      ["a", "b", "c", "d"].map((owner) =>
        orchestrator.submit({ ownerId: `user-${owner}`, request: request() }),
      ),
    );
    const accepted = outcomes.filter((outcome) => outcome.kind === "accepted");
    const busy = outcomes.filter((outcome) => outcome.kind === "busy");
    expect(accepted).toHaveLength(1);
    expect(busy).toHaveLength(3);
    // And the store holds exactly one reservation, not four.
    expect((await runs.reservations()).length).toBe(1);
  });

  it("holds one person to their own limit while the platform has room", async () => {
    const { orchestrator } = build({ maxActiveRuns: 4, maxActiveRunsPerUser: 1 });
    const outcomes = await Promise.all([
      orchestrator.submit({ ownerId: "user-a", request: request(), attempt: "attempt-one" }),
      orchestrator.submit({ ownerId: "user-a", request: request(), attempt: "attempt-two" }),
      orchestrator.submit({ ownerId: "user-b", request: request(), attempt: "attempt-one" }),
    ]);
    expect(outcomes.filter((outcome) => outcome.kind === "accepted")).toHaveLength(2);
    const refused = outcomes.find((outcome) => outcome.kind === "busy");
    expect(refused?.kind === "busy" ? refused.detail : "").toContain("You already have a run going");
  });

  it("answers duplicate presses with the one run, never a second", async () => {
    const { runs, orchestrator } = build({ maxActiveRuns: 2 });
    // The same person, the same approval, the same execution id: one run.
    const outcomes = await Promise.all(
      [1, 2, 3, 4, 5].map(() =>
        orchestrator.submit({ ownerId: "user-a", request: request(), attempt: "one-execution" }),
      ),
    );
    const ids = new Set(
      outcomes.flatMap((outcome) => (outcome.kind === "accepted" ? [outcome.record.runId] : [])),
    );
    expect(outcomes.every((outcome) => outcome.kind === "accepted")).toBe(true);
    expect(ids.size).toBe(1);
    expect(outcomes.filter((outcome) => outcome.kind === "accepted" && outcome.duplicate)).toHaveLength(4);
    expect((await runs.reservations()).length).toBe(1);
  });
});

describe("a deliberate rerun", () => {
  it("is a new run, with the same site and the same plan", async () => {
    const { orchestrator } = build({ maxActiveRuns: 4, maxActiveRunsPerUser: 4 });
    const first = await orchestrator.submit({
      ownerId: "user-a",
      request: request(),
      attempt: "execution-one",
    });
    const second = await orchestrator.submit({
      ownerId: "user-a",
      request: request(),
      attempt: "execution-two",
    });
    expect(first.kind).toBe("accepted");
    expect(second.kind).toBe("accepted");
    if (first.kind !== "accepted" || second.kind !== "accepted") return;
    expect(second.duplicate).toBe(false);
    expect(second.record.runId).not.toBe(first.record.runId);
  });

  it("stops honouring an idempotency pointer once its retention has passed", async () => {
    // One clock the test moves, rather than a frozen global one.
    let clock = Date.parse("2026-12-29T09:00:00.000Z");
    const runs = new InMemoryRunStore(() => new Date(clock));
    const limits = { maxActiveRuns: 4, maxActiveRunsPerUser: 4 };
    const submission = {
      ownerId: "user-a",
      idempotencyKey: "same-key",
      request: request() as never,
      deadlineMs: 60_000,
    };

    const first = await runs.admit(submission, limits);
    expect(first.kind).toBe("created");
    if (first.kind !== "created") return;
    // The run finishes, so it holds no capacity.
    await runs.transition(first.record.runId, ["created"], "failed", {
      failureReason: "stopped",
      terminalAt: new Date(clock).toISOString(),
    });

    // A retry moments later is the same execution.
    clock += 2_000;
    expect((await runs.admit(submission, limits)).kind).toBe("duplicate");

    // A day later it is a new one, so the same test tomorrow gives fresh
    // results rather than yesterday's report.
    clock += IDEMPOTENCY_RETENTION_MS;
    const tomorrow = await runs.admit(submission, limits);
    expect(tomorrow.kind).toBe("created");
    if (tomorrow.kind !== "created") return;
    expect(tomorrow.record.runId).not.toBe(first.record.runId);
  });
});

describe("capacity", () => {
  it("is released the moment a run reaches a terminal state", async () => {
    const { runs, orchestrator } = build({ maxActiveRuns: 1, maxActiveRunsPerUser: 1 });
    const first = await orchestrator.submit({ ownerId: "user-a", request: request() });
    if (first.kind !== "accepted") throw new Error("not accepted");
    const blocked = await orchestrator.submit({ ownerId: "user-b", request: request() });
    expect(blocked.kind).toBe("busy");

    const held = await runs.get(first.record.runId);
    await runs.transition(first.record.runId, [held?.state ?? "created"], "cancelled", {
      terminalAt: new Date().toISOString(),
    });
    expect((await runs.reservations()).length).toBe(0);

    const admitted = await orchestrator.submit({ ownerId: "user-b", request: request() });
    expect(admitted.kind).toBe("accepted");
  });

  it("recovers a reservation whose run was abandoned past its deadline", async () => {
    const runs = new InMemoryRunStore();
    const limits = { maxActiveRuns: 1, maxActiveRunsPerUser: 1 };
    const admitted = await runs.admit(
      { ownerId: "user-a", idempotencyKey: "k1", request: request() as never, deadlineMs: -1 },
      limits,
    );
    expect(admitted.kind).toBe("created");
    // Its deadline is already in the past, so the hold is abandoned and the
    // next admission takes the place rather than waiting forever.
    const next = await runs.admit(
      { ownerId: "user-b", idempotencyKey: "k2", request: request() as never, deadlineMs: 60_000 },
      limits,
    );
    expect(next.kind).toBe("created");
    expect((await runs.reservations()).length).toBe(1);
  });
});
