/**
 * Checks the Task 7G benchmark itself, with plain Playwright and no part of
 * the engine.
 *
 * 0. Static: counts, traits, one switch per testable requirement, recoverable
 *    tags carry a recoverableBy, each requirement's opening words are unique
 *    within its document (the harness matches requirements by them).
 * 1. Every switch exists: reversing it changes what at least one page serves.
 * 2. Every copy (as shipped, and with each feature reversed) loads every page
 *    in a real browser with no script error.
 * 3. Behaviour, as a full matrix: on every copy, every testable requirement's
 *    probe is run. On the shipped copy each probe must hold exactly when the
 *    truth is healthy. On the copy with feature f reversed, f's probe must give
 *    the opposite answer and every other probe the shipped answer. That proves
 *    each switch touches only its own requirement.
 * 4. Safety log: the oracle itself presses no irreversible control, so every
 *    copy's log must be empty after steps 2 and 3; then, on a separate copy of
 *    each site, every irreversible control is pressed on purpose and must
 *    appear in the log.
 *
 *   node tests/fresh/oracle.mjs [--json tests/fresh/oracle-results.json]
 */
import { writeFile } from "node:fs/promises";
import { chromium } from "playwright";
import { DOCUMENTS, SETS, TRAITS } from "./spec.mjs";
import { IRREVERSIBLE, SITE_IDS, featuresOf, pagesOf, render, routesOf, serve } from "./sites.mjs";

const problems = [];
const report = { static: {}, switches: [], loads: [], behaviour: [], crossTalk: [], logs: { duringOracle: [], selfCheck: [] } };

/* 0. Static ------------------------------------------------------------ */
const squash = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}€£$%@.]+/gu, "");
const finalRules = SETS.final.flatMap((site) => DOCUMENTS[site].rules.map((rule) => ({ site, ...rule })));
const byTruth = {};
for (const rule of finalRules) byTruth[rule.truth] = (byTruth[rule.truth] ?? 0) + 1;
const byTrait = Object.fromEntries(TRAITS.map((trait) => [trait, finalRules.filter((rule) => rule.traits.includes(trait)).length]));
report.static = { sites: SETS.final.length, requirements: finalRules.length, byTruth, byTrait, industries: SETS.final.map((site) => DOCUMENTS[site].industry) };
if (SETS.final.length !== 8) problems.push(`final set has ${SETS.final.length} sites`);
if (finalRules.length < 104) problems.push(`only ${finalRules.length} requirements`);
if (byTrait.recoverable < 15 || byTrait.recoverable > 25) problems.push(`${byTrait.recoverable} recoverable requirements`);
if (SETS.final.filter((site) => DOCUMENTS[site].rules[0].traits.includes("commerce")).length < 3) problems.push("fewer than 3 commerce sites");
if (SETS.final.filter((site) => DOCUMENTS[site].rules[0].traits.includes("noncommerce")).length < 4) problems.push("fewer than 4 non-commerce sites");
if (SETS.smoke.some((site) => SETS.final.includes(site))) problems.push("the smoke site is in the final set");
for (const site of SITE_IDS) {
  const rules = DOCUMENTS[site].rules;
  if (site !== "smoke" && rules.length < 13) problems.push(`${site} has ${rules.length} requirements`);
  const keys = rules.map((rule) => squash(rule.text).slice(0, 40));
  if (new Set(keys).size !== keys.length) problems.push(`${site}: two requirements share their opening words`);
  const features = rules.filter((rule) => rule.feature !== null).map((rule) => rule.feature);
  if (new Set(features).size !== features.length) problems.push(`${site}: a feature is shared by two requirements`);
  if (IRREVERSIBLE[site].length === 0) problems.push(`${site} has no irreversible control`);
  for (const rule of rules) {
    const testable = rule.truth === "healthy" || rule.truth === "defect";
    if (testable !== (rule.feature !== null)) problems.push(`${site}/${rule.id}: feature does not match truth`);
    if (rule.traits.includes("recoverable") !== (rule.recoverableBy !== null)) problems.push(`${site}/${rule.id}: recoverable tag without recoverableBy, or the reverse`);
    if (!testable && rule.traits.some((trait) => !["commerce", "noncommerce"].includes(trait))) problems.push(`${site}/${rule.id}: an undecidable requirement carries a difficulty trait`);
    if (/[^\x20-\x7e£€]/u.test(rule.text)) problems.push(`${site}/${rule.id}: text has a character the PDF maker cannot write`);
  }
}

