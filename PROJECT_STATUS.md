# ShipCheck · project status

One running handoff record. Updated at the end of each sprint.

## Sprint checklist

| Sprint | Scope | State |
| --- | --- | --- |
| 01 | Foundation, contracts, feasibility | Done, with two open items below |
| 02 | Public site and design system | Done |
| 03 | VoltCart and sample PRDs | Done |
| 04 | Intake and requirement review | Done |
| 05 | Planning and approval | Done |
| 06 | Chrome runner and action library | Done |
| 07 | Execution coordinator | Done |
| 08 | Results, defects, reruns | Done |
| 09 | Assistant and PDF export | Done |
| 10 | Release | Not started |

## Sprint 01 · observed results

Environment: Linux cloud container (not the macOS Intel target), Node 22.24.0,
npm 10.9.9, Google Chrome at `/usr/bin/google-chrome`, 61 GB free on the volume.
The build was moved from local Codex to Claude Code at the owner's instruction
on 27 December 2026, so the macOS checks in `START_HERE.md` are still pending on
the owner's machine.

Gates run from the repository root, all passing:

| Command | Result |
| --- | --- |
| `npm run typecheck` | Pass. TypeScript 5.9 strict, project references across three workspaces |
| `npm run lint` | Pass. ESLint 9 flat config, no warnings |
| `npm test` | Pass. 19 tests in 6 files |
| `npm run build` | Pass. Public bundle 147.66 kB (47.67 kB gzip) in `apps/web/dist` |
| `npm run test:e2e` | Pass. 4 Playwright specs against installed Chrome |

Feasibility evidence, as required by A01:

- **Real PDF text extraction.** `tests/pdf-extraction.test.ts` builds a one-page
  PDF and reads its text back through `pdfjs-dist`, keeping the page number and
  the wording `Rs 500 or more`. The rupee glyph is not yet proved; a base-14
  font cannot carry it. Sprint 03 proves ₹ end to end with the real sample PRD.
- **Real browser interaction.** `tests/e2e/feasibility.spec.ts` drives installed
  Chrome, clicks a control chosen by accessible role and name, re-observes the
  changed subtotal and captures a JPEG, proving masked-evidence capture works.
- **Measured overflow.** The same spec measures true horizontal overflow at
  390 × 844 rather than inferring it.
- **Arithmetic contracts.** `tests/scoring.test.ts` reproduces all three worked
  examples from `plan/07-Acceptance.md` exactly, including 84.21% and 53.33%.
- **Budget contracts.** `tests/budget.test.ts` enforces 20 initial, 5 adaptive,
  25 total, with each viewport consuming its own slot.
- **Local server guards.** `tests/local-server.test.ts` proves the per-launch
  capability, the loopback origin check and the absence of wildcard CORS.

## Sprint 02 · observed results

The approved public site, the shared components behind it and the workspace
frame. Gates all pass: 19 unit tests and 14 Playwright specs.

- Hero, badge, headline with the blue full stop, both calls to action and the
  e-commerce scope note match `plan/references/01-Home.png`. Compared against a
  screenshot at 1440 × 900.
- Geist and Geist Mono are bundled from npm and served from our own origin.
  The built CSS makes no request to Google Fonts or any other third party.
- The three-tab preview opens on Results, moves with the arrow keys, and carries
  a permanent sample-data label. Its content lives in `site/sample-preview.ts`
  and is imported nowhere else, so marketing state cannot reach a real run.
- Four industry cards, with exactly one marked executable and three marked
  "Reference only · testing unavailable". A test asserts those counts.
- Navigation hides on scroll down, returns on scroll up and on keyboard focus.
- No install command and no GitHub link is rendered, because no real repository
  is configured yet. `VITE_SHIPCHECK_REPO_URL` turns both on once one exists.
- No horizontal overflow at 1440, 1280, 768 or 390 px on any of the four routes.

## Sprint 03 · observed results

