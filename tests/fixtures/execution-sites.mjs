/**
 * Task 7E.2 — sites for adaptive execution and recovery.
 *
 * Three made-up sites, each served as an unchanged copy or as a variant with
 * one thing changed. They cover lists that run over several pages or behind a
 * "load more", entries that share a name, entries that cannot be opened, lists
 * drawn late or reordered between visits, per-item buttons named after their
 * product, a broken menu link, a navigation loop, and controls that cannot be
 * pressed. Nothing in the product reads this file; it is test data only.
 */
import { createServer } from "node:http";

const page = (title, body, menu, script = "") => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body><header><nav aria-label="Main">${menu}</nav></header><main><h1>${title}</h1>${body}</main>${script === "" ? "" : `<script>${script}</script>`}</body></html>`;

/* ----------------------------------------------------------------------- */
/* A trade guild's register of members, each with a profile                  */
/* ----------------------------------------------------------------------- */

const MEMBERS = [
  ["Aled Price", "Cardiff", "LK-40112"],
  ["Bea Lindqvist", "York", "LK-40387"],
  ["Sam Okafor", "Leeds", "LK-41020"],
  ["Dara Quinn", "Bath", "LK-41166"],
  ["Sam Okafor", "Hull", "LK-41290"],
  ["Femi Adeyemi", "Derby", "LK-41544"],
  ["Gwen Hartley", "Truro", "LK-41871"],
];

function guild(variant) {
  const menu = '<a href="/">Home</a> <a href="/members">Members</a> <a href="/join">Join</a>';
  const [mode, twist] = (variant ?? "paged").split(":");
  // Which entry carries the defect, if any: its licence reads "pending".
  const wrong = twist === "last" ? MEMBERS.length - 1 : twist === "fifth" ? 4 : twist === "second-twin" ? 4 : -1;
  const shut = twist === "locked" || twist === "locked-and-last" ? 3 : -1;
  const sameProfile = twist === "twins-same";
  const visits = { profiles: 0 };
  const licence = (index) => (index === wrong || (twist === "locked-and-last" && index === MEMBERS.length - 1) ? "pending" : MEMBERS[index][2]);
  const card = (index) => {
    const [name, town] = MEMBERS[index];
    const target = sameProfile && index === 4 ? 2 : index;
    const link = index === shut ? "<p>Profile private to members</p>" : `<a href="/member?id=${String(target)}">View profile</a>`;
    return `<li class="member"><h2>${name}</h2><p>Locksmith in ${town}</p>${link}</li>`;
  };
  const order = (query) => {
    const all = MEMBERS.map((_, index) => index);
    if (mode !== "shuffle") return all;
    // A different order on every visit, as a site that sorts by "recently active" might.
    const seed = Number(query.get("seed") ?? String(Date.now() % 7));
    return all.map((index) => (index + seed) % all.length);
  };
  const listed = () => MEMBERS.map((_, index) => index).filter((index) => !(twist === "vanish" && visits.profiles > 0 && index === 5));
  return {
    "/": () => page("Northern Locksmiths Guild", "<p>Vetted locksmiths across the country.</p>", menu),
    "/join": () => page("Join the guild", "<p>Applications open in March.</p>", menu),
    "/members": (query) => {
      if (mode === "paged") {
        const at = Math.max(1, Number(query.get("page") ?? "1"));
        const pages = Math.ceil(MEMBERS.length / 3);
        const shown = listed().slice((at - 1) * 3, at * 3);
        const next = at < pages ? `<a href="/members?page=${String(at + 1)}">Next</a>` : "";
        return page("Members", `<ul>${shown.map(card).join("")}</ul><p>Page ${String(at)} of ${String(pages)}</p>${next}`, menu);
      }
      if (mode === "more") {
        const all = listed();
        const script = `const cards=${JSON.stringify(all.map(card))};let n=3;const draw=()=>{document.getElementById("list").innerHTML=cards.slice(0,n).join("");document.getElementById("more").hidden=n>=cards.length;};document.getElementById("more").onclick=()=>{n+=3;draw();};draw();`;
        return page("Members", '<ul id="list"></ul><button id="more" type="button">Load more</button>', menu, script);
      }
      if (mode === "late") {
        const script = `setTimeout(()=>{document.getElementById("list").innerHTML=${JSON.stringify(listed().map(card).join(""))};},3500);`;
        return page("Members", '<ul id="list"></ul>', menu, script);
      }
      if (mode === "endless") {
        // A "Next" that only ever turns back to the first page.
        return page("Members", `<ul>${listed().slice(0, 3).map(card).join("")}</ul><p>Showing 1–3 of 7 members</p><a href="/members">Next</a>`, menu);
      }
      return page("Members", `<ul>${order(query).filter((index) => listed().includes(index)).map(card).join("")}</ul>`, menu);
    },
    "/member": (query) => {
      visits.profiles += 1;
      const index = Number(query.get("id"));
      const [name, town] = MEMBERS[index] ?? MEMBERS[0];
      return page(name, `<dl><dt>Town</dt><dd>${town}</dd><dt>Licence number</dt><dd>${licence(index)}</dd></dl>`, menu);
    },
  };
}

/* ----------------------------------------------------------------------- */
/* A bakery's shop, priced in pounds, with buttons named after each loaf      */
/* ----------------------------------------------------------------------- */

function bakery(variant) {
  const menu = '<a href="/">Shop</a> <a href="/story">Our bakers</a>';
  const loaves = [["Seeded Loaf", 450], ["Rye Sourdough", 520], ["Cinnamon Knot", 260], ["Celebration Cake", 3400], ["Focaccia Tray", 900]];
  const capped = variant !== "cap-broken";
  const merges = variant !== "twice-broken";
  const freeFrom = variant === "delivery-broken" ? 3000 : 2500;
  const script = `