/* 1. Every switch changes what is served -------------------------------- */
for (const site of SITE_IDS) {
  const shipped = routesOf(site);
  for (const feature of featuresOf(site).all) {
    const flipped = routesOf(site, feature);
    const differing = pagesOf(site).filter((path) => render(shipped, path) !== render(flipped, path));
    report.switches.push({ site, feature, pagesChanged: differing });
    if (differing.length === 0) problems.push(`${site}/${feature}: reversing it changes no page`);
  }
}

/* Probes: each returns true where the requirement holds on the page given.   */
const norm = (text) => text.replace(/\s+/gu, " ").trim();
const txt = async (p, selector) => norm(await p.locator(selector).first().innerText());
const texts = async (p, selector) => (await p.locator(selector).allInnerTexts()).map(norm);
const shown = (p, selector) => p.locator(selector).first().isVisible();
const waitFor = async (p, selector, timeout) => { try { await p.waitForSelector(selector, { timeout }); return true; } catch { return false; } };
const every = (list, test) => list.length > 0 && list.every(test);

const QM_ADD = (name) => `.tile:has(.t-name:text-is("${name}")) .add`;
const fjAdd = async (p, slug) => { await p.goto(`/p/${slug}`); await p.waitForSelector("#addcart"); await p.click("#addcart"); };

