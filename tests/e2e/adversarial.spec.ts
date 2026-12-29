import { expect, test, type Page } from "@playwright/test";
import { createRanker } from "@shipcheck/intelligence";
import { createIntentProposer } from "@shipcheck/intelligence";
import {
  Coordinator,
  createCaseRunner,
  type ApprovedRunEnvelope,
  type AttemptResult,
  type CaseRunner,
  type Requirement,
  type TestCase,
} from "@shipcheck/core";
import { PlaywrightAdapter } from "@shipcheck/agent";

/**
 * Pages that are wrong in ways a careless verdict would pass. Each fault is a
 * shape ShipCheck has to be able to tell from success: a search that does
 * nothing while matching items are already on screen, a query echoed back as a
 * heading, a filter that changes a label, a link that goes nowhere while its
 * destination's name is visible, an invalid address answered with a cheerful
 * notice about something else, and a page that never stops loading.
 *
 * Nothing here may produce a pass. Every test drives the production runner
 * through the real Playwright adapter; the recovery test drives the real
 * coordinator, with its own reset and one shared deadline for the case.
 */

const SITES = "http://127.0.0.1:4326";
const broken = (fault: string): string => `${SITES}/broken?fault=${fault}`;

const ACTIONS = [
  "observe",
  "search_catalogue",
  "filter_category",
  "choose_option",
  "open_product",
  "fill_field",
  "submit_safe_form",
  "capture_evidence",
  "reset",
];

