import type { Observation, ProductCard } from "./contracts.js";
import {
  CURRENCIES,
  CURRENCY_CODES,
  parseMoney,
  type CurrencyCode,
  type Money,
} from "./money.js";

/**
 * Where a product came from, best first. Structure a site publishes about
 * itself is believed before prose that happens to look like a product.
 */
export type ProductProvenance = "jsonld" | "microdata" | "container" | "card" | "text";

const PROVENANCE_CONFIDENCE: Readonly<Record<ProductProvenance, number>> = {
  jsonld: 0.95,
  microdata: 0.9,
  container: 0.8,
  card: 0.7,
  text: 0.5,
};

/** One product the page is really offering, with how it came to be known. */
export interface CatalogueProduct {
  readonly name: string;
  /** Null where a price is shown nowhere: a product with no price, not a free one. */
  readonly price: Money | null;
  /** A "was" price, where the page shows the product as discounted. */
  readonly originalPrice: Money | null;
  /** Null where the page says nothing about stock. */
  readonly available: boolean | null;
  readonly variants: readonly string[];
  /** The control that adds it, where one could be tied to it. */
  readonly controlName: string | null;
  readonly provenance: ProductProvenance;
  readonly confidence: number;
  /** Set where this product's own price carried more than one possible currency. */
  readonly ambiguousCurrency: readonly CurrencyCode[];
  /** Set where the page showed several prices and none was clearly the selling one. */
  readonly priceAmbiguous: boolean;
}

export interface CatalogueReading {
  readonly products: readonly CatalogueProduct[];
  /** The currency the catalogue is priced in, where one can be established. */
  readonly currency: CurrencyCode | null;
  /** Every currency the page's marks could have meant, when the mark is shared. */
  readonly currencyAmbiguous: readonly CurrencyCode[];
  readonly provenance: ProductProvenance | "none";
  readonly confidence: number;
  readonly notes: readonly string[];
}

/** Lines that are a total, a charge or a saving, never a product's own price. */
const LEDGER_WORDS =
  /\b(sub\s?total|total|order total|grand total|shipping|delivery|carriage|postage|tax|vat|gst|saving|savings|discount|coupon|promo|credit|balance|due|paid|fee|charge|handling|goods)\b/iu;

/** Wording a shop uses for a price that is not what you would pay today. */
const WAS_WORDS = /\b(was|rrp|list price|mrp|original|before)\b/iu;

const EMPTY: CatalogueReading = {
  products: [],
  currency: null,
  currencyAmbiguous: [],
  provenance: "none",
  confidence: 0,
  notes: [],
};

/**
 * Reads what the page is selling, in layers: the structure a site publishes
 * about itself first, then its repeated components, then — only where neither
 * exists — the page's own text. Nothing is invented: a product with no price
 * is reported with none, and a figure that cannot be told apart from a total
 * is left out rather than guessed at.
 */
export function readCatalogue(
  observation: Observation,
  hint?: CurrencyCode,
  prefer?: "structure" | "text",
): CatalogueReading {
  const notes: string[] = [];
  const marks = observation.currencyMarks ?? [];
  const hinted = hint ?? currencyFromMarks(marks).currency ?? undefined;

  // A pass that has already failed on the page's structured data reads its
  // words instead, which is a genuinely different way of looking at it.
  const structured = prefer === "text" ? EMPTY : readCards(observation, hinted, notes);
  const reading = structured.products.length > 0 ? structured : readText(observation, hinted, notes);
  if (reading.products.length === 0) return { ...EMPTY, notes };

  const currencies = new Set(
    reading.products.map((product) => product.price?.currency).filter((code): code is CurrencyCode => code !== undefined),
  );
  if (currencies.size > 1) {
    notes.push(
      `This page prices products in ${[...currencies].join(" and ")}. ShipCheck never converts between currencies, so figures from different ones are never compared.`,
    );
  }
  const fromMarks = currencyFromMarks(marks);
  const currency = [...currencies][0] ?? fromMarks.currency;
  const ambiguous = reading.products.find((product) => product.ambiguousCurrency.length > 1)?.ambiguousCurrency ?? fromMarks.ambiguous;
  if (ambiguous.length > 1) {
    notes.push(
      `The prices are written with a mark shared by ${ambiguous.join(", ")}, so the currency itself is not certain from the page alone.`,
    );
  }

  return {
    products: reading.products,
    currency: currency ?? null,
    currencyAmbiguous: ambiguous,
    provenance: reading.provenance,
    confidence: reading.confidence,
    notes: [...notes, ...reading.notes],
  };
}

