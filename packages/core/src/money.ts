/**
 * Money is integer minor units and an explicit currency, always. Never use
 * floating point for an amount, and never convert between currencies: a figure
 * read from a page is reported in the currency that page wrote it in.
 *
 * `Paise` and the rupee helpers remain as they were, so every INR rule and the
 * benchmark behind it keep their exact behaviour.
 */
export type Paise = number;

const RUPEE_PATTERN = /^\s*(?:₹|Rs\.?|INR)?\s*([0-9][0-9,]*)(?:\.([0-9]{1,2}))?\s*$/i;

export function parseRupees(input: string): Paise | null {
  const match = RUPEE_PATTERN.exec(input);
  if (match === null) return null;
  const whole = match[1];
  if (whole === undefined) return null;
  const rupees = Number.parseInt(whole.replace(/,/g, ""), 10);
  if (!Number.isSafeInteger(rupees)) return null;
  const fraction = (match[2] ?? "").padEnd(2, "0");
  return rupees * 100 + Number.parseInt(fraction, 10);
}

export function formatPaise(value: Paise): string {
  const negative = value < 0;
  const absolute = Math.abs(value);
  const rupees = Math.trunc(absolute / 100);
  const paise = absolute % 100;
  const grouped = new Intl.NumberFormat("en-IN").format(rupees);
  const body = paise === 0 ? grouped : `${grouped}.${String(paise).padStart(2, "0")}`;
  return `${negative ? "-" : ""}₹${body}`;
}

/** Half-up rounding on minor units, used for every percentage discount. */
export function percentOf(amount: Paise, percent: number): Paise {
  return Math.floor((amount * percent + 50) / 100);
}

export type ThresholdOperator = "at_least" | "greater_than";

/** Keeps "₹500 or more" distinct from "above ₹500". */
export function meetsThreshold(
  amount: Paise,
  threshold: Paise,
  operator: ThresholdOperator,
): boolean {
  return operator === "at_least" ? amount >= threshold : amount > threshold;
}

export interface CappedPercentDiscount {
  readonly percent: number;
  readonly cap: Paise;
  readonly threshold: Paise;
  readonly operator: ThresholdOperator;
}

export function cappedPercentDiscount(subtotal: Paise, rule: CappedPercentDiscount): Paise {
  if (!meetsThreshold(subtotal, rule.threshold, rule.operator)) return 0;
  return Math.min(percentOf(subtotal, rule.percent), rule.cap);
}

/* ----------------------------------------------------------------------- */
/* Currencies                                                                */
/* ----------------------------------------------------------------------- */

export const CURRENCY_CODES = ["INR", "USD", "EUR", "GBP", "AED", "CAD", "AUD", "JPY"] as const;
export type CurrencyCode = (typeof CURRENCY_CODES)[number];

export interface CurrencyRules {
  /** Digits after the separator. Zero for a currency that has no minor unit. */
  readonly decimals: number;
  /** What this currency is written with when ShipCheck writes it. */
  readonly symbol: string;
  /** Whether the symbol goes before the digits in its own market. */
  readonly symbolFirst: boolean;
  /** How a person in that market groups the digits. */
  readonly grouping: "indian" | "western";
  /** The locale used to write it back out. */
  readonly locale: string;
  /** What it is written with, most specific first. */
  readonly marks: readonly string[];
}

export const CURRENCIES: Readonly<Record<CurrencyCode, CurrencyRules>> = {
  INR: { symbol: "₹", symbolFirst: true, decimals: 2, grouping: "indian", locale: "en-IN", marks: ["₹", "rs.", "rs", "inr"] },
  USD: { symbol: "$", symbolFirst: true, decimals: 2, grouping: "western", locale: "en-US", marks: ["us$", "usd", "$"] },
  EUR: { symbol: "€", symbolFirst: false, decimals: 2, grouping: "western", locale: "de-DE", marks: ["€", "eur"] },
  GBP: { symbol: "£", symbolFirst: true, decimals: 2, grouping: "western", locale: "en-GB", marks: ["£", "gbp"] },
  AED: { symbol: "AED ", symbolFirst: true, decimals: 2, grouping: "western", locale: "en-AE", marks: ["aed", "د.إ", "dhs", "dh"] },
  CAD: { symbol: "CA$", symbolFirst: true, decimals: 2, grouping: "western", locale: "en-CA", marks: ["ca$", "c$", "cad"] },
  AUD: { symbol: "A$", symbolFirst: true, decimals: 2, grouping: "western", locale: "en-AU", marks: ["au$", "a$", "aud"] },
  JPY: { symbol: "¥", symbolFirst: true, decimals: 0, grouping: "western", locale: "ja-JP", marks: ["¥", "jpy", "円"] },
};

