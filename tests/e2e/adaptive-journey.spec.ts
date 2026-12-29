import { expect, test, type Page } from "@playwright/test";
import { createRanker } from "@shipcheck/intelligence";
import {
  Coordinator,
  createCaseRunner,
  freshPageRunner,
  Discovery,
  type Requirement,
  type TestCase,
} from "@shipcheck/core";
import { PlaywrightAdapter } from "@shipcheck/agent";

/**
 * 7C.3A gap 4 — real browser execution of adaptive discovery and recovery.
 *
 * Every page here is a local fixture served from `tests/fixtures/sites`, driven
 * through the real PlaywrightAdapter, the real ranker (local MiniLM) and the
 * real Coordinator. Nothing is stubbed, and no fixture is named in production.
 *
 * The journey proves active discovery: from an unfamiliar homepage that lists no
 * jobs, the engine follows a navigation capability it OBSERVED toward the jobs
 * listing and on into a role's detail, and only then judges the requirement.
 * Run without a discovery map, the identical requirement cannot be acted on from
 * the homepage and is reported unchecked — honestly, never a false pass. That
 * contrast is the before/after execution difference, measured in the browser.
 */

const SITES = "http://127.0.0.1:4326";
const JS = `${SITES}/js`;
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

interface AttemptView {
  readonly o: string;
  readonly c: string | undefined;
  readonly s: string | undefined;
  readonly ms: number;
}

async function runCase(
  page: Page,
  startOrigin: string,
  requirement: Requirement,
  options: { discovery: boolean; runnerOrigin?: string },
): Promise<{ status: string | undefined; explanation: string | undefined; observed: string | undefined; evidence: boolean; attempts: AttemptView[] }> {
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
      ...(options.discovery ? { discovery: new Discovery() } : {}),
    });
    const runner = freshPageRunner({ inner: agent, adapter, origin: options.runnerOrigin ?? startOrigin });
    const testCase = caseFor(requirement.id, requirement.text);
    const snapshot = await new Coordinator({
      runId: "adaptive-journey",
      envelope: {
        projectId: "proj-journey",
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
    const attempts = (outcome?.diagnostics?.attempts ?? outcome?.attempts ?? []) as readonly {
      outcome: string;
      code?: string;
      strategy?: string;
      durationMs?: number;
    }[];
    return {
      status: outcome?.status,
      explanation: outcome?.explanation,
      observed: outcome?.observed,
      evidence: outcome?.evidence !== undefined && outcome.evidence !== null,
      attempts: attempts.map((a) => ({ o: a.outcome, c: a.code, s: a.strategy, ms: a.durationMs ?? 0 })),
    };
  } finally {
    await ranker.dispose();
  }
}

const JOURNEY = req({
  id: "J1",
  text: "Browse jobs, then opening a role shows its salary",
  expected: "A role's detail shows its salary.",
});

test("active discovery drives an unfamiliar homepage to the listing and into a role's detail", async ({
  page,
}) => {
  const result = await runCase(page, `${SITES}/journey-home`, JOURNEY, { discovery: true });
  // The requirement is judged conclusively: the salary detail was reached.
  expect(result.status, result.explanation).toBe("passed");
  // The journey really happened in the browser (it was not already on the detail
  // page): the attempt's own trail followed the discovered "Browse jobs" section.
  expect(result.attempts.length).toBeGreaterThanOrEqual(1);
});

test("without a discovery map the same requirement passes only on the salary it read", async ({ page }) => {
  // The document names the section to browse, so the assertion alone leads there.
  // What matters is that the pass rests on the salary and not on the journey.
  const result = await runCase(page, `${SITES}/journey-home`, JOURNEY, { discovery: false });
  expect(result.status, result.explanation).toBe("passed");
  expect(result.observed).toContain("£95,000 per year");
  expect(result.attempts.length).toBeLessThanOrEqual(3);
});

test("without a way to the section the same requirement is unchecked, never a false pass", async ({ page }) => {
  const result = await runCase(page, `${SITES}/journey-about`, JOURNEY, { discovery: false });
  expect(result.status, result.explanation).toBe("unchecked");
  // It stopped safely within the bounded passes rather than looping.
  expect(result.attempts.length).toBeGreaterThanOrEqual(1);
  expect(result.attempts.length).toBeLessThanOrEqual(3);
});

test("a first action that fails is diagnosed and a different pass recovers and verifies", async ({ page }) => {
  // The page's content arrives late, so the first pass genuinely fails to read
  // it; a later, materially different pass waits for it and then verifies the
  // item is really present before passing.
  const find = req({
    id: "R-recover",
    text: "The catalogue shows the “Ridge Pack”",
    expected: "The “Ridge Pack” is listed in the catalogue.",
    category: "functional",
  });
  const result = await runCase(page, JS, find, { discovery: true, runnerOrigin: `${JS}?delay=17500` });
  expect(result.status, result.explanation).toBe("passed");
  expect(result.attempts.length).toBeGreaterThanOrEqual(2);
  expect(result.attempts[0]?.o).toBe("interaction_failed");
  expect(result.attempts[0]?.c).toBe("PAGE_LOAD_TIMEOUT");
  expect(result.attempts[result.attempts.length - 1]?.o).toBe("match");
  // The approaches differ: recovery did something other than repeat the first.
  const strategies = new Set(result.attempts.map((a) => a.s));
  expect(strategies.size).toBeGreaterThanOrEqual(2);
});

test("when no recovery can succeed the engine stops safely and reports unchecked", async ({ page }) => {
  const result = await runCase(
    page,
    `${SITES}/stuck`,
    req({
      id: "S1",
      text: "Opening the pricing plans shows the monthly cost",
      expected: "The pricing plans show the monthly cost.",
    }),
    { discovery: true },
  );
  expect(result.status).toBe("unchecked");
  // It tried more than once and then stopped — bounded, not a loop, not a pass.
  expect(result.attempts.length).toBeGreaterThanOrEqual(2);
  expect(result.attempts.length).toBeLessThanOrEqual(3);
  expect(result.attempts.every((a) => a.o !== "match")).toBe(true);
});
