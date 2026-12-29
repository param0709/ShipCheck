# Running ShipCheck in containers

ShipCheck ships as two container targets built from one codebase and one
dependency tree. Neither replaces the desktop build: `npm run start:local`
behaves exactly as before, and nothing in this document changes it.

| Target | Image | Entrypoint | For |
| --- | --- | --- | --- |
| `service` | `shipcheck/service:local` | `apps/agent/dist/serve-container.js` | A Cloud Run **service**: HTTP API (and the built web page) behind a bearer token. |
| `worker` | `shipcheck/worker:local` | `apps/agent/dist/worker-main.js` | A Cloud Run **job**: one execution request, one browser, one result, then exit. |

There is one execution engine. The worker does not contain a second copy of it:
it builds the same `RunService` the desktop server builds, which assembles the
same coordinator, the same Playwright adapter, the same ranker and the same
intent proposer.

## Architecture

```
          job (JSON, version 1)                  result (JSON, version 1)
  JobSource ───────────────────────▶ runJob ─────────────────────────▶ ResultSink
   file / stdin                        │                                file / stdout
                                       ▼
                                  RunService ──▶ Coordinator ──▶ PlaywrightAdapter ──▶ Chromium
                                       └──────▶ Ranker (local MiniLM, offline)
```

`JobSource` and `ResultSink` are two one-method interfaces. Today both are a
local file or a stream, which is all a controlled test and a Cloud Run job
need. Firestore, Cloud Storage or Cloud Tasks become further implementations of
those two functions; nothing above them changes.

## Building

Docker builds are **not** expected on a laptop with little disk. Build where
the images will be pushed from.

```bash
# both targets, linux/amd64, model fetched during the build
scripts/container-build.sh

# use the models/ directory already on disk instead of fetching
MODEL_SOURCE=local scripts/container-build.sh

# one target only
scripts/container-build.sh service
```

The script refuses with exit 69 when no container runtime answers, rather than
reporting a build that did not happen.

Dockerfile facts worth knowing:

- Base image is `mcr.microsoft.com/playwright:v1.66.1-noble`, pinned, never
  `latest`. **The tag's version and the `playwright` package version must
  match**; both come from the `PLAYWRIGHT_VERSION` build argument, and the
  lockfile pins `playwright`, `playwright-core` and `@playwright/test` to the
  same version.
- Dependencies are installed with `npm ci` from the root lockfile, respecting
  workspaces. Build dependencies and runtime dependencies are separate stages,
  so the runtime image carries `--omit=dev` modules only.
- The runtime images copy the built `dist` directories, the runtime modules,
  the package manifests, the model directory and (service only) `apps/web/dist`.
  The repository is never copied wholesale into a runtime image.
- `.dockerignore` keeps `.git`, `node_modules`, every `.env*` but the example,
  keys, certificates, reports, screenshots and the test suite out of the build
  context.

## Starting the service

```bash
docker run --rm -p 127.0.0.1:8080:8080 \
  -e SHIPCHECK_SERVICE_TOKEN="$(openssl rand -base64 32)" \
  shipcheck/service:local
```

`PORT` (default 8080) and `HOST` (default 0.0.0.0) follow the Cloud Run
contract. No desktop browser is opened and no GUI is required.

- `GET /healthz` → `{"status":"alive"}` — liveness, no credential, no browser.
- `GET /readyz` → `{"status":"ready"}`, or 503 `{"status":"busy"}` while a run
  is going — readiness, no credential, no browser.
- Everything else requires `Authorization: Bearer <SHIPCHECK_SERVICE_TOKEN>`,
  compared in constant time.
- With **no** token configured the service still answers the probes and refuses
  every other route with 503 `service_not_configured`. The unconfigured state
  is closed, not open.
- No CORS headers are sent in either mode, and there is no anonymous execution
  route.

## Running one job

```bash
docker run --rm -i \
  -e SHIPCHECK_JOB_FILE=- -e SHIPCHECK_RESULT_FILE=- \
  shipcheck/worker:local < job.json > result.json
```

