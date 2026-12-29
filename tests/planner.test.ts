import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import {
  BUDGET,
  extractRequirements,
  planTests,
  summarisePlan,
  type PageText,
  type Requirement,
} from "@shipcheck/core";

const ALL_CATEGORIES: Requirement["category"][] = [
  "functional",
  "responsive",
  "business_rules",
  "regression",
  "form_validation",
  "end_to_end",
];

async function sampleRequirements(): Promise<readonly Requirement[]> {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const bytes = new Uint8Array(await readFile("apps/web/public/samples/VoltCart_Sample_PRD.pdf"));
  const document = await getDocument({ data: bytes, useSystemFonts: false }).promise;
  const pages: PageText[] = [];
  for (let number = 1; number <= document.numPages; number += 1) {
    const page = await document.getPage(number);
    const content = await page.getTextContent();
    pages.push({ page: number, text: content.items.map((i) => ("str" in i ? i.str : "")).join("\n") });
  }
  await document.destroy();
  return extractRequirements(pages).requirements;
}

describe("the planner", () => {
  it("gives every selected requirement at least one case before adding depth", async () => {
    const requirements = await sampleRequirements();
    const { cases } = planTests({ requirements, categories: ALL_CATEGORIES, viewports: ["desktop"] });
    const covered = new Set(cases.flatMap((testCase) => testCase.requirementIds));
    for (const requirement of requirements.filter((item) => item.selected)) {
      expect(covered, `${requirement.id} has no case`).toContain(requirement.id);
    }
  });

  it("never exceeds the initial cap and explains what it could not fit", async () => {
    const sample = await sampleRequirements();
    expect(
      planTests({ requirements: sample, categories: ALL_CATEGORIES, viewports: ["desktop", "mobile"] })
        .cases.length,
    ).toBeLessThanOrEqual(BUDGET.maxInitialCases);

    // Fifteen requirements, each with a threshold, want far more than 20 cases.
    const many: Requirement[] = Array.from({ length: 15 }, (_, index) => ({
      id: `R${String(index + 1).padStart(2, "0")}`,
      sourceSpans: [
        { page: 1, sourceId: `R${String(index + 1)}`, text: "free delivery from ₹500 or more" },
      ],
      text: `Rule ${String(index + 1)}`,
      feature: "Delivery rules",
      category: "business_rules",
      precondition: "",
      expected: "the rule holds",
      constraints: [],
      assumptions: [],
      support: "supported",
      supportReason: "",
      mandatory: false,
      selected: true,
    }));
    const crowded = planTests({ requirements: many, categories: ALL_CATEGORIES, viewports: ["desktop"] });
    expect(crowded.cases).toHaveLength(BUDGET.maxInitialCases);
    expect(crowded.gaps.length).toBeGreaterThan(0);
    expect(crowded.gaps.every((gap) => gap.reason !== "")).toBe(true);
    // First coverage is never the thing that gets dropped.
    expect(new Set(crowded.cases.flatMap((c) => c.requirementIds)).size).toBe(15);
  });

  it("builds a boundary case from the ₹500 threshold with the right inclusivity", async () => {
    const requirements = await sampleRequirements();
    const { cases } = planTests({ requirements, categories: ALL_CATEGORIES, viewports: ["desktop"] });
    const boundary = cases.find(
      (testCase) => testCase.requirementIds.includes("R03") && testCase.type === "boundary",
    );
    expect(boundary?.title).toContain("₹500");
    expect(boundary?.expectedOutcome).toContain("meets the condition");
  });

  it("changing the document changes the plan", () => {
    const base = (text: string): Requirement => ({
      id: "R01",
      sourceSpans: [{ page: 1, sourceId: "R01", text }],
      text: "Free delivery",
      feature: "Delivery rules",
      category: "business_rules",
      precondition: "",
      expected: text,
      constraints: [],
      assumptions: [],
      support: "supported",
      supportReason: "",
      mandatory: false,
      selected: true,
    });

    const first = planTests({
      requirements: [base("Delivery is free from ₹1,000 or more.")],
      categories: ALL_CATEGORIES,
      viewports: ["desktop"],
    });
    const second = planTests({
      requirements: [base("Delivery is free above ₹2,000.")],
      categories: ALL_CATEGORIES,
      viewports: ["desktop"],
    });

    const firstBoundary = first.cases.find((testCase) => testCase.type === "boundary");
    const secondBoundary = second.cases.find((testCase) => testCase.type === "boundary");
    expect(firstBoundary?.title).toContain("₹1,000");
    expect(firstBoundary?.expectedOutcome).toContain("meets the condition");
    expect(secondBoundary?.title).toContain("₹2,000");
    expect(secondBoundary?.expectedOutcome).toContain("does not meet the condition");
  });

  it("plans nothing for a deselected category and says so", async () => {
    const requirements = await sampleRequirements();
    const { cases, gaps } = planTests({
      requirements,
      categories: ["functional"],
      viewports: ["desktop"],
    });
    expect(cases.every((testCase) => testCase.category === "functional")).toBe(true);
    expect(gaps.some((gap) => gap.reason.includes("category is not selected"))).toBe(true);
  });

  it("plans nothing at all when no category is selected", async () => {
    const requirements = await sampleRequirements();
    const { cases } = planTests({ requirements, categories: [], viewports: ["desktop"] });
    expect(cases).toHaveLength(0);
  });

  it("summarises the plan by requirement and viewport", async () => {
    const requirements = await sampleRequirements();
    const plan = planTests({ requirements, categories: ALL_CATEGORIES, viewports: ["desktop"] });
    const summary = summarisePlan(plan.cases);
    expect(summary.selectedCases).toBe(plan.cases.length);
    expect(summary.desktopCases + summary.mobileCases).toBe(plan.cases.length);
    expect(summary.remainingAdaptive).toBe(5);
    expect(summary.timeLimitSeconds).toBe(900);
  });

  it("excludes a requirement ShipCheck cannot drive and records the reason", () => {
    const blocked: Requirement = {
      id: "R01",
      sourceSpans: [{ page: 1, sourceId: "R01", text: "must serve 500 concurrent users" }],
      text: "Handle load",
      feature: "Unclassified",
      category: "functional",
      precondition: "",
      expected: "no errors under load",
      constraints: [],
      assumptions: [],
      support: "unsupported",
      supportReason: "ShipCheck runs one browser and cannot generate load.",
      mandatory: true,
      selected: false,
    };
    const { cases, gaps } = planTests({
      requirements: [blocked],
      categories: ALL_CATEGORIES,
      viewports: ["desktop"],
    });
    expect(cases).toHaveLength(0);
    expect(gaps[0]?.reason).toContain("cannot generate load");
  });
});

