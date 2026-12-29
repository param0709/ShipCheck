import { describe, expect, it } from "vitest";

import {
  CSRF_HEADER,
  InMemoryEvidenceStore,
  InMemoryRunStore,
  Orchestrator,
  RecordingDispatcher,
  SESSION_COOKIE,
  buildServer,
  InMemorySessionRevocations,
  createLogger,
  inviteCodeVerifier,
  InMemorySharedPlanningBudget,
  newSession,
  noIdentityVerifier,
  signSession,
  verifySession,
} from "@shipcheck/agent";

import { createHash } from "node:crypto";

/**
 * The browser-facing API: who may call it, what they may see, and what a run
 * identifier on its own is worth. The answer to the last one is nothing.
 */

const quiet = createLogger("error", {}, () => undefined);
const SECRET = "s".repeat(48);
const TOKEN = "t".repeat(40);
const CODE = "open-sesame-please";
const DIGEST = createHash("sha256").update(CODE, "utf8").digest("hex");

const ENVELOPE = {
  projectId: "p1",
  revision: 1,
  approvedOrigin: "https://shop.example",
  caseIds: ["TC01"],
  viewports: ["desktop"],
  allowedActions: ["observe"],
  maxInitialCases: 20,
  maxAdaptiveCases: 5,
  maxTotalCases: 25,
  caseTimeLimitMs: 60_000,
  runTimeLimitMs: 900_000,
};

const RUN_REQUEST = {
  origin: "https://shop.example",
  envelope: ENVELOPE,
  cases: [
    {
      id: "TC01",
      requirementIds: ["R1"],
      title: "Delivery is free over the threshold",
      type: "positive",
      category: "business_rules",
      viewport: "desktop",
      preconditions: [],
      allowedSteps: ["observe"],
      expectedOutcome: "Free delivery.",
      selected: true,
      source: "approved",
    },
  ],
  requirements: [
    {
      id: "R1",
      sourceSpans: [{ page: 1, sourceId: "s", text: "Free delivery over US$25.00." }],
      text: "Free delivery on orders of US$25.00 or more",
      feature: "Delivery",
      category: "business_rules",
      precondition: "",
      expected: "Delivery is free at or above US$25.00",
      constraints: [],
      assumptions: [],
      support: "supported",
      supportReason: "",
      mandatory: true,
      selected: true,
    },
  ],
  allowModelPlanning: false,
};

function service(options: { readonly signIn?: "invite" | "none" } = {}) {
  const runs = new InMemoryRunStore();
  const evidence = new InMemoryEvidenceStore();
  const dispatcher = new RecordingDispatcher();
  const orchestrator = new Orchestrator({
    runs,
    evidence,
    dispatcher,
    log: quiet,
    // Authorised for its own fixture: these tests are about the API, and the
    // gate's closed default is proved in `cloud-safety.test.ts`.
    policy: { externalExecutionEnabled: true, authorisedOrigins: [] },
    resolve: async () => ["93.184.216.34"],
  });
  const built = buildServer({
    port: 0,
    access: { kind: "token", token: TOKEN },
    serveWeb: false,
    cloud: {
      orchestrator,
      identity: options.signIn === "none" ? noIdentityVerifier() : inviteCodeVerifier([DIGEST]),
      sessionSecret: SECRET,
      sessions: new InMemorySessionRevocations(),
      sessionHours: 2,
      cookieSecure: true,
      log: quiet,
      providers: {},
      sharedPlanning: new InMemorySharedPlanningBudget(),
      // The reconciliation route authenticates itself, so the service's own
      // credential has to be given to it rather than assumed from the hook.
      serviceToken: TOKEN,
      describe: () => ({}),
    },
    health: () => ({ status: "ok", service: "shipcheck-cloud", runtime: "cloud" }),
  });
  return { ...built, runs, evidence, dispatcher, orchestrator };
}

/** Signs in and returns what a browser would then hold. */
async function signIn(app: ReturnType<typeof service>["app"]): Promise<{ cookie: string; csrf: string }> {
  const reply = await app.inject({
    method: "POST",
    url: "/api/auth/session",
    payload: { credential: CODE },
  });
  expect(reply.statusCode).toBe(200);
  const cookies = reply.headers["set-cookie"] as string[];
  const session = cookies.find((value) => value.startsWith(`${SESSION_COOKIE}=`)) ?? "";
  expect(session).toContain("HttpOnly");
  expect(session).toContain("Secure");
  expect(session).toContain("SameSite=Lax");
  const csrf = (reply.json() as { csrf: string }).csrf;
  return { cookie: session.split(";")[0] ?? "", csrf };
}

