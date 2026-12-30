/**
 * Task 7F — the generic defects the diagnostic half of the generalisation
 * benchmark exposed, each pinned on its own. Every case is ordinary requirement
 * English or an ordinary page shape; none names a benchmark site, and each has
 * a negative beside its positive, so a correction cannot pass by saying yes to
 * everything.
 */
import { describe, expect, it } from "vitest";
import {
  checkSubmission,
  checkTargetIsSafe,
  controlPositions,
  freshPageRunner,
  judgeAttribute,
  judgeEvery,
  judgeStatement,
  quantitiesIn,
  readAssertion,
  redact,
  stateOf,
  stem,
  type ActionPolicy,
  type Claim,
  type Observation,
  type PageFacts,
  type PageItem,
  type Scope,
} from "@shipcheck/core";

const field = (entity: string, label: string, value: string): Scope["fields"][number] => ({ entity, label, value });
const says = (entity: string, text: string): Scope["statements"][number] => ({ entity, text });
const only = (text: string): Claim => {
  const claim = readAssertion(text).claims[0];
  if (claim === undefined) throw new Error(`nothing read from “${text}”`);
  return claim;
};
const attribute = (text: string, entity?: string): Extract<Claim, { kind: "attribute" }> => {
  const claim = only(text);
  if (claim.kind !== "attribute") throw new Error(`“${text}” was read as ${claim.kind}`);
  return entity === undefined ? claim : { ...claim, entity };
};
const statement = (text: string): Extract<Claim, { kind: "statement" }> => {
  const claim = only(text);
  if (claim.kind !== "statement") throw new Error(`“${text}” was read as ${claim.kind}`);
  return claim;
};
const card = (title: string, text: string, controls: readonly string[] = [], nth = 0): PageItem => ({
  group: 0, under: "", title, text: `${title} ${text}`, fields: [],
  controls: controls.map((name) => ({ role: /details|view/iu.test(name) ? "link" : "button", name, nth })),
});
const facts = (items: PageItem[], extra: Partial<PageFacts> = {}): PageFacts =>
  ({ titles: [], fields: [], statements: [], items, inputs: [], menu: [], ...extra }) as unknown as PageFacts;

describe("redaction keeps prose that only looks like an authorization scheme", () => {
  it("keeps “Basic plan” and “Token rewards”, and still removes a real credential", () => {
    expect(redact("The Basic plan costs €9.50 per month.")).toContain("Basic plan");
    expect(redact("Token rewards are paid monthly.")).toContain("Token rewards");
    expect(redact("sent Bearer abc.def.ghi to the API")).not.toContain("abc.def.ghi");
    expect(redact("Basic dXNlcjpwYXNz")).not.toContain("dXNlcjpwYXNz");
    expect(redact("Bearer sk_live_abcdefghijklmnop")).not.toContain("sk_live");
  });
});

describe("a member's card is not a payment, and words are matched whole", () => {
  const policy: ActionPolicy = { approvedOrigin: "https://example.test", allowedActions: ["navigate", "type", "submit_safe_form"] } as ActionPolicy;
  it("lets a library or loyalty card number through", () => {
    expect(checkTargetIsSafe({ role: "textbox", name: "Library card number" })).toBeNull();
    expect(checkTargetIsSafe({ role: "textbox", name: "Loyalty card number" })).toBeNull();
    expect(checkTargetIsSafe({ role: "textbox", name: "Pupil name" })).toBeNull();
  });
  it("still refuses a payment card, a password and a payment form", () => {
    expect(checkTargetIsSafe({ role: "textbox", name: "Card number" })?.reason).toBe("unsafe_submission");
    expect(checkTargetIsSafe({ role: "textbox", name: "Password" })?.reason).toBe("credential_prompt");
    expect(checkTargetIsSafe({ role: "textbox", name: "Passwords" })?.reason).toBe("credential_prompt");
    expect(checkSubmission(policy, "Pay with UPI")?.reason).toBe("unsafe_submission");
    expect(checkSubmission(policy, "Library card number and card number")?.reason).toBe("unsafe_submission");
  });
});

describe("pence are money", () => {
  it("reads 20p and 24.5p per kWh as sterling minor units", () => {
    const [twenty] = quantitiesIn("20p per day");
    expect(twenty).toMatchObject({ type: "money", value: 20, currencies: ["GBP"], period: "day" });
    expect(quantitiesIn("24.5p per kWh")[0]).toMatchObject({ type: "money", value: 24.5 });
    // A time of day is not pence.
    expect(quantitiesIn("opens at 5pm").some((one) => one.type === "money")).toBe(false);
  });
});

