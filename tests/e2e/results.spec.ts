import { expect, test, type Page } from "@playwright/test";

/** Runs the demo against its own PRD and lands on the finished report. */
async function runToReport(page: Page, category: RegExp): Promise<void> {
  await page.goto("/demo");
  await page.getByRole("button", { name: "Continue to the document" }).click();
  await page.getByRole("button", { name: "Use sample PRD" }).click();
  await page.getByRole("button", { name: "Review requirements" }).click();
  await page.getByRole("button", { name: "Continue to testing preferences" }).click();
  await page.getByRole("checkbox", { name: category }).check();
  await page.getByRole("button", { name: "Generate test plan" }).click();
  await page.getByRole("button", { name: "Review & approve" }).click();
  await page.getByRole("button", { name: "Approve & start testing" }).click();
  await expect(page.getByRole("button", { name: "See the report" })).toBeVisible({ timeout: 120_000 });
  await page.getByRole("button", { name: "See the report" }).click();
  await expect(page.getByRole("heading", { name: "Validation report" })).toBeVisible();
}

/** "16 Passed", as the legend writes it. */
function number(text: string, label: string): number {
  const match = new RegExp(`(\\d+)\\s+${label}`, "u").exec(text);
  return Number(match?.[1] ?? "-1");
}

/** "Satisfied" above "7", as a card writes it. */
function card(text: string, label: string): number {
  const match = new RegExp(`${label}\\s+(\\d+)`, "u").exec(text);
  return Number(match?.[1] ?? "-1");
}

/**
 * A20. Every tab is a view of one measured snapshot, so the figures on the
 * dashboard, in the tables and on the chips have to agree with each other.
 */
test("the dashboard, tables and tabs all reconcile against one snapshot", async ({ page }) => {
  await runToReport(page, /Business rules/);

  const cards = await page.locator("div.grid").first().innerText();
  const requirements = card(cards, "Requirements");
  const satisfied = card(cards, "Satisfied");
  const failed = card(cards, "Failed");
  const unchecked = card(cards, "Unchecked");
  expect(satisfied + failed + unchecked).toBe(requirements);

  const outcomes = await page.getByText(/\d+ Passed/).locator("xpath=../..").innerText();
  const passedCases = number(outcomes, "Passed");
  const failedCases = number(outcomes, "Failed");
  const uncheckedCases = number(outcomes, "Unchecked");

  // The requirements table counts the same cases the donut counts.
  await page.getByRole("tab", { name: /^Requirements/ }).click();
  const rows = page.locator("table tbody tr");
  await expect(rows.first()).toBeVisible();
  expect(await rows.count()).toBe(requirements);

  await page.getByRole("tab", { name: /^Test cases/ }).click();
  const shown = await page.getByText(/of \d+ tests shown/).innerText();
  const total = Number(/of (\d+) tests/.exec(shown)?.[1] ?? "-1");
  expect(passedCases + failedCases + uncheckedCases).toBe(total);

  // The tab badges carry the same counts as the tables behind them.
  const defectsTab = await page.getByRole("tab", { name: /^Defects/ }).innerText();
  await page.getByRole("tab", { name: /^Defects/ }).click();
  const defectLine = await page.getByText(/\d+ defects? ·/).innerText();
  expect(defectLine.startsWith(defectsTab.replace(/\D/gu, ""))).toBe(true);

  // No release advice anywhere on the page.
  const body = await page.locator("main").innerText();
  expect(body).not.toMatch(/go\/no-go|ready to ship|safe to release|do not release/i);
});

/**
 * A21. Failures that describe the same behaviour group into one defect with
 * links to every case, and the evidence panel carries the real detail.
 */
test("equivalent failures group into one defect with evidence and steps", async ({ page }) => {
  await runToReport(page, /Business rules/);
  await page.getByRole("tab", { name: /^Defects/ }).click();

  const rows = page.locator("table tbody tr");
  const count = await rows.count();
  expect(count).toBeGreaterThan(1);

  // At least one group covers more than one case, and the arithmetic adds up.
  const line = await page.getByText(/\d+ defects? · \d+ affected tests/).innerText();
  const defects = Number(/^(\d+)/.exec(line)?.[1] ?? "0");
  const affected = Number(/· (\d+) affected/.exec(line)?.[1] ?? "0");
  expect(affected).toBeGreaterThan(defects);

  await rows.first().getByRole("button").click();
  const panel = page.getByRole("dialog");
  await expect(panel.getByText("Steps to reproduce")).toBeVisible();
  await expect(panel.getByText(/Open http/)).toBeVisible();
  await expect(panel.getByText(/Confirmed by repeating the check/)).toBeVisible();

  // The masked screenshot opens full screen and Escape brings focus back.
  const thumbnail = panel.locator("img").first();
  await expect(thumbnail).toBeVisible();
  await thumbnail.click();
  const lightbox = page.getByRole("dialog", { name: /^Evidence for/ });
  await expect(lightbox).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(lightbox).toBeHidden();

  // Filtering to a severity that is present keeps rows; a search with no match explains itself.
  await page.getByRole("combobox", { name: "Severity" }).selectOption("high");
  await expect(page.locator("table tbody tr").first()).toBeVisible();
  await page.getByRole("searchbox", { name: "Search defects" }).fill("zzzz-no-such-defect");
  await expect(page.getByRole("status")).toContainText("No defect matches");
});

