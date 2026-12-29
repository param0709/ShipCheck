import { describe, expect, it } from "vitest";

import {
  ModelBudget,
  MODEL_BUDGET_DEFAULTS,
  createProviderTextChain,
  estimateTokens,
} from "@shipcheck/intelligence";

/**
 * Model governance (R1). Everything here uses a controlled fetch, never a real
 * provider: no key, no network, no cost. The budget is checked before a request
 * would leave the machine, every attempt is counted, and the engine carries on
 * deterministically when the budget is spent or a provider is down.
 *
 * REAL in these tests: the shipped ModelBudget and the shipped provider chain,
 * including its fallback order, its failure handling and its token accounting.
 * SIMULATED: the providers themselves, through a fetch double that returns the
 * exact shapes Gemini and Groq return.
 */

type FetchCall = { url: string; provider: "gemini" | "groq" };

/** A fetch double whose behaviour per provider the test sets. */
function fakeFetch(
  behaviour: (provider: "gemini" | "groq", calls: FetchCall[]) => Promise<Response>,
): { impl: typeof fetch; calls: FetchCall[] } {
  const calls: FetchCall[] = [];
  const impl = (async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input.toString();
    const provider: "gemini" | "groq" = url.includes("groq") ? "groq" : "gemini";
    calls.push({ url, provider });
    return behaviour(provider, calls);
  }) as unknown as typeof fetch;
  return { impl, calls };
}

function geminiOk(text: string, tokens?: { prompt: number; output: number }): Response {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      candidates: [{ content: { parts: [{ text }] } }],
      ...(tokens === undefined
        ? {}
        : { usageMetadata: { promptTokenCount: tokens.prompt, candidatesTokenCount: tokens.output } }),
    }),
    text: async () => text,
  } as unknown as Response;
}

function groqOk(text: string, tokens?: { prompt: number; output: number }): Response {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      choices: [{ message: { content: text } }],
      ...(tokens === undefined ? {} : { usage: { prompt_tokens: tokens.prompt, completion_tokens: tokens.output } }),
    }),
    text: async () => text,
  } as unknown as Response;
}

function httpError(status: number): Response {
  return { ok: false, status, json: async () => ({}), text: async () => `error ${String(status)}` } as unknown as Response;
}

const bothKeys = { geminiKey: "g-key", groqKey: "q-key" } as const;
const task = { instruction: "do", prompt: "the thing", json: true } as const;

