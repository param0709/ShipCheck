import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { MAX_REQUIREMENTS, extractRequirements, findThresholds, type PageText } from "@shipcheck/core";

async function samplePages(): Promise<PageText[]> {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const bytes = new Uint8Array(await readFile("apps/web/public/samples/VoltCart_Sample_PRD.pdf"));
  const document = await getDocument({ data: bytes, useSystemFonts: false }).promise;
  const pages: PageText[] = [];
  for (let number = 1; number <= document.numPages; number += 1) {
    const page = await document.getPage(number);
    const content = await page.getTextContent();
    // One text item per drawn line, which is how the browser parser feeds it too.
    const text = content.items.map((item) => ("str" in item ? item.str : "")).join("\n");
    pages.push({ page: number, text });
  }
  await document.destroy();
  return pages;
}

describe("requirement extraction from the real sample PDF", () => {
  it("finds all ten requirements with the page they came from", async () => {
    const result = await extractRequirements(await samplePages());
    expect(result.requirements).toHaveLength(10);
    expect(result.requirements.map((item) => item.id)).toEqual([
      "R01", "R02", "R03", "R04", "R05", "R06", "R07", "R08", "R09", "R10",
    ]);
    expect(result.requirements.find((item) => item.id === "R03")?.sourceSpans[0]?.page).toBe(2);
    expect(result.requirements.find((item) => item.id === "R01")?.sourceSpans[0]?.page).toBe(1);
  });

  it("suggests e-commerce and keeps the original wording", async () => {
    const result = await extractRequirements(await samplePages());
    expect(result.suggestedDomain).toBe("ecommerce");
    const r03 = result.requirements.find((item) => item.id === "R03");
    expect(r03?.text).toContain("Cap the SAVE10 discount");
    expect(r03?.sourceSpans[0]?.text).toContain("₹500 or more");
    expect(r03?.category).toBe("business_rules");
  });

  it("records the inclusivity of the ₹500 threshold as an assumption", async () => {
    const result = await extractRequirements(await samplePages());
    const r03 = result.requirements.find((item) => item.id === "R03");
    expect(r03?.assumptions.join(" ")).toContain("including ₹500 itself");
  });
});

describe("thresholds", () => {
  it("keeps 'or more' and 'above' apart", () => {
    const inclusive = findThresholds("a subtotal of ₹500 or more");
    expect(inclusive[0]).toMatchObject({ amount: 50_000, operator: "at_least" });

    const exclusive = findThresholds("orders above ₹500");
    expect(exclusive[0]).toMatchObject({ amount: 50_000, operator: "greater_than" });
  });

  it("ignores an amount with no comparison around it", () => {
    expect(findThresholds("the discount is capped at ₹200")).toHaveLength(0);
  });
});

describe("support classification", () => {
  const pageOf = (text: string): PageText[] => [{ page: 1, text }];

  it("blocks a mandatory load test and says why", () => {
    const result = extractRequirements(
      pageOf("R01 Handle load\nThe site must serve 500 concurrent users without error."),
    );
    const requirement = result.requirements[0];
    expect(requirement?.support).toBe("unsupported");
    expect(requirement?.mandatory).toBe(true);
    expect(requirement?.supportReason).toContain("cannot generate load");
    expect(requirement?.selected).toBe(false);
  });

  it("records uncertainty for a vague threshold instead of inventing one", () => {
    const result = extractRequirements(
      pageOf("R01 Large orders\nA large order qualifies for free delivery."),
    );
    const requirement = result.requirements[0];
    expect(requirement?.assumptions.join(" ")).toContain("“large order”");
    expect(requirement?.constraints).toHaveLength(0);
  });

  it("never silently drops requirements past the cap", () => {
    const text = Array.from(
      { length: 18 },
      (_, index) => `R${String(index + 1).padStart(2, "0")} Requirement ${String(index + 1)}\nThe cart shows the price.`,
    ).join("\n");
    const result = extractRequirements(pageOf(text));
    expect(result.requirements).toHaveLength(MAX_REQUIREMENTS);
    expect(result.overflow).toHaveLength(3);
    expect(result.notes.join(" ")).toContain("18 requirements");
  });

  it("says plainly when a document has no numbered requirement", () => {
    const result = extractRequirements(pageOf("A paragraph with no numbering at all."));
    expect(result.requirements).toHaveLength(0);
    expect(result.notes.join(" ")).toContain("selectable text");
  });
});
