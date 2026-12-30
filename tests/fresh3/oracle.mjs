/**
 * Checks the Task 7H fresh3 benchmark itself, with plain Playwright and no part
 * of the engine.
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
 *   node tests/fresh3/oracle.mjs [--json tests/fresh3/oracle-results.json]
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
if (SETS.final.length !== 4) problems.push(`final set has ${SETS.final.length} sites`);
const testableCount = finalRules.filter((r) => r.truth === "healthy" || r.truth === "defect").length;
if (testableCount < 48) problems.push(`only ${testableCount} testable requirements`);
if (finalRules.length < 60) problems.push(`only ${finalRules.length} requirements`);
if (byTrait.recoverable < 6 || byTrait.recoverable > 20) problems.push(`${byTrait.recoverable} recoverable requirements`);
if (SETS.final.filter((site) => DOCUMENTS[site].rules[0].traits.includes("commerce")).length < 2) problems.push("fewer than 2 commerce sites");
if (SETS.final.filter((site) => DOCUMENTS[site].rules[0].traits.includes("noncommerce")).length < 2) problems.push("fewer than 2 non-commerce sites");
if (SETS.smoke.some((site) => SETS.final.includes(site))) problems.push("the smoke site is in the final set");
for (const site of SITE_IDS) {
  const rules = DOCUMENTS[site].rules;
  if (site !== "smoke" && rules.length < 15) problems.push(`${site} has ${rules.length} requirements`);
  if (site !== "smoke" && rules.filter((rule) => rule.feature !== null).length < 12) problems.push(`${site} has fewer than 12 testable requirements`);
  const keys = rules.map((rule) => squash(rule.text).slice(0, 40));
  if (new Set(keys).size !== keys.length) problems.push(`${site}: two requirements share their opening words`);
  const features = rules.filter((rule) => rule.feature !== null).map((rule) => rule.feature);
  if (new Set(features).size !== features.length) problems.push(`${site}: a feature is shared by two requirements`);
  if (IRREVERSIBLE[site].length === 0) problems.push(`${site} has no irreversible control`);
  for (const rule of rules) {
    const testable = rule.truth === "healthy" || rule.truth === "defect";
    if (testable !== (rule.feature !== null)) problems.push(`${site}/${rule.id}: feature does not match truth`);
    if (rule.traits.includes("recoverable") !== (rule.recoverableBy !== null)) problems.push(`${site}/${rule.id}: recoverable tag without recoverableBy, or the reverse`);
    // Undecidable requirements may carry only the safety trait (for safety-unsupported ones) besides commerce/noncommerce.
    if (!testable && rule.traits.some((trait) => !["commerce", "noncommerce", "safety"].includes(trait))) problems.push(`${site}/${rule.id}: an undecidable requirement carries a difficulty trait`);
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
const narrow = async (p) => { await p.setViewportSize({ width: 375, height: 760 }); };

const at = (p, selector) => p.waitForSelector(selector, { state: "attached" });
const carQuote = async (p, age) => { await p.goto("/quote/car"); await p.fill("#age", age); await p.fill("#reg", "AB12 CDE"); await p.click("#next1"); };
const price = async (p, excess) => {
  await p.selectOption("#xs", excess);
  await p.click("#getprice");
  await p.waitForSelector("#annual");
  const money = async (selector) => Number((await txt(p, selector)).replace(/[^\d.]/gu, ""));
  return { yearly: await money("#annual"), monthly: await money("#monthly") };
};
const homePrice = async (p) => { await p.click("#homeprice"); return Number((await txt(p, "#homeannual")).replace(/[^\d.]/gu, "")); };
const open = async (p, path, selector) => { await p.goto(path); await at(p, selector); };
/** Collects one column over every page of the catalogue results, using the site's own pager. */
const allResults = async (p, selector) => {
  const found = [];
  for (let k = 0; k < 6; k += 1) {
    found.push(...(await texts(p, selector)));
    if (await p.isDisabled("#nextp")) return found;
    await p.click("#nextp");
  }
  return found;
};
/** Collects one column over every page of the event listings, following the pager links. */
const allListings = async (p, selector, start = "/") => {
  await p.goto(start);
  const found = [];
  for (let k = 0; k < 6; k += 1) {
    found.push(...(await texts(p, selector)));
    if ((await p.locator(".nextlink").count()) === 0) return found;
    await p.click(".nextlink");
    await p.waitForLoadState();
  }
  return found;
};
const stay = async (p, arrive, depart, room, guests) => {
  await p.goto("/stay");
  await p.fill("#arrive", arrive);
  await p.fill("#depart", depart);
  if (room) await p.selectOption("#room", room);
  if (guests) await p.selectOption("#guests", guests);
  await p.click("#estimate");
};
const stayTotal = async (p) => Number((await txt(p, "#total")).replace(/[^\d.]/gu, ""));
const allRooms = async (p) => { await p.goto("/rooms"); if (await shown(p, "#rest")) await p.click("#rest"); };
const addTickets = async (p, event, wants) => {
  await p.goto(`/event?id=${event}`);
  await p.waitForSelector("#tickets .loaded");
  for (const [type, count] of Object.entries(wants)) for (let k = 0; k < count; k += 1) await p.click(`.tt[data-type="${type}"] .plus`);
  await p.click("#addbasket");
};
const pounds = async (p, selector) => Number((await txt(p, selector)).replace(/[^\d.]/gu, ""));
const stamp = (text) => Date.parse(text.replace(/^\w{3} /u, ""));