/**
 * A22. A rerun narrows the scope, asks for a fresh approval, compares only
 * like cases and marks everything it did not test again as stale.
 */
test("rerunning failed tests needs fresh approval and compares like with like", async ({ page }) => {
  await runToReport(page, /Business rules/);

  const firstShown = await page.getByRole("tab", { name: /^Test cases/ }).click();
  expect(firstShown).toBeUndefined();
  const before = await page.getByText(/of \d+ tests shown/).innerText();
  const total = Number(/of (\d+) tests/.exec(before)?.[1] ?? "-1");

  // This run does have unchecked tests: the two whose approved subtotal the
  // catalogue cannot reach. A rerun of them is a real scope, and it still has
  // to come back for approval rather than starting on its own.
  await page.getByText("Rerun tests").click();
  await page.getByRole("button", { name: "Rerun unchecked tests" }).click();
  await expect(page.getByRole("heading", { name: "Review test plan" })).toBeVisible();
  await expect(page.getByText(/[1-9]\d* tests selected/)).toBeVisible();
  await page.getByRole("button", { name: "Back to preferences" }).click();
  await page.getByRole("button", { name: "Generate test plan" }).click();
  await page.getByRole("button", { name: "Review & approve" }).click();
  await page.getByRole("button", { name: "Approve & start testing" }).click();
  await expect(page.getByRole("button", { name: "See the report" })).toBeVisible({ timeout: 120_000 });
  await page.getByRole("button", { name: "See the report" }).click();

  await page.getByText("Rerun tests").click();
  await page.getByRole("button", { name: "Rerun failed tests" }).click();
  // A rerun never starts by itself: the plan comes back for a fresh approval.
  await expect(page.getByRole("heading", { name: "Review test plan" })).toBeVisible();
  await page.getByRole("button", { name: "Review & approve" }).click();
  await page.getByRole("button", { name: "Approve & start testing" }).click();
  await expect(page.getByRole("button", { name: "See the report" })).toBeVisible({ timeout: 120_000 });
  await page.getByRole("button", { name: "See the report" }).click();

  // Run 01 was the full run, run 02 the unchecked rerun, run 03 this one.
  await expect(page.getByText("Run 03")).toBeVisible();
  await expect(page.getByText(/Compared with run 2/)).toBeVisible();
  await expect(page.getByText(/comparable tests?:/)).toBeVisible();
  await expect(page.getByText(/carried over from the earlier run and marked/)).toBeVisible();

  // The passing tests were not run again, so they are shown as stale, and the
  // report still covers every case from both runs.
  await page.getByRole("tab", { name: /^Test cases/ }).click();
  const after = await page.getByText(/of \d+ tests shown/).innerText();
  expect(Number(/of (\d+) tests/.exec(after)?.[1] ?? "-1")).toBe(total);
  await expect(page.getByTitle("Carried over from an earlier run. It was not tested again.").first()).toBeVisible();
});

/**
 * Every unchecked test has to explain itself on screen: what was attempted,
 * where it stopped, a machine-readable code, the page as it was, each attempt,
 * and what the reader can do next.
 */
test("an unchecked test explains where it stopped and what was collected", async ({ page }) => {
  await runToReport(page, /Business rules/);

  const tab = page.getByRole("tab", { name: /^Unchecked/ });
  await tab.click();
  const entries = page.locator("li", { hasText: "Why it is unchecked" });
  await expect(entries.first()).toBeVisible();

  const first = entries.first();
  await expect(first).toContainText("What ShipCheck attempted");
  await expect(first).toContainText("Where it stopped");
  await expect(first).toContainText("What you can do next");

  // The technical details open, and carry a code and the page's own counts.
  await first.locator("summary").click();
  await expect(first).toContainText(/UNSUPPORTED_INTENT|EMPTY_CATALOGUE|PRODUCT_NOT_FOUND|CONTROL_NOT_FOUND|INPUT_NOT_FOUND|AMBIGUOUS_CONTROL|TEST_DATA_UNAVAILABLE|EXECUTION_TIMEOUT|CART_TARGET_UNREACHABLE|UNKNOWN_EXECUTION_ERROR/);
  await expect(first).toContainText("Products read:");
  await expect(first).toContainText("First attempt");

  // Nothing on screen carries a capability token or a query string.
  await expect(first).not.toContainText("cap=");
});