/** An amount, in the smallest unit its own currency has. */
export interface Money {
  readonly amount: number;
  readonly currency: CurrencyCode;
}

/**
 * What a figure on a page turned out to be. `ambiguous` lists every currency
 * the mark could have meant when it names more than one: a dollar sign is not
 * evidence of United States dollars, and this says so instead of assuming.
 */
export interface ParsedMoney {
  readonly money: Money;
  readonly ambiguous: readonly CurrencyCode[];
  /** The text it was read from, as it appeared. */
  readonly source: string;
}

/** Marks that name more than one currency, with the candidates they name. */
const AMBIGUOUS_MARKS: Readonly<Record<string, readonly CurrencyCode[]>> = {
  $: ["USD", "CAD", "AUD"],
  "¥": ["JPY"],
};

const SPACES = /[\u00a0\u202f\u2009\s]/gu;

/** Every mark, longest first, so `US$` wins over `$` and `CA$` over `C$`. */
const MARKS: readonly { readonly mark: string; readonly currency: CurrencyCode }[] = Object.entries(
  CURRENCIES,
)
  .flatMap(([code, rules]) =>
    rules.marks.map((mark) => ({ mark, currency: code as CurrencyCode })),
  )
  .sort((a, b) => b.mark.length - a.mark.length);

/**
 * Reads one amount written the way a shop writes it: the mark before or after
 * the digits, Indian or western grouping, a decimal point or a decimal comma,
 * and any kind of space between the two. A `hint` only settles a mark that is
 * genuinely ambiguous; it never overrides one that is not.
 */
export function parseMoney(input: string, hint?: CurrencyCode): ParsedMoney | null {
  const trimmed = input.trim();
  if (trimmed === "") return null;
  // A sign written before the mark, as a refund or a discount line is, belongs
  // to the figure: "-₹99.90" is an amount, not a label.
  const signed = /^[-+]/u.test(trimmed);
  const flat = (signed ? trimmed.slice(1) : trimmed).replace(SPACES, "");
  const lower = flat.toLowerCase();

  let currency: CurrencyCode | null = null;
  let ambiguous: readonly CurrencyCode[] = [];
  let digits = flat;

  for (const { mark, currency: code } of MARKS) {
    if (lower.startsWith(mark)) {
      digits = flat.slice(mark.length);
    } else if (lower.endsWith(mark)) {
      digits = flat.slice(0, flat.length - mark.length);
    } else {
      continue;
    }
    const candidates = AMBIGUOUS_MARKS[mark];
    if (candidates !== undefined && candidates.length > 1) {
      ambiguous = candidates;
      currency = hint !== undefined && candidates.includes(hint) ? hint : (candidates[0] as CurrencyCode);
    } else {
      currency = code;
    }
    break;
  }
  if (currency === null) {
    // No mark at all: only a hint makes this an amount rather than a number.
    if (hint === undefined) return null;
    currency = hint;
  }

  const amount = parseDigits(digits, CURRENCIES[currency]);
  if (amount === null) return null;
  const value = signed && trimmed.startsWith("-") ? -amount : amount;
  return { money: { amount: value, currency }, ambiguous, source: trimmed };
}

/**
 * The digits alone, in minor units. Which separator is the decimal one is
 * decided by the shape of the number, not by a locale we hope applies: a group
 * of exactly three digits after the last separator is a thousands group, and
 * one or two digits after it is a fraction.
 */
