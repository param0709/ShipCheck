import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";

import {
  CSRF_HEADER,
  SESSION_COOKIE,
  buildServer,
  InMemorySessionRevocations,
  createLogger,
  inviteCodeVerifier,
  InMemoryEvidenceStore,
  InMemoryRunStore,
  Orchestrator,
  RecordingDispatcher,
  PlanningBudgets,
} from "@shipcheck/agent";

/**
 * §2A / §12A — a run's external-planning allowance cannot be reset by issuing
 * fresh HTTP planning requests.
 *
 * Before this change each /api/intent and /api/assistant request built its own
 * ModelBudget, so a client could reset the whole allowance simply by asking
 * again. Now one budget is held per owner on the server and every request draws
 * on it. These tests prove the registry itself behaves (unit) and that the real
 * route enforces it end to end against a controlled provider (integration).
 */

const quiet = createLogger("error", {}, () => undefined);
const SECRET = "planning-budget-session-secret-long-enough";
const CODE_A = "planning-invite-code-aaa";
const CODE_B = "planning-invite-code-bbb";

const GEMINI_TEXT = (text: string): Response =>
  new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

function service(planningBudgets: PlanningBudgets) {
  const calls: { url: string; body: unknown }[] = [];
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const body: unknown = init?.body === undefined ? null : JSON.parse(String(init.body));
    calls.push({ url: String(input), body });
    // A valid, bounded proposal every time: the point under test is the budget,
    // not the content.
    return GEMINI_TEXT('{"intent":"navigate","controls":[]}');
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
      identity: inviteCodeVerifier([
        createHash("sha256").update(CODE_A, "utf8").digest("hex"),
        createHash("sha256").update(CODE_B, "utf8").digest("hex"),
      ]),
      sessionSecret: SECRET,
      sessions: new InMemorySessionRevocations(),
      sessionHours: 2,
      cookieSecure: false,
      log: quiet,
      providers: { geminiKey: "test-key", fetchImpl: fetchImpl as unknown as typeof fetch },
      describe: () => ({}),
      planningBudgets,
    },
    health: () => ({ status: "ok", service: "shipcheck-cloud", runtime: "cloud" }),
  });
  return { ...built, calls };
}

/** Signs in with a code and returns the cookie + CSRF for that owner. */
async function signIn(
  built: ReturnType<typeof service>,
  code: string,
): Promise<{ cookie: string; csrf: string }> {
  const signedIn = await built.app.inject({ method: "POST", url: "/api/auth/session", payload: { credential: code } });
  expect(signedIn.statusCode).toBe(200);
  const cookies = signedIn.headers["set-cookie"] as string[];
  const cookie = (cookies.find((value) => value.startsWith(`${SESSION_COOKIE}=`)) ?? "").split(";")[0] ?? "";
  const csrf = (signedIn.json() as { csrf: string }).csrf;
  return { cookie, csrf };
}

async function plan(
  built: ReturnType<typeof service>,
  who: { cookie: string; csrf: string },
): Promise<{ status: number; kind: string }> {
  const answer = await built.app.inject({
    method: "POST",
    url: "/api/intent",
    headers: { cookie: who.cookie, [CSRF_HEADER]: who.csrf, "content-type": "application/json" },
    payload: {
      request: { requirement: "Reach the events area", expected: "The events area opens", permitted: ["navigate"] },
      consent: true,
    },
  });
  const body = answer.json() as { kind?: string };
  return { status: answer.statusCode, kind: body.kind ?? "" };
}

describe("the per-owner planning budget registry", () => {
  it("hands one owner the same budget across requests, so draws accumulate", () => {
    const budgets = new PlanningBudgets({ limits: { maxExternalCalls: 3, maxExternalTokens: 100_000 } });
    const first = budgets.for("owner-1");
    const again = budgets.for("owner-1");
    expect(again).toBe(first);
    // A reservation on the shared object is visible on the next lookup.
    first.reserve({ promptTokens: 10, maxOutputTokens: 10 });
    expect(budgets.for("owner-1").usage().refusals).toBe(0);
    expect(budgets.for("owner-1")).toBe(first);
  });

  it("gives different owners independent budgets", () => {
    const budgets = new PlanningBudgets({ limits: { maxExternalCalls: 1, maxExternalTokens: 100_000 } });
    const a = budgets.for("owner-a");
    const b = budgets.for("owner-b");
    expect(a).not.toBe(b);
    // Spend owner-a's single call; owner-b is untouched.
    a.reserve({ promptTokens: 10, maxOutputTokens: 10 })?.settle?.({ provider: "gemini", kind: "text" });
    expect(a.exhausted).toBe(true);
    expect(b.exhausted).toBe(false);
  });

  it("starts a fresh allowance only after a full window of silence", () => {
    let clock = 1_000;
    const budgets = new PlanningBudgets({
      limits: { maxExternalCalls: 5, maxExternalTokens: 100_000 },
      windowMs: 1_000,
      now: () => clock,
    });
    const first = budgets.for("owner");
    clock += 500; // still inside the window
    expect(budgets.for("owner")).toBe(first);
    clock += 1_001; // a full window has now passed with the last touch at +500
    expect(budgets.for("owner")).not.toBe(first);
  });
});

describe("the planning route enforces the shared allowance (§12A)", () => {
  it("cannot be reset by issuing fresh requests", async () => {
    // A tiny allowance: two provider attempts for this owner, whatever the
    // request count. A long window so nothing resets mid-test.
    const budgets = new PlanningBudgets({
      limits: { maxExternalCalls: 2, maxExternalTokens: 1_000_000 },
      windowMs: 60_000,
    });
    const built = service(budgets);
    const owner = await signIn(built, CODE_A);

    const results = [];
    for (let i = 0; i < 5; i += 1) results.push(await plan(built, owner));

    // The provider was asked at most the allowance, never once per request.
    expect(built.calls.length).toBe(2);
    // The first two requests reached a provider; the rest were served
    // deterministically because the shared budget was already spent.
    expect(results.filter((r) => r.kind === "answer").length).toBe(2);
    expect(results.filter((r) => r.kind === "unavailable").length).toBe(3);
    // Every request was accepted (200) — the cap is a planning fallback, not an
    // error the person sees.
    expect(results.every((r) => r.status === 200)).toBe(true);
    await built.app.close();
  });

  it("keeps each owner's allowance independent", async () => {
    const budgets = new PlanningBudgets({
      limits: { maxExternalCalls: 1, maxExternalTokens: 1_000_000 },
      windowMs: 60_000,
    });
    const built = service(budgets);
    const ownerA = await signIn(built, CODE_A);
    const ownerB = await signIn(built, CODE_B);

    // Owner A spends their single call.
    expect((await plan(built, ownerA)).kind).toBe("answer");
    expect((await plan(built, ownerA)).kind).toBe("unavailable");
    // Owner B still has their own, untouched allowance.
    expect((await plan(built, ownerB)).kind).toBe("answer");
    expect(built.calls.length).toBe(2);
    await built.app.close();
  });
});
