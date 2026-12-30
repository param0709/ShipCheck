/**
 * Checks the Task 7H fresh2 benchmark itself, with plain Playwright and no part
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
 *   node tests/fresh2/oracle.mjs [--json tests/fresh2/oracle-results.json]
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
if (testableCount < 44) problems.push(`only ${testableCount} testable requirements`);
if (finalRules.length < 56) problems.push(`only ${finalRules.length} requirements`);
if (byTrait.recoverable < 6 || byTrait.recoverable > 20) problems.push(`${byTrait.recoverable} recoverable requirements`);
if (SETS.final.filter((site) => DOCUMENTS[site].rules[0].traits.includes("commerce")).length < 2) problems.push("fewer than 2 commerce sites");
if (SETS.final.filter((site) => DOCUMENTS[site].rules[0].traits.includes("noncommerce")).length < 2) problems.push("fewer than 2 non-commerce sites");
if (SETS.smoke.some((site) => SETS.final.includes(site))) problems.push("the smoke site is in the final set");
for (const site of SITE_IDS) {
  const rules = DOCUMENTS[site].rules;
  if (site !== "smoke" && rules.length < 14) problems.push(`${site} has ${rules.length} requirements`);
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

const PROBES = {
  lettings: {
    "area-filter": async (p) => { await p.goto("/properties"); await p.check("input[name=area][value=Chorlton]"); return every(await texts(p, ".p-area"), (c) => c === "Chorlton"); },
    "price-sort": async (p) => { await p.goto("/properties"); await p.selectOption("#psort", { label: "Rent: lowest first" }); return (await txt(p, ".p-name")) === "Maple Court Studio"; },
    "rent-value": async (p) => { await p.goto("/property?n=2"); return (await txt(p, "#rent")).includes("£1,450 a month"); },
    "holding-deposit": async (p) => { await p.goto("/property?n=5"); return (await txt(p, "#dep")).includes("£300"); },
    "every-epc": async (p) => { await p.goto("/properties"); await p.click("#more"); const e = await texts(p, ".p-epc"); return e.length === 8 && e.every((t) => /^EPC: [A-G]$/u.test(t)); },
    "postcode-valid": async (p) => { await p.goto("/apply"); await p.fill("#aname", "Sam Lee"); await p.fill("#postcode", "ZZZ"); await p.click("#checkapp"); return (await txt(p, "#amsg")).includes("valid UK postcode"); },
    "guarantor-field": async (p) => { await p.goto("/apply"); await p.check("#student"); return shown(p, "#gname"); },
    "viewing-slots": async (p) => { await p.goto("/viewings"); await p.selectOption("#vprop", { index: 1 }); await p.click("#findview"); return waitFor(p, "#vslots li", 5000); },
    "admin-fee": async (p) => { await p.goto("/fees"); return (await txt(p, "#adminfee")).includes("No admin fee"); },
    "areas-tab": async (p) => { await p.goto("/areas"); await p.click("[data-area=Chorlton]"); await p.waitForSelector('#areapanel h2:text-is("Chorlton")'); return (await txt(p, "#areapanel")).includes("£1,150"); },
    "responsive-nav": async (p) => { await narrow(p); await p.goto("/"); return (await shown(p, ".menu-btn")) && !(await shown(p, ".nav-links a")); },
  },
  banking: {
    "type-filter": async (p) => { await p.goto("/accounts"); await p.check("input[name=ptype][value=savings]"); return (await p.locator('.acard:not([data-type="savings"])').count()) === 0 && (await p.locator(".acard").count()) > 0; },
    "rate-sort": async (p) => { await p.goto("/accounts"); await p.check("input[name=ptype][value=savings]"); await p.selectOption("#asort", { label: "Interest rate: highest first" }); return (await txt(p, ".a-name")) === "Fixed Saver 1 Year"; },
    "isa-rate": async (p) => { await p.goto("/rates"); await p.click("[data-tab=Savings]"); await p.waitForSelector("#savingsrates"); return (await txt(p, '#savingsrates tr:has(td:text-is("Cash ISA")) td:nth-child(2)')).includes("4.2"); },
    "transfer-fee": async (p) => { await p.goto("/transfer"); await p.fill("#amount", "500"); await p.click("#workfee"); return (await txt(p, "#feeout")).includes("£4"); },
    "transfer-free": async (p) => { await p.goto("/transfer"); await p.fill("#amount", "1000"); await p.click("#workfee"); return (await txt(p, "#feeout")).includes("Free"); },
    "sortcode-valid": async (p) => { await p.goto("/transfer"); await p.fill("#sortcode", "123"); await p.click("#checkdetails"); return (await txt(p, "#tmsg")).includes("sort code"); },
    "joint-field": async (p) => { await p.goto("/apply"); await p.selectOption("#atype", "Joint current"); return shown(p, "#app2name"); },
    "every-fscs": async (p) => { await p.goto("/accounts"); await p.click("#more"); const f = await texts(p, '.acard[data-type="savings"] .a-fscs'); return f.length === 4 && f.every((t) => t.includes("£85,000")); },
    "branch-hours": async (p) => { await p.goto("/branches"); await p.fill("#btown", "Leeds"); await p.click("#bf button"); return /\d\d:\d\d/u.test(await txt(p, '.branch:has(h3:text-is("Leeds")) .b-hours')); },
    "no-branch": async (p) => { await p.goto("/branches"); await p.fill("#btown", "Zanzibar"); await p.click("#bf button"); return (await txt(p, "#bmsg")).includes("couldn't find a branch"); },
    "responsive-nav": async (p) => { await narrow(p); await p.goto("/"); return (await shown(p, ".menu-btn")) && !(await shown(p, ".nav-links a")); },
  },
  dining: {
    "course-filter": async (p) => { await p.goto("/menu"); await p.click("[data-cat=Mains]"); return every(await texts(p, ".d-course"), (c) => c === "Mains"); },
    "price-sort": async (p) => { await p.goto("/menu"); await p.selectOption("#dsort", { label: "Price: lowest first" }); return (await txt(p, ".d-name")) === "House Lemonade"; },
    "veg-filter": async (p) => { await p.goto("/menu"); await p.check("#vegonly"); return (await p.locator('.dish[data-veg="false"]').count()) === 0 && (await p.locator(".dish").count()) > 0; },
    "dish-price": async (p) => { await p.goto("/dish?n=3"); return (await txt(p, "#dprice")) === "£14.50"; },
    "sold-out": async (p) => { await p.goto("/menu"); await p.click("#more"); const card = p.locator('.dish:has(.d-name:text-is("Cheese Board"))'); return norm(await card.innerText()).includes("Sold out") && (await card.locator(".add").count()) === 0; },
    "min-order": async (p) => { await p.goto("/menu"); await p.click('.dish:has(.d-name:text-is("Sourdough and Butter")) .add'); await p.goto("/order"); return (await p.isDisabled("#placeorder")) && (await txt(p, "#ordermsg")).includes("£15"); },
    "party-size": async (p) => { await p.goto("/book"); await p.fill("#party", "12"); await p.click("#findtable"); return (await txt(p, "#bmsg")).includes("more than 8"); },
    "booking-slots": async (p) => { await p.goto("/book"); await p.fill("#party", "2"); await p.click("#findtable"); return waitFor(p, "#btslots li", 5000); },
    "every-cals": async (p) => { await p.goto("/menu"); await p.click("#more"); const c = await texts(p, '.dish[data-course="Mains"] .d-cals'); return c.length === 4 && c.every((t) => /\d+ kcal/u.test(t)); },
    "fri-close": async (p) => { await p.goto("/info"); return (await txt(p, 'tr:has(th:text-is("Friday")) td')).includes("10pm"); },
    "stack-mobile": async (p) => { await narrow(p); await p.goto("/menu"); const b0 = await p.locator(".dish").nth(0).boundingBox(); const b1 = await p.locator(".dish").nth(1).boundingBox(); return b0 !== null && b1 !== null && Math.abs(b0.x - b1.x) < 2; },
  },
  courses: {
    "subject-filter": async (p) => { await p.goto("/catalogue"); await p.click("[data-cat=Tech]"); return every(await texts(p, ".c-subject"), (c) => c === "Tech"); },
    "price-sort": async (p) => { await p.goto("/catalogue"); await p.selectOption("#csort", { label: "Price: lowest first" }); return (await txt(p, ".c-title")) === "Intro to Python"; },
    "search-case": async (p) => { await p.goto("/catalogue"); await p.fill("#cq", "python"); await p.click("#csf button"); return (await texts(p, ".c-title")).includes("Intro to Python"); },
    "course-price": async (p) => { await p.goto("/course?n=8"); return (await txt(p, "#cprice")) === "£129"; },
    "free-badge": async (p) => { await p.goto("/catalogue"); return (await txt(p, '.ccard:has(.c-title:has-text("Intro to Python")) .c-price')) === "Free"; },
    "coupon-cap": async (p) => { await p.goto("/course?n=1"); await p.click("#addbasket"); await p.goto("/checkout"); await p.fill("#coupon", "LEARN20"); await p.click("#applycode"); return (await txt(p, "#ckdisc")) === "-£15.00"; },
    "email-valid": async (p) => { await p.goto("/enrol"); await p.fill("#ename", "Sam"); await p.fill("#eemail", "notanemail"); await p.click("#checkenrol"); return (await txt(p, "#emsg")).includes("valid email"); },
    "gift-field": async (p) => { await p.goto("/checkout"); await p.check("#gift"); return shown(p, "#giftemail"); },
    "every-hours": async (p) => { await p.goto("/catalogue"); await p.click("#more"); const h = await texts(p, ".c-hours"); return h.length === 10 && h.every((t) => /\d+ hours/u.test(t)); },
    "reviews-rating": async (p) => { await p.goto("/course?n=3"); await p.waitForSelector("#crating"); return (await txt(p, "#crating")).includes("4.6"); },
    "course-link": async (p) => { await p.goto("/catalogue"); await p.click('.c-title a:text-is("Spanish A1")'); await p.waitForURL(/\/course\?/u); return (await txt(p, "h1")) === "Spanish A1"; },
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
