import { expect, test, type Page, type Route } from "@playwright/test";
import { createRanker } from "@shipcheck/intelligence";
import {
  Coordinator,
  createCaseRunner,
  freshPageRunner,
  type RunSnapshot,
  type Requirement,
  type TestCase,
} from "@shipcheck/core";
import { PlaywrightAdapter } from "@shipcheck/agent";

/**
 * The authenticated journey, in a real browser: sign in, see the history, open
 * a completed report, download the PDF, sign out, and land back on the
 * sign-in screen with nothing of the report left on the page.
 *
 * REAL, and the point of the test:
 *  - the shipped frontend, served from `apps/web/dist` by the preview server;
 *  - the report itself, produced here by the real engine — the real
 *    `PlaywrightAdapter` driving a real page, the real `createCaseRunner`, the
 *    real `Coordinator`, and the real `buildReport` — so the snapshot the page
 *    renders is one the engine actually produced, not one written by hand;
 *  - the PDF pipeline: `buildReportPdf` → `@react-pdf/renderer` → the fonts
 *    this site ships, exactly as a person's click runs it;
 *  - the PDF is parsed afterwards with pdfjs, so its text is read rather than
 *    its byte count admired.
 *
 * SIMULATED, and clearly labelled: the cloud backend. No GCP is reachable from
 * this container, so `/api/health`, `/api/auth/*` and `/api/cloud/*` are
 * answered by `page.route` with the shapes the service really returns. The
 * server-side half of this — that a sign-out truly revokes, that another person
 * cannot read this report, and that fetching a report starts no execution — is
 * proved against the real service in `tests/session-revocation.test.ts` and
 * `tests/cloud-rehearsal.test.ts`. This spec is about what the browser does.
 */

const SITES = "http://127.0.0.1:4326";
const SHOP = `${SITES}/usd`;
const ACTIONS = ["observe", "search_catalogue", "add_to_cart", "measure_layout", "capture_evidence"];
const RUN_ID = "run_cloud_journey_0001";

/** One real requirement about the fixture shop, written the way a PRD writes one. */
const REQUIREMENT: Requirement = {
  id: "R401",
  sourceSpans: [
    { page: 1, sourceId: "prd", text: "The catalogue lists the deck brush with its price." },
  ],
  text: "The catalogue lists the deck brush",
  expected: "The “deck brush” appears in the catalogue with a price.",
  feature: "Catalogue",
  category: "functional",
  precondition: "",
  constraints: [],
  assumptions: [],
  support: "supported",
  supportReason: "The shop has a catalogue page.",
  mandatory: true,
  selected: true,
};

const TEST_CASE: TestCase = {
  id: "TC401",
  requirementIds: ["R401"],
  title: "The deck brush is listed with a price",
  type: "positive",
  category: "functional",
  viewport: "desktop",
  preconditions: [],
  allowedSteps: [],
  expectedOutcome: "The “deck brush” appears in the catalogue with a price.",
  selected: true,
  source: "approved",
};

/**
 * Runs the real engine against the fixture shop and builds a real report from
 * what it actually observed. Nothing here is a fixture of a result: the
 * outcomes, the events and the verdict all come from the run.
 */
async function realCompletedRun(page: Page): Promise<RunSnapshot> {
  const ranker = await createRanker({ modelPath: "models" });
  const adapter = new PlaywrightAdapter({ approvedOrigin: SHOP, allowedActions: ACTIONS });
  adapter.attach(page);
  const agent = createCaseRunner({
    adapter,
    rank: ranker.rank.bind(ranker),
    policy: { approvedOrigin: SHOP, allowedActions: ACTIONS },
    requirements: [REQUIREMENT],
    origin: SHOP,
    evidenceTrust: "trusted",
  });
  const runner = freshPageRunner({ inner: agent, adapter, origin: SHOP });

  const snapshot = await new Coordinator({
    runId: RUN_ID,
    envelope: {
      projectId: "cloud-journey",
      revision: 1,
      approvedOrigin: SHOP,
      caseIds: [TEST_CASE.id],
      viewports: ["desktop"],
      allowedActions: ACTIONS,
      maxInitialCases: 20,
      maxAdaptiveCases: 5,
      maxTotalCases: 25,
      caseTimeLimitMs: 60_000,
      runTimeLimitMs: 900_000,
    },
    cases: [TEST_CASE],
    runner,
  }).run();
  return snapshot;
}


interface Backend {
  /** Every report fetch the browser made, so a repeat can be counted. */
  readonly reportFetches: string[];
  /** Anything that would have started work. Must stay empty while reading a report. */
  readonly executions: string[];
  signedIn: boolean;
  /** The CSRF token the page sent with its sign-out, so it can be checked. */
  signOutCsrf: string | null;
}

/**
 * The shapes the real service returns, served locally. Each handler mirrors the
 * route it stands in for; the routes themselves are proved against the real
 * service in the vitest suites named above.
 */
const CSRF_COOKIE = "shipcheck_csrf";
const CSRF_TOKEN = "journey-csrf-token-aaaaaaaaaaaa";

