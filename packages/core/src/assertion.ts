import { currencyMarks, parseMoney, type CurrencyCode } from "./money.js";

/**
 * What a requirement asserts, kept whole from the document to the verdict.
 *
 * A requirement used to be reduced to one capability and a topic word, and a
 * page that mentioned the word passed. Here the sentence is read into where it
 * applies, what has to be done first, and typed claims about what must then be
 * true: which entity, which attribute, which value in which unit, currency and
 * period, under which comparison, for one entry or for every one.
 *
 * Two rules hold throughout. Everything comes from the document, so an
 * expectation can never be taken from the page it judges. And whatever cannot
 * be read is listed in `unresolved`, which stops the requirement from passing:
 * it is never quietly dropped and never guessed at.
 */

/* ----------------------------------------------------------------------- */
/* Typed values                                                             */
/* ----------------------------------------------------------------------- */

export type Limit = "equals" | "at_least" | "at_most" | "more_than" | "less_than";

export interface Quantity {
  readonly type: "money" | "percent" | "measure" | "number" | "date" | "time" | "scale";
  /** Money in its currency's smallest unit; a measure in its base unit; a date as yyyymmdd. */
  readonly value: number;
  readonly bound: Limit;
  /** Every currency the mark could mean. More than one is an ambiguous mark. */
  readonly currencies: readonly CurrencyCode[];
  /** The base unit a measure is compared in, or the noun a number counts. */
  readonly unit: string;
  /** What a rate is quoted per: "month", "night", "person". */
  readonly period: string;
  readonly written: string;
  readonly at: number;
}

const NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty"];

/** Units that convert into one another, as a base unit and a factor. */
const UNITS: Readonly<Record<string, readonly [string, number]>> = {
  second: ["second", 1], sec: ["second", 1], minute: ["second", 60], min: ["second", 60], hour: ["second", 3600], hr: ["second", 3600],
  // A day is not turned into hours: "24 hours" and "1 day" promise different things to a reader.
  day: ["day", 1], "working day": ["working day", 1], "business day": ["working day", 1], week: ["day", 7], month: ["month", 1], year: ["month", 12],
  mm: ["mm", 1], cm: ["mm", 10], m: ["mm", 1000], metre: ["mm", 1000], meter: ["mm", 1000], km: ["mm", 1_000_000], kilometre: ["mm", 1_000_000], kilometer: ["mm", 1_000_000],
  mile: ["mile", 1], foot: ["inch", 12], feet: ["inch", 12], ft: ["inch", 12], inch: ["inch", 1], inches: ["inch", 1],
  g: ["g", 1], gram: ["g", 1], kg: ["g", 1000], kilogram: ["g", 1000], lb: ["lb", 1], pound: ["lb", 1], oz: ["oz", 1], ounce: ["oz", 1],
  ml: ["ml", 1], cl: ["ml", 10], l: ["ml", 1000], litre: ["ml", 1000], liter: ["ml", 1000],
  kb: ["kb", 1], mb: ["kb", 1000], gb: ["kb", 1_000_000], tb: ["kb", 1_000_000_000],
  sqm: ["sqm", 1], "m²": ["sqm", 1], "square metre": ["sqm", 1], "square meter": ["sqm", 1], "square foot": ["sqft", 1], "square feet": ["sqft", 1], sqft: ["sqft", 1],
  kcal: ["kcal", 1], calorie: ["kcal", 1], kwh: ["kwh", 1], w: ["w", 1], watt: ["w", 1], kw: ["w", 1000],
};
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const PER = /^\s*(?:\/\s*|\b(?:per|an?|each|every)\s+|\bp\.?\s?(?=[amw]\b))([\p{L}]+)/u;
const PERIOD_NAMES: Readonly<Record<string, string>> = {
  yr: "year", annum: "year", a: "year", annually: "year", yearly: "year", annual: "year", mo: "month", m: "month", monthly: "month",
  wk: "week", w: "week", weekly: "week", daily: "day", nightly: "night", hr: "hour", hourly: "hour",
};

/** The base unit a written unit is compared in, or null for a word that measures nothing. */
export function baseUnit(word: string): string | null {
  return Object.hasOwn(UNITS, word) ? (UNITS[word]?.[0] ?? null) : null;
}

/** One spelling for a word that counts or measures: singular, lower case. */
export function singular(word: string): string {
  const lower = word.toLowerCase();
  if (lower.length > 4 && lower.endsWith("ies")) return `${lower.slice(0, -3)}y`;
  if (lower.length > 4 && /(?:sses|shes|ches|xes|zes)$/u.test(lower)) return lower.slice(0, -2);
  if (lower.length > 3 && lower.endsWith("s") && !lower.endsWith("ss")) return lower.slice(0, -1);
  return lower;
}

