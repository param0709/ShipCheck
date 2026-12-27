import { describe, expect, it } from "vitest";
import { canAddAdaptiveCase, canApprovePlan, countSlots, type TestCase } from "@shipcheck/core";

function makeCase(id: string, source: TestCase["source"], viewport: TestCase["viewport"]): TestCase {
  return {
    id,
    requirementIds: ["R01"],
    title: `Case ${id}`,
    type: "positive",
    category: "functional",
    viewport,
    preconditions: [],
    allowedSteps: [],
    expectedOutcome: "observable",
    selected: true,
    source,
  };
}

describe("budget", () => {
  it("counts each viewport as its own slot", () => {
    const cases = [makeCase("a", "approved", "desktop"), makeCase("a2", "approved", "mobile")];
    expect(countSlots(cases)).toEqual({ initialCases: 2, adaptiveCases: 0 });
  });

  it("refuses a plan over 20 initial cases", () => {
    const twenty = Array.from({ length: 20 }, (_, i) => makeCase(`c${i}`, "approved", "desktop"));
    expect(canApprovePlan(twenty)).toEqual({ ok: true });
    expect(canApprovePlan([...twenty, makeCase("c20", "approved", "desktop")])).toEqual({
      ok: false,
      reason: "initial_cap",
    });
  });

  it("allows at most five adaptive cases and 25 in total", () => {
    const base = Array.from({ length: 20 }, (_, i) => makeCase(`c${i}`, "approved", "desktop"));
    const withFour = [
      ...base,
      ...Array.from({ length: 4 }, (_, i) => makeCase(`a${i}`, "adaptive", "desktop")),
    ];
    expect(canAddAdaptiveCase(withFour, { requirementIds: ["R01"], title: "new", viewport: "desktop" })).toEqual({ ok: true });
    const withFive = [...withFour, makeCase("a4", "adaptive", "desktop")];
    expect(canAddAdaptiveCase(withFive, { requirementIds: ["R01"], title: "new", viewport: "desktop" })).toEqual({
      ok: false,
      reason: "adaptive_cap",
    });
  });

  it("refuses a duplicate of an existing case", () => {
    const existing = [makeCase("c0", "approved", "desktop")];
    expect(
      canAddAdaptiveCase(existing, { requirementIds: ["R01"], title: "Case c0", viewport: "desktop" }),
    ).toEqual({ ok: false, reason: "duplicate" });
  });
});
