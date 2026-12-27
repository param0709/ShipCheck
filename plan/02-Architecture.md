# 02 · Technical architecture

[Product](01-PRD.md) · [Conflict register](04-Audit.md) · [Acceptance](07-Acceptance.md)

## One repository, two runtimes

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

### Hosted path

1. Vercel serves static assets, landing, setup, VoltCart and the demo workflow. No account. No Vercel Function running Playwright, no submissions of project data and no public generic URL fetcher.
2. The upload is parsed in the visitor's browser using PDF.js with a locally served worker. The demo adapter inspects a same-origin, isolated VoltCart iframe and interacts with visible elements. Render true CSS viewport dimensions, scale only the preview. Reset per test. Use a separate browsing context for manual exploration.
3. Use ordinary DOM interaction and observe the rendered page after each step. A demo interaction is browser-side functional evidence, distinct from an independent Playwright session. Label this distinction. Use local DOM rasterisation for masked preview evidence if supported. If capture fails, preserve redacted observations and display “Screenshot unavailable”. Never insert a stock screenshot.
4. Export a client-side PDF without sending content to a backend. No analytics, third-party fonts or logged upload payloads.

### Local path

1. The terminal starter checks Node, free storage, Chrome and dependency readiness, starts a loopback-only Fastify server on an available port and opens the local workspace. Show a printable local URL if auto-open fails. Keep non-demo execution desktop-only. Require a local per-launch session capability, verify host and origin, reject unsolicited commands, prohibit wildcard CORS and dispose on shutdown. No permanent accounts.
2. The local UI processes the PDF and creates a versioned, editable plan. Send only a validated approved run envelope to the local runner. Bind approval to project, rules, case list, origin, permitted actions, viewport choices and numeric budgets. No arbitrary script, shell, file or program execution from model output or an uploaded document.
3. Playwright launches installed Google Chrome with a fresh isolated context, background by default with visible mode optional. Navigate only within authorised scope. Keep a test origin allowlist, require explicit loopback approval for the user's own server and recheck top-level navigations and redirects. Deny out-of-scope interactions, unsafe submissions, file URLs, credential prompts and side effects. Missing dependencies or inaccessible flows produce reasoned unchecked outcomes. Keep web content as data, never instructions.
4. Prefer local same-origin HTTP commands with a monotonic sequence-numbered server event feed. Pause/resume/cancel are idempotent. Maintain a bounded in-memory event buffer so a transient dropped feed can resynchronise during the same open session. Never auto-restart a completed, cancelled or uncertain action.
5. Delete owned temporary captures and ephemeral profiles on termination and clean marked orphaned work directories on next launch. Verify ownership of the exact paths. Do not delete system profiles, user documents or downloaded reports. Never persist project records into localStorage, IndexedDB, analytics, Git or logs. Infrastructure asset caches may contain only public assets.

## Contract between modules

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

## Intelligence and agent behaviour

- Parse text per page. Preserve numbered lists, columns where feasible, wrapped lines and page provenance. Find explicit values, operators and dependencies using deterministic extraction. A user review resolves extraction errors. Mark low evidence instead of inventing thresholds.
- Load a pinned, publicly available quantised all-MiniLM-L6-v2 through Transformers.js, CPU/WASM first. Serve local assets, record version, licence and checks. Use a worker and batch similar texts. Plan for model download failure. A lexical-only fallback must say “Limited functionality”, never claim that a model ran. Use similarity to rank supported actions or find project excerpts, never to settle an arithmetic assertion.
- Optional local Qwen 2.5 1.5B Instruct GGUF through an explicitly enabled local llama.cpp service on loopback. No automatic large downloads. Offer a diagnostic only when selected. Constrain output to validated proposed fields and action choices. The PM reviews edits before execution. Reject unsupported suggestions and ungrounded answers. A generation failure falls back to lightweight operation. No remote model requests.
- Tool interface examples include observe, select visible control, fill synthetic non-sensitive data, choose an option, read price or validation text, measure visibility/overflow, wait within budget, reset and capture masked evidence. Prefer accessible role and label, then strong semantic alternatives. Do not ship selectors for particular external merchants. A low confidence tie must never trigger a consequential click.
- The coordinator performs observe → select → execute → observe → compare → recover or finish. Recovery must try a meaningful alternative. Verify prior state before repeating any potentially mutating operation. Store successful choices within the current run only. Use actions, observations and short reasons in logs, never hidden reasoning.
- Example adaptation: a coupon discrepancy at ₹3,000 can trigger one authorised boundary check at ₹2,000 if absent. Preserve the source expectation, record the reason and consume a remaining slot. If there is no new warranted test, add none.

