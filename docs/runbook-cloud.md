# Deploying ShipCheck on Google Cloud

Everything below is to be run by a person with the project's own credentials.
Nothing here has been executed: no resource was created, no IAM was changed and
no image was deployed from the session that wrote it.

Project `project-da95f5f4-5b98-49da-afe` (number 791867869117), region
`asia-south1`, Artifact Registry repository `shipcheck`. Set these once:

```bash
export PROJECT=project-da95f5f4-5b98-49da-afe
export PROJECT_NUMBER=791867869117
export REGION=asia-south1
export REVISION=<the commit the archive was made from>  # e.g. the HEAD in SHA256SUMS
export BUCKET=shipcheck-evidence-$PROJECT
gcloud config set project "$PROJECT"
```

## 1. APIs

```bash
gcloud services enable \
  run.googleapis.com \
  cloudbuild.googleapis.com \
  artifactregistry.googleapis.com \
  firestore.googleapis.com \
  storage.googleapis.com \
  secretmanager.googleapis.com \
  cloudscheduler.googleapis.com \
  logging.googleapis.com
```

## 2. Firestore

One Native-mode database, in the same region as the service, so a read is not a
cross-region round trip:

```bash
gcloud firestore databases create --location="$REGION" --type=firestore-native
```

**The indexes are not optional and are not created by a first failed query.**
`active` and `stale` are the reconciliation sweep's own queries: without their
indexes reconciliation fails every five minutes and a stuck run is never
recovered, in a service nobody is watching. Create all three before the first
run. `firestore.indexes.json` in this repository is the deployable definition,
and `docs/firestore.md` explains each one.

```bash
gcloud firestore indexes composite create --database='(default)' \
  --collection-group=runs \
  --field-config=field-path=ownerId,order=ascending \
  --field-config=field-path=createdAt,order=descending

gcloud firestore indexes composite create --database='(default)' \
  --collection-group=runs \
  --field-config=field-path=terminalAt,order=ascending \
  --field-config=field-path=createdAt,order=ascending

gcloud firestore indexes composite create --database='(default)' \
  --collection-group=runs \
  --field-config=field-path=terminalAt,order=ascending \
  --field-config=field-path=deadlineAt,order=ascending

# Wait for all three to read READY before the first run:
gcloud firestore indexes composite list --database='(default)' \
  --format='table(name.basename(), state)'
```

With the Firebase CLI and this repository checked out, the same three plus the
TTL field overrides go in one command:

```bash
firebase deploy --only firestore:indexes --project "$PROJECT"
```

Then the retention policies, which are what stop the database growing for ever:

```bash
gcloud firestore fields ttls update expiresAt \
  --collection-group=idempotency --enable-ttl --database='(default)'
gcloud firestore fields ttls update purgeAt \
  --collection-group=runs --enable-ttl --database='(default)'
```

TTL deletes only the document its field sits on, so a run's events and its
objects are removed by `scripts/firestore-retention.mjs`, which is safe to run
repeatedly and deletes nothing that has not ended:

```bash
node scripts/firestore-retention.mjs --project "$PROJECT" --bucket "$BUCKET" --dry-run
```

Leave Firestore rules closed. Nothing but the service and the worker ever talks
to it, both with service-account credentials, so no client rule is involved.

## 3. The private bucket

```bash
gcloud storage buckets create "gs://$BUCKET" \
  --location="$REGION" \
  --uniform-bucket-level-access \
  --public-access-prevention

# Evidence, snapshots and stored requests expire. 30 days matches
# SHIPCHECK_EVIDENCE_RETENTION_DAYS; change both together.
cat > /tmp/lifecycle.json <<'JSON'
{"rule":[{"action":{"type":"Delete"},"condition":{"age":30}}]}
JSON
gcloud storage buckets update "gs://$BUCKET" --lifecycle-file=/tmp/lifecycle.json
```

Public access prevention is not optional: screenshots and reports are in here.

## 4. Secrets

```bash
# The internal API token (already exists as shipcheck-service-token v1).
# The session signing key: changing it signs everybody out, which is the
# intended way to revoke every session at once.
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))" \
  | gcloud secrets create shipcheck-session-secret --data-file=- --replication-policy=automatic

# Invite codes, if you use invite sign-in: store the hashes, never the codes.
node -e "console.log(require('node:crypto').createHash('sha256').update(process.argv[1]).digest('hex'))" "<the code you will give out>"
```

Provider keys (`GEMINI_API_KEY`, `GROQ_API_KEY`) also belong in Secret Manager
if the deployment is to offer model wording; without them ShipCheck runs
deterministically and says so.

## 5. Identities and the least access each needs

Three identities, each able to do one thing:

```bash
SERVICE_SA=shipcheck-service@$PROJECT.iam.gserviceaccount.com
WORKER_SA=shipcheck-worker@$PROJECT.iam.gserviceaccount.com
SCHEDULER_SA=shipcheck-reconciler@$PROJECT.iam.gserviceaccount.com

for NAME in shipcheck-service shipcheck-worker shipcheck-reconciler; do
  gcloud iam service-accounts create "$NAME" --display-name="ShipCheck $NAME" || true
done
```

**`shipcheck-service`** — orchestrates, never executes:

