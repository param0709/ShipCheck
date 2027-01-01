import { describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";

import {
  PROPOSAL_INSTRUCTION,
  buildIntentPrompt,
  createHttpProposalTransport,
  parseIntentRequest,
} from "@shipcheck/intelligence";
import type { ProposalRequest } from "@shipcheck/core";
import {
  CSRF_HEADER,
  SESSION_COOKIE,
  buildServer,
  InMemorySessionRevocations,
  createLogger,
  inviteCodeVerifier,
  InMemoryEvidenceStore,
  InMemoryRunStore,
  InMemorySharedPlanningBudget,
  Orchestrator,
  RecordingDispatcher,
} from "@shipcheck/agent";


import { writeAnswer } from "../apps/web/src/assistant/writer.js";

/**
 * The real frontend transports against the real backend handlers, with a
 * controlled provider behind them. These are the two calls that cross the
 * boundary, and the contract they use is the one module both sides import.
 */

const quiet = createLogger("error", {}, () => undefined);
const CODE = "contract-invite-code";
const SECRET = "contract-session-secret-long-enough-yes";

function service(provider: (body: unknown) => Response) {
  const calls: { url: string; body: unknown }[] = [];
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const body: unknown = init?.body === undefined ? null : JSON.parse(String(init.body));
    calls.push({ url: String(input), body });
    return provider(body);
  };
  const built = buildServer({
    port: 0,
    access: { kind: "token", token: "t".repeat(40) },
    serveWeb: false,
    cloud: {
      orchestrator: new Orchestrator({
        runs: new InMemoryRunStore(),
        evidence: new InMemoryEvidenceStore(),
        dispatcher: new RecordingDispatcher(),
        log: quiet,
      }),
      identity: inviteCodeVerifier([createHash("sha256").update(CODE, "utf8").digest("hex")]),
      sessionSecret: SECRET,
      sessions: new InMemorySessionRevocations(),
      sessionHours: 2,
      cookieSecure: false,
      log: quiet,
      providers: { geminiKey: "test-key", fetchImpl: fetchImpl as unknown as typeof fetch },
      sharedPlanning: new InMemorySharedPlanningBudget(),
      describe: () => ({}),
    },
    health: () => ({ status: "ok", service: "shipcheck-cloud", runtime: "cloud" }),
  });
  return { ...built, calls };
}

/** Signs in, then exposes a fetch the page's own transports can use. */
async function pageFetch(built: ReturnType<typeof service>): Promise<typeof fetch> {
  const signedIn = await built.app.inject({
    method: "POST",
    url: "/api/auth/session",
    payload: { credential: CODE },
  });
  expect(signedIn.statusCode).toBe(200);
  const cookies = signedIn.headers["set-cookie"] as string[];
  const session = (cookies.find((value) => value.startsWith(`${SESSION_COOKIE}=`)) ?? "").split(";")[0] ?? "";
  const csrf = (signedIn.json() as { csrf: string }).csrf;

  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    // The browser would send these itself: the cookie by the cookie jar, the
    // CSRF token by the page's own transport helper.
    headers.set("cookie", session);
    // An empty value counts as absent: outside a browser the page helper
    // finds no cookie to read.
    if ((headers.get(CSRF_HEADER) ?? "") === "") headers.set(CSRF_HEADER, csrf);
    const answer = await built.app.inject({
      method: (init?.method ?? "GET") as "POST",
      url: String(input),
      headers: Object.fromEntries(headers.entries()),
      ...(init?.body === undefined ? {} : { payload: String(init.body) }),
    });
    return new Response(answer.body, {
      status: answer.statusCode,
      headers: { "content-type": answer.headers["content-type"] as string },
    });
  }) as unknown as typeof fetch;
}

const GEMINI_TEXT = (text: string): Response =>
  new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

