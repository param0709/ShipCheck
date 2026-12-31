/**
 * Checks the Task 7J fresh4 benchmark itself, with plain Playwright and no part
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
 *   node tests/fresh4/oracle.mjs [--json tests/fresh4/oracle-results.json]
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
const waitText = async (p, selector, pattern, timeout) => { try { await p.waitForFunction(([s, source]) => new RegExp(source, "u").test(document.querySelector(s)?.textContent ?? ""), [selector, pattern.source], { timeout }); return true; } catch { return false; } };
const narrow = async (p) => { await p.setViewportSize({ width: 375, height: 760 }); };
const num = (text) => Number(text.replace(/[^\d.]/gu, ""));
const money = async (p, selector) => num(await txt(p, selector));

/** Follows a server-rendered pager (the .nextlink) from `start` and collects one column over every page. */
const followPages = async (p, selector, start) => {
  await p.goto(start);
  const found = [];
  for (let k = 0; k < 8; k += 1) {
    found.push(...(await texts(p, selector)));
    if ((await p.locator(".nextlink").count()) === 0) return found;
    await p.click(".nextlink");
    await p.waitForLoadState();
  }
  return found;
};
const pressMore = async (p) => { for (let k = 0; k < 8 && (await shown(p, "#more")); k += 1) await p.click("#more"); };
const setSlider = (p, value) => p.$eval("#maxtime", (el, v) => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); }, value);
const plan = async (p, people, meals) => {
  await p.goto("/plan");
  if (people) await p.check(`input[name=people][value="${people}"]`);
  await p.click("#p1next");
  if (meals) await p.check(`input[name=meals][value="${meals}"]`);
  await p.click("#p2next");
};
const hireQuote = async (p, { car = "1", from = "2027-05-10", to = "2027-05-12", age = "30", seat = false } = {}) => {
  await p.goto(`/quote?car=${car}`);
  await p.fill("#pickup", from);
  await p.fill("#return", to);
  await p.fill("#dage", age);
  await p.click("#q1next");
  await p.waitForSelector("#step2", { state: "visible" });
  if (seat) await p.check("#childseat");
  await p.click("#q2next");
  await p.waitForSelector("#q-total");
};
const quoteStep1 = async (p, from, to, age) => { await p.goto("/quote"); await p.fill("#pickup", from); await p.fill("#return", to); await p.fill("#dage", age); await p.click("#q1next"); };
const sortedAsc = (list) => list.every((v, i) => i === 0 || list[i - 1] <= v);

