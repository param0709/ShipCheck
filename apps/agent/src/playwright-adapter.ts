import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser, Locator, Page } from "playwright";
import { chromium } from "playwright";
import {
  VIEWPORT_SIZES,
  checkOrigin,
  checkTargetIsSafe,
  readAgentView,
  readPageFacts,
  type ActionPolicy,
  type AgentStep,
  type PageView,
  type PerformResult,
  type ViewElement,
  type ActionResult,
  type BrowserAdapter,
  type CaptureOptions,
  type CaptureResult,
  type Observation,
  type ProductCard,
  type SettleOptions,
  type SettleReport,
  type SemanticTarget,
  type Viewport,
  changesBasket,
  riskyAddress,
} from "@shipcheck/core";

import { checkDestinationShape } from "./cloud/destination.js";
import { isNavigationReadError, readAcrossNavigation } from "./navigation-read.js";
import { MutationGuard } from "./mutation-guard.js";

const CREDENTIAL_FIELD = /password|otp|one-time/i;

/**
 * Chromium arguments this adapter will not accept. Each of them takes away a
 * protection that the browser gives us against the site under test, which is
 * untrusted by definition. A run configured with one of these is refused
 * rather than quietly run with less isolation than it claims.
 */
const UNSAFE_ARGS = [
  "--no-sandbox",
  "--disable-setuid-sandbox",
  "--disable-web-security",
  "--allow-running-insecure-content",
  "--disable-site-isolation-trials",
  "--disable-features=IsolateOrigins",
  "--ignore-certificate-errors",
  "--remote-debugging-port",
  "--remote-debugging-address",
  "--user-data-dir",
];

/**
 * The sandbox is on unless a deployment has said, in so many words, that it
 * must be off — which is the case for a build container that runs as uid 0 and
 * cannot use it. There is no silent fallback: an unsafe argument without this
 * acknowledgement stops the run.
 */
/**
 * Splits the configured arguments, keeping a quoted value whole. Chromium has
 * arguments whose value contains a space — a host resolver rule, for one — and
 * cutting those in half would pass it nonsense.
 */
export function splitBrowserArgs(raw: string): readonly string[] {
  const args: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  for (const character of raw) {
    if (quote !== null) {
      if (character === quote) quote = null;
      else current += character;
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
      continue;
    }
    if (character === " ") {
      if (current !== "") args.push(current);
      current = "";
      continue;
    }
    current += character;
  }
  if (current !== "") args.push(current);
  return args;
}

export function browserArguments(
  raw: string,
  acknowledgedUnsandboxed: boolean,
): { readonly args: readonly string[]; readonly sandbox: boolean; readonly refusal: string | null } {
  const args = splitBrowserArgs(raw);
  const unsafe = args.filter((arg) => UNSAFE_ARGS.some((bad) => arg === bad || arg.startsWith(`${bad}=`)));
  const disablesSandbox = unsafe.some(
    (arg) => arg.startsWith("--no-sandbox") || arg.startsWith("--disable-setuid-sandbox"),
  );
  const others = unsafe.filter(
    (arg) => !arg.startsWith("--no-sandbox") && !arg.startsWith("--disable-setuid-sandbox"),
  );
  if (others.length > 0) {
    return {
      args,
      sandbox: true,
      refusal: `These browser arguments take away protections ShipCheck relies on, so the run was refused: ${others.join(", ")}.`,
    };
  }
  if (disablesSandbox && !acknowledgedUnsandboxed) {
    return {
      args,
      sandbox: true,
      refusal:
        "This run asked for Chromium without its sandbox. That is only allowed where the deployment " +
        "has set SHIPCHECK_ALLOW_UNSANDBOXED=true and accepted that the platform is then the only boundary.",
    };
  }
  return { args, sandbox: !disablesSandbox, refusal: null };
}

/**
 * Anything that can hold what a person typed or chose. Checkboxes and radios
 * are left visible: they carry a state the report needs and no free text.
 */
/** Below this a capture cannot finish, so it is not begun. */
const MIN_CAPTURE_MS = 50;

/** How often readiness is re-read. Short enough to be bounded, not a sleep. */
const POLL_MS = 120;
/** How long a control that is there, but not ready to be pressed, is waited for. */
const CLICK_TIMEOUT_MS = 5_000;

/** The most a freshly opened page is given to finish arriving. */
const OPEN_SETTLE_MS = 5_000;
/** How long after a press a send it caused is still counted as its own. */
const SEND_WINDOW_MS = 100;
const SENT = "The site tried to send data. ShipCheck stopped it, so nothing on the site was changed.";
/** The most lines one agent reading of a page holds. */
const VIEW_LINES = 700;

const EDITABLE = [
  'input:not([type="checkbox"]):not([type="radio"]):not([type="submit"]):not([type="button"])',
  "textarea",
  "select",
  '[contenteditable=""]',
  '[contenteditable="true"]',
  '[contenteditable="plaintext-only"]',
].join(", ");

/**
 * The out-of-page half of the one observe/act interface. It drives the user's
 * installed Chrome in a throwaway profile, never their own, and refuses
 * anything the approval did not cover.
 */
export class PlaywrightAdapter implements BrowserAdapter {
  readonly kind = "playwright" as const;
  readonly #policy: ActionPolicy;
  readonly #headless: boolean;
  /**
   * Which Chromium to drive. Undefined means the one Playwright brought with
   * it, which is what a container uses: nothing then depends on a Chrome
   * installed on the machine underneath.
   */
  readonly #channel: string | undefined;
  #browser: Browser | null = null;
  #page: Page | null = null;
  #profileDir: string | null = null;
  #viewport: Viewport = "desktop";
  /** Whether Chromium's own sandbox is on, for honest reporting. */
  #sandboxed = true;

