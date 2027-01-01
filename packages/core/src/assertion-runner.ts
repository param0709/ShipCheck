import { SYNTHETIC_VALUES, checkSubmission, checkTargetIsSafe, type ActionPolicy } from "./actions.js";
import { formOf, quantitiesIn, type Assertion, type Claim, type Quantity } from "./assertion.js";
import type { ActionResult, BrowserAdapter, SemanticTarget } from "./browser-adapter.js";
import type { DiagnosticCode, Observation } from "./contracts.js";
import type { AttemptResult } from "./coordinator.js";
import { readCatalogue } from "./catalogue.js";
import { formatMoney } from "./money.js";
import type { Discovery } from "./discovery.js";
import {
  NOTHING_FOUND,
  coverage,
  hasMore,
  isPlaceholder,
  judgeAttribute,
  judgeCount,
  judgeEvery,
  judgeStatement,
  listFor,
  sameName,
  stems,
  type Finding,
  type Scope,
} from "./evidence.js";
import type { PageFacts, PageInput, PageItem } from "./page-facts.js";

/**
 * Carries out one structured assertion and judges every claim in it.
 *
 * A pass needs all of these, each shown on its own: the page the document names
 * was reached, the thing it names was found, the action was taken and had an
 * effect, and each claim was met by a value bound to the right entity and
 * attribute. A defect needs the same chain with a value that contradicts the
 * claim. Where any link is missing the answer is that the check was not made,
 * and the reason says which link it was.
 */
export interface Hands {
  readonly adapter: BrowserAdapter;
  readonly policy: ActionPolicy;
  readonly discovery?: Discovery | undefined;
  readonly now: () => number;
  /** One reading of the page, recorded and checked for ownership. */
  observe(): Promise<Observation>;
  /** A reading of a page that has finished arriving, or null where it never did. */
  settled(): Promise<Observation | null>;
  /** Takes one step inside the action budget. Null means it was taken. */
  act(step: string, run: () => Promise<ActionResult>): Promise<AttemptResult | null>;
  note(sentence: string): void;
  /** Controls an earlier pass of this case found to lead nowhere, which are reached past. */
  readonly avoid: ReadonlySet<string>;
  /**
   * How much more time this pass gives the page than the first did: none; its
   * evidence, when a claim is not met yet, as a repeat confirming a mismatch
   * does; or the list it came for, when a page named after it shows none yet,
   * as a recovery from a page that had not shown enough does.
   */
  readonly patience: "none" | "evidence" | "page";
  /** Records a control that led nowhere, so neither this pass nor a later one follows it again. */
  deadEnd(control: string, why: string): void;
  /** Watches the page, within the bound, for it to show anything new. True where it did. */
  waitForChange(limitMs: number): Promise<boolean>;
  /** The requirement's own words, which say which section to look in first. */
  readonly about?: string | undefined;
  actionsLeft(): number;
  verdict(expected: string, observed: string, matched: boolean, evidence: Observation): Promise<AttemptResult>;
  /** Ends without a verdict. `final` says that trying again could not help. */
  stop(code: DiagnosticCode, reason: string, final?: boolean): AttemptResult;
}

interface Reading {
  readonly seen: Observation;
  readonly facts: PageFacts;
}

type Step<T> = T | { readonly stop: AttemptResult };
const stopped = <T extends object>(step: T | { readonly stop: AttemptResult }): step is { readonly stop: AttemptResult } => "stop" in step;

const met = (saw: string): Finding => ({ state: "met", saw });

/**
 * Whether an entry's page really lacks what the other entries show. It can only
 * be told for figures: at least two others must show one, and the page must
 * hold no run of digits of any of those lengths.
 */
export function missingFromPage(pageText: string, held: readonly string[]): boolean {
  const figures = held.map((line) => /reads “[^”]*?(\d{4,})[^”]*”/u.exec(line)?.[1]);
  if (held.length < 2 || figures.some((one) => one === undefined)) return false;
  const lengths = new Set(figures.map((one) => one!.length));
  return !(pageText.match(/\d+/gu) ?? []).some((run) => lengths.has(run.length));
}
const broken = (saw: string): Finding => ({ state: "broken", saw });
const open = (saw: string): Finding => ({ state: "open", saw });

/** How long a page that has not changed yet is given to change. */
const EFFECT_WAIT_MS = 2_000;
/** How long a claim that is not met yet is given to be met. */
const CLAIM_WAIT_MS = 1_000;
const POLL_MS = 200;
/** How long a recovery pass watches a page for late content before reading it. */
const PATIENT_WAIT_MS = 8_000;
/** How many of a filter's values, or search words, one check will try. */
const VALUES_TRIED = 4;
const WORDS_TRIED = 2;

/* ----------------------------------------------------------------------- */
/* Reading the page                                                         */
/* ----------------------------------------------------------------------- */

/**
 * The page's facts, or what can honestly be made of its plain text where an
 * adapter reports no structure: labels are taken only where one line holds both
 * the label and its value, and nothing is said to belong to anything.
 */
export function factsOf(seen: Observation): PageFacts {
  if (seen.facts !== undefined) return seen.facts;
  const names = new Set(seen.roles.filter((entry) => entry.role !== "heading" && entry.role !== "listitem").map((entry) => entry.name.trim().toLowerCase()));
  const headings = seen.headings ?? [];
  const lines = seen.visibleText.split("\n").map((line) => line.trim())
    .filter((line) => line !== "" && !names.has(line.toLowerCase()) && !headings.some((heading) => heading.trim() === line));
  const written = lines.map((line) => /^([^\d:.!?]{2,60}):(?:\s+(.*))?$/u.exec(line));
  const groups = seen.repeatedGroups ?? [];
  const count = new Map<string, number>();
  return {
    fields: written.flatMap((match) => (match === null ? [] : [{ entity: "", label: match[1] ?? "", value: match[2] ?? "" }])),
    statements: lines.map((text) => ({ entity: "", text })),
    items: groups.length === 0 ? productsOf(seen) : groups.map((group) => {
      const title = group[0] ?? "";
      return {
        group: 0, under: "", title, text: group.join(" "),
        controls: seen.roles.filter((entry) => (entry.role === "link" || entry.role === "button") && group.some((line) => line === entry.name)).slice(0, 8).map((entry) => ({ role: entry.role, name: entry.name, nth: 0 })),
        fields: group.flatMap((line) => {
          const match = /^([^\d:.!?]{2,60}):(?:\s+(.*))?$/u.exec(line);
          return match === null ? [] : [{ entity: title, label: match[1] ?? "", value: match[2] ?? "" }];
        }),
      };
    }),
    inputs: seen.controls.map((control) => {
      const key = `${control.role}|${control.name}`;
      const nth = count.get(key) ?? 0;
      count.set(key, nth + 1);
      return {
        role: control.role, name: control.name, group: "", form: 0, type: "", nth,
        value: control.value, checked: false, disabled: (seen.disabledControls ?? []).includes(control.name), required: false, complaint: "", options: control.options,
      };
    }),
    menu: [],
    titles: headings.slice(0, 1),
  };
}

/** The products a plain reading of the page can still tell apart. */
function productsOf(seen: Observation): PageItem[] {
  return readCatalogue(seen).products.map((product) => {
    const price = product.price === null ? "" : formatMoney(product.price);
    return { group: 0, under: "", title: product.name, text: `${product.name} ${price}`, controls: [], fields: [{ entity: product.name, label: "Price", value: price }] };
  });
}

const readingOf = (seen: Observation): Reading => ({ seen, facts: factsOf(seen) });

