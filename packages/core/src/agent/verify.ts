/**
 * The part no model is trusted with. Every quotation offered as evidence must
 * be text the run really read, and every figure or order a verdict rests on is
 * worked out again here in code.
 */

export type Verdict = "pass" | "fail" | "unsure";

export type EvidenceCheck =
  | { readonly type: "order"; readonly values: readonly string[]; readonly direction: "asc" | "desc" }
  | { readonly type: "compare"; readonly observed: string; readonly observedNumber: number; readonly op: "eq" | "le" | "ge" | "lt" | "gt"; readonly expectedNumber: number }
  /** Shown parts add up to a shown total (a basket, a quote, a fee breakdown). */
  | { readonly type: "sum"; readonly parts: readonly string[]; readonly total: string }
  /** Every listed item does (or none does) carry a given word or value: a filter, a facet, an eligibility rule. */
  | { readonly type: "every"; readonly items: readonly string[]; readonly contains: string; readonly mode: "all" | "none" }
  /** Items read across several pages are all different, and as many as the page says there are. */
  | { readonly type: "unique"; readonly items: readonly string[]; readonly statedTotal: number | null };

export interface Opinion {
  readonly verdict: Verdict;
  readonly reason: string;
  readonly quotes: readonly string[];
  readonly check: EvidenceCheck | null;
}

