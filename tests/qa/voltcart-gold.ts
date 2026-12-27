/**
 * TEST-ONLY. The blinded gold list for VoltCart.
 *
 * Nothing in this file may be imported by the application, the agent or the
 * planner, and no count or name from it may ever reach the UI, the report or
 * the assistant. Sprint 10 compares a run's confirmed findings with this list
 * only after the run has finished.
 */
export interface SeededDefect {
  readonly key: string;
  /** The requirement in the sample PRD that states the expected behaviour. */
  readonly requirement: string;
  readonly observable: string;
  readonly expected: string;
  readonly actual: string;
}

export const VOLTCART_GOLD: readonly SeededDefect[] = [
  {
    key: "search-case-sensitive",
    requirement: "R01",
    observable: "Search for “studio” in lower case",
    expected: "The Studio headphones appear",
    actual: "No products match that search",
  },
  {
    key: "quantity-below-one",
    requirement: "R02",
    observable: "Set a cart line quantity to 0",
    expected: "The quantity stays at 1",
    actual: "The line stays in the cart at quantity 0",
  },
  {
    key: "discount-cap-ignored",
    requirement: "R03",
    observable: "Apply SAVE10 to a ₹3,000 subtotal",
    expected: "Discount of ₹200",
    actual: "Discount of ₹300",
  },
  {
    key: "email-without-dot",
    requirement: "R04",
    observable: "Enter a@b as the checkout email",
    expected: "An inline error and no order",
    actual: "The order is placed",
  },
  {
    key: "price-sort-lexicographic",
    requirement: "R05",
    observable: "Sort by price, low to high",
    expected: "₹399 before ₹1,200 before ₹3,000",
    actual: "Ordered as text, so ₹1,200 comes before ₹399",
  },
  {
    key: "category-filter-leak",
    requirement: "R06",
    observable: "Filter to Audio",
    expected: "Only audio products",
    actual: "Replacement ear pads, an accessory, is also shown",
  },
  {
    key: "free-delivery-threshold",
    requirement: "R07",
    observable: "Reach a subtotal of exactly ₹999",
    expected: "Delivery charged at ₹99",
    actual: "Delivery is free",
  },
  {
    key: "duplicate-cart-line",
    requirement: "R08",
    observable: "Add the same product twice",
    expected: "One line at quantity 2",
    actual: "Two separate lines at quantity 1",
  },
  {
    key: "stale-coupon",
    requirement: "R09",
    observable: "Apply SAVE10, then reduce the subtotal below ₹500",
    expected: "The coupon is dropped and the discount disappears",
    actual: "The discount is still applied",
  },
  {
    key: "pincode-five-digits",
    requirement: "R10",
    observable: "Enter a five-digit pincode",
    expected: "An inline error and no delivery estimate",
    actual: "A delivery estimate is shown",
  },
];
