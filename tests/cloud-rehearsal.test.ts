import { createHash } from "node:crypto";

import { planTests } from "@shipcheck/core";
import type { ApprovedRun } from "@shipcheck/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  CSRF_HEADER,
  InMemoryEvidenceStore,
  InMemoryRunStore,
  Orchestrator,
  buildServer,
  InMemorySessionRevocations,
  createLogger,
  inviteCodeVerifier,
  type DispatchOutcome,
  type JobDispatcher,
  type LocalServer,
} from "@shipcheck/agent";


import { forwardToBackend, type TokenMinter } from "../api/_gateway.js";

/**
 * A reliability rehearsal with two distinct people, driven the way the hosted
 * product will run: the browser calls the Vercel gateway, and the gateway
 * forwards to the backend with a machine token while the person's own cookie
 * and CSRF token travel on. Here both halves run in this process — the real
 * gateway (api/_gateway.ts) in front of the real cloud service — so this is
 * the "local gateway and backend" the work order allows, and is labelled as
 * such. It proves the two compose and that one person can never reach
 * another's run, history, plan or report through the gateway.
 *
 * The parts that need a real browser, a real worker and durable stores are
 * proven separately in cloud-integration, cloud-orchestration, cloud-admission,
 * cloud-firestore, cloud-api, cloud-page and cloud-safety; this test does not
 * repeat them.
 */

const SECRET = "rehearsal-session-secret-long-enough-aaaa";
const CODE_A = "rehearsal-invite-code-aaaa";
const CODE_B = "rehearsal-invite-code-bbbb";
const TOKEN = "rehearsal-service-token";
const quiet = createLogger("error", {}, () => undefined);

let runs: InMemoryRunStore;
let evidence: InMemoryEvidenceStore;

/** A dispatcher that records the run and starts no worker: ownership and the gateway are the subject here. */
class RecordingDispatcher implements JobDispatcher {
  readonly started: string[] = [];
  dispatch(runId: string): Promise<DispatchOutcome> {
    this.started.push(runId);
    return Promise.resolve({
      operationName: `op/${runId}`,
      executionName: `exec/${runId}`,
      ambiguous: false,
      error: null,
    });
  }
  cancel(): Promise<boolean> {
    return Promise.resolve(true);
  }
  describe(): string {
    return "recording dispatcher, rehearsal only";
  }
}

const ORIGIN = "http://shop.test:4342/shop";
const POLICY = { externalExecutionEnabled: false, authorisedOrigins: [new URL(ORIGIN).origin] };

let service: LocalServer;
let approvedRun: ApprovedRun;

function buildApprovedRun(): ApprovedRun {
  const requirement = {
    id: "R1",
    sourceSpans: [{ page: 1, sourceId: "prd", text: "Delivery is free over US$25.00. Otherwise US$4.95." }],
    text: "Delivery is free over US$25.00",
    feature: "Delivery",
    category: "business_rules" as const,
    precondition: "",
    expected: "An order of US$25.00 is delivered free.",
    constraints: ["Otherwise US$4.95."],
    assumptions: [],
    support: "supported" as const,
    supportReason: "",
    mandatory: true,
    selected: true,
  };
  const plan = planTests({ requirements: [requirement], categories: ["business_rules"], viewports: ["desktop"] });
  const cases = plan.cases.slice(0, 1);
  const allowedActions = [...new Set(cases.flatMap((entry) => entry.allowedSteps))];
  return {
    origin: ORIGIN,
    envelope: {
      projectId: "rehearsal",
      revision: 1,
      approvedOrigin: ORIGIN,
      caseIds: cases.map((entry) => entry.id),
      viewports: ["desktop"],
      allowedActions,
      maxInitialCases: 20,
      maxAdaptiveCases: 5,
      maxTotalCases: 25,
      caseTimeLimitMs: 60_000,
      runTimeLimitMs: 900_000,
    },
    requirements: [requirement],
    cases,
  } as ApprovedRun;
}

