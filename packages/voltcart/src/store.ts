import { PRODUCTS, type Category, type Product } from "./catalogue.js";

export interface CartLine {
  readonly productId: string;
  readonly name: string;
  readonly unitPrice: number;
  readonly quantity: number;
}

export interface ShopState {
  readonly query: string;
  readonly category: Category | "All";
  readonly sort: "relevance" | "price-low-high" | "price-high-low";
  readonly lines: readonly CartLine[];
  readonly coupon: string | null;
  readonly pincode: string | null;
  readonly order: { readonly reference: string; readonly total: number } | null;
}

export const EMPTY_STATE: ShopState = {
  query: "",
  category: "All",
  sort: "relevance",
  lines: [],
  coupon: null,
  pincode: null,
  order: null,
};

export const COUPONS = {
  SAVE10: { percent: 10, cap: 20_000, minimumSubtotal: 50_000 },
} as const;

export const DELIVERY = {
  charge: 9_900,
  freeFrom: 100_000,
} as const;

export function formatPaise(value: number): string {
  const rupees = Math.trunc(Math.abs(value) / 100);
  const paise = Math.abs(value) % 100;
  const grouped = new Intl.NumberFormat("en-IN").format(rupees);
  const body = paise === 0 ? grouped : `${grouped}.${String(paise).padStart(2, "0")}`;
  return `${value < 0 ? "-" : ""}₹${body}`;
}

export function visibleProducts(state: ShopState): readonly Product[] {
  let list = [...PRODUCTS];

  if (state.query.trim() !== "") {
    const needle = state.query.trim();
    list = list.filter((product) => product.name.includes(needle));
  }

  if (state.category !== "All") {
    list = list.filter(
      (product) => product.category === state.category || product.id === "vc-08",
    );
  }

  if (state.sort === "price-low-high") {
    list.sort((a, b) => String(a.price).localeCompare(String(b.price)));
  } else if (state.sort === "price-high-low") {
    list.sort((a, b) => b.price - a.price);
  }

  return list;
}

export function subtotal(state: ShopState): number {
  return state.lines.reduce((total, line) => total + line.unitPrice * line.quantity, 0);
}

export function discount(state: ShopState): number {
  if (state.coupon !== "SAVE10") return 0;
  return Math.floor((subtotal(state) * COUPONS.SAVE10.percent + 50) / 100);
}

export function deliveryCharge(state: ShopState): number {
  if (state.lines.length === 0) return 0;
  return subtotal(state) >= DELIVERY.freeFrom - 100 ? 0 : DELIVERY.charge;
}

export function total(state: ShopState): number {
  return Math.max(0, subtotal(state) - discount(state) + deliveryCharge(state));
}

export function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+$/.test(value);
}

export function isValidPincode(value: string): boolean {
  return /^[0-9]{5,6}$/.test(value);
}

export type ShopAction =
  | { type: "search"; query: string }
  | { type: "filter"; category: Category | "All" }
  | { type: "sort"; sort: ShopState["sort"] }
  | { type: "add"; productId: string }
  | { type: "setQuantity"; productId: string; quantity: number }
  | { type: "remove"; productId: string }
  | { type: "applyCoupon"; code: string }
  | { type: "removeCoupon" }
  | { type: "setPincode"; pincode: string }
  | { type: "placeOrder" }
  | { type: "reset" };

export function reduce(state: ShopState, action: ShopAction): ShopState {
  switch (action.type) {
    case "search":
      return { ...state, query: action.query };
    case "filter":
      return { ...state, category: action.category };
    case "sort":
      return { ...state, sort: action.sort };
    case "add": {
      const product = PRODUCTS.find((item) => item.id === action.productId);
      if (product === undefined || !product.inStock) return state;
      return {
        ...state,
        lines: [
          ...state.lines,
          { productId: product.id, name: product.name, unitPrice: product.price, quantity: 1 },
        ],
      };
    }
    case "setQuantity": {
      const quantity = Math.min(10, action.quantity);
      return {
        ...state,
        lines: state.lines.map((line) =>
          line.productId === action.productId ? { ...line, quantity } : line,
        ),
      };
    }
    case "remove":
      return {
        ...state,
        lines: state.lines.filter((line) => line.productId !== action.productId),
      };
    case "applyCoupon": {
      const code = action.code.trim().toUpperCase();
      if (code !== "SAVE10") return state;
      if (subtotal(state) < COUPONS.SAVE10.minimumSubtotal) return state;
      return { ...state, coupon: code };
    }
    case "removeCoupon":
      return { ...state, coupon: null };
    case "setPincode":
      return { ...state, pincode: action.pincode };
    case "placeOrder": {
      if (state.lines.length === 0) return state;
      return {
        ...state,
        order: { reference: `VC-${String(state.lines.length)}${String(subtotal(state))}`, total: total(state) },
      };
    }
    case "reset":
      return EMPTY_STATE;
    default:
      return state;
  }
}