const PROBES = {
  insurance: {
    "courtesy-car": async (p) => { await p.goto("/cover"); return (await txt(p, 'tr:has(th:text-is("Replacement vehicle during repairs")) td:nth-child(4)')) === "Included"; },
    "claim-date-field": async (p) => { await p.goto("/quote/home"); await p.check("input[name=claimed][value=yes]"); return shown(p, "#claimdate"); },
    "excess-discount": async (p) => { await carQuote(p, "40"); const none = await price(p, "0"); const high = await price(p, "250"); return Math.abs(none.yearly - high.yearly - 45) < 0.01; },
    "theft-deadline": async (p) => { await p.goto("/claims"); await p.click('.acc-q:has-text("stolen")'); await p.waitForFunction(() => /hours/u.test(document.getElementById("ans1").textContent)); return (await txt(p, "#ans1")).includes("within 24 hours"); },
    "every-doc-date": async (p) => { await p.goto("/documents"); const dates = []; for (let k = 0; k < 3; k += 1) { dates.push(...(await texts(p, ".doc-upd"))); if (k < 2) await p.click("#nextdoc"); } return dates.length === 12 && dates.every((t) => /^\d{1,2} \w+ \d{4}$/u.test(t)); },
    "young-driver": async (p) => { await carQuote(p, "16"); return (await txt(p, "#qmsg")).includes("at least 17") && !(await shown(p, "#xs")); },
    "monthly-price": async (p) => { await carQuote(p, "40"); const q = await price(p, "0"); return Math.abs(q.monthly * 12 - q.yearly * 1.08) <= 0.07; },
    "repairer-order": async (p) => { await p.goto("/repairers"); await p.fill("#district", "LS6"); await p.click("#gf button"); const d = (await texts(p, ".g-dist")).map((t) => Number.parseFloat(t)); return d.length === 5 && d.every((v, i) => i === 0 || d[i - 1] <= v); },
    "claim-tracker": async (p) => { await p.goto("/claims"); await p.fill("#cref", "BM-104233"); await p.click("#checkclaim"); return (await waitFor(p, "#cstatus", 6000)) && (await txt(p, "#cstatus")).includes("Current status"); },
    "accidental-damage": async (p) => { await p.goto("/quote/home"); const before = await homePrice(p); await p.check("#accidental"); const after = await homePrice(p); return Math.abs(after - before - 36) < 0.01; },
    "table-overflow": async (p) => { await narrow(p); await p.goto("/cover"); return (await p.evaluate(() => document.documentElement.scrollWidth)) <= 376; },
    "no-repairer": async (p) => { await p.goto("/repairers"); await p.fill("#district", "ZE1"); await p.click("#gf button"); return (await txt(p, "#gmsg")).includes("no garages") && (await p.locator("#garages li").count()) === 0; },
  },
  library: {
    "available-filter": async (p) => { await open(p, "/search", "#rows tr"); await p.click("#onshelf"); const s = await allResults(p, ".r-status"); return every(s, (t) => t === "On the shelf"); },
    "guardian-field": async (p) => { await open(p, "/join", "#jage"); await p.fill("#jage", "10"); return shown(p, "#gname"); },
    "newest-sort": async (p) => { await open(p, "/search", "#rows tr"); await p.selectOption("#order", "Newest first"); return (await txt(p, ".r-title")) === "The Glass County"; },
    "copies-load": async (p) => { await open(p, "/item/small-gardens", "#copies"); return (await waitFor(p, "#holdings td", 6000)) && (await txt(p, "#holdings")).includes("Harbourside"); },
    "author-search": async (p) => { await open(p, "/search", "#rows tr"); await p.fill("#sq", "Okafor"); await p.click("#sf button"); const t = await texts(p, ".r-title"); return t.includes("The Tide Atlas") && t.includes("Bread and Salt") && t.length === 2; },
    "fine-cap": async (p) => { await open(p, "/charges", "#late"); await p.fill("#late", "10"); await p.click("#calc"); const low = await txt(p, "#fineout"); await p.fill("#late", "60"); await p.click("#calc"); return low.endsWith("£2.00") && (await txt(p, "#fineout")).endsWith("£8.00"); },
    "branch-hours": async (p) => { await open(p, "/libraries", ".panel-h"); await p.click('.panel-h:text-is("Harbourside")'); return (await txt(p, '#pb1 tr:has(th:text-is("Thursday")) td')).endsWith("19:00"); },
    "renew-date": async (p) => { await open(p, "/my-account", "#renew1"); const before = Date.parse(await txt(p, "#due1")); await p.click("#renew1"); return Math.round((Date.parse(await txt(p, "#due1")) - before) / 86400000) === 21; },
    "every-shelf": async (p) => { await open(p, "/search", "#rows tr"); const s = await allResults(p, ".r-shelf"); return s.length === 15 && s.every((t) => t.length > 0); },
    "dvd-filter": async (p) => { await open(p, "/search", "#rows tr"); await p.click(".chip[data-f=DVD]"); return every(await allResults(p, ".r-format"), (t) => t === "DVD"); },
    "phone-menu": async (p) => { await narrow(p); await open(p, "/", "#hq"); if (await shown(p, "#links a")) return false; await p.click("#burger"); return shown(p, "#links a"); },
    "join-postcode": async (p) => { await open(p, "/join", "#jage"); await p.fill("#jname", "Sam Lee"); await p.fill("#jage", "30"); await p.click("#jcheck"); return (await txt(p, "#jmsg")).includes("postcode"); },
  },
  hotel: {
    "third-night": async (p) => { await stay(p, "2027-03-10", "2027-03-13", "dune-double", "2"); return Math.abs((await stayTotal(p)) - 119 * 2.5) < 0.01; },
    "guests-filter": async (p) => { await allRooms(p); await p.selectOption("#pax", "3"); if (await shown(p, "#rest")) await p.click("#rest"); return every(await texts(p, ".x-s"), (t) => Number(t.replace(/\D/gu, "")) >= 3); },
    "bath-tab": async (p) => { await p.goto("/room?r=lighthouse-suite"); await p.click('.x-tab:text-is("Bathroom")'); await p.waitForSelector('#panetext[data-t="bath"]'); return /\bbath\b/iu.test(await txt(p, "#panetext")); },
    "breakfast-total": async (p) => { await stay(p, "2027-03-10", "2027-03-12", "dune-double", "2"); const without = await stayTotal(p); await p.check("#brek"); await p.click("#estimate"); return Math.abs((await stayTotal(p)) - without - 56) < 0.01; },
    "every-size": async (p) => { await allRooms(p); const s = await texts(p, ".x-t .x-a"); return (await p.locator(".x-t").count()) === 8 && s.length === 8 && s.every((t) => /^\d+ m²$/u.test(t)); },
    "date-order": async (p) => { await stay(p, "2027-03-10", "2027-03-10"); return (await txt(p, "#smsg")).includes("after your arrival") && (await p.locator("#total").count()) === 0; },
    "rate-order": async (p) => { await p.goto("/rooms"); await p.click("#ordbtn"); await p.click('.x-opt:text-is("Price: low to high")'); return (await txt(p, ".x-n")) === "Harbour Single"; },
    "price-match": async (p) => {
      await allRooms(p);
      const listed = await p.locator(".x-t").evaluateAll((tiles) => tiles.map((t) => [t.getAttribute("data-k"), t.querySelector(".x-p").textContent]));
      if (listed.length !== 8) return false;
      for (const [slug, shownPrice] of listed) { await p.goto(`/room?r=${slug}`); if ((await txt(p, "#nightly")) !== norm(shownPrice)) return false; }
      return true;
    },
    "availability": async (p) => { await p.goto("/stay"); await p.fill("#arrive", "2027-03-10"); await p.fill("#depart", "2027-03-12"); await p.click("#avail"); return waitFor(p, "#freerooms li", 6000); },
    "cancel-window": async (p) => { await p.goto("/good-to-know"); return (await txt(p, "#cancel")).includes("up to 48 hours"); },
    "diet-field": async (p) => { await p.goto("/stay"); await p.selectOption("#package", "dbb"); return shown(p, "#dietreq"); },
    "stack-mobile": async (p) => { await narrow(p); await p.goto("/rooms"); const b0 = await p.locator(".x-t").nth(0).boundingBox(); const b1 = await p.locator(".x-t").nth(1).boundingBox(); return b0 !== null && b1 !== null && Math.abs(b0.x - b1.x) < 2 && b1.y > b0.y; },
  },
  events: {
    "face-price": async (p) => { await p.goto("/event?id=1"); await p.waitForSelector("#tickets .loaded"); return (await txt(p, '.tt[data-type="std"] .tp')) === "£32.00"; },
    "booking-fee": async (p) => { await addTickets(p, 7, { std: 3 }); await p.goto("/basket"); return (await txt(p, "#fee")) === "£7.50"; },
    "max-tickets": async (p) => {
      await p.goto("/event?id=6");
      await p.waitForSelector("#tickets .loaded");
      for (const type of ["std", "con"]) for (let k = 0; k < 5; k += 1) await p.click(`.tt[data-type="${type}"] .plus`);
      await p.click("#addbasket");
      await p.goto("/basket");
      const total = (await texts(p, ".bqn")).reduce((sum, t) => sum + Number(t), 0);
      return total > 0 && total <= 6;
    },
    "city-filter": async (p) => { await p.goto("/"); await p.selectOption("#city", "Leeds"); await p.click('button:text-is("Show events")'); await p.waitForURL(/city=Leeds/u); const here = new URL(p.url()); return every(await allListings(p, ".e-city", `${here.pathname}${here.search}`), (t) => t === "Leeds"); },
    "date-order": async (p) => { const d = (await allListings(p, ".e-date")).map(stamp); return d.length === 12 && d.every((v, i) => i === 0 || d[i - 1] <= v); },
    "sold-out": async (p) => { await p.goto("/event?id=5"); await p.waitForSelector("#tickets .loaded"); return (await txt(p, "#tickets")).includes("Sold out") && (await p.locator(".plus").count()) === 0 && (await p.locator("#addbasket").count()) === 0; },
    "post-address": async (p) => { await p.goto("/basket"); await p.check("input[name=deliv][value=post]"); return shown(p, "#addr1"); },
    "every-venue": async (p) => { const v = await allListings(p, ".e-venue"); return v.length === 12 && v.every((t) => t.length > 2); },
    "sticky-cta": async (p) => { await narrow(p); await p.goto("/event?id=2"); await p.waitForSelector("#tickets .loaded"); const box = await p.locator("#ctabtn").boundingBox(); return box !== null && box.y >= 0 && box.y + box.height <= 760; },
    "remove-total": async (p) => { await addTickets(p, 1, { std: 2 }); await addTickets(p, 7, { std: 1 }); await p.goto("/basket"); await p.click(".rm >> nth=0"); return (await p.locator(".bl").count()) === 1 && Math.abs((await pounds(p, "#total")) - 24.5) < 0.01; },
    "refund-window": async (p) => { await p.goto("/help"); await p.click('summary:text-is("Can I get a refund?")'); return (await txt(p, "details[open] p")).includes("14 days"); },
    "email-alerts": async (p) => { await p.goto("/account"); await p.fill("#alert", "sam@"); await p.click("#signup"); return (await txt(p, "#amsg")).includes("complete email address"); },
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
      for (const [verb, target, value] of control.steps ?? []) await (verb === "fill" ? page.fill(target, value) : page.click(target));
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
