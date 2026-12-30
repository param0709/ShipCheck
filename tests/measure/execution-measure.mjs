/**
 * Task 7E.2 — runs the execution-recovery scenarios through the engine of the
 * tree it sits in, one at a time, and writes what each ended as: status, how
 * many passes it took, which strategies they used, and how long it took. The
 * same file is run in the 51d84c0 tree and in the 7E.2 tree, so before and
 * after are measured on identical scenarios. Not part of any test suite.
 *
 *   node tests/measure/execution-measure.mjs <out.json>
 */
import { writeFile } from "node:fs/promises";
import { chromium } from "playwright";
import { createRanker } from "@shipcheck/intelligence";
import { Coordinator, createCaseRunner, freshPageRunner } from "@shipcheck/core";
import { PlaywrightAdapter } from "@shipcheck/agent";
import { serve } from "../fixtures/execution-sites.mjs";

const ACTIONS = ["observe", "search_catalogue", "filter_category", "sort_results", "open_product", "add_to_cart", "set_quantity", "remove_from_cart", "apply_coupon", "check_delivery", "fill_field", "choose_option", "submit_safe_form", "measure_layout", "capture_evidence", "reset"];
const EACH = "Every member's profile shows their licence number.";
const TWICE = "Adding the same loaf twice increases its quantity instead of creating a second line in the basket.";
const CAP = "The code CRUMB10 takes 10 percent off the basket, capped at £5.";
const FEE = "The Fees page states a parking permit fee of £60 a year.";
const PRESS = "Pressing the Show timetable button shows the bus times.";
const LOOP = "The Accessibility guide lists the step-free entrances.";

// [group, name, site, variant, requirement, path, the right answer]
export const SCENARIOS = [
  ["pagination", "paged list, healthy", "guild", "paged", EACH, "", "passed"],
  ["pagination", "paged list, defect in last entry of last page", "guild", "paged:last", EACH, "", "failed"],
  ["pagination", "Next that loops back to page 1", "guild", "endless", EACH, "", "unchecked"],
  ["load more", "load more, healthy", "guild", "more", EACH, "", "passed"],
  ["load more", "load more, defect only behind load more", "guild", "more:fifth", EACH, "", "failed"],
  ["duplicate titles", "two members share a name, healthy", "guild", "flat", EACH, "", "passed"],
  ["duplicate titles", "only the second of the two is wrong", "guild", "flat:second-twin", EACH, "", "failed"],
  ["duplicate titles", "both open the same profile", "guild", "flat:twins-same", EACH, "", "unchecked"],
  ["inaccessible entries", "one profile cannot be opened", "guild", "flat:locked", EACH, "", "unchecked"],
  ["inaccessible entries", "one cannot be opened, another is wrong", "guild", "flat:locked-and-last", EACH, "", "failed"],
  ["changing DOM", "an entry vanishes mid-check", "guild", "flat:vanish", EACH, "", "unchecked"],
  ["changing DOM", "order changes on every visit", "guild", "shuffle", EACH, "", "passed"],
  ["delayed content", "list drawn 3.5 s late, no sign", "guild", "late", EACH, "", "passed"],
  ["delayed content", "fee drawn 4.5 s late", "council", "late-fee", FEE, "", "passed|unchecked"],
  ["ambiguous controls", "per-item Add buttons, add twice, healthy", "bakery", null, TWICE, "", "passed"],
  ["ambiguous controls", "per-item Add buttons, add twice, defect", "bakery", "twice-broken", TWICE, "", "failed"],
  ["ambiguous controls", "capped code, healthy", "bakery", null, CAP, "", "passed"],
  ["ambiguous controls", "capped code, cap never applied", "bakery", "cap-broken", CAP, "", "failed"],
  ["recovery", "broken menu link, real page elsewhere", "council", "broken-link", FEE, "", "passed"],
  ["recovery", "working link, healthy", "council", null, FEE, "", "passed"],
  ["recovery", "working link, wrong fee", "council", "wrong-fee", FEE, "", "failed"],
  ["safe termination", "every way there is broken", "council", "all-broken", FEE, "", "unchecked"],
  ["safe termination", "pages that only point at each other", "council", null, LOOP, "", "unchecked"],
  ["safe termination", "disabled control", "council", "disabled", PRESS, "buses", "unchecked"],
  ["safe termination", "covered control", "council", "covered", PRESS, "buses", "unchecked"],
  ["safe termination", "control that works", "council", null, PRESS, "buses", "passed"],
];

const CASE = { id: "TC-1", requirementIds: ["R1"], title: "the requirement holds", type: "positive", category: "business_rules", viewport: "desktop", preconditions: [], allowedSteps: [], expectedOutcome: "the requirement holds", selected: true, source: "approved" };

const [out, only] = process.argv.slice(2);
const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", args: ["--no-sandbox"] });
const ranker = await createRanker({ modelPath: "models" });
const rows = [];
for (const [group, name, site, variant, text, path, right] of SCENARIOS) {
  if (only !== undefined && !name.includes(only)) continue;
  const copy = await serve(site, variant);
  const page = await browser.newPage();
  const origin = `${copy.url}${path}`;
  const requirement = { id: "R1", text, expected: text, sourceSpans: [{ page: 1, sourceId: "s", text }], feature: "Site", category: "business_rules", precondition: "", constraints: [], assumptions: [], support: "supported", supportReason: "", mandatory: false, selected: true };
  const adapter = new PlaywrightAdapter({ approvedOrigin: copy.url, allowedActions: ACTIONS });
  adapter.attach(page);
  const runner = freshPageRunner({ inner: createCaseRunner({ adapter, rank: ranker.rank.bind(ranker), policy: { approvedOrigin: copy.url, allowedActions: ACTIONS }, requirements: [requirement], origin, evidenceTrust: "trusted" }), adapter, origin });
  const began = Date.now();
  const snapshot = await new Coordinator({ runId: "measure", envelope: { projectId: "measure", revision: 1, approvedOrigin: copy.url, caseIds: [CASE.id], viewports: ["desktop"], allowedActions: ACTIONS, maxInitialCases: 20, maxAdaptiveCases: 5, maxTotalCases: 25, caseTimeLimitMs: 60_000, runTimeLimitMs: 900_000 }, cases: [CASE], runner }).run();
  const ms = Date.now() - began;
  const o = snapshot.outcomes[0];
  const row = { group, name, site, variant, right, status: o?.status ?? "none", correct: right.split("|").includes(o?.status ?? "none"), passes: o?.attempts?.length ?? 0, strategies: (o?.attempts ?? []).map((a) => a.strategy ?? ""), ms, observed: (o?.observed ?? "").slice(0, 300), explanation: (o?.explanation ?? "").slice(0, 400), actions: o?.actions ?? [] };
  rows.push(row);
  console.log(`${row.correct ? "RIGHT" : "WRONG"} ${row.status.padEnd(9)} ${String(row.passes)}p ${String(ms).padStart(6)}ms  ${group} — ${name}`);
  await page.close();
  await copy.close();
}
await ranker.dispose();
await browser.close();
await writeFile(out, JSON.stringify(rows, null, 1) + "\n");
process.exit(0);
