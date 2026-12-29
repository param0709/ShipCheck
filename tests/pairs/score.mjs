/** node tests/pairs/score.mjs <outDir> [--wrong] */
import { readFile, writeFile } from "node:fs/promises";
import { DOCUMENTS } from "./spec.mjs";
const [outDir, wrong] = process.argv.slice(2);
const share = (part, all) => `${part}/${all} (${((100 * part) / all).toFixed(1)}%)`;
const tally = { rules: 0, held: 0, broke: 0, both: 0, falsePositive: 0, falsePass: 0, uncheckedGood: 0, uncheckedBad: 0, unclear: 0, unclearJudged: 0, others: 0, othersMoved: 0 };
const kinds = {}, domains = {}, rows = [];
for (const [site, { rules, unclear }] of Object.entries(DOCUMENTS)) {
  const copies = JSON.parse(await readFile(`${outDir}/${site}.json`, "utf8"));
  const of = (copy, id) => copies[copy].find((row) => row.id === id);
  for (const [id, text, change] of rules) {
    const good = of("unchanged", id), bad = of(id, id);
    const right = good.verdict === "passed" && bad.verdict === "failed";
    tally.rules += 1; tally.held += good.verdict === "passed"; tally.broke += bad.verdict === "failed"; tally.both += right;
    tally.falsePositive += good.verdict === "failed"; tally.falsePass += bad.verdict === "passed";
    tally.uncheckedGood += good.verdict === "unchecked"; tally.uncheckedBad += bad.verdict === "unchecked";
    for (const [group, key] of [[kinds, change], [domains, site]]) { group[key] ??= { pairs: 0, bothRight: 0, falsePass: 0, falsePositive: 0 }; group[key].pairs += 1; group[key].bothRight += right; group[key].falsePass += bad.verdict === "passed"; group[key].falsePositive += good.verdict === "failed"; }
    if (!right) for (const [name, row, want] of [["unchanged", good, "passed"], ["changed", bad, "failed"]]) if (row.verdict !== want) rows.push(`${site}/${id} on the ${name} site: ${row.verdict}, not ${want}\n   ${text}\n   ${row.support} | ${row.outcomes.map((one) => `${one.observed ?? ""} | ${one.explanation ?? ""} | ${(one.actions ?? []).join(" ")}`).join("\n   ")}`);
    // The same change must leave every other verdict where it was.
    for (const [other] of rules) if (other !== id) { tally.others += 1; const moved = of(id, other).verdict !== of("unchanged", other).verdict; tally.othersMoved += moved; if (moved) rows.push(`${site}/${other} moved from ${of("unchanged", other).verdict} to ${of(id, other).verdict} when only ${id} changed: ${of(id, other).outcomes.map((one) => `${one.observed} | ${one.explanation}`).join(" / ")}`); }
  }
  for (let index = 1; index <= unclear.length; index += 1) for (const copy of Object.keys(copies)) { tally.unclear += 1; if (of(copy, `unclear-${index}`).verdict !== "unchecked") { tally.unclearJudged += 1; rows.push(`${site}/unclear-${index} was judged ${of(copy, `unclear-${index}`).verdict} on ${copy}`); } }
}
const n = tally.rules;
const result = {
  correctVerdicts: share(tally.held + tally.broke, 2 * n), rightOnUnchangedSite: share(tally.held, n), rightOnChangedSite: share(tally.broke, n), verdictFollowsTheFeature: share(tally.both, n),
  falsePositives: share(tally.falsePositive, n), falsePasses: share(tally.falsePass, n), uncheckedJudgeable: share(tally.uncheckedGood + tally.uncheckedBad, 2 * n),
  otherVerdictsMovedByAChange: share(tally.othersMoved, tally.others), unclearRulesJudged: share(tally.unclearJudged, tally.unclear), byChange: kinds, bySite: domains,
};
await writeFile(`${outDir}/score.json`, JSON.stringify(result, null, 1));
console.log(JSON.stringify(result, null, 1));
if (wrong === "--wrong") console.log(rows.join("\n"));
