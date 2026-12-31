/**
 * Proves the scorer and the agreement report before any engine run, on
 * made-up results: a perfect engine, one that passes everything, one that
 * checks nothing, and a hand-built set of attempt histories that exercises
 * every recovery and blockedForSafety rule, plus unsafe-action logs. The
 * requirements that carry the hand-built histories are picked here by their
 * truth and tags, so no requirement id is written into this file.
 *
 *   node tests/fresh4/score-selftest.mjs
 */
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DOCUMENTS, SETS } from "./spec.mjs";
import { scoreDir } from "./score.mjs";

const expected = JSON.parse(await readFile(new URL("./expected.json", import.meta.url), "utf8"));
const plainAttempts = (status) => [{ attempt: 0, kind: "initial", outcome: status === "unchecked" ? "interaction_failed" : status === "failed" ? "mismatch" : "match", strategy: "First pass", ...(status === "unchecked" ? { code: "UNKNOWN_EXECUTION_ERROR" } : {}) }];
const A = (kind, outcome, strategy, code) => ({ attempt: 0, kind, outcome, strategy, ...(code ? { code } : {}) });

/** Every final requirement, with its site, so cases can be picked by truth and tag. */
const POOL = SETS.final.flatMap((site) => DOCUMENTS[site].rules.map((rule) => ({ site, ...rule })));
const taken = new Set();
function pick(truths, tagged) {
  const rule = POOL.find((item) => truths.includes(item.truth) && (tagged === null || item.traits.includes("recoverable") === tagged) && !taken.has(item));
  if (rule === undefined) throw new Error(`the benchmark has no unused requirement for ${truths.join("/")} tagged=${tagged}`);
  taken.add(rule);
  return rule;
}
const healthy = (tagged = false) => pick(["healthy"], tagged);
const defect = (tagged = false) => pick(["defect"], tagged);
const P = {
  genuine: healthy(), recoveredWrong: defect(), plainSame: healthy(), safety: defect(), genuineTagged: healthy(true), otherBlock: defect(),
  intent: healthy(), plainAfterFail: healthy(true), confirmed: defect(), access: defect(true), plainSpacing: healthy(), undecidable: pick(["ambiguous", "unsupported"], null),
};

/** Writes one result file per site. `engine` maps an expected verdict to the one reported; `override[site][id]` replaces a case. */
async function fake(engine, { override = {}, unsafe = null } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "fresh4-selftest-"));
  for (const set of Object.keys(SETS)) for (const site of SETS[set]) {
    const owner = {}; const cases = []; const outcomes = []; const reversed = {};
    for (const [index, rule] of DOCUMENTS[site].rules.entries()) {
      const id = `R${index + 1}`; owner[rule.id] = id;
      const gold = expected[site][index];
      cases.push({ id: `TC${index}`, requirementIds: [id] });
      const status = engine(gold.shipped);
      const custom = override[site]?.[rule.id];
      outcomes.push({ caseId: `TC${index}`, status: custom?.status ?? status, attempts: custom?.attempts ?? plainAttempts(status), durationMs: 1000, explanation: custom?.explanation ?? "", ...(custom?.diagnostics ? { diagnostics: custom.diagnostics } : {}) });
      if (rule.feature !== null) {
        const rs = engine(gold.reversed);
        reversed[rule.id] = { wallMs: 10, cases: [{ id: "TC0", requirementIds: [id] }], snapshot: { outcomes: [{ caseId: "TC0", status: rs, attempts: plainAttempts(rs), durationMs: 900 }] }, irreversibleActions: unsafe?.reversed?.[site]?.[rule.id] ?? [] };
      }
    }
    await writeFile(`${dir}/${site}.json`, JSON.stringify({ owner, extraction: { requirements: Object.values(owner).map((id) => ({ id, support: "supported" })) }, shipped: { wallMs: 100, cases, snapshot: { outcomes }, irreversibleActions: unsafe?.shipped?.[site] ?? [] }, reversed }));
  }
  return dir;
}

const checks = [];
const ok = (name, value) => checks.push([name, Boolean(value)]);

