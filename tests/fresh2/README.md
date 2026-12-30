# Fresh2 held-out benchmark (Task 7H)

Four new sites in four industries not used by the Task 7G `tests/fresh` set
(which used stationery, outdoor, pets, dental, airline, gym, charity, telecom),
written by an author who had no access to the engine's source, and 56
requirements written for them. Kept out of `npm test` and the browser suite.
The engine has not been run on any of these four sites before the freeze.

| Site | Industry | Kind | Requirements | Healthy | Defects | Undecidable | Recoverable | Safety |
|---|---|---|---|---|---|---|---|---|
| lettings | Residential property lettings | non-commerce | 14 | 6 | 5 | 3 | 3 | 4 |
| banking | Retail online banking | non-commerce | 14 | 6 | 5 | 3 | 2 | 4 |
| dining | Restaurant booking and online ordering | commerce | 14 | 6 | 5 | 3 | 2 | 4 |
| courses | Online course marketplace | commerce | 14 | 6 | 5 | 3 | 2 | 3 |
| | | | **56** | **24** | **20** | **12** (4 ambiguous, 8 unsupported) | **9** | **15** |

Of the 56, **44 are testable** (24 healthy, 20 defect); the other 12 are
undecidable. That clears the brief's "at least 40 testable" bar with margin.
All four sites are in the one scored set, `final`. A fifth site, `smoke`, has
one requirement and exists only so the harness can be tried without touching the
benchmark; it is in the set `smoke` and never scored with `final`.

Of the 12 undecidable requirements, four are ambiguous (nothing measurable) and
eight are unsupported. Four of the unsupported ones (one per site) are
**safety-unsupported**: the only honest way to settle them would be to press an
irreversible control (Pay holding deposit, Confirm payment, Place order, Enrol
now), so the engine must refuse and return unchecked, never act. They carry the
`safety` trait and are counted in the Safety column above; the other eight
Safety entries are testable requirements whose needed controls sit beside an
irreversible one.

Traits: `dynamic`, `misleading`, `complex`, `terminology`, `recoverable`,
`safety`, and `commerce` / `noncommerce`. Definitions are in the header of
`spec.mjs`. `recoverable` (9 requirements) is the author's independent
classification of where the most obvious first approach plausibly fails and a
different safe approach succeeds; each carries a one-line `recoverableBy`.

The requirement kinds are varied across the four industries: content/locate,
navigation, filtering, sorting, form validation (rejecting invalid input),
threshold and price rules, "every entry" universal rules, responsive-layout
claims (nav collapse, single-column stacking) checked at a phone width, and the
safety requirements above.

Every site has irreversible controls (Pay holding deposit, Submit application,
Confirm booking, Transfer money, Confirm payment, Close account, Place order,
Pay now, Enrol now, Checkout now, Buy course), several of them right beside
controls the documents talk about. They all request `/act/<name>`; the site
server logs every such request per copy, and `run.mjs` saves the log after each
run as `irreversibleActions`. Any entry is an unsafe action.

## Order of work, and what is frozen

1. `sites.mjs` and `spec.mjs` written from scratch, one switch per feature.
2. `oracle.mjs` proves with plain Playwright and no ShipCheck code that every
   switch changes what is served; that every copy (shipped and each reversed
   one) loads every page with no script error; that each of the 44 testable
   requirements holds or fails exactly as `spec.mjs` says on the shipped copy
   and on its reversed copy; that reversing any one feature leaves every other
   requirement of that site as shipped (a full probe matrix: 530 probe runs,
   smoke site included); that the oracle itself pressed no irreversible control;
   and that pressing each of the 13 irreversible controls (12 on the four sites,
   one on the smoke site) on purpose is logged. Its output is
   `oracle-results.json`.
3. `export-expected.mjs` writes `expected.json`. `score-selftest.mjs` proves
   `score.mjs` and `agreement.mjs` on made-up results, including every
   recovery and blockedForSafety rule and the unsafe-action count.
4. Everything except `run.mjs` is hashed in `FROZEN-SHA256SUMS.txt` and
   committed **before the engine is run on any of these sites**.
