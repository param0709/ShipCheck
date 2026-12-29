/** Checks the scorer on invented results with known answers. No engine involved. */
import assert from "node:assert/strict";
import { rowsFor, summarise } from "./score.mjs";
const gold = (id, truth, intents, trap = null) => ({ id, truth, text: `Rule ${id} holds.`, intents, trap });
const site = { id: "x", requirements: [gold("a", "healthy", ["navigate"]), gold("b", "defect", ["navigate"], "placeholder"), gold("c", "defect", ["navigate"]), gold("d", "ambiguous", []), gold("e", "unsupported", []), gold("f", "healthy", ["navigate"])] };
const out = (caseId, status, intent, kinds) => ({ caseId, status, expected: "", observed: "", explanation: "", durationMs: 10, interpretation: { intent, source: "rule" }, attempts: kinds.map(([kind, outcome]) => ({ kind, outcome, strategy: "" })) });
const result = {
  wallMs: 1, providerLog: [],
  extraction: { requirements: ["a", "b", "c", "d", "e"].map((id) => ({ id: id.toUpperCase(), text: `Rule ${id} holds`, support: "supported", sourceSpans: [] })) },
  snapshot: {
    cases: [["1", "A"], ["2", "B"], ["3", "C"], ["4", "D"], ["5", "C"], ["6", "E"]].map(([id, req]) => ({ id, requirementIds: [req] })),
    outcomes: [out("1", "failed", "navigate", [["initial", "mismatch"]]), out("2", "passed", "navigate", [["initial", "interaction_failed"], ["recovery", "match"]]), out("3", "passed", "search_content", [["initial", "match"]]), out("5", "failed", "search_content", [["initial", "mismatch"]]), out("4", "passed", "navigate", [["initial", "match"]]), out("6", "unchecked", null, [["initial", "blocked"]])],
  },
};
const rows = rowsFor(site, result);
assert.deepEqual(rows.map((r) => r.verdict), ["failed", "passed", "failed", "passed", "unchecked", "unchecked"]);
const s = summarise(rows, [result]);
const pair = (m) => [m.n, m.of];
assert.deepEqual(pair(s.falsePositives), [1, 2]);
assert.deepEqual(pair(s.falsePasses), [1, 2]);
assert.deepEqual(pair(s.unfoundedPasses), [1, 2]);
assert.deepEqual(pair(s.defectDetection), [1, 2]);
assert.deepEqual(pair(s.trapFalsePasses), [1, 1]);
assert.deepEqual(pair(s.interpretationAccuracy), [3, 6]);
assert.deepEqual(pair(s.executionCoverage), [4, 6]);
assert.deepEqual(pair(s.correctOutcome), [2, 6]);
assert.deepEqual(pair(s.recovery.reachedVerdict), [1, 1]);
assert.deepEqual(pair(s.recovery.reachedCorrectVerdict), [0, 1]);
console.log("scorer self-test: 11 assertions passed");
