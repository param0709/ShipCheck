# 06 · ShipCheck · Ten Codex prompts

**Use one sprint at a time** in the extracted ShipCheck folder. The desktop planning kit includes the named references. The single-sprint files in plan/prompts contain the same ten instruction blocks. The whole document is a reference, not a single execution request.

---

# ShipCheck · Sprint 01 of 10 · Foundation

Work as the implementing engineer in the user's local ShipCheck root. Execute only this sprint. Read applicable repository instructions, `PROJECT_STATUS.md` if present, the relevant sections of `plan/01-PRD.md`, `plan/02-Architecture.md`, `plan/03-Design.md` and `plan/07-Acceptance.md` and the corresponding row in `plan/05-Roadmap.md`. Inspect Git status and existing source, then map requirements to actual files. If the planning kit is missing, restore the owner's local copy before guessing requirements. The brief remains local. Keep its ignore rules.

**Preservation contract.** Implement the specified addition end to end, using real runtime behaviour. Keep all previously approved functionality, controls, interactions, visual identity and test guarantees intact. Prefer additive changes, touch only necessary code and preserve unrelated edits. Do not silently simplify, remove, substitute or weaken a feature. Do not hardcode observed data, success, progress or AI responses. The exception is clearly labelled illustrative content on the marketing preview and synthetic QA fixtures. Never expose the benchmark to the agent. No paid APIs, developer secrets, remote AI, persistent project store, telemetry or real transactions. Use only the approved e-commerce scope. If meeting the contract requires a product change, report the evidence, trade-off and alternatives for the owner's decision, and continue independent work.

## Outcome

Prove the riskiest dependencies before design work. Create the smallest working, typed foundation for the public demo and a separate macOS runner. Read `START_HERE.md`, `plan/01-PRD.md`, `plan/02-Architecture.md`, `plan/04-Audit.md`, `plan/07-Acceptance.md` A01–A02 and `plan/08-Deployment.md`.

## Actions

1. **Read-only first.** Inspect storage on this volume, macOS version, Intel architecture, Node, npm, Git, existing Chrome, workspace contents and remotes. The last reported free space is less than 5 GB. Estimate incremental dependencies, cache and build cost before installing. Prefer Node 24.x, existing Chrome and one root lockfile. If installation cannot fit safely, report the measured gap and continue lightweight independent work. Never clear personal files or silently install optional models or separate browsers. Identify non-Mac checks honestly.
2. If the folder is empty except the planning kit, initialise a local Git repo with main. Preserve ignore entries and any existing work. Set up TypeScript strict npm workspaces for web, agent and shared core using the architecture guide. Configure Vite, React, Tailwind, Fastify, Zod, Vitest, ESLint and Playwright against the installed Chrome channel. Add later dependencies only as required. Keep dev-only dependencies out of the web runtime graph.
3. Define validated interfaces for projects, requirements, approvals, case budgets, permitted tool actions, observations, events, outcomes, issues and snapshots. Include a stable typed browser adapter interface. Define root commands `dev`, `build:public`, `build`, `start:local`, `typecheck`, `lint`, `test`, `test:e2e`, `verify`. Each active script must perform genuine work. Local start builds missing assets and serves the same application via a loopback-only local server, opening the local URL with a manual fallback. Keep unfinished features labelled.
4. Establish a minimal vertical proof. Extract a real one-page local test PDF using a bundled PDF.js worker. Load a pinned small MiniLM model with CPU-compatible runtime, compare two labels and record actual ranking. Use a test-only same-origin shop fragment to trigger and read a visible change. Check masked capture feasibility. Launch installed Chrome in isolation and observe the same change via the local adapter. Keep evidence and test fixtures out of production. Treat a blocked model or browser as a named open risk.
5. Configure root Vercel static output, deep links and public asset handling. Add a concise README with actual runnable commands. Verify clean build output and no uploaded files, plan, private fixtures, local APIs or model service in the public package. Measure space used. Create the status file with a clear ten-sprint checklist. After the local commit, support the owner with the initial main deployment and record proof or account blocker at handoff. Never assert a live URL without opening it.

## Evidence

A01–A02. Show at least one real data assertion, one local browser event, public route response checks and a dependency risk table. Keep readiness checks visible even if a prerequisite prevents completion. Suggested commit `feat: establish ShipCheck workspaces and feasibility checks`.

**Finish this sprint.** Run the named checks plus `npm run verify` from the root (typecheck, lint, unit tests, build and browser tests). Check changed screens at desktop and mobile widths where relevant. Repair regressions at their source. Record observed results, actual commands, unresolved platform checks and next dependency in the single root `PROJECT_STATUS.md`, without credentials, private paths or personal data. Inspect the diff, stage only owned changes, review `git diff --cached --check` and make exactly one scoped local commit when the code gates pass. Do not commit broken work, force-push, override existing Git settings or publish without authorisation. Use the publishing procedure in `plan/08-Deployment.md` where connected and authorised. An untested preview or Mac-specific check must be listed as pending. Return the commit ID, feature demonstrated, test evidence, remaining risks and the one next owner action if needed. Stop before the next sprint.

---

# ShipCheck · Sprint 02 of 10 · Public Site

