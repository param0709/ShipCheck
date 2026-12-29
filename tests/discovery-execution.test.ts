import { describe, expect, it } from "vitest";

import {
  Discovery,
  createCaseRunner,
  interpretWithDiscovery,
  type ActionResult,
  type BrowserAdapter,
  type Observation,
  type Requirement,
  type TestCase,
} from "@shipcheck/core";

/**
 * §15 — discovery is connected to actual production execution, not only to a
 * unit test. These run the real `createCaseRunner` with a run-scoped Discovery,
 * so the observations that feed the map come through the SAME `observeWithProbe`
 * path a real run uses, and then exercise the §4 context-aware interpretation on
 * the map that execution built.
 *
 * The site here is a jobs board — no commerce — so nothing leans on the
 * commerce fixtures, and no production code or assertion names one.
 */

class JobsBoard implements BrowserAdapter {
  readonly kind = "demo-dom";
  async open(): Promise<void> {}
  async close(): Promise<void> {}
  async reset(): Promise<void> {}
  async measureOverflow(): Promise<{ horizontalOverflowPx: number }> {
    return { horizontalOverflowPx: 0 };
  }
  async captureMasked(): Promise<{ unavailableReason: string }> {
    return { unavailableReason: "no screenshot in this fixture" };
  }
  async settle(): Promise<{ settled: boolean; waitedMs: number; reason: string }> {
    return { settled: true, waitedMs: 10, reason: "stable" };
  }
  async observe(): Promise<Observation> {
    return {
      origin: "http://fixture.test/",
      viewport: "desktop",
      roles: [
        { role: "link", name: "Engineering" },
        { role: "link", name: "Design" },
      ],
      controls: [
        { role: "searchbox", name: "Search roles", value: "", options: [] },
        { role: "combobox", name: "City", value: "", options: ["All cities", "London", "Berlin", "Remote"] },
        { role: "combobox", name: "Sort by", value: "", options: ["Relevance", "Newest first"] },
      ],
      visibleText: "Open roles\nSenior Engineer\nProduct Designer",
      amountsPaise: [],
      pageState: "jobs-list",
      observedAt: new Date().toISOString(),
      headings: ["Open roles"],
      messages: [],
      disabledControls: [],
      repeatedGroups: [
        ["Senior Engineer", "London", "Full-time"],
        ["Product Designer", "Remote", "Contract"],
      ],
      currencyMarks: [],
    };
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
    feature: "Roles",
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

describe("discovery is fed by real execution and drives context-aware interpretation", () => {
  it("builds the site map from the observations a real attempt makes", async () => {
    const discovery = new Discovery();
    const req = requirement("R1", "Open roles are listed on the page");
    const runner = createCaseRunner({
      adapter: new JobsBoard(),
      rank,
      policy: { approvedOrigin: "http://fixture.test/", allowedActions: ["observe", "search_catalogue", "filter_category", "choose_option", "open_product", "capture_evidence", "reset"] },
      requirements: [req],
      origin: "http://fixture.test/",
      evidenceTrust: "trusted",
      discovery,
    });

    await runner.attempt(testCase("TC1", "R1"), 0, Date.now() + 30_000);

    // The map was populated by the SAME observe path production uses.
    const labels = discovery.capabilities().map((c) => `${c.kind}:${c.label}`);
    expect(labels).toContain("search:Search roles");
    expect(labels).toContain("filter:City");
    expect(labels).toContain("sort:Sort by");
    expect(discovery.items().map((i) => i.title)).toContain("Senior Engineer");
    // The City filter kept its option values, with provenance and confidence.
    const city = discovery.capabilities("filter").find((c) => c.label === "City");
    expect(city?.options).toContain("London");
    expect(city?.confidence).toBeGreaterThan(0.5);
    expect(city?.sources.length).toBeGreaterThan(0);
  }, 40_000);

  it("interprets a requirement from a capability execution actually discovered (§4)", async () => {
    const discovery = new Discovery();
    const runner = createCaseRunner({
      adapter: new JobsBoard(),
      rank,
      policy: { approvedOrigin: "http://fixture.test/", allowedActions: ["observe", "search_catalogue", "filter_category", "choose_option", "open_product", "capture_evidence", "reset"] },
      requirements: [requirement("R1", "Open roles are listed")],
      origin: "http://fixture.test/",
      evidenceTrust: "trusted",
      discovery,
    });
    // One real attempt populates the map.
    await runner.attempt(testCase("TC1", "R1"), 0, Date.now() + 30_000);

    // A requirement whose words clearly name the discovered City filter (label
    // "City" plus the option value "London") is read as a filter test — using
    // the capability the run actually observed, with no external provider.
    const contextual = interpretWithDiscovery(discovery, "Narrow the City listings to London");
    expect(contextual?.intent).toBe("filter_content");
    expect(contextual?.capability.label).toBe("City");

    // An unrelated requirement matches nothing, so discovery does not force an
    // interpretation — the absence of a matching control is honest, not a guess.
    expect(interpretWithDiscovery(discovery, "The checkout must charge the right tax")).toBeNull();
  }, 40_000);
});
