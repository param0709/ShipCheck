/**
 * One feature at a time, through the shipped engine: PDF text, extraction,
 * planning and the real RunService with its own browser. Each document is run
 * on the unchanged site, then on one copy per feature with only that feature
 * changed. No provider is ever called: no key is set, and any request that is
 * not to this machine is refused.
 *
 *   node --experimental-strip-types tests/pairs/run.mjs <outDir> [site...]
 */
import { mkdir, writeFile } from "node:fs/promises";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { BUDGET, extractRequirements, planTests } from "@shipcheck/core";
import { RunService } from "@shipcheck/agent";
import { makeOnePagePdf } from "../fixtures/make-pdf.ts";
const SET = process.env.PAIRS_SET ?? "";
const { DOCUMENTS } = await import(`./${SET}spec.mjs`);
const { serve } = await import(`./${SET}sites.mjs`);

const [outDir, ...only] = process.argv.slice(2);
await mkdir(outDir, { recursive: true });
Object.assign(process.env, { SHIPCHECK_HEADLESS: "true", SHIPCHECK_ALLOW_UNSANDBOXED: "true", SHIPCHECK_BROWSER_ARGS: "--no-sandbox", SHIPCHECK_MODEL_PATH: "models", GEMINI_API_KEY: "", GROQ_API_KEY: "" });
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = String(input?.url ?? input);
  const host = /^https?:/u.test(url) ? new URL(url).hostname : "127.0.0.1";
  if (host !== "127.0.0.1" && host !== "localhost") throw new Error("external request refused");
  return realFetch(input, init);
};
const ACTIONS = ["observe", "search_catalogue", "filter_category", "sort_results", "open_product", "add_to_cart", "set_quantity", "remove_from_cart", "apply_coupon", "check_delivery", "fill_field", "choose_option", "submit_safe_form", "measure_layout", "capture_evidence", "reset"];

/** The document as a person would upload it, with its lines wrapped by a page's width. */
function lines(site) {
  const { rules, unclear } = DOCUMENTS[site];
  const wrap = (text) => text.split(" ").reduce((rows, word) => { const last = rows.at(-1); if (`${last} ${word}`.length > 88) rows.push(`   ${word}`); else rows[rows.length - 1] = `${last} ${word}`; return rows; }, [""]).map((row) => row.replace(/^ (?=\S)/u, ""));
  return ["Website requirements", "", ...[...rules.map(([, text]) => text), ...unclear].flatMap((text, index) => wrap(`${index + 1}. ${text}`))];
}

/** The shared PDF maker writes ASCII. The fonts it names use WinAnsi, where the pound and the euro are one byte each. */
const winAnsi = (bytes) => Uint8Array.from(new globalThis.TextDecoder().decode(bytes), (mark) => (mark === "€" ? 0x80 : mark.charCodeAt(0)));

async function readPdf(rows) {
  const document = await getDocument({ data: winAnsi(makeOnePagePdf(rows)), useSystemFonts: false, verbosity: 0 }).promise;
  const pages = [];
  for (let number = 1; number <= document.numPages; number += 1) {
    const content = await (await document.getPage(number)).getTextContent();
    pages.push({ page: number, text: content.items.map((item) => ("str" in item ? item.str : "")).join("\n") });
  }
  await document.destroy();
  return pages;
}

const squash = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}€£$%@.]+/gu, "");

async function runCopy(site, changed) {
  const copy = await serve(site, changed);
  const { requirements } = extractRequirements(await readPdf(lines(site)));
  const plan = planTests({ requirements, categories: [...new Set(requirements.map((item) => item.category))], viewports: ["desktop"] });
  const service = new RunService();
  await service.start({
    origin: copy.url,
    envelope: { projectId: "pairs", revision: 1, approvedOrigin: new URL(copy.url).origin, caseIds: plan.cases.map((item) => item.id), viewports: ["desktop"], allowedActions: ACTIONS, maxInitialCases: BUDGET.maxInitialCases, maxAdaptiveCases: BUDGET.maxAdaptiveCases, maxTotalCases: BUDGET.maxTotalCases, caseTimeLimitMs: BUDGET.caseTimeLimitMs, runTimeLimitMs: BUDGET.runTimeLimitMs },
    cases: plan.cases, requirements, allowModelPlanning: false,
  });
  let view = service.since(0);
  while (view.snapshot === null && view.error === null) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    view = service.since(0);
  }
  await service.stop();
  if (view.snapshot === null) throw new Error(`${site}/${changed}: ${view.error}`);
  const { snapshot } = view;
  await copy.close();
  const { rules, unclear } = DOCUMENTS[site];
  return [...rules.map(([id, text]) => [id, text]), ...unclear.map((text, index) => [`unclear-${index + 1}`, text])].map(([id, text]) => {
    const requirement = requirements.find((item) => squash(`${item.text} ${item.expected}`).includes(squash(text).slice(0, 40)));
    const outcomes = snapshot.outcomes.filter((one) => plan.cases.concat(snapshot.cases).some((item) => item.id === one.caseId && item.requirementIds.includes(requirement?.id)));
    const verdict = outcomes.some((one) => one.status === "failed") ? "failed" : outcomes.length > 0 && outcomes.every((one) => one.status === "passed") ? "passed" : "unchecked";
    return { id, text, support: requirement?.support ?? "not read", verdict, outcomes: outcomes.map(({ caseId, status, expected, observed, explanation, attempts, actions }) => ({ caseId, status, expected, observed, explanation, attempts: attempts?.length ?? 0, actions })) };
  });
}

const sites = only.length > 0 ? only : Object.keys(DOCUMENTS);
await Promise.all(sites.map(async (site) => {
  const copies = {};
  const waiting = [null, ...DOCUMENTS[site].rules.map(([id]) => id)];
  await Promise.all([0, 1, 2].map(async () => {
    for (let changed = waiting.shift(); changed !== undefined; changed = waiting.shift()) copies[changed ?? "unchanged"] = await runCopy(site, changed);
  }));
  await writeFile(`${outDir}/${site}.json`, JSON.stringify(copies, null, 1));
  console.log(site, "done");
}));
process.exit(0);