/** One form for comparing page words with quoted words. */
export function normalise(text: string): string {
  return text
    .replace(/\[e\d+\]\s*/gu, "")
    .replace(/[“”"'‘’`]/gu, "")
    .replace(/\s+/gu, " ")
    .trim()
    .toLowerCase();
}

export function quoteFound(quote: string, corpus: string): boolean {
  // A record joins neighbouring lines with " / " and may cut one short with an
  // ellipsis; every part must still be on a page.
  const parts = quote.split(/ \/ |…|\n/u).map((part) => normalise(part).replace(/^(?:(?:appeared|disappeared): )?(?:- |# |== |message: |row: |item: )?/u, "").replace(/ ==$/u, "").trim()).filter((part) => part !== "");
  return parts.length > 0 && parts.every((part) => part.length >= 2 && corpus.includes(part));
}

export function readOpinion(raw: unknown): Opinion | null {
  if (typeof raw !== "object" || raw === null) return null;
  const record = raw as Record<string, unknown>;
  const verdict = record["verdict"];
  if (verdict !== "pass" && verdict !== "fail" && verdict !== "unsure") return null;
  const quotes = Array.isArray(record["quotes"]) ? record["quotes"].filter((one): one is string => typeof one === "string").slice(0, 8) : [];
  let check: EvidenceCheck | null = null;
  const given = record["check"] as Record<string, unknown> | null | undefined;
  if (typeof given === "object" && given !== null) {
    if (given["type"] === "order" && Array.isArray(given["values"]) && (given["direction"] === "asc" || given["direction"] === "desc")) {
      check = { type: "order", values: given["values"].map((one) => String(one)).slice(0, 40), direction: given["direction"] };
    } else if (given["type"] === "sum" && Array.isArray(given["parts"]) && typeof given["total"] === "string") {
      check = { type: "sum", parts: given["parts"].map((one) => String(one)).slice(0, 40), total: given["total"] };
    } else if (given["type"] === "every" && Array.isArray(given["items"]) && typeof given["contains"] === "string" && (given["mode"] === "all" || given["mode"] === "none")) {
      check = { type: "every", items: given["items"].map((one) => String(one)).slice(0, 80), contains: given["contains"], mode: given["mode"] };
    } else if (given["type"] === "unique" && Array.isArray(given["items"])) {
      check = { type: "unique", items: given["items"].map((one) => String(one)).slice(0, 120), statedTotal: typeof given["stated_total"] === "number" ? given["stated_total"] : null };
    } else if (given["type"] === "compare" && typeof given["observed_number"] === "number" && typeof given["expected_number"] === "number") {
      const op = given["op"];
      if (op === "eq" || op === "le" || op === "ge" || op === "lt" || op === "gt") {
        check = { type: "compare", observed: String(given["observed"] ?? ""), observedNumber: given["observed_number"], op, expectedNumber: given["expected_number"] };
      }
    }
  }
  return { verdict, reason: typeof record["reason"] === "string" ? record["reason"].slice(0, 400) : "", quotes, check };
}

const numberIn = (text: string): number | null => {
  const found = /-?\d[\d,]*(?:\.\d+)?/u.exec(text);
  return found === null ? null : Number(found[0].replaceAll(",", ""));
};

/**
 * Why an opinion cannot be relied on, or null where its evidence holds. The
 * quotations that are really on the page are returned alongside.
 */
export function auditOpinion(opinion: Opinion, corpus: string): { readonly problem: string | null; readonly quotes: readonly string[] } {
  const quotes = opinion.quotes.filter((quote) => quoteFound(quote, corpus));
  if (opinion.verdict === "unsure") return { problem: null, quotes };
  if (quotes.length === 0) return { problem: "none of the quoted evidence is on the pages that were read", quotes };
  const check = opinion.check;
  if (check === null) return { problem: null, quotes };
  if (check.type === "sum") {
    if (check.parts.length < 2) return { problem: "a sum needs at least two parts", quotes };
    if (![...check.parts, check.total].every((value) => quoteFound(value, corpus))) return { problem: "a figure said to be in the sum was never on the page", quotes };
    const parts = check.parts.map(moneyOrNumber);
    const total = moneyOrNumber(check.total);
    if (total === null || parts.some((one) => one === null)) return { problem: "a figure in the sum could not be read as a number", quotes };
    const added = (parts as number[]).reduce((sum, one) => sum + one, 0);
    const holds = Math.abs(added - total) < 0.005 * Math.max(1, parts.length);
    if (opinion.verdict === "pass" && !holds) return { problem: `the parts add up to ${String(Math.round(added * 100) / 100)}, not ${String(total)}`, quotes };
    if (opinion.verdict === "fail" && holds) return { problem: "the parts do add up to the total shown", quotes };
    return { problem: null, quotes };
  }
  if (check.type === "every") {
    if (check.items.length < 1 || check.contains.trim() === "") return { problem: "nothing was listed to check", quotes };
    if (!check.items.every((value) => quoteFound(value, corpus))) return { problem: "an item said to be in the list was never on the page", quotes };
    const word = normalise(check.contains);
    const carrying = check.items.filter((value) => normalise(value).includes(word)).length;
    const holds = check.mode === "all" ? carrying === check.items.length : carrying === 0;
    if (opinion.verdict === "pass" && !holds) return { problem: `${String(check.mode === "all" ? check.items.length - carrying : carrying)} listed item(s) break the rule`, quotes };
    if (opinion.verdict === "fail" && holds) return { problem: "every listed item does follow the rule", quotes };
    return { problem: null, quotes };
  }
  if (check.type === "unique") {
    if (check.items.length < 2) return { problem: "too few items to compare", quotes };
    if (!check.items.every((value) => quoteFound(value, corpus))) return { problem: "an item said to be listed was never on the page", quotes };
    const keys = check.items.map(normalise);
    const repeated = keys.length !== new Set(keys).size;
    const short = check.statedTotal !== null && keys.length !== check.statedTotal;
    // A repeat is a defect and a pass is impossible with one. A count that
    // differs from the stated total says only that pages are missing from the
    // record, which a failure cannot rest on.
    if (opinion.verdict === "pass" && (repeated || short)) return { problem: repeated ? "an item appears more than once across the pages" : "the items read are not as many as the page says there are", quotes };
    if (opinion.verdict === "fail" && !repeated) return { problem: "no item is repeated across the pages read", quotes };
    return { problem: null, quotes };
  }
  if (check.type === "order") {
    if (check.values.length < 2) return { problem: null, quotes };
    if (!check.values.every((value) => quoteFound(value, corpus))) return { problem: "a value said to be in the list was never on the page", quotes };
    const numbers = check.values.map(numberIn);
    const keys: (number | string)[] = numbers.every((one) => one !== null) ? (numbers as number[]) : check.values.map((value) => normalise(value));
    const sorted = keys.every((key, index) => {
      if (index === 0) return true;
      const before = keys[index - 1]!;
      const step = typeof key === "number" && typeof before === "number" ? key - before : String(key).localeCompare(String(before));
      return check.direction === "asc" ? step >= 0 : step <= 0;
    });
    if (opinion.verdict === "pass" && !sorted) return { problem: "the listed values are not in the required order", quotes };
    if (opinion.verdict === "fail" && sorted) return { problem: "the listed values are in fact in the required order", quotes };
    return { problem: null, quotes };
  }
  if (check.observed !== "" && !quoteFound(check.observed, corpus)) {
    // A count is worked out rather than printed: it must then be the number of
    // separate lines quoted in support of it.
    const counted = Number.isInteger(check.observedNumber) && (quotes.length === check.observedNumber || quotes.length - 1 === check.observedNumber);
    if (!counted) return { problem: "the figure said to have been read is not on the page", quotes };
  }
  const printed = (check.observed.match(/-?\d[\d,]*(?:\.\d+)?/gu) ?? []).map((one) => Number(one.replaceAll(",", "")));
  if (printed.length > 0 && !printed.includes(check.observedNumber)) return { problem: "the figure used is not the figure printed", quotes };
  const a = check.observedNumber;
  const b = check.expectedNumber;
  const holds = check.op === "eq" ? Math.abs(a - b) < 0.005 : check.op === "le" ? a <= b : check.op === "ge" ? a >= b : check.op === "lt" ? a < b : a > b;
  if (opinion.verdict === "pass" && !holds) return { problem: "the arithmetic does not support a pass", quotes };
  if (opinion.verdict === "fail" && holds) return { problem: "the arithmetic does not support a failure", quotes };
  return { problem: null, quotes };
}

const moneyOrNumber = (text: string): number | null => {
  const found = /-?\d[\d,]*(?:\.\d+)?/u.exec(text);
  const value = found === null ? null : Number(found[0].replaceAll(",", ""));
  return value === null || Number.isNaN(value) ? null : /^\s*[-−–]/u.test(text) || /\bminus\b|\bsave\b|\bdiscount\b|\boff\b/iu.test(text) ? -Math.abs(value) : value;
};

const MONEY = /[£$€]\s?(\d[\d,]*(?:\.\d+)?)/gu;
const amount = (text: string): number => Number(text.replaceAll(",", ""));

/**
 * A percentage with a ceiling is only tested by an amount large enough for the
 * ceiling to matter. Returns that amount, or null where no such rule is stated.
 */
export function ceilingReach(requirement: string): number | null {
  const percent = /(\d+(?:\.\d+)?)\s*(?:%|per ?cent)/iu.exec(requirement);
  const cap = /(?:maximum|max\.|capped at|cap of|up to)[^£$€\d]{0,30}[£$€]\s?(\d[\d,]*(?:\.\d+)?)/iu.exec(requirement);
  if (percent === null || cap === null || Number(percent[1]) <= 0) return null;
  return (amount(cap[1]!) * 100) / Number(percent[1]);
}

/** Whether any sum of money on the pages read is large enough to test the ceiling. */
export function ceilingTested(requirement: string, corpus: string): boolean {
  const reach = ceilingReach(requirement);
  return reach === null || [...corpus.matchAll(MONEY)].some((found) => amount(found[1]!) >= reach);
}

/**
 * A rule that changes at a stated amount ("free delivery over £50", "at least
 * £20 to qualify") is only shown to hold by an amount on the right side of that
 * line. Returns the amount, or null where the rule states none.
 */
export function thresholdReach(requirement: string): number | null {
  const found = /\b(?:over|above|more than|exceeds?|at least|minimum(?: of| spend(?: of)?)?|from|spend(?:ing)?|orders? of)\s+(?:of\s+)?[£$€]\s?(\d[\d,]*(?:\.\d+)?)/iu.exec(requirement);
  return found === null ? null : amount(found[1]!);
}

/** Whether the pages read ever showed an amount that reaches the threshold. */
export function thresholdTested(requirement: string, corpus: string): boolean {
  const reach = thresholdReach(requirement);
  return reach === null || [...corpus.matchAll(MONEY)].some((found) => amount(found[1]!) >= reach);
}

/** A rule whose evidence is a list becoming shorter or changing order. */
export function needsChangedList(requirement: string): boolean {
  return /\b(?:search(?:ing|es)?|filter(?:ing|s)?|sort(?:ing|s|ed)?)\b/iu.test(requirement);
}
