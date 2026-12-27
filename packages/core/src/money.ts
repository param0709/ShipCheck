/**
 * Amounts are integer paise everywhere. Never use floating point for money.
 * `₹3,000` parses to 300000.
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

/** Half-up rounding on paise, used for every percentage discount. */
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
