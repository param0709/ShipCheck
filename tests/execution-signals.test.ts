import { describe, expect, it } from "vitest";

import {
  Coordinator,
  freshPageRunner,
  type AttemptResult,
  type AttemptSignals,
  type ApprovedRunEnvelope,
  type BrowserAdapter,
  type CaseRunner,
  type Observation,
  type TestCase,
} from "@shipcheck/core";

/* ----------------------------------------------------------------------- */

function testCase(id: string): TestCase {
  return {
    id,
    requirementIds: ["R01"],
    title: "The catalogue lists the product",
    type: "positive",
    category: "functional",
    viewport: "desktop",
    preconditions: [],
    allowedSteps: [],
    expectedOutcome: "The catalogue lists the product.",
    selected: true,
    source: "approved",
  };
}

const ENVELOPE: ApprovedRunEnvelope = {
  projectId: "proj-signals",
  revision: 1,
  approvedOrigin: "http://fixture.test/",
  caseIds: ["TC-1"],
  viewports: ["desktop"],
  allowedActions: ["observe"],
  maxInitialCases: 20,
  maxAdaptiveCases: 5,
  maxTotalCases: 25,
  caseTimeLimitMs: 60_000,
  runTimeLimitMs: 900_000,
};

/** An adapter that only has to open and reset. */
function opener(opened: string[]): BrowserAdapter & { opened: string[] } {
  const adapter = {
    opened,
    async open(origin: string): Promise<void> {
      opened.push(origin);
    },
    async reset(): Promise<void> {},
    async observe(): Promise<Observation> {
      throw new Error("not used");
    },
    async click(): Promise<never> {
      throw new Error("not used");
    },
    async fill(): Promise<never> {
      throw new Error("not used");
    },
    async resize(): Promise<void> {},
  } as unknown as BrowserAdapter & { opened: string[] };
  return adapter;
}

/** Records every signal the coordinator sent, and what it was told to do. */
function recordingRunner(
  seen: { attempt: number; deadline: number; signals: AttemptSignals | undefined }[],
  answer: (attempt: number) => AttemptResult,
): CaseRunner {
  return {
    async attempt(_case, attempt, deadline, signals): Promise<AttemptResult> {
      seen.push({ attempt, deadline, signals });
      return answer(attempt);
    },
    async reset(): Promise<void> {},
  };
}

/* ----------------------------------------------------------------------- */

describe("the signals a production attempt is given", () => {
  it("hands cancellation to the runner that does the work", async () => {
    const seen: { attempt: number; deadline: number; signals: AttemptSignals | undefined }[] = [];
    let cancelled = false;
    const inner = recordingRunner(seen, () => ({ kind: "match", actions: [] }));
    const runner = freshPageRunner({ inner, adapter: opener([]), origin: "http://fixture.test/" });

    await runner.attempt(testCase("TC-1"), 0, 1_000, {
      cancelled: () => cancelled,
      recoveriesLeft: 2,
    });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.signals?.cancelled?.()).toBe(false);
    expect(seen[0]?.signals?.recoveriesLeft).toBe(2);

    // The signal is read, never remembered: the same attempt sees the change.
    cancelled = true;
    expect(seen[0]?.signals?.cancelled?.()).toBe(true);
  });

  it("loads no page at all once the run is cancelled", async () => {
    const opened: string[] = [];
    const seen: { attempt: number; deadline: number; signals: AttemptSignals | undefined }[] = [];
    const runner = freshPageRunner({
      inner: recordingRunner(seen, () => ({ kind: "match", actions: [] })),
      adapter: opener(opened),
      origin: "http://fixture.test/",
    });
    const result = await runner.attempt(testCase("TC-1"), 1, 1_000, { cancelled: () => true });
    expect(result.kind).toBe("interaction_failed");
    expect(opened).toEqual([]);
    expect(seen).toEqual([]);
  });

  it("gives every recovery the same case deadline, and the reserves left", async () => {
    const seen: { attempt: number; deadline: number; signals: AttemptSignals | undefined }[] = [];
    const inner = recordingRunner(seen, () => ({
      kind: "interaction_failed",
      reason: "nothing worked",
    }));
    const runner = freshPageRunner({ inner, adapter: opener([]), origin: "http://fixture.test/" });

    const coordinator = new Coordinator({
      runId: "run-signals",
      envelope: { ...ENVELOPE, caseIds: ["TC-1"] },
      cases: [testCase("TC-1")],
      runner,
      emit: () => {},
    });
    await coordinator.run();

    // The first pass and both recoveries.
    expect(seen.map((entry) => entry.attempt)).toEqual([0, 1, 2]);
    expect(seen.map((entry) => entry.signals?.recoveriesLeft)).toEqual([2, 1, 0]);
    // One deadline for the case, shared by every pass: no pass is handed a
    // fresh budget of its own.
    expect(new Set(seen.map((entry) => entry.deadline)).size).toBe(1);
  });
});

