/**
 * Task 7F: eight sites the engine has never seen, in eight industries.
 *
 * Every site is written with one switch per feature. `bad("x")` is true where
 * feature x is broken in this copy. The copy as shipped has its seeded defects
 * broken and everything else working; `serve(site, flip)` reverses exactly one
 * feature, which is how reversal sensitivity is measured. Copies are served on
 * ports of their own, so no address gives away which copy it is.
 *
 * Nothing here imports the product, and nothing here was written to suit it.
 */
import { createServer } from "node:http";
import { DOCUMENTS } from "./spec.mjs";

const esc = (text) => String(text).replace(/&/gu, "&amp;").replace(/</gu, "&lt;");

function layout({ brand, menu, heading, body, script = "", footer = "", cookies = false, lead = "" }) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(heading)} | ${esc(brand)}</title>
<style>
body{font-family:system-ui,sans-serif;max-width:980px;margin:0 auto;padding:12px 16px;color:#222}
header{display:flex;gap:24px;align-items:center;border-bottom:1px solid #ddd;padding-bottom:8px}
nav a{margin-right:14px}
.card{border:1px solid #d4d4d4;border-radius:6px;padding:10px 14px;margin:10px 0}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px}
table{border-collapse:collapse;margin:8px 0}td,th{border:1px solid #bbb;padding:6px 10px;text-align:left}
.loading{color:#777}[hidden]{display:none!important}
.cookie{position:fixed;bottom:0;left:0;right:0;background:#333;color:#fff;padding:8px 16px}
.cookie button{margin-left:12px}
footer{margin-top:40px;border-top:1px solid #ddd;font-size:13px;color:#555}
</style></head><body>
<header><a href="/" aria-label="${esc(brand)} home"><strong>${esc(brand)}</strong></a>
<nav aria-label="Main">${menu.map(([to, text]) => `<a href="${to}">${esc(text)}</a>`).join("")}</nav></header>
${lead}
<main><h1>${esc(heading)}</h1>
${body}
</main>
<footer><p>${footer}</p></footer>
${cookies ? `<div class="cookie" id="cookie" role="region" aria-label="Cookie notice">We use cookies to remember your preferences. <button type="button" onclick="document.getElementById('cookie').remove()">Accept cookies</button></div>` : ""}
${script === "" ? "" : `<script>${script}</script>`}
</body></html>`;
}

/* ===================================================================== */
/* Diagnostic set                                                          */
/* ===================================================================== */

/* 1. A seaside hotel. Pounds. */
function hotel(bad) {
  const brand = "Harbourlight Hotel";
  const menu = [["/", "Home"], ["/rooms", "Rooms"], ["/offers", "Offers"], ["/faq", "FAQ"], ["/contact", "Contact"]];
  const footer = "Harbourlight Hotel, 12 Quay Street, St Ives TR26 1LP. Telephone 01736 555 210. Rated 4 stars since 2009.";
  const show = (heading, body, script) => layout({ brand, menu, heading, body, script, footer, cookies: true });
  const rooms = [
    ["Harbour Suite", "Sea view", 240, 3, "King", "38 m²"],
    ["Garden Double", "Garden view", 120, 2, "Double", "22 m²"],
    ["Lighthouse Room", "Sea view", 165, 2, "King", "26 m²"],
    ["Courtyard Twin", "Garden view", 95, 2, "Twin", "20 m²"],
    ["Family Loft", "Sea view", 210, 4, "Double and bunk beds", "44 m²"],
  ];
  return {
    "/": () => show("Rooms by the harbour", `<p>Twenty-one rooms, most with a view of the water, a short walk from the station.</p><p><a href="/rooms">See our rooms</a></p>`),
    "/rooms": () => show("Our rooms", `<p>
<label for="view">View</label> <select id="view"><option>All views</option><option>Sea view</option><option>Garden view</option></select>
<label for="sort">Sort by</label> <select id="sort"><option>Recommended</option><option>Price: low to high</option><option>Price: high to low</option></select></p>
<p id="wait" class="loading" aria-busy="true">Loading rooms…</p><div id="list" class="grid"></div>`,
      `const all = ${JSON.stringify(rooms)};
const v = (id) => document.getElementById(id).value;
function draw() {
  let list = all.filter((r) => v("view") === "All views" || r[1] === v("view") ${bad("view-filter") ? `|| r[0] === "Garden Double"` : ""});
  if (v("sort") !== "Recommended") {
    list = [...list].sort((a, b) => ${bad("price-sort") ? `("£" + a[2]).localeCompare("£" + b[2])` : "a[2] - b[2]"});
    if (v("sort") === "Price: high to low") list.reverse();
  }
  document.getElementById("list").innerHTML = list.map((r) => '<article class="card"><h2>' + r[0] + '</h2><p>' + r[1] + '</p><p>£' + r[2] + ' per night</p>' + ${bad("capacity") ? `(r[0] === "Family Loft" ? "" : "<p>Sleeps " + r[3] + "</p>")` : `"<p>Sleeps " + r[3] + "</p>"`} + '<a href="/room?n=' + all.indexOf(r) + '">View room</a></article>').join("");
}
setTimeout(() => { document.getElementById("wait").remove(); draw(); document.getElementById("view").addEventListener("change", draw); document.getElementById("sort").addEventListener("change", draw); }, 1800);`),
    "/room": (query) => {
      const index = Number(query.get("n"));
      const r = rooms[index] ?? rooms[0];
      const size = bad("size") && r[0] === "Garden Double" ? "22 sq ft" : r[5];
      return show(r[0], `<dl><dt>View</dt><dd>${r[1]}</dd><dt>Bed</dt><dd>${r[4]}</dd><dt>Room size</dt><dd>${size}</dd><dt>Sleeps</dt><dd>${r[3]}</dd></dl><p>From £${r[2]} per night, including tea and coffee.</p><p><a href="/rooms">Back to all rooms</a></p>`);
    },
    "/offers": () => show("Offers", `<div class="grid">
<section class="card"><h2>Weekend Escape</h2><p>Two nights, Friday and Saturday, from £390.</p><p>${bad("breakfast") ? "Room only" : "Breakfast included"}</p></section>
<section class="card"><h2>Midweek Break</h2><p>Three nights, Monday to Thursday, from £420.</p><p>Breakfast included</p></section>
</div>`),
    "/faq": () => show("Frequently asked questions", `
<details><summary>Can I cancel my booking?</summary><p>Yes. Bookings can be cancelled free of charge up to ${bad("cancel") ? "24" : "48"} hours before arrival.</p></details>
<details><summary>Is there parking?</summary><p>Parking is ${bad("parking") ? "£12 a night" : "free for guests"} in our own car park behind the hotel.</p></details>
<details><summary>Do you allow dogs?</summary><p>Dogs are welcome in two of our 5 ground-floor rooms for £15 per night.</p></details>`),
    "/contact": () => show("Contact us", `<p>Check-in is from ${bad("checkin") ? "4pm" : "3pm"}. Check-out is by 11am. Reception is staffed around the clock.</p>
<form id="f" novalidate>
<p><label for="name">Your name</label> <input id="name" name="name"></p>
<p><label for="mail">Email address</label> <input id="mail" name="mail" type="email"></p>
<p><label for="arrive">Arrival date</label> <input id="arrive" name="arrive" type="date"></p>
<p><label for="msg">Your message</label> <textarea id="msg" name="msg"></textarea></p>
<button type="submit">Send enquiry</button></form><p id="out" role="status"></p>`,
      `document.getElementById("f").addEventListener("submit", (event) => {
  event.preventDefault();
  const out = document.getElementById("out");
  const mail = document.getElementById("mail").value.trim();
  const arrive = document.getElementById("arrive").value;
  if (${bad("email") ? "false" : `mail !== "" && !mail.includes("@")`}) { out.textContent = "Please enter a valid email address."; return; }
  if (${bad("arrival") ? "false" : `arrive !== "" && new Date(arrive) < new Date(new Date().toDateString())`}) { out.textContent = "Your arrival date cannot be in the past."; return; }
  out.textContent = "Thank you. We will reply within one day.";
});`),
  };
}

/* 2. A home insurer. Euros. */
function insurance(bad) {
  const brand = "Brightshield Insurance";
  const menu = [["/", "Home"], ["/cover", "Compare cover"], ["/quote", "Get a quote"], ["/claims", "Claims"], ["/reviews", "Reviews"], ["/help", "Help"]];
  const footer = "Brightshield Insurance DAC is regulated by the Central Bank of Ireland. Registered number 10293. 4 Harcourt Road, Dublin 2.";
  const show = (heading, body, script) => layout({ brand, menu, heading, body, script, footer });
  const articles = ["Replacing a cracked windscreen", "Windscreen chips: repair or replace?", "How to make a claim", "Adding a named driver", "Breakdown cover explained", "What is an excess?"];
  return {
    "/": () => show("Home and motor cover you can understand", `<p>Over 10 years protecting homes and cars across Ireland.</p><p><a href="/quote">Start a quote</a></p>`),
    "/cover": () => show("Compare our plans", `<table><thead><tr><th>What you get</th><th>Basic</th><th>Plus</th><th>Premier</th></tr></thead><tbody>
<tr><td>Price</td><td>€${bad("basic-price") ? "11.50" : "9.50"} per month</td><td>€15.00 per month</td><td>€24.00 per ${bad("premier-price") ? "week" : "month"}</td></tr>
<tr><td>Excess</td><td>€250</td><td>${bad("plus-excess") ? "€250" : "€150"}</td><td>€0</td></tr>
<tr><td>Legal cover</td><td>No</td><td>Yes</td><td>${bad("legal") ? "No" : "Yes"}</td></tr>
<tr><td>Courtesy car</td><td>No</td><td>No</td><td>Yes</td></tr>
</tbody></table><p>Prices include government levy.</p>`),
    "/quote": () => show("Get a quote", `<form id="q" novalidate>
<p><label for="age">Your age</label> <input id="age" type="number" inputmode="numeric"></p>
<p><label for="code">Eircode</label> <input id="code"></p>
<p><label for="level">Cover level</label> <select id="level"><option>Basic</option><option>Plus</option><option>Premier</option></select></p>
<p><label><input type="checkbox" id="ok"> I confirm the details above are correct</label></p>
<button type="submit" id="go" ${bad("declaration") ? "" : "disabled"}>Get my quote</button></form><p id="out" role="status"></p>`,
      `const go = document.getElementById("go");
document.getElementById("ok").addEventListener("change", (e) => { ${bad("declaration") ? "" : "go.disabled = !e.target.checked;"} });
document.getElementById("q").addEventListener("submit", (e) => {
  e.preventDefault();
  const out = document.getElementById("out");
  const age = Number(document.getElementById("age").value);
  if (${bad("age") ? "false" : `document.getElementById("age").value !== "" && age < 18`}) { out.textContent = "You must be 18 or over to buy a policy."; return; }
  const price = { Basic: "€9.50", Plus: "€15.00", Premier: "€24.00" }[document.getElementById("level").value];
  out.textContent = "Your quote: " + price + " per month.";
});`),
    "/claims": () => show("Making a claim", `<p>Call our claims team on ${bad("phone") ? "Number coming soon" : "01 555 0199"}.</p>
<p>Our claims line is open ${bad("hours") ? "9am to 5pm, Monday to Friday" : "24 hours a day, 7 days a week"}.</p>
<p>Most claims are settled within ${bad("settle") ? "30" : "10"} working days of the paperwork reaching us.</p>`),
    "/reviews": () => show("What our customers say", `<p id="wait" class="loading" aria-busy="true">Loading reviews…</p><div id="score"></div>`,
      `setTimeout(() => { document.getElementById("wait").remove(); document.getElementById("score").innerHTML = '<p>Average rating: ${bad("rating") ? "3.9" : "4.6"} out of 5 from 2,318 reviews</p><blockquote>“Painless claim after a burst pipe.”</blockquote>'; }, 2500);`),
    "/help": () => show("Help centre", `<form id="s" role="search"><label for="term">Search help articles</label> <input id="term" type="search"> <button type="submit">Search</button></form><ul id="list"></ul>`,
      `const all = ${JSON.stringify(articles)};
function draw(term) { const t = term.trim().toLowerCase(); const hits = all.filter((a) => ${bad("help-search") ? `a.toLowerCase().includes(t) || (t !== "" && a.startsWith("Breakdown"))` : "a.toLowerCase().includes(t)"});
  document.getElementById("list").innerHTML = hits.length === 0 ? "<li>No articles match your search.</li>" : hits.map((a) => '<li class="card"><h2>' + a + '</h2></li>').join(""); }
document.getElementById("s").addEventListener("submit", (e) => { e.preventDefault(); draw(document.getElementById("term").value); });
draw("");`),
  };
}

/* 3. A bakery that sells online. Dollars. */
function bakery(bad) {
  const brand = "Crumb & Co";
  const menu = [["/", "Shop"], ["/about", "Our bakery"]];
  const footer = "Crumb & Co Bakery, 88 Mill Lane. Baking since 1994. 8 products, baked daily.";
  const products = [
    ["Sourdough Loaf", "Bread", 6.5, "Wheat, rye", false],
    ["Seeded Rye", "Bread", 5.0, "Rye, sesame", false],
    ["Morning Rolls", "Bread", 4.0, "Wheat", false],
    ["Croissant Box", "Pastries", 12.0, "Wheat, milk, egg", false],
    ["Cinnamon Rolls", "Pastries", 9.0, "Wheat, milk, egg", false],
    ["Almond Tart", "Pastries", 7.5, "Wheat, almonds, egg", false],
    ["Celebration Cake", "Cakes", 38.0, "Wheat, egg, milk, hazelnuts", false],
    ["Baguette", "Bread", 3.5, "Wheat", true],
  ];
  const shop = () => layout({ brand, menu, heading: "Fresh from the oven", footer, body: `
<p><label for="find">Search the shop</label> <input id="find" type="search" placeholder="Search…">
<label for="cat">Category</label> <select id="cat"><option>All</option><option>Bread</option><option>Pastries</option><option>Cakes</option></select>
<label for="order">Sort</label> <select id="order"><option>Featured</option><option>Price: high to low</option><option>Price: low to high</option></select></p>
<p id="count"></p>
<div id="list" class="grid"></div>
<aside class="card" aria-labelledby="bh"><h2 id="bh">Your basket</h2><ul id="lines"></ul>
<p>Subtotal: <span id="sub">$0.00</span></p><p id="discountRow" hidden>Discount: <span id="disc"></span></p><p>Delivery: <span id="del">$0.00</span></p><p><strong>Total: <span id="tot">$0.00</span></strong></p>
<p><label for="promo">Promo code</label> <input id="promo"> <button type="button" id="apply">Apply</button></p><p id="promoMsg" role="status"></p>
<p><button type="button" onclick="location.href='/checkout'">Checkout</button></p></aside>`,
    script: `const all = ${JSON.stringify(products)};
const basket = JSON.parse(sessionStorage.getItem("basket") || "[]");
let code = sessionStorage.getItem("code");
const v = (id) => document.getElementById(id).value;
const money = (n) => "$" + n.toFixed(2);
const save = () => { sessionStorage.setItem("basket", JSON.stringify(basket)); if (code) sessionStorage.setItem("code", code); else sessionStorage.removeItem("code"); };
function draw() {
  const term = v("find").trim().toLowerCase();
  let list = all.filter((p) => ${bad("search") ? `(p[0].toLowerCase().includes(term) || (term !== "" && p[1] === "Pastries"))` : "p[0].toLowerCase().includes(term)"} && (v("cat") === "All" || p[1] === v("cat") ${bad("category") ? `|| (v("cat") === "Pastries" && p[0] === "Sourdough Loaf")` : ""}));
  if (v("order") !== "Featured") { list = [...list].sort((a, b) => a[2] - b[2]); if (v("order") === "Price: high to low" ${bad("sort") ? "&& false" : ""}) list.reverse(); }
  document.getElementById("count").textContent = list.length + " products";
  document.getElementById("list").innerHTML = list.map((p) => {
    const i = all.indexOf(p);
    const action = p[4] ${bad("sold-out") ? "&& false" : ""} ? '<p><strong>Sold out</strong></p>' : p[1] === "Cakes" ? '<a href="/product?n=' + i + '">Choose a date</a>' : '<button type="button" data-add="' + i + '">Add to basket</button>';
    return '<article class="card"><h2>' + p[0] + '</h2><p>' + p[1] + '</p><p>' + ${bad("prices") ? `(p[0] === "Almond Tart" ? "Price on request" : money(p[2]))` : "money(p[2])"} + '</p>' + action + ' <a href="/product?n=' + i + '">Details</a></article>';
  }).join("");
}
function totals() {
  document.getElementById("lines").innerHTML = basket.map((l, k) => '<li>' + all[l.i][0] + ' × ' + l.q + ' — ' + money(all[l.i][2] * l.q) + ' <button type="button" data-remove="' + k + '">Remove</button></li>').join("");
  const sub = basket.reduce((s, l) => s + all[l.i][2] * l.q, 0);
  const off = code === "BREAD10" ? Math.round(sub * ${bad("coupon") ? "5" : "10"}) / 100 : 0;
  const del = sub === 0 ? 0 : sub >= ${bad("free-delivery") ? "45" : "40"} ? 0 : ${bad("delivery-fee") ? "5.95" : "4.95"};
  document.getElementById("sub").textContent = money(sub);
  document.getElementById("discountRow").hidden = off === 0;
  document.getElementById("disc").textContent = "-" + money(off);
  document.getElementById("del").textContent = del === 0 && sub > 0 ? "Free" : money(del);
  document.getElementById("tot").textContent = money(sub - off + del);
  save();
}
document.addEventListener("click", (e) => {
  const add = e.target.getAttribute && e.target.getAttribute("data-add");
  if (add !== null && add !== undefined) { const i = Number(add); const line = basket.find((l) => l.i === i); if (line ${bad("duplicate") ? "&& false" : ""}) line.q += 1; else basket.push({ i, q: 1 }); totals(); }
  const remove = e.target.getAttribute && e.target.getAttribute("data-remove");
  if (remove !== null && remove !== undefined) { basket.splice(Number(remove), 1); totals(); }
});
document.getElementById("apply").addEventListener("click", () => {
  const typed = v("promo").trim().toUpperCase();
  const msg = document.getElementById("promoMsg");
  if (typed !== "BREAD10") { msg.textContent = "That code is not valid."; return; }
  code = "BREAD10"; msg.textContent = "BREAD10 applied."; totals();
});
for (const id of ["find", "cat", "order"]) document.getElementById(id).addEventListener("input", draw);
draw(); totals();` });
  return {
    "/": shop,
    "/product": (query) => {
      const index = Number(query.get("n"));
      const p = products[index] ?? products[0];
      const allergens = bad("allergens") ? "TBC" : p[3];
      const cake = p[1] === "Cakes";
      return layout({ brand, menu, heading: p[0], footer, body: `<p>$${p[2].toFixed(2)}</p><dl><dt>Category</dt><dd>${p[1]}</dd><dt>Allergens</dt><dd>${allergens}</dd></dl>
${cake ? `<p><label for="when">Pickup date</label> <select id="when"><option value="">Choose a date</option><option>Friday</option><option>Saturday</option></select></p><button type="button" id="addCake" ${bad("cake-date") ? "" : "disabled"}>Add to basket</button><p id="cakeMsg" role="status"></p>` : ""}
${p[4] ? "<p><strong>Sold out</strong> — back tomorrow morning.</p>" : ""}<p><a href="/">Back to the shop</a></p>`,
        script: cake ? `const b = document.getElementById("addCake"); document.getElementById("when").addEventListener("change", (e) => { ${bad("cake-date") ? "" : `b.disabled = e.target.value === "";`} });
b.addEventListener("click", () => { const basket = JSON.parse(sessionStorage.getItem("basket") || "[]"); basket.push({ i: ${index}, q: 1 }); sessionStorage.setItem("basket", JSON.stringify(basket)); document.getElementById("cakeMsg").textContent = "Added to your basket."; });` : "" });
    },
    "/about": () => layout({ brand, menu, heading: "Our bakery", footer, body: "<p>We start at 4am so the shelves are full by 7.</p>" }),
    "/checkout": () => layout({ brand, menu, heading: "Checkout", footer, body: `<form><p><label for="card">Card number</label> <input id="card"></p><button type="button">Pay now</button></form>` }),
  };
}

/* 4. A public library service. Pounds and pence. */
function library(bad) {
  const brand = "Ashgrove Libraries";
  const menu = [["/", "Home"], ["/catalogue", "Catalogue"], ["/events", "Events"], ["/fines", "Fines and charges"], [bad("join-link") ? "/events" : "/join", "Join the library"]];
  const footer = "Ashgrove Libraries is run by Ashgrove Borough Council. 3 branches, 214,000 items.";
  const show = (heading, body, script) => layout({ brand, menu, heading, body, script, footer });
  const items = [
    ["The Garden Year", "Book", "Helen Marsh", 2019, "635 MAR"],
    ["Small Gardens", "eBook", "Tom Avery", 2021, "635.9 AVE"],
    ["The Secret Garden", "Audiobook", "Frances Hodgson Burnett", 1911, "F BUR"],
    ["Gardening for Beginners", "Book", "Priya Shah", 2022, "635 SHA"],
    ["River Walks", "Book", "Owen Price", 2018, "914.2 PRI"],
    ["Night Trains", "eBook", "Clara Voss", 2020, "F VOS"],
    ["Bread at Home", "Book", "Sam Lowe", 2017, "641.8 LOW"],
    ["The Quiet Coast", "Audiobook", "Ruth Ellis", 2023, "F ELL"],
    ["Birds of the Valley", "Book", "Ian Moss", 2015, "598 MOS"],
    ["Starlight Stories", "Audiobook", "June Hart", 2016, "JF HAR"],
    ["Coding for Kids", "eBook", "Ada Fry", 2024, "J005 FRY"],
    ["A Year of Soups", "Book", "Lena Ott", 2021, "641.8 OTT"],
  ];
  const events = [
    ["Sat 14 Feb", "Storytime", "Central"], ["Tue 17 Feb", "Family history drop-in", "Riverside"], ["Wed 18 Feb", "Knit and natter", "Central"],
    ["Thu 19 Feb", "Author talk: Owen Price", "Central"], ["Sat 21 Feb", "Lego club", "Riverside"], ["Mon 23 Feb", "Computer help", "Hillside"], ["Fri 27 Feb", "Film afternoon", "Hillside"],
  ];
  const price = (title) => (title === "Storytime" ? (bad("storytime") ? "£2" : "Free") : title === "Author talk: Owen Price" ? "£3" : "Free");
  return {
    "/": () => show("Welcome to Ashgrove Libraries", `<h2>Opening hours</h2><table><thead><tr><th>Branch</th><th>Monday to Friday</th><th>Saturday</th><th>Sunday</th></tr></thead><tbody>
<tr><td>Central</td><td>9:00 to 19:00</td><td>${bad("central-saturday") ? "10:00" : "9:00"} to 17:00</td><td>Closed</td></tr>
<tr><td>Riverside</td><td>10:00 to 18:00</td><td>10:00 to 16:00</td><td>${bad("riverside-sunday") ? "10:00 to 14:00" : "Closed"}</td></tr>
<tr><td>Hillside</td><td>9:30 to 17:30</td><td>9:30 to 13:00</td><td>Closed</td></tr></tbody></table>`),
    "/catalogue": () => show("Search the catalogue", `<form id="s" role="search"><label for="q">Search the catalogue</label> <input id="q" type="search"> <button type="submit">Search</button></form>
<fieldset><legend>Format</legend>${["All formats", "Book", "eBook", "Audiobook"].map((f, k) => `<label><input type="radio" name="fmt" value="${f}" ${k === 0 ? "checked" : ""}> ${f}</label> `).join("")}</fieldset>
<p id="count"></p><ol id="list"></ol><p><button type="button" id="prev">Previous page</button> <span id="where"></span> <button type="button" id="next">Next page</button></p>`,
      `const all = ${JSON.stringify(items)};
let page = 0; const per = 5;
const fmt = () => document.querySelector("input[name=fmt]:checked").value;
function hits() { const t = document.getElementById("q").value.trim().toLowerCase(); return all.filter((x) => ${bad("search") ? `(x[0].toLowerCase().includes(t) || x[0].startsWith("Bread"))` : "x[0].toLowerCase().includes(t)"} && (fmt() === "All formats" || x[1] === fmt() ${bad("audiobook-filter") ? `|| (fmt() === "Audiobook" && x[1] === "eBook")` : ""})); }
function draw() {
  const list = hits(); const pages = Math.max(1, Math.ceil(list.length / per)); page = Math.min(page, pages - 1);
  document.getElementById("count").textContent = list.length + " items found";
  document.getElementById("list").innerHTML = list.slice(page * per, page * per + per).map((x) => '<li class="card"><h2><a href="/item?n=' + all.indexOf(x) + '">' + x[0] + '</a></h2><p>' + x[1] + ' · ' + x[2] + '</p></li>').join("");
  document.getElementById("where").textContent = "Page " + (page + 1) + " of " + pages;
  document.getElementById("prev").disabled = page === 0; document.getElementById("next").disabled = page >= pages - 1;
}
document.getElementById("s").addEventListener("submit", (e) => { e.preventDefault(); page = 0; draw(); });
for (const r of document.querySelectorAll("input[name=fmt]")) r.addEventListener("change", () => { page = 0; draw(); });
document.getElementById("prev").addEventListener("click", () => { page -= 1; draw(); });
document.getElementById("next").addEventListener("click", () => { page += 1; draw(); });
draw();`),
    "/item": (query) => {
      const x = items[Number(query.get("n"))] ?? items[0];
      const shelf = bad("shelf-mark") && x[0] === "Coding for Kids" ? "" : x[4];
      return show(x[0], `<dl><dt>Author</dt><dd>${bad("author") ? "Unknown" : x[2]}</dd><dt>Format</dt><dd>${x[1]}</dd><dt>Published</dt><dd>${x[3]}</dd><dt>Shelf mark</dt><dd>${shelf}</dd><dt>Availability</dt><dd>On shelf at Central</dd></dl><p><a href="/catalogue">Back to the catalogue</a></p>`);
    },
    "/events": () => show("What's on at your library", `<p id="wait" class="loading" aria-busy="true">Loading events…</p><ul id="list"></ul><p><button type="button" id="more" hidden>Load more events</button></p>`,
      `const all = ${JSON.stringify(events.map(([date, title, branch]) => [date, title, branch, price(title)]))};
let shown = 4;
const draw = () => { document.getElementById("list").innerHTML = all.slice(0, shown).map((e) => '<li class="card"><h2>' + e[1] + '</h2><p>' + ${bad("event-dates") ? `(e[1] === "Lego club" ? "" : e[0])` : "e[0]"} + '</p><p>' + e[2] + ' branch</p><p>' + e[3] + '</p></li>').join(""); document.getElementById("more").hidden = shown >= all.length; };
document.getElementById("more").addEventListener("click", () => { shown += 3; draw(); });
setTimeout(() => { document.getElementById("wait").remove(); draw(); }, 2000);`),
    "/fines": () => show("Fines and charges", `<table><thead><tr><th>Item</th><th>Overdue charge</th></tr></thead><tbody>
<tr><td>Adult books</td><td>${bad("adult-fine") ? "25p" : "20p"} per day</td></tr><tr><td>Children's books</td><td>No charge</td></tr><tr><td>Audiobooks and DVDs</td><td>20p per day</td></tr></tbody></table><p>Charges stop after 30 days.</p>`),
    "/join": () => show("Become a member", `<p>Membership is free for anyone who lives, works or studies in Ashgrove.</p><form id="j" novalidate>
<p><label for="who">Full name</label> <input id="who"></p>
<p><label for="card">Library card number</label> <input id="card" inputmode="numeric"></p>
<p><label for="pc">Postcode</label> <input id="pc"></p><button type="submit">Join now</button></form><p id="out" role="status"></p>`,
      `document.getElementById("j").addEventListener("submit", (e) => { e.preventDefault(); const out = document.getElementById("out"); const card = document.getElementById("card").value.trim();
  if (${bad("card-number") ? "false" : `card !== "" && !/^\\d{10}$/.test(card)`}) { out.textContent = "A library card number has exactly 10 digits."; return; }
  out.textContent = "Welcome to Ashgrove Libraries. Your membership is ready."; });`),
  };
}

/* ===================================================================== */
/* Final held-out set                                                      */
/* ===================================================================== */

/* 5. A car hire firm. Pounds. */
function carhire(bad) {
  const brand = "Northway Car Hire";
  const menu = [["/", "Home"], ["/fleet", "Our fleet"], [bad("extras-link") ? "/locations" : "/extras", "Extras"], ["/locations", "Locations"], ["/driver", "Your details"]];
  const footer = "Northway Car Hire Ltd. Branches in Leeds, York and Hull. Open 7 days.";
  const show = (heading, body, script) => layout({ brand, menu, heading, body, script, footer, cookies: true });
  const cars = [
    ["Economy", "Fiat 500 or similar", "Manual", 29, 4, 1],
    ["Compact", "Volkswagen Golf or similar", "Manual", 34, 5, 2],
    ["Compact Automatic", "Volkswagen Golf Auto or similar", "Automatic", 39, 5, 2],
    ["Estate", "Skoda Octavia Estate or similar", "Manual", 46, 5, 4],
    ["SUV", "Kia Sportage or similar", "Automatic", 58, 5, 3],
    ["People Carrier", "Ford Galaxy or similar", "Automatic", 72, 7, 3],
  ];
  const branches = { Leeds: ["8:00 to 18:00", bad("leeds-sunday") ? "—" : "10:00 to 16:00"], York: ["8:00 to 17:30", "Closed"], Hull: ["8:30 to 17:00", "10:00 to 14:00"] };
  return {
    "/": () => show("Hire a car in Yorkshire", "<p>Unlimited mileage on every booking. Collect from any of our 3 branches.</p>"),
    "/fleet": () => show("Our fleet", `<div role="radiogroup" aria-label="Gearbox"><span>Gearbox:</span> ${["Any", "Manual", "Automatic"].map((g, k) => `<label><input type="radio" name="gear" value="${g}" ${k === 0 ? "checked" : ""}> ${g}</label>`).join(" ")}</div>
<p><label for="by">Order by</label> <select id="by"><option>Most popular</option><option>Daily rate</option></select></p><div id="list" class="grid"></div>`,
      `const all = ${JSON.stringify(cars)};
function draw() {
  const g = document.querySelector("input[name=gear]:checked").value;
  let list = all.filter((c) => g === "Any" || c[2] === g ${bad("gearbox") ? `|| c[0] === "Estate"` : ""});
  if (document.getElementById("by").value === "Daily rate") list = [...list].sort((a, b) => ${bad("rate-sort") ? "b[3] - a[3]" : "a[3] - b[3]"});
  document.getElementById("list").innerHTML = list.map((c) => '<article class="card"><h2>' + c[0] + '</h2><p>' + c[1] + '</p><p>' + c[2] + '</p><p>From £' + ${bad("compact-rate") ? `(c[0] === "Compact" ? 43 : c[3])` : "c[3]"} + ' per day</p><a href="/car?n=' + all.indexOf(c) + '">See details</a></article>').join("");
}
for (const r of document.querySelectorAll("input[name=gear]")) r.addEventListener("change", draw);
document.getElementById("by").addEventListener("change", draw); draw();`),
    "/car": (query) => {
      const c = cars[Number(query.get("n"))] ?? cars[0];
      const seats = bad("estate-seats") && c[0] === "Estate" ? 7 : c[4];
      return show(c[0], `<p>${c[1]}</p><dl><dt>Seats</dt><dd>${seats}</dd><dt>Large bags</dt><dd>${c[5]}</dd><dt>Gearbox</dt><dd>${c[2]}</dd><dt>Fuel policy</dt><dd>${bad("fuel-policy") && c[0] === "SUV" ? "" : "Full to full"}</dd><dt>Deposit</dt><dd>£250</dd></dl><p>From £${c[3]} per day.</p>`);
    },
    "/extras": () => show("Optional extras", `<table><thead><tr><th>Extra</th><th>Price</th></tr></thead><tbody>
<tr><td>Child seat</td><td>£8 per ${bad("child-seat") ? "rental" : "day"}</td></tr><tr><td>Sat nav</td><td>£6 per day</td></tr>
<tr><td>Additional driver</td><td>£${bad("driver-fee") ? "14" : "12"} per day</td></tr><tr><td>Snow chains</td><td>£25 per rental</td></tr></tbody></table>`),
    "/locations": () => show("Our branches", `<p><label for="branch">Choose a branch</label> <select id="branch"><option value="">Select…</option><option>Leeds</option><option>York</option><option>Hull</option></select></p><div id="panel" aria-live="polite"></div>`,
      `const hours = ${JSON.stringify(branches)};
document.getElementById("branch").addEventListener("change", (e) => {
  const p = document.getElementById("panel"); const b = e.target.value;
  if (b === "") { p.innerHTML = ""; return; }
  p.innerHTML = '<p class="loading" aria-busy="true">Fetching branch details…</p>';
  setTimeout(() => { p.innerHTML = '<section class="card"><h2>' + b + ' branch</h2><dl><dt>Monday to Saturday</dt><dd>' + hours[b][0] + '</dd><dt>Sunday</dt><dd>' + hours[b][1] + '</dd></dl></section>'; }, 700);
});`),
    "/driver": () => show("Driver details", `<form id="d" novalidate>
<p><label for="age">Driver's age</label> <input id="age" type="number"></p>
<p><label for="years">Years holding a full licence</label> <input id="years" type="number"></p>
<p><label><input type="checkbox" id="terms"> I accept the rental terms</label></p>
<button type="submit" id="go" ${bad("terms") ? "" : "disabled"}>Continue</button></form><p id="out" role="status"></p>`,
      `const go = document.getElementById("go");
document.getElementById("terms").addEventListener("change", (e) => { ${bad("terms") ? "" : "go.disabled = !e.target.checked;"} });
document.getElementById("d").addEventListener("submit", (e) => { e.preventDefault(); const out = document.getElementById("out"); const age = document.getElementById("age").value;
  if (${bad("min-age") ? "false" : `age !== "" && Number(age) < 21`}) { out.textContent = "Drivers must be at least 21 years old."; return; }
  out.textContent = "Thanks. Your details are saved."; });`),
  };
}

/* 6. An electricity supplier. Pounds and pence. */
function energy(bad) {
  const brand = "Lumen Energy";
  const menu = [["/", "Home"], ["/tariffs", "Tariffs"], ["/calculator", "Cost calculator"], ["/help", "Help centre"], ["/outages", "Power cuts"], [bad("switch-link") ? "/tariffs" : "/switch", "Switch to Lumen"]];
  const footer = "Lumen Energy Supply Ltd. 100% renewable electricity. Customer line 0800 555 0110, 8am to 8pm.";
  const show = (heading, body, script) => layout({ brand, menu, heading, body, script, footer });
  const tariffs = [
    ["Fixed 12", bad("fixed12-rate") ? "25.4p" : "24.5p", "51p", "£75 per fuel", 1412],
    ["Fixed 24", "23.9p", "53p", "£150 per fuel", 1398],
    ["Flex", "26.1p", bad("flex-standing") ? "58p" : "53p", bad("exit-fee") ? "" : "No exit fee", 1475],
    ["EV Night", "21.0p", "55p", "£50 per fuel", 1310],
  ];
  const articles = ["Reading your meter", "Smart meter installation", "Meter not working?", "Understanding your bill", "Moving home", "Paying by Direct Debit"];
  return {
    "/": () => show("Clean power, plainly priced", "<p>Join 40,000 homes on renewable electricity.</p>"),
    "/tariffs": () => show("Our tariffs", `<p><label for="sort">Sort by</label> <select id="sort"><option>Most popular</option><option>Price: lowest first</option></select></p><div id="list" class="grid"></div>`,
      `const all = ${JSON.stringify(tariffs)};
function draw() { let list = all; if (document.getElementById("sort").value !== "Most popular") list = [...all].sort((a, b) => ${bad("tariff-sort") ? "a[2].localeCompare(b[2])" : "a[4] - b[4]"});
  document.getElementById("list").innerHTML = list.map((t) => '<article class="card"><h2>' + t[0] + '</h2><dl><dt>Unit rate</dt><dd>' + t[1] + ' per kWh</dd><dt>Standing charge</dt><dd>' + t[2] + ' per day</dd><dt>Exit fee</dt><dd>' + t[3] + '</dd><dt>Estimated cost</dt><dd>£' + t[4].toLocaleString("en-GB") + ' a year</dd></dl><a href="/tariff?n=' + all.indexOf(t) + '">Tariff details</a></article>').join(""); }
document.getElementById("sort").addEventListener("change", draw); draw();`),
    "/tariff": (query) => {
      const t = tariffs[Number(query.get("n"))] ?? tariffs[0];
      const ev = t[0] === "EV Night";
      return show(`${t[0]} tariff`, `<p>Unit rate ${t[1]} per kWh. Standing charge ${t[2]} per day.</p>${ev ? `<p>An off-peak rate of 7.5p per kWh applies from midnight to ${bad("off-peak") ? "4am" : "5am"} every night.</p>` : ""}<p><a href="/tariffs">All tariffs</a></p>`);
    },
    "/calculator": () => show("Cost calculator", `<form id="c" novalidate><p><label for="use">Annual electricity use (kWh)</label> <input id="use" inputmode="numeric"></p><button type="submit">Calculate</button></form><p id="out" role="status"></p>`,
      `document.getElementById("c").addEventListener("submit", (e) => { e.preventDefault(); const out = document.getElementById("out"); const raw = document.getElementById("use").value.trim();
  if (${bad("letters") ? "false" : `raw !== "" && !/^\\d+$/.test(raw)`}) { out.textContent = "Please use numbers only."; return; }
  if (${bad("zero-usage") ? "false" : `raw !== "" && Number(raw) <= 0`}) { out.textContent = "Enter a usage above zero."; return; }
  const n = Number(raw) || 0; out.textContent = "Estimated yearly cost: £" + Math.round(n * 0.245 + 186); });`),
    "/help": () => show("Help centre", `<form id="s" role="search"><label for="term">Search the help centre</label> <input id="term" type="search"> <button type="submit">Search</button></form><div id="list"></div>`,
      `const all = ${JSON.stringify(articles)};
function draw(term) { const t = term.trim().toLowerCase(); const hits = all.filter((a) => ${bad("search") ? `t === "" || a.toLowerCase().includes(t) || a === "Moving home"` : "a.toLowerCase().includes(t)"});
  document.getElementById("list").innerHTML = hits.length === 0 ? ${bad("no-results") ? `""` : `"<p>No articles found.</p>"`} : hits.map((a) => '<article class="card"><h2>' + a + '</h2></article>').join(""); }
document.getElementById("s").addEventListener("submit", (e) => { e.preventDefault(); draw(document.getElementById("term").value); }); draw("");`),
    "/outages": () => show("Power cuts", `<p id="wait" class="loading" aria-busy="true">Checking the network…</p><ul id="list"></ul>`,
      `setTimeout(() => { document.getElementById("wait").remove(); document.getElementById("list").innerHTML = ${JSON.stringify(bad("hexham") ? `<li class="card"><h2>Alnwick</h2><p>Planned work on 4 March.</p></li>` : `<li class="card"><h2>Hexham</h2><p>Power cut affecting 120 homes. Engineers are on site.</p></li><li class="card"><h2>Alnwick</h2><p>Planned work on 4 March.</p></li>`)}; }, 3000);`),
    "/switch": () => show("How to switch", "<ol><li>Choose a tariff.</li><li>Tell us your address and meter number.</li><li>We handle the switch with your old supplier within 5 working days.</li></ol>"),
  };
}

/* 7. A cinema. Dollars. */
function cinema(bad) {
  const brand = "Palace Picturehouse";
  const menu = [["/", "Home"], ["/whats-on", "What's on"], ["/prices", "Ticket prices"], ["/membership", "Membership"], ["/contact", "Contact"]];
  const footer = "Palace Picturehouse, 210 Main Street. 3 screens, 412 seats.";
  const show = (heading, body, script) => layout({ brand, menu, heading, body, script, footer });
  const films = [
    ["Midnight Harbour", "Drama", ["Today", "Tomorrow"], 124, "15", "Ana Ruiz"],
    ["The Hollow House", "Horror", ["Today"], 98, "18", "Jonas Ek"],
    ["Paper Moons", "Animation", ["Tomorrow"], 87, "U", "Mei Tanaka"],
    ["Last Orders", "Comedy", ["Today", "Tomorrow"], 102, "12A", "Sean Doyle"],
    ["Night Shift", "Horror", ["Tomorrow"], 110, "15", "Rosa Lind"],
  ];
  return {
    "/": () => show("Films on the big screen", "<p>Independent cinema since 1931.</p>"),
    "/whats-on": () => show("What's on", `<div role="group" aria-label="Day"><button type="button" aria-pressed="true">Today</button> <button type="button" aria-pressed="false">Tomorrow</button></div>
<p><label for="genre">Genre</label> <select id="genre"><option>All genres</option><option>Drama</option><option>Horror</option><option>Comedy</option><option>Animation</option></select></p>
<p id="wait" class="loading" aria-busy="true">Loading listings…</p><div id="list"></div>`,
      `const all = ${JSON.stringify(films)};
let day = "Today";
const buttons = [...document.querySelectorAll("[role=group] button")];
function draw() { const g = document.getElementById("genre").value;
  const list = all.filter((f) => ${bad("listing") ? `f[0] !== "Midnight Harbour" &&` : ""} (${bad("tomorrow") ? `day === "Today" ? f[2].includes("Today") : true` : "f[2].includes(day)"}) && (g === "All genres" || ${bad("genre") ? `f[1] === g || f[0] === "Last Orders"` : "f[1] === g"}));
  document.getElementById("list").innerHTML = list.map((f) => '<article class="card"><h2>' + f[0] + '</h2><p>' + f[1] + ' · ' + f[4] + '</p><p>Showing ' + f[2].join(" and ").toLowerCase() + '</p><a href="/film?n=' + all.indexOf(f) + '">Times and details</a></article>').join(""); }
for (const b of buttons) b.addEventListener("click", () => { for (const o of buttons) o.setAttribute("aria-pressed", String(o === b)); day = b.textContent; draw(); });
document.getElementById("genre").addEventListener("change", draw);
setTimeout(() => { document.getElementById("wait").remove(); draw(); }, 2000);`),
    "/film": (query) => {
      const f = films[Number(query.get("n"))] ?? films[0];
      const runtime = bad("runtime") && f[0] === "Paper Moons" ? "" : `${f[3]} minutes`;
      return show(f[0], `<dl><dt>Running time</dt><dd>${runtime}</dd><dt>Certificate</dt><dd>${f[4]}</dd><dt>Director</dt><dd>${bad("director") ? "TBA" : f[5]}</dd></dl><h2>Showtimes</h2><p>2:15pm, 5:40pm, 8:30pm</p>`);
    },
    "/prices": () => show("Ticket prices", `<table><thead><tr><th>Ticket</th><th>Price</th></tr></thead><tbody>
<tr><td>Adult</td><td>$${bad("adult") ? "15" : "14"}.00</td></tr><tr><td>Child (under 15)</td><td>$${bad("child") ? "11" : "9"}.00</td></tr><tr><td>Senior (65 and over)</td><td>$10.00</td></tr></tbody></table>
<h2>Deals</h2><p>Tuesdays: every ticket is $${bad("tuesday") ? "10" : "8"} all day.</p><p>Kids Club Saturdays: $8 per child, including a drink.</p>
<h2>Snacks</h2><table><tbody><tr><td>Large popcorn</td><td>$9.00</td></tr><tr><td>Soft drink</td><td>$4.50</td></tr></tbody></table>`),
    "/membership": () => show("Membership", `<div class="grid"><section class="card"><h2>Silver</h2><p>$60 per year</p><p>Two free tickets</p></section><section class="card"><h2>Gold</h2><p>$120 per ${bad("gold") ? "month" : "year"}</p><p>Unlimited weekday films</p></section></div>`),
    "/contact": () => show("Contact us", `<form id="m" novalidate>
<p><label for="who">Your name</label> <input id="who"></p>
<p><label for="mail">Email</label> <input id="mail" type="email"></p>
<p><label for="text">Message</label> <textarea id="text"></textarea></p>
<button type="submit">Send message</button></form><p id="out" role="status"></p>`,
      `document.getElementById("m").addEventListener("submit", (e) => { e.preventDefault(); const out = document.getElementById("out");
  const mail = document.getElementById("mail").value.trim(); const text = document.getElementById("text").value.trim();
  if (${bad("email-dot") ? "false" : `mail !== "" && !/@[^@]+\\.[^@]+$/.test(mail)`}) { out.textContent = "Enter a full email address, such as name@example.com."; return; }
  if (${bad("empty-message") ? "false" : `text === ""`}) { out.textContent = "Please write a message before sending."; return; }
  out.textContent = "Thanks. Your message has been sent."; });`),
  };
}

/* 8. A garden centre that sells online. Pounds. */
function garden(bad) {
  const brand = "Fernleaf Garden Centre";
  const menu = [["/", "Home"], ["/shop", "Shop"], ["/basket", "Basket"], ["/visit", "Visit us"]];
  const footer = "Fernleaf Garden Centre, Orchard Road. 9 products online, hundreds more in store.";
  const show = (heading, body, script) => layout({ brand, menu, heading, body, script, footer, cookies: true });
  const products = [
    ["Climbing Rose 'Albertine'", "Plants", 18.99, "4 m", "Full sun", false],
    ["Shrub Rose 'Munstead Wood'", "Plants", 24.5, "1 m", "Full sun", false],
    ["Lavender 'Hidcote'", "Plants", 7.99, "50 cm", "Full sun", false],
    ["Japanese Maple", "Plants", 64.0, "3 m", "Partial shade", false],
    ["Olive Tree", "Plants", 89.0, "2.5 m", "Full sun", true],
    ["Primrose Mix", "Plants", 5.5, "15 cm", "Partial shade", false],
    ["Hand Trowel", "Tools", 12.5, "", "", false],
    ["Bypass Secateurs", "Tools", 21.0, "", "", false],
    ["Rose Feed 1kg", "Garden care", 8.5, "", "", false],
  ];
  const common = `const all = ${JSON.stringify(products)};
const money = (n) => "£" + n.toFixed(2);
const basket = () => JSON.parse(sessionStorage.getItem("basket") || "[]");
const keep = (b) => sessionStorage.setItem("basket", JSON.stringify(b));
function count() { const n = basket().reduce((s, l) => s + l.q, 0); document.querySelector('nav a[href="/basket"]').textContent = "Basket (" + n + ")"; }
count();`;
  return {
    "/": () => show("Grow something lovely", "<p>Plants, tools and advice from people who garden.</p>"),
    "/shop": () => show("Shop online", `<form id="s" role="search"><label for="q">Search products</label> <input id="q" type="search"> <button type="submit">Go</button></form>
<p><label for="dept">Department</label> <select id="dept"><option>All departments</option><option>Plants</option><option>Tools</option><option>Garden care</option></select>
<label for="sort">Sort</label> <select id="sort"><option>Best sellers</option><option>Price low to high</option><option>Price high to low</option></select></p>
<p id="added" role="status"></p><ul id="list" class="grid"></ul>`,
      `${common}
function draw() { const t = document.getElementById("q").value.trim().toLowerCase(); const d = document.getElementById("dept").value; const s = document.getElementById("sort").value;
  let list = all.filter((p) => ${bad("search") ? `(p[0].toLowerCase().includes(t) || (t !== "" && p[0] === "Hand Trowel"))` : "p[0].toLowerCase().includes(t)"} && (d === "All departments" || p[1] === d ${bad("tools") ? `|| (d === "Tools" && p[0] === "Lavender 'Hidcote'")` : ""}));
  if (s !== "Best sellers") { list = [...list].sort((a, b) => ${bad("price-sort") ? "Math.round(a[2]) % 10 - Math.round(b[2]) % 10" : "a[2] - b[2]"}); if (s === "Price high to low") list.reverse(); }
  document.getElementById("list").innerHTML = list.map((p) => { const i = all.indexOf(p);
    const act = p[5] ${bad("sold-out") ? "&& false" : ""} ? '<p>Out of stock</p><button type="button">Notify me</button>' : '<button type="button" data-add="' + i + '" aria-label="Add ' + p[0].replace(/'/g, "&#39;") + ' to basket">Add to basket</button>';
    return '<li class="card"><h2><a href="/product?n=' + i + '">' + p[0] + '</a></h2><p>' + money(p[2]) + '</p>' + act + '</li>'; }).join(""); }
document.addEventListener("click", (e) => { const add = e.target.getAttribute && e.target.getAttribute("data-add"); if (add === null || add === undefined) return;
  const b = basket(); const i = Number(add); const line = b.find((l) => l.i === i); if (line ${bad("quantity") ? "&& false" : ""}) line.q += 1; else b.push({ i, q: 1 }); keep(b); count();
  document.getElementById("added").textContent = all[i][0] + " added to your basket."; });
document.getElementById("s").addEventListener("submit", (e) => { e.preventDefault(); draw(); });
for (const id of ["dept", "sort"]) document.getElementById(id).addEventListener("change", draw); draw();`),
    "/product": (query) => {
      const p = products[Number(query.get("n"))] ?? products[0];
      const plant = p[1] === "Plants";
      const position = bad("position") && p[0] === "Japanese Maple" ? "" : p[4];
      return show(p[0], `<p>£${p[2].toFixed(2)}</p>${plant ? `<dl><dt>Eventual height</dt><dd>${bad("height") ? "Ask in store" : p[3]}</dd><dt>Planting position</dt><dd>${position}</dd></dl>` : `<p>${p[1]}</p>`}${p[5] ? "<p>Out of stock</p>" : ""}<p><a href="/shop">Back to the shop</a></p>`);
    },
    "/basket": () => show("Your basket", `<ul id="lines"></ul><p id="empty" hidden>Your basket is empty.</p>
<p>Subtotal: <span id="sub"></span></p><p id="offRow" hidden>Discount: <span id="off"></span></p><p>Delivery: <span id="del"></span></p><p><strong>Total to pay: <span id="tot"></span></strong></p>
<p><label for="dc">Discount code</label> <input id="dc"> <button type="button" id="apply">Apply code</button></p><p id="dcMsg" role="status"></p>
<p><button type="button" onclick="location.href='/checkout'">Proceed to checkout</button></p>`,
      `${common}
let code = sessionStorage.getItem("code");
function draw() { const b = basket();
  document.getElementById("lines").innerHTML = b.map((l, k) => '<li class="card"><h2>' + all[l.i][0] + '</h2><p>Quantity: ' + l.q + '</p><p>' + money(all[l.i][2] * l.q) + '</p><button type="button" data-remove="' + k + '">Remove</button></li>').join("");
  document.getElementById("empty").hidden = b.length > 0;
  const sub = b.reduce((s, l) => s + all[l.i][2] * l.q, 0);
  const pct = code === "GROW15" ? Math.round(sub * 15) / 100 : 0; const off = ${bad("coupon-cap") ? "pct" : "Math.min(pct, 20)"};
  const del = sub === 0 ? 0 : sub >= ${bad("free-delivery") ? "60" : "50"} ? 0 : ${bad("delivery") ? "6.99" : "5.99"};
  document.getElementById("sub").textContent = money(sub); document.getElementById("offRow").hidden = off === 0; document.getElementById("off").textContent = "-" + money(off);
  document.getElementById("del").textContent = sub > 0 && del === 0 ? "Free" : money(del); document.getElementById("tot").textContent = money(sub - off + del); count(); }
document.addEventListener("click", (e) => { const r = e.target.getAttribute && e.target.getAttribute("data-remove"); if (r === null || r === undefined) return; ${bad("remove") ? "" : "const b = basket(); b.splice(Number(r), 1); keep(b);"} draw(); });
document.getElementById("apply").addEventListener("click", () => { const t = document.getElementById("dc").value.trim().toUpperCase(); const m = document.getElementById("dcMsg");
  if (t !== "GROW15") { m.textContent = "Sorry, that code is not recognised."; return; } code = t; sessionStorage.setItem("code", t); m.textContent = "GROW15 applied."; draw(); });
draw();`),
    "/visit": () => show("Visit us", "<p>Open 9am to 5pm every day except Christmas Day. Free parking for 200 cars.</p>"),
    "/checkout": () => show("Checkout", `<form><p><label for="card">Card number</label> <input id="card"></p><button type="button">Pay now</button></form>`),
  };
}

const MAKERS = { hotel, insurance, bakery, library, carhire, energy, cinema, garden };

/** Every feature a site's document names, and which of them ship broken. */
export function featuresOf(site) {
  const rules = DOCUMENTS[site].rules.filter((rule) => rule.feature !== null);
  return { all: rules.map((rule) => rule.feature), broken: rules.filter((rule) => rule.truth === "defect").map((rule) => rule.feature) };
}

/** The routes of one copy, with the seeded defects broken and `flip` reversed. */
export function routesOf(site, flip = null) {
  const broken = new Set(featuresOf(site).broken);
  if (flip !== null) {
    if (broken.has(flip)) broken.delete(flip);
    else broken.add(flip);
  }
  return MAKERS[site]((feature) => broken.has(feature));
}

/** Serves one copy on a port of its own. */
export async function serve(site, flip = null) {
  const routes = routesOf(site, flip);
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    const make = routes[url.pathname];
    response.writeHead(make === undefined ? 404 : 200, { "content-type": "text/html; charset=utf-8" });
    response.end(make === undefined ? "<!doctype html><title>Not found</title><h1>Page not found</h1>" : make(url.searchParams));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${server.address().port}/`, close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }) };
}

export const SITE_IDS = Object.keys(MAKERS);