VoltCart, the sample documents and the demo adapter foundation. Gates all pass:
41 unit tests in 7 files and 19 Playwright specs.

- Ten synthetic products in two categories, Studio headphones at ₹3,000 and
  Wireless earbuds at ₹1,200, drawn as local SVG in the navy and orange shop
  accent. Real search, category filter, price sorting, product details,
  quantities, cart, coupon, delivery pincode, email validation and a simulated
  confirmation that charges nothing.
- Exactly ten intentional defects, each traceable to one numbered requirement
  in the sample PRD. The gold list lives in `tests/qa/voltcart-gold.ts`, is
  imported by tests alone, and a Playwright spec asserts that no word of it,
  and no query parameter, reveals anything in the shop.
- `VoltCart_Sample_PRD.pdf`: three pages, ten requirements, R03 on page 2 as
  the plan requires. Built by `scripts/build-sample-prds.mjs` with the bundled
  DejaVu Sans, so the rupee sign extracts cleanly through PDF.js. A test reads
  the file back and checks the pages, the amounts and that no defect is named.
- A blank template and three cross-domain reference documents, each marked
  "Testing unavailable".
- `apps/web/src/demo/dom-adapter.ts` implements the shared `BrowserAdapter`
  against a same-origin frame, choosing controls by accessible role and name,
  reading ₹ amounts as paise and measuring real overflow. Masked capture
  reports its reason for being unavailable rather than substituting an image.

## Sprint 04 · observed results

Workspace steps 1 to 3 and the shared PRD intake. Gates all pass: 50 unit tests
in 8 files and 27 Playwright specs.

- `packages/core/src/extract.ts` reads numbered requirements deterministically,
  keeping the page and the original wording. It never invents a threshold: on
  the real sample PDF it records "₹500 or more" as including ₹500 itself, and
  on "a large order" it records the vagueness as an assumption instead.
- A mandatory requirement ShipCheck cannot drive, such as a load test, is
  marked unsupported with the reason and blocks the whole document.
- Requirements past the cap of 15 are listed rather than dropped.
- `apps/web/src/prd/parse-pdf.ts` parses in the browser with a worker served
  from our own origin, checks the real file signature rather than the
  extension, and gives a precise remedy for oversized, scanned, encrypted,
  damaged, empty and non-PDF files. The sample goes through the same parser.
- The session store is in memory only. A spec asserts that localStorage and
  sessionStorage stay empty after a document is parsed and reviewed.
- Editing, adding, deleting and merging all preserve the original IDs and
  source spans; a merge keeps both mappings so the PRD score stays honest.

## Sprint 05 · observed results

Workspace steps 4 and 5, the planner and real semantic ranking. Gates all pass:
64 unit tests in 10 files and 35 Playwright specs.

- `packages/core/src/planner.ts` spreads first coverage across every selected
  requirement before adding depth, so a budget that runs out costs depth rather
  than whole requirements. A test with 15 threshold requirements proves it:
  20 cases, all 15 requirements covered, every gap explained.
- A boundary case is built from the document's own wording. "₹500 or more"
  produces a case that expects ₹500 to qualify; "above ₹2,000" produces one
  that expects ₹2,000 not to. Changing the document changes the plan.
- `packages/intelligence` loads the pinned quantised MiniLM from our own files
  through Transformers.js, with `allowRemoteModels` off. Measured on this
  machine: "Add to bag" ranks "Add to cart" at 0.56 against 0.10 for an
  unrelated action, with no word in common. Two candidates within 0.05 are
  marked tied, and a tie never triggers an action.
- When the model is absent the ranker says "Limited functionality" and ranks on
  wording alone. It never claims a model ran. `npm run fetch:model` downloads
  the weights; they are deliberately not committed.
- Six category tiles, nothing selected by default, one checkbox each, and
  regression disabled until a run has finished with the reason shown.
- One approval modal states the origin, the selected scope, both viewports, the
  adaptive allowance, the time limits and the actions allowed. Editing a
  requirement or a preference clears the plan built from it.

