import type { ProductCard } from "@shipcheck/core";

/**
 * What a page says about itself beyond its text and its controls: the products
 * it states in structured data, the currency marks it uses, whether it is still
 * working, and the headings, messages and disabled controls a reader needs.
 *
 * Everything here is page content and is treated as untrusted: every value is
 * trimmed and capped, nothing is executed, and no markup is kept.
 */
export interface PageExtras {
  readonly repeatedGroups: string[][];
  readonly cards: ProductCard[];
  readonly currencyMarks: string[];
  readonly busy: boolean;
  readonly documentState: string;
  readonly headings: string[];
  readonly messages: string[];
  readonly disabledControls: string[];
}

const PRICE =
  /(?:(?:US\$|CA\$|AU\$|C\$|A\$|[₹$€£¥]|\b(?:INR|USD|EUR|GBP|AED|CAD|AUD|JPY|Rs\.?|Dhs\.?)\b)[\s\u00a0]*[-+]?\d[\d.,]*)|(?:[-+]?\d[\d.,]*[\s\u00a0]*(?:US\$|CA\$|AU\$|C\$|A\$|[₹$€£¥]|\b(?:INR|USD|EUR|GBP|AED|CAD|AUD|JPY)\b))/i;
const MARKS = /US\$|CA\$|AU\$|C\$|A\$|[₹$€£¥]|\b(?:INR|USD|EUR|GBP|AED|CAD|AUD|JPY|Rs\.?|Dhs\.?)\b/gi;
const BUSY_SELECTOR =
  "[aria-busy='true'], [role='progressbar'], [class*='spinner' i], [class*='loading' i], [data-loading='true']";
const MESSAGE_SELECTOR =
  "[role='alert'], [role='status'], [aria-live], [class*='error' i], [class*='invalid' i], [class*='message' i]";
const DISABLED_SELECTOR =
  "button[disabled], input[disabled], select[disabled], textarea[disabled], [aria-disabled='true']";
const HEADING_SELECTOR = "h1, h2, h3, h4, h5, h6, [role='heading']";

const capped = (value: string, length = 120): string => value.trim().slice(0, length);

/** schema.org names and plain English both reduce to the same three answers. */
export function availabilityFrom(value: string | undefined): "in_stock" | "out_of_stock" | "unknown" | undefined {
  if (value === undefined || value.trim() === "") return undefined;
  if (/out\s?of\s?stock|sold\s?out|unavailable|discontinued|backorder/i.test(value)) return "out_of_stock";
  if (/in\s?stock|instock|available|limited|preorder/i.test(value)) return "in_stock";
  return "unknown";
}

/**
 * How much structure a card really holds. An illustration can be a hundred SVG
 * nodes and says nothing about whether the thing around it is a product.
 */
function countStructure(element: HTMLElement): number {
  return element.querySelectorAll("*:not(svg):not(svg *):not(path):not(g)").length;
}

function seen(element: HTMLElement): boolean {
  return element.offsetParent !== null || element.ownerDocument.body === element;
}

function textOf(element: HTMLElement): string {
  return element.innerText ?? element.textContent ?? "";
}

function nameOf(element: HTMLElement): string {
  const label = element.getAttribute("aria-label");
  if (label !== null) return capped(label);
  return capped(textOf(element));
}

const STRUCK_SELECTOR = "del, s, strike, [class*='was' i], [class*='old' i], [class*='strike' i], [class*='original' i]";

/**
 * The two figures a discounted card shows: what it costs now, and what it is
 * said to have cost. A struck-through figure is never the selling price.
 */
function pricesIn(element: HTMLElement): { readonly now: string | null; readonly was: string | null } {
  const struck = new Set<string>();
  for (const node of element.querySelectorAll<HTMLElement>(STRUCK_SELECTOR)) {
    const found = PRICE.exec(textOf(node));
    if (found !== null) struck.add(capped(found[0], 40));
  }
  const view = element.ownerDocument.defaultView;
  if (view !== null) {
    for (const node of element.querySelectorAll<HTMLElement>("*")) {
      if (!/line-through/.test(view.getComputedStyle(node).textDecorationLine)) continue;
      const found = PRICE.exec(textOf(node));
      if (found !== null) struck.add(capped(found[0], 40));
    }
  }
  const all = [...textOf(element).matchAll(new RegExp(PRICE, "gi"))].map((found) => capped(found[0], 40));
  return {
    now: all.find((price) => !struck.has(price)) ?? null,
    was: all.find((price) => struck.has(price)) ?? null,
  };
}