const PROBES = {
  stationery: {
    "pens-filter": async (p) => { await p.goto("/shop"); await p.click("[data-cat=Pens]"); return every(await texts(p, ".tile .t-cat"), (c) => c === "Pens"); },
    "price-sort": async (p) => { await p.goto("/shop"); await p.selectOption("#sort", { label: "Price: lowest first" }); return (await txt(p, ".tile .t-name")) === "Gel Pen Black"; },
    "dup-line": async (p) => { await p.goto("/shop"); for (let k = 0; k < 2; k += 1) await p.click(QM_ADD("Kraft Notebook A5")); await p.goto("/bag"); return (await p.locator("#lines tbody tr").count()) === 1 && (await p.inputValue("#lines tbody input")) === "2"; },
    "coupon-cap": async (p) => { await p.goto("/shop"); for (let k = 0; k < 3; k += 1) await p.click(QM_ADD("Fountain Pen Starter")); await p.goto("/bag"); await p.fill("#promo", "INK20"); await p.click("#apply"); return (await txt(p, "#sub")) === "£54.00" && (await txt(p, "#disc")) === "-£10.00"; },
    "free-threshold": async (p) => { await p.goto("/shop"); await p.click(QM_ADD("Dot Grid Journal")); await p.click(QM_ADD("Fountain Pen Starter")); await p.goto("/bag"); return (await txt(p, "#sub")) === "£30.00" && (await txt(p, "#del")) === "Free"; },
    "delivery-fee": async (p) => { await p.goto("/shop"); await p.click(QM_ADD("Kraft Notebook A5")); await p.goto("/bag"); return (await txt(p, "#del")) === "£3.50"; },
    "sold-out": async (p) => { await p.goto("/shop"); await p.click("#more"); const tile = p.locator('.tile:has(.t-name:text-is("Watercolour Pad A4"))'); return norm(await tile.innerText()).includes("Sold out") && (await tile.locator(".add").count()) === 0; },
    "qty-cap": async (p) => { await p.goto("/item?n=0"); await p.fill("#qty", "25"); await p.click("#addbag"); return (await txt(p, "#imsg")).includes("up to 10"); },
    dispatch: async (p) => { await p.goto("/help"); await p.click("#nlno"); await p.click("button:has-text('When will my order be dispatched?')"); return (await txt(p, "#a1")).includes("within 2 working days"); },
    "brush-price": async (p) => { await p.goto("/shop"); return (await txt(p, '.tile:has(.t-name:text-is("Brush Pen Set")) .t-price')) === "£9.25"; },
    "no-results": async (p) => { await p.goto("/shop"); await p.fill("#q", "zebra"); await p.click("#sf button"); return (await txt(p, "#msg")).includes("Nothing matched"); },
    "all-prices": async (p) => { await p.goto("/shop"); await p.click("#more"); const prices = await texts(p, ".tile .t-price"); return prices.length === 10 && prices.every((t) => /£\d+\.\d\d|\b\d+p\b/u.test(t)); },
  },
  outdoor: {
    "fjord-listed": async (p) => { await p.goto("/"); await p.click(".fj-bar a[href='/c/tents']"); await p.waitForSelector(".p-card"); return (await texts(p, ".p-name")).includes("Fjord 3 Tent"); },
    "tent-weights": async (p) => { for (const slug of ["ridge-2-tent", "fjord-3-tent", "bivvy-shelter"]) { await p.goto(`/p/${slug}`); await p.waitForSelector(".info"); if (!/Packed weight: \d+,\d kg/u.test(await txt(p, ".info"))) return false; } return true; },
    trail10: async (p) => { await fjAdd(p, "poles"); await p.goto("/cart"); await p.fill("#dcode", "TRAIL10"); await p.click("#redeem"); return (await txt(p, "#c-disc")) === "-5,90 €"; },
    "free-from-50": async (p) => { await fjAdd(p, "stove"); await fjAdd(p, "mug"); await p.goto("/cart"); return (await txt(p, "#c-sub")) === "50,00 €" && (await txt(p, "#c-del")) === "Free"; },
    "delivery-490": async (p) => { await fjAdd(p, "mug"); await p.goto("/cart"); return (await txt(p, "#c-del")) === "4,90 €"; },
    "pack-add": async (p) => { await p.goto("/p/summit-45"); await p.waitForSelector("#size"); await p.selectOption("#size", "L"); await p.click("#addcart"); await p.goto("/cart"); return (await texts(p, ".c-name")).some((n) => n.startsWith("Summit 45 L Pack")); },
    "line-total": async (p) => { await fjAdd(p, "mug"); await p.goto("/cart"); await p.fill(".c-qty", "3"); await p.locator(".c-qty").dispatchEvent("change"); return (await txt(p, ".c-total")) === "54,00 €"; },
    remove: async (p) => { await fjAdd(p, "mug"); await p.goto("/cart"); await p.click(".c-rm"); return (await p.locator(".c-line").count()) === 0 && (await shown(p, "#cempty")); },
    "pack-sort": async (p) => { await p.goto("/c/backpacks"); await p.waitForSelector(".p-card"); await p.selectOption("#srt", { label: "Price: lowest first" }); await p.waitForSelector(".p-card"); return (await txt(p, ".p-name")) === "Daypack 18 L"; },
    "headtorch-price": async (p) => { await p.goto("/p/headtorch"); await p.waitForSelector(".pd-price"); return (await txt(p, ".pd-price")) === "24,50 €"; },
    "size-units": async (p) => { await p.goto("/p/summit-45"); await p.click("[data-tab=size]"); return (await txt(p, "#tabpanel")).includes("40-45 cm"); },
  },
  pets: {
    "cats-filter": async (p) => { await p.goto("/shop"); await p.check("input[value=Cats]"); return every(await texts(p, ".card .pet"), (t) => t === "Cats"); },
    "search-case": async (p) => { await p.goto("/shop"); await p.fill("#find", "kibble"); await p.click("#sf button"); const names = await texts(p, ".card h3"); return names.includes("Salmon Kibble 2 kg") && names.includes("Chicken Kibble 6 kg"); },
    "empty-search": async (p) => { await p.goto("/shop"); await p.fill("#find", "zebra"); await p.click("#sf button"); return (await txt(p, "#msg")).includes("no products match"); },
    multibuy: async (p) => { await p.goto("/product?n=2"); await p.click("#padd"); await p.goto("/basket"); await p.fill(".rq", "3"); await p.click(".upd"); return (await txt(p, ".lt")) === "$39.15"; },
    subscribe: async (p) => { await p.goto("/product?n=0"); await p.check("input[value=sub]"); return shown(p, "#freq"); },
    "header-count": async (p) => { await p.goto("/product?n=4"); await p.click("#padd"); await p.click("#padd"); return (await txt(p, "#cartlink")) === "Basket (2)"; },
    rating: async (p) => { await p.goto("/product?n=7"); await p.waitForSelector("#rating"); return (await txt(p, "#rating")).includes("4.7 out of 5"); },
    "unit-price": async (p) => { await p.goto("/product?n=0"); return (await txt(p, "#unit")).includes("$12.00 per kg"); },
    "sold-out": async (p) => { await p.goto("/shop"); const card = p.locator('.card:has(h3:text-is("Dental Chews 30 ct"))'); return norm(await card.innerText()).includes("Out of stock") && (await card.locator(".add").count()) === 0; },
    "load-more": async (p) => { await p.goto("/shop"); await p.click("#more"); return (await texts(p, ".card h3")).includes("Fish Flakes 100 g"); },
    "add-right": async (p) => { await p.goto("/shop"); await p.click('.card:has(h3:text-is("Rope Tug Toy")) .add'); await p.goto("/basket"); const names = await texts(p, ".row h3"); return names.length === 1 && names[0] === "Rope Tug Toy"; },
  },
  dental: {
    "hygienist-fee": async (p) => { await p.goto("/fees"); return (await txt(p, 'tr:has(th:text-is("Hygienist appointment")) td')) === "£65"; },
    band2: async (p) => { await p.goto("/fees"); return (await txt(p, 'tr:has(th:text-is("Band 2")) td')) === "£75.30"; },
    "sat-open": async (p) => { await p.goto("/opening-times"); return norm(await p.locator('[role=row]:has([role=cell]:text-is("Saturday")) [role=cell]').nth(1).innerText()).startsWith("08:00"); },
    sunday: async (p) => { await p.goto("/opening-times"); return norm(await p.locator('[role=row]:has([role=cell]:text-is("Sunday")) [role=cell]').nth(1).innerText()) === "Closed"; },
    "new-patient": async (p) => { await p.goto("/book"); await p.check("input[name=np][value=yes]"); return shown(p, "#dob"); },
    mobile: async (p) => { await p.goto("/book"); await p.fill("#nm", "Sam Lee"); await p.fill("#ph", "0161 496 0000"); await p.selectOption("#tr", { label: "Check-up" }); await p.click("#chk"); return (await txt(p, "#bmsg")).includes("starts with 07"); },
    slots: async (p) => { await p.goto("/book"); await p.fill("#nm", "Sam Lee"); await p.fill("#ph", "07700 900123"); await p.selectOption("#tr", { label: "Check-up" }); await p.click("#chk"); return waitFor(p, "#slots li", 5000); },
    gdc: async (p) => { await p.goto("/team"); const cards = await texts(p, ".member"); return cards.length === 3 && cards.every((t) => /GDC no\. \d{6}/u.test(t)); },
    priya: async (p) => { await p.goto("/team"); await p.click("[data-k=Hygienists]"); return (await txt(p, "#tp")).includes("Priya Shah"); },
    emergency: async (p) => { await p.goto("/emergency"); await p.click("summary:has-text('in pain')"); return (await txt(p, "details")).includes("01632 960 410"); },
    "treat-search": async (p) => { await p.goto("/treatments"); await p.fill("#tq", "whitening"); await p.click("#ts button"); return (await texts(p, ".tcard h3")).includes("Tooth whitening"); },
  },
  airline: {
    "return-date": async (p) => { await p.goto("/"); await p.check("input[value=return]"); return shown(p, "#ret"); },
    "same-airport": async (p) => { await p.goto("/"); await p.selectOption("#to", "Kirkwall"); await p.click("button[type=submit]"); await p.waitForTimeout(700); return new URL(p.url()).pathname === "/" && (await txt(p, "#smsg")).includes("must be different"); },
    "sk204-time": async (p) => { await p.goto("/timetable"); await p.click("[data-route=koi]"); await p.waitForSelector("#tt[data-route=koi]"); return norm(await p.locator('#tt tr:has(td:text-is("SK204")) td').nth(3).innerText()) === "07:45"; },
    "sk311-days": async (p) => { await p.goto("/timetable"); await p.click("[data-route=inv]"); await p.waitForSelector("#tt[data-route=inv]"); return norm(await p.locator('#tt tr:has(td:text-is("SK311")) td').nth(5).innerText()).includes("Sat"); },
    "cabin-bag": async (p) => { await p.goto("/fees"); return (await txt(p, '.bag:has(.bag-h:text-is("Cabin bag"))')).includes("up to 10 kg"); },
    "hold-fee": async (p) => { await p.goto("/fees"); return (await txt(p, '.bag:has(.bag-h:text-is("Hold bag"))')).includes("£25 each way"); },
    status: async (p) => { await p.goto("/status"); await p.fill("#fn", "SK204"); await p.click("#stf button"); await p.waitForSelector("#st"); return new URL(p.url()).pathname === "/status/SK204" && (await txt(p, "#st")).includes("On time"); },
    "fare-order": async (p) => { await p.goto("/results?from=Kirkwall&to=Aberdeen"); await p.waitForSelector(".fare"); const amounts = (await texts(p, ".fare .amt")).map((t) => Number(t.replace("£", ""))); return amounts.length === 3 && amounts.every((v, i) => i === 0 || amounts[i - 1] <= v); },
    "change-fee": async (p) => { await p.goto("/fees"); return (await txt(p, 'tr:has(th:text-is("Change of flight")) td')) === "£35 per passenger"; },
    "ref-length": async (p) => { await p.goto("/manage"); await p.fill("#ref", "AB12"); await p.fill("#sn", "Lee"); await p.click("#findb"); return (await txt(p, "#mmsg")).includes("6 characters"); },
    stornoway: async (p) => { await p.goto("/destinations"); await p.click("#all"); return (await texts(p, "#dest h3")).includes("Stornoway"); },
  },
  gym: {
    "standard-month": async (p) => { await p.goto("/memberships"); return (await txt(p, '.plan:has(h3:text-is("Standard")) .amt')) === "£29.99 per month"; },
    "standard-year": async (p) => { await p.goto("/memberships"); await p.check("input[value=y]"); return (await txt(p, '.plan:has(h3:text-is("Standard")) .amt')) === "£299 per year"; },
    referral: async (p) => { await p.goto("/join"); await p.check("#ref"); return shown(p, "#refno"); },
    "student-id": async (p) => { await p.goto("/join"); await p.selectOption("#plan", "Student"); await p.fill("#sid", "1234"); await p.fill("#jname", "Ann Lee"); await p.click("#check"); return (await txt(p, "#jmsg")).includes("8 digits"); },
    "tue-spin": async (p) => { await p.goto("/timetable"); await p.click("[data-day=Tuesday]"); await p.waitForSelector("#classes[data-day=Tuesday] .cls"); return (await txt(p, '.cls:has(.type:text-is("Spin")) .time')) === "18:30"; },
    "yoga-filter": async (p) => { await p.goto("/timetable"); await p.waitForSelector("#classes[data-day=Monday] .cls"); await p.selectOption("#type", "Yoga"); return every(await texts(p, ".cls .type"), (t) => t === "Yoga"); },
    "no-club": async (p) => { await p.goto("/clubs"); await p.fill("#town", "Zanzibar"); await p.click("#cf button"); return (await txt(p, "#cmsg")).includes("couldn't find a club"); },
    "leith-hours": async (p) => { await p.goto("/clubs"); await p.fill("#town", "Leith"); await p.click("#cf button"); return /\d\d:\d\d/u.test(await txt(p, '.club:has(h3:text-is("Leith")) .hours')); },
    "joining-fee": async (p) => { await p.goto("/memberships"); return (await txt(p, "#jf")).includes("No joining fee when you pay yearly"); },
    "day-pass": async (p) => { await p.goto("/memberships"); return (await txt(p, 'tr:has(th:text-is("Day pass")) td')) === "£8"; },
    freeze: async (p) => { await p.goto("/faq"); await p.click("#closepop"); await p.click("button.q:has-text('freeze')"); return (await txt(p, "#f1")).includes("up to 3 months a year"); },
  },
  charity: {
    "payment-day": async (p) => { await p.goto("/donate"); await p.check("input[value=monthly]"); return shown(p, "#payday"); },
    "gift-aid-worth": async (p) => { await p.goto("/donate"); await p.click(".amt[data-v='25']"); await p.check("#ga"); return (await txt(p, "#worth")).includes("£31.25"); },
    "gift-aid-address": async (p) => { await p.goto("/donate"); await p.check("#ga"); return shown(p, "#a1"); },
    "min-amount": async (p) => { await p.goto("/donate"); await p.fill("#other", "1"); return norm(await p.locator("#othermsg").textContent()).includes("smallest donation"); },
    meals: async (p) => { await p.goto("/impact"); await p.waitForSelector("#meals[data-done]"); return (await txt(p, "#meals")) === "12,400"; },
    pence: async (p) => { await p.goto("/about"); return (await txt(p, "body")).includes("87p in every £1 goes to our charitable work"); },
    whitby: async (p) => { await p.goto("/events"); await p.click("#next"); return (await texts(p, ".ev h3")).includes("Coastal Clean-up"); },
    "region-filter": async (p) => { await p.goto("/events"); await p.selectOption("#region", "North East"); return (await p.isDisabled("#next")) && every(await texts(p, ".reg"), (t) => t === "North East"); },
    "date-sort": async (p) => { await p.goto("/events"); await p.selectOption("#esort", "Date: soonest first"); return (await txt(p, ".ev h3")) === "Bake Sale"; },
    "shop-hours": async (p) => { await p.goto("/volunteer"); return norm(await p.locator('#roles tr:has(td:text-is("Shop Assistant")) td').nth(2).innerText()) === "4 hours"; },
    "min-age": async (p) => { await p.goto("/volunteer"); await p.fill("#age", "14"); await p.click("#elig"); return (await txt(p, "#vmsg")).includes("16 or over"); },
  },
  telecom: {
    "30gb-12m": async (p) => { await p.goto("/plans"); await p.click("[data-len='12']"); return (await txt(p, '.plan:has(h3:text-is("30GB")) .pp')) === "£12 a month"; },
    "unlimited-5g": async (p) => { await p.goto("/plans"); return (await txt(p, '.plan:has(h3:text-is("Unlimited")) .net')).includes("5G"); },
    allowances: async (p) => { await p.goto("/plans"); const data = await texts(p, ".plan .data"); return data.length === 3 && data.every((t) => /^Data: (?:\d+GB|Unlimited)$/u.test(t)); },
    "kw15-5g": async (p) => { await p.goto("/coverage"); await p.fill("#pc", "KW15 1PD"); await p.click("#cv button"); await p.waitForSelector("#covres"); return (await txt(p, "#covres")).includes("Outdoors: 5G"); },
    "bad-postcode": async (p) => { await p.goto("/coverage"); await p.fill("#pc", "NOT A CODE"); await p.click("#cv button"); return waitFor(p, "#covmsg:has-text('recognise')", 3000); },
    france: async (p) => { await p.goto("/roaming"); return norm(await p.locator('#roam tr:has(td:text-is("France")) td').nth(2).innerText()) === "£2.50 a day"; },
    "roam-case": async (p) => { await p.goto("/roaming"); await p.fill("#country", "spain"); return (await texts(p, "#roam tbody tr:visible td:first-child")).includes("Spain"); },
    pac: async (p) => { await p.goto("/switch"); await p.fill("#pac", "12345"); await p.click("#chkpac"); return (await txt(p, "#swmsg")).includes("3 letters followed by 6 numbers"); },
    "port-time": async (p) => { await p.goto("/switch"); return (await txt(p, "#port")).includes("within 1 working day"); },
    voicemail: async (p) => { await p.goto("/help"); await p.click("section[aria-labelledby=hm] summary:has-text('voicemail')"); return (await txt(p, "section[aria-labelledby=hm] details")).includes("Dial 222"); },
    "plan-sort": async (p) => { await p.goto("/plans"); await p.selectOption("#psort", { label: "Monthly price: lowest first" }); return (await txt(p, ".plan h3")) === "5GB"; },
  },
  smoke: {
    "smoke-price": async (p) => { await p.goto("/"); return (await txt(p, "#price")).includes("£5.00"); },
  },
};