describe("words that differ only by a derivational ending are one word", () => {
  it("folds membership onto member, and leaves short words alone", () => {
    expect(stem("membership")).toBe(stem("member"));
    expect(stem("ship")).not.toBe("");
  });
});

describe("a card prints its price or date with no label", () => {
  const every = attribute("Every product in the shop shows its price.");
  it("passes when every card shows one price, and fails the one that does not", () => {
    const good = facts([card("Rye", "Bread $4.00 Add"), card("Roll", "Bread $1.20 Add"), card("Tart", "Pastry $3.10 Add")]);
    expect(judgeEvery(every, good).state).toBe("met");
    const bad = facts([card("Rye", "Bread $4.00 Add"), card("Roll", "Bread $1.20 Add"), card("Tart", "Pastry Price on request")]);
    expect(judgeEvery(every, bad).state).toBe("broken");
  });
  it("leaves a card with two different prices undecided", () => {
    const two = facts([card("Rye", "Was $5.00 now $4.00"), card("Roll", "Bread $1.20")]);
    expect(judgeEvery(every, two).state).not.toBe("met");
  });
});

describe("a form that turns an entry away", () => {
  it("names the field by the entry, not by the form", () => {
    expect(only("The enquiry form refuses an arrival date in the past and says why.")).toMatchObject({ kind: "refusal", field: "arrival date" });
    expect(only("The quote form refuses an applicant aged under 18 and shows a message.")).toMatchObject({ kind: "refusal", field: "age" });
    // The field form of the sentence is read as before.
    expect(only("The email field rejects an address without an at sign and shows a message.")).toMatchObject({ kind: "refusal", field: "email" });
  });
});

describe("one named thing in a state", () => {
  it("reads the thing and the state, and leaves basket arithmetic alone", () => {
    expect(stateOf("The Baguette is shown as sold out")).toEqual({ entity: "Baguette", text: "sold out" });
    expect(stateOf("The Riverside branch is closed on Sundays")).toEqual({ entity: "Riverside branch", text: "closed on Sundays" });
    expect(stateOf("the Central branch opens at 9:00 on Saturdays")).toEqual({ entity: "Central branch", text: "opens at 9:00 on Saturdays" });
    expect(stateOf("Delivery is free on baskets of $40 or more")).toBeNull();
    expect(readAssertion("Delivery is free on baskets of $40 or more.").claims).toHaveLength(0);
  });
  const table = (sunday: string, saturday: string): Scope => ({
    fields: [field("Central", "Saturday", `${saturday} to 17:00`), field("Central", "Sunday", "Closed"), field("Riverside", "Saturday", "10:00 to 16:00"), field("Riverside", "Sunday", sunday)],
    statements: [],
  });
  it("reads a table cell by row and the column the rule names", () => {
    const closed = statement("The Riverside branch is closed on Sundays.");
    expect(judgeStatement(closed, table("Closed", "9:00")).state).toBe("met");
    expect(judgeStatement(closed, table("10:00 to 14:00", "9:00")).state).toBe("broken");
    const opens = statement("The home page shows that the Central branch opens at 9:00 on Saturdays.");
    expect(judgeStatement(opens, table("Closed", "9:00")).state).toBe("met");
    expect(judgeStatement(opens, table("Closed", "10:00")).state).toBe("broken");
  });
  it("reads a card: sold out, or offered for sale", () => {
    const sold = statement("The Baguette is shown as sold out.");
    const other = card("Rye", "Bread $4", ["Add to basket"]);
    expect(judgeStatement(sold, { ...facts([card("Baguette", "Bread $3.20 Sold out", ["Details"]), other]) }).state).toBe("met");
    expect(judgeStatement(sold, { ...facts([card("Baguette", "Bread $3.20", ["Add to basket", "Details"]), other]) }).state).toBe("broken");
  });
  it("reads free against a price, and never guesses when neither is shown", () => {
    const free = statement("The Storytime event is free.");
    expect(judgeStatement(free, facts([card("Storytime", "Sat 14 Feb Central Free"), card("Talk", "£3")])).state).toBe("met");
    expect(judgeStatement(free, facts([card("Storytime", "Sat 14 Feb Central £2"), card("Talk", "£3")])).state).toBe("broken");
    expect(judgeStatement(free, facts([card("Storytime", "Sat 14 Feb Central"), card("Talk", "£3")])).state).toBe("open");
  });
  it("finds free contradicted by a price in prose", () => {
    const parking = statement("The FAQ says that parking is free for guests.");
    const scope = (text: string): Scope => ({ fields: [], statements: [says("Is there parking?", "Is there parking?"), says("Is there parking?", text)] });
    expect(judgeStatement(parking, scope("Parking is £12 a night in our car park.")).state).toBe("broken");
    expect(judgeStatement(parking, scope("Parking is free for guests in our car park.")).state).toBe("met");
  });
});

