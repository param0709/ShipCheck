# 03 · Product and interaction design

[Start here](../START_HERE.md) · [Product scope](01-PRD.md)

The nine approved images below define the visual direction. Inspect the relevant PNG at full size before changing a screen. Recreate the UI as accessible components. Never load the mockup as the working page. Treat illustration-specific counts, IDs, marketing previews and generated data as examples. Live values must be computed consistently.

## Identity and system

| Element | Direction |
|---|---|
| Brand | ShipCheck, title case. Draw the original angular S/check symbol as a small local SVG beside a bold black wordmark. Preserve its silhouette at favicon size. |
| Colour | White canvas, #101828 type, #0055FF action blue. Suggested secondary text #475467, hairlines #E4E7EC. No dark theme. Restrict subtle blue ambient glow to the public hero. |
| Type | Locally bundled Geist and Geist Mono for IDs, timestamps and numerals. Suggested hero 52–76 px desktop, headings 32–40 px, body 16 px, tables 14–16 px. Use sensible fluid sizes on phones. |
| Layout | Centred content, editorial whitespace, one clear primary action per view. Suggested max width 1180–1240 px, 24–48 px desktop gutters, 16 px on phones. White product header and fine divider, compact 6–8 px radii, understated elevation. No permanent app sidebar. |
| Status | Check and green for passed/satisfied, red X for failed, amber minus or clock for unchecked, blue activity for running, grey clock for pending, orange pause, grey cancelled. Pair colour with an icon and text. |
| Interaction | Lucide icons, visible keyboard focus, labelled controls, real checkboxes, semantic tables, Escape and focus return in drawers/dialogs. Gentle transitions with reduced motion support. Inline field errors and persistent inline banners. Announce significant state changes without reading every log line aloud. |

## Screen guide

### 1 · Public site · [Approved landing view](references/01-Home.png)

- Navigation hides on scroll down and returns on scroll up or keyboard focus. Left brand. Centre **How it works**, **Features**, **Installation**. Right **Try Demo**, **Get Started**.
- Badge **Agentic AI for Product Managers**. Headline **Your AI-powered product validation agent.** Follow the screenshot line break and blue full stop.
- Supporting copy “Upload your PRD, connect your website and let ShipCheck automatically test your product against its requirements.” Place a short scope note where setup begins, “For authorised e-commerce sites. External testing runs on your Mac.”
- Primary **Test My Website** and **Get Started** open the installation page. **Try Interactive Demo** and **Try Demo** launch the demo without an account. Centre hero above an interactive sample preview, Results active by default. Requirements and Execution tabs switch to labelled sample data. Live run components must never read preview data.
- Below fold in order: problem of verifying a PRD manually, five borderless capabilities arranged 3 + 2, four steps, interactive use cases, brief About, FAQ, minimal footer. Capabilities are PRD understanding, autonomous testing, business rules, fulfilment scoring and PDF reports. Steps are connect website, upload PRD, execute tests, review findings.
- Use four interactive industry cards. E-commerce opens supported sample checks for catalogue, cart, discounts and checkout. Quick commerce, travel and food delivery display sample requirements only, explicitly labelled “Reference only · testing unavailable”. The audit records how earlier domain materials are handled. Do not advertise execution support for other industries.
- FAQ accordions cover supported sites, reason for local setup, PDF restrictions, temporary data and report download. Footer has logo, copyright, installation and actual GitHub link. No pricing, fabricated customers, testimonials, compulsory tour, analytics, duplicate final CTA or account creation.
- Installation page provides Mac prerequisites, copyable commands once tested, what runs locally, browser access and authorisation, limitations, a stop instruction, troubleshooting and a route back to the demo. Phone users can explore the product and run the demo. Keep local execution controls desktop-only with an explanation.

### 2 · Setup and PDF · [Approved upload view](references/02-Upload.png)

Workspace header left logo, centred project and mode pill, right assistant when ready and Exit. One active step on the page. Place “Step n of 7” and a thin progress bar above collapsed completed summaries with Edit links. No future forms exposed prematurely. An edit clears stale analysis downstream and returns to the relevant step.

Step 1 fields are name, URL, description and permission for external testing. Demo can preload its own name and URL. Step 2 is a drag-and-drop area with accessible Browse files, PDF limits, Use sample PRD, blank template, page and size metadata, remove, replace and optional preview modal. Show VoltCart as the right-side demo with an independent open-in-new-tab link. Use locally served product images and the navy/orange shop accent. Keep that accent confined to the shop.

Real analysis stages are reading, extraction, rule identification, support checks and preparation. Display honest errors with recovery instructions. Do not show a countdown for unknown work.

### 3 · Requirements · [Approved review view](references/03-Requirements.png)