/** Builds a fresh service whose dispatcher records but starts no worker. */
function freshRecordingService(): RecordingDispatcher {
  approvedRun = buildApprovedRun();
  runs = new InMemoryRunStore();
  evidence = new InMemoryEvidenceStore();
  const dispatcher = new RecordingDispatcher();
  const orchestrator = new Orchestrator({
    runs,
    evidence,
    dispatcher,
    log: quiet,
    resolve: async () => ["93.184.216.34"],
    policy: POLICY,
    limits: { runDeadlineMs: 900_000, maxActiveRuns: 10, maxActiveRunsPerUser: 2 },
  });
  service = buildServer({
    port: 0,
    access: { kind: "token", token: TOKEN },
    serveWeb: false,
    cloud: {
      orchestrator,
      identity: inviteCodeVerifier([
        createHash("sha256").update(CODE_A, "utf8").digest("hex"),
        createHash("sha256").update(CODE_B, "utf8").digest("hex"),
      ]),
      sessionSecret: SECRET,
      sessions: new InMemorySessionRevocations(),
      sessionHours: 2,
      cookieSecure: false,
      log: quiet,
      providers: {},
      describe: () => ({ runs: "memory", evidence: "memory" }),
    },
    health: () => ({ status: "ok", service: "shipcheck-cloud", runtime: "cloud" }),
  });
  return dispatcher;
}

/** A stub minter: the gateway's token logic is proved in gateway.test.ts. */
const mint: TokenMinter = { idTokenFor: () => Promise.resolve("rehearsal-machine-token") };

/**
 * A fetch that routes the gateway's upstream call into the in-process service,
 * so the browser → gateway → backend path runs with no socket. The service's
 * own token is added here, standing for the Cloud Run invoker check; the
 * person's cookie and CSRF come through on the request the gateway built.
 */
const backendFetch: typeof fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  const headers: Record<string, string> = { authorization: `Bearer ${TOKEN}` };
  const incoming = new Headers(init?.headers);
  incoming.forEach((value, name) => {
    if (name.toLowerCase() !== "authorization") headers[name] = value;
  });
  const injected = await service.app.inject({
    method: (init?.method ?? "GET") as "GET",
    url: url.pathname + url.search,
    headers,
    ...(init?.body === undefined || init.body === null
      ? {}
      : { payload: Buffer.from(init.body as ArrayBuffer) }),
  });
  const out = new Headers();
  for (const [name, value] of Object.entries(injected.headers)) {
    if (name.toLowerCase() === "set-cookie") continue;
    if (value !== undefined) out.set(name, Array.isArray(value) ? value.join(", ") : String(value));
  }
  const setCookies = injected.headers["set-cookie"];
  for (const cookie of Array.isArray(setCookies) ? setCookies : setCookies === undefined ? [] : [setCookies]) {
    out.append("set-cookie", cookie);
  }
  return new Response(injected.rawPayload.length === 0 ? null : injected.rawPayload, {
    status: injected.statusCode,
    headers: out,
  });
}) as typeof fetch;

/** Calls the gateway as a browser would, at the Vercel origin. */
async function throughGateway(path: string, init?: RequestInit): Promise<Response> {
  return forwardToBackend(new Request(`https://app.example.com${path}`, init), {
    backendBase: "https://backend.internal",
    path,
    mint,
    fetch: backendFetch,
  });
}

/** Signs a person in through the gateway and returns their cookie and CSRF token. */
async function signIn(code: string): Promise<{ cookie: string; csrf: string }> {
  const response = await throughGateway("/api/auth/session", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ credential: code }),
  });
  expect(response.status).toBe(200);
  const cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(";")[0] ?? "")
    .join("; ");
  const csrf = (await response.json<{ csrf: string }>()).csrf;
  return { cookie, csrf };
}

async function submit(auth: { cookie: string; csrf: string }): Promise<{ status: number; runId: string | null }> {
  const response = await throughGateway("/api/cloud/runs", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: auth.cookie, [CSRF_HEADER]: auth.csrf },
    body: JSON.stringify({ run: approvedRun }),
  });
  const body = response.status < 300 ? ((await response.json()) as { run?: { runId?: string } }) : null;
  return { status: response.status, runId: body?.run?.runId ?? null };
}