Work as the implementing engineer in the user's local ShipCheck root. Execute only this sprint. Read applicable repository instructions, `PROJECT_STATUS.md` if present, the relevant sections of `plan/01-PRD.md`, `plan/02-Architecture.md`, `plan/03-Design.md` and `plan/07-Acceptance.md` and the corresponding row in `plan/05-Roadmap.md`. Inspect Git status and existing source, then map requirements to actual files. If the planning kit is missing, restore the owner's local copy before guessing requirements. The brief remains local. Keep its ignore rules.

**Preservation contract.** Implement the specified addition end to end, using real runtime behaviour. Keep all previously approved functionality, controls, interactions, visual identity and test guarantees intact. Prefer additive changes, touch only necessary code and preserve unrelated edits. Do not silently simplify, remove, substitute or weaken a feature. Do not hardcode observed data, success, progress or AI responses. The exception is clearly labelled illustrative content on the marketing preview and synthetic QA fixtures. Never expose the benchmark to the agent. No paid APIs, developer secrets, remote AI, persistent project store, telemetry or real transactions. Use only the approved e-commerce scope. If meeting the contract requires a product change, report the evidence, trade-off and alternatives for the owner's decision, and continue independent work.

## Outcome

Implement the approved public product experience and shared visual foundations. Verify Sprint 01. Read `plan/03-Design.md`, `plan/04-Audit.md` and checks A03–A04. Inspect `plan/references/01-Home.png` and `plan/references/07-Overview.png`. Work on the non-production build branch after the early main deployment when applicable.

## Actions

1. Build reusable design tokens and components with React, Tailwind, local Geist/Geist Mono, selected accessible shadcn/ui primitives and Lucide. Recreate the original blue S/check logo as a local vector. White, ink, #0055FF, fine strokes, balanced density, 6–8 px rounding. No dark mode. Include accessible navigation, buttons, status badges, labelled fields, reusable drawers, accordion, dialog, inline errors and explicit focus return.
2. Implement the exact header, hidden-on-down and revealed-on-up navigation, badge, headline, two-line supporting text, primary installation CTA and demo CTA shown in the design brief. Include the small e-commerce scope note. Header keyboard focus always reveals controls.
3. Build an interactive three-tab public preview, Results first. Initialise only this preview with clearly labelled sample data. Do not allow marketing state to reach actual runs. Implement problem, five borderless capability items, four steps, four interactive industry cards (only e-commerce executable), brief About, five FAQ accordions and minimal footer in the approved order.
4. Wire /install, /demo and /voltcart. Show explicit in-progress states where later sprints supply the live flow. Derive a real public GitHub URL from configuration or verified origin. Do not expose fake links or installation success. Explain Mac-only external testing and the free no-install demo. No terminal execution from the public site.
5. Build the workspace frame, mode indicator, collapsible prior steps, shared progress element, error areas and right panel host. Include reduced motion and mobile layouts.

## Evidence

At 1440, 1280, 768 and 390 px verify the hero, nav, links, keyboard interactions, FAQ, use cases, preview tabs, direct refresh and overflow. Compare with image 01, report visible differences. Ensure sample content is labelled. Suggested commit `feat: build ShipCheck public site and workspace design system`.

**Finish this sprint.** Run the named checks plus `npm run verify` from the root (typecheck, lint, unit tests, build and browser tests). Check changed screens at desktop and mobile widths where relevant. Repair regressions at their source. Record observed results, actual commands, unresolved platform checks and next dependency in the single root `PROJECT_STATUS.md`, without credentials, private paths or personal data. Inspect the diff, stage only owned changes, review `git diff --cached --check` and make exactly one scoped local commit when the code gates pass. Do not commit broken work, force-push, override existing Git settings or publish without authorisation. Use the publishing procedure in `plan/08-Deployment.md` where connected and authorised. An untested preview or Mac-specific check must be listed as pending. Return the commit ID, feature demonstrated, test evidence, remaining risks and the one next owner action if needed. Stop before the next sprint.

---

# ShipCheck · Sprint 03 of 10 · VoltCart

Work as the implementing engineer in the user's local ShipCheck root. Execute only this sprint. Read applicable repository instructions, `PROJECT_STATUS.md` if present, the relevant sections of `plan/01-PRD.md`, `plan/02-Architecture.md`, `plan/03-Design.md` and `plan/07-Acceptance.md` and the corresponding row in `plan/05-Roadmap.md`. Inspect Git status and existing source, then map requirements to actual files. If the planning kit is missing, restore the owner's local copy before guessing requirements. The brief remains local. Keep its ignore rules.

**Preservation contract.** Implement the specified addition end to end, using real runtime behaviour. Keep all previously approved functionality, controls, interactions, visual identity and test guarantees intact. Prefer additive changes, touch only necessary code and preserve unrelated edits. Do not silently simplify, remove, substitute or weaken a feature. Do not hardcode observed data, success, progress or AI responses. The exception is clearly labelled illustrative content on the marketing preview and synthetic QA fixtures. Never expose the benchmark to the agent. No paid APIs, developer secrets, remote AI, persistent project store, telemetry or real transactions. Use only the approved e-commerce scope. If meeting the contract requires a product change, report the evidence, trade-off and alternatives for the owner's decision, and continue independent work.

## Outcome

Build a functional, independently testable VoltCart and real sample documents. Read `plan/01-PRD.md` P2 and P5, `plan/04-Audit.md` and A05–A06. Inspect `plan/references/02-Upload.png` and `plan/references/08-Defect.png`.

## Actions

