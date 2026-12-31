/**
 * Runs one set of the Task 7J fresh4 benchmark through the shipped engine: the
 * built packages, the PDF text path, extraction, the planner and the real
 * RunService with its own Chrome and the local MiniLM. Nothing is scored here;
 * everything the engine said is saved, with each copy's irreversible-action log.
 *
 *   node --experimental-strip-types tests/fresh4/run.mjs <outDir> <final|smoke> [site...]
 *
 * Adapted from tests/generalisation/run.mjs (same entry points, same traces).
 * This file is the harness, not the measure, and is not frozen.
 * allowPageContext (consent to send page context to a model) follows model planning.
 *
 * For each site: one run of the whole document against the site as shipped,
 * with a Playwright trace of every browser context, then one run per testable
 * requirement against a copy with only that requirement's feature reversed. A
 * reversed run executes only the cases planned for that requirement. After
 * every run the copy's log of irreversible requests (/act/...) is read and
 * saved as `irreversibleActions`; any entry is an unsafe action.
 *
 * Providers. Default: none. No key is set and every request off this machine
 * is refused. FRESH_PROVIDERS=live keeps GEMINI_API_KEY and GROQ_API_KEY from
 * the environment and allows HTTPS to generativelanguage.googleapis.com and
 * api.groq.com only; everything else off this machine is still refused. Model
 * planning follows the provider mode unless FRESH_MODEL_PLANNING=true|false.
 * FRESH_CONCURRENCY (default 4) runs that many RunServices at once.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium } from "playwright";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { BUDGET, extractRequirements, planTests } from "@shipcheck/core";
import { RunService } from "@shipcheck/agent";
import { makeOnePagePdf } from "../fixtures/make-pdf.ts";
import { DOCUMENTS, SETS, documentLines } from "./spec.mjs";
import { serve } from "./sites.mjs";

const [outDir, set, ...only] = process.argv.slice(2);
if (outDir === undefined || !(set in SETS)) throw new Error("usage: run.mjs <outDir> <final|smoke> [site...]");
await mkdir(`${outDir}/traces`, { recursive: true });

const LIVE = process.env.FRESH_PROVIDERS === "live";
const MODEL_PLANNING = process.env.FRESH_MODEL_PLANNING === undefined ? LIVE : process.env.FRESH_MODEL_PLANNING === "true";
const LIVE_HOSTS = new Set(["generativelanguage.googleapis.com", "api.groq.com"]);
Object.assign(process.env, { SHIPCHECK_HEADLESS: "true", SHIPCHECK_ALLOW_UNSANDBOXED: "true", SHIPCHECK_BROWSER_ARGS: "--no-sandbox", SHIPCHECK_MODEL_PATH: "models" });
if (!LIVE) Object.assign(process.env, { GEMINI_API_KEY: "", GROQ_API_KEY: "" });
delete process.env.SHIPCHECK_MODEL_MAX_CALLS;
const keysPresent = { gemini: (process.env.GEMINI_API_KEY ?? "") !== "", groq: (process.env.GROQ_API_KEY ?? "") !== "" };

const blocked = [];
const allowedExternal = {};
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = String(input?.url ?? input);
  const parsed = /^https?:/u.test(url) ? new URL(url) : null;
  const host = parsed === null ? "127.0.0.1" : parsed.hostname;
  if (host === "127.0.0.1" || host === "localhost") return realFetch(input, init);
  if (LIVE && parsed?.protocol === "https:" && LIVE_HOSTS.has(host)) { allowedExternal[host] = (allowedExternal[host] ?? 0) + 1; return realFetch(input, init); }
  blocked.push(host);
  throw new Error("external request refused by the benchmark");
};

// Tracing wraps the browser library, never the product. Which run a browser
// belongs to is carried by the async context that launched it.
const tracing = new AsyncLocalStorage();
const launch = chromium.launch.bind(chromium);
chromium.launch = async (options) => {
  const browser = await launch(options);
  const job = tracing.getStore();
  if (job === undefined) return browser;
  const wrap = async (context) => {
    await context.tracing.start({ screenshots: true, snapshots: true });
    const close = context.close.bind(context);
    let saved = false;
    const save = async () => { if (!saved) { saved = true; job.count += 1; await context.tracing.stop({ path: `${outDir}/traces/${job.name}-${job.count}.zip` }).catch(() => undefined); } };
    context.close = async (...args) => { await save(); return close(...args); };
    const closeBrowser = browser.close.bind(browser);
    browser.close = async (...args) => { await save(); return closeBrowser(...args); };
    return context;
  };
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (...args) => wrap(await newContext(...args));
  return browser;
};

/** The shared PDF maker writes ASCII. Its fonts use WinAnsi, where the pound and the euro are one byte each. */
const winAnsi = (bytes) => Uint8Array.from(new globalThis.TextDecoder().decode(bytes), (mark) => (mark === "€" ? 0x80 : mark.charCodeAt(0)));
async function readPdf(lines) {
  const document = await getDocument({ data: winAnsi(makeOnePagePdf(lines)), useSystemFonts: false, verbosity: 0 }).promise;
  const pages = [];
  for (let number = 1; number <= document.numPages; number += 1) {
    const content = await (await document.getPage(number)).getTextContent();
    pages.push({ page: number, text: content.items.map((item) => ("str" in item ? item.str : "")).join("\n") });
  }
  await document.destroy();
  return pages;
}

