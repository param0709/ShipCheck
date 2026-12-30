import { expect, test } from "@playwright/test";

import { VOLTCART_GOLD } from "../qa/voltcart-gold.js";

/**
 * A28. The blinded benchmark.
 *
 * The run happens first and sees nothing from this file: the agent is driven
 * through the ordinary demo, from the sample PRD, with no hint of what is
 * wrong with the shop. Only once the report exists is it compared with the
 * gold list, here, in the test process. The numbers this prints are the ones
 * recorded in docs/benchmark.md.
 */

/** Test-only: a phrase from the report that identifies each seeded defect. */
const EVIDENCE: Record<string, RegExp> = {
  "search-case-sensitive": /is not listed|no products match/i,
  "quantity-below-one": /₹0|below one unit|quantity/i,
  "discount-cap-ignored": /₹300 off/i,
  "email-without-dot": /no message appeared|entry was accepted/i,
  "price-sort-lexicographic": /prices read/i,
  "category-filter-leak": /accessories.*still listed|still listed/i,
  "free-delivery-threshold": /free delivery/i,
  "duplicate-cart-line": /2 cart lines|two cart lines/i,
  "stale-coupon": /still taken off|₹49\.90/i,
  "pincode-five-digits": /no message appeared|entry was accepted/i,
};

test("the agent finds the seeded defects without ever being told about them", async ({ page }) => {
  test.setTimeout(180_000);

  await page.goto("/demo");
  await page.getByRole("button", { name: "Continue to the document" }).click();
  await page.getByRole("button", { name: "Use sample PRD" }).click();
  await page.getByRole("button", { name: "Review requirements" }).click();
  await page.getByRole("button", { name: "Continue to testing preferences" }).click();
  for (const category of [/Functional/, /Business rules/, /Form validation/, /End to end/, /Responsive/]) {
    const box = page.getByRole("checkbox", { name: category });
    if (await box.isEnabled()) await box.check();
  }
  await page.getByRole("button", { name: "Generate test plan" }).click();
  await page.getByRole("button", { name: "Review & approve" }).click();
  await page.getByRole("button", { name: "Approve & start testing" }).click();
  await expect(page.getByRole("button", { name: "See the report" })).toBeVisible({ timeout: 150_000 });
  await page.getByRole("button", { name: "See the report" }).click();

  // What the report says, with no knowledge of the gold list.
  await page.getByRole("tab", { name: /^Defects/ }).click();
  const defects = await page.locator("table tbody tr").allInnerTexts();
  await page.getByRole("tab", { name: /^Requirements/ }).click();
  const requirementRows = await page.locator("table tbody tr").allInnerTexts();
  const reportText = `${defects.join("\n")}\n${requirementRows.join("\n")}`;

  const found: string[] = [];
  const missed: string[] = [];
  for (const seeded of VOLTCART_GOLD) {
    const row = requirementRows.find((text) => text.startsWith(seeded.requirement));
    const reported = row !== undefined && /DEF-\d+/u.test(row);
    const evidence = EVIDENCE[seeded.key];
    const described = evidence !== undefined && evidence.test(reportText);
    if (reported && described) found.push(seeded.key);
    else missed.push(seeded.key);
  }

  // A confirmed defect that maps to no seeded behaviour is a false positive.
  const goldRequirements = new Set(VOLTCART_GOLD.map((seeded) => seeded.requirement));
  const unmapped: string[] = [];
  for (const row of requirementRows) {
    const id = /^(\w+)/u.exec(row)?.[1] ?? "";
    if (/DEF-\d+/u.test(row) && !goldRequirements.has(id)) unmapped.push(id);
  }

  const uncheckedTab = await page.getByRole("tab", { name: /^Unchecked/ }).innerText();
  const unchecked = Number(/\d+/u.exec(uncheckedTab)?.[0] ?? "0");

  console.log(
    `benchmark: found ${String(found.length)}/${String(VOLTCART_GOLD.length)}` +
      ` · missed ${missed.join(", ") || "none"}` +
      ` · false positives ${unmapped.join(", ") || "none"}` +
      ` · unchecked ${String(unchecked)}`,
  );

  // Task 7G: the shop checks an email address only when "Place order" is
  // pressed, and ShipCheck no longer presses a control that commits an order,
  // on any site: on a shop that wrongly accepts the address, pressing it would
  // place the order. That defect is now reported unchecked, for that reason,
  // below; every other seeded defect is still found.
  expect(missed).toEqual(["email-without-dot"]);
  expect(found).toHaveLength(VOLTCART_GOLD.length - 1);
  expect(unmapped).toEqual([]);

  // Unchecked is no longer expected to be zero, and that is the point of this
  // sprint: a case whose approved input the catalogue cannot reach is reported
  // as unchecked rather than run on a cart nobody approved. Every one of them
  // must say which amount was asked for and why nothing was run.
  await page.getByRole("tab", { name: /^Unchecked/ }).click();
  const uncheckedText = await page.getByRole("tabpanel").innerText();
  expect(uncheckedText).toMatch(/Reject invalid email addresses[\s\S]*“Place order” would commit something that cannot be taken back\. ShipCheck never presses it\./u);
  const reasons = new Set([...uncheckedText.matchAll(/exactly (₹[\d,]+)/gu)].map((match) => match[1]));
  expect([...reasons].sort()).toEqual(["₹1,000", "₹500"]);
  expect(uncheckedText).toMatch(/No combination of the products on sale reaches exactly ₹[\d,]+/u);
  // The reason now also names the closest any cart could come.
  expect(uncheckedText).toMatch(/the nearest any cart can make is ₹[\d,.]+/u);

});

/**
 * The control. The same PRD and the same agent against a shop that implements
 * the rules correctly, so a finding there would be a false positive. The run
 * itself is in tests/external-run.test.ts, where real Chrome drives it; this
 * checks the fixture still behaves as the control it is meant to be.
 */
test("the control shop still implements the rules the benchmark relies on", async ({ page }) => {
  await page.goto("http://127.0.0.1:4325/");
  await page.getByRole("button", { name: "Add to bag" }).first().click();
  await page.getByRole("textbox", { name: "Promo code" }).fill("SAVE10");
  await page.getByRole("button", { name: "Redeem" }).click();
  const text = await page.locator("body").innerText();
  // The cap holds, and nothing here is the ₹300 that VoltCart gives.
  expect(text).not.toContain("₹300");
  expect(text).toMatch(/Saving|Goods|Carriage/);
});