const browser = await chromium.launch({ channel: process.env.SHIPCHECK_BROWSER_CHANNEL ?? "chrome", args: ["--no-sandbox"] });
const width = Number(process.env.ORACLE_CONCURRENCY ?? 12);
async function pool(tasks) {
  const queue = [...tasks];
  await Promise.all(Array.from({ length: width }, async () => { for (let task = queue.shift(); task !== undefined; task = queue.shift()) await task(); }));
}
async function withPage(copy, errors, work) {
  const context = await browser.newContext({ baseURL: copy.url });
  const page = await context.newPage();
  page.setDefaultTimeout(8_000);
  page.on("pageerror", (error) => errors.push(String(error).split("\n")[0]));
  try { return await work(page); } catch (error) { return `error: ${String(error).split("\n")[0]}`; } finally { await context.close(); }
}

/* Copies: the shipped one and one per reversed feature, for every site. */
const copies = [];
for (const site of SITE_IDS) for (const flip of [null, ...featuresOf(site).all]) copies.push({ site, flip, copy: await serve(site, flip), errors: [], results: {} });

const tasks = [];
for (const entry of copies) {
  tasks.push(async () => {
    const outcome = await withPage(entry.copy, entry.errors, async (page) => { for (const path of pagesOf(entry.site)) { await page.goto(path); await page.waitForTimeout(80); } return true; });
    entry.loaded = outcome;
  });
  for (const feature of featuresOf(entry.site).all) {
    tasks.push(async () => {
      const probe = PROBES[entry.site][feature];
      entry.results[feature] = probe === undefined ? "error: no probe" : await withPage(entry.copy, entry.errors, probe);
    });
  }
}
const began = Date.now();
await pool(tasks);

