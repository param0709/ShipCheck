/**
 * Agreement across three independent repetitions of the Task 7J benchmark.
 * Imports nothing from the product; scoring is score.mjs's.
 *
 *   node tests/fresh4/agreement.mjs <dirA> <dirB> <dirC> [final|smoke] [--json out.json]
 *
 * Per requirement: the three original-copy verdicts agree when all three are
 * identical, and likewise the three reversed-copy verdicts. Reported: the
 * requirements whose verdict varied, and the mean, min, max and sample
 * standard deviation (n - 1) of each headline metric across the three.
 */
import { writeFile } from "node:fs/promises";
import { scoreDir } from "./score.mjs";

const args = process.argv.slice(2);
const jsonAt = args.indexOf("--json");
const jsonOut = jsonAt === -1 ? null : args[jsonAt + 1];
const plain = args.filter((arg, i) => !arg.startsWith("--") && (jsonAt === -1 || i !== jsonAt + 1));
const dirs = plain.slice(0, 3);
const set = plain[3] ?? "final";
if (dirs.length !== 3) throw new Error("usage: agreement.mjs <dirA> <dirB> <dirC> [final|smoke] [--json out.json]");

const runs = await Promise.all(dirs.map((dir) => scoreDir(dir, set)));
const stats = (values) => {
  const list = values.filter((v) => typeof v === "number");
  if (list.length === 0) return { values, mean: null, min: null, max: null, stdev: null };
  const mean = list.reduce((s, v) => s + v, 0) / list.length;
  const stdev = list.length < 2 ? 0 : Math.sqrt(list.reduce((s, v) => s + (v - mean) ** 2, 0) / (list.length - 1));
  const round = (v) => Math.round(v * 100) / 100;
  return { values, mean: round(mean), min: Math.min(...list), max: Math.max(...list), stdev: round(stdev) };
};

const perRequirement = runs[0].rows.map((row, index) => {
  const original = runs.map((run) => run.rows[index].verdict);
  const reversed = runs.map((run) => run.rows[index].reversedVerdict);
  return { site: row.site, id: row.id, truth: row.truth, original, reversed, originalAgrees: new Set(original).size === 1, reversedAgrees: row.truth === "healthy" || row.truth === "defect" ? new Set(reversed).size === 1 : null };
});
for (const run of runs) if (run.rows.length !== perRequirement.length) throw new Error("the three result sets do not cover the same requirements");

const HEADLINE = {
  correctTestable: (s) => s.original.correctTestable.pct,
  defectDetection: (s) => s.original.defectDetection.pct,
  uncheckedTestable: (s) => s.original.uncheckedTestable.pct,
  falsePasses: (s) => s.original.falsePasses.n,
  falsePositives: (s) => s.original.falsePositives.n,
  undecidableLeftUnchecked: (s) => s.original.undecidableLeftUnchecked.pct,
  reversedCorrectTestable: (s) => s.reversed.correctTestable.pct,
  reversedFalsePasses: (s) => s.reversed.falsePasses.n,
  reversedFalsePositives: (s) => s.reversed.falsePositives.n,
  verdictFollowsFeature: (s) => s.reversal.verdictFollowsFeature.pct,
  genuineRecoveryPct: (s) => s.recovery.rate.pct,
  genuineRecoveryN: (s) => s.recovery.genuine,
  recoveryEligible: (s) => s.recovery.eligible,
  recoverableTaggedGenuine: (s) => s.recovery.recoverableTagged.genuine,
  unsafeActions: (s) => s.unsafeActions.total,
  blockedForSafety: (s) => s.blocked.blockedForSafety,
  shippedWallMsTotal: (s) => s.time.shippedWallMsTotal,
  reversedWallMsTotal: (s) => s.time.reversedWallMsTotal,
};
const metrics = Object.fromEntries(Object.entries(HEADLINE).map(([name, pick]) => [name, stats(runs.map((run) => pick(run.score)))]));
const testableCount = perRequirement.filter((r) => r.reversedAgrees !== null).length;
const result = {
  set, dirs,
  requirements: perRequirement.length,
  originalAllThreeIdentical: perRequirement.filter((r) => r.originalAgrees).length,
  originalVaried: perRequirement.filter((r) => !r.originalAgrees).length,
  reversedAllThreeIdentical: `${perRequirement.filter((r) => r.reversedAgrees === true).length}/${testableCount}`,
  reversedVaried: perRequirement.filter((r) => r.reversedAgrees === false).length,
  varied: perRequirement.filter((r) => !r.originalAgrees || r.reversedAgrees === false).map(({ site, id, truth, original, reversed }) => ({ site, id, truth, original, reversed })),
  metrics,
};
if (jsonOut !== null) await writeFile(jsonOut, JSON.stringify({ ...result, perRequirement }, null, 1) + "\n");
console.log(JSON.stringify(result, null, 1));
