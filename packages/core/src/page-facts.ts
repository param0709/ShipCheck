/// <reference lib="dom" />
/// <reference lib="dom.iterable" />

/**
 * What a page states, read as bound facts rather than as one long string.
 *
 * A requirement asserts a value of an attribute of an entity. Loose text cannot
 * answer that: a figure beside a label may belong to the next field, and a
 * price on the page may belong to another plan. So the reading keeps, for every
 * value, the label it was printed under and the item or heading it sits in, and
 * it keeps an empty value as an empty value.
 *
 * `readPageFacts` runs inside the page. The Playwright adapter sends its source
 * to the browser and the demo adapter calls it on its frame, so it must stay
 * self-contained: it may use nothing declared outside its own body.
 */

/** A value under its own label, and the thing it belongs to. */
export interface PageField {
  readonly entity: string;
  readonly label: string;
  /** Exactly what was printed. Empty where the page left it blank. */
  readonly value: string;
}

/** One block of the page's own words, and the heading or item it sits under. */
export interface PageStatement {
  readonly entity: string;
  readonly text: string;
}

export interface PageItemControl {
  readonly role: string;
  readonly name: string;
  /** Which copy of a repeated control this is, counted down the page. */
  readonly nth: number;
}

/** One entry of a repeated list: a card, a row, a list item. */
export interface PageItem {
  readonly group: number;
  /** The heading the list sits under. */
  readonly under: string;
  readonly title: string;
  readonly text: string;
  readonly controls: PageItemControl[];
  readonly fields: PageField[];
}

/** A control as a form sees it: what it is, what it holds and what it needs. */
export interface PageInput {
  readonly role: string;
  readonly name: string;
  /** The words that name the set it belongs to, for a radio or a checkbox. */
  readonly group: string;
  /** Which form on the page holds it, counted down the page; -1 for none. */
  readonly form: number;
  readonly type: string;
  readonly nth: number;
  readonly value: string;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly required: boolean;
  /** What the browser itself says is wrong, where the form lets it speak. */
  readonly complaint: string;
  readonly options: string[];
}

/** A button, with what pressing it would send and which field it comes after. */
export interface PageButton {
  readonly name: string;
  readonly nth: number;
  /** Which form on the page owns it, counted down the page; -1 for none. */
  readonly form: number;
  /** Whether the browser itself would submit that form when it is pressed. */
  readonly submits: boolean;
  /** Where that form is sent: a path on this site, a full address elsewhere, "" where none is given. */
  readonly action: string;
  /** The nearest field before it on the page. */
  readonly after: string;
  readonly afterRole: string;
  readonly afterNth: number;
  readonly disabled: boolean;
}

export interface PageFacts {
  readonly fields: PageField[];
  readonly statements: PageStatement[];
  readonly items: PageItem[];
  readonly inputs: PageInput[];
  /** Absent from a reading made before buttons were read. */
  readonly buttons?: PageButton[] | undefined;
  /** Names of the links and buttons in the site's own menus. */
  readonly menu: string[];
  /** The page's leading headings, which say what page this is. */
  readonly titles: string[];
}

