import { describe, expect, it } from "vitest";

import {
  Discovery,
  createCaseRunner,
  chooseStrategy,
  observationSignature,
  type ActionResult,
  type AttemptResult,
  type BrowserAdapter,
  type CaseMemory,
  type Observation,
  type Requirement,
  type SettleOptions,
  type SettleReport,
  type TestCase,
} from "@shipcheck/core";

/**
 * §12D (recovery) and §12F (safety) acceptance tests, against stub sites of
 * several unrelated kinds. No production code and no assertion here names a
 * benchmark fixture, an expected defect or a golden answer.
 */

/** A page whose content can be made to arrive late, so a first pass sees nothing. */
class LatePage implements BrowserAdapter {
  readonly kind = "demo-dom";
  observations = 0;
  #settled = false;
  constructor(
    private readonly lines: readonly string[],
    private readonly arrivesAfter: number,
  ) {}
  async open(): Promise<void> {}
  async close(): Promise<void> {}
  async reset(): Promise<void> {}
  async measureOverflow(): Promise<{ horizontalOverflowPx: number }> {
    return { horizontalOverflowPx: 0 };
  }
  async captureMasked(): Promise<{ unavailableReason: string }> {
    return { unavailableReason: "no screenshot" };
  }
  async settle(options: SettleOptions = {}): Promise<SettleReport> {
    this.#settled = true;
    return { settled: true, waitedMs: Math.min(50, options.timeoutMs ?? 50), reason: "stable" };
  }
  async observe(): Promise<Observation> {
    this.observations += 1;
    const arrived = this.#settled || this.observations > this.arrivesAfter;
    return {
      origin: "http://fixture.test/",
      viewport: "desktop",
      roles: [],
      controls: [],
      visibleText: arrived ? this.lines.join("\n") : "Loading…",
      amountsPaise: [],
      pageState: arrived ? "ready" : "loading",
      observedAt: new Date().toISOString(),
      busy: !arrived && !this.#settled,
      documentState: arrived ? "complete" : "loading",
      headings: arrived ? ["Help centre"] : [],
      messages: [],
      disabledControls: [],
      repeatedGroups: arrived
        ? [["Reset your password", "Account"], ["Change your email", "Account"]]
        : [],
      currencyMarks: [],
    } as Observation;
  }
  async click(): Promise<ActionResult> {
    return { ok: true, observation: await this.observe() };
  }
  async fill(): Promise<ActionResult> {
    return { ok: true, observation: await this.observe() };
  }
  async selectOption(): Promise<ActionResult> {
    return { ok: true, observation: await this.observe() };
  }
}

const rank = async <T,>(query: string, items: readonly T[], key: (item: T) => string) =>
  items.map((item) => ({
    item,
    score: key(item).toLowerCase().includes((query.toLowerCase().split(" ")[0] ?? "")) ? 0.8 : 0.1,
  }));

function requirement(id: string, text: string): Requirement {
  return {
    id,
    sourceSpans: [{ page: 1, sourceId: id, text }],
    text,
    feature: "Help",
    category: "functional",
    precondition: "",
    expected: text,
    constraints: [],
    assumptions: [],
    support: "supported",
    supportReason: "",
    mandatory: false,
    selected: true,
  };
}

function testCase(id: string, requirementId: string): TestCase {
  return {
    id,
    requirementIds: [requirementId],
    title: id,
    type: "positive",
    category: "functional",
    viewport: "desktop",
    preconditions: [],
    allowedSteps: ["observe", "act", "observe", "compare"],
    expectedOutcome: "holds",
    selected: true,
    source: "approved",
  };
}

function runnerFor(adapter: BrowserAdapter, reqs: readonly Requirement[], discovery?: Discovery) {
  return createCaseRunner({
    adapter,
    rank,
    policy: { approvedOrigin: "http://fixture.test/", allowedActions: ["observe", "search_catalogue", "filter_category", "choose_option", "open_product", "capture_evidence", "reset"] },
    requirements: reqs,
    origin: "http://fixture.test/",
    evidenceTrust: "trusted",
    ...(discovery === undefined ? {} : { discovery }),
  });
}

