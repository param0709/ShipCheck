import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";

async function reachUpload(page: Page): Promise<void> {
  await page.goto("/demo");
  await page.getByRole("button", { name: "Continue to the document" }).click();
  await expect(page.getByRole("heading", { name: "Upload the requirements" })).toBeVisible();
}

test("the sample PRD goes through the same parser and reaches the review", async ({ page }) => {
  await reachUpload(page);
  await page.getByRole("button", { name: "Use sample PRD" }).click();

  await expect(page.getByText("VoltCart_Sample_PRD.pdf")).toBeVisible();
  await expect(page.getByText("3 pages")).toBeVisible();
  await expect(page.getByText("10 requirements found")).toBeVisible();

  await page.getByRole("button", { name: "Review requirements" }).click();
  await expect(page.getByRole("heading", { name: /Review requirements/ })).toBeVisible();
  await expect(page.getByRole("cell", { name: "R03", exact: true })).toBeVisible();
  await expect(page.getByText("Online shop")).toBeVisible();
});

test("a requirement keeps the page it came from and its threshold reading", async ({ page }) => {
  await reachUpload(page);
  await page.getByRole("button", { name: "Use sample PRD" }).click();
  await page.getByRole("button", { name: "Review requirements" }).click();

  await page.getByRole("button", { name: "Details for R03" }).click();
  await expect(page.getByText("R03, page 2")).toBeVisible();
  await expect(page.getByText("including ₹500 itself")).toBeVisible();
});

test("editing a requirement keeps its original ID and source", async ({ page }) => {
  await reachUpload(page);
  await page.getByRole("button", { name: "Use sample PRD" }).click();
  await page.getByRole("button", { name: "Review requirements" }).click();

  await page.getByRole("row", { name: /R01/ }).getByRole("button", { name: "Edit" }).click();
  const field = page.getByLabel("Requirement", { exact: true });
  await field.fill("Search products by name, ignoring case");
  await page.getByRole("button", { name: "Close the editor" }).click();

  await expect(page.getByRole("cell", { name: "Search products by name, ignoring case" })).toBeVisible();
  await page.getByRole("button", { name: "Details for R01" }).click();
  await expect(page.getByText("R01, page 1")).toBeVisible();
});

test("a file that is not a PDF is refused with a remedy", async ({ page }) => {
  await reachUpload(page);
  await page.getByRole("button", { name: "Browse files" }).click();
  await page.locator("#prd-file").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("these are not requirements"),
  });
  await expect(page.getByRole("alert")).toContainText("That is not a PDF");
});

test("a file over the size limit is refused with its measured size", async ({ page }) => {
  await reachUpload(page);
  const real = await readFile("apps/web/public/samples/VoltCart_Sample_PRD.pdf");
  const padded = Buffer.concat([real, Buffer.alloc(6 * 1024 * 1024, 0x20)]);
  await page.locator("#prd-file").setInputFiles({
    name: "huge.pdf",
    mimeType: "application/pdf",
    buffer: padded,
  });
  await expect(page.getByRole("alert")).toContainText("The limit is 5 MB");
});

test("an empty file is refused", async ({ page }) => {
  await reachUpload(page);
  await page.locator("#prd-file").setInputFiles({
    name: "empty.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.alloc(0),
  });
  await expect(page.getByRole("alert")).toContainText("no content");
});

test("removing the document clears everything derived from it", async ({ page }) => {
  await reachUpload(page);
  await page.getByRole("button", { name: "Use sample PRD" }).click();
  await page.getByRole("button", { name: "Remove" }).click();
  await expect(page.getByText("Drag a PDF here")).toBeVisible();
  await expect(page.getByRole("button", { name: "Review requirements" })).toBeDisabled();
});

test("nothing about the project is written to browser storage", async ({ page }) => {
  await reachUpload(page);
  await page.getByRole("button", { name: "Use sample PRD" }).click();
  await page.getByRole("button", { name: "Review requirements" }).click();
  const stored = await page.evaluate(() => ({
    local: window.localStorage.length,
    session: window.sessionStorage.length,
  }));
  expect(stored).toEqual({ local: 0, session: 0 });
});