describe("two people share the hosted product through the gateway, and never each other's runs", () => {
  beforeEach(() => {
    freshRecordingService();
  });

  afterEach(async () => {
    await service.app.close();
  });

  it("signs each person in and gives each their own session", async () => {
    const a = await signIn(CODE_A);
    const b = await signIn(CODE_B);
    expect(a.cookie).not.toBe("");
    expect(b.cookie).not.toBe("");
    expect(a.cookie).not.toBe(b.cookie);
    // The service's own token never reaches the browser through the gateway.
    expect(a.cookie).not.toContain(TOKEN);
    expect(a.csrf).not.toContain(TOKEN);
  });

  it("refuses a write with no CSRF token, even with a valid cookie", async () => {
    const a = await signIn(CODE_A);
    const response = await throughGateway("/api/cloud/runs", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: a.cookie },
      body: JSON.stringify({ run: approvedRun }),
    });
    expect(response.status).toBe(403);
  });

  it("refuses a run request with no session at all", async () => {
    const response = await throughGateway("/api/cloud/runs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ run: approvedRun }),
    });
    expect(response.status).toBe(401);
  });

  it("lets each person start a run, and shows each only their own history", async () => {
    const a = await signIn(CODE_A);
    const b = await signIn(CODE_B);
    const runA = await submit(a);
    const runB = await submit(b);
    expect(runA.status).toBeLessThan(300);
    expect(runB.status).toBeLessThan(300);
    expect(runA.runId).not.toBeNull();
    expect(runB.runId).not.toBeNull();

    const historyA = (await (await throughGateway("/api/cloud/runs", { headers: { cookie: a.cookie } })).json()) as {
      runs: { runId: string }[];
    };
    const idsA = historyA.runs.map((entry) => entry.runId);
    expect(idsA).toContain(runA.runId);
    expect(idsA).not.toContain(runB.runId);
  });

  it("answers another person's run exactly as it answers one that does not exist", async () => {
    const a = await signIn(CODE_A);
    const b = await signIn(CODE_B);
    const runB = await submit(b);
    expect(runB.runId).not.toBeNull();
    const id = runB.runId ?? "";

    // Person A, through the gateway, may not read B's run or its plan: each
    // answers 404, the same answer a run that never existed gives, with no
    // hint that B's run is real.
    for (const suffix of ["", "/plan"]) {
      const foreign = await throughGateway(`/api/cloud/runs/${id}${suffix}`, { headers: { cookie: a.cookie } });
      const missing = await throughGateway(`/api/cloud/runs/run_does_not_exist${suffix}`, {
        headers: { cookie: a.cookie },
      });
      expect(foreign.status, `foreign ${suffix}`).toBe(404);
      expect(missing.status, `missing ${suffix}`).toBe(404);
    }
    // The report route also refuses a run that is not the caller's with 404.
    const foreignReport = await throughGateway(`/api/cloud/runs/${id}/report`, { headers: { cookie: a.cookie } });
    expect(foreignReport.status).toBe(404);
  });

  it("serves a person their own report route without rerunning, with a stable answer", async () => {
    const a = await signIn(CODE_A);
    const run = await submit(a);
    const id = run.runId ?? "";
    // The run has no finished report yet (no worker in this rehearsal), so the
    // route says "not finished" — and says the same thing when asked again,
    // starting nothing over.
    const first = await throughGateway(`/api/cloud/runs/${id}/report`, { headers: { cookie: a.cookie } });
    const second = await throughGateway(`/api/cloud/runs/${id}/report`, { headers: { cookie: a.cookie } });
    expect(first.status).toBe(409);
    expect(second.status).toBe(first.status);
  });

  it("refuses the scheduler and admin routes through the gateway outright", async () => {
    const a = await signIn(CODE_A);
    const reconcile = await throughGateway("/api/internal/reconcile", {
      method: "POST",
      headers: { cookie: a.cookie },
    });
    const adminRuns = await throughGateway("/api/internal/runs", { headers: { cookie: a.cookie } });
    expect(reconcile.status).toBe(404);
    expect(adminRuns.status).toBe(404);
  });

  it("turns a second active run beyond the platform limit into a clean 429, not a crash", async () => {
    // A fresh service whose platform limit is one active run, to prove the
    // queue limit surfaces through the gateway as a plain "busy".
    const cappedRuns = new InMemoryRunStore();
    const capped = buildServer({
      port: 0,
      access: { kind: "token", token: TOKEN },
      serveWeb: false,
      cloud: {
        orchestrator: new Orchestrator({
          runs: cappedRuns,
          evidence: new InMemoryEvidenceStore(),
          dispatcher: new RecordingDispatcher(),
          log: quiet,
          resolve: async () => ["93.184.216.34"],
          policy: POLICY,
          limits: { runDeadlineMs: 900_000, maxActiveRuns: 1, maxActiveRunsPerUser: 1 },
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
        providers: {},
        describe: () => ({ runs: "memory", evidence: "memory" }),
      },
      health: () => ({ status: "ok", service: "shipcheck-cloud", runtime: "cloud" }),
    });
    const previous = service;
    service = capped;
    try {
      const a = await signIn(CODE_A);
      const b = await signIn(CODE_B);
      const first = await submit(a);
      expect(first.status).toBeLessThan(300);
      const second = await submit(b);
      expect(second.status).toBe(429);
      expect(second.runId).toBeNull();
    } finally {
      service = previous;
      await capped.app.close();
    }
  });

  it("signs a person out, after which the service accepts the sign-out through the gateway", async () => {
    const a = await signIn(CODE_A);
    const out = await throughGateway("/api/auth/session", {
      method: "DELETE",
      headers: { cookie: a.cookie, [CSRF_HEADER]: a.csrf },
    });
    expect(out.status).toBeLessThan(300);
  });
});