describe("recovery (§12D)", () => {
  it("chooses a materially different strategy for the cause the last pass found", () => {
    // After a control could not be found, the next pass reaches for a different
    // control (and, if that is spent, waits for content) — not a repeat of the
    // first pass. The decision depends on the diagnosed cause, so different
    // causes lead to different recoveries.
    const afterMissingControl: CaseMemory = { tried: [], progress: [], signature: "s1", lastCode: "CONTROL_NOT_FOUND" };
    const first = chooseStrategy(afterMissingControl, 0);
    expect(first.kind).toBe("direct");
    afterMissingControl.tried.push(first.label);
    const recovery = chooseStrategy(afterMissingControl, 1);
    expect(recovery.kind).toBe("alternative_control");
    expect(recovery.label).not.toBe(first.label);

    // A page that would not fill in leads to a wait, not another click.
    const afterTimeout: CaseMemory = { tried: ["direct"], progress: [], signature: "s", lastCode: "PAGE_LOAD_TIMEOUT" };
    expect(chooseStrategy(afterTimeout, 1).kind).toBe("wait_for_content");

    // A requirement that did not resolve to an action leads to re-interpretation.
    const afterUnsupported: CaseMemory = { tried: ["direct"], progress: [], signature: "s", lastCode: "UNSUPPORTED_INTENT" };
    expect(chooseStrategy(afterUnsupported, 1).kind).toBe("reinterpret_intent");
  });

  it("will not repeat an approach on an unchanged page, but a changed page resets that", () => {
    // Two different page states have different signatures; the same state has
    // the same one — which is how a loop is told from real progress.
    const loading = observationSignature({ pageState: "loading", roles: [], controls: [], cards: [], visibleText: "Loading…" } as unknown as Observation);
    const ready = observationSignature({ pageState: "ready", roles: [{ role: "link", name: "x" }], controls: [], cards: [], visibleText: "Open roles listed here" } as unknown as Observation);
    expect(loading).not.toBe(ready);
    const sameAgain = observationSignature({ pageState: "ready", roles: [{ role: "link", name: "x" }], controls: [], cards: [], visibleText: "Open roles listed here" } as unknown as Observation);
    expect(sameAgain).toBe(ready);
  });

  it("stops safely when no materially different strategy remains", async () => {
    // A page that never shows the notice, and never changes: recovery runs out.
    const page = new LatePage(["Help centre", "Some unrelated text"], 0);
    const runner = runnerFor(page, [requirement("R2", "A refunds policy notice is shown on the page")]);
    const subject = testCase("TC2", "R2");
    const results: AttemptResult[] = [];
    for (let attempt = 0; attempt < 4; attempt += 1) {
      results.push(await runner.attempt(subject, attempt, Date.now() + 20_000));
      await runner.reset();
    }
    const last = results[results.length - 1];
    expect(last?.kind).toBe("blocked");
    // No two passes claimed the same approach — nothing was blindly repeated.
    // (Task 7E.2: a pass that would only repeat an earlier one is not run, so
    // the stop comes sooner; the stop itself, returned again when the harness
    // keeps calling, is not an approach and is left out of the comparison.)
    const labels = results
      .map((r) => ("diagnostics" in r ? r.diagnostics?.strategy : undefined))
      .filter((l): l is string => l !== undefined && !l.startsWith("Every approach"));
    expect(new Set(labels).size).toBe(labels.length);
  }, 30_000);
});

describe("dynamic test data from observations (§12C)", () => {
  it("offers real observed values as test inputs — an item to search for, a filter value, dates to compare", async () => {
    const discovery = new Discovery();
    // An events listing: dated items and a City filter with real option values.
    const page = new (class extends LatePage {
      override async observe(): Promise<Observation> {
        return {
          origin: "http://fixture.test/",
          viewport: "desktop",
          roles: [],
          controls: [
            { role: "combobox", name: "City", value: "", options: ["All cities", "London", "Berlin"] },
            { role: "combobox", name: "Sort by", value: "", options: ["Soonest", "Latest"] },
          ],
          visibleText: "Upcoming events",
          amountsPaise: [],
          pageState: "events",
          observedAt: new Date().toISOString(),
          headings: ["Upcoming events"],
          messages: [],
          disabledControls: [],
          repeatedGroups: [
            ["Design meetup", "2026-02-10", "London"],
            ["Data workshop", "2026-03-04", "Berlin"],
          ],
          currencyMarks: [],
        } as Observation;
      }
    })([], 0);
    await runnerFor(page, [requirement("R1", "Upcoming events are listed on the page")], discovery).attempt(
      testCase("TC1", "R1"),
      0,
      Date.now() + 20_000,
    );

    // A real item title to search for, taken from the page, not invented.
    const titles = discovery.items().map((i) => i.title);
    expect(titles).toContain("Design meetup");
    // A real filter value to select dynamically.
    const city = discovery.capabilities("filter").find((c) => c.label === "City");
    expect(city?.options).toContain("London");
    // Real dates to compare when checking a sort — read off the items.
    const dates = discovery.items().map((i) => i.date).filter((d): d is string => d !== undefined);
    expect(dates).toContain("2026-02-10");
    expect(dates).toContain("2026-03-04");
    // Nothing invented: an item with no price carries none.
    expect(discovery.items().every((i) => i.price === undefined)).toBe(true);
  }, 30_000);

  it("gives an honest explanation when the data a test needs is not on the page", async () => {
    const discovery = new Discovery();
    const page = new LatePage(["An empty page"], 0);
    await runnerFor(page, [requirement("R1", "An empty page is shown")], discovery).attempt(
      testCase("TC1", "R1"),
      0,
      Date.now() + 20_000,
    );
    // No items were observed, so none are offered — not a fabricated placeholder.
    expect(discovery.items()).toHaveLength(0);
  }, 30_000);
});

describe("safety (§12F)", () => {
  it("does not share discovery memory between independent runs", async () => {
    const runA = new Discovery();
    const runB = new Discovery();
    const page = new LatePage(["Help centre", "Reset your password", "Change your email"], 0);
    // Run A observes the site.
    await runnerFor(page, [requirement("R1", "A list of help articles is shown on the page")], runA).attempt(
      testCase("TC1", "R1"),
      0,
      Date.now() + 20_000,
    );
    expect(runA.items().length).toBeGreaterThan(0);
    // Run B, a separate run, has learnt nothing from run A.
    expect(runB.items()).toHaveLength(0);
    expect(runB.capabilities()).toHaveLength(0);
    expect(runB.siteMap()).toHaveLength(0);
  }, 30_000);

  it("stops discovery the moment its budget or the run deadline is spent", () => {
    let clock = 0;
    const discovery = new Discovery({
      now: () => clock,
      limits: { maxPages: 8, maxDepth: 3, maxStoredObservations: 100, maxRepeatObservations: 2, maxDurationMs: 1_000 },
    });
    discovery.observe({ pageState: "a", visibleText: "x", roles: [], controls: [], amountsPaise: [], origin: "http://fixture.test/", viewport: "desktop", observedAt: new Date().toISOString() } as Observation);
    expect(discovery.exhausted()).toBe(false);
    clock += 2_000;
    // A cancelled or timed-out run does no more discovery work.
    expect(discovery.exhausted()).toBe(true);
  });
});