const PROBES = {
  clinic: {
    "team-pager": async (p) => { const names = await followPages(p, ".v-name", "/vets"); return names.length === 9 && new Set(names).size === 9; },
    "fee-sort": async (p) => { await p.goto("/fees"); await p.click(".sortbtn[data-col=price]"); const names = await texts(p, ".f-name"); const prices = (await texts(p, ".f-price")).map(num); return names[0] === "Nail clip" && prices.length === 8 && sortedAsc(prices); },
    "member-cap": async (p) => { await p.goto("/fees"); await p.locator(".est-svc").nth(2).check(); await p.locator(".est-svc").nth(5).check(); await p.check("#member"); await p.click("#estgo"); return (await money(p, "#est-disc")) === 40 && (await money(p, "#est-total")) === 390; },
    "vaccine-age": async (p) => { await p.goto("/vaccines"); await p.fill("#weeks", "7"); await p.click("#vcheck"); const young = (await txt(p, "#vmsg")).includes("at least 8 weeks") && (await p.locator("#vresult").innerText()) === ""; await p.fill("#weeks", "8"); await p.click("#vcheck"); return young && (await txt(p, "#vresult")).includes("Ready"); },
    "hours-saturday": async (p) => { await p.goto("/contact"); await p.click(".tab[data-t=sat]"); if (!(await waitText(p, "#tabpanel", /Saturday/u, 5000))) return false; const t = await txt(p, "#tabpanel"); return t.includes("13:00") && !t.includes("16:00"); },
    "other-reason": async (p) => { await p.goto("/book"); await p.fill("#pname", "Biscuit"); await p.click("#s1next"); await p.check("input[name=reason][value=other]"); return shown(p, "#odesc"); },
    "phone-emergency": async (p) => { await narrow(p); await p.goto("/"); return shown(p, "#emerg"); },
    "name-required": async (p) => { await p.goto("/book"); await p.click("#s1next"); return (await txt(p, "#bmsg")).toLowerCase().includes("name"); },
    "second-pet": async (p) => { await p.goto("/fees"); await p.locator(".est-svc").nth(1).check(); await p.selectOption("#pets", "2"); await p.click("#estgo"); return Math.abs((await money(p, "#est-total")) - 85.5) < 0.01; },
    "waiting-time": async (p) => { await p.goto("/"); return waitText(p, "#wait", /minutes/u, 6000); },
    "fee-detail": async (p) => {
      await p.goto("/fees");
      const rows = await p.locator(".frow").evaluateAll((trs) => trs.map((tr) => [tr.querySelector("a").getAttribute("href"), tr.querySelector(".f-price").textContent.trim()]));
      if (rows.length !== 8) return false;
      for (const [href, price] of rows) { await p.goto(href); if ((await txt(p, "#svc-price")) !== price) return false; }
      return true;
    },
    "search-dental": async (p) => { await p.goto("/search"); await p.fill("#sq", "dental"); await p.click("#sgo"); await p.waitForURL(/q=dental/u); return (await texts(p, ".sr a")).includes("Dental scale and polish"); },
  },
  mealkit: {
    "vegan-filter": async (p) => { await p.goto("/recipes"); await p.check(".diet[value=Vegan]"); await pressMore(p); const d = await texts(p, ".rc-diet"); return d.length === 4 && d.every((t) => t.includes("Vegan")); },
    "servings-count": async (p) => { await plan(p, "3", "4"); return (await txt(p, "#sum-servings")).includes("12") && (await money(p, "#sum-box")) === 78; },
    "free-delivery": async (p) => { await plan(p, "2", "5"); return (await money(p, "#sum-box")) === 65 && (await txt(p, "#sum-del")) === "Free"; },
    "first-box-cap": async (p) => { await plan(p, "4", "5"); await p.check("#firstbox"); return (await money(p, "#sum-box")) === 130 && (await money(p, "#sum-disc")) === 30; },
    "load-more": async (p) => { await p.goto("/recipes"); await pressMore(p); return (await p.locator(".rc").count()) === 12 && (await txt(p, "#shown")).includes("12 of 12"); },
    "time-slider": async (p) => { await p.goto("/recipes"); await setSlider(p, "25"); await pressMore(p); const t = (await texts(p, ".rc-time")).map(num); return t.length === 4 && t.every((v) => v <= 25); },
    "search-empty": async (p) => { await p.goto("/search?q=quinoa"); return (await p.locator("#nores").count()) === 1 && (await txt(p, "#nores")).includes("No recipes found"); },
    "phone-ingredients": async (p) => { await narrow(p); await p.goto("/recipe?id=3"); return (await shown(p, "#ingredients")) && (await p.locator("#ingredients li").count()) > 0; },
    "delivery-days": async (p) => { await p.goto("/delivery"); await p.fill("#pc", "LS6 1AB"); await p.click("#pccheck"); return waitFor(p, "#days li", 6000); },
    "postcode-msg": async (p) => { await p.goto("/delivery"); await p.fill("#pc", "ZE1 2AB"); await p.click("#pccheck"); return (await txt(p, "#pcmsg")).includes("do not deliver"); },
    "faq-skip": async (p) => { await p.goto("/help"); await p.click('.acc-q:has-text("skip a week")'); return (await shown(p, "#fa0")) && (await txt(p, "#fa0")).includes("5 days"); },
    "allergen-modal": async (p) => { await p.goto("/recipe?id=3"); await p.click("#allergen-btn"); await p.waitForSelector("#allergen-modal", { state: "visible" }); return (await txt(p, "#allergen-list")).includes("milk"); },
  },
  carhire: {
    "fleet-sort": async (p) => { await p.goto("/fleet"); await p.click(".sortlink[data-col=price]"); await p.waitForURL(/sort=price/u); const prices = (await texts(p, ".c-price")).map(num); return prices.length === 4 && prices[0] === 39 && sortedAsc(prices); },
    "extras-cap": async (p) => { await hireQuote(p, { to: "2027-05-17", seat: true }); return (await money(p, "#q-extras")) === 20; },
    "young-age": async (p) => { await quoteStep1(p, "2027-05-10", "2027-05-12", "20"); return (await txt(p, "#qmsg")).includes("at least 21") && !(await shown(p, "#step2")); },
    "fleet-pages": async (p) => { const names = await followPages(p, ".c-name", "/fleet"); return names.length === 12 && new Set(names).size === 12; },
    "vat-line": async (p) => { await hireQuote(p, { seat: true }); const sub = await money(p, "#q-sub"); return sub === 86 && Math.abs((await money(p, "#q-vat")) - sub * 0.2) < 0.011; },
    "detail-price": async (p) => {
      const listed = [];
      for (const gearbox of ["Manual", "Automatic"]) {
        await p.goto(`/fleet?trans=${gearbox}`);
        for (let k = 0; k < 4; k += 1) {
          listed.push(...(await p.locator(".carrow").evaluateAll((trs) => trs.map((tr) => [tr.querySelector(".c-link").getAttribute("href"), tr.querySelector(".c-price").textContent.trim()]))));
          if ((await p.locator(".nextlink").count()) === 0) break;
          await p.click(".nextlink");
          await p.waitForLoadState();
        }
      }
      if (listed.length < 10) return false;
      for (const [href, price] of listed) { await p.goto(href); if ((await txt(p, "#dprice")) !== `${price} per day`) return false; }
      return true;
    },
    "auto-filter": async (p) => { await p.goto("/fleet"); await p.check("#t-auto"); await p.click("#applyfilters"); await p.waitForURL(/trans=Automatic/u); const g = await followPages(p, ".c-trans", p.url().replace(/^https?:\/\/[^/]+/u, "")); return g.length === 5 && g.every((t) => t === "Automatic"); },
    "deposit-min": async (p) => { await hireQuote(p, {}); return (await money(p, "#q-deposit")) === 30; },
    "week-discount": async (p) => { await hireQuote(p, { to: "2027-05-17" }); return (await money(p, "#q-disc")) === 27.3; },
    "date-validation": async (p) => { await quoteStep1(p, "2027-05-10", "2027-05-10", "30"); return (await txt(p, "#qmsg")).includes("after the pick-up") && !(await shown(p, "#step2")); },
    "fuel-policy": async (p) => { await p.goto("/quote"); await p.click("#termsbtn"); await p.waitForSelector("#terms-modal", { state: "visible" }); return (await txt(p, "#terms-body")).includes("full tank"); },
    "spec-tab": async (p) => { await p.goto("/car?id=7"); await p.click(".x-tab[data-t=sp]"); return /Luggage space: \d+ litres/u.test(await txt(p, "#pane-sp")); },
  },
  admissions: {
    "course-count": async (p) => { await p.goto("/courses"); await p.waitForSelector(".crow"); return num(await txt(p, "#ccount")) === (await p.locator(".crow").count()); },
    "age-cutoff": async (p) => { await p.goto("/eligibility"); await p.fill("#dob", "2010-09-02"); await p.click("#echeck"); const late = (await txt(p, "#elig")).includes("not yet eligible"); await p.fill("#dob", "2010-09-01"); await p.click("#echeck"); return late && (await txt(p, "#elig")).includes("meet the age rule"); },
    "scholarship": async (p) => { await p.goto("/fees"); await p.check("#merit"); await p.click("#fcalc"); return (await money(p, "#f-schol")) === 1850; },
    "sort-offer": async (p) => { await p.goto("/courses"); await p.click(".sortbtn[data-col=offer]"); await p.click(".sortbtn[data-col=offer]"); const o = (await texts(p, ".c-offer")).map(num); return o.length === 10 && o[0] === 152 && o.every((v, i) => i === 0 || o[i - 1] >= v); },
    "bursary-answer": async (p) => { await p.goto("/funding"); await p.click('.acc-q:has-text("bursary")'); return (await shown(p, "#fa0")) && (await txt(p, "#fa0")).includes("£2,000"); },
    "faculty-filter": async (p) => { await p.goto("/courses"); await p.check("#fac-Engineering"); const f = await texts(p, ".c-fac"); return f.length === 3 && f.every((t) => t === "Engineering"); },
    "apply-email": async (p) => { await p.goto("/apply"); await p.fill("#aname", "Sam Lee"); await p.click("#a1next"); return (await txt(p, "#amsg")).toLowerCase().includes("email"); },
    "grad-field": async (p) => { await p.goto("/apply"); await p.selectOption("#alevel", "pg"); return shown(p, "#aproposal"); },
    "places-left": async (p) => { await p.goto("/open-days"); try { await p.waitForFunction(() => { const s = [...document.querySelectorAll(".od-places")]; return s.length === 10 && s.every((x) => /\d+ places left/u.test(x.textContent)); }, null, { timeout: 6000 }); return true; } catch { return false; } },
    "open-month": async (p) => { await p.goto("/open-days"); await p.selectOption("#month", "October"); await p.click("#odgo"); await p.waitForURL(/month=October/u); const d = await texts(p, ".od-date"); return d.length === 3 && d.every((t) => t.includes("October")); },
    "phone-filters": async (p) => { await narrow(p); await p.goto("/courses"); if (await shown(p, "#filters")) return false; if (!(await shown(p, "#filtersbtn"))) return false; await p.click("#filtersbtn"); return shown(p, "#filters"); },
    "course-search": async (p) => { await p.goto("/courses"); await p.fill("#cq", "astro"); await p.click("#csearch"); const n = await texts(p, ".c-name"); return n.length === 1 && n[0] === "Astrophysics BSc"; },
  },
  smoke: {
    "smoke-price": async (p) => { await p.goto("/"); return (await txt(p, "#price")).includes("£4.00"); },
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