## Sprint 06 · observed results

The Chrome runner, the e-commerce action library and the proof that neither is
written for one shop. Gates all pass: 64 unit tests and 44 Playwright specs.

- `packages/core/src/actions.ts` holds the whole action library in terms of
  what a shopper can see. No selector, product name or identifier belonging to
  any particular shop appears in it or in the runner.
- `apps/agent/src/playwright-adapter.ts` drives installed Chrome in a fresh
  throwaway context, never a personal profile, and removes only the exact
  temporary directory it made.
- A second storefront, `tests/fixtures/alt-shop`, is served on its own origin
  with different wording, different markup and the business rules implemented
  correctly. The same code reaches the right control on both: the model ranks
  the action library's own phrase "add to cart" against each shop's visible
  controls and picks "Add to cart" on one and "Add to bag" on the other.
- The same discount rule gives different answers, as it should. On the second
  shop the SAVE10 discount on ₹3,000 reads ₹200; on VoltCart it reads ₹300.
  Changing the shop changes the result, which is what proves the agent is
  observing rather than remembering.
- Refusals are proved, not assumed: an out-of-scope origin, a `file://`
  address, a redirect off the approved origin, a sign-in control, a card-number
  field and a payment submission are each refused with a reason. Two controls
  sharing a name are a refusal rather than a guess.
- Overflow is measured at 390 × 844 and evidence is captured with every input
  value masked.

## Sprint 07 · observed results

Commands run from the root: `npm run typecheck`, `npm run lint`, `npm test`,
`npm run build`, `npm run test:e2e`, all through `npm run verify`. Observed:
typecheck clean, lint clean, 91 unit tests in 13 files passed, build clean,
48 Playwright specs passed.

- `packages/core/src/coordinator.ts` is the one bounded agent loop. It consumes
  the approved envelope and refuses, at construction, any case or viewport the
  envelope does not name. It runs cases one at a time, allows two recovery
  attempts on an interaction failure, and repeats an explicit mismatch once
  from a clean state before it counts as a defect. A mismatch that does not
  reproduce, an exhausted recovery and a blocked prerequisite are all
  `unchecked`, each with the evidence that was seen.
- Budgets are the envelope's own: 20 approved cases, at most five added, 25 in
  all, 60 seconds for a case and 900 active seconds for a run. An attempt is
  handed the earlier of the two deadlines, so a retry can never reset a budget.
  Paused time is not active time.
- `tests/coordinator.test.ts` exercises A16 to A19 on a test clock: three known
  outcomes, two recovery attempts and no more, a blocked prerequisite with an
  independent case continuing, the per-case and per-run limits, pause and
  resume at a case boundary, cancellation with no further case started, ordered
  and unrepeated event sequence numbers, a dropped stream reported rather than
  hidden, and the adaptive cap with a duplicate refused.
- `packages/core/src/case-runner.ts` is the agent that turns a requirement into
  one permitted intent, drives the page through the adapter and judges the
  result against arithmetic worked out from the document. No shop-specific
  name, selector or value appears in it: controls are found by meaning, summary
  rows by a shared vocabulary of labels, and products by pairing each name with
  its own price and with the copy of the control that belongs to it.
- A real Chrome walkthrough of the demo, with every category selected, ran 17
  approved cases plus one adaptive case and found all ten seeded VoltCart
  defects: case-sensitive search, the missing quantity floor, the uncapped
  SAVE10 discount (₹300 on ₹3,000 where the PRD says ₹200), the accepted `a@b`
  address, the lexicographic price sort, the category filter leaking an
  accessory, the duplicate cart line, the coupon that survives the subtotal
  dropping below ₹500, the five-digit pincode and free delivery at ₹999. Three
  cases passed, correctly, where VoltCart behaves as the document says.
- `tests/external-run.test.ts` runs the same coordinator and the same agent in
  the external runtime: the local Fastify agent, a real Chrome in a throwaway
  profile, and the second storefront. The three rules that shop implements
  correctly all pass, which is the same evidence as A13 from the other side.
  The run is refused without the launch capability.
