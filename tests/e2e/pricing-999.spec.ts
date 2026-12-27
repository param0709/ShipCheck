import { readFileSync } from "node:fs";

import { expect, test } from "@playwright/test";

/**
 * The reproduction from the sprint brief, end to end in the browser: a PRD
 * whose two rules both turn on ₹999, with only the two exact-₹999 cases
 * approved. Both must run on a real ₹999 cart and both must pass on VoltCart
 * as it stands, because at that subtotal the shop is right.
 */
test("the two ₹999 cases run on a ₹999 cart and both pass", async ({ page }) => {
  await page.goto("/demo");
  await page.getByRole("button", { name: "Continue to the document" }).click();
  await page.locator("#prd-file").setInputFiles("tests/fixtures/VoltCart_999_PRD.pdf");
  await expect(page.getByText(/\d+ requirements found/)).toBeVisible();
  await page.getByRole("button", { name: "Review requirements" }).click();

  // Both rules came out of the document, with the figures it states.
  await expect(page.getByRole("cell", { name: "R01", exact: true })).toBeVisible();
  await expect(page.getByRole("cell", { name: "R02", exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Continue to testing preferences" }).click();
  await page.getByRole("checkbox", { name: /Business rules/ }).check();
  await expect(page.getByRole("checkbox", { name: /Desktop/ })).toBeChecked();
  await page.getByRole("button", { name: "Generate test plan" }).click();

  // Approve only the two cases the brief names: the exact ₹999 input under
  // each rule. Everything else is deselected, so nothing else can earn credit.
  // Each requirement's cases are behind its own group header.
  const groups = page.getByRole("button", { expanded: false });
  for (let index = (await groups.count()) - 1; index >= 0; index -= 1) {
    await groups.nth(index).click();
  }

  const boxes = page.getByRole("checkbox");
  const wanted: string[] = [];
  for (let index = 0; index < (await boxes.count()); index += 1) {
    const box = boxes.nth(index);
    const id = await box.getAttribute("id");
    if (id === null || !id.startsWith("case-")) continue;
    const label = await page.locator(`label[for="${id}"]`).innerText();
    const keep = /exactly ₹999/.test(label);
    if (keep) wanted.push(label.replace(/\s+/g, " ").trim());
    if ((await box.isChecked()) !== keep) await box.click();
  }
  expect(wanted).toHaveLength(2);
  expect(wanted.join(" | ")).toMatch(/SAVE10|discount/);
  expect(wanted.join(" | ")).toMatch(/delivery/i);
  await expect(page.getByText("2 tests selected")).toBeVisible();

  await page.getByRole("button", { name: "Review & approve" }).click();
  await page.getByRole("button", { name: "Approve & start testing" }).click();
  await expect(page.getByRole("button", { name: "See the report" })).toBeVisible({ timeout: 120_000 });
  await page.getByRole("button", { name: "See the report" }).click();

  // Two tests, both passed: no defect and nothing unchecked, which is the
  // right answer, because VoltCart is correct at exactly ₹999.
  await expect(page.getByRole("tab", { name: "Defects", exact: true })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Unchecked", exact: true })).toBeVisible();
  await page.getByRole("tab", { name: /^Test cases/ }).click();
  const table = page.getByRole("table");
  await expect(table).toContainText("exactly ₹999");
  const rows = await table.getByRole("row").allInnerTexts();
  const ran = rows.filter((row) => /exactly ₹999/.test(row));
  expect(ran).toHaveLength(2);
  for (const row of ran) expect(row.toLowerCase()).toContain("passed");

  // The evidence says ₹999 was the cart that was tested.
  await page
    .locator("table tbody tr")
    .filter({ hasText: "exactly ₹999" })
    .first()
    .getByRole("button")
    .click();
  const panel = page.getByRole("dialog").filter({ hasText: "EXPECTED RESULT" });
  await expect(panel).toContainText("₹999");
  await expect(panel).toContainText("Read the subtotal before any discount: ₹999.");
  await page.getByRole("button", { name: "Close panel" }).click();

  // A report where everything passed still exports: a full ring has no gap to
  // draw, and asking for one used to fail the whole document.
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 120_000 }),
    page.getByRole("button", { name: /Download PDF/ }).click(),
  ]);
  const bytes = readFileSync(await download.path());
  expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
  expect(page.getByText(/The export could not be built/)).toHaveCount(0);
});
