import { expect, test, type Page } from "@playwright/test";
import { buildServer, type LocalServer } from "@shipcheck/agent";

process.env["SHIPCHECK_HEADLESS"] ??= "true";

let local: LocalServer;
let base: string;

test.beforeAll(async () => {
  local = buildServer(0);
  base = await local.app.listen({ port: 0, host: "127.0.0.1" });
});
test.afterAll(async () => {
  await local.runs.stop();
  await local.app.close();
});

const home = (): string => `${base}/?cap=${local.capability.value}`;

async function fillDetails(page: Page, url: string): Promise<void> {
  await page.getByLabel("Address").fill(url);
  await page.getByRole("button", { name: "Continue to the document" }).click();
}

test("Get Started reaches a plan for an external site, and the agent accepts it", async ({ page }) => {
  await page.goto(home());
  await page.getByRole("link", { name: "Get Started" }).click();
  await expect(page).toHaveURL(/\/workspace\?cap=/);
  await expect(page.getByText("External mode")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Test my website" })).toBeVisible();

  // The address is the only thing asked for: no industry to pick, no account
  // on the shop, no registration, and no separate permission screen.
  await expect(page.getByRole("button", { name: "Continue to the document" })).toBeDisabled();
  await expect(page.getByText(/You confirm that once, when you approve the plan/)).toBeVisible();
  await expect(page.getByLabel(/I own this website/)).toHaveCount(0);
  await fillDetails(page, "not a site");
  await expect(page.getByRole("alert")).toContainText("not a website address");
  await fillDetails(page, "127.0.0.1:4325");

  // Straight to the document, with the address kept as the project's name.
  await expect(page.getByRole("heading", { name: "Upload the requirements" })).toBeVisible();

  await page.locator("#prd-file").setInputFiles("apps/web/public/samples/VoltCart_Sample_PRD.pdf");
  await expect(page.getByText("10 requirements found")).toBeVisible();
  await page.getByRole("button", { name: "Review requirements" }).click();
  await expect(page.getByRole("cell", { name: "R03", exact: true })).toBeVisible();
  // The industry is a fact of the product, not a question, and there is
  // nothing to confirm here.
  await expect(page.getByText("Online shop")).toBeVisible();
  await expect(page.getByRole("button", { name: "Confirm domain" })).toHaveCount(0);
  await page.getByRole("button", { name: "Continue to testing preferences" }).click();
  await page.getByRole("checkbox", { name: /Business rules/ }).check();
  await page.getByRole("button", { name: "Generate test plan" }).click();
  await expect(page.getByRole("heading", { name: "Review test plan" })).toBeVisible();
  await expect(page.getByText(/[1-9]\d* tests selected/)).toBeVisible();

  await page.getByRole("button", { name: "Review & approve" }).click();
  await expect(page.getByRole("dialog")).toContainText("http://127.0.0.1:4325/");
  // The one confirmation of permission lives here, in the approval itself.
  await expect(page.getByRole("dialog")).toContainText("permission to test it");
  await expect(page.getByRole("dialog")).toContainText("no account on the shop");
  const accepted = page.waitForResponse((response) => response.url().endsWith("/api/run"));
  await page.getByRole("button", { name: "Approve & start testing" }).click();
  expect((await accepted).status()).toBe(200);
  await expect(page.getByRole("list", { name: "Live activity" }).getByRole("listitem").first()).toBeVisible();
  await page.getByRole("button", { name: "Stop this run" }).click();
});

test("the session survives moving between pages and a reload, and is never stored", async ({ page }) => {
  await page.goto(home());
  await page.getByRole("navigation").getByRole("link", { name: "Installation" }).click();
  await page.getByRole("link", { name: "ShipCheck home" }).click();
  await page.getByRole("link", { name: "Test My Website" }).click();
  await expect(page.getByText("External mode")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Address")).toBeEditable();
  await page.getByRole("link", { name: "Exit" }).click();
  await page.getByRole("link", { name: "Try Interactive Demo" }).click();
  await expect(page.getByText("Demo mode")).toBeVisible();
  const stored = await page.evaluate(() => [window.localStorage.length, window.sessionStorage.length, document.cookie]);
  expect(stored).toEqual([0, 0, ""]);
});

for (const [name, query] of [["no", ""], ["an old", "?cap=b2xk"]] as const) {
  test(`a tab with ${name} capability is told how to connect and gets no workspace`, async ({ page }) => {
    await page.goto(`${base}/${query}`);
    await page.getByRole("link", { name: "Get Started" }).click();
    await expect(page.getByRole("heading", { name: "Open the link from your terminal" })).toBeVisible();
    await expect(page.getByLabel("Address")).toHaveCount(0);
  });
}

test("the hosted build prepares an external run and hands the run itself over", async ({ page }) => {
  await page.goto("/workspace");
  await expect(page).toHaveURL(/\/workspace$/);
  await expect(page.getByText("Step 1 of 7")).toBeVisible();
  await expect(page.getByLabel("Address")).toBeVisible();
  await expect(page.getByText("on your own computer", { exact: false })).toBeVisible();
});
