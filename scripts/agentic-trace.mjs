/**
 * Prints an execution trace of ShipCheck's agentic loop, stage by stage, from
 * the real built engine in packages/core. It exists so a claim about what the
 * product "decides" can be checked against what the code actually does, rather
 * than taken on trust.
 *
 *   npm run build && node scripts/agentic-trace.mjs
 *
 * It drives the engine over a fixture page in this process. No network, no
 * browser, no model provider, no cloud. Every number it prints comes from the
 * engine's own return values.
 */

import {
  Coordinator,
  chooseStrategy,
  createCaseRunner,
  deriveIntentFrom,
  extractRequirements,
  observationSignature,
  planTests,
  scoreRequirement,
  validateProposal,
} from "../packages/core/dist/index.js";

const line = (title) => console.log(`\n${"=".repeat(72)}\n${title}\n${"=".repeat(72)}`);

/* ------------------------------------------------------------------ *
 * 1. PRD interpretation
 * ------------------------------------------------------------------ */
line("1. PRD INTERPRETATION  (extract.ts :: extractRequirements)");

const PRD = [
  {
    page: 1,
    sourceId: "prd",
    text: [
      "Courses",
      "1. Delivery is free over US$25.00. Otherwise delivery costs US$4.95.",
      "2. Searching for a course by title shows only courses whose title matches.",
      "3. Sorting by date lists the newest course first.",
      "4. A reply email arrives within one hour of submitting the form.",
      "5. The catalogue is shown once the page has loaded.",
    ].join("\n"),
  },
];

const extracted = extractRequirements(PRD);
console.log(`requirements read: ${extracted.requirements.length}`);
for (const r of extracted.requirements) {
  console.log(
    `  ${r.id}  support=${r.support.padEnd(11)} category=${String(r.category).padEnd(15)} ${r.text}`,
  );
  if (r.support !== "supported") console.log(`       why not: ${r.supportReason}`);
}
console.log("\n  -> DETERMINISTIC. Sentence splitting, marked-item detection and a");
console.log("     keyword table decide this. No model is consulted. An unsupportable");
console.log("     requirement (an email arriving) is excluded here, before planning.");

/* ------------------------------------------------------------------ *
 * 2. Autonomous test planning
 * ------------------------------------------------------------------ */
line("2. TEST PLANNING  (planner.ts :: planTests)");

const supported = extracted.requirements.filter((r) => r.support === "supported");
const plan = planTests({
  requirements: supported,
  categories: [...new Set(supported.map((r) => r.category))],
  viewports: ["desktop"],
});
console.log(`cases generated from ${supported.length} requirements: ${plan.cases.length}`);
for (const c of plan.cases) {
  const target = c.target ? ` target=${c.target.kind}:${c.target.amountPaise ?? "-"}:${c.target.comparison ?? "-"}` : "";
  console.log(`  ${c.id.padEnd(6)} ${c.type.padEnd(9)} ${c.title}${target}`);
}
console.log("\n  -> DETERMINISTIC. Each requirement yields a positive case, plus a");
console.log("     boundary case per numeric threshold found in its own text, plus a");
console.log("     negative case where the wording implies one. The plan is a");
console.log("     function of the document; it is not searched for or sampled.");

/* ------------------------------------------------------------------ *
 * 3. Intent resolution — requirement to a capability
 * ------------------------------------------------------------------ */
line("3. INTENT RESOLUTION  (intents.ts :: deriveIntentFrom)");

// An intent is read from the requirement AND the case that came from it, so the
// same requirement checked at a phone's width is still the same capability.
for (const c of plan.cases) {
  const r = supported.find((entry) => c.requirementIds.includes(entry.id));
  if (r === undefined) continue;
  const text = `${r.text}. ${r.expected}`;
  const d = deriveIntentFrom(r, c, text);
  console.log(
    `  ${c.id.padEnd(6)} (${r.id})  intent=${String(d.intent ?? "NONE").padEnd(18)} ` +
      `confidence=${String(d.confidence).padEnd(5)} subject=${String(d.subject ?? "-")}`,
  );
  if (d.intent === null) console.log(`          reason: ${d.reason}`);
}
console.log("\n  -> DETERMINISTIC. An ordered table of regular expressions over the");
console.log("     requirement's own words. `null` here is what makes a case");
console.log("     unchecked before the browser is ever opened — the engine refuses");
console.log("     to guess what it was asked to do.");

/* ------------------------------------------------------------------ *
 * 4. Observation, action selection, failure diagnosis, recovery
 * ------------------------------------------------------------------ */
line("4. OBSERVE / ACT / DIAGNOSE / RECOVER  (case-runner.ts :: attempt, chooseStrategy)");

