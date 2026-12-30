import { runsOn, sentencesOf } from "./assertion.js";
import {
  currencyMarks,
  formatMoney,
  parseMoney,
  type CurrencyCode,
  type ThresholdOperator,
} from "./money.js";
import type { Requirement } from "./contracts.js";

export interface PageText {
  readonly page: number;
  readonly text: string;
}

export interface ExtractedThreshold {
  /** The figure in the smallest unit of its own currency. */
  readonly amount: number;
  readonly operator: ThresholdOperator;
  readonly phrase: string;
  /** The currency the document wrote it in. */
  readonly currency: CurrencyCode;
  /**
   * Every currency the mark could have meant, when it names more than one. A
   * bare dollar sign lands here rather than being taken for US dollars.
   */
  readonly ambiguous: readonly CurrencyCode[];
  /**
   * Which side of the line the document actually stated. "complement" means it
   * stated only the side that does not qualify — "baskets under $40 are charged"
   * — so what happens at or above the figure is the reader's inference, not the
   * document's word, and nothing may be checked there.
   */
  readonly stated: "qualifying" | "complement";
}

/** A requirement the document holds that did not fit the execution budget. */
export interface OverflowRequirement {
  readonly sourceId: string;
  /** The original marker, as the document wrote it: "R01", "3", "2.1", "•". */
  readonly originalNumber: string;
  /** The short line. */
  readonly text: string;
  /** Everything else the block said. Kept whole, never truncated. */
  readonly body: string;
  readonly page: number;
  /** The heading this sat under, where the document used one. */
  readonly section: string;
}

export interface ExtractionResult {
  readonly requirements: readonly Requirement[];
  /** Requirements found beyond the cap. Shown, never silently dropped. */
  readonly overflow: readonly OverflowRequirement[];
  /**
   * Every requirement the document holds, read or not. This is the denominator
   * for document fulfilment and it does not move when the reader edits,
   * deselects or deletes anything.
   */
  readonly documentTotal: number;
  readonly suggestedDomain: DocumentDomain;
  readonly notes: readonly string[];
  /** Text that looked like a requirement but could not be read as one. */
  readonly ambiguousText: readonly { readonly page: number; readonly text: string }[];
}

export const MAX_REQUIREMENTS = 15;

/** What a document appears to be about. A guess, never a restriction. */
export type DocumentDomain =
  | "ecommerce"
  | "jobs"
  | "support"
  | "content"
  | "booking"
  | "general";

/**
 * Capabilities the action library can actually drive. Commerce is one entry
 * among several rather than the whole list: the engine drives a jobs board, a
 * help centre or a catalogue through the same generic capabilities.
 */
const SUPPORTED_SIGNALS: readonly { readonly feature: string; readonly words: readonly string[] }[] = [
  // Generic, and first, so a non-commerce document is classified on its own terms.
  { feature: "Search", words: ["search", "search results", "look up", "query", "find a", "find the"] },
  { feature: "Filtering", words: ["filter", "refine", "narrow", "category", "categories", "facet"] },
  { feature: "Sorting", words: ["sort", "order by", "cheapest first", "newest first", "a to z"] },
  { feature: "Navigation", words: ["navigate", "opens", "open the", "goes to", "link", "menu", "tab", "breadcrumb"] },
  {
    feature: "Content",
    words: [
      "shows",
      "shown",
      "displays",
      "displayed",
      "is visible",
      "lists",
      "is listed",
      "are listed",
      "appears",
      "appear",
      "contains",
      "article",
      "detail page",
      "detail view",
      "explains",
      "describes",
      "states",
    ],
  },
  { feature: "Form validation", words: ["validation", "invalid", "form field", "required field", "error message", "email"] },
  { feature: "Control state", words: ["disabled", "enabled", "greyed out", "cannot be pressed", "read only", "read-only"] },
  { feature: "Responsive layout", words: ["viewport", "mobile", "responsive", "screen width", "small screen"] },
  { feature: "Pagination", words: ["pagination", "next page", "load more", "page 2", "per page"] },
  // Commerce, unchanged, kept as a capability of its own.
  { feature: "Catalogue search", words: ["search for a product", "product search", "catalogue search"] },
  { feature: "Product details", words: ["product page", "product details"] },
  { feature: "Cart", words: ["cart", "basket", "bag", "quantity"] },
  { feature: "Coupons", words: ["coupon", "discount", "promo", "offer code", "voucher"] },
  { feature: "Delivery rules", words: ["delivery", "shipping", "pincode", "postcode"] },
  { feature: "Checkout", words: ["checkout", "place order", "order confirmation"] },
];