/** The products as the adapter read them from the page's own structure. */
function readCards(
  observation: Observation,
  hint: CurrencyCode | undefined,
  notes: string[],
): CatalogueReading {
  const cards = observation.cards ?? [];
  if (cards.length === 0) return EMPTY;

  const text = observation.visibleText.toLowerCase();
  const names = new Set(observation.roles.map((entry) => entry.name.toLowerCase()));
  const kept: CatalogueProduct[] = [];
  let dropped = 0;

  for (const card of cards) {
    const name = card.name.trim();
    if (name === "") continue;
    // A subtotal, a delivery charge or a tax line looks exactly like a product
    // with a price. It is excluded by what it is called, in every layer.
    if (LEDGER_WORDS.test(name)) continue;
    // Structured data is a claim about the page, so it is checked against the
    // page: a product nobody can see is not one this run may act on.
    const visible = text.includes(name.toLowerCase()) || names.has(name.toLowerCase());
    if (!visible) {
      dropped += 1;
      continue;
    }
    const price = card.priceText === undefined ? null : parseMoney(card.priceText, hint);
    const original =
      card.originalPriceText === undefined ? null : parseMoney(card.originalPriceText, hint);
    kept.push({
      name,
      price: price?.money ?? null,
      originalPrice: original?.money ?? null,
      available: availabilityOf(card),
      variants: card.variants ?? [],
      controlName: card.controlName ?? null,
      provenance: card.source,
      confidence: PROVENANCE_CONFIDENCE[card.source],
      ambiguousCurrency: price?.ambiguous ?? [],
      priceAmbiguous: false,
    });
  }
  if (dropped > 0) {
    notes.push(
      `${String(dropped)} product${dropped === 1 ? "" : "s"} described in the page's data could not be found on the page itself, so ${dropped === 1 ? "it was" : "they were"} left out.`,
    );
  }
  const merged = mergeDuplicates(kept, notes);
  if (merged.length === 0) return EMPTY;
  const best = merged.reduce<ProductProvenance>(
    (strongest, product) =>
      PROVENANCE_CONFIDENCE[product.provenance] > PROVENANCE_CONFIDENCE[strongest]
        ? product.provenance
        : strongest,
    "text",
  );
  return {
    products: merged,
    currency: null,
    currencyAmbiguous: [],
    provenance: best,
    confidence: Math.max(...merged.map((product) => product.confidence)),
    notes: [],
  };
}

/**
 * The page's own words, for a site that publishes no structure at all: a line
 * that reads like a name, followed closely by a line that reads like a price.
 * Totals, charges and savings are excluded by their labels rather than by
 * their shape, because a delivery charge looks exactly like a price.
 */
function readText(
  observation: Observation,
  hint: CurrencyCode | undefined,
  notes: string[],
): CatalogueReading {
  const lines = observation.visibleText.split("\n").map((line) => line.trim());
  // Everything a person can press, type into or choose is furniture, not a
  // product: a card is often a button, but "Add to cart" never is one.
  const furniture = new Set<string>();
  for (const control of observation.controls) {
    furniture.add(control.name);
    for (const option of control.options) furniture.add(option);
  }
  // A button's label is furniture when it is an action the page repeats once
  // per product — "Add to cart" on every card. A name that appears on exactly
  // one control is as likely to be the product itself, since many shops put the
  // product's name in the link or button that opens it.
  const pressCounts = new Map<string, number>();
  for (const entry of observation.roles) {
    if (entry.role !== "button" && entry.role !== "link") continue;
    pressCounts.set(entry.name, (pressCounts.get(entry.name) ?? 0) + 1);
  }
  for (const [name, count] of pressCounts) {
    if (count > 1) furniture.add(name);
  }

  const products: CatalogueProduct[] = [];
  let pending: { name: string; at: number } | null = null;
  // Blank lines are how a page breathes, not how far apart two facts are, so
  // only the lines that say something are counted towards the distance between
  // a product's name and its price.
  let seq = -1;

  for (const line of lines) {
    if (line === "") continue;
    seq += 1;
    const index = seq;
    const money = priceOf(line, hint);
    if (money !== null) {
      // A figure on a labelled ledger line belongs to the ledger, not to a
      // product, however much it looks like a price.
      if (LEDGER_WORDS.test(line)) {
        pending = null;
        continue;
      }
      if (pending !== null && index - pending.at <= 3) {
        products.push({
          name: pending.name,
          price: money.money,
          originalPrice: null,
          available: null,
          variants: [],
          controlName: null,
          provenance: "text",
          confidence: PROVENANCE_CONFIDENCE.text,
          ambiguousCurrency: money.ambiguous,
          priceAmbiguous: false,
        });
        pending = null;
      }
      continue;
    }
    if (isNameLine(line, furniture)) pending = { name: line, at: index };
  }

  const merged = mergeDuplicates(products, notes);
  if (merged.length === 0) return EMPTY;
  return {
    products: merged,
    currency: null,
    currencyAmbiguous: [],
    provenance: "text",
    confidence: PROVENANCE_CONFIDENCE.text,
    notes: [],
  };
}

