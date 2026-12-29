import { describe, expect, it } from "vitest";
import { extractRequirements, reclassifyRequirement, type Requirement } from "@shipcheck/core";

function only(text: string): Requirement {
  const result = extractRequirements([{ page: 1, text }]);
  const requirement = result.requirements[0];
  if (requirement === undefined) throw new Error(`nothing extracted from: ${text}`);
  return requirement;
}

/**
 * Editing a requirement's wording changes what the wording says. These tests
 * exist because the classification was read once at extraction and never
 * again, so a reviewer who rewrote a refused requirement into a safe one was
 * still blocked by it, and adding "must" to a line did not make it mandatory.
 */
describe("re-reading a requirement the reviewer has edited", () => {
  it("lifts the refusal when a refund action becomes a refund lookup", () => {
    const before = only("1. The system must issue a refund when the agent presses Refund.");
    expect(before.support).toBe("unsupported");

    const after = reclassifyRequirement({
      ...before,
      text: "The help centre article explains how to request a refund.",
      expected: "The article is listed and opens.",
    });
    expect(after.support).not.toBe("unsupported");
    expect(after.supportReason).toBe("");
  });

  it("applies the refusal when a safe requirement becomes an unsafe one", () => {
    const before = only("1. The results list shows matching roles.");
    expect(before.support).toBe("supported");

    const after = reclassifyRequirement({
      ...before,
      text: "The agent must issue a refund from the order page.",
      expected: "The refund is issued.",
    });
    expect(after.support).toBe("unsupported");
    expect(after.supportReason).toContain("irreversible");
  });

  it("re-reads whether the requirement is mandatory", () => {
    const optional = only("1. The results list shows matching roles.");
    expect(optional.mandatory).toBe(false);
    const mandatory = reclassifyRequirement({
      ...optional,
      text: "The results list must show matching roles.",
      expected: "Matching roles are listed.",
    });
    expect(mandatory.mandatory).toBe(true);
  });

  it("re-reads the thresholds a rule states", () => {
    const before = only("1. Delivery is free when the subtotal is ₹1,000 or more.");
    expect(before.constraints.join(" ")).toContain("1,000");
    const after = reclassifyRequirement({
      ...before,
      text: "Delivery is free when the subtotal is ₹2,000 or more.",
      expected: "Delivery shows as free.",
    });
    expect(after.constraints.join(" ")).toContain("2,000");
    expect(after.constraints.join(" ")).not.toContain("1,000");
  });

  it("never moves the identifier, the source spans or where it came from", () => {
    const before = only("R07 Charge delivery below ₹1,000");
    const after = reclassifyRequirement({ ...before, text: "Something else entirely happens here." });
    expect(after.id).toBe(before.id);
    expect(after.sourceSpans).toEqual(before.sourceSpans);
    expect(after.originalNumber).toBe(before.originalNumber);
  });
});
