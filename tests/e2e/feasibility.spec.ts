import { expect, test } from "@playwright/test";

/**
 * A01: the riskiest dependency. A real Chrome, a real interaction chosen by its
 * accessible role and name, a re-observation of the changed page, and a capture
 * attempt. No site-specific selector appears here.
 */
const SHOP_FRAGMENT = `<!doctype html><html lang="en"><body>
  <main>
    <h1>Test fixture shop</h1>
    <p>Studio headphones <span data-testid="price">Rs 3,000</span></p>
    <button type="button" id="add">Add to cart</button>
    <p>Cart subtotal: <output id="subtotal">Rs 0</output></p>
  </main>
  <script>
    document.querySelector('#add').addEventListener('click', () => {
      document.querySelector('#subtotal').textContent = 'Rs 3,000';
    });
  </script>
</body></html>`;

test("installed Chrome observes a real DOM change through role and name", async ({
  page,
  browserName,
}, testInfo) => {
  expect(browserName).toBe("chromium");
  await page.setContent(SHOP_FRAGMENT);

  const before = await page.getByText("Cart subtotal:").textContent();
  expect(before).toContain("Rs 0");

  // Chosen the way the agent must choose: by what a person can see.
  await page.getByRole("button", { name: "Add to cart" }).click();

  const after = await page.getByText("Cart subtotal:").textContent();
  expect(after).toContain("Rs 3,000");
  expect(after).not.toBe(before);

  // Masked capture feasibility: a screenshot must actually be producible.
  const shot = await page.screenshot({ type: "jpeg", quality: 60 });
  expect(shot.byteLength).toBeGreaterThan(1000);
  testInfo.attach("fixture-after-click", { body: shot, contentType: "image/jpeg" });
});

test("measures real horizontal overflow at the mobile viewport", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.setContent(
    `${SHOP_FRAGMENT}<div style="width:900px;height:10px;background:#eee"></div>`,
  );
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeGreaterThan(0);
});
