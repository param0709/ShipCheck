# ShipCheck · project status

One running handoff record. Updated at the end of each sprint.

## Sprint checklist

| Sprint | Scope | State |
| --- | --- | --- |
| 01 | Foundation, contracts, feasibility | Done, with two open items below |
| 02 | Public site and design system | Done |
| 03 | VoltCart and sample PRDs | Not started |
| 04 | Intake and requirement review | Not started |
| 05 | Planning and approval | Not started |
| 06 | Chrome runner and action library | Not started |
| 07 | Execution coordinator | Not started |
| 08 | Results, defects, reruns | Not started |
| 09 | Assistant and PDF export | Not started |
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
  font cannot carry it, so it is checked in Sprint 03 against the real sample PRD.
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

## Open risks and blockers

1. **The MiniLM model cannot be downloaded here.** `huggingface.co` is refused
   by this environment's network allowlist (HTTP 403 at the proxy). Semantic
   ranking is a Sprint 05 dependency. Either the host is allowed, or the pinned
   quantised weights are vendored from an allowed mirror. Until then the planner
   can only be built against its lexical "Limited functionality" fallback.
2. **No Git remote.** No GitHub account is connected to this session, so the
   work exists only as local commits. Deployment to Vercel (A02) is blocked on
   the same thing. Nothing is published, and no URL is claimed.
3. **Node version.** The plan pins Node 24.x; this container has 22.24.0. No
   24.x-only feature is used, but the lockfile should be regenerated on 24.x
   before release.
4. **Target platform unverified.** No macOS Intel check has run. A01's disk,
   macOS version and Chrome-path checks remain pending on the owner's Mac.
5. **Two ignore files were missing from the planning kit.** `.gitignore` and
   `.vercelignore` have been written fresh; both exclude `plan/`,
   `START_HERE.md`, uploads, captures and models.

## Next dependency

Sprint 03, VoltCart and the sample PRDs, needs nothing new.

Sprint 02 needs nothing new. Sprint 05 needs the MiniLM decision in risk 1.