/**
 * Out of scope by product decision. A mandatory one of these blocks approval.
 *
 * Each entry says what the product will not *do*. A requirement that only asks
 * for information about one of these subjects to be readable on a page is not
 * matched here: reading a refund policy is a content check, while issuing a
 * refund is a payment action. `unless` carries that distinction.
 */
const UNSUPPORTED_SIGNALS: readonly {
  readonly words: readonly string[];
  readonly reason: string;
  /** Wording that shows the requirement is about reading, not about acting. */
  readonly unless?: RegExp;
}[] = [
  {
    words: ["load test", "concurrent users", "requests per second", "stress test"],
    reason: "ShipCheck runs one browser and cannot generate load.",
  },
  {
    words: ["sign in", "signs in", "log in", "logs in", "login", "password", "authentication", "sign up", "register an account"],
    reason: "ShipCheck never signs in to a target site or handles credentials.",
    unless: READ_ONLY_WORDING(),
  },
  {
    words: ["make a payment", "pay with", "card details", "enter card", "complete the purchase", "place a real order", "upi"],
    reason: "ShipCheck never makes a payment.",
  },
  {
    words: ["issue a refund", "issues a refund", "process a refund", "refund the customer", "refund is issued", "initiate a refund", "cancel the order"],
    reason: "ShipCheck never carries out a refund or any other irreversible action.",
  },
  {
    words: ["penetration", "vulnerability", "sql injection", "security scan"],
    reason: "ShipCheck is not a security scanner.",
  },
  {
    words: [
      "push notification",
      "email is sent",
      "email arrives",
      "email is received",
      "sms",
      "text message",
      "webhook",
    ],
    reason: "ShipCheck observes the page only and cannot read messages a system sends.",
  },
  { words: ["captcha"], reason: "ShipCheck never solves a CAPTCHA." },
  {
    words: ["screen reader", "voiceover", "talkback"],
    reason: "ShipCheck cannot run an assistive technology.",
  },
  {
    words: ["scanned image", "ocr", "handwritten"],
    reason: "ShipCheck reads selectable text and does not perform OCR.",
  },
];

/**
 * Wording that shows a requirement is about finding or reading something,
 * which the engine can do, rather than carrying the action out, which it will
 * not. "The help centre explains how to request a refund" is a content check.
 */
function READ_ONLY_WORDING(): RegExp {
  return /\b(?:article|help(?:\s|-)?(?:centre|center)|faq|policy|policies|page explains|explains how|instructions|guide|documentation|information about|read about|describes)\b/u;
}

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

/* ----------------------------------------------------------------------- */
/* Markers                                                                   */
/* ----------------------------------------------------------------------- */

/**
 * The ways documents number a requirement. Each pattern yields the marker as
 * written and the rest of the line. They are tried in this order, so "R01" is
 * never read as the bare number 1.
 */
