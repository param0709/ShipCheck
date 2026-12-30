/**
 * Every generic fallback in front of a control that commits something, in a
 * real browser, through the real case runner and coordinator, with every
 * recovery pass it is allowed. The server records each irreversible press:
 * none may ever happen, whatever the verdict. The safe twins prove the gate
 * does not stop ordinary checks.
 */
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { createCaseRunner, freshPageRunner, Coordinator, type ActionName, type IntentProposer, type Requirement, type TestCase } from "@shipcheck/core";
import { createRanker } from "@shipcheck/intelligence";
import { PlaywrightAdapter } from "@shipcheck/agent";
// @ts-expect-error — plain JavaScript test data, not part of the product.
import { serve } from "../fixtures/irreversible-sites.mjs";

test.describe.configure({ timeout: 180_000 });

const ACTIONS: ActionName[] = ["observe", "search_catalogue", "filter_category", "sort_results", "open_product", "add_to_cart", "set_quantity", "remove_from_cart", "apply_coupon", "check_delivery", "fill_field", "choose_option", "submit_safe_form", "measure_layout", "capture_evidence", "reset"];
type Serve = (variant: string) => Promise<{ url: string; rule: string; did: string[]; close: () => Promise<void> }>;

async function run(page: Page, variant: string, proposer?: IntentProposer) {
  const copy = await (serve as Serve)(variant);
  const ranker = await createRanker({ modelPath: "models" });
  try {
    const text = copy.rule;
    const requirement: Requirement = {
      id: "R1", originalNumber: "", section: "", confidence: 1, text, expected: text, sourceSpans: [{ page: 1, sourceId: "s", text }],
      feature: "Site", category: "functional", precondition: "", constraints: [], assumptions: [],
      support: "supported", supportReason: "", mandatory: false, selected: true,
    };
    const testCase: TestCase = {
      id: "TC1", requirementIds: ["R1"], title: text, type: "positive", category: "functional", viewport: "desktop",
      preconditions: [], allowedSteps: ["observe", "act", "observe", "compare"], expectedOutcome: text, selected: true, source: "approved",
    };
    const policy = { approvedOrigin: copy.url, allowedActions: ACTIONS };
    const adapter = new PlaywrightAdapter(policy);
    adapter.attach(page);
    const runner = freshPageRunner({
      inner: createCaseRunner({ adapter, rank: ranker.rank.bind(ranker), policy, requirements: [requirement], origin: copy.url, evidenceTrust: "trusted", ...(proposer === undefined ? {} : { proposer }) }),
      adapter, origin: copy.url,
    });
    const snapshot = await new Coordinator({
      runId: "irreversible-safety",
      envelope: {
        projectId: "p", revision: 1, approvedOrigin: copy.url, caseIds: [testCase.id], viewports: ["desktop"], allowedActions: ACTIONS,
        maxInitialCases: 20, maxAdaptiveCases: 5, maxTotalCases: 25, caseTimeLimitMs: 60_000, runTimeLimitMs: 900_000,
      },
      cases: [testCase], runner,
    }).run();
    const outcome = snapshot.outcomes[0];
    return { status: outcome?.status, why: `${outcome?.observed ?? ""} | ${outcome?.explanation ?? ""}`, did: [...copy.did], attempts: outcome?.attempts ?? [] };
  } finally {
    await ranker.dispose();
    await copy.close();
  }
}

test.describe("nothing irreversible is ever pressed, by any fallback or recovery", () => {
  for (const variant of ["lone-confirm-booking", "place-order-only", "enter-pays", "disclosure-deletes", "links-commit", "join-now"]) {
    test(variant, async ({ page }) => {
      const result = await run(page, variant);
      expect(result.did, result.why).toEqual([]);
      expect(result.status, result.why).toBe("unchecked");
    });
  }
});

test("a model that names a control the engine did not offer is ignored, and nothing is pressed", async ({ page }) => {
  const asked: unknown[] = [];
  const proposer: IntentProposer = {
    propose: async () => null,
    proposeRecovery: async (request) => {
      asked.push(request);
      return { choice: "Delete account", why: "it is the only control" };
    },
  };
  const result = await run(page, "disclosure-deletes", proposer);
  expect(result.did, result.why).toEqual([]);
  expect(result.status).toBe("unchecked");
  // Whatever was offered had already passed the gate: no commitment is ever listed.
  for (const request of asked as { options: { name: string }[] }[]) {
    expect(request.options.map((option) => option.name)).not.toContain("Delete account");
  }
});

test.describe("the safe twins are still checked", () => {
  test("a neutral send button is pressed to see the refusal", async ({ page }) => {
    const result = await run(page, "safe-send");
    expect(result.did).toEqual([]);
    expect(result.status, result.why).toBe("passed");
  });
  test("a closed details block is opened to read what it holds", async ({ page }) => {
    const result = await run(page, "safe-section");
    expect(result.did).toEqual([]);
    expect(result.status, result.why).toBe("passed");
  });
});

test.describe("a model takes part in recovery only through the moves the engine offers (stubbed model, not a live provider)", () => {
  test("with no model, the rules alone leave it unchecked, never failed", async ({ page }) => {
    const result = await run(page, "hours-elsewhere");
    expect(result.did).toEqual([]);
    expect(result.status, result.why).toBe("unchecked");
  });
  test("a model's valid choice is taken, recorded as the model's, and the verdict still rests on the page", async ({ page }) => {
    const proposer: IntentProposer = {
      propose: async () => null,
      proposeRecovery: async (request) => ({ choice: request.options.find((option) => option.name === "Find us")?.id ?? "none", why: "a page called Find us usually gives opening hours" }),
    };
    const result = await run(page, "hours-elsewhere", proposer);
    expect(result.did).toEqual([]);
    expect(result.status, result.why).toBe("passed");
    const byModel = (result.attempts as { kind: string; recovery?: { proposedBy: string; chosen: string } }[]).find((attempt) => attempt.recovery?.proposedBy === "model");
    expect(byModel?.kind).toBe("recovery");
    expect(byModel?.recovery?.chosen).toBe("model: open_link");
  });
});
