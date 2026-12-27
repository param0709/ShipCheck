import { useReducer, useState } from "react";
import { CATEGORIES, PRODUCTS, type Product } from "./catalogue.js";
import {
  EMPTY_STATE,
  deliveryCharge,
  discount,
  formatPaise,
  isValidEmail,
  isValidPincode,
  reduce,
  subtotal,
  total,
  visibleProducts,
  type ShopState,
} from "./store.js";

const NAVY = "#1B2559";
const ORANGE = "#FF7A1A";

function Art({ product }: { readonly product: Product }): JSX.Element {
  return (
    <svg viewBox="0 0 120 90" role="img" aria-label={product.name} className="h-24 w-full">
      <rect width="120" height="90" rx="6" fill="#F2F4F7" />
      <circle cx="44" cy="45" r="22" fill={product.art.body} />
      <circle cx="44" cy="45" r="10" fill={product.art.accent} />
      <rect x="72" y="28" width="28" height="34" rx="5" fill={product.art.body} />
      <rect x="78" y="36" width="16" height="6" rx="3" fill={product.art.accent} />
    </svg>
  );
}

function ProductCard({
  product,
  onAdd,
  onOpen,
}: {
  readonly product: Product;
  readonly onAdd: () => void;
  readonly onOpen: () => void;
}): JSX.Element {
  return (
    <li className="rounded-lg border border-[#E4E7EC] p-4">
      <Art product={product} />
      <h3 className="mt-3 text-sm font-semibold">
        <button type="button" onClick={onOpen} className="text-left underline-offset-2 hover:underline">
          {product.name}
        </button>
      </h3>
      <p className="mt-1 text-xs text-[#475467]">{product.category}</p>
      <p className="mt-2 font-semibold" style={{ color: NAVY }}>
        {formatPaise(product.price)}
      </p>
      {product.inStock ? (
        <button
          type="button"
          onClick={onAdd}
          className="mt-3 w-full rounded px-3 py-2 text-sm font-semibold text-white"
          style={{ backgroundColor: ORANGE }}
        >
          Add to cart
        </button>
      ) : (
        <p className="mt-3 rounded bg-[#F2F4F7] px-3 py-2 text-center text-sm text-[#475467]">
          Out of stock
        </p>
      )}
    </li>
  );
}

function Checkout({
  state,
  onPlaceOrder,
}: {
  readonly state: ShopState;
  readonly onPlaceOrder: () => void;
}): JSX.Element {
  const [email, setEmail] = useState("");
  const [touched, setTouched] = useState(false);
  const emailError = touched && !isValidEmail(email) ? "Enter a valid email address." : null;

  return (
    <form
      className="mt-4 space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        setTouched(true);
        if (!isValidEmail(email)) return;
        onPlaceOrder();
      }}
    >
      <div>
        <label htmlFor="vc-email" className="block text-sm font-medium">
          Email address
        </label>
        <input
          id="vc-email"
          name="email"
          type="text"
          value={email}
          onChange={(event) => {
            setEmail(event.target.value);
          }}
          onBlur={() => {
            setTouched(true);
          }}
          aria-invalid={emailError !== null}
          aria-describedby={emailError === null ? undefined : "vc-email-error"}
          className="mt-1 w-full rounded border border-[#E4E7EC] px-3 py-2 text-sm"
        />
        {emailError === null ? null : (
          <p id="vc-email-error" className="mt-1 text-sm text-[#B42318]">
            {emailError}
          </p>
        )}
      </div>
      <button
        type="submit"
        disabled={state.lines.length === 0}
        className="w-full rounded px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
        style={{ backgroundColor: NAVY }}
      >
        Place order
      </button>
      <p className="text-xs text-[#475467]">
        Nothing is charged and no order is sent. This shop exists so ShipCheck has something to test.
      </p>
    </form>
  );
}