Step 3 has domain confirmation and add action. Compact expandable table with ID, requirement, category, support and edit icon. Detail includes feature, preconditions, expectation, constraints, source page and visible assumptions. Right-side editor with validation, selection and merge, add, delete and edit actions. Use explicit confirmation for losing prior approval. If a mandatory unsupported item is present, explain it and block advancement until corrected. Never require a PM response mid-run.

### 4 · Preferences · [Approved checkbox tiles](references/04-Preferences.png)

Step 4 uses six keyboard-operable tiles, three columns on desktop. A single checkbox owns each tile. Clicking the text toggles it once. Display a selection count. Disable regression on the first run with a reason. Show the viewport labels and **Generate test plan**. No pricing tiers, testing-depth selector or urgency weighting.

### 5 · Review and assistant · [Approved test plan](references/05-Test-plan.png)

Step 5 groups cases by requirement as expandable sections with select, count, type chip, ID, editable scenario and additional detail. Offer add and remove, show exclusion and total budget, and block invalid plans. **Review & approve** opens one final modal with project, approved origin, selected scope, desktop/mobile slots, maximum adaptive cases, allowed actions, time limit and **Approve & start testing**. Do not start on planning alone.

After extraction the header toggles a right-side contextual assistant (roughly one-third desktop width, full-width sheet on narrow screens). Only one drawer at a time. Display active mode in the drawer. Respect the same scope and evidence as the report. Link citations to relevant items. Make the input usable by keyboard. No edits or triggers from chat.

### 6 · Execution · [Approved live view](references/06-Live-run.png)

Step 6 shows current activity, test ID, viewport, real counts and elapsed time. Progress is event driven, with pause requested, paused, resume and cancel states. Use timestamps, succinct human-readable messages and a subtle current-state highlight. A failed check needs a clean confirmation before appearing as a defect. Record retries visibly. No live mirrored video or staged progress.

### 7 · Overview · [Approved report dashboard](references/07-Overview.png)

Run number, duration, requirement count, Rerun menu and Download PDF lead into the tabs **Overview**, **Requirements**, **Test cases**, **Defects**, **Unchecked**. Group supporting metrics without 13 oversized cards.

| Overview element | Required content |
|---|---|
| Requirements | PRD score ring plus approved scope, total, satisfied, failed and unchecked. Identify exclusions separately. |
| Tests | Donut of all outcomes, total, passed, failed and unchecked. Distinct verified pass rate and verification coverage. |
| Other metrics | Unique defects and execution duration. Include the previous-run delta where comparable. |
| Findings | Evidence-based summary no longer than 100 simple words. No go/no-go label. |
| Lower charts | Severity bars and category performance with text equivalents. No desktop-vs-mobile chart. |

Requirements tab shows ID, text, category, linked test count, pass/fail/unchecked counts, status, defect references, source and assumptions. Test details include ID with title, requirement, category, type, expected result, actual result, status, duration, steps, images, recovery attempts and execution log. Allow keyword and ID search with status, severity, category and requirement filters where applicable. No viewport filter. Explain empty states.

### 8 · Defects and follow-up · [Approved evidence drawer](references/08-Defect.png)

Select a grouped row to see the right-hand evidence panel with affected tests, linked source, timestamps, browser and viewport, mismatch, reproduction steps, confirmation and clickable masked failure thumbnail opening a full-screen preview. Explain an unavailable capture. Include no speculative root cause, code fix or financial estimate. The Unchecked tab presents the reason, evidence and attempted recoveries.

Expose report download, rerun all/failed/unchecked/selected, Ask AI, New project, Home and Edit requirements/regenerate. Use secondary menus to avoid competing CTAs. Warn before losing data and offer download if available. A full reset clears all private state.

### 9 · Export · [Approved PDF spread](references/09-PDF.png)

Render the download as actual portrait A4 pages. The reference shows a two-page preview, not a two-page limit. Start with minimal branded cover, project, date, mode, URL and run score. Follow with overview, executive summary, charts, requirements crosswalk, tests, grouped defects, compressed safe evidence, unchecked explanations, assumptions and comparable deltas. Repeat small headers and page numbers. Keep steps with their defect where possible. Render the rupee symbol with a tested local font. Do not include raw logs. Use `VoltCart_Validation_Report.pdf` for VoltCart.

## Review widths and sample content

Review at 1440 × 900, 1280 × 800, 768 px and 390 × 844. Keep the shell free of horizontal overflow. Long tables may use labelled horizontal scroll. Preserve the desktop approved composition. Collapse columns, wrap long file names and stack controls on smaller screens. Focus indicators and inline feedback must stay visible. Do not rely on animation, colour or hover to communicate state.

When screenshots disagree with these decisions, keep approved styling and use functional truth. The selected case count must match the expanded groups, progress cannot be inferred from a case ID and the selected domain is e-commerce only.
