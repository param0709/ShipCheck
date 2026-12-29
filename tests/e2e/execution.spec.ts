import { expect, test, type Page } from "@playwright/test";

/** Reaches an approved plan the short way, with one category selected. */
async function approvePlan(page: Page, category: RegExp): Promise<void> {
  await page.goto("/demo");
  await page.getByRole("button", { name: "Continue to the document" }).click();
  await page.getByRole("button", { name: "Use sample PRD" }).click();
  await page.getByRole("button", { name: "Review requirements" }).click();
  await page.getByRole("button", { name: "Continue to testing preferences" }).click();
  await page.getByRole("checkbox", { name: category }).check();
  await page.getByRole("button", { name: "Generate test plan" }).click();
  await page.getByRole("button", { name: "Review & approve" }).click();
  await page.getByRole("button", { name: "Approve & start testing" }).click();
  await expect(page.getByRole("heading", { name: "Running validation" })).toBeVisible();
}

async function waitForEnd(page: Page): Promise<void> {
  await expect(page.getByRole("button", { name: "See the report" })).toBeVisible({ timeout: 120_000 });
}

/**
 * A16 in the browser: the demo drives the real shop and reports what it saw.
 * VoltCart has ten seeded defects, so a run of its own PRD must report both
 * matches and confirmed mismatches, never a clean sweep either way.
 */
test("a real run reports matches and confirmed mismatches from the shop itself", async ({ page }) => {
  await approvePlan(page, /Business rules/);
  await waitForEnd(page);

  const activity = page.getByRole("list", { name: "Live activity" });
  await expect(activity.getByText("confirmed mismatch").first()).toBeVisible();
  await expect(activity.getByText("matched the requirement").first()).toBeVisible();

  // The counters are the run's own, and they add up to what was processed.
  const counts = await page.locator("div.grid").first().innerText();
  const [passed, failed, unchecked] = [...counts.matchAll(/(\d+)\s+(Passed|Failed|Unchecked)/g)].map((match) =>
    Number(match[1]),
  );
  const processed = await page.getByText(/of \d+ tests complete/).innerText();
  const done = Number(/^(\d+) of/.exec(processed)?.[1] ?? "-1");
  expect((passed ?? 0) + (failed ?? 0) + (unchecked ?? 0)).toBe(done);
  expect(failed ?? 0).toBeGreaterThan(0);
  expect(passed ?? 0).toBeGreaterThan(0);
});

/** A16. A mismatch is repeated in a clean session before it is a defect. */
test("a confirmed mismatch is repeated before it is reported", async ({ page }) => {
  await approvePlan(page, /Business rules/);
  await waitForEnd(page);

  const activity = page.getByRole("list", { name: "Live activity" });
  await expect(activity.getByText(/Repeating .* from a clean state/).first()).toBeVisible();
  await expect(activity.getByText(/Expected .*, observed/).first()).toBeVisible();
});

/** A18. Progress is the run's own, and the clock is real. */
test("the live view shows real counts, the current case and elapsed time", async ({ page }) => {
  await approvePlan(page, /Business rules/);

  const bar = page.getByRole("progressbar", { name: "Tests complete" });
  await expect(bar).toBeVisible();
  await expect(page.getByText(/\d+:\d\d elapsed/)).toBeVisible();

  await waitForEnd(page);
  await expect(bar).toHaveAttribute("aria-valuenow", "100");
  await expect(page.getByText("Every approved test was processed.")).toBeVisible();
});

/** A18. Cancelling stops the run and never claims it finished. */
test("cancelling stops the run and says so", async ({ page }) => {
  await approvePlan(page, /Business rules/);
  await page.getByRole("button", { name: "Stop this run" }).click();

  await expect(page.getByText("Cancelled. Only the tests that finished are in the report.")).toBeVisible({
    timeout: 60_000,
  });
  const bar = page.getByRole("progressbar", { name: "Tests complete" });
  const percent = Number(await bar.getAttribute("aria-valuenow"));
  expect(percent).toBeLessThan(100);
  // Once the run has stopped there is nothing left to stop: the control is
  // gone rather than left enabled over a finished run.
  await expect(page.getByRole("button", { name: "Stop this run" })).toBeDisabled();
});
