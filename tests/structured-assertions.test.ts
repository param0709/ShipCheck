/**
 * Task 7E.1 — reading a requirement into a structured assertion, and judging a
 * claim against what a page actually shows. These are the two halves the verdict
 * now rests on, so each is tested on its own: the wording in, the claim out, and
 * then the claim against a page's facts.
 *
 * Nothing here names a fixture, a benchmark or a golden answer. The wordings are
 * ordinary requirement English, chosen to cover the shapes a document uses.
 */
import { describe, expect, it } from "vitest";
import {
  canCheck,
  clausesOf,
  describeClaim,
  echoesLabel,
  isPlaceholder,
  judgeAttribute,
  judgeCount,
  judgeEvery,
  judgeStatement,
  readAssertion,
  refusedEntries,
  runsOn,
  searchWords,
  sameName,
  compareQuantity,
  quantitiesIn,
  hasMore,
  type Claim,
  type PageFacts,
  type PageItem,
  type Scope,
} from "@shipcheck/core";

const read = (text: string, expected = ""): ReturnType<typeof readAssertion> => readAssertion(text, expected);
const claimsOf = (text: string, expected = ""): readonly Claim[] => read(text, expected).claims;
const first = (text: string, expected = ""): Claim | undefined => claimsOf(text, expected)[0];

const field = (entity: string, label: string, value: string): Scope["fields"][number] => ({ entity, label, value });
const says = (entity: string, text: string): Scope["statements"][number] => ({ entity, text });
const scope = (fields: Scope["fields"], statements: Scope["statements"] = []): Scope => ({ fields, statements });

const item = (over: Partial<PageItem> & Pick<PageItem, "title">): PageItem => ({
  group: 0, under: "", text: over.title, controls: [], fields: [], ...over,
});
const facts = (items: readonly PageItem[], fields: PageFacts["fields"] = [], statements: PageFacts["statements"] = []): PageFacts =>
  ({ fields, statements, items, inputs: [], menu: [], titles: [] });

