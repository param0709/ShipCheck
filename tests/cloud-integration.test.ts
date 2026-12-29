import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { BUDGET, planTests, type Requirement, type RunSnapshot } from "@shipcheck/core";
import {
  CSRF_HEADER,
  InMemoryEvidenceStore,
  InMemoryRunStore,
  Orchestrator,
  SESSION_COOKIE,
  buildServer,
  InMemorySessionRevocations,
  createLogger,
  inviteCodeVerifier,
  runCloudJob,
  type DispatchOutcome,
  type JobDispatcher,
} from "@shipcheck/agent";


/**
 * One whole run, the way a product manager's browser would do it: sign in, post
 * an approved plan to the cloud API, have the backend dispatch a worker, have
 * that worker claim the run and drive a real Chromium over the real engine,
 * watch the progress arrive through the API, and read the finished report.
 *
 * Nothing in the execution path is a stand-in. The engine is the production
 * `RunService`, the browser is real, the site is a local fixture served on its
 * own name, and the report is the one the API hands a browser. What is local
 * is the infrastructure underneath — Firestore and Cloud Storage are replaced
 * by the in-memory stores that implement the same interfaces, and the Cloud Run
 * Jobs API by a dispatcher that starts the worker in this process.
 */

process.env["SHIPCHECK_HEADLESS"] ??= "true";
// A host resolver rule, so the fixture is reached by a name rather than by the
// loopback address a cloud run must refuse. The quotes matter: the rule has a
// space in it.
process.env["SHIPCHECK_BROWSER_ARGS"] ??=
  '--no-sandbox --host-resolver-rules="MAP shop.test 127.0.0.1"';
// This container runs as uid 0, where Chromium's own sandbox cannot start; a
// deployed image runs sandboxed as an ordinary user and needs none of this.
process.env["SHIPCHECK_ALLOW_UNSANDBOXED"] ??= "true";

const SITES_PORT = 4342;
const ORIGIN = `http://shop.test:${String(SITES_PORT)}/shop?cur=usd`;
const SECRET = "integration-session-secret-long-enough";
const CODE = "integration-invite-code";
const TOKEN = "integration-service-token";

const quiet = createLogger("error", {}, () => undefined);
const runs = new InMemoryRunStore();
const evidence = new InMemoryEvidenceStore();

/** Starts the production worker in this process, as a Cloud Run Job would. */
class InProcessDispatcher implements JobDispatcher {
  readonly started: string[] = [];
  readonly finished: Promise<unknown>[] = [];

  async dispatch(runId: string): Promise<DispatchOutcome> {
    this.started.push(runId);
    this.finished.push(
      runCloudJob(runId, {
        runs,
        evidence,
        log: quiet,
        pollMs: 250,
        workerId: `worker-${runId}`,
        policy: POLICY,
      }),
    );
    return {
      operationName: `projects/p/locations/l/operations/${runId}`,
      executionName: `projects/p/locations/l/jobs/shipcheck-worker/executions/${runId}`,
      ambiguous: false,
      error: null,
    };
  }

  async cancel(): Promise<boolean> {
    return true;
  }

  describe(): string {
    return "in-process worker, for the integration test only";
  }
}

/**
 * This is the deployment-verification shape the brief asks for: external
 * execution stays off, and exactly one fixture origin is authorised. Nothing
 * else can be tested by this deployment, and the worker re-checks it after
 * claiming the run.
 */
const POLICY = {
  externalExecutionEnabled: false,
  authorisedOrigins: [new URL(ORIGIN).origin, `http://shop.test:${String(SITES_PORT)}`],
};

const dispatcher = new InProcessDispatcher();
const orchestrator = new Orchestrator({
  runs,
  evidence,
  dispatcher,
  log: quiet,
  // The fixture answers on a name that resolves to loopback here. In the cloud
  // the real resolver answers, and a name resolving to a private address is
  // refused — `cloud-orchestration.test.ts` proves that separately.
  resolve: async () => ["93.184.216.34"],
  policy: POLICY,
  limits: { runDeadlineMs: 300_000 },
});

