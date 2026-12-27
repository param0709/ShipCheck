import { expect, test } from "@playwright/test";

test("a shopper can search, add, apply a coupon and reach a confirmation", async ({ page }) => {
  await page.goto("/voltcart");
  await expect(page.getByRole("heading", { name: "Studio headphones" })).toBeVisible();

  await page.getByLabel("Search products").fill("Studio");
  await expect(page.getByRole("listitem").filter({ hasText: "Studio headphones" })).toHaveCount(1);

  await page.getByRole("button", { name: "Add to cart" }).first().click();
  await expect(page.getByText("₹3,000").first()).toBeVisible();

  await page.getByLabel("Coupon code").fill("SAVE10");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByText("SAVE10 applied")).toBeVisible();

  await page.getByLabel("Email address").fill("shopper@example.com");
  await page.getByRole("button", { name: "Place order" }).click();
  await expect(page.getByRole("status")).toContainText("confirmed");
  await expect(page.getByRole("status")).toContainText("Nothing was charged");
});

test("reset returns the shop to a clean state", async ({ page }) => {
  await page.goto("/voltcart");
  await page.getByRole("button", { name: "Add to cart" }).first().click();
  await expect(page.getByText("Your cart is empty")).toHaveCount(0);
  await page.getByRole("button", { name: "Reset shop" }).click();
  await expect(page.getByText("Your cart is empty")).toBeVisible();
});

test("the shop exposes no hint of what is wrong with it", async ({ page }) => {
  await page.goto("/voltcart");
  const html = (await page.content()).toLowerCase();
  for (const hint of ["defect", "known issue", "seeded", "gold", "expected failure", "qa manifest"]) {
    expect(html, `"${hint}" must not appear in the shop`).not.toContain(hint);
  }
  // No query parameter may reveal anything either.
  await page.goto("/voltcart?debug=1&reveal=defects");
  expect((await page.content()).toLowerCase()).not.toContain("defect");
});

test("the demo embeds the shop same-origin and offers its own tab", async ({ page }) => {
  await page.goto("/demo");
  const frame = page.frameLocator('iframe[title="VoltCart demo storefront"]');
  await expect(frame.getByRole("heading", { name: "Studio headphones" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open in a new tab" })).toHaveAttribute(
    "href",
    "/voltcart",
  );
});

test("every sample document downloads and the unsupported ones say so", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Reference only · testing unavailable")).toHaveCount(6);

  for (const file of [
    "VoltCart_Sample_PRD.pdf",
    "PRD_Blank_Template.pdf",
    "Reference_Travel_PRD.pdf",
  ]) {
    const response = await page.request.get(`/samples/${file}`);
    expect(response.status(), file).toBe(200);
    expect(response.headers()["content-type"]).toContain("pdf");
    expect((await response.body()).byteLength).toBeGreaterThan(2000);
  }
});