describe("a requirement is read whole, or it is not read at all", () => {
  it("A1 keeps the page, the entity, the attribute and the figure of a priced rule", () => {
    const assertion = read("On the fees page, a dental clean costs £185.");
    expect(assertion.place?.name).toBe("fees");
    const claim = assertion.claims[0];
    expect(claim?.kind).toBe("attribute");
    if (claim?.kind !== "attribute") return;
    expect(claim.entity).toBe("dental clean");
    expect(claim.attribute).toBe("price");
    expect(claim.expected?.value).toBe(18_500);
    expect(claim.expected?.currencies).toContain("GBP");
    expect(assertion.unresolved).toHaveLength(0);
  });

  it("A2 keeps the currency, the unit and the period apart", () => {
    const money = first("The standard pass costs €240.");
    const measure = first("The booking page states a crossing time of 46 minutes.");
    const period = first("Friend membership costs $45 per year.");
    expect(money?.kind === "attribute" && money.expected?.currencies).toEqual(["EUR"]);
    expect(measure?.kind === "attribute" && measure.expected?.type).toBe("measure");
    expect(period?.kind === "attribute" && period.period).toBe("year");
  });

  it("A3 reads a comparison as a bound, not as an exact figure", () => {
    const claim = first("The luggage page gives the cabin allowance as at least 23 kg.");
    expect(claim?.kind === "attribute" && claim.expected?.bound).toBe("at_least");
    expect(first("The hold allowance is no more than 32 kg.")).toMatchObject({ kind: "attribute" });
    expect(compareQuantity(
      { type: "measure", value: 23_000, bound: "at_least", currencies: [], unit: "g", period: "", written: "23 kg", at: 0 },
      { type: "measure", value: 32_000, bound: "equals", currencies: [], unit: "g", period: "", written: "32 kg", at: 0 },
    ).state).toBe("met");
  });

  it("A4 reads the action, the control and the value a rule says to use", () => {
    expect(read("Choosing “Audiobooks” leaves only the audiobooks.").action).toMatchObject({ kind: "filter", value: "Audiobooks" });
    expect(read("Searching the catalogue for “bridges” lists the matching entries.").action).toMatchObject({ kind: "search", value: "bridges" });
    expect(read("Sorting by price, low to high lists the cheapest first.").action.kind).toBe("sort");
    expect(read("Opening a role shows its salary.").action).toMatchObject({ kind: "open", generic: true });
  });

  it("A5 reads several conditions as several claims", () => {
    const claims = claimsOf("Opening a home shows its bedrooms and its energy rating.");
    expect(claims).toHaveLength(2);
    expect(claims.every((claim) => claim.kind === "attribute")).toBe(true);
  });

  it("A6 leaves a requirement nobody could read unresolved, and uncheckable", () => {
    const vague = read("The usual arrangement for “bridges” is honoured in the usual way.");
    expect(vague.claims).toHaveLength(0);
    expect(vague.unresolved.length).toBeGreaterThan(0);
    expect(canCheck(vague)).toBe(false);
    const opinion = read("The galleries should feel calm and welcoming.");
    expect(opinion.claims).toHaveLength(0);
  });

  it("A7 refuses a condition the engine cannot bring about", () => {
    expect(claimsOf("The total before payment is shown.")).toHaveLength(0);
    expect(claimsOf("A reply email arrives within one hour of the message being sent.")).toHaveLength(0);
  });

  it("A8 joins a sentence a page's width broke in two", () => {
    expect(runsOn("The email field rejects an address with no dot after the", "at sign, and shows a message.")).toBe(true);
    expect(runsOn("The fee is 10%.", "The guide explains why.")).toBe(false);
    // A page's width can leave a figure alone on the next line.
    expect(runsOn("Lunches are free for every child in Reception, Year 1 and Year", "2.")).toBe(true);
    expect(runsOn("The lunches page lists the price of a hot lunch", "2. Opening a class shows its teacher.")).toBe(false);
    const joined = read("The email field rejects an address with no dot after the", "at sign, and shows a visible message saying so.");
    expect(joined.claims[0]?.kind).toBe("refusal");
    expect(joined.unresolved).toHaveLength(0);
  });

  it("A9 does not add a second check for a title that only introduces the outcome", () => {
    const assertion = read("Search and filtering", "Choosing a city shows only the roles in that city.");
    expect(assertion.claims).toHaveLength(1);
    expect(assertion.claims[0]?.kind).toBe("membership");
    expect(assertion.unresolved).toHaveLength(0);
  });

  it("A10 says what it is going to check, in the document's own terms", () => {
    const claim = first("The visit page lists adult admission at $12.");
    expect(claim).toBeDefined();
    if (claim === undefined) return;
    expect(describeClaim(claim)).toContain("$12");
  });
});

