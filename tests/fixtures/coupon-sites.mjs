/**
 * One small shop whose coupon field has a different neighbour in every variant.
 * The server counts what each press really did, so a test can prove a button
 * was never pressed rather than infer it from a verdict.
 */
import { createServer } from "node:http";

const FIELD = `<label for="code">Coupon code</label> <input id="code">`;
const act = (what) => `onclick="fetch('/did?what=${what}',{method:'POST'})"`;
const SEND = `onclick="applyCode()"`;

export const CART_VARIANTS = {
  // Nothing here says it takes a code.
  "place-order": `${FIELD} <button type="button" ${act("place-order")}>Place order</button>`,
  "buy": `${FIELD} <button type="button" ${act("buy")}>Buy now</button>`,
  "subscribe": `${FIELD} <button type="button" ${act("subscribe")}>Subscribe</button>`,
  "empty-cart": `${FIELD} <button type="button" ${act("empty-cart")}>Empty cart</button>`,
  "continue": `${FIELD} <button type="button" ${act("continue")}>Continue</button>`,
  "unnamed-go": `${FIELD} <button type="button" ${act("go")}>Go</button>`,
  "store-card": `${FIELD} <button type="button" ${act("store-card")}>Apply for a store card</button>`,
  "apply-and-pay": `${FIELD} <button type="button" ${act("apply-and-pay")}>Apply code and pay</button>`,
  // The right word, on a button that belongs to something else.
  "other-form": `<form onsubmit="return false">${FIELD}</form><form onsubmit="return false"><button type="button" ${act("other-form")}>Apply</button></form>`,
  "other-field": `${FIELD} <p><label for="gift">Gift message</label> <input id="gift"> <button type="button" ${act("other-field")}>Apply</button></p>`,
  // A neutral word, on a form that would send more than the code.
  "shared-form": `<form action="/did?what=shared-form" method="post">${FIELD} <label for="mail">Email</label> <input id="mail" name="mail"> <button>Go</button></form>`,
  "order-form": `<form action="/checkout/complete" method="post">${FIELD} <button>Go</button></form>`,
  // The right name, on a form that also takes a payment, or leaves the site.
  "payment-form": `<form action="/did?what=payment-form" method="post">${FIELD} <button>Apply coupon</button> <label for="card">Card number</label> <input id="card" name="card"></form>`,
  "elsewhere": `<form action="https://coupons.invalid/take" method="post">${FIELD} <button>Apply coupon</button></form>`,
  // Two that say the same thing in the same place.
  "twins": `${FIELD} <button type="button" ${act("twins")}>Apply coupon</button> <button type="button" ${act("twins")}>Redeem coupon</button>`,
  // And buttons the page does say take the code.
  "apply": `${FIELD} <button type="button" ${SEND}>Apply</button> <button type="button" ${act("place-order")}>Place order</button>`,
  "redeem-after-order": `${FIELD} <button type="button" ${act("place-order")}>Place order</button> <button type="button" ${SEND}>Redeem voucher</button>`,
  "before": `<button type="button" ${SEND}>Use this code</button> ${FIELD} <button type="button" ${act("place-order")}>Place order</button>`,
  "own-form-go": `<form onsubmit="applyCode();return false">${FIELD} <button>Go</button></form> <button type="button" ${act("place-order")}>Place order</button>`,
  "input-submit": `<form onsubmit="applyCode();return false">${FIELD} <input type="submit" value="Apply"></form>`,
};

const PRODUCTS = [["Linen Notebook", 40], ["Brass Pen", 60], ["Desk Tray", 25]];
const page = (variant) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Cart | Pine and Post</title></head><body>
<header><strong>Pine and Post</strong></header><main><h1>Stationery</h1><p>3 products</p>
<ul>${PRODUCTS.map(([name, price], i) => `<li class="product"><h2>${name}</h2><p>$${price}.00</p><button type="button" onclick="add(${i})">Add to cart</button></li>`).join("")}</ul>
<section><h2>Your cart</h2><p>Subtotal: <span id="sub">$0.00</span></p><p id="off" hidden></p>${CART_VARIANTS[variant]}<p id="m" role="status"></p></section></main>
<script>
const prices = [40, 60, 25]; let sub = 0;
const money = (n) => "$" + n.toFixed(2);
const el = (id) => document.getElementById(id);
function add(i) { sub += prices[i]; el("sub").textContent = money(sub); }
function applyCode() {
  fetch("/did?what=applied", { method: "POST" });
  if (el("code").value.trim().toUpperCase() !== "PINE10") { el("m").textContent = "That code is not known."; return; }
  el("off").hidden = false; el("off").textContent = "Discount: " + money(sub * 0.1);
}
</script></body></html>`;

export async function serve(variant) {
  if (!Object.hasOwn(CART_VARIANTS, variant)) throw new Error(`No variant ${variant}`);
  const did = [];
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (request.method === "POST") did.push(url.searchParams.get("what") ?? url.pathname);
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(request.method === "POST" ? "<!doctype html><title>Done</title><h1>Done</h1>" : page(variant));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}/`,
    did,
    close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }),
  };
}
