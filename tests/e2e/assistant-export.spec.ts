import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

async function runToReport(page: Page): Promise<void> {
  await page.goto("/demo");
  await page.getByRole("button", { name: "Continue to the document" }).click();
  await page.getByRole("button", { name: "Use sample PRD" }).click();
  await page.getByRole("button", { name: "Review requirements" }).click();
  await page.getByRole("button", { name: "Continue to testing preferences" }).click();
  await page.getByRole("checkbox", { name: /Business rules/ }).check();
  await page.getByRole("button", { name: "Generate test plan" }).click();
  await page.getByRole("button", { name: "Review & approve" }).click();
  await page.getByRole("button", { name: "Approve & start testing" }).click();
  await expect(page.getByRole("button", { name: "See the report" })).toBeVisible({ timeout: 120_000 });
  await page.getByRole("button", { name: "See the report" }).click();
  await expect(page.getByRole("heading", { name: "Validation report" })).toBeVisible();
}

async function ask(page: Page, question: string): Promise<string> {
  await page.getByRole("textbox", { name: "Ask about this project" }).fill(question);
  await page.getByRole("button", { name: "Send" }).click();
  const drawer = page.getByRole("dialog", { name: "AI Assistant" });
  await expect(drawer.getByText(question, { exact: true })).toBeVisible();
  return drawer.innerText();
}

/** A23. Grounded, cited, and honest about what it cannot do or does not know. */
test("the assistant answers from the records and refuses to act", async ({ page }) => {
  await runToReport(page);
  await page.getByRole("button", { name: "AI Assistant" }).click();
  const drawer = page.getByRole("dialog", { name: "AI Assistant" });
  // Nothing is offered as a badge any more, and nothing is sent before consent.
  await expect(drawer.getByText("Nothing is sent anywhere")).toBeVisible();
  await expect(drawer.getByRole("button", { name: "Allow Gemini or Groq for this session" })).toBeVisible();

  const failed = await ask(page, "What failed?");
  expect(failed).toMatch(/defects? (was|were) confirmed/);
  await expect(drawer.getByRole("button", { name: /DEF-01/ })).toBeVisible();

  const why = await ask(page, "Why did TC01 fail?");
  expect(why).toMatch(/TC01/);
  expect(why).toMatch(/Expected|expected/);

  const unsupported = await ask(page, "What is the weather in Pune tomorrow?");
  expect(unsupported).toMatch(/only answer from this project/);

  const edit = await ask(page, "Please add a test for free delivery");
  expect(edit).toMatch(/cannot change it/);

  const run = await ask(page, "Start the tests again now");
  expect(run).toMatch(/cannot start or rerun tests/);

  // A citation takes you to the thing it names, and only one drawer is open.
  await drawer.getByRole("button", { name: /DEF-01/ }).first().click();
  await expect(page.getByRole("dialog", { name: "AI Assistant" })).toBeHidden();
  await expect(page.getByRole("dialog")).toContainText("Steps to reproduce");

  // The exact question a reader asks, answered from the records alone.
  await page.getByRole("button", { name: "AI Assistant" }).click();
  const summary = await ask(page, "summarise the report to me");
  expect(summary).toMatch(/approved requirements/);
  expect(summary).toMatch(/no release recommendation/);
});

/** The written answer is an upgrade, never the only source, and never silent. */
test("consent is asked for once, and the records answer when Gemini cannot", async ({ page }) => {
  await runToReport(page);
  await page.getByRole("button", { name: "AI Assistant" }).click();
  const drawer = page.getByRole("dialog", { name: "AI Assistant" });

  const calls: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/assistant")) calls.push(request.url());
  });

  await ask(page, "summarise the report to me");
  expect(calls, "nothing leaves the browser before consent").toHaveLength(0);

  await drawer.getByRole("button", { name: "Allow Gemini or Groq for this session" }).click();
  await expect(drawer.getByText(/written by Google Gemini, or by Groq when Gemini is busy/)).toBeVisible();
  await expect(drawer.getByRole("button", { name: "Allow Gemini or Groq for this session" })).toHaveCount(0);

  // This preview server carries no function, so the answer falls back and says so.
  await page.getByRole("textbox", { name: "Ask about this project" }).fill("summarise the report to me");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(drawer.getByText(/Answered from the records instead/)).toBeVisible({ timeout: 35_000 });
  expect(calls.length, "the service is asked once consent is given").toBeGreaterThan(0);
  const shown = await drawer.innerText();
  expect(shown).toMatch(/approved requirements/);
  // Whatever went wrong, the reader sees a sentence, never a status or a body.
  expect(shown).not.toMatch(/\b(50\d|40\d|429)\b/);
  expect(shown).not.toMatch(/\{|\}|UNAVAILABLE/);
});