- `apps/web/src/run/run-session.ts` is the one place the runtime is chosen. In
  the demo it drives the in-page adapter; externally it posts the envelope to
  `/api/run` on the local agent and polls `/api/run/events` for ordered events
  and live counts. Step 6 does not know which it is watching.
- Step 6 shows the state, the case, its viewport, real counts, the measured
  elapsed time and the percentage of processed over scheduled. Nothing on it
  advances on a timer, and 100% appears only when a finished snapshot exists.

### Deployment fix found by a clean build

The first Sprint 07 push failed on Vercel. A clean clone with `npm ci` showed
why: `@shipcheck/intelligence` was reached without being declared or aliased,
and a clean checkout has no compiled `dist`. It is now a declared dependency
of the web app and aliased to its source, like the other workspace packages.
The public build is also 3.1 MB again rather than 24 MB: the model runtime is
imported by name at runtime, so the browser bundle no longer carries 21 MB of
WebAssembly it would never run. A clean clone, `npm ci` and `npm run
build:public` were run end to end to prove it.

### Local workspace fix, found by using it on the owner's Mac

Get Started and Test My Website always linked to `/install`, and no route
opened the external workspace. The local app now has `/workspace`.

- `apps/web/src/local/runtime.ts` tells the local app from the hosted site by
  asking the agent, and carries the launch capability from page to page in the
  tab's own address. It is never stored. A tab without a valid one gets an
  explanation and no workspace. The hosted site still leads to `/install`.
- `npm run start:local` builds core, intelligence, web and agent, in that order.
  Build info sits inside `dist`, so a removed `dist` is always rebuilt.
- When port 4317 is busy the agent checks origins against the port it really
  bound. Before, every POST on a fallback port was refused.
- Observed on macOS, Node 22.14, Chrome 159:
  53 Playwright specs pass and a visible-Chrome walk from Get Started to a
  finished run completes. 101 unit tests pass, 3 are skipped and 1 fails:
  `tests/external-run.test.ts`, which failed before this change too. This Mac
  has no `models/` folder, so ranking uses wording alone.

## Open risks and blockers

1. **Resolved.** `huggingface.co` and `us.aws.cdn.hf.co` are allowed, and the
   pinned quantised MiniLM is in `models/all-MiniLM-L6-v2`, outside Git.
2. **Partly resolved.** The remote is `param0709/ShipCheck` and the work is
   pushed to `build/mvp`. Main still holds only the planning commits. Nothing
   is deployed, and no URL is claimed.
3. **Node version.** The plan pins Node 24.x; this container has 22.24.0. No
   24.x-only feature is used, but the lockfile should be regenerated on 24.x
   before release.
4. **Target platform unverified.** No macOS Intel check has run. A01's disk,
   macOS version and Chrome-path checks remain pending on the owner's Mac.
5. **Two ignore files were missing from the planning kit.** `.gitignore` and
   `.vercelignore` have been written fresh; both exclude `plan/`,
   `START_HERE.md`, uploads, captures and models.

## Sprint 08 · observed results

Commands run from the root: `npm run typecheck`, `npx eslint .`,
`npx vitest run`, `npm run build:public`, `npx playwright test --trace off`,
all through `npm run verify`. Observed: 14 unit files, 103 tests passed;
51 browser specs passed; build clean.

One report snapshot is built in `packages/core/src/report.ts` and nothing
downstream recomputes a figure, so the screen, the assistant and the export
cannot disagree. Measured on a full demo run of the VoltCart PRD, every
category selected:

- 18 tests scheduled from 10 requirements, 3 passed, 15 failed, 0 unchecked.
  Verified pass rate 16.67%, verification coverage 100%, 17% of all tests
  passed. Approved scope 0% and overall PRD 0%, because every requirement
  in this shop has at least one confirmed failure: a seeded shop scores
  badly on purpose, and the figure is measured, not written in.
