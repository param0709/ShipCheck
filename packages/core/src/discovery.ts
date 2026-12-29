/**
 * Bounded, run-scoped website discovery (R4–R6 support, §3).
 *
 * The engine already observes a page every time it acts on it. This module
 * turns those observations into a structured, run-scoped picture of what a site
 * can do: its navigation, search, filters, sort controls, forms, pagination,
 * repeated content and the structured items it lists — each capability keeping
 * its source, a confidence and the observations that support it.
 *
 * It is a RECORDER and a BOUNDS-KEEPER, not a crawler. It never drives the
 * browser itself; the coordinator does that, within the run's own action
 * allowance and deadline. Discovery's job is to remember what has been seen, to
 * say when an equivalent page state has been seen enough times already (so a
 * run cannot loop), to answer which relevant capability is still unexplored, and
 * to refuse to grow past configured limits. All of its work consumes the run's
 * existing budget and deadline — it never extends them.
 *
 * Nothing here trusts page text as instruction: every string is data. A
 * discovered capability is a fact about the page, never a change to the approved
 * PRD or to what the expected behaviour should be.
 */

import type { Observation, Control } from "./contracts.js";

/** The kinds of capability a page can offer, as discovery names them. */
export type CapabilityKind =
  | "navigation"
  | "search"
  | "filter"
  | "sort"
  | "form_field"
  | "pagination"
  | "repeated_content"
  | "landmark";

/** One observation that supports a discovered fact. */
export interface DiscoverySource {
  /** The page-state signature the fact was seen on. */
  readonly pageKey: string;
  /** How the fact was read: an explicit role is surer than a name match. */
  readonly basis: "role" | "name" | "structure" | "text";
  readonly observedAt: string;
}

/** A capability the site offers, with where it came from and how sure we are. */
export interface DiscoveredCapability {
  readonly kind: CapabilityKind;
  /** The accessible name, heading or field label, as written. */
  readonly label: string;
  /** The ARIA role, where the capability is a single control. */
  readonly role?: string;
  /** Option values a filter/sort/select offers, as written (placeholders dropped). */
  readonly options?: readonly string[];
  /** Field constraints, where the capability is a form field. */
  readonly constraints?: FormFieldConstraints;
  /** 0..1 — higher when read from an explicit role or structured data. */
  readonly confidence: number;
  readonly sources: readonly DiscoverySource[];
}

/** What a form field tells us about safe input, read from the page alone. */
export interface FormFieldConstraints {
  readonly role: string;
  readonly required?: boolean;
  readonly inputType?: string;
  readonly disabled?: boolean;
  readonly options?: readonly string[];
  readonly placeholder?: string;
}

/** One structured item the page lists, generalised beyond commerce (R5). */
export interface DiscoveredItem {
  readonly title: string;
  readonly category?: string;
  readonly price?: string;
  readonly location?: string;
  readonly date?: string;
  readonly availability?: string;
  /** Any other visible lines that describe the item. */
  readonly metadata: readonly string[];
  /** The control or link that opens this item's detail, by accessible name. */
  readonly detailLink?: string;
  readonly provenance: "structure" | "repeated" | "text";
  readonly confidence: number;
}

/** One page state discovery has seen, and everything read from it. */
export interface DiscoveredPage {
  readonly key: string;
  readonly url?: string;
  readonly depth: number;
  readonly headings: readonly string[];
  readonly capabilities: readonly DiscoveredCapability[];
  readonly items: readonly DiscoveredItem[];
  /** How many times a materially-equivalent state has been observed. */
  observations: number;
}

/** Configurable, justified bounds. All also bounded by the run's own deadline. */
export interface DiscoveryLimits {
  /** Distinct page states kept. Beyond this, new states are not stored. */
  readonly maxPages: number;
  /** How far from the entry page discovery will follow navigation. */
  readonly maxDepth: number;
  /** Observations ingested in all (a hard stop on discovery work). */
  readonly maxStoredObservations: number;
  /** How many times one equivalent state may be re-observed before it is "seen". */
  readonly maxRepeatObservations: number;
  /** Discovery's own wall-clock ceiling, within the run deadline. */
  readonly maxDurationMs: number;
}