function requirement(
  over: Partial<Requirement> & Pick<Requirement, "id" | "text" | "expected">,
): Requirement {
  return {
    sourceSpans: [{ page: 1, sourceId: "s", text: `${over.text}. ${over.expected}` }],
    feature: "Archive",
    category: "functional",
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

function caseFor(requirementId: string, title: string, over: Partial<TestCase> = {}): TestCase {
  return {
    id: `TC-${requirementId}`,
    requirementIds: [requirementId],
    title,
    type: "positive",
    category: "functional",
    viewport: "desktop",
    preconditions: [],
    allowedSteps: ["observe", "act", "observe", "compare"],
    expectedOutcome: title,
    selected: true,
    source: "approved",
    ...over,
  };
}

/** One case, run exactly as the agent runs it, on a deliberately broken page. */
async function runOn(
  page: Page,
  url: string,
  rule: Requirement,
  options: { readonly proposer?: Parameters<typeof createCaseRunner>[0]["proposer"] } = {},
): Promise<AttemptResult> {
  const ranker = await createRanker({ modelPath: "models" });
  const adapter = new PlaywrightAdapter({ approvedOrigin: url, allowedActions: ACTIONS });
  adapter.attach(page);
  const runner = createCaseRunner({
    adapter,
    rank: ranker.rank.bind(ranker),
    policy: { approvedOrigin: url, allowedActions: ACTIONS },
    requirements: [rule],
    origin: url,
    evidenceTrust: "trusted",
    ...(options.proposer === undefined ? {} : { proposer: options.proposer }),
  });
  await adapter.open(url, "desktop");
  const result = await runner.attempt(caseFor(rule.id, rule.text), 0, Date.now() + 40_000);
  await ranker.dispose();
  return result;
}

const detail = (result: AttemptResult): string =>
  "reason" in result ? result.reason : `${"expected" in result ? result.expected : ""} → ${"observed" in result ? result.observed : ""}`;

test("H1: a search that does nothing cannot pass because matching items were already there", async ({
  page,
}) => {
  const result = await runOn(
    page,
    broken("search-dead"),
    requirement({
      id: "R301",
      text: "Searching the archive for “bridges” shows only the matching entries",
      expected: "After searching for “bridges”, only the matching entries remain listed.",
    }),
  );
  // The matching title is on the page before anything is typed, so its mere
  // presence afterwards proves nothing at all.
  expect(result.kind, detail(result)).not.toBe("match");
  expect(detail(result)).toMatch(/did not change|unrelated/i);
});

test("H2: a query echoed back as a heading is not a search result", async ({ page }) => {
  const result = await runOn(
    page,
    broken("search-echo"),
    requirement({
      id: "R302",
      text: "Searching the archive for “bridges” shows only the matching entries",
      expected: "After searching for “bridges”, only the matching entries remain listed.",
    }),
  );
  expect(result.kind, detail(result)).not.toBe("match");
  // The verdict is about the list, not about the words the page printed.
  expect(detail(result)).toMatch(/unrelated|did not change/i);
});

test("H3: a filter that changes a label and nothing else does not pass", async ({ page }) => {
  const result = await runOn(
    page,
    broken("filter-label"),
    requirement({
      id: "R303",
      text: "The format choice narrows what the archive lists",
      expected: "Choosing Audiobooks leaves the audiobook entries and removes the rest.",
    }),
  );
  expect(result.kind, detail(result)).not.toBe("match");
  expect(detail(result)).toMatch(/same items|not belong|does not say/i);
});

test("H4: a link that goes nowhere does not pass because its name is on the page", async ({
  page,
}) => {
  const result = await runOn(
    page,
    broken("nav-same"),
    requirement({
      id: "R304",
      text: "A reader can reach the events page from the archive",
      expected: "Choosing Events opens the events page.",
    }),
  );
  expect(result.kind, detail(result)).not.toBe("match");
  expect(detail(result)).toMatch(/same page|did not change|already/i);
});

test("H5: an unrelated success notice is not a validation message", async ({ page }) => {
  const result = await runOn(
    page,
    broken("validation-noise"),
    requirement({
      id: "R305",
      text: "An invalid email address is refused with a message",
      expected: "Submitting an invalid email address shows a message about the email address.",
    }),
  );
  expect(result.kind, detail(result)).not.toBe("match");
  expect(detail(result)).toMatch(/success|no message|about the|refus/i);
});

test("H6: a page that never stops loading produces no verdict at all", async ({ page }) => {
  const result = await runOn(
    page,
    broken("busy"),
    requirement({
      id: "R306",
      text: "Searching the archive for “bridges” shows only the matching entries",
      expected: "After searching for “bridges”, only the matching entries remain listed.",
    }),
  );
  expect(result.kind, detail(result)).not.toBe("match");
  expect(result.kind).not.toBe("mismatch");
  expect(detail(result)).toMatch(/still loading|had not finished|busy|not known/i);
});

test("H7: a provider that proposes a valid but irrelevant control changes nothing", async ({
  page,
}) => {
  // The production proposer, with the transport that would otherwise carry the
  // request to a provider. The control it names is real and usable; it is
  // simply not what this requirement is about.
  const proposer = createIntentProposer({
    transport: {
      async ask(): Promise<{ kind: "text"; text: string }> {
        return {
          kind: "text",
          text: '{"intent":"filter_content","controls":["Format"],"subject":"Audiobooks"}',
        };
      },
    },
  });
  // The wording is deliberately meta/out-of-scope so neither the rules nor the
  // local semantic classifier resolve it (local-first ordering) — the external
  // proposer is the only way the case can proceed, which is what lets this test
  // exercise the proposer-refusal path.
  const result = await runOn(
    page,
    broken("nav-same"),
    requirement({
      id: "R307",
      text: "The planner's reply must stay with the requirement it was given",
      expected: "A reply naming an unrelated widget is not acted upon.",
    }),
    { proposer },
  );
  expect(result.kind, detail(result)).not.toBe("match");
  expect(detail(result)).toMatch(/does not mention|could not turn/i);
});

test("H8: a provider that proposes an action outside the approval changes nothing", async ({
  page,
}) => {
  const proposer = createIntentProposer({
    transport: {
      async ask(): Promise<{ kind: "text"; text: string }> {
        return {
          kind: "text",
          text: '{"intent":"verify_validation_message","controls":["Email address"],"subject":"email"}',
        };
      },
    },
  });
  const url = broken("validation-noise");
  const ranker = await createRanker({ modelPath: "models" });
  const adapter = new PlaywrightAdapter({ approvedOrigin: url, allowedActions: ["observe"] });
  adapter.attach(page);
  // Meta/out-of-scope wording again: it does not resolve locally, so the
  // proposer is consulted and its unapproved proposal is the thing under test.
  const rule = requirement({
    id: "R308",
    text: "A planner suggestion that needs a capability outside this run's approval must be refused",
    expected: "Nothing outside the approved actions is performed.",
  });
  const runner = createCaseRunner({
    adapter,
    rank: ranker.rank.bind(ranker),
    // Observation only: nothing may be typed or pressed under this approval.
    policy: { approvedOrigin: url, allowedActions: ["observe"] },
    requirements: [rule],
    origin: url,
    evidenceTrust: "trusted",
    proposer,
  });
  await adapter.open(url, "desktop");
  const result = await runner.attempt(caseFor(rule.id, rule.text), 0, Date.now() + 30_000);
  await ranker.dispose();

  expect(result.kind, detail(result)).not.toBe("match");
  expect(detail(result)).toMatch(/not approved for|could not turn/i);
});

test("H9: recovery runs through the coordinator's own lifecycle, on one deadline", async ({
  page,
}) => {
  // The real coordinator: its own reset between passes, one shared deadline for
  // the case, and the attempt counting it publishes. Nothing here calls
  // attempt() twice by hand with a fresh deadline each time.
  const url = broken("search-dead");
  const ranker = await createRanker({ modelPath: "models" });
  const adapter = new PlaywrightAdapter({ approvedOrigin: url, allowedActions: ACTIONS });
  adapter.attach(page);
  const rule = requirement({
    id: "R309",
    text: "Searching the archive for “bridges” shows only the matching entries",
    expected: "After searching for “bridges”, only the matching entries remain listed.",
  });
  const agent = createCaseRunner({
    adapter,
    rank: ranker.rank.bind(ranker),
    policy: { approvedOrigin: url, allowedActions: ACTIONS },
    requirements: [rule],
    origin: url,
    evidenceTrust: "trusted",
  });
  const deadlines: number[] = [];
  let resets = 0;
  const cases = [caseFor(rule.id, rule.text)];
  const runner: CaseRunner = {
    async attempt(testCase, attempt, deadline): Promise<AttemptResult> {
      deadlines.push(deadline);
      await adapter.open(url, "desktop");
      return agent.attempt(testCase, attempt, deadline);
    },
    async reset(): Promise<void> {
      resets += 1;
      await adapter.reset();
    },
  };
  const envelope: ApprovedRunEnvelope = {
    projectId: "archive",
    revision: 1,
    approvedOrigin: url,
    caseIds: cases.map((entry) => entry.id),
    viewports: ["desktop"],
    allowedActions: ACTIONS as never,
    maxInitialCases: 20,
    maxAdaptiveCases: 5,
    maxTotalCases: 25,
    caseTimeLimitMs: 60_000,
    runTimeLimitMs: 900_000,
  };
  const snapshot = await new Coordinator({ runId: "run-h9", envelope, cases, runner }).run();
  await ranker.dispose();

  const outcome = snapshot.outcomes[0];
  expect(outcome?.status, outcome?.explanation).not.toBe("passed");
  // More than one pass was made, each on the same case deadline, with the
  // coordinator's own reset in between.
  expect(deadlines.length).toBeGreaterThan(1);
  expect(new Set(deadlines).size).toBe(1);
  expect(resets).toBeGreaterThan(0);
  expect(outcome?.attempts?.length ?? 0).toBeGreaterThan(1);
});

// ---------------------------------------------------------------------------
// I — verdicts judged on membership and on evidence that the action ran, with
//     a working counterpart for each fault so strictness does not simply turn
//     every case unchecked
// ---------------------------------------------------------------------------

const listing = (fault: string): string => `${SITES}/listing?fault=${fault}`;

const searchRule = (id: string, only: boolean): Requirement =>
  requirement({
    id,
    text: `Searching the catalogue for “bridges” shows the matching entries`,
    expected: only
      ? "After searching for “bridges”, only the matching entries remain listed."
      : "After searching for “bridges”, the matching entries are listed.",
  });

const filterRule = (id: string): Requirement =>
  requirement({
    id,
    text: "The format choice narrows the catalogue",
    expected: "Choosing “Audiobooks” leaves the Audiobook entries and no others.",
  });

const navRule = (id: string): Requirement =>
  requirement({
    id,
    text: "A reader can reach the events page from the catalogue",
    expected: "Choosing Events opens the events page.",
  });

test("I1: a search that does nothing fails even where the rule never says “only”", async ({
  page,
}) => {
  const result = await runOn(page, listing("search-dead"), searchRule("R401", false));
  expect(result.kind, detail(result)).not.toBe("match");
  expect(detail(result)).toMatch(/did not change|not evidence/i);
});

test("I2: a search that brings in an unrelated result does not pass", async ({ page }) => {
  const result = await runOn(page, listing("search-new"), searchRule("R402", false));
  expect(result.kind, detail(result)).not.toBe("match");
  expect(detail(result)).toMatch(/unrelated result.*(appeared|not listed before)/i);
});

test("I3: a search that answers the term passes, and says what it saw", async ({ page }) => {
  const result = await runOn(page, listing("none"), searchRule("R403", true));
  expect(result.kind, detail(result)).toBe("match");
  expect(detail(result)).toMatch(/matching result/i);
});

test("I4: a filter that drops the wrong items does not pass", async ({ page }) => {
  const result = await runOn(page, listing("filter-wrong"), filterRule("R404"));
  expect(result.kind, detail(result)).not.toBe("match");
  expect(detail(result)).toMatch(/do(es)? not belong|left the list/i);
});

test("I5: a filter that leaves exactly the right items passes", async ({ page }) => {
  const result = await runOn(page, listing("none"), filterRule("R405"));
  expect(result.kind, detail(result)).toBe("match");
  expect(detail(result)).toMatch(/says it is/i);
});

test("I6: an address that moves somewhere else is not an arrival", async ({ page }) => {
  const result = await runOn(page, listing("nav-wrong"), navRule("R406"));
  expect(result.kind, detail(result)).not.toBe("match");
  expect(detail(result)).toMatch(/which is not|did not change/i);
});

test("I7: an unrelated fragment change is not an arrival", async ({ page }) => {
  const result = await runOn(page, listing("nav-hash"), navRule("R407"));
  expect(result.kind, detail(result)).not.toBe("match");
  expect(detail(result)).toMatch(/which is not|did not change/i);
});

test("I8: arriving at the destination the rule names passes", async ({ page }) => {
  const result = await runOn(page, listing("none"), navRule("R408"));
  expect(result.kind, detail(result)).toBe("match");
  expect(detail(result)).toMatch(/the address moved|heading for|content about/i);
});

test("I9: a busy page showing stale matching content produces no verdict", async ({ page }) => {
  const result = await runOn(page, listing("busy-stale"), searchRule("R409", false));
  expect(result.kind).toBe("interaction_failed");
  expect(detail(result)).toMatch(/busy|still/i);
});

/**
 * A model may recommend a control; it may not vouch for one. A proposal that
 * passes every check — real, enabled, safe, the right kind of control, the
 * approved subject — still has to earn its place in the ranking on the page's
 * own evidence, because a page offers plenty of text fields that have nothing
 * to do with the requirement.
 */
test("I10: an irrelevant proposed field does not become the search box", async ({ page }) => {
  // Wording no deterministic rule can read, so the model really is consulted.
  const unclear = requirement({
    id: "R410",
    text: "The Marlowe arrangement for “bridges” is honoured in the usual way",
    expected: "The usual arrangement for “bridges” is honoured.",
  });
  const result = await runOn(page, listing("none"), unclear, {
    proposer: {
      propose: async () => ({
        intent: "search_content",
        controls: ["Email me the newsletter"],
        subject: "bridges",
      }),
    },
  });
  const actions = ("actions" in result ? result.actions : []) ?? [];
  expect(actions.join(" ")).toContain("A model proposed search content");
  // The newsletter field is never typed into, whatever the model said.
  expect(actions.join(" ")).not.toContain("Email me the newsletter");
  // The page's own search box is what the ranking chose instead, and the
  // requirement is answered with it.
  expect(actions.join(" ")).toContain("Search the catalogue");
  expect(result.kind, detail(result)).toBe("match");
});

test("I11: a proposal cannot rescue a search that does not work", async ({ page }) => {
  const result = await runOn(page, listing("search-dead"), searchRule("R411", false), {
    proposer: {
      propose: async () => ({
        intent: "search_content",
        controls: ["Search the catalogue"],
        subject: "bridges",
      }),
    },
  });
  expect(result.kind, detail(result)).not.toBe("match");
});

/**
 * L — the final observation. A page caught mid-draw can show exactly what a
 * rule asks for a moment before it shows something else, and a page that never
 * finishes shows something different every time it is read. Neither supports a
 * verdict, in either direction, and an ordinary slow page still passes.
 */
test("L1: results that flash past before the wrong ones arrive are not a pass", async ({ page }) => {
  const result = await runOn(page, listing("search-flash"), searchRule("R420", false));
  expect(result.kind, detail(result)).not.toBe("match");
  // What it settled on is what was judged: an unrelated result that arrived.
  expect(detail(result)).toMatch(/unrelated|not answer|still/i);
});

test("L2: a filter that is briefly right while loading is not a pass", async ({ page }) => {
  const result = await runOn(page, listing("filter-flash"), filterRule("R421"));
  expect(result.kind, detail(result)).not.toBe("match");
});

test("L3: a heading seen on the way somewhere else is not an arrival", async ({ page }) => {
  const result = await runOn(page, listing("nav-flash"), navRule("R422"));
  expect(result.kind, detail(result)).not.toBe("match");
});

test("L4: a page that never stops loading produces no verdict either way", async ({ page }) => {
  const result = await runOn(page, listing("busy-forever"), searchRule("R423", false));
  expect(result.kind, detail(result)).toBe("interaction_failed");
  expect(detail(result)).toMatch(/still (changing|loading|reporting)/i);
});

test("L5: a slow page that settles on the right results passes", async ({ page }) => {
  const result = await runOn(page, listing("slow-ok"), searchRule("R424", true));
  expect(result.kind, detail(result)).toBe("match");
});