/** A page that shows nothing the requirement asks for, so every pass must fail. */
class BlankPage {
  kind = "demo-dom";
  async open() {}
  async close() {}
  async reset() {}
  async measureOverflow() {
    return { horizontalOverflowPx: 0 };
  }
  async captureMasked() {
    return { unavailableReason: "no screenshot in this fixture" };
  }
  async settle(options = {}) {
    return { settled: true, waitedMs: Math.min(50, options.timeoutMs ?? 50), reason: "stable" };
  }
  async observe() {
    return {
      origin: "http://fixture.test/",
      viewport: "desktop",
      roles: [],
      controls: [],
      visibleText: "Fixture\nAn unrelated page",
      amountsPaise: [],
      pageState: "Fixture",
      observedAt: new Date().toISOString(),
      busy: false,
      documentState: "complete",
      headings: ["Fixture"],
      messages: [],
      disabledControls: [],
      cards: [],
      currencyMarks: ["$"],
    };
  }
  async click(target) {
    return { ok: false, refusal: "target_not_found", detail: `No control named "${target.name}"` };
  }
  async fill() {
    return { ok: true, observation: await this.observe() };
  }
  async selectOption() {
    return { ok: true, observation: await this.observe() };
  }
}

const page = new BlankPage();
const rank = async (query, items, key) =>
  items.map((item) => ({
    item,
    score: key(item).toLowerCase().includes((query.toLowerCase().split(" ")[0] ?? "")) ? 0.9 : 0.1,
    tied: false,
  }));

const requirement = {
  id: "R99",
  sourceSpans: [{ page: 1, sourceId: "s", text: 'The "Nothing Here" notice is visible on the page.' }],
  text: 'The "Nothing Here" notice is visible on the page',
  feature: "Page",
  category: "functional",
  precondition: "",
  expected: "The notice is on the page.",
  constraints: [],
  assumptions: [],
  support: "supported",
  supportReason: "",
  mandatory: false,
  selected: true,
};
const subject = {
  id: "TC-R99",
  requirementIds: ["R99"],
  title: "The notice is visible",
  type: "positive",
  category: "functional",
  viewport: "desktop",
  preconditions: [],
  allowedSteps: [],
  expectedOutcome: "The notice is visible",
  selected: true,
  source: "approved",
};

const runner = createCaseRunner({
  adapter: page,
  requirements: [requirement],
  rank,
  origin: "http://fixture.test/",
  evidenceTrust: "trusted",
  policy: {
    approvedOrigin: "http://fixture.test/",
    allowedActions: ["observe", "fill_field", "add_to_cart"],
  },
});

// Drive the REAL coordinator, so the trace shows the loop the product runs:
// an initial pass, up to two recoveries while interaction keeps failing, and —
// for a mismatch — a confirmation replay from a clean state.
const events = [];
const coordinator = new Coordinator({
  runId: "trace",
  envelope: {
    projectId: "trace",
    revision: 1,
    approvedOrigin: "http://fixture.test/",
    caseIds: [subject.id],
    viewports: ["desktop"],
    allowedActions: ["observe", "fill_field", "add_to_cart"],
    maxInitialCases: 20,
    maxAdaptiveCases: 5,
    maxTotalCases: 25,
    caseTimeLimitMs: 60_000,
    runTimeLimitMs: 900_000,
  },
  cases: [subject],
  runner,
  emit: (event) => events.push(event),
});

const snapshot = await coordinator.run();

console.log("what the coordinator emitted, in order:\n");
for (const event of events) {
  console.log(`  [${String(event.kind ?? "-").padEnd(11)}] attempt=${String(event.attempt ?? "-")}  ${event.detail ?? ""}`);
}

const outcome = snapshot.outcomes[0];
console.log(`\nverdict: status=${outcome?.status}  confirmed=${String(outcome?.confirmed)}  retries=${String(outcome?.retries)}`);
console.log(`explanation: ${outcome?.explanation}`);
console.log("\nattempt history the report will show:");
for (const a of outcome?.attempts ?? []) {
  console.log(`  attempt ${a.attempt} (${a.kind}): ${a.strategy}`);
}

console.log("\n  -> ADAPTIVE, BUT DETERMINISTIC, AND EVIDENCE-GATED.");
console.log("     The loop retries only while interaction itself fails, and picks a");
console.log("     different approach each time via chooseStrategy(). A MISMATCH is");
console.log("     not retried as a failure — it is REPLAYED from a clean state, and");
console.log("     is only reported as a defect if the same observation appears");
console.log("     again. Otherwise it is recorded unchecked, never as a defect.");
console.log("     No model is consulted anywhere in this decision.");

