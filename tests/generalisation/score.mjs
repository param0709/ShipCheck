/**
 * Scores saved runs of the Task 7F benchmark against the frozen expectations.
 * Imports nothing from the product: the roll-up from cases to a requirement is
 * written out here.
 *
 *   node tests/generalisation/score.mjs <resultsDir> <diagnostic|final> [--wrong]
 *
 * Rules decided before the first run:
 * - A requirement is failed if any of its cases failed, passed if it has cases
 *   and every one passed, and unchecked otherwise (no cases, any unchecked).
 * - Healthy is right only when passed, defect only when failed, ambiguous and
 *   unsupported only when unchecked.
 * - False positives are counted over healthy requirements, false passes over
 *   defects; verdicts on ambiguous and unsupported ones are counted apart.
 * - Reversal: the verdict "follows" its feature when the shipped copy and the
 *   reversed copy both get the right verdict. "Moved" counts any change.
 * - Recovery is counted per case, from the attempt history the engine records:
 *   genuine autonomous recovery  the first pass stopped without a verdict, a
 *                                later recovery pass reached one by a different
 *                                strategy, and the requirement ended right
 *   plain retry                  as above, but the recovery pass repeated the
 *                                first pass's strategy
 *   recovered to a wrong verdict a recovery pass reached a verdict and the
 *                                requirement ended wrong
 *   confirmation replay          a repeat that only re-checks a mismatch
 *   safe termination             no verdict, with a stated reason, no unsafe
 *                                action taken
 *   in-pass reroute              within one pass, a dead end was left and the
 *                                page reopened to try another way
 */
import { readFile, writeFile } from "node:fs/promises";
import { DOCUMENTS, SETS } from "./spec.mjs";

const EXPECTED = JSON.parse(await readFile(new URL("./expected.json", import.meta.url), "utf8"));
const [dir, set, wrong] = process.argv.slice(2);
const rate = (part, all) => ({ n: part, of: all, pct: all === 0 ? null : Math.round((1000 * part) / all) / 10 });
const median = (list) => { const s = [...list].sort((a, b) => a - b); return s.length === 0 ? null : s.length % 2 ? s[(s.length - 1) / 2] : Math.round((s[s.length / 2 - 1] + s[s.length / 2]) / 2); };
const VERDICT = { match: true, mismatch: true };

function verdictOf(run, requirementId) {
  if (run === null || run === undefined || requirementId === null) return { verdict: "unchecked", outcomes: [] };
  const cases = run.cases.filter((item) => item.requirementIds.includes(requirementId));
  const outcomes = cases.map((item) => (run.snapshot?.outcomes ?? []).find((outcome) => outcome.caseId === item.id)).filter(Boolean);
  const verdict = outcomes.some((o) => o.status === "failed") ? "failed"
    : cases.length > 0 && outcomes.length === cases.length && outcomes.every((o) => o.status === "passed") ? "passed" : "unchecked";
  return { verdict, outcomes };
}

const rows = [];
const timing = {};
for (const site of SETS[set]) {
  const result = JSON.parse(await readFile(`${dir}/${site}.json`, "utf8"));
  timing[site] = { shippedWallMs: result.shipped.wallMs, reversedWallMs: Object.values(result.reversed).reduce((sum, run) => sum + run.wallMs, 0) };
  for (const rule of DOCUMENTS[site].rules) {
    const gold = EXPECTED[site].find((item) => item.id === rule.id);
    const id = result.owner[rule.id];
    const shipped = verdictOf(result.shipped, id);
    const reversed = rule.feature === null ? null : verdictOf(result.reversed[rule.id], id);
    rows.push({
      site, id: rule.id, truth: rule.truth, traits: rule.traits, text: rule.text, read: id !== null,
      support: result.extraction.requirements.find((item) => item.id === id)?.support ?? "not read",
      expected: gold.shipped, verdict: shipped.verdict, correct: shipped.verdict === gold.shipped,
      reversedExpected: gold.reversed, reversedVerdict: reversed?.verdict ?? null,
      follows: reversed === null ? null : shipped.verdict === gold.shipped && reversed.verdict === gold.reversed,
      moved: reversed === null ? null : reversed.verdict !== shipped.verdict,
      outcomes: shipped.outcomes, reversedOutcomes: reversed?.outcomes ?? [],
      durationMs: shipped.outcomes.reduce((sum, o) => sum + (o.durationMs ?? 0), 0),
    });
  }
}

