import type {
  ActionResult,
  BrowserAdapter,
  CaptureOptions,
  CaptureResult,
  Observation,
  SemanticTarget,
  SettleOptions,
  SettleReport,
  Viewport,
} from "@shipcheck/core";
import { VIEWPORT_SIZES, readPageFacts } from "@shipcheck/core";
import { readPageExtras, readinessDigest } from "./page-reading.js";

/** One character stands for one typed character, so a length still reads true. */
const MASK = "•";

/** Regions a person types into that are not fields. */
/** Below this a capture cannot finish, so it is not begun. */
const MIN_CAPTURE_MS = 50;

/** How often readiness is re-read while waiting. Bounded, and never a sleep. */
const SETTLE_POLL_MS = 100;

const EDITABLE_REGIONS = '[contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]';

/**
 * The in-page half of the one observe/act interface. It talks to a same-origin
 * VoltCart iframe through ordinary DOM, exactly as the Playwright runner will
 * talk to a real page. It holds no reference to the shop's state, so a demo run
 * has no more access than an external one.
 */
export class DomAdapter implements BrowserAdapter {
  readonly kind = "demo-dom" as const;
  #frame: HTMLIFrameElement;
  #origin = "";

  constructor(frame: HTMLIFrameElement) {
    this.#frame = frame;
  }

