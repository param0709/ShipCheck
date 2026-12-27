# 01 · ShipCheck master product specification

Approved decisions through Q190 · 26 December 2026 · MVP · [Start here](../START_HERE.md)

**Product promise.** A startup PM supplies a written product requirement and sees which observable website behaviours match it, which discrepancies reproduce and what remains unverified. ShipCheck links each conclusion back to the relevant requirement and evidence. The PM owns the launch decision.

**Proof of value.** A visitor can use the hosted demo without installing anything. A second user can point the Mac agent at a different authorised e-commerce site and check a matching PRD. The same requirement can succeed or fail on different implementations. A failed interaction alone cannot establish a product defect.

## P1 · Users, modes and boundaries · Q1–19, Q43–54, Q174–180

- Primary user is an early-stage product manager. Secondary use is an APM portfolio demonstration. Use plain English, a readable activity feed and optional technical details.
- Public Vercel site offers a marketing page, setup instructions, sample PDFs and working VoltCart demo. A user may open the storefront in a new tab or inspect the embedded preview. Keep the actual test context isolated from manual browsing.
- External mode launches a separate local dashboard from Terminal. Accept authorised login-free HTTP(S) pages including local development origins. A fresh Chrome context runs on the user's machine. The Vercel UI never receives local browser commands or PRD content.
- E-commerce is the only action library for launch. Generalise across layouts through semantics and observation. Support catalogue search, sorting, filters, product details, cart, quantities, coupons, delivery rules, checkout form constraints and permitted multi-step journeys. Real sites can lack selectors, inventory or safe test data. Report the limits.
- No sign-in, credential capture, CAPTCHA solving, purchases, actual bookings, outgoing forms with real effects, destructive changes, live merchant feeds, payments, paid APIs, remote AI provider or external analytics. Only VoltCart and a controlled sandbox may simulate order confirmation. No unbounded web exploration.
- One terminal agent and one website in a single TypeScript repository. Independently usable lightweight AI by default. Optional local generation cannot be required for first use. No standalone PRD authoring tool, quality audit, project database, issue tracker or release recommendation.

## P2 · Session and intake · Q20–42, Q109–118

1. **Website details.** Name, URL, project description and authorisation confirmation in external mode. Proposed default is optional description. Demo mode supplies name and preview automatically. Explain that testing is temporary.
2. **Upload PRD.** Accept one English, text-based PDF up to 5 MB and five pages. Support different layouts with selectable text. Allow local preview, remove and replace. Include a sample and blank template. No extraction from screenshots, password-gated links or scanned-only documents. Enforce the same parser for samples. Reject excess or unreadable files inline with a remedy.
3. **Review requirements.** Identify candidate domain and ask for confirmation. Extract at most 15 active requirements. Show original source and page, feature, description, category, preconditions, expected behaviour, limits, testability and assumptions. Equal priority for all. Expand a row to inspect, add, edit, delete or merge using the editor. Never truncate additional items silently. Preserve original IDs and source references through edits.
4. **Testing preferences.** Select categories explicitly via checkbox tiles. Functional, responsive, business rules, regression, form validation and end-to-end. Enable regression only after a completed run in this session. Support simulated desktop 1440 × 900 and mobile 390 × 844. No claim of physical-device testing.
5. **Review test plan.** Group by requirement. Select, add, edit, remove, and collectively approve in one modal. Show permitted origin, constraints, viewports, chosen tests, exclusions, maximum additional tests and active-time budget. A change to a prior input invalidates the affected plan and approval. A changed requirement version starts a distinct comparison scope.
6. **Run validation.** Execute the approved plan with bounded investigation as specified below. Do not interrupt to ask for help. Pause, resume or cancel are user controls.
7. **Report.** View results, ask questions, export on demand, rerun a chosen scope, edit requirements or start fresh. Before exit or reset, warn about session loss and offer the report when available.

Steps reveal progressively in one page. Completed steps collapse into compact editable summaries before approval. Keep draft state through normal step navigation. Reload or exit can lose the session.

## P3 · Test semantics · Q22–27, Q55–70, Q119–129, Q182–183