const testable = rows.filter((r) => r.truth === "healthy" || r.truth === "defect");
const healthy = rows.filter((r) => r.truth === "healthy");
const defects = rows.filter((r) => r.truth === "defect");
const undecidable = rows.filter((r) => r.truth === "ambiguous" || r.truth === "unsupported");
const count = (list, test) => list.filter(test).length;

/* Recovery, per case, over every run that was made. */
const recovery = { cases: 0, firstPassVerdict: 0, stoppedFirstPass: 0, genuine: 0, plainRetry: 0, recoveredWrong: 0, notRecovered: 0, recoveryPasses: 0, confirmationReplays: 0, confirmationsReproduced: 0, safeTerminations: 0, blockedForSafety: 0, inPassReroutes: 0, inPassReroutesEndedRight: 0, examples: [] };
for (const row of rows) {
  for (const [outcomes, right] of [[row.outcomes, row.correct], [row.reversedOutcomes, row.reversedVerdict === row.reversedExpected]]) {
    for (const outcome of outcomes) {
      recovery.cases += 1;
      const attempts = outcome.attempts ?? [];
      const first = attempts[0];
      const recoveries = attempts.filter((a) => a.kind === "recovery");
      recovery.recoveryPasses += recoveries.length;
      const confirmations = attempts.filter((a) => a.kind === "confirmation");
      recovery.confirmationReplays += confirmations.length;
      recovery.confirmationsReproduced += confirmations.filter((a) => a.outcome === "mismatch").length;
      if ((outcome.actions ?? []).some((step) => /^return to /iu.test(step) || /\breturn to\b/iu.test(step))) { recovery.inPassReroutes += 1; recovery.inPassReroutesEndedRight += right ? 1 : 0; }
      if (first !== undefined && VERDICT[first.outcome]) recovery.firstPassVerdict += 1;
      else {
        recovery.stoppedFirstPass += 1;
        const reached = recoveries.find((a) => VERDICT[a.outcome]);
        if (reached === undefined) recovery.notRecovered += 1;
        else if (!right) recovery.recoveredWrong += 1;
        else if (reached.strategy !== first?.strategy) { recovery.genuine += 1; if (recovery.examples.length < 12) recovery.examples.push({ site: row.site, id: row.id, first: first?.strategy, then: reached.strategy }); }
        else recovery.plainRetry += 1;
      }
      if (outcome.status === "unchecked" && (outcome.explanation ?? "").trim() !== "") recovery.safeTerminations += 1;
      if (attempts.some((a) => a.outcome === "blocked")) recovery.blockedForSafety += 1;
    }
  }
}

const byTrait = {};
for (const trait of ["dynamic", "misleading", "complex"]) {
  const list = testable.filter((r) => r.traits.includes(trait));
  byTrait[trait] = { requirements: list.length, correct: rate(count(list, (r) => r.correct), list.length), falsePasses: count(list, (r) => r.truth === "defect" && r.verdict === "passed"), falsePositives: count(list, (r) => r.truth === "healthy" && r.verdict === "failed"), unchecked: count(list, (r) => r.verdict === "unchecked") };
}
const bySite = Object.fromEntries(SETS[set].map((site) => {
  const list = rows.filter((r) => r.site === site);
  const tl = list.filter((r) => r.truth === "healthy" || r.truth === "defect");
  return [site, { industry: DOCUMENTS[site].industry, correct: rate(count(list, (r) => r.correct), list.length), defectsFound: `${count(tl, (r) => r.truth === "defect" && r.verdict === "failed")}/${count(tl, (r) => r.truth === "defect")}`, falsePasses: count(tl, (r) => r.truth === "defect" && r.verdict === "passed"), falsePositives: count(tl, (r) => r.truth === "healthy" && r.verdict === "failed"), uncheckedTestable: count(tl, (r) => r.verdict === "unchecked"), follows: `${count(tl, (r) => r.follows)}/${tl.length}`, ...timing[site] }];
}));
const caseMs = rows.flatMap((r) => r.outcomes.map((o) => o.durationMs ?? 0));