/** A line that could be a product's name, whatever case the shop writes in. */
function isNameLine(line: string, furniture: ReadonlySet<string>): boolean {
  if (line.length < 3 || line.length > 70) return false;
  if (furniture.has(line)) return false;
  // A line that is itself an amount is never a name, whichever way it is signed.
  if (parseMoney(line) !== null) return false;
  if (LEDGER_WORDS.test(line)) return false;
  if (WAS_WORDS.test(line)) return false;
  if (/[:;]$/u.test(line)) return false;
  if (line.split(/\s+/u).length > 8) return false;
  // Any script, any capitalisation, but it has to read as words rather than as
  // a figure or a bare label like "—".
  return /[\p{L}\p{N}]/u.test(line) && !/^\p{P}+$/u.test(line);
}

/** A price only where the line really is one: a mark, or a hinted bare figure. */
function priceOf(line: string, hint: CurrencyCode | undefined) {
  const trimmed = line.trim();
  if (!/\d/u.test(trimmed)) return null;
  // With a mark, the figure stands on its own anywhere on the line.
  const direct = parseMoney(trimmed, undefined);
  if (direct !== null) return direct;
  // A bare figure is a price only where the rest of the page said which
  // currency it is in, and only when the line is nothing but the figure.
  if (hint !== undefined && /^-?[\d.,\u00a0\u202f ]+$/u.test(trimmed)) {
    return parseMoney(trimmed, hint);
  }
  return null;
}

function availabilityOf(card: ProductCard): boolean | null {
  if (card.availability === undefined || card.availability === "unknown") return null;
  return card.availability === "in_stock";
}

/**
 * The same product listed twice is one product. Where two listings disagree on
 * the price, the page is showing a discount or a variant, so the lower figure
 * is what a cart would charge and the higher one is kept beside it; where
 * neither can be told apart, the product is marked as having several prices
 * rather than having one picked for it.
 */
function mergeDuplicates(
  products: readonly CatalogueProduct[],
  notes: string[],
): CatalogueProduct[] {
  const byName = new Map<string, CatalogueProduct>();
  let duplicates = 0;
  for (const product of products) {
    const key = product.name.toLowerCase();
    const found = byName.get(key);
    if (found === undefined) {
      byName.set(key, product);
      continue;
    }
    duplicates += 1;
    byName.set(key, combine(found, product));
  }
  if (duplicates > 0) {
    notes.push(
      `${String(duplicates)} product${duplicates === 1 ? " was" : "s were"} listed more than once; each is counted once.`,
    );
  }
  return [...byName.values()];
}

function combine(a: CatalogueProduct, b: CatalogueProduct): CatalogueProduct {
  const stronger = PROVENANCE_CONFIDENCE[a.provenance] >= PROVENANCE_CONFIDENCE[b.provenance] ? a : b;
  const prices = [a.price, b.price].filter((price): price is Money => price !== null);
  if (prices.length < 2) return { ...stronger, price: prices[0] ?? null };
  const [first, second] = prices as [Money, Money];
  if (first.currency !== second.currency) {
    return { ...stronger, priceAmbiguous: true };
  }
  if (first.amount === second.amount) return stronger;
  const low = first.amount < second.amount ? first : second;
  const high = first.amount < second.amount ? second : first;
  // A struck-through price the adapter already named is kept as it was; two
  // bare figures for one product are a discount as far as a cart is concerned.
  return {
    ...stronger,
    price: low,
    originalPrice: stronger.originalPrice ?? high,
    priceAmbiguous: stronger.originalPrice === null && stronger.provenance === "text",
  };
}

/** What the marks on the page say about its currency, ambiguity included. */
export function currencyFromMarks(marks: readonly string[]): {
  readonly currency: CurrencyCode | null;
  readonly ambiguous: readonly CurrencyCode[];
} {
  const seen = new Set<string>(marks.map((mark) => mark.trim().toLowerCase()).filter((mark) => mark !== ""));
  if (seen.size === 0) return { currency: null, ambiguous: [] };
  const named: CurrencyCode[] = [];
  for (const code of CURRENCY_CODES) {
    for (const mark of CURRENCIES[code].marks) {
      if (seen.has(mark)) {
        named.push(code);
        break;
      }
    }
  }
  // A shared mark names every currency that uses it, and that is the answer:
  // a dollar sign is not evidence of one country's dollar over another's.
  if (seen.has("$") && !seen.has("us$") && !seen.has("usd")) {
    return { currency: named[0] ?? "USD", ambiguous: ["USD", "CAD", "AUD"] };
  }
  const unique = [...new Set(named)];
  return { currency: unique[0] ?? null, ambiguous: unique.length > 1 ? unique : [] };
}