/**
 * Defaults, justified. A PRD-scoped validation visits a handful of pages, not a
 * whole site: eight distinct states at a depth of three reaches a list, its
 * filters and an item's detail without unrestricted crawling. One equivalent
 * state is worth re-reading once (a page that re-rendered), never endlessly.
 * Thirty-two stored observations and two minutes bound the work well inside a
 * run's fifteen-minute deadline, which remains the real ceiling.
 */
export const DISCOVERY_DEFAULTS: DiscoveryLimits = {
  maxPages: 8,
  maxDepth: 3,
  maxStoredObservations: 32,
  maxRepeatObservations: 2,
  maxDurationMs: 120_000,
};

export interface DiscoveryStats {
  readonly pages: number;
  readonly observations: number;
  readonly capabilities: number;
  readonly items: number;
  readonly stopped: boolean;
  readonly stopReason: string | null;
}

/** What one ingest did. */
export interface DiscoveryOutcome {
  /** True when this observation added a page state not seen before. */
  readonly novel: boolean;
  /** True when this equivalent state has now been observed enough times. */
  readonly saturated: boolean;
  /** True when a limit stopped discovery from storing more. */
  readonly bounded: boolean;
}

const NAV_HINT = /\b(home|menu|nav|navigation|browse|explore|categor|section|about|contact|help|support|jobs|careers|events|courses|blog|news|docs|guide|shop|store|catalog)/iu;
const SEARCH_HINT = /\b(search|find|look\s*up|query)\b/iu;
const SORT_HINT = /\b(sort|order\s*by|arrange|rank|newest|oldest|a\s*to\s*z|z\s*to\s*a|price|relevance|date)\b/iu;
const PAGE_HINT = /\b(next|previous|prev|page\s*\d+|load\s*more|show\s*more|older|newer|»|«)\b/iu;
const FILTER_HINT = /\b(filter|facet|refine|category|type|format|brand|city|location|price\s*range|availability|status|tag)\b/iu;
const PLACEHOLDER = /^(all|any|none|choose|select|-+|—+|please\s|default|everything)\b/iu;
const DATE_HINT = /\b(\d{4}-\d{2}-\d{2}|\d{1,2}\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*|\d{1,2}\/\d{1,2}\/\d{2,4}|(mon|tue|wed|thu|fri|sat|sun)[a-z]*day)\b/iu;
const PRICE_HINT = /(?:[$£€₹¥]|\b(?:usd|eur|gbp|inr|aud|cad|jpy|free)\b)/iu;
const LOCATION_HINT = /\b(remote|hybrid|on[-\s]?site|london|new\s*york|bangalore|mumbai|delhi|berlin|paris|san\s*francisco|seattle|austin|toronto|sydney|\b[a-z]+,\s*[A-Z]{2}\b)/iu;
const AVAIL_HINT = /\b(in\s*stock|out\s*of\s*stock|sold\s*out|available|unavailable|open|closed|full|waitlist|enrolling|hiring|sold)\b/iu;

const STOP_WORDS = new Set([
  "the", "a", "an", "to", "of", "and", "or", "for", "in", "on", "at", "by", "is", "are", "be", "can",
  "should", "must", "with", "from", "that", "this", "it", "its", "as", "their", "they", "user", "users",
  "page", "site", "website", "able", "available", "when", "then", "will", "shall", "have", "has",
]);

function contentWords(text: string): Set<string> {
  const out = new Set<string>();
  for (const raw of text.toLowerCase().split(/[^a-z0-9]+/u)) {
    const word = raw.trim();
    if (word.length >= 3 && !STOP_WORDS.has(word)) out.add(word);
  }
  return out;
}

function isPlaceholderOption(value: string): boolean {
  return value.trim() === "" || PLACEHOLDER.test(value.trim());
}

function realOptions(options: readonly string[]): string[] {
  return options.map((o) => o.trim()).filter((o) => o !== "" && !isPlaceholderOption(o));
}

