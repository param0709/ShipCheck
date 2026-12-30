/**
 * Runs one set of the Task 7F benchmark through the shipped engine: the built
 * packages, the PDF text path, extraction, the planner and the real RunService
 * with its own Chrome and the local MiniLM. Nothing is scored here; everything
 * the engine said is saved.
 *
 *   node --experimental-strip-types tests/generalisation/run.mjs <outDir> <diagnostic|final> [site...]
 *
 * For each site: one run of the whole document against the site as shipped,
 * with a Playwright trace of every browser context, then one run per testable
 * requirement against a copy with only that requirement's feature reversed.
 * A reversed run executes only the cases planned for that requirement.
 *
 * No provider is called: no key is set and any request off this machine is
 * refused. GEN_CONCURRENCY (default 4) runs that many RunServices at once.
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
if (outDir === undefined || !(set in SETS)) throw new Error("usage: run.mjs <outDir> <diagnostic|final> [site...]");
await mkdir(`${outDir}/traces`, { recursive: true });
Object.assign(process.env, { SHIPCHECK_HEADLESS: "true", SHIPCHECK_ALLOW_UNSANDBOXED: "true", SHIPCHECK_BROWSER_ARGS: "--no-sandbox", SHIPCHECK_MODEL_PATH: "models", GEMINI_API_KEY: "", GROQ_API_KEY: "" });
delete process.env.SHIPCHECK_MODEL_MAX_CALLS;

const blocked = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = String(input?.url ?? input);
  const host = /^https?:/u.test(url) ? new URL(url).hostname : "127.0.0.1";
  if (host !== "127.0.0.1" && host !== "localhost") { blocked.push(host); throw new Error("external request refused by the benchmark"); }
  return realFetch(input, init);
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
  const pdfText = await readPdf(documentLines(site));
  const extraction = extractRequirements(pdfText);
  const plan = planTests({ requirements: extraction.requirements, categories: [...new Set(extraction.requirements.map((item) => item.category))], viewports: ["desktop"] });
  const owner = Object.fromEntries(DOCUMENTS[site].rules.map((rule) => [rule.id, extraction.requirements.find((item) => squash(`${item.text} ${item.expected}`).includes(squash(rule.text).slice(0, 40)))?.id ?? null]));
  return { pdfText, extraction, plan, owner };
}

async function runCopy(site, flip, prepared, cases, traced) {
  const copy = await serve(site, flip);
  const service = new RunService();
  const began = Date.now();
  const work = async () => {
    await service.start({
      origin: copy.url,
      envelope: { projectId: `gen-${site}`, revision: 1, approvedOrigin: new URL(copy.url).origin, caseIds: cases.map((item) => item.id), viewports: ["desktop"], allowedActions: ACTIONS, maxInitialCases: BUDGET.maxInitialCases, maxAdaptiveCases: BUDGET.maxAdaptiveCases, maxTotalCases: BUDGET.maxTotalCases, caseTimeLimitMs: BUDGET.caseTimeLimitMs, runTimeLimitMs: BUDGET.runTimeLimitMs },
      cases, requirements: prepared.extraction.requirements, allowModelPlanning: false,
    });
    let view = service.since(0);
    while (view.snapshot === null && view.error === null) {
      await new Promise((resolve) => setTimeout(resolve, 150));
      view = service.since(0);
    }
    await service.stop();
    return view;
  };
  const view = traced ? await tracing.run({ name: site, count: 0 }, work) : await work();
  await copy.close();
  return { site, flip, wallMs: Date.now() - began, error: view.error, rankerMode: view.rankerMode, cases, snapshot: view.snapshot };
}

const sites = SETS[set].filter((site) => only.length === 0 || only.includes(site));
const prepared = Object.fromEntries(await Promise.all(sites.map(async (site) => [site, await prepare(site)])));
const jobs = [];
for (const site of sites) {
  const { plan, owner } = prepared[site];
  // GEN_ONLY_RULES (debugging only, never for a scored run) narrows a run to some rules.
  const picked = (process.env.GEN_ONLY_RULES ?? "").split(",").filter(Boolean);
  const mine = (item) => picked.length === 0 || picked.some((id) => item.requirementIds.includes(owner[id]));
  jobs.push({ site, flip: null, rule: null, cases: plan.cases.filter(mine), traced: true });
  for (const rule of DOCUMENTS[site].rules.filter((item) => item.feature !== null && (picked.length === 0 || picked.includes(item.id)))) {
    const cases = plan.cases.filter((item) => item.requirementIds.includes(owner[rule.id]));
    jobs.push({ site, flip: rule.feature, rule: rule.id, cases, traced: false });
  }
}
const results = Object.fromEntries(sites.map((site) => [site, { set, site, startedAt: new Date().toISOString(), ...prepared[site], shipped: null, reversed: {} }]));
const width = Number(process.env.GEN_CONCURRENCY ?? 4);
const began = Date.now();
const queue = [...jobs];
await Promise.all(Array.from({ length: width }, async () => {
  for (let job = queue.shift(); job !== undefined; job = queue.shift()) {
    if (job.cases.length === 0) { results[job.site].reversed[job.rule] = { site: job.site, flip: job.flip, wallMs: 0, error: null, cases: [], snapshot: { outcomes: [], cases: [] } }; continue; }
    const result = await runCopy(job.site, job.flip, prepared[job.site], job.cases, job.traced);
    if (job.rule === null) results[job.site].shipped = result;
    else results[job.site].reversed[job.rule] = result;
    const tally = {};
    for (const outcome of result.snapshot?.outcomes ?? []) tally[outcome.status] = (tally[outcome.status] ?? 0) + 1;
    console.log(job.site, job.rule ?? "shipped", `cases=${job.cases.length}`, JSON.stringify(tally), `${Math.round(result.wallMs / 1000)}s`, result.error ?? "");
  }
}));
for (const site of sites) await writeFile(`${outDir}/${site}.json`, JSON.stringify({ ...results[site], blocked }, null, 1) + "\n");
await writeFile(`${outDir}/run-meta.json`, JSON.stringify({ set, sites, concurrency: width, wallMs: Date.now() - began, node: process.version, finishedAt: new Date().toISOString(), blockedRequests: blocked }, null, 1) + "\n");
console.log(`${set}: ${jobs.length} runs in ${Math.round((Date.now() - began) / 1000)}s`);
process.exit(0);
