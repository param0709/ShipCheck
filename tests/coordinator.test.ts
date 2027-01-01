import { describe, expect, it } from "vitest";

import {
  type ApprovedRunEnvelope,
  type AttemptResult,
  type CaseRunner,
  type Clock,
  Coordinator,
  EnvelopeViolation,
  EventBuffer,
  formatElapsed,
  percentProcessed,
  type RunEvent,
  type TestCase,
} from "@shipcheck/core";

function makeCase(id: string, overrides: Partial<TestCase> = {}): TestCase {
  return {
    id,
    requirementIds: [`R-${id}`],
    title: `Check ${id}`,
    type: "positive",
    category: "functional",
    viewport: "desktop",
    preconditions: [],
    allowedSteps: ["open the approved address"],
    expectedOutcome: "the rule holds",
    selected: true,
    source: "approved",
    ...overrides,
  };
}

function makeEnvelope(cases: readonly TestCase[]): ApprovedRunEnvelope {
  return {
    projectId: "p1",
    revision: 1,
    approvedOrigin: "https://shop.example.com",
    caseIds: cases.map((testCase) => testCase.id),
    viewports: ["desktop", "mobile"],
    allowedActions: ["click", "fill"],
    maxInitialCases: 20,
    maxAdaptiveCases: 5,
    maxTotalCases: 25,
    caseTimeLimitMs: 60_000,
    runTimeLimitMs: 900_000,
  };
}

