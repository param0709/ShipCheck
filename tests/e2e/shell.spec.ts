import { expect, test } from "@playwright/test";

test("the public shell serves its routes and observes a real DOM change", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("validation agent");
  await expect(page.getByText("For sites you are authorised to test only", { exact: false })).toBeVisible();

  // A deep link must resolve on refresh, not 404.
  await page.goto("/install");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Run ShipCheck");

  // The workspace opens at its first step rather than showing a finished state.
  await page.goto("/demo");
  await expect(page.getByText("Step 1 of 7")).toBeVisible();
});

test("no project data is written to persistent browser storage", async ({ page }) => {
  await page.goto("/");
  const stored = await page.evaluate(() => ({
    local: window.localStorage.length,
    session: window.sessionStorage.length,
  }));
  expect(stored).toEqual({ local: 0, session: 0 });
});