  constructor(
    policy: ActionPolicy,
    options: { readonly headless?: boolean; readonly channel?: string | undefined } = {},
  ) {
    this.#policy = policy;
    this.#headless = options.headless ?? true;
    // "chromium" and an empty value both mean the browser in the image, so a
    // container never reaches for a channel it does not have.
    const named = options.channel ?? process.env["SHIPCHECK_BROWSER_CHANNEL"] ?? "chrome";
    this.#channel = named.trim() === "" || named.trim() === "chromium" ? undefined : named.trim();
  }

  /** Whether this browser is running with Chromium's own sandbox. */
  get sandboxed(): boolean {
    return this.#sandboxed;
  }

  /** Holds back anything that would change the site while ShipCheck acts on it. */
  readonly #guard = new MutationGuard(() => process.env["SHIPCHECK_CLOUD_DESTINATIONS"] === "true");

  /** Runs one press under the guard and says whether the site tried to send something. */
  async #guarded<T>(basket: boolean, act: () => Promise<T>): Promise<{ readonly result: T; readonly stopped: boolean }> {
    await this.#guard.install(this.page);
    const action = this.#guard.begin(basket);
    let result: T;
    try {
      result = await act();
      // A send made by the press itself has been asked for by now.
      await this.page.waitForTimeout(SEND_WINDOW_MS);
    } catch (error) {
      action.end();
      throw error;
    }
    return { result, stopped: action.end() };
  }

  /** Visible for tests that supply their own page. */
  attach(page: Page, viewport: Viewport = "desktop"): void {
    this.#page = page;
    this.#viewport = viewport;
  }

  get page(): Page {
    if (this.#page === null) throw new Error("The browser is not open");
    return this.#page;
  }

  async open(origin: string, viewport: Viewport): Promise<void> {
    const refusal = checkOrigin(this.#policy, origin);
    if (refusal !== null) throw new Error(refusal.detail);
    // A destination that is private, link-local, loopback or internal is
    // refused before a browser is even started. A local site is tested by the
    // local app, which is allowed to reach the machine it runs on.
    if (process.env["SHIPCHECK_CLOUD_DESTINATIONS"] === "true") {
      const unsafe = checkDestinationShape(origin);
      if (unsafe !== null) throw new Error(unsafe.detail);
    }

    if (this.#page === null) {
      // A container's writable space is not always the system temp directory,
      // so the runtime may name it. Everything written here is thrown away
      // with the run.
      this.#profileDir = await mkdtemp(join(scratchDir(), "shipcheck-profile-"));
      const chosen = browserArguments(
        process.env["SHIPCHECK_BROWSER_ARGS"] ?? "",
        process.env["SHIPCHECK_ALLOW_UNSANDBOXED"] === "true",
      );
      if (chosen.refusal !== null) throw new Error(chosen.refusal);
      this.#sandboxed = chosen.sandbox;
      this.#browser = await chromium.launch({
        ...(this.#channel === undefined ? {} : { channel: this.#channel }),
        headless: this.#headless,
        // Said explicitly, so that it is a decision rather than a default that
        // could change under us.
        chromiumSandbox: chosen.sandbox,
        ...(chosen.args.length === 0 ? {} : { args: [...chosen.args] }),
      });
      const context = await this.#browser.newContext({
        // A service worker's own requests pass the request filters by.
        serviceWorkers: "block",
        // A clean context every run: no cookie, no storage, no history, and
        // nothing carried over from whoever was tested before.
        viewport: VIEWPORT_SIZES[viewport],
      });
      this.#page = await context.newPage();
    }
    this.#viewport = viewport;
    // Every request is checked against the destination policy from here on; a
    // page's own loading is otherwise left alone. The network itself must also
    // be restricted; the runbook says how.
    await this.#guard.install(this.#page);
    this.#guard.disarm();
    await this.#page.setViewportSize(VIEWPORT_SIZES[viewport]);

    // A redirect out of scope is caught after the fact as well as before it.
    await this.#page.goto(origin, { waitUntil: "domcontentloaded" });
    const landed = checkOrigin(this.#policy, this.#page.url());
    if (landed !== null) {
      await this.#page.goto("about:blank");
      throw new Error(landed.detail);
    }

    // `domcontentloaded` is where a client-rendered page is emptiest, so the
    // page is given a bounded chance to finish arriving before anyone reads it.
    // This is readiness, not a sleep: it returns as soon as the page is still.
    await this.settle({ timeoutMs: OPEN_SETTLE_MS, expect: "content" });
    this.#guard.arm();
  }

  /**
   * A page opened again must be the page a newcomer sees: the site's cookies
   * and storage from an earlier case or attempt are what a basket, a dismissed
   * banner or a half-filled form live in, so they go before the next load.
   */
  async forget(origin: string): Promise<void> {
    const page = this.#page;
    if (page === null) return;
    const context = page.context();
    await context.clearCookies();
    let target: string;
    try {
      target = new URL(origin).origin;
    } catch {
      return;
    }
    try {
      if (new URL(page.url()).origin === target) {
        await page.evaluate(() => {
          try { window.localStorage.clear(); } catch { /* storage may be refused */ }
          try { window.sessionStorage.clear(); } catch { /* storage may be refused */ }
        });
      }
    } catch {
      // A page that is closing or navigating has nothing left to read.
    }
    try {
      const cdp = await context.newCDPSession(page);
      await cdp.send("Storage.clearDataForOrigin", { origin: target, storageTypes: "local_storage,indexeddb,cache_storage,service_workers,websql" });
      await cdp.detach();
    } catch {
      // Only Chromium speaks this; the storage cleared above is what matters.
    }
  }

  async reset(): Promise<void> {
    await this.open(this.#policy.approvedOrigin, this.#viewport);
  }

  async close(): Promise<void> {
    // Closing happens on the way out, including after a cancellation that has
    // already torn a page down, so a browser that is on its way out anyway
    // must not stop the profile directory from being removed.
    const page = this.#page;
    const browser = this.#browser;
    this.#page = null;
    this.#browser = null;
    try {
      await page?.context().close();
      await browser?.close();
    } finally {
      // Only the directories this run made are removed, by their exact paths.
      if (this.#profileDir !== null) {
        await rm(this.#profileDir, { recursive: true, force: true });
        this.#profileDir = null;
      }
    }
  }

  async observe(): Promise<Observation> {
    const page = this.page;
    // The page's facts and its words are read in two passes, and a page that
    // draws between them gives a reading torn in half: text from after, facts
    // from before. A count of the changes the page makes to itself is taken
    // before the first pass and after the second; where it moved, both are
    // read again, and a page that never holds still for one reading is
    // reported as still busy, so nothing is concluded from it.
    let reading = await readAcrossNavigation(() => this.#readOnce(page), () => page.waitForTimeout(POLL_MS));
    for (let again = 0; again < 2 && reading.torn; again += 1) reading = await readAcrossNavigation(() => this.#readOnce(page), () => page.waitForTimeout(POLL_MS));
    return reading.torn ? { ...reading.observation, busy: true } : reading.observation;
  }

  async #readOnce(page: Page): Promise<{ readonly observation: Observation; readonly torn: boolean }> {
    const before = await page.evaluate(countChanges, undefined).catch(() => -1);
    const facts = await page.evaluate(readPageFacts, undefined);
    const after = await page.evaluate(countChanges, undefined).catch(() => -2);
    const snapshot = await page.evaluate(() => {
      const elements = [
        ...document.querySelectorAll<HTMLElement>("button, a, input, select, textarea, [role]"),
      ];
      const nameOf = (element: HTMLElement): string => {
        const label = element.getAttribute("aria-label");
        if (label !== null) return label.trim();
        if (element.id !== "") {
          const explicit = document.querySelector(`label[for="${element.id}"]`);
          if (explicit !== null) return (explicit.textContent ?? "").trim();
        }
        // A label wrapped round its control names it too. The control's own
        // text is left out: a list is not named after its options.
        const wrapping = /^(?:INPUT|SELECT|TEXTAREA)$/.test(element.tagName) ? element.closest("label") : null;
        if (wrapping !== null) {
          const copy = wrapping.cloneNode(true) as HTMLElement;
          copy.querySelectorAll("input, select, textarea, script, style").forEach((inner) => inner.remove());
          return (copy.textContent ?? "").replace(/\s+/g, " ").trim();
        }
        return (element.textContent ?? "").trim();
      };
      const roleOf = (element: HTMLElement): string => {
        const explicit = element.getAttribute("role");
        if (explicit !== null) return explicit;
        if (element.tagName === "BUTTON") return "button";
        if (element.tagName === "A") return "link";
        if (element.tagName === "SELECT") return "combobox";
        if (element.tagName === "TEXTAREA") return "textbox";
        if (element.tagName === "INPUT") {
          const type = (element as HTMLInputElement).type;
          if (type === "number") return "spinbutton";
          if (type === "search") return "searchbox";
          if (type === "checkbox" || type === "radio") return type;
          return "textbox";
        }
        return "generic";
      };
      const visible = elements.filter(
        (element) => element.offsetParent !== null || element.tagName === "BODY",
      );
      const capped = (value: string, length = 120): string => value.trim().slice(0, length);
      const stockOf = (value: unknown): "in_stock" | "out_of_stock" | "unknown" | undefined => {
        if (typeof value !== "string" || value.trim() === "") return undefined;
        if (/out\s?of\s?stock|sold\s?out|unavailable|discontinued|backorder/i.test(value)) return "out_of_stock";
        if (/in\s?stock|instock|available|limited|preorder/i.test(value)) return "in_stock";
        return "unknown";
      };
      const PRICE =
        /(?:(?:US\$|CA\$|AU\$|C\$|A\$|[₹$€£¥]|\b(?:INR|USD|EUR|GBP|AED|CAD|AUD|JPY|Rs\.?|Dhs\.?)\b)[\s\u00a0]*[-+]?\d[\d.,]*)|(?:[-+]?\d[\d.,]*[\s\u00a0]*(?:US\$|CA\$|AU\$|C\$|A\$|[₹$€£¥]|\b(?:INR|USD|EUR|GBP|AED|CAD|AUD|JPY)\b))/i;
      const seen = (element: HTMLElement): boolean =>
        element.offsetParent !== null || getComputedStyle(element).position === "fixed";
      /**
       * The two figures a discounted card shows: what it costs now, and what it
       * is said to have cost. A struck-through figure is never the selling
       * price, so it is reported as the original and not as the price.
       */
      const STRUCK = "del, s, strike, [class*='was' i], [class*='old' i], [class*='strike' i], [class*='original' i]";
      const pricesIn = (element: HTMLElement): { now: string | null; was: string | null } => {
        const struck = new Set<string>();
        for (const node of element.querySelectorAll<HTMLElement>(STRUCK)) {
          const found = PRICE.exec(node.innerText ?? "");
          if (found !== null) struck.add(capped(found[0], 40));
        }
        for (const node of element.querySelectorAll<HTMLElement>("*")) {
          if (!/line-through/.test(getComputedStyle(node).textDecorationLine)) continue;
          const found = PRICE.exec(node.innerText ?? "");
          if (found !== null) struck.add(capped(found[0], 40));
        }
        const all = [...(element.innerText ?? "").matchAll(new RegExp(PRICE, "gi"))].map((found) =>
          capped(found[0], 40),
        );
        const now = all.find((price) => !struck.has(price)) ?? null;
        const was = all.find((price) => struck.has(price)) ?? null;
        return { now, was };
      };
      const priceIn = (element: HTMLElement): string | null => pricesIn(element).now;
      const nearestControl = (element: HTMLElement): string | null => {
        const own = element.querySelector<HTMLElement>("button, [role='button'], a[href]");
        if (own !== null) return capped(nameOf(own));
        const sibling = element.parentElement?.querySelector<HTMLElement>("button, [role='button']");
        return sibling === null || sibling === undefined ? null : capped(nameOf(sibling));
      };

      // How much structure a card really holds. An illustration can be a
      // hundred SVG nodes and says nothing about whether this is a product.
      const countStructure = (element: HTMLElement): number =>
        element.querySelectorAll("*:not(svg):not(svg *):not(path):not(g)").length;

      // Controls are never products, whatever they are nested in.
      const furniture = new Set<string>();
      for (const control of document.querySelectorAll<HTMLElement>("button, [role='button'], select, input")) {
        const name = capped(nameOf(control));
        if (name !== "") furniture.add(name);
      }

      // Layer one: what the page states about itself, in JSON-LD.
      const stated: Array<Record<string, unknown>> = [];
      for (const script of document.querySelectorAll("script[type='application/ld+json']")) {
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
          if (types.some((entry) => typeof entry === "string" && /product/i.test(entry))) {
            stated.push(record);
          }
        }
      }
      const offerOf = (record: Record<string, unknown>): Record<string, unknown> => {
        const offers = record["offers"];
        const first = Array.isArray(offers) ? offers[0] : offers;
        return first !== null && typeof first === "object" ? (first as Record<string, unknown>) : {};
      };
      const jsonld = stated
        .map((record) => {
          const offer = offerOf(record);
          const price = offer["price"] ?? record["price"];
          const currency = offer["priceCurrency"] ?? record["priceCurrency"];
          const availability = offer["availability"] ?? record["availability"];
          const name = record["name"];
          return {
            name: typeof name === "string" ? capped(name) : "",
            priceText:
              price === undefined || price === null
                ? undefined
                : capped(`${typeof currency === "string" ? currency : ""} ${String(price)}`.trim(), 40),
            availability: stockOf(availability),
            source: "jsonld" as const,
          };
        })
        .filter((entry) => entry.name !== "");

      // Layer two: microdata attached to the elements themselves.
      const microdata = [...document.querySelectorAll<HTMLElement>("[itemtype*='Product' i]")]
        .map((scope) => {
          const value = (property: string): string | undefined => {
            const node = scope.querySelector<HTMLElement>(`[itemprop='${property}']`);
            if (node === null) return undefined;
            const content = node.getAttribute("content");
            return capped(content ?? node.innerText ?? "", 60) || undefined;
          };
          const currency = value("priceCurrency");
          const price = value("price");
          return {
            name: value("name") ?? "",
            priceText: price === undefined ? undefined : capped(`${currency ?? ""} ${price}`.trim(), 40),
            availability: stockOf(value("availability")),
            controlName: nearestControl(scope) ?? undefined,
            source: "microdata" as const,
          };
        })
        .filter((entry) => entry.name !== "");

      // Layer three: containers that name themselves as products, and then any
      // repeated structure that holds a name and a price.
      const named = [
        ...document.querySelectorAll<HTMLElement>(
          "[class*='product' i], [data-product], [data-testid*='product' i], [itemscope] article, li[class*='item' i]",
        ),
      ].filter((element) => seen(element) && countStructure(element) < 60);
      const groups = new Map<string, HTMLElement[]>();
      for (const element of document.querySelectorAll<HTMLElement>("li, article, tr, .card, [class*='card' i], div")) {
        if (!seen(element)) continue;
        if (countStructure(element) > 40) continue;
        if (priceIn(element) === null) continue;
        const parent = element.parentElement;
        if (parent === null) continue;
        const key = `${parent.tagName}:${String([...parent.children].indexOf(element) >= 0)}:${element.tagName}:${element.className.slice(0, 40)}`;
        const bucket = groups.get(key) ?? [];
        bucket.push(element);
        groups.set(key, bucket);
      }
      const repeated: HTMLElement[] = [];
      for (const bucket of groups.values()) {
        if (bucket.length >= 2) repeated.push(...bucket);
      }
      const fromElements = (elements: readonly HTMLElement[], source: "container" | "card") =>
        elements
          .map((element) => {
            const heading = element.querySelector<HTMLElement>(
              "h1, h2, h3, h4, h5, h6, [role='heading'], [class*='title' i], [class*='name' i]",
            );
            const { now: price, was } = pricesIn(element);
            // A row or a plain card carries no heading: the name is then the
            // first piece of its own text that is neither the price nor a
            // control, which is what a person reads as the product's name.
            const fallback = (element.innerText ?? "")
              .split(/[\n\t]+/u)
              .map((line) => line.trim())
              .find(
                (line) =>
                  line !== "" &&
                  line.length < 70 &&
                  line !== price &&
                  !PRICE.test(line) &&
                  !furniture.has(line),
              );
            const label = heading === null ? (fallback ?? "") : capped(heading.innerText ?? "");
            return {
              name: label,
              priceText: price ?? undefined,
              originalPriceText: was ?? undefined,
              controlName: nearestControl(element) ?? undefined,
              source,
            };
          })
          .filter((entry) => entry.name !== "" && entry.priceText !== undefined);

      const cards = [
        ...jsonld,
        ...microdata,
        ...fromElements(named, "container"),
        ...fromElements(repeated, "card"),
      ].slice(0, 120);

      const marks = new Set<string>();
      for (const found of (document.body.innerText ?? "").matchAll(
        /US\$|CA\$|AU\$|C\$|A\$|[₹$€£¥]|\b(?:INR|USD|EUR|GBP|AED|CAD|AUD|JPY|Rs\.?|Dhs\.?)\b/gi,
      )) {
        marks.add(found[0].toLowerCase());
        if (marks.size >= 8) break;
      }

      const busyNodes = [
        ...document.querySelectorAll<HTMLElement>(
          "[aria-busy='true'], [role='progressbar'], [class*='spinner' i], [class*='loading' i], [data-loading='true']",
        ),
      ].filter(seen);

      const messages = [
        ...document.querySelectorAll<HTMLElement>(
          "[role='alert'], [role='status'], [aria-live], [class*='error' i], [class*='invalid' i], [class*='message' i]",
        ),
      ]
        .filter((element) => seen(element) && (element.innerText ?? "").trim() !== "")
        .map((element) => capped(element.innerText, 200))
        .slice(0, 20);

      const disabledControls = [
        ...document.querySelectorAll<HTMLElement>(
          "button[disabled], input[disabled], select[disabled], textarea[disabled], [aria-disabled='true']",
        ),
      ]
        .map((element) => capped(nameOf(element)))
        .filter((name) => name !== "")
        .slice(0, 30);

      const disclosures = [
        ...[...document.querySelectorAll<HTMLElement>("[aria-expanded='false'], [role='tab'][aria-selected='false']")]
          .filter(seen)
          .map((element) => ({ role: roleOf(element), name: capped(nameOf(element)), kind: "control" as const })),
        ...[...document.querySelectorAll<HTMLElement>("details:not([open]) > summary")]
          .filter(seen)
          .map((element) => ({ role: "summary", name: capped(element.innerText ?? ""), kind: "details" as const })),
      ]
        .filter((entry) => entry.name !== "")
        .slice(0, 30);

      // Groups of repeated siblings: a result list, a catalogue, a set of
      // cards. These are the items a search or a filter has to be judged on.
      const groupsByKey = new Map<string, string[]>();
      for (const element of document.querySelectorAll<HTMLElement>("li, tr, article, div, section, p")) {
        if (!seen(element)) continue;
        const own = capped(element.innerText ?? "", 200);
        if (own === "") continue;
        const parent = element.parentElement;
        if (parent === null) continue;
        if (countStructure(element) > 40) continue;
        const key = `${parent.tagName}|${String(parent.className).slice(0, 30)}|${element.tagName}|${element.className.slice(0, 30)}`;
        const bucket = groupsByKey.get(key) ?? [];
        if (bucket.length < 60) bucket.push(own);
        groupsByKey.set(key, bucket);
      }
      const repeatedGroups = [...groupsByKey.values()]
        .filter((items) => items.length >= 2)
        .sort((a, b) => b.length - a.length)
        .slice(0, 8);

      const headings = [...document.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6, [role='heading']")]
        .filter(seen)
        .map((element) => capped(element.innerText ?? ""))
        .filter((name) => name !== "")
        .slice(0, 30);

      return {
        repeatedGroups,
        cards,
        currencyMarks: [...marks],
        busy: busyNodes.length > 0 || document.body.getAttribute("aria-busy") === "true",
        documentState: document.readyState,
        headings,
        messages,
        disabledControls,
        disclosures,
        text: document.body.innerText,
        title: document.title,
        roles: visible
          .map((element) => ({ role: roleOf(element), name: nameOf(element) }))
          .filter((entry) => entry.name !== ""),
        controls: visible
          .filter(
            (element) =>
              element instanceof HTMLInputElement ||
              element instanceof HTMLSelectElement ||
              element instanceof HTMLTextAreaElement,
          )
          .map((element) => ({
            role: roleOf(element),
            name: nameOf(element),
            value: (element as HTMLInputElement).value,
            options:
              element instanceof HTMLSelectElement
                ? [...element.options].map((option) => option.textContent?.trim() ?? "")
                : [],
          }))
          .filter((entry) => entry.name !== ""),
      };
    });

    const observation: Observation = {
      origin: page.url(),
      viewport: this.#viewport,
      roles: snapshot.roles,
      controls: snapshot.controls,
      visibleText: snapshot.text,
      amountsPaise: readAmounts(snapshot.text),
      pageState: snapshot.title,
      observedAt: new Date().toISOString(),
      cards: snapshot.cards as ProductCard[],
      currencyMarks: snapshot.currencyMarks,
      busy: snapshot.busy,
      documentState: snapshot.documentState,
      headings: snapshot.headings,
      messages: snapshot.messages,
      disabledControls: snapshot.disabledControls,
      disclosures: snapshot.disclosures,
      repeatedGroups: snapshot.repeatedGroups,
      facts,
    };
    const last = await page.evaluate(countChanges, undefined).catch(() => -3);
    return { observation, torn: before !== after || after !== last };
  }

  /**
   * Waits for the page to stop changing, within the caller's bound. There is no
   * fixed sleep and no reliance on the network going quiet: the document's own
   * readiness comes first, then any visible loading indicator has to go, and
   * then two readings of the same digest in a row decide that the page has
   * settled. A page that is still painting is never reported as settled, so an
   * empty catalogue can be told from a catalogue that has not arrived.
   */
  async settle(options: SettleOptions = {}): Promise<SettleReport> {
    const started = Date.now();
    const budget = Math.max(0, options.timeoutMs ?? 5_000);
    const until = started + budget;
    const expect = options.expect ?? "content";
    const waited = (): number => Date.now() - started;
    if (budget < POLL_MS) return { settled: false, waitedMs: waited(), reason: "no_time" };

    const page = this.page;
    let previous: string | null = null;
    let reason = "timeout";
    while (Date.now() < until) {
      const digest = await page.evaluate(() => {
        const loading = [
          ...document.querySelectorAll<HTMLElement>(
            "[aria-busy='true'], [role='progressbar'], [class*='spinner' i], [class*='loading' i], [data-loading='true']",
          ),
        ].filter((element) => element.offsetParent !== null).length;
        const text = document.body?.innerText ?? "";
        return {
          state: document.readyState,
          loading,
          length: text.length,
          elements: document.querySelectorAll("button, a, input, select, img, li, article").length,
        };
      }).catch((error: unknown) => {
        if (!isNavigationReadError(error)) throw error;
        return null;
      });
      if (digest === null) {
        previous = null;
        reason = "document_navigating";
        const remaining = until - Date.now();
        if (remaining < POLL_MS) break;
        await page.waitForTimeout(POLL_MS);
        continue;
      }
      const ready = digest.state === "complete" || (expect === "document" && digest.state !== "loading");
      const quiet = digest.loading === 0;
      const substantive = expect === "document" || digest.length > 0;
      const signature = `${digest.state}|${String(digest.length)}|${String(digest.elements)}`;
      if (ready && quiet && substantive && signature === previous) {
        return { settled: true, waitedMs: waited(), reason: "stable" };
      }
      reason = !ready ? "document_loading" : !quiet ? "busy" : "changing";
      previous = signature;
      const left = until - Date.now();
      if (left < POLL_MS) break;
      await page.waitForTimeout(POLL_MS);
    }
    return { settled: false, waitedMs: waited(), reason };
  }

  async click(target: SemanticTarget): Promise<ActionResult> {
    const unsafe = checkTargetIsSafe(target);
    if (unsafe !== null) {
      return { ok: false, refusal: refusalCode(unsafe.reason), detail: unsafe.detail };
    }
    const locator = await this.#found(target);
    const count = await locator.count();
    if (count === 0) {
      return { ok: false, refusal: "target_not_found", detail: `No ${target.role} named “${target.name}”` };
    }
    if (count > 1 && target.nth === undefined) {
      return {
        ok: false,
        refusal: "ambiguous_target",
        detail: `${String(count)} controls share that name. ShipCheck will not guess.`,
      };
    }
    // A disabled control cannot be pressed however long it is waited for.
    if (await locator.nth(target.nth ?? 0).isDisabled()) {
      return { ok: false, refusal: "target_not_found", detail: `“${target.name}” is disabled, so it could not be pressed` };
    }
    // A control that is there but cannot take a press — covered, moving, or
    // never made visible — is given a few seconds, not the library's half a
    // minute: the wait would come out of the case's own time for nothing.
    const href = await locator.nth(target.nth ?? 0).getAttribute("href").catch(() => null);
    if (href !== null && riskyAddress(href)) {
      return { ok: false, refusal: "unsafe_submission", detail: `“${target.name}” leads to an address that may change something. ShipCheck does not follow it.` };
    }
    let stopped = false;
    try {
      stopped = (await this.#guarded(target.basket === true || changesBasket(target.name), async () => {
        await locator.nth(target.nth ?? 0).click({ timeout: CLICK_TIMEOUT_MS });
        await this.page.waitForLoadState("domcontentloaded");
      })).stopped;
    } catch (error) {
      if (!(error instanceof Error) || error.name !== "TimeoutError") throw error;
      return {
        ok: false,
        refusal: "target_not_found",
        detail: `“${target.name}” could not be pressed within ${String(CLICK_TIMEOUT_MS / 1000)} seconds: it stayed covered, hidden or still moving`,
      };
    }
    const landed = checkOrigin(this.#policy, this.page.url());
    if (landed !== null) {
      await this.page.goBack();
      return { ok: false, refusal: "out_of_scope_origin", detail: landed.detail };
    }
    if (stopped) return { ok: false, refusal: "unsafe_submission", detail: SENT };
    return { ok: true, observation: await this.observe() };
  }

  async fill(target: SemanticTarget, value: string): Promise<ActionResult> {
    const unsafe = checkTargetIsSafe(target);
    if (unsafe !== null) {
      return { ok: false, refusal: refusalCode(unsafe.reason), detail: unsafe.detail };
    }
    const locator = await this.#found(target);
    if ((await locator.count()) === 0) {
      return { ok: false, refusal: "target_not_found", detail: `No field named “${target.name}”` };
    }
    const type = await locator.nth(target.nth ?? 0).getAttribute("type");
    if (type !== null && CREDENTIAL_FIELD.test(type)) {
      return {
        ok: false,
        refusal: "credential_prompt",
        detail: "That field takes a credential. ShipCheck never fills one.",
      };
    }
    const field = locator.nth(target.nth ?? 0);
    if (!(await field.isEditable())) {
      return { ok: false, refusal: "target_not_found", detail: `“${target.name}” takes no typing at the moment` };
    }
    // A draft saved as it is typed is held back without failing the typing.
    await this.#guard.install(this.page);
    this.#guard.arm();
    await field.fill(value);
    // A real person who types into a field and then acts elsewhere blurs it,
    // which fires "change". Playwright's fill fires "input" but not "change",
    // so a page that re-renders only on change would never see the value. The
    // DOM adapter dispatches both; this makes the two adapters agree.
    await field.dispatchEvent("change");
    return { ok: true, observation: await this.observe() };
  }

  /** Moves on from a field, which is when many forms check what was typed. */
  async leave(target: SemanticTarget): Promise<ActionResult> {
    const locator = await this.#found(target);
    if ((await locator.count()) === 0) {
      return { ok: false, refusal: "target_not_found", detail: `No field named “${target.name}”` };
    }
    const field = locator.nth(target.nth ?? 0);
    await field.focus();
    await field.blur();
    return { ok: true, observation: await this.observe() };
  }

  /** Presses Enter in a search field, for a search that has no button of its own. */
  async enter(target: SemanticTarget): Promise<ActionResult> {
    const locator = await this.#found(target);
    if (target.role !== "searchbox" && target.role !== "textbox" && target.role !== "combobox" || (await locator.count()) === 0) {
      return { ok: false, refusal: "target_not_found", detail: `No search field named “${target.name}”` };
    }
    const { stopped } = await this.#guarded(false, async () => {
      await locator.nth(target.nth ?? 0).press("Enter");
      await this.page.waitForLoadState("domcontentloaded");
    });
    const landed = checkOrigin(this.#policy, this.page.url());
    if (landed !== null) {
      await this.page.goBack();
      return { ok: false, refusal: "out_of_scope_origin", detail: landed.detail };
    }
    if (stopped) return { ok: false, refusal: "unsafe_submission", detail: SENT };
    return { ok: true, observation: await this.observe() };
  }

  async openDetails(): Promise<number> {
    return this.page
      .evaluate(() => {
        const closed = [...document.querySelectorAll("details:not([open])")];
        for (const block of closed) (block as HTMLDetailsElement).open = true;
        return closed.length;
      })
      .catch(() => 0);
  }

  async selectOption(target: SemanticTarget, value: string): Promise<ActionResult> {
    const locator = await this.#found(target);
    if ((await locator.count()) === 0) {
      return { ok: false, refusal: "target_not_found", detail: `No list named “${target.name}”` };
    }
    // The agent names the option by its visible words; Playwright is told to
    // match the label, and falls back to the value for a list that has none.
    const select = locator.nth(target.nth ?? 0);
    const { result: chosen, stopped } = await this.#guarded(false, async () => {
      try {
        await select.selectOption({ label: value }, { timeout: 2_000 });
      } catch {
        try {
          await select.selectOption(value, { timeout: 2_000 });
        } catch {
          return false;
        }
      }
      return true;
    });
    if (!chosen) return { ok: false, refusal: "target_not_found", detail: `No option reads “${value}”` };
    if (stopped) return { ok: false, refusal: "unsafe_submission", detail: SENT };
    return { ok: true, observation: await this.observe() };
  }

  async measureOverflow(): Promise<{ horizontalOverflowPx: number }> {
    const overflow = await this.page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    return { horizontalOverflowPx: Math.max(0, overflow) };
  }

  /**
   * The page the browser is actually showing, asked for immediately before a
   * screenshot so one that moved since the last observation is never kept.
   */
  async view(): Promise<PageView> {
    let reading = await readAcrossNavigation(() => this.page.evaluate(readAgentView, VIEW_LINES), () => this.page.waitForTimeout(POLL_MS));
    // A page still drawing is given a moment, once, before it is believed.
    if (reading.busy) {
      await this.settle({ timeoutMs: 3_000, expect: "content" });
      reading = await readAcrossNavigation(() => this.page.evaluate(readAgentView, VIEW_LINES), () => this.page.waitForTimeout(POLL_MS));
    }
    return reading;
  }

  async perform(step: AgentStep, element?: ViewElement): Promise<PerformResult> {
    const page = this.page;
    const locate = () => page.locator(`[data-sc-ref="${element?.ref.replace(/[^a-z0-9]/giu, "") ?? ""}"]`);
    const presses = step.op === "click" || step.op === "press_enter";
    if (step.op === "click" && element !== undefined && element.href !== "" && riskyAddress(element.href)) {
      return { ok: false, detail: "That link may change something on the site. ShipCheck does not follow it." };
    }
    const { result: failure, stopped } = await this.#guarded(presses && element !== undefined && changesBasket(element.name), async (): Promise<string | null> => {
      try {
        if (step.op === "back") await page.goBack({ waitUntil: "domcontentloaded", timeout: 6_000 });
        else if (step.op === "viewport") {
          const viewport = step.value === "phone" ? "mobile" : "desktop";
          this.#viewport = viewport;
          await page.setViewportSize(VIEWPORT_SIZES[viewport]);
        } else if (step.op === "wait") await page.waitForTimeout(1_500);
        else {
          const target = locate();
          if ((await target.count()) !== 1) return "That element is no longer on the page.";
          if (step.op === "click") await target.click({ timeout: 4_000 });
          else if (step.op === "type") await target.fill(step.value, { timeout: 4_000 });
          else if (step.op === "press_enter") await target.press("Enter", { timeout: 4_000 });
          else {
            await target.selectOption({ label: step.value }, { timeout: 4_000 }).catch(async () => {
              await target.selectOption(step.value, { timeout: 2_000 });
            });
          }
        }
        await this.settle({ timeoutMs: 4_000, expect: "content" });
      } catch (error) {
        return `The page did not take that step: ${error instanceof Error ? error.message.split("\n")[0] ?? "" : "unknown"}`.slice(0, 200);
      }
      return null;
    });
    if (stopped) return { ok: false, blockedSend: true, detail: "The site tried to send data. ShipCheck stopped it." };
    if (failure !== null) return { ok: false, detail: failure };
    const left = checkOrigin(this.#policy, page.url());
    if (left !== null) {
      await page.goBack({ timeout: 6_000 }).catch(() => undefined);
      return { ok: false, detail: left.detail };
    }
    return { ok: true, detail: "" };
  }

  async currentOrigin(): Promise<string> {
    const page = this.page;
    await Promise.resolve();
    return new URL(page.url()).origin;
  }

  /**
   * Everything a person can type into is covered before the shutter, in the
   * page and in every frame it holds: text and password fields, numbers,
   * dates, textareas, editable regions and the lists a choice is made from.
   * A frame whose contents cannot be read cannot be masked either, so the
   * capture is withheld and says why rather than risking what it would show.
   */
  async captureMasked(options: CaptureOptions = {}): Promise<CaptureResult> {
    // The caller's bound is honoured exactly: it is the time the case has, and
    // raising it to a comfortable minimum would spend time that is not ours.
    const requested = options.timeoutMs ?? 5_000;
    if (requested < MIN_CAPTURE_MS) {
      return {
        unavailableReason: `Screenshot skipped: ${String(
          Math.round(requested),
        )} ms is not enough time to take and mask one.`,
      };
    }
    const budget = Math.min(requested, 30_000);
    const started = Date.now();
    const left = (): number => Math.max(1, budget - (Date.now() - started));
    try {
      const page = this.page;
      const masked = [page.locator(EDITABLE)];

      // Each frame is masked in its own right. Playwright matches frames by
      // the order of the elements that hold them, so the count of those
      // elements is what the mask list is built from.
      const frames = await page.locator("iframe, frame").count();
      for (let index = 0; index < frames; index += 1) {
        const inner = page.frameLocator("iframe, frame").nth(index).locator(EDITABLE);
        try {
          // Reading the frame proves it can be reached at all; a frame that
          // refuses is the one case where no picture is safe to keep.
          await inner.count();
          masked.push(inner);
        } catch (error) {
          return {
            unavailableReason: `Screenshot withheld: a frame on this page could not be masked (${
              error instanceof Error ? error.message.split("\n")[0] ?? "unreadable" : "unreadable"
            }).`,
          };
        }
      }

      const buffer = await page.screenshot({
        type: "jpeg",
        quality: 55,
        mask: masked,
        // Playwright's own bound: the capture stops itself rather than being
        // abandoned while it carries on in the background.
        timeout: left(),
      });
      return { ref: `data:image/jpeg;base64,${buffer.toString("base64")}` };
    } catch (error) {
      return {
        unavailableReason:
          error instanceof Error ? `Screenshot unavailable: ${error.message}` : "Screenshot unavailable",
      };
    }
  }

  /**
   * The controls a target names. A whole name is looked for first where the
   * caller gave one; a page whose browser names that control a little
   * differently is then searched the ordinary way.
   */
  async #found(target: SemanticTarget): Promise<Locator> {
    const exact = this.#locate(target);
    if (target.exact !== true || target.strict === true || (await exact.count()) > (target.nth ?? 0)) return exact;
    return this.#locate({ role: target.role, name: target.name });
  }

  #locate(target: SemanticTarget) {
    return this.page.getByRole(target.role as "button", { name: target.name, exact: target.exact === true });
  }
}

