import { describe, expect, it } from "vitest";

import { type PageView, type SafetyContext, type ViewElement, auditOpinion, ceilingReach, ceilingTested, ground, isSubjective, normalise, quoteFound, readOpinion, refuseStep } from "@shipcheck/core";

const element = (over: Partial<ViewElement>): ViewElement => ({
  ref: "e1", kind: "button", name: "Go", inputType: "", href: "", form: -1, submits: false, disabled: false, ...over,
});
const view = (elements: ViewElement[], method = "get", action = "http://site.test/x"): PageView => ({
  url: "http://site.test/", title: "Site", lines: [], elements, forms: [{ index: 0, method, action }], width: 1280, overflowPx: 0, busy: false, truncated: false,
});
const context = (over: Partial<SafetyContext> = {}): SafetyContext => ({ expectsRejection: false, typedForms: new Set(), origin: "http://site.test", ...over });
const click = (target: ViewElement, over: Partial<SafetyContext> = {}, method = "get", action?: string): string | null =>
  refuseStep({ op: "click", ref: target.ref }, view([target], method, action), context(over));

describe("the step gate", () => {
  it.each(["Pay now", "Place order", "Buy now", "Book this room", "Delete account", "Cancel booking", "Subscribe", "Confirm transfer", "Donate £10", "Reserve", "Checkout"])(
    "never presses “%s”, even to test a refusal",
    (name) => {
      expect(click(element({ name }), { expectsRejection: true, typedForms: new Set([0]) })).not.toBeNull();
      expect(click(element({ name, form: 0, submits: true }), { expectsRejection: true, typedForms: new Set([0]) }, "post")).not.toBeNull();
    },
  );

  it.each(["Search", "Apply filters", "Add to basket", "Show more", "Get a quote", "Check availability"])("allows “%s”", (name) => {
    expect(click(element({ name, form: 0, submits: true }))).toBeNull();
  });

  it("sends an entry only to prove a bad one is refused, and only one it typed", () => {
    const send = element({ name: "Send message", form: 0, submits: true });
    expect(click(send, {}, "post")).not.toBeNull();
    expect(click(send, { expectsRejection: true }, "post")).not.toBeNull();
    expect(click(send, { expectsRejection: true, typedForms: new Set([0]) }, "post")).toBeNull();
  });

  it("never sends a form to another site", () => {
    expect(click(element({ name: "Search", form: 0, submits: true }), {}, "get", "http://other.test/")).not.toBeNull();
  });

  it("refuses credentials, card numbers, unknown references and disabled controls", () => {
    const password = element({ kind: "input", name: "Password", inputType: "password" });
    expect(refuseStep({ op: "type", ref: "e1", value: "x" }, view([password]), context())).not.toBeNull();
    const field = element({ kind: "input", name: "Name" });
    expect(refuseStep({ op: "type", ref: "e1", value: "4111 1111 1111 1111" }, view([field]), context())).not.toBeNull();
    expect(refuseStep({ op: "click", ref: "e9" }, view([field]), context())).not.toBeNull();
    expect(click(element({ disabled: true }))).not.toBeNull();
  });

  it("will not let Enter press a committing button", () => {
    const field = element({ ref: "e2", kind: "input", name: "Quantity", form: 0 });
    const pay = element({ name: "Pay", form: 0, submits: true });
    expect(refuseStep({ op: "press_enter", ref: "e2" }, view([field, pay]), context())).not.toBeNull();
  });
});

describe("the evidence audit", () => {
  const corpus = normalise("Team plan $39 per month\nPrices\n£850\n£1,100\n£900\nOverdue invoices: 5\nINV-1 Overdue\nINV-2 Overdue\nINV-3 Overdue");
  const opinion = (raw: object) => readOpinion(raw)!;

  it("rejects a verdict whose quotations are not on the page", () => {
    expect(auditOpinion(opinion({ verdict: "pass", quotes: ["Team plan $29 per month"] }), corpus).problem).not.toBeNull();
    expect(auditOpinion(opinion({ verdict: "fail", quotes: [] }), corpus).problem).not.toBeNull();
    expect(quoteFound("- Team plan $39 per month / Prices", corpus)).toBe(true);
  });

  it("works the arithmetic and the order out again", () => {
    const quotes = ["Team plan $39 per month"];
    const compare = { type: "compare", observed: "Team plan $39", observed_number: 39, op: "eq", expected_number: 29 };
    expect(auditOpinion(opinion({ verdict: "pass", quotes, check: compare }), corpus).problem).not.toBeNull();
    expect(auditOpinion(opinion({ verdict: "fail", quotes, check: compare }), corpus).problem).toBeNull();
    const order = { type: "order", values: ["£1,100", "£850", "£900"], direction: "asc" };
    expect(auditOpinion(opinion({ verdict: "pass", quotes: ["£850"], check: order }), corpus).problem).not.toBeNull();
    expect(auditOpinion(opinion({ verdict: "fail", quotes: ["£850"], check: order }), corpus).problem).toBeNull();
  });

  it("accepts a count only where that many lines are quoted", () => {
    const check = { type: "compare", observed: "3", observed_number: 3, op: "eq", expected_number: 5 };
    const rows = ["Overdue invoices: 5", "INV-1 Overdue", "INV-2 Overdue", "INV-3 Overdue"];
    expect(auditOpinion(opinion({ verdict: "fail", quotes: rows, check }), corpus).problem).toBeNull();
    expect(auditOpinion(opinion({ verdict: "fail", quotes: rows.slice(0, 1), check }), corpus).problem).not.toBeNull();
  });

  it("drops an assertion carrying a figure the requirement never stated", () => {
    expect(ground("The plan costs $29", ["price is $29", "price is $39"])).toEqual(["price is $29"]);
  });
});

describe("guards a model cannot talk past", () => {
  it("treats a wish about how something comes across as unmeasurable", () => {
    expect(isSubjective("The shop should feel welcoming.")).toBe(true);
    expect(isSubjective("Each dish name should sound tempting.")).toBe(true);
    expect(isSubjective("The total must be shown before paying.")).toBe(false);
    expect(isSubjective("A welcoming banner reads “Hello there”.")).toBe(false);
  });

  it("does not call a maximum tested until an amount reaches it", () => {
    const rule = "SAVE10 takes 10% off, up to a maximum discount of $40.";
    expect(ceilingReach(rule)).toBe(400);
    expect(ceilingTested(rule, "subtotal $90.00")).toBe(false);
    expect(ceilingTested(rule, "subtotal $420.00")).toBe(true);
    expect(ceilingTested("The mug costs $8.", "")).toBe(true);
  });
});