describe("a table with one column per plan", () => {
  const plans = (premierPrice: string, premierLegal: string): Scope => ({
    fields: ["Basic", "Plus", "Premier"].flatMap((plan, at) => [
      field("Price", plan, ["€9.50 per month", "€15.00 per month", premierPrice][at] ?? ""),
      field("Legal cover", plan, ["No", "Yes", premierLegal][at] ?? ""),
    ]),
    statements: [],
  });
  it("binds the plan to its column and the attribute to its row", () => {
    expect(judgeAttribute(attribute("The Basic plan costs €9.50 per month."), plans("€24.00 per month", "Yes")).state).toBe("met");
    expect(judgeAttribute(attribute("The Premier plan costs €24 per month."), plans("€24.00 per month", "Yes")).state).toBe("met");
    expect(judgeAttribute(attribute("The Premier plan costs €24 per month."), plans("€24.00 per week", "Yes")).state).toBe("broken");
  });
  it("reads Yes and No as included and not", () => {
    const legal = attribute("The Premier plan includes legal cover.", "Premier plan");
    expect(judgeAttribute(legal, plans("€24.00 per month", "Yes")).state).toBe("met");
    expect(judgeAttribute(legal, plans("€24.00 per month", "No")).state).toBe("broken");
  });
});

describe("a value said by its figure", () => {
  it("takes “Check-in is from 3pm” as a check-in time, and not “Check-out is by 11am”", () => {
    const checkin = attribute("The contact page gives a check-in time of 3pm.");
    const scope = (time: string): Scope => ({ fields: [], statements: [says("", `Check-in is from ${time}. Check-out is by 11am. Reception is staffed around the clock.`)] });
    expect(judgeAttribute(checkin, scope("3pm")).state).toBe("met");
    expect(judgeAttribute(checkin, scope("4pm")).state).toBe("broken");
  });
  it("takes one phone-shaped figure in a sentence about the team as the team's number", () => {
    const phone = attribute("The claims page shows a telephone number for the claims team.");
    const scope = (text: string): Scope => ({ fields: [], statements: [says("Making a claim", text)] });
    expect(judgeAttribute(phone, scope("Call our claims team on 01 555 0199.")).state).toBe("met");
    expect(judgeAttribute(phone, scope("Call our claims team on Number coming soon.")).state).toBe("broken");
  });
  it("does not let another sentence's figure contradict one that states the very figure", () => {
    const claim = statement("The claims page says that claims can be reported 24 hours a day.");
    const scope: Scope = { fields: [], statements: [says("", "Our claims line is open 24 hours a day, 7 days a week."), says("", "Most claims are settled within 30 working days.")] };
    expect(judgeStatement(claim, scope).state).not.toBe("broken");
  });
  it("binds a price said inside “the page states that” to its row", () => {
    const claim = attribute("The fines page states that overdue adult books cost 20p per day.");
    const scope = (value: string): Scope => ({ fields: [field("Adult books", "Overdue charge", value), field("Children's books", "Overdue charge", "No charge")], statements: [] });
    expect(judgeAttribute(claim, scope("20p per day")).state).toBe("met");
    expect(judgeAttribute(claim, scope("25p per day")).state).toBe("broken");
  });
});

describe("which add control belongs to which card", () => {
  it("follows the cards, not whatever was named last in the accessibility tree", () => {
    const items = [card("Loaf", "$4", ["Add to basket", "Details"], 0), card("Rye", "$5", ["Add to basket", "Details"], 1), card("Baguette", "Sold out", ["Details"], 2)];
    const observation = {
      roles: [{ role: "combobox", name: "Sort" }, { role: "button", name: "Add to basket" }, { role: "link", name: "Details" }, { role: "button", name: "Add to basket" }],
      facts: facts(items),
    } as unknown as Observation;
    expect([...controlPositions(observation, "Add to basket")]).toEqual([["Loaf", 0], ["Rye", 1]]);
  });
});

describe("a fresh page forgets what the site stored", () => {
  it("asks the adapter to forget before every attempt and every reset", async () => {
    const calls: string[] = [];
    const runner = freshPageRunner({
      inner: { attempt: async () => ({ kind: "passed", observed: "" }) as never, reset: async () => {} },
      adapter: { open: async () => { calls.push("open"); }, reset: async () => { calls.push("reset"); }, forget: async () => { calls.push("forget"); } },
      origin: "https://example.test",
    });
    await runner.attempt({ viewport: "desktop" } as never, 0, Date.now() + 1000);
    await runner.reset();
    expect(calls).toEqual(["forget", "open", "forget", "reset"]);
  });
});