function priceIn(element: HTMLElement): string | null {
  return pricesIn(element).now;
}

function nearestControl(element: HTMLElement): string | undefined {
  const own = element.querySelector<HTMLElement>("button, [role='button'], a[href]");
  if (own !== null) return nameOf(own);
  const sibling = element.parentElement?.querySelector<HTMLElement>("button, [role='button']");
  return sibling === null || sibling === undefined ? undefined : nameOf(sibling);
}

/** Products the page states in JSON-LD, however they are nested. */
function statedProducts(document_: Document): ProductCard[] {
  const found: ProductCard[] = [];
  for (const script of document_.querySelectorAll("script[type='application/ld+json']")) {
    const raw = script.textContent ?? "";
    if (raw.length > 200_000) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      continue;
    }
    const queue: unknown[] = [parsed];
    let steps = 0;
    while (queue.length > 0 && steps < 500) {
      steps += 1;
      const node = queue.shift();
      if (Array.isArray(node)) {
        queue.push(...node);
        continue;
      }
      if (node === null || typeof node !== "object") continue;
      const record = node as Record<string, unknown>;
      for (const key of ["@graph", "itemListElement", "item", "mainEntity", "hasPart"]) {
        if (key in record) queue.push(record[key]);
      }
      const type = record["@type"];
      const types = Array.isArray(type) ? type : [type];
      if (!types.some((entry) => typeof entry === "string" && /product/i.test(entry))) continue;
      const offers = record["offers"];
      const offer = (Array.isArray(offers) ? offers[0] : offers) as Record<string, unknown> | undefined;
      const price = offer?.["price"] ?? record["price"];
      const currency = offer?.["priceCurrency"] ?? record["priceCurrency"];
      const availability = offer?.["availability"] ?? record["availability"];
      const name = record["name"];
      if (typeof name !== "string" || name.trim() === "") continue;
      found.push({
        name: capped(name),
        ...(price === undefined || price === null
          ? {}
          : { priceText: capped(`${typeof currency === "string" ? currency : ""} ${String(price)}`.trim(), 40) }),
        ...(typeof availability === "string" && availabilityFrom(availability) !== undefined
          ? { availability: availabilityFrom(availability) as "in_stock" | "out_of_stock" | "unknown" }
          : {}),
        source: "jsonld",
      });
    }
  }
  return found;
}

/** Products marked up on the elements themselves. */
function microdataProducts(document_: Document): ProductCard[] {
  return [...document_.querySelectorAll<HTMLElement>("[itemtype*='Product' i]")]
    .map((scope) => {
      const value = (property: string): string | undefined => {
        const node = scope.querySelector<HTMLElement>(`[itemprop='${property}']`);
        if (node === null) return undefined;
        const content = node.getAttribute("content");
        const read = capped(content ?? textOf(node), 60);
        return read === "" ? undefined : read;
      };
      const name = value("name");
      const price = value("price");
      const currency = value("priceCurrency");
      const availability = availabilityFrom(value("availability"));
      const control = nearestControl(scope);
      return {
        name: name ?? "",
        ...(price === undefined ? {} : { priceText: capped(`${currency ?? ""} ${price}`.trim(), 40) }),
        ...(availability === undefined ? {} : { availability }),
        ...(control === undefined ? {} : { controlName: control }),
        source: "microdata" as const,
      };
    })
    .filter((entry) => entry.name !== "");
}