async function serveBackend(page: Page, run: RunSnapshot): Promise<Backend> {
  const backend: Backend = {
    reportFetches: [],
    executions: [],
    signedIn: false,
    signOutCsrf: null,
  };

  await page.route("**/api/health", (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ status: "ok", service: "shipcheck-cloud", runtime: "cloud" }),
    }),
  );

  await page.route("**/api/auth/me", (route: Route) =>
    backend.signedIn
      ? route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            signedIn: true,
            expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
            csrf: CSRF_TOKEN,
          }),
        })
      : route.fulfill({
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({
            error: "sign_in_required",
            signIn: "Enter your invite code.",
            signInMethod: "invite",
          }),
        }),
  );

  await page.route("**/api/auth/session", async (route: Route) => {
    if (route.request().method() === "POST") {
      backend.signedIn = true;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        // The CSRF cookie the real service sets beside the session. The page
        // reads it from document.cookie, so a stub that omitted it would make
        // the sign-out below send an empty token and prove nothing.
        headers: { "set-cookie": `${CSRF_COOKIE}=${CSRF_TOKEN}; Path=/; SameSite=Lax` },
        body: JSON.stringify({ signedIn: true, csrf: CSRF_TOKEN }),
      });
      return;
    }
    // DELETE: the real route revokes server-side; here it flips the only state
    // this stand-in has, which is what the page then observes.
    backend.signOutCsrf = route.request().headers()["x-shipcheck-csrf"] ?? null;
    backend.signedIn = false;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ signedIn: false }),
    });
  });

  const runView = {
    runId: RUN_ID,
    origin: SHOP,
    createdAt: run.startedAt,
    state: "completed",
    stateDetail: "The run finished.",
    progress: {
      processed: 1,
      scheduled: 1,
      passed: 1,
      failed: 0,
      unchecked: 0,
      // The engine's own vocabulary: a finished run is "finished". The cloud
      // lifecycle state above is "completed"; the two are different alphabets
      // and the page reads this one to decide the run is over.
      state: "finished",
      currentCaseId: null,
      currentAction: "",
      activeMs: 1_200,
    },
    failureReason: null,
    rankerMode: "semantic",
    hasReport: true,
  };

  // One handler for every cloud route, dispatching on the path, so there is no
  // question about which registration wins.
  await page.route("**/api/cloud/**", async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const json = (status: number, body: unknown): Promise<void> =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

    if (request.method() === "POST" && path.endsWith("/api/cloud/runs")) {
      // Nothing in this journey may start a run. If this ever fires, the
      // "reading a report starts nothing" claim is false.
      backend.executions.push(request.url());
      await json(500, {});
      return;
    }
    if (!backend.signedIn) {
      await json(401, { error: "sign_in_required" });
      return;
    }
    if (path.endsWith(`/${RUN_ID}/report`)) {
      backend.reportFetches.push(new Date().toISOString());
      await json(200, { snapshot: run });
      return;
    }
    if (path.endsWith(`/${RUN_ID}/plan`)) {
      await json(200, {
        plan: {
          origin: SHOP,
          envelope: {
            projectId: "cloud-journey",
            revision: 1,
            approvedOrigin: SHOP,
            caseIds: [TEST_CASE.id],
            viewports: ["desktop"],
            allowedActions: ACTIONS,
            maxInitialCases: 20,
            maxAdaptiveCases: 5,
            maxTotalCases: 25,
            caseTimeLimitMs: 60_000,
            runTimeLimitMs: 900_000,
          },
          cases: [TEST_CASE],
          requirements: [REQUIREMENT],
        },
      });
      return;
    }
    if (path.endsWith(`/${RUN_ID}/events`)) {
      // The run is already over, so the first read is also the last.
      await json(200, { run: runView, events: [], nextSequence: 0 });
      return;
    }
    if (path.endsWith("/api/cloud/runs")) {
      await json(200, { runs: [runView] });
      return;
    }
    await json(404, { error: "not_found" });
  });

  return backend;
}

