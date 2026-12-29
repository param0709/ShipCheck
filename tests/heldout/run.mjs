/**
 * Runs the held-out sites through the shipped engine: the built packages, the
 * PDF text path, the planner and the real RunService with its own Chrome and
 * local MiniLM. Nothing is scored here; everything the engine said is saved.
 *
 *   node tests/heldout/run.mjs <outDir> <mode> [site...]
 *
 * mode: local      no provider keys, no consent: normal local operation
 *       available  SIMULATED provider that answers with the frozen script
 *       failing    SIMULATED outage: Gemini answers 503, Groq is unreachable
 *       budget     the simulated provider, with one external call allowed
 *       traced     local again, recording a Playwright trace of every page
 *       regression the known salary cases, kept out of the held-out figures
 *       smoke      an older fixture, to prove this harness before the freeze
 */
import { mkdir, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { chromium } from "playwright";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { BUDGET, extractRequirements, planTests } from "@shipcheck/core";
import { RunService } from "@shipcheck/agent";
import { makeOnePagePdf } from "../fixtures/make-pdf.ts";
import { serveSites } from "./server.mjs";
import { SITES, documentLines } from "./spec.mjs";

const [outDir, mode, ...only] = process.argv.slice(2);
await mkdir(outDir, { recursive: true });
const { Response } = globalThis;
const simulated = ["available", "failing", "budget", "smoke-provider"].includes(mode);
process.env.SHIPCHECK_HEADLESS = "true";
process.env.SHIPCHECK_ALLOW_UNSANDBOXED = "true";
process.env.SHIPCHECK_BROWSER_ARGS = "--no-sandbox";
process.env.SHIPCHECK_MODEL_PATH = "models";
process.env.GEMINI_API_KEY = simulated ? "simulated-not-a-key" : "";
process.env.GROQ_API_KEY = simulated ? "simulated-not-a-key" : "";
delete process.env.SHIPCHECK_MODEL_MAX_CALLS;
if (mode === "budget") process.env.SHIPCHECK_MODEL_MAX_CALLS = "1";

// Every outgoing request from this process goes through here. Provider hosts
// are answered locally; anything else that is not loopback is refused.
let providerLog = [];
let answers = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = String(input?.url ?? input);
  const host = /^https?:/u.test(url) ? new URL(url).hostname : "file";
  const provider = host.includes("generativelanguage") ? "gemini" : host.includes("groq") ? "groq" : null;
  if (provider === null) {
    if (host === "file" || host === "127.0.0.1" || host === "localhost") return realFetch(input, init);
    providerLog.push({ provider: "BLOCKED", host });
    throw new Error("external request refused by the benchmark");
  }
  const body = String(init?.body ?? "");
  const asked = answers.find((item) => body.includes(JSON.stringify(item.text).slice(1, -1)));
  const entry = { provider, requirement: asked?.id ?? null, reply: "" };
  providerLog.push(entry);
  if (mode === "failing") {
    entry.reply = provider === "gemini" ? "503" : "unreachable";
    if (provider === "groq") throw new TypeError("fetch failed");
    return new Response("busy", { status: 503 });
  }
  const text = JSON.stringify(asked?.ai ?? { intent: "locate_content", controls: [] });
  entry.reply = text;
  return Response.json(provider === "gemini"
    ? { candidates: [{ content: { parts: [{ text }] } }], usageMetadata: { promptTokenCount: Math.ceil(body.length / 4), candidatesTokenCount: Math.ceil(text.length / 4) } }
    : { choices: [{ message: { content: text } }], usage: { prompt_tokens: Math.ceil(body.length / 4), completion_tokens: Math.ceil(text.length / 4) } });
};

// Tracing wraps the browser library, not the product.
let tracePath = "";
let traceCount = 0;
if (["traced", "smoke"].includes(mode)) {
  const launch = chromium.launch.bind(chromium);
  chromium.launch = async (options) => {
    const browser = await launch(options);
    const wrap = async (context) => {
      await context.tracing.start({ screenshots: true, snapshots: true });
      const close = context.close.bind(context);
      let saved = false;
      const save = async () => { if (!saved) { saved = true; traceCount += 1; await context.tracing.stop({ path: `${tracePath}-${traceCount}.zip` }).catch((e) => console.log("trace", String(e))); } };
      context.close = async (...args) => { await save(); return close(...args); };
      const closeBrowser = browser.close.bind(browser);
      browser.close = async (...args) => { await save(); return closeBrowser(...args); };
      return context;
    };
    const newContext = browser.newContext.bind(browser);
    browser.newContext = async (...args) => wrap(await newContext(...args));
    const newPage = browser.newPage.bind(browser);
    browser.newPage = async (...args) => { const page = await newPage(...args); await wrap(page.context()); return page; };
    return browser;
  };
}

