import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser, Page } from "playwright";
import { chromium } from "playwright";
import {
  VIEWPORT_SIZES,
  checkOrigin,
  checkTargetIsSafe,
  type ActionPolicy,
  type ActionResult,
  type BrowserAdapter,
  type CaptureOptions,
  type CaptureResult,
  type Observation,
  type SemanticTarget,
  type Viewport,
} from "@shipcheck/core";

const CREDENTIAL_FIELD = /password|otp|one-time/i;

/**
 * Anything that can hold what a person typed or chose. Checkboxes and radios
 * are left visible: they carry a state the report needs and no free text.
 */
/** Below this a capture cannot finish, so it is not begun. */
const MIN_CAPTURE_MS = 50;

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
  #browser: Browser | null = null;
  #page: Page | null = null;
  #profileDir: string | null = null;
  #viewport: Viewport = "desktop";

  constructor(policy: ActionPolicy, options: { readonly headless?: boolean } = {}) {
    this.#policy = policy;
    this.#headless = options.headless ?? true;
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

    if (this.#page === null) {
      this.#profileDir = await mkdtemp(join(tmpdir(), "shipcheck-profile-"));
      const extraArgs = (process.env["SHIPCHECK_BROWSER_ARGS"] ?? "").split(" ").filter((arg) => arg !== "");
      this.#browser = await chromium.launch({
        channel: process.env["SHIPCHECK_BROWSER_CHANNEL"] ?? "chrome",
        headless: this.#headless,
        ...(extraArgs.length === 0 ? {} : { args: extraArgs }),
      });
      const context = await this.#browser.newContext({
        // A clean context every run: no cookie, no storage, no history.
        viewport: VIEWPORT_SIZES[viewport],
      });
      this.#page = await context.newPage();
    }
    this.#viewport = viewport;
    await this.#page.setViewportSize(VIEWPORT_SIZES[viewport]);

    // A redirect out of scope is caught after the fact as well as before it.
    await this.#page.goto(origin, { waitUntil: "domcontentloaded" });
    const landed = checkOrigin(this.#policy, this.#page.url());
    if (landed !== null) {
      await this.#page.goto("about:blank");
      throw new Error(landed.detail);
    }
  }

  async reset(): Promise<void> {
    await this.open(this.#policy.approvedOrigin, this.#viewport);
  }

  async close(): Promise<void> {
    await this.#page?.context().close();
    await this.#browser?.close();
    this.#page = null;
    this.#browser = null;
    // Only the directories this run made are removed, by their exact paths.
    if (this.#profileDir !== null) {
      await rm(this.#profileDir, { recursive: true, force: true });
      this.#profileDir = null;
    }
  }

  async observe(): Promise<Observation> {
    const page = this.page;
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
      return {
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

    return {
      origin: page.url(),
      viewport: this.#viewport,
      roles: snapshot.roles,
      controls: snapshot.controls,
      visibleText: snapshot.text,
      amountsPaise: readAmounts(snapshot.text),
      pageState: snapshot.title,
      observedAt: new Date().toISOString(),
    };
  }

  async click(target: SemanticTarget): Promise<ActionResult> {
    const unsafe = checkTargetIsSafe(target);
    if (unsafe !== null) {
      return { ok: false, refusal: refusalCode(unsafe.reason), detail: unsafe.detail };
    }
    const locator = this.#locate(target);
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
    await locator.nth(target.nth ?? 0).click();
    await this.page.waitForLoadState("domcontentloaded");

    const landed = checkOrigin(this.#policy, this.page.url());
    if (landed !== null) {
      await this.page.goBack();
      return { ok: false, refusal: "out_of_scope_origin", detail: landed.detail };
    }
    return { ok: true, observation: await this.observe() };
  }

  async fill(target: SemanticTarget, value: string): Promise<ActionResult> {
    const unsafe = checkTargetIsSafe(target);
    if (unsafe !== null) {
      return { ok: false, refusal: refusalCode(unsafe.reason), detail: unsafe.detail };
    }
    const locator = this.#locate(target);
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
    await locator.nth(target.nth ?? 0).fill(value);
    return { ok: true, observation: await this.observe() };
  }

  async selectOption(target: SemanticTarget, value: string): Promise<ActionResult> {
    const locator = this.#locate(target);
    if ((await locator.count()) === 0) {
      return { ok: false, refusal: "target_not_found", detail: `No list named “${target.name}”` };
    }
    // The agent names the option by its visible words; Playwright is told to
    // match the label, and falls back to the value for a list that has none.
    const select = locator.nth(target.nth ?? 0);
    try {
      await select.selectOption({ label: value });
    } catch {
      try {
        await select.selectOption(value);
      } catch {
        return { ok: false, refusal: "target_not_found", detail: `No option reads “${value}”` };
      }
    }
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

  #locate(target: SemanticTarget) {
    return this.page.getByRole(target.role as "button", { name: target.name, exact: false });
  }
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