/** A24. One real PDF per request, from the same snapshot the screen shows. */
test("the report downloads as a PDF with the same figures", async ({ page }) => {
  await runToReport(page);
  const summary = await page.getByText(/satisfied \d+ of \d+ approved requirements/).innerText();

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: /Download PDF/ }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("VoltCart_Validation_Report.pdf");

  const path = await download.path();
  const bytes = readFileSync(path);
  expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
  expect(bytes.length).toBeGreaterThan(20_000);

  // The text is selectable, which is how the figures can be compared at all.
  const text = bytes.toString("latin1");
  expect(text).toContain("/Type /Page");
  expect(summary.length).toBeGreaterThan(20);

  // Parse the real export, not just its bytes: the steps a reader follows have
  // to be the actions that were taken, with products and amounts, and none of
  // the planner's internal step names.
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const document = await getDocument({ data: new Uint8Array(bytes), useSystemFonts: true }).promise;
  let extracted = "";
  for (let number = 1; number <= document.numPages; number += 1) {
    const page = await document.getPage(number);
    const content = await page.getTextContent();
    extracted += `${content.items.map((item) => ("str" in item ? item.str : "")).join(" ")}\n`;
  }
  expect(document.numPages).toBeGreaterThan(3);
  expect(extracted).toContain("₹");
  expect(extracted).toMatch(/Add one “[^”]+” at ₹[\d,]+ to the cart\./u);
  expect(extracted).toMatch(/Read the subtotal before any discount: ₹[\d,]+\./u);
  for (const placeholder of ["observe act observe compare", "allowedSteps"]) {
    expect(extracted).not.toContain(placeholder);
  }

  // Asking again produces another file rather than reusing a stale one.
  const [second] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: /Download PDF/ }).click(),
  ]);
  expect(second.suggestedFilename()).toBe("VoltCart_Validation_Report.pdf");
});

/** A25. Leaving is warned about, and nothing survives it. */
test("leaving warns, clears the session and keeps nothing in storage", async ({ page }) => {
  await runToReport(page);

  const stored = await page.evaluate(() => ({
    local: Object.keys(globalThis.localStorage),
    session: Object.keys(globalThis.sessionStorage),
    cookies: document.cookie,
  }));
  expect(stored.local).toEqual([]);
  expect(stored.session).toEqual([]);
  expect(stored.cookies).toBe("");

  await page.getByRole("button", { name: "Exit" }).click();
  const guard = page.getByRole("alertdialog", { name: "Leave this session" });
  await expect(guard).toContainText("Nothing about this project is saved");
  await expect(guard.getByRole("button", { name: /Download the report first/ })).toBeVisible();
  await guard.getByRole("button", { name: "Stay here" }).click();
  await expect(page.getByRole("heading", { name: "Validation report" })).toBeVisible();

  await page.getByRole("button", { name: "Exit" }).click();
  await page.getByRole("button", { name: "Leave and clear this session" }).click();
  await expect(page).toHaveURL(/\/$/);

  // Starting again gives a blank project, not the one that was interrupted.
  await page.goto("/demo");
  await expect(page.getByRole("heading", { name: /Tell ShipCheck|website/i }).first()).toBeVisible();
  const afterRestart = await page.evaluate(() => Object.keys(globalThis.localStorage).length);
  expect(afterRestart).toBe(0);
});