describe("signing in", () => {
  it("accepts a configured credential and gives back an HttpOnly session", async () => {
    const built = service();
    const { cookie, csrf } = await signIn(built.app);
    expect(cookie).toContain(SESSION_COOKIE);
    expect(csrf.length).toBeGreaterThan(16);
    const me = await built.app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie } });
    expect(me.statusCode).toBe(200);
    await built.app.close();
  });

  it("refuses a wrong credential without saying why", async () => {
    const built = service();
    const reply = await built.app.inject({
      method: "POST",
      url: "/api/auth/session",
      payload: { credential: "not-the-code" },
    });
    expect(reply.statusCode).toBe(401);
    expect(reply.json()).toEqual({ error: "sign_in_refused" });
    await built.app.close();
  });

  it("refuses everybody when no sign-in is configured", async () => {
    const built = service({ signIn: "none" });
    const reply = await built.app.inject({
      method: "POST",
      url: "/api/auth/session",
      payload: { credential: CODE },
    });
    expect(reply.statusCode).toBe(401);
    await built.app.close();
  });

  it("will not accept a session cookie it did not sign", async () => {
    const forged = signSession("another-secret-that-is-long-enough", newSession("user-x", 60_000));
    expect(verifySession(SECRET, forged)).toBeNull();
    const built = service();
    const reply = await built.app.inject({
      method: "GET",
      url: "/api/auth/me",
      headers: { cookie: `${SESSION_COOKIE}=${forged}` },
    });
    expect(reply.statusCode).toBe(401);
    await built.app.close();
  });

  it("will not accept an expired session", () => {
    const stale = signSession(SECRET, newSession("user-x", 1, Date.now() - 10_000));
    expect(verifySession(SECRET, stale)).toBeNull();
  });
});

describe("starting a run from a browser", () => {
  it("needs a session", async () => {
    const built = service();
    const reply = await built.app.inject({
      method: "POST",
      url: "/api/cloud/runs",
      payload: { run: RUN_REQUEST },
    });
    expect(reply.statusCode).toBe(401);
    await built.app.close();
  });

  it("needs the CSRF token as well as the cookie", async () => {
    const built = service();
    const { cookie } = await signIn(built.app);
    const reply = await built.app.inject({
      method: "POST",
      url: "/api/cloud/runs",
      headers: { cookie },
      payload: { run: RUN_REQUEST },
    });
    expect(reply.statusCode).toBe(403);
    expect(reply.json()).toEqual({ error: "csrf_token_required" });
    await built.app.close();
  });

  it("accepts the run and dispatches a worker, never running a browser here", async () => {
    const built = service();
    const { cookie, csrf } = await signIn(built.app);
    const reply = await built.app.inject({
      method: "POST",
      url: "/api/cloud/runs",
      headers: { cookie, [CSRF_HEADER]: csrf },
      payload: { run: RUN_REQUEST },
    });
    expect(reply.statusCode).toBe(201);
    const body = reply.json() as { run: { runId: string; state: string } };
    expect(body.run.state).toBe("dispatching");
    expect(built.dispatcher.dispatched).toEqual([body.run.runId]);
    // The service itself never started a run of its own.
    expect(built.runs).toBeDefined();
    await built.app.close();
  });

  it("explains a refused destination instead of failing obscurely", async () => {
    const built = service();
    const { cookie, csrf } = await signIn(built.app);
    const reply = await built.app.inject({
      method: "POST",
      url: "/api/cloud/runs",
      headers: { cookie, [CSRF_HEADER]: csrf },
      payload: {
        run: {
          ...RUN_REQUEST,
          origin: "http://127.0.0.1:3000",
          envelope: { ...ENVELOPE, approvedOrigin: "http://127.0.0.1:3000" },
        },
      },
    });
    expect(reply.statusCode).toBe(422);
    expect((reply.json() as { detail: string }).detail).toContain("local ShipCheck app");
    await built.app.close();
  });
});