class TestClock implements Clock {
  #t = 1_700_000_000_000;
  now(): number {
    return this.#t;
  }
  advance(ms: number): void {
    this.#t += ms;
  }
  async sleep(ms: number): Promise<void> {
    this.#t += ms;
    // A real turn of the event loop, so a pause can be released from outside.
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

interface Script {
  readonly results: readonly AttemptResult[];
  readonly ms?: number;
}

class ScriptedRunner implements CaseRunner {
  resets = 0;
  readonly calls: string[] = [];
  readonly #scripts: Map<string, AttemptResult[]>;
  readonly #ms: Map<string, number>;
  readonly #clock: TestClock;
  readonly #proposals: Map<string, TestCase>;

  constructor(clock: TestClock, scripts: Record<string, Script>, proposals: Record<string, TestCase> = {}) {
    this.#clock = clock;
    this.#scripts = new Map(Object.entries(scripts).map(([id, s]) => [id, [...s.results]]));
    this.#ms = new Map(Object.entries(scripts).map(([id, s]) => [id, s.ms ?? 1000]));
    this.#proposals = new Map(Object.entries(proposals));
  }

  async attempt(testCase: TestCase, _attempt: number, deadline: number): Promise<AttemptResult> {
    this.calls.push(testCase.id);
    const wanted = this.#ms.get(testCase.id) ?? 1000;
    const available = Math.max(0, deadline - this.#clock.now());
    this.#clock.advance(Math.min(wanted, available));
    await Promise.resolve();
    if (available < wanted) return { kind: "interaction_failed", reason: "the attempt ran out of time" };
    const queue = this.#scripts.get(testCase.id);
    const next = queue?.shift();
    return next ?? { kind: "interaction_failed", reason: "nothing scripted" };
  }

  async reset(): Promise<void> {
    this.resets += 1;
    await Promise.resolve();
  }

  propose(testCase: TestCase): TestCase | null {
    const candidate = this.#proposals.get(testCase.id);
    if (candidate === undefined) return null;
    this.#proposals.delete(testCase.id);
    return candidate;
  }
}

const match: AttemptResult = { kind: "match", expected: "₹200 off", observed: "₹200 off" };
const mismatch: AttemptResult = { kind: "mismatch", expected: "₹200 off", observed: "₹300 off" };

describe("live active time", () => {
  it("moves while an attempt is pending and agrees with the final measured duration", async () => {
    const clock = new TestClock();
    const cases = [makeCase("TC01")];
    let complete: (result: AttemptResult) => void = () => undefined;
    const runner: CaseRunner = {
      attempt: (_case, _attempt, _deadline, signals) => new Promise((resolve) => { signals?.onAction?.("Reading search results"); complete = resolve; }),
      reset: async () => undefined,
    };
    const coordinator = new Coordinator({ runId: "live", cases, envelope: makeEnvelope(cases), runner, clock });
    const run = coordinator.run();
    clock.advance(39_000);
    expect(coordinator.progress).toMatchObject({ activeMs: 39_000, processed: 0, currentAction: "Reading search results" });
    clock.advance(1_000);
    expect(coordinator.progress).toMatchObject({ activeMs: 40_000, processed: 0 });
    complete(match);
    const snapshot = await run;
    expect(snapshot.activeMs).toBe(40_000);
    expect(coordinator.progress).toMatchObject({ activeMs: 40_000, processed: 1, passed: 1 });
  });
});

describe("A16 · three known outcomes on a fixture", () => {
  it("passes a match, fails a repeated mismatch and leaves a transient one unchecked", async () => {
    const clock = new TestClock();
    const cases = [makeCase("TC01"), makeCase("TC02"), makeCase("TC03")];
    const runner = new ScriptedRunner(clock, {
      TC01: { results: [match] },
      TC02: { results: [mismatch, mismatch] },
      TC03: { results: [mismatch, match] },
    });
    const snapshot = await new Coordinator({
      runId: "run1",
      envelope: makeEnvelope(cases),
      cases,
      runner,
      clock,
    }).run();

    const byId = Object.fromEntries(snapshot.outcomes.map((o) => [o.caseId, o]));
    expect(byId["TC01"]?.status).toBe("passed");
    expect(byId["TC02"]?.status).toBe("failed");
    expect(byId["TC02"]?.confirmed).toBe(true);
    expect(byId["TC03"]?.status).toBe("unchecked");
    expect(byId["TC03"]?.confirmed).toBe(false);
    expect(byId["TC03"]?.observed).toBe("₹300 off");
    expect(byId["TC03"]?.explanation).toContain("did not appear the second time");
    expect(runner.resets).toBe(2);
  });

  it("leaves an unresolved interaction unchecked after two recovery attempts", async () => {
    const clock = new TestClock();
    const cases = [makeCase("TC01")];
    const runner = new ScriptedRunner(clock, {
      TC01: {
        results: [
          { kind: "interaction_failed", reason: "the control never appeared" },
          { kind: "interaction_failed", reason: "the control never appeared" },
          { kind: "interaction_failed", reason: "the control never appeared" },
        ],
      },
    });
    const snapshot = await new Coordinator({
      runId: "run1",
      envelope: makeEnvelope(cases),
      cases,
      runner,
      clock,
    }).run();

    expect(snapshot.outcomes[0]?.status).toBe("unchecked");
    expect(snapshot.outcomes[0]?.retries).toBe(3);
    expect(snapshot.outcomes[0]?.explanation).toContain("the control never appeared");
    expect(runner.calls).toHaveLength(3);
  });
});

describe("A17 · a blocked prerequisite does not stop independent work", () => {
  it("marks dependent checks unchecked and carries on without help", async () => {
    const clock = new TestClock();
    const cases = [
      makeCase("TC01", { requirementIds: ["R05"] }),
      makeCase("TC02", { requirementIds: ["R05"] }),
      makeCase("TC03", { requirementIds: ["R06"] }),
    ];
    const runner = new ScriptedRunner(clock, {
      TC01: { results: [{ kind: "blocked", reason: "Checkout needs a sign-in ShipCheck will not perform." }] },
      TC02: { results: [match] },
      TC03: { results: [match] },
    });
    const snapshot = await new Coordinator({
      runId: "run1",
      envelope: makeEnvelope(cases),
      cases,
      runner,
      clock,
    }).run();

    const byId = Object.fromEntries(snapshot.outcomes.map((o) => [o.caseId, o]));
    expect(byId["TC01"]?.status).toBe("unchecked");
    expect(byId["TC02"]?.status).toBe("unchecked");
    expect(byId["TC02"]?.explanation).toContain("blocked earlier in the run");
    expect(byId["TC03"]?.status).toBe("passed");
    expect(runner.calls).toEqual(["TC01", "TC03"]);
  });
});

describe("A18 · clocks, pause, resume, cancel and the event stream", () => {
  it("stops a case at sixty seconds", async () => {
    const clock = new TestClock();
    const cases = [makeCase("TC01"), makeCase("TC02")];
    const runner = new ScriptedRunner(clock, {
      TC01: { results: [{ kind: "interaction_failed", reason: "slow" }, match], ms: 60_000 },
      TC02: { results: [match], ms: 1000 },
    });
    const snapshot = await new Coordinator({
      runId: "run1",
      envelope: makeEnvelope(cases),
      cases,
      runner,
      clock,
    }).run();

    expect(runner.calls).toEqual(["TC01", "TC02"]);
    expect(snapshot.outcomes[0]?.status).toBe("unchecked");
    expect(snapshot.outcomes[0]?.durationMs).toBe(60_000);
  });

  it("never spends more than nine hundred active seconds", async () => {
    const clock = new TestClock();
    const cases = Array.from({ length: 20 }, (_, i) => makeCase(`TC${String(i).padStart(2, "0")}`));
    const scripts: Record<string, Script> = {};
    for (const testCase of cases) scripts[testCase.id] = { results: [match], ms: 59_000 };
    const runner = new ScriptedRunner(clock, scripts);
    const snapshot = await new Coordinator({
      runId: "run1",
      envelope: makeEnvelope(cases),
      cases,
      runner,
      clock,
    }).run();

    expect(snapshot.activeMs).toBeLessThanOrEqual(900_000);
    expect(snapshot.outcomes).toHaveLength(20);
    expect(snapshot.activeMs).toBe(900_000);
    const ranOutOfTime = snapshot.outcomes.filter((o) => o.status === "unchecked");
    expect(ranOutOfTime.length).toBeGreaterThan(0);
  });

  it("pauses at a case boundary, keeps paused time out of the active clock and resumes with a precondition check", async () => {
    const clock = new TestClock();
    const cases = [makeCase("TC01"), makeCase("TC02")];
    const runner = new ScriptedRunner(clock, {
      TC01: { results: [match], ms: 2000 },
      TC02: { results: [match], ms: 2000 },
    });
    let coordinator: Coordinator | null = null;
    const pausing: CaseRunner = {
      async attempt(testCase, attemptNumber, deadline) {
        const result = await runner.attempt(testCase, attemptNumber, deadline);
        if (testCase.id === "TC01") coordinator?.pause();
        return result;
      },
      reset: () => runner.reset(),
    };
    coordinator = new Coordinator({
      runId: "run1",
      envelope: makeEnvelope(cases),
      cases,
      runner: pausing,
      clock,
    });
    const running = coordinator.run();
    setTimeout(() => {
      coordinator?.resume();
    }, 5);
    const snapshot = await running;

    expect(snapshot.outcomes).toHaveLength(2);
    expect(snapshot.activeMs).toBe(4000);
    expect(runner.resets).toBeGreaterThanOrEqual(1);
    const states = snapshot.events.filter((e) => e.kind === "state").map((e) => e.state);
    expect(states).toContain("pause_requested");
    expect(states).toContain("paused");
    expect(states.at(-1)).toBe("finished");
  });

  it("starts no further case after a cancellation and does not claim completion", async () => {
    const clock = new TestClock();
    const cases = [makeCase("TC01"), makeCase("TC02"), makeCase("TC03")];
    let coordinator: Coordinator | null = null;
    const runner: CaseRunner = {
      async attempt(testCase: TestCase) {
        clock.advance(1000);
        if (testCase.id === "TC01") coordinator?.cancel();
        await Promise.resolve();
        return match;
      },
      async reset() {
        await Promise.resolve();
      },
    };
    coordinator = new Coordinator({ runId: "run1", envelope: makeEnvelope(cases), cases, runner, clock });
    const snapshot = await coordinator.run();

    expect(snapshot.state).toBe("cancelled");
    expect(snapshot.outcomes).toHaveLength(1);
    expect(snapshot.outcomes[0]?.status).toBe("unchecked");
    expect(percentProcessed(coordinator.progress)).toBeLessThan(100);
    expect(coordinator.progress.state).toBe("cancelled");
  });

  it("numbers events once, in order, and reports a dropped stream instead of hiding it", async () => {
    const clock = new TestClock();
    const cases = [makeCase("TC01"), makeCase("TC02")];
    const runner = new ScriptedRunner(clock, { TC01: { results: [match] }, TC02: { results: [match] } });
    const seen: RunEvent[] = [];
    const buffer = new EventBuffer(4);
    const snapshot = await new Coordinator({
      runId: "run1",
      envelope: makeEnvelope(cases),
      cases,
      runner,
      clock,
      emit: (event) => {
        seen.push(event);
        buffer.push(event);
      },
    }).run();

    const sequences = seen.map((e) => e.sequence);
    expect(sequences).toEqual([...sequences].sort((a, b) => a - b));
    expect(new Set(sequences).size).toBe(sequences.length);
    expect(seen).toEqual(snapshot.events);
    const tail = buffer.since(sequences.length - 2);
    expect(tail.gap).toBe(false);
    expect(tail.events).toHaveLength(1);
    expect(buffer.since(0).gap).toBe(true);
    const last = seen.at(-1);
    expect(last).toBeDefined();
    if (last !== undefined)
      expect(() => {
        buffer.push(last);
      }).toThrow(/out of order/);
  });

  it("reports progress from real counts", () => {
    expect(
      percentProcessed({
        processed: 7,
        scheduled: 20,
        passed: 6,
        failed: 1,
        unchecked: 0,
        state: "running",
        currentCaseId: "TC08",
        currentAction: "Checking email validation",
        activeMs: 52_000,
      }),
    ).toBe(35);
    expect(formatElapsed(52_000)).toBe("0:52");
  });
});

describe("A19 · adaptive cases stay inside the approved budget", () => {
  it("adds one justified case, refuses a duplicate and keeps the identifiers", async () => {
    const clock = new TestClock();
    const cases = [makeCase("TC01"), makeCase("TC02")];
    // A real adaptive case is a different scenario, not a renamed one: this
    // probes the boundary of the same rule, with its own input.
    const extra = makeCase("TC01a", {
      source: "adaptive",
      adaptiveReason: "the discount exceeded its cap, so the cap is worth probing at the boundary",
      requirementIds: ["R-TC01"],
      type: "boundary",
      expectedOutcome: "the cap holds at exactly ₹999",
      target: {
        kind: "cart_subtotal",
        amountPaise: 99_900,
        comparison: "exactly",
        basis: "before_discounts",
        currency: "INR",
        sourceRuleId: "R-TC01",
        ruleOperator: "at_least",
        ruleAmountPaise: 99_900,
      },
    });
    // Same scenario as TC02 in every way that matters, under another title and
    // another identifier. Neither makes it a new check.
    const duplicate = makeCase("TC02a", {
      source: "adaptive",
      title: "A completely different-sounding title",
      requirementIds: ["R-TC02"],
    });
    const runner = new ScriptedRunner(
      clock,
      {
        TC01: { results: [match] },
        TC02: { results: [match] },
        TC01a: { results: [match] },
      },
      { TC01: extra, TC02: duplicate },
    );
    const snapshot = await new Coordinator({
      runId: "run1",
      envelope: makeEnvelope(cases),
      cases,
      runner,
      clock,
    }).run();

    expect(snapshot.addedCases).toBe(1);
    expect(snapshot.cases.map((c) => c.id)).toEqual(["TC01", "TC02", "TC01a"]);
    expect(snapshot.outcomes).toHaveLength(3);
    const added = snapshot.events.find((e) => e.action.startsWith("Added TC01a"));
    expect(added?.action).toContain("worth probing at the boundary");
    const refused = snapshot.events.find((e) => e.action.startsWith("No extra case"));
    expect(refused?.action).toContain("already in the plan");
  });

  it("does not bring back a case the plan deselected, whatever it is called", async () => {
    const clock = new TestClock();
    const dropped = makeCase("TC02", { selected: false });
    const cases = [makeCase("TC01"), dropped];
    const revival = makeCase("TC02b", {
      source: "adaptive",
      title: "One more look at the second rule",
      requirementIds: dropped.requirementIds,
      type: dropped.type,
      expectedOutcome: dropped.expectedOutcome,
    });
    const runner = new ScriptedRunner(clock, { TC01: { results: [match] } }, { TC01: revival });
    const snapshot = await new Coordinator({
      runId: "run1",
      envelope: makeEnvelope(cases),
      cases,
      runner,
      clock,
    }).run();

    expect(snapshot.addedCases).toBe(0);
    // The deselected case is neither run nor revived under a new name.
    expect(snapshot.cases.map((c) => c.id)).toEqual(["TC01"]);
    const refused = snapshot.events.find((e) => e.action.startsWith("No extra case"));
    expect(refused?.action).toContain("taken out of the plan");
  });

  it("stops adding after five extra cases", async () => {
    const clock = new TestClock();
    const cases = [makeCase("TC01")];
    const scripts: Record<string, Script> = { TC01: { results: [match] } };
    const proposals: Record<string, TestCase> = {};
    let previous = "TC01";
    for (let i = 1; i <= 7; i += 1) {
      const id = `TCX${String(i)}`;
      scripts[id] = { results: [match] };
      proposals[previous] = makeCase(id, { source: "adaptive", adaptiveReason: `follow-up ${String(i)}` });
      previous = id;
    }
    const runner = new ScriptedRunner(clock, scripts, proposals);
    const snapshot = await new Coordinator({
      runId: "run1",
      envelope: makeEnvelope(cases),
      cases,
      runner,
      clock,
    }).run();

    expect(snapshot.addedCases).toBe(5);
    expect(snapshot.cases).toHaveLength(6);
    const refusal = snapshot.events.find((e) => e.action.includes("five extra checks are used up"));
    expect(refusal).toBeDefined();
  });

  it("refuses to run a case the person never approved", () => {
    const cases = [makeCase("TC01")];
    const envelope = { ...makeEnvelope(cases), caseIds: ["TC99"] };
    const clock = new TestClock();
    expect(
      () =>
        new Coordinator({
          runId: "run1",
          envelope,
          cases,
          runner: new ScriptedRunner(clock, {}),
          clock,
        }),
    ).toThrow(EnvelopeViolation);
  });

  it("refuses a viewport the approval did not include", () => {
    const cases = [makeCase("TC01", { viewport: "mobile" })];
    const envelope = { ...makeEnvelope(cases), viewports: ["desktop" as const] };
    const clock = new TestClock();
    expect(
      () =>
        new Coordinator({
          runId: "run1",
          envelope,
          cases,
          runner: new ScriptedRunner(clock, {}),
          clock,
        }),
    ).toThrow(/viewport/);
  });
});