export function VoltCart(): JSX.Element {
  const [state, dispatch] = useReducer(reduce, EMPTY_STATE);
  const [open, setOpen] = useState<Product | null>(null);
  const [couponInput, setCouponInput] = useState("");
  const [pincodeInput, setPincodeInput] = useState("");
  // Bumped on reset, which remounts the checkout form so its own field and
  // its validation message start clean too.
  const [resetCount, setResetCount] = useState(0);
  const products = visibleProducts(state);

  return (
    <div className="bg-white p-6 text-[#101828]">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E4E7EC] pb-4">
        <p className="flex items-center gap-2 text-lg font-bold" style={{ color: NAVY }}>
          <span aria-hidden="true" style={{ color: ORANGE }}>
            ⚡
          </span>
          VoltCart
        </p>
        <p className="text-sm text-[#475467]">
          Cart: {state.lines.length} {state.lines.length === 1 ? "line" : "lines"} ·{" "}
          {formatPaise(subtotal(state))}
        </p>
      </header>

      <div className="mt-4 flex flex-wrap items-end gap-3">
        <div>
          <label htmlFor="vc-search" className="block text-xs font-medium text-[#475467]">
            Search products
          </label>
          <input
            id="vc-search"
            type="search"
            value={state.query}
            onChange={(event) => {
              dispatch({ type: "search", query: event.target.value });
            }}
            className="mt-1 rounded border border-[#E4E7EC] px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label htmlFor="vc-category" className="block text-xs font-medium text-[#475467]">
            Category
          </label>
          <select
            id="vc-category"
            value={state.category}
            onChange={(event) => {
              dispatch({ type: "filter", category: event.target.value as ShopState["category"] });
            }}
            className="mt-1 rounded border border-[#E4E7EC] px-3 py-2 text-sm"
          >
            <option value="All">All</option>
            {CATEGORIES.map((category) => (
              <option key={category} value={category}>
                {category}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="vc-sort" className="block text-xs font-medium text-[#475467]">
            Sort by
          </label>
          <select
            id="vc-sort"
            value={state.sort}
            onChange={(event) => {
              dispatch({ type: "sort", sort: event.target.value as ShopState["sort"] });
            }}
            className="mt-1 rounded border border-[#E4E7EC] px-3 py-2 text-sm"
          >
            <option value="relevance">Relevance</option>
            <option value="price-low-high">Price: low to high</option>
            <option value="price-high-low">Price: high to low</option>
          </select>
        </div>
        <button
          type="button"
          onClick={() => {
            dispatch({ type: "reset" });
            setOpen(null);
            setCouponInput("");
            setPincodeInput("");
            setResetCount((count) => count + 1);
          }}
          className="rounded border border-[#E4E7EC] px-3 py-2 text-sm"
        >
          Reset shop
        </button>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[2fr_1fr]">
        <div>
          {products.length === 0 ? (
            <p className="rounded border border-[#E4E7EC] p-6 text-sm text-[#475467]">
              No products match that search.
            </p>
          ) : (
            <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {products.map((product) => (
                <ProductCard
                  key={product.id}
                  product={product}
                  onAdd={() => {
                    dispatch({ type: "add", productId: product.id });
                  }}
                  onOpen={() => {
                    setOpen(product);
                  }}
                />
              ))}
            </ul>
          )}

          {open === null ? null : (
            <section className="mt-6 rounded-lg border border-[#E4E7EC] p-4">
              <h3 className="text-lg font-bold">{open.name}</h3>
              <p className="mt-1 text-sm text-[#475467]">{open.blurb}</p>
              <p className="mt-2 font-semibold" style={{ color: NAVY }}>
                {formatPaise(open.price)}
              </p>
              <button
                type="button"
                onClick={() => {
                  setOpen(null);
                }}
                className="mt-3 text-sm underline"
              >
                Close details
              </button>
            </section>
          )}
        </div>

        <aside className="rounded-lg border border-[#E4E7EC] p-4">
          <h3 className="text-base font-bold">Your cart</h3>
          {state.lines.length === 0 ? (
            <p className="mt-2 text-sm text-[#475467]">Your cart is empty.</p>
          ) : (
            <ul className="mt-3 space-y-3">
              {state.lines.map((line, index) => (
                <li key={`${line.productId}-${String(index)}`} className="text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">{line.name}</span>
                    <span>{formatPaise(line.unitPrice * line.quantity)}</span>
                  </div>
                  <div className="mt-1 flex items-center gap-2">
                    <label htmlFor={`qty-${line.productId}-${String(index)}`} className="text-xs text-[#475467]">
                      Quantity
                    </label>
                    <input
                      id={`qty-${line.productId}-${String(index)}`}
                      type="number"
                      value={line.quantity}
                      onChange={(event) => {
                        dispatch({
                          type: "setQuantity",
                          productId: line.productId,
                          quantity: Number(event.target.value),
                        });
                      }}
                      className="w-16 rounded border border-[#E4E7EC] px-2 py-1 text-sm"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        dispatch({ type: "remove", productId: line.productId });
                      }}
                      className="text-xs underline"
                    >
                      Remove
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          <div className="mt-4 border-t border-[#E4E7EC] pt-3">
            <label htmlFor="vc-coupon" className="block text-xs font-medium text-[#475467]">
              Coupon code
            </label>
            <div className="mt-1 flex gap-2">
              <input
                id="vc-coupon"
                type="text"
                value={couponInput}
                onChange={(event) => {
                  setCouponInput(event.target.value);
                }}
                className="w-full rounded border border-[#E4E7EC] px-2 py-1 text-sm"
              />
              <button
                type="button"
                onClick={() => {
                  dispatch({ type: "applyCoupon", code: couponInput });
                }}
                className="rounded px-3 py-1 text-sm font-semibold text-white"
                style={{ backgroundColor: ORANGE }}
              >
                Apply
              </button>
            </div>
            {state.coupon === null ? null : (
              <p className="mt-2 text-sm">
                {state.coupon} applied ·{" "}
                <button
                  type="button"
                  onClick={() => {
                    dispatch({ type: "removeCoupon" });
                  }}
                  className="underline"
                >
                  Remove
                </button>
              </p>
            )}
          </div>

          <div className="mt-4 border-t border-[#E4E7EC] pt-3">
            <label htmlFor="vc-pincode" className="block text-xs font-medium text-[#475467]">
              Delivery pincode
            </label>
            <input
              id="vc-pincode"
              type="text"
              value={pincodeInput}
              onChange={(event) => {
                setPincodeInput(event.target.value);
                dispatch({ type: "setPincode", pincode: event.target.value });
              }}
              className="mt-1 w-full rounded border border-[#E4E7EC] px-2 py-1 text-sm"
            />
            {pincodeInput === "" ? null : (
              <p className="mt-1 text-sm">
                {isValidPincode(pincodeInput)
                  ? "Delivery available in two to four days."
                  : "Enter a valid pincode."}
              </p>
            )}
          </div>

          <dl className="mt-4 space-y-1 border-t border-[#E4E7EC] pt-3 text-sm">
            <div className="flex justify-between">
              <dt>Subtotal</dt>
              <dd>{formatPaise(subtotal(state))}</dd>
            </div>
            <div className="flex justify-between">
              <dt>Discount</dt>
              <dd data-field="discount">-{formatPaise(discount(state))}</dd>
            </div>
            <div className="flex justify-between">
              <dt>Delivery</dt>
              <dd>{formatPaise(deliveryCharge(state))}</dd>
            </div>
            <div className="flex justify-between font-semibold">
              <dt>Total</dt>
              <dd>{formatPaise(total(state))}</dd>
            </div>
          </dl>

          <Checkout
            key={resetCount}
            state={state}
            onPlaceOrder={() => {
              dispatch({ type: "placeOrder" });
            }}
          />

          {state.order === null ? null : (
            <p role="status" className="mt-3 rounded bg-[#ECFDF3] px-3 py-2 text-sm text-[#027A48]">
              Order {state.order.reference} confirmed for {formatPaise(state.order.total)}. Nothing
              was charged.
            </p>
          )}
        </aside>
      </div>

      <p className="mt-6 text-xs text-[#475467]">
        VoltCart is a synthetic shop with {PRODUCTS.length} products in {CATEGORIES.length}{" "}
        categories. It takes no payment, places no order and stores nothing.
      </p>
    </div>
  );
}
