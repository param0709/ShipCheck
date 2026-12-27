# 07 · Acceptance checks

**Status at delivery** · All product checks below are planned. None have run. Copy outcomes into PROJECT_STATUS.md as work proceeds. Every check needs a named test, observed browser behaviour, build output or a recorded manual verification. A green build alone does not prove product correctness.

## Standard gates for each sprint

- [ ] Review the user’s changes and the relevant design references. Preserve working behaviour, the local-only planning material and previous tests.
- [ ] Run the repository gates from the root. Contract after S01 is `npm run typecheck`, `npm run lint`, `npm test` (non-watch), `npm run build` and `npm run test:e2e`. Define real scripts in S01 and extend them as the app grows. Use `npm run verify` to run these gates once together.
- [ ] Validate keyboard access, inline errors and relevant screens at 1440 × 900 and 390 × 844. Check real Mac Chrome when available. Record exceptions precisely.
- [ ] Review staged filenames and diff for secrets, generated files and personal data. Run `git diff --cached --check`. Record evidence and unresolved items, then create one scoped local commit after the code gates pass.
- [ ] Confirm prior gates remain green. No skipping, weakening assertions, faking data or rebaselining a regression to manufacture a pass. Keep runtime artefacts out of the repo.

## Scenario matrix

| ID · sprint | Exercise | Expected evidence |
|---|---|---|
| A01 · 01 | Record Mac versions, disk before/after, real Chrome launch, PDF text extraction, CPU embedding check and local browser interaction | Tool outputs, sample text and dynamic change captured. Local generation is optional. Browser-only and server-only imports stay separate. |
| A02 · 01 | Open public build, refresh /demo and /install, inspect output | No library/agent data or development fixtures shipped. Record actual deployment status even if waiting on account access. |
| A03 · 02 | Navigate marketing page with keyboard, try both CTAs and all preview tabs | Real routes and controls, sample clearly labelled, no fake logos or numbers presented as actual results. |
| A04 · 02 | Inspect desktop and phone | No page overflow, scroll direction affects navbar, help remains accessible and local Mac requirement is visible. |
| A05 · 03 | Shop manually, change filters, add products, use an offer, simulate checkout, reset | Ten products, two categories. Reload/reset isolates runs. No real payment or order. Internal test-only benchmark has ten distinct seeded defects. |
| A06 · 03 | Compare demo product and alternate storefront markup | Tester observes only rendered UI. No engine import of known IDs, test selectors, store state or defect manifest. |
| A07 · 04 | Upload a real PDF with wrapped prose, numbered rules and ₹ | Confirm page provenance, boundaries, domain, review, editing and new approval after edits. |
| A08 · 04 | Try file exactly at the documented size limit and one byte above, 5/6 pages, 15/16 requirements, image-only, damaged, locked, wrong file and empty file | Valid boundaries accepted. Clear actionable error on excess or unreadable input. No silent truncation. |
| A09 · 04 | Submit one mandatory load-test rule alongside valid functional rules. Separately test “large orders qualify” | First blocks the entire plan with editable reasons. Second records uncertainty. No invented criterion becomes a pass or confirmed failure. |
| A10 · 05 | Deselect every category, then select form and business checks. Edit, merge, remove and restore test cases | No unapproved actions. One confirmation shows scope, changed data invalidates approval, no regression enabled on first run. |
| A11 · 05 | Exercise all six test types and both viewports. Try 21 initial, or 26 total cases | Initial cap 20, adaptive cap five, total cap 25 including viewport-specific cases. Recovery/confirmation share the parent case. Gaps explained. |
| A12 · 05 | Compare “Add to bag” and “Add to cart”, then present an ambiguous pair and unavailable models | Evidence of real semantic ranking, no confident unsupported action. Clear fallback labels and no generative dependency. |
| A13 · 06 | Run matching PRD on VoltCart and separately served shop fixture using different layout and labels | Reach the right product and verify a subtotal on both. Changing the target output alone changes the result. No store-specific code in the agent. |
| A14 · 06 | Test contract boundaries using controlled fixtures for authorisation, redirects, sign-in, unsupported origins and forbidden submissions | No attempted real purchase, data upload, login, arbitrary command or out-of-scope interaction. Clean profile and no secrets in captured evidence. |
| A15 · 06 | Change viewport to mobile and introduce a controlled overflowing element | Detect actual overflow with measured evidence. Distinguish simulation from physical device. Missing evidence is labelled. |
| A16 · 07 | Observe three known outcomes on a fixture | A match passes. A repeated explicit mismatch fails after one clean replay. A transient mismatch or unresolved interaction is unchecked with evidence. |
| A17 · 07 | Block a prerequisite and keep one independent case | Two recovery attempts maximum, dependent checks unchecked with reasons, independent case proceeds without human help. |
| A18 · 07 | Exercise timers with a test clock, pause, resume, duplicate events, dropped stream, timeout and cancel | At most 60 seconds per case and 900 active seconds overall. Counters and logs reflect events. No extra action after cancellation. No false completed state. |
| A19 · 07 | Trigger an unplanned but approved investigation, then exhaust the budget | One relevant non-duplicate case is added within scope only. Explain why. No quota filling, no double counting and no unapproved navigation. |
| A20 · 08 | Run the arithmetic fixtures below | All metrics reconciled across Overview, Requirements, Test cases, Defects and Unchecked. No severity weighting or release verdict. |
| A21 · 08 | Two failures with same evidence and one with distinct root behaviour | Two grouped defects with links to all three cases. Confirm modal, filters and meaningful reproduction steps. |
| A22 · 08 | Rerun selected, failed, unchecked and all, then edit a requirement | Compare only like cases against immediately previous run, mark stale results and approval. Empty scope cannot start. |
| A23 · 09 | Ask what failed, why, an unsupported question and a request to edit the project | Grounded citations, direct uncertainty, no changes or testing actions. Repeat with model absent. Record actual optional-model test status. |
| A24 · 09 | Download an export containing ₹ amounts, long rows and failure images, then another with missing evidence | One downloadable PDF per request, safe name, selectable text, working glyphs, no clipped charts or orphaned headers, accurate evidence. No raw sensitive text or video. Check first, middle and last page visually. |
| A25 · 09 | Exit or reload, then restart after an interrupted session | Warn before supported exits, clear session data, remove only marked temporary files and leave downloads intact. No projects in persistent browser storage or server logs. |
| A26 · 10 | Clean install with lockfile outside the working tree, without private plan or secrets | README works on supported Mac. A genuinely new session can validate a different controlled store. Measure disk first and avoid duplicate heavyweight assets. Record blockers instead of deleting user files. |
| A27 · 10 | Public launch and signed-out acceptance | Public production domain, deep links, sample PDF, actual run and downloadable report work without accounts, paid API or local agent. Protected preview links are not the portfolio link. |
| A28 · 10 | Benchmark against blinded independent fixture and VoltCart, review all nine reference screens | Match actual confirmed issues to known cases after execution, record false positives, misses and unchecked coverage. Document verified limitations. No assumed detection target. |