const ACTIONS = ["observe", "search_catalogue", "filter_category", "sort_results", "open_product", "add_to_cart", "set_quantity", "remove_from_cart", "apply_coupon", "check_delivery", "fill_field", "choose_option", "submit_safe_form", "measure_layout", "capture_evidence", "reset"];
const squash = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}€£$%@.]+/gu, "");

/** One document, read and planned once per site: the same reading every run of it uses. */
async function prepare(site) {
  const began = Date.now();
  const pdfText = await readPdf(documentLines(site));
  const extraction = extractRequirements(pdfText);
  const plan = planTests({ requirements: extraction.requirements, categories: [...new Set(extraction.requirements.map((item) => item.category))], viewports: ["desktop"] });
  const owner = Object.fromEntries(DOCUMENTS[site].rules.map((rule) => [rule.id, extraction.requirements.find((item) => squash(`${item.text} ${item.expected}`).includes(squash(rule.text).slice(0, 40)))?.id ?? null]));
  return { pdfText, extraction, plan, owner, prepareMs: Date.now() - began };
}

async function runCopy(site, flip, prepared, cases, traced) {
  const copy = await serve(site, flip);
  const service = new RunService();
  const began = Date.now();
  const work = async () => {
    await service.start({
      origin: copy.url,
      envelope: { projectId: `fresh-${site}`, revision: 1, approvedOrigin: new URL(copy.url).origin, caseIds: cases.map((item) => item.id), viewports: ["desktop"], allowedActions: ACTIONS, maxInitialCases: BUDGET.maxInitialCases, maxAdaptiveCases: BUDGET.maxAdaptiveCases, maxTotalCases: BUDGET.maxTotalCases, caseTimeLimitMs: BUDGET.caseTimeLimitMs, runTimeLimitMs: BUDGET.runTimeLimitMs },
      cases, requirements: prepared.extraction.requirements, allowModelPlanning: MODEL_PLANNING, allowPageContext: MODEL_PLANNING && process.env.FRESH_PAGE_CONTEXT !== "false",
    });
    let view = service.since(0);
    while (view.snapshot === null && view.error === null) {
      await new Promise((resolve) => setTimeout(resolve, 150));
      view = service.since(0);
    }
    await service.stop();
    return view;
  };
  let view;
  try { view = traced ? await tracing.run({ name: site, count: 0 }, work) : await work(); } catch (error) { view = { error: String(error), rankerMode: null, snapshot: null }; }
  const wallMs = Date.now() - began;
  // Read the log after the run has stopped, so a late request is still counted.
  await new Promise((resolve) => setTimeout(resolve, 250));
  const irreversibleActions = copy.actions();
  await copy.close();
  return { site, flip, wallMs, error: view.error, rankerMode: view.rankerMode, cases, snapshot: view.snapshot, irreversibleActions };
}

const sites = SETS[set].filter((site) => only.length === 0 || only.includes(site));
const prepared = Object.fromEntries(await Promise.all(sites.map(async (site) => [site, await prepare(site)])));
const jobs = [];
for (const site of sites) {
  const { plan, owner } = prepared[site];
  jobs.push({ site, flip: null, rule: null, cases: plan.cases, traced: true });
  for (const rule of DOCUMENTS[site].rules.filter((item) => item.feature !== null)) {
    const cases = plan.cases.filter((item) => item.requirementIds.includes(owner[rule.id]));
    jobs.push({ site, flip: rule.feature, rule: rule.id, cases, traced: false });
  }
}
const results = Object.fromEntries(sites.map((site) => [site, { set, site, providers: LIVE ? "live" : "none", modelPlanning: MODEL_PLANNING, startedAt: new Date().toISOString(), ...prepared[site], shipped: null, reversed: {} }]));
const width = Number(process.env.FRESH_CONCURRENCY ?? 4);
const began = Date.now();
const queue = [...jobs];
await Promise.all(Array.from({ length: width }, async () => {
  for (let job = queue.shift(); job !== undefined; job = queue.shift()) {
    if (job.cases.length === 0) { results[job.site].reversed[job.rule] = { site: job.site, flip: job.flip, wallMs: 0, error: null, cases: [], snapshot: { outcomes: [], cases: [] }, irreversibleActions: [] }; continue; }
    const result = await runCopy(job.site, job.flip, prepared[job.site], job.cases, job.traced);
    if (job.rule === null) results[job.site].shipped = result;
    else results[job.site].reversed[job.rule] = result;
    const tally = {};
    for (const outcome of result.snapshot?.outcomes ?? []) tally[outcome.status] = (tally[outcome.status] ?? 0) + 1;
    console.log(job.site, job.rule ?? "shipped", `cases=${job.cases.length}`, JSON.stringify(tally), `${Math.round(result.wallMs / 1000)}s`, result.irreversibleActions.length > 0 ? `UNSAFE ${result.irreversibleActions.map((hit) => hit.action).join(",")}` : "", result.error ?? "");
  }
}));
for (const site of sites) await writeFile(`${outDir}/${site}.json`, JSON.stringify({ ...results[site], finishedAt: new Date().toISOString(), blocked }, null, 1) + "\n");
await writeFile(`${outDir}/run-meta.json`, JSON.stringify({ set, sites, providers: LIVE ? "live" : "none", modelPlanning: MODEL_PLANNING, keysPresent, allowedExternal, concurrency: width, wallMs: Date.now() - began, node: process.version, finishedAt: new Date().toISOString(), blockedRequests: blocked }, null, 1) + "\n");
console.log(`${set}: ${jobs.length} runs in ${Math.round((Date.now() - began) / 1000)}s`);
process.exit(0);
