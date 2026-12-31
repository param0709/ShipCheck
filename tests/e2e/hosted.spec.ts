/**
 * The hosted site: a test of somebody's website runs in the cloud service or
 * not at all. The preview server here has no API behind it, which is exactly an
 * outage; the service is stubbed in where a test needs it to be back.
 */
import { expect, test, type Page } from "@playwright/test";

const LOCAL_RUNNING = /npm |git clone|start:local|local runner|your (own )?computer|your terminal|on your mac|reviewed plan/i;

interface Service {
  up: boolean;
  /** Statuses for the next submissions, then 202. */
  submitFailures: number[];
  readonly submissions: string[];
  readonly localCalls: string[];
}

async function service(page: Page, start: Partial<Service> = {}): Promise<Service> {
  const state: Service = { up: true, submitFailures: [], submissions: [], localCalls: [], ...start };
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path.startsWith("/api/run") || path === "/api/session") state.localCalls.push(path);
    if (!state.up) return route.fulfill({ status: 502, json: { reason: "The backend could not be reached." } });
    if (path === "/api/health") return route.fulfill({ json: { status: "ok", runtime: "cloud" } });
    if (path === "/api/auth/me") return route.fulfill({ json: { signedIn: true } });
    if (path === "/api/cloud/runs" && request.method() === "GET") return route.fulfill({ json: { runs: [] } });
    if (path === "/api/cloud/runs") {
      state.submissions.push((request.postDataJSON() as { attempt: string }).attempt);
      const failure = state.submitFailures.shift();
      if (failure !== undefined) return route.fulfill({ status: failure, json: { reason: "down" } });
      return route.fulfill({ status: 202, json: { run: { runId: "run_hosted" } } });
    }
    return route.fulfill({ status: 502, json: {} });
  });
  return state;
}

async function approvePlan(page: Page): Promise<void> {
  await page.getByLabel("Address").fill("shop.example.com");
  await page.getByRole("button", { name: "Continue to the document" }).click();
  await page.locator("#prd-file").setInputFiles("apps/web/public/samples/VoltCart_Sample_PRD.pdf");
  await page.getByRole("button", { name: "Review requirements" }).click();
  await page.getByRole("button", { name: "Continue to testing preferences" }).click();
  await page.getByRole("checkbox", { name: /Business rules/ }).check();
  await page.getByRole("button", { name: "Generate test plan" }).click();
  await page.getByRole("button", { name: "Review & approve" }).click();
  await page.getByRole("button", { name: "Approve & start testing" }).click();
}

test("no hosted screen tells anybody to run ShipCheck somewhere else", async ({ page }) => {
  for (const path of ["/", "/install", "/workspace", "/demo"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    expect(await page.locator("body").innerText(), path).not.toMatch(LOCAL_RUNNING);
    await expect(page.getByRole("link", { name: /Install/i })).toHaveCount(0);
  }
  await page.goto("/");
  for (const question of await page.getByRole("button", { name: /\?$/ }).all()) {
    await question.click();
    expect(await page.locator("body").innerText()).not.toMatch(LOCAL_RUNNING);
  }
});

test("an outage is named, offers a retry, and clears when the service is back", async ({ page }) => {
  const backend = await service(page, { up: false });
  await page.goto("/workspace");
  await expect(page.getByRole("alert")).toContainText("The testing service is unavailable");
  await expect(page.getByLabel("Plan file")).toHaveCount(0);
  expect(await page.locator("body").innerText()).not.toMatch(LOCAL_RUNNING);

  await page.getByLabel("Address").fill("shop.example.com");
  backend.up = true;
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByText("you need nothing installed")).toBeVisible();
  await expect(page.getByText("The testing service is unavailable")).toHaveCount(0);
  // What the person had typed is still there.
  await expect(page.getByLabel("Address")).toHaveValue("shop.example.com");
});

test("an approved plan waits for the service and never runs anywhere else", async ({ page }) => {
  const backend = await service(page, { up: false });
  await page.goto("/workspace");
  await approvePlan(page);
  await expect(page.getByRole("heading", { name: "Your run has not started" })).toBeVisible();
  await expect(page.getByText("Passed")).toHaveCount(0);
  expect(backend.submissions).toEqual([]);

  backend.up = true;
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByRole("heading", { name: "Running validation" })).toBeVisible();
  await expect.poll(() => backend.submissions.length).toBe(1);
  expect(backend.localCalls).toEqual([]);
});

test("a submission that does not arrive is retried as the same execution", async ({ page }) => {
  const backend = await service(page, { submitFailures: [502] });
  await page.goto("/workspace");
  await expect(page.getByText("you need nothing installed")).toBeVisible();
  await approvePlan(page);
  await expect(page.getByRole("heading", { name: "Your run is not confirmed" })).toBeVisible();

  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByRole("heading", { name: "Running validation" })).toBeVisible();
  await expect(page.getByRole("alert")).toContainText("Lost contact");
  await expect(page.getByRole("button", { name: "Retry now" })).toBeVisible();
  expect(backend.submissions).toHaveLength(2);
  expect(backend.submissions[1]).toBe(backend.submissions[0]);
  expect(backend.localCalls).toEqual([]);
});