function parseDigits(input: string, rules: CurrencyRules): number | null {
  const text = input.replace(/[^\d.,-]/gu, "");
  if (!/\d/u.test(text)) return null;
  const negative = text.startsWith("-");
  // A figure at the end of a sentence keeps the full stop: "costs US$4.95."
  // A separator with nothing behind it is punctuation, not a decimal point,
  // and reading it as part of the number multiplies the amount by a hundred.
  const body = (negative ? text.slice(1) : text).replace(/[.,]+$/u, "");
  if (!/^[\d.,]+$/u.test(body)) return null;

  const lastDot = body.lastIndexOf(".");
  const lastComma = body.lastIndexOf(",");
  const lastSeparator = Math.max(lastDot, lastComma);
  let whole = body;
  let fraction = "";

  if (lastSeparator !== -1) {
    const tail = body.slice(lastSeparator + 1);
    const separatorCount = (body.match(/[.,]/gu) ?? []).length;
    const isFraction =
      rules.decimals > 0 &&
      tail.length > 0 &&
      tail.length <= rules.decimals &&
      // A single separator with three digits behind it is a thousands group in
      // every market that groups by three, whichever character it uses.
      !(tail.length === 3 && separatorCount === 1);
    if (isFraction) {
      whole = body.slice(0, lastSeparator);
      fraction = tail;
    }
  }

  const wholeDigits = whole.replace(/[.,]/gu, "");
  if (wholeDigits === "") return null;
  const major = Number.parseInt(wholeDigits, 10);
  if (!Number.isSafeInteger(major)) return null;
  const minor =
    rules.decimals === 0 ? 0 : Number.parseInt(fraction.padEnd(rules.decimals, "0"), 10);
  if (!Number.isSafeInteger(minor)) return null;
  const scale = 10 ** rules.decimals;
  const total = major * scale + minor;
  return negative ? -total : total;
}

/** Writes an amount back out the way its own market writes it. */
export function formatMoney(money: Money): string {
  const rules = CURRENCIES[money.currency];
  const scale = 10 ** rules.decimals;
  const negative = money.amount < 0;
  const absolute = Math.abs(money.amount);
  const major = Math.trunc(absolute / scale);
  const minor = absolute % scale;
  const grouped = new Intl.NumberFormat(rules.locale).format(major);
  const body =
    rules.decimals === 0 || minor === 0
      ? grouped
      : `${grouped}${rules.locale === "de-DE" ? "," : "."}${String(minor).padStart(rules.decimals, "0")}`;
  return rules.symbolFirst
    ? `${negative ? "-" : ""}${rules.symbol}${body}`
    : `${negative ? "-" : ""}${body} ${rules.symbol}`;
}

/** True when two amounts can be compared or added at all. */
export function sameCurrency(a: Money, b: Money): boolean {
  return a.currency === b.currency;
}

/**
 * Adds amounts of one currency. A mixed list is never summed into a number
 * that would mean nothing: it returns null, and the caller says so.
 */
export function addMoney(amounts: readonly Money[]): Money | null {
  const first = amounts[0];
  if (first === undefined) return null;
  let total = 0;
  for (const entry of amounts) {
    if (entry.currency !== first.currency) return null;
    total += entry.amount;
  }
  return { amount: total, currency: first.currency };
}

export function multiplyMoney(money: Money, factor: number): Money {
  return { amount: money.amount * factor, currency: money.currency };
}

/**
 * One whole unit of a currency, counted in its minor units: 100 paise to the
 * rupee, 100 cents to the dollar, and 1 to the yen, which has no minor unit.
 * This is the step a "just under the threshold" case moves by, so the step is
 * a unit a shop can actually charge rather than a hard-coded hundred.
 */
export function majorUnit(currency: CurrencyCode): number {
  return 10 ** CURRENCIES[currency].decimals;
}

/** Every mark a currency is written with, for building a text pattern. */
export function currencyMarks(): readonly { readonly mark: string; readonly currency: CurrencyCode }[] {
  return MARKS;
}

/** An INR amount as the rest of the engine still holds it. */
export function toPaise(money: Money): Paise | null {
  return money.currency === "INR" ? money.amount : null;
}

export function rupees(amount: Paise): Money {
  return { amount, currency: "INR" };
}