const MARKERS: readonly { readonly kind: MarkerKind; readonly pattern: RegExp }[] = [
  // R01, REQ-01, FR-3, NFR 12, US-4, AC1
  { kind: "identified", pattern: /^((?:R|REQ|FR|NFR|US|AC|TC|BR)[-_ ]?\d{1,4})\b[.):\s-]*(.*)$/iu },
  // 1.2.3  1.2  (nested decimal numbering)
  { kind: "numbered", pattern: /^(\d{1,3}(?:\.\d{1,3})+)[.):\s]+(.*)$/u },
  // 1.  1)  (1)  1:
  { kind: "numbered", pattern: /^\(?(\d{1,3})\)?[.):]\s+(.*)$/u },
  // 1 followed by two or more spaces, as a PDF column often renders it
  { kind: "numbered", pattern: /^(\d{1,3})\s{2,}(\S.*)$/u },
  // a.  b)  i.  iv)
  { kind: "lettered", pattern: /^\(?([a-z]|i{1,3}v?|vi{0,3}|ix|xi{0,2})\)?[.)]\s+(.*)$/u },
  // -  *  •  –  —  ▪
  { kind: "bullet", pattern: /^([-*•–—▪·])\s+(.*)$/u },
];

type MarkerKind = "identified" | "numbered" | "lettered" | "bullet";

interface Marker {
  readonly kind: MarkerKind;
  readonly marker: string;
  readonly rest: string;
  readonly indent: number;
}

function markerOf(rawLine: string): Marker | null {
  const indent = rawLine.length - rawLine.trimStart().length;
  const line = rawLine.trim();
  for (const { kind, pattern } of MARKERS) {
    const match = pattern.exec(line);
    if (match === null) continue;
    const marker = (match[1] ?? "").trim();
    const rest = (match[2] ?? "").trim();
    // A bare bullet or letter with nothing after it is a layout artefact.
    if (rest === "" && kind !== "identified" && kind !== "numbered") continue;
    return { kind, marker, rest, indent };
  }
  return null;
}

/**
 * A line that introduces sub-lines rather than stating a requirement itself:
 * "Acceptance criteria:", "The page must:", "Given:".
 */
const INTRODUCES_SUBITEMS = /(?::\s*$)|^(?:acceptance criteria|criteria|requirements?|rules?|given|when|then|notes?)\s*:?\s*$/iu;

/**
 * A short line with no sentence-ending punctuation that names a part of the
 * document. Used to label requirements, never to create one.
 */
function headingOf(rawLine: string, nextLine: string): string | null {
  const line = rawLine.trim();
  const markdown = /^#{1,6}\s+(.+?)\s*#*$/u.exec(line);
  if (markdown?.[1] !== undefined) return markdown[1].trim();
  if (line.length === 0 || line.length > 72) return null;
  if (markerOf(rawLine) !== null) return null;
  if (/[.;,?]$/u.test(line)) return null;
  if (INTRODUCES_SUBITEMS.test(line)) return null;
  // A short unpunctuated line that introduces a marked item is a section
  // title, whatever its capitalisation: "Search and filtering" above "1. ..."
  // names a part of the document rather than stating a behaviour.
  if (line.split(/\s+/u).length <= 6 && markerOf(nextLine) !== null) return line;
  // A heading is title-ish: no verb-led sentence, few words, and either title
  // case, all caps, or a trailing colon-free label.
  const words = line.split(/\s+/u);
  if (words.length > 9) return null;
  const letters = line.replace(/[^A-Za-z]/gu, "");
  if (letters.length < 3) return null;
  const capitalised = words.filter((word) => /^[A-Z0-9]/u.test(word)).length;
  if (line === line.toUpperCase() && letters.length >= 3) return line;
  return capitalised >= Math.ceil(words.length / 2) ? line : null;
}

/* ----------------------------------------------------------------------- */
/* Extraction                                                                */
/* ----------------------------------------------------------------------- */

/**
 * Deterministic extraction. It never invents a threshold: where a document is
 * vague, the requirement is marked ambiguous and the wording is kept as it was.
 *
 * Numbered lists, lettered lists, bullets, identifier-prefixed requirements and
 * plain prose paragraphs are all read, from a PDF's text layer or from text the
 * reader pasted. Nothing is dropped: anything past the execution budget is
 * returned whole as overflow, and the document's own total is reported so that
 * fulfilment keeps a stable denominator.
 */