describe("the screen a test runs at", () => {
  it("runs every test at the only size chosen", () => {
    const requirements = extractRequirements([
      {
        page: 1,
        text: [
          "1. The search box returns roles matching the typed title.",
          "2. Filtering by city narrows the list to that city only.",
        ].join("\n"),
      },
    ]).requirements;
    const planned = planTests({
      requirements,
      categories: ["functional"],
      viewports: ["mobile"],
    });
    expect(planned.cases.length).toBeGreaterThan(0);
    expect(planned.cases.every((testCase) => testCase.viewport === "mobile")).toBe(true);
    // And they are still the functional checks they were asked for, not
    // measurements of the layout.
    expect(planned.cases.every((testCase) => testCase.category === "functional")).toBe(true);
  });

  it("checks a layout requirement at both sizes and other requirements once", () => {
    const requirements = extractRequirements([
      {
        page: 1,
        text: [
          "1. The search box returns roles matching the typed title.",
          "2. The results page does not scroll sideways at any screen width.",
        ].join("\n"),
      },
    ]).requirements;
    expect(requirements[1]?.category).toBe("responsive");

    const planned = planTests({
      requirements,
      categories: ["functional", "responsive"],
      viewports: ["desktop", "mobile"],
    });
    const layout = planned.cases.filter((testCase) => testCase.requirementIds.includes("R02"));
    const search = planned.cases.filter((testCase) => testCase.requirementIds.includes("R01"));
    expect(new Set(layout.map((testCase) => testCase.viewport))).toEqual(
      new Set(["desktop", "mobile"]),
    );
    expect(new Set(search.map((testCase) => testCase.viewport))).toEqual(new Set(["desktop"]));
  });
});