  get #document(): Document {
    const document_ = this.#frame.contentDocument;
    if (document_ === null) throw new Error("The demo frame is not available");
    return document_;
  }

  async open(origin: string, viewport: Viewport): Promise<void> {
    this.#origin = origin;
    const size = VIEWPORT_SIZES[viewport];
    // True CSS dimensions. Only the preview around it is scaled.
    this.#frame.style.width = `${String(size.width)}px`;
    this.#frame.style.height = `${String(size.height)}px`;
    await this.#load(origin);
  }

  async reset(): Promise<void> {
    await this.#load(this.#origin);
  }

  async close(): Promise<void> {
    this.#frame.setAttribute("src", "about:blank");
    await Promise.resolve();
  }

  /**
   * A fresh document every time. Setting the same address again does not
   * reliably navigate, and one load event can belong to the blank document
   * that was there first, so the frame is blanked and then watched until the
   * shop has finished loading and drawn something.
   */
  async #load(url: string): Promise<void> {
    this.#frame.setAttribute("src", "about:blank");
    await this.#settle(() => (this.#frame.contentDocument?.URL ?? "") === "about:blank");
    this.#frame.setAttribute("src", url);
    await this.#settle(() => {
      const document_ = this.#frame.contentDocument;
      return (
        document_ !== null &&
        document_.URL.startsWith(url) &&
        document_.readyState === "complete" &&
        (document_.body?.innerText.trim() ?? "") !== ""
      );
    }, `${url} did not finish loading.`);
  }

  #settle(ready: () => boolean, failure = "The demo frame did not settle."): Promise<void> {
    return new Promise((resolve, reject) => {
      const startedAt = Date.now();
      const poll = (): void => {
        if (ready()) {
          resolve();
          return;
        }
        if (Date.now() - startedAt > 15_000) {
          reject(new Error(failure));
          return;
        }
        globalThis.setTimeout(poll, 25);
      };
      poll();
    });
  }

  async observe(): Promise<Observation> {
    const document_ = this.#document;
    const body = document_.body;
    const text = body.innerText;
    const extras = readPageExtras(document_);
    return {
      cards: extras.cards,
      currencyMarks: extras.currencyMarks,
      busy: extras.busy,
      documentState: extras.documentState,
      headings: extras.headings,
      messages: extras.messages,
      disabledControls: extras.disabledControls,
      repeatedGroups: extras.repeatedGroups,
      facts: readPageFacts(document_),
      origin: this.#origin,
      viewport: this.#frame.clientWidth > 700 ? "desktop" : "mobile",
      roles: namedElements(document_).map((element) => ({
        role: roleOf(element),
        name: accessibleName(element),
      })),
      controls: namedElements(document_)
        .filter(isField)
        .map((element) => ({
          role: roleOf(element),
          name: accessibleName(element),
          value: (element as HTMLInputElement).value,
          options: isSelect(element)
            ? [...element.options].map((option) => option.textContent?.trim() ?? "")
            : [],
        }))
        .filter((entry) => entry.name !== ""),
      visibleText: text,
      amountsPaise: readAmounts(text),
      pageState: document_.title,
      observedAt: new Date().toISOString(),
    };
  }

  /**
   * Waits, within the caller's bound, for the framed page to stop changing: the
   * document has to be ready, any visible loading indicator has to go, and two
   * readings in a row have to agree. There is no fixed sleep, and a page that
   * is still arriving is never called settled.
   */
  async settle(options: SettleOptions = {}): Promise<SettleReport> {
    const started = Date.now();
    const budget = Math.max(0, options.timeoutMs ?? 5_000);
    const until = started + budget;
    const expect = options.expect ?? "content";
    const waited = (): number => Date.now() - started;
    if (budget < SETTLE_POLL_MS) return { settled: false, waitedMs: waited(), reason: "no_time" };

    let previous: string | null = null;
    let reason = "timeout";
    while (Date.now() < until) {
      const digest = readinessDigest(this.#document);
      const ready = digest.state === "complete" || (expect === "document" && digest.state !== "loading");
      const quiet = digest.loading === 0;
      const substantive = expect === "document" || (this.#document.body?.innerText.length ?? 0) > 0;
      if (ready && quiet && substantive && digest.signature === previous) {
        return { settled: true, waitedMs: waited(), reason: "stable" };
      }
      reason = !ready ? "document_loading" : !quiet ? "busy" : "changing";
      previous = digest.signature;
      const left = until - Date.now();
      if (left < SETTLE_POLL_MS) break;
      await new Promise((resolve) => {
        setTimeout(resolve, SETTLE_POLL_MS);
      });
    }
    return { settled: false, waitedMs: waited(), reason };
  }

  async click(target: SemanticTarget): Promise<ActionResult> {
    const found = this.#find(target);
    if ("refusal" in found) return found;
    found.element.click();
    return { ok: true, observation: await this.observe() };
  }

  async fill(target: SemanticTarget, value: string): Promise<ActionResult> {
    const found = this.#find(target);
    if ("refusal" in found) return found;
    const element = found.element;
    if (!isField(element) || isSelect(element)) {
      return { ok: false, refusal: "target_not_found", detail: "That control takes no text" };
    }
    setValue(element, value);
    return { ok: true, observation: await this.observe() };
  }

  async selectOption(target: SemanticTarget, value: string): Promise<ActionResult> {
    const found = this.#find(target);
    if ("refusal" in found) return found;
    const element = found.element;
    if (!isSelect(element)) {
      return { ok: false, refusal: "target_not_found", detail: "That control has no options" };
    }
    // A person picks an option by the words they can see. A select is set by
    // its option's value, which is usually something else entirely, so the
    // label is resolved here rather than assumed to be the value.
    const options = [...element.options];
    const match =
      options.find((option) => option.label.trim() === value.trim()) ??
      options.find((option) => option.text.trim() === value.trim()) ??
      options.find((option) => option.value === value);
    if (match === undefined) {
      return { ok: false, refusal: "target_not_found", detail: `No option reads “${value}”` };
    }
    setValue(element, match.value);
    return { ok: true, observation: await this.observe() };
  }

  async measureOverflow(): Promise<{ horizontalOverflowPx: number }> {
    const root = this.#document.documentElement;
    return { horizontalOverflowPx: Math.max(0, root.scrollWidth - root.clientWidth) };
  }

  /**
   * Rasterises the shop as it stands, with every typed value masked first.
   * The page is drawn into an SVG foreignObject and then onto a canvas, which
   * works because the frame is same-origin and the shop loads no outside
   * images. If anything about that fails the run keeps the redacted
   * observation instead and the report says why. No stock image is ever
   * substituted for a capture that did not happen.
   */
  /** Where the frame actually is, read straight from the document it holds. */
  async currentOrigin(): Promise<string> {
    const document_ = this.#frame.contentDocument;
    if (document_ === null) throw new Error("The demo frame is not available");
    await Promise.resolve();
    const url = document_.URL;
    try {
      return new URL(url).origin;
    } catch {
      // A frame still on about:blank has no origin of its own; the demo's is
      // the one it was opened with.
      return this.#origin;
    }
  }

  async captureMasked(options: CaptureOptions = {}): Promise<CaptureResult> {
    // The caller's bound is honoured exactly: it is the case's time, not ours
    // to round up to something comfortable. Below what a draw needs, nothing
    // is attempted and the reason says so.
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
    try {
      const document_ = this.#document;
      const body = document_.body;
      if (body === null) return { unavailableReason: "Screenshot unavailable: the page was blank" };
      const width = Math.min(body.scrollWidth || 1440, 1440);
      const height = Math.min(Math.max(body.scrollHeight, 1), 1400);

      const clone = body.cloneNode(true) as HTMLElement;
      for (const field of clone.querySelectorAll("input, textarea")) {
        const typed = field.getAttribute("value") ?? "";
        if (typed !== "") field.setAttribute("value", MASK.repeat(Math.min(typed.length, 12)));
      }
      // The live values live on the property, not the attribute, so they are
      // copied across from the real page in the same masked form.
      const live = [...document_.querySelectorAll("input, textarea")];
      [...clone.querySelectorAll("input, textarea")].forEach((field, index) => {
        const source = live[index];
        const value = source instanceof HTMLInputElement || source instanceof HTMLTextAreaElement
          ? source.value
          : "";
        field.setAttribute("value", value === "" ? "" : MASK.repeat(Math.min(value.length, 12)));
        // A textarea renders its child text, not its attribute, so the words
        // inside the clone are replaced as well.
        if (field.tagName === "TEXTAREA") field.textContent = value === "" ? "" : MASK.repeat(Math.min(value.length, 12));
      });
      // An editable region is typed into like a field and is masked like one.
      for (const region of clone.querySelectorAll(EDITABLE_REGIONS)) {
        const written = (region.textContent ?? "").trim();
        if (written !== "") region.textContent = MASK.repeat(Math.min(written.length, 24));
      }

      const css = [...document_.styleSheets]
        .map((sheet) => {
          try {
            return [...sheet.cssRules].map((rule) => rule.cssText).join("\n");
          } catch {
            return "";
          }
        })
        .join("\n")
        // A web font cannot load inside an SVG image, so it is left out and the
        // capture falls back to a system face rather than rendering nothing.
        .replace(/@font-face\s*\{[^}]*\}/gu, "");

      // An SVG image is parsed as XML, so the page is serialised as XML and the
      // stylesheet is wrapped, rather than pasted in as HTML that would not parse.
      const holder = document_.createElementNS("http://www.w3.org/1999/xhtml", "div");
      while (clone.firstChild !== null) holder.appendChild(clone.firstChild);
      const xml = new XMLSerializer().serializeToString(holder);
      const markup = `<svg xmlns="http://www.w3.org/2000/svg" width="${String(width)}" height="${String(height)}"><foreignObject width="100%" height="100%"><div xmlns="http://www.w3.org/1999/xhtml" style="width:${String(width)}px;background:#ffffff"><style><![CDATA[${css}]]></style>${xml}</div></foreignObject></svg>`;
      const source = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;

      const image = new Image(width, height);
      // The draw is bounded here, so a capture that cannot finish says so
      // instead of being abandoned while the browser carries on with it.
      await new Promise<void>((resolve, reject) => {
        // Whatever is left of the caller's bound, and never more than that.
        const left = Math.max(1, budget - (Date.now() - started));
        const timer = globalThis.setTimeout(() => {
          image.src = "";
          reject(new Error(`the page was not drawn within ${String(Math.round(left))} ms`));
        }, left);
        image.onload = () => {
          globalThis.clearTimeout(timer);
          resolve();
        };
        image.onerror = () => {
          globalThis.clearTimeout(timer);
          reject(new Error("the page could not be drawn"));
        };
        image.src = source;
      });

      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      if (context === null) return { unavailableReason: "Screenshot unavailable: no canvas" };
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, width, height);
      context.drawImage(image, 0, 0, width, height);
      return { ref: canvas.toDataURL("image/jpeg", 0.6) };
    } catch (error) {
      return {
        unavailableReason:
          error instanceof Error
            ? `Screenshot unavailable: ${error.message}`
            : "Screenshot unavailable",
      };
    }
  }

  #find(
    target: SemanticTarget,
  ): { element: HTMLElement } | { ok: false; refusal: "ambiguous_target" | "target_not_found"; detail: string } {
    const candidates = namedElements(this.#document).filter(
      (element) =>
        roleOf(element) === target.role &&
        accessibleName(element).toLowerCase() === target.name.toLowerCase(),
    );
    const picked = target.nth === undefined ? candidates[0] : candidates[target.nth];
    if (candidates.length === 0 || picked === undefined) {
      return { ok: false, refusal: "target_not_found", detail: `No ${target.role} named “${target.name}”` };
    }
    if (candidates.length > 1 && target.nth === undefined) {
      return {
        ok: false,
        refusal: "ambiguous_target",
        detail: `${String(candidates.length)} controls share that name`,
      };
    }
    return { element: picked };
  }
}

