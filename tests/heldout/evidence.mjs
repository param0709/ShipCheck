/**
 * Compares the local run with the turned-round runs. Kept apart from score.mjs
 * and the frozen figures.  node tests/heldout/evidence.mjs <resultsRoot>
 */
import { readFile, writeFile } from "node:fs/promises";
import { rowsFor } from "./score.mjs";
import { UNFOUNDED } from "./causes.mjs";
const root = process.argv[2];
const read = async (path) => JSON.parse(await readFile(path, "utf8"));
const expected = await read(new URL("./expected.json", import.meta.url));
const roundB = new Set(["saas-01", "forms-05"]);
const out = [];
for (const site of expected.sites) {
  const base = rowsFor(site, await read(`${root}/local/${site.id}.json`));
  const a = rowsFor(site, await read(`${root}/flipA/${site.id}.json`));
  const b = ["saas", "forms"].includes(site.id) ? rowsFor(site, await read(`${root}/flipB/${site.id}.json`)) : [];
  for (const row of base.filter((r) => r.correct && r.verdict !== "unchecked")) {
    const turned = (roundB.has(row.id) ? b : a).find((r) => r.id === row.id);
    out.push({ id: row.id, domain: site.domain, truth: row.truth, verdict: row.verdict, turnedRound: turned.verdict, moved: turned.verdict !== row.verdict, cause: UNFOUNDED[row.id] ?? null });
  }
}
const moved = out.filter((r) => r.moved);
const count = (t, list) => list.filter((r) => r.truth === t).length;
const summary = { rightVerdicts: out.length, movedWithTheFeature: moved.length,
  defectsFoundOnEvidence: { n: count("defect", moved), ofFound: count("defect", out), ofAll: 29 },
  healthyConfirmedOnEvidence: { n: count("healthy", moved), ofConfirmed: count("healthy", out), ofAll: 38 } };
if (out.some((r) => r.moved === (r.cause !== null))) throw new Error("causes and evidence disagree");
await writeFile(`${root}/evidence-check.json`, JSON.stringify({ summary, rows: out }, null, 1) + "\n");
console.log(JSON.stringify(summary, null, 1));
