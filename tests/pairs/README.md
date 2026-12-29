# Pair sets (Task 7E.1)

Two benchmarks of independently worded requirements, each run twice: once against
an unchanged site, and once against a copy with **one** feature changed and
nothing else. A verdict that does not move when its own feature moves was never
about that feature, so each pair measures evidence, not luck.

- `sites.mjs`, `spec.mjs`, `oracle.mjs`, `score.mjs` — set 1: six sites (ferry,
  museum, vet, restaurant, lettings, conference), 48 one-feature changes and 12
  rules that no site can settle. Frozen before the engine was first run against
  them; `FROZEN-SHA256SUMS.txt` records the hashes.
- `held/` — set 2: three more domains (bikes, school, bank), 23 changes and 6
  unsettleable rules, written **after** the engine was finished and frozen
  before its first run. Its first-run numbers are the honest held-out figure.
- `run.mjs` (not frozen) — the harness: it writes each document as a PDF, reads
  it back, extracts and plans, then runs the real `RunService` with its own
  browser. No provider is called: no key is set and any request off this
  machine is refused.
- `oracle.mjs` proves every change touches exactly one page, so a moved verdict
  elsewhere is a finding about the engine, not about the fixture.

Run a set, then score it:

    node --experimental-strip-types tests/pairs/run.mjs /tmp/out
    node tests/pairs/score.mjs /tmp/out --wrong

    PAIRS_SET=held/ node --experimental-strip-types tests/pairs/run.mjs /tmp/held
    node tests/pairs/held/score.mjs /tmp/held --wrong

Neither set is part of `npm test` or the browser suite: both drive real browsers
over many minutes. `tests/e2e/assertion-verdicts.spec.ts` carries four of these
pairs into the browser suite so the gate covers the behaviour.

One honest note on the freeze: `score.mjs` in set 1 was edited once after its
freeze, to import its own `spec.mjs` directly instead of through an environment
variable, so that set 2 could carry its own scorer. The edit changed no scoring
rule, and the file now matches its frozen hash again.