| Access | On | Why |
| --- | --- | --- |
| `roles/datastore.user` | project | read and write run records |
| `roles/storage.objectAdmin` | `gs://$BUCKET` only | write requests, read reports and evidence |
| custom `shipcheck.jobRunner` | job `shipcheck-worker` | start **and cancel** one execution per run |
| `roles/iam.serviceAccountUser` | `$WORKER_SA` | run the job as the worker identity |
| `roles/secretmanager.secretAccessor` | the two secrets | read the token and session key |

**`shipcheck-worker`** — executes, never serves:

| Access | On | Why |
| --- | --- | --- |
| `roles/datastore.user` | project | claim a run, publish progress and the result |
| `roles/storage.objectAdmin` | `gs://$BUCKET` only | read its request, write snapshot and evidence |

**`shipcheck-reconciler`** — calls one endpoint, every five minutes, and can do
nothing else:

| Access | On | Why |
| --- | --- | --- |
| `roles/run.invoker` | service `shipcheck-service` | get past Cloud Run's own door |

It is **not** the service's own identity. A scheduler that held the service
account could read the database and start jobs directly; this one can only ring
the doorbell.

`roles/run.invoker` contains `run.jobs.run` but **not** `run.executions.cancel`,
so a service holding only the invoker role could start a run and never stop one.
Hence a small custom role rather than `roles/run.developer`, which carries
dozens of unrelated permissions.

**The role below is derived from the calls the code actually makes, not from a
guess.** The whole system touches the Cloud Run Admin API in exactly two places,
both in `apps/agent/src/cloud/dispatcher.ts`:

| Call | Code | Permission required |
|------|------|---------------------|
| `POST .../jobs/{job}:run` with an `overrides` body | `dispatch()`, dispatcher.ts:133-147 | `run.jobs.run` **and** `run.jobs.runWithOverrides` |
| `POST .../v2/{executionName}:cancel` | `cancel()`, dispatcher.ts:185-187 | `run.executions.cancel` |

`run.jobs.runWithOverrides` ("Override job configuration for a job execution")
is the one that an earlier draft of this runbook missed. **Every** dispatch this
service makes carries `overrides.containerOverrides` — that is how the run id
reaches the worker, and it is the only thing in the override — so without that
permission every single run would be refused. A role with `run.jobs.run` alone
is not enough.

Reconciliation needs **nothing** from the Cloud Run API. `Orchestrator.reconcile`
decides everything from Firestore state and timestamps (`orchestrator.ts:361`
onward); it re-dispatches through the same `dispatch()` and never reads an
execution or an operation. So `run.jobs.get`, `run.executions.get` and
`run.operations.get` were in the earlier draft and are **not used by any code
path** — they are removed here rather than granted for a call that is never made.
If a future change resolves an ambiguous (5xx) dispatch by polling the operation
it returned, `run.operations.get` becomes necessary and goes back in, with the
call that needs it.

```bash
cat > /tmp/job-runner.yaml <<'YAML'
title: ShipCheck job runner
description: Start one worker execution with an override, and cancel it.
stage: GA
includedPermissions:
  - run.jobs.run
  - run.jobs.runWithOverrides
  - run.executions.cancel
YAML
gcloud iam roles create shipcheck.jobRunner --project="$PROJECT" --file=/tmp/job-runner.yaml
```

The role is bound on the **job** (step 7), not the project, so it reaches that
one job and its executions and nothing else.

**The other grants, audited the same way.**

| Grant | Calls that need it | Verdict |
|-------|--------------------|---------|
| `roles/storage.objectAdmin` on the bucket | `file().save()`, `file().download()`, `file().getMetadata()`, `file().delete()` — `storage-store.ts:62,89-91,103` | Justified: create, read and delete are all used. A custom role with exactly `storage.objects.{create,get,delete,list}` is tighter still and is the next refinement; `objectAdmin` is already bucket-scoped, so it reaches no other bucket. |
| `roles/datastore.user` on the project | every Firestore read, write and transaction in `firestore-store.ts` | Needed, but **not resource-scoped**: Firestore IAM does not scope below a database, and this project uses the default database, so project-level is the narrowest grant available. Recorded as an accepted limitation, not an oversight. |
| `roles/secretmanager.secretAccessor` on two named secrets | the service reading `shipcheck-service-token` and `shipcheck-session-secret` at start-up | Justified and scoped to those two secret resources. |
| `roles/iam.serviceAccountUser` on `$WORKER_SA` only | required to create or update a job that runs as that identity | Justified and scoped to one service account. **To verify at staging**: whether `jobs.run` *with overrides* also demands `actAs` at execution time. If it does not, this grant can be dropped after the job exists and re-added only for updates. |
| `roles/run.invoker` on the service, for `$SCHEDULER_SA` | Cloud Scheduler's OIDC call to the reconcile route | Justified; the scheduler holds nothing else. |
| `roles/run.invoker` on the service, for the gateway invoker SA | the Vercel gateway minting a token for this audience | Justified; that account reads nothing and writes nothing. |

Nobody is granted `roles/owner`, `roles/editor`, `roles/run.developer`, or any
project-wide Cloud Run or Storage role.

```bash
gcloud projects add-iam-policy-binding "$PROJECT" \
  --member="serviceAccount:$SERVICE_SA" --role=roles/datastore.user
gcloud projects add-iam-policy-binding "$PROJECT" \
  --member="serviceAccount:$WORKER_SA" --role=roles/datastore.user

for SA in "$SERVICE_SA" "$WORKER_SA"; do
  gcloud storage buckets add-iam-policy-binding "gs://$BUCKET" \
    --member="serviceAccount:$SA" --role=roles/storage.objectAdmin
done

gcloud iam service-accounts add-iam-policy-binding "$WORKER_SA" \
  --member="serviceAccount:$SERVICE_SA" --role=roles/iam.serviceAccountUser

for SECRET in shipcheck-service-token shipcheck-session-secret; do
  gcloud secrets add-iam-policy-binding "$SECRET" \
    --member="serviceAccount:$SERVICE_SA" --role=roles/secretmanager.secretAccessor
done
```

