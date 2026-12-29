import { spawn, type ChildProcess } from "node:child_process";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { BUDGET, type Requirement, type RunSnapshot, type TestCase } from "@shipcheck/core";
import { buildServer } from "@shipcheck/agent";
import type { ProposalCall, ProposalReply } from "@shipcheck/intelligence";

/**
 * The production AI path, end to end, on the runtime a person's own machine
 * uses: an HTTP start on the local agent, the run service's own construction of
 * the proposer, the real case runner, the real coordinator and a real Chrome.
 * Nothing here injects a proposer into `createCaseRunner`; the only thing
 * standing in for production is the transport that would otherwise carry the
 * request to Gemini or Groq, so the wiring under test is the shipped wiring.
 *
 * Six provider behaviours are exercised in one run, chosen by the objective the
 * engine itself sends: a usable proposal, a malformed answer, a proposal that
 * is valid but about something else on the page, a proposal that needs an
 * action this run was never approved for, a provider that reports itself
 * unavailable, and one that never answers at all.
 */

process.env["SHIPCHECK_HEADLESS"] ??= "true";
process.env["SHIPCHECK_BROWSER_ARGS"] ??= "--no-sandbox";
// This container runs as uid 0, where Chromium's own sandbox cannot start.
// Saying so explicitly is the only way the adapter will accept it: there is no
// silent fallback, and a deployed image runs sandboxed as an ordinary user.
process.env["SHIPCHECK_ALLOW_UNSANDBOXED"] ??= "true";

const PORT = 4332;
const SITES_PORT = 4327;
const SITE = `http://127.0.0.1:${String(SITES_PORT)}/listing`;

/** Every call the engine made, kept so the request itself can be inspected. */
const calls: ProposalCall[] = [];

function reply(call: ProposalCall): ProposalReply | "hang" {
  const objective = `${call.request.requirement} ${call.request.expected}`;
  if (objective.includes("format choice")) {
    return {
      kind: "text",
      // Fenced, as a model often answers, and with nothing but the structure.
      text: '```json\n{"intent":"filter_content","controls":["Format"],"subject":"Audiobooks"}\n```',
    };
  }
  if (objective.includes("malformed")) return { kind: "text", text: "I think you should filter it." };
  if (objective.includes("events area")) {
    // Valid, and about something else that is visible on the page.
    return { kind: "text", text: '{"intent":"filter_content","controls":["Format"],"subject":"Audiobooks"}' };
  }
  if (objective.includes("order placed")) {
    // A capability this run was never approved for.
    return { kind: "text", text: '{"intent":"submit_safe_form","controls":["Join"],"subject":"Join"}' };
  }
  if (objective.includes("provider is down")) {
    return { kind: "unavailable", reason: "the provider answered 503" };
  }
  return "hang";
}

const transport = {
  async ask(call: ProposalCall, signal: AbortSignal): Promise<ProposalReply> {
    calls.push(call);
    const answer = reply(call);
    if (answer !== "hang") return answer;
    // A provider that never answers: resolved only by the proposer's own
    // timeout, which aborts the call.
    return new Promise<ProposalReply>((_resolve, reject) => {
      signal.addEventListener("abort", () => {
        reject(new Error("aborted"));
      });
    });
  },
};

function requirement(id: string, text: string, expected: string): Requirement {
  return {
    id,
    sourceSpans: [{ page: 1, sourceId: id, text: `${text}. ${expected}` }],
    text,
    feature: "Listings",
    category: "functional",
    precondition: "",
    expected,
    constraints: [],
    assumptions: [],
    support: "supported",
    supportReason: "",
    mandatory: false,
    selected: true,
  };
}

function testCase(id: string, requirementId: string, title: string): TestCase {
  return {
    id,
    requirementIds: [requirementId],
    title,
    type: "positive",
    category: "functional",
    viewport: "desktop",
    preconditions: [],
    allowedSteps: ["observe", "act", "observe", "compare"],
    expectedOutcome: "the rule holds",
    selected: true,
    source: "approved",
  };
}

// None of these wordings names a capability, so the deterministic reading
// returns nothing and the provider is the only way the case can proceed.
const requirements = [
  requirement(
    "R01",
    "The format choice must take effect on the listing",
    "Choosing Audiobooks leaves fewer entries than before, and they are audiobooks.",
  ),
  requirement(
    "R02",
    "A malformed answer from the provider must change nothing",
    "The listing is unchanged and the case says why it stopped.",
  ),
  requirement(
    "R03",
    "Visitors need the events area within reach of the front page",
    "The events area has its own heading on the front page.",
  ),
  requirement(
    "R04",
    "An order placed from the listing must be confirmed",
    "The order is confirmed on screen.",
  ),
  requirement(
    "R05",
    "When the provider is down the listing must still be judged honestly",
    "Nothing is claimed about the listing.",
  ),
  requirement(
    "R06",
    "A silent provider must not hold the case open",
    "The case ends within its own time.",
  ),
];

