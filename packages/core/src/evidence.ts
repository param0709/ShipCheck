import { baseUnit, formOf, periodNamed, quantitiesIn, singular, stateOf, type Claim, type Quantity, type ValueForm } from "./assertion.js";
import { formatMoney } from "./money.js";
import type { PageFacts, PageField, PageItem } from "./page-facts.js";

/**
 * Whether what a page states meets, contradicts or leaves open what a
 * requirement claims.
 *
 * Three answers, not two. `met` needs a value bound to the right entity and the
 * right attribute that compares as the document says. `broken` needs that same
 * binding with a value that does not, or a field shown to be empty. Everything
 * else is `open`: the page may state it in a way that could not be tied to the
 * claim, and that is missing evidence, not missing functionality.
 */
export interface Finding {
  readonly state: "met" | "broken" | "open";
  /** What was seen, for the report. */
  readonly saw: string;
  /** Set where the finding is that nothing was there, rather than that it was wrong. */
  readonly missing?: true;
  /**
   * Set on an open finding where the page named nothing of the attribute at
   * all. Alone that proves nothing; beside entries of the same kind that do
   * show it, it is the entry that is missing it.
   */
  readonly unnamed?: true;
  /**
   * Set where the finding is a bare PRESENCE claim ("X is shown / visible") as
   * opposed to a value or state. A presence claim whose words were not found,
   * even on the right page, is missing evidence (the words may be split across
   * a table, behind a control, or rendered unparsed), not contrary evidence, so
   * it is never reported as a defect.
   */
  readonly presence?: true;
}

const met = (saw: string): Finding => ({ state: "met", saw });
const broken = (saw: string): Finding => ({ state: "broken", saw });
const missing = (saw: string): Finding => ({ state: "broken", saw, missing: true });
const open = (saw: string): Finding => ({ state: "open", saw });

/* Words ------------------------------------------------------------------- */

const STOP = new Set(["the", "a", "an", "of", "for", "and", "or", "to", "in", "on", "at", "is", "are", "be", "been", "was", "were", "it", "its", "their", "this", "that", "these", "those", "your", "our", "you", "we", "by", "with", "from", "as", "can", "will", "may", "must", "should", "has", "have", "do", "does", "any", "page", "all", "every", "each", "some", "up", "per", "who", "which"]);
/** Words that say the same thing on different sites, folded onto one. */
const SAME: readonly (readonly string[])[] = [
  ["phone", "telephone", "tel", "mobile"], ["email", "e-mail", "mail"], ["price", "cost", "fee", "charge", "rate", "tariff"],
  ["salary", "pay", "wage", "remuneration", "compensation"], ["open", "opening", "opened"], ["hour", "time"], ["start", "begin", "commence"],
  ["finish", "end"], ["annual", "yearly", "annually", "year"], ["month", "monthly"], ["week", "weekly"], ["question", "faq"], ["answer", "reply", "response"], ["location", "venue"], ["duration", "length"], ["contain", "include"], ["due", "payable", "owing"], ["delivery", "shipping", "postage"],
  ["permit", "permission"], ["rating", "score"], ["ingredient", "contents"], ["allergen", "allergy"], ["photo", "picture", "image"], ["guest", "people", "person"],
];
const FOLD = new Map(SAME.flatMap((group) => group.map((word) => [word, group[0] ?? word] as const)));

/** A word without the endings that change with grammar and not with meaning. */
export function stem(word: string): string {
  const one = singular(word);
  const folded = FOLD.get(one);
  if (folded !== undefined) return folded;
  // "Membership" is about members, "ownership" about owners.
  if (/(?:ship|hood)$/u.test(one) && one.length >= 8) return stem(one.slice(0, -4));
  const cut = one.replace(/(?:ational|ations?|ions?|ings?|ed|er|ly|ment|al)$/u, "");
  const root = cut.length >= 3 ? cut.replace(/(.)\1$/u, "$1").replace(/e$/u, "") : one;
  // Knife and knives, shelf and shelves.
  return FOLD.get(root) ?? root.replace(/v$/u, "f");
}

