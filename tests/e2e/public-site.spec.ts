import { expect, test } from "@playwright/test";

const WIDTHS = [
  { name: "1440", width: 1440, height: 900 },
  { name: "1280", width: 1280, height: 800 },
  { name: "768", width: 768, height: 1024 },
  { name: "390", width: 390, height: 844 },
] as const;

test("the hero matches the approved wording and both calls to action work", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Agentic AI for Product Managers")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    "Your AI-powered product validation agent",
  );
  await expect(
    page.getByText("For authorised e-commerce sites. External testing runs on your Mac."),
  ).toBeVisible();

  await page.getByRole("link", { name: "Try Interactive Demo" }).click();
  await expect(page).toHaveURL(/\/demo$/);
  await expect(page.getByText("Demo mode")).toBeVisible();

  await page.goto("/");
  await page.getByRole("link", { name: "Test My Website" }).click();
  await expect(page).toHaveURL(/\/install$/);
});

test("the preview opens on Results, switches tabs by keyboard and stays labelled", async ({
  page,
}) => {
  await page.goto("/");
  const results = page.getByRole("tab", { name: "Results" });
  await expect(results).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText("Sample data, shown to illustrate")).toBeVisible();

  await results.focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Requirements" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByRole("cell", { name: "Cap SAVE10 discount at ₹200" })).toBeVisible();
});

test("only e-commerce is offered as executable", async ({ page }) => {
  await page.goto("/");
  const industries = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Where it applies" }) });
  await expect(industries.getByText("Testing supported")).toHaveCount(1);
  await expect(industries.getByText("Reference only · testing unavailable")).toHaveCount(3);
});

test("the FAQ opens and closes from the keyboard", async ({ page }) => {
  await page.goto("/");
  const question = page.getByRole("button", { name: "Which sites can ShipCheck test?" });
  await expect(question).toHaveAttribute("aria-expanded", "false");
  await question.press("Enter");
  await expect(question).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByText("ShipCheck never signs in, pays, buys")).toBeVisible();
});

test("the navigation hides on scroll down and returns on scroll up", async ({ page }) => {
  await page.goto("/");
  const header = page.locator("header").first();
  await expect(header).toHaveAttribute("data-hidden", "false");
  await page.mouse.wheel(0, 900);
  await expect(header).toHaveAttribute("data-hidden", "true");
  await page.mouse.wheel(0, -400);
  await expect(header).toHaveAttribute("data-hidden", "false");
});

test("no install command is shown while no real repository is configured", async ({ page }) => {
  await page.goto("/install");
  await expect(page.getByText("No untested command is shown")).toBeVisible();
  await expect(page.getByText("YOUR_HANDLE")).toHaveCount(0);
  await expect(page.locator("a[href*='github.com']")).toHaveCount(0);
});

for (const size of WIDTHS) {
  test(`no horizontal overflow at ${size.name} px`, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    for (const path of ["/", "/install", "/demo", "/voltcart"]) {
      await page.goto(path);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `${path} at ${size.name}px`).toBeLessThanOrEqual(0);
    }
  });
}
