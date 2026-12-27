import { parseRupees, type Paise, type ThresholdOperator } from "./money.js";
import type { Requirement } from "./contracts.js";

export interface PageText {
  readonly page: number;
  readonly text: string;
}

export interface ExtractedThreshold {
  readonly amount: Paise;
  readonly operator: ThresholdOperator;
  readonly phrase: string;
}

export interface ExtractionResult {
  readonly requirements: readonly Requirement[];
  /** Requirements found beyond the cap. Shown, never silently dropped. */
  readonly overflow: readonly { readonly sourceId: string; readonly text: string }[];
  readonly suggestedDomain: "ecommerce" | "unknown";
  readonly notes: readonly string[];
}

export const MAX_REQUIREMENTS = 15;

/** Capabilities the e-commerce action library can actually drive. */
const SUPPORTED_SIGNALS: readonly { readonly feature: string; readonly words: readonly string[] }[] = [
  { feature: "Catalogue search", words: ["search", "find a product", "search results"] },
  { feature: "Sorting", words: ["sort", "order by price", "cheapest first"] },
  { feature: "Filtering", words: ["filter", "category", "categories"] },
  { feature: "Product details", words: ["product page", "product details", "detail page"] },
  { feature: "Cart", words: ["cart", "basket", "bag", "quantity"] },
  { feature: "Coupons", words: ["coupon", "discount", "promo", "offer code", "voucher"] },
  { feature: "Delivery rules", words: ["delivery", "shipping", "pincode", "postcode"] },
  { feature: "Form validation", words: ["email", "validation", "invalid", "form field", "required"] },
  { feature: "Checkout", words: ["checkout", "place order", "order confirmation"] },
];

/** Out of scope by product decision. A mandatory one of these blocks approval. */
const UNSUPPORTED_SIGNALS: readonly { readonly words: readonly string[]; readonly reason: string }[] = [
  { words: ["load test", "concurrent users", "requests per second", "stress test"], reason: "ShipCheck runs one browser and cannot generate load." },
  { words: ["sign in", "log in", "login", "password", "authentication", "account"], reason: "ShipCheck never signs in or handles credentials." },
  { words: ["payment", "pay with", "card details", "refund", "upi"], reason: "ShipCheck never makes a payment." },
  { words: ["penetration", "vulnerability", "sql injection", "security scan"], reason: "ShipCheck is not a security scanner." },
  { words: ["push notification", "email is sent", "sms", "webhook"], reason: "ShipCheck observes the page only and cannot read messages a system sends." },
  { words: ["captcha"], reason: "ShipCheck never solves a CAPTCHA." },
  { words: ["screen reader", "voiceover"], reason: "ShipCheck cannot run an assistive technology." },
];

/** Wording that can be explored but can never confirm a defect. */
const VAGUE_SIGNALS: readonly string[] = [
  "large order",
  "quickly",
  "fast",
  "slow",
  "user friendly",
  "intuitive",
  "reasonable",
  "appropriate",
  "as expected",
  "etc",
];

const HEADING = /^R(\d{1,3})\b[.)\s]*(.*)$/;

/**
 * Deterministic extraction. It never invents a threshold: where a document is
 * vague, the requirement is marked ambiguous and the wording is kept as it was.
 */
export function extractRequirements(pages: readonly PageText[]): ExtractionResult {
  const blocks = splitIntoBlocks(pages);
  const notes: string[] = [];

  const requirements: Requirement[] = [];
  const overflow: { sourceId: string; text: string }[] = [];

  for (const block of blocks) {
    if (requirements.length >= MAX_REQUIREMENTS) {
      overflow.push({ sourceId: block.sourceId, text: block.title });
      continue;
    }
    requirements.push(toRequirement(block));
  }

  if (overflow.length > 0) {
    notes.push(
      `This document holds ${String(blocks.length)} requirements. ShipCheck reads the first ${String(
        MAX_REQUIREMENTS,
      )}; the rest are listed so you can decide what to keep.`,
    );
  }
  if (requirements.length === 0) {
    notes.push("No numbered requirement was found. Check that the PDF has selectable text.");
  }

  return {
    requirements,
    overflow,
    suggestedDomain: suggestDomain(pages),
    notes,
  };
}

interface Block {
  readonly sourceId: string;
  readonly title: string;
  readonly body: string;
  readonly page: number;
  readonly raw: string;
}

function splitIntoBlocks(pages: readonly PageText[]): Block[] {
  const blocks: Block[] = [];
  let current: { sourceId: string; title: string; lines: string[]; page: number } | null = null;

  const flush = (): void => {
    if (current === null) return;
    // A document often puts the number on its own line and the short title on
    // the next one. Without this the title would swallow the whole paragraph.
    const lines = [...current.lines];
    if (current.title === "" && lines.length > 1) {
      current.title = lines.shift() ?? "";
    }
    const body = lines.join(" ").replace(/\s+/g, " ").trim();
    blocks.push({
      sourceId: current.sourceId,
      title: current.title.trim(),
      body,
      page: current.page,
      raw: `${current.title.trim()} ${body}`.trim(),
    });
    current = null;
  };

  for (const page of pages) {
    for (const rawLine of page.text.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (line === "") continue;
      const heading = HEADING.exec(line);
      if (heading !== null) {
        flush();
        const number = heading[1] ?? "";
        current = {
          sourceId: `R${number.padStart(2, "0")}`,
          title: heading[2] ?? "",
          lines: [],
          page: page.page,
        };
        continue;
      }
      if (current !== null) current.lines.push(line);
    }
  }
  flush();
  return blocks;
}

