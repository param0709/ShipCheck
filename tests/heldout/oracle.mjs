/**
 * Proves the frozen truth of every testable requirement with hand-written
 * browser checks. It never loads ShipCheck. A healthy item must hold and a
 * defect must be broken, or the benchmark itself is wrong.
 */
import { chromium } from "playwright";
import { writeFile } from "node:fs/promises";
import { serveSites } from "./server.mjs";
import { SITES } from "./spec.mjs";

const stop = await serveSites();
const browser = await chromium.launch({ channel: "chrome", args: ["--no-sandbox"] });
const text = (p, s = "body") => p.locator(s).innerText();
const all = (p, s) => p.locator(s).allInnerTexts();
const vac = async (p) => { await p.getByRole("link", { name: "Vacancies", exact: true }).click(); await p.waitForSelector("#list li"); };
const openVac = async (p) => { await vac(p); await p.getByRole("link", { name: "Deck Officer" }).click(); await p.waitForSelector("#t:not(:empty)"); };
const row = (p, name) => p.locator("tr", { has: p.locator("th", { hasText: name }) }).locator("td").innerText();
const loaded = (p) => p.waitForSelector(".biz", { timeout: 9000 });
const profile = async (p) => { await loaded(p); await p.getByText("View profile").first().click(); };
const demo = (p) => p.getByRole("link", { name: "Live demo", exact: true }).click();
const link = (p, name) => p.getByRole("link", { name, exact: true }).first().click();
const invalid = async (p, id, value) => { await p.fill(id, value); await p.locator(id).blur(); await p.check("#dc"); await p.click("#sm"); return (await all(p, ".err")).join("|"); };