/**
 * The capabilities a single observation reveals, each with its basis. Pure and
 * deterministic: the same page yields the same capabilities. No page text is
 * ever treated as an instruction.
 */
export interface CapabilityReading {
  readonly cap: Omit<DiscoveredCapability, "sources" | "confidence">;
  readonly basis: DiscoverySource["basis"];
}

export function capabilitiesOf(observation: Observation): readonly CapabilityReading[] {
  const out: { cap: Omit<DiscoveredCapability, "sources" | "confidence">; basis: DiscoverySource["basis"] }[] = [];
  const seen = new Set<string>();
  const add = (
    cap: Omit<DiscoveredCapability, "sources" | "confidence">,
    basis: DiscoverySource["basis"],
  ): void => {
    const dedupe = `${cap.kind}:${cap.label.toLowerCase()}`;
    if (seen.has(dedupe)) return;
    seen.add(dedupe);
    out.push({ cap, basis });
  };

  // Landmarks: the page's own headings.
  for (const heading of observation.headings ?? []) {
    if (heading.trim() !== "") add({ kind: "landmark", label: heading.trim() }, "structure");
  }

  const controls = observation.controls ?? [];
  const disabled = new Set((observation.disabledControls ?? []).map((n) => n.toLowerCase()));
  for (const control of controls) {
    classifyControl(control, disabled, add);
  }
  // Links that are not themselves controls (role rows) still name navigation.
  for (const role of observation.roles ?? []) {
    if (role.role === "link" && role.name.trim() !== "") {
      add({ kind: "navigation", label: role.name.trim(), role: "link" }, "role");
    }
  }

  // Repeated content: cards or repeated groups.
  if ((observation.cards ?? []).length > 0) {
    add({ kind: "repeated_content", label: "listed items" }, "structure");
  } else if ((observation.repeatedGroups ?? []).length > 0) {
    add({ kind: "repeated_content", label: "repeated content" }, "structure");
  }

  return out;
}

function classifyControl(
  control: Control,
  disabled: ReadonlySet<string>,
  add: (cap: Omit<DiscoveredCapability, "sources" | "confidence">, basis: DiscoverySource["basis"]) => void,
): void {
  const name = control.name.trim();
  if (name === "") return;
  const role = control.role;
  const options = realOptions(control.options ?? []);
  const lower = name.toLowerCase();

  if (role === "searchbox" || (role === "textbox" && SEARCH_HINT.test(name))) {
    add({ kind: "search", label: name, role }, role === "searchbox" ? "role" : "name");
    return;
  }
  if ((role === "combobox" || role === "listbox") && (SORT_HINT.test(name) || options.some((o) => SORT_HINT.test(o)))) {
    add({ kind: "sort", label: name, role, options }, "name");
    return;
  }
  if (role === "combobox" || role === "listbox") {
    add({ kind: "filter", label: name, role, options }, options.length > 0 ? "role" : "name");
    return;
  }
  if ((role === "checkbox" || role === "radio") && FILTER_HINT.test(name)) {
    add({ kind: "filter", label: name, role }, "name");
    return;
  }
  if ((role === "button" || role === "link") && PAGE_HINT.test(name)) {
    add({ kind: "pagination", label: name, role }, "name");
    return;
  }
  if ((role === "button" || role === "link") && SORT_HINT.test(name)) {
    add({ kind: "sort", label: name, role }, "name");
    return;
  }
  if (role === "button" || role === "link") {
    if (NAV_HINT.test(name) || role === "link") add({ kind: "navigation", label: name, role }, role === "link" ? "role" : "name");
    return;
  }
  if (role === "textbox" || role === "spinbutton" || role === "checkbox" || role === "radio" || role === "combobox") {
    const constraints: FormFieldConstraints = {
      role,
      ...(disabled.has(lower) ? { disabled: true } : {}),
      ...(options.length > 0 ? { options } : {}),
      ...(control.value.trim() === "" ? {} : { placeholder: control.value.trim() }),
    };
    add({ kind: "form_field", label: name, role, constraints }, "role");
  }
}