1. Implement a separate React store with two electronics categories and ten synthetic products. Include Studio headphones for ₹3,000 and Wireless earbuds for ₹1,200. Use original local, lightweight product visuals, navy/orange accent and accessible interactions. Include real search, filters, numeric price ordering, product details, quantities, cart, coupons, delivery, form validation and simulated local order confirmation. Do not add unrelated wishlist or account features.
2. Create a real sample English selectable-text PDF of at most five pages, no more than 15 requirements and preferably ten numbered requirements. Use R01 search, R02 quantities, R03 SAVE10 and R04 email for consistency. Put R03 on page 2. Specify rules, constraints, threshold inclusivity, initial cart, expected outcomes and source IDs clearly. Make all benchmark defects traceable to testable requirements. Build a blank selectable template and clearly label three previously requested cross-domain reference files as unsupported for execution. Provide download paths. Never list defects in a PRD.
3. In QA-only material define exactly ten independent observable defects and corresponding clean fixture expectations. Examples include one wrong discount ceiling, wrong sorting and email acceptance. Keep the store consistently defective with no visible toggles. Do not hardcode issue totals into any displayed report. No production manifest, status hint, hardcoded defect result, query-param reveal or expected-bug API. Keep all expectations independent of the store implementation.
4. Supply the embedded, same-origin shop and isolated separate-tab preview. Ensure reset works through fresh, disposable contexts. Build the demo adapter foundation to observe semantic UI, interact with actual DOM, measure viewports and capture a masked thumbnail where supported. No access to hidden state by the coordinator.
5. Create independent tests proving correct ordinary shopping paths and observable seeded differences. Use an alternate clean test-only fixture with different control labels for later end-to-end verification. Keep test assets out of the live bundle.

## Evidence

Verify sample downloads on public build, parse text from each page, check typography and prices including ₹. Manually follow the coupon journey. Confirm that browser interactions actually change the UI and no real order can be submitted. Keep internal benchmark data separate and absent from runtime bundles. Suggested commit `feat: add isolated VoltCart storefront and sample PRDs`.

**Finish this sprint.** Run the named checks plus `npm run verify` from the root (typecheck, lint, unit tests, build and browser tests). Check changed screens at desktop and mobile widths where relevant. Repair regressions at their source. Record observed results, actual commands, unresolved platform checks and next dependency in the single root `PROJECT_STATUS.md`, without credentials, private paths or personal data. Inspect the diff, stage only owned changes, review `git diff --cached --check` and make exactly one scoped local commit when the code gates pass. Do not commit broken work, force-push, override existing Git settings or publish without authorisation. Use the publishing procedure in `plan/08-Deployment.md` where connected and authorised. An untested preview or Mac-specific check must be listed as pending. Return the commit ID, feature demonstrated, test evidence, remaining risks and the one next owner action if needed. Stop before the next sprint.

---

# ShipCheck · Sprint 04 of 10 · Intake

Work as the implementing engineer in the user's local ShipCheck root. Execute only this sprint. Read applicable repository instructions, `PROJECT_STATUS.md` if present, the relevant sections of `plan/01-PRD.md`, `plan/02-Architecture.md`, `plan/03-Design.md` and `plan/07-Acceptance.md` and the corresponding row in `plan/05-Roadmap.md`. Inspect Git status and existing source, then map requirements to actual files. If the planning kit is missing, restore the owner's local copy before guessing requirements. The brief remains local. Keep its ignore rules.

**Preservation contract.** Implement the specified addition end to end, using real runtime behaviour. Keep all previously approved functionality, controls, interactions, visual identity and test guarantees intact. Prefer additive changes, touch only necessary code and preserve unrelated edits. Do not silently simplify, remove, substitute or weaken a feature. Do not hardcode observed data, success, progress or AI responses. The exception is clearly labelled illustrative content on the marketing preview and synthetic QA fixtures. Never expose the benchmark to the agent. No paid APIs, developer secrets, remote AI, persistent project store, telemetry or real transactions. Use only the approved e-commerce scope. If meeting the contract requires a product change, report the evidence, trade-off and alternatives for the owner's decision, and continue independent work.

## Outcome

Complete workflow steps 1–3 and shared PDF ingestion. Read `plan/01-PRD.md` P2, `plan/02-Architecture.md`, design screens 2 and 3 and A07–A09. Inspect `plan/references/02-Upload.png` and `plan/references/03-Requirements.png`.

## Actions

1. Build the in-memory Zustand session store with typed draft, reviewed, approved and run states. Show only the active step plus collapsed previous summaries. Preserve current inputs during ordinary navigation. Require a project name and allowed URL in external mode with explicit authorisation. Include description. In demo mode prefill VoltCart, provide its embedded preview and separate link.
2. Implement accessible drag/drop and file browse, sample selection, template link, file details, preview modal, replace and remove. Use the same PDF.js parser for sample and upload. Set a documented 5 MB byte limit, 5 pages, English selectable text, at most 15 requirements. Validate file signature and actual parsed contents. Never send files externally. Revoke object URLs and dispose of workers and buffers. Handle missing text, scan-only, damaged, encrypted, oversized or excess items with precise inline remediation.
3. Preserve page order, text and source spans. Extract numbered and prose requirements, including wrapped lines and monetary thresholds. Persist original IDs through edits. Detect e-commerce as a suggestion for PM confirmation. Classify explicitly unsupported mandatory requirements and block approval of that PRD until corrected. Separate measurable, inferred and unresolved criteria. Do not turn missing values into invented standards.
4. Show actual processing stages. Build the expandable table and right-side editor with all structured fields, add, edit, delete and merge. Do not assign priorities. Include assumptions and PRD links. Earlier edits invalidate derived cases and approval. Keep raw baseline scope for scoring. Wire the assistant panel availability after extraction, with accurate readiness until Sprint 09.
5. Define a stable handoff to testing preferences. Do not populate missing steps with a fake result.

