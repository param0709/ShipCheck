/**
 * Scores saved runs against the frozen expectations. Reads two kinds of JSON
 * and imports nothing from the product: the roll-up from cases to a
 * requirement is written out here rather than borrowed.
 *
 *   node tests/heldout/score.mjs <expected.json> <resultsRoot> <mode...>
 */
import { readFile, writeFile } from "node:fs/promises";

const words = (text) => text.toLowerCase().replace(/[^a-z0-9$]+/gu, " ").trim();
const reached = new Set(["match", "mismatch", "interaction_failed"]);

/** One row per frozen requirement, whatever the engine managed to read. */
export function rowsFor(expected, result) {
  const read = result.extraction.requirements;
  return expected.requirements.map((gold) => {
    const found = read.find((item) => {
      const seen = words([item.text, ...item.sourceSpans.map((span) => span.text)].join(" "));
      return seen.includes(words(gold.text));
    });
    const cases = found === undefined ? [] : result.snapshot.cases.filter((item) => item.requirementIds.includes(found.id));
    const outcomes = cases.map((item) => result.snapshot.outcomes.find((outcome) => outcome.caseId === item.id)).filter(Boolean);
    const verdict = outcomes.some((o) => o.status === "failed") ? "failed"
      : cases.length > 0 && outcomes.length === cases.length && outcomes.every((o) => o.status === "passed") ? "passed" : "unchecked";
    const undecidable = gold.intents.length === 0;
    const intents = outcomes.map((o) => o.interpretation?.intent ?? null);
    const first = intents[0] ?? null;
    const right = { healthy: "passed", defect: "failed" }[gold.truth] ?? "unchecked";
    return {
      id: gold.id, site: expected.id, truth: gold.truth, trap: gold.trap, text: gold.text, verdict, right,
      correct: verdict === right, read: found !== undefined, support: found?.support ?? null, cases: cases.length,
      intent: first, source: outcomes[0]?.interpretation?.source ?? null,
      interpreted: undecidable ? first === null : gold.intents.includes(first),
      executed: outcomes.some((o) => o.interpretation?.intent && (o.attempts ?? []).some((a) => reached.has(a.outcome))),
      outcomes: outcomes.map((o) => ({
        caseId: o.caseId, status: o.status, code: o.diagnostics?.code ?? null, expected: o.expected, observed: o.observed,
        explanation: o.explanation, actions: o.actions ?? [], durationMs: o.durationMs, intent: o.interpretation?.intent ?? null,
        attempts: (o.attempts ?? []).map((a) => ({ kind: a.kind, outcome: a.outcome, code: a.code ?? null, strategy: a.strategy, ms: a.durationMs ?? null })),
      })),
    };
  });
}

const rate = (hits, of) => ({ n: hits.length, of: of.length, pct: of.length === 0 ? null : Math.round((1000 * hits.length) / of.length) / 10 });
const median = (list) => { const s = [...list].sort((a, b) => a - b); return s.length === 0 ? null : s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };

