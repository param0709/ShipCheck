/// <reference lib="dom" />
/// <reference lib="dom.iterable" />

/**
 * What the agent sees: the page as a person reads it, in document order, with
 * every control given a short reference. The model may only name a reference
 * that this reading handed out, so it can never invent a selector or an
 * address.
 *
 * `readAgentView` runs inside the page. The adapter sends its source to the
 * browser, so it must stay self-contained: it may use nothing declared outside
 * its own body. Field values a person typed are never read; only whether a
 * field holds anything, and what a list or a tick box currently says.
 */

export type ViewKind = "link" | "button" | "input" | "select" | "checkbox" | "radio" | "tab" | "summary" | "other";

export interface ViewElement {
  readonly ref: string;
  readonly kind: ViewKind;
  readonly name: string;
  readonly inputType: string;
  /** For a link: where it goes, as written. */
  readonly href: string;
  /** Which form on the page holds it, counted down the page; -1 for none. */
  readonly form: number;
  readonly submits: boolean;
  readonly disabled: boolean;
}

export interface ViewForm {
  readonly index: number;
  readonly method: string;
  /** Where it is sent, resolved against the page. */
  readonly action: string;
}

export interface PageView {
  readonly url: string;
  readonly title: string;
  readonly lines: readonly string[];
  readonly elements: readonly ViewElement[];
  readonly forms: readonly ViewForm[];
  readonly width: number;
  readonly overflowPx: number;
  readonly busy: boolean;
  /** True where the reading had to stop before the end of the page. */
  readonly truncated: boolean;
}

