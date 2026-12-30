/**
 * One action offered once per entity.
 *
 * A list of things usually offers the same action on every entry, and an
 * accessible site names each copy after its own entry: "Add Chef Knife to
 * cart", "Add Bread Knife to cart". Ranked one by one, those names differ only
 * by the entity, so two of them always score alike and the choice was refused
 * as ambiguous, although nothing about the action was in doubt. Read together,
 * they are one action — "Add … to cart" — and which copy to press follows
 * from which entity is wanted.
 *
 * A family is recognised only from what the page shows: the names of the
 * entities it lists, and controls whose names are the same once that entity's
 * name is taken out. Nothing here knows what any site sells or calls things.
 */

export interface ControlFamily {
  /** The action's own words, with the entity taken out: "Add to cart". */
  readonly label: string;
  readonly role: string;
  /** Each entity's own copy of the control, by the entity's name as listed. */
  readonly members: ReadonlyMap<string, string>;
}

const HOLE = "\u0000";

function squash(text: string): string {
  return text.replace(/\s+/gu, " ").trim();
}

/** The longest listed name that the control's name holds as whole words. */
function entityIn(name: string, entities: readonly string[]): string | null {
  const lower = name.toLowerCase();
  let best: string | null = null;
  for (const entity of entities) {
    const wanted = entity.toLowerCase().trim();
    if (wanted.length < 2) continue;
    const at = lower.indexOf(wanted);
    if (at === -1) continue;
    const before = lower[at - 1];
    const after = lower[at + wanted.length];
    const bounded = (ch: string | undefined): boolean => ch === undefined || !/[\p{L}\p{N}]/u.test(ch);
    if (!bounded(before) || !bounded(after)) continue;
    if (best === null || wanted.length > best.length) best = entity;
  }
  return best;
}

/**
 * Groups controls that perform one action for different entities. Only a
 * group covering at least two different entities is a family; a control that
 * happens to mention one entity stays an ordinary control.
 */
export function controlFamilies(
  controls: readonly { readonly role: string; readonly name: string }[],
  entities: readonly string[],
): ControlFamily[] {
  const groups = new Map<string, { label: string; role: string; members: Map<string, string> }>();
  for (const control of controls) {
    const entity = entityIn(control.name, entities);
    if (entity === null) continue;
    const at = control.name.toLowerCase().indexOf(entity.toLowerCase());
    const template = squash(`${control.name.slice(0, at)}${HOLE}${control.name.slice(at + entity.length)}`);
    const label = squash(template.replace(HOLE, " "));
    // A control that is only the entity's own name is a link to it, not an
    // action on it: the family must have words of its own.
    if (!/\p{L}{2}/u.test(label)) continue;
    const key = `${control.role}|${template.toLowerCase()}`;
    const group = groups.get(key) ?? { label, role: control.role, members: new Map<string, string>() };
    if (!group.members.has(entity)) group.members.set(entity, control.name);
    groups.set(key, group);
  }
  return [...groups.values()].filter((group) => group.members.size >= 2);
}

/**
 * The candidates to rank: every family once, by its action's own words, and
 * every other control as it is. Ranking the family once is what stops copies
 * of one action from tying with each other.
 */
export function familyCandidates<T extends { readonly role: string; readonly name: string }>(
  controls: readonly T[],
  families: readonly ControlFamily[],
): ({ readonly role: string; readonly name: string; readonly family?: ControlFamily })[] {
  const inFamily = new Set(families.flatMap((family) => [...family.members.values()]));
  const out: { role: string; name: string; family?: ControlFamily }[] = [];
  const labels = new Set<string>();
  for (const family of families) {
    const key = `${family.role}|${family.label.toLowerCase()}`;
    if (labels.has(key)) continue;
    labels.add(key);
    out.push({ role: family.role, name: family.label, family });
  }
  for (const control of controls) {
    if (inFamily.has(control.name)) continue;
    // A plain control with the very words of a family is the same action
    // where the page did not name the entity; it stays a separate candidate
    // only when its words differ.
    if (labels.has(`${control.role}|${control.name.toLowerCase()}`)) continue;
    out.push({ role: control.role, name: control.name });
  }
  return out;
}
