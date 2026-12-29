import { expect, test, type Page } from "@playwright/test";
import { createRanker } from "@shipcheck/intelligence";
import {
  Coordinator,
  createCaseRunner,
  freshPageRunner,
  type Requirement,
  type TestCase,
} from "@shipcheck/core";
import { PlaywrightAdapter } from "@shipcheck/agent";
// @ts-expect-error — the pair sites are plain JavaScript test data, not part of the product.
import { serve } from "../pairs/sites.mjs";

/**
 * Task 7E.1 — the verdict must answer the feature the requirement is about.
 *
 * Each requirement below is run twice in a real browser, against two copies of
 * the same site: one unchanged, and one with that single feature changed and
 * nothing else. The verdict has to pass on the first and fail on the second, so
 * a right answer cannot come from a matching heading, a nearby number or a
 * successful click. These are the same wordings and sites as the offline pair
 * sets, driven here through the shipped adapter, ranker and coordinator.
 */

const ACTIONS = ["observe", "search_catalogue", "filter_category", "sort_results", "open_product", "fill_field", "choose_option", "submit_safe_form", "measure_layout", "capture_evidence", "reset"];

function req(text: string): Requirement {
  return {
    id: "R1", text, expected: text,
    sourceSpans: [{ page: 1, sourceId: "s", text }],
    feature: "Site", category: "business_rules", precondition: "", constraints: [], assumptions: [],
    support: "supported", supportReason: "", mandatory: false, selected: true,
  };
}

const CASE: TestCase = {
  id: "TC-1", requirementIds: ["R1"], title: "the requirement holds", type: "positive",
  category: "business_rules", viewport: "desktop", preconditions: [], allowedSteps: [],
  expectedOutcome: "the requirement holds", selected: true, source: "approved",
};

async function verdictOn(page: Page, site: string, changed: string | null, requirement: Requirement): Promise<{ status: string | undefined; observed: string | undefined; explanation: string | undefined }> {
  const copy = await (serve as (site: string, changed: string | null) => Promise<{ url: string; close: () => Promise<void> }>)(site, changed);
  const ranker = await createRanker({ modelPath: "models" });
  try {
    const origin = copy.url.replace(/\/$/u, "");
    const adapter = new PlaywrightAdapter({ approvedOrigin: origin, allowedActions: ACTIONS });
    adapter.attach(page);
    const runner = freshPageRunner({
      inner: createCaseRunner({
        adapter, rank: ranker.rank.bind(ranker),
        policy: { approvedOrigin: origin, allowedActions: ACTIONS },
        requirements: [requirement], origin, evidenceTrust: "trusted",
      }),
      adapter, origin,
    });
    const snapshot = await new Coordinator({
      runId: "assertion-verdicts",
      envelope: {
        projectId: "proj-pairs", revision: 1, approvedOrigin: origin, caseIds: [CASE.id], viewports: ["desktop"],
        allowedActions: ACTIONS, maxInitialCases: 20, maxAdaptiveCases: 5, maxTotalCases: 25,
        caseTimeLimitMs: 60_000, runTimeLimitMs: 900_000,
      },
      cases: [CASE], runner,
    }).run();
    const outcome = snapshot.outcomes[0];
    return { status: outcome?.status, observed: outcome?.observed, explanation: outcome?.explanation };
  } finally {
    await ranker.dispose();
    await copy.close();
  }
}

const PAIRS: readonly { readonly name: string; readonly site: string; readonly feature: string; readonly text: string }[] = [
  { name: "a price that belongs to another entity", site: "museum", feature: "adult", text: "The visit page lists adult admission at $12" },
  { name: "a field left empty", site: "museum", feature: "child", text: "The visit page shows the price of a child ticket" },
  { name: "a statement turned on its head", site: "conference", feature: "parking", text: "The venue page says parking is free for ticket holders" },
  { name: "a value that only repeats its own label", site: "conference", feature: "speaker", text: "A talk’s page names its speaker" },
];

for (const pair of PAIRS) {
  test(`the verdict answers ${pair.name}`, async ({ page }) => {
    const requirement = req(pair.text);
    const unchanged = await verdictOn(page, pair.site, null, requirement);
    expect(unchanged.status, `unchanged: ${unchanged.observed ?? ""} | ${unchanged.explanation ?? ""}`).toBe("passed");
    const changedOnly = await verdictOn(page, pair.site, pair.feature, requirement);
    expect(changedOnly.status, `changed: ${changedOnly.observed ?? ""} | ${changedOnly.explanation ?? ""}`).toBe("failed");
    expect(changedOnly.observed ?? "").not.toBe(unchanged.observed ?? "");
  });
}