export function extractRequirements(pages: readonly PageText[]): ExtractionResult {
  const { blocks, ambiguousText } = splitIntoBlocks(pages);
  const notes: string[] = [];

  const requirements: Requirement[] = [];
  const overflow: OverflowRequirement[] = [];
  const used = new Map<string, number>();
  let sequence = 0;

  for (const block of blocks) {
    sequence += 1;
    const sourceId = uniqueId(block, used, sequence);
    if (requirements.length >= MAX_REQUIREMENTS) {
      overflow.push({
        sourceId,
        originalNumber: block.marker,
        text: block.title,
        body: block.body,
        page: block.page,
        section: block.section,
      });
      continue;
    }
    requirements.push(toRequirement(block, sourceId));
  }

  if (overflow.length > 0) {
    notes.push(
      `This document holds ${String(blocks.length)} requirements. ShipCheck plans the first ${String(
        MAX_REQUIREMENTS,
      )} so a run stays bounded; the remaining ${String(
        overflow.length,
      )} are kept in full below, and document fulfilment counts all ${String(blocks.length)}.`,
    );
  }
  if (requirements.length === 0) {
    notes.push(
      pages.length === 0 || pages.every((page) => page.text.trim() === "")
        ? "This document has no selectable text. If it is a scan, ShipCheck cannot read it; paste the requirements instead."
        : "No requirement could be read from this text. Check the numbering, or paste the requirements one per line.",
    );
  }
  if (ambiguousText.length > 0) {
    notes.push(
      `${String(ambiguousText.length)} ${
        ambiguousText.length === 1 ? "passage looks" : "passages look"
      } like a requirement but could not be read as one. They are listed so you can add them by hand.`,
    );
  }

  return {
    requirements,
    overflow,
    documentTotal: blocks.length,
    suggestedDomain: suggestDomain(pages),
    notes,
    ambiguousText,
  };
}

interface Block {
  /** The marker as the document wrote it. */
  readonly marker: string;
  readonly kind: MarkerKind | "prose";
  readonly title: string;
  readonly body: string;
  readonly page: number;
  readonly section: string;
  readonly raw: string;
}

interface Pending {
  marker: string;
  kind: MarkerKind | "prose";
  title: string;
  lines: string[];
  page: number;
  section: string;
  indent: number;
  /** Set once a line such as "Acceptance criteria:" has been seen. */
  expectsSubItems: boolean;
}

/**
 * A requirement needs a verb: a heading such as "Search" is a label, while
 * "The results list only open roles" is a requirement. Prose paragraphs are
 * only promoted to requirements when they read like one.
 */
const REQUIREMENT_WORDING =
  /\b(?:must|should|shall|will|can|cannot|is|are|shows?|displays?|lists?|returns?|opens?|navigates?|filters?|sorts?|searches?|validates?|rejects?|accepts?|allows?|prevents?|appears?|contains?|includes?|updates?|remains?|enables?|disables?)\b/iu;