/**
 * Runs in the page. How many times the page has changed itself since ShipCheck
 * first looked, counted by an observer that only counts: it reads nothing and
 * changes nothing. A new page starts its own count.
 */
function countChanges(): number {
  const key = "__shipcheckChangeCount__";
  const holder = window as unknown as Record<string, number | undefined>;
  if (holder[key] === undefined) {
    holder[key] = 0;
    new MutationObserver((records) => {
      holder[key] = (holder[key] ?? 0) + records.length;
    }).observe(document, {
      subtree: true, childList: true, characterData: true,
      // Only what changes what is shown: an animation restyling itself is not a change of content.
      attributeFilter: ["hidden", "aria-hidden", "aria-busy", "aria-expanded", "disabled", "open", "value", "checked"],
    });
  }
  return holder[key] ?? 0;
}

function refusalCode(reason: "credential_prompt" | "unsafe_submission" | string) {
  return reason === "credential_prompt" ? ("credential_prompt" as const) : ("unsafe_submission" as const);
}

function readAmounts(text: string): number[] {
  const amounts: number[] = [];
  for (const match of text.matchAll(/₹\s?([0-9][0-9,]*)(?:\.([0-9]{2}))?/g)) {
    const whole = match[1];
    if (whole === undefined) continue;
    amounts.push(Number.parseInt(whole.replace(/,/g, ""), 10) * 100 + Number.parseInt(match[2] ?? "0", 10));
  }
  return amounts;
}

/** Where throwaway browser profiles are made: the runtime's choice, or the system's. */
function scratchDir(): string {
  const named = (process.env["SHIPCHECK_TMPDIR"] ?? "").trim();
  return named === "" ? tmpdir() : named;
}