The job and service bindings come after those resources exist, in steps 7 and 9.
Nobody is granted `roles/owner`, `roles/editor` or a project-wide Cloud Run
role, and no service-account key is ever created: every identity here is used
through the metadata server, so there is no key file to leak.

## 6. Build the images

The source for the build is the archive this cycle produced, which contains the
repository at one commit plus the local model. It unpacks into a directory
named `ShipCheck`, and `gcloud builds submit` must be run **from inside that
directory**, because `cloudbuild.yaml` and `.gcloudignore` sit at its root:

```bash
# In the directory the files were downloaded to, BEFORE extracting anything.
# `sha256sum -c` resolves each path against the current directory, not against
# the manifest's own location, so this must be run where the files are;
# running it from inside the extracted tree with `../manifest` looks for the
# bundle inside that tree and fails. --ignore-missing lets a partial download
# check what is actually there.
sha256sum -c --ignore-missing "ShipCheck-$REVISION-SHA256SUMS.txt"

tar -xzf "ShipCheck-gcp-build-$REVISION.tar.gz"   # creates ./ShipCheck
cd ShipCheck                                      # the build context root

gcloud builds submit --region="$REGION" \
  --config=cloudbuild.yaml \
  --substitutions=_REVISION=$REVISION
```

`--region` matters: without it the build runs in `global`, which is a different
worker pool and a different quota from everything else here, and its logs are
elsewhere. `_REVISION` must be the commit the archive was made from — the build
refuses an empty value, and the image tag is that revision, so a wrong value
would publish an image whose tag names code it does not contain.

The person submitting needs `roles/cloudbuild.builds.editor` and
`roles/iam.serviceAccountUser`; the build service account needs
`roles/artifactregistry.writer` and `roles/logging.logWriter`, because the
config logs to Cloud Logging only. The build publishes `service:$REVISION` and
`worker:$REVISION`, and deploys nothing.

**Both images have now actually been built and verified**, which earlier
revisions of this runbook could only describe. Measured, on a Docker 29.10.2
daemon with the overlayfs driver: each image is 5.08 GB; inside the service
image the production modules import, the three Google Cloud SDKs are present
under `npm ci --omit=dev`, an incomplete cloud configuration is refused rather
than served from memory, the model is complete, semantic embedding really runs,
and the backend starts, answers `/readyz` and refuses an unauthenticated call;
inside the worker image the same, plus Chromium starting **with its own
sandbox** as uid 1001 and the destination policy refusing a `data:` URL, the
metadata address, loopback and an unapproved origin. Neither image contains a
`.git` directory, an `.env`, a key or a private PDF.

One thing that only a real build could have shown: **under Docker's default
seccomp profile Chromium cannot launch at all**, because its zygote needs
`clone`/`unshare` for a user namespace. The verification container is therefore
run with `--security-opt seccomp=unconfined`, which is what makes that check
exercise the browser's sandbox instead of being stopped by the build
container's. That applies to the verification container only; nothing about the
published image changes, and the Cloud Run job is not run that way.

These checks run **inside the build**, under Cloud Build's own sandbox, and
they are not a statement about Cloud Run. The runtime checks — Chromium under
Cloud Run's sandbox, the service's own identity, and real Firestore and bucket
access — are in step 11 and can only be made there.

## 7. The production worker job

```bash
gcloud run jobs create shipcheck-worker \
  --image="$REGION-docker.pkg.dev/$PROJECT/shipcheck/worker:$REVISION" \
  --region="$REGION" \
  --service-account="$WORKER_SA" \
  --cpu=2 --memory=4Gi \
  --task-timeout=20m \
  --max-retries=0 \
  --parallelism=1 --tasks=1 \
  --env-vars-file=worker.env.yaml
```

```yaml
# worker.env.yaml — every value the worker needs, in one file, because
# --set-env-vars splits on commas and SHIPCHECK_AUTHORISED_ORIGINS holds a
# comma-separated list.
SHIPCHECK_GCP_PROJECT: "project-da95f5f4-5b98-49da-afe"
SHIPCHECK_GCP_LOCATION: "asia-south1"
SHIPCHECK_STORAGE_BUCKET: "shipcheck-evidence-project-da95f5f4-5b98-49da-afe"
SHIPCHECK_MODEL_PATH: "/app/models"
SHIPCHECK_EVIDENCE_TRUST: "unknown"
SHIPCHECK_EXTERNAL_EXECUTION_ENABLED: "false"
SHIPCHECK_AUTHORISED_ORIGINS: "https://a-site-you-control.example"
```

Then let the service start and stop it:

```bash
gcloud run jobs add-iam-policy-binding shipcheck-worker --region="$REGION" \
  --member="serviceAccount:$SERVICE_SA" \
  --role="projects/$PROJECT/roles/shipcheck.jobRunner"
```

The service starts an execution through the Jobs API with one override — the
run id — which is the API form of:

```bash
gcloud run jobs execute shipcheck-worker --region="$REGION" \
  --update-env-vars="SHIPCHECK_RUN_ID=run_<id>"
```