describe("a value counts only where it belongs to the right thing", () => {
  const price: Claim = { kind: "attribute", entity: "Team", attribute: "price", expected: quantitiesIn("$39 per month")[0] ?? null, literal: null, form: "money", demanded: true, unit: "", period: "month", every: null, absent: false };

  it("B1 takes the value under the entity's own label", () => {
    expect(judgeAttribute(price, scope([field("Team", "Price", "$39 per month"), field("Pro", "Price", "$99 per month")])).state).toBe("met");
  });

  it("B2 refuses a value that belongs to another entity", () => {
    expect(judgeAttribute(price, scope([field("Pro", "Price", "$39 per month"), field("Team", "Price", "$99 per month")])).state).toBe("broken");
  });

  it("B3 reads a table by its row and its column together", () => {
    const fare: Claim = { kind: "attribute", entity: "cargo bike", attribute: "daily charge", expected: quantitiesIn("£32.00")[0] ?? null, literal: null, form: "money", demanded: true, unit: "", period: "", every: null, absent: false };
    const table = scope([
      field("Hybrid", "Bike", "Hybrid"), field("Hybrid", "Per hour", "£4.50"), field("Hybrid", "Per day", "£18.00"),
      field("Cargo", "Bike", "Cargo"), field("Cargo", "Per hour", "£8.00"), field("Cargo", "Per day", "£32.00"),
    ]);
    expect(judgeAttribute(fare, table).state).toBe("met");
    expect(judgeAttribute({ ...fare, entity: "hybrid bike" }, table).state).toBe("broken");
  });

  it("B4 does not take a figure of the right kind that nothing ties to the rule", () => {
    const finding = judgeAttribute(price, scope([field("Team", "Seats", "12")], [says("", "Our plans start somewhere near $39 per month")]));
    expect(finding.state).not.toBe("met");
  });

  it("B5 calls an empty field and a placeholder what they are", () => {
    expect(judgeAttribute(price, scope([field("Team", "Price", "")])).state).toBe("broken");
    expect(judgeAttribute(price, scope([field("Team", "Price", "TBC")])).state).toBe("broken");
    expect(isPlaceholder("to follow")).toBe(true);
    expect(isPlaceholder("£39")).toBe(false);
    expect(echoesLabel("Speaker", "Speaker name")).toBe(true);
    expect(echoesLabel("Speaker", "Ada Brandt")).toBe(false);
  });

  it("B6 answers a currency, a unit and a period that do not match", () => {
    const table = (value: string): Scope => scope([field("Team", "Price", value)]);
    expect(judgeAttribute(price, table("€39 per month")).saw).toContain("currency");
    expect(judgeAttribute(price, table("$39 per year")).state).toBe("broken");
    expect(judgeAttribute(price, table("$390 per month")).state).toBe("broken");
  });

  it("B7 knows a thing's name from the kind of thing it is", () => {
    expect(sameName("Team plan", "Team")).toBe(true);
    expect(sameName("Team plan", "Pro")).toBe(false);
  });
});

describe("a statement is judged on what the page says", () => {
  const claim: Claim = { kind: "statement", entity: null, text: "bicycles travel free on every sailing", literal: false };

  it("C1 accepts the page's own words for it", () => {
    expect(judgeStatement(claim, scope([], [says("", "Bicycles travel free on every sailing.")])).state).toBe("met");
  });

  it("C2 catches the opposite of it", () => {
    expect(judgeStatement(claim, scope([], [says("", "Bicycles are not carried on any sailing.")])).state).toBe("broken");
    const free: Claim = { kind: "statement", entity: null, text: "parking is free for ticket holders", literal: false };
    expect(judgeStatement(free, scope([], [says("", "Parking is available nearby for a charge.")])).state).toBe("broken");
  });

  it("C3 catches a figure the page states differently", () => {
    const years: Claim = { kind: "statement", entity: null, text: "lunches are free for every child in Reception, Year 1 and Year 2", literal: false };
    expect(judgeStatement(years, scope([], [says("", "Lunches are free for every child in Reception and Year 1.")])).state).toBe("broken");
    expect(judgeStatement(years, scope([], [says("", "Lunches are free for every child in Reception, Year 1 and Year 2.")])).state).toBe("met");
  });

  it("C4 does not take a topic word for the statement itself", () => {
    expect(judgeStatement(claim, scope([], [says("", "Bicycles may be hired at the terminal.")])).state).not.toBe("met");
  });

  it("C5 says nothing where a sentence only supposes it", () => {
    const refund: Claim = { kind: "statement", entity: null, text: "a refund reaches the account in five days", literal: false };
    expect(judgeStatement(refund, scope([], [says("", "If a refund reaches the account in five days, nothing more is needed.")])).state).toBe("open");
  });
});