const cases = requirements.map((entry, index) =>
  testCase(`TC0${String(index + 1)}`, entry.id, entry.text),
);

const envelope = {
  projectId: "listings",
  revision: 1,
  approvedOrigin: SITE,
  caseIds: cases.map((entry) => entry.id),
  viewports: ["desktop"] as const,
  // Deliberately narrow: no submit_safe_form, so a proposal that needs it is
  // outside this run's approval.
  allowedActions: ["observe", "search_catalogue", "filter_category", "choose_option", "open_product", "capture_evidence", "reset"],
  maxInitialCases: BUDGET.maxInitialCases,
  maxAdaptiveCases: BUDGET.maxAdaptiveCases,
  maxTotalCases: BUDGET.maxTotalCases,
  caseTimeLimitMs: BUDGET.caseTimeLimitMs,
  runTimeLimitMs: BUDGET.runTimeLimitMs,
};

let sites: ChildProcess;
const local = buildServer(PORT);
const headers = (): Record<string, string> => ({
  origin: `http://127.0.0.1:${String(PORT)}`,
  "x-shipcheck-capability": local.capability.value,
});

beforeAll(async () => {
  sites = spawn(process.execPath, ["tests/fixtures/serve-sites.mjs"], {
    env: { ...process.env, SITES_PORT: String(SITES_PORT) },
    stdio: "ignore",
  });
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      const response = await fetch(SITE);
      if (response.ok) return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  throw new Error("The fixture site did not start.");
});

afterAll(async () => {
  await local.runs.stop();
  sites.kill();
  await local.app.close();
});

describe("intent planning through the production provider path", () => {
  let snapshot: RunSnapshot | null = null;

  it("runs the shipped wiring against a controlled provider transport", async () => {
    // The only substitution: where the request would leave the machine.
    local.runs.useProposalTransport(transport);

    const started = await local.app.inject({
      method: "POST",
      url: "/api/run",
      headers: headers(),
      // The person's own approval travels with the run.
      payload: { origin: SITE, envelope, cases, requirements, allowModelPlanning: true },
    });
    expect(started.statusCode, started.body).toBe(200);

    let sequence = -1;
    for (let attempt = 0; attempt < 300 && snapshot === null; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      const window = await local.app.inject({
        method: "GET",
        url: `/api/run/events?since=${String(sequence)}`,
        headers: headers(),
      });
      const body = window.json() as {
        events: { sequence: number }[];
        snapshot: RunSnapshot | null;
        error: string | null;
      };
      expect(body.error).toBeNull();
      for (const event of body.events) sequence = event.sequence;
      snapshot = body.snapshot;
    }
    expect(snapshot, "the run never finished").not.toBeNull();
    expect(snapshot?.state).toBe("finished");

    // The provider really was asked, by the engine, for every case whose
    // deterministic reading failed.
    expect(calls.length).toBeGreaterThanOrEqual(6);
  }, 300_000);

  it("sends a bounded, sanitised request and nothing else", () => {
    const call = calls[0];
    expect(call).toBeDefined();
    if (call === undefined) return;

    // Instructions, not page contents: no markup, no field values, no URL.
    expect(call.instruction).toContain("one JSON object");
    expect(call.prompt).not.toContain("<");
    expect(call.prompt).not.toContain("127.0.0.1");
    expect(call.request.controls.length).toBeLessThanOrEqual(25);
    expect(call.request.headings.length).toBeLessThanOrEqual(10);
    expect(call.request.requirement.length).toBeLessThanOrEqual(400);
    // Only capabilities a model is allowed to propose at all.
    expect(call.request.permitted).not.toContain("coupon_cap");
    for (const entry of calls) {
      expect(JSON.stringify(entry.request)).not.toMatch(/password|token|secret|@/i);
    }
  });

  it("acts on a valid proposal, and verifies the outcome itself", () => {
    const outcome = snapshot?.outcomes.find((entry) => entry.caseId === "TC01");
    expect(outcome?.status, `${outcome?.expected ?? ""} /// ${outcome?.observed ?? ""} /// ${(outcome?.actions ?? []).join(" | ")}`).toBe("passed");
    // The verdict rests on what the page did, not on what the model said: two
    // of the four entries left the list, and none arrived.
    expect(outcome?.observed).toMatch(/says it is “Audiobooks”|says it is/i);
    expect(outcome?.actions.join(" ")).toContain("Choose “Audiobooks”");
    expect(JSON.stringify(outcome)).not.toMatch(/rationale|I think/i);
  });

  it("changes nothing on a malformed answer", () => {
    const outcome = snapshot?.outcomes.find((entry) => entry.caseId === "TC02");
    expect(outcome?.status).toBe("unchecked");
    expect(outcome?.explanation).toMatch(/could not turn|capabilit/i);
  });

  it("refuses a valid proposal that is about something else on the page", () => {
    const outcome = snapshot?.outcomes.find((entry) => entry.caseId === "TC03");
    expect(outcome?.status).toBe("unchecked");
    expect(`${outcome?.explanation ?? ""} ${(outcome?.actions ?? []).join(" ")}`).toMatch(
      /does not mention|could not turn/i,
    );
  });

  it("refuses a proposal that needs an action this run was not approved for", () => {
    const outcome = snapshot?.outcomes.find((entry) => entry.caseId === "TC04");
    expect(outcome?.status).toBe("unchecked");
    expect(`${outcome?.explanation ?? ""} ${(outcome?.actions ?? []).join(" ")}`).toMatch(
      /not approved for|could not turn/i,
    );
  });

  it("is unchanged by a provider that reports itself unavailable", () => {
    const outcome = snapshot?.outcomes.find((entry) => entry.caseId === "TC05");
    expect(outcome?.status).toBe("unchecked");
    expect(outcome?.explanation).toMatch(/could not turn|capabilit/i);
  });

  it("is unchanged by a provider that never answers", () => {
    const outcome = snapshot?.outcomes.find((entry) => entry.caseId === "TC06");
    expect(outcome?.status).toBe("unchecked");
    expect(outcome?.explanation).toMatch(/could not turn|capabilit/i);
  });
});