Nothing else is overridden: the destination, the plan and the policy are read
from the database and the job's own configuration, so an execution cannot be
pointed at a site the service never admitted. `--update-env-vars` is the only
override flag that carries environment values — `--set-env-vars` is not
accepted here, and the job's own file is not replaced by an execution.

`--max-retries=0` is deliberate: a retried execution would claim nothing (the
run is already held) and exit 0, so a retry buys nothing and costs money.
`--task-timeout` must be at least `SHIPCHECK_RUN_DEADLINE_MINUTES`; if it is
shorter, Cloud Run kills the task while the service still believes the run is
alive, and reconciliation has to time it out instead.

## 8. Update the service

One file, one flag. The earlier form of this step used `--set-env-vars` and
`--update-env-vars` in the same command: `--set-env-vars` **removes every
existing variable first**, so combining them leaves which values survive up to
flag ordering, and the invite digests are comma-separated, which
`--set-env-vars` would split into separate variables.

```yaml
# service.env.yaml
SHIPCHECK_GCP_PROJECT: "project-da95f5f4-5b98-49da-afe"
SHIPCHECK_GCP_LOCATION: "asia-south1"
SHIPCHECK_STORAGE_BUCKET: "shipcheck-evidence-project-da95f5f4-5b98-49da-afe"
SHIPCHECK_WORKER_JOB: "shipcheck-worker"
SHIPCHECK_SIGNIN_MODE: "invite"
SHIPCHECK_INVITE_DIGESTS: "<sha256 hash>,<sha256 hash>"
SHIPCHECK_MAX_ACTIVE_RUNS: "1"
SHIPCHECK_MAX_ACTIVE_RUNS_PER_USER: "1"
SHIPCHECK_RUN_DEADLINE_MINUTES: "20"
SHIPCHECK_COOKIE_SECURE: "true"
SHIPCHECK_EXTERNAL_EXECUTION_ENABLED: "false"
SHIPCHECK_AUTHORISED_ORIGINS: "https://a-site-you-control.example"
SHIPCHECK_RECONCILER_ACCOUNTS: "shipcheck-reconciler@project-da95f5f4-5b98-49da-afe.iam.gserviceaccount.com"
SHIPCHECK_RECONCILE_AUDIENCE: "https://shipcheck-service-791867869117.asia-south1.run.app"
```

```bash
gcloud run services update shipcheck-service \
  --region="$REGION" \
  --image="$REGION-docker.pkg.dev/$PROJECT/shipcheck/service:$REVISION" \
  --service-account="$SERVICE_SA" \
  --no-allow-unauthenticated \
  --cpu=1 --memory=2Gi --max-instances=2 --concurrency=40 \
  --env-vars-file=service.env.yaml \
  --set-secrets="SHIPCHECK_SERVICE_TOKEN=shipcheck-service-token:latest,SHIPCHECK_SESSION_SECRET=shipcheck-session-secret:latest"
```

Secrets stay in `--set-secrets`: a secret is mounted from Secret Manager by
reference, and no secret value appears in the environment file, in this
document, in the repository or in a shell history.

`--no-allow-unauthenticated` stays. Opening the service to the public is a
separate decision, taken deliberately, after the checks below pass.

**`SHIPCHECK_EXTERNAL_EXECUTION_ENABLED` stays `false`** until step 10 is
actually in place and verified. While it is false the deployment tests only the
origins in `SHIPCHECK_AUTHORISED_ORIGINS`, which is how deployment is verified
against a site you control; a run against anything else is refused at submission
and again by the worker after it claims the run.

## 9. Reconciliation

Dispatch does not depend on a request staying open, and Cloud Run gives no CPU
after a response, so something outside must call the reconciler:

```bash
gcloud run services add-iam-policy-binding shipcheck-service --region="$REGION" \
  --member="serviceAccount:$SCHEDULER_SA" --role=roles/run.invoker

URL=https://shipcheck-service-$PROJECT_NUMBER.$REGION.run.app
gcloud scheduler jobs create http shipcheck-reconcile \
  --location="$REGION" \
  --schedule="*/5 * * * *" \
  --uri="$URL/api/internal/reconcile" \
  --http-method=POST \
  --oidc-service-account-email="$SCHEDULER_SA" \
  --oidc-token-audience="$URL"
```

**There is no `--headers="Authorization=Bearer ..."` here, and there must not
be.** Cloud Scheduler puts the OIDC token it mints into the `Authorization`
header itself; an application token placed in that same header cannot be relied
on to arrive, and putting a bearer secret into a Scheduler job's configuration
would store a long-lived credential in a place that is neither Secret Manager
nor rotated with the rest. An earlier draft of this runbook asked for both, and
it would not have worked.

Instead the endpoint verifies the caller's machine identity itself. The request
carries one Google-issued ID token; Cloud Run checks that it is valid for this
service, and the application then checks, independently:

- that the token is a Google ID token, verified against Google's own keys;
- that its audience is exactly `SHIPCHECK_RECONCILE_AUDIENCE`, so a token minted
  for another service cannot be replayed here;
- that its verified email is one of `SHIPCHECK_RECONCILER_ACCOUNTS`, so only the
  reconciler's own service account is accepted — a signed-in person, even an
  administrator, is refused.

Nothing shared is involved: no password, no bearer secret, nothing that can be
copied out of a configuration page. `SHIPCHECK_SERVICE_TOKEN` still works for a
human operator calling the endpoint by hand with `gcloud`, which is useful when
debugging, and is held in Secret Manager.

