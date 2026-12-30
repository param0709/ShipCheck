/**
 * Checks the benchmark itself, with no part of the engine.
 *
 * 1. Every feature named by a requirement exists: reversing it changes what is
 *    served, and only where it should. A feature changes one page, or, for a
 *    menu link, only the menu line of every page.
 * 2. Every copy (as shipped, and with each feature reversed) loads in a real
 *    browser with no script error on any page.
 * 3. Behaviour that only a browser shows is proved with plain Playwright for
 *    the shipped copy and the reversed copy: each check returns what a person
 *    would see, and the two must differ in the direction the truth says.
 *
 *   node tests/generalisation/oracle.mjs [--json out.json]
 */
import { writeFile } from "node:fs/promises";
import { chromium } from "playwright";
import { DOCUMENTS } from "./spec.mjs";
import { SITE_IDS, featuresOf, routesOf, serve } from "./sites.mjs";

const DETAIL = { hotel: ["/room", 5], bakery: ["/product", 8], library: ["/item", 12], carhire: ["/car", 6], energy: ["/tariff", 4], cinema: ["/film", 5], garden: ["/product", 9] };
const pathsOf = (site) => {
  const plain = Object.keys(routesOf(site)).filter((path) => !DETAIL[site] || path !== DETAIL[site][0]);
  const [detail, count] = DETAIL[site] ?? [null, 0];
  return [...plain, ...Array.from({ length: count }, (_, n) => `${detail}?n=${n}`)];
};
const render = (routes, path) => { const url = new URL(path, "http://x"); return routes[url.pathname](url.searchParams); };

/** Features whose one datum the site prints on two templates, declared here rather than allowed in general. */
const TWO_PAGES = { "energy/fixed12-rate": ["/tariffs", "/tariff"], "energy/flex-standing": ["/tariffs", "/tariff"] };

const problems = [];
const report = { confinement: [], scriptErrors: [], behaviour: [] };

/* 1. Confinement ------------------------------------------------------- */
for (const site of SITE_IDS) {
  const shipped = routesOf(site);
  for (const feature of featuresOf(site).all) {
    const flipped = routesOf(site, feature);
    const differing = [];
    let menuOnly = true;
    for (const path of pathsOf(site)) {
      const before = render(shipped, path).split("\n");
      const after = render(flipped, path).split("\n");
      if (before.join("\n") === after.join("\n")) continue;
      differing.push(path);
      const changed = before.filter((line, i) => line !== after[i]);
      if (before.length !== after.length || !changed.every((line) => line.startsWith("<nav"))) menuOnly = false;
    }
    // One template is one page: a feature of every entry changes every entry's page.
    const templates = new Set(differing.map((path) => path.split("?")[0]));
    const allowed = TWO_PAGES[`${site}/${feature}`] ?? [];
    const ok = templates.size === 1 || (differing.length > 1 && menuOnly) || (templates.size > 1 && [...templates].every((path) => allowed.includes(path)));
    report.confinement.push({ site, feature, differing: differing.length, menuOnly, ok });
    if (!ok) problems.push(`${site}/${feature} changes ${differing.length} pages: ${differing.join(" ")}`);
  }
}

/* 2. Every copy loads cleanly ----------------------------------------- */
const browser = await chromium.launch({ channel: process.env.SHIPCHECK_BROWSER_CHANNEL ?? "chrome", args: ["--no-sandbox"] });
await Promise.all(SITE_IDS.map(async (site) => {
  for (const flip of [null, ...featuresOf(site).all]) {
    const copy = await serve(site, flip);
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    for (const path of pathsOf(site).filter((p) => p !== "/checkout")) {
      await page.goto(new URL(path, copy.url).href);
      await page.waitForTimeout(50);
    }
    await context.close();
    await copy.close();
    report.scriptErrors.push({ site, flip, errors });
    if (errors.length > 0) problems.push(`${site} with ${flip ?? "nothing"} reversed: ${errors.join("; ")}`);
  }
}));