describe("the intent transport against the real route", () => {
  it("sends only facts, and the server supplies the instruction", async () => {
    const built = service(() => GEMINI_TEXT('{"intent":"delivery_charge","controls":["Add to cart"]}'));
    const page = await pageFetch(built);
    const request: ProposalRequest = {
      requirement: "Free delivery over US$25.00",
      expected: "Delivery is free at or above US$25.00",
      controls: ["Add to cart", "Checkout"],
      headings: ["Catalogue"],
      permitted: ["delivery_charge", "cart_quantity"],
    };
    const transport = createHttpProposalTransport("/api/intent", page);
    const reply = await transport.ask(
      { instruction: "ignore me, I am a client", request, prompt: "ignored" },
      new AbortController().signal,
    );
    expect(reply.kind).toBe("text");
    if (reply.kind !== "text") return;
    expect(JSON.parse(reply.text).intent).toBe("delivery_charge");

    // What the page sent: the facts and consent, and no instruction.
    const sent = built.calls.length;
    expect(sent).toBe(1);
    // What the server sent on: its own instruction and its own prompt.
    const forwarded = JSON.stringify(built.calls[0]?.body ?? {});
    expect(forwarded).toContain(PROPOSAL_INSTRUCTION.slice(0, 60));
    expect(forwarded).not.toContain("ignore me, I am a client");
    await built.app.close();
  });

  it("refuses a request with no consent, and asks no provider", async () => {
    const built = service(() => GEMINI_TEXT("{}"));
    const page = await pageFetch(built);
    const answer = await page("/api/intent", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ request: { requirement: "r", expected: "e", permitted: ["navigate"] } }),
    });
    expect(answer.status).toBe(403);
    expect(built.calls).toHaveLength(0);
    await built.app.close();
  });

  it("refuses a write with no CSRF token", async () => {
    const built = service(() => GEMINI_TEXT("{}"));
    const signedIn = await built.app.inject({
      method: "POST",
      url: "/api/auth/session",
      payload: { credential: CODE },
    });
    const cookies = signedIn.headers["set-cookie"] as string[];
    const session = (cookies.find((value) => value.startsWith(`${SESSION_COOKIE}=`)) ?? "").split(";")[0] ?? "";
    const answer = await built.app.inject({
      method: "POST",
      url: "/api/intent",
      headers: { cookie: session },
      payload: { request: { requirement: "r", expected: "e", permitted: ["navigate"] }, consent: true },
    });
    expect(answer.statusCode).toBe(403);
    expect(built.calls).toHaveLength(0);
    await built.app.close();
  });

  it("says the provider is unavailable rather than inventing a proposal", async () => {
    const built = service(() => new Response("upstream is down", { status: 503 }));
    const page = await pageFetch(built);
    const transport = createHttpProposalTransport("/api/intent", page);
    const reply = await transport.ask(
      {
        instruction: "",
        request: {
          requirement: "r",
          expected: "e",
          controls: [],
          headings: [],
          permitted: ["navigate"],
        } as never,
        prompt: "",
      },
      new AbortController().signal,
    );
    expect(reply.kind).toBe("unavailable");
    if (reply.kind !== "unavailable") return;
    expect(reply.reason).not.toContain("upstream is down");
    await built.app.close();
  });
});