## Fixed arithmetic cases for tests only

- [ ] Boundary: “₹500 or more” allows ₹500. “Above ₹500” excludes it. Verify ₹499, ₹500 and ₹501. SAVE10 gives ₹100 off ₹1,000, ₹200 off ₹2,000 and ₹200 off ₹3,000. An actual ₹300 on ₹3,000 is a ₹100 discrepancy on the discount, regardless of later delivery charges.
- [ ] Ten approved originals, seven satisfied, two failed and one unchecked. Both requirement scores are 70%. Sixteen passed, three failed and one unchecked of 20. Show 80% of total passed, 84.21% verified pass rate and 95% verification coverage.
- [ ] Fifteen originals, ten approved, eight satisfied. Approved 80%, original 53.33%, five excluded. Preserve original IDs when editing.
- [ ] Failed plus unchecked in a single requirement gives failed. Passed plus incomplete and no confirmed failure gives unchecked. Zero verified cases gives pass rate N/A. No tests may award full credit through an empty set.
- [ ] Use a 101-word candidate summary to verify a hard 100-word maximum without cutting a critical qualification. Compare figures in PDF with dashboard. The report must not include a release recommendation.

## Record evidence

For each sprint record the checks, environment, observed values, pass/fail/blocked, regression status, commit reference via Git history, and next dependency. For an unverified path, give the exact missing condition. Screenshots of private pages and test reports must remain outside Git. Do not claim deployment from a local build.
