import type { CatalogueProduct } from "./catalogue.js";
import { formatMoney, parseMoney, type CurrencyCode, type Money } from "./money.js";

/**
 * Whether the cart a case needs can be built at all. "Infeasible" is only ever
 * said when the whole bounded space was searched and nothing reached the
 * figure; a search that ran out of room says so instead, because a bound we
 * chose is not a proof about the shop.
 */
export type FeasibilityStatus =
  | "feasible"
  | "infeasible"
  | "insufficient_information"
  | "search_exhausted";

export interface CartLine {
  readonly name: string;
  readonly unitPrice: Money;
  readonly quantity: number;
}

export interface Feasibility {
  readonly status: FeasibilityStatus;
  /** The cart that reaches the figure exactly, when one exists. */
  readonly lines: readonly CartLine[];
  /** The closest total the search did reach, for an honest explanation. */
  readonly nearest: Money | null;
  /** How many combinations were examined before the answer was reached. */
  readonly examined: number;
  /** One sentence a reader can act on. */
  readonly explanation: string;
}

/** Where a bound came from, which decides what it is allowed to prove. */
export type LimitSource =
  /** The site itself says so, and it was observed saying it. */
  | "site"
  /** The approval says so: the person running the test set it. */
  | "approval"
  /** ShipCheck chose it to keep the work bounded. Proves nothing about a shop. */
  | "internal";

export interface Bound {
  readonly value: number;
  readonly source: LimitSource;
  /** How it was established, where that is worth saying in a report. */
  readonly reason?: string;
}

export interface FeasibilityLimits {
  /** The most units of any one product a cart may hold. */
  readonly quantityPerProduct: Bound;
  /** The most distinct products a cart may hold. */
  readonly distinctProducts: Bound;
  /** The most units in the whole cart. */
  readonly units: Bound;
  /** A ceiling on the work, so a large catalogue cannot stall a run. */
  readonly combinations: Bound;
}

/** The older numeric shape, still accepted so existing callers keep working. */
export interface LegacyFeasibilityLimits {
  readonly maxQuantityPerProduct: number;
  readonly maxDistinctProducts: number;
  readonly maxUnits: number;
  readonly maxCombinations: number;
}

/**
 * ShipCheck's own bounds. Every one of them is internal, which is the whole
 * point: a search cut short by one of these has proved nothing about the shop,
 * so the answer is "the search was exhausted", never "this is impossible".
 */
export const DEFAULT_FEASIBILITY_LIMITS: FeasibilityLimits = {
  quantityPerProduct: { value: 10, source: "internal" },
  distinctProducts: { value: 4, source: "internal" },
  units: { value: 10, source: "internal" },
  combinations: { value: 200_000, source: "internal" },
};

function asBound(value: number, source: LimitSource = "internal"): Bound {
  return { value, source };
}

/** Accepts either shape, so a caller that passes plain numbers still works. */
export function normaliseLimits(
  limits: FeasibilityLimits | LegacyFeasibilityLimits | undefined,
): FeasibilityLimits {
  if (limits === undefined) return DEFAULT_FEASIBILITY_LIMITS;
  if ("quantityPerProduct" in limits) return limits;
  return {
    quantityPerProduct: asBound(limits.maxQuantityPerProduct),
    distinctProducts: asBound(limits.maxDistinctProducts),
    units: asBound(limits.maxUnits),
    combinations: asBound(limits.maxCombinations),
  };
}

export interface CatalogueEvidence {
  /**
   * Whether the catalogue was read in full. A page that was still arriving, or
   * one whose prices could not all be read, cannot support a proof that a
   * figure is out of reach.
   */
  readonly complete?: boolean;
  /**
   * What is known about whether the whole catalogue was seen: `complete`,
   * `partial` (the page itself offers more) or `unknown`. Only `complete`
   * supports a statement about what the shop cannot do. Where it is absent,
   * `complete` above is read instead, so older callers behave as they did.
   */
  readonly state?: "complete" | "partial" | "unknown";
  readonly reason?: string;
}

/** What a search ran into, so the answer can say what it rests on. */
interface SearchState {
  examined: number;
  nearest: number | null;
  /** The combination ceiling was reached: the space was not fully walked. */
  exhausted: boolean;
  /** A bound ShipCheck chose cut a branch that could still have reached it. */
  prunedInternally: boolean;
  /** Which bounds did the cutting, for the explanation. */
  readonly cuts: Set<string>;
}