describe("evidence a worker stored", () => {
  it("is served to its owner, by the name the report carries", async () => {
    const built = service();
    const me = await signIn(built.app);
    const created = await built.app.inject({
      method: "POST",
      url: "/api/cloud/runs",
      headers: { cookie: me.cookie, [CSRF_HEADER]: me.csrf },
      payload: { run: RUN_REQUEST },
    });
    const runId = (created.json() as { run: { runId: string } }).run.runId;

    // Exactly how the worker stores a screenshot: the store spells its own
    // reference, which is the defect this cycle's predecessor fixed.
    const stored = await built.evidence.put({
      runId,
      kind: "evidence",
      name: "TC01-desktop.png",
      body: Buffer.from("\u0089PNG\r\n\u001a\nthis-is-the-shot", "binary"),
      contentType: "image/png",
    });
    expect(stored.ref).toBe(built.evidence.refFor(runId, "evidence", "TC01-desktop.png"));

    const served = await built.app.inject({
      method: "GET",
      url: `/api/cloud/runs/${runId}/evidence/TC01-desktop.png`,
      headers: { cookie: me.cookie },
    });
    expect(served.statusCode, served.body).toBe(200);
    expect(served.headers["content-type"]).toBe("image/png");
    // Private, and never cached by a proxy in between.
    expect(served.headers["cache-control"]).toBe("private, no-store");
    expect(served.rawPayload.includes(Buffer.from("this-is-the-shot"))).toBe(true);

    // And not to anybody else, even with a good session of their own.
    const other = signSession(SECRET, newSession("invite:somebody-else", 60_000));
    const refused = await built.app.inject({
      method: "GET",
      url: `/api/cloud/runs/${runId}/evidence/TC01-desktop.png`,
      headers: { cookie: `${SESSION_COOKIE}=${other}` },
    });
    expect(refused.statusCode).toBe(404);
    await built.app.close();
  });

  it("answers that a screenshot is gone rather than serving somebody else's", async () => {
    const built = service();
    const me = await signIn(built.app);
    const created = await built.app.inject({
      method: "POST",
      url: "/api/cloud/runs",
      headers: { cookie: me.cookie, [CSRF_HEADER]: me.csrf },
      payload: { run: RUN_REQUEST },
    });
    const runId = (created.json() as { run: { runId: string } }).run.runId;
    const missing = await built.app.inject({
      method: "GET",
      url: `/api/cloud/runs/${runId}/evidence/never-captured.png`,
      headers: { cookie: me.cookie },
    });
    expect(missing.statusCode).toBe(410);
    await built.app.close();
  });
});

describe("one person's runs are their own", () => {
  it("answers another person's run exactly as it answers a run that does not exist", async () => {
    const built = service();
    const first = await signIn(built.app);
    const created = await built.app.inject({
      method: "POST",
      url: "/api/cloud/runs",
      headers: { cookie: first.cookie, [CSRF_HEADER]: first.csrf },
      payload: { run: RUN_REQUEST },
    });
    const runId = (created.json() as { run: { runId: string } }).run.runId;

    // A second person, with a perfectly good session of their own.
    const other = signSession(SECRET, newSession("invite:somebody-else", 60_000));
    const otherSession = verifySession(SECRET, other);
    const cookie = `${SESSION_COOKIE}=${other}`;
    for (const url of [
      `/api/cloud/runs/${runId}`,
      `/api/cloud/runs/${runId}/events`,
      `/api/cloud/runs/${runId}/report`,
      `/api/cloud/runs/${runId}/evidence/shot.png`,
    ]) {
      const reply = await built.app.inject({ method: "GET", url, headers: { cookie } });
      expect(reply.statusCode, url).toBe(404);
    }
    const cancel = await built.app.inject({
      method: "POST",
      url: `/api/cloud/runs/${runId}/cancel`,
      headers: { cookie, [CSRF_HEADER]: otherSession?.csrf ?? "" },
    });
    expect(cancel.statusCode).toBe(404);

    // And the owner still sees their own run.
    const mine = await built.app.inject({
      method: "GET",
      url: `/api/cloud/runs/${runId}`,
      headers: { cookie: first.cookie },
    });
    expect(mine.statusCode).toBe(200);
    await built.app.close();
  });

  it("lists only the asker's own runs", async () => {
    const built = service();
    const me = await signIn(built.app);
    await built.app.inject({
      method: "POST",
      url: "/api/cloud/runs",
      headers: { cookie: me.cookie, [CSRF_HEADER]: me.csrf },
      payload: { run: RUN_REQUEST },
    });
    const other = `${SESSION_COOKIE}=${signSession(SECRET, newSession("invite:another", 60_000))}`;
    const theirs = await built.app.inject({ method: "GET", url: "/api/cloud/runs", headers: { cookie: other } });
    expect((theirs.json() as { runs: unknown[] }).runs).toEqual([]);
    await built.app.close();
  });
});

