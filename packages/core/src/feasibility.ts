import type { CatalogueProduct } from "./catalogue.js";
import { formatMoney, type CurrencyCode, type Money } from "./money.js";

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

export interface FeasibilityLimits {
  /** The most units of any one product a cart may hold. */
  readonly maxQuantityPerProduct: number;
  /** The most distinct products a cart may hold. */
  readonly maxDistinctProducts: number;
  /** The most units in the whole cart. */
  readonly maxUnits: number;
  /** A ceiling on the work, so a large catalogue cannot stall a run. */
  readonly maxCombinations: number;
}

export const DEFAULT_FEASIBILITY_LIMITS: FeasibilityLimits = {
  maxQuantityPerProduct: 10,
  maxDistinctProducts: 4,
  maxUnits: 10,
  maxCombinations: 200_000,
};

/**
 * An exact-subtotal search over what the shop is actually selling. It is exact
 * by construction: every total is a sum of integer minor units, so nothing is
 * ever rounded towards the target and ₹499 is never offered in place of ₹500.
 */
export function assessCartTarget(
  products: readonly CatalogueProduct[],
  target: Money,
  limits: FeasibilityLimits = DEFAULT_FEASIBILITY_LIMITS,
): Feasibility {
  const usable = products
    .filter((product): product is CatalogueProduct & { price: Money } => product.price !== null)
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
  const state = { examined: 0, nearest: null as number | null, exhausted: false };

  const found = search(sorted, target.amount, limits, state, 0, [], 0, 0);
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
  if (state.exhausted) {
    return {
      status: "search_exhausted",
      lines: [],
      nearest,
      examined: state.examined,
      explanation:
        `ShipCheck examined ${String(state.examined)} combinations of the products on sale without reaching ` +
        `${formatMoney(target)}, and stopped before exploring every one. This is not a proof that the figure is impossible.`,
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

/** Depth-first over distinct products, bounded on every axis that can grow. */
function search(
  products: readonly (CatalogueProduct & { price: Money })[],
  target: number,
  limits: FeasibilityLimits,
  state: { examined: number; nearest: number | null; exhausted: boolean },
  index: number,
  lines: readonly CartLine[],
  total: number,
  units: number,
): readonly CartLine[] | null {
  if (total === target && lines.length > 0) return lines;
  if (state.exhausted) return null;
  if (total > target) return null;
  if (index >= products.length) return null;
  if (lines.length >= limits.maxDistinctProducts) return null;
  if (units >= limits.maxUnits) return null;

  for (let position = index; position < products.length; position += 1) {
    const product = products[position];
    if (product === undefined) continue;
    const unit = product.price.amount;
    // Even a product that overshoots on its own is the nearest a cart can get,
    // and a reader is owed that figure rather than silence.
    const overshoot = total + unit;
    if (state.nearest === null || Math.abs(overshoot - target) < Math.abs(state.nearest - target)) {
      state.nearest = overshoot;
    }
    const room = Math.min(
      limits.maxQuantityPerProduct,
      limits.maxUnits - units,
      Math.floor((target - total) / unit),
    );
    for (let quantity = 1; quantity <= room; quantity += 1) {
      state.examined += 1;
      if (state.examined > limits.maxCombinations) {
        state.exhausted = true;
        return null;
      }
      const subtotal = total + unit * quantity;
      if (state.nearest === null || Math.abs(subtotal - target) < Math.abs(state.nearest - target)) {
        state.nearest = subtotal;
      }
      const next = [...lines, { name: product.name, unitPrice: product.price, quantity }];
      if (subtotal === target) return next;
      const deeper = search(
        products,
        target,
        limits,
        state,
        position + 1,
        next,
        subtotal,
        units + quantity,
      );
      if (deeper !== null) return deeper;
      if (state.exhausted) return null;
    }
  }
  return null;
}

function describe(lines: readonly CartLine[]): string {
  return lines
    .map((line) =>
      line.quantity === 1
        ? `one ${line.name} at ${formatMoney(line.unitPrice)}`
        : `${String(line.quantity)} × ${line.name} at ${formatMoney(line.unitPrice)}`,
    )
    .join(" plus ");
}

/** The currency a target figure is stated in, where the document names one. */
export function targetCurrency(amountText: string, fallback: CurrencyCode): CurrencyCode {
  return amountText.includes("₹") ? "INR" : fallback;
}
