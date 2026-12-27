# ShipCheck

ShipCheck reads a product requirement document, tests an authorised e-commerce
website against it in a real browser, and reports which behaviours match, which
discrepancies reproduce and what stayed unverified. The product manager owns the
launch decision; ShipCheck never recommends one.

**This repository is at Sprint 01 of 10.** It contains the workspace, the typed
contracts, a loopback-only local server and the public shell. The intake,
planner, runner, results, assistant and PDF export are not built yet, and every
unfinished screen says so.

## Requirements

- Node.js 24.x (developed and verified on 22.24.0; see the status file)
- Google Chrome, already installed. Nothing downloads another browser.
- Git

## Commands

```bash
npm ci            # install from the lockfile
npm run dev       # web app in development
npm run build     # build every workspace
npm run start:local   # build, then serve the local app on 127.0.0.1
npm run verify    # typecheck, lint, unit tests, build, browser tests
```

`npm run start:local` prints a loopback URL with a one-off capability in it and
tries to open your browser. If it does not open, paste the printed address.
Press Control+C to stop. Nothing leaves the machine.

## Layout

| Path | Owns |
| --- | --- |
| `packages/core` | Zod contracts, integer-paise money, budget rules, scoring |
| `apps/web` | Vite, React, Tailwind. The public site and the workspace UI |
| `apps/agent` | Fastify loopback server and, from Sprint 06, the Playwright runner |
| `tests` | Unit tests and Playwright specs. Never imported by production code |

## What ShipCheck does not do

No sign-in, no CAPTCHA solving, no purchases, no real submissions, no payments,
no paid APIs, no remote AI provider and no analytics. Project content stays on
the machine it was uploaded to and is never written to persistent browser
storage.