test("a signed-in person opens a finished report, downloads a real PDF, and signs out", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const context = await browser.newContext({ acceptDownloads: true });

  // ---- the report, produced by the real engine in a context of its own -----
  // Its own context, because the adapter owns the teardown of whatever it is
  // attached to, and the journey below must not be affected by it.
  const engineContext = await browser.newContext();
  const enginePage = await engineContext.newPage();
  const run = await realCompletedRun(enginePage);
  await engineContext.close();

  // The engine really ran and really reached a verdict of its own.
  expect(run.state).toBe("finished");
  expect(run.cases).toHaveLength(1);
  expect(run.outcomes).toHaveLength(1);
  const outcome = run.outcomes[0];
  expect(outcome?.status, outcome?.explanation).toBe("passed");
  expect(outcome?.caseId).toBe("TC401");
  expect(run.events.length).toBeGreaterThan(0);

  // ---- the journey, in the shipped frontend --------------------------------
  const page = await context.newPage();
  const backend = await serveBackend(page, run);

  // 1. Sign in. Before it, the page asks for a code and shows no report.
  await page.goto("/workspace");
  await expect(page.getByRole("button", { name: /Sign in/i }).first()).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByRole("heading", { name: /Validation report/i })).toHaveCount(0);

  await page.getByRole("textbox").first().fill("journey-invite-code");
  await page.getByRole("button", { name: /Sign in/i }).first().click();

  // 2. The history lists the finished run, because the service said so.
  const open = page.getByRole("button", { name: /Open the report/i });
  await expect(open).toBeVisible({ timeout: 30_000 });

  // 3. Opening it resumes the run and shows progress — the real step 6, fed by
  //    the real events route. The run is already over, so it settles at 100%.
  await open.click();
  await expect(page.getByRole("heading", { name: /Running validation/i })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText("100%")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/1\s*Passed/)).toBeVisible();
  // Stopping a finished run is not offered.
  await expect(page.getByRole("button", { name: /Stop this run/i })).toBeDisabled();

  // 4. The finished report, fetched over the authenticated route.
  await page.getByRole("button", { name: /See the report/i }).click();
  await expect(page.getByRole("heading", { name: /Validation report/i })).toBeVisible({
    timeout: 30_000,
  });
  expect(backend.reportFetches.length).toBeGreaterThanOrEqual(1);

  // The figures on screen agree with the verdict the engine reached.
  await expect(page.getByText("Executive summary")).toBeVisible();
  await expect(page.getByText(/satisfied 1 of 1 approved requirements/)).toBeVisible();

  // And the requirement the engine actually tested is named, on its own tab.
  await page.getByRole("tab", { name: "Requirements" }).click();
  await expect(page.getByText(/deck brush/i).first()).toBeVisible();
  await page.getByRole("tab", { name: "Overview" }).click();

  // 5. Download the PDF. This is the real pipeline: @react-pdf/renderer, the
  //    shipped fonts, and the same snapshot the screen is rendering.
  const fetchesBeforeDownload = backend.reportFetches.length;
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 120_000 }),
    page.getByRole("button", { name: /Download PDF/i }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("cloud-journey_Validation_Report.pdf");

  const path = await download.path();
  const { readFileSync } = await import("node:fs");
  const bytes = readFileSync(path);
  expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
  expect(bytes.length).toBeGreaterThan(10_000);

  // Parsed, not merely sniffed: the text has to carry the real project and
  // requirement, and the verdict has to agree with the snapshot.
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const pdf = await getDocument({ data: new Uint8Array(bytes), useSystemFonts: true }).promise;
  let text = "";
  for (let number = 1; number <= pdf.numPages; number += 1) {
    const content = await (await pdf.getPage(number)).getTextContent();
    text += `${content.items.map((item) => ("str" in item ? item.str : "")).join(" ")}\n`;
  }
  expect(pdf.numPages).toBeGreaterThanOrEqual(1);
  expect(text).toContain("cloud-journey");
  expect(text).toMatch(/deck brush/i);
  // Verdict consistency: the engine passed this case, and the export agrees —
  // one passed, nothing failed, nothing unchecked.
  expect(text).toMatch(/1\s*Passed/i);
  expect(text).not.toMatch(/1\s*Failed/i);
  // None of the planner's internal vocabulary reaches a reader.
  for (const internal of ["allowedSteps", "observe act observe compare"]) {
    expect(text).not.toContain(internal);
  }

  // 6. Downloading again does not start anything. The export is built from the
  //    snapshot already in the page; no run is submitted either way.
  const [second] = await Promise.all([
    page.waitForEvent("download", { timeout: 120_000 }),
    page.getByRole("button", { name: /Download PDF/i }).click(),
  ]);
  expect(second.suggestedFilename()).toBe("cloud-journey_Validation_Report.pdf");
  expect(readFileSync(await second.path()).subarray(0, 5).toString()).toBe("%PDF-");
  expect(backend.executions).toEqual([]);
  expect(backend.reportFetches.length).toBe(fetchesBeforeDownload);

  // 7. Sign out, and land back on the sign-in screen.
  await page.getByRole("button", { name: /Sign out/i }).first().click();
  await expect(page.getByRole("button", { name: /Sign in/i }).first()).toBeVisible({
    timeout: 30_000,
  });

  // The page sent the CSRF token the service set beside the session, so the
  // real route's forgery check would be satisfied by a genuine sign-out.
  expect(backend.signOutCsrf).toBe(CSRF_TOKEN);

  // 8. Nothing of the report or its evidence is left on the page, and nothing
  //    was started. A report still on screen after a sign-out is a disclosure
  //    to whoever uses the machine next.
  await expect(page.getByRole("heading", { name: /Validation report/i })).toHaveCount(0);
  await expect(page.getByText(/deck brush/i)).toHaveCount(0);
  await expect(page.getByText(/Executive summary/i)).toHaveCount(0);
  await expect(page.locator("img[src^='data:image']")).toHaveCount(0);
  expect(backend.executions).toEqual([]);

  // And the history it had read is gone with it — the next person at this
  // machine is offered a sign-in, not somebody else's runs.
  await expect(page.getByText(RUN_ID)).toHaveCount(0);

  await context.close();
});