/**
 * The shop lives in another document, so its elements are instances of that
 * window's classes. Tag names are the only reliable test across documents.
 */
function isField(element: HTMLElement): boolean {
  return ["INPUT", "SELECT", "TEXTAREA"].includes(element.tagName);
}

function isSelect(element: HTMLElement): element is HTMLSelectElement {
  return element.tagName === "SELECT";
}

function namedElements(document_: Document): HTMLElement[] {
  return [...document_.querySelectorAll<HTMLElement>("button, a, input, select, textarea, [role]")];
}

function roleOf(element: HTMLElement): string {
  const explicit = element.getAttribute("role");
  if (explicit !== null) return explicit;
  switch (element.tagName) {
    case "BUTTON":
      return "button";
    case "A":
      return "link";
    case "SELECT":
      return "combobox";
    case "TEXTAREA":
      return "textbox";
    case "INPUT": {
      const type = (element as HTMLInputElement).type;
      if (type === "number") return "spinbutton";
      if (type === "search") return "searchbox";
      if (type === "checkbox" || type === "radio") return type;
      return "textbox";
    }
    default:
      return "generic";
  }
}

function accessibleName(element: HTMLElement): string {
  const label = element.getAttribute("aria-label");
  if (label !== null) return label.trim();
  const labelledBy = element.getAttribute("aria-labelledby");
  if (labelledBy !== null) {
    const target = element.ownerDocument.getElementById(labelledBy);
    if (target !== null) return (target.textContent ?? "").trim();
  }
  if (element.id !== "") {
    const explicit = element.ownerDocument.querySelector(`label[for="${element.id}"]`);
    if (explicit !== null) return (explicit.textContent ?? "").trim();
  }
  return (element.textContent ?? "").trim();
}

