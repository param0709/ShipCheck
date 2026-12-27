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

test("reset returns the shop to a clean state, twice over", async ({ page }) => {
  await page.goto("/voltcart");

  for (const pass of [1, 2]) {
    // Leave something behind in every part of the shop that holds state.
    await page.getByRole("button", { name: "Add to cart" }).first().click();
    await page.getByRole("spinbutton").first().fill("3");
    await page.getByLabel("Search products").fill("cable");
    await page.getByLabel("Category").selectOption({ label: "Audio" });
    await page.getByLabel("Sort by").selectOption({ label: "Price: low to high" });
    await page.getByLabel("Coupon code").fill("SAVE10");
    await page.getByRole("button", { name: "Apply" }).click();
    await page.getByLabel("Delivery pincode").fill("123");
    await page.getByLabel("Email address").fill("not-an-email");
    await page.getByRole("button", { name: /Place order/i }).click();
    await expect(page.getByText("Enter a valid email address.")).toBeVisible();

    await page.getByRole("button", { name: "Reset shop" }).click();

    await expect(page.getByText("Your cart is empty"), `pass ${String(pass)}`).toBeVisible();
    await expect(page.getByLabel("Search products")).toHaveValue("");
    await expect(page.getByLabel("Category")).toHaveValue("All");
    await expect(page.getByLabel("Sort by")).toHaveValue("relevance");
    await expect(page.getByLabel("Coupon code")).toHaveValue("");
    await expect(page.getByLabel("Delivery pincode")).toHaveValue("");
    await expect(page.getByLabel("Email address")).toHaveValue("");
    await expect(page.getByText("Enter a valid email address.")).toHaveCount(0);
  }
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

test("every sample document on offer downloads, and only those", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Reference only · testing unavailable")).toHaveCount(3);
  await expect(page.getByRole("link", { name: "Travel example" })).toHaveCount(0);
  const gone = await page.request.get("/samples/Reference_Travel_PRD.pdf");
  expect(gone.headers()["content-type"] ?? "").not.toContain("pdf");

  for (const file of ["VoltCart_Sample_PRD.pdf", "PRD_Blank_Template.pdf"]) {
    const response = await page.request.get(`/samples/${file}`);
    expect(response.status(), file).toBe(200);
    expect(response.headers()["content-type"]).toContain("pdf");
    expect((await response.body()).byteLength).toBeGreaterThan(2000);
  }
});