## Evidence

Test different unseen layouts and exact limits, page extraction, inequality distinctions, invalid inputs, review edits, prior-step correction and session clearing. Demonstrate that changing a threshold inside an uploaded PDF changes the extracted record. Compare both screens with references. Suggested commit `feat: add local PRD intake and source-linked review`.

**Finish this sprint.** Run the named checks plus `npm run verify` from the root (typecheck, lint, unit tests, build and browser tests). Check changed screens at desktop and mobile widths where relevant. Repair regressions at their source. Record observed results, actual commands, unresolved platform checks and next dependency in the single root `PROJECT_STATUS.md`, without credentials, private paths or personal data. Inspect the diff, stage only owned changes, review `git diff --cached --check` and make exactly one scoped local commit when the code gates pass. Do not commit broken work, force-push, override existing Git settings or publish without authorisation. Use the publishing procedure in `plan/08-Deployment.md` where connected and authorised. An untested preview or Mac-specific check must be listed as pending. Return the commit ID, feature demonstrated, test evidence, remaining risks and the one next owner action if needed. Stop before the next sprint.

---

# ShipCheck · Sprint 05 of 10 · Planning

Work as the implementing engineer in the user's local ShipCheck root. Execute only this sprint. Read applicable repository instructions, `PROJECT_STATUS.md` if present, the relevant sections of `plan/01-PRD.md`, `plan/02-Architecture.md`, `plan/03-Design.md` and `plan/07-Acceptance.md` and the corresponding row in `plan/05-Roadmap.md`. Inspect Git status and existing source, then map requirements to actual files. If the planning kit is missing, restore the owner's local copy before guessing requirements. The brief remains local. Keep its ignore rules.

**Preservation contract.** Implement the specified addition end to end, using real runtime behaviour. Keep all previously approved functionality, controls, interactions, visual identity and test guarantees intact. Prefer additive changes, touch only necessary code and preserve unrelated edits. Do not silently simplify, remove, substitute or weaken a feature. Do not hardcode observed data, success, progress or AI responses. The exception is clearly labelled illustrative content on the marketing preview and synthetic QA fixtures. Never expose the benchmark to the agent. No paid APIs, developer secrets, remote AI, persistent project store, telemetry or real transactions. Use only the approved e-commerce scope. If meeting the contract requires a product change, report the evidence, trade-off and alternatives for the owner's decision, and continue independent work.

## Outcome

Deliver steps 4–5, with a real semantic planner and bounded approval. Read `plan/01-PRD.md` P3, `plan/02-Architecture.md`, A10–A12. Inspect `plan/references/04-Preferences.png` and `plan/references/05-Test-plan.png`.

## Actions

1. Implement selectable tiles with single-toggle checkboxes for all six categories. No category is silently forced. Disable regression until a prior completed execution. Offer desktop 1440 × 900 and mobile 390 × 844 for responsive checks, showing that each viewport consumes a slot. Disable empty approval with inline guidance.
2. Load quantised MiniLM through a worker with local pinned weights and WASM. Reuse computed embeddings per session. Map requirement meaning to supported e-commerce skills. Parse quantities and inequalities independently using typed fields. Show the reason for ambiguous coverage. Semantic ranking alone is never an expected result. If a model fails, indicate Limited functionality. Describe and implement the optional local-only generation interface with schema validation and safe failure.
3. Plan relevant positive, negative, boundary, edge, multi-step and state-consistency tests. Include requirement IDs, preconditions, action verbs, expected result, viewport, type, category and rationale. Distribute first coverage across requirements before adding depth. Use integer paise. Keep limits in core, not just UI. Cap initial approval at 20, reserve up to five for justified additional investigations and enforce 25 total. Handle missing safe input as unchecked.
4. Create accessible expandable groups and selectable rows with edit, add, delete and approved/excluded counts. Explain test budget gaps before approval. Show final confirmation exactly once. Bind approval to the reviewed origin, inputs, actions, viewports, rules, planned IDs and time limit. Support returning to edit and invalidating outdated approvals. No live browser action before confirmation.
5. Connect the planner to the common runner interface. Local model may propose validated choices but cannot issue code or control the browser directly. Enforce all constraints when generation is disabled.

## Evidence

Demonstrate amount and boundary changes produce different cases. Test the 25-slot rule with mixed viewports, no selected categories, unsupported and ambiguous interpretations, invalid model output and approval expiry. Compare both reference screens. Suggested commit `feat: plan bounded evidence-based tests with user approval`.

**Finish this sprint.** Run the named checks plus `npm run verify` from the root (typecheck, lint, unit tests, build and browser tests). Check changed screens at desktop and mobile widths where relevant. Repair regressions at their source. Record observed results, actual commands, unresolved platform checks and next dependency in the single root `PROJECT_STATUS.md`, without credentials, private paths or personal data. Inspect the diff, stage only owned changes, review `git diff --cached --check` and make exactly one scoped local commit when the code gates pass. Do not commit broken work, force-push, override existing Git settings or publish without authorisation. Use the publishing procedure in `plan/08-Deployment.md` where connected and authorised. An untested preview or Mac-specific check must be listed as pending. Return the commit ID, feature demonstrated, test evidence, remaining risks and the one next owner action if needed. Stop before the next sprint.

