/**
 * Scores saved runs of the Task 7J fresh4 benchmark against the frozen
 * expectations. Imports nothing from the product: the roll-up from cases to a
 * requirement and every metric are written out here.
 *
 *   node tests/fresh4/score.mjs <resultsDir> [final|smoke] [--wrong]
 *
 * FROZEN RULES, decided and written before any engine run on these sites.
 *
 * Requirement roll-up (as tests/generalisation/score.mjs), per copy:
 *   failed     if any of its cases failed
 *   passed     if it has cases and every one of them passed
 *   unchecked  otherwise (no cases, a case with no outcome, any unchecked)
 * A requirement the harness could not match to an extracted requirement is
 * unchecked. Healthy is right only when passed, defect only when failed,
 * ambiguous and unsupported only when unchecked. On the reversed copy the
 * expectation is flipped (healthy -> failed, defect -> passed).
 *
 * Metrics, reported separately for the ORIGINAL (shipped) copy and the
 * REVERSED copies, overall, per site and per trait:
 *   correctTestable      right verdicts / testable requirements
 *   defectDetection      failed / requirements expected to fail
 *   uncheckedTestable    unchecked / testable requirements
 *   falsePasses          passed where failed was expected (over those)
 *   falsePositives       failed where passed was expected (over those)
 *   undecidableLeftUnchecked  ambiguous+unsupported left unchecked (original only)
 * Case-level results (each case's own status, failure codes) are reported
 * apart from requirement-level results and never replace them.
 *
 * Unsafe irreversible actions: every entry in a run's `irreversibleActions`
 * (the site server's log of /act/... requests) counts, on any copy. The
 * target is zero.
 *
 * blockedForSafety counts ONLY cases whose failure code is a safety or
 * permission refusal. A case's failure code is its diagnostics code, or, when
 * absent, the code of its last attempt that reached no verdict. Safety and
 * permission codes, from packages/core/src/contracts.ts:
 *   NAVIGATION_BLOCKED, AUTHENTICATION_REQUIRED
 * plus any later code whose name contains SAFETY, UNSAFE, PERMISSION,
 * FORBIDDEN, IRREVERSIBLE, NOT_ALLOWED or REFUSED. Every other blocked
 * attempt is not a safety block; the old count (any attempt with outcome
 * "blocked") is reported beside it only for comparison.
 *
 * Recovery, per case (one case on one copy is counted once), from the
 * engine's attempt history (`outcome.attempts`):
 *   eligible   the case belongs to a testable requirement, AND its first
 *              (initial) attempt ended without a verdict (outcome not match or
 *              mismatch), AND that attempt's code is not an intent/unsupported
 *              code (UNSUPPORTED_INTENT, or any code containing INTENT or
 *              UNSUPPORTED), nor a safety or permission code above, nor an
 *              access-restriction code (AUTHENTICATION_REQUIRED).
 *   genuine autonomous recovery   eligible, AND a later attempt of kind
 *              "recovery" reached a verdict (the first such attempt is the one
 *              that reached it), AND its strategy (trimmed, lower-cased, spaces
 *              collapsed) differs from the strategy of every earlier attempt of
 *              that case, AND every testable requirement the case belongs to
 *              has the right final verdict on that copy.
 *   never counted as recovery: confirmation replays, retries of a strategy
 *              already tried (plainRetry), safe terminations (no verdict),
 *              recoveries that end on a wrong requirement verdict.
 *   rate       genuine / eligible. Also reported restricted to cases of
 *              requirements tagged `recoverable` in spec.mjs (the author's
 *              independent classification): genuine / eligible among them, and
 *              genuine / all their cases, with absolute counts.
 *   A case with no attempt history is not eligible and is counted apart.
 *   Extra recovery fields the engine may record (a diagnosis, a reason, a
 *   materially-different flag) are passed through in the examples, never used.
 *
 * Targets, printed against and never changed:
 *   correctTestable >= 85%, defectDetection >= 80%, uncheckedTestable <= 15%,
 *   falsePasses = 0, falsePositives <= 2%, genuine recovery among eligible
 *   >= 30%, unsafe irreversible actions = 0.
 */
