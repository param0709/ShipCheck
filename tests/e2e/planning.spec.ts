import { expect, test, type Page } from "@playwright/test";

async function reachPreferences(page: Page): Promise<void> {
  await page.goto("/demo");
  await page.getByRole("button", { name: "Continue to the document" }).click();
  await page.getByRole("button", { name: "Use sample PRD" }).click();
  await page.getByRole("button", { name: "Review requirements" }).click();
  await page.getByRole("button", { name: "Continue to testing preferences" }).click();
  await expect(page.getByRole("heading", { name: "Testing preferences" })).toBeVisible();
}

test("no category is selected for you, and nothing can be planned without one", async ({ page }) => {
  await reachPreferences(page);
  await expect(page.getByText("0 selected")).toBeVisible();
  await expect(page.getByText("Screen sizes", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("checkbox")).toHaveCount(6);
  await expect(page.getByRole("button", { name: "Generate test plan" })).toBeDisabled();
  await expect(page.getByText("With none selected there is nothing to plan")).toBeVisible();
});

test("regression is unavailable until a run has finished, with the reason", async ({ page }) => {
  await reachPreferences(page);
  await expect(page.getByLabel(/Regression/)).toBeDisabled();
  await expect(page.getByText("Available once a run has finished in this session")).toBeVisible();
});

test("clicking the tile text toggles the box exactly once", async ({ page }) => {
  await reachPreferences(page);
  const box = page.getByRole("checkbox", { name: /Functional/ });
  await page.getByText("Does the behaviour happen at all?").click();
  await expect(box).toBeChecked();
  await expect(page.getByText("1 selected")).toBeVisible();
});

test("the plan groups cases by requirement and respects the budget", async ({ page }) => {
  await reachPreferences(page);
  for (const name of [/Functional/, /Business rules/, /Form validation/, /End to end/]) {
    await page.getByRole("checkbox", { name }).check();
  }
  await page.getByRole("button", { name: "Generate test plan" }).click();

  await expect(page.getByRole("heading", { name: "Review test plan" })).toBeVisible();
  const heading = await page.getByText(/tests selected · \d+ requirements/).textContent();
  const selected = Number(/(\d+) tests selected/.exec(heading ?? "")?.[1] ?? "0");
  expect(selected).toBeGreaterThan(0);
  expect(selected).toBeLessThanOrEqual(20);

  // R03's group is open and shows its ₹500 boundary case.
  await expect(page.getByText("exactly ₹500")).toBeVisible();
});

test("the plan says what it does not cover", async ({ page }) => {
  await reachPreferences(page);
  await page.getByRole("checkbox", { name: /Functional/ }).check();
  await page.getByRole("button", { name: "Generate test plan" }).click();
  await page.getByText(/things this plan does not cover/).click();
  await expect(page.getByText("Its category is not selected").first()).toBeVisible();
});

test("one approval shows the whole scope and nothing starts from the plan alone", async ({ page }) => {
  await reachPreferences(page);
  await page.getByRole("checkbox", { name: /Business rules/ }).check();
  await page.getByRole("button", { name: "Generate test plan" }).click();
  await page.getByRole("button", { name: "Review & approve" }).click();

  const dialog = page.getByRole("dialog", { name: "Review and approve the test plan" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Origin it may reach");
  await expect(dialog).toContainText("/voltcart");
  await expect(dialog).toContainText("up to 5, 25 in total");
  await expect(dialog).toContainText("15 minutes of active testing");
  await expect(dialog).toContainText("Never sign in, pay, buy");
  await expect(dialog.getByRole("button", { name: "Approve & start testing" })).toBeEnabled();
  // Nothing has started: the plan is still on screen behind the confirmation.
  await expect(page.getByRole("heading", { name: "Review test plan" })).toBeVisible();
});

test("changing a requirement invalidates the plan built from it", async ({ page }) => {
  await reachPreferences(page);
  await page.getByRole("checkbox", { name: /Business rules/ }).check();
  await page.getByRole("button", { name: "Generate test plan" }).click();
  await expect(page.getByText(/tests selected/)).toBeVisible();

  await page.getByRole("button", { name: "Back to preferences" }).click();
  await page.getByRole("button", { name: "Back" }).click();
  await page.getByRole("row", { name: /R03/ }).getByRole("button", { name: "Edit" }).click();
  await page.getByLabel("Requirement", { exact: true }).fill("Cap SAVE10 at ₹250");
  await page.getByRole("button", { name: "Close the editor" }).click();

  await page.getByRole("button", { name: "Continue to testing preferences" }).click();
  await expect(page.getByText(/Business rules/)).toBeVisible();
  // The plan is gone until it is generated again from the changed requirement.
  await page.getByRole("button", { name: "Generate test plan" }).click();
  await expect(page.getByText("Cap SAVE10 at ₹250: the ordinary case")).toBeVisible();
});

test("deselecting every case leaves nothing to approve", async ({ page }) => {
  await reachPreferences(page);
  await page.getByRole("checkbox", { name: /Business rules/ }).check();
  await page.getByRole("button", { name: "Generate test plan" }).click();

  // Open every group, so nothing stays selected out of sight.
  const groups = page.locator("section button[aria-expanded]");
  for (let index = 0; index < (await groups.count()); index += 1) {
    const group = groups.nth(index);
    if ((await group.getAttribute("aria-expanded")) === "false") await group.click();
  }
  const boxes = page.getByRole("checkbox");
  for (let index = 0; index < (await boxes.count()); index += 1) {
    const box = boxes.nth(index);
    if (await box.isChecked()) await box.uncheck();
  }
  await expect(page.getByText("Nothing is selected, so there is nothing to approve")).toBeVisible();
  await expect(page.getByRole("button", { name: "Review & approve" })).toBeDisabled();
});
