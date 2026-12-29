import { describe, expect, it } from "vitest";
import {
  PORTABLE_PLAN_VERSION,
  buildPortablePlan,
  extractRequirements,
  planTests,
  readPortablePlan,
  type PlanToExport,
} from "@shipcheck/core";

/**
 * The hosted site can read a document and plan a run but cannot drive another
 * website. Without a plan it can hand over, a product manager had to install
 * the runner, upload the same document again and review the same requirements
 * a second time. These tests cover what travels, what does not, and what is
 * refused.
 */

function reviewedPlan(overrides: Partial<PlanToExport> = {}): PlanToExport {
  const extraction = extractRequirements([
    {
      page: 1,
      text: [
        "1. The search box returns roles matching the typed title.",
        "2. Filtering by city narrows the list to that city only.",
      ].join("\n"),
    },
  ]);
  const planned = planTests({
    requirements: extraction.requirements,
    categories: ["functional"],
    viewports: ["desktop"],
  });
  return {
    projectName: "Careers",
    url: "https://careers.example.com/openings",
    description: "",
    domain: "jobs",
    fileName: "careers-prd.pdf",
    pageCount: 1,
    documentTotal: extraction.documentTotal,
    unplanned: extraction.overflow.length,
    requirements: extraction.requirements,
    cases: planned.cases,
    categories: ["functional"],
    viewports: ["desktop"],
    producedBy: "shipcheck-web",
    createdAt: new Date("2026-12-29T09:00:00.000Z"),
    ...overrides,
  };
}

describe("carrying a reviewed plan to where it can be run", () => {
  it("writes a plan and reads it back whole", () => {
    const plan = buildPortablePlan(reviewedPlan());
    const read = readPortablePlan(JSON.stringify(plan));
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.plan.version).toBe(PORTABLE_PLAN_VERSION);
    expect(read.plan.project.url).toBe("https://careers.example.com/openings");
    expect(read.plan.requirements).toHaveLength(2);
    expect(read.plan.cases.length).toBeGreaterThan(0);
    // The document's own total travels, so fulfilment keeps its denominator.
    expect(read.plan.document.total).toBe(2);
  });

  it("carries no approval, no document text and no result", () => {
    const plan = buildPortablePlan(reviewedPlan());
    const serialised = JSON.stringify(plan);
    expect(serialised).not.toContain("authorisationConfirmed");
    expect(serialised).not.toContain("envelope");
    expect(serialised).not.toContain("outcomes");
    // The file is named, but its text is not carried.
    expect(plan.document.fileName).toBe("careers-prd.pdf");
    expect(serialised).not.toContain("The search box returns roles matching the typed title.\\n");
  });

  it("refuses a file that is not a plan", () => {
    expect(readPortablePlan("not json at all")).toMatchObject({ ok: false });
    expect(readPortablePlan(JSON.stringify({ hello: "world" }))).toMatchObject({
      ok: false,
      remedy: "That file is not a ShipCheck plan.",
    });
  });

  it("refuses a plan from a newer ShipCheck and says so", () => {
    const plan = { ...buildPortablePlan(reviewedPlan()), version: PORTABLE_PLAN_VERSION + 1 };
    const read = readPortablePlan(JSON.stringify(plan));
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.remedy).toContain("newer ShipCheck");
  });

  it("refuses a plan whose tests name requirements it does not carry", () => {
    const plan = buildPortablePlan(reviewedPlan());
    const broken = { ...plan, requirements: plan.requirements.slice(0, 1) };
    const read = readPortablePlan(JSON.stringify(broken));
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.remedy).toContain("does not carry");
  });

  it("reports what the reader needs to know rather than silently loading it", () => {
    const base = reviewedPlan();
    const plan = buildPortablePlan({ ...base, unplanned: 3, documentTotal: 5 });
    const read = readPortablePlan(JSON.stringify(plan));
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.notes.join(" ")).toContain("3 of the document's 5 requirements are not in this plan");
  });

  it("warns when a plan keeps a requirement that cannot be driven", () => {
    const base = reviewedPlan();
    const plan = buildPortablePlan({
      ...base,
      requirements: base.requirements.map((requirement, index) =>
        index === 0
          ? { ...requirement, support: "unsupported" as const, selected: true }
          : requirement,
      ),
    });
    const read = readPortablePlan(JSON.stringify(plan));
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.notes.join(" ")).toContain("cannot be driven");
  });
});
