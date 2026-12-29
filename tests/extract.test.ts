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

const pageOf = (text: string): PageText[] => [{ page: 1, text }];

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

  it("keeps the currency the document wrote, and says when a mark is ambiguous", () => {
    const dollars = findThresholds("free delivery on orders of US$25.00 or more");
    expect(dollars[0]).toMatchObject({ amount: 2_500, operator: "at_least", currency: "USD" });
    expect(dollars[0]?.ambiguous).toEqual([]);

    const euros = findThresholds("Bestellungen ab 25,00 € or more");
    expect(euros[0]).toMatchObject({ amount: 2_500, currency: "EUR" });

    // A bare dollar sign is not evidence of United States dollars: the
    // candidates travel with the threshold so the page can settle it.
    const bare = findThresholds("orders of $25.00 or more");
    expect(bare[0]?.ambiguous).toEqual(["USD", "CAD", "AUD"]);

    // Two currencies in one document are two different rules, never merged.
    const both = findThresholds("free delivery above ₹999, or above US$25.00");
    expect(both.map((entry) => entry.currency)).toEqual(["INR", "USD"]);
  });

  it("still reads a rupee threshold exactly as it did before", () => {
    expect(findThresholds("a subtotal of ₹999 or more")[0]).toMatchObject({
      amount: 99_900,
      operator: "at_least",
      currency: "INR",
    });
    expect(findThresholds("orders below ₹1,000")[0]).toMatchObject({
      amount: 100_000,
      operator: "at_least",
    });
  });
});

describe("support classification", () => {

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

  it("says plainly when a document states no requirement, and keeps the text", () => {
    const result = extractRequirements(pageOf("A paragraph with no numbering at all."));
    expect(result.requirements).toHaveLength(0);
    // The remedy has to match the cause. There is selectable text here, so
    // telling the reader to check for selectable text would send them after
    // the wrong thing; the passage is kept so they can add it by hand.
    expect(result.notes.join(" ")).toContain("paste the requirements one per line");
    expect(result.ambiguousText.map((entry) => entry.text)).toContain(
      "A paragraph with no numbering at all.",
    );
  });

  it("says a scan has no selectable text, which is a different problem", () => {
    const result = extractRequirements(pageOf("   "));
    expect(result.requirements).toHaveLength(0);
    expect(result.notes.join(" ")).toContain("no selectable text");
  });

  it("reads a plain pasted list, with no markers of any kind", () => {
    const result = extractRequirements(
      pageOf(
        [
          "The search box returns roles matching the typed title.",
          "Filtering by city narrows the list to that city only.",
        ].join("\n"),
      ),
    );
    expect(result.requirements.map((item) => item.text)).toEqual([
      "The search box returns roles matching the typed title.",
      "Filtering by city narrows the list to that city only.",
    ]);
    expect(result.documentTotal).toBe(2);
  });
});