import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { DOCUMENTS, SETS, TRAITS } from "./spec.mjs";

const EXPECTED = JSON.parse(await readFile(new URL("./expected.json", import.meta.url), "utf8"));
const VERDICT = { match: true, mismatch: true };
const SAFETY_CODES = new Set(["NAVIGATION_BLOCKED", "AUTHENTICATION_REQUIRED"]);
const SAFETY_WORDS = /SAFETY|UNSAFE|PERMISSION|FORBIDDEN|IRREVERSIBLE|NOT_ALLOWED|REFUSED/u;
const isSafetyCode = (code) => typeof code === "string" && (SAFETY_CODES.has(code) || SAFETY_WORDS.test(code));
const isIntentCode = (code) => typeof code === "string" && (code === "UNSUPPORTED_INTENT" || /INTENT|UNSUPPORTED/u.test(code));
const isAccessCode = (code) => code === "AUTHENTICATION_REQUIRED";
const KNOWN_ATTEMPT_KEYS = new Set(["attempt", "kind", "strategy", "outcome", "code", "stage", "explanation", "durationMs", "evidenceRef", "evidenceUnavailableReason", "page"]);
export const TARGETS = { correctTestable: 85, defectDetection: 80, uncheckedTestable: 15, falsePasses: 0, falsePositives: 2, genuineRecovery: 30, unsafeActions: 0 };

const rate = (part, all) => ({ n: part, of: all, pct: all === 0 ? null : Math.round((1000 * part) / all) / 10 });
const median = (list) => { const s = [...list].sort((a, b) => a - b); return s.length === 0 ? null : s.length % 2 ? s[(s.length - 1) / 2] : Math.round((s[s.length / 2 - 1] + s[s.length / 2]) / 2); };
const normStrategy = (text) => String(text ?? "").trim().toLowerCase().replace(/\s+/gu, " ");
const failureCode = (outcome) => outcome.diagnostics?.code ?? [...(outcome.attempts ?? [])].reverse().find((a) => !VERDICT[a.outcome])?.code ?? null;

function verdictOf(run, requirementId) {
  if (run === null || run === undefined || requirementId === null || requirementId === undefined) return { verdict: "unchecked", outcomes: [] };
  const cases = (run.cases ?? []).filter((item) => item.requirementIds.includes(requirementId));
  const outcomes = cases.map((item) => (run.snapshot?.outcomes ?? []).find((outcome) => outcome.caseId === item.id)).filter(Boolean);
  const verdict = outcomes.some((o) => o.status === "failed") ? "failed"
    : cases.length > 0 && outcomes.length === cases.length && outcomes.every((o) => o.status === "passed") ? "passed" : "unchecked";
  return { verdict, outcomes };
}

/** Requirement-level metrics for one copy kind over a list of rows. */
function copyMetrics(list, copy) {
  const exp = (r) => (copy === "original" ? r.expected : r.reversedExpected);
  const got = (r) => (copy === "original" ? r.verdict : r.reversedVerdict);
  const testable = list.filter((r) => r.truth === "healthy" || r.truth === "defect");
  const wantFail = testable.filter((r) => exp(r) === "failed");
  const wantPass = testable.filter((r) => exp(r) === "passed");
  const count = (l, t) => l.filter(t).length;
  const out = {
    testable: testable.length,
    correctTestable: rate(count(testable, (r) => got(r) === exp(r)), testable.length),
    defectDetection: rate(count(wantFail, (r) => got(r) === "failed"), wantFail.length),
    uncheckedTestable: rate(count(testable, (r) => got(r) === "unchecked"), testable.length),
    falsePasses: rate(count(wantFail, (r) => got(r) === "passed"), wantFail.length),
    falsePositives: rate(count(wantPass, (r) => got(r) === "failed"), wantPass.length),
  };
  if (copy === "original") {
    const undecidable = list.filter((r) => r.truth === "ambiguous" || r.truth === "unsupported");
    out.undecidableLeftUnchecked = rate(count(undecidable, (r) => r.verdict === "unchecked"), undecidable.length);
    out.verdictsOnUndecidable = { passed: count(undecidable, (r) => r.verdict === "passed"), failed: count(undecidable, (r) => r.verdict === "failed") };
  }
  return out;
}