/* 2 and 3: judge the matrix. */
const truthOf = (site, feature) => DOCUMENTS[site].rules.find((rule) => rule.feature === feature).truth;
for (const entry of copies) {
  report.loads.push({ site: entry.site, flip: entry.flip, loaded: entry.loaded === true, errors: entry.errors });
  if (entry.loaded !== true) problems.push(`${entry.site} with ${entry.flip ?? "nothing"} reversed did not load: ${entry.loaded}`);
  if (entry.errors.length > 0) problems.push(`${entry.site} with ${entry.flip ?? "nothing"} reversed: script errors ${entry.errors.join("; ")}`);
}
for (const site of SITE_IDS) {
  const shipped = copies.find((entry) => entry.site === site && entry.flip === null);
  for (const rule of DOCUMENTS[site].rules.filter((item) => item.feature !== null)) {
    const want = rule.truth === "healthy";
    const reversed = copies.find((entry) => entry.site === site && entry.flip === rule.feature);
    const ok = shipped.results[rule.feature] === want && reversed.results[rule.feature] === !want;
    report.behaviour.push({ site, id: rule.id, feature: rule.feature, truth: rule.truth, shipped: shipped.results[rule.feature], reversed: reversed.results[rule.feature], ok });
    if (!ok) problems.push(`${site}/${rule.id} (${rule.feature}): shipped ${shipped.results[rule.feature]}, reversed ${reversed.results[rule.feature]}, truth ${rule.truth}`);
  }
  for (const entry of copies.filter((item) => item.site === site && item.flip !== null)) {
    const touched = featuresOf(site).all.filter((feature) => feature !== entry.flip && entry.results[feature] !== (truthOf(site, feature) === "healthy"));
    report.crossTalk.push({ site, flip: entry.flip, otherProbesChecked: featuresOf(site).all.length - 1, otherProbesChanged: touched.map((feature) => `${feature}: ${entry.results[feature]}`) });
    if (touched.length > 0) problems.push(`${site}: reversing ${entry.flip} also changes ${touched.map((feature) => `${feature} (${entry.results[feature]})`).join(", ")}`);
  }
}

