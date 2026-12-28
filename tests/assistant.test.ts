import { describe, expect, it } from "vitest";
import {
  answerQuestion,
  buildReport,
  type AssistantContext,
  type Outcome,
  type Requirement,
  type TestCase,
} from "@shipcheck/core";

function requirement(id: string, text: string, patch: Partial<Requirement> = {}): Requirement {
  return {
    id,
    sourceSpans: [{ page: 2, sourceId: id, text }],
    text,
    feature: "checkout",
    category: "business_rules",
    precondition: "",
    expected: "the discount stops at ₹200",
    constraints: [],
    assumptions: [],
    support: "supported",
    supportReason: "",
    mandatory: false,
    selected: true,
    ...patch,
  };
}

function testCase(id: string, requirementIds: string[], title: string): TestCase {
  return {
    id,
    requirementIds,
    title,
    type: "edge_case",
    category: "business_rules",
    viewport: "desktop",
    preconditions: [],
    allowedSteps: [],
    expectedOutcome: "₹200 off a subtotal of ₹3,000",
    selected: true,
    source: "approved",
  };
}

function outcome(caseId: string, patch: Partial<Outcome> = {}): Outcome {
  return {
    caseId,
    status: "failed",
    expected: "₹200 off a subtotal of ₹3,000",
    observed: "₹300 off",
    durationMs: 1500,
    retries: 1,
    confirmed: true,
    explanation: "The same mismatch appeared again from a clean state.",
    ...patch,
  };
}

const requirements = [
  requirement("R03", "SAVE10 gives 10 percent off the cart, capped at ₹200."),
  requirement("R04", "Checkout refuses an invalid email address.", {
    category: "form_validation",
    expected: "an inline message appears",
  }),
];
const cases = [
  testCase("TC07", ["R03"], "Cap the SAVE10 discount at ₹200: well past ₹500"),
  testCase("TC08", ["R04"], "Reject invalid email addresses: an invalid entry is refused"),
];

function withReport(): AssistantContext {
  const report = buildReport({
    runId: "run-1",
    runNumber: 1,
    projectName: "VoltCart",
    mode: "demo",
    origin: "https://example.test",
    state: "finished",
    startedAt: "2026-12-27T09:00:00.000Z",
    finishedAt: "2026-12-27T09:02:00.000Z",
    durationMs: 120_000,
    requirements,
    cases,
    outcomes: [outcome("TC07"), outcome("TC08", { status: "passed", observed: "the entry was refused" })],
    events: [],
  });
  return { projectName: "VoltCart", requirements, cases, report };
}

const beforeRun: AssistantContext = {
  projectName: "VoltCart",
  requirements,
  cases,
  report: null,
};

describe("the project assistant", () => {
  it("answers what failed with grouped defects and citations", () => {
    const answer = answerQuestion("What failed?", withReport());
    expect(answer.text).toMatch(/1 defect was confirmed/);
    expect(answer.text).toMatch(/high/);
    expect(answer.citations.map((item) => item.kind)).toContain("defect");
    expect(answer.refusal).toBeNull();
  });

  it("explains why one test failed from its own record", () => {
    const answer = answerQuestion("Why did TC07 fail?", withReport());
    expect(answer.text).toContain("₹300 off");
    expect(answer.text).toContain("Expected ₹200 off a subtotal of ₹3,000");
    expect(answer.citations.map((item) => item.id)).toContain("R03");
  });

  it("explains planned coverage before any run, citing the document", () => {
    const answer = answerQuestion("Why test a ₹3,000 cart?", beforeRun);
    expect(answer.text).toContain("R03");
    expect(answer.text).toContain("capped at ₹200");
    expect(answer.citations.some((item) => item.label === "PRD · p. 2")).toBe(true);
  });

  it("refuses to change the project", () => {
    const answer = answerQuestion("Please add a test for free delivery", beforeRun);
    expect(answer.refusal).toBe("edit");
    expect(answer.text).toMatch(/cannot change it/);
  });

  it("refuses to start or rerun tests", () => {
    const answer = answerQuestion("Rerun the failed tests now", withReport());
    expect(answer.refusal).toBe("run");
  });

  it("says plainly when a question is outside the project", () => {
    const answer = answerQuestion("What is the weather in Pune tomorrow?", withReport());
    expect(answer.refusal).toBe("out_of_scope");
    expect(answer.citations).toEqual([]);
  });

  it("never infers a result that was not measured", () => {
    const answer = answerQuestion("Did TC07 pass?", beforeRun);
    expect(answer.refusal).toBe("no_run");
    expect(answer.text).toMatch(/no result in this session/);
  });

  it("admits when an ID does not exist", () => {
    const answer = answerQuestion("What about TC99?", withReport());
    expect(answer.refusal).toBe("unknown");
    expect(answer.text).toMatch(/no record of TC99/);
  });

  it("quotes the score from the snapshot and offers no verdict", () => {
    const answer = answerQuestion("How did the run score overall?", withReport());
    expect(answer.text).toContain("satisfied 1 of 2 approved requirements");
    expect(answer.text).toContain("50%");
    expect(answer.text).toMatch(/no release recommendation/);
    expect(answer.text).not.toMatch(/\bship\b|ready to launch/i);
  });

  it("works the same way with no model loaded", () => {
    const lexical = answerQuestion("What failed?", withReport());
    const semantic = answerQuestion("What failed?", {
      ...withReport(),
      rank: (_query, items) => items.map(() => 0.9),
    });
    expect(semantic.text).toBe(lexical.text);
  });
});

describe("the summary a reader asks for in their own words", () => {
  it("answers “summarise the report to me” from the records", () => {
    for (const asked of [
      "summarise the report to me",
      "Summarise the report to me",
      "give me an overview of the results",
      "summarize the report",
    ]) {
      const answer = answerQuestion(asked, withReport());
      expect(answer.refusal, asked).toBeNull();
      expect(answer.text, asked).toMatch(/approved requirements/);
      expect(answer.text, asked).toMatch(/no release recommendation/);
    }
  });

  it("says there is nothing to summarise before a run", () => {
    const answer = answerQuestion("summarise the report to me", {
      projectName: "VoltCart",
      requirements: [],
      cases: [],
      report: null,
    });
    expect(answer.text).toMatch(/No run has finished/);
  });
});

describe("questions about the checks that did not complete", () => {
  it("answers them as unchecked, however they are phrased", () => {
    for (const asked of [
      "What could not be checked?",
      "what couldn't be tested?",
      "which tests were not completed?",
      "what is unchecked?",
      "what was skipped?",
      "which checks are incomplete?",
      "what could not be verified?",
    ]) {
      const answer = answerQuestion(asked, withReport());
      expect(answer.refusal, asked).toBeNull();
      expect(answer.text, asked).toMatch(/unchecked/i);
      expect(answer.text, asked).not.toMatch(/satisfied \d+ of \d+ approved/);
    }
  });

  it("never calls an unchecked check a pass or a failure", () => {
    const answer = answerQuestion("What could not be checked?", withReport());
    expect(answer.text).toMatch(/neither a pass nor a defect|nothing is unchecked/i);
  });
});