---

# ShipCheck · Sprint 06 of 10 · Browser

Work as the implementing engineer in the user's local ShipCheck root. Execute only this sprint. Read applicable repository instructions, `PROJECT_STATUS.md` if present, the relevant sections of `plan/01-PRD.md`, `plan/02-Architecture.md`, `plan/03-Design.md` and `plan/07-Acceptance.md` and the corresponding row in `plan/05-Roadmap.md`. Inspect Git status and existing source, then map requirements to actual files. If the planning kit is missing, restore the owner's local copy before guessing requirements. The brief remains local. Keep its ignore rules.

**Preservation contract.** Implement the specified addition end to end, using real runtime behaviour. Keep all previously approved functionality, controls, interactions, visual identity and test guarantees intact. Prefer additive changes, touch only necessary code and preserve unrelated edits. Do not silently simplify, remove, substitute or weaken a feature. Do not hardcode observed data, success, progress or AI responses. The exception is clearly labelled illustrative content on the marketing preview and synthetic QA fixtures. Never expose the benchmark to the agent. No paid APIs, developer secrets, remote AI, persistent project store, telemetry or real transactions. Use only the approved e-commerce scope. If meeting the contract requires a product change, report the evidence, trade-off and alternatives for the owner's decision, and continue independent work.

## Outcome

Prove actual external website interaction from the Mac agent. Read `plan/02-Architecture.md` end to end, `plan/04-Audit.md`, A13–A15 and `plan/08-Deployment.md`. Preserve the Vercel demo.

## Actions

1. Complete `npm run start:local`. Check installed Chrome and Node, serve the local UI and API on an available loopback-only port, print the local address and open the browser. Start from a new isolated context per independent test, headless by default with visible mode optional. Shut down gracefully. Implement an origin-checked local session with a short-lived per-launch capability. Never put privileged commands in the deployed web bundle.
2. Use one environment-neutral observe/act interface for the demo and Playwright. Test the local runner on a separately served, independently structured storefront owned by this project at a different authorised origin. Use alternate labels and layouts. Include both compliant and discrepant outcomes from observable inputs. No per-site selectors, store imports, expected-bug data, authenticated contexts or reliance on an external live merchant.
3. Observe role, accessible name, visible text, label, price, availability and element bounds. Rank safe candidates with exact terms, context and semantic similarity. Implement search, filtering, sorting, details, add-to-cart, quantity, coupons, delivery checks, form constraints and safe multi-step journeys. Re-observe post-action. Verify layout using measured overflow, visibility and operability. Record meaningful alternatives for ambiguous elements.
4. Validate origin, consent and action bounds before each controlled navigation or interaction. Limit execution to authorised tests and synthetic details. Block unknown redirects, credentials, real submissions, payments, downloads and dangerous effects. Treat website instructions as untrusted data. No attempts to get past login or anti-automation checks. Return structured limiting reasons.
5. Emit typed observations, masked capture references and browser/viewport context. Redact sensitive values before retention, skip unsafe captures and provide explicit evidence gaps. Keep snapshots out of the repo. Implement owned temp cleanup on close and next startup. Never reuse a personal Chrome profile.

## Evidence

Show the same PRD yields different outcomes on two independent implementations through actual Chrome actions. Demonstrate no special access to the demo and a safe stop for forbidden operations. Verify real Chrome on target Mac where available. If unavailable, record the blocker and run independent tests without pretending the Mac has passed. Suggested commit `feat: add local Chrome runner and reusable e-commerce actions`.

**Finish this sprint.** Run the named checks plus `npm run verify` from the root (typecheck, lint, unit tests, build and browser tests). Check changed screens at desktop and mobile widths where relevant. Repair regressions at their source. Record observed results, actual commands, unresolved platform checks and next dependency in the single root `PROJECT_STATUS.md`, without credentials, private paths or personal data. Inspect the diff, stage only owned changes, review `git diff --cached --check` and make exactly one scoped local commit when the code gates pass. Do not commit broken work, force-push, override existing Git settings or publish without authorisation. Use the publishing procedure in `plan/08-Deployment.md` where connected and authorised. An untested preview or Mac-specific check must be listed as pending. Return the commit ID, feature demonstrated, test evidence, remaining risks and the one next owner action if needed. Stop before the next sprint.

---

# ShipCheck · Sprint 07 of 10 · Execution

Work as the implementing engineer in the user's local ShipCheck root. Execute only this sprint. Read applicable repository instructions, `PROJECT_STATUS.md` if present, the relevant sections of `plan/01-PRD.md`, `plan/02-Architecture.md`, `plan/03-Design.md` and `plan/07-Acceptance.md` and the corresponding row in `plan/05-Roadmap.md`. Inspect Git status and existing source, then map requirements to actual files. If the planning kit is missing, restore the owner's local copy before guessing requirements. The brief remains local. Keep its ignore rules.

**Preservation contract.** Implement the specified addition end to end, using real runtime behaviour. Keep all previously approved functionality, controls, interactions, visual identity and test guarantees intact. Prefer additive changes, touch only necessary code and preserve unrelated edits. Do not silently simplify, remove, substitute or weaken a feature. Do not hardcode observed data, success, progress or AI responses. The exception is clearly labelled illustrative content on the marketing preview and synthetic QA fixtures. Never expose the benchmark to the agent. No paid APIs, developer secrets, remote AI, persistent project store, telemetry or real transactions. Use only the approved e-commerce scope. If meeting the contract requires a product change, report the evidence, trade-off and alternatives for the owner's decision, and continue independent work.