export function readAgentView(maxLines: number): PageView {
  const MAX_TEXT = 220;
  const clean = (value: string | null | undefined): string => (value ?? "").replace(/\s+/gu, " ").trim();
  const cap = (value: string, length = MAX_TEXT): string => (value.length > length ? `${value.slice(0, length - 1)}…` : value);
  const shown = (element: Element): boolean => {
    if (element.getAttribute("aria-hidden") === "true") return false;
    const style = getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden") return false;
    if (style.display === "contents") return true;
    const box = element.getBoundingClientRect();
    if (element.getClientRects().length === 0) return false;
    // Text parked far off the page is for no sighted reader.
    if (box.right < -500 || box.bottom < -500) return false;
    return !(box.width <= 1 && box.height <= 1 && style.overflow === "hidden");
  };
  for (const old of document.querySelectorAll("[data-sc-ref]")) old.removeAttribute("data-sc-ref");

  const forms = Array.from(document.forms);
  const lines: string[] = [];
  const elements: ViewElement[] = [];
  let truncated = false;
  let counter = 0;

  const textOf = (element: Element): string => clean((element as HTMLElement).innerText ?? element.textContent);
  const labelOf = (element: Element): string => {
    const aria = element.getAttribute("aria-label");
    if (aria !== null && clean(aria) !== "") return clean(aria);
    const by = element.getAttribute("aria-labelledby");
    if (by !== null) {
      const joined = clean(by.split(/\s+/u).map((id) => document.getElementById(id)?.textContent ?? "").join(" "));
      if (joined !== "") return joined;
    }
    const labels = (element as HTMLInputElement).labels;
    if (labels !== null && labels !== undefined && labels.length > 0) {
      const copy = labels[0]!.cloneNode(true) as HTMLElement;
      copy.querySelectorAll("input, select, textarea").forEach((inner) => inner.remove());
      const said = clean(copy.textContent);
      if (said !== "") return said;
    }
    if (element.tagName === "INPUT") {
      const input = element as HTMLInputElement;
      if (input.type === "submit" || input.type === "button" || input.type === "reset") return clean(input.value);
      if (input.type === "image") return clean(input.alt);
    }
    if (element.tagName !== "SELECT" && element.tagName !== "INPUT" && element.tagName !== "TEXTAREA") {
      const inner = textOf(element);
      if (inner !== "") return inner;
      const image = element.querySelector("img[alt]");
      if (image !== null) return clean(image.getAttribute("alt"));
    }
    return clean(element.getAttribute("placeholder") ?? element.getAttribute("title") ?? element.getAttribute("name"));
  };

  const INTERACTIVE = "a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=tab], [role=link], [role=checkbox], [role=radio], [role=menuitem], [role=option], [role=switch], [onclick]";
  const kindOf = (element: Element): ViewKind => {
    const role = element.getAttribute("role");
    if (element.tagName === "INPUT") {
      const type = (element as HTMLInputElement).type;
      if (type === "checkbox") return "checkbox";
      if (type === "radio") return "radio";
      if (type === "submit" || type === "button" || type === "reset" || type === "image") return "button";
      return "input";
    }
    if (element.tagName === "TEXTAREA") return "input";
    if (element.tagName === "SELECT") return "select";
    if (element.tagName === "SUMMARY") return "summary";
    if (role === "tab") return "tab";
    if (role === "checkbox" || role === "switch") return "checkbox";
    if (role === "radio") return "radio";
    if (element.tagName === "BUTTON" || role === "button") return "button";
    if (element.tagName === "A" || role === "link") return "link";
    return "other";
  };

  const push = (depth: number, text: string): void => {
    if (text === "") return;
    if (lines.length >= maxLines) { truncated = true; return; }
    lines.push(`${"  ".repeat(Math.min(depth, 4))}${text}`);
  };

  const register = (element: Element, depth: number): void => {
    if (counter >= 400) { truncated = true; return; }
    counter += 1;
    const ref = `e${String(counter)}`;
    element.setAttribute("data-sc-ref", ref);
    const kind = kindOf(element);
    const name = cap(labelOf(element), 100);
    const owner = (element as HTMLButtonElement).form ?? element.closest("form");
    const form = owner === null || owner === undefined ? -1 : forms.indexOf(owner);
    const type = (element.tagName === "INPUT" || element.tagName === "BUTTON") ? (element as HTMLInputElement).type : "";
    const submits = form >= 0 && ((element.tagName === "BUTTON" && type === "submit") || (element.tagName === "INPUT" && (type === "submit" || type === "image")));
    const disabled = (element as HTMLButtonElement).disabled === true || element.getAttribute("aria-disabled") === "true";
    const href = element.tagName === "A" ? (element.getAttribute("href") ?? "") : "";
    elements.push({ ref, kind, name, inputType: type, href: href.slice(0, 200), form, submits, disabled });
    const states: string[] = [];
    if (disabled) states.push("disabled");
    const expanded = element.getAttribute("aria-expanded");
    if (expanded !== null) states.push(expanded === "true" ? "expanded" : "collapsed");
    const selected = element.getAttribute("aria-selected");
    if (selected === "true") states.push("selected");
    if (element.getAttribute("aria-current") !== null) states.push("current");
    if (element.tagName === "SUMMARY") states.push((element.parentElement as HTMLDetailsElement | null)?.open === true ? "open" : "closed");
    if (kind === "checkbox" || kind === "radio") {
      const checked = (element as HTMLInputElement).checked === true || element.getAttribute("aria-checked") === "true";
      states.push(checked ? "checked" : "not checked");
    }
    let extra = "";
    if (element.tagName === "SELECT") {
      const select = element as HTMLSelectElement;
      const options = Array.from(select.options).slice(0, 20).map((option) => clean(option.textContent));
      extra = ` chosen="${clean(select.selectedOptions[0]?.textContent)}" options=[${options.join(" | ")}]`;
    } else if (kind === "input") {
      const input = element as HTMLInputElement;
      extra = ` type=${input.type || "text"}${input.value === "" ? " empty" : " filled"}`;
      if (input.required) extra += " required";
      const placeholder = input.getAttribute("placeholder");
      if (placeholder !== null && clean(placeholder) !== name) extra += ` placeholder="${cap(clean(placeholder), 60)}"`;
    }
    push(depth, `[${ref}] ${kind} "${name}"${states.length > 0 ? ` (${states.join(", ")})` : ""}${extra}`);
  };

  const inline = (element: Element): boolean => {
    const display = getComputedStyle(element).display;
    return display === "inline" || display === "contents" || element.tagName === "SPAN" || element.tagName === "B" || element.tagName === "STRONG" || element.tagName === "EM";
  };
  const hasInteractive = (element: Element): boolean => element.matches(INTERACTIVE) || element.querySelector(INTERACTIVE) !== null;

  /** How many columns a set of repeated siblings stands in. */
  const columnsOf = (items: readonly Element[]): number => {
    const lefts = new Set<number>();
    for (const item of items) lefts.add(Math.round(item.getBoundingClientRect().left / 8));
    return lefts.size;
  };

  const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG", "svg", "OPTION"]);

  const walk = (element: Element, depth: number): void => {
    if (truncated) return;
    if (SKIP.has(element.tagName) || !shown(element)) return;
    const role = element.getAttribute("role");
    if (element.matches(INTERACTIVE)) {
      register(element, depth);
      // A whole card that is one link still has words worth reading.
      if (element.children.length > 2 && (element.tagName === "A" || role === "link")) {
        for (const child of element.children) if (!hasInteractive(child)) push(depth + 1, cap(textOf(child)));
      }
      return;
    }
    if (element.tagName === "IMG") {
      const alt = clean(element.getAttribute("alt"));
      if (alt !== "") push(depth, `(image: ${cap(alt, 80)})`);
      return;
    }
    if (/^H[1-6]$/u.test(element.tagName) || role === "heading") {
      if (hasInteractive(element)) { push(depth, `# ${cap(textOf(element))}`); for (const child of element.querySelectorAll(INTERACTIVE)) register(child, depth + 1); }
      else push(depth, `# ${cap(textOf(element))}`);
      return;
    }
    const landmark = element.tagName === "NAV" ? "navigation" : element.tagName === "HEADER" ? "header" : element.tagName === "FOOTER" ? "footer" : element.tagName === "ASIDE" ? "sidebar" : element.tagName === "DIALOG" || role === "dialog" ? "dialog" : element.tagName === "FORM" ? "form" : "";
    if (landmark !== "") push(depth, `== ${landmark} ==`);
    if (role === "alert" || role === "status" || element.hasAttribute("aria-live")) {
      const said = textOf(element);
      if (said !== "") push(depth, `MESSAGE: ${cap(said)}`);
      if (!hasInteractive(element)) return;
    }
    if (element.tagName === "TR") {
      if (!hasInteractive(element)) {
        push(depth, `row: ${cap(Array.from(element.children).map((cell) => textOf(cell)).join(" | "), 300)}`);
        return;
      }
      push(depth, "row:");
      for (const cell of element.children) walk(cell, depth + 1);
      return;
    }
    const children = Array.from(element.children).filter((child) => !SKIP.has(child.tagName));
    // A block of words with only inline markup reads as one line.
    if (!hasInteractive(element) && children.every((child) => inline(child))) {
      const said = textOf(element);
      if (said !== "") push(depth, element.tagName === "LI" ? `- ${cap(said, 300)}` : cap(said, 300));
      return;
    }
    // Repeated siblings are items of a list: say how many and how they stand.
    const groups = new Map<string, Element[]>();
    for (const child of children) {
      if (!shown(child)) continue;
      const key = `${child.tagName}.${child.getAttribute("class") ?? ""}`;
      groups.set(key, [...(groups.get(key) ?? []), child]);
    }
    const repeated = [...groups.values()].filter((group) => group.length >= 3 && group.some((item) => item.children.length > 0 || item.tagName === "LI"));
    const members = new Set(repeated.flat());
    for (const group of repeated) {
      if (group[0]!.tagName === "TR" || group[0]!.tagName === "OPTION") continue;
      push(depth, `(list of ${String(group.length)} items, laid out in ${String(columnsOf(group))} column${columnsOf(group) === 1 ? "" : "s"})`);
    }
    let loose = "";
    const flush = (): void => { const said = clean(loose); loose = ""; if (said !== "") push(depth, element.tagName === "LI" ? `- ${cap(said, 300)}` : cap(said, 300)); };
    for (const node of element.childNodes) {
      if (node.nodeType === 3) { loose += ` ${node.nodeValue ?? ""}`; continue; }
      if (node.nodeType !== 1) continue;
      const child = node as Element;
      if (SKIP.has(child.tagName) || !shown(child)) continue;
      if (inline(child) && !hasInteractive(child)) { loose += ` ${textOf(child)}`; continue; }
      flush();
      const item = members.has(child);
      if (item && child.tagName !== "TR") push(depth, "item:");
      walk(child, item ? depth + 1 : depth);
    }
    flush();
  };

  if (document.body !== null) walk(document.body, 0);
  const root = document.documentElement;
  const busy = document.querySelector("[aria-busy='true'], [role='progressbar'], [class*='spinner' i], [class*='loading' i]");
  return {
    url: location.href,
    title: document.title,
    lines,
    elements,
    forms: forms.map((form, index) => ({ index, method: (form.getAttribute("method") ?? "get").toLowerCase(), action: form.action })),
    width: window.innerWidth,
    overflowPx: Math.max(0, root.scrollWidth - window.innerWidth),
    busy: busy !== null && shown(busy),
    truncated,
  };
}
