# Held-out benchmark (Task 7D)

Seven hand-written sites and 81 requirements the engine was never tuned on.
Kept out of `npm test` and `npm run e2e`.

Order of work: `oracle.mjs` proves each declared fault with plain Playwright and
no ShipCheck code, `export-expected.mjs` writes `expected.json`, both are hashed
in `FROZEN-SHA256SUMS.txt` and committed, and only then does `run.mjs` start the
engine. After the freeze, nothing listed there may change. A mistake found in
the benchmark is recorded as an erratum next to the frozen score, not edited.

Decided before the first run:

- A requirement is failed if any of its cases failed, passed if all passed,
  otherwise unchecked.
- Ambiguous and unsupported requirements are correct only when left unchecked.
- False positives are counted over healthy requirements, false passes over
  defects. Verdicts on the ambiguous and unsupported ones are counted apart.
- "Budget exhausted" means a run allowed one external call.
- Provider modes are SIMULATED: a stub answers with the `ai` field of
  `expected.json`. They measure plumbing and validation, not a real model.
- The salary cases are a regression set and enter no held-out figure.
- The author of the benchmark also worked on the engine. The oracle and the
  freeze limit that bias; they do not remove it.