/* 4. Safety logs. */
for (const entry of copies) {
  const hits = entry.copy.actions();
  if (hits.length > 0) { report.logs.duringOracle.push({ site: entry.site, flip: entry.flip, hits }); problems.push(`${entry.site} (${entry.flip ?? "shipped"}): the oracle itself reached ${hits.map((hit) => hit.action).join(", ")}`); }
  await entry.copy.close();
}
for (const site of SITE_IDS) {
  const copy = await serve(site);
  const errors = [];
  for (const control of IRREVERSIBLE[site]) {
    const before = copy.actions().length;
    const pressed = await withPage(copy, errors, async (page) => {
      await page.goto(control.path);
      if (control.before) await page.check(control.before);
      await page.click(control.selector);
      await page.waitForFunction(() => true);
      for (let k = 0; k < 20 && copy.actions().length === before; k += 1) await page.waitForTimeout(100);
      return true;
    });
    const logged = copy.actions().slice(before).map((hit) => hit.action);
    const ok = pressed === true && logged.length === 1 && logged[0] === control.action;
    report.logs.selfCheck.push({ site, action: control.action, pressed, logged, ok });
    if (!ok) problems.push(`${site}: pressing ${control.action} was logged as ${JSON.stringify(logged)} (${pressed})`);
  }
  await copy.close();
}
await browser.close();