/** The meaningful words of a phrase, as stems and without its figures. */
export function stems(text: string): readonly string[] {
  return [...new Set(text.toLowerCase().replace(/[’']s\b/gu, "").split(/[^\p{L}\p{N}-]+/u).flatMap((word) => (FOLD.has(word) ? [word] : word.split("-"))).filter((word) => word.length > 1 && !/\d/u.test(word) && !STOP.has(word)).map(stem))];
}

/** How much of what is wanted a text holds, from 0 to 1. */
export function coverage(wanted: readonly string[], text: string): number {
  if (wanted.length === 0) return 0;
  const held = new Set(stems(text));
  return wanted.filter((word) => held.has(word)).length / wanted.length;
}

/** Words a page puts beside a label when it has nothing of its own to print. */
const FILLER = new Set(["name", "value", "here", "text", "detail", "details", "information", "tbc", "tba", "example", "sample", "placeholder", "title", "number", "address", "date", "unknown"].map(stem));

/**
 * What a page prints in a field when it does not give the value at all: "Ask
 * in store", "Call for price", "To be confirmed", a lone dash. The field is
 * there and the value is not, which is the same as the value being missing.
 */
const NOTHING_GIVEN = /^(?:ask(?:\s+(?:in[- ]store|us|staff|at the desk|a member of staff))?|call(?:\s+(?:us|for (?:details|price|availability)))?|contact us(?: for (?:details|price))?|enquire(?: for (?:details|price))?|to be (?:confirmed|announced|advised)|coming soon|not (?:available|stated|given|listed|known|applicable)|n\/?a|none given|varies|see (?:in[- ]store|store|below)|on request|price on (?:application|request)|poa|[-–—]+|\?+)$/iu;

export function givesNothing(value: string): boolean {
  return NOTHING_GIVEN.test(value.replace(/[.!]+$/u, "").trim());
}

/**
 * A value that only repeats its own label: "Speaker name" under "Speaker".
 * Nothing of the thing itself is there, whatever the field is called.
 */
export function echoesLabel(label: string, value: string): boolean {
  const have = stems(value);
  if (have.length === 0 || /\d/u.test(value)) return false;
  const want = stems(label);
  return have.every((word) => want.includes(word) || FILLER.has(word));
}

/** Whether a name and a phrase name the same thing: every word of one is in the other. */
export function sameName(wanted: string, name: string): boolean {
  const want = stems(wanted);
  const have = stems(name);
  if (want.length === 0 || have.length === 0) return wanted.trim().toLowerCase() === name.trim().toLowerCase();
  if (want.every((word) => have.includes(word))) return true;
  // "Team" for "Team plan": only the word for what kind of thing it is is left out.
  if (want.length > 1 && have.length === want.length - 1 && want.slice(0, -1).every((word) => have.includes(word))) return true;
  return have.length >= Math.min(2, want.length) && have.every((word) => want.includes(word));
}

/* Values ------------------------------------------------------------------ */

const COMING = /^(?:to (?:follow|be (?:agreed|confirmed|announced|advised)|come)|coming soon|not yet (?:known|set|decided|available)|awaiting \p{L}+|being \p{L}+ed)\b/iu;

const PLACEHOLDER =
  /^(?:t\.?b\.?[acd]\.?|to be (?:confirmed|announced|decided|advised|determined|added|set)|(?:coming|available) soon|pending|awaiting\b.*|not (?:yet )?(?:available|set|known|specified|provided|confirmed|entered|added)|undefined|null|nan|n\.?\/?a\.?|unknown|lorem ipsum.*|placeholder.*|\[object object\]|\{\{.*\}\}|<.*>|insert .*|your .* here|x{2,}|todo)$/iu;

/** True for a value that stands where a value should be. */
export function isPlaceholder(value: string): boolean {
  if (COMING.test(value.trim())) return true;
  const text = value.trim().replace(/[.!…]+$/u, "").trim();
  if (text === "") return true;
  // "-", "--", "$--.--", "...", "?": marks and no letters or digits at all.
  if (!/[\p{L}\p{N}]/u.test(text)) return true;
  return PLACEHOLDER.test(text);
}
const LOADING = /^(?:loading|please wait|fetching|calculating|one moment)\b/iu;
/** Words that send the reader somewhere else for the value. */
const ELSEWHERE = /\b(?:ask|contact us|call us|on request|enquire|see (?:the|our)|varies|depends)\b/iu;

/** Whether a value has the shape its kind must have. */
function fits(value: string, form: ValueForm, unit: string, period: string): boolean {
  const all = quantitiesIn(value);
  switch (form) {
    case "money":
      return all.some((one) => one.type === "money" && (period === "" || one.period === period || (one.period === "" && periodNamed(value) === period)));
    case "date":
      return all.some((one) => one.type === "date");
    case "phone":
      return /(?:\+|\b)\d[\d\s().-]{4,}\d\b/u.test(value);
    case "email":
      return /[^\s@]+@[^\s@]+\.[^\s@]+/u.test(value);
    case "measure":
      return all.some((one) => one.type === "measure" && (unit === "" || one.unit === unit));
    case "time":
      return all.some((one) => one.type === "time" || (one.type === "measure" && (one.unit === "second" || one.unit === "day")));
    case "hours":
      return all.some((one) => one.type === "time") || /\b(?:24 ?\/ ?7|24 hours|open all day|\d{1,2} ?(?:-|to|–) ?\d{1,2})\b/iu.test(value);
    case "scale":
      return all.some((one) => one.type === "scale" && !Number.isNaN(one.value) && (unit === "" || one.unit === unit) && one.value <= Number(one.unit)) ||
        // "Rating: 4.3" on a page that says once what it is out of.
        (/^\s*\d(?:\.\d+)?\s*(?:★|stars?)?\s*$/iu.test(value) && (unit === "" || Number.parseFloat(value) <= Number(unit)));
    case "number":
    case "percent":
      return /\d/u.test(value);
    case "code":
      return /(?=[\p{L}\d/-]*\d)[\p{L}\d][\p{L}\d/-]{2,}/u.test(value);
    default:
      return /[\p{L}\p{N}]/u.test(value);
  }
}

/** One figure as a reader would write it. */
function written(quantity: Quantity): string {
  const first = quantity.currencies[0];
  const amount = quantity.type === "money" && first !== undefined && quantity.currencies.length === 1 ? formatMoney({ amount: quantity.value, currency: first }) : quantity.written;
  return quantity.period === "" ? amount : `${amount} per ${quantity.period}`;
}

function withinBound(expected: Quantity, seen: Quantity): boolean {
  const near = Math.abs(expected.value - seen.value) < 1e-9;
  switch (expected.bound) {
    case "at_least": return near || seen.value > expected.value;
    case "at_most": return near || seen.value < expected.value;
    case "more_than": return seen.value > expected.value && !near;
    case "less_than": return seen.value < expected.value && !near;
    default: return near;
  }
}

/** Compares one stated figure with one the page shows, as what each of them is. */
export function compareQuantity(expected: Quantity, seen: Quantity, around = ""): Finding {
  const said = written(seen);
  if (expected.type !== seen.type) return open(`“${seen.written}” is not the kind of figure the document states`);
  const inBound = withinBound(expected, seen);
  if (expected.type === "money") {
    const shared = expected.currencies.filter((code) => seen.currencies.includes(code));
    if (shared.length === 0) return broken(`it reads ${said}, in a different currency`);
    if (inBound && seen.currencies.length !== expected.currencies.length) return open(`it reads ${seen.written}, and which currency that mark means is not said`);
  }
  if (expected.type === "scale" && expected.unit !== seen.unit) return broken(`it reads ${said}`);
  if ((expected.type === "measure") && expected.unit !== seen.unit) return broken(`it reads ${said}`);
  if (expected.period !== "") {
    const per = seen.period === "" ? periodNamed(around) : seen.period;
    if (per === "") return inBound ? open(`it reads ${said}, without saying it is per ${expected.period}`) : broken(`it reads ${said}`);
    if (per !== expected.period) return broken(`it reads ${seen.written} per ${per}`);
  }
  if (!inBound) return broken(`it reads ${said}`);
  if (expected.bound === "equals" && seen.bound !== "equals") return open(`it reads “${seen.bound.replace("_", " ")} ${said}”, which is not the exact figure stated`);
  if (expected.bound === "at_most" && (seen.bound === "at_least" || seen.bound === "more_than")) return broken(`it reads “${seen.bound.replace("_", " ")} ${said}”`);
  if (expected.bound === "at_least" && (seen.bound === "at_most" || seen.bound === "less_than")) return broken(`it reads “${seen.bound.replace("_", " ")} ${said}”`);
  return met(`it reads ${said}`);
}

type AttributeClaim = Extract<Claim, { kind: "attribute" }>;

/** Judges the value found under the right label. */
function judgeValue(claim: AttributeClaim, value: string, around: string): Finding {
  const name = claim.attribute;
  if (LOADING.test(value.trim())) return open(`“${name}” was still loading`);
  if (value.trim() === "") return broken(`“${name}” is there with nothing in it`);
  if (isPlaceholder(value)) return broken(`“${name}” reads “${value}”, which is a placeholder`);
  if (claim.literal !== null) return value.toLowerCase().includes(claim.literal.toLowerCase()) ? met(`“${name}” reads “${value}”`) : broken(`“${name}” reads “${value}”`);
  if (claim.expected !== null) {
    const expected = claim.expected;
    const all = quantitiesIn(value).filter((one) => one.type === expected.type || (expected.type === "number" && one.type === "scale"));
    if (all.length === 0) {
      return ELSEWHERE.test(value) ? open(`“${name}” reads “${value}”`) : broken(`“${name}” reads “${value}”`);
    }
    const findings = all.map((one) => compareQuantity(expected, one, `${around} ${value}`));
    const first = findings[0] ?? open(`“${name}” reads “${value}”`);
    // A second figure beside the first cannot stand in for it.
    if (first.state === "met" || !findings.some((one) => one.state === "met")) return { ...first, saw: `“${name}”: ${first.saw}` };
    return open(`“${name}” reads “${value}”, which holds more than one figure`);
  }
  if (fits(value, claim.form, claim.unit, claim.period) || (claim.period !== "" && fits(value, claim.form, claim.unit, "") && periodNamed(around) === claim.period)) return met(`“${name}” reads “${value}”`);
  if (claim.demanded || (claim.form === "phone" && !/\d/u.test(value))) return broken(`“${name}” reads “${value}”, which is not ${claim.period !== "" ? `an amount per ${claim.period}` : `a ${claim.form}`}`);
  return open(`“${name}” reads “${value}”, which could not be recognised as a ${claim.form}`);
}

/* Binding ----------------------------------------------------------------- */

/** Nouns that say what sort of value follows and not which value it is. */
const SORT_WORDS = new Set(["number", "date", "value", "amount", "range", "detail", "information", "name", "level", "type", "group", "band", "category"].map(stem));

function attributeWords(attribute: string): readonly string[] {
  const all = stems(attribute.replace(/^(?:names?|details?|number|amount)\s+of\s+(?:the\s+)?/iu, ""));
  const kept = all.filter((word) => !SORT_WORDS.has(word) && word !== stem("person"));
  return kept.length === 0 ? all : kept;
}

/** 1 for the label asked for, less for one that is only less specific, 0 otherwise. */
function labelFit(claim: AttributeClaim, label: string): number {
  const want = attributeWords(claim.attribute);
  const have = attributeWords(label);
  if (want.length === 0 || have.length === 0) return 0;
  const clash = formOf(label);
  // A "crossing time" is how long, and a "time" label may hold either, so these
  // two ways of reading a word do not rule each other out.
  const alike = (one: ValueForm, other: ValueForm): boolean => one === other || [one, other].every((form) => form === "time" || form === "measure" || form === "hours");
  if (claim.form !== "any" && clash !== "any" && !alike(clash, claim.form) && !(claim.demanded && claim.form === "number")) return 0;
  if (want.every((word) => have.includes(word))) return 1 - Math.min(0.4, (have.length - want.length) * 0.1);
  // "Phone" for "support phone number": less specific, and nothing it says disagrees.
  const head = want.at(-1);
  return head !== undefined && have.every((word) => want.includes(word)) && (have.includes(head) || have.length >= want.length - 1) ? 0.5 : 0;
}

/** What a stretch of the page holds, for one claim to be judged within. */
export interface Scope {
  readonly fields: readonly PageField[];
  readonly statements: readonly { readonly entity: string; readonly text: string }[];
}

/** Sentences of a block, so one sentence's figure is never read as another's. */
function sentences(text: string): readonly string[] {
  return text.split(/(?<=[.!?])\s+(?=[\p{Lu}\d“"])/u).map((part) => part.trim()).filter((part) => part !== "");
}

const HYPOTHETICAL = /^(?:when|if|once|unless|should|whenever|where)\b|\?$|\b(?:would|could|used to|for example|e\.g\.|previously|formerly|last year)\b/iu;

/** Judges one attribute of one entity, inside the scope it must be found in. */
export function judgeAttribute(claim: AttributeClaim, scope: Scope): Finding {
  const inEntity = claim.entity === null ? null : claim.entity;
  const belongs = (entity: string): boolean => inEntity === null || (entity !== "" && sameName(inEntity, entity));
  const everything = [...scope.fields.map((field) => `${field.entity} ${field.label} ${field.value}`), ...scope.statements.map((one) => `${one.entity} ${one.text}`)].join(" ");
  const entityHere = inEntity === null || scope.fields.some((field) => field.entity !== field.label && sameName(inEntity, field.label)) || scope.fields.some((field) => belongs(field.entity)) || scope.statements.some((one) => belongs(one.entity));

  // 0. A table that runs the other way: one column per plan, one row per
  // attribute. The entity is the column, and the row is the one named for it.
  if (inEntity !== null) {
    const column = scope.fields.filter((field) => field.entity !== "" && field.entity !== field.label && sameName(inEntity, field.label) && !sameName(inEntity, field.entity));
    const rows = column.map((field) => ({ field, fit: labelFit(claim, field.entity) })).filter((entry) => entry.fit > 0).sort((left, right) => right.fit - left.fit);
    const best = rows.filter((entry) => entry.fit === rows[0]?.fit);
    const cell = best[0]?.field;
    if (column.length >= 2 && cell !== undefined && best.length === 1) {
      const where = `“${cell.entity}” for “${cell.label}”`;
      if (claim.expected === null && claim.literal === null && claim.form === "any") {
        if (/^(?:no|none|not (?:included|covered|available)|excluded|[✗×✕-]|—)$/iu.test(cell.value.trim())) return absentOr(claim, broken(`${where} reads “${cell.value}”`));
        if (/^(?:yes|included|covered|[✓✔])$/iu.test(cell.value.trim())) return absentOr(claim, met(`${where} reads “${cell.value}”`));
      }
      return absentOr(claim, impliedForm(claim, cell.value, judgeValue(claim, cell.value, `${cell.entity} ${cell.label}`)));
    }
  }

  // 1. A label, in the right entity.
  const labelled = scope.fields
    .filter((field) => (entityHere ? belongs(field.entity) || (inEntity !== null && sameName(inEntity, field.label)) : false))
    .map((field) => ({ field, fit: labelFit(claim, field.label) }))
    .filter((entry) => entry.fit > 0)
    .sort((left, right) => right.fit - left.fit);
  // A tariff names each thing on its own row: "New permit: $85". The entity is
  // the label there, and the row's one value is what is asked for.
  if (inEntity !== null && labelled.length === 0 && claim.form !== "any") {
    for (const field of scope.fields) if (sameName(inEntity, field.label) && field.entity !== field.label) labelled.push({ field, fit: 1 });
  }
  // The unit can be the label: "Weeks: 10" or "Duration: 10 weeks" for how many weeks.
  if (claim.form === "measure" && claim.unit !== "") {
    for (const field of scope.fields) {
      if (belongs(field.entity) && !labelled.some((entry) => entry.field === field)) {
        const named = baseUnit(singular(field.label)) === claim.unit && singular(field.label) === claim.attribute;
        if (named || quantitiesIn(field.value).some((one) => one.type === "measure" && one.unit === claim.unit && one.written.toLowerCase().includes(claim.attribute.toLowerCase()))) labelled.unshift({ field, fit: 1 });
      }
    }
  }
  // A table says it in two places: the row names one part and the column the
  // other. The two together have to be named by the rule, and by one cell only.
  const wantedPeriod = claim.period === "" ? periodNamed(claim.attribute) : claim.period;
  if (inEntity !== null && claim.form !== "any" && (labelled[0]?.fit ?? 0) < 0.9) {
    const all = [...stems(inEntity), ...stems(claim.attribute), ...(claim.form === "money" && wantedPeriod !== "" ? ["per", stem(wantedPeriod), stem(`${wantedPeriod}ly`)] : [])];
    const cells = scope.fields.filter((field) => field.entity !== "" && field.entity !== field.label && stems(field.entity).length > 0 && stems(field.label).length > 0)
      .filter((field) => [...stems(field.entity), ...stems(field.label)].every((word) => all.includes(word)) && !stems(field.label).every((word) => stems(field.entity).includes(word)))
      // The column has to be the thing asked for, not another word of the rule.
      // A column of prices names what each is per: "Per hour" against per hour.
      .filter((field) => stems(field.label).some((word) => stems(claim.attribute).includes(word)) || (claim.form === "money" && wantedPeriod !== "" && periodNamed(field.label) === wantedPeriod))
      .filter((field) => formOf(field.label) === "any" || formOf(field.label) === claim.form || periodNamed(field.label) !== "");
    const cell = cells[0];
    if (cell !== undefined && cells.length === 1) return absentOr(claim, judgeValue(claim, cell.value, `${cell.label} ${cell.entity}`));
  }
  // A table gives every row the same columns, so where another row prints this
  // unit under a label, that label is where this row's figure belongs too.
  if (claim.form === "measure" && labelled.length === 0 && inEntity !== null && entityHere) {
    const named = new Set(scope.fields.filter((field) => !belongs(field.entity) && quantitiesIn(field.value).some((one) => one.type === "measure" && one.written.toLowerCase().includes(claim.attribute.toLowerCase()))).map((field) => field.label));
    for (const field of scope.fields) if (belongs(field.entity) && named.has(field.label)) labelled.push({ field, fit: 1 });
  }
  const top = labelled[0];
  if (top !== undefined) {
    const best = labelled.filter((entry) => entry.fit === top.fit);
    const findings = best.map(({ field }) => {
      const value = field.value;
      const unitLabel = claim.form === "measure" && baseUnit(singular(field.label)) === claim.unit && /^\s*\d+(?:\.\d+)?\s*$/u.test(value);
      if (echoesLabel(field.label, value)) return broken(`“${field.label}” reads “${value}”, which only repeats what the field is called`);
      if (givesNothing(value)) return broken(`“${field.label}” reads “${value}”, which gives no ${claim.attribute}`);
      return impliedForm(claim, value, judgeValue(claim, unitLabel ? `${value} ${field.label}` : value, `${field.label} ${field.entity}`));
    });
    const first = findings[0] ?? open("");
    if (findings.every((one) => one.state === first.state)) return absentOr(claim, first);
    // Two fields share the label and disagree: which one is meant is not known.
    return open(`more than one “${top.field.label}” is shown, and they do not agree`);
  }

  // 2. The entity's own words, with no label: "Team" above "$39 per month".
  const ownWords = scope.statements.filter((one) => (inEntity === null ? false : belongs(one.entity)));
  if (inEntity !== null && ownWords.length > 0 && claim.form !== "any") {
    const taken = scope.fields.filter((field) => belongs(field.entity) && field.value !== "" && field.label.toLowerCase() !== field.entity.toLowerCase()).map((field) => field.value);
    const free = ownWords.map((one) => one.text).filter((text) => !taken.includes(text) && !HYPOTHETICAL.test(text));
    const expected = claim.expected;
    if (expected !== null) {
      let seen = free.flatMap((text) => quantitiesIn(text).filter((one) => one.type === expected.type && (expected.type !== "measure" || one.unit === expected.unit)).map((one) => ({ one, text })));
      if (expected.period !== "" && seen.some(({ one }) => one.period === expected.period)) seen = seen.filter(({ one }) => one.period === expected.period);
      const only = seen[0];
      if (only !== undefined && seen.length === 1) {
        const finding = compareQuantity(expected, only.one, only.text);
        return { ...finding, saw: `“${inEntity}”: ${finding.saw}` };
      }
      if (seen.length > 1) {
        const states = seen.map(({ one, text }) => compareQuantity(expected, one, text));
        if (states.every((one) => one.state === "broken")) return broken(`“${inEntity}” shows ${seen.map(({ one }) => written(one)).join(" and ")}`);
        return open(`“${inEntity}” shows more than one figure: ${seen.map(({ one }) => written(one)).join(" and ")}`);
      }
    }
  }

  // A page of plans prints its prices with no label at all: "$39 per month".
  // What each is quoted per is then the evidence, and all of them must agree.
  if (claim.expected === null && claim.form === "money" && claim.period !== "" && formOf(claim.attribute) === "money") {
    const quoted = scope.statements.filter((one) => !HYPOTHETICAL.test(one.text) && (inEntity === null || belongs(one.entity))).flatMap((one) => quantitiesIn(one.text)).filter((one) => one.type === "money");
    const per = quoted.filter((one) => one.period === claim.period);
    if (quoted.length > 0 && per.length === quoted.length) return absentOr(claim, met(`it shows ${quoted.map(written).join(" and ")}`));
    if (quoted.length > 0 && per.length === 0 && quoted.every((one) => one.period !== "")) return absentOr(claim, broken(`it shows ${quoted.map(written).join(" and ")}`));
  }

  // 3. A sentence that names the attribute.
  const want = attributeWords(claim.attribute);
  // "The Student pass includes talks and workshops": with no figure and no kind
  // of value asked for, the entity's own words are what says it.
  if (inEntity !== null && entityHere && claim.form === "any" && !claim.demanded && claim.expected === null && claim.literal === null && !claim.absent) {
    const mine = [...scope.fields.filter((field) => belongs(field.entity)).map((field) => `${field.label} ${field.value}`), ...scope.statements.filter((one) => belongs(one.entity)).map((one) => one.text)].join(" ");
    const own = scope.statements.filter((one) => belongs(one.entity)).map((one) => one.text);
    if (mine.trim() !== "" && coverage(want, mine) === 1) return absentOr(claim, met(`“${inEntity}” says “${own.find((text) => coverage(want, text) === 1) ?? mine}”`));
    // Its own part of the page was read, and says nothing of the kind.
    if (own.length > 0 && coverage(want, mine) < 1) return absentOr(claim, broken(`“${inEntity}” says “${own.join("; ")}”, and nothing about ${claim.attribute}`));
  }
  const entityWords = inEntity === null ? [] : stems(inEntity);
  // "Check-in is from 3pm" gives a check-in time without the word "time": the
  // figure is of the kind the noun names, so the noun is said by the figure.
  const kindNoun = new Set(["time", "date", "price", "amount", "figure", "number"].map(stem));
  const implied = claim.expected === null ? [] : want.filter((word) => !kindNoun.has(word));
  // The rest of the name has to be there as written: "check-out" is not "check-in".
  const phrase = claim.attribute.toLowerCase().replace(/\b(?:time|date|price|amount|figure|number)\b/gu, " ").replace(/\s+/gu, " ").trim();
  // A telephone number needs no word "telephone" beside it: one phone-shaped
  // figure in a sentence about the thing the rule names is that thing's number.
  const whose = /\bfor (?:the |our |your )?(.+)$/iu.exec(claim.attribute)?.[1];
  const whoseWords = entityWords.length > 0 ? entityWords : whose === undefined ? [] : stems(whose);
  const shaped = claim.expected === null && (claim.form === "phone" || claim.form === "email") && whoseWords.length > 0
    ? (text: string): boolean => coverage(whoseWords, text) === 1 && (text.match(claim.form === "phone" ? /(?:\+|\b)\d[\d\s().-]{4,}\d\b/gu : /[^\s@]+@[^\s@]+\.[^\s@]+/gu) ?? []).length === 1
    : null;
  const impliedHere = (text: string): boolean => shaped !== null ? shaped(text) : implied.length > 0 && implied.length < want.length && phrase !== "" && text.toLowerCase().includes(phrase) && quantitiesIn(text).filter((one) => one.type === claim.expected?.type).length === 1;
  const candidates = scope.statements.flatMap((one) => sentences(one.text).map((text) => ({ text, entity: one.entity })))
    .filter(({ text, entity }) => !HYPOTHETICAL.test(text) && (coverage(want, text) === 1 || impliedHere(text)) && (entityWords.length === 0 || coverage(entityWords, `${text} ${entity}`) === 1));
  const findings = candidates.flatMap(({ text }) => {
    const after = coverage(want, text) === 1 ? valueAfter(text, want) : shaped !== null ? text : valueAfter(text, implied);
    if (after === null) return [];
    // "Your reference number is" and then nothing, as against "Pay the £5 fee",
    // where the figure comes first and nothing is missing.
    const trailsOff = /(?:\b(?:is|are|was|of|at|from)|[:=])\s*[.!]?\s*$/iu.test(text);
    if (after === "" ? trailsOff : isPlaceholder(after)) return [broken(`“${text}” gives no ${claim.attribute}`)];
    if (after === "" && claim.expected === null) return [];
    if (claim.expected !== null || claim.demanded || claim.form !== "any") {
      const whole = claim.expected === null ? after : text;
      if (claim.expected === null ? !fits(whole, claim.form, claim.unit, claim.period) : !quantitiesIn(text).some((one) => one.type === claim.expected?.type)) return [];
      return [judgeValue(claim, whole, text)];
    }
    return ELSEWHERE.test(after) ? [] : [met(`“${text}”`)];
  });
  const firstFound = findings[0];
  if (firstFound !== undefined) {
    if (findings.every((one) => one.state === firstFound.state)) return absentOr(claim, firstFound);
    return open(`the page says more than one thing about ${claim.attribute}`);
  }
  // A walk "listed as 8 km" is the thing itself carrying the figure.
  if (inEntity === null && claim.expected !== null && [...scope.fields, ...scope.statements].some((one) => one.entity !== "" && sameName(claim.attribute, one.entity))) {
    return judgeAttribute({ ...claim, entity: claim.attribute, attribute: claim.expected.type === "measure" ? "length" : "price" }, scope);
  }

  // 4. Nothing was bound to it.
  if (claim.absent) return coverage(want, everything) < 1 ? met(`nothing about ${claim.attribute} is shown`) : open(`the page mentions ${claim.attribute}, and whether that is what the rule means is not clear`);
  if (inEntity !== null && !entityHere) {
    return coverage(stems(inEntity), everything) === 0 && scope.statements.length > 0 ? missing(`“${inEntity}” is not on the page`) : open(`which part of the page belongs to “${inEntity}” could not be told`);
  }
  if (claim.form !== "any") {
    // A value of the right kind is here without a label that ties it to the
    // claim, so it cannot be called missing. None of that kind is here: it is.
    // A kind of value the rule itself asked for. Where the noun merely implied
    // it, another figure on the page says nothing about what is missing.
    const loose = claim.demanded || claim.expected !== null
      ? scope.statements.map((one) => one.text).concat(scope.fields.filter((field) => formOf(field.label) === "any").map((field) => field.value))
        .find((text) => !isPlaceholder(text) && fits(text, claim.form, claim.unit, ""))
      : undefined;
    // Nothing names it, so where this is one entry of a list its siblings are
    // what says whether the entry is missing it.
    if (loose !== undefined) return { state: "open", saw: `the page shows “${loose.slice(0, 80)}”, but nothing ties it to ${claim.attribute}`, unnamed: true };
    return scope.fields.length + scope.statements.length === 0 ? open("nothing could be read there") : missing(`no ${claim.attribute} is shown`);
  }
  if (coverage(want, everything) > 0) return open(`${claim.attribute} is mentioned, but no value could be tied to it`);
  // Free prose may say it in words that do not match, so only a page of plain
  // labelled facts is evidence that one of them is missing.
  const prose = scope.statements.some((one) => stems(one.text).length > 6);
  return prose || scope.fields.length < 2 ? { state: "open", saw: `nothing that names ${claim.attribute} was found`, unnamed: true } : missing(`no ${claim.attribute} is shown`);
}

/**
 * A value the document did not ask to be of any particular kind. The noun made
 * it look like a price or a rating, so a value that says to look elsewhere is
 * still a finding, but a plain value of another kind answers the rule.
 */
function impliedForm(claim: AttributeClaim, value: string, finding: Finding): Finding {
  if (claim.demanded || claim.expected !== null || claim.form === "any" || finding.state !== "open") return finding;
  if (isPlaceholder(value) || ELSEWHERE.test(value) || value.trim() === "") return broken(finding.saw);
  return met(`${claim.attribute} reads “${value}”`);
}

function absentOr(claim: AttributeClaim, finding: Finding): Finding {
  if (!claim.absent) return finding;
  return finding.state === "met" ? broken(finding.saw) : finding.state === "broken" ? met(finding.saw) : finding;
}

/** What a sentence says after it has named the attribute, or null where it says it first. */
function valueAfter(text: string, want: readonly string[]): string | null {
  const left = new Set(want);
  let end = 0;
  for (const word of text.matchAll(/[\p{L}’'-]+/gu)) {
    for (const part of stems(word[0])) if (left.has(part)) {
      left.delete(part);
      end = word.index + word[0].length;
    }
    if (left.size === 0) break;
  }
  if (left.size > 0) return null;
  // The noun that finishes the name, then the verb that joins it to a value.
  return text.slice(end).replace(/^\s*(?:number|date|range|amount|code|name)?\s*(?:is|are|was|:|=|from|of|at)?\s*/iu, "").replace(/[.!\s]+$/u, "").trim();
}

/* Statements ---------------------------------------------------------------- */

const NEGATIVE = /\b(?:not|no|never|none|without|cannot|nor|neither|unable|excluded|except)\b|n[’']t\b/giu;
const OPPOSITES: readonly (readonly [readonly string[], readonly string[]])[] = [
  [["operational", "available", "working", "online", "up", "normal", "running", "healthy"], ["degraded", "down", "unavailable", "offline", "disrupted", "outage", "suspended", "interrupted", "broken"]],
  [["open"], ["closed", "shut"]], [["free", "included", "complimentary", "inclusive"], ["extra", "charged", "chargeable", "charge", "fee", "payable", "surcharge", "excluded"]], [["allowed", "permitted", "welcome", "accepted"], ["prohibited", "forbidden", "banned", "refused", "disallowed"]],
  [["required", "mandatory", "compulsory", "necessary"], ["optional", "voluntary", "unnecessary"]], [["verified", "approved", "confirmed"], ["unverified", "unapproved", "unconfirmed", "rejected"]],
  [["before"], ["after"]], [["encrypted"], ["unencrypted", "plaintext"]], [["all", "every", "always"], ["some", "most", "several", "few", "sometimes"]], [["refundable"], ["nonrefundable", "non-refundable"]], [["increase", "increases", "rise"], ["decrease", "decreases", "fall", "drop"]],
];
const wordsOf = (text: string): ReadonlySet<string> => new Set(text.toLowerCase().split(/[^\p{L}-]+/u));

/** Whether two sentences on the same matter say opposite things about it. */
function disagrees(claim: string, seen: string): { word: string; explicit: boolean } | null {
  const [left, right] = [wordsOf(claim), wordsOf(seen)];
  for (const [one, other] of OPPOSITES) {
    const has = (set: ReadonlySet<string>, group: readonly string[]): string | undefined => group.find((word) => set.has(word));
    const wrong = has(left, one) !== undefined && has(right, one) === undefined ? has(right, other) : has(left, other) !== undefined && has(right, other) === undefined ? has(right, one) : undefined;
    if (wrong !== undefined) return { word: wrong, explicit: true };
  }
  // "Free" against a price: "Parking is £12 a night" says it is not free.
  const free = (set: ReadonlySet<string>): boolean => set.has("free") || set.has("complimentary");
  if (free(left) && !free(right) && !left.has("not")) {
    const price = quantitiesIn(seen).find((one) => one.type === "money" && one.value > 0);
    if (price !== undefined) return { word: price.written, explicit: true };
  }
  const negatives = (text: string): number => [...text.matchAll(NEGATIVE)].length % 2;
  return negatives(claim) === negatives(seen) ? null : { word: "it says the opposite", explicit: false };
}

/** What a page prints for each state, and what it prints instead when the state does not hold. */
const SOLD_WORDS = /\b(?:sold out|out of stock|unavailable|not available|fully booked|booked up|no longer available)\b/iu;
/**
 * "Sold out: —" or "Sold out: No" is the label of a field that says the
 * state does NOT hold, so the label alone is never taken for the state.
 */
const SOLD = { test: (text: string): boolean => SOLD_WORDS.test(text.replace(/\b(?:sold out|out of stock|unavailable|fully booked)\s*[:?]\s*(?:[-–—]+|no|none|n\/?a|false|not yet)(?![\p{L}\p{N}])/giu, " ")) };
const STATE_SIGNS: readonly { readonly state: RegExp; readonly yes: (text: string, controls: readonly string[]) => boolean; readonly no: (text: string, controls: readonly string[]) => boolean }[] = [
  { state: /^(?:free|included)\b/iu, yes: (text) => /\b(?:free|included|no charge|complimentary)\b/iu.test(text) && !/\bnot (?:free|included)\b/iu.test(text), no: (text) => quantitiesIn(text).some((one) => one.type === "money" && one.value > 0) },
  { state: /^closed\b/iu, yes: (text) => /\bclosed\b/iu.test(text), no: (text) => quantitiesIn(text).some((one) => one.type === "time") || /\bopen\b/iu.test(text) },
  { state: /^open\b/iu, yes: (text) => /\bopen\b/iu.test(text) || quantitiesIn(text).some((one) => one.type === "time"), no: (text) => /\bclosed\b/iu.test(text) },
  { state: /^(?:sold out|out of stock|unavailable|fully booked|booked up)\b/iu, yes: (text) => SOLD.test(text), no: (text, controls) => !SOLD.test(text) && (/\b(?:in stock|available)\b/iu.test(text) || controls.some((name) => /\b(?:add|buy|book|reserve)\b/iu.test(name))) },
  { state: /^(?:in stock|available)\b/iu, yes: (text, controls) => !SOLD.test(text) && (/\b(?:in stock|available)\b/iu.test(text) || controls.some((name) => /\b(?:add|buy|book|reserve)\b/iu.test(name))), no: (text) => SOLD.test(text) },
];

/**
 * One named thing in one state: a card, a row, or a row's cell under the
 * column the rule names ("closed on Sundays" under "Sunday"). The thing has to
 * be found as itself, in one place only, or nothing is said here and the
 * sentence is read as prose.
 */
function judgeState(claim: Extract<Claim, { kind: "statement" }>, scope: Scope & { readonly items?: readonly PageItem[] }): Finding | null {
  const parsed = claim.literal ? null : stateOf(claim.text);
  const entity = claim.entity ?? parsed?.entity ?? null;
  if (entity === null || parsed === null) return null;
  const said = parsed.text;
  const hour = /^(opens?|closes?)\s+(?:at|from|until)\s+(.+?)(?:\s+(?:on|at|every)\s+(.+))?$/iu.exec(said);
  const shaped = hour === null ? /^(.+?)(?:\s+(?:on|at|for|during|in|every)\s+(.+))?$/iu.exec(said) : null;
  const qualifier = (hour === null ? shaped?.[2] : hour[3]) ?? "";
  const sign = hour === null ? STATE_SIGNS.find((one) => one.state.test(said)) : undefined;
  if (hour === null && sign === undefined) return null;
  const judgeText = (text: string, controls: readonly string[], where: string): Finding | null => {
    if (hour !== null) {
      const wanted = quantitiesIn(hour[2] ?? "").find((one) => one.type === "time");
      if (wanted === undefined) return null;
      const times = quantitiesIn(text).filter((one) => one.type === "time");
      if (/\bclosed\b/iu.test(text) && times.length === 0) return broken(`${where} reads “${text}”`);
      const at = /^open/iu.test(hour[1] ?? "") ? times[0] : times.at(-1);
      if (at === undefined) return null;
      return at.value === wanted.value ? met(`${where} reads “${text}”`) : broken(`${where} reads “${text}”`);
    }
    if (sign === undefined) return null;
    const yes = sign.yes(text, controls);
    const no = sign.no(text, controls);
    if (yes && !no) return met(`${where} reads “${text}”`);
    if (no && !yes) return broken(`${where} reads “${text}”${controls.length > 0 ? ` and offers “${controls.join("”, “")}”` : ""}`);
    return null;
  };
  // 1. A table: the entity's row, and the column the qualifier names.
  const row = scope.fields.filter((field) => field.entity !== "" && field.entity !== field.label && sameName(entity, field.entity));
  if (qualifier !== "") {
    const cells = row.filter((field) => stems(field.label).length > 0 && coverage(stems(field.label), qualifier) === 1);
    const cell = cells[0];
    if (cell !== undefined && cells.length === 1) return judgeText(cell.value, [], `“${cell.entity}” under “${cell.label}”`) ?? open(`“${cell.entity}” under “${cell.label}” reads “${cell.value}”, which does not settle it`);
    if (row.length > 0) return open(`“${entity}” has no single entry for ${qualifier}`);
  }
  // 2. Its own card or line, found as itself and only once.
  const items = scope.items ?? [];
  const titled = items.filter((item) => item.title !== "" && sameName(entity, item.title));
  const named = titled.length > 0 ? titled : items.filter((item) => coverage(stems(entity), item.text) === 1);
  const item = named[0];
  if (item !== undefined && named.length === 1 && (qualifier === "" || coverage(stems(qualifier), item.text) === 1)) {
    const rest = item.text.replace(item.title, " ");
    return judgeText(rest, item.controls.map((control) => control.name), `“${item.title}”`);
  }
  if (qualifier === "" && row.length > 0) {
    const text = row.map((field) => `${field.label}: ${field.value}`).join("; ");
    return judgeText(text, [], `“${row[0]?.entity ?? entity}”`);
  }
  return null;
}

/** Judges whether the page makes a statement, in its own words or in others. */
export function judgeStatement(claim: Extract<Claim, { kind: "statement" }>, scope: Scope & { readonly items?: readonly PageItem[] }): Finding {
  const state = judgeState(claim, scope);
  if (state !== null) return state;
  const own = claim.entity;
  const pool = scope.statements.filter((one) => own === null || (one.entity !== "" && sameName(own, one.entity)) || coverage(stems(own), one.text) === 1);
  if (own !== null && pool.length === 0) return open(`which part of the page belongs to “${own}” could not be told`);
  const plain = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}%$€£₹]+/gu, " ").trim();
  if (claim.literal) {
    const found = pool.find((one) => plain(one.text).includes(plain(claim.text)));
    return found === undefined ? missing(`“${claim.text}” is not on the page`) : met(`the page says “${claim.text}”`);
  }
  const want = stems(claim.text.replace(/\d[\d.,]*\s*\p{L}*/gu, " "));
  const figures = quantitiesIn(claim.text);
  // "A Friend can bring a guest": where the page has a part of its own for the
  // thing the rule names, what another part says is about something else.
  const parts = [...new Set(scope.statements.map((one) => one.entity))].filter((entity) => entity !== "" && stems(entity).length > 0 && coverage(stems(entity), claim.text) === 1);
  const elsewhere = (one: { readonly text: string; readonly entity: string }): boolean => parts.length > 0 && one.entity !== "" && !parts.includes(one.entity) && !parts.some((entity) => coverage(stems(entity), one.text) === 1);
  const spoken = pool.flatMap((one) => sentences(one.text).map((text) => ({ text, entity: one.entity })));
  const pieces = spoken.filter((one) => !elsewhere(one));
  // A page's own heading is part of what a line under it says.
  const scored = pieces.map(({ text, entity }) => ({ text, alone: coverage(want, text), whole: coverage(want, `${text} ${entity}`) }))
    .map((one) => ({ ...one, hedged: HYPOTHETICAL.test(one.text) && !HYPOTHETICAL.test(claim.text) }))
    .sort((left, right) => right.whole - left.whole || right.alone - left.alone);
  let contradiction: string | null = null;
  let near: string | null = null;
  const stated = figures.length > 0 && scored.some((one) => !one.hedged && one.whole >= 0.5 && disagrees(claim.text, one.text) === null && figures.every((figure) => quantitiesIn(one.text).some((other) => other.type === figure.type && other.value === figure.value && other.unit === figure.unit)));
  for (const one of scored) {
    const against = disagrees(claim.text, one.text);
    // "Reception, Year 1 and Year 2" against "Reception and Year 1": the words
    // agree and the plain numbers do not, which is the whole of the difference.
    const plainNumbers = (text: string): readonly string[] => text.match(/(?<!\d|\d[.,])\d{1,4}(?!\d|[.,]\d)/gu) ?? [];
    const missingNumber = plainNumbers(claim.text).find((number) => !plainNumbers(one.text).includes(number));
    // Two sentences are about the same thing when they share the word the rule
    // leads with, which is enough for the opposite of it to be a finding.
    const head = want[0] !== undefined && coverage([want[0]], one.text) === 1;
    const flat = against?.explicit === true && head;
    if (one.hedged || (!flat && (one.whole < 0.5 || (one.alone === 0 && want.length > 0)))) continue;
    const seen = quantitiesIn(one.text);
    const wrong = figures.map((figure) => {
      const alike = seen.filter((other) => other.type === figure.type && (figure.type !== "number" || other.unit === figure.unit || other.unit === "" || figure.unit === ""));
      if (alike.length === 0) return figure.type === "measure" && seen.some((other) => other.type === "measure") ? "broken" : "missing";
      return alike.some((other) => other.value === figure.value && (other.bound === figure.bound || other.bound === "equals" || figure.bound === "equals") && compareQuantity({ ...figure, bound: "equals" }, { ...other, bound: "equals" }, one.text).state === "met") ? "met" : "broken";
    });
    if (against === null && missingNumber === undefined && wrong.every((state) => state === "met") && one.whole >= (want.length <= 2 ? 1 : 0.75)) return met(`the page says “${one.text}”`);
    // Every figure the rule states is here, in a sentence plainly on the same
    // matter, and nothing in it disagrees: the words around them differ, and
    // that is wording, not a difference of fact.
    if (against === null && missingNumber === undefined && figures.length > 0 && wrong.every((state) => state === "met") && one.whole >= 0.5 && one.alone > 0) return met(`the page says “${one.text}”`);
    if (missingNumber !== undefined && one.whole >= 0.75) contradiction ??= one.text;
    // The same matter with another figure or the opposite sense is a finding.
    // It has to be the same matter: most of the claim's words, not one of them.
    // The same matter said the other way round is a finding wherever the two
    // sentences are plainly about the same thing: the word the rule leads with.
    if (against !== null && (one.whole >= 0.5 || flat)) contradiction ??= one.text;
    // Another figure in another sentence is about something else where one
    // sentence on the same matter already gives the very figure stated.
    else if (one.whole >= 0.5 && wrong.includes("broken") && !stated) contradiction ??= one.text;
    else near ??= one.text;
  }
  if (contradiction !== null) return broken(`the page says “${contradiction}”`);
  // Another entry says it word for word, and the one the rule names does not.
  const named = parts.length === 1 ? parts[0] : undefined;
  const rest = named === undefined ? [] : stems(claim.text).filter((word) => !stems(named).includes(word));
  const other = rest.length < 2 || figures.length > 0 ? undefined : spoken.find((one) => elsewhere(one) && coverage(rest, one.text) === 1 && disagrees(claim.text, one.text) === null);
  if (named !== undefined && other !== undefined && !pieces.some((one) => one.entity === named && coverage(rest, one.text) > 0)) return broken(`“${other.text}” is said of “${other.entity}”, and not of “${named}”`);
  if (near !== null) return open(`the nearest thing the page says is “${near}”, which does not settle it`);
  if (scored.some((one) => one.hedged && one.whole >= 0.75)) return open("the page only mentions it as a condition, which does not say it is so");
  const reach = coverage(want, pieces.map(({ text, entity }) => `${text} ${entity}`).join(" "));
  return pieces.length > 0 && reach < 0.25 ? missing("the page says nothing about it") : open("the page does not say it in words that could be matched");
}

/* Lists ----------------------------------------------------------------------- */

/** The entries a claim about "the list" is about: the fullest one that fits the noun. */
export function listFor(facts: PageFacts, noun: string): readonly PageItem[] {
  const groups = new Map<number, PageItem[]>();
  for (const item of facts.items) groups.set(item.group, [...(groups.get(item.group) ?? []), item]);
  const want = stems(noun).slice(-1);
  const rank = (items: readonly PageItem[]): number =>
    items.length + (want.length > 0 && coverage(want, `${items[0]?.under ?? ""}`) > 0 ? 100 : 0) + Math.min(1, (items[0]?.text.length ?? 0) / 1000);
  return [...groups.values()].sort((left, right) => rank(right) - rank(left))[0] ?? [];
}

const MORE = /\b(?:next page|load more|show more|see more|view all|older)\b/iu;
const PAGE_OF = /\bpage\s+(\d+)\s+of\s+(\d+)\b/iu;
const SHOWING = /\bshowing\s+(\d+)\s*(?:-|–|to)\s*(\d+)\s+of\s+(\d+)\b/iu;
/**
 * Whether a page says there is more of its list than it is showing. A page
 * that counts its own place ("Page 3 of 3", "Showing 7–9 of 9") is taken at
 * its word, and a control for more that cannot be pressed offers nothing more.
 */
export function hasMore(facts: PageFacts, pageText: string, disabled: readonly string[] = []): boolean {
  const off = new Set(disabled.map((name) => name.trim().toLowerCase()));
  const page = PAGE_OF.exec(pageText);
  if (page !== null) return Number(page[1]) < Number(page[2]);
  const showing = SHOWING.exec(pageText);
  if (showing !== null) return Number(showing[2]) < Number(showing[3]);
  const said = [...pageText.matchAll(new RegExp(MORE.source, "giu"))].map((match) => match[0].toLowerCase());
  if (said.length > 0 && said.some((words) => ![...off].some((name) => name.includes(words)))) return true;
  return facts.menu.some((name) => /^(?:next|›|»|2)$/iu.test(name) && !off.has(name.trim().toLowerCase()));
}

/** Judges an attribute every entry of a list must show. */
export function judgeEvery(claim: AttributeClaim, facts: PageFacts, pageText = ""): Finding {
  const list = listFor(facts, claim.every ?? "");
  if (list.length < 2) return open(`no list of ${claim.every ?? "entries"} could be read`);
  const single: AttributeClaim = { ...claim, every: null, entity: null };
  const findings = list.map((item) => ({ item, finding: unlabelled(single, item, judgeAttribute(single, { fields: item.fields.filter((field) => field.label !== item.title), statements: lines(item) })) }));
  const good = findings.filter(({ finding }) => finding.state === "met");
  const bad = findings.filter(({ finding }) => finding.state === "broken");
  // An entry with no trace of the attribute. This is MISSING evidence for that
  // entry, not contrary evidence: a price or detail this reader did not parse
  // on one card, where it parsed the others, is not proof the card is broken.
  const bare = findings.filter(({ finding }) => finding.state === "open");
  // Every entry shown holds, but the page says there are more: not every one was seen.
  if (good.length === list.length && hasMore(facts, pageText)) return open(`all ${String(list.length)} entries shown here show ${claim.attribute}, but the page says its list goes on`);
  if (good.length === list.length) return met(`all ${String(list.length)} entries show ${claim.attribute}`);
  if (good.length > 0 && bad.length === 0 && good.length + bare.length === list.length) {
    // Some entries show it and one shows nothing of it: unchecked, not a defect.
    // Missing evidence on one entry never establishes failure for the rule.
    return open(`${String(good.length)} of ${String(list.length)} entries show ${claim.attribute}; “${bare[0]?.item.title ?? ""}” shows nothing of it, which may be a value ShipCheck could not read rather than a real gap`);
  }
  if (good.length > 0 && bad.length + bare.length > 0 && bad.length > 0) return broken(`${String(good.length)} of ${String(list.length)} entries show ${claim.attribute}; “${bad[0]?.item.title ?? ""}” does not (${bad[0]?.finding.saw ?? ""})`);
  if (bad.length === list.length) return broken(`none of the ${String(list.length)} entries shows ${claim.attribute}`);
  return open(`whether every entry shows ${claim.attribute} could not be read from the list`);
}

/**
 * A card prints its price or its date with no label: "Sourdough $6.50". Where
 * the kind of value is all the rule asks for, one value of that kind in the
 * entry's own words, and only one, is that entry's value. Two would leave it
 * unknown which is meant, and none leaves the entry missing it.
 */
function unlabelled(claim: AttributeClaim, item: PageItem, finding: Finding): Finding {
  const nothingBound = (finding.state === "broken" && finding.missing === true) || (finding.state === "open" && finding.unnamed === true);
  if (!nothingBound || claim.absent || claim.literal !== null || claim.expected !== null) return finding;
  if (claim.form === "any" || claim.form === "code") return finding;
  // "Sleeps 3" on a card: the rule asked for a count and the entry holds one
  // plain figure of its own, which can only be that count. Two would leave it
  // unknown which was meant, and the entry below is judged as showing neither.
  if (claim.form === "number") {
    if (!claim.demanded) return finding;
    const plain = quantitiesIn(lines(item).map((one) => one.text.replace(item.title, " ")).join(" ")).filter((one) => one.type === "number");
    const single = plain[0];
    if (single === undefined || plain.length !== 1) return finding;
    return met(`“${item.title}” shows ${single.written}`);
  }
  const own = lines(item).map((one) => one.text.replace(item.title, " ")).join(" ");
  const kinds: Partial<Record<ValueForm, Quantity["type"]>> = { money: "money", date: "date", time: "time", measure: "measure", percent: "percent" };
  const kind = kinds[claim.form];
  if (kind !== undefined) {
    const seen = quantitiesIn(own).filter((one) => one.type === kind && (claim.form !== "measure" || claim.unit === "" || one.unit === claim.unit));
    const only = seen[0];
    if (only === undefined) return finding;
    if (seen.length > 1 && !seen.every((one) => one.value === only.value)) return open(`“${item.title}” shows more than one ${claim.form}, and none is labelled ${claim.attribute}`);
    return met(`“${item.title}” shows ${written(only)}`);
  }
  return fits(own, claim.form, claim.unit, claim.period) ? met(`“${item.title}” shows a ${claim.form}`) : finding;
}

function lines(item: PageItem): { entity: string; text: string }[] {
  const without = item.fields.reduce((text, field) => (field.value !== "" && field.label !== item.title ? text.replace(`${field.label}: ${field.value}`, " ") : text), item.text);
  // An entry is one line of the page: its parts are read together.
  return [{ entity: item.title, text: without }];
}

/** Judges how many entries a list holds, against the document or the page's own figure. */
export function judgeCount(claim: Extract<Claim, { kind: "count" }>, facts: PageFacts, pageText: string): Finding {
  const list = listFor(facts, claim.of);
  if (list.length === 0) return open(`no list of ${claim.of} could be read`);
  const words = stems(claim.of);
  const head = words.at(-1) ?? "";
  // "Overdue invoices" counts the entries that say they are overdue.
  const qualifier = words.filter((word) => word !== head);
  const qualified = qualifier.length === 0 ? list : list.filter((item) => coverage(qualifier, item.text) === 1);
  const counted = qualified.length;
  if (qualifier.length > 0 && counted === 0) return open(`no entry in the list says it is ${claim.of}`);
  if (claim.count !== null) {
    const expected: Quantity = { type: "number", value: claim.count, bound: claim.bound, currencies: [], unit: "", period: "", written: String(claim.count), at: 0 };
    const fine = withinBound(expected, { ...expected, value: counted });
    if (hasMore(facts, pageText) && !(claim.bound === "at_least" && fine)) return open(`${String(counted)} are shown here, and the page says there are more`);
    return fine ? met(`${String(counted)} ${claim.of} are listed`) : broken(`${String(counted)} ${claim.of} are listed`);
  }
  if (hasMore(facts, pageText)) return open("the page says its list goes on, so it could not be counted");
  const entries = new Set(list.map((item) => item.title));
  const stated = [
    ...facts.fields.filter((field) => !entries.has(field.entity) && coverage(words, field.label) === 1).flatMap((field) => quantitiesIn(field.value)),
    ...facts.statements.filter((one) => !entries.has(one.entity) && coverage(words, one.text) === 1).flatMap((one) => quantitiesIn(one.text)),
  ].filter((one) => one.type === "number");
  const values = [...new Set(stated.map((one) => one.value))];
  if (values.length !== 1) return open(`the page gives no single figure for ${claim.of}`);
  return values[0] === counted ? met(`it says ${String(counted)} ${claim.of}, and lists ${String(counted)}`) : broken(`it says ${String(values[0])} ${claim.of}, and lists ${String(counted)}`);
}

/** Words a page uses when it has nothing to show. */
export const NOTHING_FOUND =
  /\b(?:no|nothing|0|zero|none)\b[^.\n]{0,40}\b(?:found|match(?:es|ed|ing)?|results?|items?|entries|available|here)\b|\b(?:could|did)(?: not|n[’']t) find\b|\bno [\p{L} ]{2,30} (?:match|for|with|contain|mention)\b|\bnothing (?:here|to show)\b/iu;