Verify both the allowed path and the refused one:

```bash
# The scheduler's own identity: accepted.
gcloud scheduler jobs run shipcheck-reconcile --location="$REGION"
gcloud logging read 'resource.type=cloud_run_revision AND jsonPayload.message="reconciliation"' \
  --limit=5 --format='value(jsonPayload)'

# A signed-in person's identity: past Cloud Run's door, refused by the app.
curl -s -o /dev/null -w '%{http_code}\n' -X POST \
  -H "Authorization: Bearer $(gcloud auth print-identity-token)" \
  "$URL/api/internal/reconcile"     # expect 401 reconciliation_not_authorised
```

Every five minutes costs nothing worth counting and bounds how long a stuck run
can sit.

## 10. Network isolation

This is the step that `SHIPCHECK_EXTERNAL_EXECUTION_ENABLED` waits for.

The destination policy in the application refuses loopback, private ranges,
link-local, the metadata address and internal names, before opening a page,
when opening it, and on every request the page makes. That is defence in the
application, and it is real, but a browser is an untrusted renderer of somebody
else's code and should not be the only thing standing between a customer's page
and this project's credentials.

```bash
# A VPC of its own, with Private Google Access so Firestore and Cloud Storage
# are reachable without a route to anything else private.
gcloud compute networks create shipcheck-egress --subnet-mode=custom
gcloud compute networks subnets create "shipcheck-egress-$REGION" \
  --network=shipcheck-egress --region="$REGION" --range=10.8.0.0/28 \
  --enable-private-ip-google-access

gcloud run jobs update shipcheck-worker --region="$REGION" \
  --network=shipcheck-egress --subnet="shipcheck-egress-$REGION" \
  --vpc-egress=private-ranges-only

# Egress rules on that subnet. These bound where the worker may reach, not
# where a page may ask it to look: a page's own fetches go through the same
# network stack, so they are bounded too.
gcloud compute firewall-rules create shipcheck-deny-private \
  --network=shipcheck-egress --direction=EGRESS --action=DENY \
  --destination-ranges=10.0.0.0/8,172.16.0.0/12,192.168.0.0/16 --priority=110
```

**Why `private-ranges-only` and not `all-traffic`.** This is a cost decision as
much as a design one, and it was wrong in the first draft.

With `--vpc-egress=all-traffic`, *everything* the worker does leaves through the
VPC — including loading the customer's own public page. A VPC subnet has no path
to the internet on its own, so that configuration **requires Cloud NAT**, and
Cloud NAT bills **$0.005/hour for each external IP it holds, around the clock**:
~$3.65 (~₹310) a month whether or not a single test ever runs, plus $0.045 per
GiB processed. On a product whose entire compute bill is zero inside the free
tier, that one flag was about 93% of an idle month's spend (§14).

With `--vpc-egress=private-ranges-only` the protection is the same and the NAT is
unnecessary:

- Traffic to `10.0.0.0/8`, `172.16.0.0/12` and `192.168.0.0/16` **is** routed
  into the VPC, where the deny rule below refuses it. That is the property worth
  having, and it is unchanged.
- Public traffic — the customer's page, and nothing else the worker needs —
  leaves by Cloud Run's own egress and never touches the VPC, so there is no
  NAT gateway, no NAT external IP, and no per-GiB NAT data charge.

What is given up is a single predictable source IP for outbound requests. This
product does not need one: it is not calling an allowlisted partner API, it is
loading pages its own customer authorised. If a stable egress IP is ever needed,
add the router and NAT back and accept the ~₹310/month — deliberately, and
recorded here:

```bash
# ONLY if a stable egress IP is required. ~$3.65/month for the IP alone,
# charged while it exists, runs or no runs.
# gcloud compute routers create shipcheck-router \
#   --network=shipcheck-egress --region="$REGION"
# gcloud compute routers nats create shipcheck-nat \
#   --router=shipcheck-router --region="$REGION" \
#   --auto-allocate-nat-external-ips --nat-all-subnet-ip-ranges
# gcloud run jobs update shipcheck-worker --region="$REGION" \
#   --vpc-egress=all-traffic
```

**What a VPC firewall rule does not do.** `169.254.169.254` is the metadata
server, and it is *not* reached over the VPC: on Cloud Run it is served by the
sandbox itself, and a VPC egress rule naming `169.254.0.0/16` does not
necessarily stand between the container and it. Do not treat such a rule as
proof of metadata isolation. What actually keeps credentials out of reach of a
page is: the destination policy refusing that address and every private range
before a page is opened and on each subresource; the worker running as
`pwuser`, not root; Chromium's own sandbox being on; and the worker's identity
holding nothing beyond Firestore and one bucket, so a token taken from it could
read no secret and start no job.

**What still needs verifying on a live deployment**, and cannot be settled here:

1. that `--vpc-egress=private-ranges-only` is in fact applied to the job's
   tasks, read back with
   `gcloud run jobs describe shipcheck-worker --region="$REGION"`, and that a
   public page still loads from inside it (the whole point of not using NAT);
2. that a page served from an authorised fixture cannot reach
   `http://169.254.169.254/computeMetadata/v1/` — test it with a fixture page
   that tries, and read the worker's log;
3. that a page cannot reach `10.0.0.0/8` from inside the VPC — same method;
4. that DNS answers from inside the subnet do not resolve internal names, and
   that a public name resolving to a private address is refused by the
   application (it is, in `cloud-orchestration.test.ts`, but the live resolver
   is a different resolver);
