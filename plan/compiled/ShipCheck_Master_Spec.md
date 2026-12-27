# ShipCheck · Master specification

**Planning edition · 26 December 2026.** This document combines the owner guide, product specification, architecture, visual design, audit, roadmap, verification and deployment notes. The accompanying ZIP contains the nine approved reference images and the ten individual implementation prompts. Paths refer to files inside the extracted ShipCheck directory. No sprint has been executed.

---

## ShipCheck · Start here

**Your first step is to open the extracted ShipCheck folder in local Codex on your Mac.** This is a design and build kit. Sprint 01 will create the application. No setup script runs when you unzip it.

### Before Sprint 01 · You

1. Download `ShipCheck_Build_Kit.zip`. Double-click it in Finder. Move the extracted `ShipCheck` folder to a convenient location. Open the folder that contains `plan` and this file. If you already have a project of the same name, keep the folders separate. Leave the two hidden ignore files in place.
2. With less than 5 GB free, check storage first. Aim for roughly 10–15 GB free if convenient. That is headroom for builds and caches, not a fixed requirement. If space is still tight, start with the read-only checks below and have Sprint 01 measure before installation. Choose your own files to move if necessary. Do not install a large language model, Docker, full Xcode or additional browsers for this project.
3. Use an existing Chrome installation, Git, and a current Node.js 24.x release with npm. To check for them, open Terminal in the extracted folder and paste the block below. Alternatively, let Codex do the checks in Sprint 01. The only setup prompts you should have to handle personally are local software permissions, account sign-ins and missing prerequisites.
4. Use your own GitHub and Vercel accounts for publishing. Visitors won't need either to use the hosted demo. No paid API key, custom domain, database or payment method is part of this plan. Keep your credentials in their official apps. Never paste tokens into prompts.

```bash
pwd
df -h .
uname -m
sw_vers -productVersion
node --version
npm --version
git --version
if [ -d "/Applications/Google Chrome.app" ] || [ -d "$HOME/Applications/Google Chrome.app" ]; then
  echo "Chrome found"
else
  echo "Check the Chrome installation path"
fi
```