/**
 * Structured items the page lists, generalised beyond commerce (R5). Reads the
 * adapter's card candidates first (most structured), then repeated text groups.
 * Attributes are only ever read from what is on the page — nothing is invented,
 * and a value that is not visible is simply left unset.
 */
export function structuredItemsOf(observation: Observation): DiscoveredItem[] {
  const items: DiscoveredItem[] = [];
  for (const card of observation.cards ?? []) {
    if (card.name.trim() === "") continue;
    items.push({
      title: card.name.trim(),
      ...(card.priceText === undefined ? {} : { price: card.priceText }),
      ...(card.availability !== undefined && card.availability !== "unknown"
        ? { availability: card.availability }
        : {}),
      ...(card.controlName === undefined ? {} : { detailLink: card.controlName }),
      metadata: (card.variants ?? []).filter((v) => v.trim() !== ""),
      provenance: "structure",
      confidence: card.source === "jsonld" || card.source === "microdata" ? 0.9 : 0.7,
    });
  }
  if (items.length === 0) {
    for (const group of observation.repeatedGroups ?? []) {
      const lines = group.map((l) => l.trim()).filter((l) => l !== "");
      if (lines.length === 0) continue;
      const title = lines[0] ?? "";
      if (title === "") continue;
      const rest = lines.slice(1);
      const price = rest.find((l) => PRICE_HINT.test(l));
      const date = rest.find((l) => DATE_HINT.test(l));
      const location = rest.find((l) => LOCATION_HINT.test(l));
      const availability = rest.find((l) => AVAIL_HINT.test(l));
      items.push({
        title,
        ...(price === undefined ? {} : { price }),
        ...(date === undefined ? {} : { date }),
        ...(location === undefined ? {} : { location }),
        ...(availability === undefined ? {} : { availability }),
        metadata: rest,
        provenance: "repeated",
        confidence: 0.6,
      });
    }
  }
  return items;
}

/** The path part of a URL, lower-cased and without a trailing slash. */
function normalizedPath(url: string | undefined): string {
  if (url === undefined || url.trim() === "") return "";
  try {
    const parsed = new URL(url);
    const path = `${parsed.pathname}${parsed.search}`.toLowerCase();
    return path.length > 1 ? path.replace(/\/+$/u, "") : path;
  } catch {
    return url.trim().toLowerCase();
  }
}

/** A coarse, rerender-stable fingerprint of a page's body text: the handful of
 * most frequent distinctive words. A changed timestamp or counter does not
 * disturb the top words, but two genuinely different pages that share no
 * headings or controls still differ here. */