5. that a redirect chain from an authorised origin to a private address is
   refused at the redirect, not after it.

Only when 1 to 5 have been done against a real deployment should
`SHIPCHECK_EXTERNAL_EXECUTION_ENABLED` be set to `true`, and that is a decision
to record, not a default to drift into.

Until then the deployment tests only `SHIPCHECK_AUTHORISED_ORIGINS`, which is
enough to verify the whole path end to end against a site you control.

## 11. Verify, in this order

```bash
URL=https://shipcheck-service-$PROJECT_NUMBER.$REGION.run.app
TOKEN=$(gcloud secrets versions access latest --secret=shipcheck-service-token)

# 1. The service is private.
curl -s -o /dev/null -w '%{http_code}\n' "$URL/api/health"                 # 403

# 2. It is wired to the real database and the real bucket. If it answers
#    "memory" for either, the configuration is incomplete and the service
#    refuses to start rather than storing a report in RAM.
curl -s -H "Authorization: Bearer $(gcloud auth print-identity-token)" "$URL/api/health" | jq .
#    expect: service "shipcheck-cloud", runtime "cloud", runs "firestore",
#            evidence "gcs", externalExecution "disabled"

# 3. Reconciliation accepts its own machine and refuses a person (step 9).

# 4. One real run, against an authorised origin, signed in as a person would be.
#    Then watch the execution it dispatched:
gcloud run jobs executions list --job=shipcheck-worker --region="$REGION"
gcloud logging read \
  'resource.type=cloud_run_job AND resource.labels.job_name="shipcheck-worker"' \
  --limit=100 --format='value(textPayload)'
```

What to look for in the worker's log, in order: `run claimed`, Chromium
launching, the engine's own case lines, progress being published, and a clean
exit. Chromium's own sandbox stays enabled in production: a Cloud Run
diagnostic has already shown that `chromiumSandbox: true` launches there, so
there is no reason to weaken it and this runbook recommends no such thing.

Then, in the page: the report, and a second deliberate run of the same plan
producing a new run rather than the first one's report.

## 12. Rollback

```bash
# The service: name the revision you are going back to. "PREVIOUS" is not a
# revision name, and on a service whose traffic is already split it is not
# well defined; read the list and name one.
gcloud run revisions list --service=shipcheck-service --region="$REGION" \
  --format='table(metadata.name, status.conditions[0].status, metadata.creationTimestamp)'
gcloud run services update-traffic shipcheck-service --region="$REGION" \
  --to-revisions="shipcheck-service-00007-abc=100"

# The job: point it back at the previous image. An execution already running
# keeps the image it started with; it is not migrated.
gcloud run jobs update shipcheck-worker --region="$REGION" \
  --image="$REGION-docker.pkg.dev/$PROJECT/shipcheck/worker:<previous revision>"
```

A rollback changes code, not data. Run records, events, idempotency pointers and
objects all survive it, and that is deliberate: a run that was going when the
service changed is picked up by reconciliation and either finishes or is timed
out, and a person's history is unaffected. Rolling back **does not** undo an
index, a TTL policy or an IAM binding, and it should not: those are additive and
the older code tolerates them.

Do not roll back by deleting the service, and do not delete a job while an
execution is running — cancel the execution first:

```bash
gcloud run jobs executions cancel <execution-name> --region="$REGION"
```

## 13. Decommissioning

There is deliberately no copy-and-paste teardown in this runbook. An earlier
draft ended with `gcloud firestore databases delete --database='(default)'` and
`gcloud storage rm -r`, which would destroy the project's only Firestore
database and every object in the bucket — including runs belonging to other
people and anything else in that project that uses the default database. Those
commands have been removed.

If ShipCheck is genuinely to be removed from a project, do it in this order, one
command at a time, reading the output of each:

1. pause the scheduler job (`gcloud scheduler jobs pause shipcheck-reconcile`),
   so nothing restarts while you work;
2. wait for every execution to end, or cancel each one by name;
3. take a copy of anything to be kept — `scripts/firestore-retention.mjs` shows
   what belongs to ShipCheck, and the bucket holds only its own objects;
4. remove the ShipCheck resources themselves: the scheduler job, the Cloud Run
   job, the service, the custom role, the three service accounts;
5. decide separately, and deliberately, what to do about the bucket, the
   database and the images, after confirming that nothing else in the project
   uses them.

## 14. What actually costs money

Rates below are the published `asia-south1` (Cloud Run **Tier 1**) rates. The
one conclusion that matters: **Cloud NAT, not compute, is the bill.** Compute is
free at every volume this product will see for a long while.

- **Cloud Run Jobs** — $0.000018/vCPU-s and $0.000002/GiB-s, billed for the
  whole instance lifetime with a **1-minute minimum**, rounded up to 100 ms. The
  always-free allowance is **240,000 vCPU-s and 450,000 GiB-s per billing
  account per month**. At 2 vCPU / 4 GiB and a generous 5-minute run that is
  **~375 runs a month before a single paisa of compute**. 100 runs/month uses
  about a quarter of the allowance.
- **Cloud Run service** — same instance-based rates, scales to zero,
  `--max-instances=2`. The reconciler's 8,760 wake-ups a month are a rounding
  error inside the same allowance.