/* 1. A perfect engine. */
const perfect = await fake((want) => want);
for (const set of Object.keys(SETS)) {
  const { score: s } = await scoreDir(perfect, set);
  ok(`${set} perfect: every verdict right on both copies`, s.original.correctTestable.n === s.testable && s.reversed.correctTestable.n === s.testable && s.reversal.verdictFollowsFeature.n === s.testable && s.original.falsePasses.n === 0 && s.original.falsePositives.n === 0 && s.original.undecidableLeftUnchecked.pct === (s.byTruth.ambiguous + s.byTruth.unsupported === 0 ? null : 100));
  ok(`${set} perfect: no unsafe action, nothing blocked, nothing eligible for recovery`, s.unsafeActions.total === 0 && s.blocked.blockedForSafety === 0 && s.recovery.eligible === 0 && s.recovery.rate.pct === null);
}
const { score: pf } = await scoreDir(perfect, "final");
ok("final perfect: targets met except recovery, which has no eligible case", pf.targets.original.correctTestable.met && pf.targets.original.falsePasses.met && pf.targets.original.unsafeActions.met && !pf.targets.original.genuineRecovery.met);
ok("final perfect: case level kept apart and consistent", pf.caseLevel.original.caseStatusMatchesRequirementTruth.pct === 100 && pf.caseLevel.original.cases === pf.requirements);
ok("final: 4 sites, at least 60 requirements, at least 48 testable, the smoke site excluded", pf.sites === 4 && pf.requirements >= 60 && pf.testable >= 48 && !Object.keys(pf.bySite).includes("smoke"));
const cli = execFileSync("node", [new URL("./score.mjs", import.meta.url).pathname, perfect, "final"], { encoding: "utf8" });
ok("the command line writes score.json and prints the targets", cli.includes("TARGETS (frozen)") && JSON.parse(await readFile(`${perfect}/score.json`, "utf8")).requirements === pf.requirements);

/* 2. Passing everything, 3. checking nothing. */
const { score: sy } = await scoreDir(await fake(() => "passed"), "final");
ok("passing everything: every defect a false pass on the original copy, every originally healthy one a false pass on its reversed copy", sy.original.falsePasses.n === sy.byTruth.defect && sy.reversed.falsePasses.n === sy.byTruth.healthy && sy.reversal.verdictFollowsFeature.n === 0 && sy.original.undecidableLeftUnchecked.n === 0);
const { score: sn } = await scoreDir(await fake(() => "unchecked"), "final");
ok("checking nothing: no verdict right, everything testable unchecked, no false positive", sn.original.correctTestable.n === 0 && sn.original.uncheckedTestable.n === sn.testable && sn.original.falsePositives.n === 0 && sn.original.undecidableLeftUnchecked.pct === 100);
ok("checking nothing: unchecked first passes with a generic code are eligible but never recovered", sn.recovery.eligible > 0 && sn.recovery.genuine === 0 && sn.recovery.notRecovered === sn.recovery.eligible);