- 15 confirmed failures group into 10 defects. The SAVE10 cap group covers
  five cases, including the adaptive boundary case, which is what grouping
  by equivalent expected and observed wording is for.
- Severity: 5 high, 5 medium, 0 low. Severity never changes fulfilment.
- The executive summary is generated from those figures and is capped at 100
  words by dropping whole sentences, so no qualification is ever cut in half.
  A 101-word candidate is covered by a unit test.

Reruns: all, failed, unchecked or selected. A rerun narrows the scope and
hands the plan back for a fresh approval; it never starts by itself, and an
empty scope says so instead of starting. Results the rerun did not retest are
carried over, marked stale, and excluded from the comparison, so no old
result is ever counted as freshly tested.

Demo evidence is now real. The shop is serialised as XML into an SVG
foreignObject and drawn to a canvas, with every typed value masked first, so
the demo report carries actual masked screenshots with a lightbox rather than
an apology. Where a capture genuinely fails, the panel says so and no stock
image is substituted.

Checked at 1440, 768 and 390 px: no horizontal overflow on the report or with
the evidence panel open.

Honestly labelled as not yet built at the time: Download PDF and the
assistant. Their controls were switched off rather than faked, and both were
built in Sprint 09 below.

## Sprint 09 · observed results

Commands run from the root through `npm run verify`: typecheck, lint,
`npx vitest run`, `npm run build:public`, `npx playwright test --trace off`.
Observed: 16 unit files, 121 tests passed; 54 browser specs passed.

The assistant reads; it never acts. It answers from the requirements, the
plan and the report snapshot, cites what it used as links to that item, and
refuses in its own words when asked to change the project or start a run. It
says "I have no record of TC99" rather than inventing one, and reports no
result before a run has finished. Checked in the browser against a real run:
what failed, why one case failed, an unsupported question, an edit request
and a rerun request.

The optional local model is offered and never assumed. ShipCheck downloads no
weights and asks for no key; the person points it at a llama.cpp service they
started on loopback, and only a loopback address is accepted. Anything it
writes is checked before it is shown: every figure must appear in the facts
it was given, every identifier must exist in the project, and advice about
releasing is rejected. Any failure falls back to the verified answer with the
reason shown. Tested against a stub that speaks the same API, in eight unit
tests. **No real inference was measured here: no weights are in this
container.** That is the one pending check for the owner's Mac, alongside the
external run.

The export is real. `@react-pdf/renderer` and the two DejaVu faces are loaded
only when Download PDF is pressed, so the first paint is unaffected. A full
demo run produced an 11-page, 719 KB `VoltCart_Validation_Report.pdf` in
about 0.6 s: cover with the run score, summary, outcome bar, requirement
crosswalk with sources, every test, defects with steps and bounded masked
screenshots, unchecked reasons and assumptions. Text extracts cleanly,
`₹` renders on every page, and each page after the cover carries a running
head and "n of 11". Checked the first, middle and last page by eye. A failure
to build shows inline with a retry and leaves the rest of the report alone.

Leaving is warned about: the browser is asked to confirm a reload or close
while a project is open, and Exit, Home and New project each explain that
nothing is stored and offer the download first. A check in the browser found
localStorage, sessionStorage and cookies all empty after a full run.

Two layout fixes came out of this: a drawer now starts below the header, so
the controls there stay reachable while it is open, and the header wraps
instead of overflowing at 390 px.

## Next dependency

Sprint 10, release and the blinded benchmark, needs nothing new.

Known and deferred to Sprint 10: `npm audit` reports advisories in
`@fastify/static`, `zod`, and the test and build tooling. None affect the
deployed static site, and the zod fix is a major version. They belong with
the release sprint, not with a feature commit.

Pending on the owner's Mac: an external run end to end from the installed
app, with a visible Chrome window. Everything here ran headless in a Linux
container, so the Mac path is proved by test and not by use.
