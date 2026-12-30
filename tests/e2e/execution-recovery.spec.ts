import { expect, test, type Page } from "@playwright/test";
import { createRanker } from "@shipcheck/intelligence";
import { Coordinator, createCaseRunner, freshPageRunner, type Requirement, type TestCase } from "@shipcheck/core";
import { PlaywrightAdapter } from "@shipcheck/agent";
// @ts-expect-error — the execution sites are plain JavaScript test data, not part of the product.
import { serve } from "../fixtures/execution-sites.mjs";

/**
 * Task 7E.2 — adaptive execution and recovery, in a real browser.
 *
 * Lists that run over pages or behind "load more" are walked to their end;
 * entries that share a name are told apart; an entry that cannot be opened,
 * a list that changes or never ends, keeps the rule unchecked; per-item
 * buttons named after their product are one action, not a tie; a broken link
 * is reached past, a loop is left, and a control that cannot be pressed costs
 * seconds, not the case's whole time. Every site here is new to the engine.
 */

test.describe.configure({ timeout: 150_000 });

const ACTIONS = ["observe", "search_catalogue", "filter_category", "sort_results", "open_product", "add_to_cart", "set_quantity", "remove_from_cart", "apply_coupon", "check_delivery", "fill_field", "choose_option", "submit_safe_form", "measure_layout", "capture_evidence", "reset"];

const CASE: TestCase = {
  id: "TC-1", requirementIds: ["R1"], title: "the requirement holds", type: "positive",
  category: "business_rules", viewport: "desktop", preconditions: [], allowedSteps: [],
  expectedOutcome: "the requirement holds", selected: true, source: "approved",
};

interface Verdict {
  readonly status: string | undefined;
  readonly observed: string | undefined;
  readonly explanation: string | undefined;
  readonly passes: number;
  readonly strategies: readonly string[];
  readonly ms: number;
}

type Serve = (site: string, variant: string | null) => Promise<{ url: string; close: () => Promise<void> }>;

async function verdictOn(page: Page, site: string, variant: string | null, text: string, path = ""): Promise<Verdict> {
  const copy = await (serve as Serve)(site, variant);
  const ranker = await createRanker({ modelPath: "models" });
  try {
    const origin = `${copy.url}${path}`;
    const requirement: Requirement = {
      id: "R1", text, expected: text, sourceSpans: [{ page: 1, sourceId: "s", text }],
      feature: "Site", category: "business_rules", precondition: "", constraints: [], assumptions: [],
      support: "supported", supportReason: "", mandatory: false, selected: true,
    };
    const adapter = new PlaywrightAdapter({ approvedOrigin: copy.url, allowedActions: ACTIONS });
    adapter.attach(page);
    const runner = freshPageRunner({
      inner: createCaseRunner({ adapter, rank: ranker.rank.bind(ranker), policy: { approvedOrigin: copy.url, allowedActions: ACTIONS }, requirements: [requirement], origin, evidenceTrust: "trusted" }),
      adapter, origin,
    });
    const began = Date.now();
    const snapshot = await new Coordinator({
      runId: "execution-recovery",
      envelope: {
        projectId: "proj-execution", revision: 1, approvedOrigin: copy.url, caseIds: [CASE.id], viewports: ["desktop"],
        allowedActions: ACTIONS, maxInitialCases: 20, maxAdaptiveCases: 5, maxTotalCases: 25, caseTimeLimitMs: 60_000, runTimeLimitMs: 900_000,
      },
      cases: [CASE], runner,
    }).run();
    const outcome = snapshot.outcomes[0];
    return {
      status: outcome?.status, observed: outcome?.observed, explanation: outcome?.explanation,
      passes: outcome?.attempts.length ?? 0,
      strategies: (outcome?.attempts ?? []).map((attempt) => attempt.strategy ?? ""),
      ms: Date.now() - began,
    };
  } finally {
    await ranker.dispose();
    await copy.close();
  }
}

const said = (verdict: Verdict): string => `${verdict.status ?? "none"} | ${verdict.observed ?? ""} | ${verdict.explanation ?? ""} | ${String(verdict.passes)} passes, ${String(verdict.ms)}ms`;

