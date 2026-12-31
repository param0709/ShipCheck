import { describe, expect, it } from "vitest";
import { auditOpinion, readOpinion, thresholdReach, thresholdTested, normalise } from "@shipcheck/core";

const page = normalise("Basket: Mug £8.00 / Bowl £12.50 / Delivery £4.95 / Total £25.45 / Showing 6 of 6 / Cheese pie / Beef pie / Cheese flan / Plain pie");
const opinion = (verdict: string, check: unknown, quotes: string[] = ["Total £25.45"]) => readOpinion({ verdict, reason: "", quotes, check })!;

describe("figures a verdict rests on are worked out again in code", () => {
  it("a sum that adds up passes and one that does not cannot", () => {
    const check = { type: "sum", parts: ["£8.00", "£12.50", "£4.95"], total: "£25.45" };
    expect(auditOpinion(opinion("pass", check), page).problem).toBeNull();
    const wrong = { type: "sum", parts: ["£8.00", "£12.50"], total: "£25.45" };
    expect(auditOpinion(opinion("pass", wrong), page).problem).toMatch(/add up/u);
    expect(auditOpinion(opinion("fail", wrong), page).problem).toBeNull();
    expect(auditOpinion(opinion("fail", check), page).problem).toMatch(/do add up/u);
  });
  it("a figure that was never on the page is refused", () => {
    expect(auditOpinion(opinion("pass", { type: "sum", parts: ["£8.00", "£99.00"], total: "£107.00" }), page).problem).toMatch(/never on the page/u);
  });
  it("every / none follows the listed items", () => {
    const items = ["Cheese pie", "Beef pie", "Cheese flan"];
    expect(auditOpinion(opinion("fail", { type: "every", items, contains: "cheese", mode: "all" }), page).problem).toBeNull();
    expect(auditOpinion(opinion("pass", { type: "every", items, contains: "cheese", mode: "all" }), page).problem).toMatch(/break the rule/u);
    expect(auditOpinion(opinion("pass", { type: "every", items: ["Cheese pie", "Cheese flan"], contains: "cheese", mode: "all" }), page).problem).toBeNull();
    expect(auditOpinion(opinion("pass", { type: "every", items: ["Beef pie", "Plain pie"], contains: "cheese", mode: "none" }), page).problem).toBeNull();
  });
  it("paging: repeats are a defect, and a pass cannot rest on pages that are missing", () => {
    const items = ["Cheese pie", "Beef pie", "Cheese pie"];
    expect(auditOpinion(opinion("fail", { type: "unique", items, stated_total: 3 }), page).problem).toBeNull();
    expect(auditOpinion(opinion("pass", { type: "unique", items, stated_total: 3 }), page).problem).toMatch(/more than once/u);
    expect(auditOpinion(opinion("pass", { type: "unique", items: ["Cheese pie", "Beef pie"], stated_total: 6 }), page).problem).toMatch(/as many/u);
    expect(auditOpinion(opinion("fail", { type: "unique", items: ["Cheese pie", "Beef pie"], stated_total: 6 }), page).problem).toMatch(/no item is repeated/u);
  });
  it("a threshold rule is only seen to hold by an amount that reaches it", () => {
    expect(thresholdReach("Delivery is free on orders over £50.00")).toBe(50);
    expect(thresholdReach("Members get 10% off")).toBeNull();
    expect(thresholdTested("Delivery is free over £50", page)).toBe(false);
    expect(thresholdTested("Delivery is free over £50", normalise("Basket total £61.20"))).toBe(true);
    expect(thresholdTested("Search lists matching items", page)).toBe(true);
  });
});