describe("documents that are not about a shop", () => {
  const forms: readonly { readonly label: string; readonly text: string }[] = [
    { label: "plain numbering", text: "1. Search jobs by title\n2. Filter by city" },
    { label: "bracketed numbering", text: "1) Search jobs by title\n2) Filter by city" },
    { label: "bullets", text: "- Search jobs by title\n- Filter by city" },
    { label: "dot bullets", text: "• Search jobs by title\n• Filter by city" },
    { label: "R identifiers", text: "R01 Search jobs by title\nR02 Filter by city" },
    { label: "REQ identifiers", text: "REQ-1. Search jobs by title\nREQ-2. Filter by city" },
    { label: "decimal numbering", text: "1.1 Search jobs by title\n1.2 Filter by city" },
  ];

  for (const form of forms) {
    it(`reads two distinct requirements from ${form.label}`, () => {
      const result = extractRequirements(pageOf(form.text));
      expect(result.requirements).toHaveLength(2);
      expect(result.documentTotal).toBe(2);
      expect(result.requirements[0]?.text).toBe("Search jobs by title");
      expect(result.requirements[1]?.text).toBe("Filter by city");
      // Both are things the engine can drive, so neither blocks approval.
      expect(result.requirements.every((item) => item.support !== "unsupported")).toBe(true);
    });
  }

  it("keeps acceptance criteria with the requirement they belong to", () => {
    const result = extractRequirements(
      pageOf(
        [
          "3. The job detail page shows the salary range.",
          "   Acceptance criteria:",
          "   - The range appears under the title",
          "   - The currency is shown",
          "4. The results list only open roles.",
        ].join("\n"),
      ),
    );
    expect(result.requirements).toHaveLength(2);
    expect(result.requirements[0]?.expected).toContain("The currency is shown");
    expect(result.requirements[1]?.text).toBe("The results list only open roles.");
  });

  it("reads a numbered item after a sub-list rather than swallowing it", () => {
    const result = extractRequirements(
      pageOf(["1. First rule:", "   a. one clause", "   b. another clause", "2. Second rule."].join("\n")),
    );
    expect(result.requirements.map((item) => item.originalNumber)).toEqual(["1", "2"]);
  });

  it("keeps two items that the document numbered the same", () => {
    const result = extractRequirements(pageOf("R01 Search by title\nR01 Filter by city"));
    expect(result.requirements.map((item) => item.id)).toEqual(["R01", "R01-b"]);
    expect(result.requirements.map((item) => item.originalNumber)).toEqual(["R01", "R01"]);
  });

  it("continues a requirement across a page break", () => {
    const result = extractRequirements([
      { page: 1, text: "R01 Search by title\nThe search box returns roles" },
      { page: 2, text: "matching the typed title." },
    ]);
    expect(result.requirements).toHaveLength(1);
    expect(result.requirements[0]?.expected).toBe("The search box returns roles matching the typed title.");
  });

  it("names the section a requirement sat under", () => {
    const result = extractRequirements(
      pageOf(["Search and filtering", "1. The search box returns matching roles."].join("\n")),
    );
    expect(result.requirements[0]?.section).toBe("Search and filtering");
  });
});

describe("reading about an action is not performing it", () => {
  it("lets a help article about refunds be checked", () => {
    const result = extractRequirements(
      pageOf("1. The help centre explains how to request a refund."),
    );
    const requirement = result.requirements[0];
    expect(requirement?.support).not.toBe("unsupported");
    expect(requirement?.selected).toBe(true);
  });

  it("still refuses to carry a refund out", () => {
    const result = extractRequirements(
      pageOf("1. The system must issue a refund when the agent presses Refund."),
    );
    const requirement = result.requirements[0];
    expect(requirement?.support).toBe("unsupported");
    expect(requirement?.selected).toBe(false);
    expect(requirement?.supportReason).toContain("irreversible");
  });

  it("lets a page about signing in be read, but never signs in", () => {
    const article = extractRequirements(
      pageOf("1. The FAQ article describes how to log in with a one-time code."),
    );
    expect(article.requirements[0]?.support).not.toBe("unsupported");
    const action = extractRequirements(pageOf("1. A shopper must log in before checkout."));
    expect(action.requirements[0]?.support).toBe("unsupported");
  });
});

describe("nothing a document holds is lost", () => {
  it("counts every requirement in the document, not only the ones planned", () => {
    const lines = Array.from({ length: 18 }, (_, index) => `${String(index + 1)}. Rule ${String(index + 1)} is shown.`);
    const result = extractRequirements(pageOf(lines.join("\n")));
    expect(result.requirements).toHaveLength(MAX_REQUIREMENTS);
    expect(result.overflow).toHaveLength(3);
    expect(result.documentTotal).toBe(18);
    // The overflow carries the whole item, not a truncated line.
    expect(result.overflow[0]?.originalNumber).toBe("16");
    expect(result.overflow[0]?.text).toBe("Rule 16 is shown.");
  });
});