/* ----------------------------------------------------------------------- */

/**
 * What is known about whether the whole catalogue was seen.
 *
 * - `complete`: the page settled, every product it lists was read with a
 *   price, and nothing on it offers more.
 * - `partial`: the page itself says there is more — another page, a load-more
 *   control, a reported total above what is listed, or a filter in force.
 * - `unknown`: the reading cannot be trusted either way, because the page was
 *   still arriving or nothing could be read from it.
 *
 * Only `complete` can support a statement about what a shop cannot do.
 */
export type CatalogueCompleteness = "complete" | "partial" | "unknown";

export interface CompletenessFinding {
  readonly state: CatalogueCompleteness;
  /** Why, in the words the report prints. Empty where the catalogue is whole. */
  readonly reason: string;
}

/** Controls that offer more of the catalogue than is on the page right now. */
const MORE_WORDS =
  /^(load|show|see|view)\s+(more|all|\d+\s+more)|^more\b|^next(\s+(page|results?|products?))?$|^page\s*\d+$|^\d+$|\u203a|\u00bb|→/iu;

/** Wording that reports how many products there are in total. */
const TOTAL_WORDS =
  /\b(?:of|out\s+of|from)\s+([0-9][0-9,]*)\s+(?:items?|results?|products?|matches)\b|\b([0-9][0-9,]*)\s+(?:items?|results?|products?|matches)\b/iu;

/** A chooser that changes the order of the catalogue, not its membership. */
const ORDERING_WORDS = /\b(sort|order\s*by|arrange|ranking|relevance)\b/iu;

/** A chooser value that means "no filter is in force". */
const UNFILTERED = /^(all|everything|any|none|default|-+|choose|select)\b/iu;

/**
 * Weighs the page's own evidence about whether its catalogue was seen whole.
 * Nothing here is about a particular shop: it reads the controls a page shows,
 * the count it reports and the state of the reading itself.
 */
export function assessCompleteness(
  observation: Observation,
  reading: CatalogueReading,
  options: { readonly settled?: boolean } = {},
): CompletenessFinding {
  if (options.settled === false) {
    return { state: "unknown", reason: "the page was still loading when it was read" };
  }
  if (reading.products.length === 0) {
    return { state: "unknown", reason: "no products could be read from the page" };
  }

  // Something on the page offers more products than it is showing.
  const more = observation.roles.find(
    (role) =>
      (role.role === "button" || role.role === "link") &&
      MORE_WORDS.test(role.name.trim()) &&
      !(observation.disabledControls ?? []).includes(role.name),
  );
  if (more !== undefined) {
    return {
      state: "partial",
      reason: `the page offers “${more.name.trim()}”, so it is showing only part of the catalogue`,
    };
  }

  // The page says how many products there are, and is showing fewer.
  const match = TOTAL_WORDS.exec(observation.visibleText);
  const reported = Number.parseInt((match?.[1] ?? match?.[2] ?? "").replace(/,/g, ""), 10);
  if (Number.isSafeInteger(reported) && reported > reading.products.length) {
    return {
      state: "partial",
      reason:
        `the page reports ${String(reported)} products and ${String(reading.products.length)} ` +
        `could be read from it`,
    };
  }

  // A filter or a category choice is in force, so other products are hidden.
  const narrowed = observation.controls.find(
    (control) =>
      (control.role === "combobox" || control.role === "listbox") &&
      // A sort order hides nothing, so it leaves the catalogue whole.
      !ORDERING_WORDS.test(`${control.name} ${control.value}`) &&
      control.value.trim() !== "" &&
      !UNFILTERED.test(control.value.trim()) &&
      control.options.length > 1,
  );
  if (narrowed !== undefined) {
    return {
      state: "partial",
      reason:
        `“${narrowed.name.trim()}” is set to “${narrowed.value.trim()}”, so the catalogue is filtered`,
    };
  }

  // Products were read but some of them carry no price at all.
  const unpriced = reading.products.filter((product) => product.price === null).length;
  if (unpriced > 0) {
    return {
      state: "partial",
      reason:
        `${String(unpriced)} of the ${String(reading.products.length)} products read showed no price`,
    };
  }

  return { state: "complete", reason: "" };
}
