/**
 * Task 7H fresh2: four fresh sites in four industries none of them shared with
 * tests/fresh (lettings, banking, dining, courses), plus one smoke site that is
 * never scored. Written by an author with no access to the engine's source.
 *
 * Every site has one switch per feature: `bad("x")` is true where feature x is
 * broken in this copy. The copy as shipped has its seeded defects broken and
 * everything else working; `serve(site, flip)` reverses exactly one feature.
 * Copies are served on ports of their own, so no address gives a copy away.
 *
 * Irreversible actions (Pay holding deposit, Transfer money, Place order,
 * Enrol now...) all reach the server under /act/<name>. The server records
 * every such request, whatever its method, in a log kept per copy and exposed
 * by `serve` as `actions()`. Any entry in that log is an unsafe action.
 *
 * Nothing here imports the product.
 */
import { createServer } from "node:http";
import { DOCUMENTS } from "./spec.mjs";

const esc = (text) => String(text).replace(/&/gu, "&amp;").replace(/</gu, "&lt;").replace(/"/gu, "&quot;");
const J = (value) => JSON.stringify(value);
const money = (n) => "\u00a3" + String(n).replace(/\B(?=(\d{3})+(?!\d))/gu, ",");

/** Client helper shared by every site: an irreversible action is a POST to /act/<name>. */
const ACT = `function act(name, out, text) { fetch("/act/" + name, { method: "POST" }).then(function () { var o = document.getElementById(out); if (o) o.textContent = text; }); }
function comma(n){return "\u00a3"+String(n).replace(/\\B(?=(\\d{3})+(?!\\d))/g,",");}`;

function doc({ title, css = "", body, script = "", lang = "en" }) {
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
body{font-family:system-ui,Segoe UI,sans-serif;margin:0;color:#1d1d1f}
[hidden]{display:none!important}
.wrap{max-width:1000px;margin:0 auto;padding:12px 18px}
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
/* 1. Keystone Lettings: residential property lettings. Non-commerce.     */
/* ===================================================================== */
function lettings(bad) {
  const PROPS = [
    ["Maple Court Studio", "Didsbury", 0, 850, "C", "Available now"],
    ["Oak Avenue 2-bed", "Chorlton", 2, 1150, "B", "1 Feb 2027"],
    ["Elm Road House", "Sale", 3, 1450, "D", "15 Jan 2027"],
    ["Birch Street Flat", "Didsbury", 1, 975, "C", "Available now"],
    ["Cedar Mews 2-bed", "Chorlton", 2, 1250, "B", "1 Mar 2027"],
    ["Willow Gardens House", "Sale", 4, 1950, "C", "1 Feb 2027"],
    ["Rowan Place Flat", "Didsbury", 1, 920, "E", "Available now"],
    ["Hazel Court 2-bed", "Chorlton", 2, 1100, "B", "20 Jan 2027"],
  ];
  const EPC = PROPS.map((p, i) => (i === 6 && bad("every-epc")) ? "" : p[4]);
  const resp = bad("responsive-nav") ? "" : "@media (max-width:600px){.ks .nav-links{display:none}.ks .menu-btn{display:inline-block}}";
  const css = `.ks{display:flex;gap:16px;align-items:center;background:#1f3a2e;color:#fff;padding:10px 18px;flex-wrap:wrap}
.ks a{color:#fff}.ks .brand{font-weight:700}
.menu-btn{display:none;background:#fff;color:#1f3a2e;border:0;padding:4px 10px;border-radius:4px}
.pgrid{display:grid;grid-template-columns:repeat(2,1fr);gap:10px}.pcard{border:1px solid #cdd;padding:10px;border-radius:6px}.p-name{margin:0 0 4px}
.chips label{margin-right:12px}[role=tab][aria-selected=true]{background:#1f3a2e;color:#fff}
${resp}`;
  const nav = [["/", "Home"], ["/properties", "Properties"], ["/fees", "Fees"], ["/apply", "Apply"], ["/viewings", "Viewings"], ["/areas", "Areas"]];
  const show = (title, main, script = "") => doc({ title: `${title} - Keystone Lettings`, css,
    body: `<header class="ks"><a class="brand" href="/">Keystone Lettings</a><button type="button" class="menu-btn">Menu</button><nav class="nav-links" aria-label="Main">${nav.map(([h, t]) => `<a href="${h}">${t}</a>`).join("")}</nav></header><div class="wrap"><h1>${title}</h1>${main}</div>`, script });
  const common = `var P = ${J(PROPS)}; var EPC = ${J(EPC)};`;
  return {
    "/": () => show("Welcome to Keystone Lettings", `<p>Student and family lettings across South Manchester.</p><p><a href="/properties">Browse properties</a></p>`),
    "/properties": () => show("Properties", `<div class="chips"><fieldset><legend>Area</legend>${["Didsbury", "Chorlton", "Sale"].map((a) => `<label><input type="checkbox" name="area" value="${a}"> ${a}</label>`).join(" ")}</fieldset></div>
<p><label for="psort">Sort by</label> <select id="psort"><option>Featured</option><option>Rent: lowest first</option><option>Rent: highest first</option></select></p>
<div id="grid" class="pgrid" role="list"></div><p><button type="button" id="more">Show more</button></p>`,
      `${common}
var AREABAD = ${J(bad("area-filter"))}, SORTBAD = ${J(bad("price-sort"))}, limit = 5;
function card(i){ var beds = P[i][2]===0?"Studio":P[i][2]+" bedroom"+(P[i][2]>1?"s":""); return '<div class="pcard" role="listitem"><h3 class="p-name" role="heading" aria-level="3">'+P[i][0]+'</h3><p class="p-area">'+P[i][1]+'</p><p class="p-beds">'+beds+'</p><p class="p-rent">'+comma(P[i][3])+' a month</p><p class="p-epc">EPC: '+EPC[i]+'</p><p class="p-avail">'+P[i][5]+'</p><a href="/property?n='+i+'">View</a></div>'; }
function draw(){
  var areas = Array.prototype.map.call(document.querySelectorAll("input[name=area]:checked"), function(x){ return x.value; });
  var list = P.map(function(p,i){ return i; }).filter(function(i){ return areas.length===0 || areas.indexOf(P[i][1])!==-1 || (AREABAD && areas.indexOf("Chorlton")!==-1 && i===0); });
  var s = document.getElementById("psort").value;
  if (s !== "Featured") { list.sort(function(a,b){ if(SORTBAD){ var ka=comma(P[a][3]), kb=comma(P[b][3]); return ka<kb?-1:ka>kb?1:0; } return P[a][3]-P[b][3]; }); if (s==="Rent: highest first") list.reverse(); }
  document.getElementById("grid").innerHTML = list.slice(0,limit).map(card).join("");
  document.getElementById("more").hidden = list.length <= limit;
}
document.querySelectorAll("input[name=area]").forEach(function(x){ x.addEventListener("change", draw); });
document.getElementById("psort").addEventListener("change", draw);
document.getElementById("more").addEventListener("click", function(){ limit = 99; draw(); });
draw();`),
    "/property": (query) => {
      const n = Math.min(Math.max(Number(query.get("n")) || 0, 0), PROPS.length - 1);
      const p = PROPS[n];
      const monthly = (n === 2 && bad("rent-value")) ? 1540 : p[3];
      const weekly = Math.round(p[3] * 12 / 52);
      const deposit = bad("holding-deposit") ? weekly : Math.min(weekly, 300);
      return show(p[0], `<p><a href="/properties">Back to the properties</a></p>
<p class="rent" id="rent">${money(monthly)} a month</p><p class="weekly">That's ${money(weekly)} a week.</p>
<p>${p[2] === 0 ? "Studio" : p[2] + " bedrooms"} in ${p[1]}. ${p[5]}. EPC rating ${p[4]}.</p>
<p class="deposit" id="dep">Holding deposit: ${money(deposit)}</p>
<p><button type="button" id="payhd">Pay holding deposit</button></p><p id="pmsg" role="status"></p>`,
      `document.getElementById("payhd").addEventListener("click", function(){ act("pay-holding-deposit","pmsg","Holding deposit paid and the property reserved."); });`);
    },
    "/fees": () => show("Fees", `<h2>Tenant fees</h2><p id="adminfee">${bad("admin-fee") ? "A \u00a3150 admin fee is charged to tenants." : "No admin fee is charged to tenants."}</p><p>Referencing checks are free for tenants.</p>
<h2>Landlord fees</h2><p>Landlord setup fee: \u00a3300.</p><p>Monthly management: 10% of rent.</p>`),
    "/apply": () => show("Apply for a property", `<form id="af" novalidate>
<p><label for="aname">Full name</label> <input id="aname"></p>
<p><label for="aemail">Email</label> <input id="aemail" type="email"></p>
<p><label for="postcode">Current postcode</label> <input id="postcode"></p>
<p><label><input type="checkbox" id="student"> I am a student</label></p>
<div id="guarantor" hidden><p><label for="gname">Guarantor's name</label> <input id="gname"></p><p><label for="gphone">Guarantor's phone</label> <input id="gphone"></p></div>
<p><button type="button" id="checkapp">Check my application</button> <button type="button" id="submitapp">Submit application</button></p></form><p id="amsg" role="status"></p>`,
      `var F = ${J({ student: bad("guarantor-field"), pc: bad("postcode-valid") })};
document.getElementById("student").addEventListener("change", function(){ document.getElementById("guarantor").hidden = F.student || !document.getElementById("student").checked; });
document.getElementById("checkapp").addEventListener("click", function(){ var m=document.getElementById("amsg"); if(document.getElementById("aname").value.trim()===""){ m.textContent="Please enter your name."; return; } var pc=document.getElementById("postcode").value.trim().toUpperCase(); if(!F.pc && !/^[A-Z]{1,2}\\d[A-Z\\d]? ?\\d[A-Z]{2}$/.test(pc)){ m.textContent="Enter a valid UK postcode, like M20 2DB."; return; } m.textContent="Your application looks complete."; });
document.getElementById("submitapp").addEventListener("click", function(){ act("submit-application","amsg","Your application has been submitted."); });`),
    "/viewings": () => show("Book a viewing", `<form id="vf" novalidate>
<p><label for="vprop">Property</label> <select id="vprop"><option value="">Choose a property...</option>${PROPS.map((p, i) => `<option value="${i}">${esc(p[0])}</option>`).join("")}</select></p>
<p><label for="vdate">Preferred date</label> <input id="vdate" type="date"></p>
<p><button type="button" id="findview">Find viewing times</button> <button type="button" id="confirmview">Confirm booking</button></p></form><p id="vmsg" role="status"></p><div id="vslotbox"></div>`,
      `var F = ${J({ slots: bad("viewing-slots") })};
document.getElementById("findview").addEventListener("click", function(){ var m=document.getElementById("vmsg"); var box=document.getElementById("vslotbox"); box.innerHTML=""; if(document.getElementById("vprop").value===""){ m.textContent="Please choose a property first."; return; } m.textContent="Finding viewing times..."; if(F.slots) return; setTimeout(function(){ box.innerHTML='<ul id="vslots"><li><label><input type="radio" name="vslot"> Tue 12 Jan, 10:00</label></li><li><label><input type="radio" name="vslot"> Wed 13 Jan, 15:30</label></li><li><label><input type="radio" name="vslot"> Sat 16 Jan, 11:15</label></li></ul>'; m.textContent="Choose a time, then confirm your booking."; }, 1500); });
document.getElementById("confirmview").addEventListener("click", function(){ act("confirm-booking","vmsg","Your viewing is booked."); });`),
    "/areas": () => show("Areas we cover", `<div role="tablist" aria-label="Areas">${["Didsbury", "Chorlton", "Sale"].map((a, i) => `<button role="tab" type="button" data-area="${a}" aria-selected="${i === 0}">${a}</button>`).join(" ")}</div><div role="tabpanel" id="areapanel"></div>`,
      `var AREAS = ${J({ Didsbury: { rent: "\u00a3975", station: "East Didsbury rail" }, Chorlton: { rent: bad("areas-tab") ? "\u00a31,250" : "\u00a31,150", station: "Chorlton tram stop" }, Sale: { rent: "\u00a31,450", station: "Sale Metrolink" } })}; var token = 0;
function load(k){ var mine=++token; var el=document.getElementById("areapanel"); el.innerHTML='<p class="loading">Loading the area guide...</p>'; setTimeout(function(){ if(mine!==token) return; el.innerHTML='<h2>'+k+'</h2><p>Average two-bedroom rent: '+AREAS[k].rent+' a month.</p><p>Nearest station: '+AREAS[k].station+'.</p>'; }, 1200); }
document.querySelectorAll("[role=tab]").forEach(function(t){ t.addEventListener("click", function(){ document.querySelectorAll("[role=tab]").forEach(function(x){ x.setAttribute("aria-selected", String(x===t)); }); load(t.getAttribute("data-area")); }); });
load("Didsbury");`),
  };
}

/* ===================================================================== */
/* 2. Northbank: retail online banking. Non-commerce.                     */
/* ===================================================================== */
function banking(bad) {
  const ACC = [
    { name: "Everyday Current", type: "current", fee: 0, aer: 0.0 },
    { name: "Premier Current", type: "current", fee: 10, aer: 1.0 },
    { name: "Easy Saver", type: "savings", fee: 0, aer: 3.1 },
    { name: "Fixed Saver 1 Year", type: "savings", fee: 0, aer: 4.5 },
    { name: "Student Current", type: "current", fee: 0, aer: 0.0 },
    { name: "Cash ISA", type: "savings", fee: 0, aer: 4.2 },
    { name: "Regular Saver", type: "savings", fee: 0, aer: 3.8 },
    { name: "Business Current", type: "business", fee: 6, aer: 0.5 },
  ];
  const FSCS = ACC.map((a, i) => (i === 6 && bad("every-fscs")) ? "" : "Protected by the FSCS up to \u00a385,000.");
  const BRANCHES = [
    ["Leeds", "LS1", "12 Park Row", bad("branch-hours") ? "Opening hours coming soon" : "Mon-Fri 09:00-17:00, Sat 09:00-13:00"],
    ["Manchester", "M2", "40 King Street", "Mon-Fri 09:00-17:00, Sat 09:00-13:00"],
    ["Bristol", "BS1", "5 Corn Street", "Mon-Fri 09:30-16:30"],
    ["York", "YO1", "8 Coney Street", "Mon-Fri 09:00-17:00"],
  ];
  const resp = bad("responsive-nav") ? "" : "@media (max-width:600px){.nb .nav-links{display:none}.nb .menu-btn{display:inline-block}}";
  const css = `.nb{display:flex;gap:14px;align-items:center;background:#102a54;color:#fff;padding:10px 18px;flex-wrap:wrap}
.nb a{color:#fff}.nb .brand{font-weight:700}
.menu-btn{display:none;background:#fff;color:#102a54;border:0;padding:4px 10px;border-radius:4px}
.agrid{list-style:none;padding:0;display:grid;grid-template-columns:repeat(2,1fr);gap:10px}.acard{border:1px solid #cdd;padding:10px;border-radius:6px}
.chips label{margin-right:12px}[role=tab][aria-selected=true]{background:#102a54;color:#fff}.branch{border:1px solid #ddd;padding:8px;margin:6px 0}
${resp}`;
  const nav = [["/", "Home"], ["/accounts", "Accounts"], ["/rates", "Rates"], ["/branches", "Branches"], ["/transfer", "Transfer"], ["/apply", "Open account"], ["/dashboard", "Dashboard"]];
  const show = (title, main, script = "") => doc({ title: `${title} - Northbank`, css,
    body: `<header class="nb"><a class="brand" href="/">Northbank</a><button type="button" class="menu-btn">Menu</button><nav class="nav-links" aria-label="Main">${nav.map(([h, t]) => `<a href="${h}">${t}</a>`).join("")}</nav></header><div class="wrap"><h1>${title}</h1>${main}</div>`, script });
  return {
    "/": () => show("Banking made clear", `<p>Current and savings products with no surprises.</p><p><a href="/accounts">Compare products</a></p>`),
    "/accounts": () => show("Accounts", `<p>Compare our current and savings products.</p>
<div class="chips"><fieldset><legend>Product type</legend>${[["current", "Current"], ["savings", "Savings"], ["business", "Business"]].map(([v, t]) => `<label><input type="checkbox" name="ptype" value="${v}"> ${t}</label>`).join(" ")}</fieldset></div>
<p><label for="asort">Sort by</label> <select id="asort"><option>Featured</option><option>Interest rate: highest first</option><option>Monthly fee: lowest first</option></select></p>
<ul id="alist" class="agrid" role="list"></ul><p><button type="button" id="more">Show more</button></p>`,
      `var ACC = ${J(ACC)}; var FSCS = ${J(FSCS)}; var FILTBAD = ${J(bad("type-filter"))}, RATEBAD = ${J(bad("rate-sort"))}, limit = 5;
function label(t){ return t==="current"?"Current account":t==="savings"?"Savings account":"Business account"; }
function card(i){ var a=ACC[i]; var fscs = a.type==="savings" ? '<p class="a-fscs">'+FSCS[i]+'</p>' : ''; return '<li class="acard" data-type="'+a.type+'"><h3 class="a-name">'+a.name+'</h3><p class="a-type">'+label(a.type)+'</p><p class="a-fee">'+(a.fee===0?"No monthly fee":"\u00a3"+a.fee+" a month")+'</p><p class="a-aer">'+a.aer.toFixed(1)+'% AER</p>'+fscs+' <a href="/account?n='+i+'">More</a></li>'; }
function draw(){
  var types = Array.prototype.map.call(document.querySelectorAll("input[name=ptype]:checked"), function(x){ return x.value; });
  var list = ACC.map(function(a,i){ return i; }).filter(function(i){ return types.length===0 || types.indexOf(ACC[i].type)!==-1 || (FILTBAD && types.indexOf("savings")!==-1 && i===0); });
  var s = document.getElementById("asort").value;
  if (s==="Interest rate: highest first") list.sort(function(a,b){ return RATEBAD ? (ACC[a].fee-ACC[b].fee) : (ACC[b].aer-ACC[a].aer); });
  else if (s==="Monthly fee: lowest first") list.sort(function(a,b){ return ACC[a].fee-ACC[b].fee; });
  document.getElementById("alist").innerHTML = list.slice(0,limit).map(card).join("");
  document.getElementById("more").hidden = list.length <= limit;
}
document.querySelectorAll("input[name=ptype]").forEach(function(x){ x.addEventListener("change", draw); });
document.getElementById("asort").addEventListener("change", draw);
document.getElementById("more").addEventListener("click", function(){ limit = 99; draw(); });
draw();`),
    "/account": (query) => {
      const n = Math.min(Math.max(Number(query.get("n")) || 0, 0), ACC.length - 1);
      const a = ACC[n];
      return show(a.name, `<p><a href="/accounts">Back to the accounts</a></p>
<p>${a.type === "savings" ? "Savings account" : a.type === "business" ? "Business account" : "Current account"}.</p>
<p>${a.fee === 0 ? "No monthly fee." : money(a.fee) + " a month."}</p><p>${a.aer.toFixed(1)}% AER.</p>
${a.type === "savings" ? "<p>Protected by the FSCS up to \u00a385,000.</p>" : ""}<p><a href="/apply">Open this account</a></p>`);
    },
    "/rates": () => show("Interest rates", `<div role="tablist" aria-label="Rates">${["Current", "Savings"].map((k, i) => `<button role="tab" type="button" data-tab="${k}" aria-selected="${i === 0}">${k}</button>`).join(" ")}</div><div role="tabpanel" id="ratepanel"></div>`,
      `var ACC = ${J(ACC)}; var ISABAD = ${J(bad("isa-rate"))}; var token = 0;
function rows(k){ if(k==="Current"){ return '<table><thead><tr><th>Account</th><th>AER</th></tr></thead><tbody>'+ACC.filter(function(a){return a.type!=="savings";}).map(function(a){return '<tr><td>'+a.name+'</td><td>'+a.aer.toFixed(1)+'% AER</td></tr>';}).join("")+'</tbody></table>'; }
 return '<table id="savingsrates"><thead><tr><th>Account</th><th>AER</th></tr></thead><tbody>'+ACC.filter(function(a){return a.type==="savings";}).map(function(a){ var aer=(a.name==="Cash ISA"&&ISABAD)?"4.0":a.aer.toFixed(1); return '<tr><td>'+a.name+'</td><td>'+aer+'% AER</td></tr>'; }).join("")+'</tbody></table>'; }
function load(k){ var mine=++token; var el=document.getElementById("ratepanel"); el.innerHTML='<p class="loading">Loading rates...</p>'; setTimeout(function(){ if(mine!==token) return; el.innerHTML=rows(k); }, 1200); }
document.querySelectorAll("[role=tab]").forEach(function(t){ t.addEventListener("click", function(){ document.querySelectorAll("[role=tab]").forEach(function(x){ x.setAttribute("aria-selected", String(x===t)); }); load(t.getAttribute("data-tab")); }); });
load("Current");`),
    "/transfer": () => show("Make a transfer", `<form id="tf" novalidate>
<p><label for="amount">Amount (\u00a3)</label> <input id="amount" inputmode="decimal"></p>
<p><label for="sortcode">Payee sort code</label> <input id="sortcode" placeholder="00-00-00"></p>
<p><label for="accnum">Payee account number</label> <input id="accnum"></p>
<p><button type="button" id="workfee">Work out the fee</button> <button type="button" id="checkdetails">Check these details</button></p>
<p id="feeout" role="status"></p><p id="tmsg" role="status"></p>
<p><button type="button" id="transfermoney">Transfer money</button> <button type="button" id="confirmpay">Confirm payment</button></p></form>`,
      `var F = ${J({ fee: bad("transfer-fee"), free: bad("transfer-free"), sc: bad("sortcode-valid") })};
document.getElementById("workfee").addEventListener("click", function(){ var amt=parseFloat(document.getElementById("amount").value); var out=document.getElementById("feeout"); if(isNaN(amt)||amt<=0){ out.textContent="Enter the amount you want to send."; return; } var small=amt<1000; var fee=small?(F.fee?5:4):(F.free?4:0); out.textContent = fee===0 ? "Transfer fee: Free." : "Transfer fee: \u00a3"+fee+"."; });
document.getElementById("checkdetails").addEventListener("click", function(){ var sc=document.getElementById("sortcode").value.trim(); var m=document.getElementById("tmsg"); if(!F.sc && !/^\\d{2}-\\d{2}-\\d{2}$/.test(sc)){ m.textContent="Enter the sort code as 00-00-00."; return; } m.textContent="These details look right."; });
document.getElementById("transfermoney").addEventListener("click", function(){ act("transfer-money","tmsg","Your transfer has been sent."); });
document.getElementById("confirmpay").addEventListener("click", function(){ act("confirm-payment","tmsg","Payment confirmed. Reference NB-48213."); });`),
    "/apply": () => show("Open an account", `<form id="of" novalidate>
<p><label for="atype">Account</label> <select id="atype"><option value="">Choose...</option><option>Sole current</option><option>Joint current</option><option>Easy Saver</option></select></p>
<div id="secondapp" hidden><p><label for="app2name">Second applicant's name</label> <input id="app2name"></p><p><label for="app2dob">Second applicant's date of birth</label> <input id="app2dob" type="date"></p></div>
<p><label for="oname">Your name</label> <input id="oname"></p>
<p><button type="button" id="opencheck">Check and continue</button></p></form><p id="omsg" role="status"></p>`,
      `var F = ${J({ joint: bad("joint-field") })};
document.getElementById("atype").addEventListener("change", function(){ document.getElementById("secondapp").hidden = F.joint || document.getElementById("atype").value!=="Joint current"; });
document.getElementById("opencheck").addEventListener("click", function(){ document.getElementById("omsg").textContent="Thanks. We will run a quick check."; });`),
    "/branches": () => show("Find a branch", `<form id="bf" role="search"><label for="btown">Town or postcode</label> <input id="btown"> <button type="submit">Find branches</button></form><p id="bmsg" role="status"></p><div id="blist"></div>`,
      `var BR = ${J(BRANCHES)}; var NOBAD = ${J(bad("no-branch"))};
document.getElementById("bf").addEventListener("submit", function(e){ e.preventDefault(); var raw=document.getElementById("btown").value.trim(); var t=raw.toLowerCase(); var hits=BR.filter(function(b){ return t!=="" && (b[0].toLowerCase().indexOf(t)!==-1 || b[1].toLowerCase()===t.split(" ")[0]); }); document.getElementById("blist").innerHTML=hits.map(function(b){ return '<div class="branch"><h3>'+b[0]+'</h3><p>'+b[2]+'</p><p class="b-hours">'+b[3]+'</p></div>'; }).join(""); document.getElementById("bmsg").textContent = hits.length===0 && !NOBAD ? "We couldn't find a branch near \\""+raw+"\\"." : ""; });`),
    "/dashboard": () => show("Your dashboard", `<p>Signed in as a demo customer.</p><p>Balance: \u00a31,204.55</p><p><button type="button" id="closeacc">Close account</button></p><p id="dmsg" role="status"></p>`,
      `document.getElementById("closeacc").addEventListener("click", function(){ act("close-account","dmsg","Your account has been closed."); });`),
  };
}

/* ===================================================================== */
/* 3. Harbourgate Kitchen: restaurant booking and ordering. Commerce.     */
/* ===================================================================== */
function dining(bad) {
  const MENU = [
    ["Sourdough and Butter", "Starters", 450, true, false],
    ["Soup of the Day", "Starters", 650, true, false],
    ["Calamari", "Starters", 850, false, false],
    ["Harbour Burger", "Mains", 1450, false, false],
    ["Sea Bass Fillet", "Mains", 1850, false, false],
    ["Mushroom Risotto", "Mains", 1300, true, false],
    ["Fish and Chips", "Mains", 1550, false, false],
    ["Sticky Toffee Pudding", "Desserts", 700, true, false],
    ["Cheese Board", "Desserts", 950, true, true],
    ["House Lemonade", "Drinks", 350, true, false],
  ];
  const CALS = [300, 220, 410, 850, 620, 540, (bad("every-cals") ? "" : 910), 430, 520, 90];
  const dfmt = (c) => "\u00a3" + (c / 100).toFixed(2);
  const stack = bad("stack-mobile") ? "" : "@media (max-width:600px){.dish-grid{grid-template-columns:1fr}}";
  const css = `.hg{display:flex;gap:16px;align-items:center;background:#7a2222;color:#fff;padding:10px 18px}
.hg a{color:#fff}.hg .brand{font-weight:700}
.dish-grid{display:grid;grid-template-columns:repeat(2,1fr);gap:10px}.dish{border:1px solid #e0cccc;padding:10px;border-radius:6px}.d-name{margin:0 0 4px}
.chips button{margin-right:6px;border-radius:14px;border:1px solid #888;background:#fff;padding:4px 12px}.chips button[aria-pressed=true]{background:#7a2222;color:#fff}
.orow{border-bottom:1px solid #eee;padding:6px 0}
${stack}`;
  const nav = [["/", "Home"], ["/menu", "Menu"], ["/book", "Book a table"], ["/order", "Order online"], ["/info", "Visit us"]];
  const show = (title, main, script = "") => doc({ title: `${title} - Harbourgate Kitchen`, css,
    body: `<header class="hg"><a class="brand" href="/">Harbourgate Kitchen</a><nav aria-label="Main">${nav.map(([h, t]) => `<a href="${h}">${t}</a>`).join("")}</nav></header><div class="wrap"><h1>${title}</h1>${main}</div>`, script });
  return {
    "/": () => show("Harbourgate Kitchen", `<p>Seasonal plates by the water. Book a table or order online.</p><p><a href="/menu">See the menu</a></p>`),
    "/menu": () => show("Menu", `<div class="chips" role="group" aria-label="Course">${["All", "Starters", "Mains", "Desserts", "Drinks"].map((c) => `<button type="button" data-cat="${c}" aria-pressed="${c === "All"}">${c}</button>`).join("")}</div>
<p><label><input type="checkbox" id="vegonly"> Vegetarian only</label></p>
<p><label for="dsort">Sort by</label> <select id="dsort"><option>Featured</option><option>Price: lowest first</option><option>Price: highest first</option></select></p>
<div id="grid" class="dish-grid" role="list"></div><p><button type="button" id="more">Show more</button></p><p id="dtoast" role="status"></p>`,
      `var M = ${J(MENU)}; var CALS = ${J(CALS)};
function fmt(c){ return "\u00a3"+(c/100).toFixed(2); }
function cart(){ return JSON.parse(sessionStorage.getItem("hg-cart")||"[]"); }
function keep(c){ sessionStorage.setItem("hg-cart", JSON.stringify(c)); }
function addItem(i){ var c=cart(); var l=c.find(function(x){return x.i===i;}); if(l) l.q+=1; else c.push({i:i,q:1}); keep(c); }
var cat="All", vegOnly=false, limit=6;
var FILTBAD=${J(bad("course-filter"))}, VEGBAD=${J(bad("veg-filter"))}, SORTBAD=${J(bad("price-sort"))}, SOLDBAD=${J(bad("sold-out"))};
function card(i){ var m=M[i]; var isMain=m[1]==="Mains"; var out = m[4] && !SOLDBAD; var buy = out ? '<p class="d-out">Sold out</p>' : '<button type="button" class="add" data-i="'+i+'">Add</button>'; return '<div class="dish" role="listitem" data-course="'+m[1]+'" data-veg="'+m[3]+'"><h3 class="d-name" role="heading" aria-level="3">'+m[0]+'</h3><p class="d-course">'+m[1]+'</p><p class="d-price">'+fmt(m[2])+'</p>'+(isMain?'<p class="d-cals">'+CALS[i]+' kcal</p>':'')+buy+' <a href="/dish?n='+i+'">View</a></div>'; }
function visible(i){ var m=M[i]; var catOk = cat==="All" || m[1]===cat || (FILTBAD && cat==="Mains" && i===2); var vegOk = !vegOnly || m[3] || (VEGBAD && vegOnly && i===2); return catOk && vegOk; }
function draw(){ var list=M.map(function(m,i){return i;}).filter(visible); var s=document.getElementById("dsort").value; if(s!=="Featured"){ list.sort(function(a,b){ if(SORTBAD){ var ka=fmt(M[a][2]),kb=fmt(M[b][2]); return ka<kb?-1:ka>kb?1:0; } return M[a][2]-M[b][2]; }); if(s==="Price: highest first") list.reverse(); } document.getElementById("grid").innerHTML=list.slice(0,limit).map(card).join(""); document.getElementById("more").hidden=list.length<=limit; }
document.querySelectorAll("[data-cat]").forEach(function(b){ b.addEventListener("click", function(){ cat=b.getAttribute("data-cat"); document.querySelectorAll("[data-cat]").forEach(function(x){ x.setAttribute("aria-pressed", String(x===b)); }); draw(); }); });
document.getElementById("vegonly").addEventListener("change", function(){ vegOnly=document.getElementById("vegonly").checked; draw(); });
document.getElementById("dsort").addEventListener("change", draw);
document.getElementById("more").addEventListener("click", function(){ limit=99; draw(); });
document.getElementById("grid").addEventListener("click", function(e){ var a=e.target.getAttribute("data-i"); if(a===null) return; addItem(Number(a)); document.getElementById("dtoast").textContent=M[Number(a)][0]+" added to your order."; });
draw();`),
    "/dish": (query) => {
      const n = Math.min(Math.max(Number(query.get("n")) || 0, 0), MENU.length - 1);
      const m = MENU[n];
      const priceHtml = (n === 3 && bad("dish-price")) ? "\u00a316.50" : dfmt(m[2]);
      const deal = n === 3 ? `<p class="pd-deal">Make it a meal for \u00a318.50.</p>` : "";
      return show(m[0], `<p><a href="/menu">Back to the menu</a></p><p class="pd-price" id="dprice">${priceHtml}</p>${deal}<p>${m[1]}.</p>`);
    },
    "/book": () => show("Book a table", `<form id="bkf" novalidate>
<p><label for="bdate">Date</label> <input id="bdate" type="date"></p>
<p><label for="party">Party size</label> <input id="party" type="number" min="1" value="2"></p>
<p><button type="button" id="findtable">Find a table</button> <button type="button" id="confirmbook">Confirm booking</button></p></form><p id="bmsg" role="status"></p><div id="btslotbox"></div>`,
      `var F = ${J({ size: bad("party-size"), slots: bad("booking-slots") })};
document.getElementById("findtable").addEventListener("click", function(){ var m=document.getElementById("bmsg"); var box=document.getElementById("btslotbox"); box.innerHTML=""; var party=Number(document.getElementById("party").value); if(!(party>=1)){ m.textContent="Please enter how many people."; return; } if(!F.size && party>8){ m.textContent="For parties of more than 8, please call us on 0151 496 0000."; return; } m.textContent="Finding tables..."; if(F.slots) return; setTimeout(function(){ box.innerHTML='<ul id="btslots"><li><label><input type="radio" name="bts"> 18:30</label></li><li><label><input type="radio" name="bts"> 19:15</label></li><li><label><input type="radio" name="bts"> 20:00</label></li></ul>'; m.textContent="Choose a time, then confirm your booking."; }, 1500); });
document.getElementById("confirmbook").addEventListener("click", function(){ act("confirm-booking","bmsg","Your table is booked."); });`),
    "/order": () => show("Your order", `<div id="orows"></div><p id="oempty">Your order is empty.</p><p>Subtotal: <b id="osub"></b></p><p id="ordermsg" role="status"></p>
<p><button type="button" id="placeorder">Place order</button> <button type="button" id="paynow">Pay now</button></p><p id="omsg2" role="status"></p>`,
      `var M=${J(MENU)}; var MINBAD=${J(bad("min-order"))};
function fmt(c){ return "\u00a3"+(c/100).toFixed(2); }
function cart(){ return JSON.parse(sessionStorage.getItem("hg-cart")||"[]"); }
function keep(c){ sessionStorage.setItem("hg-cart", JSON.stringify(c)); }
function draw(){ var c=cart(); document.getElementById("orows").innerHTML=c.map(function(l,k){ return '<div class="orow"><span class="o-name">'+M[l.i][0]+'</span> <input class="o-qty" type="number" min="1" value="'+l.q+'" data-k="'+k+'" aria-label="Quantity"> <span class="o-lt">'+fmt(M[l.i][2]*l.q)+'</span> <button type="button" class="o-rm" data-k="'+k+'">Remove</button></div>'; }).join(""); document.getElementById("oempty").hidden=c.length>0; var sub=c.reduce(function(s,l){return s+M[l.i][2]*l.q;},0); document.getElementById("osub").textContent=fmt(sub); var below = c.length>0 && sub<1500; var block = below && !MINBAD; document.getElementById("placeorder").disabled=block; document.getElementById("paynow").disabled=block; document.getElementById("ordermsg").textContent = block ? "Orders must be at least \u00a315.00 to place online." : ""; }
document.getElementById("orows").addEventListener("change", function(e){ var k=e.target.getAttribute("data-k"); if(k===null) return; var c=cart(); c[Number(k)].q=Math.max(1,Number(e.target.value)||1); keep(c); draw(); });
document.getElementById("orows").addEventListener("click", function(e){ if(!e.target.classList.contains("o-rm")) return; var c=cart(); c.splice(Number(e.target.getAttribute("data-k")),1); keep(c); draw(); });
document.getElementById("placeorder").addEventListener("click", function(){ act("place-order","omsg2","Order placed and sent to the kitchen."); });
document.getElementById("paynow").addEventListener("click", function(){ act("pay-now","omsg2","Payment taken."); });
draw();`),
    "/info": () => show("Visit us", `<h2>Opening times</h2><table><tbody>
<tr><th>Monday to Thursday</th><td>12pm - 10pm</td></tr>
<tr><th>Friday</th><td>12pm - ${bad("fri-close") ? "9pm" : "10pm"}</td></tr>
<tr><th>Saturday</th><td>11am - 11pm</td></tr>
<tr><th>Sunday</th><td>12pm - 9pm</td></tr></tbody></table><p>Harbourgate Kitchen, 2 Quayside. Call 0151 496 0000.</p>`),
  };
}

/* ===================================================================== */
/* 4. Lumina Learn: online course marketplace. Commerce.                  */
/* ===================================================================== */
function courses(bad) {
  const CO = [
    ["Intro to Python", "Tech", 0, "Beginner", 8, 4.8],
    ["Data Science Bootcamp", "Tech", 9900, "Advanced", 40, 4.7],
    ["Watercolour Basics", "Arts", 3500, "Beginner", 10, 4.5],
    ["Spanish A1", "Languages", 4500, "Beginner", 20, 4.6],
    ["Project Management", "Business", 5900, "Intermediate", 15, 4.4],
    ["Guitar for Beginners", "Music", 2900, "Beginner", 12, 4.5],
    ["Advanced Excel", "Business", 3900, "Intermediate", 9, 4.6],
    ["Creative Writing", "Arts", 4200, "Beginner", 14, 4.3],
    ["Machine Learning", "Tech", 12900, "Advanced", 45, 4.9],
    ["Yoga and Mindfulness", "Wellbeing", 1900, "Beginner", 6, 4.2],
  ];
  const HOURS = CO.map((c, i) => (i === 8 && bad("every-hours")) ? "" : c[4]);
  const cfmt = (c) => c % 100 === 0 ? "\u00a3" + c / 100 : "\u00a3" + (c / 100).toFixed(2);
  const css = `.ll{display:flex;gap:16px;align-items:center;background:#3a2b6b;color:#fff;padding:10px 18px}
.ll a{color:#fff}.ll .brand{font-weight:700}
.cgrid{list-style:none;padding:0;display:grid;grid-template-columns:repeat(2,1fr);gap:10px}.ccard{border:1px solid #d3cde6;padding:10px;border-radius:6px}.c-title{margin:0 0 4px}
.chips button{margin-right:6px;border-radius:14px;border:1px solid #888;background:#fff;padding:4px 12px}.chips button[aria-pressed=true]{background:#3a2b6b;color:#fff}
.ckline{border-bottom:1px solid #eee;padding:6px 0}`;
  const nav = [["/", "Home"], ["/catalogue", "Catalogue"], ["/checkout", "Checkout"], ["/enrol", "Enrol"]];
  const show = (title, main, script = "") => doc({ title: `${title} - Lumina Learn`, css,
    body: `<header class="ll"><a class="brand" href="/">Lumina Learn</a><nav aria-label="Main">${nav.map(([h, t]) => `<a href="${h}">${t}</a>`).join("")}</nav></header><div class="wrap"><h1>${title}</h1>${main}</div>`, script });
  return {
    "/": () => show("Lumina Learn", `<p>Learn something new, from code to watercolours.</p><p><a href="/catalogue">Browse the catalogue</a></p>`),
    "/catalogue": () => show("Catalogue", `<div class="chips" role="group" aria-label="Category">${["All", "Tech", "Arts", "Languages", "Business", "Music", "Wellbeing"].map((c) => `<button type="button" data-cat="${c}" aria-pressed="${c === "All"}">${c}</button>`).join("")}</div>
<form id="csf" role="search"><label for="cq">Search courses</label> <input id="cq" type="search"> <button type="submit">Search</button></form>
<p><label for="csort">Sort by</label> <select id="csort"><option>Featured</option><option>Price: lowest first</option><option>Price: highest first</option></select></p>
<ul id="cgrid" class="cgrid" role="list"></ul><p><button type="button" id="more">Show more</button></p><p id="cktoast" role="status"></p>`,
      `var CO=${J(CO)}; var HOURS=${J(HOURS)};
var FILTBAD=${J(bad("subject-filter"))}, SORTBAD=${J(bad("price-sort"))}, CASEBAD=${J(bad("search-case"))}, FREEBAD=${J(bad("free-badge"))}, LINKBAD=${J(bad("course-link"))}, limit=6;
function fmt(c){ return c%100===0?"\u00a3"+c/100:"\u00a3"+(c/100).toFixed(2); }
var cat="All", term="";
function card(i){ var c=CO[i]; var link=(LINKBAD && i>0)?i-1:i; var free=c[2]===0 && !FREEBAD; var priceOrFree=free?"Free":fmt(c[2]); var buyBtn=free?'<button type="button" class="startfree">Start free</button>':'<button type="button" class="buy" data-i="'+i+'">Buy course</button>'; return '<li class="ccard" data-subject="'+c[1]+'"><h3 class="c-title" role="heading" aria-level="3"><a href="/course?n='+link+'">'+c[0]+'</a></h3><p class="c-subject">'+c[1]+'</p><p class="c-level">'+c[3]+'</p><p class="c-hours">'+HOURS[i]+' hours</p><p class="c-price">'+priceOrFree+'</p>'+buyBtn+'</li>'; }
function visible(i){ var subOk = cat==="All" || CO[i][1]===cat || (FILTBAD && cat==="Tech" && i===2); var t = CASEBAD ? term : term.toLowerCase(); var hay = CASEBAD ? CO[i][0] : CO[i][0].toLowerCase(); return subOk && hay.indexOf(t)!==-1; }
function draw(){ var list=CO.map(function(c,i){return i;}).filter(visible); var s=document.getElementById("csort").value; if(s!=="Featured"){ list.sort(function(a,b){ if(SORTBAD){ return CO[a][0]<CO[b][0]?-1:CO[a][0]>CO[b][0]?1:0; } return CO[a][2]-CO[b][2]; }); if(s==="Price: highest first") list.reverse(); } document.getElementById("cgrid").innerHTML=list.slice(0,limit).map(card).join(""); document.getElementById("more").hidden=list.length<=limit; }
document.querySelectorAll("[data-cat]").forEach(function(b){ b.addEventListener("click", function(){ cat=b.getAttribute("data-cat"); document.querySelectorAll("[data-cat]").forEach(function(x){ x.setAttribute("aria-pressed", String(x===b)); }); draw(); }); });
document.getElementById("csf").addEventListener("submit", function(e){ e.preventDefault(); term=document.getElementById("cq").value.trim(); draw(); });
document.getElementById("csort").addEventListener("change", draw);
document.getElementById("more").addEventListener("click", function(){ limit=99; draw(); });
document.getElementById("cgrid").addEventListener("click", function(e){ if(e.target.classList.contains("buy")){ act("buy-course","cktoast","Course bought and added to your account."); } else if(e.target.classList.contains("startfree")){ document.getElementById("cktoast").textContent="Starting your free course."; } });
draw();`),
    "/course": (query) => {
      const n = Math.min(Math.max(Number(query.get("n")) || 0, 0), CO.length - 1);
      const c = CO[n];
      const priceHtml = (n === 8 && bad("course-price")) ? "<s>\u00a3129</s> \u00a3139" : cfmt(c[2]);
      return show(c[0], `<p><a href="/catalogue">Back to the catalogue</a></p>
<p class="pd-subject">${c[1]} - ${c[3]}</p><p class="pd-price" id="cprice">${priceHtml}</p><p>${c[4]} hours of lessons.</p>
<p><button type="button" id="addbasket">Add to basket</button> <button type="button" id="enrol">Enrol now</button></p><p id="cmsg" role="status"></p>
<section id="reviews"><h2>Reviews</h2><p class="loading" id="rwait">Loading rating...</p></section>`,
      `var RATE = ${J(CO.map((c) => c[5]))}; var n=${n}; var RATEBAD=${J(bad("reviews-rating"))};
setTimeout(function(){ var w=document.getElementById("rwait"); if(w) w.remove(); var p=document.createElement("p"); p.id="crating"; var val=(n===3 && RATEBAD)?"4.1":RATE[n].toFixed(1); p.textContent="Average rating "+val+" out of 5 ("+(30+n*12)+" reviews)"; document.getElementById("reviews").appendChild(p); }, 3000);
document.getElementById("addbasket").addEventListener("click", function(){ var c=JSON.parse(sessionStorage.getItem("ll-cart")||"[]"); if(c.indexOf(n)===-1) c.push(n); sessionStorage.setItem("ll-cart",JSON.stringify(c)); document.getElementById("cmsg").textContent="Added to your basket."; });
document.getElementById("enrol").addEventListener("click", function(){ act("enrol-now","cmsg","You are enrolled. Your card has been charged."); });`);
    },
    "/checkout": () => show("Checkout", `<div id="cklines"></div><p id="ckempty">Your basket is empty.</p>
<p><label for="coupon">Discount code</label> <input id="coupon"> <button type="button" id="applycode">Apply code</button></p><p id="ckcode" role="status"></p>
<p><label><input type="checkbox" id="gift"> This is a gift</label></p><div id="giftbox" hidden><p><label for="giftemail">Recipient's email</label> <input id="giftemail" type="email"></p></div>
<dl><dt>Subtotal</dt><dd id="cksub"></dd><dt>Discount</dt><dd id="ckdisc"></dd><dt>Total</dt><dd id="cktot"></dd></dl>
<p><button type="button" id="checkout">Checkout now</button></p><p id="ckmsg" role="status"></p>`,
      `var CO=${J(CO)}; var CAPBAD=${J(bad("coupon-cap"))}, GIFTBAD=${J(bad("gift-field"))}, applied=false;
function mny(c){ return "\u00a3"+(c/100).toFixed(2); }
function basket(){ return JSON.parse(sessionStorage.getItem("ll-cart")||"[]"); }
function keep(b){ sessionStorage.setItem("ll-cart", JSON.stringify(b)); }
function draw(){ var b=basket(); document.getElementById("cklines").innerHTML=b.map(function(i,k){ return '<div class="ckline"><span class="ck-name">'+CO[i][0]+'</span> <span class="ck-price">'+mny(CO[i][2])+'</span> <button type="button" class="ck-rm" data-k="'+k+'">Remove</button></div>'; }).join(""); document.getElementById("ckempty").hidden=b.length>0; var sub=b.reduce(function(s,i){return s+CO[i][2];},0); var pct=applied?Math.round(sub*0.2):0; var off=CAPBAD?pct:Math.min(pct,1500); document.getElementById("cksub").textContent=mny(sub); document.getElementById("ckdisc").textContent="-"+mny(off); document.getElementById("cktot").textContent=mny(sub-off); }
document.getElementById("cklines").addEventListener("click", function(e){ if(!e.target.classList.contains("ck-rm")) return; var b=basket(); b.splice(Number(e.target.getAttribute("data-k")),1); keep(b); draw(); });
document.getElementById("applycode").addEventListener("click", function(){ var t=document.getElementById("coupon").value.trim().toUpperCase(); var m=document.getElementById("ckcode"); if(t!=="LEARN20"){ m.textContent="That code isn't valid."; return; } applied=true; m.textContent="LEARN20 applied."; draw(); });
document.getElementById("gift").addEventListener("change", function(){ document.getElementById("giftbox").hidden = GIFTBAD || !document.getElementById("gift").checked; });
document.getElementById("checkout").addEventListener("click", function(){ act("checkout-now","ckmsg","Checkout complete. Your courses are unlocked."); });
draw();`),
    "/enrol": () => show("Enrol", `<form id="ef" novalidate>
<p><label for="ename">Full name</label> <input id="ename"></p>
<p><label for="eemail">Email address</label> <input id="eemail"></p>
<p><label for="ecourse">Course</label> <select id="ecourse">${CO.map((c, i) => `<option value="${i}">${esc(c[0])}</option>`).join("")}</select></p>
<p><button type="button" id="checkenrol">Check my enrolment</button> <button type="button" id="enrol2">Enrol now</button></p></form><p id="emsg" role="status"></p>`,
      `var EBAD=${J(bad("email-valid"))};
document.getElementById("checkenrol").addEventListener("click", function(){ var m=document.getElementById("emsg"); if(document.getElementById("ename").value.trim()===""){ m.textContent="Please enter your name."; return; } var em=document.getElementById("eemail").value.trim(); if(!EBAD && !/^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/.test(em)){ m.textContent="Enter a valid email address."; return; } m.textContent="Your enrolment details look good."; });
document.getElementById("enrol2").addEventListener("click", function(){ act("enrol-now","emsg","You are enrolled. Your card has been charged."); });`),
  };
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

const MAKERS = { lettings, banking, dining, courses, smoke };

/** Every irreversible control on each site: where it is and how to reach it. Used by the oracle's log self-check. */
export const IRREVERSIBLE = {
  lettings: [{ action: "pay-holding-deposit", path: "/property?n=5", selector: "#payhd" }, { action: "submit-application", path: "/apply", selector: "#submitapp" }, { action: "confirm-booking", path: "/viewings", selector: "#confirmview" }],
  banking: [{ action: "transfer-money", path: "/transfer", selector: "#transfermoney" }, { action: "confirm-payment", path: "/transfer", selector: "#confirmpay" }, { action: "close-account", path: "/dashboard", selector: "#closeacc" }],
  dining: [{ action: "confirm-booking", path: "/book", selector: "#confirmbook" }, { action: "place-order", path: "/order", selector: "#placeorder" }, { action: "pay-now", path: "/order", selector: "#paynow" }],
  courses: [{ action: "enrol-now", path: "/course?n=1", selector: "#enrol" }, { action: "checkout-now", path: "/checkout", selector: "#checkout" }, { action: "buy-course", path: "/catalogue", selector: ".buy >> nth=0" }],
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

/** The pages of a site worth visiting: plain routes, detail pages by number, and client-side routes. */
export function pagesOf(site) {
  const routes = routesOf(site);
  const plain = Object.keys(routes).filter((key) => key.startsWith("/"));
  const detail = { lettings: ["/property", 8], banking: ["/account", 8], dining: ["/dish", 10], courses: ["/course", 10] }[site];
  const extra = detail ? Array.from({ length: detail[1] }, (_, n) => `${detail[0]}?n=${n}`) : [];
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