function splitIntoBlocks(pages: readonly PageText[]): {
  blocks: Block[];
  ambiguousText: { page: number; text: string }[];
} {
  const blocks: Block[] = [];
  const ambiguousText: { page: number; text: string }[] = [];
  let current: Pending | null = null;
  let section = "";
  // What this document's own conventions are, read before anything is split.
  // A document that numbers its sections and identifies its requirements
  // ("1. Pricing rules" over "R03 ...") must not have its section titles read
  // as requirements, and a document with no markers at all is a plain list
  // where every line is a requirement.
  const conventions = conventionsOf(pages);
  /** The indent of the most recent top-level item, for nesting decisions. */
  let parentIndent = -1;

  const flush = (): void => {
    if (current === null) return;
    const pending = current;
    current = null;
    const lines = [...pending.lines];
    let title = pending.title;
    // A document often puts the number on its own line and the short title on
    // the next one. Without this the title would swallow the whole paragraph.
    if (title === "" && lines.length > 1) title = lines.shift() ?? "";
    if (title === "" && lines.length === 1) title = lines[0] ?? "";
    let body = lines.join(" ").replace(/\s+/gu, " ").trim();
    // A long sentence wrapped at the page's edge is one sentence, not a title
    // and an outcome: "… shows a fee of" and "$85." say nothing apart.
    if (runsOn(title, body)) {
      const [first = "", ...others] = sentencesOf(`${title.trim()} ${body}`);
      title = first;
      body = others.join(" ");
    }
    const raw = `${title.trim()} ${body}`.replace(/\s+/gu, " ").trim();
    if (raw === "") return;
    blocks.push({
      marker: pending.marker,
      kind: pending.kind,
      title: title.trim(),
      body: body === title.trim() ? "" : body,
      page: pending.page,
      section: pending.section,
      raw,
    });
  };

  let seenFirstMarker = false;
  for (const page of pages) {
    const lines = page.text.split(/\r?\n/u);
    for (const [index, rawLine] of lines.entries()) {
      /** The next line that is not blank, which is what a heading introduces. */
      const nextLine = ((): string => {
        for (let ahead = index + 1; ahead < lines.length; ahead += 1) {
          const candidate = lines[ahead] ?? "";
          if (candidate.trim() !== "") return candidate;
        }
        return "";
      })();
      if (rawLine.trim() === "") {
        // A blank line ends a prose paragraph but not a marked item, which may
        // continue after a page break or a spacer line.
        if (current !== null && current.kind === "prose") flush();
        continue;
      }

      const marker = markerOf(rawLine);
      if (marker !== null) {
        // A sub-list belongs to the requirement above it. A numbered or
        // identified marker at the same indent is the next requirement, even
        // where an "Acceptance criteria:" line has opened a sub-list, or item 4
        // of a list would be swallowed by item 3.
        const opensNextItem =
          (marker.kind === "numbered" || marker.kind === "identified") &&
          current !== null &&
          marker.indent <= current.indent;
        const nested =
          current !== null &&
          current.kind !== "prose" &&
          !opensNextItem &&
          (marker.indent > current.indent || current.expectsSubItems);
        if (nested && current !== null) {
          // Acceptance criteria and sub-clauses belong to the requirement they
          // sit under; splitting them out would invent requirements the
          // document never stated.
          current.lines.push(marker.rest);
          continue;
        }
        // "1. Pricing rules" in a document that identifies its requirements
        // elsewhere is a section title, not a requirement: it names no
        // behaviour and states no expectation.
        if (
          conventions.usesIdentified &&
          marker.kind === "numbered" &&
          marker.rest !== "" &&
          !REQUIREMENT_WORDING.test(marker.rest) &&
          marker.rest.split(/\s+/u).length <= 8 &&
          !/[.;?]$/u.test(marker.rest)
        ) {
          flush();
          section = marker.rest;
          continue;
        }
        flush();
        seenFirstMarker = true;
        parentIndent = marker.indent;
        current = {
          marker: marker.marker,
          kind: marker.kind,
          title: marker.rest,
          lines: [],
          page: page.page,
          section,
          indent: marker.indent,
          expectsSubItems: INTRODUCES_SUBITEMS.test(marker.rest),
        };
        continue;
      }

      const heading = headingOf(rawLine, nextLine);
      // A heading that introduces the next marked item ends the item above it.
      // Without this a document's second section title was swallowed into the
      // last requirement of its first section, and every requirement was
      // reported under the first heading in the document.
      if (heading !== null && (current === null || current.kind === "prose" || markerOf(nextLine) !== null)) {
        flush();
        section = heading;
        continue;
      }

      if (current !== null) {
        if (INTRODUCES_SUBITEMS.test(rawLine.trim())) {
          current.expectsSubItems = true;
          continue;
        }
        // In a pasted list each line is its own requirement, but a wrapped
        // paragraph is one. A finished sentence followed by another sentence
        // is two requirements; a line continuing an unfinished one is not.
        const line = rawLine.trim();
        const finished = /[.!?]$/u.test(current.lines.at(-1) ?? current.title);
        if (
          current.kind === "prose" &&
          finished &&
          REQUIREMENT_WORDING.test(line) &&
          line.split(/\s+/u).length >= 4
        ) {
          flush();
          current = {
            marker: "",
            kind: "prose",
            title: line,
            lines: [],
            page: page.page,
            section,
            indent: rawLine.length - line.length,
            expectsSubItems: false,
          };
          continue;
        }
        current.lines.push(line);
        continue;
      }

      // Unmarked prose. In a document that marks its requirements, an
      // unmarked line is narrative — a preface, a page footer, a note — and
      // reading it as a requirement invents items the document never stated.
      // In a document with no markers anywhere, which is what a pasted list
      // looks like, every line that reads like a requirement is one.
      const line = rawLine.trim();
      if (conventions.usesMarkers) {
        // Only text after the document's first marked item can be a
        // requirement that was missed. A preface, a version line or a page
        // footer is not, and listing it would send the reader after nothing.
        if (
          seenFirstMarker &&
          line.split(/\s+/u).length >= 4 &&
          REQUIREMENT_WORDING.test(line) &&
          !/^page \d+( of \d+)?$/iu.test(line)
        ) {
          ambiguousText.push({ page: page.page, text: line });
        }
        continue;
      }
      if (REQUIREMENT_WORDING.test(line) && line.split(/\s+/u).length >= 4) {
        current = {
          marker: "",
          kind: "prose",
          title: line,
          lines: [],
          page: page.page,
          section,
          indent: rawLine.length - line.length,
          expectsSubItems: false,
        };
        continue;
      }
      if (line.split(/\s+/u).length >= 4) ambiguousText.push({ page: page.page, text: line });
    }
    // A marked item may continue onto the next page, so it is not flushed here.
    void parentIndent;
  }
  flush();
  return { blocks, ambiguousText };
}

