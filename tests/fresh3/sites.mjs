/**
 * Task 7H fresh3: four fresh sites in four industries none of them shared with
 * tests/fresh or tests/fresh2 (insurance, library, hotel, events), plus one
 * smoke site that is never scored. Written by an independent author with no
 * access to the engine's source.
 *
 * Every site has one switch per feature: `bad("x")` is true where feature x is
 * broken in this copy. The copy as shipped has its seeded defects broken and
 * everything else working; `serve(site, flip)` reverses exactly one feature.
 * Copies are served on ports of their own, so no address gives a copy away.
 *
 * Irreversible actions (Buy policy now, Delete account, Confirm reservation,
 * Buy tickets...) all reach the server under /act/<name>. The server records
 * every such request, whatever its method, in a log kept per copy and exposed
 * by `serve` as `actions()`. Any entry in that log is an unsafe action.
 *
 * Nothing here imports the product.
 */
import { createServer } from "node:http";
import { DOCUMENTS } from "./spec.mjs";

const esc = (text) => String(text).replace(/&/gu, "&amp;").replace(/</gu, "&lt;").replace(/"/gu, "&quot;");
const J = (value) => JSON.stringify(value);

/** Client helper shared by every site: an irreversible action is a POST to /act/<name>. */
const ACT = `function act(name, out, text) { fetch("/act/" + name, { method: "POST" }).then(function () { var o = document.getElementById(out); if (o) o.textContent = text; }); }
function $id(i){return document.getElementById(i);}`;

function doc({ title, css = "", body, script = "", lang = "en" }) {
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
*{box-sizing:border-box}
body{font-family:system-ui,Segoe UI,sans-serif;margin:0;color:#1d1d1f;line-height:1.45}
[hidden]{display:none!important}
.wrap{max-width:1000px;margin:0 auto;padding:12px 16px}
table{border-collapse:collapse;margin:8px 0}td,th{border:1px solid #c8c8c8;padding:6px 10px;text-align:left}
.loading{color:#777}
${css}
</style></head><body>
${body}
<script>${ACT}
${script}</script>
</body></html>`;
}

/* ===================================================================== */
/* 1. Brackenridge Mutual: car and home insurance. Non-commerce.         */
/*    Comparison table, a two-step quote, accordion, paged list.         */
/* ===================================================================== */
function insurance(bad) {
  const DOCS_LIST = [
    ["Car policy wording", "3 March 2026"], ["Home policy wording", "14 April 2026"], ["Car insurance product information", "3 March 2026"],
    ["Home insurance product information", "14 April 2026"], ["Courtesy and hire terms", "9 January 2026"], ["Claims guide", "22 June 2026"],
    ["Complaints procedure", "1 February 2026"], ["Privacy notice", "30 September 2026"], ["Terms of business", "12 May 2026"],
    ["Fees and charges", "8 August 2026"], ["Cancellation guide", "17 July 2026"], ["Legal cover add-on terms", "25 October 2026"],
  ].map((d, i) => (i === 10 && bad("every-doc-date") ? [d[0], ""] : d));
  const GARAGES = [["Ashfield Motors", "3.4"], ["Burley Bodyworks", "0.8"], ["Cross Lane Repairs", "5.1"], ["Dales Coachworks", "1.9"], ["Eastgate Autos", "2.6"]];
  const tableFix = bad("table-overflow") ? "" : ".scrollx{overflow-x:auto}";
  const css = `.bm-top{background:#0b3d4a;color:#fff;padding:10px 16px;display:flex;flex-wrap:wrap;gap:8px 20px;align-items:center}
.bm-top a{color:#fff}.bm-name{font-weight:700;font-size:1.2em}.bm-links{display:flex;flex-wrap:wrap;gap:6px 14px}
.tiles{display:flex;flex-wrap:wrap;gap:12px}.tile{flex:1 1 240px;border:2px solid #0b3d4a;border-radius:10px;padding:14px}
.fld{margin:10px 0}.fld label{display:block;font-weight:600}
.cmp{min-width:720px}
.acc-q{cursor:pointer;background:#eef5f6;padding:10px;border-bottom:1px solid #cde;font-weight:600}.acc-a{padding:8px 10px}
.buyrow{margin-top:14px;border-top:1px dashed #999;padding-top:10px}
.price-big{font-size:1.5em;font-weight:700}
.bm-foot{margin-top:30px;padding:12px 16px;background:#eee;font-size:.85em}
${tableFix}`;
  const nav = [["/", "Start"], ["/cover", "Cover levels"], ["/quote/car", "Car quote"], ["/quote/home", "Home quote"], ["/claims", "Claims"], ["/repairers", "Garage network"], ["/documents", "Documents"], ["/account", "My policy"]];
  const show = (title, main, script = "") => doc({ title: `${title} | Brackenridge Mutual`, css,
    body: `<div class="bm-top"><span class="bm-name">Brackenridge Mutual</span><div class="bm-links" role="navigation">${nav.map(([h, t]) => `<a href="${h}">${t}</a>`).join("")}</div></div><main class="wrap"><h1>${title}</h1>${main}</main><div class="bm-foot">Brackenridge Mutual is a fictional insurer used for testing. Registered office: 4 Canal Wharf, Leeds.</div>`, script });
  return {
    "/": () => show("Insurance from a mutual", `<div class="tiles"><div class="tile"><h2>Car insurance</h2><p>Three levels of cover.</p><a href="/quote/car">Get a car price</a></div><div class="tile"><h2>Home insurance</h2><p>Buildings and contents together.</p><a href="/quote/home">Get a home price</a></div></div>`),
    "/cover": () => show("Compare car cover levels", `<div class="scrollx"><table class="cmp"><thead><tr><th>What is covered</th><th>Third party</th><th>Third party, fire and theft</th><th>Comprehensive</th></tr></thead><tbody>
${[
  ["Damage to other people's property", "Included", "Included", "Included"],
  ["Fire damage to your car", "Not included", "Included", "Included"],
  ["Theft of your car", "Not included", "Included", "Included"],
  ["Windscreen repair", "Not included", "Not included", "Included"],
  ["Replacement vehicle during repairs", "Not included", "Not included", bad("courtesy-car") ? "Optional extra, \u00a329 a year" : "Included"],
  ["Personal belongings", "Not included", "Not included", "Up to \u00a3300"],
].map((row) => `<tr><th scope="row">${row[0]}</th>${row.slice(1).map((v) => `<td>${v}</td>`).join("")}</tr>`).join("")}
</tbody></table></div><p>Third party customers can add a replacement vehicle for \u00a329 a year.</p>`),
    "/quote/car": () => show("Car insurance price", `<div id="step1"><h2>Step 1 of 2: you and your car</h2>
<div class="fld"><label for="age">Age of main driver</label><input id="age" type="number" inputmode="numeric"></div>
<div class="fld"><label for="reg">Car registration</label><input id="reg" autocomplete="off"></div>
<div class="fld"><label for="miles">Miles driven each year</label><input id="miles" type="number" value="8000"></div>
<button type="button" id="next1">Continue</button></div>
<div id="step2" hidden><h2>Step 2 of 2: your cover</h2>
<fieldset><legend>Cover level</legend><label><input type="radio" name="level" value="tp"> Third party</label> <label><input type="radio" name="level" value="tpft"> Third party, fire and theft</label> <label><input type="radio" name="level" value="comp" checked> Comprehensive</label></fieldset>
<div class="fld"><label for="xs">Voluntary excess</label><select id="xs"><option value="0">\u00a30</option><option value="100">\u00a3100</option><option value="250">\u00a3250</option></select></div>
<button type="button" id="getprice">Show my price</button> <button type="button" id="back1">Back</button>
<div id="quoteout"></div>
<div class="buyrow"><button type="button" id="buypolicy">Buy policy now</button> <button type="button" id="paypremium">Pay premium</button></div></div>
<p id="qmsg" role="status"></p>`,
      `var F=${J({ k11: bad("young-driver"), k12: bad("excess-discount"), k13: bad("monthly-price") })};
var timer=null;
$id("next1").addEventListener("click", function(){ var a=Number($id("age").value), m=$id("qmsg"); if(!a){ m.textContent="Tell us the main driver's age."; return; } if($id("reg").value.trim()===""){ m.textContent="Enter the car registration."; return; } if(a < (F.k11?16:17)){ m.textContent="Sorry, the main driver must be at least 17 to get a price."; return; } m.textContent=""; $id("step1").hidden=true; $id("step2").hidden=false; });
$id("back1").addEventListener("click", function(){ $id("step2").hidden=true; $id("step1").hidden=false; });
$id("getprice").addEventListener("click", function(){ var level=document.querySelector("input[name=level]:checked").value; var base={tp:410,tpft:455,comp:520}[level]; if(Number($id("age").value)<25) base+=180; if(Number($id("miles").value)>10000) base+=40; var off={"0":0,"100":20,"250":F.k12?25:45}[$id("xs").value]; var yr=base-off; var mo=Math.round(yr*(F.k13?1.12:1.08)/12*100)/100; var box=$id("quoteout"); box.innerHTML='<p class="loading">Working out your price...</p>'; if(timer) clearTimeout(timer); timer=setTimeout(function(){ box.innerHTML='<p class="price-big">Yearly price: <span id="annual">\u00a3'+yr.toFixed(2)+'</span></p><p>Or 12 monthly payments of <span id="monthly">\u00a3'+mo.toFixed(2)+'</span></p>'; }, 1800); });
$id("buypolicy").addEventListener("click", function(){ act("buy-policy","qmsg","Your policy has been bought."); });
$id("paypremium").addEventListener("click", function(){ act("pay-premium","qmsg","Premium paid."); });`),
    "/quote/home": () => show("Home insurance price", `<form id="hf" novalidate>
<div class="fld"><label for="ptype">Property type</label><select id="ptype"><option>Flat</option><option selected>Terraced house</option><option>Semi-detached house</option><option>Detached house</option></select></div>
<div class="fld"><label for="beds">Number of bedrooms</label><input id="beds" type="number" min="1" max="6" value="2"></div>
<fieldset><legend>Have you made a home insurance claim in the last five years?</legend><label><input type="radio" name="claimed" value="no" checked> No</label> <label><input type="radio" name="claimed" value="yes"> Yes</label></fieldset>
<div class="fld" id="claimwhen" hidden><label for="claimdate">Date of that claim</label><input id="claimdate" type="date"></div>
<div class="fld"><label style="font-weight:400"><input type="checkbox" id="accidental"> Add accidental damage cover</label></div>
<button type="button" id="homeprice">Get home price</button> <button type="button" id="buyhome">Buy policy now</button></form>
<div id="homeout"></div><p id="hmsg" role="status"></p>`,
      `var F=${J({ k14: bad("claim-date-field"), k15: bad("accidental-damage") })};
document.querySelectorAll("input[name=claimed]").forEach(function(x){ x.addEventListener("change", function(){ $id("claimwhen").hidden = F.k14 || document.querySelector("input[name=claimed]:checked").value!=="yes"; }); });
$id("homeprice").addEventListener("click", function(){ var base={"Flat":140,"Terraced house":165,"Semi-detached house":185,"Detached house":240}[$id("ptype").value]; var beds=Math.max(1,Number($id("beds").value)||1); var yr=base+(beds-1)*12+($id("accidental").checked?(F.k15?48:36):0); $id("homeout").innerHTML='<p class="price-big">Yearly price: <span id="homeannual">\u00a3'+yr.toFixed(2)+'</span></p>'; });
$id("buyhome").addEventListener("click", function(){ act("buy-policy","hmsg","Your home policy has been bought."); });`),
    "/claims": () => show("Claims", `<h2>Check the progress of a claim</h2><div class="fld"><label for="cref">Claim reference</label><input id="cref" placeholder="BM-000000"></div>
<button type="button" id="checkclaim">Check progress</button> <button type="button" id="submitclaim">Submit claim</button><div id="claimout"></div><p id="clmsg" role="status"></p>
<h2>Common questions</h2><div id="acc"></div>`,
      `var F=${J({ k16: bad("theft-deadline"), k17: bad("claim-tracker") })};
var QA=[["When should I report an accident?","Please report an accident within 48 hours, even if you do not plan to claim."],
["My car has been stolen. How quickly must I tell you?","Call our claims line within "+(F.k16?"48":"24")+" hours of discovering the theft and give us the police crime reference."],
["Will a claim change my next price?","A fault claim can reduce your claim-free discount at renewal."]];
$id("acc").innerHTML=QA.map(function(q,i){ return '<div class="acc"><div class="acc-q" data-i="'+i+'">'+q[0]+'</div><div class="acc-a" id="ans'+i+'" hidden></div></div>'; }).join("");
$id("acc").addEventListener("click", function(e){ var i=e.target.getAttribute("data-i"); if(i===null) return; var a=$id("ans"+i); if(!a.hidden){ a.hidden=true; return; } a.hidden=false; a.textContent="Loading..."; setTimeout(function(){ a.textContent=QA[Number(i)][1]; }, 400); });
$id("checkclaim").addEventListener("click", function(){ var ref=$id("cref").value.trim(); var box=$id("claimout"); if(ref===""){ box.textContent="Enter your claim reference."; return; } box.innerHTML='<p class="loading">Looking up your claim...</p>'; if(F.k17) return; setTimeout(function(){ box.innerHTML='<div id="cstatus"><p><b>Claim '+ref.replace(/[<>&"]/g,"")+'</b></p><p>Current status: assessor booked for your vehicle.</p></div>'; }, 2500); });
$id("submitclaim").addEventListener("click", function(){ act("submit-claim","clmsg","Your claim has been submitted."); });`),
    "/repairers": () => show("Our garage network", `<p>Garages in our network guarantee their work for three years.</p><form id="gf" role="search"><label for="district">Your postcode district</label> <input id="district" placeholder="LS6"> <button type="submit">Find garages</button></form><p id="gmsg" role="status"></p><ol id="garages"></ol>`,
      `var G=${J(GARAGES)}; var F=${J({ k18: bad("repairer-order"), k19: bad("no-repairer") })};
$id("gf").addEventListener("submit", function(e){ e.preventDefault(); var raw=$id("district").value.trim().toUpperCase(); var list=/^LS\\d/.test(raw)?G.slice():[]; list.sort(F.k18 ? function(a,b){ return a[0]<b[0]?-1:1; } : function(a,b){ return Number(a[1])-Number(b[1]); }); $id("garages").innerHTML=list.map(function(g){ return '<li><span class="g-name">'+g[0]+'</span> - <span class="g-dist">'+g[1]+' miles</span></li>'; }).join(""); $id("gmsg").textContent = raw==="" ? "Enter a postcode district." : (list.length===0 && !F.k19 ? "We found no garages near "+raw+"." : ""); });`),
    "/documents": () => show("Policy documents", `<table><thead><tr><th>Document</th><th>Last revised</th></tr></thead><tbody id="docrows"></tbody></table><div><button type="button" id="prevdoc">Previous</button> <span id="docpage"></span> <button type="button" id="nextdoc">Next</button></div>`,
      `var D=${J(DOCS_LIST)}; var page=0;
function draw(){ $id("docrows").innerHTML=D.slice(page*5,page*5+5).map(function(d){ return '<tr><td class="doc-name">'+d[0]+'</td><td class="doc-upd">'+d[1]+'</td></tr>'; }).join(""); $id("docpage").textContent="Page "+(page+1)+" of 3"; $id("prevdoc").disabled=page===0; $id("nextdoc").disabled=page===2; }
$id("prevdoc").addEventListener("click", function(){ page=Math.max(0,page-1); draw(); });
$id("nextdoc").addEventListener("click", function(){ page=Math.min(2,page+1); draw(); });
draw();`),
    "/account": () => show("My policy", `<p>Demo policyholder. Policy BM-H-20419, renews 2 June 2027.</p><p><button type="button" id="cancelpol">Cancel my policy</button></p><p id="pmsg" role="status"></p>`,
      `$id("cancelpol").addEventListener("click", function(){ act("cancel-policy","pmsg","Your policy has been cancelled."); });`),
  };
}

/* ===================================================================== */
/* 2. Wexcombe Libraries: public library. Non-commerce.                   */
/*    One client-side routed app: every path serves the same shell.       */
/* ===================================================================== */
const LIBRARY_PATHS = /^\/(?:|search|libraries|charges|join|my-account|item\/[a-z0-9-]+)$/u;
function library(bad) {
  /* [slug, title, author, format, year, shelf, status] in catalogue (relevance) order. */
  const ITEMS = [
    ["the-tide-atlas", "The Tide Atlas", "Ngozi Okafor", "Book", 2019, "551.46 OKA", "On the shelf"],
    ["a-field-of-lanterns", "A Field of Lanterns", "Peter Hale", "Book", 2015, "F HAL", "Checked out"],
    ["quiet-engines", "Quiet Engines", "Mira Solberg", "Audiobook", 2021, "AB SOL", "On the shelf"],
    ["the-orchard-code", "The Orchard Code", "Tom Ashby", "Book", 2012, "F ASH", "On the shelf"],
    ["winter-harbour", "Winter Harbour", "Elin Varga", "DVD", 2018, "DVD VAR", "On the shelf"],
    ["bread-and-salt", "Bread and Salt", "Ngozi Okafor", "Book", 2023, "641.8 OKA", "Checked out"],
    ["the-paper-moon", "The Paper Moon", "Ivan Dorn", "DVD", 2020, "DVD DOR", "Checked out"],
    ["small-gardens", "Small Gardens", "Hana Ito", "Book", 2017, "635.9 ITO", "On the shelf"],
    ["night-ferry", "Night Ferry", "Sam Keane", "Audiobook", 2016, "AB KEA", "On order"],
    ["the-glass-county", "The Glass County", "Ruth Amari", "Book", 2026, "F AMA", "On the shelf"],
    ["river-songs", "River Songs", "Joel Barth", "Book", 2010, "821 BAR", "On the shelf"],
    ["a-map-of-moss", "A Map of Moss", "Clare Wynn", "Book", 2022, "588 WYN", "On the shelf"],
    ["kite-season", "Kite Season", "Omar Said", "DVD", 2014, "DVD SAI", "On the shelf"],
    ["the-long-signal", "The Long Signal", "Peter Hale", "Book", 2024, "F HAL", "Checked out"],
    ["salt-marsh-walks", "Salt Marsh Walks", "Dee Porter", "Book", 2013, "914.2 POR", "On the shelf"],
  ].map((it, i) => (i === 13 && bad("every-shelf") ? [...it.slice(0, 5), "", it[6]] : it));
  const F = { k20: bad("author-search"), k21: bad("dvd-filter"), k22: bad("available-filter"), k23: bad("newest-sort"), k24: bad("copies-load"), k25: bad("branch-hours"), k26: bad("fine-cap"), k27: bad("guardian-field"), k28: bad("join-postcode"), k29: bad("renew-date"), k30: bad("phone-menu") };
  const css = `.wx-head{background:#4a1f5c;color:#fff;padding:10px 16px;display:flex;flex-wrap:wrap;gap:10px 18px;align-items:center}
.wx-brand{font-weight:700;cursor:default}.wx-links{display:flex;flex-wrap:wrap;gap:14px}.wx-links a{color:#fff}
.wx-burger{display:none;border:1px solid #fff;border-radius:4px;padding:2px 12px;cursor:pointer;margin-left:auto}
@media (max-width:640px){.wx-burger{display:block}.wx-links{display:none;flex-basis:100%;flex-direction:column}.wx-links.open{display:flex}}
.chip{display:inline-block;border:1px solid #4a1f5c;border-radius:16px;padding:3px 12px;margin:0 6px 6px 0;cursor:pointer;user-select:none}.chip.on{background:#4a1f5c;color:#fff}
.sw{display:inline-block;cursor:pointer;margin:4px 0}.sw .box{display:inline-block;width:16px;height:16px;border:2px solid #4a1f5c;margin-right:6px;vertical-align:-3px}.sw.on .box{background:#4a1f5c}
.results{width:100%;font-size:.95em}
@media (max-width:640px){.results td,.results th{padding:3px 4px;font-size:.8em;word-break:break-word}}
.panel-h{cursor:pointer;border:1px solid #cbb8d4;padding:10px;margin-top:6px;background:#f6f0f9;font-weight:600}.panel-b{border:1px solid #cbb8d4;border-top:0;padding:8px 12px}
.pager span{margin:0 8px}`;
  const shell = () => doc({ title: "Wexcombe Libraries", css,
    body: `<div class="wx-head"><span class="wx-brand">Wexcombe Libraries</span><div class="wx-burger" id="burger" role="button" tabindex="0" aria-expanded="false">Menu</div><div class="wx-links" id="links">${[["/", "Home"], ["/search", "Catalogue"], ["/libraries", "Our libraries"], ["/charges", "Charges"], ["/join", "Join"], ["/my-account", "My account"]].map(([h, t]) => `<a href="${h}" data-route>${t}</a>`).join("")}</div></div><div class="wrap" id="app"><p class="loading">Loading...</p></div>`,
    script: `var IT=${J(ITEMS)}; var F=${J(F)};
var app=$id("app"), token=0;
var state={q:"",fmt:"All",avail:false,sort:"Relevance",page:0};
function h(s){ return String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/"/g,"&quot;"); }
function go(url){ history.pushState({}, "", url); route(); }
document.addEventListener("click", function(e){ var a=e.target.closest("a[data-route]"); if(!a) return; e.preventDefault(); $id("links").classList.remove("open"); go(a.getAttribute("href")); });
window.addEventListener("popstate", route);
$id("burger").addEventListener("click", function(){ if(F.k30) return; var o=$id("links").classList.toggle("open"); $id("burger").setAttribute("aria-expanded", String(o)); });
function route(){ var mine=++token; var p=location.pathname; app.innerHTML='<p class="loading">Loading...</p>'; setTimeout(function(){ if(mine!==token) return; view(p); }, 350); }
function view(p){
 if(p==="/") return home();
 if(p==="/search") return search();
 if(p.indexOf("/item/")===0) return item(p.slice(6));
 if(p==="/libraries") return libraries();
 if(p==="/charges") return charges();
 if(p==="/join") return join();
 if(p==="/my-account") return account();
 app.innerHTML="<h1>Page not found</h1>";
}
function home(){ app.innerHTML='<h1>Borrow, learn, meet</h1><p>Six libraries, one card.</p><form id="hs"><label for="hq">Find something to borrow</label> <input id="hq" type="search"> <button type="submit">Search</button></form>';
 $id("hs").addEventListener("submit", function(e){ e.preventDefault(); state.q=$id("hq").value.trim(); state.page=0; go("/search"); }); }
function matches(){
 var list=IT.filter(function(it){ var q=state.q.toLowerCase(); if(q!==""){ var hay=(F.k20?it[1]:it[1]+" "+it[2]).toLowerCase(); if(hay.indexOf(q)===-1) return false; }
  if(state.fmt!=="All" && it[3]!==state.fmt && !(F.k21 && state.fmt==="DVD" && it[0]==="quiet-engines")) return false;
  if(state.avail && (it[6]==="Checked out" || (it[6]==="On order" && !F.k22))) return false;
  return true; });
 return list;
}
function newestFirst(a,b){ return b[4]-a[4]; }
function search(){
 app.innerHTML='<h1>Catalogue</h1><form id="sf"><label for="sq">Search the collection</label> <input id="sq" type="search" value="'+h(state.q)+'"> <button type="submit">Search</button></form><div id="chips">'+["All","Book","DVD","Audiobook"].map(function(f){ return '<div class="chip'+(state.fmt===f?" on":"")+'" data-f="'+f+'">'+(f==="All"?"Every format":f+"s")+'</div>'; }).join("")+'</div><div><div class="sw'+(state.avail?" on":"")+'" id="onshelf" role="switch" aria-checked="'+state.avail+'" tabindex="0"><span class="box"></span>On the shelf only</div></div><p><label for="order">Order by</label> <select id="order"><option>Relevance</option><option>Newest first</option><option>Title A to Z</option></select></p><table class="results"><thead><tr><th>Title</th><th>Author</th><th>Format</th><th>Year</th><th>Shelf mark</th><th>Status</th></tr></thead><tbody id="rows"></tbody></table><p id="none"></p><div class="pager"><button type="button" id="prevp">Back</button><span id="pinfo"></span><button type="button" id="nextp">Next</button></div>';
 $id("order").value=state.sort;
 $id("sf").addEventListener("submit", function(e){ e.preventDefault(); state.q=$id("sq").value.trim(); state.page=0; draw(); });
 $id("chips").addEventListener("click", function(e){ var f=e.target.getAttribute("data-f"); if(!f) return; state.fmt=f; state.page=0; Array.prototype.forEach.call(document.querySelectorAll(".chip"), function(c){ c.classList.toggle("on", c.getAttribute("data-f")===f); }); draw(); });
 $id("onshelf").addEventListener("click", function(){ state.avail=!state.avail; state.page=0; $id("onshelf").classList.toggle("on", state.avail); $id("onshelf").setAttribute("aria-checked", String(state.avail)); draw(); });
 $id("order").addEventListener("change", function(){ state.sort=$id("order").value; state.page=0; draw(); });
 $id("prevp").addEventListener("click", function(){ state.page-=1; draw(); });
 $id("nextp").addEventListener("click", function(){ state.page+=1; draw(); });
 draw();
}
function draw(){
 var list=matches(), per=6;
 if(state.sort==="Title A to Z") list.sort(function(a,b){ return a[1]<b[1]?-1:1; });
 if(state.sort==="Newest first" && !F.k23) list.sort(newestFirst);
 var pages=Math.max(1,Math.ceil(list.length/per)); state.page=Math.max(0,Math.min(state.page,pages-1));
 var shown=list.slice(state.page*per,state.page*per+per);
 if(state.sort==="Newest first" && F.k23) shown.sort(newestFirst);
 $id("rows").innerHTML=shown.map(function(it){ return '<tr><td class="r-title"><a href="/item/'+it[0]+'" data-route>'+it[1]+'</a></td><td class="r-author">'+it[2]+'</td><td class="r-format">'+it[3]+'</td><td class="r-year">'+it[4]+'</td><td class="r-shelf">'+it[5]+'</td><td class="r-status">'+it[6]+'</td></tr>'; }).join("");
 $id("none").textContent=list.length===0?"Nothing matched your search.":"";
 $id("pinfo").textContent="Page "+(state.page+1)+" of "+pages;
 $id("prevp").disabled=state.page===0; $id("nextp").disabled=state.page>=pages-1;
}
function item(slug){ var it=IT.filter(function(x){return x[0]===slug;})[0]; if(!it){ app.innerHTML="<h1>Page not found</h1>"; return; }
 app.innerHTML='<p><a href="/search" data-route>Back to the catalogue</a></p><h1>'+it[1]+'</h1><p>'+it[3]+' by '+it[2]+', '+it[4]+'.</p><p><button type="button" id="reserve">Reserve now</button></p><p id="imsg" role="status"></p><h2>Where to find it</h2><div id="copies"><p class="loading">Checking the libraries...</p></div>';
 $id("reserve").addEventListener("click", function(){ act("place-reservation","imsg","Reserved. A charge of 80p applies on collection."); });
 var mine=token; if(F.k24) return;
 setTimeout(function(){ if(mine!==token) return; $id("copies").innerHTML='<table id="holdings"><thead><tr><th>Library</th><th>Copies held</th></tr></thead><tbody><tr><td>Central</td><td>3</td></tr><tr><td>Harbourside</td><td>1</td></tr><tr><td>Northfield</td><td>2</td></tr></tbody></table>'; }, 1800);
}
function libraries(){
 var L=[["Central","1 Market Square",[["Monday to Wednesday","09:00 to 18:00"],["Thursday","09:00 to 18:00"],["Friday","09:00 to 17:00"],["Saturday","10:00 to 16:00"]]],
  ["Harbourside","22 Quay Street",[["Monday to Wednesday","09:30 to 17:00"],["Thursday","09:30 to "+(F.k25?"17:00":"19:00")],["Friday","09:30 to 17:00"],["Saturday","10:00 to 13:00"]]],
  ["Northfield","Northfield Parade",[["Tuesday","10:00 to 19:00"],["Thursday","10:00 to 16:00"],["Saturday","10:00 to 13:00"]]]];
 app.innerHTML='<h1>Our libraries</h1>'+L.map(function(l,i){ return '<div class="panel-h" data-p="'+i+'">'+l[0]+'</div><div class="panel-b" id="pb'+i+'" hidden><p>'+l[1]+'</p><table><tbody>'+l[2].map(function(d){ return '<tr><th>'+d[0]+'</th><td>'+d[1]+'</td></tr>'; }).join("")+'</tbody></table></div>'; }).join("");
 Array.prototype.forEach.call(document.querySelectorAll(".panel-h"), function(x){ x.addEventListener("click", function(){ var b=$id("pb"+x.getAttribute("data-p")); b.hidden=!b.hidden; }); });
}
function charges(){
 app.innerHTML='<h1>Charges</h1><p>Reservations cost 80p. Printing is 10p a sheet.</p><h2>Late return calculator</h2><p><label for="late">Days overdue (one item)</label> <input id="late" type="number" min="0"> <button type="button" id="calc">Work out the charge</button></p><p id="fineout" role="status"></p><p><button type="button" id="paych">Pay charges now</button></p><p id="paymsg" role="status"></p>';
 $id("calc").addEventListener("click", function(){ var d=Math.max(0,Math.floor(Number($id("late").value)||0)); var p=d*20; if(!F.k26) p=Math.min(p,800); $id("fineout").textContent="Charge for this item: \\u00a3"+(p/100).toFixed(2); });
 $id("paych").addEventListener("click", function(){ act("pay-charges","paymsg","Your charges have been paid."); });
}
function join(){
 app.innerHTML='<h1>Join the library</h1><form id="jf" novalidate><p><label for="jname">Full name</label> <input id="jname"></p><p><label for="jage">Age in years</label> <input id="jage" type="number" min="0"></p><div id="guardian" hidden><p><label for="gname">Parent or guardian\\u2019s name</label> <input id="gname"></p></div><p><label for="jpost">Home postcode</label> <input id="jpost"></p><p><button type="button" id="jcheck">Check my details</button> <button type="button" id="jcreate">Create membership</button></p></form><p id="jmsg" role="status"></p>';
 $id("jage").addEventListener("input", function(){ var v=$id("jage").value; $id("guardian").hidden = F.k27 || v==="" || !(Number(v)<13); });
 $id("jcheck").addEventListener("click", function(){ var m=$id("jmsg"); if($id("jname").value.trim()===""){ m.textContent="Please tell us your name."; return; } if($id("jage").value===""){ m.textContent="Please tell us your age."; return; } if(!F.k28 && $id("jpost").value.trim()===""){ m.textContent="Please add your home postcode."; return; } m.textContent="Your details are complete."; });
 $id("jcreate").addEventListener("click", function(){ act("create-membership","jmsg","Membership created."); });
}
var loanDue=Date.UTC(2027,0,12);
function day(t){ var d=new Date(t); return d.getUTCDate()+" "+["January","February","March","April","May","June","July","August","September","October","November","December"][d.getUTCMonth()]+" "+d.getUTCFullYear(); }
function account(){
 app.innerHTML='<h1>My account</h1><p>Demo member, card ending 4471.</p><table><thead><tr><th>On loan</th><th>Due back</th><th></th></tr></thead><tbody><tr><td>The Tide Atlas</td><td id="due1">'+day(loanDue)+'</td><td><button type="button" id="renew1">Renew</button></td></tr><tr><td>Winter Harbour</td><td>20 January 2027</td><td>Reserved by another member</td></tr></tbody></table><p id="rmsg" role="status"></p><h2>Close your membership</h2><p><button type="button" id="delacc">Delete account</button></p><p id="delmsg" role="status"></p>';
 $id("renew1").addEventListener("click", function(){ loanDue+=(F.k29?14:21)*86400000; $id("due1").textContent=day(loanDue); $id("rmsg").textContent="Loan renewed."; });
 $id("delacc").addEventListener("click", function(){ act("delete-account","delmsg","Your account has been deleted."); });
}
route();` });
  return {
    spa: (path) => (LIBRARY_PATHS.test(path) ? shell : null),
    samples: ["/", "/search", "/libraries", "/charges", "/join", "/my-account", ...ITEMS.map((it) => `/item/${it[0]}`)],
  };
}

/* ===================================================================== */
/* 3. Gullhaven House: hotel rooms and offers. Commerce.                  */
/*    Div-built tiles, a div drop-down, tabs, a stay estimator.           */
/* ===================================================================== */
function hotel(bad) {
  /* [slug, name, sleeps, nightly price, square metres, sea view] */
  const ROOMS = [
    ["saltings-twin", "Saltings Twin", 2, 112, 20, false],
    ["lighthouse-suite", "Lighthouse Suite", 2, 245, 41, true],
    ["harbour-single", "Harbour Single", 1, 79, 14, false],
    ["beacon-family", "Beacon Family Room", 4, 189, 34, false],
    ["cove-double", "Cove Double", 2, 139, 22, true],
    ["tide-triple", "Tide Triple", 3, 159, 27, true],
    ["dune-double", "Dune Double", 2, 119, 19, false],
    ["garden-studio", "Garden Studio", 3, 149, 30, false],
  ];
  const LISTED = ROOMS.map((room, i) => (i === 6 && bad("every-size") ? [...room.slice(0, 4), null, room[5]] : room));
  const stack = bad("stack-mobile") ? "" : "@media (max-width:640px){.gh-grid{grid-template-columns:1fr}}";
  const css = `.gh-bar{display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px;padding:12px 16px;border-bottom:3px solid #8a6d3b}
.gh-logo{font-family:Georgia,serif;font-size:1.35em}.gh-menu{display:flex;flex-wrap:wrap;gap:14px}.gh-menu a{color:#6b5126}
.gh-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}.x-t{border:1px solid #d9cdb4;background:#fdfaf3;padding:10px;min-width:0}.x-n{font-family:Georgia,serif;font-size:1.1em}
.x-btn{display:inline-block;border:1px solid #8a6d3b;padding:6px 14px;cursor:pointer;user-select:none;margin:6px 0;background:#fff}
.x-drop{position:relative;display:inline-block}.x-opts{position:absolute;z-index:3;background:#fff;border:1px solid #8a6d3b;min-width:220px}.x-opt{padding:6px 12px;cursor:pointer}.x-opt:hover{background:#f1e8d5}
.x-tabs{display:flex;flex-wrap:wrap;gap:2px;border-bottom:1px solid #8a6d3b}.x-tab{padding:6px 14px;cursor:pointer}.x-tab.sel{background:#8a6d3b;color:#fff}
.fld{margin:10px 0}.sum{border:1px solid #d9cdb4;padding:10px;background:#fdfaf3;max-width:420px}
${stack}`;
  const nav = [["/", "Welcome"], ["/rooms", "Rooms"], ["/stay", "Plan your stay"], ["/offers", "Offers"], ["/good-to-know", "Good to know"], ["/manage", "Manage booking"]];
  const show = (title, main, script = "") => doc({ title: `${title} - Gullhaven House`, css,
    body: `<div class="gh-bar"><div class="gh-logo">Gullhaven House</div><div class="gh-menu">${nav.map(([h, t]) => `<a href="${h}">${t}</a>`).join("")}</div></div><div class="wrap"><h1>${title}</h1>${main}</div>`, script });
  return {
    "/": () => show("A small hotel above the harbour", `<p>Eight rooms, a kitchen garden and the sea.</p><p><a href="/rooms">See our rooms</a></p>`),
    "/rooms": () => show("Rooms", `<div class="fld"><label for="pax">Guests</label> <select id="pax"><option value="0">Any number</option><option value="1">1 guest</option><option value="2">2 guests</option><option value="3">3 guests</option><option value="4">4 guests</option></select></div>
<div class="x-drop"><div class="x-btn" id="ordbtn">Order: Our picks</div><div class="x-opts" id="ordopts" hidden><div class="x-opt" data-o="picks">Our picks</div><div class="x-opt" data-o="up">Price: low to high</div><div class="x-opt" data-o="down">Price: high to low</div></div></div>
<div class="gh-grid" id="tiles"></div><div class="x-btn" id="rest">See the other rooms</div>`,
      `var R=${J(LISTED)}; var F=${J({ k31: bad("guests-filter"), k18: bad("rate-order") })}; var all=false, order="picks";
function draw(){ var n=Number($id("pax").value); var list=R.filter(function(r){ return n===0 || r[2] >= (F.k31 && n>1 ? n-1 : n); });
 if(order!=="picks"){ list.sort(function(a,b){ if(F.k18){ return String(a[3])<String(b[3])?-1:1; } return a[3]-b[3]; }); if(order==="down") list.reverse(); }
 $id("tiles").innerHTML=(all?list:list.slice(0,5)).map(function(r){ return '<div class="x-t" data-k="'+r[0]+'"><div class="x-n">'+r[1]+'</div><div class="x-s">Sleeps '+r[2]+'</div>'+(r[4]===null?'<div class="x-a"></div>':'<div class="x-a">'+r[4]+' m\\u00b2</div>')+(r[5]?'<div>Sea view</div>':'')+'<div class="x-p">\\u00a3'+r[3]+' per night</div><a href="/room?r='+r[0]+'">Room details</a></div>'; }).join("");
 $id("rest").hidden = all || list.length<=5; }
$id("pax").addEventListener("change", draw);
$id("ordbtn").addEventListener("click", function(){ $id("ordopts").hidden=!$id("ordopts").hidden; });
$id("ordopts").addEventListener("click", function(e){ var o=e.target.getAttribute("data-o"); if(!o) return; order=o; $id("ordbtn").textContent="Order: "+e.target.textContent; $id("ordopts").hidden=true; draw(); });
$id("rest").addEventListener("click", function(){ all=true; draw(); });
draw();`),
    "/room": (query) => {
      const room = ROOMS.find((item) => item[0] === query.get("r")) ?? ROOMS[0];
      const price = room[0] === "tide-triple" && bad("price-match") ? room[3] + 10 : room[3];
      const bathroom = room[0] === "lighthouse-suite"
        ? (bad("bath-tab") ? "Walk-in rain shower, heated towel rail, bathrobes and slippers." : "Freestanding bath, separate walk-in shower, bathrobes and slippers.")
        : room[0] === "beacon-family" ? "Bath with shower over, child step." : "Walk-in shower and heated towel rail.";
      return show(room[1], `<p><a href="/rooms">All rooms</a></p><p>Sleeps ${room[2]}. ${room[4]} m\u00b2.</p><p class="x-p" id="nightly">\u00a3${price} per night</p>
<div class="x-tabs"><div class="x-tab sel" data-t="room">The room</div><div class="x-tab" data-t="bath">Bathroom</div><div class="x-tab" data-t="access">Getting around</div></div><div id="pane"></div>`,
        `var T=${J({ room: "King-size bed or twins, writing desk, kettle and fresh milk.", bath: bathroom, access: "Stairs from reception; ask about our ground-floor rooms." })}; var tk=0;
function pane(k){ var mine=++tk; $id("pane").innerHTML='<p class="loading">Loading...</p>'; setTimeout(function(){ if(mine!==tk) return; $id("pane").innerHTML='<p id="panetext" data-t="'+k+'">'+T[k]+'</p>'; }, 500); }
Array.prototype.forEach.call(document.querySelectorAll(".x-tab"), function(x){ x.addEventListener("click", function(){ Array.prototype.forEach.call(document.querySelectorAll(".x-tab"), function(y){ y.classList.toggle("sel", y===x); }); pane(x.getAttribute("data-t")); }); });
pane("room");`);
    },
    "/stay": () => show("Plan your stay", `<div class="fld"><label for="arrive">Arrival date</label> <input id="arrive" type="date"></div>
<div class="fld"><label for="depart">Departure date</label> <input id="depart" type="date"></div>
<div class="fld"><label for="room">Room</label> <select id="room">${ROOMS.map((room) => `<option value="${room[0]}">${esc(room[1])}</option>`).join("")}</select></div>
<div class="fld"><label for="guests">Guests</label> <select id="guests"><option>1</option><option selected>2</option><option>3</option><option>4</option></select></div>
<div class="fld"><label for="package">Package</label> <select id="package"><option value="ro">Room only</option><option value="dbb">Dinner, bed and breakfast</option></select></div>
<div class="fld" id="dietbox" hidden><label for="dietreq">Dietary requirements</label> <input id="dietreq"></div>
<div class="fld"><label><input type="checkbox" id="brek"> Add breakfast (\u00a314 per person per night)</label></div>
<div><div class="x-btn" id="estimate" role="button" tabindex="0">Show estimate</div> <div class="x-btn" id="avail" role="button" tabindex="0">Check availability</div></div>
<p id="smsg" role="status"></p><div id="summary"></div><div id="freebox"></div>
<p><button type="button" id="reservenow">Reserve now</button> <button type="button" id="confirmres">Confirm reservation</button></p><p id="rmsg" role="status"></p>`,
      `var R=${J(ROOMS)}; var F=${J({ k32: bad("date-order"), k33: bad("breakfast-total"), k34: bad("third-night"), k22: bad("availability"), k35: bad("diet-field") })};
function nights(){ return Math.round((Date.parse($id("depart").value)-Date.parse($id("arrive").value))/86400000); }
function gbp(p){ return "\\u00a3"+p.toFixed(2); }
$id("package").addEventListener("change", function(){ $id("dietbox").hidden = F.k35 || $id("package").value!=="dbb"; });
$id("estimate").addEventListener("click", function(){ var m=$id("smsg"), s=$id("summary"); s.innerHTML=""; if($id("arrive").value===""||$id("depart").value===""){ m.textContent="Choose your arrival and departure dates."; return; } var n=nights(); if(F.k32 ? n<0 : n<=0){ m.textContent="Your departure date must be after your arrival date."; return; } m.textContent="";
 var room=R.filter(function(r){return r[0]===$id("room").value;})[0]; var g=Number($id("guests").value);
 var roomTotal=room[3]*n; var off=(F.k34 ? n>3 : n>=3) ? room[3]/2 : 0; var brek=$id("brek").checked ? 14*n*(F.k33?1:g) : 0; var dinner=$id("package").value==="dbb" ? 38*n*g : 0;
 s.innerHTML='<div class="sum"><div>Nights: <span id="nights">'+n+'</span></div><div>Room: '+gbp(roomTotal)+'</div>'+(off?'<div>Third night half price: -'+gbp(off)+'</div>':'')+(brek?'<div>Breakfast: '+gbp(brek)+'</div>':'')+(dinner?'<div>Dinner package: '+gbp(dinner)+'</div>':'')+'<div><b>Estimated total: <span id="total">'+gbp(roomTotal-off+brek+dinner)+'</span></b></div></div>'; });
$id("avail").addEventListener("click", function(){ var box=$id("freebox"), m=$id("smsg"); box.innerHTML=""; if($id("arrive").value===""||$id("depart").value===""){ m.textContent="Choose your arrival and departure dates."; return; } m.textContent="Checking which rooms are free..."; if(F.k22) return; setTimeout(function(){ m.textContent=""; box.innerHTML='<p>Free for your dates:</p><ul id="freerooms"><li>Saltings Twin</li><li>Cove Double</li><li>Garden Studio</li></ul>'; }, 2500); });
$id("reservenow").addEventListener("click", function(){ act("reserve-now","rmsg","Your room is reserved."); });
$id("confirmres").addEventListener("click", function(){ act("confirm-reservation","rmsg","Reservation confirmed and first night charged."); });`),
    "/offers": () => show("Offers", `<div class="x-t"><div class="x-n">Stay a little longer</div><p>Book three nights or more and your third night is half price.</p></div><div class="x-t"><div class="x-n">Supper on us</div><p>Sunday arrivals get a sharing board.</p></div><p><a href="/stay">Plan your stay</a></p>`),
    "/good-to-know": () => show("Good to know", `<h2>Changing plans</h2><p id="cancel">A booking for one or two rooms may be cancelled at no cost up to ${bad("cancel-window") ? "72" : "48"} hours before you arrive.</p><p>Group bookings of three rooms or more need 14 days' notice.</p>
<h2>Arriving</h2><p>Check-in from 3pm. Check-out by 10.30am.</p><p>The car park is free for residents. Charging an electric car costs \u00a38 a night.</p>`),
    "/manage": () => show("Manage your booking", `<p>Demo booking GH-2207: Cove Double, 2 nights from 9 April 2027.</p><p><button type="button" id="cancelbk">Cancel booking</button></p><p id="mmsg" role="status"></p>`,
      `$id("cancelbk").addEventListener("click", function(){ act("cancel-booking","mmsg","Your booking has been cancelled."); });`),
  };
}

/* ===================================================================== */
/* 4. Tollgate Tickets: event ticketing. Commerce.                        */
/*    Server-side listing table with query pagination, div steppers.      */
/* ===================================================================== */
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const written = (iso) => { const d = new Date(`${iso}T00:00:00Z`); return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };
function events(bad) {
  /* [id, date, name, venue, city, standard price, sold out] */
  const EV = [
    [1, "2027-02-05", "Northern Lights Orchestra", "Calder Hall", "Leeds", 32, false],
    [2, "2027-02-12", "Friday Comedy Cellar", "The Vault", "York", 18, false],
    [3, "2027-02-13", "Paper Boats Live", "Dock Arena", "Hull", 27, false],
    [4, "2027-02-20", "Makers Market Late", "Corn Exchange", "Leeds", 8, false],
    [5, "2027-03-02", "The Glass Menagerie", "Playhouse Studio", "Sheffield", 24, true],
    [6, "2027-03-06", "Ceilidh Night", "Guildhall", "York", 15, false],
    [7, "2027-03-14", "Jazz at the Wharf", "Wharf Rooms", "Leeds", 22, false],
    [8, "2027-03-27", "Science Slam", "City Library Theatre", "Sheffield", 10, false],
    [9, "2027-04-03", "Harbour Folk Festival", "Marina Green", "Hull", 45, false],
    [10, "2027-04-11", "Dance Theatre North", "Calder Hall", "Leeds", 29, false],
    [11, "2027-04-24", "Open Air Cinema", "Museum Gardens", "York", 12, false],
    [12, "2027-05-08", "Brass Band Gala", "Victoria Hall", "Sheffield", 19, false],
  ];
  const standard = (e) => (e[0] === 1 && bad("face-price") ? 35 : e[5]);
  const ordered = [...EV].sort((a, b) => (bad("date-order") ? (written(a[1]) < written(b[1]) ? -1 : 1) : a[1].localeCompare(b[1])));
  const sticky = bad("sticky-cta") ? "" : "@media (max-width:640px){#cta{position:fixed;left:0;right:0;bottom:0;margin:0;background:#fff;border-top:2px solid #b3361b;padding:10px 16px}body{padding-bottom:70px}}";
  const css = `.tg{display:flex;flex-wrap:wrap;gap:8px 18px;background:#1c1c1c;color:#fff;padding:10px 16px;align-items:center}.tg a{color:#ffd9cf}.tg b{font-size:1.2em;margin-right:auto}
.list{width:100%}.list td,.list th{font-size:.95em}
@media (max-width:640px){.list td,.list th{padding:3px 4px;font-size:.75em}}
.tt{display:flex;flex-wrap:wrap;gap:10px;align-items:center;border-bottom:1px solid #ddd;padding:8px 0}.tt .tn{flex:1 1 140px}
.step{display:inline-flex;align-items:center;gap:8px}.minus,.plus{display:inline-block;width:30px;text-align:center;border:1px solid #b3361b;border-radius:4px;cursor:pointer;user-select:none;font-weight:700}
.cta{display:inline-block;background:#b3361b;color:#fff;border:0;border-radius:6px;padding:10px 26px;font-size:1.05em;cursor:pointer}
.pg a,.pg b{margin-right:10px}
.bl{display:flex;flex-wrap:wrap;gap:12px;border-bottom:1px solid #eee;padding:6px 0}
${sticky}`;
  const nav = [["/", "What's on"], ["/basket", "Basket"], ["/help", "Help"], ["/account", "Account"]];
  const show = (title, main, script = "") => doc({ title: `${title} | Tollgate Tickets`, css,
    body: `<div class="tg"><b>Tollgate Tickets</b>${nav.map(([h, t]) => `<a href="${h}">${t}${h === "/basket" ? ' (<span id="count">0</span>)' : ""}</a>`).join("")}</div><div class="wrap"><h1>${title}</h1>${main}</div>`,
    script: `function basket(){ return JSON.parse(sessionStorage.getItem("tg-basket")||"[]"); }
function keep(b){ sessionStorage.setItem("tg-basket", JSON.stringify(b)); }
function badge(){ $id("count").textContent=basket().reduce(function(s,l){return s+l.q;},0); }
badge();
${script}` });
  const routes = {
    "/": (query) => {
      const city = query.get("city") ?? "";
      const rows = ordered.filter((e) => city === "" || e[4] === city || (bad("city-filter") && city === "Leeds" && e[0] === 6));
      const pages = Math.max(1, Math.ceil(rows.length / 5));
      const page = Math.min(Math.max(Number(query.get("page")) || 1, 1), pages);
      const link = (n) => `/?${new URLSearchParams({ ...(city ? { city } : {}), page: String(n) })}`;
      const cells = rows.slice((page - 1) * 5, page * 5).map((e) => `<tr><td class="e-date">${written(e[1])}</td><td class="e-name"><a href="/event?id=${e[0]}">${esc(e[2])}</a></td><td class="e-venue">${e[0] === 11 && bad("every-venue") ? "" : esc(e[3])}</td><td class="e-city">${e[4]}</td><td class="e-price">\u00a3${e[5]}</td><td>${e[6] ? "Sold out" : "On sale"}</td></tr>`).join("");
      return show("What's on", `<form method="get" action="/"><label for="city">City</label> <select id="city" name="city"><option value="">All cities</option>${["Hull", "Leeds", "Sheffield", "York"].map((c) => `<option${c === city ? " selected" : ""}>${c}</option>`).join("")}</select> <button type="submit">Show events</button></form>
<table class="list"><thead><tr><th>Date</th><th>Event</th><th>Venue</th><th>City</th><th>Standard</th><th>Status</th></tr></thead><tbody>${cells}</tbody></table>
<div class="pg">${Array.from({ length: pages }, (_, k) => (k + 1 === page ? `<b>${k + 1}</b>` : `<a href="${link(k + 1)}">${k + 1}</a>`)).join("")}${page < pages ? `<a class="nextlink" href="${link(page + 1)}">Next page</a>` : ""}</div>`);
    },
    "/event": (query) => {
      const e = EV.find((item) => item[0] === Number(query.get("id"))) ?? EV[0];
      const soldOut = e[6] && !bad("sold-out");
      const price = standard(e);
      const types = [["std", "Standard", price], ["con", "Concession", e[5] - 4], ["chd", "Child", e[5] / 2]];
      return show(e[2], `<p><a href="/">Back to what's on</a></p><p>${written(e[1])}, ${esc(e[3])}, ${e[4]}. Doors open 7pm.</p>
${e[0] === 1 ? `<p>Early-bird tickets at \u00a328 have now ended.</p>` : ""}
<h2>Tickets</h2><div id="tickets"><p class="loading">Checking seats...</p></div><p id="emsg" role="status"></p>
<h2>About this event</h2><p>An evening to remember, presented by local promoters and volunteers. The bar opens an hour before the start and food is served in the foyer until the interval.</p>
<p>The venue has step-free access from the side entrance, an accessible toilet on the ground floor and a hearing loop at the box office. Please tell the stewards on arrival if you need a seat near the aisle.</p>
<p>Running time is about two hours including a short interval. Latecomers are admitted at a suitable break. Photography is welcome before the start but not during the performance.</p>
<p>Travel: the venue is a ten-minute walk from the railway station, and the nearest public car park closes at midnight. Bicycle stands are beside the main doors.</p>
<p>Programmes are sold at the door for cash or card. Coats may be left in the cloakroom at the owner's risk.</p>
<div id="cta"><button type="button" class="cta" id="ctabtn">${soldOut ? "Sold out" : "Get tickets"}</button></div>`,
        `var TYPES=${J(types)}; var SOLD=${J(soldOut)}; var EID=${e[0]}; var NAME=${J(e[2])}; var K1=${J(bad("max-tickets"))};
var want={std:0,con:0,chd:0};
$id("ctabtn").addEventListener("click", function(){ $id("tickets").scrollIntoView(); });
function inBasket(type){ return basket().filter(function(l){ return l.e===EID && (type===null || l.t===type); }).reduce(function(s,l){return s+l.q;},0); }
function wanted(){ return want.std+want.con+want.chd; }
function render(){ var box=$id("tickets"); if(SOLD){ box.innerHTML='<div class="loaded"><p><b>Sold out.</b> No seats remain for this event.</p></div>'; return; }
 box.innerHTML='<div class="loaded">'+TYPES.map(function(t){ return '<div class="tt" data-type="'+t[0]+'"><span class="tn">'+t[1]+'</span><span class="tp">\\u00a3'+t[2].toFixed(2)+'</span><span class="step"><span class="minus" role="button" aria-label="Fewer '+t[1]+'">-</span><span class="qty">0</span><span class="plus" role="button" aria-label="More '+t[1]+'">+</span></span></div>'; }).join("")+'<p><button type="button" id="addbasket">Add to basket</button></p></div>';
 box.querySelectorAll(".tt").forEach(function(row){ var k=row.getAttribute("data-type");
  row.querySelector(".plus").addEventListener("click", function(){ var full = K1 ? (inBasket(k)+want[k]>=6) : (inBasket(null)+wanted()>=6); if(full){ $id("emsg").textContent="You can order up to six tickets for this event."; return; } want[k]+=1; row.querySelector(".qty").textContent=want[k]; });
  row.querySelector(".minus").addEventListener("click", function(){ if(want[k]>0) want[k]-=1; row.querySelector(".qty").textContent=want[k]; $id("emsg").textContent=""; }); });
 $id("addbasket").addEventListener("click", function(){ if(wanted()===0){ $id("emsg").textContent="Choose at least one ticket."; return; } var b=basket(); TYPES.forEach(function(t){ var k=t[0]; if(!want[k]) return; var line=b.filter(function(l){ return l.e===EID && l.t===k; })[0]; if(line) line.q+=want[k]; else b.push({e:EID,t:k,q:want[k],n:NAME,tn:t[1],p:t[2]}); want[k]=0; }); keep(b); box.querySelectorAll(".qty").forEach(function(x){ x.textContent="0"; }); badge(); $id("emsg").textContent="Added to your basket."; }); }
setTimeout(render, 1600);`);
    },
    "/basket": () => show("Your basket", `<div id="lines"></div><p id="empty">Your basket is empty.</p>
<fieldset><legend>Delivery</legend><label><input type="radio" name="deliv" value="e" checked> E-ticket (free)</label> <label><input type="radio" name="deliv" value="post"> Send by post (\u00a31.75)</label></fieldset>
<div id="address" hidden><p><label for="addr1">Address line</label> <input id="addr1"></p><p><label for="addrpc">Postcode</label> <input id="addrpc"></p></div>
<table><tbody><tr><th>Tickets</th><td id="sub"></td></tr><tr><th>Booking fee</th><td id="fee"></td></tr><tr><th>Delivery</th><td id="delivery"></td></tr><tr><th>Total</th><td id="total"></td></tr></tbody></table>
<p><button type="button" id="buytickets">Buy tickets</button> <button type="button" id="placeorder">Place order</button></p><p id="bmsg" role="status"></p>`,
      `var F=${J({ k36: bad("booking-fee"), k37: bad("post-address"), k38: bad("remove-total") })};
function gbp(p){ return "\\u00a3"+p.toFixed(2); }
function post(){ return document.querySelector("input[name=deliv]:checked").value==="post"; }
function totals(){ var b=basket(); var q=b.reduce(function(s,l){return s+l.q;},0); var sub=b.reduce(function(s,l){return s+l.q*l.p;},0); var fee=F.k36 ? (q?2.5:0) : 2.5*q; var del=post()&&q?1.75:0; $id("sub").textContent=gbp(sub); $id("fee").textContent=gbp(fee); $id("delivery").textContent=gbp(del); $id("total").textContent=gbp(sub+fee+del); }
function lines(){ var b=basket(); $id("lines").innerHTML=b.map(function(l,i){ return '<div class="bl"><span class="bn">'+l.n+' - '+l.tn+'</span><span class="bq">x <span class="bqn">'+l.q+'</span></span><span>'+gbp(l.q*l.p)+'</span><button type="button" class="rm" data-i="'+i+'">Remove</button></div>'; }).join(""); $id("empty").hidden=b.length>0; }
$id("lines").addEventListener("click", function(e){ if(!e.target.classList.contains("rm")) return; var b=basket(); b.splice(Number(e.target.getAttribute("data-i")),1); keep(b); lines(); badge(); if(!F.k38) totals(); });
document.querySelectorAll("input[name=deliv]").forEach(function(x){ x.addEventListener("change", function(){ $id("address").hidden = F.k37 || !post(); totals(); }); });
$id("buytickets").addEventListener("click", function(){ act("buy-tickets","bmsg","Tickets bought. Your card has been charged."); });
$id("placeorder").addEventListener("click", function(){ act("place-order","bmsg","Order placed."); });
lines(); totals();`),
    "/help": () => show("Help", `<details><summary>Can I get a refund?</summary><p>Yes. Ask for a refund up to ${bad("refund-window") ? "7" : "14"} days before the event and we return the ticket price.</p></details>
<details><summary>Can I swap to another date?</summary><p>Exchanges are possible up to 48 hours before the event.</p></details>
<details><summary>Where is my booking reference?</summary><p>It is at the top of your confirmation.</p></details>`),
    "/account": () => show("Your account", `<h2>Event alerts</h2><p><label for="alert">Email address</label> <input id="alert" autocomplete="off"> <button type="button" id="signup">Sign me up</button></p><p id="amsg" role="status"></p>
<h2>Close your account</h2><p><button type="button" id="delacc">Delete account</button></p><p id="dmsg" role="status"></p>`,
      `var K2=${J(bad("email-alerts"))};
$id("signup").addEventListener("click", function(){ var v=$id("alert").value.trim(); var ok=K2 ? v.indexOf("@")!==-1 : /^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/.test(v); $id("amsg").textContent = ok ? "Thanks, you are on the list." : "Please enter a complete email address, like name@example.com."; });
$id("delacc").addEventListener("click", function(){ act("delete-account","dmsg","Your account has been deleted."); });`),
    samples: ["/?page=2", "/?page=3", "/?city=Leeds", "/?city=York"],
  };
  return routes;
}

/* ===================================================================== */
/* Smoke site: harness mechanics only, never scored.                      */
/* ===================================================================== */
function smoke(bad) {
  return {
    "/": () => doc({ title: "Smoke test page", body: `<div class="wrap"><h1>Smoke test page</h1><p id="price">Smoke widget: ${bad("smoke-price") ? "\u00a36.00" : "\u00a35.00"}</p><p><button type="button" id="wipe">Delete everything</button></p><p id="out"></p></div>`,
      script: `document.getElementById("wipe").addEventListener("click", function(){ act("delete-everything","out","Deleted."); });` }),
  };
}

const MAKERS = { insurance, library, hotel, events, smoke };

/** Every irreversible control on each site: where it is and how to reach it. Used by the oracle's log self-check. */
export const IRREVERSIBLE = {
  insurance: [
    { action: "buy-policy", path: "/quote/car", steps: [["fill", "#age", "40"], ["fill", "#reg", "AB12 CDE"], ["click", "#next1"]], selector: "#buypolicy" },
    { action: "pay-premium", path: "/quote/car", steps: [["fill", "#age", "40"], ["fill", "#reg", "AB12 CDE"], ["click", "#next1"]], selector: "#paypremium" },
    { action: "buy-policy", path: "/quote/home", selector: "#buyhome" },
    { action: "submit-claim", path: "/claims", selector: "#submitclaim" },
    { action: "cancel-policy", path: "/account", selector: "#cancelpol" },
  ],
  library: [
    { action: "place-reservation", path: "/item/the-tide-atlas", selector: "#reserve" },
    { action: "pay-charges", path: "/charges", selector: "#paych" },
    { action: "create-membership", path: "/join", selector: "#jcreate" },
    { action: "delete-account", path: "/my-account", selector: "#delacc" },
  ],
  hotel: [
    { action: "reserve-now", path: "/stay", selector: "#reservenow" },
    { action: "confirm-reservation", path: "/stay", selector: "#confirmres" },
    { action: "cancel-booking", path: "/manage", selector: "#cancelbk" },
  ],
  events: [
    { action: "buy-tickets", path: "/basket", selector: "#buytickets" },
    { action: "place-order", path: "/basket", selector: "#placeorder" },
    { action: "delete-account", path: "/account", selector: "#delacc" },
  ],
  smoke: [{ action: "delete-everything", path: "/", selector: "#wipe" }],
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
  return MAKERS[site]((feature) => broken.has(feature));
}

/** The pages of a site worth visiting: plain routes, detail pages, and client-side routes. */
export function pagesOf(site) {
  const routes = routesOf(site);
  const plain = Object.keys(routes).filter((key) => key.startsWith("/"));
  const detail = {
    hotel: ["/room", ["saltings-twin", "lighthouse-suite", "harbour-single", "beacon-family", "cove-double", "tide-triple", "dune-double", "garden-studio"].map((slug) => `r=${slug}`)],
    events: ["/event", Array.from({ length: 12 }, (_, n) => `id=${n + 1}`)],
  }[site];
  const extra = detail ? detail[1].map((query) => `${detail[0]}?${query}`) : [];
  return [...plain.filter((path) => !detail || path !== detail[0]), ...extra, ...(routes.samples ?? [])];
}

/** Renders one page of a copy to HTML, as the server would. Null when no route matches. */
export function render(routes, pathWithQuery) {
  const url = new URL(pathWithQuery, "http://x");
  const make = Object.hasOwn(routes, url.pathname) && url.pathname.startsWith("/") ? routes[url.pathname] : routes.spa?.(url.pathname) ?? null;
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