/** Each returns true when the requirement HOLDS on the site. */
const CHECKS = {
  commerce: [
    async (p) => { await p.fill("#q", "kettle"); await p.click("#find"); const n = await all(p, ".item h3"); return n.length === 2 && n.every((x) => /kettle/i.test(x)); },
    async (p) => { await p.selectOption("#sort", "low"); return /\$18\.00/.test((await all(p, ".item"))[0]); },
    async (p) => { await p.selectOption("#cat", "Knives"); const n = await all(p, ".item h3"); return n.length === 3 && n.every((x) => /knife/i.test(x)); },
    async (p) => { await p.getByLabel("Add Saute Pan to cart").click(); await p.fill("#code", "FINCH15"); await p.click("#apply"); return (await text(p, "#disc")) === "$30.00"; },
    async (p) => { await p.getByLabel("Add Iron Skillet to cart").click(); return (await text(p, "#sub")) === "$60.00" && (await text(p, "#del")) === "$0.00"; },
    async (p) => { const b = p.getByLabel("Add Maple Board to cart"); await b.click(); await b.click(); return (await p.locator(".line").count()) === 1 && (await p.locator(".line input").inputValue()) === "2"; },
    async (p) => { await p.getByText("View details").first().click(); return (await text(p, "#d-care")) !== "TBC"; },
    async (p) => { await p.getByText("View details").first().click(); return (await text(p, "#d-weight")) === "1.2 kg"; },
    async (p) => { await link(p, "Returns"); return /within 30 days/.test(await text(p)); },
    async (p) => { await p.setViewportSize({ width: 390, height: 844 }); return p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth); },
  ],
  careers: [
    async (p) => { await vac(p); await p.fill("#kw", "officer"); await p.keyboard.press("Enter"); const n = await all(p, "#list a"); return n.length === 1 && n[0] === "Deck Officer"; },
    async (p) => { await vac(p); await p.selectOption("#type", "Contract"); return (await all(p, "#list li")).every((x) => /Contract \|/.test(x)); },
    async (p) => { await openVac(p); return (await row(p, "Closing date")).trim() !== ""; },
    async (p) => { await openVac(p); return /\$|£/.test(await row(p, "Salary")); },
    async (p) => { await openVac(p); return (await row(p, "Contact")) === "Priya Raman"; },
    async (p) => { await link(p, "How we hire"); await p.waitForURL("**/culture"); return /process|step|interview/i.test(await text(p, "main")); },
    async (p) => { await link(p, "Benefits"); return (await text(p, "h1")) === "Benefits"; },
    async (p) => { await openVac(p); const b = p.locator("#ap"); const before = await b.isDisabled(); await p.check("#ok"); return before && (await b.isEnabled()); },
    async (p) => { await vac(p); await p.selectOption("#ord", "new"); return (await all(p, "#list a"))[0] === "Relief Skipper"; },
  ],
  education: [
    async (p) => { await p.fill("#s", "history"); await p.click("#b"); return (await p.locator("#rows tr").count()) === 2; },
    async (p) => { await p.getByLabel("Evening").check(); const n = await all(p, "#rows tr"); return n.length === 3 && n.every((x) => /Evening/.test(x)); },
    async (p) => { await p.click("#fee"); return /History of Jazz/.test((await all(p, "#rows tr"))[0]); },
    async (p) => { await p.locator("#rows button").nth(1).click(); return /An interest in archives/.test(await text(p, "#panel")); },
    async (p) => { await p.locator("#rows button").first().click(); return /Weeks\s+\d/.test(await text(p, "#panel")); },
    async (p) => { await link(p, "Fees"); return /registration fee of \$45/.test(await text(p)); },
    async (p) => { await link(p, "Fees"); return /under 19 pay no tuition fee/.test(await text(p)); },
    async (p) => (await all(p, "#rows tr td:last-child")).every((x) => /\d{4}/.test(x)),
    async (p) => { await p.fill("#s", "zzz"); await p.click("#b"); return /No courses were found/.test(await text(p)); },
  ],
  help: [
    async (p) => { await p.fill("#hs", "invoice"); await p.click("#hb"); const n = await all(p, "article"); return n.length === 2 && n.every((x) => /invoice/i.test(x)); },
    async (p) => { await p.fill("#hs", "zzz"); await p.click("#hb"); return /no |nothing|not found/i.test(await text(p, "#arts")); },
    async (p) => { await p.getByRole("button", { name: "How do I reset my device?" }).click(); return p.getByText("Hold the power key").isVisible(); },
    async (p) => { await link(p, "Contact"); return /Phone:\s*[\d+(]/.test(await text(p)); },
    async (p) => { await link(p, "Contact"); return /Opening hours: Monday/.test(await text(p)); },
    async (p) => { await link(p, "Status"); return !/degraded/.test(await text(p)); },
    async (p) => { await p.getByRole("button", { name: "Billing", exact: true }).click(); const n = await all(p, "article p:nth-of-type(1)"); return n.length === 2 && n.every((x) => x === "Billing"); },
    async (p) => { await link(p, "Warranty"); return /warranty/i.test(await text(p, "h1")); },
    async (p) => { await link(p, "Refunds"); return /up to 5 working days/.test(await text(p)); },
  ],
  directory: [
    async (p) => { await loaded(p); await p.fill("#tr", "plumber"); await p.click("#go"); const n = await all(p, ".biz"); return n.length === 2 && n.every((x) => /Plumber/.test(x)); },
    async (p) => { await loaded(p); await p.selectOption("#town", "Penrow"); return (await all(p, ".biz")).every((x) => /in Penrow/.test(x)); },
    async (p) => { await profile(p); return /Telephone: 555 \d{4}/.test(await text(p, "#view")); },
    async (p) => { await profile(p); return /Opening hours:[ \t]*\S/.test(await text(p, "#view")); },
    async (p) => { await loaded(p); return (await all(p, ".biz")).every((x) => /out of 5/.test(x)); },
    async (p) => { await loaded(p); return (await p.locator(".biz").count()) === 12; },
    async (p) => { await loaded(p); await p.selectOption("#ar", "n"); const n = await all(p, ".biz h2"); return n.join() === [...n].sort().join(); },
    async (p) => { await loaded(p); return /Verified/.test((await all(p, ".biz")).find((x) => /Oak and Ember/.test(x))); },
    async (p) => { await loaded(p); return (await p.locator(".biz").count()) === 9; },
  ],
  saas: [
    async (p) => { await link(p, "Pricing"); return (await text(p, "h1")) === "Pricing"; },
    async (p) => { await link(p, "Pricing"); return /\$29 per month/.test(await text(p, "#t")); },
    async (p) => { await link(p, "Pricing"); return /\$12 per month/.test(await text(p, "#s")); },
    async (p) => { await link(p, "Pricing"); await p.click("#an"); return /per year/.test(await text(p, "#s")) && /per year/.test(await text(p, "#t")); },
    async (p) => { await demo(p); return p.locator("#cp").isDisabled(); },
    async (p) => { await demo(p); await p.selectOption("#st", "Overdue"); const n = await all(p, "[role=row]"); return n.length === 3 && n.every((x) => /Overdue/.test(x)); },
    async (p) => { await demo(p); await p.fill("#cu", "birch"); await p.click("#sb"); const n = await all(p, "[role=row]"); return n.length === 2 && n.every((x) => /Birch/.test(x)); },
    async (p) => { await demo(p); await p.getByText("Open INV-301").click(); return /Total due: \$\d/.test(await text(p, "#iv")); },
    async (p) => { await demo(p); await p.getByText("Open INV-301").click(); return /Due date: 2 May 2026/.test(await text(p, "#iv")); },
    async (p) => { await link(p, "Security"); return /encrypted at rest/.test(await text(p)); },
    async (p) => { await demo(p); await p.waitForSelector("[role=row]"); const n = (await all(p, "[role=row]")).filter((x) => /Overdue/.test(x)).length; return (await text(p, "main p strong")) === String(n); },
  ],
  forms: [
    async (p) => /valid email/i.test(await invalid(p, "#em", "someone.example")),
    async (p) => /zip/i.test(await invalid(p, "#zp", "12ab")),
    async (p) => /phone/i.test(await invalid(p, "#ph", "abcdef")),
    async (p) => /name is required/i.test(await invalid(p, "#nm", "")),
    async (p) => { const b = p.locator("#sm"); const before = await b.isDisabled(); await p.check("#dc"); return before && (await b.isEnabled()); },
    async (p) => { await p.fill("#nm", "Test Person"); await p.fill("#em", "test@example.org"); await p.check("#dc"); await p.click("#sm"); return /reference number is[ \t]*\S/.test(await text(p, "#done")); },
    async (p) => { const f = p.locator("#co"); const before = await f.isVisible(); await p.selectOption("#ap", "Business"); return !before && (await f.isVisible()); },
    async (p) => /birth|date/i.test(await invalid(p, "#db", "2090-01-01")),
    async (p) => { await link(p, "Fees"); return (await row(p, "New permit")) === "$85"; },
    async (p) => { await link(p, "Guidance"); return (await text(p, "h1")) === "Guidance notes"; },
  ],
};

const results = [];
for (const site of SITES) {
  const testable = site.requirements.filter((item) => item.intents.length > 0);
  if (testable.length !== CHECKS[site.id].length) throw new Error(`${site.id}: ${testable.length} testable, ${CHECKS[site.id].length} checks`);
  for (const [i, item] of testable.entries()) {
    const context = await browser.newContext();
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    await page.goto(`http://127.0.0.1:${site.port}/`);
    let holds;
    try { holds = await CHECKS[site.id][i](page); } catch (error) { holds = `error: ${String(error).split("\n")[0]}`; }
    const agrees = holds === (item.truth === "healthy");
    results.push({ id: item.id, truth: item.truth, holds, agrees });
    if (!agrees) console.log("DISAGREES", item.id, item.truth, holds);
    await context.close();
  }
}
await browser.close();
stop();
const good = results.filter((x) => x.agrees).length;
console.log(`oracle: ${good}/${results.length} testable requirements proved as declared`);
await writeFile(new URL("./oracle-results.json", import.meta.url), JSON.stringify(results, null, 1) + "\n");
process.exit(good === results.length ? 0 : 1);