/** The part of an address that names a page, as words. */
function pathWords(address: string): string {
  try {
    const url = new URL(address);
    return decodeURIComponent(`${url.pathname} ${url.hash}`).replace(/[-_/#.+]+/gu, " ").trim();
  } catch {
    return "";
  }
}

/** What the page calls itself: its leading headings, or its title's first part. */
function selfName(reading: Reading): string {
  const heads = reading.facts.titles.filter((title) => title !== "");
  return heads.length > 0 ? heads.join(" ") : (reading.seen.pageState.split(/\s[|–—-]\s/u)[0] ?? "");
}

const samePage = (left: Reading, right: Reading): boolean =>
  left.seen.origin === right.seen.origin && left.facts.titles.join("|") === right.facts.titles.join("|") && left.seen.pageState === right.seen.pageState;
const ERROR_PAGE = /\b(?:not found|404|500|does(?: not|n[’']t) exist|something went wrong|page (?:is )?(?:missing|unavailable)|error)\b/iu;
const isErrorPage = (reading: Reading): boolean => ERROR_PAGE.test(selfName(reading)) || ERROR_PAGE.test(reading.seen.pageState);

const HOME = /^(?:home|homepage|main|landing|start|front)$/iu;
/** Words for the site itself, or for the one list it is built around. */
const WHOLE_SITE = /(?:^|\s)(?:home|homepage|main|landing|start|front|shop|store|catalogue|catalog|directory|list|listing|results|site|website|app|application|portal)$/iu;

/** Whether the page in front of us is the one a name asks for, on its own word. */
function isPage(reading: Reading, name: string): boolean {
  if (HOME.test(name)) return pathWords(reading.seen.origin) === "";
  const want = stems(name);
  if (want.length === 0) return false;
  // Every word of the name is in the heading, and the heading says little else.
  // "Homes to rent" is the homes page; "Find a home by the water" is not.
  const title = selfName(reading);
  // A home page headed "Rooms by the harbour" is not the rooms page while its
  // own menu links to one: the site says which page that is.
  const elsewhere = pathWords(reading.seen.origin) === "" && reading.facts.menu.some((link) => !HOME.test(link.trim()) && coverage(want, link) === 1 && stems(link).length <= want.length + 1);
  if (coverage(want, title) === 1 && stems(title).length <= want.length + 1 && !elsewhere) return true;
  return coverage(want, pathWords(reading.seen.origin)) === 1 && !isErrorPage(reading);
}

/** An entry of a list, as against a labelled fact that happens to be a list item. */
function isEntry(item: PageItem): boolean {
  if (item.title === "") return false;
  const label = item.fields[0]?.label ?? "";
  const written = label !== "" && item.text.toLowerCase().startsWith(label.toLowerCase()) && item.title.toLowerCase().startsWith(label.toLowerCase());
  return !(written && item.fields.length <= 2 && item.controls.length === 0 && (item.fields[0]?.value ?? "") !== "" && item.title === item.text) && !/^[^:]{2,40}:\s/u.test(item.title);
}

function entries(facts: PageFacts, noun: string): readonly PageItem[] {
  return listFor({ ...facts, items: facts.items.filter(isEntry) }, noun);
}

/** The page's own facts, without those that belong to the entries it lists. */
function mainScope(facts: PageFacts, own: readonly string[]): Scope {
  const others = new Set(facts.items.filter(isEntry).map((item) => item.title).filter((title) => !own.some((name) => name !== "" && sameName(name, title))));
  return {
    fields: facts.fields.filter((field) => !others.has(field.entity)),
    statements: facts.statements.filter((one) => !others.has(one.entity)),
  };
}

/** What is on the page after an action that was not there before it. */
function added(before: PageFacts, after: PageFacts): Scope {
  const left = new Map<string, number>();
  const key = (part: object): string => JSON.stringify(part);
  for (const part of [...before.fields, ...before.statements]) left.set(key(part), (left.get(key(part)) ?? 0) + 1);
  const fresh = <T extends object>(parts: readonly T[]): T[] => parts.filter((part) => {
    const held = left.get(key(part)) ?? 0;
    if (held > 0) left.set(key(part), held - 1);
    return held === 0;
  });
  return { fields: fresh(after.fields), statements: fresh(after.statements) };
}

/** Everything about a page that an action could move. */
const imprint = (reading: Reading): string =>
  JSON.stringify([reading.seen.origin, reading.seen.pageState, reading.seen.visibleText, reading.seen.roles.length, reading.facts.inputs.map((input) => [input.name, input.disabled, input.checked, input.value])]);

/* ----------------------------------------------------------------------- */
/* Moving about                                                             */
/* ----------------------------------------------------------------------- */

interface Pressable {
  readonly role: string;
  readonly name: string;
  readonly nth: number;
}
const PRESSED_ROLES = new Set(["link", "button", "tab", "menuitem"]);
/** Accessibility shortcuts within a page are not destinations or item openers. */
const skipLink = (control: { readonly role: string; readonly name: string }): boolean =>
  control.role === "link" && /^(?:skip (?:to|past)\b|(?:main|primary) content$|back to top$)/iu.test(control.name.trim());
/** Controls that change something a person owns, and never open anything. */
const CHANGES = /\b(?:add|buy|remove|delete|basket|cart|bag|save|share|compare|apply|like|favou?rite|wishlist|edit|report|subscribe|unsubscribe|cancel|close|accept|reject|cookies?|print|download|log ?(?:in|out)|sign ?(?:in|up|out))\b/iu;

/**
 * A link in the site's own menu goes to a page, so only one that signs in or
 * out, or deletes or cancels something, is kept away from. "Compare cover" or
 * "Basket" there is a page to read, not a button that changes anything.
 */
const RISKY_LINK = /\b(?:log ?(?:in|out)|sign ?(?:in|up|out)|delete|remove|unsubscribe|subscribe|cancel|download|print|add)\b/iu;

function pressables(reading: Reading): readonly Pressable[] {
  const count = new Map<string, number>();
  return reading.seen.roles.filter((entry) => PRESSED_ROLES.has(entry.role) && entry.name !== "").map((entry) => {
    const key = `${entry.role}|${entry.name}`;
    const nth = count.get(key) ?? 0;
    count.set(key, nth + 1);
    return { role: entry.role, name: entry.name, nth };
  }).filter((entry) => !skipLink(entry));
}

const target = (control: Pressable): SemanticTarget => ({ role: control.role, name: control.name, nth: control.nth, exact: true });

/** How well a control's name answers a phrase: 3 the same, 2 the same words, 1 a longer or shorter form of it. */
function nameFit(phrase: string, name: string): number {
  if (phrase.trim().toLowerCase() === name.trim().toLowerCase()) return 3;
  const want = stems(phrase);
  const have = stems(name);
  if (want.length === 0 || have.length === 0) return 0;
  const all = want.every((word) => have.includes(word));
  if (all && have.length === want.length) return 2;
  if (all) return 1 + 1 / (have.length + 1);
  return have.every((word) => want.includes(word)) && have.length * 2 >= want.length ? 1 : 0;
}

/** The control that carries a name, the site's own menu first among equals. */
function controlNamed(reading: Reading, phrase: string, roles?: readonly string[], avoid: ReadonlySet<string> = new Set()): Pressable | null {
  const menu = new Set(reading.facts.menu);
  const scored = pressables(reading)
    // A link to the front page answers only a rule that asks for the front page.
    .filter((control) => (roles === undefined || roles.includes(control.role)) && !avoid.has(control.name) && (!HOME.test(control.name.trim()) || HOME.test(phrase.trim())))
    .map((control) => ({ control, fit: nameFit(phrase, control.name) + (menu.has(control.name) ? 0.1 : 0) }))
    .filter((entry) => entry.fit >= 1)
    .sort((left, right) => right.fit - left.fit);
  return scored[0]?.control ?? null;
}

/** Reads the page until it differs from what it was, or the wait is over. */
async function afterEffect(hands: Hands, before: Reading): Promise<Reading | null> {
  let seen = await hands.settled();
  if (seen === null) return null;
  const was = imprint(before);
  // Only a page that could still be drawing is worth waiting for.
  if (hands.adapter.settle === undefined) return readingOf(seen);
  const until = hands.now() + EFFECT_WAIT_MS;
  while (imprint(readingOf(seen)) === was && hands.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    seen = await hands.observe();
  }
  const final = await hands.settled();
  return final === null ? null : readingOf(final);
}

async function press(hands: Hands, before: Reading, control: Pressable, why: string): Promise<Step<Reading>> {
  // A control the page shows as disabled cannot be pressed however long it is
  // waited for, so nothing is spent on trying.
  if ((before.seen.disabledControls ?? []).some((name) => name.trim() === control.name.trim())) {
    return { stop: hands.stop("CONTROL_NOT_FOUND", `“${control.name}” is on the page but cannot be pressed: the page shows it as disabled, so nothing it would do was seen.`) };
  }
  const failed = await hands.act(`press ${control.name}`, () => hands.adapter.click(target(control)));
  if (failed !== null) return { stop: failed };
  hands.note(`${why} “${control.name}”.`);
  const after = await afterEffect(hands, before);
  return after ?? { stop: notSettled(hands, `after “${control.name}” was pressed`) };
}

const notSettled = (hands: Hands, when: string): AttemptResult =>
  hands.stop("PAGE_LOAD_TIMEOUT", `The page was still loading ${when} when the time for reading it ran out, so what it would have shown is not known. Nothing is reported as right or wrong on a page that had not finished arriving.`);

/**
 * Goes to the page a document names, and proves it got there. A link that was
 * pressed is not proof, and neither is a mention of the name in passing: the
 * page has to call itself by that name, in its heading or in its address.
 */
async function travel(hands: Hands, name: string, from: Reading): Promise<Step<Reading> | null> {
  if (isPage(from, name)) return from;
  let here = from;
  // Controls already followed, and those an earlier pass found lead nowhere.
  const tried = new Set<string>(hands.avoid);
  // Pages already stood on during this journey: arriving at one again is a loop.
  const stood = new Set<string>([whereIs(from)]);
  for (let hop = 0; hop < 4 && hands.actionsLeft() > 1; hop += 1) {
    let control = controlNamed(here, name, undefined, tried);
    // A link in the site's own menu that the rule names goes to a page: "Compare
    // cover" there is a page of plans, not a button that compares something.
    const menuLink = control !== null && control.role === "link" && here.facts.menu.includes(control.name) && nameFit(name, control.name) >= 2 && !RISKY_LINK.test(control.name);
    if (control !== null && CHANGES.test(control.name) && !menuLink) control = null;
    // Nothing here leads there by name, so a section the run has already seen
    // that has to do with it is followed instead.
    if (control === null && hands.discovery !== undefined && !hands.discovery.exhausted()) {
      const names = pressables(here);
      control = hands.discovery.relevantTo(name, { kind: "navigation" })
        .flatMap((known) => names.filter((entry) => entry.name === known.label && !tried.has(entry.name) && !CHANGES.test(entry.name)))[0] ?? null;
    }
    if (control === null) return null;
    tried.add(control.name);
    const next = await press(hands, here, control, "Open");
    if (stopped(next)) return next;
    // The site's own menu calls the page we already stand on by this name.
    if (here.facts.menu.includes(control.name) && control.role === "link" && nameFit(name, control.name) >= 2 && imprint(here) === imprint(next) && !isErrorPage(next)) return next;
    if (isPage(next, name)) return next;
    if (!samePage(here, next) && !isErrorPage(next) && nameFit(name, control.name) >= 2 && coverage(stems(name), headingsOf(next)) > 0) {
      // A page that names part of it ("Tariffs" for "the EV Night tariff page")
      // may be the list the page is reached from: where that page links to
      // something that names more of it, the journey goes on there.
      const closer = controlNamed(next, name, undefined, tried);
      if (closer === null || nameFit(name, closer.name) <= nameFit(name, control.name) || CHANGES.test(closer.name)) return next;
      stood.add(whereIs(next));
      here = next;
      continue;
    }
    // A tab or a panel on the same page: what it opened has to carry the name.
    if (samePage(here, next) && (next.seen.headings ?? []).some((heading) => !(here.seen.headings ?? []).includes(heading) && coverage(stems(name), heading) === 1)) return next;
    // An error page, or a page this journey already stood on, is a dead end:
    // the control is remembered, the journey goes back to where it began, and
    // the next most plausible way is tried instead of going on from nowhere.
    const looped = stood.has(whereIs(next)) && imprint(here) !== imprint(next);
    if (isErrorPage(next) || looped) {
      hands.deadEnd(control.name, isErrorPage(next) ? `it opened “${selfName(next)}”` : "it led back to a page already seen");
      if (hands.actionsLeft() < 3) return null;
      const back = await reopen(hands, from);
      if (stopped(back)) return back;
      here = back;
      continue;
    }
    stood.add(whereIs(next));
    here = next;
  }
  return null;
}

/** Which page a reading is: its address and its own name. */
const whereIs = (reading: Reading): string => `${reading.seen.origin}\u0001${selfName(reading)}`;

/** Goes back to a page by its own address, as a person would, to set off again from there. */
async function reopen(hands: Hands, to: Reading): Promise<Step<Reading>> {
  const back = await hands.act(`return to ${selfName(to)}`, async () => {
    await hands.adapter.open(to.seen.origin, to.seen.viewport);
    return { ok: true as const, observation: await hands.adapter.observe() };
  });
  if (back !== null) return { stop: back };
  const seen = await hands.settled();
  return seen === null ? { stop: notSettled(hands, `when “${selfName(to)}” was opened again`) } : readingOf(seen);
}

const headingsOf = (reading: Reading): string => [selfName(reading), ...(reading.seen.headings ?? [])].join(" ");

/** The control that opens an entry: its own title, then "View", then the only one it has. */
function openerOf(item: PageItem): Pressable | null {
  const usable = item.controls.filter((control) => PRESSED_ROLES.has(control.role) && !CHANGES.test(control.name) && !skipLink(control));
  return usable.find((control) => sameName(item.title, control.name) && !/^(?:view|open)\b/iu.test(control.name))
    ?? usable.find((control) => /\b(?:view|open|details?|more|read|see|show)\b/iu.test(control.name))
    ?? (usable.length === 1 ? usable[0] ?? null : null);
}

/** Every list on the page whose entries can be opened, best answer to the kind first. */
function openable(facts: PageFacts, kind: string): readonly (readonly PageItem[])[] {
  const groups = new Map<number, PageItem[]>();
  for (const item of facts.items) if (isEntry(item) && openerOf(item) !== null) groups.set(item.group, [...(groups.get(item.group) ?? []), item]);
  const head = stems(kind).slice(-1);
  const fit = (items: readonly PageItem[]): number =>
    (coverage(head, items[0]?.under ?? "") > 0 ? 4 : 0) + (items.some((item) => coverage(head, openerOf(item)?.name ?? "") > 0) ? 4 : 0) + Math.min(items.length, 10) / 10 + Math.min(1, (items[0]?.text.length ?? 0) / 200);
  return [...groups.values()].sort((left, right) => fit(right) - fit(left));
}

/** Takes the page to where a list of this kind of thing is, if the site has a page for it. */
async function towardsList(hands: Hands, kind: string, from: Reading): Promise<Step<Reading>> {
  const head = kind.trim().split(/\s+/u).filter((word) => !/^(?:profile|page|record|entry|listing|details?)$/iu.test(word)).at(-1) ?? kind;
  if (coverage(stems(head), `${selfName(from)} ${pathWords(from.seen.origin)}`) > 0) return from;
  const link = controlNamed(from, head, undefined, hands.avoid);
  if (link !== null && from.facts.menu.includes(link.name)) {
    const went = await travel(hands, link.name, from);
    if (went !== null) return went;
  }
  return from;
}

const PAGES_SOUGHT = 6;
/**
 * Looks through the site's own menu for the page that has something, the
 * sections that sound like it first. It says where to look and nothing more:
 * what is found there is judged like anything else. Null where no page has it.
 */
async function seek(hands: Hands, from: Reading, about: string, has: (reading: Reading, section: string) => boolean): Promise<Step<Reading> | null> {
  if (has(from, "")) return from;
  const words = stems(about);
  const near = (name: string): number => stems(name).filter((word) => words.includes(word)).length;
  // Pages about the company come last rather than never: a contact page is
  // where an enquiry form usually is, though it is rarely what a rule is about.
  const aside = (name: string): number => (/^(?:contact|privacy|terms|cookies?|legal|careers|press|blog|news)\b/iu.test(name) ? 1 : 0);
  const sections = [...new Set(from.facts.menu)].filter((name) => !HOME.test(name.trim()) && !RISKY_LINK.test(name) && !skipLink({ role: "link", name }) && !/^(?:privacy|terms|cookies?|legal)\b/iu.test(name));
  sections.sort((left, right) => near(right) - near(left) || aside(left) - aside(right));
  let here = from;
  for (const section of sections.slice(0, PAGES_SOUGHT)) {
    if (hands.actionsLeft() < 6) return null;
    const link = pressables(here).find((control) => control.name === section && control.role === "link");
    if (link === undefined) continue;
    const next = await press(hands, here, link, "Open");
    if (stopped(next)) return next;
    here = next;
    if (!isErrorPage(here) && has(here, section)) return here;
  }
  return null;
}

/** Whether a page's list is of this kind of thing, by what the page, its list or its links call it. */
function listsKind(reading: Reading, items: readonly PageItem[], kind: string, section: string): boolean {
  const head = stems(kind).slice(-1);
  if (items.length < 2 || head.length === 0) return false;
  return [section, selfName(reading), items[0]?.under ?? "", pathWords(reading.seen.origin), ...items.map((item) => openerOf(item)?.name ?? "")].some((name) => coverage(head, name) === 1);
}

/** Whether a page has a part of its own for the thing a rule names. */
const hasPart = (reading: Reading, name: string): boolean =>
  reading.facts.items.some((item) => sameName(name, item.title)) || reading.facts.items.filter((item) => coverage(stems(name), item.text) === 1).length === 1 || reading.facts.fields.some((field) => field.entity !== "" && sameName(name, field.entity) || sameName(name, field.label)) || (reading.seen.headings ?? []).some((heading) => stems(heading).length > 0 && sameName(name, heading));

interface Opened {
  readonly before: Reading;
  readonly after: Reading;
  readonly name: string;
  /** True where the name is a listed entry's own title, not a control's label. */
  readonly titled: boolean;
}

/**
 * Independent evidence that the page reached is the one that was opened: the
 * entry's own name has to appear on it. Without that, a figure on the page
 * cannot be read as the entry's, however well it fits the attribute asked for.
 */
function namesWhatWasOpened(opened: Opened): boolean {
  if (!opened.titled) return true;
  const want = stems(opened.name);
  if (want.length === 0) return true;
  const { after } = opened;
  const places = [headingsOf(after), after.facts.titles.join(" "),
    after.facts.items.map((item) => item.text).join(" "),
    after.facts.fields.map((entry) => `${entry.entity} ${entry.label} ${entry.value}`).join(" "),
    after.facts.statements.map((entry) => `${entry.entity} ${entry.text}`).join(" "),
    pathWords(after.seen.origin)];
  return places.some((text) => coverage(want, text) >= 0.5);
}

/** Opens one entry of a kind, "a course", or one by its own name. */
async function openThing(hands: Hands, kind: string, generic: boolean, from: Reading): Promise<Step<Opened>> {
  if (!generic) {
    const item = from.facts.items.filter(isEntry).find((entry) => sameName(kind, entry.title));
    const control = (item === undefined ? null : openerOf(item)) ?? controlNamed(from, kind);
    if (control === null) return { stop: hands.stop("CONTROL_NOT_FOUND", `Nothing on the page that opens “${kind}” could be found, so nothing was pressed.`) };
    const after = await press(hands, from, control, "Open");
    return stopped(after) ? after : { before: from, after, name: item?.title ?? kind, titled: item !== undefined };
  }
  const found = await listOf(hands, kind, from);
  if (stopped(found)) return found;
  const { here, items } = found;
  const item = items[0];
  const control = item === undefined ? soleOpener(here, kind) : openerOf(item);
  if (control === null) {
    return { stop: hands.stop("CONTROL_NOT_FOUND", `No list of ${kind} entries that can be opened was found on “${selfName(here)}”, so no ${kind} was opened.`) };
  }
  const after = await press(hands, here, control, "Open");
  return stopped(after) ? after : { before: here, after, name: item?.title ?? control.name, titled: item !== undefined };
}

/** The list of a kind of entry, wherever on the site it is, and the page that shows it. */
async function listOf(hands: Hands, kind: string, from: Reading): Promise<Step<{ readonly here: Reading; readonly items: readonly PageItem[] }>> {
  let here = await towardsList(hands, kind, from);
  if (stopped(here)) return here;
  let lists = openable(here.facts, kind);
  if (lists.length === 0 && soleOpener(here, kind) === null && here !== from) {
    // The page that is named after the list was reached and shows no list
    // yet. A list drawn a moment later is still the list, so the page is
    // watched for a while — longer on a pass that is there to give it time —
    // before anywhere else is looked.
    if (await hands.waitForChange(hands.patience === "none" ? EFFECT_WAIT_MS : PATIENT_WAIT_MS)) {
      const seen = await hands.settled();
      if (seen === null) return { stop: notSettled(hands, `while the list on “${selfName(here)}” was being drawn`) };
      here = readingOf(seen);
      lists = openable(here.facts, kind);
    }
  }
  if (lists.length === 0 && soleOpener(here, kind) === null) {
    // The list is on another page: follow the section that has to do with it.
    const went = await travel(hands, kind, here);
    if (went !== null) {
      if (stopped(went)) return went;
      here = went;
      lists = openable(here.facts, kind);
    }
  }
  if (lists.length === 0 && soleOpener(here, kind) === null) {
    // No link says it leads there, so the site's own sections are looked through.
    const found = await seek(hands, here, `${kind} ${hands.about ?? ""}`, (reading, section) => openable(reading.facts, kind).some((items) => listsKind(reading, items, kind, section)) || soleOpener(reading, kind) !== null);
    if (found !== null && stopped(found)) return found;
    if (found !== null) {
      here = found;
      lists = openable(here.facts, kind);
    }
  }
  if (lists.length === 0 && soleOpener(here, kind) === null) {
    // No page says it lists them. Where the site has exactly one list that can
    // be opened at all, that is the one, and what it opened is judged as ever.
    const qualifies = (reading: Reading): boolean => openable(reading.facts, kind).some((items) => items.length > 1);
    const sections: string[] = [];
    const found = await seek(hands, here, `${kind} ${hands.about ?? ""}`, (reading, section) => {
      if (qualifies(reading)) sections.push(section);
      return sections.length > 1;
    });
    if (found !== null && stopped(found)) return found;
    // Two sections list things that can be opened: which is meant is not known.
    if (found !== null) return { stop: hands.stop("AMBIGUOUS_CONTROL", `More than one part of the site lists things that can be opened, and none of them says it lists ${kind}, so which was meant could not be told.`) };
    const [section] = sections;
    if (section !== undefined) {
      const back = await seek(hands, found === null ? readingOf(await hands.observe()) : here, section, (reading, name) => name === section && qualifies(reading));
      if (back !== null && stopped(back)) return back;
      if (back !== null) {
        here = back;
        lists = openable(here.facts, kind);
      }
    }
  }
  return { here, items: lists[0] ?? [] };
}

/* ----------------------------------------------------------------------- */
/* Walking a list to its end                                                */
/* ----------------------------------------------------------------------- */

/** A control that adds more of the same list to the page it is on. */
const LOAD_MORE = /^(?:load|show|see|view)\s+(?:\d+\s+)?more\b|^(?:show|view|see)\s+all\b|^more\s+(?:results|entries|items|listings)\b/iu;
/** A control that turns to the list's next page. */
const NEXT_PAGE = /^(?:next(?:\s+page)?|older(?:\s+\w+)?|[›»→>])(?:\s*[›»→>])?$/iu;
/** Views of one list walked at most: its first page and the ones after it. */
const LIST_VIEWS = 8;

/** How to bring one view of a list back: its address, then what was pressed there. */
interface Route {
  readonly address: string;
  readonly presses: readonly string[];
}

/** One entry of a list, with what tells it apart from every other entry. */
interface Listed {
  /** The entry's own words: its title and everything else it shows. */
  readonly key: string;
  readonly title: string;
  readonly item: PageItem;
  readonly route: Route;
  /** Which of the entries that read exactly alike on that view this is. */
  readonly ordinal: number;
  /** Whether the entry offers anything that opens it. */
  readonly openable: boolean;
}

interface Walked {
  readonly entries: readonly Listed[];
  /** True only where the list itself showed that nothing of it was left unseen. */
  readonly complete: boolean;
  readonly why: string;
  readonly last: Reading;
}

/** The words an entry shows, which are what tells two entries of the same name apart. */
const identityOf = (item: PageItem): string =>
  `${item.title.trim().toLowerCase()}\u0001${item.text.split(item.title).join(" ").replace(/\s+/gu, " ").trim().toLowerCase()}`;

/** Every entry of the list this page shows for a kind, openable or not. */
function listIn(reading: Reading, kind: string, opening: boolean): readonly PageItem[] {
  const best = opening ? openable(reading.facts, kind)[0] : undefined;
  const group = best?.[0]?.group ?? entries(reading.facts, kind)[0]?.group;
  if (group === undefined) return [];
  return reading.facts.items.filter((item) => isEntry(item) && item.group === group);
}

/** Each entry with its place among entries that read exactly alike. */
function listedIn(items: readonly PageItem[], route: Route): Listed[] {
  const count = new Map<string, number>();
  return items.map((item) => {
    const key = identityOf(item);
    const ordinal = count.get(key) ?? 0;
    count.set(key, ordinal + 1);
    return { key, title: item.title, item, route, ordinal, openable: openerOf(item) !== null };
  });
}

/** The control that brings more of the list, where the page offers one that can be pressed. */
function moreOf(reading: Reading, avoid: ReadonlySet<string>): { readonly control: Pressable; readonly appends: boolean } | null {
  const off = new Set((reading.seen.disabledControls ?? []).map((name) => name.trim().toLowerCase()));
  const usable = pressables(reading).filter((control) => !off.has(control.name.trim().toLowerCase()) && !avoid.has(control.name));
  const more = usable.find((control) => LOAD_MORE.test(control.name.trim()));
  if (more !== undefined) return { control: more, appends: true };
  const next = usable.find((control) => NEXT_PAGE.test(control.name.trim()));
  return next === undefined ? null : { control: next, appends: false };
}

/**
 * Every entry of a list, across its pages and behind its "load more", within
 * the steps one check may take. Nothing is dropped: an entry that cannot be
 * opened is kept and says so, and a list that cannot be walked to its end is
 * returned as incomplete, with the reason, so nothing is claimed about the
 * entries that were never seen. A control that brings nothing new, or turns
 * back to a page already seen, ends the walk rather than going round again.
 */
async function walkList(hands: Hands, kind: string, first: Reading, opening: boolean, reserve: number): Promise<Step<Walked>> {
  let here = first;
  let route: Route = { address: first.seen.origin, presses: [] };
  const found: Listed[] = listedIn(listIn(first, kind, opening), route);
  const views = new Set<string>([found.map((entry) => `${entry.key}#${String(entry.ordinal)}`).join("\n")]);
  const avoid = new Set<string>();
  for (let view = 1; hasMore(here.facts, here.seen.visibleText, here.seen.disabledControls ?? []); view += 1) {
    const incomplete = (why: string): Walked => ({ entries: found, complete: false, why, last: here });
    if (view >= LIST_VIEWS) return incomplete(`the list goes on past the ${String(LIST_VIEWS)} views one check may walk`);
    if (hands.actionsLeft() <= reserve) return incomplete("the steps allowed for one check ran out while the list was still being walked");
    const more = moreOf(here, avoid);
    if (more === null) return incomplete(`“${selfName(here)}” says its list goes on, and offers nothing that can be pressed to see the rest`);
    const before = listedIn(listIn(here, kind, opening), route);
    const after = await press(hands, here, more.control, "Show more of the list with");
    if (stopped(after)) return after;
    const nowRoute: Route = after.seen.origin === route.address ? { address: route.address, presses: [...route.presses, more.control.name] } : { address: after.seen.origin, presses: [] };
    const now = listedIn(listIn(after, kind, opening), nowRoute);
    const signature = now.map((entry) => `${entry.key}#${String(entry.ordinal)}`).join("\n");
    if (now.length === 0 || views.has(signature)) {
      // Nothing new, or back to a view already walked: going on would go round.
      avoid.add(more.control.name);
      here = after;
      return incomplete(`pressing “${more.control.name}” brought nothing that had not been seen already`);
    }
    views.add(signature);
    const had = new Set(before.map((entry) => `${entry.key}#${String(entry.ordinal)}`));
    // A view that adds to the page keeps what was there; only what it adds is new.
    const fresh = now.filter((entry) => !had.has(`${entry.key}#${String(entry.ordinal)}`) || !more.appends);
    if (more.appends && fresh.length === 0) return incomplete(`pressing “${more.control.name}” added nothing to the list`);
    found.push(...fresh);
    here = after;
    route = nowRoute;
  }
  return { entries: found, complete: true, why: "", last: here };
}

/** Brings a view of the list back, by its address and what was pressed there. */
async function revisit(hands: Hands, route: Route, viewport: Observation["viewport"], name: string): Promise<Step<Reading>> {
  const back = await hands.act(`return to ${name}`, async () => {
    await hands.adapter.open(route.address, viewport);
    return { ok: true as const, observation: await hands.adapter.observe() };
  });
  if (back !== null) return { stop: back };
  const seen = await hands.settled();
  if (seen === null) return { stop: notSettled(hands, `when “${name}” was opened again`) };
  let here = readingOf(seen);
  for (const name_ of route.presses) {
    const control = pressables(here).find((one) => one.name === name_);
    if (control === undefined) return { stop: hands.stop("CONTROL_NOT_FOUND", `“${name_}” was no longer there when the list was walked again, so the page of the list it led to could not be brought back.`) };
    const after = await press(hands, here, control, "Show more of the list with");
    if (stopped(after)) return after;
    here = after;
  }
  return here;
}

/** The entry again, on a view brought back: the same words, the same place among look-alikes. */
async function findAgain(hands: Hands, here: Reading, kind: string, entry: Listed): Promise<{ readonly reading: Reading; readonly item: PageItem | null }> {
  const look = (reading: Reading): PageItem | null =>
    listedIn(listIn(reading, kind, true), entry.route).find((one) => one.key === entry.key && one.ordinal === entry.ordinal)?.item ?? null;
  let reading = here;
  let item = look(reading);
  // A list drawn a while after its page is not a changed list: an entry not
  // there yet is given the time a recovery gives a late page before it is
  // called gone. An entry that is there costs nothing.
  const until = hands.now() + PATIENT_WAIT_MS;
  while (item === null && hands.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    reading = readingOf(await hands.observe());
    item = look(reading);
  }
  return { reading, item };
}

/**
 * A rule about each entry of a kind: every entry the list holds — across its
 * pages and behind its "load more" — is opened and judged, one at a time. One
 * entry proven wrong is a failure, wherever it sits. A pass needs every entry
 * opened, shown to be the entry that was meant, and shown to hold. Entries
 * that share a name are told apart by everything else they show, and two that
 * open the very same page cannot both be vouched for. A list that cannot be
 * walked to its end, an entry that cannot be opened, found again or read, and
 * a budget that runs out first all leave the rule unchecked, because what was
 * not inspected cannot be vouched for.
 */
async function runEach(hands: Hands, assertion: Assertion, kind: string, claims: readonly Claim[], from: Reading): Promise<AttemptResult> {
  const expected = `every ${kind}: ${claims.map(describeClaim).join(", and ")}`;
  const found = await listOf(hands, kind, from);
  if (stopped(found)) return found.stop;
  const { here: list } = found;
  if (found.items.length === 0) return hands.stop("CONTROL_NOT_FOUND", `No list of ${kind} entries that can be opened was found on “${selfName(list)}”, so no ${kind} could be checked.`);
  const walked = await walkList(hands, kind, list, true, 2);
  if (stopped(walked)) return walked.stop;
  const all = walked.entries.filter((entry) => entry.title !== "");
  // The view the walk ended on is checked first, so no step is spent bringing it back.
  const ending = walked.entries.at(-1)?.route;
  const onEnding = (entry: Listed): number => (ending !== undefined && entry.route === ending ? 0 : 1);
  const reachable = all.filter((entry) => entry.openable).sort((left, right) => onEnding(left) - onEnding(right));
  const shut = all.filter((entry) => !entry.openable);
  const titles = all.map((entry) => entry.title);
  const name = (entry: Listed): string => {
    const twins = all.filter((one) => one.title === entry.title);
    const place = twins.length > 1 ? `, the ${ordinalWord(twins.indexOf(entry) + 1)} of ${String(twins.length)} called that` : "";
    return `“${entry.title}” (${String(all.indexOf(entry) + 1)} of ${String(all.length)}${place})`;
  };
  // What stops the rule being vouched for, kept until every reachable entry
  // has had its chance to prove it broken.
  const gaps: string[] = [];
  if (!walked.complete) gaps.push(walked.why);
  if (shut.length > 0) gaps.push(`${shut.map(name).join(", ")} ${shut.length === 1 ? "offers" : "offer"} nothing that opens ${shut.length === 1 ? "it" : "them"}`);
  const held: string[] = [];
  const absent: { readonly which: string; readonly reading: Reading; readonly saw: string }[] = [];
  const landed = new Map<string, string>();
  let here: Reading | null = walked.last;
  let at: Route | null = walked.entries.at(-1)?.route ?? null;
  let last = list;
  for (const entry of reachable) {
    const which = name(entry);
    if (here === null || at === null || at.address !== entry.route.address || at.presses.join("\n") !== entry.route.presses.join("\n")) {
      // Back to the view that lists it, by its own address and the presses that led there.
      if (hands.actionsLeft() < entry.route.presses.length + 2) { gaps.push(`the steps allowed for one check ran out before ${which} was opened`); break; }
      const back = await revisit(hands, entry.route, list.seen.viewport, selfName(list));
      if (stopped(back)) return back.stop;
      here = back;
      at = entry.route;
    }
    const again = await findAgain(hands, here, kind, entry);
    here = again.reading;
    const control = again.item === null ? null : openerOf(again.item);
    if (control === null) { gaps.push(`${which} was no longer in the list when it was looked for again, so the list changed while it was being checked`); here = null; continue; }
    if (hands.actionsLeft() < 1) { gaps.push(`the steps allowed for one check ran out before ${which} was opened`); break; }
    const after = await press(hands, here, control, "Open");
    if (stopped(after)) return after.stop;
    const from_ = here;
    here = null;
    const opened: Opened = { before: from_, after, name: entry.title, titled: true };
    if (imprint(from_) === imprint(after)) { gaps.push(`nothing changed when ${which} was opened`); continue; }
    if (isErrorPage(after) || !namesWhatWasOpened(opened)) { gaps.push(`opening ${which} led to “${selfName(after)}”, which does not name it`); continue; }
    // Two entries of the same name that open the very same page are one page,
    // and the second is not a second entry checked.
    const page = `${entry.title}\u0001${after.seen.origin}\u0001${after.seen.visibleText}`;
    const twin = landed.get(page);
    if (twin !== undefined) { gaps.push(`${which} opened the very page ${twin} opened, so the two could not be told apart`); continue; }
    landed.set(page, which);
    const judgeAgain = (reading: Reading): Ground => groundAfter(from_, reading, entry.title);
    const judged = await settledFindings(hands, claims, judgeAgain(after), judgeAgain);
    if (stopped(judged)) return judged.stop;
    last = judged.ground.reading;
    // One entry proven wrong settles it.
    const wrong = judged.findings.filter((one) => one.state === "broken");
    if (wrong.length > 0) return hands.verdict(expected, `${which}: ${wrong.map((one) => one.saw).join("; ")}`, false, last.seen);
    const unsure = judged.findings.filter((one) => one.state !== "met");
    // An entry that names nothing of it is judged against the others, below.
    if (unsure.length > 0 && unsure.every((one) => one.unnamed === true)) {
      absent.push({ which, reading: last, saw: unsure.map((one) => one.saw).join("; ") });
      continue;
    }
    if (unsure.length > 0) { gaps.push(`${which} does not show enough to tell: ${unsure.map((one) => one.saw).join("; ")}`); continue; }
    held.push(`${all.filter((one) => one.title === entry.title).length > 1 ? which : `“${entry.title}”`}: ${judged.findings.map((one) => one.saw).join("; ")}`);
  }
  // An entry that shows NOTHING of the attribute is missing evidence for that
  // entry, not contrary evidence: this reader may have failed to parse its
  // value where others parsed fine (a different format, a different position on
  // the card). Reporting the whole rule broken because one entry of many showed
  // nothing is a false positive on a healthy site, so an absent entry makes the
  // rule UNCHECKED, with a specific reason — never a defect. A defect needs a
  // CONTRARY reading on an entry (a wrong value), which is the `wrong` path
  // above and still fails the rule immediately.
  const gap = absent[0];
  // The one absence that is evidence: the entry's own page was opened, it names
  // nothing of the attribute, and it holds no figure of the shape the others
  // show for it, so there is nothing this reader could have failed to parse.
  if (gap !== undefined && missingFromPage(gap.reading.seen.visibleText, held)) {
    return hands.verdict(expected, `${gap.which} shows none of it (${gap.saw}) and holds no such figure, while ${String(held.length)} of ${String(titles.length)} do`, false, gap.reading.seen);
  }
  if (gap !== undefined) {
    gaps.push(
      held.length > 0
        ? `${gap.which} showed none of it (${gap.saw}) while ${String(held.length)} of ${String(titles.length)} did, so whether that entry is a real gap or one ShipCheck could not read is not known`
        : `no ${kind} that was opened showed it (${gap.saw})`,
    );
  }
  if (gaps.length > 0) return incomplete(hands, kind, held, titles, gaps.join("; and "));
  if (assertion.unresolved.length > 0) {
    return hands.stop("TEST_DATA_UNAVAILABLE", `Every ${kind} held for what was checked (${held.join("; ")}), but this part of the rule could not be turned into a check, so it is not reported as passed: “${assertion.unresolved.join("” and “")}”.`, true);
  }
  return hands.verdict(expected, `all ${String(titles.length)} ${kind} entries were opened: ${held.join("; ")}`, true, last.seen);
}

const ordinalWord = (n: number): string => ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"][n - 1] ?? `${String(n)}th`;

/** A rule about every entry that could not be taken to every entry. */
function incomplete(hands: Hands, kind: string, held: readonly string[], titles: readonly string[], why: string): AttemptResult {
  const done = held.length === 0 ? "none had been checked yet" : `${String(held.length)} of ${String(titles.length)} held before that (${held.join("; ")})`;
  return hands.stop("TEST_DATA_UNAVAILABLE", `The rule is about every ${kind}, and ${why}. ${done[0]?.toUpperCase() ?? ""}${done.slice(1)}, so the rule is not reported as held or broken.`, true);
}

/** A page with one thing to open and no list: "View role" on its own. */
function soleOpener(reading: Reading, kind: string): Pressable | null {
  const head = stems(kind).slice(-1);
  return pressables(reading).find((control) => /^(?:view|open|see|read|show)\b/iu.test(control.name) && coverage(head, control.name) > 0) ?? null;
}

/* ----------------------------------------------------------------------- */
/* Choosing                                                                 */
/* ----------------------------------------------------------------------- */

interface Option {
  readonly label: string;
  readonly input: PageInput | null;
  readonly control: Pressable;
  readonly via: "select" | "press";
}
interface Facet {
  readonly name: string;
  readonly options: readonly Option[];
}
const PLACEHOLDER_OPTION = /^\s*(?:all\b|any\b|every\b|none\b|-+|choose|select|please|default\b|featured\b|relevance\b)|^\s*$/iu;

/** The sets of choices a page offers: lists, radios, tick boxes and rows of buttons. */
function facetsOf(reading: Reading): readonly Facet[] {
  const { facts } = reading;
  const facets: Facet[] = facts.inputs.filter((input) => input.options.length > 1 && !input.disabled).map((input) => ({
    name: input.name,
    options: input.options.map((label) => ({ label, input, control: input, via: "select" as const })),
  }));
  const sets = new Map<string, Option[]>();
  for (const input of facts.inputs) {
    if (!/^(?:radio|checkbox|tab|switch)$/u.test(input.role) && !(input.role === "button" && input.group !== "")) continue;
    if (input.name === "" || input.disabled) continue;
    sets.set(input.group, [...(sets.get(input.group) ?? []), { label: input.name, input, control: input, via: "press" }]);
  }
  for (const [name, options] of sets) facets.push({ name, options });
  const listed = new Set(facts.items.filter(isEntry).filter((item) => item.text.length > 60).flatMap((item) => item.controls.map((control) => `${control.role}|${control.name}|${String(control.nth)}`)));
  const buttons = pressables(reading).filter((control) => control.role !== "link" && !listed.has(`${control.role}|${control.name}|${String(control.nth)}`) && !facts.inputs.some((input) => input.name === control.name));
  if (buttons.length > 0) facets.push({ name: "", options: buttons.map((control) => ({ label: control.name, input: null, control, via: "press" as const })) });
  const links = pressables(reading).filter((control) => control.role === "link" && !facts.menu.includes(control.name) && !listed.has(`${control.role}|${control.name}|${String(control.nth)}`));
  if (links.length > 0) facets.push({ name: "", options: links.map((control) => ({ label: control.name, input: null, control, via: "press" as const })) });
  return facets;
}

/** Finds the option a phrase names: "Knives category" on a Category list that offers Knives. */
function optionFor(reading: Reading, value: string, about: string): { facet: Facet; option: Option } | null {
  const want = stems(value);
  let best: { facet: Facet; option: Option; fit: number } | null = null;
  for (const facet of facetsOf(reading)) {
    const named = facet.name === "" ? 0 : Math.max(nameFit(about === "" ? value : about, facet.name) > 0 ? 1 : 0, coverage(stems(facet.name), value));
    for (const option of facet.options) {
      if (PLACEHOLDER_OPTION.test(option.label)) continue;
      const have = stems(option.label);
      let fit = nameFit(value, option.label);
      // Every word of the option is in the phrase, and what is left over names the list.
      if (fit < 2 && have.length > 0 && have.every((word) => want.includes(word)) && (named > 0 || have.length >= want.length - 1)) fit = 2;
      if (fit < 1) continue;
      fit += named * 0.5 + (option.input === null ? 0 : 0.25);
      if (best === null || fit > best.fit) best = { facet, option, fit };
    }
  }
  return best;
}

/** The set of choices a phrase names, where the phrase names the set and not one of them. */
function facetNamed(reading: Reading, phrases: readonly string[]): Facet | null {
  const facets = facetsOf(reading).filter((facet) => facet.name !== "");
  for (const phrase of phrases) {
    const found = facets.find((facet) => stems(phrase).length > 0 && (nameFit(phrase, facet.name) >= 1 || coverage(stems(facet.name), phrase) === 1));
    if (found !== undefined) return { ...found, options: found.options.filter((option) => !PLACEHOLDER_OPTION.test(option.label)) };
  }
  return null;
}

async function choose(hands: Hands, before: Reading, option: Option): Promise<Step<Reading>> {
  const control = option.input === null ? option.control : { role: option.input.role, name: option.input.name, nth: option.input.nth };
  if (option.input?.checked === true && option.input.role !== "checkbox" && option.input.role !== "switch") return before;
  const failed = await hands.act(`choose ${option.label}`, () =>
    option.via === "select" ? hands.adapter.selectOption(target(control), option.label) : hands.adapter.click(target(control)));
  if (failed !== null) return { stop: failed };
  hands.note(`Choose “${option.label}”.`);
  const after = await afterEffect(hands, before);
  return after ?? { stop: notSettled(hands, `after “${option.label}” was chosen`) };
}

/** Whether the page took the choice, as far as the control itself says. */
function tookChoice(after: Reading, option: Option): boolean | null {
  if (option.input === null) return null;
  const now = after.facts.inputs.find((input) => input.role === option.input?.role && input.name === option.input.name && input.nth === option.input.nth);
  if (now === undefined) return null;
  if (option.via === "select") {
    if (now.value === "") return null;
    // A list may report its option's words or that option's own value.
    return now.value.trim().toLowerCase() === option.label.trim().toLowerCase() ? true : now.options.includes(now.value) ? false : null;
  }
  return now.checked;
}

/* ----------------------------------------------------------------------- */
/* Judging claims on a page                                                 */
/* ----------------------------------------------------------------------- */

interface Ground {
  readonly reading: Reading;
  /** Names of the thing this page or panel is about. */
  readonly own: readonly string[];
  /** Set where only what an action brought may count as evidence. */
  readonly fresh: Scope | null;
  readonly before: Reading | null;
  /** Whether the document said which page this is about, or an action led here. */
  readonly placed: boolean;
}

/** Names for "whatever it opened", which no page prints as a label. */
const CONTENT_WORDS = new Set(stems("answer details detail content text article information description explanation full story body profile entry"));

function judge(claim: Claim, ground: Ground): Finding {
  const { reading, fresh } = ground;
  const { facts, seen } = reading;
  const scope = fresh ?? mainScope(facts, ground.own);
  switch (claim.kind) {
    case "attribute": {
      if (claim.every !== null) return judgeEvery(claim, { ...facts, items: facts.items.filter(isEntry) }, seen.visibleText);
      if (claim.entity !== null) return judgeAttribute(claim, fresh ?? facts);
      if (stems(claim.attribute).every((word) => CONTENT_WORDS.has(word)) && ground.before !== null) {
        const labelled = judgeAttribute(claim, { fields: scope.fields.filter((field) => sameName(claim.attribute, field.label)), statements: [] });
        if (labelled.state === "met" || (labelled.state === "broken" && labelled.missing !== true)) return labelled;
        const words = scope.statements.map((one) => one.text).filter((text) => !isPlaceholder(text));
        const longest = [...words].sort((left, right) => right.length - left.length)[0];
        if (longest !== undefined && longest.split(/\s+/u).length >= 3) return met(`it opened “${longest.slice(0, 120)}”`);
        return broken(scope.statements.length === 0 ? `it opened with no ${claim.attribute}` : `where the ${claim.attribute} belongs it reads “${scope.statements[0]?.text ?? ""}”`);
      }
      const own = judgeAttribute(claim, scope);
      if (own.state === "broken" && own.missing === true) {
        // Another entry of a list carries one, so this is about whose it is.
        const anywhere = judgeAttribute(claim, facts);
        if (anywhere.state !== "broken") return open(`${anywhere.saw}, and it could not be tied to what the rule is about`);
      }
      return own;
    }
    case "statement":
      return judgeStatement(claim, fresh ?? facts);
    case "count":
      return judgeCount(claim, { ...facts, items: facts.items.filter(isEntry) }, seen.visibleText);
    case "present": {
      const names = [...facts.inputs.map((input) => input.name), ...seen.roles.map((entry) => entry.name)];
      let there: boolean;
      let near = false;
      if (claim.shape === "list") {
        const list = entries(facts, claim.what);
        there = list.length >= 2;
        near = list.length === 1;
      } else if (claim.shape === "control") {
        const plain = claim.what.replace(/\s+(?:field|button|link|box|checkbox|menu|form|dropdown|drop-down|input|control|banner|panel)$/iu, "");
        const was = ground.before === null ? [] : [...ground.before.facts.inputs.map((input) => input.name), ...ground.before.seen.roles.map((entry) => entry.name)];
        const matching = names.filter((name) => nameFit(plain, name) >= 1.2);
        there = matching.length > 0;
        if (there && ground.before !== null && matching.every((name) => was.includes(name))) return open(`“${claim.what}” was there before anything was chosen, so nothing shows that choosing brought it`);
        near = !there && coverage(stems(plain), [...(seen.headings ?? []), ...names].join(" ")) === 1;
      } else {
        const wanted = claim.what.trim().toLowerCase();
        there = [seen.visibleText, seen.pageState, ...(seen.headings ?? []), ...names].join("\n").toLowerCase().replace(/\s+/gu, " ").includes(wanted.replace(/\s+/gu, " "));
      }
      if (near) return claim.absent ? open(`something like “${claim.what}” is there`) : open(`something like “${claim.what}” is there, and whether it is that could not be told`);
      if (claim.absent) return there ? broken(`“${claim.what}” is on the page`) : met(`“${claim.what}” is not on the page`);
      return there ? met(`“${claim.what}” is visible`) : { ...broken(`“${claim.what}” is not on the page`), missing: true, presence: true };
    }
    default:
      return open("this part of the rule was not checked");
  }
}

const quantity = (value: Quantity): string => `${{ equals: "", at_least: "at least ", at_most: "at most ", more_than: "more than ", less_than: "less than " }[value.bound]}${value.written}${value.period === "" ? "" : ` per ${value.period}`}`;

/** A claim in plain words, for the report. */
export function describeClaim(claim: Claim): string {
  const whose = (entity: string | null): string => (entity === null ? "" : ` for “${entity}”`);
  switch (claim.kind) {
    case "attribute": {
      const value = claim.literal !== null ? ` reading “${claim.literal}”` : claim.expected !== null ? ` of ${quantity(claim.expected)}` : claim.period !== "" ? ` per ${claim.period}` : "";
      return `${claim.every === null ? "" : `every ${claim.every} shows its `}${claim.attribute}${value} is ${claim.absent ? "not " : ""}shown${whose(claim.entity)}`;
    }
    case "statement": return `the page says that ${claim.text}${whose(claim.entity)}`;
    case "count": return claim.count === null ? `the figure given for ${claim.of} is how many are listed` : `${claim.bound === "equals" ? "" : `${claim.bound.replace("_", " ")} `}${String(claim.count)} ${claim.of} are listed`;
    case "present": return `“${claim.what}” is ${claim.absent ? "not " : ""}on the page`;
    case "arrival": return `“${claim.at}” is the page that opens`;
    case "membership": return claim.none ? "a search that nothing answers says so" : "the list holds what was asked for";
    case "order": return `the list is in order of ${claim.key}`;
    case "state": return `“${claim.control}” is ${claim.disabled ? "disabled" : "available"}${claim.until === null ? "" : ` until ${claim.until}`}`;
    case "refusal": return `“${claim.field}” refuses ${claim.inverse ? `anything but ${claim.given}` : claim.given}, with a message`;
  }
}

/** Reads what an action brought: a whole new page, or what is new on this one. */
function groundAfter(before: Reading, after: Reading, name: string): Ground {
  const own = [name, ...after.facts.titles];
  if (!samePage(before, after)) return { reading: after, own, fresh: null, before, placed: true };
  return { reading: after, own, fresh: added(before.facts, after.facts), before, placed: true };
}

/**
 * Judges every claim, giving a page that does not yet meet them one bounded
 * chance to finish arriving. One contradicted claim is a finding; one claim
 * without evidence, or one sentence nobody could read, means no pass.
 */
async function settleClaims(hands: Hands, assertion: Assertion, claims: readonly Claim[], first: Ground, again: (reading: Reading) => Ground, lead: string): Promise<AttemptResult> {
  const judged = await settledFindings(hands, claims, first, again);
  if (stopped(judged)) return judged.stop;
  return conclude(hands, assertion, claims, judged.findings, judged.ground, lead);
}

/** Judges every claim, with one bounded wait for a page that does not meet them yet. */
async function settledFindings(hands: Hands, claims: readonly Claim[], first: Ground, again: (reading: Reading) => Ground): Promise<Step<{ readonly ground: Ground; readonly findings: readonly Finding[] }>> {
  let ground = first;
  let findings = claims.map((claim) => judge(claim, ground));
  if (findings.some((one) => one.state !== "met") && hands.adapter.settle !== undefined) {
    const was = imprint(ground.reading);
    // A pass that is there to give the page time waits longer for what is not
    // there yet; a first pass gives it a moment.
    // Only what is not there yet can still arrive: a value that is there and
    // wrong is given the usual moment, not the longer wait.
    const absent = findings.some((one) => one.state === "open" || (one.state === "broken" && one.missing === true) || one.unnamed === true);
    const until = hands.now() + (hands.patience === "evidence" && absent ? PATIENT_WAIT_MS : CLAIM_WAIT_MS);
    while (hands.now() < until) {
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      const seen = await hands.observe();
      if (imprint(readingOf(seen)) === was) continue;
      const settled = await hands.settled();
      if (settled === null) return { stop: notSettled(hands, "while it was being read") };
      ground = again(readingOf(settled));
      findings = claims.map((claim) => judge(claim, ground));
      break;
    }
  }
  return { ground, findings };
}

async function conclude(hands: Hands, assertion: Assertion, claims: readonly Claim[], findings: readonly Finding[], ground: Pick<Ground, "reading" | "placed">, lead: string): Promise<AttemptResult> {
  const expected = `${lead}${claims.map(describeClaim).join(", and ")}`;
  const wrong = findings.filter((one) => one.state === "broken");
  // A defect is reported only from CONTRARY evidence — a value or state found
  // on the page that disagrees with the rule. Evidence that was simply not
  // found (a `missing` finding) never establishes a defect, even when the right
  // page was reached: the words may be split across a table's cells, held
  // behind a control, or rendered in a way this reader did not parse, and
  // calling that a defect is a false positive. Missing evidence becomes
  // "unchecked" below, with a specific reason. This applies the integrity
  // principle uniformly, and is the single biggest cause of the false
  // positives Task 7G reported; the cost is that a genuine defect which shows
  // only as an absence (a value removed on the right page) now reads unchecked
  // rather than failed — the honest trade the brief asks for.
  const certain = wrong.filter((one) => one.missing !== true);
  if (certain.length > 0) return hands.verdict(expected, certain.map((one) => one.saw).join("; "), false, ground.reading.seen);
  const unsure = findings.filter((one) => one.state !== "met");
  if (unsure.length > 0) {
    // Evidence that was simply not found may be on another page, or in a
    // section the page holds closed, so a different pass may still find it.
    // Evidence that was found but could not be bound will read the same way
    // however often it is read, so that stop is final.
    const absent = unsure.some((one) => one.missing === true || one.state === "broken");
    return hands.stop("TEST_DATA_UNAVAILABLE", `The page was read, but it does not show enough to say whether this holds: ${unsure.map((one) => (one.missing === true ? (ground.placed ? `${one.saw}, and it could not be found on the page reached (it may be split across the layout, behind a control, or rendered in a way ShipCheck did not parse), so this is not treated as a defect` : `${one.saw}, and the document does not say which page it should be on`) : one.saw)).join("; ")}.`, !absent);
  }
  if (assertion.unresolved.length > 0) {
    return hands.stop("TEST_DATA_UNAVAILABLE", `Part of this requirement was checked and held (${findings.map((one) => one.saw).join("; ")}), but this part of it could not be turned into a check, so it is not reported as passed: “${assertion.unresolved.join("” and “")}”.`, true);
  }
  return hands.verdict(expected, findings.map((one) => one.saw).join("; "), true, ground.reading.seen);
}

/* ----------------------------------------------------------------------- */
/* Arriving                                                                 */
/* ----------------------------------------------------------------------- */

function judgeArrival(at: string, pressed: string, before: Reading, after: Reading): Finding {
  const want = stems(at);
  const heads = headingsOf(after);
  const address = pathWords(after.seen.origin);
  const moved = after.seen.origin !== before.seen.origin;
  const title = selfName(after);
  if (imprint(before) === imprint(after)) {
    return isPage(before, at) ? open(`“${at}” was already the page before “${pressed}” was pressed`) : broken("the page did not change");
  }
  if (isErrorPage(after)) return broken(`it opened “${title || after.seen.pageState}”, which is an error page`);
  const onHeading = coverage(want, heads);
  const freshHeading = (after.seen.headings ?? []).some((heading) => !(before.seen.headings ?? []).includes(heading) && coverage(want, heading) > 0);
  const retitled = !samePage(before, after);
  const body = `${heads} ${after.facts.statements.map((one) => one.text).join(" ")} ${after.facts.fields.map((field) => `${field.label} ${field.value}`).join(" ")}`;
  if (onHeading === 1 && (moved || retitled || freshHeading)) return met(moved ? `the address moved, and the page is headed “${title}”` : `a heading for “${at}” appeared`);
  if (onHeading > 0 && coverage(want, body) === 1 && (moved || retitled || freshHeading)) return met(`the page headed “${title}” is about ${at}`);
  const byAddress = coverage(want, address) === 1 && moved;
  if (byAddress && title === "") return met(`the address moved to one named for “${at}”`);
  if (byAddress && coverage(want, body) === 1) return open(`the address is named for “${at}”, but the page is headed “${title}”`);
  if (moved || retitled) {
    return onHeading === 0 ? broken(`it opened “${title || address}”, which is not “${at}”`) : open(`it opened “${title}”, and whether that is “${at}” could not be told`);
  }
  // A panel on the same page: it has to say what it is.
  const brought = added(before.facts, after.facts).statements.map((one) => `${one.entity} ${one.text}`).join(" ");
  if (coverage(want, brought) === 1) return met(`content about “${at}” appeared`);
  return brought === "" ? broken("nothing about it appeared, and the page did not change address") : open(`what appeared does not say it is “${at}”`);
}

/* ----------------------------------------------------------------------- */
/* Forms                                                                    */
/* ----------------------------------------------------------------------- */

const isText = (input: PageInput): boolean => /^(?:textbox|searchbox|spinbutton|combobox)$/u.test(input.role) && input.options.length === 0;
const isSearch = (input: PageInput): boolean => input.role === "searchbox" || input.type === "search" || /\b(?:search|find|look up|filter|keywords?)\b/iu.test(input.name);
const AGREES = /\b(?:agree|accept|declare|confirm|consent|terms|privacy|understand|certify|acknowledge)\b/iu;
const dayFrom = (now: number, days: number): string => new Date(now + days * 86_400_000).toISOString().slice(0, 10);

/** A valid entry nobody real owns, for a field, from what the field says it is. */
function syntheticFor(input: PageInput, now: number): string {
  const name = input.name.toLowerCase();
  if (input.type === "date") return /birth|born|dob/u.test(name) ? "1990-04-12" : dayFrom(now, 30);
  if (input.type === "email" || /e-?mail/u.test(name)) return SYNTHETIC_VALUES.email;
  if (input.type === "tel" || /phone|mobile|tel\b/u.test(name)) return "5550102030";
  if (input.type === "url" || /website|url/u.test(name)) return "https://example.com";
  if (input.type === "time") return "10:00";
  if (/zip/u.test(name)) return "10001";
  if (/pin ?code/u.test(name)) return SYNTHETIC_VALUES.pincode;
  if (/post ?code/u.test(name)) return "SW1A 1AA";
  if (input.role === "spinbutton" || input.type === "number" || /\b(?:quantity|number of|how many|age|guests)\b/u.test(name)) return "2";
  if (/name/u.test(name)) return SYNTHETIC_VALUES.name;
  if (/address|street/u.test(name)) return "1 Example Street";
  if (/city|town/u.test(name)) return "Exampletown";
  return "Example entry";
}

const find = (reading: Reading, input: PageInput): PageInput | undefined =>
  reading.facts.inputs.find((one) => one.role === input.role && one.name === input.name && one.nth === input.nth);

async function type(hands: Hands, input: PageInput, value: string, what: string): Promise<AttemptResult | null> {
  const failed = await hands.act("fill_field", () => hands.adapter.fill(target(input), value));
  if (failed !== null) return failed;
  // The record names the field and the kind of entry, never what was typed.
  hands.note(`Type ${what} into “${input.name}”.`);
  if (hands.adapter.leave !== undefined) await hands.adapter.leave(target(input));
  return null;
}

/** Fills in the rest of a form with valid made-up entries, leaving some fields alone. */
async function completeForm(hands: Hands, reading: Reading, form: number, except: readonly PageInput[]): Promise<Step<Reading>> {
  let here = reading;
  const done = new Set<string>();
  const key = (input: PageInput): string => `${input.role}|${input.name}|${input.group}|${String(input.nth)}`;
  const left = new Set(except.map(key));
  // A choice can bring more fields with it, so the form is read again each time.
  for (let guard = 0; guard < 14 && hands.actionsLeft() > 2; guard += 1) {
    const next = here.facts.inputs.find((input) => {
      if (input.form !== form || input.disabled || input.name === "" || done.has(key(input)) || left.has(key(input)) || isSearch(input)) return false;
      if (input.role === "radio") return !here.facts.inputs.some((other) => other.role === "radio" && other.group === input.group && other.form === form && (other.checked || done.has(key(other))));
      if (input.role === "checkbox" || input.role === "switch") return !input.checked && (input.required || AGREES.test(input.name));
      if (input.options.length > 1) return input.value === "" || PLACEHOLDER_OPTION.test(input.value);
      return isText(input) && input.value === "";
    });
    if (next === undefined) break;
    done.add(key(next));
    const unsafe = checkTargetIsSafe({ role: next.role, name: next.name });
    if (unsafe !== null || next.type === "password" || next.type === "file") {
      if (!next.required) continue;
      return { stop: hands.stop("AUTHENTICATION_REQUIRED", `The form needs “${next.name}”, which ShipCheck never fills in, so it was not completed.`, true) };
    }
    const option = next.options.find((label) => !PLACEHOLDER_OPTION.test(label));
    const failed = next.options.length > 1
      ? option === undefined ? null : await hands.act(`choose ${option}`, () => hands.adapter.selectOption(target(next), option))
      : isText(next) ? await type(hands, next, syntheticFor(next, hands.now()), "a sample entry")
        : await hands.act(`tick ${next.name}`, () => hands.adapter.click(target(next)));
    if (failed !== null) return { stop: failed };
    if (!isText(next)) hands.note(next.options.length > 1 ? `Choose “${option ?? ""}” in “${next.name}”.` : `Tick “${next.name}”.`);
    const seen = await hands.observe();
    here = readingOf(seen);
  }
  const settled = await hands.settled();
  return settled === null ? { stop: notSettled(hands, "while its form was being filled in") } : readingOf(settled);
}

const SUBMITS = /\b(?:submit|send|apply|continue|register|request|confirm|create|join|place|book|reserve|enquire|enrol|enroll|check|save|next|sign up|get|go|order)\b/iu;

function submitControl(reading: Reading, near: string): Pressable | null {
  const buttons = pressables(reading).filter((control) => control.role === "button" && !/\b(?:cookies?|close|cancel|clear|reset|search|menu|back)\b/iu.test(control.name));
  const scored = buttons.map((control) => ({ control, fit: (SUBMITS.test(control.name) ? 1 : 0) + coverage(stems(control.name), near) })).filter((entry) => entry.fit >= 1);
  const best = scored.sort((left, right) => right.fit - left.fit)[0]?.control;
  if (best !== undefined) return best;
  // A page with one button and nothing listed on it has only one way to send.
  const lone = pressables(reading).filter((control) => control.role === "button" && !isOff(reading, control));
  return lone.length === 1 && reading.facts.items.filter(isEntry).length < 2 ? lone[0] ?? null : null;
}

function isOff(reading: Reading, control: { readonly name: string }): boolean {
  return (reading.seen.disabledControls ?? []).some((name) => name === control.name) || reading.facts.inputs.some((input) => input.name === control.name && input.disabled);
}

async function submit(hands: Hands, reading: Reading, near: string): Promise<Step<Reading> | null> {
  const control = submitControl(reading, near);
  if (control === null) return null;
  const refused = checkSubmission(hands.policy, control.name);
  if (refused !== null) return { stop: hands.stop("NAVIGATION_BLOCKED", refused.detail, true) };
  if (isOff(reading, control)) return null;
  return press(hands, reading, control, "Press");
}

const TURNS_AWAY = /\b(?:invalid|not (?:a )?valid|must|required|require|enter|cannot|can[’']t|too (?:short|long|early|late|big|small)|should|only|please|check|needs?|missing|incorrect|wrong|error|not accepted|not allowed|at least|at most|use)\b/iu;
const WENT_THROUGH = /\b(?:thank you|thanks|success|successful(?:ly)?|saved|sent|received|confirmed|welcome|on its way|we[’']ll be in touch|submitted|accepted|reference)\b/iu;

/** The entries that a rule says must be turned away, worked out from its own words. */
export function refusedEntries(given: string, inverse: boolean, field: Pick<PageInput, "name" | "type">, now: number): readonly { value: string; what: string }[] {
  const text = given.toLowerCase();
  const quoted = /[“"]([^”"]+)[”"]/u.exec(given)?.[1];
  if (quoted !== undefined && !inverse) return [{ value: quoted, what: "the entry the rule names" }];
  const about = `${field.name} ${field.type}`.toLowerCase();
  const figure = quantitiesIn(given)[0];
  const digits = (length: number): string => "1234567890".repeat(4).slice(0, Math.max(0, length));
  if (inverse) {
    if (figure !== undefined && /\bdigits?\b/u.test(text)) return [{ value: digits(figure.value - 1), what: "one digit too few" }, { value: "a".repeat(figure.value), what: "letters" }];
    if (figure !== undefined && /\b(?:characters?|letters?)\b/u.test(text)) return [{ value: "a".repeat(figure.value + 1), what: "one character too many" }];
    if (/\b(?:digits|numbers|numeric|figures)\b/u.test(text)) return [{ value: "abcdef", what: "letters" }];
    if (/\bletters\b/u.test(text)) return [{ value: "12345", what: "digits" }];
    if (/\bvalid\b/u.test(text)) return refusedEntries("an invalid entry", false, field, now);
    if (/\bfuture\b/u.test(text)) return [{ value: dayFrom(now, -400), what: "a past date" }];
    if (/\bpast\b/u.test(text)) return [{ value: dayFrom(now, 400), what: "a future date" }];
    return [];
  }
  if (/\b(?:empty|blank|missing|nothing)\b/u.test(text)) return [{ value: "", what: "nothing" }];
  if (/\b(?:no|without(?: an?| any)?|missing(?: an?| the| its)?|lacks?(?: an?)?|lacking(?: an?)?)\s+(?:full |valid )?(?:dot|domain)\b/u.test(text)) return [{ value: "shopper@example", what: "an address with no full domain" }];
  if (/@|\bat (?:sign|symbol)\b/u.test(text)) return [{ value: "shopper.example.com", what: "an address with no at sign" }];
  if (/\b(?:dot|domain)\b/u.test(text)) return [{ value: "shopper@example", what: "an address with no full domain" }];
  if (/\bfuture\b/u.test(text)) return [{ value: dayFrom(now, 400), what: "a future date" }];
  if (/\b(?:past|earlier|already gone)\b/u.test(text)) return [{ value: dayFrom(now, -400), what: "a past date" }];
  if (/\bnegative\b/u.test(text)) return [{ value: "-1", what: "a negative number" }];
  if (figure !== undefined && /\b(?:digits?|characters?|letters?)\b/u.test(text)) {
    const make = (length: number): string => (/\bdigits?\b/u.test(text) || /phone|zip|code|number/u.test(about) ? digits(length) : "a".repeat(Math.max(0, length)));
    if (figure.bound === "less_than" || /\b(?:fewer|less|shorter|under|below)\b/u.test(text)) return [{ value: make(figure.value - 1), what: "an entry that is too short" }];
    if (figure.bound === "more_than" || /\b(?:more|longer|over|above)\b/u.test(text)) return [{ value: make(figure.value + 1), what: "an entry that is too long" }];
  }
  if (figure !== undefined && figure.type === "number") {
    if (figure.bound === "less_than") return [{ value: String(figure.value - 1), what: "a number that is too small" }];
    if (figure.bound === "more_than") return [{ value: String(figure.value + 1), what: "a number that is too large" }];
    if (figure.bound === "equals") return [{ value: String(figure.value), what: "the number the rule names" }];
  }
  if (/\bletters?\b|\bwords\b/u.test(text)) return [{ value: "abcdef", what: "letters" }];
  if (/\b(?:digits?|numbers?)\b/u.test(text) && !/number/u.test(about)) return [{ value: "12345", what: "digits" }];
  if (/\bspaces?\b/u.test(text)) return [{ value: "a b", what: "an entry with a space in it" }];
  if (/\b(?:invalid|incorrect|malformed|wrong|bad|not valid|incomplete|badly formed|improper)\b/u.test(text)) {
    if (/e-?mail/u.test(about)) return [{ value: "shopper.example.com", what: "an address that is not valid" }];
    if (/phone|mobile|tel/u.test(about)) return [{ value: "abc", what: "letters" }];
    if (/zip|post ?code|pin ?code/u.test(about)) return [{ value: "1", what: "a code that is too short" }];
    if (/url|website/u.test(about)) return [{ value: "not a website", what: "words that are no address" }];
  }
  return [];
}

/** Judges whether a field turns an entry away and says so. */
async function runRefusal(hands: Hands, assertion: Assertion, claim: Extract<Claim, { kind: "refusal" }>, start: Reading): Promise<AttemptResult> {
  let here = start;
  const fieldIn = (reading: Reading): PageInput | undefined =>
    reading.facts.inputs.filter((input) => isText(input) && !isSearch(input) || input.type === "date").map((input) => ({ input, fit: nameFit(claim.field, input.name) }))
      .filter((entry) => entry.fit >= 1).sort((left, right) => right.fit - left.fit)[0]?.input;
  let field = fieldIn(here);
  if (field === undefined) {
    const went = await travel(hands, claim.field, here);
    if (went !== null && stopped(went)) return went.stop;
    if (went !== null) {
      here = went;
      field = fieldIn(here);
    }
  }
  if (field === undefined) {
    const went = await seek(hands, here, assertion.original, (reading) => fieldIn(reading) !== undefined);
    if (went !== null && stopped(went)) return went.stop;
    if (went !== null) {
      here = went;
      field = fieldIn(here);
    }
  }
  if (field === undefined) return hands.stop("INPUT_NOT_FOUND", `No field on the page reads like “${claim.field}”, so nothing was typed.`);
  const tries = refusedEntries(claim.given, claim.inverse, field, hands.now());
  if (tries.length === 0) return hands.stop("TEST_DATA_UNAVAILABLE", `The document does not say what “${claim.field}” has to turn away in a way that gives an entry to try (“${claim.given}”).`, true);

  const seen: string[] = [];
  const others = (reading: Reading): readonly string[] => reading.facts.inputs.filter((input) => input.name !== field?.name && input.name !== "").map((input) => input.name);
  for (const entry of tries) {
    const now: PageInput = find(here, field) ?? field;
    const before = here;
    const failed = await type(hands, now, entry.value, entry.value === "" ? "nothing" : entry.what);
    if (failed !== null) return failed;
    const read = await hands.settled();
    if (read === null) return notSettled(hands, "after the entry was typed");
    here = readingOf(read);

    const answer = (from: Reading, to: Reading): { kind: "refused" | "through"; text: string } | null => {
      const was = new Set([...from.seen.visibleText.split("\n"), ...(from.seen.messages ?? [])].map((line) => line.trim()));
      const lines = [...to.seen.visibleText.split("\n"), ...(to.seen.messages ?? [])].map((line) => line.trim()).filter((line) => line !== "" && !was.has(line));
      for (const line of lines) {
        const others_ = others(to).filter((name) => nameFit(name, line) > 0 || coverage(stems(name), line) === 1);
        const own = coverage(stems(claim.field), line) > 0 || coverage(stems(now.name), line) > 0;
        // A message that names another field is about that field.
        if (!own && others_.length > 0) continue;
        if (TURNS_AWAY.test(line) && !/\b(?:thank you|successfully)\b/iu.test(line)) return { kind: "refused", text: line };
        // "A library card number has exactly 10 digits": a new line about this
        // very field, saying what it must hold, with no word of the form going through.
        if (own && !WENT_THROUGH.test(line) && /\b(?:must|has|have|needs?|should|only|exactly|at least|at most|between|cannot|can't|is not|isn't|too)\b/iu.test(line) && !lines.some((other) => WENT_THROUGH.test(other))) return { kind: "refused", text: line };
      }
      const through = lines.find((line) => WENT_THROUGH.test(line));
      return through === undefined ? null : { kind: "through", text: through };
    };
    let said = answer(before, here);
    if (said === null) {
      // Nothing yet, so the entry is put to the form with everything else valid.
      const filled = await completeForm(hands, here, now.form, [now]);
      if (stopped(filled)) return filled.stop;
      const ready = filled;
      const sent = await submit(hands, ready, assertion.original);
      if (sent !== null && stopped(sent)) return sent.stop;
      if (sent !== null) {
        said = answer(ready, sent);
        here = sent;
        const complaint = find(sent, now)?.complaint ?? "";
        if (said === null && complaint !== "") said = { kind: "refused", text: complaint };
      } else {
        const button = submitControl(ready, assertion.original);
        if (button === null) return hands.stop("CONTROL_NOT_FOUND", `“${now.name}” took ${entry.what} without a word, and the form has no button that would send it, so whether it is refused could not be told.`);
        // The button is off. If a valid entry turns it on, the bad one was the reason.
        const valid = await type(hands, find(ready, now) ?? now, syntheticFor(now, hands.now()), "a valid entry");
        if (valid !== null) return valid;
        const after = await hands.settled();
        if (after === null) return notSettled(hands, "after a valid entry was typed");
        here = readingOf(after);
        if (isOff(here, button)) return hands.stop("TEST_DATA_UNAVAILABLE", `The form's “${button.name}” button could not be made available, so how it answers ${entry.what} was not seen.`, true);
        return hands.verdict(describeClaim(claim), `“${button.name}” was unavailable with ${entry.what} in “${now.name}”, but no message said why`, false, here.seen);
      }
    }
    if (said?.kind === "refused") {
      seen.push(`“${said.text}” appeared for ${entry.what}`);
      continue;
    }
    return hands.verdict(describeClaim(claim), said === null ? `no message appeared for ${entry.what} and the entry was accepted` : `${entry.what} was accepted, and the page answered with a success message`, false, here.seen);
  }
  return conclude(hands, assertion, [claim], [met(seen.join("; "))], { reading: here, placed: true }, "");
}

/** Judges a control's state, and what the document says changes it. */
async function runState(hands: Hands, assertion: Assertion, claim: Extract<Claim, { kind: "state" }>, begin: Reading): Promise<AttemptResult> {
  const nameIn = (reading: Reading): string | undefined => {
    const names = [...new Set([...pressables(reading).map((control) => control.name), ...reading.facts.inputs.map((input) => input.name), ...(reading.seen.disabledControls ?? [])])];
    return names.map((one) => ({ one, fit: nameFit(claim.control, one) })).filter((entry) => entry.fit >= 1).sort((left, right) => right.fit - left.fit)[0]?.one;
  };
  // A page that only links to the control ("Get my quote" on the home page) is
  // not where it waits: the page that holds the control and something that
  // could make the condition true is looked for first.
  const until = (claim.until ?? "").toLowerCase();
  const needs = (input: PageInput): boolean => !input.disabled && !isSearch(input) && (/\b(?:tick|check|accept|agree|consent|declar|confirm)/u.test(until) ? /^(?:checkbox|switch)$/u.test(input.role) : true);
  const whole = (reading: Reading): boolean => nameIn(reading) !== undefined && (claim.until === null || reading.facts.inputs.some(needs));
  const both = claim.until === null ? null : await seek(hands, begin, assertion.original, whole);
  if (both !== null && stopped(both)) return both.stop;
  const went = both ?? await seek(hands, begin, assertion.original, (reading) => nameIn(reading) !== undefined);
  if (went !== null && stopped(went)) return went.stop;
  const start = went ?? begin;
  const name = nameIn(start);
  if (name === undefined) return hands.stop("CONTROL_NOT_FOUND", `No control named “${claim.control}” was on the page, so its state could not be read.`);
  if (start.seen.disabledControls === undefined) return hands.stop("UNKNOWN_EXECUTION_ERROR", `Whether “${name}” can be pressed was not reported by this browser, so its state was not read.`);
  const off = (reading: Reading): boolean => isOff(reading, { name });
  const word = (disabled: boolean): string => (disabled ? "unavailable" : "available");
  const say = (disabled: boolean): string => `“${name}” is ${word(disabled)}`;
  if (claim.until === null) return conclude(hands, assertion, [claim], [off(start) === claim.disabled ? met(say(off(start))) : broken(say(off(start)))], { reading: start, placed: true }, "");

  const text = claim.until.toLowerCase();
  const subject = text.replace(/\s+(?:is|are|has been|have been|gets?|becomes?|was|were)\s+.*$/u, "").replace(/^(?:an?|the|you|they|visitors?|users?)\s+/u, "").replace(/^(?:tick|accept|choose|select|enter|type|fill in|agree to|provide|pick)s?\s+/u, "");
  const ticks = /\b(?:tick|check|accept|agree|consent|declar|confirm)/u.test(text);
  const types = /\b(?:enter|typ|fill|provid|given|complet|written|added)/u.test(text);
  const everything = /\b(?:all|every|each|required|mandatory|form)\b/u.test(subject);
  const suits = (input: PageInput): boolean =>
    ticks && /^(?:checkbox|switch)$/u.test(input.role) || types && isText(input) && !isSearch(input) || !ticks && !types && (input.options.length > 1 || /^(?:radio|checkbox|tab)$/u.test(input.role));
  const fits = (input: PageInput): number => Math.max(nameFit(subject, input.name), input.group === "" ? 0 : nameFit(subject, input.group), coverage(stems(subject), `${input.name} ${input.group}`));
  const suitable = start.facts.inputs.filter((input) => !input.disabled && suits(input));
  const ranked = suitable.map((input) => ({ input, fit: fits(input) })).filter((entry) => entry.fit > 0).sort((left, right) => right.fit - left.fit);
  const key = ranked[0]?.input ?? (suitable.length === 1 ? suitable[0] : undefined);
  if (key === undefined && !everything) return hands.stop("INPUT_NOT_FOUND", `Nothing on the page could make it true that ${claim.until}, so only the starting state of “${name}” could be read.`);
  if (key !== undefined && !everything && (key.checked && /^(?:checkbox|switch)$/u.test(key.role) || isText(key) && key.value !== "")) {
    return hands.stop("TEST_DATA_UNAVAILABLE", `It was already true that ${claim.until} when the page opened, so the state before that could not be read.`, true);
  }
  const expected = describeClaim(claim);
  if (off(start) !== claim.disabled) return hands.verdict(expected, `${say(off(start))} before ${claim.until}`, false, start.seen);

  // Everything but the condition first: the control must still be waiting for it.
  const form = key?.form ?? start.facts.inputs.find((input) => !isSearch(input))?.form ?? -1;
  const set = key === undefined ? [] : start.facts.inputs.filter((input) => key.role === "radio" ? input.role === "radio" && input.group === key.group : input === key);
  const rest = await completeForm(hands, start, form, everything ? [] : set);
  if (stopped(rest)) return rest.stop;
  let here = rest;
  if (key !== undefined && !everything) {
    if (off(here) !== claim.disabled) return hands.verdict(expected, `${say(off(here))} before ${claim.until}`, false, here.seen);
    const now = find(here, key) ?? key;
    const option = now.options.find((label) => !PLACEHOLDER_OPTION.test(label));
    const failed = now.options.length > 1
      ? option === undefined ? hands.stop("TEST_DATA_UNAVAILABLE", `“${now.name}” offers nothing to choose.`, true) : await hands.act(`choose ${option}`, () => hands.adapter.selectOption(target(now), option))
      : isText(now) ? await type(hands, now, syntheticFor(now, hands.now()), "a sample entry") : await hands.act(`tick ${now.name}`, () => hands.adapter.click(target(now)));
    if (failed !== null) return failed;
    hands.note(`Make it true that ${claim.until}.`);
    const after = await afterEffect(hands, here);
    if (after === null) return notSettled(hands, `after ${claim.until}`);
    here = after;
  }
  if (off(here) !== claim.disabled) return conclude(hands, assertion, [claim], [met(`“${name}” was ${word(claim.disabled)}, and became ${word(!claim.disabled)} once ${claim.until}`)], { reading: here, placed: true }, "");
  // Another field may be what it is waiting for.
  const waiting = here.facts.inputs.filter((input) => input.form === form && !input.disabled && !isSearch(input) && (input.complaint !== "" || (input.required && input.value === "" && !input.checked)));
  if (waiting.length > 0) return hands.stop("TEST_DATA_UNAVAILABLE", `“${name}” was still ${word(claim.disabled)} once ${claim.until}, but “${waiting[0]?.name ?? ""}” was not complete either, so which of them it waits for could not be told.`, true);
  return hands.verdict(expected, `“${name}” was still ${word(claim.disabled)} once ${claim.until}`, false, here.seen);
}

/* ----------------------------------------------------------------------- */
/* Lists                                                                    */
/* ----------------------------------------------------------------------- */

const plural = (count: number): string => `${String(count)} ${count === 1 ? "entry" : "entries"}`;
const texts = (items: readonly PageItem[]): string => items.map((item) => item.text).join("\n");
/** Results that do not hold what was searched for, and whether the search brought them in. */
const unrelated = (strays: readonly PageItem[], before: readonly PageItem[]): string => {
  const fresh = strays.every((item) => !before.some((other) => other.title === item.title));
  return `${String(strays.length)} unrelated ${strays.length === 1 ? "result" : "results"} ${fresh ? "appeared that the page had not listed before" : strays.length === 1 ? "is listed" : "are listed"}`;
};
const lettersOf = (text: string): readonly string[] => text.match(/\p{L}[\p{L}’'-]*/gu) ?? [];
const holds = (text: string, word: string): boolean => text.toLowerCase().includes(word.toLowerCase());

/** The same list after something was done to it, or nothing where it is gone. */
function sameList(before: readonly PageItem[], after: Reading, noun: string): readonly PageItem[] {
  const list = entries(after.facts, noun);
  if (before.length === 0) return list;
  const known = new Set(before.map((item) => item.title));
  if (list.some((item) => known.has(item.title)) || (list.length > 0 && list[0]?.under === before[0]?.under && list[0]?.group === before[0]?.group)) return list;
  // One entry on its own repeats nothing, so it does not read as a list. The
  // entries known from before are looked for by name, as lines of their own.
  const lines = new Set(after.seen.visibleText.split("\n").map((line) => line.trim().toLowerCase()));
  return before.filter((item) => lines.has(item.title.trim().toLowerCase()) || lines.has(item.text.trim().toLowerCase()));
}

interface Searching {
  readonly field: PageInput;
  readonly list: readonly PageItem[];
  /** Judge by what entries are called, where the document says so. */
  readonly byTitle: boolean;
}

/** Words worth searching for: ones the page itself shows on some entries and not on others. */
export function searchWords(items: readonly PageItem[], byTitle: boolean, kind: string, choices: readonly string[]): readonly string[] {
  const label = kind === "" ? "" : items[0]?.fields.find((field) => sameName(kind, field.label) && field.value !== "")?.label ?? "";
  const parts = items.map((item) => {
    if (byTitle) return item.title;
    if (label !== "") return item.fields.find((field) => field.label === label)?.value ?? "";
    // "A trade", "a customer": something the entry says about itself, that is
    // neither its name nor one of the choices a list on the page offers.
    const rest = kind === "" ? item.text : item.text.replace(item.title, " ").replaceAll(item.title, " ");
    return rest;
  });
  const listed = new Set(choices.flatMap((choice) => lettersOf(choice.toLowerCase())));
  const labels = new Set(items.flatMap((item) => item.fields.flatMap((field) => (field.label === item.title ? [] : lettersOf(field.label.toLowerCase())))));
  const controls = new Set(items.flatMap((item) => item.controls.filter((control) => control.name !== item.title).flatMap((control) => lettersOf(control.name.replace(item.title, "").toLowerCase()))));
  const scores = new Map<string, number>();
  parts.forEach((part) => {
    lettersOf(part).forEach((word, index) => {
      const key = word.toLowerCase();
      if (key.length < 4 || scores.has(key)) return;
      const held = parts.filter((other) => holds(other, key)).length;
      if (held === items.length) return;
      if (kind !== "" && !byTitle && (listed.has(key) || labels.has(key) || controls.has(key) || !/^\p{Lu}/u.test(word))) return;
      // A word that is not the first of its name tells a real search from one
      // that only compares beginnings, and one on several entries from a lookup.
      const elsewhere = byTitle && items.some((item) => !holds(item.title, key) && holds(item.text, key));
      scores.set(key, (index > 0 && byTitle ? 2 : 0) + (held > 1 ? 2 : 0) + (elsewhere ? 1 : 0) - (byTitle ? 0 : Math.min(index, 9) / 10));
    });
  });
  return [...scores].sort((left, right) => right[1] - left[1]).map(([word]) => word);
}

async function search(hands: Hands, from: Reading, searching: Searching, word: string): Promise<Step<{ after: Reading; ran: boolean }>> {
  const field = find(from, searching.field) ?? searching.field;
  const failed = await hands.act("fill_field", () => hands.adapter.fill(target(field), word));
  if (failed !== null) return { stop: failed };
  hands.note(`Search for “${word}” in “${field.name}”.`);
  const was = texts(sameList(searching.list, from, ""));
  const typed = await hands.settled();
  if (typed === null) return { stop: notSettled(hands, `after “${word}” was typed`) };
  let after = readingOf(typed);
  const moved = (reading: Reading): boolean => !samePage(from, reading) || texts(entries(reading.facts, "")) !== was || NOTHING_FOUND.test(reading.seen.visibleText) !== NOTHING_FOUND.test(from.seen.visibleText);
  if (moved(after)) return { after, ran: true };
  // Typing alone did nothing, so the search is sent the way a person would.
  const go = pressables(after).filter((control) => control.role === "button").find((control) => /^(?:search|find|go|look ?up|submit|apply|show results?|filter)\b/iu.test(control.name) && !isOff(after, control));
  let sent = false;
  if (go !== undefined) {
    const next = await press(hands, after, go, "Press");
    if (stopped(next)) return next;
    after = next;
    sent = true;
  } else if (hands.adapter.enter !== undefined) {
    const enter = hands.adapter.enter.bind(hands.adapter);
    const entered = await hands.act("press Enter", () => enter(target(field)));
    if (entered === null) {
      hands.note("Press Enter in the search field.");
      const next = await afterEffect(hands, after);
      if (next === null) return { stop: notSettled(hands, `after the search for “${word}”`) };
      after = next;
      sent = true;
    }
  }
  return { after, ran: sent || moved(after) };
}

/** Puts a word no page would hold through the search, to see whether it does anything. */
const NOWHERE = "zqxvjk";

function searchField(reading: Reading, about: string): PageInput | undefined {
  const fields = reading.facts.inputs.filter((input) => isText(input) && !input.disabled && input.type !== "date");
  return fields.find(isSearch) ?? fields.find((input) => about !== "" && nameFit(about, input.name) >= 1) ?? (fields.length === 1 && entries(reading.facts, "").length > 1 ? fields[0] : undefined);
}

async function runSearch(hands: Hands, assertion: Assertion, claim: Extract<Claim, { kind: "membership" }>, start: Reading): Promise<AttemptResult> {
  const { original, action } = assertion;
  const looked = /\b(?:search|look)\w*\b.*?\bfor\s+(?:an?|any|the|some)\s+(.+?)(?=\s+(?:that|which|lists?|shows?|returns?|displays?|gives?|must|should|will|finds?|brings?|leaves?|narrows?|only|in|on|by)\b|[,.]|$)/iu.exec(original)?.[1] ?? "";
  const byTitle = /\b(?:name|title|called)s?\b/iu.test(original);
  const plainWord = looked === "" || /\b(?:words?|terms?|text|phrase|keywords?|something|anything|name|title)\b/iu.test(looked) || byTitle;
  const kind = plainWord ? "" : looked.replace(/^.*\s/u, "");
  let here = start;
  let field = searchField(here, looked);
  if (field === undefined) {
    const went = await towardsList(hands, claim.noun || action.target || looked, here);
    if (stopped(went)) return went.stop;
    here = went;
    field = searchField(here, looked);
  }
  if (field === undefined) {
    const went = await travel(hands, "search", here);
    if (went !== null && stopped(went)) return went.stop;
    if (went !== null) {
      here = went;
      field = searchField(here, looked);
    }
  }
  if (field === undefined) {
    const went = await seek(hands, here, original, (reading) => reading.facts.inputs.some((input) => isText(input) && isSearch(input) && !input.disabled));
    if (went !== null && stopped(went)) return went.stop;
    if (went !== null) {
      here = went;
      field = searchField(here, looked);
    }
  }
  if (field === undefined) return hands.stop("INPUT_NOT_FOUND", "No search field could be found on the page, so nothing was searched for.");
  const list = entries(here.facts, claim.noun);
  const searching: Searching = { field, list, byTitle };
  const ground = (reading: Reading): Pick<Ground, "reading" | "placed"> => ({ reading, placed: true });

  if (claim.none) {
    const result = await search(hands, here, searching, NOWHERE);
    if (stopped(result)) return result.stop;
    const left = sameList(list, result.after, claim.noun).filter((item) => !NOTHING_FOUND.test(item.text));
    const wasSaid = NOTHING_FOUND.test(here.seen.visibleText);
    const says = NOTHING_FOUND.exec(result.after.seen.visibleText)?.[0];
    const expected = "a search that nothing answers says that nothing was found";
    if (!result.ran && !says) return hands.stop("AMBIGUOUS_CONTROL", "The search could not be sent, so how it answers a word nothing matches was not seen.");
    // The list is byte-for-byte what it was before the search. We cannot tell a
    // site that ignored the term from a filter this reader did not trigger (a
    // client-side "Find" control, an autocomplete, a form this generic search
    // did not drive). Reporting the full list as a defect here is a false
    // positive, so an unchanged list with no "nothing found" message is
    // UNCHECKED, never a defect. Missing evidence does not establish failure.
    const stillAll = texts(sameList(list, result.after, claim.noun)) === texts(list);
    if (left.length > 0 && stillAll && says === undefined) {
      return hands.stop("CONTROL_NOT_FOUND", `Searching for a word nothing matches did not change the list and showed no “nothing found” message, so whether the search ran at all could not be told — ShipCheck may not have reached the control that filters this list. This is not reported as a defect.`);
    }
    if (left.length > 0) return hands.verdict(expected, `${plural(left.length)} were still listed for a word that none of them holds`, false, result.after.seen);
    if (says === undefined) return hands.verdict(expected, "nothing was listed, and the page did not say that nothing was found", false, result.after.seen);
    return conclude(hands, assertion, [claim], [wasSaid ? open("the page already said that before the search") : met(`the page said “${says}”, and listed nothing`)], ground(result.after), "");
  }

  const choices = here.facts.inputs.flatMap((input) => input.options);
  const stated = action.value === null ? [] : [action.value];
  const words = stated.length > 0 ? stated : list.length > 1 ? searchWords(list, byTitle, kind, choices).slice(0, claim.only ? WORDS_TRIED : 1) : [];
  // With entries on the page, no telling word is a fact about the page. With
  // none yet, it may be a list still to be drawn, and a later pass may see it.
  if (words.length === 0) return hands.stop("TEST_DATA_UNAVAILABLE", list.length > 1 ? "The document names nothing to search for, and no word on the page tells its entries apart." : "The document names nothing to search for, and the page listed no entries to take a word from.", list.length > 1);
  const cased = /\b(?:case|capitals?|upper|lower)\b/iu.test(original);
  const seen: Finding[] = [];
  let from = here;
  for (const word of words) {
    const text = (item: PageItem): string => (byTitle ? item.title : item.text);
    const result = await search(hands, from, searching, cased ? (word === word.toUpperCase() ? word.toLowerCase() : word.toUpperCase()) : word);
    if (stopped(result)) return result.stop;
    const { after } = result;
    const now = sameList(list, after, claim.noun).filter((item) => !NOTHING_FOUND.test(item.text));
    const should = list.filter((item) => holds(text(item), word));
    const missed = should.filter((item) => !now.some((other) => other.title === item.title));
    const strays = now.filter((item) => !holds(text(item), word));
    const unchanged = texts(now) === texts(list);
    const expected = `a search for “${word}” lists ${claim.only ? "only " : ""}the entries ${byTitle ? "named" : "that mention"} it`;
    if (!result.ran) return hands.stop("AMBIGUOUS_CONTROL", `“${word}” was typed, but the page has no way of sending the search that could be found and did not answer the typing, so whether its search works was not seen.`);
    if (missed.length > 0 && !(hasMore(after.facts, after.seen.visibleText) && now.length > 0)) {
      return hands.verdict(expected, `${plural(missed.length)} that hold “${word}” were missing from the results, “${missed[0]?.title ?? ""}” among them`, false, after.seen);
    }
    if (now.length === 0) {
      return hands.stop("EMPTY_CATALOGUE", `After the search for “${word}” no list of results could be read, so what it found is not known.`, true);
    }
    if (strays.length > 0) {
      // A list that did not change at all after the search leaves it unknown
      // whether the search ran: this reader may not have reached the control
      // that filters this particular list. That is missing evidence, not a
      // defect, so it is unchecked rather than failed.
      if (unchanged) {
        return hands.stop("CONTROL_NOT_FOUND", `After searching for “${word}” the list did not change, so whether the search ran could not be told — ShipCheck may not have reached the control that filters this list. This is not reported as a defect.`);
      }
      if (byTitle) {
        return hands.verdict(expected, `${unrelated(strays, list)}, “${strays[0]?.title ?? ""}” among them`, false, after.seen);
      }
      // An entry may match on words the list does not print. It is a finding
      // only where the page shows as much of it as there is to match.
      const shows = strays.some((item) => item.controls.length === 0);
      seen.push(shows && should.length > 0 ? broken(`${unrelated(strays, list)}, “${strays[0]?.title ?? ""}” among them`) : open(`${String(strays.length)} results do not show “${word}”, and they may hold it where the list does not print it`));
    } else if (should.length === 0 && list.length > 0) {
      seen.push(open(`no entry the page listed at first holds “${word}”, so what should have been found is not known`));
    } else {
      seen.push(met(`a search for “${word}” listed ${String(now.length)} matching ${now.length === 1 ? "result" : "results"}, each one holding it`));
    }
    from = after;
  }
  const worst = seen.find((one) => one.state === "broken") ?? seen.find((one) => one.state === "open") ?? met(seen.map((one) => one.saw).join("; "));
  return conclude(hands, assertion, [claim], [worst], ground(from), "");
}

/** What an entry says it is, among the values a filter offers. */
function belongsTo(item: PageItem, facet: Facet, option: string): boolean | null {
  const field = facet.name === "" ? undefined : item.fields.find((one) => one.label !== item.title && nameFit(facet.name, one.label) >= 1);
  const says = field?.value ?? item.text;
  const holdsOption = (label: string): boolean => holds(says, label) || (stems(label).length > 0 && coverage(stems(label), says) === 1);
  const others = facet.options.filter((other) => other.label !== option && !PLACEHOLDER_OPTION.test(other.label) && !holds(option, other.label) && holdsOption(other.label));
  if (holdsOption(option)) return others.length === 0 || field !== undefined ? true : null;
  return others.length > 0 || field !== undefined ? false : null;
}

async function runFilter(hands: Hands, assertion: Assertion, claim: Extract<Claim, { kind: "membership" }>, start: Reading): Promise<AttemptResult> {
  const { action } = assertion;
  const value = action.value ?? "";
  const phrases = [value, action.target, ...claim.noun.split(" ")].filter((phrase) => phrase !== "");
  const pick = (reading: Reading): Facet | null => {
    const one = action.generic && facetNamed(reading, [value, action.target]) !== null ? null : value === "" ? null : optionFor(reading, value, action.target);
    if (one !== null) return { name: one.facet.name, options: [one.option, ...one.facet.options.filter((option) => option !== one.option)] };
    return facetNamed(reading, phrases);
  };
  const single = (reading: Reading): boolean => !(action.generic && facetNamed(reading, [value, action.target]) !== null) && value !== "" && optionFor(reading, value, action.target) !== null;
  let here = start;
  let facet = pick(here);
  if (facet === null || entries(here.facts, claim.noun).length < 2) {
    const went = await towardsList(hands, claim.noun || action.target, here);
    if (stopped(went)) return went.stop;
    here = went;
    facet = pick(here);
  }
  if (facet === null || entries(here.facts, claim.noun).length < 2) {
    const went = await seek(hands, here, assertion.original, (reading) => pick(reading) !== null && entries(reading.facts, claim.noun).length > 1);
    if (went !== null && stopped(went)) return went.stop;
    if (went !== null) {
      here = went;
      facet = pick(here);
    }
  }
  if (facet === null || facet.options.length === 0) return hands.stop("CONTROL_NOT_FOUND", `Nothing on the page offers “${value || action.target}” to choose, so the list was not narrowed.`);
  const tries = facet.options.slice(0, single(here) ? 1 : VALUES_TRIED);
  const list = entries(here.facts, claim.noun);
  if (list.length === 0) return hands.stop("EMPTY_CATALOGUE", "No list could be read on the page, so there was nothing to narrow.");
  const seen: Finding[] = [];
  for (const option of tries) {
    const current = option.input === null ? option : { ...option, input: find(here, option.input) ?? option.input };
    const after = await choose(hands, here, current);
    if (stopped(after)) return after.stop;
    const expected = `choosing “${option.label}” leaves only the entries that belong to it`;
    if (tookChoice(after, current) === false) return hands.verdict(expected, `the page did not keep the choice of “${option.label}”`, false, after.seen);
    const now = sameList(list, after, claim.noun).filter((item) => !NOTHING_FOUND.test(item.text));
    const mine = list.filter((item) => belongsTo(item, facet, option.label) === true);
    const lost = mine.filter((item) => !now.some((other) => other.title === item.title));
    const strays = now.filter((item) => belongsTo(item, facet, option.label) === false);
    const unsure = now.filter((item) => belongsTo(item, facet, option.label) === null);
    const unchanged = texts(now) === texts(list);
    if (lost.length > 0 && !hasMore(after.facts, after.seen.visibleText)) return hands.verdict(expected, now.length === 0 ? `the list was left empty, though “${lost[0]?.title ?? ""}” belongs to “${option.label}”` : `${plural(lost.length)} that belong to “${option.label}” left the list, “${lost[0]?.title ?? ""}” among them`, false, after.seen);
    if (strays.length > 0) return hands.verdict(expected, `${unchanged ? "the list did not change, and " : ""}${plural(strays.length)} that do not belong to “${option.label}” are listed, “${strays[0]?.title ?? ""}” among them`, false, after.seen);
    if (now.length === 0) seen.push(open(`nothing was listed for “${option.label}”, and no entry said it belonged there`));
    else if (unsure.length > 0) seen.push(open(unchanged ? `the list did not change, and it does not say which entries belong to “${option.label}”` : `the list does not say whether “${unsure[0]?.title ?? ""}” belongs to “${option.label}”`));
    // Every entry belonged from the start, so nothing shows the choice did anything.
    else if (unchanged && mine.length === list.length) seen.push(open(`every entry already belonged to “${option.label}”`));
    else seen.push(met(`choosing “${option.label}” left ${plural(now.length)}, and each one says it is “${option.label}”`));
    here = after;
  }
  const worst = seen.find((one) => one.state === "open") ?? met(seen.map((one) => one.saw).join("; "));
  return conclude(hands, assertion, [claim], [worst], { reading: here, placed: true }, "");
}

const DIRECTIONS = {
  date: { asc: /\b(?:old|earliest|soonest|first|asc)/iu, desc: /\b(?:new|recent|latest|desc)/iu },
  number: { asc: /low\w* (?:to|first)|\blowest\b|cheap|small|short|near|least|fewest|asc|light/iu, desc: /high\w* (?:to|first)|\bhighest\b|expensive|dear|larg|long|big|most|top|best|desc|heav/iu },
  text: { asc: /\ba\s*(?:to|-|–|→)\s*z\b|alphabet|asc/iu, desc: /\bz\s*(?:to|-|–|→)\s*a\b|desc|reverse/iu },
} as const;

/** What an entry is ordered by, as something that can be compared. */
function orderKey(item: PageItem, claim: Extract<Claim, { kind: "order" }>): number | string | null {
  const field = claim.key === "" ? undefined : item.fields.find((one) => one.label !== item.title && nameFit(claim.key, one.label) >= 1);
  if (claim.sort === "text") return (field?.value ?? item.title).trim().toLowerCase() || null;
  const from = field === undefined ? item.text.replaceAll(item.title, " ") : field.value;
  const all = quantitiesIn(from);
  if (claim.sort === "date") {
    const dates = all.filter((one) => one.type === "date");
    return dates.length === 1 || field !== undefined ? dates[0]?.value ?? null : null;
  }
  const kinds = all.filter((one) => one.type !== "date" && one.type !== "time" && !Number.isNaN(one.value));
  // Which figure is meant follows from the word: a size is measured, and a price
  // is money. Where the word does not say and there are several, none is taken.
  const sized = /^(?:size|length|weight|distance|duration|area)$/iu.test(claim.key);
  const money = kinds.filter((one) => one.type === "money");
  const measured = kinds.filter((one) => one.type === "measure");
  const numbers = sized ? (measured.length > 0 ? measured : money.length > 0 ? [] : kinds) : money.length > 0 && (claim.key === "" ? kinds.length === money.length : formOf(claim.key) !== "measure") ? money : kinds;
  if (numbers.length === 1 || field !== undefined) return numbers[0]?.value ?? null;
  return null;
}

/** The figure or date an entry was ordered by, as the page prints it. */
function orderText(item: PageItem, claim: Extract<Claim, { kind: "order" }>): string {
  const key = orderKey(item, claim);
  return quantitiesIn(`${item.fields.map((field) => field.value).join(" ; ")} ; ${item.text.replaceAll(item.title, " ")}`).find((one) => one.value === key)?.written ?? String(key);
}

async function runOrder(hands: Hands, assertion: Assertion, claim: Extract<Claim, { kind: "order" }>, start: Reading): Promise<AttemptResult> {
  const { action } = assertion;
  const wanted = DIRECTIONS[claim.sort][claim.direction];
  const opposite = DIRECTIONS[claim.sort][claim.direction === "asc" ? "desc" : "asc"];
  const key = claim.key;
  const pick = (reading: Reading): { facet: Facet; option: Option } | null => {
    const ranked = facetsOf(reading).flatMap((facet) => {
      const sorts = /\b(?:sort|order|arrange|rank)/iu.test(facet.name);
      return facet.options.map((option) => {
        const label = option.label;
        const directed = wanted.test(label);
        const about = Math.max(coverage(stems(key), label), action.value === null ? 0 : coverage(stems(action.value), label));
        if (opposite.test(label) && !directed) return { facet, option, fit: 0 };
        // "Name" on a list that sorts says what by, and leaves the direction to it.
        return { facet, option, fit: (directed ? 2 : 0) + about * 2 + (sorts ? 1 : 0) + (option.input === null && /^sort\b/iu.test(label) ? 1 : 0) };
      });
    }).filter((entry) => entry.fit >= 3 || (entry.fit >= 2 && !facetsOf(reading).some((facet) => /\b(?:sort|order|arrange|rank)/iu.test(facet.name))));
    return ranked.sort((left, right) => right.fit - left.fit)[0] ?? null;
  };
  let here = start;
  let found = pick(here);
  if (found === null) {
    const went = await towardsList(hands, action.target === "" || /^(?:list|results?)$/iu.test(action.target) ? key : action.target, here);
    if (stopped(went)) return went.stop;
    here = went;
    found = pick(here);
  }
  if (found === null) {
    const went = await seek(hands, here, assertion.original, (reading) => pick(reading) !== null && entries(reading.facts, "").length > 1);
    if (went !== null && stopped(went)) return went.stop;
    if (went !== null) {
      here = went;
      found = pick(here);
    }
  }
  if (found === null) return hands.stop("CONTROL_NOT_FOUND", `Nothing on the page offers to put its list in order of ${key || "that"}, so no order was chosen.`);
  const noun = claim.key;
  const inOrder = (items: readonly PageItem[]): { keys: readonly (number | string)[]; sorted: boolean } | null => {
    const keys = items.map((item) => orderKey(item, claim));
    if (keys.length < 2 || keys.some((one) => one === null)) return null;
    const known = keys as (number | string)[];
    if (new Set(known).size < 2) return null;
    return { keys: known, sorted: known.every((one, index) => index === 0 || (claim.direction === "asc" ? compareKeys(known[index - 1] ?? one, one) <= 0 : compareKeys(known[index - 1] ?? one, one) >= 0)) };
  };
  // A list that already stands in that order would show nothing, so it is put
  // in another order first where the page offers one.
  if (inOrder(entries(here.facts, noun))?.sorted === true) {
    const other = found.facet.options.find((option) => option.label !== found?.option.label && option.input !== null && option.label !== option.input.value);
    if (other !== undefined) {
      const moved = await choose(hands, here, other);
      if (stopped(moved)) return moved.stop;
      here = moved;
    }
  }
  const before = entries(here.facts, noun);
  const option = found.option.input === null ? found.option : { ...found.option, input: find(here, found.option.input) ?? found.option.input };
  const after = await choose(hands, here, option);
  if (stopped(after)) return after.stop;
  const expected = `choosing “${option.label}” puts the list in ${claim.sort === "text" ? "alphabetical " : ""}order of ${key || claim.sort}, ${claim.sort === "date" ? (claim.direction === "asc" ? "oldest first" : "newest first") : claim.direction === "asc" ? (claim.sort === "text" ? "A to Z" : "lowest first") : claim.sort === "text" ? "Z to A" : "highest first"}`;
  const items = sameList(before, after, noun);
  // Nothing moved at all, so what was tried may never have reached the page.
  const control = option.input === null ? undefined : find(after, option.input);
  const still = control !== undefined && control.value === option.input?.value && control.checked === option.input.checked && option.via === "select" && control.value.toLowerCase() !== option.label.toLowerCase();
  if (still || tookChoice(after, option) === false) {
    if (texts(before) === texts(items)) return hands.stop("AMBIGUOUS_CONTROL", `Choosing “${option.label}” changed neither the control nor the page, so there is no order to judge.`);
    return hands.verdict(expected, `the page did not keep the choice of “${option.label}”`, false, after.seen);
  }
  const read = inOrder(items);
  if (read === null) return hands.stop("TEST_DATA_UNAVAILABLE", `After “${option.label}” was chosen, what the ${String(items.length)} entries are ordered by could not be read from every one of them, so their order was not judged.`, true);
  const shown = items.slice(0, 4).map((item) => `“${item.title}”${claim.sort === "text" ? "" : ` (${orderText(item, claim)})`}`).join(", ");
  // A sorted list afterwards is no evidence of a working control when the list
  // already stood in that order and choosing the option changed nothing: a
  // broken control that does nothing would leave exactly this. Where the list
  // could not be disturbed first (its order was unreadable before the choice),
  // this is the only guard, so the verdict is unchecked, not a pass.
  if (read.sorted && texts(before) === texts(items) && inOrder(before)?.sorted === true) {
    return hands.stop(
      "TEST_DATA_UNAVAILABLE",
      `The list already stood in that order before “${option.label}” was chosen, and choosing it changed nothing, so a sorted order afterwards does not show whether the control orders the list or leaves an already-ordered one untouched.`,
      true,
    );
  }
  if (read.sorted) return conclude(hands, assertion, [claim], [met(`the list reads ${shown}, in the right order`)], { reading: after, placed: true }, "");
  return hands.verdict(expected, `${texts(before) === texts(items) ? "the order did not change, and " : ""}the list reads ${shown}, which is not that order`, false, after.seen);
}

function compareKeys(left: number | string, right: number | string): number {
  return typeof left === "number" && typeof right === "number" ? left - right : String(left).localeCompare(String(right), "en", { sensitivity: "base" });
}

/* ----------------------------------------------------------------------- */
/* The whole assertion                                                      */
/* ----------------------------------------------------------------------- */

/** Whether this runner has a way to check what an assertion claims. */
export function canCheck(assertion: Assertion): boolean {
  return assertion.claims.length > 0;
}

export async function runAssertion(hands: Hands, assertion: Assertion): Promise<AttemptResult> {
  const { action, place } = assertion;
  let claims = assertion.claims;
  const arrived = await hands.settled();
  if (arrived === null) return notSettled(hands, "when it was first read");
  let here = readingOf(arrived);
  let own: readonly string[] = here.facts.titles;
  let placed = false;

  /* 1. The page. */
  if (place !== null && !place.entry) {
    const went = await travel(hands, place.name, here);
    if (went !== null && stopped(went)) return went.stop;
    if (went !== null) {
      here = went;
      own = here.facts.titles;
      placed = true;
    } else {
      // Not a page of its own. It may be a thing on this page, or this page.
      const back = await hands.settled();
      if (back === null) return notSettled(hands, "while the page the rule names was looked for");
      here = readingOf(back);
      const sought = claims.every((claim) => claim.kind === "attribute" || claim.kind === "statement") && !WHOLE_SITE.test(place.name) ? await seek(hands, here, assertion.original, (reading) => hasPart(reading, place.name)) : null;
      if (sought !== null && stopped(sought)) return sought.stop;
      if (sought !== null) here = sought;
      const named = hasPart(here, place.name);
      const everyClaim = claims.some((claim) => (claim.kind === "attribute" || claim.kind === "statement") && claim.entity === null);
      if (named && everyClaim) {
        claims = claims.map((claim) => ((claim.kind === "attribute" && claim.every === null || claim.kind === "statement") && claim.entity === null ? { ...claim, entity: place.name } : claim));
        placed = true;
      } else if (!WHOLE_SITE.test(place.name) && !named) {
        return hands.stop("CONTROL_NOT_FOUND", `No page called “${place.name}” could be reached from “${selfName(here)}”, so nothing the document says about it was judged.`);
      }
    }
  }

  // No page is named, so the site is looked through for the thing that is.
  if (place === null && action.kind === "none") {
    const lists = claims.map((claim) => (claim.kind === "attribute" ? claim.every : claim.kind === "count" ? claim.of : null)).find((noun) => noun !== null) ?? null;
    const entity = claims.map((claim) => (claim.kind === "attribute" || claim.kind === "statement" ? claim.entity : null)).find((name) => name !== null) ?? null;
    const went = lists !== null
      ? await seek(hands, here, assertion.original, (reading, section) => listsKind(reading, entries(reading.facts, lists), lists, section))
      : entity !== null ? await seek(hands, here, `${entity} ${assertion.original}`, (reading) => hasPart(reading, entity)) : null;
    if (went !== null && stopped(went)) return went.stop;
    if (went !== null) {
      here = went;
      own = here.facts.titles;
    }
  }

  /* 2. The entry that has to be opened to get there: every one, where the rule says each. */
  if (place?.entry === true && place.each === true) {
    if (action.kind !== "none" || claims.some((claim) => claim.kind !== "attribute" && claim.kind !== "statement")) {
      return hands.stop("TEST_DATA_UNAVAILABLE", `The rule is about every ${place.name}, and what it asks of each one cannot be checked entry by entry, so it is not reported as held.`, true);
    }
    return runEach(hands, assertion, place.name, claims, here);
  }
  if (place?.entry === true) {
    const opened = await openThing(hands, place.name, true, here);
    if (stopped(opened)) return opened.stop;
    if (imprint(opened.before) === imprint(opened.after)) return hands.stop("AMBIGUOUS_CONTROL", `Nothing changed when “${opened.name}” was opened, so the ${place.name} the rule is about was never on screen.`);
    if (!namesWhatWasOpened(opened)) return hands.stop("CONTROL_NOT_FOUND", `Opening “${opened.name}” led to “${selfName(opened.after)}”, which does not name it, so nothing on that page can be read as belonging to “${opened.name}”.`);
    if (action.kind === "none" && !claims.some((claim) => claim.kind === "state" || claim.kind === "refusal")) {
      const again = (reading: Reading): Ground => groundAfter(opened.before, reading, opened.name);
      return settleClaims(hands, assertion, claims, again(opened.after), again, `on “${opened.name}”, `);
    }
    here = opened.after;
    own = [opened.name, ...here.facts.titles];
    placed = true;
  }

  /* 3. Claims that carry their own way of being checked. */
  const first = claims[0];
  if (first === undefined) return hands.stop("TEST_DATA_UNAVAILABLE", "The requirement states nothing that a page could be checked against.", true);
  if (claims.length === 1 || claims.every((claim) => claim.kind === first.kind)) {
    if (first.kind === "refusal") return runRefusal(hands, assertion, first, here);
    if (first.kind === "state") return runState(hands, assertion, first, here);
    if (first.kind === "order") return runOrder(hands, assertion, first, here);
    if (first.kind === "membership") return action.kind === "search" ? runSearch(hands, assertion, first, here) : runFilter(hands, assertion, first, here);
  }

  /* 4. The action, then everything it must have brought. */
  switch (action.kind) {
    case "none": {
      // A rule about every entry of a list, or about how many it holds, on a
      // list that says it goes on: the whole list is walked first, and judged
      // as one. A walk that could not reach the end leaves the count open,
      // though an entry proven wrong on the way still settles it.
      const listed = claims.find((claim) => (claim.kind === "attribute" && claim.every !== null) || claim.kind === "count");
      if (listed !== undefined && hasMore(here.facts, here.seen.visibleText, here.seen.disabledControls ?? [])) {
        const noun = listed.kind === "attribute" ? listed.every ?? "" : listed.kind === "count" ? listed.of : "";
        const walked = await walkList(hands, noun, here, false, 0);
        if (stopped(walked)) return walked.stop;
        const whole: Reading = {
          seen: { ...here.seen, visibleText: walked.complete ? "" : here.seen.visibleText },
          facts: { ...here.facts, menu: walked.complete ? [] : here.facts.menu, items: walked.entries.map((entry) => ({ ...entry.item, group: -1 })) },
        };
        const ground: Ground = { reading: whole, own, fresh: null, before: null, placed };
        const views = new Set(walked.entries.map((entry) => `${entry.route.address}\u0001${entry.route.presses.join("\u0001")}`)).size;
        const lead = walked.complete ? `across all ${String(walked.entries.length)} entries of the list, over ${String(views)} ${views === 1 ? "view" : "views"}: ` : `${walked.why}: `;
        return conclude(hands, assertion, claims, claims.map((claim) => judge(claim, ground)), { reading: walked.last, placed }, lead);
      }
      const again = (reading: Reading): Ground => ({ reading, own, fresh: null, before: null, placed });
      // A list shows a summary of each entry and keeps the rest for the entry's
      // own page. A value the summary leaves out is not missing from the site
      // while the entry can still be opened, so it is opened and judged there.
      const summary = claims.map((claim) => judge(claim, again(here)));
      // A statement about one entry ("the EV Night tariff page says …") is
      // looked for on that entry's own page too, never only on the list.
      const lacking = claims.find((claim, at) => (claim.kind === "attribute" && claim.entity !== null && claim.every === null && !claim.absent || claim.kind === "statement" && claim.entity !== null) && summary[at]?.state === "broken" && summary[at]?.missing === true);
      const entity = lacking?.kind === "attribute" || lacking?.kind === "statement" ? lacking.entity : null;
      const entry = entity === null ? undefined : here.facts.items.filter(isEntry).find((item) => sameName(entity, item.title));
      if (entity !== null && entry !== undefined && openerOf(entry) !== null) {
        const opened = await openThing(hands, entity, false, here);
        if (stopped(opened)) return opened.stop;
        if (imprint(opened.before) !== imprint(opened.after) && namesWhatWasOpened(opened) && !isErrorPage(opened.after)) {
          const there = (reading: Reading): Ground => groundAfter(opened.before, reading, opened.name);
          return settleClaims(hands, assertion, claims, there(opened.after), there, `on “${opened.name}”, `);
        }
        return hands.stop("CONTROL_NOT_FOUND", `The list does not show it, and opening “${opened.name}” did not lead to a page of its own, so nothing was judged.`);
      }
      return settleClaims(hands, assertion, claims, again(here), again, "");
    }
    case "open":
    case "press": {
      const arrival = claims.find((claim) => claim.kind === "arrival");
      if (arrival?.kind === "arrival" && arrival.at === "" && !action.generic) {
        // "Opens the profile of that person": the entry the control stands in.
        const list = here.facts.items.filter(isEntry);
        const item = list.find((entry) => entry.controls.some((control) => nameFit(action.target, control.name) >= 1));
        const control = item?.controls.find((one) => nameFit(action.target, one.name) >= 1);
        if (item === undefined || control === undefined) return hands.stop("CONTROL_NOT_FOUND", `No entry on the page has a “${action.target}” control, so nothing was pressed.`);
        const after = await press(hands, here, control, "Press");
        if (stopped(after)) return after.stop;
        return conclude(hands, assertion, claims, claims.map((claim) => (claim.kind === "arrival" ? judgeArrival(item.title, control.name, here, after) : judge(claim, groundAfter(here, after, item.title)))), { reading: after, placed: true }, `pressing “${control.name}” on “${item.title}”: `);
      }
      if (arrival?.kind === "arrival" && !action.generic) {
        const before = here;
        const exact = controlNamed(here, action.target) ?? controlNamed(here, arrival.at);
        // A name that shares only a word or two is another link: the right one
        // may be on another page, and is looked for before anything is pressed.
        const control = exact !== null && Math.max(nameFit(action.target, exact.name), nameFit(arrival.at, exact.name)) > 1 ? exact : null;
        if (control === null) {
          if (isPage(here, arrival.at)) return hands.stop("AMBIGUOUS_CONTROL", `“${arrival.at}” was already the page, and nothing on it leads there, so opening it could not be tried.`);
          const named = (reading: Reading): Pressable | undefined => pressables(reading).find((one) => nameFit(action.target, one.name) >= 2);
          const holds_ = await seek(hands, here, assertion.original, (reading) => named(reading) !== undefined);
          if (holds_ !== null && stopped(holds_)) return holds_.stop;
          const link = holds_ === null ? undefined : named(holds_);
          if (holds_ !== null && link !== undefined) {
            const landed = await press(hands, holds_, link, "Open");
            if (stopped(landed)) return landed.stop;
            return conclude(hands, assertion, claims, claims.map((claim) => (claim.kind === "arrival" ? judgeArrival(claim.at, link.name, holds_, landed) : judge(claim, groundAfter(holds_, landed, action.target)))), { reading: landed, placed: true }, `pressing “${link.name}”: `);
          }
          const went = await travel(hands, arrival.at, here);
          if (went !== null && stopped(went)) return went.stop;
          if (went === null || !isPage(went, arrival.at)) return hands.stop("CONTROL_NOT_FOUND", `No link or button called “${action.target}” was found, so nothing was pressed.`);
          return conclude(hands, assertion, claims, claims.map((claim) => (claim === arrival ? met(`the page headed “${selfName(went)}” opened`) : judge(claim, { reading: went, own: went.facts.titles, fresh: null, before, placed: true }))), { reading: went, placed: true }, "");
        }
        const after = await press(hands, here, control, "Open");
        if (stopped(after)) return after.stop;
        const findings = claims.map((claim) => (claim.kind === "arrival" ? judgeArrival(claim.at, control.name, before, after) : judge(claim, groundAfter(before, after, action.target))));
        return conclude(hands, assertion, claims, findings, { reading: after, placed: true }, `pressing “${control.name}”: `);
      }
      if (action.kind === "open" && action.generic && action.each === true) {
        if (arrival !== undefined || claims.some((claim) => claim.kind !== "attribute" && claim.kind !== "statement")) {
          return hands.stop("TEST_DATA_UNAVAILABLE", `The rule is about every ${action.target}, and what it asks of each one cannot be checked entry by entry, so it is not reported as held.`, true);
        }
        return runEach(hands, assertion, action.target, claims, here);
      }
      const opened = action.kind === "press" && !action.generic
        ? await pressNamed(hands, action.target, here)
        : await openThing(hands, action.target, action.generic, here);
      if (stopped(opened)) return opened.stop;
      if (imprint(opened.before) === imprint(opened.after)) {
        return hands.verdict(`opening “${opened.name}”: ${claims.map(describeClaim).join(", and ")}`, `the page did not change when “${opened.name}” was opened`, false, opened.after.seen);
      }
      if (!namesWhatWasOpened(opened)) {
        return hands.stop("CONTROL_NOT_FOUND", `Opening “${opened.name}” led to “${selfName(opened.after)}”, which does not name it, so nothing on that page can be read as belonging to “${opened.name}”.`);
      }
      if (isErrorPage(opened.after)) return hands.verdict(`opening “${opened.name}”: ${claims.map(describeClaim).join(", and ")}`, `it opened “${selfName(opened.after)}”, which is an error page`, false, opened.after.seen);
      if (arrival !== undefined) {
        const findings = claims.map((claim) => (claim.kind === "arrival" ? judgeArrival(opened.name, opened.name, opened.before, opened.after) : judge(claim, groundAfter(opened.before, opened.after, opened.name))));
        return conclude(hands, assertion, claims, findings, { reading: opened.after, placed: true }, `opening “${opened.name}”: `);
      }
      const again = (reading: Reading): Ground => groundAfter(opened.before, reading, opened.name);
      return settleClaims(hands, assertion, claims, again(opened.after), again, `opening “${opened.name}”: `);
    }
    case "choose": {
      const found = optionFor(here, action.value ?? action.target, action.target);
      if (found === null) return hands.stop("CONTROL_NOT_FOUND", `Nothing on the page offers “${action.value ?? action.target}” to choose.`);
      const before = here;
      const after = await choose(hands, here, found.option);
      if (stopped(after)) return after.stop;
      const lead = `after choosing “${found.option.label}”, `;
      if (tookChoice(after, found.option) === false) return hands.verdict(`${lead}${claims.map(describeClaim).join(", and ")}`, `the page did not keep the choice of “${found.option.label}”`, false, after.seen);
      // What the choice brought is the evidence. Where it brought nothing, the
      // page as it stands may still contradict the claim, but it cannot meet it.
      const again = (reading: Reading): Ground => groundAfter(before, reading, "");
      const ground = again(after);
      const nothing = ground.fresh !== null && ground.fresh.fields.length + ground.fresh.statements.length === 0;
      if (nothing && claims.some((claim) => claim.kind !== "present")) {
        const whole = claims.map((claim) => judge(claim, { ...ground, fresh: null }));
        const wrong = whole.map((one) => (one.state === "met" ? open(`${one.saw}, as it did before “${found.option.label}” was chosen`) : one));
        return conclude(hands, assertion, claims, wrong, { reading: after, placed: true }, lead);
      }
      return settleClaims(hands, assertion, claims, ground, again, lead);
    }
    case "submit": {
      const formIn = (reading: Reading): number | undefined => reading.facts.inputs.find((input) => !isSearch(input) && input.form >= 0)?.form ?? reading.facts.inputs.find((input) => !isSearch(input))?.form;
      if (formIn(here) === undefined) {
        const went = await seek(hands, here, `${action.target} ${assertion.original}`, (reading) => formIn(reading) !== undefined);
        if (went !== null && stopped(went)) return went.stop;
        if (went !== null) here = went;
      }
      const form = formIn(here);
      if (form === undefined) return hands.stop("INPUT_NOT_FOUND", "No form to fill in was found on the page, so nothing was sent.");
      const filled = await completeForm(hands, here, form, []);
      if (stopped(filled)) return filled.stop;
      const sent = await submit(hands, filled, `${action.target} ${assertion.original}`);
      if (sent !== null && stopped(sent)) return sent.stop;
      if (sent === null) return hands.stop("CONTROL_NOT_FOUND", "The form was filled in, but it offered no button that could be pressed to send it.");
      const complaint = sent.facts.inputs.find((input) => input.form === form && input.complaint !== "");
      if (samePage(filled, sent) && complaint !== undefined) return hands.stop("TEST_DATA_UNAVAILABLE", `The form did not take the sample entry in “${complaint.name}”, so it was never sent.`, true);
      if (imprint(filled) === imprint(sent)) return hands.verdict(`after the form is sent, ${claims.map(describeClaim).join(", and ")}`, "nothing happened when the completed form was sent", false, sent.seen);
      const again = (reading: Reading): Ground => groundAfter(filled, reading, "");
      const ground = again(sent);
      const turned = (ground.fresh?.statements ?? []).find((one) => TURNS_AWAY.test(one.text) && !WENT_THROUGH.test(one.text));
      if (turned !== undefined) return hands.stop("TEST_DATA_UNAVAILABLE", "The form answered the sample entries with a complaint, so it was never sent and what follows was not seen.", true);
      return settleClaims(hands, assertion, claims, ground, again, "after the form is sent, ");
    }
    default:
      return hands.stop("TEST_DATA_UNAVAILABLE", "ShipCheck has no way of carrying out the action this requirement describes and seeing what it says must follow.", true);
  }
}

async function pressNamed(hands: Hands, name: string, from: Reading): Promise<Step<Opened>> {
  const control = controlNamed(from, name, undefined, hands.avoid) ?? controlNamed(from, name);
  if (control === null) return { stop: hands.stop("CONTROL_NOT_FOUND", `No link or button called “${name}” was found, so nothing was pressed.`) };
  const after = await press(hands, from, control, "Press");
  return stopped(after) ? after : { before: from, after, name: control.name, titled: false };
}
