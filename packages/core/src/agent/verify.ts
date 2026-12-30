/**
 * The part no model is trusted with. Every quotation offered as evidence must
 * be text the run really read, and every figure or order a verdict rests on is
 * worked out again here in code.
 */

export type Verdict = "pass" | "fail" | "unsure";

export type EvidenceCheck =
  | { readonly type: "order"; readonly values: readonly string[]; readonly direction: "asc" | "desc" }
  | { readonly type: "compare"; readonly observed: string; readonly observedNumber: number; readonly op: "eq" | "le" | "ge" | "lt" | "gt"; readonly expectedNumber: number };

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

/** A rule whose evidence is a list becoming shorter or changing order. */
export function needsChangedList(requirement: string): boolean {
  return /\b(?:search(?:ing|es)?|filter(?:ing|s)?|sort(?:ing|s|ed)?)\b/iu.test(requirement);
}