/* 3. Behaviour --------------------------------------------------------- */
const text = async (page, selector) => (await page.locator(selector).innerText()).replace(/\s+/gu, " ").trim();
const names = async (page) => page.locator("#list h2").allInnerTexts();
/** Each probe returns true where the requirement holds on the page it is given. */
const PROBES = {
  hotel: {
    "price-sort": async (p) => { await p.goto("/rooms"); await p.waitForSelector("#list article"); await p.selectOption("#sort", { label: "Price: low to high" }); return (await names(p))[0] === "Courtyard Twin"; },
    "view-filter": async (p) => { await p.goto("/rooms"); await p.waitForSelector("#list article"); await p.selectOption("#view", { label: "Sea view" }); return (await p.locator("#list article p:nth-of-type(1)").allInnerTexts()).every((v) => v === "Sea view"); },
    size: async (p) => { await p.goto("/room?n=1"); return (await text(p, "dl")).includes("22 m²"); },
    capacity: async (p) => { await p.goto("/rooms"); await p.waitForSelector("#list article"); return (await p.locator("#list article").allInnerTexts()).every((t) => /Sleeps \d/u.test(t)); },
    breakfast: async (p) => { await p.goto("/offers"); return (await text(p, "section:has(h2:text-is('Weekend Escape'))")).includes("Breakfast included"); },
    checkin: async (p) => { await p.goto("/contact"); return (await text(p, "main")).includes("Check-in is from 3pm"); },
    email: async (p) => { await p.goto("/contact"); await p.fill("#mail", "guest.example.com"); await p.click("text=Send enquiry"); return /valid email/u.test(await text(p, "#out")); },
    arrival: async (p) => { await p.goto("/contact"); await p.fill("#arrive", "2020-01-01"); await p.click("text=Send enquiry"); return /past/u.test(await text(p, "#out")); },
    cancel: async (p) => { await p.goto("/faq"); await p.click("summary:text('cancel')"); return (await text(p, "details:nth-of-type(1)")).includes("48 hours"); },
    parking: async (p) => { await p.goto("/faq"); await p.click("summary:text('parking')"); return (await text(p, "details:nth-of-type(2)")).includes("free for guests"); },
  },
  insurance: {
    "plus-excess": async (p) => { await p.goto("/cover"); return (await text(p, "tr:has(td:text-is('Excess')) td:nth-child(3)")) === "€150"; },
    legal: async (p) => { await p.goto("/cover"); return (await text(p, "tr:has(td:text-is('Legal cover')) td:nth-child(4)")) === "Yes"; },
    "basic-price": async (p) => { await p.goto("/cover"); return (await text(p, "tr:has(td:text-is('Price')) td:nth-child(2)")) === "€9.50 per month"; },
    "premier-price": async (p) => { await p.goto("/cover"); return (await text(p, "tr:has(td:text-is('Price')) td:nth-child(4)")) === "€24.00 per month"; },
    age: async (p) => { await p.goto("/quote"); await p.fill("#age", "17"); await p.check("#ok"); await p.click("#go"); return /18 or over/u.test(await text(p, "#out")); },
    declaration: async (p) => { await p.goto("/quote"); const before = await p.isDisabled("#go"); await p.check("#ok"); return before && !(await p.isDisabled("#go")); },
    rating: async (p) => { await p.goto("/reviews"); await p.waitForSelector("#score p"); return (await text(p, "#score")).includes("4.6 out of 5"); },
    phone: async (p) => { await p.goto("/claims"); return /\d{2} \d{3} \d{4}/u.test(await text(p, "main")); },
    hours: async (p) => { await p.goto("/claims"); return (await text(p, "main")).includes("24 hours a day"); },
    settle: async (p) => { await p.goto("/claims"); return (await text(p, "main")).includes("within 10 working days"); },
    "help-search": async (p) => { await p.goto("/help"); await p.fill("#term", "windscreen"); await p.click("button:text-is('Search')"); return (await names(p)).every((n) => /windscreen/iu.test(n)); },
  },
  bakery: {
    search: async (p) => { await p.goto("/"); await p.fill("#find", "roll"); return (await names(p)).every((n) => /roll/iu.test(n)); },
    coupon: async (p) => { await p.goto("/"); await p.click("article:has(h2:text-is('Croissant Box')) >> text=Add to basket"); await p.fill("#promo", "BREAD10"); await p.click("#apply"); return (await text(p, "#disc")) === "-$1.20"; },
    "free-delivery": async (p) => { await p.goto("/"); for (let k = 0; k < 3; k += 1) await p.click("article:has(h2:text-is('Croissant Box')) >> text=Add to basket"); await p.click("article:has(h2:text-is('Morning Rolls')) >> text=Add to basket");
      // Exactly $40: the first basket the rule makes free.
      return (await text(p, "#sub")) === "$40.00" && (await text(p, "#del")) === "Free"; },
    "delivery-fee": async (p) => { await p.goto("/"); await p.click("article:has(h2:text-is('Seeded Rye')) >> text=Add to basket"); return (await text(p, "#del")) === "$4.95"; },
    duplicate: async (p) => { await p.goto("/"); for (let k = 0; k < 2; k += 1) await p.click("article:has(h2:text-is('Seeded Rye')) >> text=Add to basket"); return (await p.locator("#lines li").count()) === 1 && (await text(p, "#lines")).includes("× 2"); },
    category: async (p) => { await p.goto("/"); await p.selectOption("#cat", { label: "Pastries" }); return (await p.locator("#list article p:nth-of-type(1)").allInnerTexts()).every((c) => c === "Pastries"); },
    sort: async (p) => { await p.goto("/"); await p.selectOption("#order", { label: "Price: high to low" }); return (await names(p))[0] === "Celebration Cake"; },
    allergens: async (p) => { await p.goto("/product?n=0"); return !(await text(p, "dl")).includes("TBC"); },
    prices: async (p) => { await p.goto("/"); return (await p.locator("#list article").allInnerTexts()).every((t) => /\$\d+\.\d\d/u.test(t)); },
    "cake-date": async (p) => { await p.goto("/product?n=6"); const held = await p.isDisabled("#addCake"); await p.selectOption("#when", { label: "Friday" }); return held && !(await p.isDisabled("#addCake")); },
    "sold-out": async (p) => { await p.goto("/"); return (await text(p, "article:has(h2:text-is('Baguette'))")).includes("Sold out"); },
  },
  library: {
    "central-saturday": async (p) => { await p.goto("/"); return (await text(p, "tr:has(td:text-is('Central')) td:nth-child(3)")).startsWith("9:00"); },
    "riverside-sunday": async (p) => { await p.goto("/"); return (await text(p, "tr:has(td:text-is('Riverside')) td:nth-child(4)")) === "Closed"; },
    search: async (p) => { await p.goto("/catalogue"); await p.fill("#q", "garden"); await p.click("button:text-is('Search')"); return (await names(p)).every((n) => /garden/iu.test(n)); },
    "audiobook-filter": async (p) => { await p.goto("/catalogue"); await p.check("input[value=Audiobook]"); const seen = []; for (;;) { seen.push(...(await p.locator("#list p").allInnerTexts())); if (await p.isDisabled("#next")) break; await p.click("#next"); } return seen.every((t) => t.startsWith("Audiobook")); },
    author: async (p) => { await p.goto("/item?n=4"); return (await text(p, "dl")).includes("Owen Price"); },
    "shelf-mark": async (p) => { for (let n = 0; n < 12; n += 1) { await p.goto(`/item?n=${n}`); if ((await text(p, "dd:nth-of-type(4)")) === "") return false; } return true; },
    "event-dates": async (p) => { await p.goto("/events"); await p.waitForSelector("#list li"); await p.click("#more"); return (await p.locator("#list li").allInnerTexts()).every((t) => /\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d+ Feb\b/u.test(t)); },
    storytime: async (p) => { await p.goto("/events"); await p.waitForSelector("#list li"); return (await text(p, "li:has(h2:text-is('Storytime'))")).includes("Free"); },
    "card-number": async (p) => { await p.goto("/join"); await p.fill("#card", "12345"); await p.click("text=Join now"); return /10 digits/u.test(await text(p, "#out")); },
    "adult-fine": async (p) => { await p.goto("/fines"); return (await text(p, "tr:has(td:text-is('Adult books'))")).includes("20p per day"); },
    "join-link": async (p) => { await p.goto("/"); await p.click("nav >> text=Join the library"); return (await text(p, "h1")) === "Become a member"; },
  },
  carhire: {
    "compact-rate": async (p) => { await p.goto("/fleet"); return (await text(p, "article:has(h2:text-is('Compact'))")).includes("From £34 per day"); },
    "rate-sort": async (p) => { await p.goto("/fleet"); await p.selectOption("#by", { label: "Daily rate" }); return (await names(p))[0] === "Economy"; },
    gearbox: async (p) => { await p.goto("/fleet"); await p.check("input[value=Automatic]"); return (await p.locator("#list article p:nth-of-type(2)").allInnerTexts()).every((g) => g === "Automatic"); },
    "estate-seats": async (p) => { await p.goto("/car?n=3"); return (await text(p, "dd:nth-of-type(1)")) === "5"; },
    "fuel-policy": async (p) => { for (let n = 0; n < 6; n += 1) { await p.goto(`/car?n=${n}`); if ((await text(p, "dd:nth-of-type(4)")) === "") return false; } return true; },
    "child-seat": async (p) => { await p.goto("/extras"); return (await text(p, "tr:has(td:text-is('Child seat'))")).includes("£8 per day"); },
    "driver-fee": async (p) => { await p.goto("/extras"); return (await text(p, "tr:has(td:text-is('Additional driver'))")).includes("£12 per day"); },
    "leeds-sunday": async (p) => { await p.goto("/locations"); await p.selectOption("#branch", { label: "Leeds" }); await p.waitForSelector("#panel dl"); return /\d/u.test(await text(p, "#panel dd:nth-of-type(2)")); },
    "min-age": async (p) => { await p.goto("/driver"); await p.fill("#age", "19"); await p.check("#terms"); await p.click("#go"); return /at least 21/u.test(await text(p, "#out")); },
    terms: async (p) => { await p.goto("/driver"); return p.isDisabled("#go"); },
    "extras-link": async (p) => { await p.goto("/"); await p.click("nav >> text=Extras"); return (await text(p, "h1")) === "Optional extras"; },
  },
  energy: {
    "fixed12-rate": async (p) => { await p.goto("/tariffs"); return (await text(p, "article:has(h2:text-is('Fixed 12'))")).includes("24.5p per kWh"); },
    "flex-standing": async (p) => { await p.goto("/tariffs"); return (await text(p, "article:has(h2:text-is('Flex'))")).includes("53p per day"); },
    "off-peak": async (p) => { await p.goto("/tariff?n=3"); return (await text(p, "main")).includes("from midnight to 5am"); },
    "exit-fee": async (p) => { await p.goto("/tariffs"); return (await p.locator("#list dd:nth-of-type(3)").allInnerTexts()).every((t) => t.trim() !== ""); },
    "zero-usage": async (p) => { await p.goto("/calculator"); await p.fill("#use", "0"); await p.click("text=Calculate"); return /above zero/u.test(await text(p, "#out")); },
    letters: async (p) => { await p.goto("/calculator"); await p.fill("#use", "12ab"); await p.click("text=Calculate"); return /numbers only/u.test(await text(p, "#out")); },
    search: async (p) => { await p.goto("/help"); await p.fill("#term", "meter"); await p.click("button:text-is('Search')"); return (await names(p)).every((n) => /meter/iu.test(n)); },
    "no-results": async (p) => { await p.goto("/help"); await p.fill("#term", "zebra"); await p.click("button:text-is('Search')"); return /no articles/iu.test(await text(p, "#list")); },
    hexham: async (p) => { await p.goto("/outages"); await p.waitForSelector("#list li"); return (await names(p)).includes("Hexham"); },
    "tariff-sort": async (p) => { await p.goto("/tariffs"); await p.selectOption("#sort", { label: "Price: lowest first" }); return (await names(p))[0] === "EV Night"; },
    "switch-link": async (p) => { await p.goto("/"); await p.click("nav >> text=Switch to Lumen"); return (await text(p, "h1")) === "How to switch"; },
  },
  cinema: {
    adult: async (p) => { await p.goto("/prices"); return (await text(p, "tr:has(td:text-is('Adult'))")).includes("$14.00"); },
    child: async (p) => { await p.goto("/prices"); return (await text(p, "tr:has(td:text-is('Child (under 15)'))")).includes("$9.00"); },
    genre: async (p) => { await p.goto("/whats-on"); await p.waitForSelector("#list article"); await p.selectOption("#genre", { label: "Horror" }); return (await p.locator("#list article p:nth-of-type(1)").allInnerTexts()).every((t) => t.startsWith("Horror")); },
    tomorrow: async (p) => { await p.goto("/whats-on"); await p.waitForSelector("#list article"); await p.click("button:text-is('Tomorrow')"); return (await p.locator("#list article p:nth-of-type(2)").allInnerTexts()).every((t) => t.includes("tomorrow")); },
    runtime: async (p) => { for (let n = 0; n < 5; n += 1) { await p.goto(`/film?n=${n}`); if (!/\d+ minutes/u.test(await text(p, "dl"))) return false; } return true; },
    director: async (p) => { await p.goto("/film?n=0"); return !(await text(p, "dl")).includes("TBA"); },
    listing: async (p) => { await p.goto("/whats-on"); await p.waitForSelector("#list article"); return (await names(p)).includes("Midnight Harbour"); },
    tuesday: async (p) => { await p.goto("/prices"); return (await text(p, "main")).includes("Tuesdays: every ticket is $8"); },
    gold: async (p) => { await p.goto("/membership"); return (await text(p, "section:has(h2:text-is('Gold'))")).includes("$120 per year"); },
    "empty-message": async (p) => { await p.goto("/contact"); await p.fill("#who", "Ann"); await p.fill("#mail", "ann@example.com"); await p.click("text=Send message"); return /write a message/u.test(await text(p, "#out")); },
    "email-dot": async (p) => { await p.goto("/contact"); await p.fill("#mail", "ann@example"); await p.fill("#text", "Hello"); await p.click("text=Send message"); return /full email/u.test(await text(p, "#out")); },
  },
  garden: {
    search: async (p) => { await p.goto("/shop"); await p.fill("#q", "rose"); await p.click("button:text-is('Go')"); return (await names(p)).every((n) => /rose/iu.test(n)); },
    "coupon-cap": async (p) => { await p.goto("/shop"); for (let k = 0; k < 3; k += 1) await p.click("[aria-label='Add Japanese Maple to basket']"); await p.goto("/basket"); await p.fill("#dc", "GROW15"); await p.click("#apply"); return (await text(p, "#off")) === "-£20.00"; },
    "free-delivery": async (p) => { await p.goto("/shop"); for (const name of ["Climbing Rose 'Albertine'", "Bypass Secateurs", "Hand Trowel"]) await p.click(`[aria-label="Add ${name} to basket"]`); await p.goto("/basket"); return (await text(p, "#sub")) === "£52.49" && (await text(p, "#del")) === "Free"; },
    delivery: async (p) => { await p.goto("/shop"); await p.click("[aria-label='Add Hand Trowel to basket']"); await p.goto("/basket"); return (await text(p, "#del")) === "£5.99"; },
    quantity: async (p) => { await p.goto("/shop"); for (let k = 0; k < 2; k += 1) await p.click("[aria-label=\"Add Lavender 'Hidcote' to basket\"]"); await p.goto("/basket"); return (await p.locator("#lines li").count()) === 1 && (await text(p, "#lines")).includes("Quantity: 2"); },
    tools: async (p) => { await p.goto("/shop"); await p.selectOption("#dept", { label: "Tools" }); return (await names(p)).every((n) => ["Hand Trowel", "Bypass Secateurs"].includes(n)); },
    height: async (p) => { await p.goto("/product?n=0"); return (await text(p, "dl")).includes("Eventual height 4 m"); },
    position: async (p) => { for (let n = 0; n < 6; n += 1) { await p.goto(`/product?n=${n}`); if ((await text(p, "dd:nth-of-type(2)")) === "") return false; } return true; },
    "price-sort": async (p) => { await p.goto("/shop"); await p.selectOption("#sort", { label: "Price low to high" }); return (await names(p))[0] === "Primrose Mix"; },
    "sold-out": async (p) => { await p.goto("/shop"); return (await text(p, "li:has(a:text-is('Olive Tree'))")).includes("Out of stock"); },
    remove: async (p) => { await p.goto("/shop"); await p.click("[aria-label='Add Hand Trowel to basket']"); await p.goto("/basket"); await p.click("text=Remove"); return (await p.locator("#lines li").count()) === 0; },
  },
};