/** Anything shaped like a product card, named or merely repeated. */
function shapedProducts(document_: Document): ProductCard[] {
  const named = [
    ...document_.querySelectorAll<HTMLElement>(
      "[class*='product' i], [data-product], [data-testid*='product' i], article, li[class*='item' i]",
    ),
  ].filter((element) => seen(element) && countStructure(element) < 60);

  const groups = new Map<string, HTMLElement[]>();
  for (const element of document_.querySelectorAll<HTMLElement>("li, article, tr, div")) {
    if (!seen(element)) continue;
    if (countStructure(element) > 40) continue;
    if (priceIn(element) === null) continue;
    const parent = element.parentElement;
    if (parent === null) continue;
    const key = `${parent.tagName}|${element.tagName}|${element.className.slice(0, 40)}`;
    const bucket = groups.get(key) ?? [];
    bucket.push(element);
    groups.set(key, bucket);
  }
  const repeated: HTMLElement[] = [];
  for (const bucket of groups.values()) {
    if (bucket.length >= 2) repeated.push(...bucket);
  }

  const furniture = new Set<string>();
  for (const control of document_.querySelectorAll<HTMLElement>("button, [role='button'], select, input")) {
    const name = nameOf(control);
    if (name !== "") furniture.add(name);
  }

  const read = (elements: readonly HTMLElement[], source: "container" | "card"): ProductCard[] =>
    elements
      .map((element) => {
        const heading = element.querySelector<HTMLElement>(
          `${HEADING_SELECTOR}, [class*='title' i], [class*='name' i]`,
        );
        const { now: price, was } = pricesIn(element);
        const control = nearestControl(element);
        // A row carries no heading: the name is then the first piece of its own
        // text that is neither the price nor a control.
        const fallback = textOf(element)
          .split(/[\n\t]+/u)
          .map((line) => line.trim())
          .find(
            (line) =>
              line !== "" && line.length < 70 && line !== price && !PRICE.test(line) && !furniture.has(line),
          );
        return {
          name: heading === null ? (fallback ?? "") : capped(textOf(heading)),
          ...(price === null ? {} : { priceText: price }),
          ...(was === null ? {} : { originalPriceText: was }),
          ...(control === undefined ? {} : { controlName: control }),
          source,
        };
      })
      .filter((entry) => entry.name !== "" && entry.priceText !== undefined);

  return [...read(named, "container"), ...read(repeated, "card")];
}

/**
 * Groups of repeated siblings the page shows: a result list, a catalogue, a set
 * of cards. A search or a filter is judged against these items rather than
 * against the page's whole text, which holds the query that was just typed.
 */
function repeatedGroupsOf(document_: Document): string[][] {
  const groups = new Map<string, string[]>();
  for (const element of document_.querySelectorAll<HTMLElement>("li, tr, article, div, section, p")) {
    if (!seen(element)) continue;
    const own = capped(textOf(element), 200);
    if (own === "") continue;
    const parent = element.parentElement;
    if (parent === null) continue;
    if (countStructure(element) > 40) continue;
    const key = `${parent.tagName}|${String(parent.className).slice(0, 30)}|${element.tagName}|${element.className.slice(0, 30)}`;
    const bucket = groups.get(key) ?? [];
    if (bucket.length < 60) bucket.push(own);
    groups.set(key, bucket);
  }
  return [...groups.values()]
    .filter((items) => items.length >= 2)
    .sort((a, b) => b.length - a.length)
    .slice(0, 8);
}

export function readPageExtras(document_: Document): PageExtras {
  const body = document_.body;
  const text = body === null ? "" : textOf(body);
  const marks = new Set<string>();
  for (const found of text.matchAll(MARKS)) {
    marks.add(found[0].toLowerCase());
    if (marks.size >= 8) break;
  }
  return {
    repeatedGroups: repeatedGroupsOf(document_),
    cards: [...statedProducts(document_), ...microdataProducts(document_), ...shapedProducts(document_)].slice(0, 120),
    currencyMarks: [...marks],
    busy:
      [...document_.querySelectorAll<HTMLElement>(BUSY_SELECTOR)].filter(seen).length > 0 ||
      body?.getAttribute("aria-busy") === "true",
    documentState: document_.readyState,
    headings: [...document_.querySelectorAll<HTMLElement>(HEADING_SELECTOR)]
      .filter(seen)
      .map((element) => capped(textOf(element)))
      .filter((name) => name !== "")
      .slice(0, 30),
    messages: [...document_.querySelectorAll<HTMLElement>(MESSAGE_SELECTOR)]
      .filter((element) => seen(element) && textOf(element).trim() !== "")
      .map((element) => capped(textOf(element), 200))
      .slice(0, 20),
    disabledControls: [...document_.querySelectorAll<HTMLElement>(DISABLED_SELECTOR)]
      .map((element) => nameOf(element))
      .filter((name) => name !== "")
      .slice(0, 30),
  };
}

/** The cheap reading that decides whether a page has stopped changing. */
export function readinessDigest(document_: Document): { readonly state: string; readonly loading: number; readonly signature: string } {
  const text = document_.body === null ? "" : textOf(document_.body);
  const loading = [...document_.querySelectorAll<HTMLElement>(BUSY_SELECTOR)].filter(seen).length;
  const elements = document_.querySelectorAll("button, a, input, select, img, li, article").length;
  return {
    state: document_.readyState,
    loading,
    signature: `${document_.readyState}|${String(text.length)}|${String(elements)}`,
  };
}
