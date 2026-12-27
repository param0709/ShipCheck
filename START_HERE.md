# ShipCheck · Start here

**Your first step is to open the extracted ShipCheck folder in local Codex on your Mac.** This is a design and build kit. Sprint 01 will create the application. No setup script runs when you unzip it.

## Before Sprint 01 · You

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

## Start the first sprint

Open **ShipCheck** as your workspace in the Mac version of Codex with local file and Terminal access. Send this instruction by itself.

> Read plan/prompts/01-Foundation.md and execute only Sprint 01 in this workspace. Start with the read-only preflight. Preserve the approved brief and nine reference images. Report any missing prerequisite or account action in plain English.

You can also open each Markdown prompt and paste the whole file. Choose one method. Do not paste all ten prompts together. Use this same local workspace throughout. The prompts read local planning files that are intentionally excluded from Git. A fresh GitHub clone alone will not contain them.

## After Sprint 01 · One-time setup

- Codex should report local test results, measured storage, Git status and a commit ID. If Git asks for an author, choose your public GitHub identity or GitHub-provided no-reply email. Do not publish personal details unintentionally.
- Follow [Publishing](plan/08-Deployment.md). Create an **empty public** GitHub repository named ShipCheck if one does not exist. With a verified first commit, connect it and import it into Vercel Hobby. Use the real GitHub link for the installation instructions. Give Codex only public URLs. If you have already authorised publishing in your local session and credentials are configured, let it handle the commands.
- Test the first deployment in a private browser window. Early builds must label unfinished flows. For later preview links, sign in yourself if Vercel asks.

## Sprints 02–10

Use [the roadmap](plan/05-Roadmap.md). Each row links to the next prompt. Ask Codex to read and execute only that file. At each handoff check the changed feature, real test output, recorded gaps and commit. Resolve regressions in that sprint before moving on. No need to rewrite the prompt or repeat the requirements.

If a six-day deadline conflicts with a feature, ask for the specific impact and alternatives before approving any change. All ten sprint prompts are already written. The sixth day is for validation and repairs. A sprint is a unit of work, not a promise that a single model response will finish it.

## Reusable instruction for subsequent sprints

Replace NN with the next two-digit number. The matching file is listed in the roadmap. Use the same local project folder.

> Read the sprint NN file in plan/prompts and execute only that sprint. Preserve the previous features. Run all required checks, update PROJECT_STATUS.md, and report the verified commit or the exact blocker. Do not skip ahead.

## What only you may need to provide

- System permissions, Git identity, GitHub and Vercel authentication, permission to publish your source and project URLs.
- For a personal external test, an e-commerce site you control or have permission to test, its URL and a matching English text PDF. No such site is needed to get started. Sprint 06 includes an independent local fixture.
- A look at the finished UI on your Mac, with particular attention to readability, workflow and the exported PDF. Never upload confidential PRDs to a public repository.

## Eight deliverables

| # | Open | Purpose |
|---|---|---|
| 1 | [Master specification](plan/01-PRD.md) | Product scope and decision record |
| 2 | [Technical architecture](plan/02-Architecture.md) | Data contracts, agent, limits and privacy |
| 3 | [Design specification](plan/03-Design.md) | Views, copy, interactions and nine mockups |
| 4 | [Conflict audit](plan/04-Audit.md) | Interpretations and risks to test first |
| 5 | [Sprint roadmap](plan/05-Roadmap.md) | Sequence, dependencies and daily checks |
| 6 | [Ten Codex prompts](plan/06-All-Prompts.md) | Consolidated copy and ten individual files |
| 7 | [Verification checklist](plan/07-Acceptance.md) | Measurable expected outcomes |
| 8 | [Vercel and GitHub guide](plan/08-Deployment.md) | Publish, verify and recover |

The kit includes no application build, deployment or live test results. The numbers in the visual references are illustrative.