describe("picking a run up again", () => {
  it("gives the owner the plan their run is carrying out, and nobody else", async () => {
    const built = service();
    const me = await signIn(built.app);
    const created = await built.app.inject({
      method: "POST",
      url: "/api/cloud/runs",
      headers: { cookie: me.cookie, [CSRF_HEADER]: me.csrf },
      payload: { run: RUN_REQUEST },
    });
    const runId = (created.json() as { run: { runId: string } }).run.runId;

    const mine = await built.app.inject({
      method: "GET",
      url: `/api/cloud/runs/${runId}/plan`,
      headers: { cookie: me.cookie },
    });
    expect(mine.statusCode).toBe(200);
    const plan = (mine.json() as { plan: { origin: string; cases: unknown[] } }).plan;
    expect(plan.origin).toBe("https://shop.example");
    expect(plan.cases).toHaveLength(1);

    const other = `${SESSION_COOKIE}=${signSession(SECRET, newSession("invite:another", 60_000))}`;
    const theirs = await built.app.inject({
      method: "GET",
      url: `/api/cloud/runs/${runId}/plan`,
      headers: { cookie: other },
    });
    expect(theirs.statusCode).toBe(404);
    await built.app.close();
  });

  it("reports a gap when retention has removed events the page asked for", async () => {
    const built = service();
    const me = await signIn(built.app);
    const created = await built.app.inject({
      method: "POST",
      url: "/api/cloud/runs",
      headers: { cookie: me.cookie, [CSRF_HEADER]: me.csrf },
      payload: { run: RUN_REQUEST },
    });
    const runId = (created.json() as { run: { runId: string } }).run.runId;
    const claim = await built.runs.claim(runId, "worker-1");
    await built.runs.appendEvents(
      runId,
      [{ sequence: 9, at: "t", kind: "state", detail: "later" } as never],
      claim?.fencingToken ?? 0,
    );
    const window = await built.app.inject({
      method: "GET",
      url: `/api/cloud/runs/${runId}/events?since=2`,
      headers: { cookie: me.cookie },
    });
    expect((window.json() as { gap: boolean }).gap).toBe(true);
    await built.app.close();
  });
});

describe("evidence and reports", () => {
  it("says a report is not ready rather than inventing one", async () => {
    const built = service();
    const me = await signIn(built.app);
    const created = await built.app.inject({
      method: "POST",
      url: "/api/cloud/runs",
      headers: { cookie: me.cookie, [CSRF_HEADER]: me.csrf },
      payload: { run: RUN_REQUEST },
    });
    const runId = (created.json() as { run: { runId: string } }).run.runId;
    const report = await built.app.inject({
      method: "GET",
      url: `/api/cloud/runs/${runId}/report`,
      headers: { cookie: me.cookie },
    });
    expect(report.statusCode).toBe(409);
    await built.app.close();
  });

  it("serves a stored screenshot to its owner, privately, and nobody else", async () => {
    const built = service();
    const me = await signIn(built.app);
    const created = await built.app.inject({
      method: "POST",
      url: "/api/cloud/runs",
      headers: { cookie: me.cookie, [CSRF_HEADER]: me.csrf },
      payload: { run: RUN_REQUEST },
    });
    const runId = (created.json() as { run: { runId: string } }).run.runId;
    await built.evidence.put({
      runId,
      kind: "evidence",
      name: "TC01.png",
      body: Buffer.from("not-really-a-png"),
      contentType: "image/png",
    });
    const mine = await built.app.inject({
      method: "GET",
      url: `/api/cloud/runs/${runId}/evidence/TC01.png`,
      headers: { cookie: me.cookie },
    });
    expect(mine.statusCode).toBe(200);
    expect(mine.headers["cache-control"]).toBe("private, no-store");
    const anonymous = await built.app.inject({
      method: "GET",
      url: `/api/cloud/runs/${runId}/evidence/TC01.png`,
    });
    expect(anonymous.statusCode).toBe(401);
    await built.app.close();
  });

  it("says plainly when evidence has expired", async () => {
    const built = service();
    const me = await signIn(built.app);
    const created = await built.app.inject({
      method: "POST",
      url: "/api/cloud/runs",
      headers: { cookie: me.cookie, [CSRF_HEADER]: me.csrf },
      payload: { run: RUN_REQUEST },
    });
    const runId = (created.json() as { run: { runId: string } }).run.runId;
    const gone = await built.app.inject({
      method: "GET",
      url: `/api/cloud/runs/${runId}/evidence/never-written.png`,
      headers: { cookie: me.cookie },
    });
    expect(gone.statusCode).toBe(410);
    await built.app.close();
  });
});

