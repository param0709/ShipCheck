/**
 * Task 7E.2 — the pieces adaptive execution rests on, each tested on its own:
 * one action offered once per entity, how a list says it goes on, a capped
 * coupon however its ceiling is worded, a code that takes a percentage off,
 * and a recovery that only reaches for another control once it has learned
 * which one to reach past.
 *
 * Nothing here names a fixture, a benchmark or a golden answer.
 */
import { describe, expect, it } from "vitest";
import {
  chooseStrategy,
  controlFamilies,
  couponRule,
  deriveIntentFrom,
  familyCandidates,
  hasMore,
  type CaseMemory,
  type PageFacts,
  type Requirement,
  type TestCase,
} from "@shipcheck/core";

const button = (name: string) => ({ role: "button", name });
const facts = (menu: string[] = []): PageFacts => ({ fields: [], statements: [], items: [], inputs: [], menu, titles: [] });

describe("one action offered once per entity", () => {
  const shelf = ["Chef Knife", "Paring Knife", "Bread Knife"];
  it("reads per-item buttons named after their product as one action", () => {
    const families = controlFamilies(shelf.map((name) => button(`Add ${name} to cart`)), shelf);
    expect(families).toHaveLength(1);
    expect(families[0]?.label).toBe("Add to cart");
    expect(families[0]?.members.get("Bread Knife")).toBe("Add Bread Knife to cart");
  });
  it("prefers the longest name a control holds, so one product is never read as another", () => {
    const names = ["Pan", "Saute Pan"];
    const families = controlFamilies([button("Add Pan to cart"), button("Add Saute Pan to cart")], names);
    expect(families[0]?.members.get("Saute Pan")).toBe("Add Saute Pan to cart");
    expect(families[0]?.members.get("Pan")).toBe("Add Pan to cart");
  });
  it("does not make a family of one control that happens to name one entity", () => {
    expect(controlFamilies([button("Add Chef Knife to cart"), button("Checkout")], shelf)).toHaveLength(0);
  });
  it("does not make a family of links that are only the entities' own names", () => {
    expect(controlFamilies(shelf.map((name) => ({ role: "link", name })), shelf)).toHaveLength(0);
  });
  it("ranks the family once, beside the other controls, so its copies cannot tie with each other", () => {
    const controls = [...shelf.map((name) => button(`Add ${name} to cart`)), button("Apply code"), button("Search")];
    const candidates = familyCandidates(controls, controlFamilies(controls, shelf));
    expect(candidates.map((entry) => entry.name)).toEqual(["Add to cart", "Apply code", "Search"]);
    expect(candidates[0]?.family?.members.size).toBe(3);
  });
  it("keeps two different actions on the same products as two families", () => {
    const controls = shelf.flatMap((name) => [button(`Add ${name} to cart`), button(`Save ${name} for later`)]);
    expect(controlFamilies(controls, shelf).map((family) => family.label).sort()).toEqual(["Add to cart", "Save for later"]);
  });
});

describe("whether a list goes on", () => {
  it("takes a page's own count of its place at its word", () => {
    expect(hasMore(facts(), "Page 1 of 3")).toBe(true);
    expect(hasMore(facts(), "Page 3 of 3")).toBe(false);
    expect(hasMore(facts(), "Showing 1–3 of 7 members")).toBe(true);
    expect(hasMore(facts(), "Showing 7–7 of 7 members")).toBe(false);
  });
  it("hears a load-more, unless the page shows it cannot be pressed", () => {
    expect(hasMore(facts(), "Load more")).toBe(true);
    expect(hasMore(facts(), "Load more", ["Load more"])).toBe(false);
  });
  it("reads a Next in the menu as more, unless it is disabled", () => {
    expect(hasMore(facts(["Next"]), "")).toBe(true);
    expect(hasMore(facts(["Next"]), "", ["Next"])).toBe(false);
  });
});

describe("a capped coupon, however its ceiling is worded", () => {
  it.each([
    ["The code FINCH15 takes 15 percent off the cart, up to a maximum discount of $30.", "USD", 3000],
    ["SAVE20 gives 20% off, capped at ₹500.", "INR", 50000],
    ["The code CRUMB10 takes 10 percent off, with a cap of £5.", "GBP", 500],
    ["Code TREAT25 takes 25% off, but no more than €40.", "EUR", 4000],
  ] as const)("%s", (text, currency, cap) => {
    expect(couponRule(text, currency)?.cap).toBe(cap);
  });
  it("leaves a coupon with no ceiling uncapped", () => {
    expect(couponRule("The code SPRING10 takes 10 percent off the cart.", "USD")?.cap).toBe(Number.MAX_SAFE_INTEGER);
  });
});

describe("a code that takes a percentage off is a coupon", () => {
  const requirement = (text: string): Requirement => ({
    id: "R1", text, expected: text, sourceSpans: [{ page: 1, sourceId: "s", text }], feature: "Basket", category: "business_rules",
    precondition: "", constraints: [], assumptions: [], support: "supported", supportReason: "", mandatory: false, selected: true,
  });
  const testCase: TestCase = {
    id: "TC1", requirementIds: ["R1"], title: "t", type: "positive", category: "business_rules", viewport: "desktop",
    preconditions: [], allowedSteps: [], expectedOutcome: "x", selected: true, source: "approved",
  };
  it("reads one, without the words coupon or discount", () => {
    const text = "The code CRUMB10 takes 10 percent off the basket, capped at £5.";
    expect(deriveIntentFrom(requirement(text), testCase, text).intent).toBe("coupon_cap");
  });
  it("does not read a postcode or an access code as one", () => {
    const text = "The door code is shown on the booking page.";
    expect(deriveIntentFrom(requirement(text), testCase, text).intent).not.toBe("coupon_cap");
  });
});

describe("a recovery reaches for another control only once it knows which to reach past", () => {
  it("waits for the page instead, when the last pass learned nothing to avoid", () => {
    const memory: CaseMemory = { tried: ["First pass: observe the page, act on it, observe again and compare."], progress: [], signature: "s", lastCode: "CONTROL_NOT_FOUND", learnedAvoid: false };
    expect(chooseStrategy(memory, 1).kind).toBe("wait_for_content");
  });
  it("reaches past a control the last pass found to lead nowhere", () => {
    const memory: CaseMemory = { tried: ["First pass: observe the page, act on it, observe again and compare."], progress: [], signature: "s", lastCode: "CONTROL_NOT_FOUND", learnedAvoid: true, avoidControls: ["Fees"] };
    expect(chooseStrategy(memory, 1).kind).toBe("alternative_control");
  });
  it("stops when every different thing has been tried", () => {
    const memory: CaseMemory = {
      tried: ["First pass: observe the page, act on it, observe again and compare.", "The page had not finished filling in, so this pass waited for its content to settle before reading it again."],
      progress: [], signature: "s", lastCode: "CONTROL_NOT_FOUND", learnedAvoid: false,
    };
    expect(chooseStrategy(memory, 2).kind).toBe("exhausted");
  });
});
