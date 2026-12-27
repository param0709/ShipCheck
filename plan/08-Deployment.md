# 08 · GitHub and Vercel deployment

[Owner setup](../START_HERE.md) · [Acceptance checks](07-Acceptance.md)

## Publishing boundary

Publish the static website, sample PDFs, working VoltCart demo and public installation instructions. External tests run in the separate local app on the authorised user's Mac. There is no Vercel browser runner, self-hosted cloud API, login, payment dependency or hosted inference server. Use a personal non-commercial portfolio deployment within [Hobby limits](https://vercel.com/docs/plans/hobby). A developer account is needed for publishing. A visitor needs no account.

## 1 · GitHub setup after Sprint 01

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

## 2 · Initial Vercel deployment

1. Sign in to [Vercel New Project](https://vercel.com/new). Connect GitHub with permission to import this repository. Use your personal Hobby workspace.
2. Import ShipCheck. Keep Root Directory at the repository root so npm workspaces and the root lockfile are available. Select Vite or configure equivalent static settings. Use a supported Node 24.x runtime consistent with the lockfile.
3. Install command `npm ci`. Build command `npm run build:public`. Output `apps/web/dist`. No secret environment variables or analytics. Use the actual generated free subdomain, without assuming a specific name is available.
4. Confirm Sprint 01 wires asset-safe SPA routing in root `vercel.json`. Use direct routes for /, /install, /demo and /voltcart. Avoid rewriting missing model, PDF, worker or font paths into HTML. Smoke-test HTTP content types and refresh while on each route.
5. Publish only a clearly labelled in-progress public shell until release. Check new-tab demo, keyboard navigation and the console. Record the URL and commit. Do not claim the product is finished.
6. If access to GitHub or Vercel is pending, complete the local build and note the exact pending authentication or permission. No secrets in status files.

## 3 · Preview path through Sprints 02–10

After verifying the initial main deployment, create a working branch once, e.g. `git switch -c build/mvp`. Push the first verified branch commit using `git push -u origin build/mvp`. For later sprints reuse that branch. If you need the exact commands, use the table below once the matching sprint is committed. Non-production pushes can generate preview deployments. Review each changed flow and direct URL. Keep the early main shell while testing. Wait until Sprint 10 acceptance before promoting the tested history to main.

If repository permissions allow, fast-forward main to the fully verified branch tip so the ten sprint commits remain intact. If repository rules require a pull request, preserve the sprint history and document the integration method. Do not squash without the owner's decision. Do not push changes the owner did not authorise.

## Branch commands for the owner

Only use these if publishing is not already handled in your local Codex session. Check that the working tree is clean and the branch and remote are correct first. These commands assume a new repository and an unchanged main branch.

| Timing | Command |
|---|---|
| After Sprint 01 main push, before Sprint 02 | `git switch -c build/mvp` |
| Push verified Sprint 02 | `git push -u origin build/mvp` |
| Push each verified Sprint 03–10 | `git push` |
| After accepting the Sprint 10 preview | `git switch main && git pull --ff-only origin main && git merge --ff-only build/mvp && git push origin main` |

If a command fails, preserve both branches and inspect the reason. Never force-push. A new preview branch is created only once.

## 4 · Production smoke and recovery

- Open the assigned production domain in a signed-out window and on a phone. A protected preview or generated deployment URL may request authentication. Share the public production domain only.
- Confirm sample and blank downloads, correct PDF worker, bundled fonts and lightweight inference assets. Verify no external AI or analytics requests. Ensure uploaded files, prompt documents and browser logs never enter deployment artifacts. Never publish the QA manifest in the public web bundle.
- Run a fresh sample, approve, watch progress, inspect a mismatch, download and open the report, then clear the session. Verify external testing links direct to installation, without trying to access a laptop. Run the local agent separately on a second origin.
- On failures capture the failing route and commit, compare preview with the last known good deployment, fix the smallest cause, rerun gates and redeploy. In a production regression restore the last known good version via Vercel's deployment controls if authorised. Keep Git history intact and correct the source with a reviewed follow-up. Never redefine failing tests as success.

## 5 · Installation page contract

Give Mac users the tested prerequisites and sequence below after replacing YOUR_HANDLE. Default to installed Chrome. Prompt before an optional large Qwen install. Show how to close the agent safely with Control+C and how to clear the session. Include download sizes measured on the actual build.

```bash
git clone https://github.com/YOUR_HANDLE/ShipCheck.git
cd ShipCheck
npm ci
npm run start:local
```

The start script must build required local assets if absent, launch the local server and print its loopback URL. Do not display an untested installation command as verified. The repository URL must be the real one.

## Official references

[Vite on Vercel](https://vercel.com/docs/frameworks/frontend/vite) · [Git integration](https://vercel.com/docs/git) · [Deployment environments](https://vercel.com/docs/deployments/environments) · [Deployment protection](https://vercel.com/docs/deployment-protection) · [Platform limits](https://vercel.com/docs/limits) · [Node 24](https://nodejs.org/en/download/archive/v24) · [Playwright browser channels](https://playwright.dev/docs/browsers)