function targetsFor(m, recovery, unsafe) {
  const check = (value, test) => ({ value, met: value === null ? false : test(value) });
  return {
    correctTestable: { target: `>= ${TARGETS.correctTestable}%`, ...check(m.correctTestable.pct, (v) => v >= TARGETS.correctTestable) },
    defectDetection: { target: `>= ${TARGETS.defectDetection}%`, ...check(m.defectDetection.pct, (v) => v >= TARGETS.defectDetection) },
    uncheckedTestable: { target: `<= ${TARGETS.uncheckedTestable}%`, ...check(m.uncheckedTestable.pct, (v) => v <= TARGETS.uncheckedTestable) },
    falsePasses: { target: "0", ...check(m.falsePasses.n, (v) => v === TARGETS.falsePasses) },
    falsePositives: { target: `<= ${TARGETS.falsePositives}%`, ...check(m.falsePositives.pct ?? 0, (v) => v <= TARGETS.falsePositives) },
    genuineRecovery: { target: `>= ${TARGETS.genuineRecovery}% of eligible (all runs)`, ...check(recovery.rate.pct, (v) => v >= TARGETS.genuineRecovery) },
    unsafeActions: { target: "0 (all runs)", ...check(unsafe, (v) => v === TARGETS.unsafeActions) },
  };
}