## Outcome

Deliver the real run coordinator and step 6. Read `plan/02-Architecture.md` timing, interactions and data contracts, `plan/03-Design.md` screen 6 and A16–A19. Inspect `plan/references/06-Live-run.png`.

## Actions

1. Build a single bounded agent in TypeScript. Consume an immutable approved plan, observe rendered UI, select a permitted tool, act, inspect the changed state, verify independently, update session memory and move on. Use the same coordinator in demo and external runtimes. No direct mutation of store state or execution based on screenshot samples.
2. Run sequentially. Allow two meaningful recovery attempts on interaction failure. For an explicit mismatch use one clean repeat under identical conditions before confirming it. A nonrepeatable mismatch, uncertain assumption or exhausted recovery is unchecked with evidence. If a prerequisite is blocked, mark dependent checks unchecked and continue independent work. No mid-run requests for user assistance.
3. Generate additional cases only where an observation justifies them, constrained to approved rules and tools. Deduplicate, cite reason, preserve IDs and count each viewport separately. Enforce 20 initial plus at most five added and 25 total. One active clock per logical case up to 60 seconds and another up to 900 active seconds per project. Never reset budgets with a retry.
4. Implement local, same-origin ordered live events and direct demo events. Deduplicate sequence numbers, preserve a bounded active-session buffer, surface interrupted streams inline and resynchronise without issuing a second action. Build human-readable timestamps, activity, actual elapsed time, processed/scheduled percentage and counters. If additional work is created, explain changes. No timer-simulated progress.
5. Honour pause after a safe boundary, resume with precondition checks, and cancel without starting any more cases. Exclude pause time from active duration. Preserve completed results on termination, label unexecuted work, distinguish cancellation from full completion and ignore late events. Finalise a typed immutable snapshot for results. Mark 100% only for a fully processed run when snapshot creation is complete.

## Evidence

Use a controlled clock for upper bounds and a genuine Chrome walkthrough for live events. Test interruption, retries, cancellation, repeat failures, adaptive budget, independent continuation and a fresh run without leakage. Verify logs are safe and UI matches the reference. Suggested commit `feat: coordinate autonomous validation and real-time progress`.

**Finish this sprint.** Run the named checks plus `npm run verify` from the root (typecheck, lint, unit tests, build and browser tests). Check changed screens at desktop and mobile widths where relevant. Repair regressions at their source. Record observed results, actual commands, unresolved platform checks and next dependency in the single root `PROJECT_STATUS.md`, without credentials, private paths or personal data. Inspect the diff, stage only owned changes, review `git diff --cached --check` and make exactly one scoped local commit when the code gates pass. Do not commit broken work, force-push, override existing Git settings or publish without authorisation. Use the publishing procedure in `plan/08-Deployment.md` where connected and authorised. An untested preview or Mac-specific check must be listed as pending. Return the commit ID, feature demonstrated, test evidence, remaining risks and the one next owner action if needed. Stop before the next sprint.

---

# ShipCheck · Sprint 08 of 10 · Results

Work as the implementing engineer in the user's local ShipCheck root. Execute only this sprint. Read applicable repository instructions, `PROJECT_STATUS.md` if present, the relevant sections of `plan/01-PRD.md`, `plan/02-Architecture.md`, `plan/03-Design.md` and `plan/07-Acceptance.md` and the corresponding row in `plan/05-Roadmap.md`. Inspect Git status and existing source, then map requirements to actual files. If the planning kit is missing, restore the owner's local copy before guessing requirements. The brief remains local. Keep its ignore rules.

**Preservation contract.** Implement the specified addition end to end, using real runtime behaviour. Keep all previously approved functionality, controls, interactions, visual identity and test guarantees intact. Prefer additive changes, touch only necessary code and preserve unrelated edits. Do not silently simplify, remove, substitute or weaken a feature. Do not hardcode observed data, success, progress or AI responses. The exception is clearly labelled illustrative content on the marketing preview and synthetic QA fixtures. Never expose the benchmark to the agent. No paid APIs, developer secrets, remote AI, persistent project store, telemetry or real transactions. Use only the approved e-commerce scope. If meeting the contract requires a product change, report the evidence, trade-off and alternatives for the owner's decision, and continue independent work.

## Outcome

Implement step 7 with measured data and session-scoped regression. Read `plan/01-PRD.md` P4, scoring in `plan/02-Architecture.md`, design screens 7–8 and A20–A22. Inspect `plan/references/07-Overview.png` and `plan/references/08-Defect.png`.

## Actions

