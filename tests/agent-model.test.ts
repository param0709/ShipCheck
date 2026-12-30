import { afterEach, describe, expect, it } from "vitest";

import { ModelBudget, createAgentModel, resetAgentPacing } from "@shipcheck/intelligence";

afterEach(() => resetAgentPacing());

const ok = (text: string): Response =>
  new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "thinking", thought: true }, { text }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 2 } }), { status: 200 });
const request = { role: "plan" as const, instruction: "i", prompt: "p", maxOutputTokens: 100 };

function harness(replies: (url: string) => Response, over: { consent?: boolean; budget?: ModelBudget } = {}) {
  const sent: string[] = [];
  let clock = 1_000_000;
  const model = createAgentModel(
    { geminiKey: "k", groqKey: "g" },
    {
      consent: over.consent ?? true,
      ...(over.budget === undefined ? {} : { budget: over.budget }),
      now: () => clock,
      sleep: (ms) => { clock += ms; return Promise.resolve(); },
      fetchImpl: ((url: string) => { sent.push(url); return Promise.resolve(replies(url)); }) as typeof fetch,
    },
  );
  return { model, sent };
}

describe("the agent's model client", () => {
  it("sends nothing without consent", async () => {
    const { model, sent } = harness(() => ok("{}"), { consent: false });
    expect((await model.ask(request)).kind).toBe("unavailable");
    expect(sent).toEqual([]);
  });

  it("returns the answer without the model's thinking, and remembers it", async () => {
    const budget = new ModelBudget({ maxExternalCalls: 5, maxExternalTokens: 10_000 });
    const { model, sent } = harness(() => ok('{"a":1}'), { budget });
    expect(await model.ask(request)).toMatchObject({ kind: "text", text: '{"a":1}' });
    await model.ask(request);
    expect(sent).toHaveLength(1);
    expect(budget.usage().externalCalls).toBe(1);
  });

  it("removes credentials from page text before it is sent", async () => {
    let body = "";
    const model = createAgentModel({ geminiKey: "k" }, {
      consent: true,
      fetchImpl: ((_url: string, init?: RequestInit) => { body = String(init?.body); return Promise.resolve(ok("{}")); }) as typeof fetch,
    });
    await model.ask({ ...request, prompt: "link \"Reset\" https://site.test/reset?token=abc123def456\nTeam plan $29" });
    expect(body).not.toContain("abc123def456");
    expect(body).toContain("Team plan $29");
  });

  it("moves to the next model when a day's quota is spent, and does not return", async () => {
    const { model, sent } = harness((url) =>
      url.includes("flash-lite-latest") ? new Response('{"error":{"details":[{"quotaId":"GenerateRequestsPerDayPerProject"}]}}', { status: 429 }) : ok("{}"));
    expect((await model.ask(request)).kind).toBe("text");
    await model.ask({ ...request, prompt: "q" });
    expect(sent.filter((url) => url.includes("flash-lite-latest"))).toHaveLength(1);
  });

  it("stops at the run's budget", async () => {
    const { model, sent } = harness(() => ok("{}"), { budget: new ModelBudget({ maxExternalCalls: 0, maxExternalTokens: 10 }) });
    expect((await model.ask(request)).kind).toBe("unavailable");
    expect(sent).toEqual([]);
  });

  it("gives up rather than wait past the case's deadline", async () => {
    const { model } = harness(() => new Response('{"retryDelay":"50s"}', { status: 429 }));
    expect(await model.ask({ ...request, deadline: 1_010_000 })).toMatchObject({ kind: "unavailable" });
  });
});