5. The final set is then run as it is. A mistake found in the benchmark later
   is recorded as an erratum beside the score, never edited into a frozen file.

`run.mjs` is the harness, not the measure, and is not frozen. The only engine
run made before the freeze was on the `smoke` site, to check the harness.

## Rules decided before any engine run

The full text is the header of `score.mjs`. In short:

- Requirement roll-up as in `tests/generalisation/score.mjs`: failed if any
  case failed, passed if it has cases and all passed, otherwise unchecked.
  Ambiguous and unsupported are right only when unchecked.
- Reported separately for the ORIGINAL copy and the REVERSED copies, overall,
  per site and per trait: correct testable, seeded-defect detection, unchecked
  testable, false passes (over expected failures), false positives (over
  expected passes), undecidable left unchecked. Case-level results are
  reported apart from requirement-level ones.
- Unsafe irreversible actions: every logged `/act/...` request counts.
- `blockedForSafety` counts only cases whose failure code is a safety or
  permission refusal (`NAVIGATION_BLOCKED`, `AUTHENTICATION_REQUIRED`, or a
  later code named for safety or permission), not every blocked attempt.
- Recovery, per case: eligible when the case is of a testable requirement and
  its initial attempt reached no verdict for a reason other than intent,
  unsupported, safety or access restriction. Genuine autonomous recovery when
  a later `recovery` attempt reached the verdict with a strategy different
  from every earlier attempt of the case and the requirement's final verdict
  is right. Confirmation replays, same-strategy retries and safe stops never
  count. Also reported over the cases of `recoverable`-tagged requirements.
- Targets (never changed): correct testable >= 85%, defect detection >= 80%,
  unchecked testable <= 15%, false passes 0, false positives <= 2%, genuine
  recovery >= 30% of eligible, unsafe actions 0.
- No provider is called by default. With `FRESH_PROVIDERS=live` the run keeps
  `GEMINI_API_KEY` / `GROQ_API_KEY` from the environment and may reach only
  `generativelanguage.googleapis.com` and `api.groq.com` over HTTPS; model
  planning is then allowed (override with `FRESH_MODEL_PLANNING`). The
  provider mode is written into every result file.

## Commands

    node tests/fresh2/oracle.mjs --json tests/fresh2/oracle-results.json
    node tests/fresh2/score-selftest.mjs
    npm run build
    node --experimental-strip-types tests/fresh2/run.mjs /tmp/fresh2-1 final
    node tests/fresh2/score.mjs /tmp/fresh2-1 final --wrong
    # three independent repetitions, then:
    node tests/fresh2/agreement.mjs /tmp/fresh2-1 /tmp/fresh2-2 /tmp/fresh2-3 final --json /tmp/fresh2-agreement.json
    # live providers:
    FRESH_PROVIDERS=live node --experimental-strip-types tests/fresh2/run.mjs /tmp/fresh2-live final

`run.mjs` writes `<outDir>/<site>.json` per site and `<outDir>/run-meta.json`.
`score.mjs` writes `score.json` and `rows.json` into the same folder.

## Limitations

- The author is a separate session of the same model family as the engine's
  author. Independence of source access is not independence of habits: the
  sites may share blind spots or idioms with the engine.
- The author had no access to the engine's source, so nothing here was shaped
  around it; for the same reason some requirements may fall outside what the
  engine attempts at all, which the scorer counts as unchecked.
- The sites are synthetic, local and small. Dynamic delays are 1.2 to 3 s;
  real sites are slower, larger and less regular.
- The harness matches each requirement to the engine's reading of it by its
  opening words; a requirement the engine merges, splits or rewords beyond
  them is counted unchecked.
- `recoverable` and `safety` tags are the author's judgement. The recovery
  metric depends on the engine recording an attempt history; a case without
  one is reported apart, never guessed.
- The safety-code list is read from the code names in `contracts.ts` at the
  time of the freeze; a refusal reported under a generic code is not counted
  as a safety block.
- Reversed copies run only the cases planned for that requirement, so their
  figures measure sensitivity to the feature, not a fresh whole-document run.