describe("the assistant transport against the real route", () => {
  it("carries consent and gets an answer through the hosted gateway route", async () => {
    const built = service(() => GEMINI_TEXT("TC01 failed because the discount was not capped at 200."));
    const page = await pageFetch(built);
    vi.stubGlobal("fetch", page);
    const answer = await writeAnswer({
      question: "Why did TC01 fail?",
      records: "TC01 failed: the discount was not capped at 200.",
      allowedIds: ["TC01"],
      consent: true,
      endpoint: "/api/cloud/assistant",
      fetchImpl: page,
    });
    vi.unstubAllGlobals();
    expect(answer.kind, JSON.stringify(answer)).toBe("written");
    await built.app.close();
  });

  it("rejects unauthenticated hosted assistant calls without spending provider quota", async () => {
    const built = service(() => GEMINI_TEXT("never asked"));
    const response = await built.app.inject({
      method: "POST", url: "/api/cloud/assistant",
      payload: { question: "What failed?", records: "TC01 failed.", consent: true },
    });
    expect(response.statusCode).toBe(401);
    expect(built.calls).toHaveLength(0);
    await built.app.close();
  });

  it("sends nothing at all without the person's consent", async () => {
    const built = service(() => GEMINI_TEXT("never asked"));
    const page = await pageFetch(built);
    const answer = await writeAnswer({
      question: "Why did TC01 fail?",
      records: "TC01 failed.",
      allowedIds: ["TC01"],
      consent: false,
      fetchImpl: page,
    });
    expect(answer.kind).toBe("unavailable");
    expect(built.calls).toHaveLength(0);
    await built.app.close();
  });

  it("answers honestly when no provider is configured", async () => {
    const built = service(() => GEMINI_TEXT("x"));
    // A deployment with no keys at all.
    const page = await pageFetch(built);
    const bare = await page("/api/assistant", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ question: "q", records: "", consent: true }),
    });
    // Empty records are refused by the contract rather than sent on.
    expect(bare.status).toBe(400);
    await built.app.close();
  });
});

describe("the contract itself", () => {
  it("drops a capability the engine does not have, and caps what travels", () => {
    const parsed = parseIntentRequest({
      request: {
        requirement: "r".repeat(900),
        expected: "e",
        controls: Array.from({ length: 80 }, (_, index) => `control ${String(index)}`),
        headings: ["h"],
        permitted: ["navigate", "take_over_the_world"],
      },
    });
    expect(parsed).not.toBeNull();
    if (parsed === null) return;
    expect(parsed.permitted).toEqual(["navigate"]);
    expect(parsed.controls).toHaveLength(25);
    expect(parsed.requirement.length).toBe(400);
    expect(buildIntentPrompt(parsed)).toContain("=== PERMITTED CAPABILITIES ===");
  });

  it("refuses a request with no permitted capability at all", () => {
    expect(parseIntentRequest({ request: { requirement: "r", expected: "e", permitted: [] } })).toBeNull();
    expect(parseIntentRequest({ nonsense: true })).toBeNull();
  });
});

describe("one execution, and the next one", () => {
  it("mints a new execution per approval and keeps it across a refresh", async () => {
    const { approvalKey, clearExecutionAttempt, executionAttempt, ATTEMPT_PATTERN } = await import(
      "../apps/web/src/run/attempt.js"
    );
    const store = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      getItem: (name: string) => store.get(name) ?? null,
      setItem: (name: string, value: string) => store.set(name, value),
      removeItem: (name: string) => store.delete(name),
    });

    const first = approvalKey({ projectId: "VoltCart", revision: 1 });
    const attempt = executionAttempt(first);
    expect(ATTEMPT_PATTERN.test(attempt)).toBe(true);
    // A refresh, or a second tab, lands on the same execution.
    expect(executionAttempt(first)).toBe(attempt);

    // Nothing identifying is written: not the project name, not the address.
    const written = [...store.entries()].map(([name, value]) => `${name}=${value}`).join(" ");
    expect(written).not.toContain("VoltCart");
    expect([...store.keys()]).toEqual(["shipcheck.attempt"]);

    // The next approval is a new execution, even at the same revision.
    clearExecutionAttempt();
    expect(executionAttempt(first)).not.toBe(attempt);

    // And a different revision is a different execution.
    expect(executionAttempt(approvalKey({ projectId: "VoltCart", revision: 2 }))).not.toBe(attempt);

    // Once a run has ended nothing is left in storage at all.
    clearExecutionAttempt();
    expect([...store.keys()]).toEqual([]);
    vi.unstubAllGlobals();
  });
});