await Promise.all(SITE_IDS.map(async (site) => {
  for (const rule of DOCUMENTS[site].rules.filter((item) => item.feature !== null)) {
    const probe = PROBES[site]?.[rule.feature];
    if (probe === undefined) { problems.push(`${site}/${rule.feature} has no behaviour probe`); continue; }
    const holds = {};
    for (const [label, flip] of [["shipped", null], ["reversed", rule.feature]]) {
      const copy = await serve(site, flip);
      const context = await browser.newContext({ baseURL: copy.url });
      const page = await context.newPage();
      page.setDefaultTimeout(8_000);
      try { holds[label] = await probe(page); } catch (error) { holds[label] = `error: ${String(error).split("\n")[0]}`; }
      await context.close();
      await copy.close();
    }
    const want = rule.truth === "healthy";
    const ok = holds.shipped === want && holds.reversed === !want;
    report.behaviour.push({ site, id: rule.id, feature: rule.feature, truth: rule.truth, ...holds, ok });
    if (!ok) problems.push(`${site}/${rule.id} (${rule.feature}): shipped ${holds.shipped}, reversed ${holds.reversed}, truth ${rule.truth}`);
  }
}));
await browser.close();

const json = process.argv.indexOf("--json");
if (json !== -1) await writeFile(process.argv[json + 1], JSON.stringify({ problems, ...report }, null, 1));
console.log(`${report.confinement.length} features confined: ${report.confinement.filter((row) => row.ok).length}`);
console.log(`${report.scriptErrors.length} copies loaded: ${report.scriptErrors.filter((row) => row.errors.length === 0).length} without a script error`);
console.log(`${report.behaviour.length} requirements proved in a browser: ${report.behaviour.filter((row) => row.ok).length}`);
for (const problem of problems) console.log("PROBLEM", problem);
process.exitCode = problems.length === 0 ? 0 : 1;