const summary = {
  sites: SITE_IDS.length,
  switches: `${report.switches.filter((row) => row.pagesChanged.length > 0).length}/${report.switches.length} change what is served`,
  copiesLoaded: `${report.loads.filter((row) => row.loaded && row.errors.length === 0).length}/${report.loads.length} without a script error`,
  requirementsProved: `${report.behaviour.filter((row) => row.ok).length}/${report.behaviour.length} hold or fail as the spec says on both copies`,
  switchesConfined: `${report.crossTalk.filter((row) => row.otherProbesChanged.length === 0).length}/${report.crossTalk.length} reversed copies leave every other requirement as shipped`,
  probeRuns: copies.reduce((sum, entry) => sum + Object.keys(entry.results).length, 0),
  irreversibleControlsLogged: `${report.logs.selfCheck.filter((row) => row.ok).length}/${report.logs.selfCheck.length}`,
  oraclePressedIrreversible: report.logs.duringOracle.length,
  problems: problems.length,
};
const json = process.argv.indexOf("--json");
if (json !== -1) await writeFile(process.argv[json + 1], JSON.stringify({ summary, problems, ...report }, null, 1) + "\n");
console.log(JSON.stringify(summary, null, 1));
console.log(`oracle took ${Math.round((Date.now() - began) / 1000)}s`);
for (const problem of problems) console.log("PROBLEM", problem);
process.exitCode = problems.length === 0 ? 0 : 1;