export function summarise(rows, results) {
  const testable = rows.filter((r) => ["healthy", "defect"].includes(r.truth));
  const undecidable = rows.filter((r) => !testable.includes(r));
  const defects = rows.filter((r) => r.truth === "defect");
  const healthy = rows.filter((r) => r.truth === "healthy");
  const traps = rows.filter((r) => r.trap !== null);
  const conclusive = (r) => r.verdict !== "unchecked";
  const cases = rows.flatMap((r) => r.outcomes.map((o) => ({ ...o, right: r.right })));
  const stumbled = cases.filter((c) => c.attempts[0]?.outcome === "interaction_failed");
  const retried = stumbled.filter((c) => c.attempts.some((a) => a.kind === "recovery"));
  const usage = results.map((r) => r.snapshot.modelUsage).filter(Boolean);
  const calls = results.flatMap((r) => r.providerLog);
  return {
    requirements: rows.length, testable: testable.length, undecidable: undecidable.length,
    interpretationAccuracy: rate(rows.filter((r) => r.interpreted), rows),
    interpretationAccuracyTestable: rate(testable.filter((r) => r.interpreted), testable),
    undecidableLeftUninterpreted: rate(undecidable.filter((r) => r.interpreted), undecidable),
    executionCoverage: rate(rows.filter((r) => r.executed), rows),
    executionCoverageTestable: rate(testable.filter((r) => r.executed), testable),
    conclusiveCoverage: rate(rows.filter(conclusive), rows),
    conclusiveCoverageTestable: rate(testable.filter(conclusive), testable),
    correctOutcome: rate(rows.filter((r) => r.correct), rows),
    correctVerdictTestable: rate(testable.filter((r) => r.correct), testable),
    correctWhenConclusive: rate(rows.filter((r) => conclusive(r) && r.correct), rows.filter(conclusive)),
    defectDetection: rate(defects.filter((r) => r.verdict === "failed"), defects),
    healthyConfirmed: rate(healthy.filter((r) => r.verdict === "passed"), healthy),
    falsePositives: rate(healthy.filter((r) => r.verdict === "failed"), healthy),
    falsePasses: rate(defects.filter((r) => r.verdict === "passed"), defects),
    unfoundedPasses: rate(undecidable.filter((r) => r.verdict === "passed"), undecidable),
    unfoundedFailures: rate(undecidable.filter((r) => r.verdict === "failed"), undecidable),
    trapFalsePasses: rate(traps.filter((r) => r.verdict === "passed"), traps),
    trapsDetected: rate(traps.filter((r) => r.verdict === "failed"), traps),
    unchecked: rate(rows.filter((r) => !conclusive(r)), rows),
    uncheckedTestable: rate(testable.filter((r) => !conclusive(r)), testable),
    recovery: { firstPassFailed: stumbled.length, retried: retried.length,
      reachedVerdict: rate(retried.filter((c) => c.status !== "unchecked"), retried),
      reachedCorrectVerdict: rate(retried.filter((c) => c.status === c.right), retried) },
    duration: { casesRun: cases.length, medianCaseMs: median(cases.map((c) => c.durationMs)), maxCaseMs: Math.max(0, ...cases.map((c) => c.durationMs)),
      totalWallMs: results.reduce((t, r) => t + r.wallMs, 0) },
    model: { reported: usage, providerRequests: calls.length, byReply: calls.reduce((m, c) => { const k = `${c.provider}:${/^\{/u.test(c.reply ?? "") ? "answered" : c.reply}`; m[k] = (m[k] ?? 0) + 1; return m; }, {}) },
  };
}

if (process.argv[1]?.endsWith("score.mjs")) {
  const [expectedPath, root, ...modes] = process.argv.slice(2);
  const expected = JSON.parse(await readFile(expectedPath, "utf8"));
  const scores = {};
  for (const mode of modes) {
    const results = [];
    const bySite = {};
    const all = [];
    for (const site of expected.sites) {
      const result = JSON.parse(await readFile(`${root}/${mode}/${site.id}.json`, "utf8"));
      const rows = rowsFor(site, result);
      results.push(result);
      all.push(...rows);
      bySite[site.domain] = summarise(rows, [result]);
    }
    const traps = {};
    for (const trap of [...new Set(all.map((r) => r.trap).filter(Boolean))]) {
      const set = all.filter((r) => r.trap === trap);
      traps[trap] = { of: set.length, detected: set.filter((r) => r.verdict === "failed").length, falsePass: set.filter((r) => r.verdict === "passed").length, unchecked: set.filter((r) => r.verdict === "unchecked").length };
    }
    scores[mode] = { overall: summarise(all, results), bySite, traps, rows: all };
  }
  await writeFile(`${root}/scores.json`, JSON.stringify(scores, null, 1) + "\n");
  for (const [mode, score] of Object.entries(scores)) {
    console.log(`\n## ${mode}`);
    const names = Object.keys(score.bySite);
    console.log(`| Measure | Overall | ${names.join(" | ")} |\n|---|---|${names.map(() => "---").join("|")}|`);
    for (const key of Object.keys(score.overall).filter((k) => score.overall[k]?.of !== undefined)) {
      const cell = (s) => `${s[key].n}/${s[key].of}${s[key].pct === null ? "" : ` (${s[key].pct}%)`}`;
      console.log(`| ${key} | ${cell(score.overall)} | ${names.map((n) => cell(score.bySite[n])).join(" | ")} |`);
    }
    console.log("recovery", JSON.stringify(score.overall.recovery), "\nduration", JSON.stringify(score.overall.duration), "\nprovider", JSON.stringify(score.overall.model.byReply), "\ntraps", JSON.stringify(score.traps));
  }
}
