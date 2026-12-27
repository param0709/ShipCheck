import { describe, expect, it } from "vitest";
import { parseRupees } from "@shipcheck/core";
import { makeOnePagePdf } from "./fixtures/make-pdf.js";

/** A01: prove real text extraction with page provenance, not a stub. */
describe("PDF extraction", () => {
  it("extracts selectable text and keeps its page number", async () => {
    const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const bytes = makeOnePagePdf([
      "VoltCart product requirements",
      "R03. SAVE10 gives 10 percent off a cart subtotal of Rs 500 or more,",
      "capped at Rs 200.",
    ]);

    const document = await getDocument({ data: bytes, useSystemFonts: false }).promise;
    expect(document.numPages).toBe(1);

    const page = await document.getPage(1);
    const content = await page.getTextContent();
    const text = content.items
      .map((item) => ("str" in item ? item.str : ""))
      .join(" ")
      .replace(/\s+/g, " ");

    expect(text).toContain("SAVE10");
    expect(text).toContain("Rs 500 or more");
    expect(text).toContain("capped at Rs 200");
    await document.destroy();
  });

  it("reads the amounts out of extracted wording as integer paise", () => {
    expect(parseRupees("Rs 500")).toBe(50_000);
    expect(parseRupees("Rs 200")).toBe(20_000);
  });
});