function periodAfter(rest: string): string {
  const per = PER.exec(rest)?.[1] ?? /^[\s,(]*(annually|yearly|monthly|weekly|daily|nightly|hourly)\b/iu.exec(rest)?.[1];
  if (per === undefined) return "";
  const word = singular(per);
  return PERIOD_NAMES[per.toLowerCase()] ?? PERIOD_NAMES[word] ?? word;
}

/** The period a phrase names on its own: "yearly amount", "annual price". */
export function periodNamed(text: string): string {
  const adverb = /\b(annually|yearly|annual|monthly|weekly|daily|nightly|hourly)\b/iu.exec(text)?.[1];
  if (adverb !== undefined) return PERIOD_NAMES[adverb.toLowerCase()] ?? "";
  const per = /\b(?:per|an?|each)\s+(hour|day|night|week|month|quarter|year|person|seat|user|item)\b/iu.exec(text)?.[1];
  return per === undefined ? "" : per.toLowerCase();
}

function boundBefore(text: string, at: number, after: string): Limit {
  const before = text.slice(Math.max(0, at - 28), at).toLowerCase();
  if (/\b(?:at least|minimum(?: of)?|no (?:less|fewer) than|not less than)\s*$/u.test(before)) return "at_least";
  if (/\b(?:up to|at most|maximum(?: of)?|no more than|not more than|within|capped at)\s*$/u.test(before)) return "at_most";
  if (/\b(?:more than|over|above|greater than|longer than|older than)\s*$/u.test(before)) return "more_than";
  if (/\b(?:less than|fewer than|under|below|younger than|shorter than)\s*$/u.test(before)) return "less_than";
  if (/^\s*(?:or (?:more|over|above|older)|and (?:over|above|older)|\+|minimum)/iu.test(after)) return "at_least";
  if (/^\s*(?:or (?:less|fewer|under|below|younger)|maximum|max\b)/iu.test(after)) return "at_most";
  return "equals";
}

const marks = currencyMarks().map(({ mark }) => mark.trim().replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")).filter((mark) => mark !== "").join("|");
const wordy = (pattern: string): string => pattern;
const MONEY = new RegExp(wordy(`(?<![\\p{L}\\d])-?(?:${marks})\\s?\\d[\\d.,]*|(?<![\\p{L}\\d.,])\\d[\\d.,]*\\s?(?:${marks})(?![\\p{L}\\d])`), "giu");

/**
 * Every quantity a text states, each typed as what it is. Money is read first
 * so its digits are never read again as a plain number.
 */
export function quantitiesIn(text: string): readonly Quantity[] {
  const found: Quantity[] = [];
  let rest = text;
  const take = (at: number, written: string, part: Partial<Quantity> & Pick<Quantity, "type" | "value">): void => {
    const after = text.slice(at + written.length);
    found.push({ bound: boundBefore(text, at, after), currencies: [], unit: "", period: "", written: written.trim(), at, ...part });
    rest = rest.slice(0, at) + "\u0000".repeat(written.length) + rest.slice(at + written.length);
  };
  for (const match of text.matchAll(MONEY)) {
    const written = match[0].replace(/[.,]+$/u, "");
    const parsed = parseMoney(written);
    if (parsed === null) continue;
    take(match.index, written, {
      type: "money", value: parsed.money.amount,
      currencies: parsed.ambiguous.length > 1 ? parsed.ambiguous : [parsed.money.currency],
      period: periodAfter(text.slice(match.index + written.length)),
    });
  }
  // Pence written as pence: "20p", "24.5p per kWh". The amount is already in
  // the minor unit, and a pence mark means sterling and nothing else.
  for (const match of [...rest.matchAll(/(?<![\p{L}\d.,£])(\d{1,3}(?:\.\d{1,2})?)\s?p(?![\p{L}\d])/gu)]) {
    take(match.index, match[0], { type: "money", value: Number(match[1]), currencies: ["GBP"], period: periodAfter(text.slice(match.index + match[0].length)) });
  }
  const month = MONTHS.map((name) => `${name.slice(0, 3)}(?:${name.slice(3)})?`).join("|");
  const dates: readonly [RegExp, (match: RegExpMatchArray) => readonly [string, string, string]][] = [
    [/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/gu, (m) => [m[1] ?? "", m[2] ?? "", m[3] ?? ""]],
    [new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(${month})\\b\\.?,?(?:\\s+(\\d{4}))?`, "giu"), (m) => [m[3] ?? "", m[2] ?? "", m[1] ?? ""]],
    [new RegExp(`\\b(${month})\\b\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(\\d{4}))?`, "giu"), (m) => [m[3] ?? "", m[1] ?? "", m[2] ?? ""]],
    // Day first or month first cannot be told from "03/04/2027", so only the year is trusted there.
    [/\b(\d{1,2})[/.](\d{1,2})[/.](\d{4})\b/gu, (m) => [m[3] ?? "", m[2] ?? "", m[1] ?? ""]],
    [new RegExp(`\\b()(${month})\\s+(\\d{4})\\b`, "giu"), (m) => [m[3] ?? "", m[2] ?? "", "0"]],
  ];
  for (const [pattern, partsOf] of dates) {
    for (const match of [...rest.matchAll(pattern)]) {
      const [year, monthPart, day] = partsOf(match);
      const named = MONTHS.findIndex((name) => name.startsWith(monthPart.toLowerCase().slice(0, 3)));
      const monthNumber = /^\d/u.test(monthPart) ? Number(monthPart) : named + 1;
      take(match.index, match[0], { type: "date", value: Number(year || 0) * 10_000 + monthNumber * 100 + Number(day || 0) });
    }
  }
  for (const match of [...rest.matchAll(/\b(\d{1,2})(?:[:.](\d{2}))?\s?([ap])\.?m\b\.?|\b([01]?\d|2[0-3]):([0-5]\d)\b/giu)]) {
    const hour = match[3] === undefined ? Number(match[4]) : (Number(match[1]) % 12) + (match[3].toLowerCase() === "p" ? 12 : 0);
    take(match.index, match[0], { type: "time", value: hour * 60 + Number(match[2] ?? match[5] ?? 0) });
  }
  for (const match of [...rest.matchAll(/\b(\d+(?:\.\d+)?)?\s*(?:out of|\/)\s*(\d+)\b/giu)]) {
    take(match.index, match[0], { type: "scale", value: match[1] === undefined ? Number.NaN : Number(match[1]), unit: match[2] ?? "" });
  }
  for (const match of [...rest.matchAll(/(?<![\w.,])(-?\d[\d,]*(?:\.\d+)?)\s*(%|per ?cent\b)/giu)]) {
    take(match.index, match[0], { type: "percent", value: Number((match[1] ?? "").replace(/,/gu, "")) });
  }
  const spelled = NUMBER_WORDS.slice(1).join("|");
  for (const match of [...rest.matchAll(new RegExp(`(?<![\\w.,\\u0000])(-?\\d[\\d,]*(?:\\.\\d+)?|\\b(?:${spelled})\\b)(?:[\\s-]*((?:working|business|calendar|square|cubic) \\p{L}+|m²|\\p{L}+))?`, "giu"))]) {
    const raw = (match[1] ?? "").toLowerCase();
    const amount = NUMBER_WORDS.includes(raw) ? NUMBER_WORDS.indexOf(raw) : Number(raw.replace(/,/gu, ""));
    if (!Number.isFinite(amount)) continue;
    const words = (match[2] ?? "").toLowerCase().split(" ");
    const noun = words.length > 1 ? `${words[0] ?? ""} ${singular(words[1] ?? "")}` : singular(words[0] ?? "");
    const plain = noun.replace(/^calendar /u, "");
    // "One of the plans" counts nothing.
    if (NUMBER_WORDS.includes(raw) && (plain === "of" || plain === "")) continue;
    const unit = Object.hasOwn(UNITS, plain) ? UNITS[plain] : undefined;
    const written = match[0].trimEnd();
    take(match.index, written, unit === undefined
      ? { type: "number", value: amount, unit: /^(?:to|or|and|of|in|on|at|is|are|per|for|the|a|an|with|from)$/u.test(plain) ? "" : plain }
      : { type: "measure", value: amount * unit[1], unit: unit[0], period: periodAfter(text.slice(match.index + written.length)) });
  }
  return found.sort((left, right) => left.at - right.at);
}

/* ----------------------------------------------------------------------- */
/* Claims                                                                   */
/* ----------------------------------------------------------------------- */

/** The shape a value must have to be that kind of value at all. */
export type ValueForm = "any" | "money" | "date" | "phone" | "email" | "number" | "measure" | "percent" | "time" | "hours" | "scale" | "code";

export type Claim =
  /** An attribute of an entity carries a value: this one, or a real one. */
  | {
      readonly kind: "attribute";
      readonly entity: string | null;
      readonly attribute: string;
      readonly expected: Quantity | null;
      /** An exact wording the attribute must have, where the document quotes one. */
      readonly literal: string | null;
      readonly form: ValueForm;
      /** Whether the sentence itself demanded that form, rather than its noun implying it. */
      readonly demanded: boolean;
      readonly unit: string;
      readonly period: string;
      readonly every: string | null;
      readonly absent: boolean;
    }
  /** The page makes this statement. */
  | { readonly kind: "statement"; readonly entity: string | null; readonly text: string; readonly literal: boolean }
  /** The page lists this many things; null means as many as it says it does. */
  | { readonly kind: "count"; readonly of: string; readonly bound: Limit; readonly count: number | null }
  /** Something named is on the page: a control, a panel, a list. */
  | { readonly kind: "present"; readonly what: string; readonly shape: "control" | "list" | "content"; readonly absent: boolean }
  /** The action leads to a page of this name. */
  | { readonly kind: "arrival"; readonly at: string }
  /** The list then holds only, or all, of what was asked for. */
  | { readonly kind: "membership"; readonly only: boolean; readonly none: boolean; readonly noun: string }
  | { readonly kind: "order"; readonly key: string; readonly direction: "asc" | "desc"; readonly sort: "date" | "number" | "text" }
  | { readonly kind: "state"; readonly control: string; readonly disabled: boolean; readonly until: string | null }
  /** A field turns this entry away and says so. */
  | { readonly kind: "refusal"; readonly field: string; readonly given: string; readonly inverse: boolean };

export type ActionKind = "none" | "open" | "press" | "choose" | "search" | "filter" | "sort" | "submit" | "leave" | "enter";

export interface AssertedAction {
  readonly kind: ActionKind;
  /** What is acted on, in the document's words. */
  readonly target: string;
  /** The value chosen, typed or searched for, where the document names one. */
  readonly value: string | null;
  /** True for "a vacancy" or "any vacancy": one of a kind, not one by name. */
  readonly generic: boolean;
  /** True for "each vacancy" or "every vacancy": every one of the kind, not one. */
  readonly each?: boolean;
}

export interface Place {
  readonly name: string;
  /** "On a vacancy": an entry has to be opened to get there. */
  readonly entry: boolean;
  /** "Each vacancy's page": every entry of the kind has to be opened, not one. */
  readonly each?: boolean;
}

export interface Assertion {
  /** The requirement exactly as written. */
  readonly original: string;
  readonly place: Place | null;
  readonly action: AssertedAction;
  readonly claims: readonly Claim[];
  /** Sentences, or parts of one, that could not be read into a claim. */
  readonly unresolved: readonly string[];
  /** Headings that only introduce an outcome the document then states in full. */
  readonly introduced: readonly string[];
}

const NOTHING: AssertedAction = { kind: "none", target: "", value: null, generic: false };
const ARTICLE = /^(?:an?|the|any|each|every|all|its|their|his|her|our|your|one|some|this|that|these|those)\s+/iu;
const PLACE_HEAD = /\s+(?:web ?page|page|screen|section|tab|area|view)$/iu;
const LIST_HEAD = /^(?:list(?:ing)?s?|results?|table|catalogue|catalog|directory|page|site|website|screen)$/iu;

/** A statement as written, without the marks around it. */
const stated = (phrase: string): string => phrase.trim().replace(/^[\s“"‘,;:]+|[\s”"’,;:.!]+$/gu, "");

/** A phrase without its article, its quotes or its punctuation. */
export function bare(phrase: string): string {
  let text = phrase.trim().replace(/^[\s“”"'‘’,;:]+|[\s“”"‘,;:.!?]+$/gu, "");
  for (let previous = ""; previous !== text; ) {
    previous = text;
    text = text.replace(ARTICLE, "").trim();
  }
  return text.replace(/^[“"']|[”"']$/gu, "");
}

function placeOf(phrase: string): Place | null {
  const entry = /^(?:an?|any|each|every)\s/iu.test(phrase.trim()) && !PLACE_HEAD.test(phrase.trim());
  const detail = /^(?:an?|any|each|every)\s+(.+?)(?:[’']s)?\s+(?:detail |details |profile )?page$/iu.exec(phrase.trim())?.[1];
  const name = bare(detail ?? phrase).replace(PLACE_HEAD, "").replace(/[’']s$/u, "").trim();
  if (name === "" || /^(?:page|site|website|screen|app)$/iu.test(name)) return null;
  return { name, entry: entry || detail !== undefined };
}

const isGeneric = (phrase: string): boolean => /^(?:an?|any|one|each|every)\s/iu.test(phrase.trim());
/** "Each", "every" and "all": the rule is about every one of a kind. */
const isUniversal = (phrase: string): boolean => /^(?:each|every|all)\s/iu.test(phrase.trim());

/* Verbs ------------------------------------------------------------------- */

const MODAL = "(?:(?:must|should|shall|will|can|may|does|do)\\s+(?:always\\s+|also\\s+|clearly\\s+)?)?";
const SHOW = "(?:shows?|displays?|lists?|reveals?|presents?|gives?|contains?|includes?|carries|carry|has|have|prints?|returns?|brings? up|leaves?|keeps?|narrows? (?:the )?(?:list|results|page)?\\s*(?:down )?to|makes?)";
const OUTCOME = new RegExp(
  `(?<!\\b(?:the|an?|this|that|its|each|every|any))\\s(${MODAL}(?:not\\s+|never\\s+)?(?:${SHOW}|says?|states?|tells?|reads?|opens?|leads?|goes|go|takes?|arrives?|puts?|places?|orders?|sorts?|arranges?|appears?|stays?|remains?|becomes?|enables?|disables?|hides?|removes?|changes?|is|are))(?=\\s|$)(?!\\s+(?:should|must|shall|will|can|may|is|are|shows?|says?|has|opens?|appears?)\\b)`,
  "iu",
);
const STARTS_WITH_DETERMINER = /^(?:the|an?|any|each|every|all|its|this|these|those|[“"])/iu;

const VERBS: readonly [ActionKind, RegExp][] = [
  ["search", /^(?:search(?:ing|es)?|look(?:ing|s)? (?:for|up))\b/iu],
  ["sort", /^(?:sort(?:ing|s)?|order(?:ing|s)?|arrang(?:e|es|ing)|rank(?:ing|s)?)\b/iu],
  ["filter", /^(?:filter(?:ing|s)?|narrow(?:ing|s)?|refin(?:e|es|ing))\b/iu],
  ["leave", /^(?:leav(?:e|es|ing))\b(?=.*\b(?:empty|blank|unfilled)\b)/iu],
  ["submit", /^(?:submit(?:ting|s)?|send(?:ing|s)?)\b/iu],
  ["enter", /^(?:enter(?:ing|s)?|typ(?:e|es|ing)|fill(?:ing|s)?(?: in)?)\b/iu],
  ["choose", /^(?:choos(?:e|es|ing)|select(?:ing|s)?|pick(?:ing|s)?|switch(?:ing|es)?(?: over)? to|tick(?:ing|s)?|check(?:ing|s)?|turn(?:ing|s)? on|set(?:ting|s)?|chang(?:e|es|ing))\b/iu],
  ["open", /^(?:open(?:ing|s)?|view(?:ing|s)?|visit(?:ing|s)?|expand(?:ing|s)?|go(?:ing|es)? to|browse|browsing|reach(?:ing|es)?)\b/iu],
  ["press", /^(?:click(?:ing|s)?(?: on)?|press(?:ing|es)?|tap(?:ping|s)?(?: on)?|follow(?:ing|s)?|us(?:e|es|ing))\b/iu],
];

/** What a phrase such as "opening a recipe" says is done. */
function actionIn(phrase: string): AssertedAction | null {
  // "a visitor opens a recipe": whoever does it is stepped over.
  const text = phrase.trim().replace(/^(?:(?:an?|the|any)\s+)?(?:\p{L}+\s+)?(?:visitors?|users?|customers?|shoppers?|readers?|members?|guests?|people|person|someone|somebody|you|they|patients?|students?|applicants?|buyers?|learners?)\s+(?:can |may |should |must )?/iu, "");
  for (const [kind, pattern] of VERBS) {
    const verb = pattern.exec(text);
    if (verb === null) continue;
    const object = text.slice(verb[0].length).trim();
    if (object === "" && kind !== "search") return null;
    const named = (part: string): string => /[“"]([^”"]+)[”"]/u.exec(part)?.[1] ?? bare(part);
    const make = (target: string, value: string | null): AssertedAction => ({ kind, target: named(target), value: value === null ? null : named(value), generic: isGeneric(target), ...(isUniversal(target) ? { each: true } : {}) });
    if (kind === "search") {
      const quoted = /[“"]([^”"]+)[”"]/u.exec(object)?.[1] ?? null;
      const split = /^(.*?)\s*\bfor\s+(.+)$/iu.exec(object);
      return { ...make(split?.[1] ?? "", quoted), generic: isGeneric(split?.[2] ?? object) };
    }
    if (kind === "sort") {
      const by = /\bby\s+(.+)$/iu.exec(object);
      return make(by === null ? object : object.slice(0, by.index), by?.[1] ?? null);
    }
    if (kind === "leave") return make(object.replace(/\b(?:empty|blank|unfilled)\b.*$/iu, "").replace(/\s+(?:field|box|input)\s*$/iu, ""), null);
    if (kind === "enter") {
      const into = /^(.+?)\s+(?:in|into|as|for)\s+(.+)$/iu.exec(object);
      return into === null ? make(object, null) : make((into[2] ?? "").replace(/\s+(?:field|box|input)$/iu, ""), into[1] ?? "");
    }
    if (kind === "choose" || kind === "filter") {
      const role = /^(.+?)\s+(?:as|for|from|in|under|on)\s+(.+)$/iu.exec(object);
      if (role !== null) return { ...make(role[2] ?? "", (role[1] ?? "").replace(/^by\s+/iu, "")), generic: isGeneric(role[1] ?? "") };
      return { ...make("", object.replace(/^(?:the (?:list|results) )?by\s+/iu, "")), generic: isGeneric(object) || kind === "filter" };
    }
    // "a role with “View role”", "a course from the filtered list": how, not what.
    const plain = /^(?:the\s+)?(?:\p{L}+\s+)?[“"]/iu.test(object) ? object : object.replace(/\s+(?:with|using|by|from|in|on)\s+.*$/iu, "");
    const target = plain.replace(/\s+(?:link|button|menu item|icon)$/iu, "").replace(kind === "open" ? PLACE_HEAD : /$^/u, "");
    return { ...make(target, null), kind: kind === "open" && /\s(?:link|button|menu item|icon)$/iu.test(plain) ? "press" : kind };
  }
  return null;
}

/* What must then be true --------------------------------------------------- */

const FORMS: readonly [ValueForm, RegExp][] = [
  ["phone", /\b(?:tele)?phone\b|\bmobile (?:number)?\b/iu],
  ["email", /\be-?mail(?: address)?$/iu],
  ["hours", /\b(?:opening|office|business|visiting) (?:hours|times)\b|\bhours\b/iu],
  ["date", /\bdates?$|\bdeadline$|\bday$/iu],
  ["time", /\btimes?$/iu],
  ["money", /\b(?:price|cost|fee|charge|salary|wage|pay|rent|deposit|fare|premium|subtotal|total|balance|amount(?: due)?)s?(?: due| range)?$/iu],
  ["code", /\b(?:reference|order|booking|tracking|confirmation|invoice|account|ticket|policy|case)\s+(?:number|code|id)$/iu],
  ["scale", /\b(?:rating|score)$/iu],
  ["number", /\bnumber of\b|\bcount$/iu],
];
export function formOf(attribute: string): ValueForm {
  return FORMS.find(([, pattern]) => pattern.test(attribute))?.[0] ?? "any";
}
const FORM_OF_QUANTITY: Readonly<Record<Quantity["type"], ValueForm>> = { money: "money", percent: "percent", measure: "measure", number: "number", date: "date", time: "time", scale: "scale" };

const CONTROL_NOUN = /\s+(?:field|button|link|box|checkbox|menu|form|dropdown|drop-down|input|control|banner|panel)$/iu;
const FIXED_PAIRS = /\b(?:terms and conditions|questions and answers|bed and breakfast|health and safety|frequently asked)\b/iu;

function attributeClaim(entity: string | null, attribute: string, over: Partial<Extract<Claim, { kind: "attribute" }>> = {}): Claim {
  return { kind: "attribute", entity, attribute: bare(attribute), expected: null, literal: null, form: formOf(bare(attribute)), demanded: false, unit: "", period: "", every: null, absent: false, ...over };
}

/** A noun phrase a page is said to show, as one claim. */
function shownClaim(phrase: string, entity: string | null, every: string | null, absent: boolean, listing: boolean): Claim | null {
  const text = phrase.trim().replace(/[.;]+$/u, "");
  if (text === "") return null;
  // "The total before payment", "the price while signed in": a condition that
  // would have to be brought about first, and that nothing here can.
  if (/\s(?:before|during|while|without|unless|until|rather than|instead of)\s/iu.test(text) && !/^(?:an?|the)?\s*[“"]/iu.test(text)) return null;
  // "An empty page is shown" speaks of the page and names nothing on it.
  if (/^(?:an?|the)\s+(?:\p{L}+\s+)?(?:web ?page|page|screen|site)$/iu.test(text)) return null;
  const message = /^(?:an?|the)?\s*(?:[\p{L} ]+\s)?(?:message|notice|warning|note|error|alert|confirmation)\b\s*(?:saying|stating|that says|which says|explaining|telling (?:\p{L}+\s){1,3})?\s*(?:that\s+)?(.*)$/iu.exec(text);
  if (message !== null && (message[1] ?? "") !== "") return { kind: "statement", entity: null, text: stated(message[1] ?? ""), literal: /^[“"]/u.test(message[1] ?? "") };
  if (/^(?:that|whether)\s+/iu.test(text)) {
    return { kind: "statement", entity, text: text.replace(/^(?:that|whether)\s+(?:(?:it|this|they)\s+(?:is|are|has|have)\s+)?/iu, ""), literal: false };
  }
  const total = /^(?:the\s+)?(?:correct|right|exact|actual)\s+(?:number|count|total)\s+of\s+(.+)$/iu.exec(text);
  if (total !== null) return { kind: "count", of: bare(total[1] ?? ""), bound: "equals", count: null };
  const quoted = /^(?:an?\s+|the\s+)?[“"]([^”"]+)[”"]/iu.exec(text);
  if (quoted !== null) {
    // What follows the name is part of the rule, so it is read or the rule is not.
    const rest = text.slice(quoted[0].length).trim();
    return rest === "" || QUOTED_KIND.test(rest) ? { kind: "present", what: quoted[1] ?? "", shape: "content", absent } : null;
  }
  // "How many minutes a dental clean takes", "how long the walk is", "how much it costs".
  const whose = /^how\s+(?:long|(?:many|much)(?:\s+\p{L}+)?)\s+((?:an?|the|each|every)\s+.+?)\s+(?:takes?|lasts?|needs?|is|are|has|have|costs?|weighs?)$/iu.exec(text);
  if (whose !== null && entity === null) entity = bare(whose[1] ?? "");
  if (/^how\s+much\b.*\bcosts?$/iu.test(text)) return attributeClaim(entity, "price", { form: "money", demanded: true, every, absent });
  // "How many are in stock", "how many of them are left": the word after it is
  // no noun, so what is counted is what the rest of the phrase is about.
  const counted = /^how\s+(?:many|much)\s+(?:(?:are|is|were|was|do|does|of them|of these|of those|they|it)\s+)+(?:in|on|at|left|remaining)?\s*(\p{L}[\p{L} ]*)$/iu.exec(text);
  const many = /^how\s+(?:many|much)\s+(\p{L}+)/iu.exec(counted === null ? text : `how many ${counted[1] ?? ""}`);
  if (many !== null) {
    const unit = singular(many[1] ?? "");
    if (counted !== null) return attributeClaim(entity, bare(counted[1] ?? ""), { form: "number", demanded: true, every, absent });
    return attributeClaim(entity, unit, { form: Object.hasOwn(UNITS, unit) ? "measure" : "number", demanded: true, unit: UNITS[unit]?.[0] ?? unit, every, absent });
  }
  const long = /^how\s+long\b/iu.test(text);
  if (long) return attributeClaim(entity, "duration", { form: "measure", demanded: true, every, absent });

  const quantities = quantitiesIn(text);
  const figure = quantities[0];
  if (figure !== undefined) {
    // What is written before the figure names what the figure is.
    let head = text.slice(0, figure.at).replace(/\b(?:up to|at least|at most|no more than|within|more than|less than|under|over|exactly|only)\s*$/iu, "");
    const tail = text.slice(figure.at + figure.written.length);
    const joined = /\s+(at|of|as|for|is|to)\s*(?:an?\s+)?$/iu.exec(head)?.[1]?.toLowerCase();
    head = head.replace(/\s+(?:at|of|as|for|is|to|=|:)\s*(?:an?\s+)?$/iu, "");
    if (figure.type === "scale") {
      return attributeClaim(entity, bare(head) === "" ? "rating" : head, { form: "scale", demanded: true, unit: figure.unit, expected: Number.isNaN(figure.value) ? null : figure, every, absent });
    }
    // "The passenger price for Oban to Craignure as £4.60".
    const owned = figure.type === "money" || figure.type === "measure" || figure.type === "percent" ? /^(.*\p{L})\s+(?:for|of)\s+(.+)$/iu.exec(head) : null;
    const about = owned?.[2] ?? /^\s*(?:per \p{L}+\s+)?(?:for|on|to)\s+(.+)$/iu.exec(tail)?.[1];
    if (owned !== null) head = owned[1] ?? head;
    const noun = bare(head);
    if (noun === "" && figure.type === "number" && figure.unit !== "") {
      const of = bare(text.slice(figure.at).replace(/^\S+\s*/u, ""));
      if (listing) return { kind: "count", of, bound: figure.bound, count: figure.value };
      return attributeClaim(entity, of, { form: "number", demanded: true, expected: figure, every, absent });
    }
    // "the Team plan at $29": the figure is the price of the thing before it.
    if (figure.type === "money" && (joined === "at" || joined === "for") && formOf(noun) !== "money") {
      return attributeClaim(noun, "price", { form: "money", demanded: true, expected: figure, period: figure.period, every, absent });
    }
    // "4 September 2027 as the day the autumn term begins": what follows "as"
    // names the figure, where nothing before it does.
    const asNamed = noun === "" ? /^\s*as\s+(?:an?|the)\s+(.+)$/iu.exec(tail)?.[1] : undefined;
    if (asNamed !== undefined) return attributeClaim(entity, bare(asNamed), { form: FORM_OF_QUANTITY[figure.type], demanded: true, expected: figure, period: figure.period, every, absent });
    const named = noun === "" ? { money: "price", percent: "rate", measure: "", number: "", date: "date", time: "time", scale: "rating" }[figure.type] : noun;
    if (named === "") return attributeClaim(entity, bare(tail) || figure.unit, { form: FORM_OF_QUANTITY[figure.type], demanded: true, expected: figure, every, absent });
    return attributeClaim(about === undefined ? entity : bare(about), named, { form: FORM_OF_QUANTITY[figure.type], demanded: true, expected: figure, period: figure.period, every, absent });
  }
  if (/^(?:the\s+)?(?:list|table|results?)\s+of\s+/iu.test(text) || /\s+list$/iu.test(text)) return { kind: "present", what: bare(text), shape: "list", absent };
  const measured = /^(.+?)\s+in\s+((?:square |cubic )?\p{L}+)$/iu.exec(text);
  const measuredIn = (measured?.[2] ?? "").toLowerCase().split(" ").map(singular).join(" ");
  if (measured !== null && Object.hasOwn(UNITS, measuredIn)) {
    return attributeClaim(entity, measured[1] ?? "", { form: "measure", demanded: true, unit: UNITS[measuredIn]?.[0] ?? "", every, absent });
  }
  if (CONTROL_NOUN.test(text)) return { kind: "present", what: bare(text), shape: "control", absent };

  // "the salary as a yearly amount", "the price per year".
  const as = /^(.+?)\s+as\s+(?:an?\s+)?(.+)$/iu.exec(text);
  const literal = /^(.+?)\s+(?:as|is|of)\s+[“"]([^”"]+)[”"]$/u.exec(text);
  if (literal !== null) return attributeClaim(entity, literal[1] ?? "", { literal: literal[2] ?? "", every, absent });
  // "The room it is in", "the fee you pay": the noun, without what is said of it.
  const base = (as?.[1] ?? text).replace(/(?<=\p{L})\s+(?:it|they|you|he|she|we)\s+(?:is|are|was|were|has|have|belongs?|takes?|needs?|pays?|gets?|costs?)\b.*$/iu, "");
  const period = periodNamed(as?.[2] ?? text);
  const plain = bare(base.replace(/\s+per\s+\p{L}+$/iu, "").replace(/^(?:the\s+)?(?:annual|yearly|monthly|weekly|daily|nightly|hourly)\s+/iu, ""));
  // "The time of the first sailing for Oban", "the price of a child ticket".
  const timed = /^((?:\p{L}+\s+)?(?:time|date|price|cost|fee|charge|fare|rent|rate|deadline|limit|allowance|total|balance|size|weight|duration|length|discount|quantity|count))\s+(?:of|for)\s+(.+?)(?:\s+for\s+(.+))?$/iu.exec(plain);
  if (timed !== null && entity === null && every === null && !/^(?:that|this|each|every|its|it|them|the chosen|the selected)\b/iu.test(timed[2] ?? "")) {
    const form = formOf(timed[1] ?? "");
    return timed[3] === undefined ? attributeClaim(bare(timed[2] ?? ""), timed[1] ?? "", { form, absent }) : attributeClaim(bare(timed[3]), timed[2] ?? "", { form, absent });
  }
  const about = /^(.+?)\s+(?:for|of|on|in)\s+(?:(?:that|this|each|every|its|the chosen|the selected)\s+[\p{L} ]+|it|them)$/iu.exec(plain)?.[1] ?? plain;
  // "the name of the person to contact": the noun and what it is the noun of.
  if (about === "" || about.split(/\s+/u).length > 9) return null;
  if (period !== "") return attributeClaim(entity, about, { form: "money", demanded: true, period, every, absent });
  return attributeClaim(entity, about, { every, absent });
}

/** The words that only say what sort of thing a quoted name is. */
const QUOTED_KIND = /^(?:label|message|badge|notice|text|heading|button|link|item|entry|product|tag|title|banner|tab|section|option)s?$/iu;

function shownClaims(phrase: string, entity: string | null, every: string | null, absent: boolean, listing: boolean): readonly Claim[] | null {
  const text = phrase.replace(/^both\s+/iu, "");
  // "Each course with its fee", "the “Oak desk” with a price": the thing, and
  // what has to be shown for that thing and no other.
  const beside = /^(.+?)\s+with\s+(?:(?:its|their)\s+|(?=(?:an?|the)\s))(.+)$/iu.exec(text);
  if (beside !== null && !absent && entity === null && every === null) {
    const [, thing = "", detail = ""] = beside;
    const all = /^(?:each|every|all(?:\s+the)?)\s+(.+)$/iu.exec(thing)?.[1];
    if (all !== undefined) return shownClaims(detail, null, singular(bare(all)), false, listing);
    const name = /^(?:the\s+)?[“"]([^”"]+)[”"]/iu.exec(thing)?.[1];
    if (name !== undefined) {
      const first = shownClaim(thing, null, null, false, listing);
      const rest = shownClaims(detail, name, null, false, listing);
      return first === null || rest === null ? null : [first, ...rest];
    }
  }
  // A sentence about the world is one statement; a list of nouns is several claims.
  const parts = FIXED_PAIRS.test(text) || /[“"]/u.test(text) || /\b(?:message|notice|that|whether|for|between)\b/iu.test(text)
    ? [text]
    : text.split(/\s*,\s*(?:and\s+)?|\s+and\s+/iu).filter((part) => part.trim() !== "");
  const claims = parts.map((part) => shownClaim(part, entity, every, absent, listing));
  return claims.some((claim) => claim === null) ? null : (claims as Claim[]);
}

function orderIn(text: string): Claim | null {
  const lower = text.toLowerCase();
  const key = bare(/\bby\s+(?:most |least )?([\p{L}][\p{L} -]*?)(?=\s+(?:from|with|puts?|lists?|places?|shows?|orders?|in|gives|then)\b|[,.]|$)/iu.exec(text)?.[1] ?? "");
  const kind = /\b(?:cheapest|dearest|most expensive)\b/u.test(lower) ? "price" : /\b(?:largest|biggest|smallest)\b/u.test(lower) ? "size" : /\b(?:longest|shortest|nearest)\b/u.test(lower) ? "length" : /\b(?:heaviest|lightest)\b/u.test(lower) ? "weight" : "";
  const by = key === "" || /\b(?:cheapest|dearest|largest|biggest|smallest|longest|shortest|nearest|heaviest|lightest|first)\b/iu.test(key) ? kind || key : key;
  const make = (sort: "date" | "number" | "text", direction: "asc" | "desc"): Claim => ({ kind: "order", key: by, direction, sort });
  if (/\b(?:newest|most recent|latest|recently \p{L}+)\b/u.test(lower)) return make("date", "desc");
  if (/\b(?:oldest|earliest|soonest)\b/u.test(lower)) return make("date", "asc");
  if (/\b(?:cheapest|lowest|smallest|shortest|least|fewest|low to high|nearest|lightest)\b/u.test(lower)) return make("number", "asc");
  if (/\b(?:dearest|highest|largest|longest|biggest|high to low|most expensive|best rated|top rated|heaviest)\b/u.test(lower)) return make("number", "desc");
  if (/\bz to a\b|\breverse alphabetical\b/u.test(lower)) return make("text", "desc");
  if (/\balphabetical|\ba to z\b/u.test(lower)) return make("text", "asc");
  return null;
}

/** A word that makes what follows a sentence about the world, not a noun phrase. */
const FINITE = /\b(?:is|are|was|were|will|would|can|could|may|might|must|should|shall|has|have|had|does|do|did|gets?|takes?|arrives?|rings?|reaches|comes?|goes|starts?|ends?|lasts?|applies|appears?|remains?|stays?|travels?|runs?|opens?|closes?)\b/iu;

const NOTHING_LEFT = /\b(?:no|nothing|none|zero)\b[^.]*\b(?:found|match(?:es|ed)?|results?|uses?|contains?|mentions?|holds?|has|available)\b|\bnothing\b/iu;

const DONE: Readonly<Record<string, string>> = { sent: "sending", submitted: "submitting", opened: "opening", chosen: "choosing", selected: "selecting", picked: "picking", clicked: "clicking", pressed: "pressing", ticked: "ticking", tapped: "tapping", followed: "following", viewed: "viewing", visited: "visiting" };

/**
 * Puts sentence shapes that mean the same into one of them. Nothing is added
 * and nothing is left out: only the grammar changes.
 */
function plainer(sentence: string): string {
  return sentence
    // "The control cannot be used until …": it is unavailable until then.
    .replace(/\b(?:cannot|can[’']t|can not|must not|may not) be (?:used|pressed|clicked|tapped|selected|sent|submitted) (?=(?:until|unless|before)\b)/iu, "is unavailable ")
    .replace(/\bcan only be (?:used|pressed|clicked|tapped|selected|sent|submitted) (?:once|after|when|if)\b/iu, "is unavailable until")
    // "Names its author", "confirms that …": it shows one, it says the other.
    .replace(/\b(?:names|identifies|specifies|indicates|quotes|advertises|mentions|notes|confirms|explains|announces)(?= (?:its|the|their|an?|who|which|what|how|when|where|why)\b)/iu, "shows")
    .replace(/\b(?:mentions|notes|confirms|explains|announces|indicates|specifies|promises)(?= that\b)/iu, "says")
    .replace(/\bprices (the .+?) (?=at\b)/iu, "shows $1 ")
    // "When a floor is chosen, …": choosing a floor.
    .replace(/^(when|once|after|if|whenever) (.{2,60}?) (?:is|are|has been|have been|was|were) (\p{L}+)(?=,)/iu, (whole, word: string, thing: string, done: string) => {
      const doing = DONE[done.toLowerCase()];
      return doing === undefined ? whole : `${word} ${doing} ${thing}`;
    });
}

/** Reads one sentence. Returns null where it asserts nothing a page can show. */
/** What one sentence says, and any part of it that no claim covers. */
type SentenceReading = Omit<Assertion, "original" | "unresolved" | "introduced"> & { readonly left?: readonly string[] };

/**
 * Reads one sentence. `shared` marks a clause whose subject was carried over
 * from an earlier clause of the same sentence, where the subject is the thing
 * the condition is about rather than a page to look for.
 */
function readSentence(sentence: string, shared = false): SentenceReading | null {
  let text = plainer(sentence.trim().replace(/\s+/gu, " ").replace(/[.!]+$/u, ""));
  let place: Place | null = null;
  let action: AssertedAction = NOTHING;

  // "On the fees page, …", "In the live demo, …", "Browse jobs, then …".
  const where = /^(?:on|in|at|from|within|inside)\s+((?:the|an?|any|every|each|its)\s+[^,]{2,60}),\s*(.+)$/iu.exec(text);
  if (where !== null) {
    place = placeOf(where[1] ?? "");
    text = where[2] ?? "";
  }
  // "Picking a floor on the exhibitions page …": where it is done.
  const there = place === null && !/[“"]/u.test(text) ? /\s(?:on|in|from|at)\s+(the\s+(?:[\p{L}’'-]+\s+){1,4}page)(?=\s|,|$)/iu.exec(text) : null;
  if (there !== null && there.index > 0) {
    place = placeOf(there[1] ?? "");
    text = `${text.slice(0, there.index)}${text.slice(there.index + there[0].length)}`.replace(/\s+,/gu, ",").trim();
  }
  // "If a search matches no course, the page says so."
  const fruitless = /^(?:if|when|where|whenever|once)\s+(?:an?|the|any|no)\s+(?:[\p{L}’'-]+\s+){0,3}(?:search|searches)\s+(?:term\s+|word\s+)?(?:matches|finds|returns|has|gives|brings back|turns up)\s+(?:no|nothing|zero|none)\b[^,]*,\s*(.+)$/iu.exec(text);
  if (fruitless !== null) {
    if (!NOTHING_LEFT.test(fruitless[1] ?? "")) return null;
    const on = /^(the\s+.+?\s+page)\s/iu.exec(fruitless[1] ?? "")?.[1];
    return { place: place ?? (on === undefined ? null : placeOf(on)), action: { kind: "search", target: "", value: null, generic: true }, claims: [{ kind: "membership", only: true, none: true, noun: "" }] };
  }
  const first = /^((?:browse|browsing|open|go to|visit)\s+[^,]{2,60}),\s*(?:and\s+)?then\s+(.+)$/iu.exec(text);
  if (first !== null) {
    const step = actionIn(first[1] ?? "");
    if (step !== null) place = { name: step.target, entry: step.generic };
    text = first[2] ?? "";
  }

  // The condition, however the sentence is built around it.
  const leading = /^(?:when|if|once|after|whenever|on|upon|by)\s+([^,]{3,120}),\s*(?:then\s+)?(.+)$/iu.exec(text);
  const trailing = /^(.+?)\s+(?:when|once|after|if)\s+(.{3,100})$/iu.exec(text);
  let outcome = text;
  let acted: AssertedAction | null = null;
  if (leading !== null) {
    acted = actionIn(leading[1] ?? "");
    outcome = leading[2] ?? "";
    if (acted === null) return null;
  } else {
    const gerund = /^(\p{L}+ing(?:\s+(?:on|to|up|in))?)\s/iu.test(text) ? actionIn(text) : null;
    if (gerund !== null) {
      // The object runs up to the verb that says what happens.
      const quotes = text.replace(/[“"][^”"]*[”"]/gu, (inner) => "\u0001".repeat(inner.length));
      const verb = OUTCOME.exec(quotes.slice(4));
      const until = verb === null ? -1 : verb.index + 4;
      // "a word that no course uses shows …": the verb belongs to the object.
      if (until < 0) return null;
      let cut = until;
      const inner = /\b(?:whose|that|which)\b/iu.exec(quotes.slice(0, until));
      if (inner !== null) {
        const later = OUTCOME.exec(quotes.slice(until + 2));
        if (later !== null) cut = until + 2 + later.index;
      }
      acted = actionIn(text.slice(0, cut));
      outcome = text.slice(cut).trim();
      if (acted === null) return null;
    } else if (trailing !== null && !/\buntil\b/iu.test(text)) {
      const tried = actionIn(trailing[2] ?? "");
      if (tried !== null) {
        acted = tried;
        outcome = trailing[1] ?? "";
      } else if (/\b(?:has|have|is|are)\s+(?:loaded|ready|arrived)\b/iu.test(trailing[2] ?? "")) {
        outcome = trailing[1] ?? "";
      }
    }
  }
  if (acted !== null) action = acted;

  // A field that turns something away.
  const refuses = /^(?:the\s+)?(.+?)\s+(?:field|box|input|entry)\s+(?:must\s+|should\s+)?(rejects?|refuses?|does not accept|do not accept|only accepts?|accepts?(?=\s+only\b))\s+(?:only\s+)?(.+?)(?:\s*,?\s+and\s+(?:shows?|displays?|gives?|says?)\b.*)?$/iu.exec(text);
  if (refuses !== null && acted === null) {
    return { place, action, claims: [{ kind: "refusal", field: bare(refuses[1] ?? ""), given: refuses[3] ?? "", inverse: /accept/iu.test(refuses[2] ?? "") && !/not/iu.test(refuses[2] ?? "") }] };
  }
  // "The enquiry form refuses an arrival date in the past and says why": the
  // form names where, and the entry it turns away names the field.
  const formRefuses = /^(?:the\s+)?(?:[\p{L}' -]+?\s+)?(?:form|calculator|checker|estimator|planner|quote tool|tool|finder)\s+(?:must\s+|should\s+)?(?:rejects?|refuses?|does not accept|will not (?:accept|send|submit|take)|won[’']t (?:accept|send|submit|take)|cannot be sent with|turns? away)\s+(.+?)(?:\s*,?\s+(?:and\s+(?:shows?|displays?|gives?|says?|explains?|tells?)\b.*|with\s+(?:a|an)\s+(?:message|error|warning|explanation)\b.*))?$/iu.exec(text);
  if (formRefuses !== null && acted === null && refuses === null) {
    const given = (formRefuses[1] ?? "").trim();
    const noun = given.replace(/^(?:an?|any|the)\s+/iu, "").replace(/^(?:empty|blank|missing)\s+/iu, "");
    // "an applicant aged under 18" is turned away by the age asked for.
    const field = /\baged?\b/iu.test(noun) ? "age" : noun.split(/\s+(?:in the|that|which|who|with|without|before|after|older|younger|under|over|below|above|of (?:fewer|more|less)|shorter|longer|from|earlier|later|of(?=\s+[\d£$€-]))\b/iu)[0] ?? noun;
    if (field.trim() !== "") return { place: null, action, claims: [{ kind: "refusal", field: bare(field), given, inverse: false }] };
  }
  const refused = /^(an?\s+(?:invalid|incorrect|malformed|empty|missing|blank)\s+(.+?)|(.+?)\s+with(?:out)?\s+.+?)\s+(?:is|are|must be|should be)\s+(?:refused|rejected|turned away|not accepted)\b/iu.exec(text);
  if (refused !== null) return { place, action, claims: [{ kind: "refusal", field: bare(refused[2] ?? refused[3] ?? ""), given: refused[1] ?? "", inverse: false }] };
  if (action.kind === "leave") return { place, action, claims: [{ kind: "refusal", field: action.target, given: "empty", inverse: false }] };
  if ((action.kind === "enter" || action.kind === "submit") && /\b(?:invalid|incorrect|malformed|without|missing|wrong|future|past|too (?:short|long))\b/iu.test(action.value ?? action.target) && /\b(?:error|message|warning|refused|rejected)\b/iu.test(outcome)) {
    const entry = action.value ?? action.target;
    return { place, action, claims: [{ kind: "refusal", field: bare((action.value === null ? entry : action.target).replace(/^.*\b(?:invalid|incorrect|malformed|missing|wrong)\s+/iu, "")), given: entry, inverse: false }] };
  }

  if (action.kind === "enter" && /\b(?:error|refused|rejected|not accepted|warning)\b/iu.test(outcome)) {
    return { place, action, claims: [{ kind: "refusal", field: action.target, given: action.value ?? "", inverse: false }] };
  }

  // A control's state.
  const state = /^(?:the\s+)?(.+?)\s+(?:(?:button|link|field|control|box|option)\s+)?(?:must\s+|should\s+)?(?:stays?|remains?|is|are|becomes?|be|stay|remain)\s+(disabled|greyed out|inactive|unavailable|enabled|clickable|active)\b(?:\s+(?:until|unless|before|while|as long as|when)\s+(.+))?$/iu.exec(outcome);
  if (state !== null && (action.kind === "none" || action.kind === "choose" || action.kind === "enter")) {
    const off = /^(?:disabled|greyed|inactive|unavailable)/iu.test(state[2] ?? "");
    return { place, action, claims: [{ kind: "state", control: bare((state[1] ?? "").replace(/\s+(?:button|link|field|control|box|option)$/iu, "")), disabled: off, until: state[3]?.replace(/^not\s+/iu, "") ?? (action.kind === "none" ? null : `${action.value ?? action.target} is ${action.kind === "enter" ? "entered" : /\btick|\bcheck/iu.test(text) ? "ticked" : "chosen"}`) }] };
  }

  // "Choosing the cheapest-first option lists the products by price, cheapest first."
  if (action.kind === "choose" && /\b(?:order|sort|arrang|first\b|by\s)/iu.test(outcome)) {
    const order = orderIn(outcome);
    if (order !== null) return { place, action: { ...action, kind: "sort" }, claims: [order] };
  }

  // "Showing the bikes dearest first puts the dearest bike at the top", with no
  // word for sorting at all: the outcome is still an order over the same list.
  if (action.kind !== "sort" && /\b(?:top|first|last|bottom|order|before|after)\b/iu.test(outcome)) {
    const asked = orderIn(text);
    const got = orderIn(outcome);
    if (asked !== null && got !== null && asked.kind === "order" && got.kind === "order" && asked.direction === got.direction && asked.sort === got.sort) {
      const by = asked.key === "" ? got.key : asked.key;
      return { place, action: { kind: "sort", target: action.target, value: action.value, generic: action.generic }, claims: [{ ...asked, key: by }] };
    }
  }

  // Lists: searching, filtering, sorting.
  if (action.kind === "sort") {
    const order = orderIn(text) ?? (action.value === null ? null : { kind: "order" as const, key: bare(action.value), direction: "asc" as const, sort: /\b(?:price|fee|cost|size|weight|rating|distance|duration)\b/iu.test(action.value) ? ("number" as const) : /\bdate\b/iu.test(action.value) ? ("date" as const) : ("text" as const) });
    return order === null ? null : { place, action, claims: [order] };
  }
  const scoped = /\bthey (?:all )?are\b|\b(?:only|just|nothing but|no others?|every|all)\b|\bremov(?:es|ing) the rest\b|\bmatch(?:es|ing)?\b|\bnothing\b|\babout\b/iu.test(outcome);
  const only = /\bthey (?:all )?are\b|\b(?:only|just|nothing but|no others?)\b|\bthe rest\b/iu.test(outcome);
  const noun = bare((/\b(?:only|just|every|all)\s+(?:the\s+)?(.+?)(?:\s+(?:whose|that|which|in|at|with|remain)\b.*)?$/iu.exec(outcome)?.[1] ?? "").trim());
  if (action.kind === "search" || action.kind === "filter" || (action.kind === "choose" && scoped && !CONTROL_NOUN.test(outcome))) {
    const none = NOTHING_LEFT.test(`${text}`);
    return { place, action: action.kind === "search" ? action : { ...action, kind: "filter" }, claims: [{ kind: "membership", only, none, noun }] };
  }

  // Everything else says that something is shown, said, opened or present.
  const passive = /^(.+?)\s+(?:must be|should be|is|are|gets?)\s+(?:shown|displayed|visible|listed|printed|stated|given|on the page|present)\b\s*(?:(?:on|in)\s+(the .+?|an? .+?)|for\s+(.+))?$/iu.exec(outcome);
  if (passive !== null) {
    const every = /^(?:every|each|all)\s+(.+)$/iu.exec(passive[3] ?? "")?.[1] ?? null;
    const on = passive[2];
    if (on !== undefined && place === null) place = placeOf(on);
    const owner = /^(?:an?|the)\s+(.+?)[’']s\s+(.+)$/iu.exec(passive[1] ?? "");
    // "A film's running time is shown after opening it": the film is what is opened.
    if (owner !== null && /^(?:it|one|them)$/iu.test(action.target)) action = { ...action, target: bare(owner[1] ?? ""), generic: true };
    const claims = shownClaims(owner?.[2] ?? passive[1] ?? "", passive[3] === undefined || every !== null ? null : bare(passive[3]), every, /\bnot\s*$/iu.test(passive[1] ?? ""), false);
    return claims === null ? null : { place, action, claims };
  }
  const appears = /^(.+?)\s+(?:must\s+|should\s+)?(?:appears?|loads?|comes up|pops up)\b(?:\s+(?:on|in)\s+(the .+?))?(?:\s+(with\s+(?:an?|the|its|their)\s+.+))?$/iu.exec(outcome.replace(/\s+(?:to (?:the )?(?:visitor|user)s?|on(?: the)? screen|there|as well|too)$/iu, ""));
  if (appears !== null && !/\b(?:before|after)\b/iu.test(outcome)) {
    if (appears[2] !== undefined && place === null) place = placeOf(appears[2]);
    const claims = shownClaims([appears[1] ?? "", appears[3] ?? ""].join(" ").trim(), null, null, false, false);
    return claims === null ? null : { place, action, claims };
  }

  // "The luggage allowance for the Economy fare is 23 kg", "Parking costs £4 per hour on the visit page".
  const fact = acted === null && !/^.*?\b(?:says?|states?|tells?|shows?|gives?|lists?|that)\b.*\b(?:is|are|costs?)\b/iu.test(text) ? /^(.+?)\s+(?:is|are|costs?)\s+(?:listed (?:as|at)\s+|priced at\s+)?(.+?)(?:\s+on\s+(the\s+.+?\s+page))?$/iu.exec(text) : null;
  if (fact !== null && !/\b(?:should|must|will|can|when|if|because|takes?|gets?)\b|[\d,]/iu.test(fact[1] ?? "")) {
    const amount = quantitiesIn(fact[2] ?? "")[0];
    // "Exactly six digits" says how an entry is written, not what a page shows.
    if (amount !== undefined && amount.at < 14 && !/^(?:digit|character|letter|word)$/u.test(amount.unit) && /^(?:(?:up to|at least|at most|exactly|only|no more than|from)\s+)?$/iu.test((fact[2] ?? "").slice(0, amount.at)) && (place !== null || fact[3] !== undefined || /^the\s/iu.test(fact[1] ?? "") || (amount.type === "money" && /\s+costs?\s/iu.test(text)))) {
      if (fact[3] !== undefined) place ??= placeOf(fact[3]);
      const split = /^(.+?)\s+(?:for|of)\s+(.+)$/iu.exec(fact[1] ?? "");
      const costs = /\s+costs?\s/iu.test(text);
      // "Taking a car and driver from Oban to Craignure costs £18.50": the thing
      // priced, and whose price it is. A doing word in front says nothing.
      const subject = bare((fact[1] ?? "").replace(/^(?:\p{L}+ing)\s+/iu, ""));
      const owner = costs ? /^(.+?)\s+(?:from|for|on)\s+(.+)$/iu.exec(subject) : null;
      if (owner !== null) return { place, action, claims: [attributeClaim(bare(owner[2] ?? ""), owner[1] ?? "", { form: FORM_OF_QUANTITY[amount.type], demanded: true, expected: amount, period: amount.period })] };
      // What follows the figure is part of the condition: a thing it is for is
      // whose figure it is, and anything else is left for no claim to cover.
      const after = (fact[2] ?? "").slice(amount.at + amount.written.length).replace(/^\s*(?:\/\s*|(?:per|an?|each|every)\s+)\p{L}+/iu, "").trim();
      // "The price is £12 for adults": the subject is an attribute, so what it is
      // for is whose it is. "Costs $29 for up to 5 users" is a further condition.
      const named = /^(?:for|on)\s+(.+)$/iu.exec(after)?.[1];
      const tailOwner = !costs && split === null && named !== undefined && formOf(bare(fact[1] ?? "")) !== "any" ? named : undefined;
      const about = costs ? subject : split === null ? (tailOwner === undefined ? null : bare(tailOwner)) : bare(split[2] ?? "");
      const left = tailOwner === undefined && /\p{L}{2}/u.test(after) ? [after] : [];
      return { place, action, claims: [attributeClaim(about, costs ? "price" : split?.[1] ?? fact[1] ?? "", { form: FORM_OF_QUANTITY[amount.type], demanded: true, expected: amount, period: amount.period })], ...(left.length > 0 ? { left } : {}) };
    }
  }

  // "A visitor can tell from the page that the group meets on Thursdays."
  const learnt = /^(?:.*?\b(?:visitors?|users?|customers?|readers?|people|person|you)\s+(?:can|must be able to|should be able to|is able to|are able to)\s+)(?:tell|see|read|learn|find out|know)\s+(?:(?:from|on)\s+(the .+?)\s+)?that\s+(.+)$/iu.exec(text);
  if (learnt !== null && acted === null) {
    if (learnt[1] !== undefined) place ??= placeOf(learnt[1]);
    return { place, action, claims: [{ kind: "statement", entity: null, text: stated(learnt[2] ?? ""), literal: false }] };
  }

  const imperative = acted === null ? /^(?:open|visit|go to|reach)\s+(.+)$/iu.exec(text) : null;
  if (imperative !== null) {
    const target = bare(imperative[1] ?? "").replace(PLACE_HEAD, "");
    return { place, action: { kind: "open", target, value: null, generic: isGeneric(imperative[1] ?? "") }, claims: [{ kind: "arrival", at: target }] };
  }

  const reach = /^(?:.*?\b(?:visitors?|users?|customers?|readers?|people|person|shoppers?)\s+(?:can|must be able to|should be able to|is able to|are able to)\s+(?:reach|open|get to|visit|go to)\s+(.+?)(?:\s+from\s+.+)?)$/iu.exec(text);
  if (reach !== null) {
    const target = bare(reach[1] ?? "").replace(PLACE_HEAD, "");
    return { place, action: { kind: "open", target, value: null, generic: isGeneric(reach[1] ?? "") }, claims: [{ kind: "arrival", at: target }] };
  }

  const quotes = outcome.replace(/[“"][^”"]*[”"]/gu, (inner) => "\u0001".repeat(inner.length));
  const verb = OUTCOME.exec(` ${quotes}`);
  if (verb === null) {
    // "The positions page opens."
    return null;
  }
  const subject = outcome.slice(0, Math.max(0, verb.index - 0)).trim();
  const said = (verb[1] ?? "").toLowerCase();
  const object = outcome.slice(verb.index + (verb[1] ?? "").length).trim();
  const absent = /\b(?:not|never)\b/u.test(said);
  const word = said.replace(new RegExp(`^${MODAL}(?:not\\s+|never\\s+)?`, "iu"), "");

  if (/^(?:opens?|leads?|goes|go|takes?|arrives?)$/u.test(word)) {
    const control = /^(?:the\s+)?(.+?)\s+(?:link|button|menu item|tab)$/iu.exec(subject)?.[1];
    if (object === "") {
      const target = bare(subject).replace(PLACE_HEAD, "");
      return { place, action: action.kind === "none" ? { kind: "open", target, value: null, generic: false } : action, claims: [{ kind: "arrival", at: target }] };
    }
    // "opens the page that explains the hiring process": what the page is about.
    const to = object.replace(/^(?:(?:(?:the|an?)\s+)?\p{L}+\s+)?(?:to|at|on)\s+/iu, "");
    const about = /\bpage\s+(?:that|which)\s+(?:\p{L}+s)\s+(.+)$/iu.exec(to)?.[1] ?? /\bpage\s+(?:about|on|for)\s+(.+)$/iu.exec(to)?.[1] ?? to;
    // "Opens the profile of that person": whichever entry the control belongs to.
    const itsOwn = /^(?:(?:the|its|their|that)\s+)?(?:\p{L}+\s+){0,2}(?:of|for)\s+(?:that|this|the (?:same|chosen|selected))\s/iu.test(object) || /^(?:that|its|their)\s+.*\b(?:profile|page|details?|record)$/iu.test(object);
    if (itsOwn && (action.kind === "choose" || action.kind === "press" || action.kind === "open")) {
      return { place, action: { kind: action.kind === "open" && action.generic ? "open" : "press", target: action.value ?? action.target, value: null, generic: action.kind === "open" && action.generic }, claims: [{ kind: "arrival", at: "" }] };
    }
    const at = bare(about).replace(PLACE_HEAD, "");
    if (at === "") return null;
    if (action.kind === "choose") action = { kind: "press", target: action.value ?? action.target, value: null, generic: action.generic };
    if (action.kind === "none" && control === undefined) return null;
    return { place, action: action.kind === "none" ? { kind: "press", target: bare(control ?? ""), value: null, generic: false } : action, claims: [{ kind: "arrival", at }] };
  }

  // Whose statement or attribute it is, from the subject of the sentence.
  let entity: string | null = null;
  let every: string | null = null;
  let listing = false;
  const messenger = /^(?:an?|the|some)\s+(?:[\p{L}-]+\s+){0,2}(?:message|notice|note|confirmation|banner|alert|warning)$/iu.test(subject);
  if (subject !== "" && !messenger && !/^(?:it|this|the page|page|the site|the website|the screen)$/iu.test(subject)) {
    const each = /^(?:every|each|all)\s+(?:of\s+)?(?:the\s+)?(.+?)(?:\s+(?:in|on)\s+(?:the|this|its)\s+(.+))?$/iu.exec(subject);
    const profile = /^(?:each|every|all)\s+(?:of\s+)?(?:the\s+)?(.+?)(?:[’']s?|s[’'])\s+(?:own\s+)?(?:pages?|profiles?|details?|entry|entries|records?)$/iu.exec(subject);
    // "Every course page shows its fee": the page of each course, one by one.
    const pages = profile === null && each !== null && each[2] === undefined ? /^(.+?)\s+(?:web ?page|page|profile|details? page)s?$/iu.exec(each[1] ?? "") : null;
    const belongs = /^(?:the|an?)\s+(?:listing|entry|card|row|page|profile|record|panel|details?)\s+(?:for|of)\s+(.+)$/iu.exec(subject);
    if (profile !== null && place === null && action.kind === "none") {
      // "Each team member's profile": every member's, not the first one found.
      place = { name: singular(bare(profile[1] ?? "")), entry: true, each: true };
      listing = true;
    } else if (pages !== null && place === null && action.kind === "none") {
      place = { name: singular(bare(pages[1] ?? "")), entry: true, each: true };
      listing = true;
    } else if (each !== null) {
      every = bare(each[1] ?? "");
      if (each[2] !== undefined && place === null && !LIST_HEAD.test(each[2])) place = placeOf(each[2]);
    } else if (belongs !== null) {
      if (/^(?:an?|any|each|every)\s/iu.test(belongs[1] ?? "") && place === null) place = { name: bare(belongs[1] ?? ""), entry: true };
      else entity = bare(belongs[1] ?? "");
    } else if (PLACE_HEAD.test(subject) || /[’']s (?:detail|details|profile)$/iu.test(subject)) {
      const detail = /^(.*?)[’']s (?:detail|details|profile)$/iu.exec(subject)?.[1];
      if (action.kind === "none" && place === null) place = detail === undefined ? placeOf(subject) : { name: bare(detail), entry: isGeneric(subject) };
      listing = true;
    } else if (action.kind === "none" && !STARTS_WITH_DETERMINER.test(subject)) {
      // "Recipes show their cooking time" is said of every recipe. A bare
      // subject that merely "has" something is an opinion, not a page.
      if (/^(?:has|have|makes?|keeps?|leaves?|returns?|gives?)$/u.test(word) || !/s$/u.test(subject)) return null;
      every = singular(bare(subject));
    } else if (action.kind === "none") {
      if (isGeneric(subject) && place === null) place = { name: bare(subject), entry: true, ...(isUniversal(subject) ? { each: true } : {}) };
      else if (place === null && shared) {
        // "… and includes unlimited storage": the subject of the sentence's
        // first condition, which is the thing this one is about too.
        entity = bare(subject);
      } else if (place === null) {
        // "The live demo shows …" may name a page or an entity. It is looked
        // for as a page first; where the site has none, as an entity here.
        place = { name: bare(subject), entry: false };
        listing = true;
      } else if (bare(subject).toLowerCase() !== place.name.toLowerCase()) entity = bare(subject);
    }
  } else {
    listing = true;
  }

  if (/^(?:says?|states?|tells?|reads?)$/u.test(word)) {
    const content = object.replace(/^(?:(?:visitors?|users?|people|the \p{L}+)\s+)?that\s+/iu, "");
    if (content === "") return null;
    // "States a crossing time of 46 minutes": a value, named and given.
    if (content === object && /^(?:an?|the)\s/iu.test(content) && OUTCOME.exec(` ${content}`) === null && !FINITE.test(content)) {
      const claims = shownClaims(content, entity, every, absent, listing);
      if (claims?.every((claim) => claim.kind === "attribute") === true) return { place, action, claims };
    }
    return { place, action, claims: [{ kind: "statement", entity, text: stated(content), literal: /^[“"]/u.test(content) }] };
  }
  if (/^(?:is|are|stays?|remains?|becomes?|puts?|places?|orders?|sorts?|arranges?|enables?|disables?|hides?|removes?|changes?|makes?)$/u.test(word)) return null;
  if (/^(?:that|this|its|the) (?:own )?page$/iu.test(object) && action.target !== "" && !action.generic) return { place, action, claims: [{ kind: "arrival", at: action.target }] };
  const claims = shownClaims(object, entity, every, absent, listing || /^lists?$/u.test(word));
  return claims === null ? null : { place, action, claims };
}

/** Verbs that can open a second condition about the same subject: "costs $29 and includes …". */
const PREDICATE = "(?:(?:must|should|shall|will|can|does|do)\\s+(?:also\\s+)?)?(?:also\\s+)?(?:costs?|is|are|includes?|shows?|displays?|lists?|has|have|gives?|says?|states?|offers?|provides?|contains?|comes? with|names?|carries|carry|allows?|supports?|charges?|lasts?|takes?|requires?|needs?|lets?|links?|stays?|remains?)";
/** "… and includes", ", offers", "… but has": a coordinated predicate. A noun such as "names of" is not one. */
const COORDINATED = new RegExp(`(?:\\s*,\\s*(?:and\\s+|but\\s+)?|\\s+(?:and|but)\\s+)(?=${PREDICATE}\\s+(?!(?:of|and|or|for)\\b)\\S)`, "giu");
const PREDICATE_AT = new RegExp(`(?<=\\s)${PREDICATE}(?=\\s)`, "giu");

/**
 * Splits a sentence that states several conditions about one subject into one
 * clause per condition, each with the subject restated: "The Team plan costs
 * $29 per month and includes unlimited storage" is two conditions, and a page
 * that meets one of them has not met the requirement.
 */
export function clausesOf(sentence: string): readonly string[] {
  const masked = sentence.replace(/[“"][^”"]*[”"]/gu, (quote) => "\u0001".repeat(quote.length));
  const cuts = [...masked.matchAll(COORDINATED)];
  const firstCut = cuts[0];
  if (firstCut === undefined) return [sentence];
  // The subject is everything before the last verb of the first clause.
  const verb = [...masked.slice(0, firstCut.index).matchAll(PREDICATE_AT)].at(-1);
  if (verb === undefined) return [sentence];
  const subject = sentence.slice(0, verb.index).trim();
  if (subject === "" || !/\p{L}{2}/u.test(subject)) return [sentence];
  const parts: string[] = [];
  let from = 0;
  for (const cut of cuts) {
    parts.push(sentence.slice(from, cut.index).trim());
    from = (cut.index ?? 0) + cut[0].length;
  }
  parts.push(sentence.slice(from).trim());
  const [head = "", ...rest] = parts;
  return [head, ...rest.filter((part) => part !== "").map((part) => `${subject} ${part}`)];
}

/** A document's sentences, leaving decimals and quotations whole. */
export function sentencesOf(text: string): readonly string[] {
  return text.replace(/\s+/gu, " ").split(/(?<=[.!?][”"]?)\s+(?=[\p{Lu}“"\d])/u).map((part) => part.trim()).filter((part) => part !== "");
}

const same = (left: Claim, right: Claim): boolean => {
  if (left.kind !== right.kind) return false;
  if (left.kind === "attribute" && right.kind === "attribute") {
    // The same attribute said twice is one claim, unless a figure tells them apart.
    return left.attribute.toLowerCase() === right.attribute.toLowerCase() && left.every === right.every &&
      (left.expected?.value ?? null) === (right.expected?.value ?? null) && (left.entity ?? right.entity) === (right.entity ?? left.entity);
  }
  if (left.kind === "membership" || left.kind === "order") return true;
  if (left.kind === "arrival" && right.kind === "arrival") return left.at.toLowerCase() === right.at.toLowerCase();
  if (left.kind === "present" && right.kind === "present") return left.what.toLowerCase() === right.what.toLowerCase();
  if (left.kind === "refusal" && right.kind === "refusal") return left.field.toLowerCase().includes(right.field.toLowerCase()) || right.field.toLowerCase().includes(left.field.toLowerCase());
  return JSON.stringify(left) === JSON.stringify(right);
};

/**
 * Whether one piece of text runs straight on into the next: a sentence that a
 * page's width, and not its author, broke in two.
 */
export function runsOn(first: string, next: string): boolean {
  const start = first.trim();
  const rest = next.trim();
  if (start === "" || rest === "" || /[.!?:;][”"’')]*$/u.test(start)) return false;
  if (/^[\p{Ll},)%]/u.test(rest)) return true;
  // A page's width can leave a figure alone on the next line ("… and Year" / "2.").
  // A number on its own continues the sentence; a number that starts another one
  // carries words after it, so it is left alone.
  if (/^\d[\d.,]*[.)]?$/u.test(rest) && /\p{L}$/u.test(start)) return true;
  return /(?:,|\b(?:the|an?|of|to|in|on|at|by|for|from|with|and|or|is|are|be|must|should|shall|will|that|than|per|its|their|as|not|only|within|below|above|under|over|between|up))$/iu.test(start);
}

/**
 * Reads a requirement, and the outcome the document gives for it, into one
 * assertion. Sentences that repeat each other add nothing; a sentence that
 * cannot be read is reported, so no verdict can pretend it was checked.
 */
/** The states a thing on a page is said to be in, each as the page would print it. */
const STATES = "free|closed|open|sold out|out of stock|in stock|available|unavailable|fully booked|booked up|cancell?ed|included";

/**
 * A sentence that puts one named thing in a state, "The Storytime event is
 * free", or gives the hour it opens or closes, "Central opens at 9:00 on
 * Saturdays". The thing is what the page must be read for; the rest is what
 * it must say there.
 */
export function stateOf(sentence: string): { readonly entity: string; readonly text: string } | null {
  const text = sentence.trim().replace(/[.!]+$/u, "");
  // A charge with a threshold is a basket's arithmetic, which a cart checks.
  if (quantitiesIn(text).some((one) => one.type === "money")) return null;
  const state = new RegExp(`^(?:the\\s+)?([\\p{Lu}\\d][\\p{L}\\d'’&-]*(?:\\s+[\\p{L}\\d'’&-]+){0,4}?)\\s+(?:is|are)\\s+(?:(?:shown|listed|marked|displayed|labelled|labeled)\\s+as\\s+)?(${STATES})(\\s+(?:on|at|for|during|in|every)\\s+[^,;]+)?$`, "iu").exec(text);
  if (state !== null) return { entity: state[1] ?? "", text: `${state[2] ?? ""}${state[3] ?? ""}`.trim() };
  const hour = /^(?:the\s+)?([\p{Lu}\d][\p{L}\d'’&-]*(?:\s+[\p{L}\d'’&-]+){0,4}?)\s+((?:opens?|closes?)\s+(?:at|from|until)\s+\d{1,2}(?:[:.]\d{2})?\s*(?:[ap]\.?m\.?)?(?:\s+(?:on|at|every)\s+[^,;]+)?)$/iu.exec(text);
  if (hour !== null) return { entity: hour[1] ?? "", text: hour[2] ?? "" };
  return null;
}

/**
 * Tidies a claim the sentence reader bound too loosely, in ways that hold for
 * any site: a possessive names the thing and its attribute ("the Flex tariff's
 * standing charge"), "the name of its director" asks for the director, a
 * price stated "from £34" belongs to what comes before "from", and "the
 * Continue button on the details form" names the button, not the form.
 */
function refine(claim: Claim): Claim {
  if (claim.kind === "attribute" && claim.entity === null && claim.every === null) {
    const owned = /^(?:the\s+)?(.+?)[’']s\s+(.+)$/iu.exec(claim.attribute);
    if (owned !== null && (owned[1] ?? "").trim() !== "" && (owned[2] ?? "").trim() !== "") return { ...claim, entity: (owned[1] ?? "").trim(), attribute: (owned[2] ?? "").trim() };
    const from = /^(?:the\s+)?(.+?)\s+(?:from|at|for just|for only|only)$/iu.exec(claim.attribute);
    if (from !== null && claim.expected?.type === "money") return { ...claim, entity: (from[1] ?? "").trim(), attribute: "price" };
  }
  if (claim.kind === "attribute" && claim.expected === null && claim.form === "any" && claim.entity === null) {
    // "Lists the current power cut in Hexham": what is listed is named by Hexham.
    const anchored = /^(?:the\s+)?(?:\p{Ll}[\p{L}-]*\s+){1,4}(?:in|at|for|from|near|on)\s+(\p{Lu}[\p{L}'’-]*(?:\s+\p{Lu}[\p{L}'’-]*)*)$/u.exec(claim.attribute);
    if (anchored !== null) return { ...claim, attribute: (anchored[1] ?? "").trim() };
  }
  if (claim.kind === "attribute") {
    const named = /^(?:the\s+)?(?:full\s+)?(?:name|title)\s+of\s+(?:its|their|his|her|the)\s+(.+)$/iu.exec(claim.attribute);
    if (named !== null && (named[1] ?? "").trim() !== "") return { ...claim, attribute: (named[1] ?? "").trim() };
  }
  if (claim.kind === "state") {
    const on = /^(?:the\s+)?(.+?)\s+(?:button|link|checkbox|toggle|switch)\s+(?:on|in|of|at the (?:foot|bottom|end) of)\s+(?:the\s+)?.+$/iu.exec(claim.control);
    if (on !== null && (on[1] ?? "").trim() !== "") return { ...claim, control: (on[1] ?? "").trim() };
  }
  return claim;
}

/** "The Estate seats 5 people": a count stated with a verb, read as that thing's attribute. */
function countedAttribute(sentence: string): Claim | null {
  const read = /^(?:the\s+|an?\s+)?(.+?)\s+(seats|sleeps|holds|carries|fits|serves|accommodates|takes|has|offers)\s+(?:up to\s+)?(\d{1,4})\s+(people|persons|guests|passengers|adults|children|seats|bedrooms|rooms|doors|bags|suitcases|pets|places|users|devices|lines|courts|screens|pitches)$/iu.exec(sentence.trim());
  if (read === null) return null;
  const figure = quantitiesIn(read[3] ?? "")[0];
  if (figure === undefined) return null;
  const verb = (read[2] ?? "").toLowerCase();
  const noun = (read[4] ?? "").toLowerCase();
  // "seats 5 people" is about its seats; "has 3 bedrooms" is about its bedrooms.
  const attribute = /^(?:has|offers|takes)$/u.test(verb) ? noun : verb;
  return { kind: "attribute", entity: (read[1] ?? "").trim(), attribute, expected: figure, literal: null, form: "number", demanded: true, unit: "", period: "", every: null, absent: false };
}

export function readAssertion(text: string, expected = ""): Assertion {
  // A document's layout can break a sentence between its title and its body.
  if (runsOn(text, expected)) return readAssertion(`${text.trim()} ${expected.trim()}`);
  const original = text.trim();
  const opens = (kind: ActionKind): boolean => kind === "open" || kind === "press" || kind === "choose";
  const sentences = [...new Set([...sentencesOf(original), ...sentencesOf(expected)].map((part) => part.replace(/[.!]+$/u, "").trim()))];
  let place: Place | null = null;
  let action = NOTHING;
  const claims: Claim[] = [];
  const unresolved: string[] = [];
  // Each condition of a sentence is read on its own, so none can be lost. A
  // field that refuses an entry "and shows a message" is one condition: the
  // refusal check itself looks for the message.
  const clauses = sentences.flatMap((sentence) => {
    const parts = clausesOf(sentence);
    if (parts.length === 1) return [{ text: sentence, shared: false }];
    const whole = readSentence(sentence);
    if (whole !== null && whole.claims.length > 0 && whole.claims.every((claim) => claim.kind === "refusal")) return [{ text: sentence, shared: false }];
    return parts.map((text, index) => ({ text, shared: index > 0 }));
  });
  for (const { text: sentence, shared } of clauses) {
    const plain = readSentence(sentence, shared);
    const state = stateOf(sentence);
    // "The Baguette is shown as sold out": a state of one named thing.
    const counted = plain === null || plain.claims.length === 0 ? countedAttribute(sentence) : null;
    const read = counted !== null
      ? { place: null, action: NOTHING, claims: [counted] }
      : (plain === null || plain.claims.length === 0) && state !== null
      ? { place: null, action: NOTHING, claims: [{ kind: "statement" as const, entity: state.entity, text: sentence.replace(/^the\s+/iu, ""), literal: false }] }
      : plain === null ? null : { ...plain, claims: plain.claims.flatMap((claim): Claim[] => {
        // "The fines page states that overdue adult books cost 20p per day": a
        // price said in a sentence is a price, bound to what it is the price of.
        if (claim.kind === "statement" && claim.entity === null && !claim.literal && quantitiesIn(claim.text).some((one) => one.type === "money")) {
          const priced = readSentence(claim.text);
          if (priced !== null && priced.claims.length > 0 && priced.action.kind === "none" && priced.place === null && (priced.left ?? []).length === 0 && priced.claims.every((one) => one.kind === "attribute" && one.entity !== null && one.expected?.type === "money")) return [...priced.claims];
        }
        // "The home page shows that the Central branch opens at 9:00 on Saturdays."
        const inner = claim.kind === "statement" && claim.entity === null && !claim.literal ? stateOf(claim.text) : null;
        // "Shows the name of its director": the reader keeps "name"; the rule asks for the director.
        const whose = claim.kind === "attribute" && /^(?:name|title)$/iu.test(claim.attribute) ? /\b(?:name|title)\s+of\s+(?:its|their|his|her|the)\s+([\p{L}-]+(?:\s+[\p{L}-]+)?)/iu.exec(sentence) : null;
        // "States its fuel policy": what is asked for is a value under that
        // name, not the name printed with nothing beside it.
        const its = claim.kind === "statement" && !claim.literal ? /^(?:its|their)\s+(\p{L}[\p{L} -]{1,40})$/u.exec(claim.text.trim()) : null;
        if (its !== null && claim.kind === "statement") return [{ kind: "attribute", entity: claim.entity, attribute: (its[1] ?? "").trim(), expected: null, literal: null, form: "any", demanded: false, unit: "", period: "", every: null, absent: false }];
        const owned = whose === null || claim.kind !== "attribute" ? claim : { ...claim, attribute: (whose[1] ?? "").trim() };
        return [refine(inner === null || owned.kind !== "statement" ? owned : { ...owned, entity: inner.entity })];
      }) };
    if (read === null || read.claims.length === 0) {
      unresolved.push(sentence);
      continue;
    }
    unresolved.push(...(read.left ?? []));
    const alike = read.action.kind === action.kind || (opens(read.action.kind) && opens(action.kind) && read.claims.every((claim) => claims.some((other) => same(other, claim))));
    if (alike && read.action.kind !== action.kind) continue;
    if (claims.length > 0 && read.action.kind !== "none" && action.kind !== "none" && (read.action.kind !== action.kind || (read.action.value ?? "") !== (action.value ?? "") && action.value !== null && read.action.value !== null)) {
      // A second sentence that needs a different action is a second check.
      unresolved.push(sentence);
      continue;
    }
    place ??= read.place;
    if (action.kind === "none" || (action.value === null && read.action.value !== null && !read.action.generic)) action = read.action.kind === "none" ? action : read.action;
    for (const claim of read.claims) {
      const already = claims.findIndex((other) => same(other, claim));
      if (already < 0) claims.push(claim);
      else if (claim.kind === "membership") {
        const held = claims[already];
        if (held?.kind === "membership") claims[already] = { kind: "membership", only: held.only || claim.only, none: held.none || claim.none, noun: held.noun || claim.noun };
      }
    }
  }
  // A sentence that only introduces what another one states precisely adds no
  // claim of its own: "The format choice narrows the list. Choosing …".
  const listed = claims.some((claim) => claim.kind === "membership");
  const quoted = claims.some((claim) => claim.kind === "present" && claim.shape === "content");
  const names = new Set(claims.flatMap((claim) => (claim.kind === "present" ? [claim.what.toLowerCase()] : [])));
  // A title over an outcome that was read whole says nothing more to check,
  // unless it carries a figure or a quoted name the outcome left out.
  const heads = new Set(sentencesOf(original).map((part) => part.replace(/[.!]+$/u, "").trim()));
  const outcomes = sentencesOf(expected).map((part) => part.replace(/[.!]+$/u, "").trim());
  const told = claims.length > 0 && outcomes.length > 0 && outcomes.every((part) => !unresolved.includes(part) && !heads.has(part));
  const introduced = told ? unresolved.filter((part) => heads.has(part) && !/[“"\d]/u.test(part)) : [];
  // A page's layout can leave a scrap of a line behind. A fragment with no word
  // in it asserts nothing, so it is not held against the rule.
  const left = unresolved.filter((part) => !introduced.includes(part) && /\p{L}{2}/u.test(part));
  // "Opening a role …. A role's detail …": the page of one is where opening
  // one leads, so it is opened once.
  if (place?.entry === true && action.generic && opens(action.kind) && stated(place.name).toLowerCase() === stated(action.target).toLowerCase()) place = null;
  return {
    original, place, action, introduced,
    claims: quoted ? claims.filter((claim) => claim.kind !== "attribute" || !(/^(?:notice|message|heading|title|item|text)$/iu.test(claim.attribute) || (claim.form === "any" && names.has(claim.attribute.toLowerCase())))) : claims,
    unresolved: listed ? left.filter((part) => !/\b(?:narrow|filter|refine|search)/iu.test(part)) : left,
  };
}