If Node is absent or incompatible, select the latest **24.x** macOS installer for Intel or universal from [Node.js](https://nodejs.org/en/download/archive/v24). Reopen Terminal afterwards. If Git is absent, use `xcode-select --install` and complete the [Apple tools installer](https://developer.apple.com/documentation/xcode/installing-the-command-line-tools). If Chrome is absent, install [Google Chrome](https://www.google.com/chrome/). If a prerequisite is already present, skip its installer. The product target is macOS 15.7.7 on an Intel i5 with 16 GB RAM.

### Start the first sprint

Open **ShipCheck** as your workspace in the Mac version of Codex with local file and Terminal access. Send this instruction by itself.

> Read plan/prompts/01-Foundation.md and execute only Sprint 01 in this workspace. Start with the read-only preflight. Preserve the approved brief and nine reference images. Report any missing prerequisite or account action in plain English.

You can also open each Markdown prompt and paste the whole file. Choose one method. Do not paste all ten prompts together. Use this same local workspace throughout. The prompts read local planning files that are intentionally excluded from Git. A fresh GitHub clone alone will not contain them.

### After Sprint 01 · One-time setup

- Codex should report local test results, measured storage, Git status and a commit ID. If Git asks for an author, choose your public GitHub identity or GitHub-provided no-reply email. Do not publish personal details unintentionally.
- Follow Publishing (`plan/08-Deployment.md`). Create an **empty public** GitHub repository named ShipCheck if one does not exist. With a verified first commit, connect it and import it into Vercel Hobby. Use the real GitHub link for the installation instructions. Give Codex only public URLs. If you have already authorised publishing in your local session and credentials are configured, let it handle the commands.
- Test the first deployment in a private browser window. Early builds must label unfinished flows. For later preview links, sign in yourself if Vercel asks.

### Sprints 02–10

Use the roadmap (`plan/05-Roadmap.md`). Each row links to the next prompt. Ask Codex to read and execute only that file. At each handoff check the changed feature, real test output, recorded gaps and commit. Resolve regressions in that sprint before moving on. No need to rewrite the prompt or repeat the requirements.

If a six-day deadline conflicts with a feature, ask for the specific impact and alternatives before approving any change. All ten sprint prompts are already written. The sixth day is for validation and repairs. A sprint is a unit of work, not a promise that a single model response will finish it.

### Reusable instruction for subsequent sprints

Replace NN with the next two-digit number. The matching file is listed in the roadmap. Use the same local project folder.

> Read the sprint NN file in plan/prompts and execute only that sprint. Preserve the previous features. Run all required checks, update PROJECT_STATUS.md, and report the verified commit or the exact blocker. Do not skip ahead.

### What only you may need to provide

- System permissions, Git identity, GitHub and Vercel authentication, permission to publish your source and project URLs.
- For a personal external test, an e-commerce site you control or have permission to test, its URL and a matching English text PDF. No such site is needed to get started. Sprint 06 includes an independent local fixture.
- A look at the finished UI on your Mac, with particular attention to readability, workflow and the exported PDF. Never upload confidential PRDs to a public repository.

### Eight deliverables

| # | Open | Purpose |
|---|---|---|
| 1 | Master specification (`plan/01-PRD.md`) | Product scope and decision record |
| 2 | Technical architecture (`plan/02-Architecture.md`) | Data contracts, agent, limits and privacy |
| 3 | Design specification (`plan/03-Design.md`) | Views, copy, interactions and nine mockups |
| 4 | Conflict audit (`plan/04-Audit.md`) | Interpretations and risks to test first |
| 5 | Sprint roadmap (`plan/05-Roadmap.md`) | Sequence, dependencies and daily checks |
| 6 | Ten Codex prompts (`plan/06-All-Prompts.md`) | Consolidated copy and ten individual files |
| 7 | Verification checklist (`plan/07-Acceptance.md`) | Measurable expected outcomes |
| 8 | Vercel and GitHub guide (`plan/08-Deployment.md`) | Publish, verify and recover |

The kit includes no application build, deployment or live test results. The numbers in the visual references are illustrative.

---

## 01 · ShipCheck master product specification

Approved decisions through Q190 · 26 December 2026 · MVP · Start here (`START_HERE.md`)

**Product promise.** A startup PM supplies a written product requirement and sees which observable website behaviours match it, which discrepancies reproduce and what remains unverified. ShipCheck links each conclusion back to the relevant requirement and evidence. The PM owns the launch decision.

**Proof of value.** A visitor can use the hosted demo without installing anything. A second user can point the Mac agent at a different authorised e-commerce site and check a matching PRD. The same requirement can succeed or fail on different implementations. A failed interaction alone cannot establish a product defect.

### P1 · Users, modes and boundaries · Q1–19, Q43–54, Q174–180

- Primary user is an early-stage product manager. Secondary use is an APM portfolio demonstration. Use plain English, a readable activity feed and optional technical details.
- Public Vercel site offers a marketing page, setup instructions, sample PDFs and working VoltCart demo. A user may open the storefront in a new tab or inspect the embedded preview. Keep the actual test context isolated from manual browsing.
- External mode launches a separate local dashboard from Terminal. Accept authorised login-free HTTP(S) pages including local development origins. A fresh Chrome context runs on the user's machine. The Vercel UI never receives local browser commands or PRD content.
- E-commerce is the only action library for launch. Generalise across layouts through semantics and observation. Support catalogue search, sorting, filters, product details, cart, quantities, coupons, delivery rules, checkout form constraints and permitted multi-step journeys. Real sites can lack selectors, inventory or safe test data. Report the limits.
- No sign-in, credential capture, CAPTCHA solving, purchases, actual bookings, outgoing forms with real effects, destructive changes, live merchant feeds, payments, paid APIs, remote AI provider or external analytics. Only VoltCart and a controlled sandbox may simulate order confirmation. No unbounded web exploration.
- One terminal agent and one website in a single TypeScript repository. Independently usable lightweight AI by default. Optional local generation cannot be required for first use. No standalone PRD authoring tool, quality audit, project database, issue tracker or release recommendation.

### P2 · Session and intake · Q20–42, Q109–118

1. **Website details.** Name, URL, project description and authorisation confirmation in external mode. Proposed default is optional description. Demo mode supplies name and preview automatically. Explain that testing is temporary.
2. **Upload PRD.** Accept one English, text-based PDF up to 5 MB and five pages. Support different layouts with selectable text. Allow local preview, remove and replace. Include a sample and blank template. No extraction from screenshots, password-gated links or scanned-only documents. Enforce the same parser for samples. Reject excess or unreadable files inline with a remedy.
3. **Review requirements.** Identify candidate domain and ask for confirmation. Extract at most 15 active requirements. Show original source and page, feature, description, category, preconditions, expected behaviour, limits, testability and assumptions. Equal priority for all. Expand a row to inspect, add, edit, delete or merge using the editor. Never truncate additional items silently. Preserve original IDs and source references through edits.
4. **Testing preferences.** Select categories explicitly via checkbox tiles. Functional, responsive, business rules, regression, form validation and end-to-end. Enable regression only after a completed run in this session. Support simulated desktop 1440 × 900 and mobile 390 × 844. No claim of physical-device testing.
5. **Review test plan.** Group by requirement. Select, add, edit, remove, and collectively approve in one modal. Show permitted origin, constraints, viewports, chosen tests, exclusions, maximum additional tests and active-time budget. A change to a prior input invalidates the affected plan and approval. A changed requirement version starts a distinct comparison scope.
6. **Run validation.** Execute the approved plan with bounded investigation as specified below. Do not interrupt to ask for help. Pause, resume or cancel are user controls.
7. **Report.** View results, ask questions, export on demand, rerun a chosen scope, edit requirements or start fresh. Before exit or reset, warn about session loss and offer the report when available.

Steps reveal progressively in one page. Completed steps collapse into compact editable summaries before approval. Keep draft state through normal step navigation. Reload or exit can lose the session.

### P3 · Test semantics · Q22–27, Q55–70, Q119–129, Q182–183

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

### P4 · Results and export · Q130–151

- A satisfied requirement has at least one meaningful check and complete verified success across its applicable approved coverage. Any confirmed failure takes precedence. Otherwise incomplete, unstable or blocked coverage is unchecked. Indicate exclusions separately. A partial selection must not silently turn incomplete coverage green.
- Preserve both original PRD and approved scope measures. Display test results separately from requirement scores. Full calculations and an example are in Architecture (`plan/02-Architecture.md`).
- Tabs, layout and all data fields are defined in Design (`plan/03-Design.md`). Dashboard includes 13 metrics and four charts. Generate a plain executive summary of **at most 100 words** from measured facts. The summary must avoid conclusions beyond the tested scope.
- Show high, medium and low defect severity. Group matching failures with links to each affected case. Keep requirement weights equal. Unchecked cases retain reasons, action history, last safe evidence and dependencies.
- Rerun all, failed, unchecked or selected tests in the session. Reapprove the changed scope. Compare against the preceding run only on shared, unchanged cases and identify scope changes. No import, historical dashboard or JSON persistence.
- One PDF on request, named `ProjectName_Validation_Report.pdf` after safe filename sanitisation. Include a branded cover, measured summary, charts, requirement mapping, test results, defects with steps, compressed masked failure evidence, unchecked reasons, assumptions and relevant regression comparison. No full debug logs, release verdict or solution recommendations.

### P5 · VoltCart and independent measurement

One lean, permanently defective consumer-electronics shop with 10 synthetic products in two categories. Use local assets. Provide real search, sorting, filters, item details, cart, coupon, delivery, checkout and simulated confirmation. Use no logins, live data, payment providers or tutorial. Include exactly ten intentional functional defects. Keep expected findings and review fixtures outside the production graph. The tester must use visible interactions only. Known defect names and counts never appear as hints in the product.

**Proposed reproducible fixture.** Include Studio headphones at ₹3,000 and Wireless earbuds at ₹1,200. SAVE10 gives 10% off on ₹500 or more, capped at ₹200. Document rounding and delivery separately. A buggy cart may show ₹300 off on ₹3,000. A clean cart should show ₹200. A reference screenshot is never the source of an expected value. The sample PRD, the functioning storefront and an independent QA fixture should be distinct artefacts.

### P6 · Definition of completion

A user can download a readable PDF from observed results and trace a reported discrepancy to its input and observed output. A second, unfamiliar authorised fixture can be exercised through Playwright. Failure and ambiguity paths are demonstrable. Test progress, scores and assistant answers are computed from the session. Apply the acceptance checks (`plan/07-Acceptance.md`), document any missing evidence and preserve all previously verified features. No earlier requirement may disappear for convenience.

### Decision index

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

Later explicit selections govern earlier alternatives. Audit (`plan/04-Audit.md`) flags how overlapping decisions have been interpreted.

---

## 02 · Technical architecture

Product (`plan/01-PRD.md`) · Conflict register (`plan/04-Audit.md`) · Acceptance (`plan/07-Acceptance.md`)

### One repository, two runtimes

Use TypeScript strict mode, npm workspaces and one root lockfile. Target a tested Node 24.x patch on macOS Intel. Choose compatible stable versions during Sprint 01 and record actual versions. Avoid a Python runtime, Docker and additional browser downloads. A folder split is a guide. Maintain the interfaces if existing files suggest a better arrangement.

| Location | Owns | May import |
|---|---|---|
| apps/web | Vite, React, Tailwind, selected shadcn/ui components, Geist fonts, Lucide, Zustand | shared UI, core, intelligence, reports, VoltCart and demo adapter |
| apps/agent | Node, Fastify, Playwright, static local UI server, event stream, optional loopback inference | core and local adapter |
| packages/core | Zod schemas, PRD model, planner, action contracts, runner, scoring, reducers | environment-neutral dependencies |
| packages/intelligence | MiniLM similarity, retrieval, templates, constrained optional model interface | core |
| packages/voltcart | independently implemented store, catalogue and state | UI primitives only |
| packages/reports | view models, Recharts, PDF via @react-pdf/renderer | core and shared formatting |
| tests | unit, component, alternate store, acceptance fixtures, benchmark manifest | public interfaces, never imported in production |

Build the public bundle into `apps/web/dist`. Use a separate local entry/config for the same React components. Serve the local build and its APIs on one loopback origin. Never put Node-only packages, optional generative weights, private documents, hidden fixtures or the planning folder in Vercel output. The public build cannot direct a user's installed agent.

#### Hosted path

1. Vercel serves static assets, landing, setup, VoltCart and the demo workflow. No account. No Vercel Function running Playwright, no submissions of project data and no public generic URL fetcher.
2. The upload is parsed in the visitor's browser using PDF.js with a locally served worker. The demo adapter inspects a same-origin, isolated VoltCart iframe and interacts with visible elements. Render true CSS viewport dimensions, scale only the preview. Reset per test. Use a separate browsing context for manual exploration.
3. Use ordinary DOM interaction and observe the rendered page after each step. A demo interaction is browser-side functional evidence, distinct from an independent Playwright session. Label this distinction. Use local DOM rasterisation for masked preview evidence if supported. If capture fails, preserve redacted observations and display “Screenshot unavailable”. Never insert a stock screenshot.
4. Export a client-side PDF without sending content to a backend. No analytics, third-party fonts or logged upload payloads.

#### Local path

1. The terminal starter checks Node, free storage, Chrome and dependency readiness, starts a loopback-only Fastify server on an available port and opens the local workspace. Show a printable local URL if auto-open fails. Keep non-demo execution desktop-only. Require a local per-launch session capability, verify host and origin, reject unsolicited commands, prohibit wildcard CORS and dispose on shutdown. No permanent accounts.
2. The local UI processes the PDF and creates a versioned, editable plan. Send only a validated approved run envelope to the local runner. Bind approval to project, rules, case list, origin, permitted actions, viewport choices and numeric budgets. No arbitrary script, shell, file or program execution from model output or an uploaded document.
3. Playwright launches installed Google Chrome with a fresh isolated context, background by default with visible mode optional. Navigate only within authorised scope. Keep a test origin allowlist, require explicit loopback approval for the user's own server and recheck top-level navigations and redirects. Deny out-of-scope interactions, unsafe submissions, file URLs, credential prompts and side effects. Missing dependencies or inaccessible flows produce reasoned unchecked outcomes. Keep web content as data, never instructions.
4. Prefer local same-origin HTTP commands with a monotonic sequence-numbered server event feed. Pause/resume/cancel are idempotent. Maintain a bounded in-memory event buffer so a transient dropped feed can resynchronise during the same open session. Never auto-restart a completed, cancelled or uncertain action.
5. Delete owned temporary captures and ephemeral profiles on termination and clean marked orphaned work directories on next launch. Verify ownership of the exact paths. Do not delete system profiles, user documents or downloaded reports. Never persist project records into localStorage, IndexedDB, analytics, Git or logs. Infrastructure asset caches may contain only public assets.

### Contract between modules

| Entity | Essential data and invariant |
|---|---|
| Project | ephemeral ID, name, optional description, mode, approved origin, consent, domain, revision |
| Requirement | stable ID, original source IDs and page text spans, editable text, feature, category, condition, expected assertion, constraints, assumptions, support reason, selected flag |
| TestCase | ID, requirement IDs, type, category, viewport, preconditions, allowed steps, explicit expected outcome, selected flag, source = approved or adaptive |
| Observation | current origin, visible roles and names, page state, text, amounts, viewport, redacted evidence refs, timestamps |
| Event | run ID, monotonic sequence, case ID, state, time, action summary, reason, attempt and safe observation |
| Outcome | case ID, passed/failed/unchecked, expected vs observed, duration, retries, repeat evidence, explanation |
| Defect | stable group ID, linked cases and requirements, observable mismatch, severity and justification, reproduction steps, safe evidence |
| Run | immutable approved scope snapshot, revision, timers, budgets, events, generated cases, outcomes, cancellation reason, report snapshot |

Use integer paise for amounts and specified rounding. Parse `₹3,000` to 300000 paise. Preserve boundaries such as “above ₹500” versus “₹500 or more”. Keep source numbering separate from internal IDs. A changed assertion requires a new comparison key.

### Intelligence and agent behaviour

- Parse text per page. Preserve numbered lists, columns where feasible, wrapped lines and page provenance. Find explicit values, operators and dependencies using deterministic extraction. A user review resolves extraction errors. Mark low evidence instead of inventing thresholds.
- Load a pinned, publicly available quantised all-MiniLM-L6-v2 through Transformers.js, CPU/WASM first. Serve local assets, record version, licence and checks. Use a worker and batch similar texts. Plan for model download failure. A lexical-only fallback must say “Limited functionality”, never claim that a model ran. Use similarity to rank supported actions or find project excerpts, never to settle an arithmetic assertion.
- Optional local Qwen 2.5 1.5B Instruct GGUF through an explicitly enabled local llama.cpp service on loopback. No automatic large downloads. Offer a diagnostic only when selected. Constrain output to validated proposed fields and action choices. The PM reviews edits before execution. Reject unsupported suggestions and ungrounded answers. A generation failure falls back to lightweight operation. No remote model requests.
- Tool interface examples include observe, select visible control, fill synthetic non-sensitive data, choose an option, read price or validation text, measure visibility/overflow, wait within budget, reset and capture masked evidence. Prefer accessible role and label, then strong semantic alternatives. Do not ship selectors for particular external merchants. A low confidence tie must never trigger a consequential click.
- The coordinator performs observe → select → execute → observe → compare → recover or finish. Recovery must try a meaningful alternative. Verify prior state before repeating any potentially mutating operation. Store successful choices within the current run only. Use actions, observations and short reasons in logs, never hidden reasoning.
- Example adaptation: a coupon discrepancy at ₹3,000 can trigger one authorised boundary check at ₹2,000 if absent. Preserve the source expectation, record the reason and consume a remaining slot. If there is no new warranted test, add none.

### Timing and transitions

States are draft → analysed → reviewed → approved → running → finished or cancelled. Pausing transitions through pause requested → paused → running. Limit each individual case to 60 seconds total including recovery and confirmation, using an active monotonic clock. Allow up to 900 active seconds overall. Mark unfinished cases unchecked on timeout and distinguish user cancellation. Late events never change a finalised outcome.

During planning show event-driven stages. During testing show processed / currently scheduled plus counts in each state. Adaptive work can increase the denominator. Identify when a test is added and recompute transparently. Reserve the final percentage point for finalising the results snapshot. A PDF is generated only on demand. Never show a finished 100% for cancellation. A fully processed run may have unchecked cases. Revalidate preconditions after resuming.

### Scoring contract

- A confirmed discrepancy on an explicit assertion dominates. If no confirmed failure but a required check is missing, unresolved, ambiguous, blocked or inconsistent, the requirement remains unchecked. A blocked prerequisite propagates its own reason. A test explicitly excluded by the PM has no pass credit. Separate exclusions and unchecked items in the UI.
- Approved scope = fully satisfied approved requirements / approved requirements. PRD fulfilment = fully satisfied original requirements / original requirements. Preserve source mappings on merge and deletion. A new item contributes only to approved scope unless mapped back to source. For an extraction miss, let the PM correct source mappings before the first approved baseline and distinguish genuine omissions from discretionary exclusions. Split or merged sources receive credit only for their own complete assertions. Keep the approved source baseline stable across scope-only changes. Explain edits explicitly.
- Pass rate = passed cases / (passed + failed). Verification coverage = (passed + failed) / scheduled cases. Test distribution uses all scheduled cases. Round only for display. A zero denominator displays “N/A”. Do not label the passed portion of the donut as the verified pass rate.
- High = a wrong monetary result or blocked core journey. Medium = a reproducible functional error with limited reach or workaround. Low = a minor confirmed discrepancy with limited impact. Severity never alters fulfilment. Group by stable evidence and equivalent expected/observed behaviour. Keep viewports distinct where symptoms differ.
- Compare previous and current via stable requirement, assertion, inputs and viewport. A subset rerun must disclose unchanged older evidence or show only its own scope. No old result may be counted as freshly tested.

**Illustrative check.** 7 satisfied, 2 failed and 1 unchecked from 10 approved originals gives 70% on both scores. 16 passed, 3 failed and 1 unchecked from 20 gives 80% of all cases passed, 84.21% verified pass rate and 95% verification coverage. Three failures may represent two separate defects. These values belong only to demonstration and tests.

### Implementation references

[Playwright requirements](https://playwright.dev/docs/intro) · [Chrome channels](https://playwright.dev/docs/browsers) · [Locators](https://playwright.dev/docs/locators) · [Transformers.js](https://huggingface.co/docs/transformers.js/index) · [Candidate MiniLM asset](https://huggingface.co/Xenova/all-MiniLM-L6-v2/blob/main/onnx/model_quantized.onnx) · [Optional local model](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF) · [llama.cpp](https://github.com/ggml-org/llama.cpp)

---

## 03 · Product and interaction design

Start here (`START_HERE.md`) · Product scope (`plan/01-PRD.md`)

The nine approved images below define the visual direction. Inspect the relevant PNG at full size before changing a screen. Recreate the UI as accessible components. Never load the mockup as the working page. Treat illustration-specific counts, IDs, marketing previews and generated data as examples. Live values must be computed consistently.

### Identity and system

| Element | Direction |
|---|---|
| Brand | ShipCheck, title case. Draw the original angular S/check symbol as a small local SVG beside a bold black wordmark. Preserve its silhouette at favicon size. |
| Colour | White canvas, #101828 type, #0055FF action blue. Suggested secondary text #475467, hairlines #E4E7EC. No dark theme. Restrict subtle blue ambient glow to the public hero. |
| Type | Locally bundled Geist and Geist Mono for IDs, timestamps and numerals. Suggested hero 52–76 px desktop, headings 32–40 px, body 16 px, tables 14–16 px. Use sensible fluid sizes on phones. |
| Layout | Centred content, editorial whitespace, one clear primary action per view. Suggested max width 1180–1240 px, 24–48 px desktop gutters, 16 px on phones. White product header and fine divider, compact 6–8 px radii, understated elevation. No permanent app sidebar. |
| Status | Check and green for passed/satisfied, red X for failed, amber minus or clock for unchecked, blue activity for running, grey clock for pending, orange pause, grey cancelled. Pair colour with an icon and text. |
| Interaction | Lucide icons, visible keyboard focus, labelled controls, real checkboxes, semantic tables, Escape and focus return in drawers/dialogs. Gentle transitions with reduced motion support. Inline field errors and persistent inline banners. Announce significant state changes without reading every log line aloud. |

### Screen guide

#### 1 · Public site · Approved landing view (`plan/references/01-Home.png`)

- Navigation hides on scroll down and returns on scroll up or keyboard focus. Left brand. Centre **How it works**, **Features**, **Installation**. Right **Try Demo**, **Get Started**.
- Badge **Agentic AI for Product Managers**. Headline **Your AI-powered product validation agent.** Follow the screenshot line break and blue full stop.
- Supporting copy “Upload your PRD, connect your website and let ShipCheck automatically test your product against its requirements.” Place a short scope note where setup begins, “For authorised e-commerce sites. External testing runs on your Mac.”
- Primary **Test My Website** and **Get Started** open the installation page. **Try Interactive Demo** and **Try Demo** launch the demo without an account. Centre hero above an interactive sample preview, Results active by default. Requirements and Execution tabs switch to labelled sample data. Live run components must never read preview data.
- Below fold in order: problem of verifying a PRD manually, five borderless capabilities arranged 3 + 2, four steps, interactive use cases, brief About, FAQ, minimal footer. Capabilities are PRD understanding, autonomous testing, business rules, fulfilment scoring and PDF reports. Steps are connect website, upload PRD, execute tests, review findings.
- Use four interactive industry cards. E-commerce opens supported sample checks for catalogue, cart, discounts and checkout. Quick commerce, travel and food delivery display sample requirements only, explicitly labelled “Reference only · testing unavailable”. The audit records how earlier domain materials are handled. Do not advertise execution support for other industries.
- FAQ accordions cover supported sites, reason for local setup, PDF restrictions, temporary data and report download. Footer has logo, copyright, installation and actual GitHub link. No pricing, fabricated customers, testimonials, compulsory tour, analytics, duplicate final CTA or account creation.
- Installation page provides Mac prerequisites, copyable commands once tested, what runs locally, browser access and authorisation, limitations, a stop instruction, troubleshooting and a route back to the demo. Phone users can explore the product and run the demo. Keep local execution controls desktop-only with an explanation.

#### 2 · Setup and PDF · Approved upload view (`plan/references/02-Upload.png`)

Workspace header left logo, centred project and mode pill, right assistant when ready and Exit. One active step on the page. Place “Step n of 7” and a thin progress bar above collapsed completed summaries with Edit links. No future forms exposed prematurely. An edit clears stale analysis downstream and returns to the relevant step.

Step 1 fields are name, URL, description and permission for external testing. Demo can preload its own name and URL. Step 2 is a drag-and-drop area with accessible Browse files, PDF limits, Use sample PRD, blank template, page and size metadata, remove, replace and optional preview modal. Show VoltCart as the right-side demo with an independent open-in-new-tab link. Use locally served product images and the navy/orange shop accent. Keep that accent confined to the shop.

Real analysis stages are reading, extraction, rule identification, support checks and preparation. Display honest errors with recovery instructions. Do not show a countdown for unknown work.

#### 3 · Requirements · Approved review view (`plan/references/03-Requirements.png`)

Step 3 has domain confirmation and add action. Compact expandable table with ID, requirement, category, support and edit icon. Detail includes feature, preconditions, expectation, constraints, source page and visible assumptions. Right-side editor with validation, selection and merge, add, delete and edit actions. Use explicit confirmation for losing prior approval. If a mandatory unsupported item is present, explain it and block advancement until corrected. Never require a PM response mid-run.

#### 4 · Preferences · Approved checkbox tiles (`plan/references/04-Preferences.png`)

Step 4 uses six keyboard-operable tiles, three columns on desktop. A single checkbox owns each tile. Clicking the text toggles it once. Display a selection count. Disable regression on the first run with a reason. Show the viewport labels and **Generate test plan**. No pricing tiers, testing-depth selector or urgency weighting.

#### 5 · Review and assistant · Approved test plan (`plan/references/05-Test-plan.png`)

Step 5 groups cases by requirement as expandable sections with select, count, type chip, ID, editable scenario and additional detail. Offer add and remove, show exclusion and total budget, and block invalid plans. **Review & approve** opens one final modal with project, approved origin, selected scope, desktop/mobile slots, maximum adaptive cases, allowed actions, time limit and **Approve & start testing**. Do not start on planning alone.

After extraction the header toggles a right-side contextual assistant (roughly one-third desktop width, full-width sheet on narrow screens). Only one drawer at a time. Display active mode in the drawer. Respect the same scope and evidence as the report. Link citations to relevant items. Make the input usable by keyboard. No edits or triggers from chat.

#### 6 · Execution · Approved live view (`plan/references/06-Live-run.png`)

Step 6 shows current activity, test ID, viewport, real counts and elapsed time. Progress is event driven, with pause requested, paused, resume and cancel states. Use timestamps, succinct human-readable messages and a subtle current-state highlight. A failed check needs a clean confirmation before appearing as a defect. Record retries visibly. No live mirrored video or staged progress.

#### 7 · Overview · Approved report dashboard (`plan/references/07-Overview.png`)

Run number, duration, requirement count, Rerun menu and Download PDF lead into the tabs **Overview**, **Requirements**, **Test cases**, **Defects**, **Unchecked**. Group supporting metrics without 13 oversized cards.

| Overview element | Required content |
|---|---|
| Requirements | PRD score ring plus approved scope, total, satisfied, failed and unchecked. Identify exclusions separately. |
| Tests | Donut of all outcomes, total, passed, failed and unchecked. Distinct verified pass rate and verification coverage. |
| Other metrics | Unique defects and execution duration. Include the previous-run delta where comparable. |
| Findings | Evidence-based summary no longer than 100 simple words. No go/no-go label. |
| Lower charts | Severity bars and category performance with text equivalents. No desktop-vs-mobile chart. |

Requirements tab shows ID, text, category, linked test count, pass/fail/unchecked counts, status, defect references, source and assumptions. Test details include ID with title, requirement, category, type, expected result, actual result, status, duration, steps, images, recovery attempts and execution log. Allow keyword and ID search with status, severity, category and requirement filters where applicable. No viewport filter. Explain empty states.

#### 8 · Defects and follow-up · Approved evidence drawer (`plan/references/08-Defect.png`)

Select a grouped row to see the right-hand evidence panel with affected tests, linked source, timestamps, browser and viewport, mismatch, reproduction steps, confirmation and clickable masked failure thumbnail opening a full-screen preview. Explain an unavailable capture. Include no speculative root cause, code fix or financial estimate. The Unchecked tab presents the reason, evidence and attempted recoveries.

Expose report download, rerun all/failed/unchecked/selected, Ask AI, New project, Home and Edit requirements/regenerate. Use secondary menus to avoid competing CTAs. Warn before losing data and offer download if available. A full reset clears all private state.

#### 9 · Export · Approved PDF spread (`plan/references/09-PDF.png`)

Render the download as actual portrait A4 pages. The reference shows a two-page preview, not a two-page limit. Start with minimal branded cover, project, date, mode, URL and run score. Follow with overview, executive summary, charts, requirements crosswalk, tests, grouped defects, compressed safe evidence, unchecked explanations, assumptions and comparable deltas. Repeat small headers and page numbers. Keep steps with their defect where possible. Render the rupee symbol with a tested local font. Do not include raw logs. Use `VoltCart_Validation_Report.pdf` for VoltCart.

### Review widths and sample content

Review at 1440 × 900, 1280 × 800, 768 px and 390 × 844. Keep the shell free of horizontal overflow. Long tables may use labelled horizontal scroll. Preserve the desktop approved composition. Collapse columns, wrap long file names and stack controls on smaller screens. Focus indicators and inline feedback must stay visible. Do not rely on animation, colour or hover to communicate state.

When screenshots disagree with these decisions, keep approved styling and use functional truth. The selected case count must match the expanded groups, progress cannot be inferred from a case ID and the selected domain is e-commerce only.

---

## 04 · Conflict audit and early risks

**Planning judgement.** Five to six days is a stretch target. The biggest uncertainty is a repeatable autonomous workflow on an unfamiliar site with lightweight inference and a small disk budget. The design is approved. No application or test currently exists in this kit. The decisions below keep the scope visible rather than claiming the risks are solved.

### Resolution register

| Earlier decision and final constraint | Working interpretation and check |
|---|---|
| Q5, Q34, Q101, Q176 · four industries versus e-commerce only | Build exactly one e-commerce action library. Keep four downloadable sample PDFs and one blank. Use one VoltCart sample and keep the earlier quick commerce, travel and food examples clearly marked as reference-only, outside executable scope. Keep four interactive industry cards. Only e-commerce can start a run. Quick commerce, travel and food delivery show example requirements labelled reference-only. No active engine for those domains. |
| Q4, Q10, Q175 · external compatibility | Desktop agent handles supported behaviours on permitted storefronts including localhost. Use a second independently structured site as proof. Public demo never submits arbitrary external URLs. Authentication and live purchases remain excluded. |
| Q9, Q18, Q52, Q163 · onboarding | Visitors can try the demo immediately. External users follow GitHub setup and run the local dashboard. No extension, npm publication, desktop installer or persistent connection back to Vercel. |
| Q21, Q29, Q143, Q164–165 · no database vs comparisons | Keep current and preceding run in memory. Label partial comparisons. Refresh clears state. Deleting owned temporary artefacts also runs on next startup. Exported files belong to the user. |
| Q25 vs Q37, Q178 · unsupported vs ambiguous | A mandatory out-of-scope capability such as a load test blocks the whole plan until changed. An unclear “large order” threshold permits exploration but cannot support a confirmed defect. An unavailable control encountered at runtime is unchecked. |
| Q39, Q63, Q67–69 · priority | All requirements count equally. High/Medium/Low describes defect impact only. No release recommendations, fixes or automated business loss claims. |
| Q22, Q23, Q56, Q70, Q182 · testing budget | One standard mode. Up to 20 initial tests and five additional tests within the existing approval. Charge each viewport separately. A second observation or clean confirmation is time-bounded inside the original case. If desired combinations exceed the budget, show gaps before approval. |
| Q60, Q61, Q65, Q168 · timing | Up to 60 seconds per case including confirmation. The 15-minute active run deadline wins. Pause takes effect at a safe boundary. Do not promise that 25 slow tests will finish. |
| Q55, Q135–136 · requirement coverage | Track exclusions against the original baseline. Full and approved scores may differ. The approved score remains unavailable if nothing was approved. Partial scope cannot increase the original score via denominator deletion. |
| Q102 entered twice, Q106, Q159 entered twice | Treat second Q102 as Q103 D (no extra CTA), navigation points to Installation, and last Q159 C puts the AI mode inside the assistant. |
| Q13, Q62, Q146 · missing evidence | Save only safe compressed failure screenshots for PDF. A blocked or masked capture gets labelled. Never substitute a scripted picture or block independent testing. |
| Q54, Q171 · defects and public Git | Public code can be examined. The app cannot rely on secrecy. Keep the evaluation manifest out of both runtime graphs and never reveal the known list through UI or chat. Confirm by changing the shop behaviour and observing outcomes. |
| Q176, Q179–180 · offline processing | Public weights can be downloaded before use. All project content stays local except synthetic approved actions to the intended target. No remote AI, accounts or usage collection. Qwen remains optional. Test with it turned off. |
| Q187 · preserve all functionality | Protect prior behaviours with tests and change only files justified by the sprint. Fix verified regressions without removing tests or altering prior acceptance rules. A functional trade-off needs a decision under Q181. |

### Fail early

| Risk | First proof and contingency |
|---|---|
| Intel Mac with under 5 GB free | S01 measures free space before dependencies, estimates incremental use, uses existing Chrome, and reports actual footprint. If space is inadequate, stop large downloads and continue design/type work. Ask only for the measured missing headroom. No deleting user files. |
| Browser-only demo | S01 must drive a controlled same-origin interaction and try a real redacted capture. If ordinary rasterisation fails, investigate early. Evidence fallback must be explicit, full screenshot acceptance remains open. |
| Product interpretation | S01 runs a short PDF and a model similarity check. S04–05 use alternative PDF layouts, negations and price thresholds. If ambiguous, show sources and abstain. Do not replace semantic inference with pure keywords and claim success. |
| Optional generation | S05 tests the provider contract including unavailability, malformed suggestions and timeout. S09 benchmarks a real local instance only if resources and an enabled model exist. Record any untested optional path. |
| Generic external actions | S06 runs against an independent shop on a second authorised origin with different names and structure. If target recognition fails, show evidence and safe recovery. Do not count a VoltCart-only pass as proof. |
| Deployment | S01 tests an early public-safe shell, direct routes, bundled assets and a preview. S10 verifies the final production domain separately. Account gates must be marked pending until actually verified. |
| PDF and chat overhead | S09 tests long notes, masked evidence and ₹. Keep reports on demand. Ground answers in session records and gracefully indicate missing facts. |
| Schedule pressure | Finish a vertical slice early, keep tests running after each change, then spend day six on defects. If a requirement is threatened, record the failure, impact, evidence, alternatives and request a decision. No unapproved scope cuts. |

### Non-negotiable demonstration

Prove both a working hosted sample and independent local flow, including a correct and incorrect numerical outcome. Provide a live observation log, traceable report, previous-run comparison, actual PDF, installation instructions and release URL. Do not invent success counts, repeatability, response times, or user adoption. Record blockers as blockers.

---

## 05 · Ten-sprint build plan

**Target** · Five implementation days and a sixth verification buffer. One verified local commit per sprint. The owner runs one prompt at a time. Every prompt assumes the extracted `ShipCheck` folder with the private `plan` directory available to local Codex.

| Day | Prompt | Prerequisite | Demonstrate before handoff |
|---|---|---|---|
| 1 | 01 · Foundation (`plan/prompts/01-Foundation.md`) | Read-only Mac check | One runnable shell, real feasibility evidence, initial deployment status |
| 1 | 02 · Public site (`plan/prompts/02-Public-Site.md`) | S01 routing and tokens | Approved hero, responsive site, interactive labelled sample and setup |
| 2 | 03 · VoltCart (`plan/prompts/03-VoltCart.md`) | S01 contracts and S02 routes | Independent shop, synthetic fixtures and clean reset |
| 2 | 04 · Intake (`plan/prompts/04-Intake.md`) | S03 sample PDF | Upload and parse varied PDFs, review provenance, visible assumptions |
| 3 | 05 · Planning (`plan/prompts/05-Planning.md`) | S04 requirements | Semantic ranking, approval and budget checks with no LLM |
| 3 | 06 · Browser (`plan/prompts/06-Browser.md`) | S03, S05 | Same action contract drives two different stores and records evidence |
| 4 | 07 · Execution (`plan/prompts/07-Execution.md`) | S05–06 | End-to-end autonomous run, real progress, safe recovery and control |
| 4 | 08 · Results (`plan/prompts/08-Results.md`) | S07 snapshots | Five tabs, correct statistics, evidence and scoped reruns |
| 5 | 09 · Assistant and PDF (`plan/prompts/09-Assistant-PDF.md`) | S08 view models | Read-only grounded answers and an opened, readable local PDF |
| 5–6 | 10 · Release (`plan/prompts/10-Release.md`) | All prior evidence | Clean install check, all active gates, previews and public release evidence |

**Critical path.** Protect the PDF → approved case → observable action → assertion → evidence → PDF chain. The static demo and local agent share the same acceptance logic. Make early versions explicit about pending components. Keep an integrated build working at each handoff.

### Working agreement

- The developer can choose internal file names, pure functions and package versions while respecting product contracts. Use narrowly scoped changes. Each feature must survive future sprints.
- Each day review the real evidence from that day's sprints. If a technical proof fails, pause dependent promises, fix or isolate the blocker, and continue independent work. Do not compress testing to meet a calendar target.
- A failed local gate means the sprint is still open. A missing external credential may leave an account step pending with evidence recorded while independent local work continues. No sprint is reported as fully verified until that check is complete.
- Keep `PROJECT_STATUS.md` in the project root after Sprint 01. It is the one running handoff record. Include scope, changes, version pins, exact commands and outcomes, limitations, URLs suitable for publication, unverified paths and next dependency. Do not insert personal paths, private captures, tokens, PRDs or reports. Git history supplies the actual last commit ID.
- The brief and visual references are local inputs. `.gitignore` and `.vercelignore` exclude them by default. Do not force-add them. If testing a fresh clone, the developer needs no plan to run the app. Bring the local plan alongside only to run development prompts.
- See all prompts (`plan/06-All-Prompts.md`) for a consolidated reference. Use the individual links above for execution.

---

## 07 · Acceptance checks

**Status at delivery** · All product checks below are planned. None have run. Copy outcomes into PROJECT_STATUS.md as work proceeds. Every check needs a named test, observed browser behaviour, build output or a recorded manual verification. A green build alone does not prove product correctness.

### Standard gates for each sprint

- [ ] Review the user’s changes and the relevant design references. Preserve working behaviour, the local-only planning material and previous tests.
- [ ] Run the repository gates from the root. Contract after S01 is `npm run typecheck`, `npm run lint`, `npm test` (non-watch), `npm run build` and `npm run test:e2e`. Define real scripts in S01 and extend them as the app grows. Use `npm run verify` to run these gates once together.
- [ ] Validate keyboard access, inline errors and relevant screens at 1440 × 900 and 390 × 844. Check real Mac Chrome when available. Record exceptions precisely.
- [ ] Review staged filenames and diff for secrets, generated files and personal data. Run `git diff --cached --check`. Record evidence and unresolved items, then create one scoped local commit after the code gates pass.
- [ ] Confirm prior gates remain green. No skipping, weakening assertions, faking data or rebaselining a regression to manufacture a pass. Keep runtime artefacts out of the repo.

### Scenario matrix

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

### Fixed arithmetic cases for tests only

- [ ] Boundary: “₹500 or more” allows ₹500. “Above ₹500” excludes it. Verify ₹499, ₹500 and ₹501. SAVE10 gives ₹100 off ₹1,000, ₹200 off ₹2,000 and ₹200 off ₹3,000. An actual ₹300 on ₹3,000 is a ₹100 discrepancy on the discount, regardless of later delivery charges.
- [ ] Ten approved originals, seven satisfied, two failed and one unchecked. Both requirement scores are 70%. Sixteen passed, three failed and one unchecked of 20. Show 80% of total passed, 84.21% verified pass rate and 95% verification coverage.
- [ ] Fifteen originals, ten approved, eight satisfied. Approved 80%, original 53.33%, five excluded. Preserve original IDs when editing.
- [ ] Failed plus unchecked in a single requirement gives failed. Passed plus incomplete and no confirmed failure gives unchecked. Zero verified cases gives pass rate N/A. No tests may award full credit through an empty set.
- [ ] Use a 101-word candidate summary to verify a hard 100-word maximum without cutting a critical qualification. Compare figures in PDF with dashboard. The report must not include a release recommendation.

### Record evidence

For each sprint record the checks, environment, observed values, pass/fail/blocked, regression status, commit reference via Git history, and next dependency. For an unverified path, give the exact missing condition. Screenshots of private pages and test reports must remain outside Git. Do not claim deployment from a local build.

---

## 08 · GitHub and Vercel deployment

Owner setup (`START_HERE.md`) · Acceptance checks (`plan/07-Acceptance.md`)

### Publishing boundary

Publish the static website, sample PDFs, working VoltCart demo and public installation instructions. External tests run in the separate local app on the authorised user's Mac. There is no Vercel browser runner, self-hosted cloud API, login, payment dependency or hosted inference server. Use a personal non-commercial portfolio deployment within [Hobby limits](https://vercel.com/docs/plans/hobby). A developer account is needed for publishing. A visitor needs no account.

### 1 · GitHub setup after Sprint 01

Codex prepares the repository and first verified local commit. Use GitHub's [new repository page](https://github.com/new) if a remote is needed. Choose your own account, name **ShipCheck**, Public, empty. Leave README, licence and gitignore initialisation unchecked because local files already exist. Never overwrite a remote with existing commits. Select your own publication licence deliberately if wanted.

Before the first push, inspect staged and tracked files and your Git author email. Use a no-reply address if you want your email private. Exclude plan/, START_HERE.md, credentials, machine paths, private PDFs, local fixtures containing personal data, captures, models and generated output. Publicly tracked sample PDFs may contain only synthetic content. If necessary, use an untracked local copy of the plan while ensuring all app dependencies are available to a fresh clone.

If Codex does not have authorised publishing access, the owner can run the following **after the first clean commit**. Replace YOUR_HANDLE with the actual owner. Use the GitHub browser sign-in or credential helper. Never paste credentials into the project.

```bash
git status --short
git log -1 --oneline
git remote -v
git branch --show-current
```

Only on a fresh repository with main as the initial branch and no existing origin, connect the empty remote and push.

```bash
git remote add origin https://github.com/YOUR_HANDLE/ShipCheck.git
git push -u origin main
```

If an origin exists, inspect it and reuse only if it is the intended repository. No force-push. [GitHub import guide](https://docs.github.com/en/migrations/importing-source-code/using-the-command-line-to-import-source-code/adding-locally-hosted-code-to-github).

### 2 · Initial Vercel deployment

1. Sign in to [Vercel New Project](https://vercel.com/new). Connect GitHub with permission to import this repository. Use your personal Hobby workspace.
2. Import ShipCheck. Keep Root Directory at the repository root so npm workspaces and the root lockfile are available. Select Vite or configure equivalent static settings. Use a supported Node 24.x runtime consistent with the lockfile.
3. Install command `npm ci`. Build command `npm run build:public`. Output `apps/web/dist`. No secret environment variables or analytics. Use the actual generated free subdomain, without assuming a specific name is available.
4. Confirm Sprint 01 wires asset-safe SPA routing in root `vercel.json`. Use direct routes for /, /install, /demo and /voltcart. Avoid rewriting missing model, PDF, worker or font paths into HTML. Smoke-test HTTP content types and refresh while on each route.
5. Publish only a clearly labelled in-progress public shell until release. Check new-tab demo, keyboard navigation and the console. Record the URL and commit. Do not claim the product is finished.
6. If access to GitHub or Vercel is pending, complete the local build and note the exact pending authentication or permission. No secrets in status files.

### 3 · Preview path through Sprints 02–10

After verifying the initial main deployment, create a working branch once, e.g. `git switch -c build/mvp`. Push the first verified branch commit using `git push -u origin build/mvp`. For later sprints reuse that branch. If you need the exact commands, use the table below once the matching sprint is committed. Non-production pushes can generate preview deployments. Review each changed flow and direct URL. Keep the early main shell while testing. Wait until Sprint 10 acceptance before promoting the tested history to main.

If repository permissions allow, fast-forward main to the fully verified branch tip so the ten sprint commits remain intact. If repository rules require a pull request, preserve the sprint history and document the integration method. Do not squash without the owner's decision. Do not push changes the owner did not authorise.

### Branch commands for the owner

Only use these if publishing is not already handled in your local Codex session. Check that the working tree is clean and the branch and remote are correct first. These commands assume a new repository and an unchanged main branch.

| Timing | Command |
|---|---|
| After Sprint 01 main push, before Sprint 02 | `git switch -c build/mvp` |
| Push verified Sprint 02 | `git push -u origin build/mvp` |
| Push each verified Sprint 03–10 | `git push` |
| After accepting the Sprint 10 preview | `git switch main && git pull --ff-only origin main && git merge --ff-only build/mvp && git push origin main` |

If a command fails, preserve both branches and inspect the reason. Never force-push. A new preview branch is created only once.

### 4 · Production smoke and recovery

- Open the assigned production domain in a signed-out window and on a phone. A protected preview or generated deployment URL may request authentication. Share the public production domain only.
- Confirm sample and blank downloads, correct PDF worker, bundled fonts and lightweight inference assets. Verify no external AI or analytics requests. Ensure uploaded files, prompt documents and browser logs never enter deployment artifacts. Never publish the QA manifest in the public web bundle.
- Run a fresh sample, approve, watch progress, inspect a mismatch, download and open the report, then clear the session. Verify external testing links direct to installation, without trying to access a laptop. Run the local agent separately on a second origin.
- On failures capture the failing route and commit, compare preview with the last known good deployment, fix the smallest cause, rerun gates and redeploy. In a production regression restore the last known good version via Vercel's deployment controls if authorised. Keep Git history intact and correct the source with a reviewed follow-up. Never redefine failing tests as success.

### 5 · Installation page contract

Give Mac users the tested prerequisites and sequence below after replacing YOUR_HANDLE. Default to installed Chrome. Prompt before an optional large Qwen install. Show how to close the agent safely with Control+C and how to clear the session. Include download sizes measured on the actual build.

```bash
git clone https://github.com/YOUR_HANDLE/ShipCheck.git
cd ShipCheck
npm ci
npm run start:local
```

The start script must build required local assets if absent, launch the local server and print its loopback URL. Do not display an untested installation command as verified. The repository URL must be the real one.

### Official references

[Vite on Vercel](https://vercel.com/docs/frameworks/frontend/vite) · [Git integration](https://vercel.com/docs/git) · [Deployment environments](https://vercel.com/docs/deployments/environments) · [Deployment protection](https://vercel.com/docs/deployment-protection) · [Platform limits](https://vercel.com/docs/limits) · [Node 24](https://nodejs.org/en/download/archive/v24) · [Playwright browser channels](https://playwright.dev/docs/browsers)