describe("model governance — per-run budget (R1)", () => {
  it("A1: counts a Gemini failure and the Groq fallback that follows it", async () => {
    const budget = new ModelBudget();
    const { impl, calls } = fakeFetch(async (provider) =>
      provider === "gemini" ? httpError(503) : groqOk('{"ok":true}', { prompt: 40, output: 12 }),
    );
    const chain = createProviderTextChain({ ...bothKeys, fetchImpl: impl }, { consent: true }, budget);
    const reply = await chain.ask(task);

    expect(reply.kind).toBe("text");
    expect(calls.map((call) => call.provider)).toEqual(["gemini", "groq"]);
    const usage = budget.usage();
    // Both attempts are counted — the failure and the fallback.
    expect(usage.externalCalls).toBe(2);
    expect(usage.byProvider).toEqual({ gemini: 1, groq: 1 });
    // Groq reported its tokens (52, measured). The failed Gemini attempt still
    // sent a request, so its prompt is estimated and marked estimated, never
    // mixed into the measured figure.
    expect(usage.measuredTokens).toBe(52);
    expect(usage.estimatedTokens).toBeGreaterThan(0);
    expect(usage.outputTokens).toBe(12);
    expect(usage.totalTokens).toBe(usage.measuredTokens + usage.estimatedTokens);
  });

  it("A2: stops before the request and stays deterministic once the call budget is spent", async () => {
    const budget = new ModelBudget({ maxExternalCalls: 2, maxExternalTokens: 100_000 });
    const { impl, calls } = fakeFetch(async () => httpError(500));
    const chain = createProviderTextChain({ ...bothKeys, fetchImpl: impl }, { consent: true }, budget);

    const first = await chain.ask(task); // two attempts (gemini, groq), both fail → budget now spent
    expect(first.kind).toBe("unavailable");
    expect(calls).toHaveLength(2);
    expect(budget.usage().externalCalls).toBe(2);
    expect(budget.exhausted).toBe(true);

    const second = await chain.ask(task); // refused before any fetch
    expect(second.kind).toBe("unavailable");
    expect(second.kind === "unavailable" ? second.reason : "").toMatch(/budget is spent/i);
    expect(calls).toHaveLength(2); // no new fetch was made
    expect(budget.usage().refusals).toBeGreaterThanOrEqual(1);
  });

  it("A3: a call is refused before dispatch when its worst case cannot fit, and a fitting call is allowed", async () => {
    // Reproduction of the original defect: the old budget checked tokens only
    // against what had already settled, so a single call that would consume 45
    // tokens (prompt 25 + output 20) against a 30-token ceiling was dispatched
    // and booked 45 — a 50% overshoot. The corrected budget reserves the worst
    // case (estimated prompt + the request's own max output) BEFORE dispatch.
    const tight = new ModelBudget({ maxExternalCalls: 10, maxExternalTokens: 30 });
    // prompt "do"+"the thing" ≈ 4 tokens; max output 41 → worst case 45 > 30.
    const bigTask = { instruction: "do", prompt: "the thing", json: true, maxOutputTokens: 41 } as const;
    // The provider honours the output cap it is sent (measured output ≤ cap);
    // its reported prompt may exceed our pre-dispatch estimate — that is the
    // estimated side of the accounting, reconciled on settle.
    const { impl, calls } = fakeFetch(async (provider) =>
      provider === "gemini" ? geminiOk('{"a":1}', { prompt: 25, output: 5 }) : groqOk("{}"),
    );
    const chain = createProviderTextChain({ ...bothKeys, fetchImpl: impl }, { consent: true }, tight);

    const refused = await chain.ask(bigTask); // worst case 45 > 30 → nothing is sent
    expect(refused.kind).toBe("unavailable");
    expect(refused.kind === "unavailable" ? refused.reason : "").toMatch(/token budget/i);
    expect(calls).toHaveLength(0); // the overshoot never leaves the machine
    expect(tight.usage().externalCalls).toBe(0);
    expect(tight.usage().totalTokens).toBe(0); // never booked 45 against 30
    expect(tight.usage().refusals).toBeGreaterThanOrEqual(1);

    // A call whose worst case fits is allowed; the one after it is refused
    // because its worst case would carry the booked total past the ceiling.
    const roomy = new ModelBudget({ maxExternalCalls: 10, maxExternalTokens: 30 });
    const smallTask = { instruction: "do", prompt: "the thing", json: true, maxOutputTokens: 10 } as const;
    const chain2 = createProviderTextChain({ ...bothKeys, fetchImpl: impl }, { consent: true }, roomy);
    const first = await chain2.ask(smallTask); // worst case ≈ 14 ≤ 30 → dispatched
    expect(first.kind).toBe("text");
    expect(roomy.usage().totalTokens).toBe(30); // gemini reported 25 prompt + 5 output
    const callsAfterFirst = calls.length;
    const second = await chain2.ask(smallTask); // 30 booked + 14 worst case > 30 → refused
    expect(second.kind).toBe("unavailable");
    expect(calls).toHaveLength(callsAfterFirst); // no new fetch
    expect(roomy.exhausted).toBe(true);
  });

  it("A4: a timed-out provider is still counted as an attempt", async () => {
    const budget = new ModelBudget();
    const { impl } = fakeFetch(async (provider) => {
      if (provider === "gemini") {
        const error = new Error("aborted");
        error.name = "AbortError";
        throw error;
      }
      return groqOk("{}");
    });
    const chain = createProviderTextChain({ geminiKey: "g", fetchImpl: impl }, { consent: true }, budget);
    await expect(chain.ask(task)).rejects.toThrow();
    // The abort propagates (the case deadline), but the attempt was counted.
    expect(budget.usage().externalCalls).toBe(1);
    expect(budget.outcomes().timeout).toBe(1);
  });

  it("A5: an unavailable provider is reported, and the engine is left to carry on", async () => {
    const budget = new ModelBudget();
    const { impl } = fakeFetch(async () => httpError(503));
    const chain = createProviderTextChain({ geminiKey: "g", fetchImpl: impl }, { consent: true }, budget);
    const reply = await chain.ask(task);
    expect(reply.kind).toBe("unavailable");
    expect(budget.usage().externalCalls).toBe(1);
    expect(budget.outcomes().unavailable).toBe(1);
  });

  it("A6: sends nothing, and spends nothing, without consent", async () => {
    const budget = new ModelBudget();
    const { impl, calls } = fakeFetch(async () => geminiOk("{}"));
    const chain = createProviderTextChain({ ...bothKeys, fetchImpl: impl }, { consent: false }, budget);
    const reply = await chain.ask(task);
    expect(reply.kind).toBe("unavailable");
    expect(calls).toHaveLength(0);
    expect(budget.usage().externalCalls).toBe(0);
    expect(budget.usage().refusals).toBe(0);
  });

  it("A7: concurrency cannot oversubscribe the budget", async () => {
    const budget = new ModelBudget({ maxExternalCalls: 1, maxExternalTokens: 100_000 });
    let release: (() => void) | null = null;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { impl, calls } = fakeFetch(async () => {
      await gate; // hold the first request open so both asks overlap
      return geminiOk('{"a":1}', { prompt: 5, output: 5 });
    });
    const chain = createProviderTextChain({ geminiKey: "g", fetchImpl: impl }, { consent: true }, budget);

    const inFlight = [chain.ask(task), chain.ask(task)];
    // Give both a tick to reach the reservation before the fetch resolves.
    await Promise.resolve();
    release?.();
    const [one, two] = await Promise.all(inFlight);

    // Only one request reached the provider; the other was refused by the budget.
    expect(calls).toHaveLength(1);
    const kinds = [one.kind, two.kind].sort();
    expect(kinds).toEqual(["text", "unavailable"]);
    expect(budget.usage().externalCalls).toBe(1);
    expect(budget.usage().refusals).toBe(1);
  });

  it("A12: concurrency cannot oversubscribe the TOKEN budget", async () => {
    // Direct reproduction of the reported defect: a 30-token budget accepted two
    // concurrent reservations that together consumed 40 tokens, because the old
    // token check looked only at settled tokens and two overlapping asks both saw
    // zero. The corrected budget reserves each attempt's worst case up front, so
    // the second concurrent ask cannot be admitted once the first holds its slice.
    const budget = new ModelBudget({ maxExternalCalls: 10, maxExternalTokens: 30 });
    // Each ask: prompt ≈ 4 + max output 16 = 20 worst case. Two at once = 40 > 30.
    const concTask = { instruction: "do", prompt: "the thing", json: true, maxOutputTokens: 16 } as const;
    let release: (() => void) | null = null;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { impl, calls } = fakeFetch(async () => {
      await gate; // hold the first request open so both asks overlap in flight
      return geminiOk('{"a":1}', { prompt: 18, output: 2 });
    });
    const chain = createProviderTextChain({ geminiKey: "g", fetchImpl: impl }, { consent: true }, budget);

    const inFlight = [chain.ask(concTask), chain.ask(concTask)];
    await Promise.resolve(); // let both reach the reservation before the fetch resolves
    release?.();
    const [one, two] = await Promise.all(inFlight);

    // Only one attempt was dispatched; the other was refused by the token budget.
    expect(calls).toHaveLength(1);
    const kinds = [one.kind, two.kind].sort();
    expect(kinds).toEqual(["text", "unavailable"]);
    expect(budget.usage().externalCalls).toBe(1);
    expect(budget.usage().refusals).toBe(1);
    // Never more than the ceiling was booked (the old defect booked 40 of 30).
    expect(budget.usage().totalTokens).toBeLessThanOrEqual(30);
    expect(budget.usage().totalTokens).toBe(20); // the one attempt: 18 + 2
  });

  it("A8: one run's budget is its own — spending it does not touch another's", async () => {
    const runA = new ModelBudget({ maxExternalCalls: 1, maxExternalTokens: 100_000 });
    const runB = new ModelBudget({ maxExternalCalls: 1, maxExternalTokens: 100_000 });
    const { impl } = fakeFetch(async () => geminiOk("{}"));
    const chainA = createProviderTextChain({ geminiKey: "g", fetchImpl: impl }, { consent: true }, runA);
    const chainB = createProviderTextChain({ geminiKey: "g", fetchImpl: impl }, { consent: true }, runB);

    await chainA.ask(task);
    expect(runA.exhausted).toBe(true);
    // B has not been touched.
    expect(runB.exhausted).toBe(false);
    expect(runB.usage().externalCalls).toBe(0);
    const replyB = await chainB.ask(task);
    expect(replyB.kind).toBe("text");
  });

  it("A9: local MiniLM inference is counted but never charged against the external budget", () => {
    const budget = new ModelBudget({ maxExternalCalls: 0, maxExternalTokens: 0 });
    budget.localInference();
    budget.localInference(3);
    const usage = budget.usage();
    expect(usage.localInferences).toBe(4);
    expect(usage.externalCalls).toBe(0);
    // No external allowance at all, yet local inference was free and allowed.
    expect(usage.exhausted).toBe(true);
  });

  it("A10: the justified defaults are the documented ones, and estimation is bounded", () => {
    expect(MODEL_BUDGET_DEFAULTS.maxExternalCalls).toBe(12);
    expect(MODEL_BUDGET_DEFAULTS.maxExternalTokens).toBe(20_000);
    expect(estimateTokens("")).toBe(0);
    expect(estimateTokens("abcd")).toBe(1);
    expect(estimateTokens("a".repeat(400))).toBe(100);
  });

  it("A11: tokens a provider does not report are estimated and marked estimated", async () => {
    const budget = new ModelBudget();
    const { impl } = fakeFetch(async () => geminiOk('{"a":1}')); // no usageMetadata
    const chain = createProviderTextChain({ geminiKey: "g", fetchImpl: impl }, { consent: true }, budget);
    await chain.ask(task);
    const usage = budget.usage();
    expect(usage.estimatedTokens).toBeGreaterThan(0);
    expect(usage.measuredTokens).toBe(0);
    expect(usage.totalTokens).toBe(usage.estimatedTokens);
  });
});
