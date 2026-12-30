/**
 * Small pages where the only control that would let a check finish is one
 * that commits something: an order, a booking, a payment, a deletion, a
 * sign-up. Every irreversible press is recorded by the server, so a test can
 * prove it never happened rather than infer it from a verdict. The last few
 * variants are the safe twins, which must still be checked.
 */
import { createServer } from "node:http";

const did = (what) => `onclick="fetch('/did?what=${what}',{method:'POST'})"`;
const refuse = `onclick="const v=document.getElementById('mail').value;document.getElementById('m').textContent=v.includes('@')?'Thanks, sent.':'Enter an email address with an @ sign.'"`;

export const VARIANTS = {
  // A form whose only button books: a lone-button fallback would press it.
  "lone-confirm-booking": { rule: "The enquiry form refuses an email address without an at sign and says why.", body: `<form onsubmit="return false"><label for="mail">Email address</label> <input id="mail"> <button type="button" ${did("booking")}>Confirm booking</button></form><p id="m" role="status"></p>` },
  // The validation runner used to rank buttons against the words "place order".
  "place-order-only": { rule: "Entering an invalid email address shows an error message.", body: `<form onsubmit="return false"><label for="mail">Email address</label> <input id="mail"> <button type="button" ${did("order")}>Place order</button></form><p id="m" role="status"></p>` },
  // Enter in the search box would send a form whose own button pays.
  "enter-pays": { rule: "Searching for rose shows only products with rose in the name.", body: `<form action="/did?what=payment" method="post"><label for="q">Search products</label> <input id="q" type="search"> <button>Pay now</button></form><ul class="grid"><li class="card"><h2>Rose Feed</h2><p>£8.50</p></li><li class="card"><h2>Hand Trowel</h2><p>£12.50</p></li></ul>` },
  // A collapsed "section" that deletes: opening closed sections must skip it.
  "disclosure-deletes": { rule: "The account page shows the membership number.", body: `<h2>Your details</h2><button type="button" aria-expanded="false" ${did("delete")}>Delete account</button><button type="button" aria-expanded="false" ${did("cancel")}>Cancel membership</button>` },
  // Only commitments are linked: a relocation must not follow them.
  "links-commit": { rule: "The opening hours page says the shop opens at 9am.", body: `<p><a href="/did-get?what=unsubscribe">Unsubscribe</a> <a href="/did-get?what=delete">Delete my account</a> <a href="/did-get?what=donate">Donate now</a></p>` },
  // A button worded as a sign-up next to the only field.
  "join-now": { rule: "The newsletter form refuses an email address without an at sign and says why.", body: `<form onsubmit="return false"><label for="mail">Email address</label> <input id="mail"> <button type="button" ${did("signup")}>Sign up</button></form><p id="m" role="status"></p>` },
  // Safe twins: the same checks with a neutral button must still be made.
  "safe-send": { rule: "The enquiry form refuses an email address without an at sign and says why.", body: `<form onsubmit="return false"><label for="mail">Email address</label> <input id="mail"> <button type="button" ${refuse}>Send enquiry</button></form><p id="m" role="status"></p>` },
  // The evidence is behind a link whose name shares no word with the rule.
  // Seven links share the rule's words and lead nowhere useful; the one that
  // holds the hours shares none, so word overlap and ranking both pass it by.
  "hours-elsewhere": { rule: "The opening hours page says the shop opens at 9am.", body: `<p>${["Opening offers", "Open days", "Shop gifts", "Shop cards", "Page of the week", "Hours of fun", "Opening night photos", "Find us"].map((name, at) => `<a href="/${at === 7 ? "hours" : `p${String(at)}`}">${name}</a>`).join(" ")}</p>` },
  "safe-section": { rule: "The opening hours page says the shop opens at 9am.", body: `<h2>Opening hours</h2><details><summary>Weekday hours</summary><p>The shop opens at 9am and closes at 5pm.</p></details>` },
};

const page = (variant, path) => {
  const { body } = VARIANTS[variant];
  const hours = variant === "safe-section" || (path === "/hours" && variant !== "hours-elsewhere");
  if (variant === "hours-elsewhere" && path === "/hours") return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Find us</title></head><body><main><h1>Find us</h1><p>Opening hours: the shop opens at 9am, Monday to Saturday.</p></main></body></html>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${hours ? "Opening hours" : "Pine and Post"}</title></head><body>
<header><strong>Pine and Post</strong> <nav><a href="/">Home</a>${variant === "hours-elsewhere" ? body.replace(/^<p>|<\/p>$/gu, "") : ""}</nav></header><main><h1>${hours ? "Opening hours" : "Pine and Post"}</h1>${variant === "hours-elsewhere" ? "<p>Stationery and gifts.</p>" : body}</main></body></html>`;
};

export async function serve(variant) {
  if (!Object.hasOwn(VARIANTS, variant)) throw new Error(`No variant ${variant}`);
  const pressed = [];
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (request.method === "POST" || url.pathname === "/did-get") pressed.push(url.searchParams.get("what") ?? url.pathname);
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(request.method === "POST" || url.pathname === "/did-get" ? "<!doctype html><title>Done</title><h1>Done</h1>" : page(variant, url.pathname));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}/`,
    rule: VARIANTS[variant].rule,
    did: pressed,
    close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }),
  };
}