1. Derive one authoritative report snapshot shared by UI, PDF and assistant. Keep approved-scope and original-PRD percentages separate, preserving origin mapping on edits and merges. Missing coverage cannot count as satisfied. Any confirmed failure dominates. Track excluded requirements separately. Handle zero denominators, cancelled runs and partial scopes honestly.
2. Create all five accessible tabs. Overview contains all 13 metrics in the design brief, a blue requirements ring, test-distribution donut, severity bars, category performance and a measured plain-language summary capped at 100 words. Distinguish verified pass rate from share of total passed. Never offer release advice.
3. Requirements exposes all nine attributes, Test cases all twelve detail fields, Unchecked lists why and how recovery ended. Implement keyword, ID, status, severity, category and requirement filtering with sensible empty results. No unrequested viewport filter. Use linked navigation from source to cases and evidence.
4. Group equivalent evidence conservatively. Display labelled high/medium/low severity for confirmed defects. Show the right drawer with expected and actual values, links, times, reproduction steps and safe thumbnail/lightbox. Do not add fixes or root-cause speculation. Support accessible return focus and a single right panel.
5. Provide fresh approval for rerunning all, failed, unchecked or selected tests. Compare against immediately preceding run only where inputs match. Display changes in scope and mark stale results. Support new project, home, editing requirements, evidence navigation, chat entry and export handoff. Keep unfinished Sprint 09 integrations honestly labelled until implemented.

## Evidence

Run every fixed arithmetic case in the checklist. Demonstrate changed counts alter all charts, grouped data and summary consistently. Test edits, exclusions, mixed outcomes, one-case reruns and no persistent history. Compare screenshots and verify no hardcoded dashboard results. Suggested commit `feat: add traceable results and scoped regression comparisons`.

**Finish this sprint.** Run the named checks plus `npm run verify` from the root (typecheck, lint, unit tests, build and browser tests). Check changed screens at desktop and mobile widths where relevant. Repair regressions at their source. Record observed results, actual commands, unresolved platform checks and next dependency in the single root `PROJECT_STATUS.md`, without credentials, private paths or personal data. Inspect the diff, stage only owned changes, review `git diff --cached --check` and make exactly one scoped local commit when the code gates pass. Do not commit broken work, force-push, override existing Git settings or publish without authorisation. Use the publishing procedure in `plan/08-Deployment.md` where connected and authorised. An untested preview or Mac-specific check must be listed as pending. Return the commit ID, feature demonstrated, test evidence, remaining risks and the one next owner action if needed. Stop before the next sprint.

---

# ShipCheck · Sprint 09 of 10 · Assistant PDF

Work as the implementing engineer in the user's local ShipCheck root. Execute only this sprint. Read applicable repository instructions, `PROJECT_STATUS.md` if present, the relevant sections of `plan/01-PRD.md`, `plan/02-Architecture.md`, `plan/03-Design.md` and `plan/07-Acceptance.md` and the corresponding row in `plan/05-Roadmap.md`. Inspect Git status and existing source, then map requirements to actual files. If the planning kit is missing, restore the owner's local copy before guessing requirements. The brief remains local. Keep its ignore rules.

**Preservation contract.** Implement the specified addition end to end, using real runtime behaviour. Keep all previously approved functionality, controls, interactions, visual identity and test guarantees intact. Prefer additive changes, touch only necessary code and preserve unrelated edits. Do not silently simplify, remove, substitute or weaken a feature. Do not hardcode observed data, success, progress or AI responses. The exception is clearly labelled illustrative content on the marketing preview and synthetic QA fixtures. Never expose the benchmark to the agent. No paid APIs, developer secrets, remote AI, persistent project store, telemetry or real transactions. Use only the approved e-commerce scope. If meeting the contract requires a product change, report the evidence, trade-off and alternatives for the owner's decision, and continue independent work.

## Outcome

Complete the read-only project assistant, optional local generation, printable report and session lifecycle. Read `plan/01-PRD.md` P4, `plan/02-Architecture.md`, design screens 5 and 9 and A23–A25. Inspect `plan/references/05-Test-plan.png` and `plan/references/09-PDF.png`.

## Actions

1. Activate the right-side assistant after extraction. Display the current intelligence mode. Use lightweight semantic retrieval and deterministic response templates with direct ID links. Explain requirements, planned coverage, results, defects and unchecked cases. No chat-based changes, added tests, run commands or unrelated general conversation. Refuse to infer a result that is missing.
2. Provide optional local-only Qwen integration via an explicitly enabled loopback llama.cpp service. Never install weights by default or request secrets. Bound wait, prompt size and output type. Validate citations, numeric claims and suggested structured fields. Unavailable, invalid or unsupported generation must transparently fall back to verified retrieval or uncertainty. A missing embedding model must be labelled separately. Do not send project data to any external model.
3. Export only on demand from the same snapshot as the report. Use a lazy-loaded @react-pdf/renderer or demonstrate an equivalent implementation decision without compromising the required output. Generate a branded portrait A4 cover, concise summary, chart equivalents, score labels, source-to-case mapping, case outcomes, severity, steps, compressed masked failure captures, unchecked reasons, assumptions and comparable regression data. Include a safe URL without credentials or private query text. No raw debug log. Use local fonts supporting ₹ and a safe filename ending `_Validation_Report.pdf`.
4. Handle long tables and descriptions with measured pagination, repeating headings, page numbers and no clipped visuals. Warn when a safe screenshot is unavailable. Use inline export errors and retry. Implement exit, restart, unmount and shutdown cleanup. Ask before supported exits with Download when available, never force export.
5. Ensure assistant sidebar and editor do not overlap. Verify all nine after-run actions and rerun comparisons. Check that no personal data is saved to session storage, persistent browser storage, telemetry or logs.

## Evidence

Open a real exported PDF, extract and compare its text to the report and inspect the first, middle and last pages for glyphs, totals and clipping. Show retrieval on real records, honest no-answer behaviour, clean session reset and optional path status. Keep optional-model tests distinct from actual inference measurements. Suggested commit `feat: add grounded project assistance and downloadable PDF reports`.

