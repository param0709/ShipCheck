import { spawn, type ChildProcess } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { BUDGET, type Requirement, type RunSnapshot, type TestCase } from "@shipcheck/core";
import { buildServer } from "@shipcheck/agent";

// This container has no display and runs as root; a Mac needs neither.
process.env["SHIPCHECK_HEADLESS"] ??= "true";
process.env["SHIPCHECK_BROWSER_ARGS"] ??= "--no-sandbox";
// This container runs as uid 0, where Chromium's own sandbox cannot start.
// Saying so explicitly is the only way the adapter will accept it: there is no
// silent fallback, and a deployed image runs sandboxed as an ordinary user.
process.env["SHIPCHECK_ALLOW_UNSANDBOXED"] ??= "true";

const PORT = 4331;
const SHOP_PORT = 4326;
const SHOP = `http://127.0.0.1:${String(SHOP_PORT)}/`;

function requirement(id: string, text: string, category: Requirement["category"]): Requirement {
  return {
    id,
    sourceSpans: [{ page: 1, sourceId: id, text }],
    text,
    feature: "Cart",
    category,
    precondition: "",
    expected: text,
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
    category: "business_rules",
    viewport: "desktop",
    preconditions: [],
    allowedSteps: ["observe", "act", "observe", "compare"],
    expectedOutcome: "the rule holds",
    selected: true,
    source: "approved",
  };
}

const requirements = [
  requirement(
    "R01",
    "The coupon SAVE10 takes 10 percent off the cart subtotal when that subtotal is ₹500 or more. The discount is capped at ₹200.",
    "business_rules",
  ),
  requirement(
    "R02",
    "Delivery costs ₹99 when the cart subtotal is below ₹1,000. Delivery is free when the subtotal is ₹1,000 or more.",
    "business_rules",
  ),
  requirement("R03", "Choosing “Cheapest first” orders the visible products by price, cheapest first.", "functional"),
];

const cases = [
  testCase("TC01", "R01", "SAVE10 is capped"),
  testCase("TC02", "R02", "delivery is charged below the threshold"),
  testCase("TC03", "R03", "products sort by price"),
];

const envelope = {
  projectId: "northwind",
  revision: 1,
  approvedOrigin: SHOP,
  caseIds: cases.map((testCase_) => testCase_.id),
  viewports: ["desktop"] as const,
  allowedActions: [
    "observe",
    "search_catalogue",
    "sort_results",
    "add_to_cart",
    "apply_coupon",
    "fill_field",
    "choose_option",
    "measure_layout",
    "capture_evidence",
    "reset",
  ],
  maxInitialCases: BUDGET.maxInitialCases,
  maxAdaptiveCases: BUDGET.maxAdaptiveCases,
  maxTotalCases: BUDGET.maxTotalCases,
  caseTimeLimitMs: BUDGET.caseTimeLimitMs,
  runTimeLimitMs: BUDGET.runTimeLimitMs,
};

let shop: ChildProcess;
const local = buildServer(PORT);
const headers = (): Record<string, string> => ({
  origin: `http://127.0.0.1:${String(PORT)}`,
  "x-shipcheck-capability": local.capability.value,
});

beforeAll(async () => {
  shop = spawn(process.execPath, ["tests/fixtures/serve-alt-shop.mjs"], {
    env: { ...process.env, ALT_SHOP_PORT: String(SHOP_PORT) },
    stdio: "ignore",
  });
  // Wait for the fixture to answer before anything is asked of it.
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      const response = await fetch(SHOP);
      if (response.ok) return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  throw new Error("The second shop did not start.");
});

afterAll(async () => {
  await local.runs.stop();
  shop.kill();
  await local.app.close();
});

/**
 * A13 and A16 in the runtime the person's own Mac uses: a real Chrome, a shop
 * that shares nothing with VoltCart, and rules the shop implements correctly.
 */
describe("a run on the local agent", () => {
  it("refuses to start without the launch capability", async () => {
    const response = await local.app.inject({
      method: "POST",
      url: "/api/run",
      headers: { origin: `http://127.0.0.1:${String(PORT)}` },
      payload: { origin: SHOP, envelope, cases, requirements },
    });
    expect(response.statusCode).toBe(401);
  });

  it("drives a second shop in real Chrome and reports what it saw", async () => {
    const started = await local.app.inject({
      method: "POST",
      url: "/api/run",
      headers: headers(),
      payload: { origin: SHOP, envelope, cases, requirements },
    });
    expect(started.statusCode, started.body).toBe(200);

    let snapshot: RunSnapshot | null = null;
    let sequence = -1;
    const seen: number[] = [];
    for (let attempt = 0; attempt < 240 && snapshot === null; attempt += 1) {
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
        gap: boolean;
      };
      expect(body.error).toBeNull();
      expect(body.gap).toBe(false);
      for (const event of body.events) {
        seen.push(event.sequence);
        sequence = event.sequence;
      }
      snapshot = body.snapshot;
    }

    expect(snapshot, "the run never finished").not.toBeNull();
    if (snapshot === null) return;

    // Events arrived once each, in order, while the run was going.
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    expect(new Set(seen).size).toBe(seen.length);

    const byId = Object.fromEntries(snapshot.outcomes.map((outcome) => [outcome.caseId, outcome]));
    expect(snapshot.state).toBe("finished");
    // This shop implements the rules correctly, so the same agent that finds
    // ten defects in VoltCart finds none here.
    expect(byId["TC01"]?.status, byId["TC01"]?.explanation).toBe("passed");
    expect(byId["TC01"]?.observed).toContain("₹200");
    expect(byId["TC02"]?.status, byId["TC02"]?.explanation).toBe("passed");
    expect(byId["TC03"]?.status, byId["TC03"]?.explanation).toBe("passed");
  }, 180_000);
});