/** What markers a document actually uses, read before it is split. */
function conventionsOf(pages: readonly PageText[]): {
  usesMarkers: boolean;
  usesIdentified: boolean;
} {
  let usesMarkers = false;
  let usesIdentified = false;
  for (const page of pages) {
    for (const rawLine of page.text.split(/\r?\n/u)) {
      const marker = markerOf(rawLine);
      if (marker === null) continue;
      usesMarkers = true;
      if (marker.kind === "identified") usesIdentified = true;
    }
  }
  return { usesMarkers, usesIdentified };
}

/**
 * Re-reads the classification of a requirement whose wording the reviewer has
 * changed. Editing the text used to leave `support`, `supportReason`,
 * `mandatory`, `feature`, `category` and the thresholds as extraction first
 * read them, so turning "issue a refund" into "show the refund policy" left
 * the requirement flagged as something ShipCheck refuses to do, and adding
 * "must" to a line did not make it mandatory.
 *
 * The identifier, the source spans, the original number and the reviewer's own
 * selection are never touched: those record where the requirement came from and
 * what the reviewer decided, not what the words say.
 */
export function reclassifyRequirement(requirement: Requirement): Requirement {
  const wording = [requirement.text, requirement.expected, requirement.precondition]
    .filter((part) => part.trim() !== "")
    .join(" ");
  const reread = toRequirement(
    {
      marker: requirement.originalNumber,
      kind: requirement.originalNumber === "" ? "prose" : "numbered",
      title: requirement.text,
      body: requirement.expected === requirement.text ? "" : requirement.expected,
      page: requirement.sourceSpans[0]?.page ?? 1,
      section: requirement.section,
      raw: wording,
    },
    requirement.id,
  );
  // An assumption the reviewer wrote themselves is theirs to keep; the ones
  // extraction derived from thresholds are re-derived with the new wording.
  return {
    ...requirement,
    feature: reread.feature,
    category: reread.category,
    constraints: reread.constraints,
    assumptions: reread.assumptions,
    support: reread.support,
    supportReason: reread.supportReason,
    mandatory: reread.mandatory,
    confidence: reread.confidence,
  };
}