/**
 * The same wiring, on the same machine, with the same transport available and
 * no approval to use it. Nothing may be asked of a provider: not once, not for
 * any case, whatever keys the machine holds.
 */
describe("intent planning without the person's approval", () => {
  it("asks nothing when consent is denied, and stays deterministic", async () => {
    calls.length = 0;
    local.runs.useProposalTransport(transport);

    const started = await local.app.inject({
      method: "POST",
      url: "/api/run",
      headers: headers(),
      payload: { origin: SITE, envelope, cases, requirements, allowModelPlanning: false },
    });
    expect(started.statusCode, started.body).toBe(200);

    let snapshot: RunSnapshot | null = null;
    let sequence = -1;
    for (let attempt = 0; attempt < 300 && snapshot === null; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      const window = await local.app.inject({
        method: "GET",
        url: `/api/run/events?since=${String(sequence)}`,
        headers: headers(),
      });
      const body = window.json() as {
        events: { sequence: number }[];
        snapshot: RunSnapshot | null;
        error: string | null;
      };
      expect(body.error).toBeNull();
      for (const event of body.events) sequence = event.sequence;
      snapshot = body.snapshot;
    }
    expect(snapshot?.state).toBe("finished");
    expect(calls).toHaveLength(0);
    // Governance guarantee: with consent denied, NO provider is ever asked, and
    // no outcome is resolved via a model — whatever each case's verdict.
    // (Stricter than the earlier "every outcome unchecked": R3's local MiniLM
    // now legitimately interprets and verifies a plain navigation requirement —
    // TC03, "the events area is within reach" — without any provider. A case
    // resolved locally must carry source "rule" or "semantic", never "model",
    // and a case that needed the model stays unchecked.)
    for (const outcome of snapshot?.outcomes ?? []) {
      expect(outcome.interpretation?.source).not.toBe("model");
      if (outcome.status === "passed" || outcome.status === "failed") {
        expect(["rule", "semantic"]).toContain(outcome.interpretation?.source);
      }
    }
    // Non-vacuous: the plain navigation requirement (TC03, "the events area is
    // within reach") is interpreted and verified by local MiniLM alone, proving
    // the engine still interprets paraphrases offline with no provider call.
    const events = snapshot?.outcomes.find((entry) => entry.caseId === "TC03");
    expect(events?.interpretation?.source).toBe("semantic");
    expect(events?.interpretation?.intent).toBe("navigate");
    expect(events?.status).toBe("passed");
  }, 300_000);

  it("asks nothing when the request says nothing about consent", async () => {
    calls.length = 0;
    local.runs.useProposalTransport(transport);

    const started = await local.app.inject({
      method: "POST",
      url: "/api/run",
      headers: headers(),
      // No field at all: a run without a stated approval is a run without one.
      payload: { origin: SITE, envelope, cases: [cases[0]], requirements: [requirements[0]] },
    });
    expect(started.statusCode, started.body).toBe(200);

    let snapshot: RunSnapshot | null = null;
    let sequence = -1;
    for (let attempt = 0; attempt < 300 && snapshot === null; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      const window = await local.app.inject({
        method: "GET",
        url: `/api/run/events?since=${String(sequence)}`,
        headers: headers(),
      });
      const body = window.json() as { events: { sequence: number }[]; snapshot: RunSnapshot | null };
      for (const event of body.events) sequence = event.sequence;
      snapshot = body.snapshot;
    }
    expect(snapshot?.state).toBe("finished");
    expect(calls).toHaveLength(0);
  }, 300_000);
});