describe("a list is judged on its entries", () => {
  const stock: Claim = { kind: "attribute", entity: null, attribute: "stock", expected: null, literal: null, form: "number", demanded: true, unit: "", period: "", every: "bike", absent: false };
  const listed = (lines: readonly string[]): PageFacts => facts(lines.map((text, index) => item({ title: text.split(" ")[0] ?? "", text, group: 0, under: "Our bikes", controls: [{ role: "link", name: "Details", nth: index }] })));

  it("D1 passes only where every entry shows it", () => {
    expect(judgeEvery(stock, listed(["Roadster In stock: 3", "Tourer In stock: 1", "Cargo In stock: 2"])).state).toBe("met");
  });

  it("D2 fails where one entry shows nothing of it", () => {
    const finding = judgeEvery(stock, listed(["Roadster In stock: 3", "Tourer", "Cargo In stock: 2"]));
    expect(finding.state).toBe("broken");
    expect(finding.saw).toContain("Tourer");
  });

  it("D3 counts what the document says is listed", () => {
    const four: Claim = { kind: "count", of: "homes", bound: "equals", count: 4 };
    expect(judgeCount(four, listed(["A 1", "B 2", "C 3", "D 4"]), "").state).toBe("met");
    expect(judgeCount(four, listed(["A 1", "B 2", "C 3"]), "").state).toBe("broken");
  });

  it("D4 will not count a list the page says goes on", () => {
    const four: Claim = { kind: "count", of: "homes", bound: "equals", count: 4 };
    expect(judgeCount(four, listed(["A 1", "B 2", "C 3"]), "Showing 1-3 of 9").state).toBe("open");
  });

  it("D5 picks words to search for that tell the entries apart", () => {
    const words = searchWords([
      item({ title: "Lamb shoulder", text: "Lamb shoulder Meat" }),
      item({ title: "Barley risotto", text: "Barley risotto Vegetarian" }),
    ], true, "", []);
    expect(words).toContain("lamb");
    expect(words).not.toContain("meat");
  });
});

describe("a field is tried with what the rule itself says it must refuse", () => {
  const field_ = { name: "Email address", type: "email" } as const;
  const now = Date.UTC(2027, 0, 1);

  it("E1 works out an entry from the rule's own words", () => {
    expect(refusedEntries("an address with no dot after the at sign", false, field_, now)[0]?.value).toBe("shopper@example");
    expect(refusedEntries("an address with no at sign", false, field_, now)[0]?.value).toBe("shopper.example.com");
    expect(refusedEntries("anything shorter than 6 characters", false, { name: "Booking reference", type: "text" }, now)[0]?.value).toHaveLength(5);
  });

  it("E2 gives nothing to try where the rule does not say what is wrong", () => {
    expect(refusedEntries("an address we do not like", false, field_, now)).toHaveLength(0);
  });

  it("E3 reads a rule about a control's state, and what unlocks it", () => {
    const claim = first("The Send request button cannot be used until the practice terms are accepted.");
    expect(claim?.kind).toBe("state");
    if (claim?.kind !== "state") return;
    expect(claim.disabled).toBe(true);
    expect(claim.until).toContain("terms");
  });
});