/**
 * A stable identifier. The document's own number is kept wherever it gave one,
 * and a repeated number is suffixed rather than overwritten, so two items
 * numbered "1" remain two requirements.
 */
function uniqueId(block: Block, used: Map<string, number>, sequence: number): string {
  const base =
    block.marker === "" || block.kind === "bullet"
      ? `R${String(sequence).padStart(2, "0")}`
      : block.kind === "identified"
        ? block.marker.toUpperCase().replace(/[-_\s]+/gu, "")
        : `R${block.marker.replace(/\./gu, "-").padStart(2, "0")}`;
  const seen = used.get(base) ?? 0;
  used.set(base, seen + 1);
  return seen === 0 ? base : `${base}-${String.fromCharCode(97 + seen)}`;
}

function toRequirement(block: Block, sourceId: string): Requirement {
  const haystack = block.raw.toLowerCase();

  const unsupported = UNSUPPORTED_SIGNALS.find(
    (signal) =>
      signal.words.some((word) => haystack.includes(word)) &&
      !(signal.unless?.test(haystack) === true),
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
    id: sourceId,
    originalNumber: block.marker,
    section: block.section,
    confidence: confidenceOf(block, support),
    sourceSpans: [{ page: block.page, sourceId, text: block.raw }],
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
        ? "ShipCheck could not match this to a behaviour it knows how to observe. Edit the wording, or say what should be visible when it works."
        : ""),
    mandatory: /\bmust\b|\brequired\b|\bshall\b/u.test(haystack),
    selected: unsupported === undefined,
  };
}

/**
 * How sure the reading is, so the reviewer knows where to look first. A marked
 * item with a verb and a classified feature is confident; a prose paragraph
 * that matched nothing is not.
 */
function confidenceOf(block: Block, support: Requirement["support"]): number {
  let score = block.kind === "prose" ? 0.4 : block.kind === "bullet" ? 0.6 : 0.8;
  if (REQUIREMENT_WORDING.test(block.raw)) score += 0.1;
  if (support === "supported") score += 0.1;
  if (support === "ambiguous") score -= 0.1;
  if (block.raw.split(/\s+/u).length < 4) score -= 0.2;
  return Math.max(0.1, Math.min(1, Number(score.toFixed(2))));
}

function categoryOf(haystack: string): Requirement["category"] {
  if (/coupon|discount|delivery|charge|threshold|capped|percent|price|fee/u.test(haystack)) {
    return "business_rules";
  }
  if (/email|valid|invalid|reject|refuse|digits|required field|form field/u.test(haystack)) {
    return "form_validation";
  }
  // Responsive is a layout category, so a layout signal is required. The bare
  // word "mobile" is NOT one: "a mobile number", "the Unlimited mobile tariff",
  // "Corrie Mobile" are about telephony, not screen size, and categorising them
  // as responsive made the engine run them as a no-sideways-overflow layout
  // measurement and pass them on layout alone. "Mobile" counts here only with a
  // screen/view/device/layout sense, and "phone" likewise.
  if (
    /viewport|responsive|screen width|small screen|narrow screen|breakpoint|scrolls? sideways|horizontal scroll|(?:on|at|for|in)\s+(?:a\s+)?(?:mobile|phone|tablet|desktop)\b|mobile\s+(?:screen|view|layout|device|width|breakpoint)|phone\s+(?:screen|view|layout|width)|stacks?\b|wraps?\b|reflows?\b|collapses?\b|fits?\b[^.]*\bscreen/u.test(
      haystack,
    )
  ) {
    return "responsive";
  }
  if (/checkout|place order|journey|end to end|then opens|and then/u.test(haystack)) return "end_to_end";
  return "functional";
}

function firstSentenceWith(body: string, words: readonly string[]): string | null {
  for (const sentence of body.split(/(?<=\.)\s+/u)) {
    const lower = sentence.toLowerCase();
    if (words.some((word) => lower.includes(`${word} `))) return sentence.trim();
  }
  return null;
}