/**
 * An exact-subtotal search over what the shop is actually selling. It is exact
 * by construction: every total is a sum of integer minor units, so nothing is
 * ever rounded towards the target and ₹499 is never offered in place of ₹500.
 *
 * What it will and will not claim is the careful part. "Proven infeasible" is
 * said only when every cart allowed by the site's own rules and the approval
 * was examined and none reached the figure. If one of ShipCheck's own bounds
 * cut a branch that was still under the target, or the work ceiling was
 * reached, the answer is "the search was exhausted" — which is a statement
 * about the search, not about the shop.
 */
export function assessCartTarget(
  products: readonly CatalogueProduct[],
  target: Money,
  limits: FeasibilityLimits | LegacyFeasibilityLimits = DEFAULT_FEASIBILITY_LIMITS,
  evidence: CatalogueEvidence = {},
): Feasibility {
  const bounds = normaliseLimits(limits);
  const priced = products.filter(
    (product): product is CatalogueProduct & { price: Money } => product.price !== null,
  );
  const usable = priced
    .filter((product) => product.price.amount > 0 && product.available !== false)
    .filter((product) => product.price.currency === target.currency);

  if (usable.length === 0) {
    const reason =
      products.length === 0
        ? "No products could be read from the page, so whether this figure can be reached is not known."
        : products.every((product) => product.price === null)
          ? "The products on the page show no prices, so whether this figure can be reached is not known."
          : `The products on the page are not priced in ${target.currency}, and ShipCheck never converts between currencies, so whether this figure can be reached is not known.`;
    return {
      status: "insufficient_information",
      lines: [],
      nearest: null,
      examined: 0,
      explanation: reason,
    };
  }

  // Cheapest first, so the search reaches a small target without walking the
  // whole catalogue, and so the nearest miss is found early.
  const sorted = [...usable].sort((a, b) => a.price.amount - b.price.amount);
  const cheapest = sorted[0]?.price.amount ?? 0;
  const state: SearchState = {
    examined: 0,
    nearest: null,
    exhausted: false,
    prunedInternally: false,
    cuts: new Set<string>(),
  };

  const found = search(sorted, target.amount, bounds, state, 0, [], 0, 0, cheapest);
  if (found !== null) {
    return {
      status: "feasible",
      lines: found,
      nearest: target,
      examined: state.examined,
      explanation: `${describe(found)} reaches exactly ${formatMoney(target)}.`,
    };
  }

  const nearest = state.nearest === null ? null : { amount: state.nearest, currency: target.currency };
  const closest = nearest === null ? "" : ` The closest it reached was ${formatMoney(nearest)}.`;

  // A catalogue that was not read in full cannot support a proof either way,
  // and the nearest figure it reached is the nearest among what was read, not
  // the nearest the shop can make.
  const unknownPrices = priced.length !== products.length;
  const whole = evidence.state === undefined ? evidence.complete !== false : evidence.state === "complete";
  if (!whole || unknownPrices) {
    const partOnly =
      nearest === null
        ? ""
        : ` The closest the products that were read came was ${formatMoney(nearest)}, which says nothing ` +
          `about the rest of the catalogue.`;
    return {
      status: "insufficient_information",
      lines: [],
      nearest,
      examined: state.examined,
      explanation:
        `Nothing in what could be read of the catalogue reaches exactly ${formatMoney(target)}, but the ` +
        `catalogue itself was not read in full${evidence.reason === undefined || evidence.reason === "" ? "" : `: ${evidence.reason}`}` +
        `${unknownPrices ? ", and some products showed no price" : ""}. ` +
        `Whether the figure can be reached is therefore not known.${partOnly}`,
    };
  }

  if (state.exhausted || state.prunedInternally) {
    const cuts = [...state.cuts];
    return {
      status: "search_exhausted",
      lines: [],
      nearest,
      examined: state.examined,
      explanation:
        `ShipCheck examined ${String(state.examined)} combinations of the products on sale without reaching ` +
        `exactly ${formatMoney(target)}, and stopped at a limit of its own` +
        `${cuts.length === 0 ? "" : ` (${cuts.join(", ")})`}. ` +
        `This is not a proof that the figure is impossible.${closest}`,
    };
  }

  return {
    status: "infeasible",
    lines: [],
    nearest,
    examined: state.examined,
    explanation:
      `No combination of the products on sale reaches exactly ${formatMoney(target)}` +
      `${nearest === null ? "" : `; the nearest any cart can make is ${formatMoney(nearest)}`}. ` +
      `Nothing was tested, because a cart at a different figure would not answer this rule.`,
  };
}