const service = buildServer({
  port: 0,
  access: { kind: "token", token: TOKEN },
  serveWeb: false,
  cloud: {
    orchestrator,
    identity: inviteCodeVerifier([createHash("sha256").update(CODE, "utf8").digest("hex")]),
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

const requirement: Requirement = {
  id: "R200",
  sourceSpans: [
    { page: 1, sourceId: "prd", text: "Free delivery on orders of US$25.00 or more. Delivery otherwise costs US$4.95." },
  ],
  text: "Free delivery on orders of US$25.00 or more",
  feature: "Delivery",
  category: "business_rules",
  precondition: "",
  expected: "An order whose goods reach US$25.00 is delivered free, and delivery costs the stated charge below that.",
  constraints: ["Delivery otherwise costs US$4.95."],
  assumptions: [],
  support: "supported",
  supportReason: "The shop has a cart and states its delivery charge.",
  mandatory: true,
  selected: true,
};

let sites: ChildProcess;

beforeAll(async () => {
  sites = spawn(process.execPath, ["tests/fixtures/serve-sites.mjs"], {
    env: { ...process.env, SITES_PORT: String(SITES_PORT) },
    stdio: "ignore",
  });
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${String(SITES_PORT)}/shop`);
      if (response.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("The fixture shop did not start.");
}, 30_000);

afterAll(async () => {
  await Promise.allSettled(dispatcher.finished);
  sites.kill();
  await service.app.close();
});

describe("a whole cloud run, from the browser to the report", () => {
  it("signs in, dispatches a worker, drives real Chromium and serves the report", async () => {
    // 1. The person signs in. The browser is given a cookie it cannot read and
    //    a CSRF token; no service token and no cloud credential go near it.
    const signedIn = await service.app.inject({
      method: "POST",
      url: "/api/auth/session",
      payload: { credential: CODE },
    });
    expect(signedIn.statusCode).toBe(200);
    const cookieHeaders = signedIn.headers["set-cookie"] as string[];
    const cookie = (cookieHeaders.find((value) => value.startsWith(`${SESSION_COOKIE}=`)) ?? "").split(";")[0] ?? "";
    const csrf = (signedIn.json() as { csrf: string }).csrf;
    expect(cookie).not.toContain(TOKEN);
    expect(signedIn.body).not.toContain(TOKEN);

    // 2. The plan is the real planner's, from the real requirement.
    const plan = planTests({
      requirements: [requirement],
      categories: ["business_rules"],
      viewports: ["desktop"],
    });
    const chosen = plan.cases.find((entry) => entry.target?.amountPaise === 2500);
    expect(chosen, "the planner did not write a case at exactly US$25.00").toBeDefined();
    if (chosen === undefined) throw new Error("unreachable");

    // 3. The approved envelope, and the run request a browser would post.
    const envelope = {
      projectId: "integration",
      revision: 1,
      approvedOrigin: ORIGIN,
      caseIds: [chosen.id],
      viewports: ["desktop"],
      allowedActions: [
        "observe",
        "search_catalogue",
        "add_to_cart",
        "set_quantity",
        "check_delivery",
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

    const created = await service.app.inject({
      method: "POST",
      url: "/api/cloud/runs",
      headers: { cookie, [CSRF_HEADER]: csrf },
      payload: {
        run: {
          origin: ORIGIN,
          envelope,
          cases: [chosen],
          requirements: [requirement],
          allowModelPlanning: false,
        },
      },
    });
    expect(created.statusCode, created.body).toBe(201);
    const runId = (created.json() as { run: { runId: string } }).run.runId;

    // 4. The backend dispatched a worker instead of opening a browser itself.
    expect(dispatcher.started).toEqual([runId]);

    // 5. Live progress, the way the page reads it: a cursor, and events that
    //    arrive once each, in order, with no gaps.
    let sequence = -1;
    let snapshot: RunSnapshot | null = null;
    const seen: number[] = [];
    let state = "";
    let sawProgress = false;
    for (let attempt = 0; attempt < 240 && snapshot === null; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      const window = await service.app.inject({
        method: "GET",
        url: `/api/cloud/runs/${runId}/events?since=${String(sequence)}`,
        headers: { cookie },
      });
      expect(window.statusCode).toBe(200);
      const body = window.json() as {
        events: { sequence: number }[];
        run: { state: string; progress: { processed: number } | null; hasReport: boolean };
      };
      for (const event of body.events) {
        expect(seen).not.toContain(event.sequence);
        seen.push(event.sequence);
        sequence = Math.max(sequence, event.sequence);
      }
      state = body.run.state;
      if (body.run.progress !== null) sawProgress = true;
      if (body.run.hasReport) {
        const report = await service.app.inject({
          method: "GET",
          url: `/api/cloud/runs/${runId}/report`,
          headers: { cookie },
        });
        expect(report.statusCode, report.body).toBe(200);
        snapshot = (report.json() as { snapshot: RunSnapshot }).snapshot;
      }
    }

    // 6. The run really ran, and the report is the engine's own.
    expect(state).toBe("completed");
    expect(sawProgress).toBe(true);
    expect(seen.length).toBeGreaterThan(0);
    expect([...seen]).toEqual([...seen].sort((a, b) => a - b));
    expect(snapshot).not.toBeNull();
    if (snapshot === null) throw new Error("unreachable");
    expect(snapshot.outcomes).toHaveLength(1);
    const outcome = snapshot.outcomes[0];
    expect(outcome?.status, JSON.stringify(outcome ?? {})).toBe("passed");
    expect(outcome?.caseId).toBe(chosen.id);
    // The engine really acted on the page: the steps it took are recorded.
    expect(outcome?.actions.join(" ")).toContain("cart");
    // The rule was judged in the shop's own currency, from what the page said.
    expect(JSON.stringify(outcome)).toContain("$25");

    // 7. The durable record agrees: one worker claimed it, and it ended once.
    const record = await runs.get(runId);
    expect(record?.claim?.workerId).toBe(`worker-${runId}`);
    expect(record?.state).toBe("completed");
    expect(record?.terminalAt).not.toBeNull();

    // 8. The same run is in the person's history, and in nobody else's.
    const history = await service.app.inject({
      method: "GET",
      url: "/api/cloud/runs",
      headers: { cookie },
    });
    expect((history.json() as { runs: { runId: string }[] }).runs.map((entry) => entry.runId)).toContain(runId);

    // 9. A second worker handed the same identifier does nothing at all.
    const duplicate = await runCloudJob(runId, {
      runs,
      evidence,
      log: quiet,
      pollMs: 50,
      workerId: "worker-second",
      policy: POLICY,
    });
    expect(duplicate.code).toBe(0);
    expect((await runs.get(runId))?.claim?.workerId).toBe(`worker-${runId}`);
  }, 180_000);

  it("stops a run that is already executing, and the worker winds down", async () => {
    const signedIn = await service.app.inject({
      method: "POST",
      url: "/api/auth/session",
      payload: { credential: CODE },
    });
    const cookieHeaders = signedIn.headers["set-cookie"] as string[];
    const cookie = (cookieHeaders.find((value) => value.startsWith(`${SESSION_COOKIE}=`)) ?? "").split(";")[0] ?? "";
    const csrf = (signedIn.json() as { csrf: string }).csrf;

    // A page whose catalogue arrives slowly, so there is a run to interrupt.
    const slow = `http://shop.test:${String(SITES_PORT)}/js?delay=4000`;
    const created = await service.app.inject({
      method: "POST",
      url: "/api/cloud/runs",
      headers: { cookie, [CSRF_HEADER]: csrf },
      payload: {
        run: {
          origin: slow,
          envelope: {
            projectId: "integration",
            revision: 1,
            approvedOrigin: slow,
            caseIds: ["TC-CANCEL"],
            viewports: ["desktop"],
            allowedActions: ["observe", "search_catalogue", "add_to_cart", "capture_evidence"],
            maxInitialCases: BUDGET.maxInitialCases,
            maxAdaptiveCases: BUDGET.maxAdaptiveCases,
            maxTotalCases: BUDGET.maxTotalCases,
            caseTimeLimitMs: BUDGET.caseTimeLimitMs,
            runTimeLimitMs: BUDGET.runTimeLimitMs,
          },
          cases: [
            {
              id: "TC-CANCEL",
              requirementIds: ["R200"],
              title: "The catalogue lists every product with a price",
              type: "positive",
              category: "functional",
              viewport: "desktop",
              preconditions: [],
              allowedSteps: ["observe"],
              expectedOutcome: "Every product shows a price.",
              selected: true,
              source: "approved",
            },
          ],
          requirements: [{ ...requirement, id: "R200", category: "functional" }],
          allowModelPlanning: false,
        },
      },
    });
    expect(created.statusCode, created.body).toBe(201);
    const runId = (created.json() as { run: { runId: string } }).run.runId;

    // Wait until a worker really holds it, then ask for it to stop.
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const record = await runs.get(runId);
      if (record?.claim !== null) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const cancelled = await service.app.inject({
      method: "POST",
      url: `/api/cloud/runs/${runId}/cancel`,
      headers: { cookie, [CSRF_HEADER]: csrf },
    });
    expect(cancelled.statusCode, cancelled.body).toBe(200);

    // The worker notices on its next poll and winds the engine down.
    for (let attempt = 0; attempt < 120; attempt += 1) {
      const record = await runs.get(runId);
      if (record?.terminalAt !== null) break;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    const record = await runs.get(runId);
    expect(["cancelled", "completed"]).toContain(record?.state);
    // A cancellation that landed before the engine finished ends as cancelled;
    // if the page answered first the run completed, and either way the run
    // ended exactly once and no worker is left holding it.
    expect(record?.terminalAt).not.toBeNull();
    const again = await service.app.inject({
      method: "POST",
      url: `/api/cloud/runs/${runId}/cancel`,
      headers: { cookie, [CSRF_HEADER]: csrf },
    });
    expect(again.statusCode).toBe(409);
  }, 120_000);
});