/* ------------------------------------------------------------------ *
 * 5. The strategy table itself
 * ------------------------------------------------------------------ */
line("5. THE RECOVERY POLICY, READ DIRECTLY  (case-runner.ts :: chooseStrategy)");

const memory = { tried: [], progress: [], signature: null, lastCode: null };
for (const code of ["CONTROL_NOT_FOUND", "EMPTY_CATALOGUE", "PAGE_LOAD_TIMEOUT", "UNSUPPORTED_INTENT"]) {
  const m = { ...memory, tried: [], lastCode: code };
  const first = chooseStrategy(m, 1);
  m.tried.push(first.label);
  const second = chooseStrategy(m, 2);
  console.log(`  after ${code.padEnd(20)} -> 1st: ${first.kind.padEnd(22)} 2nd: ${second.kind}`);
}
console.log("\n  signature of the fixture page:", observationSignature(await page.observe()));
console.log("\n  -> A LOOKUP TABLE. Every branch is readable in strategiesFor().");

/* ------------------------------------------------------------------ *
 * 6. Where a model may and may not speak
 * ------------------------------------------------------------------ */
line("6. THE MODEL BOUNDARY  (intents.ts :: validateProposal)");

const observation = await page.observe();
const withControl = {
  ...observation,
  roles: [{ role: "button", name: "Show notice" }],
  controls: [],
};
const context = {
  permitted: ["locate_content", "navigate"],
  policy: {
    approvedOrigin: "http://fixture.test/",
    allowedActions: ["observe", "open_product", "capture_evidence"],
  },
  observation: withControl,
  actionsLeft: 10,
  timeLeftMs: 20_000,
  // The approved requirement, in the approver's own words. A proposal about
  // anything else on the page is refused however well formed it is.
  objective: 'The "Show notice" link opens the notice',
};

const trials = [
  ["names a control the page really has", { intent: "navigate", controls: ["Show notice"], subject: "notice" }],
  ["invents a control", { intent: "navigate", controls: ["Magic button"], subject: "notice" }],
  ["asks for a capability not permitted", { intent: "search_content", controls: [], subject: "notice" }],
  ["smuggles a verdict alongside a valid step", { intent: "navigate", controls: ["Show notice"], subject: "notice", verdict: "passed", status: "failed" }],
  ["is not even the right shape", { nonsense: true }],
];
for (const [what, raw] of trials) {
  const verdict = validateProposal(raw, context);
  console.log(`  ${what.padEnd(42)} accepted=${String(verdict.accepted).padEnd(5)}`);
  if (!verdict.accepted) console.log(`      refused because: ${verdict.reason}`);
  else {
    // What actually survives validation is the whole of what the engine will
    // act on. Anything the model added beyond the schema is simply not here.
    console.log(`      what survives: ${JSON.stringify(verdict.proposal ?? verdict)}`);
  }
}
console.log("\n  -> THE ONLY GENUINELY NON-DETERMINISTIC INPUT, AND IT IS FENCED.");
console.log("     A model may propose which permitted capability to try next. It is");
console.log("     checked against the budget, the approved origin, the schema, the");
console.log("     permitted capabilities, the approved action list, the plan's own");
console.log("     steps, the controls actually on the page, and the requirement's");
console.log("     own subject. A refused proposal changes nothing: the");
console.log("     deterministic path runs regardless.");
console.log("");
console.log("     On verdicts, note the mechanism precisely. A smuggled");
console.log("     \"verdict\"/\"status\" field does not cause a REFUSAL — the schema");
console.log("     strips it, and what survives validation carries no verdict at");
console.log("     all. The model cannot set one because no code path reads a");
console.log("     verdict from a proposal: a verdict comes only from compare()");
console.log("     against what the page showed. That is a stronger guarantee");
console.log("     than a refusal rule, but it is a different one, and the");
console.log("     distinction matters when reading this output.");

/* ------------------------------------------------------------------ *
 * 7. Verdict
 * ------------------------------------------------------------------ */
line("7. VERDICT  (scoring.ts :: scoreRequirement)");

const outcomes2 = new Map([
  ["TC-R99", { status: "unchecked", expected: "x", observed: "", explanation: "no control", durationMs: 1, retries: 3, confirmed: false }],
]);
console.log(" ", JSON.stringify(scoreRequirement(requirement, [subject], outcomes2)));
console.log("\n  -> DETERMINISTIC AND CONSERVATIVE. A confirmed failure dominates; a");
console.log("     requirement is satisfied only with at least one real check and no");
console.log("     incomplete coverage. Missing coverage is never credit, and there");
console.log("     is no ship/no-ship verdict anywhere in the product.");

console.log("\n");