const EACH = "Every member's profile shows their licence number.";

test.describe("lists over several pages", () => {
  test("pass only once every member on every page has been opened", async ({ page }) => {
    const verdict = await verdictOn(page, "guild", "paged", EACH);
    expect(verdict.status, said(verdict)).toBe("passed");
    expect(verdict.observed ?? "").toMatch(/all 7 /u);
  });
  test("fail on a defect in the last member of the last page", async ({ page }) => {
    const verdict = await verdictOn(page, "guild", "paged:last", EACH);
    expect(verdict.status, said(verdict)).toBe("failed");
    expect(verdict.observed ?? "").toMatch(/Gwen Hartley/u);
  });
  test("stay unchecked when Next only turns back to the first page", async ({ page }) => {
    const verdict = await verdictOn(page, "guild", "endless", EACH);
    expect(verdict.status, said(verdict)).toBe("unchecked");
    expect(verdict.explanation ?? "").toMatch(/nothing that had not been seen|goes on|ran out/u);
  });
});

test.describe("lists behind load more", () => {
  test("pass once load more has shown every member and each was opened", async ({ page }) => {
    const verdict = await verdictOn(page, "guild", "more", EACH);
    expect(verdict.status, said(verdict)).toBe("passed");
    expect(verdict.observed ?? "").toMatch(/all 7 /u);
  });
  test("fail on a defect that only load more reveals", async ({ page }) => {
    const verdict = await verdictOn(page, "guild", "more:fifth", EACH);
    expect(verdict.status, said(verdict)).toBe("failed");
    expect(verdict.observed ?? "").toMatch(/Sam Okafor/u);
  });
});

test.describe("entries that share a name", () => {
  test("pass when both members called Sam Okafor show their own licence", async ({ page }) => {
    const verdict = await verdictOn(page, "guild", "flat", EACH);
    expect(verdict.status, said(verdict)).toBe("passed");
    expect(verdict.observed ?? "").toMatch(/all 7 /u);
  });
  test("fail when only the second Sam Okafor is wrong", async ({ page }) => {
    const verdict = await verdictOn(page, "guild", "flat:second-twin", EACH);
    expect(verdict.status, said(verdict)).toBe("failed");
    expect(verdict.observed ?? "").toMatch(/Sam Okafor.*second of 2/u);
  });
  test("stay unchecked when both open the very same profile", async ({ page }) => {
    const verdict = await verdictOn(page, "guild", "flat:twins-same", EACH);
    expect(verdict.status, said(verdict)).toBe("unchecked");
    expect(verdict.explanation ?? "").toMatch(/could not be told apart/u);
  });
});

test.describe("entries that cannot be inspected", () => {
  test("stay unchecked when one member's profile cannot be opened", async ({ page }) => {
    const verdict = await verdictOn(page, "guild", "flat:locked", EACH);
    expect(verdict.status, said(verdict)).toBe("unchecked");
    expect(verdict.explanation ?? "").toMatch(/Dara Quinn.*nothing that opens/u);
  });
  test("still fail on a proven defect elsewhere in the same list", async ({ page }) => {
    const verdict = await verdictOn(page, "guild", "flat:locked-and-last", EACH);
    expect(verdict.status, said(verdict)).toBe("failed");
    expect(verdict.observed ?? "").toMatch(/Gwen Hartley/u);
  });
  test("stay unchecked when the list loses a member while it is being checked", async ({ page }) => {
    const verdict = await verdictOn(page, "guild", "flat:vanish", EACH);
    expect(verdict.status, said(verdict)).toBe("unchecked");
    expect(verdict.explanation ?? "").toMatch(/no longer in the list/u);
  });
});

test.describe("lists that move or arrive late", () => {
  test("pass on a list whose order changes on every visit", async ({ page }) => {
    const verdict = await verdictOn(page, "guild", "shuffle", EACH);
    expect(verdict.status, said(verdict)).toBe("passed");
    expect(verdict.observed ?? "").toMatch(/all 7 /u);
  });
  test("pass on a list drawn seconds after its page, with no sign it is coming", async ({ page }) => {
    const verdict = await verdictOn(page, "guild", "late", EACH);
    expect(verdict.status, said(verdict)).toBe("passed");
  });
});