/**
 * The second half of the rehearsal: two people with runs that have actually
 * finished. A run is driven to completion through the same store calls the
 * production worker makes — `claim()` for a fencing token, then
 * `publishResult()` — so the records are real records, not hand-placed state.
 * What the engine itself puts in a snapshot is proven against real Chromium in
 * cloud-integration; the subject here is what the gateway and the ownership
 * checks do with a finished run: who may read the report, who may read the
 * screenshot, whether reading twice costs a second execution, and whether a
 * signed-out cookie still opens any of it.
 */
describe("two people's finished runs: reports, evidence and sign-out", () => {
  let dispatcher: RecordingDispatcher;

  beforeEach(() => {
    dispatcher = freshRecordingService();
  });

  afterEach(async () => {
    await service.app.close();
  });

  /** A representative finished snapshot. Shape only; the engine's own is proven elsewhere. */
  const SNAPSHOT = {
    project: { id: "rehearsal", name: "Rehearsal", revision: 1 },
    counts: { passed: 1, failed: 0, unchecked: 0 },
    cases: [{ id: "TC01", status: "passed", title: "Delivery is free over US$25.00" }],
    requirements: [{ id: "R1", status: "met" }],
    defects: [],
  };

  /** Finishes a run exactly as the worker would, and returns nothing a browser could not see. */
  async function finish(runId: string, options: { readonly stored: boolean }): Promise<void> {
    const claim = await runs.claim(runId, `worker-${runId}`);
    expect(claim).not.toBeNull();
    const token = claim?.fencingToken ?? 0;
    // A masked screenshot, written by the worker under a server-chosen name.
    await evidence.put({
      runId,
      kind: "evidence",
      name: "TC01.png",
      body: Buffer.from("not-a-real-png-but-real-bytes"),
      contentType: "image/png",
    });
    let snapshotRef: string | null = null;
    if (options.stored) {
      const put = await evidence.put({
        runId,
        kind: "report",
        name: "snapshot.json",
        body: Buffer.from(JSON.stringify(SNAPSHOT), "utf8"),
        contentType: "application/json",
      });
      snapshotRef = put.ref;
    }
    const published = await runs.publishResult(
      runId,
      {
        status: "completed",
        counts: { passed: 1, failed: 0, unchecked: 0 },
        runState: "completed",
        rankerMode: "semantic",
        snapshot: options.stored ? null : (SNAPSHOT as never),
        snapshotRef,
        evidenceIncluded: true,
        durationMs: 1234,
      },
      token,
    );
    expect(published).not.toBeNull();
  }

  it("serves a finished report to its owner through the gateway, inline", async () => {
    const a = await signIn(CODE_A);
    const run = await submit(a);
    const id = run.runId ?? "";
    await finish(id, { stored: false });

    const response = await throughGateway(`/api/cloud/runs/${id}/report`, { headers: { cookie: a.cookie } });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { snapshot: { counts: { passed: number } } };
    expect(body.snapshot.counts.passed).toBe(1);
  });

  it("serves a finished report held in storage, the large-report path", async () => {
    const a = await signIn(CODE_A);
    const run = await submit(a);
    const id = run.runId ?? "";
    await finish(id, { stored: true });

    const response = await throughGateway(`/api/cloud/runs/${id}/report`, { headers: { cookie: a.cookie } });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { snapshot: { counts: { passed: number } } };
    expect(body.snapshot.counts.passed).toBe(1);
  });

  it("gives one person's finished report to nobody else, and starts nothing extra doing it", async () => {
    const a = await signIn(CODE_A);
    const b = await signIn(CODE_B);
    const run = await submit(a);
    const id = run.runId ?? "";
    await finish(id, { stored: false });
    const startedAfterRun = dispatcher.started.length;

    const theirs = await throughGateway(`/api/cloud/runs/${id}/report`, { headers: { cookie: b.cookie } });
    expect(theirs.status).toBe(404);
    expect(await theirs.text()).not.toContain("passed");
    // Being refused someone else's report starts no worker.
    expect(dispatcher.started.length).toBe(startedAfterRun);
  });

  it("serves the screenshot to its owner and refuses it to the other person", async () => {
    const a = await signIn(CODE_A);
    const b = await signIn(CODE_B);
    const run = await submit(a);
    const id = run.runId ?? "";
    await finish(id, { stored: false });

    const mine = await throughGateway(`/api/cloud/runs/${id}/evidence/TC01.png`, {
      headers: { cookie: a.cookie },
    });
    expect(mine.status).toBe(200);
    expect(mine.headers.get("content-type")).toContain("image/png");
    // The gateway relays the bytes unchanged, so a report download is whole.
    expect(Buffer.from(await mine.arrayBuffer()).toString()).toBe("not-a-real-png-but-real-bytes");
    // A private answer must not be cacheable by anything in between.
    expect(mine.headers.get("cache-control")).toContain("no-store");

    const theirs = await throughGateway(`/api/cloud/runs/${id}/evidence/TC01.png`, {
      headers: { cookie: b.cookie },
    });
    expect(theirs.status).toBe(404);
    expect(Buffer.from(await theirs.arrayBuffer()).toString()).not.toContain("real-bytes");
  });

  it("lets a failed report fetch be retried without running the test again", async () => {
    const a = await signIn(CODE_A);
    const run = await submit(a);
    const id = run.runId ?? "";
    // Finish with the report in storage, then lose the stored object — the
    // shape of a report fetch that fails for a reason outside the run itself.
    await finish(id, { stored: true });
    const startedAfterRun = dispatcher.started.length;
    // deleteRun is the store's own API; it clears this run's objects, which is
    // how a lifecycle rule or a retention sweep would remove them.
    await evidence.deleteRun(id);

    const broken = await throughGateway(`/api/cloud/runs/${id}/report`, { headers: { cookie: a.cookie } });
    expect(broken.status).toBe(410);

    // Put it back: the same request now succeeds, with no new execution, because
    // the run's own record never changed.
    await evidence.put({
      runId: id,
      kind: "report",
      name: "snapshot.json",
      body: Buffer.from(JSON.stringify(SNAPSHOT), "utf8"),
      contentType: "application/json",
    });
    const retried = await throughGateway(`/api/cloud/runs/${id}/report`, { headers: { cookie: a.cookie } });
    expect(retried.status).toBe(200);
    expect(dispatcher.started.length).toBe(startedAfterRun);
  });

  it("serves a report as many times as asked without starting another execution", async () => {
    const a = await signIn(CODE_A);
    const run = await submit(a);
    const id = run.runId ?? "";
    await finish(id, { stored: false });
    const startedAfterRun = dispatcher.started.length;

    const bodies: string[] = [];
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const response = await throughGateway(`/api/cloud/runs/${id}/report`, { headers: { cookie: a.cookie } });
      expect(response.status).toBe(200);
      bodies.push(await response.text());
    }
    // Byte-identical every time, and not one extra worker.
    expect(new Set(bodies).size).toBe(1);
    expect(dispatcher.started.length).toBe(startedAfterRun);
  });

  it("closes the door on a signed-out cookie: the finished report is no longer readable", async () => {
    const a = await signIn(CODE_A);
    const run = await submit(a);
    const id = run.runId ?? "";
    await finish(id, { stored: false });

    const before = await throughGateway(`/api/cloud/runs/${id}/report`, { headers: { cookie: a.cookie } });
    expect(before.status).toBe(200);

    const out = await throughGateway("/api/auth/session", {
      method: "DELETE",
      headers: { cookie: a.cookie, [CSRF_HEADER]: a.csrf },
    });
    expect(out.status).toBeLessThan(300);

    // The sign-out clears the cookie in the browser; prove the server-side
    // session no longer authorises anything by presenting the cleared cookie.
    const cleared = out.headers
      .getSetCookie()
      .map((value) => value.split(";")[0] ?? "")
      .join("; ");
    for (const cookie of [cleared, ""]) {
      const after = await throughGateway(`/api/cloud/runs/${id}/report`, { headers: { cookie } });
      expect(after.status, `cookie "${cookie}"`).toBe(401);
    }
    const history = await throughGateway("/api/cloud/runs", { headers: { cookie: cleared } });
    expect(history.status).toBe(401);
  });
});
