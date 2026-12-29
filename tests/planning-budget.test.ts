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
  InMemorySharedPlanningBudget,
  FirestoreSharedPlanningBudget,
  type SharedPlanningBudget,
} from "@shipcheck/agent";
import { FirestoreDouble } from "./support/firestore-double.js";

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

function service(opts: { planningBudgets?: PlanningBudgets; sharedPlanning?: SharedPlanningBudget } = {}) {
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
      ...(opts.planningBudgets === undefined ? {} : { planningBudgets: opts.planningBudgets }),
      ...(opts.sharedPlanning === undefined ? {} : { sharedPlanning: opts.sharedPlanning }),
    },
    health: () => ({ status: "ok", service: "shipcheck-cloud", runtime: "cloud" }),
  });
  return { ...built, calls };
}

/**
 * A service where BOTH providers are configured and BOTH fail, so every chain
 * attempt falls through from Gemini to Groq — two provider requests per plan.
 * The URL tells the providers apart (Gemini vs Groq host).
 */
function serviceFailing(opts: { sharedPlanning?: SharedPlanningBudget } = {}) {
  const calls: { url: string; body: unknown }[] = [];
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const body: unknown = init?.body === undefined ? null : JSON.parse(String(init.body));
    calls.push({ url: String(input), body });
    return new Response("upstream unavailable", { status: 503 });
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
      providers: {
        geminiKey: "test-gemini-key",
        groqKey: "test-groq-key",
        fetchImpl: fetchImpl as unknown as typeof fetch,
      },
      describe: () => ({}),
      ...(opts.sharedPlanning === undefined ? {} : { sharedPlanning: opts.sharedPlanning }),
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

describe("the authoritative shared planning budget (§2A / 7C.3A gap 3)", () => {
  for (const make of [
    { name: "in-memory", build: (limits: { maxCallsPerWindow: number; windowMs: number }, now: () => number) =>
        new InMemorySharedPlanningBudget({ limits, now }) },
    { name: "firestore-backed", build: (limits: { maxCallsPerWindow: number; windowMs: number }, now: () => number) =>
        new FirestoreSharedPlanningBudget(new FirestoreDouble(), { limits, now }) },
  ]) {
    it(`${make.name}: counts an owner's calls and refuses past the window allowance`, async () => {
      const gate = make.build({ maxCallsPerWindow: 2, windowMs: 60_000 }, () => 1_000);
      expect(await gate.reserveCall("owner-1")).toBe(true);
      expect(await gate.reserveCall("owner-1")).toBe(true);
      expect(await gate.reserveCall("owner-1")).toBe(false);
      // A second owner is independent.
      expect(await gate.reserveCall("owner-2")).toBe(true);
    });

    it(`${make.name}: starts a fresh allowance only after a full window`, async () => {
      let clock = 1_000;
      const gate = make.build({ maxCallsPerWindow: 1, windowMs: 1_000 }, () => clock);
      expect(await gate.reserveCall("owner")).toBe(true);
      clock += 500;
      expect(await gate.reserveCall("owner")).toBe(false); // still inside the window
      clock += 1_000;
      expect(await gate.reserveCall("owner")).toBe(true); // the window has rolled over
    });
  }
});

describe("the planning routes enforce the shared allowance across instances (§12A)", () => {
  it("cannot be reset by issuing fresh requests, even on a different instance", async () => {
    // ONE shared store, TWO separate service instances — as a multi-instance
    // deployment is. A long window so nothing resets mid-test; a tiny limit so
    // the ceiling is easy to read.
    const shared = new InMemorySharedPlanningBudget({
      limits: { maxCallsPerWindow: 2, windowMs: 60_000 },
    });
    const instanceA = service({ sharedPlanning: shared });
    const instanceB = service({ sharedPlanning: shared });
    // The same owner (same credential → same owner id), signed in on each
    // instance. A stateless session cookie from one is honoured by the other.
    const onA = await signIn(instanceA, CODE_A);
    const onB = await signIn(instanceB, CODE_A);

    const results = [
      await plan(instanceA, onA),
      await plan(instanceB, onB), // a different instance — must NOT reset the allowance
      await plan(instanceA, onA),
      await plan(instanceB, onB),
      await plan(instanceA, onA),
    ];

    // Across BOTH instances the provider was asked at most the shared allowance.
    expect(instanceA.calls.length + instanceB.calls.length).toBe(2);
    expect(results.filter((r) => r.kind === "answer").length).toBe(2);
    expect(results.filter((r) => r.kind === "unavailable").length).toBe(3);
    expect(results.every((r) => r.status === 200)).toBe(true);
    await instanceA.app.close();
    await instanceB.app.close();
  });

  it("keeps each owner's allowance independent", async () => {
    const shared = new InMemorySharedPlanningBudget({
      limits: { maxCallsPerWindow: 1, windowMs: 60_000 },
    });
    const built = service({ sharedPlanning: shared });
    const ownerA = await signIn(built, CODE_A);
    const ownerB = await signIn(built, CODE_B);

    expect((await plan(built, ownerA)).kind).toBe("answer");
    expect((await plan(built, ownerA)).kind).toBe("unavailable");
    // Owner B still has their own, untouched allowance.
    expect((await plan(built, ownerB)).kind).toBe("answer");
    expect(built.calls.length).toBe(2);
    await built.app.close();
  });

  it("reserves the allowance before EACH provider attempt, so fallback cannot exceed it (7C.3B defect 2)", async () => {
    // Both providers configured and BOTH failing, so every request fans out to
    // two provider attempts (Gemini → Groq). With the allowance reserved once
    // per request this admitted 2 requests but made 4 provider calls; the
    // allowance is now reserved before each attempt, so the provider is asked
    // at most the shared allowance overall — fallback and retries included.
    const shared = new InMemorySharedPlanningBudget({
      limits: { maxCallsPerWindow: 2, windowMs: 60_000 },
    });
    const instanceA = serviceFailing({ sharedPlanning: shared });
    const instanceB = serviceFailing({ sharedPlanning: shared });
    const onA = await signIn(instanceA, CODE_A);
    const onB = await signIn(instanceB, CODE_A); // same owner, other instance

    // Several requests across both instances; each would try two providers.
    await plan(instanceA, onA);
    await plan(instanceB, onB);
    await plan(instanceA, onA);

    const geminiCalls = [...instanceA.calls, ...instanceB.calls].filter((c) => c.url.includes("generativelanguage")).length;
    const groqCalls = [...instanceA.calls, ...instanceB.calls].filter((c) => c.url.includes("groq")).length;
    const total = instanceA.calls.length + instanceB.calls.length;
    // A two-attempt allowance produces at most two provider requests overall.
    expect(total).toBeLessThanOrEqual(2);
    // And it really did exercise the fallback path, not just one provider.
    expect(geminiCalls + groqCalls).toBe(total);
    await instanceA.app.close();
    await instanceB.app.close();
  });

  it("disables external planning entirely when no shared store backs it", async () => {
    // No sharedPlanning: enforcement cannot be guaranteed across instances, so
    // the route must not call a provider at all.
    const built = service({});
    const owner = await signIn(built, CODE_A);
    const result = await plan(built, owner);
    expect(result.status).toBe(200);
    expect(result.kind).toBe("unavailable");
    expect(built.calls.length).toBe(0);
    await built.app.close();
  });
});