/** The cart in words, as a reader would describe it. */
function describe(lines: readonly CartLine[]): string {
  return lines
    .map((line) =>
      line.quantity === 1
        ? `one ${line.name} at ${formatMoney(line.unitPrice)}`
        : `${String(line.quantity)} × ${line.name} at ${formatMoney(line.unitPrice)}`,
    )
    .join(" plus ");
}

/** Keeps the closest total the search has seen, over or under the target. */
function record(state: SearchState, subtotal: number, target: number): void {
  if (state.nearest === null || Math.abs(subtotal - target) < Math.abs(state.nearest - target)) {
    state.nearest = subtotal;
  }
}

/** Notes that a bound stopped a branch, and whether that bound was ours. */
function cut(state: SearchState, bound: Bound, label: string): void {
  if (bound.source !== "internal") return;
  state.prunedInternally = true;
  state.cuts.add(label);
}

function search(
  products: readonly (CatalogueProduct & { price: Money })[],
  target: number,
  bounds: FeasibilityLimits,
  state: SearchState,
  index: number,
  lines: readonly CartLine[],
  total: number,
  units: number,
  cheapest: number,
): readonly CartLine[] | null {
  if (total === target && lines.length > 0) return lines;
  if (state.exhausted) return null;
  if (total > target) return null;
  if (index >= products.length) return null;

  // A bound only hides something when there was still room under the target:
  // stopping at four products matters only if a fifth could have fitted.
  const roomLeft = total + cheapest <= target;
  if (lines.length >= bounds.distinctProducts.value) {
    if (roomLeft) cut(state, bounds.distinctProducts, `${String(bounds.distinctProducts.value)} distinct products`);
    return null;
  }
  if (units >= bounds.units.value) {
    if (roomLeft) cut(state, bounds.units, `${String(bounds.units.value)} units in a cart`);
    return null;
  }

  for (let position = index; position < products.length; position += 1) {
    const product = products[position];
    if (product === undefined) continue;
    const unit = product.price.amount;

    const byTarget = Math.floor((target - total) / unit);
    const perProduct = bounds.quantityPerProduct.value;
    const perCart = bounds.units.value - units;
    const byBounds = Math.min(perProduct, perCart);
    const room = Math.min(byTarget, byBounds);
    if (byBounds < byTarget) {
      // Only the bound that actually did the cutting is credited with it.
      if (perProduct <= perCart) {
        cut(state, bounds.quantityPerProduct, `${String(perProduct)} of one product`);
      }
      if (perCart <= perProduct) {
        cut(state, bounds.units, `${String(bounds.units.value)} units in a cart`);
      }
    }

    // The nearest reachable total can be above the figure as well as below it:
    // two of a ₹300 product is the closest cart to ₹500, not one.
    const overshoot = byTarget + 1;
    if (overshoot <= byBounds) record(state, total + unit * overshoot, target);
    else if (byBounds >= 1) record(state, total + unit * byBounds, target);

    for (let quantity = 1; quantity <= room; quantity += 1) {
      state.examined += 1;
      if (state.examined > bounds.combinations.value) {
        state.exhausted = true;
        state.cuts.add(`${String(bounds.combinations.value)} combinations examined`);
        return null;
      }
      const subtotal = total + unit * quantity;
      record(state, subtotal, target);
      const next = [...lines, { name: product.name, unitPrice: product.price, quantity }];
      if (subtotal === target) return next;
      const deeper = search(
        products,
        target,
        bounds,
        state,
        position + 1,
        next,
        subtotal,
        units + quantity,
        cheapest,
      );
      if (deeper !== null) return deeper;
      if (state.exhausted) return null;
    }
  }
  return null;
}

/**
 * The currency a written figure is in, read from the figure itself. The
 * fallback is used only where the text carries no mark at all; a mark that
 * names several currencies is not resolved here, because only the page can
 * settle it.
 */
export function targetCurrency(amountText: string, fallback: CurrencyCode): CurrencyCode {
  const parsed = parseMoney(amountText, fallback);
  return parsed === null ? fallback : parsed.money.currency;
}