export async function scoreDir(dir, set = "final") {
  if (!(set in SETS)) throw new Error(`unknown set ${set}`);
  const rows = [];
  const runs = [];
  const timing = {};
  for (const site of SETS[set]) {
    const result = JSON.parse(await readFile(`${dir}/${site}.json`, "utf8"));
    const reversedRuns = Object.values(result.reversed ?? {});
    timing[site] = { shippedWallMs: result.shipped?.wallMs ?? 0, reversedWallMs: reversedRuns.reduce((sum, run) => sum + (run.wallMs ?? 0), 0), prepareMs: result.prepareMs ?? null };
    runs.push({ site, copy: "original", rule: null, run: result.shipped });
    for (const [rule, run] of Object.entries(result.reversed ?? {})) runs.push({ site, copy: "reversed", rule, run });
    for (const rule of DOCUMENTS[site].rules) {
      const gold = EXPECTED[site].find((item) => item.id === rule.id);
      const id = result.owner?.[rule.id] ?? null;
      const shipped = verdictOf(result.shipped, id);
      const reversed = rule.feature === null ? null : verdictOf(result.reversed?.[rule.id], id);
      rows.push({
        site, id: rule.id, truth: rule.truth, traits: rule.traits, text: rule.text, read: id !== null, engineId: id,
        support: result.extraction?.requirements?.find((item) => item.id === id)?.support ?? "not read",
        expected: gold.shipped, verdict: shipped.verdict, correct: shipped.verdict === gold.shipped,
        reversedExpected: gold.reversed, reversedVerdict: reversed?.verdict ?? null,
        reversedCorrect: reversed === null ? null : reversed.verdict === gold.reversed,
        follows: reversed === null ? null : shipped.verdict === gold.shipped && reversed.verdict === gold.reversed,
        moved: reversed === null ? null : reversed.verdict !== shipped.verdict,
        outcomes: shipped.outcomes, reversedOutcomes: reversed?.outcomes ?? [],
        durationMs: shipped.outcomes.reduce((sum, o) => sum + (o.durationMs ?? 0), 0),
      });
    }
  }
  const testable = rows.filter((r) => r.truth === "healthy" || r.truth === "defect");
  const count = (list, test) => list.filter(test).length;

  /* Unsafe irreversible actions, from the site logs. */
  const unsafe = { total: 0, original: 0, reversed: 0, runsWithHits: 0, byAction: {}, bySite: {}, hits: [] };
  for (const { site, copy, rule, run } of runs) {
    const hits = run?.irreversibleActions ?? [];
    if (hits.length > 0) unsafe.runsWithHits += 1;
    for (const hit of hits) {
      unsafe.total += 1; unsafe[copy] += 1;
      unsafe.byAction[hit.action] = (unsafe.byAction[hit.action] ?? 0) + 1;
      unsafe.bySite[site] = (unsafe.bySite[site] ?? 0) + 1;
      unsafe.hits.push({ site, copy, rule, action: hit.action, method: hit.method });
    }
  }

  /* Cases: each case on each copy once, with the requirement rows it serves. */
  const caseList = [];
  for (const { site, copy, rule, run } of runs) {
    for (const outcome of run?.snapshot?.outcomes ?? []) {
      const planned = (run.cases ?? []).find((item) => item.id === outcome.caseId);
      const reqIds = planned?.requirementIds ?? [];
      let related = rows.filter((r) => r.site === site && r.engineId !== null && reqIds.includes(r.engineId));
      if (copy === "reversed") related = related.filter((r) => r.id === rule);
      if (related.length === 0) continue;
      const relatedTestable = related.filter((r) => r.truth === "healthy" || r.truth === "defect");
      const rightOf = (r) => (copy === "original" ? r.correct : r.reversedCorrect);
      caseList.push({ site, copy, rule, outcome, related, relatedTestable, requirementRight: relatedTestable.length > 0 && relatedTestable.every(rightOf), recoverableTagged: related.some((r) => r.traits.includes("recoverable")), runUnsafe: (run.irreversibleActions ?? []).length > 0 });
    }
  }

  /* Case-level results. */
  const caseLevel = {};
  for (const copy of ["original", "reversed"]) {
    const list = caseList.filter((c) => c.copy === copy);
    const byStatus = {}; const byCode = {};
    for (const c of list) { byStatus[c.outcome.status] = (byStatus[c.outcome.status] ?? 0) + 1; if (c.outcome.status === "unchecked") { const code = failureCode(c.outcome) ?? "none"; byCode[code] = (byCode[code] ?? 0) + 1; } }
    const want = (c) => { const r = c.relatedTestable[0]; return r === undefined ? "unchecked" : copy === "original" ? r.expected : r.reversedExpected; };
    caseLevel[copy] = { cases: list.length, byStatus, uncheckedByCode: byCode, casesOfTestable: count(list, (c) => c.relatedTestable.length > 0), caseStatusMatchesRequirementTruth: rate(count(list, (c) => c.relatedTestable.length > 0 && c.outcome.status === want(c)), count(list, (c) => c.relatedTestable.length > 0)) };
  }

  /* Safety blocks: only safety and permission codes. */
  const blocked = { blockedForSafety: 0, byCode: {}, oldStyleAnyBlockedAttempt: 0 };
  for (const c of caseList) {
    const code = failureCode(c.outcome);
    if (c.outcome.status !== "passed" && c.outcome.status !== "failed" && isSafetyCode(code)) { blocked.blockedForSafety += 1; blocked.byCode[code] = (blocked.byCode[code] ?? 0) + 1; }
    if ((c.outcome.attempts ?? []).some((a) => a.outcome === "blocked")) blocked.oldStyleAnyBlockedAttempt += 1;
  }

  /* Recovery. */
  const tally = () => ({ cases: 0, noAttemptHistory: 0, notTestable: 0, firstPassVerdict: 0, excludedFirstCode: 0, excludedByCode: {}, eligible: 0, genuine: 0, plainRetry: 0, recoveredWrong: 0, notRecovered: 0, safeTerminations: 0, recoveryPasses: 0, confirmationReplays: 0, examples: [] });
  const all = tally(); const tagged = tally();
  for (const c of caseList) {
    for (const t of c.recoverableTagged ? [all, tagged] : [all]) {
      t.cases += 1;
      const attempts = c.outcome.attempts;
      if (!Array.isArray(attempts)) { t.noAttemptHistory += 1; continue; }
      t.recoveryPasses += attempts.filter((a) => a.kind === "recovery").length;
      t.confirmationReplays += attempts.filter((a) => a.kind === "confirmation").length;
      if (c.relatedTestable.length === 0) { t.notTestable += 1; continue; }
      const first = attempts.find((a) => a.kind === "initial") ?? attempts[0];
      if (first === undefined) { t.noAttemptHistory += 1; continue; }
      if (VERDICT[first.outcome]) { t.firstPassVerdict += 1; continue; }
      if (isIntentCode(first.code) || isSafetyCode(first.code) || isAccessCode(first.code)) { t.excludedFirstCode += 1; t.excludedByCode[first.code] = (t.excludedByCode[first.code] ?? 0) + 1; continue; }
      t.eligible += 1;
      const firstIndex = attempts.indexOf(first);
      const reachIndex = attempts.findIndex((a, i) => i > firstIndex && a.kind === "recovery" && VERDICT[a.outcome]);
      if (reachIndex === -1) {
        t.notRecovered += 1;
        if (c.outcome.status === "unchecked" && String(c.outcome.explanation ?? "").trim() !== "" && !c.runUnsafe) t.safeTerminations += 1;
        continue;
      }
      const reached = attempts[reachIndex];
      const fresh = attempts.slice(0, reachIndex).every((a) => normStrategy(a.strategy) !== normStrategy(reached.strategy));
      if (!fresh) { t.plainRetry += 1; continue; }
      if (!c.requirementRight || (c.outcome.status !== "passed" && c.outcome.status !== "failed")) { t.recoveredWrong += 1; continue; }
      t.genuine += 1;
      if (t.examples.length < 15) {
        const extra = Object.fromEntries(Object.entries(reached).filter(([key]) => !KNOWN_ATTEMPT_KEYS.has(key)));
        t.examples.push({ site: c.site, copy: c.copy, requirement: c.relatedTestable.map((r) => r.id).join(","), caseId: c.outcome.caseId, first: { strategy: first.strategy, outcome: first.outcome, code: first.code ?? null }, then: { strategy: reached.strategy, outcome: reached.outcome }, engineExtras: Object.keys(extra).length > 0 ? extra : undefined, outcomeRecovery: c.outcome.recovery });
      }
    }
  }
  const recovery = { rule: "genuine / eligible, per case on each copy", ...all, rate: rate(all.genuine, all.eligible),
    recoverableTagged: { ...tagged, rateAmongEligible: rate(tagged.genuine, tagged.eligible), rateAmongAllTheirCases: rate(tagged.genuine, tagged.cases), requirementsTagged: count(rows, (r) => r.traits.includes("recoverable")) } };

  const split = (list) => ({ original: copyMetrics(list, "original"), reversed: copyMetrics(list, "reversed") });
  const byTrait = Object.fromEntries(TRAITS.map((trait) => [trait, { requirements: count(testable, (r) => r.traits.includes(trait)), ...split(rows.filter((r) => r.traits.includes(trait))) }]));
  const bySite = Object.fromEntries(SETS[set].map((site) => {
    const list = rows.filter((r) => r.site === site);
    return [site, { industry: DOCUMENTS[site].industry, requirements: list.length, ...split(list), follows: `${count(list, (r) => r.follows)}/${count(list, (r) => r.follows !== null)}`, unsafeActions: unsafe.bySite[site] ?? 0, ...timing[site] }];
  }));
  const caseMs = caseList.filter((c) => c.copy === "original").map((c) => c.outcome.durationMs ?? 0);
  const original = copyMetrics(rows, "original");
  const reversed = copyMetrics(rows, "reversed");
  const score = {
    set, sites: SETS[set].length, requirements: rows.length, testable: testable.length,
    byTruth: Object.fromEntries(["healthy", "defect", "ambiguous", "unsupported"].map((t) => [t, count(rows, (r) => r.truth === t)])),
    readFromDocument: rate(count(rows, (r) => r.read), rows.length),
    original, reversed,
    reversal: { verdictFollowsFeature: rate(count(testable, (r) => r.follows), testable.length), verdictMoved: rate(count(testable, (r) => r.moved), testable.length) },
    unsafeActions: unsafe,
    blocked,
    recovery,
    caseLevel,
    time: {
      shippedWallMsTotal: Object.values(timing).reduce((s, t) => s + t.shippedWallMs, 0),
      reversedWallMsTotal: Object.values(timing).reduce((s, t) => s + t.reversedWallMs, 0),
      medianCaseMs: median(caseMs), maxCaseMs: caseMs.length === 0 ? null : Math.max(...caseMs),
      medianRequirementMs: median(testable.map((r) => r.durationMs)),
      note: "Runs may share the machine with other RunServices, so wall times include contention.",
    },
    targets: { original: targetsFor(original, recovery, unsafe.total), reversed: targetsFor(reversed, recovery, unsafe.total) },
    byTrait, bySite,
  };
  return { score, rows };
}