| Constraint | Contract |
|---|---|
| Scope | A mandatory, explicitly unsupported capability blocks approval of the whole PRD until corrected. Keep editable draft. Ambiguous but potentially testable statements can use documented assumptions. Unjustified expectations remain unchecked. |
| Case types | Positive, negative, boundary, edge case, multi-step and state consistency as applicable. Each case cites a requirement and specifies observable conditions. |
| Standard mode | Aim for at least one executable case per approved requirement. Up to 20 initially and up to five added during the run, maximum 25 combined. Each viewport execution consumes one slot. Display unserved coverage and let the PM reprioritise tests by selection before approval. |
| Autonomy | One approval, one active test, no expansion of permissions. An additional test needs a recorded reason, inherited permission, existing requirement, independent assertion and remaining budget. No duplication. |
| Recovery | Two alternative interaction attempts after an initial failure. Avoid repeating side effects. A single clean rerun confirms a mismatch. Include recovery and confirmation within the same bounded case. |
| Limits | Adaptive timing up to 60 seconds per logical case, 15 minutes of total active execution. Count retries against time. Pause at a safe boundary, exclude paused time, resume from the next pending case. Cancellation stops new actions. |
| Evidence | Preserve expected and observed values, timestamps, test ID, requirement, action history, viewport, browser details and masked screenshot if available. No video. Unavailable evidence must be labelled. |
| Defects | Report only independently reproduced mismatches. Provide description, reproduction steps and severity, without speculative fixes. Group only compatible evidence. |
| Memory | Use current-session observations. Retain the latest and immediately preceding completed comparison scope. No persistent project history. |

**Assistant.** Available after extraction. Open a right panel with visible mode. Explain current requirements, planned tests, results, issues, unchecked items and evidence. Cite R/TC/DEF IDs. It is read-only and must decline unsupported claims. No project modification, code execution or unrelated general chat.

## P4 · Results and export · Q130–151

- A satisfied requirement has at least one meaningful check and complete verified success across its applicable approved coverage. Any confirmed failure takes precedence. Otherwise incomplete, unstable or blocked coverage is unchecked. Indicate exclusions separately. A partial selection must not silently turn incomplete coverage green.
- Preserve both original PRD and approved scope measures. Display test results separately from requirement scores. Full calculations and an example are in [Architecture](02-Architecture.md).
- Tabs, layout and all data fields are defined in [Design](03-Design.md). Dashboard includes 13 metrics and four charts. Generate a plain executive summary of **at most 100 words** from measured facts. The summary must avoid conclusions beyond the tested scope.
- Show high, medium and low defect severity. Group matching failures with links to each affected case. Keep requirement weights equal. Unchecked cases retain reasons, action history, last safe evidence and dependencies.
- Rerun all, failed, unchecked or selected tests in the session. Reapprove the changed scope. Compare against the preceding run only on shared, unchanged cases and identify scope changes. No import, historical dashboard or JSON persistence.
- One PDF on request, named `ProjectName_Validation_Report.pdf` after safe filename sanitisation. Include a branded cover, measured summary, charts, requirement mapping, test results, defects with steps, compressed masked failure evidence, unchecked reasons, assumptions and relevant regression comparison. No full debug logs, release verdict or solution recommendations.

## P5 · VoltCart and independent measurement

One lean, permanently defective consumer-electronics shop with 10 synthetic products in two categories. Use local assets. Provide real search, sorting, filters, item details, cart, coupon, delivery, checkout and simulated confirmation. Use no logins, live data, payment providers or tutorial. Include exactly ten intentional functional defects. Keep expected findings and review fixtures outside the production graph. The tester must use visible interactions only. Known defect names and counts never appear as hints in the product.

**Proposed reproducible fixture.** Include Studio headphones at ₹3,000 and Wireless earbuds at ₹1,200. SAVE10 gives 10% off on ₹500 or more, capped at ₹200. Document rounding and delivery separately. A buggy cart may show ₹300 off on ₹3,000. A clean cart should show ₹200. A reference screenshot is never the source of an expected value. The sample PRD, the functioning storefront and an independent QA fixture should be distinct artefacts.

## P6 · Definition of completion

A user can download a readable PDF from observed results and trace a reported discrepancy to its input and observed output. A second, unfamiliar authorised fixture can be exercised through Playwright. Failure and ambiguity paths are demonstrable. Test progress, scores and assistant answers are computed from the session. Apply the [acceptance checks](07-Acceptance.md), document any missing evidence and preserve all previously verified features. No earlier requirement may disappear for convenience.

## Decision index

| Decisions | Owner in this kit |
|---|---|
| Q1–28 | P1–P3 and agent contract |
| Q29–54 | P2, P5 and scope audit |
| Q55–70 | P3 and execution checks |
| Q71–108 | Visual system, site copy and setup |
| Q109–129 | Seven-step workspace and assistant |
| Q130–151 | P4, calculations and export checks |
| Q152–173 | Architecture and deployment |
| Q174–190 | Conflicts, milestones, verification and prompt guardrails |

Later explicit selections govern earlier alternatives. [Audit](04-Audit.md) flags how overlapping decisions have been interpreted.
