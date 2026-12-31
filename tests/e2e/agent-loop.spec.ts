/**
 * The AI-planned runner in a real browser, with a scripted stand-in for the
 * model: what it is shown, what it may do, and what it takes to reach a verdict.
 */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { type AgentAsk, type AgentModel, type Requirement, type TestCase, createAgentRunner } from "@shipcheck/core";
import { PlaywrightAdapter } from "@shipcheck/agent";

const did: string[] = [];
const PAGE = `<!doctype html><title>Shop</title><nav><a href="/">Home</a></nav><h1>Shop</h1>
<form action="/" method="get"><label>Search <input name="q"></label><button>Search</button></form>
<form action="/order" method="post"><button>Place order</button></form>
<button type="button" onclick="fetch('/join', { method: 'POST' })">Continue</button>
<ul>ITEMS</ul>`;

let origin = "";
let close = (): void => undefined;

test.beforeAll(async () => {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://x");
    if (request.method === "POST") did.push(url.pathname);
    // The defect: the search text is ignored.
    const items = ["Blue mug £8", "Green bowl £12"].map((item) => `<li>${item}</li>`).join("");
    response.setHeader("content-type", "text/html; charset=utf-8").end(PAGE.replace("ITEMS", items));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  close = () => server.close();
});
test.afterAll(() => close());

const requirement: Requirement = {
  id: "R1", originalNumber: "", section: "", confidence: 1, text: "Searching lists only products containing the text.", expected: "Only matching products are listed.",
  sourceSpans: [], feature: "Shop", category: "functional", precondition: "", constraints: [], assumptions: [], support: "supported", supportReason: "", mandatory: false, selected: true,
};
const testCase: TestCase = {
  id: "TC1", requirementIds: ["R1"], title: "Search", type: "positive", category: "functional", viewport: "desktop",
  preconditions: [], allowedSteps: ["observe", "act", "observe", "compare"], expectedOutcome: requirement.expected, selected: true, source: "approved",
};
const ref = (prompt: string, label: RegExp): string => {
  const line = prompt.slice(prompt.lastIndexOf("PAGE:")).split("\n").find((one) => label.test(one)) ?? "";
  return /\[(e\d+)\]/u.exec(line)?.[1] ?? "e999";
};

function scripted(finalQuote: string): { model: AgentModel; seen: AgentAsk[] } {
  const seen: AgentAsk[] = [];
  let turn = 0;
  const reply = (value: unknown) => Promise.resolve({ kind: "text" as const, text: JSON.stringify(value), model: "scripted" });
  const verdict = { verdict: "fail", reason: "A bowl is listed for “mug”.", quotes: [finalQuote], check: null };
  return {
    seen,
    model: {
      ask(request) {
        seen.push(request);
        if (request.role === "understand") return reply({ requirements: [{ id: "R1", assertions: ["only matching products are listed"], needs_interaction: true, testable: "yes" }] });
        if (request.role === "judge") return reply(verdict);
        turn += 1;
        if (turn === 1) return reply({ actions: [{ op: "click", ref: ref(request.prompt, /Place order/u) }], finish: null });
        if (turn === 2) return reply({ actions: [{ op: "type", ref: ref(request.prompt, /input.*Search/u), value: "mug" }, { op: "click", ref: ref(request.prompt, /button "Search"/u) }], finish: null });
        return reply({ actions: [], finish: verdict });
      },
    },
  };
}

async function run(page: Page, finalQuote: string) {
  const adapter = new PlaywrightAdapter({ approvedOrigin: origin, allowedActions: ["observe"] });
  adapter.attach(page);
  await adapter.open(origin, "desktop");
  const { model, seen } = scripted(finalQuote);
  const runner = createAgentRunner({
    inner: { attempt: () => Promise.resolve({ kind: "blocked", reason: "no rule" }), reset: () => Promise.resolve() },
    adapter, model, requirements: [requirement], origin,
  });
  return { runner, seen, result: await runner.attempt(testCase, 0, Date.now() + 60_000) };
}

test("acts, is refused the order button, and reaches an evidenced failure it can replay", async ({ page }) => {
  const { runner, seen, result } = await run(page, "Green bowl £12");
  expect(result).toMatchObject({ kind: "mismatch", interpretation: { source: "model" } });
  expect(seen.filter((one) => one.role === "plan").at(-1)?.prompt).toContain("NOT TAKEN");
  expect(did).toEqual([]);
  const calls = seen.length;
  await page.goto(origin);
  expect(await runner.attempt(testCase, 1, Date.now() + 60_000)).toEqual(result);
  expect(seen.length).toBe(calls);
});

test("gives no verdict on evidence the page does not hold, after one more try by another route", async ({ page }) => {
  const { runner, result } = await run(page, "Red plate £99");
  expect(result).toMatchObject({ kind: "interaction_failed" });
  const again = await runner.attempt(testCase, 1, Date.now() + 60_000);
  expect(again).toMatchObject({ kind: "blocked", recovery: { proposedBy: "model" } });
});

test("a second attempt is told what led nowhere and which links were not followed", async ({ page }) => {
  const { runner, seen } = await run(page, "Red plate £99");
  const before = seen.length;
  await runner.attempt(testCase, 1, Date.now() + 60_000);
  const prompts = seen.slice(before).filter((one) => one.role === "plan").map((one) => one.prompt).join("\n");
  expect(prompts).toContain("(earlier attempt)");
  expect(prompts).toContain("LINKS NOT FOLLOWED YET");
  expect(prompts).toContain("WHAT DID NOT WORK");
  expect(did).toEqual([]);
});

test("stops data a harmless-looking control tries to send, and judges nothing from it", async ({ page }) => {
  const adapter = new PlaywrightAdapter({ approvedOrigin: origin, allowedActions: ["observe"] });
  adapter.attach(page);
  await adapter.open(origin, "desktop");
  const element = (await adapter.view()).elements.find((one) => one.name === "Continue");
  const result = await adapter.perform({ op: "click", ref: element?.ref ?? "" }, element);
  expect(result).toMatchObject({ ok: false, blockedSend: true });
  expect(did).toEqual([]);
});
