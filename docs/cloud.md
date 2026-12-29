# ShipCheck as a cloud service

This describes what Task 5 added: how a run is carried out when nobody has
installed anything. A person opens the site, signs in, approves a plan, and a
Cloud Run Job drives a real browser somewhere else entirely. The local desktop
runtime and the demo are untouched and still work exactly as they did.

## The shape of it

```
browser ──HTTPS──▶ Cloud Run service (shipcheck-service)
                     │  Fastify API + the built page
                     │  session cookie, CSRF, ownership
                     │
                     ├── Firestore (Native)   run records, events, progress,
                     │                        idempotency pointers
                     ├── Cloud Storage        large requests, snapshots,
                     │   (private bucket)     approved screenshots
                     └── Cloud Run Jobs API   one execution per run
                                 │
                                 ▼
                     Cloud Run Job (shipcheck-worker)
                       claims the run, opens its own Chromium,
                       runs the existing engine, publishes
                       progress and the report, exits
```

The service never opens a browser. The worker never serves a request. Neither
keeps anything about a run in its own memory: every fact a page needs comes
back out of Firestore, so a restarted service, a second instance or a reloaded
tab all read the same run.

## The run's life

`created → queued → dispatching → running → completed | failed | timed_out`,
with `cancellation_requested → cancelled` reachable from the middle of it.
Every move is one atomic transition that names the states it may come from, so
two callers cannot both make it. `apps/agent/src/cloud/lifecycle.ts` holds the
table, and nothing may leave a terminal state.

- **Idempotent submission.** A run is keyed by owner and a fingerprint of the
  request, so the same approved plan posted twice is one run. A browser may
  also send its own key.
- **One worker.** A worker claims a run and is given a fencing token. A second
  worker handed the same identifier finds the run claimed and exits 0 without
  touching anything. Every write a worker makes carries its token, and a token
  that has been superseded is refused.
- **Ambiguous dispatch.** If the Jobs API times out or answers 5xx, the run
  stays in `dispatching` rather than being started twice; reconciliation
  decides later whether a worker ever appeared.
- **Nothing depends on a request staying open.** `POST /api/internal/reconcile`
  times out runs past their deadline and requeues dispatches nobody claimed.
  Cloud Run gives no CPU after a response, so this must be called from outside:
  Cloud Scheduler with an OIDC token is the arrangement the runbook sets up.
- **Late results.** A result that arrives after the run ended is dropped, with
  a line in the log. A run that was cancelled stays cancelled.

This is not exactly-once delivery and is not described as such. It is: at most
one worker holding a run at a time, one terminal state per run, and no silent
loss — a run that nobody finishes is timed out and said so.

## What travels where

The job override carries **one** value, `SHIPCHECK_RUN_ID`. No PRD, no
requirements, no provider key, no bearer token and no client information goes
through a command line or an environment override. The worker authenticates as
its own service account, reads that one run, and reads the request itself —
from the record, or from the private bucket when the plan was too large for a
document.

## Who may do what

- The browser holds an **HttpOnly** session cookie it cannot read and a CSRF
  token it must echo on every write. The shared service token is never sent to
  a browser, never in the page, the bundle, a query parameter or storage.
- Sign-in is `none`, `google` (a Google identity token for a configured
  audience) or `invite` (a code checked against stored SHA-256 hashes). An
  ordinary product manager never needs a Google Cloud identity token or Cloud
  Shell.
- Every run, event, report, screenshot and cancellation is checked against the
  owner recorded with the run. **A run identifier alone grants nothing**: a
  stranger's identifier answers exactly as an identifier that does not exist.
- `/api/internal/*` still answers only to the bearer token, so the private
  deployment and its internal callers keep working unchanged.

## The browser the worker drives

- Chromium's own sandbox is **on**, explicitly, and the adapter records whether
  it started. `--no-sandbox` is refused unless `SHIPCHECK_ALLOW_UNSANDBOXED=true`
  is set as a deliberate decision; there is no silent fallback.
- Arguments that would undo the browser's protections are refused outright:
  `--disable-web-security`, `--ignore-certificate-errors`,
  `--remote-debugging-port`, `--user-data-dir` and the rest.
- A fresh context per run, no shared profile, cookies or storage, and the
  profile directory is removed when the run ends, cancellation included.
- A cloud run may only reach a public site. The check happens three times: when
  the run is submitted (including DNS resolution, so a public name pointing at
  a private address is refused), when the page is opened, and on every request
  the page makes. Loopback, private ranges, link-local, the metadata address,
  internal names and credential-bearing URLs are all refused, and a loopback
  target is refused with an explanation that names the local app instead.
- Route interception is **not** treated as proof of isolation. It is the third
  layer; the first two are the submission check and the open check, and the
  runbook sets up the fourth — egress restricted at the infrastructure.

## Evidence and privacy

Task 2's guarantees stand: screenshots stay withheld for pages whose content is
not known to be safe, values are masked, and text is redacted before anything is
stored, logged or exported. On top of that: objects live in a private bucket
under a server-derived path (a client never names one), are bounded in size,
carry an expiry, and are served only to the owner with `private, no-store`.
Nothing is public, nothing is signed into a URL, and nothing is reused across
runs.

## Cost

One active run across the whole deployment to begin with, one per person, a run
deadline, the engine's existing page and action budgets, and evidence bounded
per object and expired by a bucket lifecycle rule. Progress is read by a cursor
and stops being read when a run ends, so an idle deployment does no polling. A
Cloud Run service instance limit does **not** limit the jobs the service starts,
and a budget alert does not stop spending — the limits above are what hold.

## What has not been proved on Google Cloud

Everything here is exercised locally and in the test suite against the real
interfaces, with Firestore and Cloud Storage replaced by in-memory
implementations of the same contracts and the Jobs API by a dispatcher that
starts the worker in this process. Firestore transactions, bucket lifecycle,
IAM, the Jobs API itself and whether Cloud Run's sandbox permits Chromium's are
not verified until the first deployment. `docs/runbook-cloud.md` says what to
create and what to check, in order.
