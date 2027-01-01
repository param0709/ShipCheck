import type { RunWindow } from "../apps/agent/src/run-service.js";
import { describe, expect, it } from "vitest";
import type { ApprovedRunEnvelope, Requirement, RunSnapshot, TestCase } from "@shipcheck/core";
import { EXIT, RunService, runJob, workerJobSchema, createLogger, type JobSource, type ResultSink } from "@shipcheck/agent";

/**
 * The one-shot worker, exercised without a browser. What matters here is the
 * contract an orchestrator sees: which exit code means what, that a website's
 * defects are a successful job, that a malformed request is refused rather
 * than guessed at, that one job never carries state into the next, and that
 * the engine is always released before the worker leaves.
 */

const CASE: TestCase = {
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

const REQUIREMENT: Requirement = {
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

const ENVELOPE: ApprovedRunEnvelope = {
  projectId: "p1",
  revision: 3,
  approvedOrigin: "http://shop.test",
  caseIds: ["TC01"],
  viewports: ["desktop"],
  allowedActions: ["observe", "add_to_cart"],
  maxInitialCases: 20,
  maxAdaptiveCases: 5,
  maxTotalCases: 25,
  caseTimeLimitMs: 60_000,
  runTimeLimitMs: 900_000,
};

function job(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    version: 1,
    jobId: "job-1",
    origin: "http://shop.test",
    envelope: ENVELOPE,
    cases: [CASE],
    requirements: [REQUIREMENT],
    allowModelPlanning: false,
    ...overrides,
  };
}

function sourceOf(value: unknown): JobSource {
  return { read: async () => value };
}

function collectingSink(): ResultSink & { readonly written: unknown[] } {
  const written: unknown[] = [];
  return {
    written,
    write: async (result) => {
      written.push(result);
    },
  };
}

const quiet = createLogger("error", {}, () => undefined);

function snapshotWith(outcomes: readonly Record<string, unknown>[]): RunSnapshot {
  return {
    runId: "run-1",
    projectId: "p1",
    revision: 3,
    startedAt: "2026-12-28T00:00:00.000Z",
    finishedAt: "2026-12-28T00:00:10.000Z",
    state: "finished",
    outcomes,
    events: [],
  } as unknown as RunSnapshot;
}

/**
 * A stand-in for the engine. Subclassing the real service keeps the worker's
 * own code path intact: it starts a run, polls the same window shape and
 * stops the same service, so only Chromium and the model are left out.
 */
class StubService extends RunService {
  stops = 0;
  starts: unknown[] = [];
  constructor(
    private readonly window: { snapshot: RunSnapshot | null; error: string | null },
    private readonly onStart?: () => void,
  ) {
    super();
  }
  override async start(request: unknown): Promise<{ runId: string }> {
    this.starts.push(request);
    this.onStart?.();
    return { runId: "run-1" };
  }
  override since(...args: [number]): RunWindow {
    void args;
    return {
      runId: "run-1",
      events: [],
      gap: false,
      nextSequence: 1,
      progress: {
        processed: 1,
        scheduled: 1,
        passed: 0,
        failed: 1,
        unchecked: 0,
        state: "finished",
        currentCaseId: null,
        currentAction: "Done",
        activeMs: 10,
      },
      snapshot: this.window.snapshot,
      rankerMode: "semantic",
      rankerReason: "The model loaded.",
      error: this.window.error,
    } as never;
  }
  override async stop(): Promise<void> {
    this.stops += 1;
  }
}

describe("the job contract", () => {
  it("accepts a well-formed request and defaults AI planning to denied", () => {
    const parsed = workerJobSchema.parse(job({ allowModelPlanning: undefined }));
    expect(parsed.allowModelPlanning).toBe(false);
  });

  it("refuses a version this build does not understand", () => {
    expect(workerJobSchema.safeParse(job({ version: 2 })).success).toBe(false);
  });

  it("refuses a request with no cases, no requirements or no origin", () => {
    expect(workerJobSchema.safeParse(job({ cases: [] })).success).toBe(false);
    expect(workerJobSchema.safeParse(job({ requirements: [] })).success).toBe(false);
    expect(workerJobSchema.safeParse(job({ origin: "not-a-url" })).success).toBe(false);
  });
});

describe("worker live events", () => {
  it("publishes the first window and does not skip the next sequence", async () => {
    const cursors: number[] = [];
    const seen: number[] = [];
    const base = new StubService({ snapshot: snapshotWith([]), error: null });
    const original = base.since.bind(base);
    // EventBuffer returns the next unused sequence; since() is exclusive.
    base.since = ((cursor: number): RunWindow => {
      cursors.push(cursor);
      const next = cursors.length;
      const window = original(cursor);
      return {
        ...window,
        events: [{ sequence: next - 1, kind: "action", at: "2027-01-01T00:00:00Z", caseId: "TC01", action: "Read", status: "running" } as RunWindow["events"][number]],
        nextSequence: next,
        snapshot: next === 3 ? window.snapshot : null,
      };
    }) as typeof base.since;
    const outcome = await runJob({
      source: sourceOf(job()), sink: collectingSink(), log: quiet, service: base, pollMs: 1,
      onPoll: async (window) => { seen.push(...window.events.map((event) => event.sequence)); return "continue"; },
    });
    expect(outcome.code).toBe(EXIT.completed);
    expect(cursors).toEqual([-1, 0, 1]);
    expect(seen).toEqual([0, 1, 2]);
  });
});

describe("the worker's exit codes", () => {
  it("exits 0 for a job that found defects, because findings are not failures", async () => {
    const sink = collectingSink();
    const service = new StubService({
      snapshot: snapshotWith([
        { caseId: "TC01", status: "failed", explanation: "The site charged for delivery." },
      ]),
      error: null,
    });
    const outcome = await runJob({ source: sourceOf(job()), sink, log: quiet, service, pollMs: 1 });
    expect(outcome.code).toBe(EXIT.completed);
    expect(outcome.result["status"]).toBe("completed");
    expect(outcome.result["counts"]).toEqual({ passed: 0, failed: 1, unchecked: 0 });
    expect(sink.written).toHaveLength(1);
    // The engine is released whatever the findings were.
    expect(service.stops).toBe(1);
  });

  it("exits 64 for a request it cannot read, and says so in the result", async () => {
    const sink = collectingSink();
    const outcome = await runJob({
      source: sourceOf(job({ version: 7 })),
      sink,
      log: quiet,
      pollMs: 1,
    });
    expect(outcome.code).toBe(EXIT.invalidInput);
    expect(outcome.result["status"]).toBe("rejected");
    expect(sink.written).toHaveLength(1);
  });

  it("exits 70 when the engine itself failed", async () => {
    const sink = collectingSink();
    const service = new StubService({ snapshot: null, error: "Chromium did not start." });
    const outcome = await runJob({ source: sourceOf(job()), sink, log: quiet, service, pollMs: 1 });
    expect(outcome.code).toBe(EXIT.infrastructure);
    expect(outcome.result["status"]).toBe("failed");
    expect(service.stops).toBe(1);
  });

  it("exits 75 when it is told to stop before the job finishes", async () => {
    const sink = collectingSink();
    const never = { snapshot: null as RunSnapshot | null, error: null as string | null };
    const service = new StubService(never, () => {
      // The orchestrator's signal arrives while the run is going.
      setTimeout(() => process.emit("SIGTERM"), 5);
    });
    const outcome = await runJob({ source: sourceOf(job()), sink, log: quiet, service, pollMs: 1 });
    expect(outcome.code).toBe(EXIT.cancelled);
    expect(outcome.result["status"]).toBe("cancelled");
    expect(service.stops).toBeGreaterThanOrEqual(1);
  });
});

describe("what travels with a result", () => {
  it("withholds a picture unless this job was allowed to carry evidence", async () => {
    const outcomes = [
      {
        caseId: "TC01",
        status: "unchecked",
        explanation: "The control was not found.",
        diagnostics: { code: "TARGET_NOT_FOUND", evidenceRef: "data:image/png;base64,AAAA" },
      },
    ];
    const withheld = await runJob({
      source: sourceOf(job()),
      sink: collectingSink(),
      log: quiet,
      service: new StubService({ snapshot: snapshotWith(outcomes), error: null }),
      pollMs: 1,
    });
    expect(JSON.stringify(withheld.result)).not.toContain("data:image/png");
    expect(withheld.result["evidenceIncluded"]).toBe(false);

    const kept = await runJob({
      source: sourceOf(job()),
      sink: collectingSink(),
      log: quiet,
      service: new StubService({ snapshot: snapshotWith(outcomes), error: null }),
      pollMs: 1,
      includeEvidence: true,
    });
    expect(JSON.stringify(kept.result)).toContain("data:image/png");
    expect(kept.result["evidenceIncluded"]).toBe(true);
  });

  it("carries the person's AI-planning decision into the run, never an assumption", async () => {
    const service = new StubService({ snapshot: snapshotWith([]), error: null });
    await runJob({
      source: sourceOf(job({ allowModelPlanning: undefined })),
      sink: collectingSink(),
      log: quiet,
      service,
      pollMs: 1,
    });
    expect((service.starts[0] as { allowModelPlanning: boolean }).allowModelPlanning).toBe(false);
  });
});

describe("one job at a time", () => {
  it("shares nothing between two sequential jobs", async () => {
    const first = new StubService({
      snapshot: snapshotWith([{ caseId: "TC01", status: "failed", explanation: "one" }]),
      error: null,
    });
    const second = new StubService({
      snapshot: snapshotWith([{ caseId: "TC01", status: "passed", explanation: "two" }]),
      error: null,
    });
    const sinkA = collectingSink();
    const sinkB = collectingSink();
    const a = await runJob({ source: sourceOf(job({ jobId: "job-a" })), sink: sinkA, log: quiet, service: first, pollMs: 1 });
    const b = await runJob({ source: sourceOf(job({ jobId: "job-b" })), sink: sinkB, log: quiet, service: second, pollMs: 1 });
    expect(a.result["jobId"]).toBe("job-a");
    expect(b.result["jobId"]).toBe("job-b");
    expect(a.result["counts"]).toEqual({ passed: 0, failed: 1, unchecked: 0 });
    expect(b.result["counts"]).toEqual({ passed: 1, failed: 0, unchecked: 0 });
    // Each job released its own engine.
    expect(first.stops).toBe(1);
    expect(second.stops).toBe(1);
  });
});

describe("the local job and result adapters", () => {
  it("reads a job from a file and writes the result beside it", async () => {
    const { mkdtemp, writeFile, readFile } = await import("node:fs/promises");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const { fileJobSource, fileResultSink } = await import("@shipcheck/agent");
    const dir = await mkdtemp(join(tmpdir(), "shipcheck-worker-io-"));
    const jobPath = join(dir, "job.json");
    const resultPath = join(dir, "result.json");
    await writeFile(jobPath, JSON.stringify(job()), "utf8");

    const read = await fileJobSource(jobPath).read();
    expect(workerJobSchema.safeParse(read).success).toBe(true);

    await fileResultSink(resultPath).write({ version: 1, status: "completed" });
    expect(JSON.parse(await readFile(resultPath, "utf8"))).toEqual({ version: 1, status: "completed" });
  });

  it("says plainly when the job file is not JSON", async () => {
    const { mkdtemp, writeFile } = await import("node:fs/promises");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const { fileJobSource } = await import("@shipcheck/agent");
    const dir = await mkdtemp(join(tmpdir(), "shipcheck-worker-io-"));
    const jobPath = join(dir, "job.json");
    await writeFile(jobPath, "{ not json", "utf8");
    await expect(fileJobSource(jobPath).read()).rejects.toThrow(/json/i);
  });
});

describe("releasing the engine", () => {
  it("still reports the job's own outcome when the browser refuses to close", async () => {
    class Stubborn extends StubService {
      override async stop(): Promise<void> {
        // Playwright answers this way when a cancellation has already torn the
        // browser down; a cancelled job must not become a crashed worker.
        throw new Error("Target page, context or browser has been closed");
      }
    }
    const service = new Stubborn({
      snapshot: snapshotWith([{ caseId: "TC01", status: "passed", explanation: "fine" }]),
      error: null,
    });
    const outcome = await runJob({
      source: sourceOf(job()),
      sink: collectingSink(),
      log: quiet,
      service,
      pollMs: 1,
    });
    expect(outcome.code).toBe(EXIT.completed);
  });
});