- **Artifact Registry** — $0.000136986 per GiB-**hour** (≈$0.10/GiB-month),
  first **0.5 GiB free per billing account**. The real figure for this project
  is **1.34 GiB for both images together**, measured by pushing them to a
  registry and weighing the blob store — not 10 GB. See the note below.
- **Firestore** — $0.09/100k writes, $0.03/100k reads, $0.01/100k deletes,
  ≈$0.15/GiB-month stored. Free **per day**: 50,000 reads, 20,000 writes,
  20,000 deletes, 1 GiB stored — and only for the **default** database, one per
  project. At ~40 writes and ~300 reads a run, 100 runs/month is about 2% of a
  single day's free writes. Effectively free.
- **Cloud Storage** — ≈$0.02/GiB-month Standard, Class A $0.005/1k ops, Class B
  $0.0004/1k ops. **The Always Free 5 GB does *not* apply in asia-south1** — it
  covers only us-west1, us-central1 and us-east1. So storage here is billed from
  the first byte. It is still pennies (a 30-day lifecycle on ~20 MB of evidence
  a run), but it is not zero and an earlier draft of this runbook wrongly said
  it was.
- **Cloud Scheduler** — $0.10 per job per 31 days, **3 free jobs per billing
  account**. This project defines one. Free.
- **Cloud Logging** — $0.50/GiB ingested, first **50 GiB per project per month**
  free. Nothing here approaches it. Note that `CLOUD_LOGGING_ONLY` in
  `cloudbuild.yaml` sends build logs here too, still far inside the allowance.
- **Cloud Build** — 2,500 build-minutes/month free, but **only on
  `e2-standard-2` in the default pool**. See the warning below.
- **Internet egress** — Asia Premium tier: first 1 GiB/month free, then
  $0.12/GiB. A browser *downloads* pages, which is ingress and free; what leaves
  is small.
- **Cloud NAT** — $0.0014/hour per assigned instance, **$0.045 per GiB
  processed**, and **$0.005/hour for each external IP the gateway holds**. That
  last one is ~**$3.65 a month that is charged whether or not a single run ever
  happens**. See §11 and the warning below.
- **Model providers** — only with the person's consent, and only if keys are set.

### Reconciling 5.08 GB images with 1.34 GiB of registry storage

`docker images` reports **5.08 GB** for each image. That is the *uncompressed,
extracted* size on a local disk and it is the wrong basis for a registry bill. A
registry stores **compressed layer blobs, deduplicated by digest**, and the two
images share their base. Measured directly, by pushing both to a registry and
weighing its blob store:

| What | Size |
|------|------|
| `shipcheck/service` alone, compressed | 1,422,031,009 B (1.324 GiB) |
| **both images in one repository** | **1,438,135,644 B (1.339 GiB)** |
| what the worker adds on top of the service | ~16 MiB (19 of its 20 layers are already there) |

The bulky layers are the Playwright base and the browsers (387, 322, 271, 119,
113 MiB). Those do not change between revisions. The application layers are
**2.1 MiB and 15.1 MiB**, so **each extra revision kept costs ~0.03 GiB for both
images**, or ~$0.003/month — unless the lockfile changes, which rebuilds the
~113 MiB dependency layer too. Keeping ten revisions is still under $0.15/month.
The earlier "around 2 GiB together" was a guess; this is a measurement.

### Two cost traps in the current configuration

1. **`cloudbuild.yaml` sets `machineType: E2_HIGHCPU_8`.** The free 2,500
   build-minutes apply only to `e2-standard-2` in the default pool, so that line
   puts every build at **$0.0156/minute from the first minute** — roughly $0.31
   for a 20-minute build, where the default machine would be free. The config's
   own comment already says "the default machine works, a larger one is simply
   faster." It is now a `_MACHINE` substitution that defaults to the free-tier
   machine; pass the fast one deliberately when a build is urgent.

2. **Cloud NAT's external IP is billed around the clock.** With the VPC design
   in §11 as first written, an idle month still costs ~$3.65 (~₹310) for the IP
   alone — about **93% of an idle bill and roughly 70% of a 100-run bill**.
   §11 now explains how to get the same protection without it.

### Monthly totals, asia-south1

5-minute runs, 2 vCPU / 4 GiB, ~20 MB evidence a run, one revision kept.
Converted at an indicative ₹85/USD; Google bills Indian accounts against its own
INR SKU rates and adds **18% GST**, so treat rupees as indicative and the USD
column as the arithmetic.

| Runs/month | With Cloud NAT (§11 as first written) | Without NAT (`private-ranges-only`) |
|-----------:|--------------------------------------:|------------------------------------:|
| 0 (idle)   | $3.73 → ₹317 (₹375 incl GST)          | $0.08 → ₹7 (₹8 incl GST)            |
| 10         | $3.88 → ₹330 (₹389 incl GST)          | — |
| 50         | $4.45 → ₹378 (₹446 incl GST)          | — |
| 100        | $5.29 → ₹449 (₹530 incl GST)          | $0.28 → ₹23 (₹28 incl GST)          |

**Charged even at zero runs**: the Artifact Registry above 0.5 GiB (~₹7/month),
and — only if §11's NAT is provisioned — the NAT external IP (~₹310/month).
Everything else in this product genuinely falls to zero when nobody runs a test.

