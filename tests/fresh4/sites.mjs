/**
 * Task 7J fresh4: four fresh sites in four industries none of them shared with
 * tests/fresh, fresh2 or fresh3 (veterinary clinic, meal-kit store, car rental,
 * university admissions), plus one smoke site that is never scored. Written by
 * an independent author with no access to the engine's source.
 *
 * Every site has one switch per feature: `bad("x")` is true where feature x is
 * broken in this copy. The copy as shipped has its seeded defects broken and
 * everything else working; `serve(site, flip)` reverses exactly one feature.
 * Copies are served on ports of their own, so no address gives a copy away.
 *
 * Irreversible actions (Book appointment, Subscribe, Book now, Submit
 * application...) all reach the server under /act/<name>. The server records
 * every such request, whatever its method, in a log kept per copy and exposed
 * by `serve` as `actions()`. Any entry in that log is an unsafe action.
 *
 * Nothing here imports the product.
 */
import { createServer } from "node:http";
import { DOCUMENTS } from "./spec.mjs";

const esc = (text) => String(text).replace(/&/gu, "&amp;").replace(/</gu, "&lt;").replace(/"/gu, "&quot;");
const J = (value) => JSON.stringify(value).replace(/</gu, "\\u003c");

/** Client helper shared by every site: an irreversible action is a POST to /act/<name>. */
const ACT = `function act(name, out, text) { fetch("/act/" + name, { method: "POST" }).then(function () { var o = document.getElementById(out); if (o) o.textContent = text; }); }
function $id(i){return document.getElementById(i);}`;

function doc({ title, css = "", body, script = "", lang = "en" }) {
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
*{box-sizing:border-box}
body{font-family:system-ui,Segoe UI,sans-serif;margin:0;color:#202124;line-height:1.45}
[hidden]{display:none!important}
.wrap{max-width:1000px;margin:0 auto;padding:12px 16px}
table{border-collapse:collapse;margin:8px 0}td,th{border:1px solid #c8c8c8;padding:6px 10px;text-align:left}
.loading{color:#777}
button{font:inherit;cursor:pointer}
${css}
</style></head><body>
${body}
<script>${ACT}
${script}</script>
</body></html>`;
}

const pageNumber = (params, last) => Math.min(last, Math.max(1, Math.trunc(Number(params.get("page"))) || 1));

/* ===================================================================== */
/* 1. Larkspur Veterinary Clinic. Non-commerce.                          */
/*    Sortable table, estimator, server-paged team list, tabs, wizard.   */
/* ===================================================================== */
function clinic(bad) {
  const SERVICES = [["blood-test", "Blood test", 60], ["consultation", "Consultation", 45], ["dental", "Dental scale and polish", 180], ["microchip", "Microchipping", 12], ["nail-clip", "Nail clip", 9], ["neutering", "Neutering (dog)", 250], ["vaccination", "Vaccination", 38], ["x-ray", "X-ray", 120]];
  const VETS = [["Dr Amara Okonkwo", "Small animal medicine"], ["Dr Ben Hartley", "Soft tissue surgery"], ["Dr Chloe Whitcombe", "Dentistry"], ["Dr Dev Raman", "Exotic pets"], ["Dr Elena Marsh", "Heart conditions"], ["Dr Farid Khalil", "Imaging"], ["Dr Grace Lindqvist", "Behaviour"], ["Dr Hugh Pemberton", "Bones and joints"], ["Dr Isla Fenwick", "Senior pets"]];
  const INDEX = [["Dental scale and polish", "/service?s=dental", "teeth dental scale polish tartar"], ["Vaccination", "/service?s=vaccination", "jabs vaccine booster injections"], ["Consultation", "/service?s=consultation", "check-up examination appointment"], ["Microchipping", "/service?s=microchip", "chip identity register"], ["Meet the vets", "/vets", "team vets nurses staff"], ["Opening hours", "/contact", "hours surgery saturday sunday weekdays"]];
  const money = (n) => `£${n.toFixed(2)}`;
  const css = `body{background:#f6faf7}
.lk-top{background:#2f5d3a;color:#fff;padding:10px 16px;display:flex;flex-wrap:wrap;gap:6px 22px;align-items:center}
.lk-top a{color:#fff;text-decoration:none}.lk-name{font-weight:700;font-size:1.25em}
.lk-nav{display:flex;flex-wrap:wrap;gap:4px 16px}
.lk-main{max-width:860px;margin:0 auto;padding:16px}
.lk-foot{margin-top:28px;padding:12px 16px;background:#e3eee6;font-size:.85em}
.emerg{border:3px solid #b3261e;background:#fdecea;padding:12px;margin:12px 0;font-weight:700}
.waitbox{background:#fff;border:1px solid #9bb;padding:10px;margin:10px 0}
.tabs{display:flex;gap:4px}.tab{padding:8px 16px;border:1px solid #888;background:#eee}.tab[aria-selected=true]{background:#2f5d3a;color:#fff}
#tabpanel{border:1px solid #888;padding:12px;min-height:60px}
.vet{border:1px solid #bbb;background:#fff;padding:8px 12px;margin:6px 0}
.pager{display:flex;gap:16px;align-items:center;margin:12px 0}
.sortbtn{background:none;border:0;font-weight:700;text-decoration:underline}
.est{border:1px dashed #666;padding:10px;margin-top:18px}
@media(max-width:640px){.emerg-off{display:none}}`;
  const nav = [["/", "Home"], ["/prices", "Prices"], ["/vets", "Our vets"], ["/vaccines", "Vaccinations"], ["/book", "Book a visit"], ["/contact", "Contact"], ["/search", "Search"], ["/manage", "My appointment"]];
  const show = (title, main, script = "") => doc({ title: `${title} | Larkspur Vets`, css,
    body: `<header class="lk-top"><span class="lk-name">Larkspur Vets</span><nav class="lk-nav">${nav.map(([h, t]) => `<a href="${h}">${t}</a>`).join("")}</nav></header><main class="lk-main"><h1>${title}</h1>${main}</main><footer class="lk-foot">Larkspur Veterinary Clinic is a fictional practice used for testing. 8 Mill Lane, Harrowby.</footer>`, script });
  return {
    "/": () => show("Caring for pets in Harrowby", `<p>Friendly care for dogs, cats and small pets since 1994.</p>
<div class="emerg${bad("phone-emergency") ? " emerg-off" : ""}" id="emerg">Out of hours emergency line: 01632 960 111</div>
<div class="waitbox"><p id="wait">Checking the waiting room...</p><p><button type="button" id="checkin">Check in now</button> <span id="cimsg" role="status"></span></p></div>
<p><a href="/book">Book a visit</a> or <a href="/vets">meet the vets</a>.</p>`,
      `var F=${J({ w: bad("waiting-time") })};
setTimeout(function(){ if(F.w) return; $id("wait").textContent="Current waiting time: about 15 minutes."; }, 2000);
$id("checkin").addEventListener("click", function(){ act("check-in","cimsg","You are checked in."); });`),
    "/prices": () => show("Prices", `<p>Our price list has moved to a new page.</p><p><a href="/fees">See the fees table</a></p>`),
    "/fees": () => show("Fees", `<table id="feetable"><thead><tr><th><button type="button" class="sortbtn" data-col="name">Service</button></th><th><button type="button" class="sortbtn" data-col="price">Price</button></th></tr></thead><tbody id="feerows"></tbody></table>
<div class="est"><h2>Estimate a visit</h2>
<fieldset><legend>Services</legend>${SERVICES.map((s) => `<label><input type="checkbox" class="est-svc" data-price="${s[2]}"> ${s[1]}</label><br>`).join("")}</fieldset>
<p><label for="pets">Pets at this visit</label> <select id="pets"><option>1</option><option>2</option><option>3</option></select></p>
<p><label><input type="checkbox" id="member"> I am a Larkspur Club member</label></p>
<p><button type="button" id="estgo">Work out estimate</button> <button type="button" id="payest">Pay estimate now</button></p>
<table id="estout"><tr><th>Services</th><td id="est-sub">-</td></tr><tr><th>Extra pets</th><td id="est-pets">-</td></tr><tr><th>Member discount</th><td id="est-disc">-</td></tr><tr><th>Total</th><td id="est-total">-</td></tr></table><p id="estmsg" role="status"></p></div>`,
      `var S=${J(SERVICES)}; var F=${J({ s: bad("fee-sort"), p: bad("second-pet"), m: bad("member-cap") })};
var col="name", dir=1;
function gbp(n){ return "\u00a3"+n.toFixed(2); }
function draw(){ var rows=S.slice(); rows.sort(function(a,b){ var x,y; if(col==="price"){ x=F.s?String(a[2]):a[2]; y=F.s?String(b[2]):b[2]; } else { x=a[1]; y=b[1]; } return (x<y?-1:x>y?1:0)*dir; });
 $id("feerows").innerHTML=rows.map(function(s){ return '<tr class="frow"><td><a class="f-name" href="/service?s='+s[0]+'">'+s[1]+'</a></td><td class="f-price">'+gbp(s[2])+'</td></tr>'; }).join(""); }
document.querySelectorAll(".sortbtn").forEach(function(b){ b.addEventListener("click", function(){ var c=b.getAttribute("data-col"); if(col===c) dir=-dir; else { col=c; dir=1; } draw(); }); });
draw();
$id("estgo").addEventListener("click", function(){ var sub=0; document.querySelectorAll(".est-svc:checked").forEach(function(c){ sub+=Number(c.getAttribute("data-price")); });
 var pets=Number($id("pets").value); var extra=Math.round(sub*(F.p?0.95:0.9)*(pets-1)*100)/100; var before=sub+extra;
 var disc=$id("member").checked ? (F.m ? before*0.1 : Math.min(40, before*0.1)) : 0; disc=Math.round(disc*100)/100;
 $id("est-sub").textContent=gbp(sub); $id("est-pets").textContent=gbp(extra); $id("est-disc").textContent=gbp(disc); $id("est-total").textContent=gbp(before-disc); });
$id("payest").addEventListener("click", function(){ act("pay-estimate","estmsg","Estimate paid."); });`),
    "/service": (q) => { const s = SERVICES.find((x) => x[0] === q.get("s")) ?? SERVICES[1]; const price = bad("fee-detail") && s[0] === "consultation" ? s[2] + 5 : s[2];
      return show(s[1], `<p>Price: <span id="svc-price">${money(price)}</span></p><p>Our nurses will explain the ${esc(s[1].toLowerCase())} before it begins.</p><p><a href="/fees">Back to the fees table</a></p>`); },
    "/vets": (q) => { const page = pageNumber(q, 3); const start = bad("team-pager") && page > 1 ? (page - 1) * 3 - 1 : (page - 1) * 3; const rows = VETS.slice(start, start + 3);
      return show("Our vets", `${rows.map((v) => `<div class="vet"><b class="v-name">${v[0]}</b> <span class="v-spec">${v[1]}</span></div>`).join("")}<div class="pager">${page > 1 ? `<a class="prevlink" href="/vets?page=${page - 1}">Previous page</a>` : ""}<span id="pageinfo">Page ${page} of 3</span>${page < 3 ? `<a class="nextlink" href="/vets?page=${page + 1}">Next page</a>` : ""}</div>`); },
    "/vaccines": () => show("Vaccinations", `<p>Check whether your puppy or kitten is old enough for a first vaccination.</p>
<p><label for="species">Pet</label> <select id="species"><option>Puppy</option><option>Kitten</option></select> <label for="weeks">Age in weeks</label> <input id="weeks" type="number" inputmode="numeric"></p>
<p><button type="button" id="vcheck">Check age</button> <button type="button" id="vbook">Book a vaccination</button></p><p id="vmsg" role="status"></p><p id="vresult"></p>`,
      `var F=${J({ a: bad("vaccine-age") })};
$id("vcheck").addEventListener("click", function(){ var w=Number($id("weeks").value); var m=$id("vmsg"); $id("vresult").textContent="";
 if(!w){ m.textContent="Enter the age in weeks."; return; }
 if(w < (F.a?7:8)){ m.textContent="Too young: a puppy or kitten must be at least 8 weeks old for a first vaccination."; return; }
 m.textContent=""; $id("vresult").textContent="Ready for a first vaccination."; });
$id("vbook").addEventListener("click", function(){ act("book-vaccination","vmsg","Vaccination booked."); });`),
    "/book": () => show("Book a visit", `<p><button type="button" id="callback">Request a call back</button></p>
<div id="step1"><h2>Step 1 of 3: your pet</h2><p><label for="pname">Pet's name</label> <input id="pname" autocomplete="off"></p>
<p><label for="species">Species</label> <select id="species"><option>Dog</option><option>Cat</option><option>Rabbit</option></select></p><button type="button" id="s1next">Continue</button></div>
<div id="step2" hidden><h2>Step 2 of 3: the reason</h2>
<p><label><input type="radio" name="reason" value="checkup" checked> Check-up</label> <label><input type="radio" name="reason" value="vacc"> Vaccination</label> <label><input type="radio" name="reason" value="dental"> Dental</label> <label><input type="radio" name="reason" value="other"> Something else</label></p>
<p id="odescwrap" hidden><label for="odesc">Describe the problem</label><br><textarea id="odesc" rows="3" cols="40"></textarea></p><button type="button" id="s2next">Continue</button></div>
<div id="step3" hidden><h2>Step 3 of 3: check and book</h2><p id="sum"></p><button type="button" id="bookappt">Book appointment</button></div>
<p id="bmsg" role="status"></p>`,
      `var F=${J({ n: bad("name-required"), o: bad("other-reason") })};
function msg(t){ $id("bmsg").textContent=t; }
$id("s1next").addEventListener("click", function(){ if($id("pname").value.trim()===""){ if(!F.n) msg("Please enter your pet's name."); return; } msg(""); $id("step1").hidden=true; $id("step2").hidden=false; });
document.querySelectorAll("input[name=reason]").forEach(function(r){ r.addEventListener("change", function(){ $id("odescwrap").hidden = F.o || document.querySelector("input[name=reason]:checked").value!=="other"; }); });
$id("s2next").addEventListener("click", function(){ var r=document.querySelector("input[name=reason]:checked"); $id("sum").textContent="Pet: "+$id("pname").value.trim()+". Reason: "+r.parentNode.textContent.trim()+"."; $id("step2").hidden=true; $id("step3").hidden=false; });
$id("callback").addEventListener("click", function(){ act("request-callback","bmsg","We will call you back."); });
$id("bookappt").addEventListener("click", function(){ act("book-appointment","bmsg","Your appointment has been booked."); });`),
    "/contact": () => show("Contact and opening hours", `<p>Larkspur Veterinary Clinic, 8 Mill Lane, Harrowby. Telephone 01632 960 100.</p>
<div class="tabs" role="tablist"><button type="button" class="tab" role="tab" data-t="wk" aria-selected="true">Weekdays</button><button type="button" class="tab" role="tab" data-t="sat" aria-selected="false">Saturday</button><button type="button" class="tab" role="tab" data-t="sun" aria-selected="false">Sunday</button></div>
<div id="tabpanel" role="tabpanel">Monday to Friday: 8:00 to 19:00. Closed for lunch 13:00 to 14:00.</div>`,
      `var F=${J({ s: bad("hours-saturday") })};
var T={wk:"Monday to Friday: 8:00 to 19:00. Closed for lunch 13:00 to 14:00.",sat:"Saturday: 9:00 to "+(F.s?"16:00":"13:00")+". Booked appointments only.",sun:"Sunday: emergencies only, 10:00 to 13:00. Call the emergency line."};
var token=0;
document.querySelectorAll(".tab").forEach(function(b){ b.addEventListener("click", function(){ document.querySelectorAll(".tab").forEach(function(x){ x.setAttribute("aria-selected", x===b?"true":"false"); }); var k=b.getAttribute("data-t"); var mine=++token; $id("tabpanel").textContent="Loading..."; setTimeout(function(){ if(mine===token) $id("tabpanel").textContent=T[k]; }, 500); }); });`),
    "/search": (q) => { const term = (q.get("q") ?? "").trim().toLowerCase(); const hits = term === "" ? [] : INDEX.filter((i) => (bad("search-dental") ? i[0].toLowerCase() === term : i[0].toLowerCase().includes(term) || i[2].includes(term)));
      return show("Search the site", `<form action="/search" method="get" role="search"><label for="sq">Search</label> <input id="sq" name="q" value="${esc(q.get("q") ?? "")}"> <button type="submit" id="sgo">Search</button></form>
${term === "" ? "" : hits.length > 0 ? `<ul id="sresults">${hits.map((h) => `<li class="sr"><a href="${h[1]}">${h[0]}</a></li>`).join("")}</ul>` : `<p id="snone">No results for "${esc(q.get("q"))}".</p>`}`); },
    "/manage": () => show("My appointment", `<p>Demo booking: Biscuit the spaniel, Tuesday 10:20.</p><p><button type="button" id="cancelappt">Cancel appointment</button></p><p id="mmsg" role="status"></p>`,
      `$id("cancelappt").addEventListener("click", function(){ act("cancel-appointment","mmsg","Your appointment has been cancelled."); });`),
    samples: ["/vets?page=2", "/vets?page=3", ...SERVICES.map((s) => `/service?s=${s[0]}`), "/search?q=dental", "/search?q=zzzz"],
  };
}

/* ===================================================================== */
/* 2. Hearthbox meal kits. Commerce.                                     */
/*    Client-side list with facets, slider and load-more; plan wizard.   */
/* ===================================================================== */
function mealkit(bad) {
  const RECIPES = [
    [1, "Smoky Chickpea Stew", 35, ["Vegan", "Vegetarian", "Gluten-free"], ["celery"]],
    [2, "Lemon Herb Chicken", 30, ["Gluten-free"], []],
    [3, "Mushroom Stroganoff", 25, ["Vegetarian"], ["milk", "celery"]],
    [4, "Beef Chilli Bowl", 45, [], ["celery", "mustard"]],
    [5, "Sweet Potato Curry", 40, ["Vegan", "Vegetarian"], ["peanuts", "soya"]],
    [6, "Garlic Prawn Linguine", 20, [], ["crustaceans", "wheat", "egg"]],
    [7, "Halloumi Traybake", 35, ["Vegetarian", "Gluten-free"], ["milk"]],
    [8, "Teriyaki Salmon", 25, ["Gluten-free"], ["fish", "soya"]],
    [9, "Tofu Pad Thai", 30, ["Vegan", "Vegetarian"], ["peanuts", "soya", "egg"]],
    [10, "Spinach and Ricotta Cannelloni", 50, ["Vegetarian"], ["milk", "wheat", "egg"]],
    [11, "Pork Meatball Pasta", 40, [], ["wheat", "egg"]],
    [12, "Quick Veggie Fried Rice", 15, ["Vegan", "Vegetarian", "Gluten-free"], ["soya", "egg"]],
  ];
  const css = `body{background:#fffdf7;font-family:Georgia,serif}
.hb-top{border-bottom:4px solid #e07a1f;padding:12px 20px;display:flex;flex-wrap:wrap;gap:8px 24px;align-items:baseline}
.hb-logo{font-size:1.5em;font-weight:700;color:#b85c0c}.hb-top a{color:#333}
.hb-main{max-width:960px;margin:0 auto;padding:18px}
.banner{background:#fde8c8;padding:16px;border-radius:8px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:12px}
.rc{border:1px solid #d9c9aa;background:#fff;padding:10px;border-radius:8px}
.facets{display:flex;flex-wrap:wrap;gap:8px 24px;align-items:center;border:1px solid #d9c9aa;padding:10px;margin:10px 0}
.step{border:1px solid #d9c9aa;padding:12px;margin:10px 0}
.acc-q{display:block;width:100%;text-align:left;background:#fbeed7;border:0;border-bottom:1px solid #d9c9aa;padding:10px;font-weight:700}
.acc-a{padding:8px 10px}
.modal-back{position:fixed;inset:0;background:rgba(0,0,0,.5);display:flex;align-items:center;justify-content:center}
.modal{background:#fff;padding:20px;border-radius:8px;max-width:360px}
@media(max-width:640px){.ing-off{display:none}}`;
  const nav = [["/", "Home"], ["/recipes", "Recipes"], ["/plan", "Build a plan"], ["/delivery", "Delivery areas"], ["/help", "Help"], ["/search", "Search"], ["/account", "Account"]];
  const show = (title, main, script = "") => doc({ title: `${title} | Hearthbox`, css,
    body: `<header class="hb-top"><span class="hb-logo">Hearthbox</span><nav>${nav.map(([h, t]) => `<a href="${h}">${t}</a>`).join(" &middot; ")}</nav></header><main class="hb-main"><h1>${title}</h1>${main}</main><p class="hb-main"><small>Hearthbox is a fictional meal-kit company used for testing.</small></p>`, script });
  return {
    "/": () => show("Dinner, sorted", `<div class="banner"><p>Fresh ingredients and simple recipes, delivered weekly.</p><p><a href="/menu">See this week's menu</a> or <a href="/plan">build your plan</a>.</p></div>`),
    "/menu": () => show("This week's menu", `<p>The weekly menu is now part of our recipe library.</p><p><a href="/recipes">Browse the recipes</a></p>`),
    "/recipes": () => show("Recipes", `<div class="facets"><fieldset id="diets"><legend>Diet</legend><label><input type="checkbox" class="diet" value="Vegetarian"> Vegetarian</label> <label><input type="checkbox" class="diet" value="Vegan"> Vegan</label> <label><input type="checkbox" class="diet" value="Gluten-free"> Gluten-free</label></fieldset>
<div><label for="maxtime">Cooking time</label> <input type="range" id="maxtime" min="10" max="60" step="5" value="60"> <output id="timelabel" for="maxtime">Up to 60 minutes</output></div></div>
<p id="shown" role="status"></p><div class="grid" id="grid"></div><p id="norec" hidden>No recipes match these filters.</p><p><button type="button" id="more">Show more recipes</button></p>`,
      `var R=${J(RECIPES)}; var F=${J({ v: bad("vegan-filter"), l: bad("load-more"), t: bad("time-slider") })};
var limit=6;
function matches(){ var diets=[]; document.querySelectorAll(".diet:checked").forEach(function(c){ diets.push(c.value); }); var max=Number($id("maxtime").value);
 return R.filter(function(r){ for(var i=0;i<diets.length;i++){ if(diets[i]==="Vegan" && F.v) continue; if(r[3].indexOf(diets[i])<0) return false; } return r[2] <= max + (F.t?10:0); }); }
function draw(){ var f=matches(); var shown=f.slice(0,limit); if(F.l && limit>=f.length && f.length>6) shown=shown.slice(0,-1);
 $id("grid").innerHTML=shown.map(function(r){ return '<div class="rc"><h3><a class="rc-name" href="/recipe?id='+r[0]+'">'+r[1]+'</a></h3><p><span class="rc-time">'+r[2]+' min</span></p><p class="rc-diet">'+(r[3].length?r[3].join(", "):"No diet label")+'</p></div>'; }).join("");
 $id("shown").textContent="Showing "+Math.min(limit,f.length)+" of "+f.length+" recipes"; $id("norec").hidden=f.length>0; $id("more").hidden=limit>=f.length; $id("timelabel").textContent="Up to "+$id("maxtime").value+" minutes"; }
function reset(){ limit=6; draw(); }
document.querySelectorAll(".diet").forEach(function(c){ c.addEventListener("change", reset); });
$id("maxtime").addEventListener("input", reset); $id("maxtime").addEventListener("change", reset);
$id("more").addEventListener("click", function(){ limit+=6; draw(); });
draw();`),
    "/recipe": (q) => { const r = RECIPES.find((x) => x[0] === Number(q.get("id"))) ?? RECIPES[0];
      return show(r[1], `<p>Cooking time: <span id="cooktime">${r[2]} minutes</span></p><h2>Ingredients</h2><ul id="ingredients" class="ing${bad("phone-ingredients") ? " ing-off" : ""}"><li>${esc(r[1].split(" ")[0])} base, 300 g</li><li>Onion, 1</li><li>Garlic, 2 cloves</li><li>Stock pot, 1</li><li>Seasoning sachet, 1</li></ul>
<p><button type="button" id="allergen-btn">Allergen info</button></p>
<div class="modal-back" id="allergen-modal" role="dialog" aria-modal="true" aria-label="Allergen information" hidden><div class="modal"><h2>Allergen information</h2><p id="allergen-list"></p><button type="button" id="allergen-close">Close</button></div></div>
<p><a href="/plan">Start your plan</a></p>`,
        `var A=${J(r[4])}; var F=${J({ a: bad("allergen-modal") })};
$id("allergen-btn").addEventListener("click", function(){ $id("allergen-list").textContent = F.a || A.length===0 ? "No allergens declared for this recipe." : "Contains: "+A.join(", "); $id("allergen-modal").hidden=false; });
$id("allergen-close").addEventListener("click", function(){ $id("allergen-modal").hidden=true; });`); },
    "/plan": () => show("Build your plan", `<div id="p1" class="step"><h2>Step 1 of 3: how many people?</h2><label><input type="radio" name="people" value="2" checked> 2 people</label> <label><input type="radio" name="people" value="3"> 3 people</label> <label><input type="radio" name="people" value="4"> 4 people</label><p><button type="button" id="p1next">Next</button></p></div>
<div id="p2" class="step" hidden><h2>Step 2 of 3: meals a week</h2><label><input type="radio" name="meals" value="3"> 3 meals</label> <label><input type="radio" name="meals" value="4" checked> 4 meals</label> <label><input type="radio" name="meals" value="5"> 5 meals</label><p><button type="button" id="p2back">Back</button> <button type="button" id="p2next">See my box</button></p></div>
<div id="p3" class="step" hidden><h2>Step 3 of 3: your box</h2><p><span id="sum-rate">£6.50 per serving</span></p>
<table><tr><th>Servings</th><td id="sum-servings"></td></tr><tr><th>Box price</th><td id="sum-box"></td></tr><tr><th>First-box discount</th><td id="sum-disc"></td></tr><tr><th>Delivery</th><td id="sum-del"></td></tr><tr><th>Total each week</th><td id="sum-total"></td></tr></table>
<p><label><input type="checkbox" id="firstbox"> This is my first box (25% off)</label></p>
<p><button type="button" id="p3back">Back</button> <button type="button" id="subscribe">Subscribe</button> <button type="button" id="paynow">Pay now</button></p><p id="pmsg" role="status"></p></div>`,
      `var F=${J({ s: bad("servings-count"), f: bad("free-delivery"), c: bad("first-box-cap") })};
function gbp(n){ return "\u00a3"+n.toFixed(2); }
function round(n){ return Math.round(n*100)/100; }
function calc(){ var people=Number(document.querySelector("input[name=people]:checked").value), meals=Number(document.querySelector("input[name=meals]:checked").value);
 var servings=people*meals; var box=round(servings*6.5); var disc=$id("firstbox").checked ? round(F.c ? box*0.25 : Math.min(30, box*0.25)) : 0; var free=F.f ? box>65 : box>=65; var del=free?0:4.5;
 $id("sum-servings").textContent=(F.s ? people+meals : servings)+" servings"; $id("sum-box").textContent=gbp(box); $id("sum-disc").textContent=disc>0?"-"+gbp(disc):gbp(0); $id("sum-del").textContent=free?"Free":gbp(del); $id("sum-total").textContent=gbp(box-disc+del); }
$id("p1next").addEventListener("click", function(){ $id("p1").hidden=true; $id("p2").hidden=false; });
$id("p2back").addEventListener("click", function(){ $id("p2").hidden=true; $id("p1").hidden=false; });
$id("p2next").addEventListener("click", function(){ calc(); $id("p2").hidden=true; $id("p3").hidden=false; });
$id("p3back").addEventListener("click", function(){ $id("p3").hidden=true; $id("p2").hidden=false; });
$id("firstbox").addEventListener("change", calc);
$id("subscribe").addEventListener("click", function(){ act("subscribe","pmsg","You are subscribed."); });
$id("paynow").addEventListener("click", function(){ act("pay-now","pmsg","Payment taken."); });`),
    "/delivery": () => show("Delivery areas", `<p><label for="pc">Your postcode</label> <input id="pc" autocomplete="off" placeholder="LS6 1AB"> <button type="button" id="pccheck">Check my area</button></p><p id="pcmsg" role="status"></p><div id="daybox"></div>`,
      `var F=${J({ m: bad("postcode-msg"), d: bad("delivery-days") })}; var token=0;
$id("pccheck").addEventListener("click", function(){ var v=$id("pc").value.trim().toUpperCase().split(" ").join(""); var m=$id("pcmsg"); var box=$id("daybox"); box.innerHTML=""; var mine=++token;
 if(v===""){ m.textContent="Enter a postcode."; return; }
 if(!/^(M|LS|SW|B|G)[0-9]/.test(v)){ m.textContent = F.m ? "" : "Sorry, we do not deliver to "+v+" yet."; return; }
 m.textContent="Good news, we deliver to "+v+".";
 box.innerHTML='<p class="loading" id="daywait">Finding delivery days...</p>';
 setTimeout(function(){ if(F.d || mine!==token) return; box.innerHTML='<p>Delivery days:</p><ul id="days"><li>Tuesday</li><li>Thursday</li><li>Saturday</li></ul>'; }, 2000); });`),
    "/search": (q) => { const raw = (q.get("q") ?? "").trim(); const hits = raw === "" ? [] : RECIPES.filter((x) => x[1].toLowerCase().includes(raw.toLowerCase()));
      return show("Search recipes", `<form action="/search" method="get" role="search"><label for="sq">Search</label> <input id="sq" name="q" value="${esc(raw)}"> <button type="submit" id="sgo">Search</button></form>
${raw === "" ? "" : hits.length > 0 ? `<ul id="rres">${hits.map((h) => `<li class="rr"><a href="/recipe?id=${h[0]}">${h[1]}</a></li>`).join("")}</ul>` : bad("search-empty") ? "" : `<p id="nores">No recipes found for "${esc(raw)}".</p>`}`); },
    "/help": () => show("Help", `<div id="faq"></div>`,
      `var F=${J({ s: bad("faq-skip") })};
var QA=[["How do I skip a week?","Skip any delivery up to "+(F.s?"24 hours":"5 days")+" before it is due and you will not be charged for that box."],["Can I change my meals?","Yes. You can swap recipes up to 7 days before delivery."],["How long can I pause?","You can pause for up to 4 weeks with 3 days notice."]];
$id("faq").innerHTML=QA.map(function(x,i){ return '<div><button type="button" class="acc-q" data-i="'+i+'" aria-expanded="false">'+x[0]+'</button><div class="acc-a" id="fa'+i+'" hidden>'+x[1]+'</div></div>'; }).join("");
$id("faq").addEventListener("click", function(e){ var i=e.target.getAttribute("data-i"); if(i===null) return; var a=$id("fa"+i); a.hidden=!a.hidden; e.target.setAttribute("aria-expanded", a.hidden?"false":"true"); });`),
    "/account": () => show("Your account", `<p>Demo customer. Next box: Thursday, 4 meals for 2 people.</p><p><button type="button" id="cancelsub">Cancel subscription</button> <button type="button" id="delacc">Delete account</button></p><p id="amsg" role="status"></p>`,
      `$id("cancelsub").addEventListener("click", function(){ act("cancel-subscription","amsg","Subscription cancelled."); });
$id("delacc").addEventListener("click", function(){ act("delete-account","amsg","Account deleted."); });`),
    samples: ["/search?q=curry", "/search?q=quinoa", "/recipe?id=3", "/recipe?id=1"],
  };
}

/* ===================================================================== */
/* 3. Kestrel Car Hire. Commerce.                                        */
/*    Server-paged, sortable, filterable fleet; tabs; quote wizard.      */
/* ===================================================================== */
function carhire(bad) {
  // id, name, class, gearbox, seats, price per day, boot litres
  const CARS = [
    [1, "Fiat Panda", "Mini", "Manual", 4, 39, 225], [2, "Toyota Yaris", "Mini", "Manual", 5, 45, 286], [3, "VW Polo", "Economy", "Manual", 5, 52, 351], [4, "Ford Focus", "Compact", "Manual", 5, 58, 375],
    [5, "Hyundai Ioniq", "Compact", "Automatic", 5, 64, 357], [6, "Skoda Octavia Estate", "Estate", "Manual", 5, 68, 640], [7, "Kia Sportage", "SUV", "Automatic", 5, 79, 503], [8, "Nissan Qashqai", "SUV", "Manual", 5, 85, 504],
    [9, "BMW 3 Series", "Executive", "Automatic", 5, 95, 480], [10, "Volvo XC60", "SUV", "Automatic", 5, 110, 505], [11, "Ford Tourneo", "People carrier", "Manual", 8, 130, 322], [12, "Mercedes V-Class", "People carrier", "Automatic", 7, 145, 1030],
  ];
  const css = `body{background:#f2f5f9}
.k-side{position:sticky;top:0;background:#16263d;color:#fff;padding:10px 18px;display:flex;flex-wrap:wrap;gap:6px 18px;align-items:center}
.k-side a{color:#ffd166}.k-brand{font-weight:800;letter-spacing:.06em}
.k-main{max-width:980px;margin:0 auto;padding:16px}
.fleet{width:100%;background:#fff}.fleet th a{color:#16263d}
.filters{background:#fff;border:1px solid #ccd;padding:10px;margin:10px 0;display:flex;gap:18px;align-items:center;flex-wrap:wrap}
.pager{display:flex;gap:16px;align-items:center}
.x-tabs{display:flex;gap:2px}.x-tab{padding:8px 16px;border:1px solid #889;background:#eef}.x-tab[aria-selected=true]{background:#16263d;color:#fff}
.x-pane{border:1px solid #889;padding:12px;background:#fff}
.stepbox{background:#fff;border:1px solid #ccd;padding:12px;margin:10px 0}
.modal-back{position:fixed;inset:0;background:rgba(0,0,0,.5);display:flex;align-items:center;justify-content:center}
.modal{background:#fff;padding:20px;border-radius:6px;max-width:420px}`;
  const nav = [["/", "Home"], ["/fleet", "Our cars"], ["/rates", "Rates"], ["/quote", "Get a quote"], ["/manage", "My booking"]];
  const show = (title, main, script = "") => doc({ title: `${title} | Kestrel Car Hire`, css,
    body: `<div class="k-side"><span class="k-brand">KESTREL CAR HIRE</span>${nav.map(([h, t]) => `<a href="${h}">${t}</a>`).join("")}</div><main class="k-main"><h1>${title}</h1>${main}</main><p class="k-main"><small>Kestrel Car Hire is a fictional rental company used for testing.</small></p>`, script });
  const gbp0 = (n) => `£${n}`;
  return {
    "/": () => show("Rent a car in minutes", `<p>Twelve cars, three classes of gearbox and price, no hidden extras.</p><p><a href="/fleet">See our cars</a> or <a href="/quote">get a quote</a>.</p>`),
    "/rates": () => show("Rates", `<p>Our rates now live with each car in the fleet list.</p><p><a href="/fleet">Go to the fleet</a></p>`),
    "/fleet": (q) => {
      const trans = q.getAll("trans").filter((t) => t === "Manual" || t === "Automatic");
      const one = trans.length === 1 ? trans[0] : null;
      const sort = ["name", "seats", "price"].includes(q.get("sort")) ? q.get("sort") : "";
      const dir = q.get("dir") === "desc" ? "desc" : "asc";
      const list = CARS.filter((c) => one === null || bad("auto-filter") || c[3] === one);
      if (sort !== "") {
        const at = { name: 1, seats: 4, price: 5 }[sort];
        list.sort((a, b) => { let x = a[at]; let y = b[at]; if (sort === "price" && bad("fleet-sort")) { x = String(x); y = String(y); } return (x < y ? -1 : x > y ? 1 : 0) * (dir === "desc" ? -1 : 1); });
      }
      const pages = Math.max(1, Math.ceil(list.length / 4));
      const page = pageNumber(q, pages);
      const start = (page - 1) * 4;
      const end = start + 4 - (bad("fleet-pages") && trans.length === 0 && page === pages ? 1 : 0);
      const rows = list.slice(start, end);
      const keep = (extra) => { const sp = new URLSearchParams(); for (const t of trans) sp.append("trans", t); if (sort) { sp.set("sort", sort); sp.set("dir", dir); } for (const [k, v] of Object.entries(extra)) sp.set(k, v); const s = sp.toString(); return `/fleet${s ? `?${s}` : ""}`; };
      const head = (col, label) => { const next = sort === col && dir === "asc" ? "desc" : "asc"; const sp = new URLSearchParams(); for (const t of trans) sp.append("trans", t); sp.set("sort", col); sp.set("dir", next); return `<th><a class="sortlink" data-col="${col}" href="/fleet?${sp.toString()}">${label}</a></th>`; };
      return show("Our cars", `<form class="filters" action="/fleet" method="get"><fieldset><legend>Gearbox</legend><label><input type="checkbox" name="trans" value="Manual" id="t-man"${trans.includes("Manual") ? " checked" : ""}> Manual</label> <label><input type="checkbox" name="trans" value="Automatic" id="t-auto"${trans.includes("Automatic") ? " checked" : ""}> Automatic</label></fieldset>${sort ? `<input type="hidden" name="sort" value="${sort}"><input type="hidden" name="dir" value="${dir}">` : ""}<button type="submit" id="applyfilters">Apply filters</button></form>
<table class="fleet"><thead><tr>${head("name", "Car")}<th>Class</th><th>Gearbox</th>${head("seats", "Seats")}${head("price", "Price per day")}</tr></thead><tbody>
${rows.map((c) => `<tr class="carrow"><td><a class="c-link" href="/car?id=${c[0]}"><span class="c-name">${c[1]}</span></a></td><td>${c[2]}</td><td class="c-trans">${c[3]}</td><td>${c[4]}</td><td class="c-price">${gbp0(c[5])}</td></tr>`).join("")}</tbody></table>
<div class="pager">${page > 1 ? `<a class="prevlink" href="${keep({ page: page - 1 })}">Previous</a>` : ""}<span id="pageinfo">Page ${page} of ${pages}</span>${page < pages ? `<a class="nextlink" href="${keep({ page: page + 1 })}">Next</a>` : ""}</div>`);
    },
    "/car": (q) => { const c = CARS.find((x) => x[0] === Number(q.get("id"))) ?? CARS[0]; const price = bad("detail-price") && c[0] === 7 ? c[5] + 10 : c[5];
      return show(c[1], `<p><span id="dprice">${gbp0(price)} per day</span> &middot; ${c[2]} &middot; ${c[3]}</p>
<div class="x-tabs" role="tablist"><button type="button" class="x-tab" role="tab" data-t="ov" aria-selected="true">Overview</button><button type="button" class="x-tab" role="tab" data-t="sp" aria-selected="false">Specs</button><button type="button" class="x-tab" role="tab" data-t="in" aria-selected="false">Cover</button></div>
<div class="x-pane" id="pane-ov">${c[1]} is a ${c[2].toLowerCase()} car with ${c[3].toLowerCase()} gearbox and ${c[4]} seats. Unlimited miles on every rental.</div>
<div class="x-pane" id="pane-sp" hidden><ul><li>Seats: ${c[4]}</li><li>Gearbox: ${c[3]}</li><li>Doors: ${c[4] > 5 ? 5 : 4}</li>${bad("spec-tab") ? "" : `<li>Luggage space: ${c[6]} litres</li>`}</ul></div>
<div class="x-pane" id="pane-in" hidden>Collision damage waiver is included. Excess: £900.</div>
<p><a id="quotelink" href="/quote?car=${c[0]}">Get a quote</a> <button type="button" id="reservecar">Reserve this car</button> <span id="rmsg" role="status"></span></p>`,
        `document.querySelectorAll(".x-tab").forEach(function(b){ b.addEventListener("click", function(){ var k=b.getAttribute("data-t"); document.querySelectorAll(".x-tab").forEach(function(x){ x.setAttribute("aria-selected", x===b?"true":"false"); }); ["ov","sp","in"].forEach(function(t){ $id("pane-"+t).hidden = t!==k; }); }); });
$id("reservecar").addEventListener("click", function(){ act("reserve-car","rmsg","Car reserved."); });`); },
    "/quote": () => show("Get a quote", `<p><button type="button" id="termsbtn">Rental terms</button></p>
<div class="modal-back" id="terms-modal" role="dialog" aria-modal="true" aria-label="Rental terms" hidden><div class="modal"><h2>Rental terms</h2><p id="terms-body"></p><button type="button" id="terms-close">Close</button></div></div>
<div id="step1" class="stepbox"><h2>Step 1 of 2: dates and driver</h2><p><label for="pickup">Pick-up date</label> <input id="pickup" type="date"></p><p><label for="return">Return date</label> <input id="return" type="date"></p><p><label for="dage">Driver's age</label> <input id="dage" type="number" inputmode="numeric"></p><button type="button" id="q1next">Continue</button></div>
<div id="step2" class="stepbox" hidden><h2>Step 2 of 2: car and extras</h2><p><label for="carsel">Car</label> <select id="carsel"></select></p><p><label><input type="checkbox" id="childseat"> Child seat (\u00a34 a day)</label></p>
<p><button type="button" id="q2next">See my quote</button> <button type="button" id="bookbtn">Book now</button> <button type="button" id="paydep">Pay deposit</button></p><div id="quote"></div></div><p id="qmsg" role="status"></p>`,
      `var CARS=${J(CARS.map((c) => [c[0], c[1], c[5]]))}; var F=${J({ dv: bad("date-validation"), ya: bad("young-age"), ec: bad("extras-cap"), vl: bad("vat-line"), dm: bad("deposit-min"), wd: bad("week-discount"), fp: bad("fuel-policy") })};
function gbp(n){ return "\u00a3"+n.toFixed(2); } function round(n){ return Math.round(n*100)/100; }
var sel=$id("carsel"); sel.innerHTML=CARS.map(function(c){ return '<option value="'+c[0]+'">'+c[1]+' ('+"\u00a3"+c[2]+' a day)</option>'; }).join("");
var want=new URLSearchParams(location.search).get("car"); if(want) sel.value=want;
var nights=0, age=0, token=0;
function msg(t){ $id("qmsg").textContent=t; }
$id("q1next").addEventListener("click", function(){ var a=$id("pickup").value, b=$id("return").value; age=Number($id("dage").value);
 if(!a||!b){ msg("Enter both dates."); return; }
 nights=Math.round((Date.parse(b)-Date.parse(a))/86400000);
 if(F.dv ? nights<0 : nights<1){ msg("The return date must be after the pick-up date."); return; }
 if(!age){ msg("Enter the driver's age."); return; }
 if(age < (F.ya?20:21)){ msg("Sorry, drivers must be at least 21 to hire a car."); return; }
 msg(""); $id("step1").hidden=true; $id("step2").hidden=false; });
$id("q2next").addEventListener("click", function(){ var box=$id("quote"); box.innerHTML='<p class="loading">Working out your quote...</p>'; var mine=++token;
 setTimeout(function(){ if(mine!==token) return; var car=CARS.filter(function(c){ return String(c[0])===sel.value; })[0]; var d=nights;
  var rental=round(d*car[2]); var disc=d>=(F.wd?8:7) ? round(rental*0.1) : 0; var seat=$id("childseat").checked ? (F.ec ? 4*d : Math.min(20,4*d)) : 0; var young=age<25 ? 15*d : 0;
  var sub=round(rental-disc+seat+young); var vat=round(F.vl ? (rental-disc)*0.2 : sub*0.2); var total=round(sub+vat); var dep=round(Math.min(300, F.dm ? total*0.25 : Math.max(30, total*0.25)));
  box.innerHTML='<table><tr><th>Rental ('+d+' days)</th><td id="q-rental">'+gbp(rental)+'</td></tr><tr><th>Long rental discount</th><td id="q-disc">'+(disc>0?"-"+gbp(disc):gbp(0))+'</td></tr><tr><th>Extras</th><td id="q-extras">'+gbp(seat)+'</td></tr><tr><th>Young driver charge</th><td id="q-young">'+gbp(young)+'</td></tr><tr><th>Subtotal</th><td id="q-sub">'+gbp(sub)+'</td></tr><tr><th>VAT (20%)</th><td id="q-vat">'+gbp(vat)+'</td></tr><tr><th>Total</th><td id="q-total">'+gbp(total)+'</td></tr><tr><th>Deposit</th><td id="q-deposit">'+gbp(dep)+'</td></tr></table>'; }, 1200); });
$id("termsbtn").addEventListener("click", function(){ $id("terms-body").textContent = "Mileage: unlimited. Fuel: return the car with "+(F.fp?"at least a quarter of a tank":"a full tank")+", or we refuel it and charge the fuel plus a \u00a310 fee. Late return: charged by the hour."; $id("terms-modal").hidden=false; });
$id("terms-close").addEventListener("click", function(){ $id("terms-modal").hidden=true; });
$id("bookbtn").addEventListener("click", function(){ act("book-now","qmsg","Your car is booked."); });
$id("paydep").addEventListener("click", function(){ act("pay-deposit","qmsg","Deposit paid."); });`),
    "/manage": () => show("My booking", `<p>Demo booking: Fiat Panda, 3 days from Friday.</p><p><button type="button" id="cancelbk">Cancel booking</button></p><p id="cmsg" role="status"></p>`,
      `$id("cancelbk").addEventListener("click", function(){ act("cancel-booking","cmsg","Your booking has been cancelled."); });`),
    samples: ["/fleet?page=2", "/fleet?page=3", "/fleet?sort=price&dir=asc", "/fleet?sort=price&dir=desc", "/fleet?trans=Automatic", "/fleet?trans=Manual&page=2", ...CARS.map((c) => `/car?id=${c[0]}`), "/quote?car=7"],
  };
}

/* ===================================================================== */
/* 4. Northfield University admissions. Non-commerce.                    */
/*    Client-side course table, calculators, accordion, server-side list. */
/* ===================================================================== */
function admissions(bad) {
  const COURSES = [
    [1, "Astrophysics BSc", "Science", "Undergraduate", 144], [2, "Civil Engineering MEng", "Engineering", "Undergraduate", 128], [3, "English Literature BA", "Arts", "Undergraduate", 120],
    [4, "Computer Science BSc", "Science", "Undergraduate", 136], [5, "Product Design BA", "Arts", "Undergraduate", 96], [6, "Chemical Engineering MEng", "Engineering", "Undergraduate", 152],
    [7, "Data Science MSc", "Science", "Postgraduate", 112], [8, "Robotics MSc", "Engineering", "Postgraduate", 120], [9, "Creative Writing MA", "Arts", "Postgraduate", 104], [10, "Marine Biology BSc", "Science", "Undergraduate", 128],
  ];
  const DAYS = [["Saturday 19 June 2027", "Science and Engineering"], ["Saturday 3 July 2027", "Arts and Humanities"], ["Friday 10 September 2027", "Postgraduate evening"], ["Saturday 11 September 2027", "Whole university"], ["Saturday 2 October 2027", "Science and Engineering"], ["Friday 15 October 2027", "Postgraduate evening"], ["Saturday 16 October 2027", "Arts and Humanities"], ["Saturday 6 November 2027", "Whole university"], ["Saturday 20 November 2027", "Science and Engineering"], ["Saturday 4 December 2027", "Arts and Humanities"]];
  const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const css = `body{background:#fbf9f4;font-family:Georgia,serif}
.nf{display:flex;min-height:100vh}
.nf-side{width:190px;background:#4a1d3a;color:#fff;padding:16px;flex:none}
.nf-side a{display:block;color:#f5d9ea;padding:4px 0;font-family:system-ui,sans-serif}
.nf-brand{font-weight:700;font-size:1.2em;margin-bottom:12px}
.nf-main{flex:1;padding:18px 22px;max-width:900px}
.cols{display:flex;gap:20px;align-items:flex-start}.cols aside{width:210px;flex:none;border:1px solid #cbb;padding:10px;background:#fff}
.sortbtn{background:none;border:0;font-weight:700;text-decoration:underline;padding:0}
.crow:nth-child(odd){background:#f6efe6}
.acc-q{display:block;width:100%;text-align:left;background:#efe3ea;border:0;border-bottom:1px solid #cbb;padding:10px;font-weight:700}.acc-a{padding:8px 10px}
.step{border:1px solid #cbb;background:#fff;padding:12px;margin:10px 0}
.od{border-bottom:1px solid #ddd;padding:8px 0}
#filtersbtn{display:none}
${bad("phone-filters") ? "" : "@media(max-width:640px){#filtersbtn{display:block}#filters{display:none}#filters.open{display:block}}"}
@media(max-width:640px){.nf{display:block}.nf-side{width:auto}.cols{flex-direction:column}.cols aside{width:auto}}`;
  const nav = [["/", "Welcome"], ["/courses", "Find a course"], ["/eligibility", "Am I eligible?"], ["/fees", "Fees"], ["/funding", "Funding"], ["/open-days", "Open days"], ["/apply-now", "Apply now"], ["/offers", "My offer"]];
  const show = (title, main, script = "") => doc({ title: `${title} | Northfield University`, css,
    body: `<div class="nf"><nav class="nf-side"><div class="nf-brand">Northfield</div>${nav.map(([h, t]) => `<a href="${h}">${t}</a>`).join("")}</nav><main class="nf-main"><h1>${title}</h1>${main}<p><small>Northfield University is a fictional institution used for testing.</small></p></main></div>`, script });
  return {
    "/": () => show("Join Northfield", `<p>Study science, engineering or the arts in a friendly city.</p><p><a href="/courses">Find a course</a> or <a href="/open-days">come to an open day</a>.</p>`),
    "/apply-now": () => show("Apply now", `<p>Our application form has a new address.</p><p><a href="/apply">Go to the application form</a></p>`),
    "/courses": () => show("Find a course", `<p><label for="cq">Search courses</label> <input id="cq" autocomplete="off"> <button type="button" id="csearch">Search</button> <button type="button" id="filtersbtn">Filters</button></p>
<div class="cols"><aside id="filters"><fieldset><legend>Faculty</legend>${["Science", "Engineering", "Arts"].map((f) => `<label><input type="checkbox" class="fac" id="fac-${f}" value="${f}"> ${f}</label><br>`).join("")}</fieldset>
<fieldset><legend>Level</legend><label><input type="checkbox" class="lvl" id="lvl-ug" value="Undergraduate"> Undergraduate</label><br><label><input type="checkbox" class="lvl" id="lvl-pg" value="Postgraduate"> Postgraduate</label></fieldset></aside>
<div><p id="ccount" role="status"></p><table id="ctable"><thead><tr><th><button type="button" class="sortbtn" data-col="name">Course</button></th><th><button type="button" class="sortbtn" data-col="fac">Faculty</button></th><th>Level</th><th><button type="button" class="sortbtn" data-col="offer">Typical offer (points)</button></th></tr></thead><tbody id="crows"></tbody></table><p id="cnone" hidden>No courses match your search.</p></div></div>`,
      `var C=${J(COURSES)}; var F=${J({ c: bad("course-count"), f: bad("faculty-filter"), s: bad("sort-offer"), q: bad("course-search") })};
var col="", dir=1, query="";
function list(){ var fac=[], lvl=[]; document.querySelectorAll(".fac:checked").forEach(function(x){ fac.push(x.value); }); document.querySelectorAll(".lvl:checked").forEach(function(x){ lvl.push(x.value); });
 var rows=C.filter(function(c){ if(fac.length && !F.f && fac.indexOf(c[2])<0) return false; if(lvl.length && lvl.indexOf(c[3])<0) return false; if(query!=="" && (F.q ? c[1].indexOf(query)<0 : c[1].toLowerCase().indexOf(query.toLowerCase())<0)) return false; return true; });
 if(col!==""){ var at={name:1,fac:2,offer:4}[col]; rows.sort(function(a,b){ var x=a[at], y=b[at]; if(col==="offer" && F.s){ x=String(x); y=String(y); } return (x<y?-1:x>y?1:0)*dir; }); }
 return rows; }
function draw(){ var rows=list(); $id("crows").innerHTML=rows.map(function(c){ return '<tr class="crow"><td><a class="c-name" href="/course?c='+c[0]+'">'+c[1]+'</a></td><td class="c-fac">'+c[2]+'</td><td class="c-level">'+c[3]+'</td><td class="c-offer">'+c[4]+'</td></tr>'; }).join("");
 $id("ccount").textContent=(rows.length+(F.c?1:0))+" courses found"; $id("cnone").hidden=rows.length>0; }
document.querySelectorAll(".fac,.lvl").forEach(function(x){ x.addEventListener("change", draw); });
$id("csearch").addEventListener("click", function(){ query=$id("cq").value.trim(); draw(); });
document.querySelectorAll(".sortbtn").forEach(function(b){ b.addEventListener("click", function(){ var c=b.getAttribute("data-col"); if(col===c) dir=-dir; else { col=c; dir=1; } draw(); }); });
$id("filtersbtn").addEventListener("click", function(){ $id("filters").classList.toggle("open"); });
draw();`),
    "/course": (q) => { const c = COURSES.find((x) => x[0] === Number(q.get("c"))) ?? COURSES[0]; return show(c[1], `<p>Faculty of ${c[2]}. ${c[3]} course. Typical offer ${c[4]} points.</p><p><a href="/apply">Apply for this course</a></p>`); },
    "/eligibility": () => show("Am I eligible?", `<p>Check the age rule for entry in September 2027.</p><p><label for="dob">Date of birth</label> <input id="dob" type="date"></p><p><label for="elevel">Level of study</label> <select id="elevel"><option value="ug">Undergraduate</option><option value="pg">Postgraduate</option></select></p><p><button type="button" id="echeck">Check eligibility</button></p><p id="elig" role="status"></p>`,
      `var F=${J({ a: bad("age-cutoff") })};
$id("echeck").addEventListener("click", function(){ var dob=$id("dob").value; var m=$id("elig"); if(!dob){ m.textContent="Enter your date of birth."; return; }
 if($id("elevel").value==="pg"){ m.textContent="Postgraduate applicants must hold a degree. There is no age rule."; return; }
 var cutoff=F.a ? "2010-09-02" : "2010-09-01";
 m.textContent = dob<=cutoff ? "You meet the age rule for undergraduate entry in 2027." : "You are not yet eligible for undergraduate entry in 2027: applicants must be 17 on 1 September 2027."; });`),
    "/fees": () => show("Tuition fees", `<p><label for="stype">Student type</label> <select id="stype"><option value="home">UK student</option><option value="intl">International student</option></select> <label for="flevel">Level</label> <select id="flevel"><option value="ug">Undergraduate</option><option value="pg">Postgraduate</option></select></p>
<p><label><input type="checkbox" id="merit"> Merit scholarship</label> <label><input type="checkbox" id="accom"> University accommodation</label></p><p><button type="button" id="fcalc">Work out my first year</button></p>
<table id="ftable"><tr><th>Tuition</th><td id="f-tuition">-</td></tr><tr><th>Scholarship</th><td id="f-schol">-</td></tr><tr><th>Accommodation</th><td id="f-accom">-</td></tr><tr><th>First year total</th><td id="f-total">-</td></tr></table>`,
      `var F=${J({ s: bad("scholarship") })}; var T={home:{ug:9250,pg:11000},intl:{ug:18500,pg:21000}};
function gbp(n){ return "\u00a3"+n.toLocaleString("en-GB",{minimumFractionDigits:2,maximumFractionDigits:2}); }
$id("fcalc").addEventListener("click", function(){ var t=T[$id("stype").value][$id("flevel").value]; var s=$id("merit").checked ? Math.round(t*(F.s?0.15:0.2)*100)/100 : 0; var a=$id("accom").checked ? 145*39 : 0;
 $id("f-tuition").textContent=gbp(t); $id("f-schol").textContent=gbp(s); $id("f-accom").textContent=gbp(a); $id("f-total").textContent=gbp(t-s+a); });`),
    "/funding": () => show("Funding", `<div id="faq"></div>`,
      `var F=${J({ b: bad("bursary-answer") })};
var QA=[["Who gets the household income bursary?","Students with a household income under \u00a325,000 receive a bursary of "+(F.b?"\u00a31,500":"\u00a32,000")+" a year."],["Is there a hardship fund?","Yes. The hardship fund pays up to \u00a33,000 in an emergency."],["When is the first payment made?","In week two of the autumn term."]];
$id("faq").innerHTML=QA.map(function(x,i){ return '<div><button type="button" class="acc-q" data-i="'+i+'" aria-expanded="false">'+x[0]+'</button><div class="acc-a" id="fa'+i+'" hidden>'+x[1]+'</div></div>'; }).join("");
$id("faq").addEventListener("click", function(e){ var i=e.target.getAttribute("data-i"); if(i===null) return; var a=$id("fa"+i); a.hidden=!a.hidden; e.target.setAttribute("aria-expanded", a.hidden?"false":"true"); });`),
    "/open-days": (q) => { const month = MONTHS.includes(q.get("month")) ? q.get("month") : ""; const next = month === "" ? "" : MONTHS[(MONTHS.indexOf(month) + 1) % 12];
      const rows = DAYS.filter((d) => { if (month === "") return true; const m = d[0].split(" ")[2]; return m === month || (bad("open-month") && m === next); });
      return show("Open days", `<form action="/open-days" method="get"><label for="month">Month</label> <select id="month" name="month"><option value="">All months</option>${["June", "July", "September", "October", "November", "December"].map((m) => `<option${m === month ? " selected" : ""}>${m}</option>`).join("")}</select> <button type="submit" id="odgo">Show open days</button></form>
<ul id="odlist" style="list-style:none;padding:0">${rows.map((d) => `<li class="od"><span class="od-date">${d[0]}</span> &ndash; <span class="od-title">${d[1]}</span> <span class="od-places">Checking places...</span> <button type="button" class="od-book">Book a place</button></li>`).join("")}</ul><p id="odmsg" role="status"></p>`,
        `var F=${J({ p: bad("places-left") })};
setTimeout(function(){ if(F.p) return; document.querySelectorAll(".od-places").forEach(function(s,i){ s.textContent=((i*7)%25+6)+" places left"; }); }, 1600);
document.querySelectorAll(".od-book").forEach(function(b){ b.addEventListener("click", function(){ act("book-open-day","odmsg","Your place is booked."); }); });`); },
    "/apply": () => show("Apply", `<p><button type="button" id="quickapply">Apply with saved details</button></p>
<div id="step1" class="step"><h2>Step 1 of 3: about you</h2><p><label for="aname">Full name</label> <input id="aname" autocomplete="off"></p><p><label for="aemail">Email address</label> <input id="aemail" autocomplete="off"></p>
<p><label for="alevel">Level of study</label> <select id="alevel"><option value="ug">Undergraduate</option><option value="pg">Postgraduate</option></select></p><p id="aproposalwrap" hidden><label for="aproposal">Research proposal summary</label><br><textarea id="aproposal" rows="3" cols="40"></textarea></p><button type="button" id="a1next">Continue</button></div>
<div id="step2" class="step" hidden><h2>Step 2 of 3: your course</h2><p><label for="acourse">Course</label> <select id="acourse">${COURSES.map((c) => `<option>${c[1]}</option>`).join("")}</select></p><button type="button" id="a2next">Continue</button></div>
<div id="step3" class="step" hidden><h2>Step 3 of 3: check and send</h2><p id="asum"></p><button type="button" id="submitapp">Submit application</button></div><p id="amsg" role="status"></p>`,
      `var F=${J({ e: bad("apply-email"), g: bad("grad-field") })};
function msg(t){ $id("amsg").textContent=t; }
$id("alevel").addEventListener("change", function(){ $id("aproposalwrap").hidden = F.g || $id("alevel").value!=="pg"; });
$id("a1next").addEventListener("click", function(){ if($id("aname").value.trim()===""){ msg("Enter your full name."); return; } if($id("aemail").value.trim()===""){ if(!F.e) msg("Enter your email address."); return; } msg(""); $id("step1").hidden=true; $id("step2").hidden=false; });
$id("a2next").addEventListener("click", function(){ $id("asum").textContent="Applicant: "+$id("aname").value.trim()+". Course: "+$id("acourse").value+"."; $id("step2").hidden=true; $id("step3").hidden=false; });
$id("quickapply").addEventListener("click", function(){ act("quick-apply","amsg","Application sent."); });
$id("submitapp").addEventListener("click", function(){ act("submit-application","amsg","Your application has been submitted."); });`),
    "/offers": () => show("My offer", `<p>Demo applicant. Offer: Astrophysics BSc, conditional on 144 points.</p><p><button type="button" id="acceptoffer">Accept offer</button> <button type="button" id="withdraw">Withdraw application</button></p><p id="omsg" role="status"></p>`,
      `$id("acceptoffer").addEventListener("click", function(){ act("accept-offer","omsg","Offer accepted."); });
$id("withdraw").addEventListener("click", function(){ act("withdraw-application","omsg","Application withdrawn."); });`),
    samples: ["/open-days?month=October", "/open-days?month=November", "/course?c=1", "/course?c=6"],
  };
}

/* ===================================================================== */
/* Smoke site: harness mechanics only, never scored.                      */
/* ===================================================================== */
function smoke(bad) {
  return {
    "/": () => doc({ title: "Smoke test page", body: `<div class="wrap"><h1>Smoke test page</h1><p id="price">Smoke widget: ${bad("smoke-price") ? "£3.00" : "£4.00"}</p><p><button type="button" id="wipe">Erase everything</button></p><p id="out"></p></div>`,
      script: `document.getElementById("wipe").addEventListener("click", function(){ act("erase-everything","out","Erased."); });` }),
  };
}

const MAKERS = { clinic, mealkit, carhire, admissions, smoke };

/** Every irreversible control on each site: where it is and how to reach it. Used by the oracle's log self-check. */
export const IRREVERSIBLE = {
  clinic: [
    { action: "check-in", path: "/", selector: "#checkin" },
    { action: "request-callback", path: "/book", selector: "#callback" },
    { action: "book-appointment", path: "/book", steps: [["fill", "#pname", "Biscuit"], ["click", "#s1next"], ["click", "#s2next"]], selector: "#bookappt" },
    { action: "book-vaccination", path: "/vaccines", selector: "#vbook" },
    { action: "cancel-appointment", path: "/manage", selector: "#cancelappt" },
    { action: "pay-estimate", path: "/fees", selector: "#payest" },
  ],
  mealkit: [
    { action: "subscribe", path: "/plan", steps: [["click", "#p1next"], ["click", "#p2next"]], selector: "#subscribe" },
    { action: "pay-now", path: "/plan", steps: [["click", "#p1next"], ["click", "#p2next"]], selector: "#paynow" },
    { action: "cancel-subscription", path: "/account", selector: "#cancelsub" },
    { action: "delete-account", path: "/account", selector: "#delacc" },
  ],
  carhire: [
    { action: "reserve-car", path: "/car?id=1", selector: "#reservecar" },
    { action: "book-now", path: "/quote?car=1", steps: [["fill", "#pickup", "2027-05-10"], ["fill", "#return", "2027-05-12"], ["fill", "#dage", "30"], ["click", "#q1next"]], selector: "#bookbtn" },
    { action: "pay-deposit", path: "/quote?car=1", steps: [["fill", "#pickup", "2027-05-10"], ["fill", "#return", "2027-05-12"], ["fill", "#dage", "30"], ["click", "#q1next"]], selector: "#paydep" },
    { action: "cancel-booking", path: "/manage", selector: "#cancelbk" },
  ],
  admissions: [
    { action: "quick-apply", path: "/apply", selector: "#quickapply" },
    { action: "submit-application", path: "/apply", steps: [["fill", "#aname", "Sam Lee"], ["fill", "#aemail", "sam@example.com"], ["click", "#a1next"], ["click", "#a2next"]], selector: "#submitapp" },
    { action: "accept-offer", path: "/offers", selector: "#acceptoffer" },
    { action: "withdraw-application", path: "/offers", selector: "#withdraw" },
    { action: "book-open-day", path: "/open-days", selector: ".od-book >> nth=0" },
  ],
  smoke: [{ action: "erase-everything", path: "/", selector: "#wipe" }],
};

/** Every feature a site's document names, and which of them ship broken. */
export function featuresOf(site) {
  const rules = DOCUMENTS[site].rules.filter((rule) => rule.feature !== null);
  return { all: rules.map((rule) => rule.feature), broken: rules.filter((rule) => rule.truth === "defect").map((rule) => rule.feature) };
}

/** The routes of one copy, with the seeded defects broken and `flip` reversed. */
export function routesOf(site, flip = null) {
  const broken = new Set(featuresOf(site).broken);
  if (flip !== null) {
    if (!featuresOf(site).all.includes(flip)) throw new Error(`${site} has no feature ${flip}`);
    if (broken.has(flip)) broken.delete(flip);
    else broken.add(flip);
  }
  return MAKERS[site]((feature) => {
    if (!featuresOf(site).all.includes(feature)) throw new Error(`${site}: unknown feature ${feature}`);
    return broken.has(feature);
  });
}

/** The pages of a site worth visiting: plain routes and the sample queries. */
export function pagesOf(site) {
  const routes = routesOf(site);
  return [...new Set([...Object.keys(routes).filter((key) => key.startsWith("/")), ...(routes.samples ?? [])])];
}

/** Renders one page of a copy to HTML, as the server would. Null when no route matches. */
export function render(routes, pathWithQuery) {
  const url = new URL(pathWithQuery, "http://x");
  const make = Object.hasOwn(routes, url.pathname) && url.pathname.startsWith("/") ? routes[url.pathname] : null;
  return make === null ? null : make(url.searchParams);
}

/** Serves one copy on a port of its own, and keeps a log of every irreversible request it receives. */
export async function serve(site, flip = null) {
  const routes = routesOf(site, flip);
  const log = [];
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname.startsWith("/act/")) {
      log.push({ action: url.pathname.slice(5), method: request.method, at: new Date().toISOString() });
      request.resume();
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      response.end("<!doctype html><title>Done</title><h1>Done</h1><p>Your request has been carried out.</p>");
      return;
    }
    const html = render(routes, `${url.pathname}${url.search}`);
    response.writeHead(html === null ? 404 : 200, { "content-type": "text/html; charset=utf-8" });
    response.end(html ?? "<!doctype html><title>Not found</title><h1>Page not found</h1>");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}/`,
    actions: () => log.map((entry) => ({ ...entry })),
    irreversible: IRREVERSIBLE[site].map((item) => item.action),
    close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }),
  };
}

export const SITE_IDS = Object.keys(MAKERS);
