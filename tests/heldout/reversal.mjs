/**
 * Task 7E.1 reversal check, written fresh for this task (evidence.mjs from Task
 * 7D is left untouched as regression data).
 *
 * A verdict can be right for the wrong reason. For each feature that flip.mjs
 * turns the other way round, this compares the verdict on the frozen site with
 * the verdict on the turned-round copy and reports whether it moved, and
 * whether it moved to the right place.
 *
 *   node tests/heldout/reversal.mjs <baselineRoot> <roundRoot:A> <roundRoot:B> ...
 */
import { readFile, readdir } from "node:fs/promises";
import { rowsFor } from "./score.mjs";

/** flip.mjs writes files when it is run, so its rounds are read as text, not imported. */
const flipSource = await readFile(new URL("flip.mjs", import.meta.url), "utf8");
const FLIPS = Object.fromEntries([...flipSource.matchAll(/^ {2}([AB]): \{$([\s\S]*?)^ {2}\},$/gmu)]
  .map(([, round, body]) => [round, Object.fromEntries([...body.matchAll(/^ {4}"([a-z]+-\d+)":/gmu)].map(([, id]) => [id, true]))]));

const expected = JSON.parse(await readFile(new URL("expected.json", import.meta.url), "utf8"));
const bySite = new Map(expected.sites.map((site) => [site.id, site]));

async function verdicts(root) {
  const out = new Map();
  for (const file of await readdir(`${root}/local`)) {
    const result = JSON.parse(await readFile(`${root}/local/${file}`, "utf8"));
    const site = bySite.get(result.site);
    if (site === undefined) continue;
    for (const row of rowsFor(site, result)) out.set(row.id, row);
  }
  return out;
}

const [baseRoot, ...roundRoots] = process.argv.slice(2);
const base = await verdicts(baseRoot);
const rounds = new Map();
for (const pair of roundRoots) {
  const [round, root] = pair.split(":").length === 2 ? pair.split(":") : ["?", pair];
  rounds.set(round, await verdicts(root));
}

const lines = [];
let moved = 0;
let rightAfter = 0;
let stuck = 0;
let others = 0;
let othersMoved = 0;
for (const [round, after] of rounds) {
  const flipped = new Set(Object.keys(FLIPS[round] ?? {}));
  for (const id of flipped) {
    const was = base.get(id);
    const now = after.get(id);
    if (was === undefined || now === undefined) { lines.push(`${id} MISSING`); continue; }
    const want = was.truth === "defect" ? "passed" : "failed";
    const did = was.verdict !== now.verdict;
    if (did) moved += 1; else stuck += 1;
    if (now.verdict === want) rightAfter += 1;
    lines.push(`${round} ${id.padEnd(13)} ${was.truth.padEnd(7)} ${was.verdict} -> ${now.verdict} ${did ? "moved" : "STUCK"}${now.verdict === want ? " and is right" : ""}`);
  }
  for (const [id, now] of after) {
    if (flipped.has(id)) continue;
    const was = base.get(id);
    if (was === undefined) continue;
    others += 1;
    if (was.verdict !== now.verdict) { othersMoved += 1; lines.push(`${round} ${id.padEnd(13)} OTHER verdict moved ${was.verdict} -> ${now.verdict}`); }
  }
}

console.log(lines.join("\n"));
console.log(JSON.stringify({
  featuresTurnedRound: moved + stuck,
  verdictFollowedTheFeature: `${moved}/${moved + stuck}`,
  rightVerdictAfterTheChange: `${rightAfter}/${moved + stuck}`,
  stuckVerdicts: stuck,
  otherVerdictsMoved: `${othersMoved}/${others}`,
}, null, 1));