export function readPageFacts(given?: Document): PageFacts {
  const page = given ?? document;
  const view = page.defaultView ?? window;
  const clean = (value: string | null | undefined): string => (value ?? "").replace(/\s+/gu, " ").trim();
  const cap = (value: string, length: number): string => value.slice(0, length);
  const shown = (element: Element): boolean => {
    if (element.getClientRects().length === 0) return false;
    return view.getComputedStyle(element).visibility !== "hidden";
  };
  // Never typed content: an editable region may hold something private.
  const SKIP = "script, style, noscript, template, svg, select, textarea, [contenteditable]";
  /** An element's visible words, leaving out what controls hold. */
  const words = (element: Element): string => {
    const parts: string[] = [];
    const walk = (node: Node): void => {
      if (node.nodeType === 3) {
        parts.push(node.nodeValue ?? "");
        return;
      }
      if (node.nodeType !== 1) return;
      const child = node as Element;
      if (child.matches(SKIP) || !(shown(child) || child.tagName === "BR")) return;
      const block = /^(?:block|flex|grid|table|list-item|table-row|table-cell)$/u.test(
        view.getComputedStyle(child).display,
      );
      if (block || child.tagName === "BR") parts.push(" ");
      child.childNodes.forEach(walk);
      if (block) parts.push(" ");
    };
    element.childNodes.forEach(walk);
    return clean(parts.join(""));
  };

  const CONTROLS =
    "a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=tab], [role=switch], [role=checkbox], [role=radio]";
  const HEADINGS = "h1, h2, h3, h4, h5, h6, [role=heading]";
  const roleOf = (element: Element): string => {
    const explicit = element.getAttribute("role");
    if (explicit !== null) return explicit;
    if (element.tagName === "A") return "link";
    if (element.tagName === "BUTTON" || element.tagName === "SUMMARY") return "button";
    if (element.tagName === "SELECT") return (element as HTMLSelectElement).multiple ? "listbox" : "combobox";
    if (element.tagName === "TEXTAREA") return "textbox";
    const type = (element as HTMLInputElement).type;
    if (type === "submit" || type === "button" || type === "reset" || type === "image") return "button";
    if (type === "number") return "spinbutton";
    if (type === "search") return "searchbox";
    if (type === "checkbox" || type === "radio" || type === "range") return type === "range" ? "slider" : type;
    return "textbox";
  };
  const nameOf = (element: Element): string => {
    const own = clean(element.getAttribute("aria-label"));
    if (own !== "") return own;
    const by = clean(element.getAttribute("aria-labelledby"));
    if (by !== "") {
      const named = clean(by.split(" ").map((id) => page.getElementById(id)?.textContent ?? "").join(" "));
      if (named !== "") return named;
    }
    const labels = (element as HTMLInputElement).labels;
    if (labels !== null && labels !== undefined && labels.length > 0) {
      const named = clean([...labels].map((label) => words(label)).join(" "));
      if (named !== "") return named;
    }
    if (/^(?:INPUT|SELECT|TEXTAREA)$/u.test(element.tagName)) {
      const input = element as HTMLInputElement;
      if (roleOf(element) === "button") return clean(input.value);
      return clean(element.getAttribute("title")) || clean(element.getAttribute("placeholder"));
    }
    return words(element) || clean(element.getAttribute("title"));
  };

  const controls = [...page.querySelectorAll(CONTROLS)].filter(shown).slice(0, 400);
  const described = controls.map((element) => ({ element, role: roleOf(element), name: nameOf(element) }));
  /** Which copy a control is, counted the way a lookup by role and name counts. */
  const nthOf = (index: number): number => {
    const target = described[index];
    if (target === undefined) return 0;
    let count = 0;
    for (let at = 0; at < index; at += 1) {
      const other = described[at];
      if (other !== undefined && other.role === target.role && other.name === target.name) count += 1;
    }
    return count;
  };

  const furniture = (element: Element): boolean =>
    element.closest("nav, [role=navigation], footer, [role=contentinfo]") !== null;

  /* Repeated lists ------------------------------------------------------- */

  const lists: Element[][] = [];
  const taken = new Set<Element>();
  for (const parent of page.querySelectorAll("ul, ol, tbody, table, main, section, div, article, dl")) {
    if (!shown(parent) || furniture(parent)) continue;
    const byShape = new Map<string, Element[]>();
    for (const child of parent.children) {
      if (!/^(?:LI|TR|ARTICLE|DIV|SECTION|DETAILS|A)$/u.test(child.tagName) || !shown(child)) continue;
      if (child.tagName === "TR" && child.querySelector("td") === null) continue;
      if (child.querySelector("form, input:not([type=checkbox]):not([type=radio]), select, textarea, h1") !== null) continue;
      const text = words(child);
      if (text === "" || text.length > 600) continue;
      const shape = `${child.tagName}|${String(child.className).split(" ")[0] ?? ""}`;
      byShape.set(shape, [...(byShape.get(shape) ?? []), child]);
    }
    for (const [shape, members] of byShape) {
      // Two panels that each hold a list are not entries of a list themselves.
      if (/^(?:DIV|SECTION)/u.test(shape) && (members.length < 3 || members.some((member) => member.querySelector(HEADINGS) === null)) &&
        members.some((member) => member.querySelectorAll("li, td, article").length > 1)) continue;
      // One entry is still a list where the markup says it is one.
      const said = /^(?:LI|TR|ARTICLE)/u.test(shape);
      if (members.length < (said ? 1 : 2)) continue;
      // A two-cell row headed by its own label is a field, not an entry.
      if (members.every((row) => row.tagName === "TR" && row.querySelector("th") !== null && row.querySelectorAll("td").length === 1)) continue;
      if (members.some((member) => taken.has(member) || [...taken].some((outer) => outer.contains(member)))) continue;
      members.forEach((member) => taken.add(member));
      lists.push(members);
    }
  }

  const titleOf = (item: Element): string => {
    const heading = item.querySelector(HEADINGS);
    if (heading !== null && words(heading) !== "") return words(heading);
    const summary = item.querySelector("summary");
    if (summary !== null) return words(summary);
    if (item.tagName === "TR") {
      const cell = [...item.querySelectorAll("th, td")].map(words).find((text) => text !== "");
      if (cell !== undefined) return cell;
    }
    const strong = item.querySelector("strong, b");
    if (strong !== null && words(strong) !== "" && !/[:：]$/u.test(words(strong))) return words(strong);
    const link = item.querySelector("a[href]");
    if (link !== null && words(link) !== "") return words(link);
    const label = item.querySelector("label");
    if (label !== null && words(label) !== "") return words(label);
    for (const child of item.children) if (words(child) !== "") return words(child);
    return words(item);
  };
  const titles = new Map<Element, string>();
  for (const members of lists) for (const member of members) titles.set(member, cap(titleOf(member), 160));

  /** The item an element sits in, or the nearest heading above it. */
  const headings = [...page.querySelectorAll(HEADINGS)].filter(shown);
  const headingAbove = (element: Element): string => {
    let found = "";
    for (const heading of headings) {
      if (heading === element || heading.contains(element)) continue;
      if ((heading.compareDocumentPosition(element) & 4) === 0) break;
      // A heading inside a card names that card alone.
      const card = heading.closest("li, article, tr, details");
      if (card !== null && !card.contains(element)) continue;
      if ([...taken].some((member) => member.contains(heading) && !member.contains(element))) continue;
      found = words(heading);
    }
    return found;
  };
  const entityOf = (element: Element): string => {
    for (let at: Element | null = element; at !== null; at = at.parentElement) {
      const title = titles.get(at);
      if (title !== undefined) return title;
    }
    return cap(headingAbove(element), 160);
  };

  /* Labelled values ------------------------------------------------------- */

  const fields: { entity: string; label: string; value: string; at: Element }[] = [];
  const bound = new Set<Element>();
  const add = (at: Element, label: string, value: string): void => {
    const name = clean(label).replace(/\s*[:：]\s*$/u, "");
    if (name === "" || name.length > 80 || fields.length >= 400) return;
    fields.push({ entity: entityOf(at), label: name, value: cap(clean(value), 400), at });
    bound.add(at);
  };
  for (const term of page.querySelectorAll("dt")) {
    if (!shown(term)) continue;
    const values: string[] = [];
    // An empty cell has no box of its own, so it is read by its place.
    for (let next = term.nextElementSibling; next !== null && next.tagName === "DD"; next = next.nextElementSibling) {
      values.push(words(next));
      bound.add(next);
    }
    add(term, words(term), values.join(" "));
  }
  for (const row of page.querySelectorAll("tr")) {
    if (!shown(row)) continue;
    const cells = [...row.children].filter((cell) => /^T[HD]$/u.test(cell.tagName));
    const data = cells.filter((cell) => cell.tagName === "TD");
    const first = cells[0];
    if (first === undefined || data.length === 0) continue;
    if (first.tagName === "TH" && data.length === 1 && data[0] !== undefined) {
      add(row, words(first), words(data[0]));
      bound.add(data[0]);
      continue;
    }
    const table = row.closest("table");
    const headerRow = table === null ? undefined : [...table.querySelectorAll("tr")].find((other) => other.querySelector("td") === null);
    const names = headerRow === undefined ? [] : [...headerRow.children].map(words);
    cells.forEach((cell, index) => {
      const name = names[index] ?? "";
      if (name !== "") add(cell, name, words(cell));
    });
  }

  /* The page's own words, block by block ----------------------------------- */

  const INLINE =
    /^(?:A|ABBR|B|BDI|BR|BUTTON|CITE|CODE|DATA|DEL|EM|I|IMG|INPUT|INS|KBD|LABEL|MARK|OUTPUT|Q|S|SMALL|SPAN|STRONG|SUB|SUP|SVG|TIME|U|VAR|SELECT|TEXTAREA)$/iu;
  const statements: { entity: string; text: string }[] = [];
  const leaves = [...page.body.querySelectorAll("*")].filter((element) => {
    if (INLINE.test(element.tagName) || element.matches(SKIP) || element.closest(SKIP) !== null) return false;
    if (element.matches("dl, ul, ol, table, tbody, thead, tr, form, nav, option, legend, fieldset")) return false;
    return [...element.children].every((child) => INLINE.test(child.tagName) && [...child.querySelectorAll("*")].every((deep) => INLINE.test(deep.tagName) || deep.closest("svg") !== null));
  });
  for (const block of leaves) {
    if (!shown(block) || furniture(block) || statements.length >= 500) continue;
    const text = words(block);
    if (text === "") continue;
    const heading = block.matches(HEADINGS);
    if (!heading) statements.push({ entity: entityOf(block), text: cap(text, 600) });
    if (heading || bound.has(block) || block.closest("dt, dd, th") !== null) continue;
    // "Label: value", with the value allowed to be empty.
    const written = /^([^\d:：.!?]{2,60})[:：](?:\s+(.*))?$/u.exec(text);
    if (written !== null) {
      add(block, written[1] ?? "", written[2] ?? "");
      continue;
    }
    // A label in its own element beside its value.
    const parts = [...block.children].filter((child) => child.tagName !== "BR");
    const lead = parts[0];
    if (lead === undefined || lead.matches(CONTROLS) || !/^(?:SPAN|STRONG|B|LABEL|SMALL|EM)$/u.test(lead.tagName)) continue;
    const name = words(lead);
    if (name === "" || /\d/u.test(name) || !text.startsWith(name)) continue;
    const rest = clean(text.slice(name.length));
    if (/^(?:STRONG|B|LABEL)$/u.test(lead.tagName) ? rest !== "" : parts.length === 2) add(block, name, rest);
  }
  // Two plain blocks side by side in a box of their own: a label and its value.
  for (const box of page.querySelectorAll("div, li")) {
    if (box.children.length !== 2 || !shown(box) || furniture(box)) continue;
    const [first, second] = [box.children[0], box.children[1]];
    if (first === undefined || second === undefined) continue;
    if (![first, second].every((part) => /^(?:DIV|P|SPAN)$/u.test(part.tagName) && part.children.length === 0)) continue;
    const name = words(first);
    if (name === "" || name.length > 40 || /[\d.!?]/u.test(name) || bound.has(first) || bound.has(second)) continue;
    if (bound.has(box)) continue;
    add(box, name, words(second));
  }
  // What stands under a heading, up to the next one.
  for (const [index, heading] of headings.entries()) {
    if (furniture(heading) || index === 0 && heading.tagName === "H1") continue;
    const next = headings[index + 1];
    const under = leaves.filter(
      (block) =>
        block !== heading && !block.matches(HEADINGS) && shown(block) && !furniture(block) &&
        (heading.compareDocumentPosition(block) & 4) !== 0 &&
        (next === undefined || (next.compareDocumentPosition(block) & 2) !== 0),
    );
    add(heading, words(heading), under.map(words).join(" "));
  }

  /* Lists, with the controls each entry offers -------------------------------- */

  const items = lists.flatMap((members, group) =>
    members.slice(0, 80).map((member) => ({
      group,
      under: cap(headingAbove(member), 160),
      title: titles.get(member) ?? "",
      text: cap(words(member), 600),
      controls: described
        .map((entry, index) => ({ entry, index }))
        .filter(({ entry }) => (member.contains(entry.element) || member === entry.element) && entry.name !== "")
        .slice(0, 8)
        .map(({ entry, index }) => ({ role: entry.role, name: cap(entry.name, 160), nth: nthOf(index) })),
      fields: fields
        .filter((field) => member.contains(field.at))
        .slice(0, 24)
        .map(({ entity, label, value }) => ({ entity, label, value })),
    })),
  );

  /** The form that owns a control, wherever on the page the control stands. */
  const formOfControl = (element: Element): number => {
    const owner = (element as HTMLInputElement).form ?? element.closest("form");
    return owner === null ? -1 : [...page.forms].indexOf(owner);
  };

  const inputs = described.flatMap(({ element, role, name }, index) => {
    if (!/^(?:INPUT|SELECT|TEXTAREA)$/u.test(element.tagName) || role === "button") {
      // A row of buttons that says which of them is on is a set of choices.
      const pressed = role === "button" && element.getAttribute("aria-pressed") !== null && element.closest("[role=group], [role=tablist], [role=radiogroup]") !== null;
      if (!/^(?:tab|switch|checkbox|radio)$/u.test(role) && !pressed) return [];
    }
    const input = element as HTMLInputElement;
    const legend = element.closest("fieldset")?.querySelector("legend") ?? null;
    const set = element.closest("[role=radiogroup], [role=group], [role=tablist]");
    const speaks = input.form !== null && input.form !== undefined && !input.form.noValidate;
    return [{
      role,
      name: cap(name, 160),
      form: formOfControl(element),
      group: cap(legend !== null ? words(legend) : set !== null ? nameOf(set) : "", 160),
      type: (element.getAttribute("type") ?? element.tagName).toLowerCase(),
      nth: nthOf(index),
      // What was typed is never copied out; only a choice from a list is.
      value: element.tagName === "SELECT" ? clean((element as unknown as HTMLSelectElement).selectedOptions[0]?.textContent) : input.value ? "filled" : "",
      checked: input.checked === true || element.getAttribute("aria-checked") === "true" || element.getAttribute("aria-selected") === "true" || element.getAttribute("aria-pressed") === "true",
      disabled: input.disabled === true || element.getAttribute("aria-disabled") === "true",
      required: input.required === true || element.getAttribute("aria-required") === "true",
      complaint: speaks ? cap(clean(input.validationMessage), 200) : "",
      options: element.tagName === "SELECT" ? [...(element as unknown as HTMLSelectElement).options].slice(0, 80).map((option) => cap(clean(option.textContent), 120)) : [],
    }];
  });

  const buttons = described.flatMap(({ element, role, name }, index) => {
    if (role !== "button" || name === "") return [];
    let before = index - 1;
    while (before >= 0 && !/^(?:textbox|searchbox|combobox|listbox|spinbutton)$/u.test(described[before]?.role ?? "")) before -= 1;
    const field = described[before];
    const form = formOfControl(element);
    const submits = form !== -1 && /^(?:BUTTON|INPUT)$/u.test(element.tagName) && /^(?:submit|image)$/u.test((element as HTMLButtonElement).type);
    const written = submits ? (element.getAttribute("formaction") ?? page.forms[form]?.getAttribute("action") ?? "") : "";
    let action = "";
    if (written !== "") {
      try {
        const to = new URL(written, page.baseURI);
        action = to.origin === new URL(page.baseURI).origin ? to.pathname + to.search : to.origin;
      } catch {
        action = "";
      }
    }
    return [{
      name: cap(name, 160), nth: nthOf(index), form, submits, action: cap(action, 200),
      after: cap(field?.name ?? "", 160), afterRole: field?.role ?? "", afterNth: field === undefined ? 0 : nthOf(before),
      disabled: (element as HTMLButtonElement).disabled === true || element.getAttribute("aria-disabled") === "true",
    }];
  });

  return {
    fields: fields.slice(0, 300).map(({ entity, label, value }) => ({ entity, label, value })),
    statements: statements.slice(0, 300),
    items: items.slice(0, 200),
    inputs: inputs.slice(0, 100),
    buttons: buttons.slice(0, 150),
    menu: described.filter(({ element, name }) => name !== "" && element.closest("nav, [role=navigation], header") !== null).slice(0, 80).map(({ name }) => cap(name, 160)),
    titles: headings.filter((heading) => heading.tagName === "H1" || heading === headings[0]).slice(0, 4).map((heading) => cap(words(heading), 160)),
  };
}