async function readPdf(lines) {
  const document = await getDocument({ data: makeOnePagePdf(lines), useSystemFonts: false, verbosity: 0 }).promise;
  const pages = [];
  for (let number = 1; number <= document.numPages; number += 1) {
    const content = await (await document.getPage(number)).getTextContent();
    pages.push({ page: number, text: content.items.map((item) => ("str" in item ? item.str : "")).join("\n") });
  }
  await document.destroy();
  return pages;
}

const ACTIONS = ["observe", "search_catalogue", "filter_category", "sort_results", "open_product", "add_to_cart", "set_quantity", "remove_from_cart", "apply_coupon", "check_delivery", "fill_field", "choose_option", "submit_safe_form", "measure_layout", "capture_evidence", "reset"];

async function runOne({ id, url, lines, requirements = [] }) {
  providerLog = [];
  answers = requirements;
  tracePath = `${outDir}/trace-${id}`;
  traceCount = 0;
  const extraction = extractRequirements(await readPdf(lines));
  const plan = planTests({
    requirements: extraction.requirements,
    categories: [...new Set(extraction.requirements.map((item) => item.category))],
    viewports: ["desktop", "mobile"],
  });
  const service = new RunService();
  const startedAt = new Date().toISOString();
  const begin = Date.now();
  await service.start({
    origin: url,
    envelope: {
      projectId: `bench-${id}`, revision: 1, approvedOrigin: new URL(url).origin,
      caseIds: plan.cases.map((item) => item.id), viewports: [...new Set(plan.cases.map((item) => item.viewport))],
      allowedActions: ACTIONS, maxInitialCases: BUDGET.maxInitialCases, maxAdaptiveCases: BUDGET.maxAdaptiveCases,
      maxTotalCases: BUDGET.maxTotalCases, caseTimeLimitMs: BUDGET.caseTimeLimitMs, runTimeLimitMs: BUDGET.runTimeLimitMs,
    },
    cases: plan.cases, requirements: extraction.requirements, allowModelPlanning: simulated,
  });
  let view = service.since(0);
  while (view.snapshot === null && view.error === null) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    view = service.since(0);
  }
  const wallMs = Date.now() - begin;
  await service.stop();
  const result = { benchmark: "7D held-out", site: id, mode, simulatedProvider: simulated, startedAt, wallMs,
    rankerMode: view.rankerMode, error: view.error, extraction, gaps: plan.gaps, snapshot: view.snapshot, providerLog };
  await writeFile(`${outDir}/${id}.json`, JSON.stringify(result, null, 1) + "\n");
  const tally = {};
  for (const outcome of view.snapshot?.outcomes ?? []) tally[outcome.status] = (tally[outcome.status] ?? 0) + 1;
  console.log(mode, id, `read=${extraction.requirements.length}`, `cases=${plan.cases.length}`, JSON.stringify(tally), `${Math.round(wallMs / 1000)}s`, view.rankerMode, `provider=${providerLog.length}`, view.error ?? "");
}

const older = ["regression", "smoke", "smoke-provider"].includes(mode);
const child = older ? spawn("node", ["tests/fixtures/serve-sites.mjs"], { stdio: "ignore" }) : null;
const stop = older ? () => child.kill() : await serveSites();
if (older) await new Promise((resolve) => setTimeout(resolve, 800));
const base = "http://127.0.0.1:4326";
const salary = ["Role pages - product requirements", "", "1. Opening a role shows its salary."];
const jobs = mode === "smoke-provider"
  ? [{ id: "smoke-provider", url: `${base}/careers`, lines: ["Smoke - product requirements", "", "1. Visitors must be able to find their footing quickly."],
      requirements: [{ id: "s", text: "Visitors must be able to find their footing quickly.", ai: { intent: "locate_content", subject: "roles", controls: [] } }] }]
  : mode === "smoke"
  ? [{ id: "smoke", url: `${base}/careers`, lines: ["Smoke - product requirements", "", "1. Choosing a city shows only the roles in that city.", "2. The page must not scroll sideways on a narrow screen."] }]
  : mode === "regression"
    ? [
        ...["full", "missing", "empty", "wrong"].map((kind) => ({ id: `salary-${kind}`, url: `${base}/vr-jobs-${kind}`, lines: salary })),
        { id: "navigation-only", url: `${base}/vr-nav-home`, lines: ["Positions - product requirements", "", "1. Open the positions page."] },
      ]
    : SITES.filter((site) => only.length === 0 || only.includes(site.id)).map((site) => ({
        id: site.id, url: `http://127.0.0.1:${site.port}/`, lines: documentLines(site), requirements: site.requirements }));
for (const job of jobs) await runOne(job);
stop();
process.exit(0);
