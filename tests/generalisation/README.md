# Generalisation benchmark (Task 7F)

Eight sites in eight industries the engine has never seen, and 104 requirements
written for them. Kept out of `npm test` and the browser suite: a full set takes
many minutes of real browsers.

| Set | Site | Industry | Requirements | Healthy | Defects | Undecidable |
|---|---|---|---|---|---|---|
| diagnostic | hotel | Hospitality | 13 | 5 | 5 | 3 |
| diagnostic | insurance | Insurance | 13 | 6 | 5 | 2 |
| diagnostic | bakery | Food retail | 13 | 7 | 4 | 2 |
| diagnostic | library | Public services | 13 | 6 | 5 | 2 |
| final | carhire | Travel | 13 | 6 | 5 | 2 |
| final | energy | Utilities | 13 | 6 | 5 | 2 |
| final | cinema | Entertainment | 13 | 6 | 5 | 2 |
| final | garden | Home and garden retail | 13 | 6 | 5 | 2 |
| | | | **104** | **48** | **39** | **17** |

Each testable requirement is also tagged with what makes it hard: `dynamic`
(late content, accordions, load more, pages), `misleading` (a plausible wrong
answer sits next to the right one) and `complex` (forms, baskets, filters,
controls held back until a condition is met).

## Order of work, and what is frozen

1. `sites.mjs`, `spec.mjs` written from scratch, one switch per feature.
2. `oracle.mjs` proves, with plain Playwright and no ShipCheck code, that every
   feature is confined to its own page (or its own menu line), that every copy
   loads with no script error, and that each of the 87 testable requirements
   holds or fails in a real browser exactly as `spec.mjs` says, on the copy as
   shipped and on the copy with its feature reversed.
3. `export-expected.mjs` writes `expected.json`; `score-selftest.mjs` proves the
   scorer on made-up results.
4. All of the above, with `score.mjs` and this file, are hashed in
   `FROZEN-SHA256SUMS.txt` and committed **before the engine is run on any of
   these sites**.
5. The diagnostic set is run, its failures diagnosed, and only generic engine
   defects are corrected. The diagnostic set may be re-run as often as needed.
6. The final set is run **once**, after the corrections. Its results are kept as
   they came out. Nothing is tuned after it.

After the freeze, nothing listed in `FROZEN-SHA256SUMS.txt` may change. A mistake
found in the benchmark is recorded as an erratum next to the score, not edited.
`run.mjs` is the harness, not the measure, and is not frozen: a harness fault
found on the diagnostic set may be fixed, and is recorded if it is.

## Decided before the first run

- A requirement is failed if any of its cases failed, passed if it has cases and
  all of them passed, otherwise unchecked.
- Ambiguous and unsupported requirements are right only when left unchecked.
- False positives are counted over healthy requirements, false passes over
  defects.
- Reversal sensitivity: each testable requirement's feature is reversed on its
  own copy of the site, and only that requirement's cases are run there. The
  verdict "follows" when both copies get the right verdict.
- Recovery is counted per case from the engine's own attempt history and kept
  apart from confirmation replays, plain retries and safe stops (see the header
  of `score.mjs`).
- No provider is called. No budget, time limit or frozen expectation is changed.
- The author of the benchmark also works on the engine. The oracle and the
  freeze limit that bias; they do not remove it.

## Commands

    node tests/generalisation/oracle.mjs --json /tmp/oracle.json
    node tests/generalisation/score-selftest.mjs
    npm run build
    node --experimental-strip-types tests/generalisation/run.mjs /tmp/gen-diag diagnostic
    node tests/generalisation/score.mjs /tmp/gen-diag diagnostic --wrong
