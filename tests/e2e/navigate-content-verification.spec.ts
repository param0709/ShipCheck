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

/**
 * 7C.3B defect 1 — navigation arrival must not stand in for the content a
 * requirement explicitly requires at the destination.
 *
 * Every page is a local fixture driven through the real PlaywrightAdapter, the
 * real ranker (local MiniLM) and the real Coordinator. A requirement of the
 * form "opening a role shows its salary" names two things: reaching the role
 * (navigation) and the role showing a salary value (content). The engine now
 * establishes both independently from observed evidence, so a correct title
 * with no salary — or a "Salary" label with no value — is no longer a pass,
 * while a salary that appears on the wrong page cannot pass either.
 */

const SITES = "http://127.0.0.1:4326";
const ACTIONS = [
  "observe",
  "search_catalogue",
  "add_to_cart",
  "apply_coupon",
  "fill_field",
  "measure_layout",
  "capture_evidence",
];

function req(over: Partial<Requirement> & Pick<Requirement, "id" | "text" | "expected">): Requirement {
  return {
    sourceSpans: [{ page: 1, sourceId: "s", text: `${over.text}. ${over.expected}` }],
    feature: "Site",
    category: "business_rules",
    precondition: "",
    constraints: [],
    assumptions: [],
    support: "supported",
    supportReason: "",
    mandatory: false,
    selected: true,
    ...over,
  };
}

function caseFor(id: string, title: string): TestCase {
  return {
    id: `TC-${id}`,
    requirementIds: [id],
    title,
    type: "positive",
    category: "business_rules",
    viewport: "desktop",
    preconditions: [],
    allowedSteps: [],
    expectedOutcome: title,
    selected: true,
    source: "approved",
  };
}

async function runCase(
  page: Page,
  startOrigin: string,
  requirement: Requirement,
): Promise<{ status: string | undefined; explanation: string | undefined }> {
  const ranker = await createRanker({ modelPath: "models" });
  try {
    const adapter = new PlaywrightAdapter({ approvedOrigin: SITES, allowedActions: ACTIONS });
    adapter.attach(page);
    const agent = createCaseRunner({
      adapter,
      rank: ranker.rank.bind(ranker),
      policy: { approvedOrigin: SITES, allowedActions: ACTIONS },
      requirements: [requirement],
      origin: startOrigin,
      evidenceTrust: "trusted",
    });
    const runner = freshPageRunner({ inner: agent, adapter, origin: startOrigin });
    const testCase = caseFor(requirement.id, requirement.text);
    const snapshot = await new Coordinator({
      runId: "navigate-content",
      envelope: {
        projectId: "proj-nav",
        revision: 1,
        approvedOrigin: SITES,
        caseIds: [testCase.id],
        viewports: ["desktop"],
        allowedActions: ACTIONS,
        maxInitialCases: 20,
        maxAdaptiveCases: 5,
        maxTotalCases: 25,
        caseTimeLimitMs: 60_000,
        runTimeLimitMs: 900_000,
      },
      cases: [testCase],
      runner,
    }).run();
    const outcome = snapshot.outcomes[0];
    return { status: outcome?.status, explanation: outcome?.explanation };
  } finally {
    await ranker.dispose();
  }
}

const SALARY = req({
  id: "VR",
  text: "Opening a role shows its salary",
  expected: "A role's detail shows its salary.",
});

test("correct destination with the required content present passes", async ({ page }) => {
  const result = await runCase(page, `${SITES}/vr-jobs-full`, SALARY);
  expect(result.status, result.explanation).toBe("passed");
});

test("correct destination but the required content missing does not pass", async ({ page }) => {
  const result = await runCase(page, `${SITES}/vr-jobs-missing`, SALARY);
  // Reached the role, but no salary is shown: the requirement is not met.
  expect(result.status).not.toBe("passed");
});

test("the required label present but its value empty does not pass", async ({ page }) => {
  const result = await runCase(page, `${SITES}/vr-jobs-empty`, SALARY);
  // A "Salary" label with no value is not a salary value.
  expect(result.status).not.toBe("passed");
});

test("the wrong destination containing similar content does not pass", async ({ page }) => {
  const result = await runCase(page, `${SITES}/vr-jobs-wrong`, SALARY);
  // The page it reached mentions a salary, but it is not the role: arrival is
  // established independently of the content, so a figure cannot carry it.
  expect(result.status).not.toBe("passed");
});

test("an ordinary navigation-only requirement with no required content still passes", async ({ page }) => {
  const navOnly = req({
    id: "VRNAV",
    text: "Open the positions page",
    expected: "The positions page opens.",
  });
  const result = await runCase(page, `${SITES}/vr-nav-home`, navOnly);
  expect(result.status, result.explanation).toBe("passed");
});
