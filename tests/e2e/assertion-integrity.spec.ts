import { expect, test, type Page } from "@playwright/test";
import { createRanker } from "@shipcheck/intelligence";
import { Coordinator, createCaseRunner, freshPageRunner, type Requirement, type TestCase } from "@shipcheck/core";
import { PlaywrightAdapter } from "@shipcheck/agent";
// @ts-expect-error — the integrity sites are plain JavaScript test data, not part of the product.
import { serve } from "../fixtures/integrity-sites.mjs";

/**
 * Task 7E.1A — compound and universal requirements, in a real browser.
 *
 * A compound requirement passes only when every condition it states is shown,
 * and stays unchecked when one of its conditions cannot be turned into a check.
 * A requirement about each entry passes only when every entry has been opened
 * and shown to hold; one entry proven wrong is a failure wherever it sits in
 * the list, and a list that goes on, or an entry that could not be inspected,
 * leaves it unchecked.
 */

const ACTIONS = ["observe", "search_catalogue", "filter_category", "sort_results", "open_product", "fill_field", "choose_option", "submit_safe_form", "measure_layout", "capture_evidence", "reset"];

const CASE: TestCase = {
  id: "TC-1", requirementIds: ["R1"], title: "the requirement holds", type: "positive",
  category: "business_rules", viewport: "desktop", preconditions: [], allowedSteps: [],
  expectedOutcome: "the requirement holds", selected: true, source: "approved",
};

interface Verdict { readonly status: string | undefined; readonly observed: string | undefined; readonly explanation: string | undefined }

type Serve = (site: string, variant: string | null) => Promise<{ url: string; close: () => Promise<void> }>;

async function verdictOn(page: Page, site: string, variant: string | null, text: string): Promise<Verdict> {
  const copy = await (serve as Serve)(site, variant);
  const ranker = await createRanker({ modelPath: "models" });
  try {
    const origin = copy.url;
    const requirement: Requirement = {
      id: "R1", text, expected: text, sourceSpans: [{ page: 1, sourceId: "s", text }],
      feature: "Site", category: "business_rules", precondition: "", constraints: [], assumptions: [],
      support: "supported", supportReason: "", mandatory: false, selected: true,
    };
    const adapter = new PlaywrightAdapter({ approvedOrigin: origin, allowedActions: ACTIONS });
    adapter.attach(page);
    const runner = freshPageRunner({
      inner: createCaseRunner({ adapter, rank: ranker.rank.bind(ranker), policy: { approvedOrigin: origin, allowedActions: ACTIONS }, requirements: [requirement], origin, evidenceTrust: "trusted" }),
      adapter, origin,
    });
    const snapshot = await new Coordinator({
      runId: "assertion-integrity",
      envelope: {
        projectId: "proj-integrity", revision: 1, approvedOrigin: origin, caseIds: [CASE.id], viewports: ["desktop"],
        allowedActions: ACTIONS, maxInitialCases: 20, maxAdaptiveCases: 5, maxTotalCases: 25, caseTimeLimitMs: 60_000, runTimeLimitMs: 900_000,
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

const said = (verdict: Verdict): string => `${verdict.status ?? "none"} | ${verdict.observed ?? ""} | ${verdict.explanation ?? ""}`;

const COMPOUND = "The Team plan costs $29 per month and includes unlimited storage.";
const UNSUPPORTED = "The Team plan costs $29 per month and allows up to 5 users.";
const EACH = "Each team member's profile shows their registration number.";

test.describe("compound requirements", () => {
  test("pass when the price and the storage are both shown", async ({ page }) => {
    const verdict = await verdictOn(page, "plans", null, COMPOUND);
    expect(verdict.status, said(verdict)).toBe("passed");
  });
  test("fail when the price is right but the storage is not", async ({ page }) => {
    const verdict = await verdictOn(page, "plans", "storage", COMPOUND);
    expect(verdict.status, said(verdict)).toBe("failed");
    expect(verdict.observed ?? "").toMatch(/storage/iu);
  });
  test("fail when the storage is right but the price is not", async ({ page }) => {
    const verdict = await verdictOn(page, "plans", "price", COMPOUND);
    expect(verdict.status, said(verdict)).toBe("failed");
    expect(verdict.observed ?? "").toContain("$35");
  });
  test("do not pass when only one of the two conditions is shown", async ({ page }) => {
    const verdict = await verdictOn(page, "plans", "no-storage", COMPOUND);
    expect(verdict.status, said(verdict)).not.toBe("passed");
  });
  test("stay unchecked when one condition cannot be turned into a check", async ({ page }) => {
    const verdict = await verdictOn(page, "plans", null, UNSUPPORTED);
    expect(verdict.status, said(verdict)).toBe("unchecked");
    expect(verdict.explanation ?? "").toMatch(/5 users/u);
  });
});

test.describe("requirements about each entry", () => {
  test("pass only after every profile has been opened and shown to hold", async ({ page }) => {
    const verdict = await verdictOn(page, "staff", null, EACH);
    expect(verdict.status, said(verdict)).toBe("passed");
    for (const name of ["Priya Nair", "Tom Ellery", "Ines Duarte"]) expect(verdict.observed ?? "").toContain(name);
  });
  test("fail when only the last profile is wrong", async ({ page }) => {
    const verdict = await verdictOn(page, "staff", "last", EACH);
    expect(verdict.status, said(verdict)).toBe("failed");
    expect(verdict.observed ?? "").toContain("Ines Duarte");
  });
  test("fail when only the second profile is wrong", async ({ page }) => {
    const verdict = await verdictOn(page, "staff", "second", EACH);
    expect(verdict.status, said(verdict)).toBe("failed");
    expect(verdict.observed ?? "").toContain("Tom Ellery");
  });
  test("fail when only the first profile is wrong", async ({ page }) => {
    const verdict = await verdictOn(page, "staff", "first", EACH);
    expect(verdict.status, said(verdict)).toBe("failed");
    expect(verdict.observed ?? "").toContain("Priya Nair");
  });
  test("stay unchecked when no profile shows it at all", async ({ page }) => {
    // With nothing to compare against, the number may simply be kept elsewhere.
    const verdict = await verdictOn(page, "staff", "none", EACH);
    expect(verdict.status, said(verdict)).toBe("unchecked");
  });
  test("stay unchecked when the list says it goes on", async ({ page }) => {
    const verdict = await verdictOn(page, "staff", "more", EACH);
    expect(verdict.status, said(verdict)).toBe("unchecked");
  });
  test("stay unchecked when one profile could not be inspected", async ({ page }) => {
    const verdict = await verdictOn(page, "staff", "wrong-link", EACH);
    expect(verdict.status, said(verdict)).toBe("unchecked");
  });
});