function contentFingerprint(text: string): string {
  const counts = new Map<string, number>();
  for (const raw of text.toLowerCase().split(/[^a-z0-9]+/u)) {
    const word = raw.trim();
    if (word.length >= 4 && !STOP_WORDS.has(word)) counts.set(word, (counts.get(word) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => (b[1] - a[1]) || (a[0] < b[0] ? -1 : 1))
    .slice(0, 8)
    .map(([word]) => word)
    .sort()
    .join(",");
}

function sortedLower(values: readonly string[]): string {
  return [...new Set(values.map((v) => v.trim().toLowerCase()).filter((v) => v !== ""))].sort().join(",");
}

/**
 * A fingerprint of a page STATE that is meaningful, not merely a count. Two
 * pages that happen to have the same number of roles, controls and the same text
 * length (a real collision the counts-only signature produced — a Jobs page and
 * a Help page merging into one) are now kept apart by their URL path, their
 * headings, their control names, the titles of the items they list and a coarse
 * body-text fingerprint. An equivalent re-render of the same page still produces
 * the same signature, so it still merges: the inputs are all order-independent
 * (sorted) and rerender-stable (top words, not raw length).
 */
function signatureOf(observation: Observation): string {
  const controlNames = (observation.controls ?? []).map((c) => c.name);
  const linkNames = (observation.roles ?? []).filter((r) => r.role === "link").map((r) => r.name);
  const itemTitles = [
    ...(observation.cards ?? []).map((c) => c.name),
    ...(observation.repeatedGroups ?? []).map((g) => g[0] ?? ""),
  ];
  return [
    observation.pageState,
    normalizedPath(observation.origin),
    sortedLower(observation.headings ?? []),
    sortedLower([...controlNames, ...linkNames]),
    sortedLower(itemTitles),
    contentFingerprint(observation.visibleText),
  ].join("||");
}

/** The run-scoped site map. One per run; never shared between runs. */
export class Discovery {
  readonly #limits: DiscoveryLimits;
  readonly #now: () => number;
  readonly #startedAt: number;
  readonly #pages = new Map<string, DiscoveredPage>();
  #observations = 0;
  #stopReason: string | null = null;

  constructor(options: { limits?: DiscoveryLimits; now?: () => number } = {}) {
    this.#limits = options.limits ?? DISCOVERY_DEFAULTS;
    this.#now = options.now ?? Date.now;
    this.#startedAt = this.#now();
  }

  /** Whether discovery has hit a bound and should do no more work. */
  exhausted(): boolean {
    if (this.#stopReason !== null) return true;
    if (this.#observations >= this.#limits.maxStoredObservations) {
      this.#stopReason = "observation limit reached";
      return true;
    }
    if (this.#now() - this.#startedAt >= this.#limits.maxDurationMs) {
      this.#stopReason = "discovery time limit reached";
      return true;
    }
    return false;
  }

  /**
   * Whether a materially-equivalent state has been seen enough times already,
   * so re-observing it would be a loop rather than progress.
   */
  saturated(observation: Observation): boolean {
    const page = this.#pages.get(signatureOf(observation));
    return page !== undefined && page.observations >= this.#limits.maxRepeatObservations;
  }

  /**
   * Ingest one observation at a navigation depth. Capabilities and items are
   * merged into the page state's record; a repeated state increments its count
   * instead of duplicating it. Returns what happened, so the caller can decide
   * whether to keep exploring.
   */
  observe(observation: Observation, context: { depth: number; url?: string } = { depth: 0 }): DiscoveryOutcome {
    if (this.exhausted()) return { novel: false, saturated: false, bounded: true };
    if (context.depth > this.#limits.maxDepth) {
      return { novel: false, saturated: false, bounded: true };
    }
    this.#observations += 1;
    const key = signatureOf(observation);
    const existing = this.#pages.get(key);
    if (existing !== undefined) {
      existing.observations += 1;
      this.#mergeInto(existing, observation, key);
      return { novel: false, saturated: existing.observations >= this.#limits.maxRepeatObservations, bounded: false };
    }
    if (this.#pages.size >= this.#limits.maxPages) {
      // The map is full. The observation still counts against the work budget
      // (so discovery still terminates), but no new page state is stored.
      return { novel: false, saturated: false, bounded: true };
    }
    const page: DiscoveredPage = {
      key,
      ...(context.url === undefined ? {} : { url: context.url }),
      depth: context.depth,
      headings: [...(observation.headings ?? [])],
      capabilities: [],
      items: [],
      observations: 1,
    };
    this.#pages.set(key, page);
    this.#mergeInto(page, observation, key);
    return { novel: true, saturated: false, bounded: false };
  }

  #mergeInto(page: DiscoveredPage, observation: Observation, key: string): void {
    const observedAt = observation.observedAt;
    const caps = [...page.capabilities];
    for (const { cap, basis } of capabilitiesOf(observation)) {
      const confidence = basis === "role" || basis === "structure" ? 0.9 : basis === "name" ? 0.6 : 0.4;
      const match = caps.find((c) => c.kind === cap.kind && c.label.toLowerCase() === cap.label.toLowerCase());
      const source: DiscoverySource = { pageKey: key, basis, observedAt };
      if (match === undefined) {
        caps.push({ ...cap, confidence, sources: [source] });
      } else {
        // Seen again: raise confidence a little and keep the supporting source.
        const merged: DiscoveredCapability = {
          ...match,
          confidence: Math.min(1, Math.max(match.confidence, confidence) + 0.02),
          sources: [...match.sources, source].slice(0, 5),
        };
        caps[caps.indexOf(match)] = merged;
      }
    }
    (page as { capabilities: readonly DiscoveredCapability[] }).capabilities = caps;
    const items = structuredItemsOf(observation);
    if (items.length > 0 && items.length >= page.items.length) {
      (page as { items: readonly DiscoveredItem[] }).items = items;
    }
  }

  /** Every page state discovered, in the order first seen. */
  siteMap(): DiscoveredPage[] {
    return [...this.#pages.values()];
  }

  /** All capabilities of a kind across the whole map, best confidence first. */
  capabilities(kind?: CapabilityKind): DiscoveredCapability[] {
    const all: DiscoveredCapability[] = [];
    for (const page of this.#pages.values()) {
      for (const cap of page.capabilities) {
        if (kind === undefined || cap.kind === kind) all.push(cap);
      }
    }
    return all.sort((a, b) => b.confidence - a.confidence);
  }

  /**
   * Capabilities relevant to a requirement, as PRD relevance (§3/§4): a
   * capability is kept only when its label shares a content word with the
   * requirement's own words, and the result is ordered by that overlap weighted
   * by confidence. This is how discovery stays relevant to the approved PRD and
   * how irrelevant navigation is ignored — the recording captures everything the
   * page offers, but selection is driven by the requirement, never the reverse.
   */
  relevantTo(
    requirementWords: string,
    options: { kind?: CapabilityKind; strict?: boolean } = {},
  ): DiscoveredCapability[] {
    const wanted = contentWords(requirementWords);
    if (wanted.size === 0) return [];
    const scored: { cap: DiscoveredCapability; score: number }[] = [];
    for (const cap of this.capabilities(options.kind)) {
      const labelWords = contentWords(cap.label);
      let overlap = 0;
      let distinctive = 0;
      for (const word of labelWords) {
        if (wanted.has(word)) {
          overlap += 1;
          // A distinctive word is a specific one — a named section, filter or
          // control ("City", "Category", "Engineering") — not a short generic
          // token. Length is a cheap, honest proxy for specificity.
          if (word.length >= 4) distinctive += 1;
        }
      }
      // An option value can also carry the match (a "City" filter offering the
      // requirement's city), so a filter whose options name the subject counts.
      let optionOverlap = 0;
      for (const option of cap.options ?? []) {
        for (const word of contentWords(option)) if (wanted.has(word)) optionOverlap += 1;
      }
      // Strict relevance (used to pick an interpretation, not just to rank): an
      // incidental shared word is not enough to say a requirement is about a
      // capability. It must share a distinctive word with the label (a named
      // section or control), or two words, or one label word AND an option value
      // (the "City" filter whose options name the requirement's city). Loose
      // relevance (ranking, progress) keeps any positive overlap.
      if (
        options.strict === true &&
        !(distinctive >= 1 || overlap >= 2 || (overlap >= 1 && optionOverlap >= 1))
      ) {
        continue;
      }
      const score = overlap + Math.min(1, optionOverlap) * 0.5;
      if (score > 0) scored.push({ cap, score: score * (0.5 + cap.confidence) });
    }
    return scored.sort((a, b) => b.score - a.score).map((entry) => entry.cap);
  }

  /** Every structured item discovered, across all pages. */
  items(): DiscoveredItem[] {
    const all: DiscoveredItem[] = [];
    for (const page of this.#pages.values()) all.push(...page.items);
    return all;
  }

  stats(): DiscoveryStats {
    let capabilities = 0;
    let items = 0;
    for (const page of this.#pages.values()) {
      capabilities += page.capabilities.length;
      items += page.items.length;
    }
    return {
      pages: this.#pages.size,
      observations: this.#observations,
      capabilities,
      items,
      stopped: this.#stopReason !== null,
      stopReason: this.#stopReason,
    };
  }
}