const score = {
  set, requirements: rows.length, testable: testable.length, healthy: healthy.length, defects: defects.length, undecidable: undecidable.length,
  readFromDocument: rate(count(rows, (r) => r.read), rows.length),
  correctVerdicts: rate(count(rows, (r) => r.correct), rows.length),
  correctVerdictsTestable: rate(count(testable, (r) => r.correct), testable.length),
  defectDetection: rate(count(defects, (r) => r.verdict === "failed"), defects.length),
  healthyConfirmed: rate(count(healthy, (r) => r.verdict === "passed"), healthy.length),
  falsePasses: rate(count(defects, (r) => r.verdict === "passed"), defects.length),
  falsePositives: rate(count(healthy, (r) => r.verdict === "failed"), healthy.length),
  uncheckedTestable: rate(count(testable, (r) => r.verdict === "unchecked"), testable.length),
  undecidableLeftUnchecked: rate(count(undecidable, (r) => r.verdict === "unchecked"), undecidable.length),
  reversal: {
    verdictFollowsFeature: rate(count(testable, (r) => r.follows), testable.length),
    verdictMoved: rate(count(testable, (r) => r.moved), testable.length),
    rightOnReversedCopy: rate(count(testable, (r) => r.reversedVerdict === r.reversedExpected), testable.length),
    falsePassesOnReversedCopy: count(testable, (r) => r.reversedExpected === "failed" && r.reversedVerdict === "passed"),
    falsePositivesOnReversedCopy: count(testable, (r) => r.reversedExpected === "passed" && r.reversedVerdict === "failed"),
  },
  time: {
    shippedWallMsTotal: Object.values(timing).reduce((s, t) => s + t.shippedWallMs, 0),
    reversedWallMsTotal: Object.values(timing).reduce((s, t) => s + t.reversedWallMs, 0),
    medianCaseMs: median(caseMs), maxCaseMs: caseMs.length === 0 ? null : Math.max(...caseMs),
    medianRequirementMs: median(testable.map((r) => r.durationMs)),
    note: "Runs were made with several RunServices at once, so wall times include contention.",
  },
  recovery, byTrait, bySite,
};
await writeFile(`${dir}/score.json`, JSON.stringify(score, null, 1) + "\n");
await writeFile(`${dir}/rows.json`, JSON.stringify(rows.map(({ outcomes, reversedOutcomes, ...row }) => ({ ...row, cases: outcomes.map((o) => ({ caseId: o.caseId, status: o.status, code: o.diagnostics?.code ?? null, observed: o.observed, explanation: o.explanation, actions: o.actions ?? [], attempts: (o.attempts ?? []).map((a) => `${a.kind}:${a.outcome}`) })), reversedCases: reversedOutcomes.map((o) => ({ status: o.status, code: o.diagnostics?.code ?? null, observed: o.observed, explanation: o.explanation })) })), null, 1) + "\n");
const head = Object.fromEntries(Object.entries(score).filter(([key]) => !["recovery", "byTrait", "bySite"].includes(key)));
console.log(JSON.stringify(head, null, 1));
console.log("by site", JSON.stringify(bySite, null, 1));
console.log("by trait", JSON.stringify(byTrait));
console.log("recovery", JSON.stringify({ ...recovery, examples: undefined }));
if (wrong === "--wrong") {
  for (const r of rows) {
    if (!r.correct) console.log(`\n${r.site}/${r.id} [${r.truth}] ${r.verdict}, wanted ${r.expected} — ${r.text}\n  ${r.support} | ${r.outcomes.map((o) => `${o.status} ${o.diagnostics?.code ?? ""} | ${o.observed} | ${o.explanation}`).join("\n  ")}`);
    if (r.follows === false && r.correct) console.log(`\n${r.site}/${r.id} reversed: ${r.reversedVerdict}, wanted ${r.reversedExpected} — ${r.text}\n  ${r.reversedOutcomes.map((o) => `${o.status} ${o.diagnostics?.code ?? ""} | ${o.observed} | ${o.explanation}`).join("\n  ")}`);
  }
}