/** Reads every ₹ amount on the page as integer paise. */
function readAmounts(text: string): number[] {
  const amounts: number[] = [];
  for (const match of text.matchAll(/₹\s?([0-9][0-9,]*)(?:\.([0-9]{2}))?/g)) {
    const whole = match[1];
    if (whole === undefined) continue;
    const rupees = Number.parseInt(whole.replace(/,/g, ""), 10);
    amounts.push(rupees * 100 + Number.parseInt(match[2] ?? "0", 10));
  }
  return amounts;
}

/** React listens for the native input event, so the value must be set this way. */
function setValue(element: HTMLElement, value: string): void {
  // The prototype has to come from the shop's own window, not this one.
  const view = element.ownerDocument.defaultView;
  const constructors: Record<string, string> = {
    SELECT: "HTMLSelectElement",
    TEXTAREA: "HTMLTextAreaElement",
    INPUT: "HTMLInputElement",
  };
  const name = constructors[element.tagName] ?? "HTMLInputElement";
  const owner = (view as unknown as Record<string, { prototype: object } | undefined>)[name];
  const prototype = owner?.prototype;
  const setter =
    prototype === undefined ? undefined : Object.getOwnPropertyDescriptor(prototype, "value")?.set;
  setter?.call(element, value);
  const EventClass = view?.Event ?? Event;
  element.dispatchEvent(new EventClass("input", { bubbles: true }));
  element.dispatchEvent(new EventClass("change", { bubbles: true }));
}