Build a controlled job with the real planner:

```bash
node scripts/make-worker-job.mjs http://127.0.0.1:4326/shop > job.json
node scripts/make-worker-job.mjs http://127.0.0.1:4326/eur "50,00 €" "5,90 €" > eur.json
```

Exit codes an orchestrator can act on:

| Code | Meaning |
| --- | --- |
| 0 | The job ran. Findings, including website defects, are in the result. |
| 64 | The request could not be read or did not match the contract. |
| 70 | The worker's own machinery failed (no browser, no model, a crash). |
| 75 | The worker was told to stop before the job finished. |
| 78 | The configuration is not usable. |

**A website that turns out to be wrong is a successful job.** Only the worker's
own machinery failing is a failed job. ShipCheck still never issues a go/no-go
verdict; the result reports matches, discrepancies and what could not be
checked.

## Local development with Compose

```bash
cp .env.container.example .env.container      # then fill in a token
docker compose -f docker/compose.yaml --env-file .env.container --profile service up
curl -s http://127.0.0.1:8080/readyz
docker compose -f docker/compose.yaml --env-file .env.container \
  --profile worker run --rm -T worker < job.json
docker compose -f docker/compose.yaml down
```

Every published port is bound to loopback (`127.0.0.1:…`), so nothing is
exposed to the network. The containers run with a read-only root filesystem and
`no-new-privileges`; only `/tmp` and the browser account's home are writable,
both as throwaway tmpfs mounts. No GCP credentials and no paid service are
needed.

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `8080` | Port the service listens on (service only). |
| `HOST` | `0.0.0.0` | Interface the service binds (service only). |
| `SHIPCHECK_SERVICE_TOKEN` | — | Bearer token, at least 32 characters. Without it the service refuses all work. |
| `SHIPCHECK_MODEL_PATH` | `models` | Directory holding the ranking model. |
| `SHIPCHECK_BROWSER_CHANNEL` | `chromium` | `chromium` or empty means the browser in the image. Any other value asks for that installed channel. |
| `SHIPCHECK_BROWSER_ARGS` | — | Extra Chromium arguments, space separated. |
| `SHIPCHECK_HEADLESS` | `true` | `false` only makes sense on a desktop. |
| `SHIPCHECK_EVIDENCE_TRUST` | `unknown` | `trusted` lets masked screenshots travel with a result. |
| `SHIPCHECK_MODEL_MAX_CALLS` | `12` | Per-run ceiling on external model calls. Every attempt counts, including fallbacks, retries, timeouts and failures. A refused call is recorded and the run continues deterministically. |
| `SHIPCHECK_MODEL_MAX_TOKENS` | `20000` | Per-run ceiling on external model tokens (input + output, measured where the provider reports it, otherwise estimated at ~4 characters per token). Local MiniLM inference is counted but never charged against this budget. |
| `SHIPCHECK_TMPDIR` | `/tmp` | Where throwaway browser profiles are made. |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn` or `error`. |
| `SHIPCHECK_JOB_FILE` | `-` | Worker input path; `-` is stdin. |
| `SHIPCHECK_RESULT_FILE` | `-` | Worker output path; `-` is stdout. |
| `SHIPCHECK_JOB_ID` | — | Correlation id for the logs, when the job itself carries none. |
| `GEMINI_API_KEY`, `GROQ_API_KEY` | — | Optional. Intent planning still happens only with the person's explicit consent on the run. |

Existing variable names are unchanged. Configuration is validated at startup
with zod; an invalid value exits **78** and reports only the variable's name,
never its value. `.env.container.example` holds placeholders only — it contains
no real credential, and no API key is ever baked into an image or passed as a
build argument.

### Model governance

Each run owns a model budget. It caps how many external model calls and how many
model tokens the run may spend, and it is enforced before every provider request,
not after. The ceilings default to **12 calls** and **20,000 tokens**, chosen for
a run of at most 25 cases making roughly one model call of about 1,500 tokens per
case, with headroom for a single fallback — raise or lower them per run with
`SHIPCHECK_MODEL_MAX_CALLS` and `SHIPCHECK_MODEL_MAX_TOKENS`. Every provider
attempt is counted, fallbacks, retries, timeouts and failures included, and a
call that the budget refuses is recorded as a refusal rather than silently
dropped; concurrent attempts reserve capacity up front so they can never
oversubscribe the ceiling. Local MiniLM inference runs offline and is counted for
reporting but never charged against the external budget. Token counts are the
provider's reported usage where it returns one, and an estimate otherwise, and the
report marks which is which. When a budget is exhausted the run does not fail: it
stops making external calls and continues deterministically, and the report shows
the final usage. No key is ever required — with no key and no consent the external
budget simply goes unused.

**Interpretation is local-first.** For an ordinary requirement the engine reads
it in this order: deterministic rules, then the local MiniLM semantic classifier,
and only if neither resolves it an optional external model proposal; a
requirement that stays unresolved is classified honestly rather than guessed. A
confident local reading therefore never triggers an external provider call. An
external model may also assist a deliberate replanning step, justified by what a
previous observation showed. A rejected or unsafe model proposal is recorded but
never acted on — it is never permission to take an otherwise prohibited action.

**Budget cannot be reset through the HTTP planning paths — authoritative or off.**
External planning on the stateful service (`/api/intent`, `/api/assistant` in the
agent routes) runs only when a shared store can enforce the owner's allowance
across every instance. In a cloud deployment that store is Firestore: one call is
reserved in a per-owner document, inside a transaction, before **each** provider
attempt — the fallback from one provider to the next, and any retry, included — so
the number of provider requests can never exceed the owner's allowance even when a
request fans out across providers or lands on a second instance, and when the
window allowance is spent the route degrades to local interpretation. A deployment started without that shared store
disables external planning on these routes entirely and stays local-first, because
a per-instance in-memory counter cannot bound spend across instances. The hosted
browser-demo functions in `api/` are stateless serverless handlers that cannot
enforce a shared allowance at all, so their external planning is disabled by
default (`SHIPCHECK_DEMO_EXTERNAL_PLANNING` is unset): they return `unavailable`
and the engine interprets locally. Real runs plan inside the execution engine,
under the per-run budget above, which is single-process and authoritative by
construction.

## Logging and observability

Logs are one JSON object per line: severity, time, message, component, and the
run or job id as a correlation field. Every string passes through the same
redaction the reports use, so API keys, capability tokens, bearer tokens and
credential-shaped text do not reach the log. Raw PRDs, page content and
screenshot bytes are never logged. Startup prints the port, host, model path
and whether a token is configured — never the token itself.

## Shutdown

SIGTERM and SIGINT stop the HTTP server, cancel any active execution, close
Chromium and remove the throwaway profile directory, then exit 0. A browser
that refuses a clean close is reported and does not change the job's exit code
or leave its profile behind. Nothing durable is written to the container
filesystem: results go to the sink the job names, and `/tmp` is throwaway.

## Security assumptions

- The runtime user is `pwuser`, not root, in both images.
- **Chromium's sandbox is left on.** `SHIPCHECK_BROWSER_ARGS` can disable it
  (`--no-sandbox`), and this repository's own CI does that because the test
  container runs as uid 0, but nothing in the images does it for you and no
  extra Linux capability is requested. Cloud Run's gVisor sandbox is the outer
  boundary; where the inner sandbox cannot start, the honest statement is that
  isolation then rests on the platform alone.
- Sites under test are untrusted. Navigation and action restrictions from the
  approved envelope still apply, the origin policy is enforced on every open,
  screenshots are masked and withheld unless evidence is explicitly trusted,
  and no cloud credential is ever handed to the browser.
- The local desktop arrangement is unchanged: loopback origin plus a
  per-launch capability. The container arrangement is a bearer token. The agent
  is not exposed to the internet by anything in this repository.

### Before this is deployed publicly

These are prerequisites, not things the container can do for itself:

- Egress controls that block the instance metadata endpoint
  (`169.254.169.254`), link-local addresses and private ranges, so a PRD can
  never aim the browser at internal infrastructure. The engine's origin policy
  restricts a run to its approved origin, but the network boundary is the
  thing that makes that a guarantee.
- The service token in Secret Manager, injected as an environment variable, and
  the service deployed with no unauthenticated invokers.
- Fixture origins stay in the test configuration. Production destination
  restrictions were not relaxed to make any container check pass.

## Building on Google Cloud Build

`cloudbuild.yaml` builds both targets with BuildKit and publishes them to the
existing Artifact Registry repository. It **builds only**: no Cloud Run
service or job is created or updated, and no IAM, Secret Manager or network
setting is touched.

```bash
gcloud builds submit --config cloudbuild.yaml \
  --substitutions=_REVISION=$(git rev-parse --short HEAD)