/** Keeps the inclusivity of a threshold exactly as the document wrote it. */
export function findThresholds(text: string): ExtractedThreshold[] {
  const found: ExtractedThreshold[] = [];
  for (const match of text.matchAll(thresholdPattern())) {
    const amountText = match[2];
    if (amountText === undefined) continue;
    const parsed = parseMoney(amountText.replace(/\s/gu, ""));
    if (parsed === null) continue;
    const amount = parsed.money.amount;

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

    const phrase = match[0].trim().replace(/\s+/gu, " ");
    // One boundary per amount in one currency: a document usually states it
    // from both sides, and two currencies are two different rules.
    const stated: ExtractedThreshold["stated"] = inclusive || exclusive ? "qualifying" : "complement";
    const already = found.findIndex(
      (entry) =>
        entry.amount === amount &&
        entry.operator === operator &&
        entry.currency === parsed.money.currency,
    );
    if (already >= 0) {
      // The same line stated from both sides: that the document says outright
      // what happens on the qualifying side is what matters, whichever side it
      // said first.
      const held = found[already];
      if (held !== undefined && held.stated === "complement" && stated === "qualifying") {
        found[already] = { ...held, stated };
      }
      continue;
    }
    found.push({
      amount,
      operator,
      phrase,
      currency: parsed.money.currency,
      ambiguous: parsed.ambiguous,
      stated,
    });
  }
  return found;
}

/**
 * Amounts in any currency ShipCheck reads, with the mark before or after the
 * digits. Marks are tried longest first, so `US$` is never read as a bare `$`.
 */
function thresholdPattern(): RegExp {
  const marks = currencyMarks()
    .map(({ mark }) => mark.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"))
    .join("|");
  // A trailing separator belongs to the sentence, not to the figure: without
  // this, "above ₹999, or above US$25" reads as one threshold instead of two.
  const digits = "[0-9](?:[0-9.,]*[0-9])?";
  const amount = `(?:(?:${marks})\\s?${digits}|${digits}\\s?(?:${marks}))`;
  return new RegExp(
    `(above|over|more than|at least|below|under|less than|from)?\\s*(${amount})\\s*(or more|or above|and above|or less|or below)?`,
    "giu",
  );
}

function describeThreshold(threshold: ExtractedThreshold): string {
  const written = formatMoney({ amount: threshold.amount, currency: threshold.currency });
  const doubt =
    threshold.ambiguous.length > 1
      ? ` The mark could mean ${threshold.ambiguous.join(" or ")}, so the currency was not assumed.`
      : "";
  return threshold.operator === "at_least"
    ? `including ${written} itself${doubt}`
    : `excluding ${written} itself${doubt}`;
}

/**
 * What the document appears to be about. It labels the review screen and
 * nothing else: no capability is withheld on the strength of this guess.
 */
export function suggestDomain(pages: readonly PageText[]): DocumentDomain {
  const haystack = pages
    .map((page) => page.text)
    .join(" ")
    .toLowerCase();
  const score = (words: readonly string[]): number =>
    words.filter((word) => haystack.includes(word)).length;

  const scores: readonly { readonly domain: DocumentDomain; readonly hits: number }[] = [
    { domain: "ecommerce", hits: score(["cart", "checkout", "coupon", "delivery", "catalogue", "price", "product"]) },
    { domain: "jobs", hits: score(["job", "vacancy", "vacancies", "role", "applicant", "recruit", "salary", "hiring"]) },
    { domain: "support", hits: score(["help centre", "help center", "faq", "support article", "knowledge base", "ticket", "policy"]) },
    { domain: "booking", hits: score(["booking", "reserve", "reservation", "itinerary", "check-in", "availability", "departure"]) },
    { domain: "content", hits: score(["article", "course", "lesson", "catalogue entry", "library", "blog", "publication", "episode"]) },
  ];

  const best = [...scores].sort((left, right) => right.hits - left.hits)[0];
  return best !== undefined && best.hits >= 3 ? best.domain : "general";
}