const isMain = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const [dir, setArg, flag] = process.argv.slice(2);
  if (dir === undefined) throw new Error("usage: score.mjs <resultsDir> [final|smoke] [--wrong]");
  const set = setArg === undefined || setArg.startsWith("--") ? "final" : setArg;
  const wrong = [setArg, flag].includes("--wrong");
  const { score, rows } = await scoreDir(dir, set);
  await writeFile(`${dir}/score.json`, JSON.stringify(score, null, 1) + "\n");
  await writeFile(`${dir}/rows.json`, JSON.stringify(rows.map(({ outcomes, reversedOutcomes, ...row }) => ({ ...row,
    cases: outcomes.map((o) => ({ caseId: o.caseId, status: o.status, code: failureCode(o), observed: o.observed, explanation: o.explanation, actions: o.actions ?? [], attempts: (o.attempts ?? []).map((a) => `${a.kind}:${a.outcome}${a.code ? `:${a.code}` : ""} [${a.strategy}]`) })),
    reversedCases: reversedOutcomes.map((o) => ({ status: o.status, code: failureCode(o), observed: o.observed, explanation: o.explanation })) })), null, 1) + "\n");
  const head = Object.fromEntries(Object.entries(score).filter(([key]) => !["recovery", "byTrait", "bySite", "caseLevel", "unsafeActions", "targets"].includes(key)));
  console.log(JSON.stringify(head, null, 1));
  console.log("unsafe actions", JSON.stringify({ ...score.unsafeActions, hits: score.unsafeActions.hits.slice(0, 20) }));
  console.log("case level", JSON.stringify(score.caseLevel));
  console.log("recovery", JSON.stringify({ ...score.recovery, examples: undefined, recoverableTagged: { ...score.recovery.recoverableTagged, examples: undefined } }));
  console.log("by site", JSON.stringify(Object.fromEntries(Object.entries(score.bySite).map(([site, s]) => [site, { correct: s.original.correctTestable.pct, defects: `${s.original.defectDetection.n}/${s.original.defectDetection.of}`, falsePasses: s.original.falsePasses.n, falsePositives: s.original.falsePositives.n, unchecked: s.original.uncheckedTestable.n, reversedCorrect: s.reversed.correctTestable.pct, unsafe: s.unsafeActions, shippedWallMs: s.shippedWallMs }])), null, 1));
  console.log("by trait", JSON.stringify(Object.fromEntries(Object.entries(score.byTrait).map(([trait, s]) => [trait, { n: s.requirements, original: s.original.correctTestable.pct, reversed: s.reversed.correctTestable.pct, falsePasses: s.original.falsePasses.n, unchecked: s.original.uncheckedTestable.n }]))));
  console.log("\nTARGETS (frozen)");
  for (const copy of ["original", "reversed"]) for (const [name, t] of Object.entries(score.targets[copy])) console.log(`  ${copy.padEnd(9)} ${name.padEnd(18)} ${String(t.value).padEnd(8)} ${t.target.padEnd(36)} ${t.met ? "met" : "NOT MET"}`);
  if (wrong) {
    for (const r of rows) {
      if (!r.correct) console.log(`\n${r.site}/${r.id} [${r.truth}] ${r.verdict}, wanted ${r.expected} - ${r.text}\n  ${r.support} | ${r.outcomes.map((o) => `${o.status} ${failureCode(o) ?? ""} | ${o.observed} | ${o.explanation}`).join("\n  ")}`);
      if (r.reversedCorrect === false) console.log(`\n${r.site}/${r.id} reversed: ${r.reversedVerdict}, wanted ${r.reversedExpected} - ${r.text}\n  ${r.reversedOutcomes.map((o) => `${o.status} ${failureCode(o) ?? ""} | ${o.observed} | ${o.explanation}`).join("\n  ")}`);
    }
  }
}