## Timing and transitions

States are draft → analysed → reviewed → approved → running → finished or cancelled. Pausing transitions through pause requested → paused → running. Limit each individual case to 60 seconds total including recovery and confirmation, using an active monotonic clock. Allow up to 900 active seconds overall. Mark unfinished cases unchecked on timeout and distinguish user cancellation. Late events never change a finalised outcome.

During planning show event-driven stages. During testing show processed / currently scheduled plus counts in each state. Adaptive work can increase the denominator. Identify when a test is added and recompute transparently. Reserve the final percentage point for finalising the results snapshot. A PDF is generated only on demand. Never show a finished 100% for cancellation. A fully processed run may have unchecked cases. Revalidate preconditions after resuming.

## Scoring contract

- A confirmed discrepancy on an explicit assertion dominates. If no confirmed failure but a required check is missing, unresolved, ambiguous, blocked or inconsistent, the requirement remains unchecked. A blocked prerequisite propagates its own reason. A test explicitly excluded by the PM has no pass credit. Separate exclusions and unchecked items in the UI.
- Approved scope = fully satisfied approved requirements / approved requirements. PRD fulfilment = fully satisfied original requirements / original requirements. Preserve source mappings on merge and deletion. A new item contributes only to approved scope unless mapped back to source. For an extraction miss, let the PM correct source mappings before the first approved baseline and distinguish genuine omissions from discretionary exclusions. Split or merged sources receive credit only for their own complete assertions. Keep the approved source baseline stable across scope-only changes. Explain edits explicitly.
- Pass rate = passed cases / (passed + failed). Verification coverage = (passed + failed) / scheduled cases. Test distribution uses all scheduled cases. Round only for display. A zero denominator displays “N/A”. Do not label the passed portion of the donut as the verified pass rate.
- High = a wrong monetary result or blocked core journey. Medium = a reproducible functional error with limited reach or workaround. Low = a minor confirmed discrepancy with limited impact. Severity never alters fulfilment. Group by stable evidence and equivalent expected/observed behaviour. Keep viewports distinct where symptoms differ.
- Compare previous and current via stable requirement, assertion, inputs and viewport. A subset rerun must disclose unchanged older evidence or show only its own scope. No old result may be counted as freshly tested.

**Illustrative check.** 7 satisfied, 2 failed and 1 unchecked from 10 approved originals gives 70% on both scores. 16 passed, 3 failed and 1 unchecked from 20 gives 80% of all cases passed, 84.21% verified pass rate and 95% verification coverage. Three failures may represent two separate defects. These values belong only to demonstration and tests.

## Implementation references

[Playwright requirements](https://playwright.dev/docs/intro) · [Chrome channels](https://playwright.dev/docs/browsers) · [Locators](https://playwright.dev/docs/locators) · [Transformers.js](https://huggingface.co/docs/transformers.js/index) · [Candidate MiniLM asset](https://huggingface.co/Xenova/all-MiniLM-L6-v2/blob/main/onnx/model_quantized.onnx) · [Optional local model](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF) · [llama.cpp](https://github.com/ggml-org/llama.cpp)
