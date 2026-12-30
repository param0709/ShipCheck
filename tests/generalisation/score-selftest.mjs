/**
 * Proves the scorer before any engine run, on made-up results: a perfect
 * engine, an engine that passes everything, and one that checks nothing.
 *
 *   node tests/generalisation/score-selftest.mjs
 */
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DOCUMENTS, SETS } from "./spec.mjs";

const expected = JSON.parse(await readFile(new URL("./expected.json", import.meta.url), "utf8"));
const statusOf = { passed: "passed", failed: "failed", unchecked: "unchecked" };
const attempt = (status) => [{ kind: "initial", outcome: status === "unchecked" ? "interaction_failed" : status === "failed" ? "mismatch" : "match", strategy: "First pass" }];

async function fake(engine) {
  const dir = await mkdtemp(join(tmpdir(), "gen-selftest-"));
  for (const set of Object.keys(SETS)) for (const site of SETS[set]) {
    const owner = {}; const cases = []; const outcomes = []; const reversed = {};
    for (const [index, rule] of DOCUMENTS[site].rules.entries()) {
      const id = `R${index + 1}`; owner[rule.id] = id;
      const gold = expected[site][index];
      cases.push({ id: `TC${index}`, requirementIds: [id] });
      outcomes.push({ caseId: `TC${index}`, status: statusOf[engine(gold.shipped)], attempts: attempt(engine(gold.shipped)), durationMs: 1000 });
      if (rule.feature !== null) reversed[rule.id] = { wallMs: 10, cases: [{ id: "TC0", requirementIds: [id] }], snapshot: { outcomes: [{ caseId: "TC0", status: engine(gold.reversed), attempts: attempt(engine(gold.reversed)), durationMs: 900 }] } };
    }
    await writeFile(`${dir}/${site}.json`, JSON.stringify({ owner, extraction: { requirements: Object.values(owner).map((id) => ({ id, support: "supported" })) }, shipped: { wallMs: 100, cases, snapshot: { outcomes } }, reversed }));
  }
  return dir;
}

const run = (dir, set) => JSON.parse(execFileSync("node", [new URL("./score.mjs", import.meta.url).pathname, dir, set], { encoding: "utf8" }).split("\nby site")[0]);
const checks = [];
const perfect = await fake((want) => want);
for (const set of Object.keys(SETS)) {
  const s = run(perfect, set);
  checks.push([`${set} perfect: every verdict right`, s.correctVerdicts.n === s.requirements && s.reversal.verdictFollowsFeature.n === s.testable && s.falsePasses.n === 0 && s.falsePositives.n === 0]);
}
const yes = await fake(() => "passed");
const sy = run(yes, "diagnostic");
checks.push(["passing everything: every defect is a false pass, none followed", sy.falsePasses.n === sy.defects && sy.reversal.verdictFollowsFeature.n === 0 && sy.undecidableLeftUnchecked.n === 0]);
const none = await fake(() => "unchecked");
const sn = run(none, "final");
checks.push(["checking nothing: right only on the undecidable", sn.correctVerdicts.n === sn.undecidable && sn.uncheckedTestable.n === sn.testable && sn.falsePositives.n === 0]);
for (const [name, ok] of checks) console.log(ok ? "ok  " : "FAIL", name);
process.exitCode = checks.every(([, ok]) => ok) ? 0 : 1;