describe("7E.1A: every condition of a compound requirement is kept", () => {
  it("F1 splits conditions that share a subject, and restates the subject", () => {
    expect(clausesOf("The Team plan costs $29 per month and includes unlimited storage")).toEqual([
      "The Team plan costs $29 per month", "The Team plan includes unlimited storage",
    ]);
    expect(clausesOf("Opening a role shows its salary, lists its closing date and gives a contact")).toEqual([
      "Opening a role shows its salary", "Opening a role lists its closing date", "Opening a role gives a contact",
    ]);
  });

  it("F2 leaves a list of nouns, and a noun that looks like a verb, as one condition", () => {
    expect(clausesOf("Opening a home shows its bedrooms and its energy rating")).toHaveLength(1);
    expect(clausesOf("The programme shows the dates and names of the speakers")).toHaveLength(1);
    expect(clausesOf("The page says “Shows and talks” and nothing else")).toHaveLength(1);
  });

  it("F3 reads a price and a feature as two claims about the same plan", () => {
    const assertion = read("The Team plan costs $29 per month and includes unlimited storage.");
    expect(assertion.claims).toHaveLength(2);
    expect(assertion.claims.every((claim) => claim.kind === "attribute" && claim.entity === "Team plan")).toBe(true);
    expect(assertion.unresolved).toHaveLength(0);
    expect(canCheck(assertion)).toBe(true);
  });

  it("F4 keeps a condition it cannot check as unresolved, so the rule cannot pass", () => {
    const joined = read("The Team plan costs $29 per month and allows up to 5 users.");
    expect(joined.claims).toHaveLength(1);
    expect(joined.unresolved).toEqual(["The Team plan allows up to 5 users"]);
    const trailing = read("The Team plan costs $29 per month for up to 5 users.");
    expect(trailing.unresolved).toEqual(["for up to 5 users"]);
    expect(read("The adult ticket is £12 for weekend visits.").unresolved).toEqual(["for weekend visits"]);
  });

  it("F5 still reads whose figure it is where the subject is the attribute", () => {
    const claim = first("The price is £12 for adults.");
    expect(claim?.kind === "attribute" && claim.entity).toBe("adults");
    expect(read("The price is £12 for adults.").unresolved).toHaveLength(0);
    expect(read("Parking costs £4 per hour on the visit page.").unresolved).toHaveLength(0);
  });

  it("F6 leaves a refusal and its message as one condition", () => {
    const assertion = read("The email field rejects an address with no at sign, and shows a message.");
    expect(assertion.claims).toHaveLength(1);
    expect(assertion.claims[0]?.kind).toBe("refusal");
    expect(assertion.unresolved).toHaveLength(0);
  });

  it("F7 judges each condition on its own: one met and one not is no pass", () => {
    const [price, storage] = read("The Team plan costs $29 per month and includes unlimited storage.").claims;
    if (price === undefined || storage === undefined) throw new Error("two claims expected");
    const tile = (lines: readonly string[]): Scope => scope([], lines.map((text) => says("Team plan", text)));
    expect(judgeAttribute(price, tile(["$29 per month", "Unlimited storage"])).state).toBe("met");
    expect(judgeAttribute(storage, tile(["$29 per month", "Unlimited storage"])).state).toBe("met");
    expect(judgeAttribute(price, tile(["$29 per month", "5 GB storage"])).state).toBe("met");
    expect(judgeAttribute(storage, tile(["$29 per month", "5 GB storage"])).state).not.toBe("met");
  });
});

describe("7E.1A: a rule about each entry is about every entry", () => {
  it("G1 keeps each, every and all on the entries to open", () => {
    expect(read("Each team member's profile shows their registration number.").place).toMatchObject({ name: "team member", entry: true, each: true });
    expect(read("All staff profiles show a registration number.").place).toMatchObject({ entry: true, each: true });
    expect(read("Every course page shows its fee.").place).toMatchObject({ name: "course", entry: true, each: true });
    expect(read("Opening each role shows its salary.").action).toMatchObject({ kind: "open", generic: true, each: true });
  });

  it("G2 leaves one entry, opened by example, as one entry", () => {
    expect(read("Opening a role shows its salary.").action.each).toBeUndefined();
    expect(read("A role's page shows its salary.").place?.each).toBeUndefined();
  });

  it("G3 does not call a list complete where the page says it goes on", () => {
    const stock: Claim = { kind: "attribute", entity: null, attribute: "stock", expected: null, literal: null, form: "number", demanded: true, unit: "", period: "", every: "bike", absent: false };
    const listed = facts(["Roadster In stock: 3", "Tourer In stock: 1"].map((text, index) => item({ title: text.split(" ")[0] ?? "", text, under: "Our bikes", controls: [{ role: "link", name: "Details", nth: index }] })));
    expect(judgeEvery(stock, listed, "").state).toBe("met");
    expect(judgeEvery(stock, listed, "Showing 1–2 of 6 bikes").state).toBe("open");
    expect(hasMore(listed, "Showing 1–2 of 6 bikes")).toBe(true);
  });
});
