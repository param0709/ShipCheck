import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { Font, renderToBuffer } from "@react-pdf/renderer";

import { buildReport, type Outcome, type Requirement, type TestCase } from "@shipcheck/core";

import { ReportDocument } from "../apps/web/src/report/pdf/ReportDocument.js";

/** The text of every page of a rendered PDF, as a reader would see it. */
async function textOf(bytes: Uint8Array): Promise<string> {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const document = await getDocument({ data: bytes, useSystemFonts: false }).promise;
  const pages: string[] = [];
  for (let number = 1; number <= document.numPages; number += 1) {
    const page = await document.getPage(number);
    const content = await page.getTextContent();
    pages.push(content.items.map((item) => ("str" in item ? item.str : "")).join(" "));
  }
  await document.destroy();
  return pages.join(" ").replace(/\s+/g, " ");
}

const requirement: Requirement = {
  id: "R01",
  sourceSpans: [{ page: 1, sourceId: "s", text: "Apply the coupon SAVE10" }],
  text: "Apply the coupon SAVE10",
  expected: "The coupon takes 10 percent off",
  feature: "Cart",
  category: "business_rules",
  precondition: "",
  constraints: [],
  assumptions: [],
  support: "supported",
  supportReason: "",
  mandatory: false,
  selected: true,
};

const testCase: TestCase = {
  id: "TC01",
  requirementIds: ["R01"],
  title: "Coupon on a qualifying cart",
  type: "positive",
  category: "business_rules",
  viewport: "desktop",
  preconditions: [],
  allowedSteps: [],
  expectedOutcome: "the discount appears",
  selected: true,
  source: "approved",
};

const outcome: Outcome = {
  caseId: "TC01",
  status: "unchecked",
  expected: "the discount appears",
  observed: "",
  durationMs: 4200,
  retries: 2,
  confirmed: false,
  explanation: "The interaction could not be completed after 2 attempts: no visible control matched",
  diagnostics: {
    caseId: "TC01",
    requirementIds: ["R01"],
    stage: "interaction",
    code: "CONTROL_NOT_FOUND",
    explanation: "no visible control matched",
    intendedAction: "add_to_cart",
    expected: "the discount appears",
    observed: "",
    attemptCount: 3,
    durationMs: 4200,
    attempts: [
      {
        attempt: 0,
        kind: "initial",
        strategy: "First pass: observe, act, observe and compare.",
        outcome: "interaction_failed",
        code: "CONTROL_NOT_FOUND",
      },
    ],
    page: { url: "http://shop.test/cart", interactiveElements: 7, products: 3, buttons: 0 },
  },
};

// The browser build registers these from /fonts; a test reads the same files.
Font.register({
  family: "DejaVu",
  fonts: [
    { src: "apps/web/public/fonts/DejaVuSans.ttf" },
    { src: "apps/web/public/fonts/DejaVuSans-Bold.ttf", fontWeight: 700 },
  ],
});

describe("the exported PDF", () => {
  it("explains an unchecked test with its code, page facts and next step", async () => {
    const report = buildReport({
      runId: "run1",
      projectName: "Shop",
      origin: "http://shop.test",
      requirements: [requirement],
      cases: [testCase],
      outcomes: [outcome],
      events: [],
      startedAt: new Date(1_700_000_000_000).toISOString(),
      finishedAt: new Date(1_700_000_060_000).toISOString(),
      activeMs: 60_000,
      mode: "external",
      rankerMode: "limited",
      rankerReason: "wording alone",
    });

    const bytes = await renderToBuffer(createElement(ReportDocument, { report }));
    const text = await textOf(new Uint8Array(bytes));

    expect(text).toContain("CONTROL_NOT_FOUND");
    expect(text).toContain("while acting on the page");
    expect(text).toContain("add to cart");
    expect(text).toContain("3 products");
    expect(text).toContain("0 buttons");
    expect(text).toContain("What to do next");
    // A count that was never collected is never shown as a zero.
    expect(text).toContain("input fields: not collected");
  }, 120_000);
});