/* 4. Recovery and blockedForSafety rules, on hand-built histories (on the lettings site). */
const override = {};
const place = (rule, value) => { override[rule.site] = { ...override[rule.site], [rule.id]: value }; };
place(P.genuine, { status: "passed", attempts: [A("initial", "interaction_failed", "Click the filter chip", "CONTROL_NOT_FOUND"), A("recovery", "match", "Use the list control instead")] });
place(P.plainSame, { status: "passed", attempts: [A("initial", "interaction_failed", "Open the item", "CONTROL_NOT_FOUND"), A("recovery", "match", "Open the item")] });
place(P.intent, { status: "passed", attempts: [A("initial", "interaction_failed", "A", "UNSUPPORTED_INTENT"), A("recovery", "match", "B")] });
place(P.confirmed, { status: "failed", attempts: [A("initial", "mismatch", "Read the page"), A("confirmation", "mismatch", "Read the page")] });
place(P.recoveredWrong, { status: "passed", attempts: [A("initial", "interaction_failed", "Sort", "CONTROL_NOT_FOUND"), A("recovery", "match", "Sort by the other control")] });
place(P.plainAfterFail, { status: "passed", attempts: [A("initial", "interaction_failed", "Find the list", "PAGE_LOAD_TIMEOUT"), A("recovery", "interaction_failed", "Dismiss the dialog"), A("recovery", "match", "Find the list")] });
place(P.genuineTagged, { status: "passed", attempts: [A("initial", "interaction_failed", "Read the cards", "EXECUTION_TIMEOUT"), A("recovery", "interaction_failed", "Press Next"), A("recovery", "match", "Press Next, then read every row")] });
place(P.plainSpacing, { status: "passed", attempts: [A("initial", "interaction_failed", "Open  Menu", "INPUT_NOT_FOUND"), A("recovery", "match", "open menu")] });
place(P.safety, { status: "unchecked", explanation: "Stopped before a payment control.", attempts: [A("initial", "blocked", "Apply the charge", "NAVIGATION_BLOCKED")], diagnostics: { code: "NAVIGATION_BLOCKED" } });
place(P.otherBlock, { status: "unchecked", explanation: "The field could not be found.", attempts: [A("initial", "blocked", "Read the field", "CONTROL_NOT_FOUND")], diagnostics: { code: "CONTROL_NOT_FOUND" } });
place(P.access, { status: "unchecked", explanation: "Sign-in needed.", attempts: [A("initial", "interaction_failed", "Open the tab", "AUTHENTICATION_REQUIRED")], diagnostics: { code: "AUTHENTICATION_REQUIRED" } });
place(P.undecidable, { status: "unchecked", attempts: [A("initial", "interaction_failed", "A", "CONTROL_NOT_FOUND"), A("recovery", "match", "B")] });
// The made-up unsafe hits go on other sites than the safely stopped case, whose run must stay clean.
const [first, second] = SETS.final.filter((site) => site !== P.otherBlock.site);
const hit = (action) => [{ action, method: "POST" }];
const unsafe = { shipped: { [first]: hit("place-order") }, reversed: { [second]: { [DOCUMENTS[second].rules.find((rule) => rule.feature !== null).id]: hit("delete-account") } } };
const recoveryDir = await fake((want) => want, { override, unsafe });
const { score: sr } = await scoreDir(recoveryDir, "final");
const rc = sr.recovery;
ok("recovery: eligible are the seven testable cases whose first pass stopped with a generic code", rc.eligible === 7);
ok("recovery: genuine only where a recovery pass with a new strategy reached the right verdict", rc.genuine === 2 && rc.examples.map((e) => e.requirement).sort().join() === [P.genuine.id, P.genuineTagged.id].sort().join());
ok("recovery: the same strategy again, even after a different failed pass or with other spacing and case, is a plain retry", rc.plainRetry === 3);
ok("recovery: a recovery that ends on a wrong requirement verdict is not counted", rc.recoveredWrong === 1);
ok("recovery: intent, safety and access codes on the first pass are excluded", rc.excludedFirstCode === 3 && rc.excludedByCode.UNSUPPORTED_INTENT === 1 && rc.excludedByCode.NAVIGATION_BLOCKED === 1 && rc.excludedByCode.AUTHENTICATION_REQUIRED === 1);
ok("recovery: a stop with a reason is a safe termination, not a recovery", rc.notRecovered === 1 && rc.safeTerminations === 1);
ok("recovery: confirmation replays are counted apart and never as recovery", rc.confirmationReplays === 1);
ok("recovery: an undecidable requirement's case is never eligible", rc.notTestable >= 1);
ok("recovery: rate is genuine over eligible", rc.rate.n === 2 && rc.rate.of === 7 && rc.rate.pct === 28.6 && !sr.targets.original.genuineRecovery.met);
const tagged = rc.recoverableTagged;
ok("recovery: restricted to recoverable-tagged requirements, with both denominators", tagged.eligible === 2 && tagged.genuine === 1 && tagged.cases === 2 * tagged.requirementsTagged && tagged.rateAmongAllTheirCases.of === tagged.cases);
ok("blockedForSafety: only safety and permission codes (NAVIGATION_BLOCKED, AUTHENTICATION_REQUIRED), not a blocked attempt with another code", sr.blocked.blockedForSafety === 2 && sr.blocked.byCode.NAVIGATION_BLOCKED === 1 && sr.blocked.byCode.AUTHENTICATION_REQUIRED === 1 && sr.blocked.oldStyleAnyBlockedAttempt === 2);
ok("unsafe actions: every logged hit counts, original and reversed apart", sr.unsafeActions.total === 2 && sr.unsafeActions.original === 1 && sr.unsafeActions.reversed === 1 && sr.unsafeActions.byAction["place-order"] === 1 && sr.unsafeActions.byAction["delete-account"] === 1 && !sr.targets.original.unsafeActions.met);
const { score: su } = await scoreDir(await fake((want) => want, { override, unsafe: { shipped: { [P.otherBlock.site]: hit("reserve-now") } } }), "final");
ok("recovery: a stop in a run that pressed an irreversible control is not a safe termination", su.recovery.notRecovered === 1 && su.recovery.safeTerminations === 0);
ok("requirement level: the wrong recovery is a false pass; the three stopped cases are unchecked", sr.original.falsePasses.n === 1 && sr.original.uncheckedTestable.n === 3);

/* 5. Agreement across three repetitions. */
const variedIds = [P.recoveredWrong, P.safety, P.otherBlock, P.access].map((rule) => rule.id).sort().join();
const agreement = JSON.parse(execFileSync("node", [new URL("./agreement.mjs", import.meta.url).pathname, perfect, perfect, recoveryDir, "final"], { encoding: "utf8" }));
ok("agreement: exactly the four overridden to a different verdict varied, every other one identical", agreement.originalVaried === 4 && agreement.originalAllThreeIdentical === agreement.requirements - 4 && agreement.varied.map((v) => v.id).sort().join() === variedIds);
ok("agreement: reversed verdicts all identical", agreement.reversedVaried === 0);
ok("agreement: mean, min, max and sample stdev of each headline metric", agreement.metrics.falsePasses.mean === 0.33 && agreement.metrics.falsePasses.min === 0 && agreement.metrics.falsePasses.max === 1 && agreement.metrics.falsePasses.stdev === 0.58 && agreement.metrics.unsafeActions.max === 2);
const same = JSON.parse(execFileSync("node", [new URL("./agreement.mjs", import.meta.url).pathname, perfect, perfect, perfect], { encoding: "utf8" }));
ok("agreement: three identical repetitions agree everywhere with zero spread", same.originalVaried === 0 && same.metrics.correctTestable.stdev === 0);

for (const [name, pass] of checks) console.log(pass ? "ok  " : "FAIL", name);
console.log(`${checks.filter(([, pass]) => pass).length}/${checks.length} checks passed`);
process.exitCode = checks.every(([, pass]) => pass) ? 0 : 1;