function toRequirement(block: Block): Requirement {
  const haystack = block.raw.toLowerCase();

  const unsupported = UNSUPPORTED_SIGNALS.find((signal) =>
    signal.words.some((word) => haystack.includes(word)),
  );
  const supported = SUPPORTED_SIGNALS.find((signal) =>
    signal.words.some((word) => haystack.includes(word)),
  );
  const vague = VAGUE_SIGNALS.filter((word) => haystack.includes(word));
  const thresholds = findThresholds(block.raw);

  const support: Requirement["support"] =
    unsupported !== undefined ? "unsupported" : supported !== undefined ? "supported" : "ambiguous";

  const assumptions: string[] = [];
  if (vague.length > 0) {
    assumptions.push(
      `The document does not define ${vague.map((word) => `“${word}”`).join(", ")}. ShipCheck will not treat it as a measurable condition.`,
    );
  }
  for (const threshold of thresholds) {
    assumptions.push(`Read “${threshold.phrase}” as ${describeThreshold(threshold)}.`);
  }

  return {
    id: block.sourceId,
    sourceSpans: [{ page: block.page, sourceId: block.sourceId, text: block.raw }],
    text: block.title === "" ? block.body : block.title,
    feature: supported?.feature ?? "Unclassified",
    category: categoryOf(haystack),
    precondition: firstSentenceWith(block.body, ["when", "if", "once", "after"]) ?? "",
    expected: block.body === "" ? block.title : block.body,
    constraints: thresholds.map((threshold) => threshold.phrase),
    assumptions,
    support,
    supportReason:
      unsupported?.reason ??
      (supported === undefined
        ? "ShipCheck could not match this to an e-commerce behaviour it can drive."
        : ""),
    mandatory: /\bmust\b|\brequired\b|\bshall\b/.test(haystack),
    selected: unsupported === undefined,
  };
}

function categoryOf(haystack: string): Requirement["category"] {
  if (/coupon|discount|delivery|charge|threshold|capped|percent/.test(haystack)) return "business_rules";
  if (/email|valid|invalid|reject|digits|field/.test(haystack)) return "form_validation";
  if (/viewport|mobile|responsive|screen width/.test(haystack)) return "responsive";
  if (/checkout|place order|journey|then|end to end/.test(haystack)) return "end_to_end";
  return "functional";
}

function firstSentenceWith(body: string, words: readonly string[]): string | null {
  for (const sentence of body.split(/(?<=\.)\s+/)) {
    const lower = sentence.toLowerCase();
    if (words.some((word) => lower.includes(`${word} `))) return sentence.trim();
  }
  return null;
}

/** Keeps the inclusivity of a threshold exactly as the document wrote it. */
export function findThresholds(text: string): ExtractedThreshold[] {
  const found: ExtractedThreshold[] = [];
  const pattern =
    /(above|over|more than|at least|below|under|less than|from)?\s*(₹\s?[0-9][0-9,]*(?:\.[0-9]{2})?)\s*(or more|or above|and above|or less|or below)?/gi;

  for (const match of text.matchAll(pattern)) {
    const amountText = match[2];
    if (amountText === undefined) continue;
    const amount = parseRupees(amountText.replace(/\s/g, ""));
    if (amount === null) continue;

    const before = (match[1] ?? "").toLowerCase().trim();
    const after = (match[3] ?? "").toLowerCase().trim();
    if (before === "" && after === "") continue;

    const inclusive =
      after.startsWith("or more") ||
      after.startsWith("or above") ||
      after.startsWith("and above") ||
      before === "at least" ||
      before === "from";
    const exclusive = before === "above" || before === "over" || before === "more than";
    // "below ₹999" and "₹999 or more" draw the same line. A rule stated from
    // the losing side still has a boundary, and the case that checks it is the
    // one at the amount itself, so the complement is recorded rather than
    // dropped: everything from ₹999 up qualifies.
    const complementInclusive = before === "below" || before === "under" || before === "less than";
    // "₹999 or less" qualifies above the amount but not at it.
    const complementExclusive = after.startsWith("or less") || after.startsWith("or below");
    if (!inclusive && !exclusive && !complementInclusive && !complementExclusive) continue;
    const operator: ExtractedThreshold["operator"] =
      inclusive || complementInclusive ? "at_least" : "greater_than";

    const phrase = match[0].trim().replace(/\s+/g, " ");
    // One boundary per amount: a document usually states it from both sides.
    if (found.some((entry) => entry.amount === amount && entry.operator === operator)) continue;
    found.push({ amount, operator, phrase });
  }
  return found;
}

function describeThreshold(threshold: ExtractedThreshold): string {
  const rupees = (threshold.amount / 100).toLocaleString("en-IN");
  return threshold.operator === "at_least"
    ? `including ₹${rupees} itself`
    : `excluding ₹${rupees} itself`;
}

function suggestDomain(pages: readonly PageText[]): "ecommerce" | "unknown" {
  const haystack = pages
    .map((page) => page.text)
    .join(" ")
    .toLowerCase();
  const hits = ["cart", "checkout", "product", "coupon", "delivery", "catalogue", "price"].filter(
    (word) => haystack.includes(word),
  );
  return hits.length >= 3 ? "ecommerce" : "unknown";
}
