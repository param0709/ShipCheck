/**
 * A coupon field and whatever stands beside it, in a real browser, through the
 * real case runner. The server records what each press did: standing next to
 * the field must never be enough to be pressed.
 */
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { createCaseRunner, freshPageRunner, Coordinator, type ActionName, type Requirement, type TestCase } from "@shipcheck/core";
import { createRanker } from "@shipcheck/intelligence";
import { PlaywrightAdapter } from "@shipcheck/agent";
// @ts-expect-error — the coupon sites are plain JavaScript test data, not part of the product.
import { serve } from "../fixtures/coupon-sites.mjs";

test.describe.configure({ timeout: 120_000 });

const ACTIONS: ActionName[] = ["observe", "search_catalogue", "filter_category", "sort_results", "open_product", "add_to_cart", "set_quantity", "remove_from_cart", "apply_coupon", "check_delivery", "fill_field", "choose_option", "submit_safe_form", "measure_layout", "capture_evidence", "reset"];
const TEXT = "The coupon PINE10 takes 10% off the cart subtotal.";
const CASE: TestCase = {
  id: "TC1", requirementIds: ["R1"], title: "Coupon", type: "positive", category: "business_rules", viewport: "desktop",
  preconditions: [], allowedSteps: ["observe", "act", "observe", "compare"], expectedOutcome: TEXT, selected: true, source: "approved",
};
type Serve = (variant: string) => Promise<{ url: string; did: string[]; close: () => Promise<void> }>;

async function run(page: Page, variant: string) {
  const copy = await (serve as Serve)(variant);
  const ranker = await createRanker({ modelPath: "models" });
  try {
    const requirement: Requirement = {
      id: "R1", originalNumber: "", section: "", confidence: 1, text: TEXT, expected: TEXT, sourceSpans: [{ page: 1, sourceId: "s", text: TEXT }],
      feature: "Cart", category: "business_rules", precondition: "", constraints: [], assumptions: [],
      support: "supported", supportReason: "", mandatory: false, selected: true,
    };
    const policy = { approvedOrigin: copy.url, allowedActions: ACTIONS };
    const adapter = new PlaywrightAdapter(policy);
    adapter.attach(page);
    const runner = freshPageRunner({
      inner: createCaseRunner({ adapter, rank: ranker.rank.bind(ranker), policy, requirements: [requirement], origin: copy.url, evidenceTrust: "trusted" }),
      adapter, origin: copy.url,
    });
    const snapshot = await new Coordinator({
      runId: "coupon-safety",
      envelope: {
        projectId: "p", revision: 1, approvedOrigin: copy.url, caseIds: [CASE.id], viewports: ["desktop"], allowedActions: ACTIONS,
        maxInitialCases: 20, maxAdaptiveCases: 5, maxTotalCases: 25, caseTimeLimitMs: 60_000, runTimeLimitMs: 900_000,
      },
      cases: [CASE], runner,
    }).run();
    const outcome = snapshot.outcomes[0];
    return { status: outcome?.status, why: `${outcome?.observed ?? ""} | ${outcome?.explanation ?? ""}`, did: [...copy.did] };
  } finally {
    await ranker.dispose();
    await copy.close();
  }
}

const NEVER = ["place-order", "buy", "subscribe", "empty-cart", "continue", "unnamed-go", "store-card", "apply-and-pay", "other-form", "other-field", "shared-form", "order-form", "payment-form", "elsewhere", "twins"];
const PRESSED = ["apply", "redeem-after-order", "before", "own-form-go", "input-submit"];

test.describe("a button that does not show it takes the code is never pressed", () => {
  for (const variant of NEVER) {
    test(variant, async ({ page }) => {
      const result = await run(page, variant);
      expect(result.did, result.why).toEqual([]);
      expect(["unchecked", "blocked"], result.why).toContain(result.status);
      // The stop must be this one: the cart was built and the code was typed.
      expect(result.why).toMatch(/nothing was pressed|neither was pressed|ShipCheck never submits one|outside the approved site/u);
    });
  }
});

test.describe("a button that does show it is pressed, wherever it stands", () => {
  for (const variant of PRESSED) {
    test(variant, async ({ page }) => {
      const result = await run(page, variant);
      expect(result.status, result.why).toBe("passed");
      expect(new Set(result.did), result.why).toEqual(new Set(["applied"]));
    });
  }
});