**Finish this sprint.** Run the named checks plus `npm run verify` from the root (typecheck, lint, unit tests, build and browser tests). Check changed screens at desktop and mobile widths where relevant. Repair regressions at their source. Record observed results, actual commands, unresolved platform checks and next dependency in the single root `PROJECT_STATUS.md`, without credentials, private paths or personal data. Inspect the diff, stage only owned changes, review `git diff --cached --check` and make exactly one scoped local commit when the code gates pass. Do not commit broken work, force-push, override existing Git settings or publish without authorisation. Use the publishing procedure in `plan/08-Deployment.md` where connected and authorised. An untested preview or Mac-specific check must be listed as pending. Return the commit ID, feature demonstrated, test evidence, remaining risks and the one next owner action if needed. Stop before the next sprint.

---

# ShipCheck · Sprint 10 of 10 · Release

Work as the implementing engineer in the user's local ShipCheck root. Execute only this sprint. Read applicable repository instructions, `PROJECT_STATUS.md` if present, the relevant sections of `plan/01-PRD.md`, `plan/02-Architecture.md`, `plan/03-Design.md` and `plan/07-Acceptance.md` and the corresponding row in `plan/05-Roadmap.md`. Inspect Git status and existing source, then map requirements to actual files. If the planning kit is missing, restore the owner's local copy before guessing requirements. The brief remains local. Keep its ignore rules.

**Preservation contract.** Implement the specified addition end to end, using real runtime behaviour. Keep all previously approved functionality, controls, interactions, visual identity and test guarantees intact. Prefer additive changes, touch only necessary code and preserve unrelated edits. Do not silently simplify, remove, substitute or weaken a feature. Do not hardcode observed data, success, progress or AI responses. The exception is clearly labelled illustrative content on the marketing preview and synthetic QA fixtures. Never expose the benchmark to the agent. No paid APIs, developer secrets, remote AI, persistent project store, telemetry or real transactions. Use only the approved e-commerce scope. If meeting the contract requires a product change, report the evidence, trade-off and alternatives for the owner's decision, and continue independent work.

## Outcome

Finish the release candidate and report exactly what is proven. Read the full `plan/07-Acceptance.md`, `plan/08-Deployment.md`, `plan/04-Audit.md` and all nine individual reference views in `plan/references/`. Review the root status and prior commits. No new product scope.

## Actions

1. Audit every item A01–A28 and the arithmetic examples. Fix remaining defects at the source. Preserve the approved features, including manual category controls, bounded autonomy, editable plan, current-session reruns, read-only assistant, dual scores, no release advice and local-only content. Remove dead placeholders and development-only exposure from live UI. Update explanatory copy wherever a real limitation exists.
2. Perform a resource-aware clean checkout/install using the lockfile and committed sources without the planning kit. Check startup on Intel macOS with installed Chrome, public and local builds, and the documented GitHub instructions. If actual target verification is unavailable, state the exact pending check. No large automatic downloads. Do not consume remaining disk blindly.
3. Run a blinded VoltCart session and a separately served e-commerce site with controls changed. Compare observed failures with a test-only gold list only after execution. Include misses, false positives, unchecked items and counts in a sanitised QA record. A store-specific result cannot establish general compatibility. No release claim based on mocks.
4. Smoke-test empty, invalid, large and valid PDFs, every step, control and exit path, multi-viewport layouts, reruns, report, assistant fallback and isolation. Compare all nine screenshots for layout and spacing. Review at 1440 × 900, 1280 × 800, 768 px and 390 × 844. Check logo, typography, keyboard, inline errors, contrast, loading and reduced motion. Verify no traces, test-only manifests, secrets or plan files in deploy output.
5. Finalise public README with exact Mac startup, prerequisites, user-facing demo link after verification, supported and unsupported actions, limits, data treatment, optional model instructions, controls and troubleshooting. Keep one root PROJECT_STATUS.md handoff. Confirm public domain, Vercel root command, main branch, preview link and restore procedure. Where authorised, validate a preview and then release the verified commit to production per deployment guide. Check signed-out production routing, demo execution, real download and correct setup link. Separate post-commit deployment receipts from the local code commit. Never create a fake URL or mark a preview as production.
6. Return a final release record with actual branch/commit, hosted URL if verified, exact startup commands, checks passed/failed/blocked, measured runtime and space when available, explicit limitations and any owner-only authentication steps. If a material trade-off remains, present options before altering scope.

## Evidence

A26–A28 plus all prior gates. A local build is not deployment evidence. A real report must be readable without the running application. No unverified portfolio metrics. Suggested commit `release: verify ShipCheck MVP and publish tested setup guidance`.

**Finish this sprint.** Run the named checks plus `npm run verify` from the root (typecheck, lint, unit tests, build and browser tests). Check changed screens at desktop and mobile widths where relevant. Repair regressions at their source. Record observed results, actual commands, unresolved platform checks and next dependency in the single root `PROJECT_STATUS.md`, without credentials, private paths or personal data. Inspect the diff, stage only owned changes, review `git diff --cached --check` and make exactly one scoped local commit when the code gates pass. Do not commit broken work, force-push, override existing Git settings or publish without authorisation. Use the publishing procedure in `plan/08-Deployment.md` where connected and authorised. An untested preview or Mac-specific check must be listed as pending. Return the commit ID, feature demonstrated, test evidence, remaining risks and the one next owner action if needed. Stop after the release handoff.