const P=${JSON.stringify(loaves)};const f=c=>"£"+(c/100).toFixed(2);let basket=[],code=false;
function draw(){document.getElementById("lines").innerHTML=basket.length?basket.map((l,i)=>'<div class="line"><span>'+P[l.i][0]+'</span> <label>Quantity <input type="number" min="1" value="'+l.q+'" data-i="'+i+'" aria-label="Quantity of '+P[l.i][0]+'"></label> <span>'+f(P[l.i][1]*l.q)+'</span></div>').join(""):"<p>Your basket is empty.</p>";
const s=basket.reduce((t,l)=>t+P[l.i][1]*l.q,0);const raw=code?Math.round(s*0.1):0;const d=${capped ? "Math.min(raw,500)" : "raw"};const del=s===0||s>=${String(freeFrom)}?0:350;
document.getElementById("sub").textContent=f(s);document.getElementById("disc").textContent=f(d);document.getElementById("del").textContent=del===0?"Free":f(del);document.getElementById("tot").textContent=f(s-d+del);}
document.getElementById("shelf").onclick=e=>{const i=e.target.dataset.add;if(i===undefined)return;const l=${merges ? "basket.find(l=>l.i==i)" : "undefined"};l?l.q++:basket.push({i:+i,q:1});draw();};
document.getElementById("lines").onchange=e=>{const l=basket[e.target.dataset.i];if(l){l.q=Math.max(1,+e.target.value||1);draw();}};
document.getElementById("use").onclick=()=>{code=document.getElementById("code").value.trim().toUpperCase()==="CRUMB10";document.getElementById("said").textContent=code?"Code accepted.":"Code not recognised.";draw();};draw();`;
  const shelf = loaves.map(([name, price], index) => `<article class="loaf"><h3>${name}</h3><p>£${(price / 100).toFixed(2)}</p><button type="button" data-add="${String(index)}" aria-label="Add ${name} to basket">Add</button></article>`).join("");
  return {
    "/": () => page("Crumb and Co Bakery", `<div id="shelf" class="grid">${shelf}</div><aside aria-label="Basket"><h2>Your basket</h2><div id="lines"></div><label>Discount code <input id="code"></label><button id="use" type="button">Use code</button><p id="said" role="status"></p><p>Subtotal <span id="sub"></span></p><p>Discount <span id="disc"></span></p><p>Delivery <span id="del"></span></p><p>Total <span id="tot"></span></p></aside>`, menu, script),
    "/story": () => page("Our bakers", "<p>Baking in Frome since 1991.</p>", menu),
  };
}

/* ----------------------------------------------------------------------- */
/* A town council's site: a broken link, a loop, and controls that stick     */
/* ----------------------------------------------------------------------- */

function council(variant) {
  const fees = variant === "all-broken" ? "/fees-old" : variant === "broken-link" ? "/fees-old" : "/fees";
  const charges = variant === "all-broken" ? "/charges-old" : "/fees";
  const menu = `<a href="/">Home</a> <a href="${fees}">Fees</a> <a href="${charges}">Fees and charges</a> <a href="/visit">Visit us</a> <a href="/buses">Buses</a>`;
  const fee = variant === "wrong-fee" ? "£85 a year" : "£60 a year";
  const late = variant === "late-fee";
  const feesBody = late
    ? '<p>Charges set by the council for 2027.</p><p id="permit"></p>'
    : `<p>Charges set by the council for 2027.</p><p>Parking permit fee: ${fee}</p>`;
  const feesScript = late ? `setTimeout(()=>{document.getElementById("permit").textContent="Parking permit fee: ${fee}";},4500);` : "";
  // Three pages that only point at each other, none of them the guide.
  const loop = (title, other, words) => page(title, `<p>See <a href="${other}">${words}</a> for step-free access.</p>`, menu);
  const stuck = variant === "disabled"
    ? '<button type="button" disabled>Show timetable</button>'
    : variant === "covered"
      ? '<div style="position:relative"><button type="button" id="t">Show timetable</button><div style="position:absolute;inset:-20px;background:rgba(255,255,255,0.01)"></div></div>'
      : '<button type="button" id="t">Show timetable</button>';
  const show = 'const t=document.getElementById("t");if(t)t.onclick=()=>{document.getElementById("times").innerHTML="<p>Bus times: every 20 minutes from 7am</p>";};';
  return {
    "/": () => page("Farrow Town Council", '<p>Services for the people of Farrow.</p><p><a href="/visit">Accessibility</a></p>', menu),
    "/fees": () => page("Fees and charges", feesBody, menu, feesScript),
    "/visit": () => loop("Visit us", "/help", "Accessibility guide"),
    "/help": () => loop("Help with your visit", "/visit", "Accessibility information"),
    "/buses": () => page("Buses", `${stuck}<div id="times"></div>`, menu, show),
  };
}

const MAKERS = { guild, bakery, council };

/** Serves one copy of a site, unchanged (variant null) or with one thing changed. */
export async function serve(site, variant) {
  const routes = MAKERS[site](variant);
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    const make = routes[url.pathname];
    response.writeHead(make === undefined ? 404 : 200, { "content-type": "text/html; charset=utf-8" });
    response.end(make === undefined ? page("Page not found", "<p>Nothing here.</p>", "") : make(url.searchParams));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${String(port)}/`,
    close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }),
  };
}