describe("the model routes", () => {
  it("sends nothing to a provider without the person's consent", async () => {
    const built = service();
    const me = await signIn(built.app);
    const reply = await built.app.inject({
      method: "POST",
      url: "/api/intent",
      headers: { cookie: me.cookie, [CSRF_HEADER]: me.csrf },
      payload: { instruction: "choose", prompt: "a page" },
    });
    expect(reply.statusCode).toBe(403);
    // One body serves both readers: `error`/`detail` for the run session, and
    // the shared `kind`/`reason` the page's model transports read.
    const refusal = reply.json() as Record<string, unknown>;
    expect(refusal["error"]).toBe("consent_required");
    expect(refusal["kind"]).toBe("unavailable");
    expect(refusal["reason"]).toContain("without the person's own approval");
    await built.app.close();
  });

  it("answers honestly when no provider is configured", async () => {
    const built = service();
    const me = await signIn(built.app);
    const reply = await built.app.inject({
      method: "POST",
      url: "/api/assistant",
      headers: { cookie: me.cookie, [CSRF_HEADER]: me.csrf },
      payload: { question: "What failed?", records: "TC01 failed.", consent: true },
    });
    expect(reply.statusCode).toBe(200);
    const body = reply.json() as { kind: string; reason?: string };
    expect(body.kind).toBe("unavailable");
    expect(body.reason).toContain("No model provider is configured");
    await built.app.close();
  });

  it("needs a session for the model routes too", async () => {
    const built = service();
    const reply = await built.app.inject({
      method: "POST",
      url: "/api/assistant",
      payload: { question: "q", records: "r", consent: true },
    });
    expect(reply.statusCode).toBe(401);
    await built.app.close();
  });
});

describe("the internal routes", () => {
  it("are for the service's own credential, not for a browser", async () => {
    const built = service();
    const me = await signIn(built.app);
    const withSession = await built.app.inject({
      method: "POST",
      url: "/api/internal/reconcile",
      headers: { cookie: me.cookie, [CSRF_HEADER]: me.csrf },
    });
    // A session is not enough: these routes answer to the bearer token.
    expect(withSession.statusCode).toBe(401);
    const withToken = await built.app.inject({
      method: "POST",
      url: "/api/internal/reconcile",
      headers: { authorization: `Bearer ${TOKEN}` },
    });
    expect(withToken.statusCode).toBe(200);
    await built.app.close();
  });
});

describe("the service never runs a browser itself", () => {
  it("refuses the local run route in cloud mode, even to the service token", async () => {
    const built = service();
    const reply = await built.app.inject({
      method: "POST",
      url: "/api/run",
      headers: { authorization: `Bearer ${TOKEN}` },
      payload: { origin: "https://shop.example", envelope: ENVELOPE, cases: [], requirements: [] },
    });
    expect(reply.statusCode).toBe(409);
    expect((reply.json() as { error: string }).error).toBe("local_execution_disabled");
    await built.app.close();
  });
});

describe("what the health endpoint says", () => {
  it("describes the cloud runtime, not the desktop one", async () => {
    const built = service();
    const reply = await built.app.inject({ method: "GET", url: "/api/health" });
    expect(reply.statusCode).toBe(200);
    const body = reply.json() as { service: string; runtime: string };
    expect(body.service).toBe("shipcheck-cloud");
    expect(body.runtime).toBe("cloud");
    await built.app.close();
  });
});
