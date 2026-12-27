import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { parseRupees } from "@shipcheck/core";

const SAMPLES = "apps/web/public/samples";

async function pagesOf(file: string): Promise<string[]> {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const bytes = new Uint8Array(await readFile(`${SAMPLES}/${file}`));
  const document = await getDocument({ data: bytes, useSystemFonts: false }).promise;
  const pages: string[] = [];
  for (let number = 1; number <= document.numPages; number += 1) {
    const page = await document.getPage(number);
    const content = await page.getTextContent();
    pages.push(
      content.items
        .map((item) => ("str" in item ? item.str : ""))
        .join(" ")
        .replace(/\s+/g, " "),
    );
  }
  await document.destroy();
  return pages;
}

describe("the VoltCart sample PRD", () => {
  it("is within the documented limits and carries ten requirements", async () => {
    const pages = await pagesOf("VoltCart_Sample_PRD.pdf");
    expect(pages.length).toBeLessThanOrEqual(5);
    const whole = pages.join(" ");
    for (let index = 1; index <= 10; index += 1) {
      expect(whole).toContain(`R${String(index).padStart(2, "0")}`);
    }
    expect(whole).not.toContain("R11");
  });

  it("puts R03 on page 2, as the plan requires", async () => {
    const pages = await pagesOf("VoltCart_Sample_PRD.pdf");
    expect(pages[1]).toContain("R03");
    expect(pages[0]).not.toContain("R03");
  });

  it("extracts the rupee sign and its amounts", async () => {
    const pages = await pagesOf("VoltCart_Sample_PRD.pdf");
    const page2 = pages[1] ?? "";
    expect(page2).toContain("₹200");
    expect(page2).toContain("₹500 or more");
    expect(parseRupees("₹200")).toBe(20_000);
    expect(parseRupees("₹3,000")).toBe(300_000);
  });

  it("states expected behaviour and never names a defect", async () => {
    const pages = await pagesOf("VoltCart_Sample_PRD.pdf");
    const whole = pages.join(" ").toLowerCase();
    for (const forbidden of ["defect", "bug", "known issue", "intentional"]) {
      expect(whole).not.toContain(forbidden);
    }
  });

  it("ships a blank template and three reference documents marked unsupported", async () => {
    const template = await pagesOf("PRD_Blank_Template.pdf");
    expect(template.join(" ")).toContain("R01");

    for (const file of [
      "Reference_QuickCommerce_PRD.pdf",
      "Reference_Travel_PRD.pdf",
      "Reference_FoodDelivery_PRD.pdf",
    ]) {
      const pages = await pagesOf(file);
      expect(pages.join(" ")).toContain("Testing unavailable");
    }
  });
});