**Trial credit is not a free tier.** The ~$300 Google Cloud trial credit is a
one-off balance with an expiry; the allowances listed above (Cloud Run's
240k vCPU-s, Firestore's daily quotas, Scheduler's 3 jobs, Logging's 50 GiB,
Artifact Registry's 0.5 GiB) are *permanent* and keep applying after the credit
is gone. Cloud Storage in asia-south1 has **no** permanent free allowance. Plan
on the permanent allowances; treat the credit as a buffer, not as the budget.

A budget alert does not stop spending. The limits that do are
`SHIPCHECK_MAX_ACTIVE_RUNS`, the run deadline, the job's `--task-timeout`,
`--max-retries=0`, the bucket's lifecycle rule, and — the largest single lever —
not provisioning Cloud NAT.

## 15. How the Vercel frontend reaches a private backend

Today the hosted page and the service are the same Cloud Run service: the
service serves the built page, so a browser talks to one origin and there is no
cross-origin problem and no credential anywhere in the browser beyond an
HttpOnly cookie. Keep it that way until there is a reason not to.

When the frontend does move to Vercel, the backend stays private
(`--no-allow-unauthenticated`), and the path is:

- **The browser never holds a Google credential.** Not an ID token, not a
  service-account key, not an API key. Anything in a browser is public, and a
  `VITE_` variable is compiled into the bundle.
- **A Vercel function in front.** The browser calls the Vercel app's own
  `/api/*`; a server-side function mints a Google ID token for the Cloud Run
  service's audience and forwards the request with it. The function also
  forwards the person's own ShipCheck session cookie, so the backend still
  decides whose run is whose — the Google token proves which *machine* may
  knock, the cookie proves which *person* is asking, and the backend needs both.
- **How the function gets its token, without a key.** Vercel's OIDC token for
  the deployment is exchanged, through Workload Identity Federation, for a
  short-lived Google credential. Create a workload identity pool and provider
  for Vercel's issuer, allow only this project's deployments, and let that
  identity impersonate a *fourth*, read-nothing service account whose only
  access is `roles/run.invoker` on the service. No key file is created and
  nothing long-lived is stored in Vercel.
- **The fallback, if federation is not set up**, is a service-account key in a
  Vercel environment variable. It is a long-lived credential in a third party's
  store; if it is used it must be scoped to invoker-only, rotated, and recorded
  as a known weakness. Prefer federation.
- **Cookies across two origins.** The session cookie must be issued for a domain
  that covers both, or the backend must be reached through a path on the Vercel
  domain (a rewrite), which is simpler and keeps the cookie first-party. With a
  rewrite, keep `SameSite=Lax`; with two real origins, `SameSite=None; Secure`
  is required, and the CSRF double-submit check matters more, not less.
- **Nothing about this changes the execution gate.** A Vercel frontend does not
  make `SHIPCHECK_EXTERNAL_EXECUTION_ENABLED=true` any safer.

The full dashboard this frontend will carry is Task 6's work and is deliberately
not implemented here.

### 15.1 The gateway, as implemented

The gateway described above is now in the repository, under `api/`, ready for
the day the frontend moves to Vercel in front of a private backend. It is off
until its environment variables are set, so it changes nothing about today's
single-service deployment.

- **Routes.** `api/cloud/[...path].ts` forwards `/api/cloud/*` and
  `api/auth/[...path].ts` forwards `/api/auth/*` to the backend. The assistant
  and intent routes keep their own Vercel functions (`api/assistant.ts`,
  `api/intent.ts`) and are not forwarded. `/api/internal/*` is never forwarded
  and the gateway refuses it outright, so the scheduler and admin routes stay
  private.
- **What travels.** The person's Cookie and `x-shipcheck-csrf` header pass
  through unchanged; the gateway adds `Authorization: Bearer <id-token>` for
  the backend's audience. The backend's status, content type,
  content-disposition, body bytes (a report PDF included) and every Set-Cookie
  are relayed back untouched. Hop-by-hop headers are dropped. The minted token
  is never echoed to the browser.
- **Minting the token.** `tokenMinterFromEnv` prefers Workload Identity
  Federation: Vercel's OIDC token (`x-vercel-oidc-token`) is exchanged at
  Google STS and a read-nothing invoker service account mints the ID token. The
  fallback is a service-account key in `SHIPCHECK_INVOKER_KEY`, recorded as a
  known weakness. With neither configured the gateway answers 503 rather than
  pretend.
- **Limits.** A request body over 4.5 MB is refused (the backend enforces its
  own 400 KB inline-plan limit below that); the backend call times out at 30 s,
  answering 504.
- **Environment (set on Vercel, never in the browser bundle, never `VITE_`):**
  `SHIPCHECK_BACKEND_URL` (the private Cloud Run service URL, also the token
  audience), and either `SHIPCHECK_WIF_AUDIENCE` + `SHIPCHECK_INVOKER_SA` for
  federation, or `SHIPCHECK_INVOKER_KEY` for the key fallback. Staging and
  production each carry their own values, so a staging frontend reaches only the
  staging backend. `apps/web/.env.gateway.example` lists them.
- **Cookies.** With the frontend and the gateway on one Vercel origin the
  cookie stays first-party and `SameSite=Lax` is kept. Two real origins would
  need `SameSite=None; Secure` and make the CSRF check matter more, not less.
- **Proof.** `tests/gateway.test.ts` drives the gateway against a controlled
  local backend with a stub minter: route allowlist, token added, cookie and
  CSRF forwarded, status and body and both cookies relayed, a PDF passed through
  as bytes, the query string carried, oversize refused, and an unreachable
  backend or a failed mint turned into a clean 5xx that leaks no detail. The
  live federation path is exercised only where Google is actually configured.