```

- Tags are immutable and name their source: `service:<revision>` and
  `service:build-<build id>`, likewise for the worker. There is no `latest`
  tag, so a deployment always names the exact image it runs.
- `_MODEL_SOURCE` defaults to `local`, which uses the `models/` directory in
  the build context, so the build needs no Hugging Face egress. `remote`
  fetches the pinned revision during the build instead.
- The build stops before publishing if `_REVISION` is empty or if
  `_MODEL_SOURCE=local` and the model is not in the context.
- After the images are built, the pipeline runs them: each image must report a
  complete model, and Chromium must launch inside the worker image as `pwuser`
  with its own sandbox on. A limited-functionality fallback fails the build
  rather than shipping quietly.
- `.gcloudignore` keeps `.git`, `node_modules`, build output, every `.env` but
  the example, keys, PDFs, reports, screenshots, the planning kit and the test
  suite out of the uploaded context. Because that file exists, gcloud ignores
  `.gitignore`, so `models/` — which git ignores — does reach the build.

## Cloud Run compatibility

What the engine already does, and what it needs from the platform:

| Concern | Where it stands |
| --- | --- |
| Port contract | `PORT`, default 8080, bound to `0.0.0.0`. |
| Startup | 583 ms to a ready probe natively, with no browser opened to answer a probe. |
| Cancellation | SIGTERM cancels the run, closes Chromium and removes the profile; a job exits 75, a service exits 0. |
| Filesystem | Read-only root is supported: only `/tmp` and the browser account's home need to be writable, and `SHIPCHECK_TMPDIR` names the scratch directory. Nothing durable is written. |
| Isolation | One run at a time per instance; each run gets a fresh browser context and a throwaway profile directory. Concurrency stays at 1. |
| Memory | Chromium plus the ONNX runtime is the floor; 2 GiB for the service and 4 GiB for a job are the estimates in the table above, not measurements on Cloud Run. |
| Model | Inside the image, loaded offline (`allowRemoteModels` is false). No job downloads anything. |

**Chromium's sandbox stays on in production.** Nothing in these images disables
it and no extra capability is requested. A Cloud Run diagnostic has since shown
that `chromiumSandbox: true` does launch Chromium there, so the earlier open
question is settled and the earlier remedy — setting
`SHIPCHECK_BROWSER_ARGS=--no-sandbox` on the service — is withdrawn: this
repository recommends it nowhere for production. The escape hatch still exists
in the code, and `--no-sandbox` is still refused unless
`SHIPCHECK_ALLOW_UNSANDBOXED=true` is set as well, because a continuous
integration container that forbids user namespaces genuinely needs it. That is a
test environment, not production, and the two must not be confused.

## The container test matrix

`scripts/container-verify.sh` runs the checks that need a container runtime:
images present, no credential files or secret-shaped configuration in them, the
service starting and answering both probes, an unauthorised caller refused and
a token accepted, Chromium launching inside the worker image, the model files
complete in the image, a real job against the fixture site with no provider
keys, two sequential jobs proved independent, a cancelled job exiting 75, an
invalid job exiting 64, graceful shutdown, and nothing left running. It exits
69 without running anything when no runtime answers.

The checks that need no runtime are in the unit suite
(`tests/container-service.test.ts`, `tests/container-worker.test.ts`) and in the
browser suite, and run with `npm run verify`.

## Measurements

Measured in this build's Linux container, natively (Node 22.24.0, 4 vCPU,
15 GB RAM, Chrome for Testing 159):

| Measurement | Value |
| --- | --- |
| Service start to `/readyz` 200 | 583 ms |
| Graceful shutdown after SIGTERM | 13 ms |
| Chromium launch and close | 572 ms |
| Ranking model load (`semantic` mode) | 331 ms |
| One two-case job, no provider keys | 1,572 ms |
| Worker exit after SIGTERM mid-run | 82 ms |

Measured **inside the built images** (29 Dec 2026, Docker 29.10.2, overlayfs
driver, `--platform=linux/amd64`, `MODEL_SOURCE=local`):

| Measurement | Service | Worker |
| --- | --- | --- |
| Image size, as the daemon reports it | 5.08 GB | 5.08 GB |
| Production modules import | 391 ms | 306 ms |
| Ranking model load (`semantic` mode) | 221 ms | 259 ms |
| Service start to `/readyz` 200, in-image | 1,141 ms | — |
| Chromium launch, own sandbox, as `pwuser` (uid 1001) | — | 473 ms |

Most of those 5.08 GB is the Playwright base image and its browsers; the
application, its production dependencies and the 23 MB model are a small part
of it. The figure is the uncompressed size the daemon reports, not the
compressed size Artifact Registry stores.

Still not measured: build duration on Cloud Build's own workers, and peak
memory inside a container under a real run. Those figures are deliberately
absent rather than estimated.

**Chromium's own sandbox needs more than the image to be right.** Under
Docker's default seccomp profile the browser does not launch at all — its
zygote needs `clone`/`unshare` for a user namespace, and the default profile
blocks them. Measured both ways here: default profile, launch fails; with
`--security-opt seccomp=unconfined`, the same image launches sandboxed as uid
1001. So any container that runs the browser must allow those calls, and a
launch failure in a build container is not evidence about the image. The
published image disables nothing.

Recommended Cloud Run settings, **estimated** from the figures above and from
the engine's own limits (25 cases, 60 s a case, 900 s a run), not measured on
Cloud Run:

| Setting | Service | Job |
| --- | --- | --- |
| CPU | 2 | 2 |
| Memory | 2 GiB | 4 GiB |
| Timeout | 300 s | 1,800 s |
| Concurrency | 1 | one job per execution |

Chromium is memory-hungry and the engine deliberately runs one run at a time,
so concurrency above 1 is not supported by the service as it stands.

## Troubleshooting

| Symptom | Cause |
| --- | --- |
| Exit 78 at startup | A configuration variable is invalid; the message names it. |
| 503 `service_not_configured` | No `SHIPCHECK_SERVICE_TOKEN` is set. |
| 401 `authorisation_required` | Missing or wrong bearer token. |
| Exit 64 | The job does not match the version-1 contract. |
| Exit 78 with "the ranking model is not usable" | The image's model directory is missing or truncated; the entrypoints refuse to run rather than ranking by keyword. Run `node scripts/check-model.mjs`. |
| Chromium will not start | The image's own browser is being bypassed: check `SHIPCHECK_BROWSER_CHANNEL` is `chromium` or empty. |
| `scripts/container-build.sh` exits 69 | No container runtime answered. |

## Limitations

- Cloud Build configuration and the Cloud Run guidance above are written but
  unexecuted: nothing has been submitted to Google Cloud from here.
- No image has been built or run: this environment has the Docker CLI, buildx
  and Compose but no daemon, so every figure above is from the native runtime
  and the container matrix items that need a daemon were not performed.
- The service image can execute runs itself, which is convenient locally; the
  recommended cloud topology is still service → Cloud Run Jobs, so that one
  stuck page cannot occupy the API.
- Nothing has been verified on macOS or on arm64. Images target linux/amd64.
