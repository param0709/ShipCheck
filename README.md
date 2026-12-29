# ShipCheck

ShipCheck reads a product requirement document, tests an authorised e-commerce
website against it in a real browser, and reports which behaviours match, which
discrepancies reproduce and what stayed unverified. The product manager owns the
launch decision; ShipCheck never recommends one.

**Try it without installing anything:** <https://shipcheck-woad.vercel.app/demo>
runs a complete validation against VoltCart, a storefront built for this
purpose, and ends on a report you can download as a PDF. Testing a site of your
own runs on your Mac, because a web page is not allowed to read or click inside
another site.

## Requirements

- macOS with Google Chrome already installed. Nothing downloads another browser.
- Node.js 24.x with npm. Built and verified here on Node 22.24.0.
- Git.
- About 750 MB of disk: 21 MB of source and 721 MB of dependencies, measured on
  a clean checkout. The optional ranking model adds 23 MB.
- A site you own or have written permission to test, reachable without signing
  in.

## Start it on your Mac

```bash
git clone https://github.com/param0709/ShipCheck.git
cd ShipCheck
git checkout fix/verified-execution   # until this is merged into main
npm ci
npm run start:local
```

The last command builds what it needs and prints a loopback address with a
one-off capability in it, such as `http://127.0.0.1:4317/?cap=…`. Open that
address in Chrome, choose **Test my website**, give the URL and the PRD, and
approve the plan. Chrome opens in a fresh profile and works through the tests.
Press Control+C in the same terminal to stop. Nothing leaves the machine.

### Optional, and never downloaded for you

```bash
npm run fetch:model   # 23 MB quantised all-MiniLM-L6-v2, for ranking by meaning
```

Without it ShipCheck still runs and labels itself **Limited functionality**
rather than claiming a model ran. If you already run llama.cpp on this machine,
the assistant can be pointed at it from its drawer to word answers; every
figure and identifier it writes is checked against the report before you see
it, and anything that fails the check is replaced by the verified answer.

## What it does

- Reads a PDF on your machine, keeps the page each requirement came from, and
  lets you correct, merge, split or exclude any of them before anything runs.
- Plans bounded tests you review and approve: at most 20 initial cases, 5
  adaptive, 25 in total, 60 seconds a case and 15 minutes of active time.
- Drives a real Chrome by role and accessible name. No store-specific
  selectors, so the same action library works on a shop it has never seen.
- Repeats a mismatch from a clean session before calling it a defect.
- Reports requirement fulfilment and test outcomes separately, groups
  equivalent failures, and says what it could not check and why.
- Exports the same snapshot as an A4 PDF, with masked evidence and ₹ rendered
  from a font that ships with it.
- Answers questions about the project from its own records, with links, and
  refuses to change anything or start a run from the chat.

## What it does not do

No sign-in, no CAPTCHA solving, no purchases, no payments, no real
submissions, no paid APIs, no remote AI provider, no telemetry and no
analytics. It never gives a go/no-go verdict. Viewports are simulated at
1440 × 900 and 390 × 844, which is not a physical device. A requirement it
cannot test is reported as unchecked, never as a pass.

## Your data

Your PDF is read in the page and never uploaded. Nothing about a project is
written to a database, to localStorage, sessionStorage, IndexedDB, a cookie or
a log: it lives in memory for as long as the tab is open, and leaving ends it.
A PDF you have downloaded is yours and is untouched. Screenshots are taken with
typed values masked.

## Commands

```bash
npm ci                # install from the lockfile
npm run dev           # web app in development
npm run build         # build every workspace
npm run start:local   # build, then serve the local app on 127.0.0.1
npm run verify        # typecheck, lint, unit tests, build, browser tests
npm run fetch:model   # optional ranking model
```

## Layout

| Path | Owns |
| --- | --- |
| `packages/core` | Zod contracts, money, budgets, extraction, planner, agent, coordinator, scoring, report, assistant |
| `packages/intelligence` | Local ranking model and the optional llama.cpp client |
| `packages/voltcart` | The demo storefront, with its own seeded defects |
| `apps/web` | Vite, React, Tailwind. The public site, the workspace and the report |
| `apps/agent` | Fastify loopback server and the Playwright runner |
| `tests` | Unit tests and Playwright specs. Never imported by production code |

## Troubleshooting

- **Nothing opened.** Paste the printed address, capability and all, into Chrome.
- **The port is busy.** Stop the other ShipCheck window, or start it again to
  get a new port.
- **Chrome is not found.** Install Chrome, then start ShipCheck again. Set
  `SHIPCHECK_BROWSER_CHANNEL` if yours is not the stable channel.
- **A headless run.** `SHIPCHECK_HEADLESS=true` runs without a window, which is
  how this repository's own browser tests run in CI.
- **The run says Limited functionality.** The ranking model is not present. Run
  `npm run fetch:model`, or carry on: matching falls back to wording.

`PROJECT_STATUS.md` holds the engineering record: what was run, what was
observed, and what is still unverified.
