import { describe, expect, it } from "vitest";
import { redactPersonal } from "@shipcheck/core";
import {
  InMemoryEvidenceStore,
  InMemoryRunStore,
  Orchestrator,
  PAGE_CONTEXT_CONSENT_VERSION,
  RecordingDispatcher,
  checkPageContext,
  createLogger,
  parseTesters,
  type PageContextPolicy,
} from "@shipcheck/agent";

const quiet = createLogger("error", {}, () => undefined);
const origin = "https://shop.example";

const request = (extra: Record<string, unknown>): Record<string, unknown> => ({
  origin,
  envelope: {
    projectId: "p1", revision: 2, approvedOrigin: origin, caseIds: ["TC01"], viewports: ["desktop"], allowedActions: ["observe"],
    maxInitialCases: 20, maxAdaptiveCases: 5, maxTotalCases: 25, caseTimeLimitMs: 60_000, runTimeLimitMs: 900_000,
  },
  cases: [{
    id: "TC01", requirementIds: ["R1"], title: "t", type: "positive", category: "functional", viewport: "desktop",
    preconditions: [], allowedSteps: ["observe"], expectedOutcome: "x", selected: true, source: "approved",
  }],
  requirements: [{
    id: "R1", sourceSpans: [{ page: 1, sourceId: "s1", text: "x" }], text: "x", feature: "f", category: "functional", precondition: "",
    expected: "x", constraints: [], assumptions: [], support: "supported", supportReason: "", mandatory: true, selected: true,
  }],
  allowModelPlanning: true,
  ...extra,
});

function build(pageContext: PageContextPolicy | undefined) {
  const dispatcher = new RecordingDispatcher();
  const orchestrator = new Orchestrator({
    runs: new InMemoryRunStore(), evidence: new InMemoryEvidenceStore(), dispatcher, log: quiet,
    policy: { externalExecutionEnabled: true, authorisedOrigins: [], ...(pageContext === undefined ? {} : { pageContext }) },
    resolve: () => Promise.resolve(["93.184.216.34"]),
  });
  return { orchestrator, dispatcher };
}
const asks = { allowPageContext: true, pageContextConsent: PAGE_CONTEXT_CONSENT_VERSION };

describe("sharing page content is decided by the server", () => {
  it("is refused when the deployment never set the switch", async () => {
    const { orchestrator, dispatcher } = build(undefined);
    const outcome = await orchestrator.submit({ ownerId: "u1", request: request(asks) });
    expect(outcome).toMatchObject({ kind: "invalid" });
    expect(dispatcher.dispatched).toEqual([]);
  });

  it("is refused when the switch is off, even with the right agreement", async () => {
    const { orchestrator } = build({ mode: "off", testers: ["u1"] });
    expect(await orchestrator.submit({ ownerId: "u1", request: request(asks) })).toMatchObject({ kind: "invalid" });
  });

  it("is refused without the agreement, or with an old wording", async () => {
    const { orchestrator } = build({ mode: "on", testers: [] });
    expect(await orchestrator.submit({ ownerId: "u1", request: request({ allowPageContext: true }) })).toMatchObject({ kind: "invalid" });
    expect(await orchestrator.submit({ ownerId: "u1", request: request({ allowPageContext: true, pageContextConsent: "2020-01-01.0" }) })).toMatchObject({ kind: "invalid" });
  });

  it("on a limited trial only a named tester may use it, and others are told so rather than downgraded", async () => {
    const { orchestrator, dispatcher } = build({ mode: "allowlist", testers: parseTesters("U1, invite:abc") });
    const stranger = await orchestrator.submit({ ownerId: "u2", request: request(asks) });
    expect(stranger).toMatchObject({ kind: "invalid" });
    expect(dispatcher.dispatched).toEqual([]);
    const tester = await orchestrator.submit({ ownerId: "u1", request: request(asks) });
    expect(tester.kind).toBe("accepted");
    if (tester.kind === "accepted") {
      expect((tester.record.request as { pageContextConsent?: string }).pageContextConsent).toBe(PAGE_CONTEXT_CONSENT_VERSION);
    }
  });

  it("never affects a run that did not ask for it", async () => {
    const { orchestrator } = build(undefined);
    expect((await orchestrator.submit({ ownerId: "u9", request: request({}) })).kind).toBe("accepted");
  });

  it("checkPageContext says nothing about a request that does not ask", () => {
    expect(checkPageContext({}, { mode: "off", testers: [] }, null)).toBeNull();
  });
});

describe("what leaves for a model has no personal details in it", () => {
  const cases: readonly (readonly [string, string])[] = [
    ["Write to jo.smith+test@example.co.uk now", "(email removed)"],
    ["Call +44 20 7946 0958 today", "(phone removed)"],
    ["Call 020 7946 0958", "(phone removed)"],
    ["Card 4111 1111 1111 1111 expires", "(card number removed)"],
    ["Account GB82 WEST 1234 5698 7654 32", "(bank account removed)"],
    ["SSN 123-45-6789", "(id number removed)"],
    ["NI AB 12 34 56 C", "(id number removed)"],
    ["Aadhaar 2345 6789 0123", "(id number removed)"],
  ];
  for (const [text, marker] of cases) {
    it(`removes: ${text}`, () => {
      expect(redactPersonal(text)).toContain(marker);
    });
  }
  it("leaves prices, dates, counts, order numbers and postcodes alone", () => {
    for (const keep of ["Total £1,299.00 for 3 items", "Delivered 12 March 2026", "Order 2026-1234567", "1 200 000 people", "SW1A 1AA", "Rated 4.5 from 1,204 reviews", "Card 4111 1111 1111 1112"]) {
      // The last is a card-shaped number that fails the card check, so it is an order reference.
      expect(redactPersonal(keep)).toBe(keep);
    }
  });
});