test.describe("per-item buttons named after their product", () => {
  const TWICE = "Adding the same loaf twice increases its quantity instead of creating a second line in the basket.";
  const CAP = "The code CRUMB10 takes 10 percent off the basket, capped at £5.";
  test("pass when a second add raises the quantity", async ({ page }) => {
    const verdict = await verdictOn(page, "bakery", null, TWICE);
    expect(verdict.status, said(verdict)).toBe("passed");
  });
  test("fail when a second add makes a second line", async ({ page }) => {
    const verdict = await verdictOn(page, "bakery", "twice-broken", TWICE);
    expect(verdict.status, said(verdict)).toBe("failed");
  });
  test("pass a capped code checked below and above its cap", async ({ page }) => {
    const verdict = await verdictOn(page, "bakery", null, CAP);
    expect(verdict.status, said(verdict)).toBe("passed");
    expect(verdict.observed ?? "").toMatch(/£5(?:\.00)? off £/u);
  });
  test("fail a code whose cap is never applied", async ({ page }) => {
    const verdict = await verdictOn(page, "bakery", "cap-broken", CAP);
    expect(verdict.status, said(verdict)).toBe("failed");
  });
});

test.describe("recovery and safe termination", () => {
  const FEE = "The Fees page states a parking permit fee of £60 a year.";
  test("reach past a broken menu link to the page it should have opened", async ({ page }) => {
    const verdict = await verdictOn(page, "council", "broken-link", FEE);
    expect(verdict.status, said(verdict)).toBe("passed");
  });
  test("the same rule passes where the link works, and fails on the wrong fee", async ({ page }) => {
    expect((await verdictOn(page, "council", null, FEE)).status).toBe("passed");
    const wrong = await verdictOn(page, "council", "wrong-fee", FEE);
    expect(wrong.status, said(wrong)).toBe("failed");
  });
  test("stop unchecked, without repeating itself, when every way there is broken", async ({ page }) => {
    const verdict = await verdictOn(page, "council", "all-broken", FEE);
    expect(verdict.status, said(verdict)).toBe("unchecked");
    expect(verdict.passes, said(verdict)).toBeLessThanOrEqual(3);
    expect(new Set(verdict.strategies).size, said(verdict)).toBe(verdict.strategies.length);
  });
  test("never report a fee drawn late as missing", async ({ page }) => {
    const verdict = await verdictOn(page, "council", "late-fee", FEE);
    expect(verdict.status, said(verdict)).not.toBe("failed");
  });
  test("leave a loop of pages that only point at each other", async ({ page }) => {
    const verdict = await verdictOn(page, "council", null, "The Accessibility guide lists the step-free entrances.");
    expect(verdict.status, said(verdict)).toBe("unchecked");
    expect(verdict.ms, said(verdict)).toBeLessThan(45_000);
  });
  test("spend no time waiting on a disabled control", async ({ page }) => {
    const verdict = await verdictOn(page, "council", "disabled", "Pressing the Show timetable button shows the bus times.", "buses");
    expect(verdict.status, said(verdict)).toBe("unchecked");
    expect(verdict.explanation ?? "").toMatch(/disabled/u);
    expect(verdict.ms, said(verdict)).toBeLessThan(25_000);
  });
  test("give a covered control seconds, not half a minute", async ({ page }) => {
    const verdict = await verdictOn(page, "council", "covered", "Pressing the Show timetable button shows the bus times.", "buses");
    expect(verdict.status, said(verdict)).toBe("unchecked");
    expect(verdict.ms, said(verdict)).toBeLessThan(40_000);
  });
  test("press the control when it works", async ({ page }) => {
    const verdict = await verdictOn(page, "council", null, "Pressing the Show timetable button shows the bus times.", "buses");
    expect(verdict.status, said(verdict)).toBe("passed");
  });
});
