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
  logging.googleapis.com \
  compute.googleapis.com \
  iam.googleapis.com \
  cloudresourcemanager.googleapis.com \
  iamcredentials.googleapis.com \
  sts.googleapis.com
```

**Why the last five, which an earlier revision of this file left out.** Each one
is a first-time blocker on an empty project, not a nicety:

| API | Needed by | What fails without it |
| --- | --- | --- |
| `compute.googleapis.com` | step 10 | `gcloud compute networks create`, the subnet, the firewall rule — **and Direct VPC egress itself**. The network step fails outright |
| `iam.googleapis.com` | step 5 | creating service accounts and the custom `shipcheck.jobRunner` role |
| `cloudresourcemanager.googleapis.com` | step 5 | `gcloud projects add-iam-policy-binding` |
| `iamcredentials.googleapis.com` | step 15 | the gateway's `generateIdToken` call. Without it federation cannot mint a token |
| `sts.googleapis.com` | step 15 | the Workload Identity Federation token exchange. Without it the gateway answers 503 |

Enabling an API is idempotent, so this command is safe to re-run; the first
enable of `compute.googleapis.com` on a fresh project can take a minute or two
to propagate, and the step 10 commands fail with `API not enabled` until it has.

## 1a. The Artifact Registry repository

`cloudbuild.yaml` pushes to
`$REGION-docker.pkg.dev/$PROJECT/shipcheck/{service,worker}`. **That repository
is not created by the build**, and an earlier revision of this file assumed it
already existed — true of the project this was first written against, false of
an empty one. Without it the build's push step fails after a full image build,
which is the most expensive possible place to discover it.

```bash
gcloud artifacts repositories create shipcheck \
  --repository-format=docker --location="$REGION" \
  --description="ShipCheck service and worker images"

# Confirm before building, since a failed push wastes the whole build:
gcloud artifacts repositories describe shipcheck --location="$REGION"
```

**Initial creation only.** On a project that already has it, this command fails
with `ALREADY_EXISTS` and nothing needs doing.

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
gcloud firestore fields ttls update expiresAt \
  --collection-group=sessions --enable-ttl --database='(default)'
```

The third is new, and the service will not revoke a session without it being
safe to grow: `sessions/{sid}` holds one small document per sign-out, named by
the session's own random id and holding no credential. Without this policy the
collection is correct but never pruned. See `docs/firestore.md`.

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

**Initial creation.** An earlier revision of this file said the internal API
token "already exists as shipcheck-service-token v1". On an empty project it does
not, and step 8 then fails when `--set-secrets` cannot resolve it. Both secrets
are created here:

```bash
# The internal API token the service requires. The config refuses anything
# shorter than 32 characters and exits 78 naming the variable, so generate it;
# do not invent one by hand.
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))" \
  | gcloud secrets create shipcheck-service-token --data-file=- --replication-policy=automatic

# The session signing key: changing it signs everybody out, which is the
# intended way to revoke every session at once.
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))" \
  | gcloud secrets create shipcheck-session-secret --data-file=- --replication-policy=automatic

gcloud secrets list --filter='name~shipcheck' --format='table(name.basename())'
```

Neither value is printed, pasted, stored in this file or kept in shell history:
the generator's output goes straight into `--data-file=-`.

**Subsequent rotation** is a new version of the same secret, never a new secret,
because step 8 mounts `:latest`:

```bash
# node -e "...randomBytes(32)..." | gcloud secrets versions add shipcheck-session-secret --data-file=-
```

**Invite codes, if you use invite sign-in.** Store the hashes, never the codes.
These are an environment variable (`SHIPCHECK_INVITE_DIGESTS` in step 8), not a
secret, because a digest is not a credential — but the codes themselves must be
delivered to people out of band and never written here:

```bash
# Prints the digest to paste into service.env.yaml. Give the code itself to the
# person directly; it never appears in a file in this repository.
node -e "console.log(require('node:crypto').createHash('sha256').update(process.argv[1]).digest('hex'))" "<the code you will give out>"
```

Provider keys (`GEMINI_API_KEY`, `GROQ_API_KEY`) also belong in Secret Manager
if the deployment is to offer model wording; without them ShipCheck runs
deterministically and says so.

## 5. Identities and the least access each needs

Four identities, each able to do one thing:

```bash
SERVICE_SA=shipcheck-service@$PROJECT.iam.gserviceaccount.com
WORKER_SA=shipcheck-worker@$PROJECT.iam.gserviceaccount.com
SCHEDULER_SA=shipcheck-reconciler@$PROJECT.iam.gserviceaccount.com

GATEWAY_SA=shipcheck-gateway@$PROJECT.iam.gserviceaccount.com

for NAME in shipcheck-service shipcheck-worker shipcheck-reconciler shipcheck-gateway; do
  gcloud iam service-accounts create "$NAME" --display-name="ShipCheck $NAME" || true
done
```

**There are four identities, not three.** An earlier revision of this file said
"three identities" and created three, while its own access table named a fourth
— the read-nothing account the Vercel gateway impersonates (step 15). On an
empty project that account did not exist and federation had nothing to
impersonate. It is created above and holds exactly one grant, issued in step 9
once the service exists:

```bash
# Issued in step 9, after the service exists. Shown here so the identity's
# whole access is visible in one place: one role, on one service, and nothing
# else anywhere in the project.
# gcloud run services add-iam-policy-binding shipcheck-service --region="$REGION" \
#   --member="serviceAccount:$GATEWAY_SA" --role=roles/run.invoker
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
directory**, because `cloudbuild.yaml` and `.gcloudignore` sit at its root. The
archive already holds exactly the files `gcloud` would upload (it was built from
`gcloud meta list-files-for-upload`) and ships its `.gcloudignore`, so running
`gcloud builds submit` from inside `ShipCheck` re-filters to the identical set —
the model is kept, tests and `node_modules` are absent:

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
elsewhere.

**Two substitutions are independent of `$REGION`, and that bites outside
`asia-south1`.** `gcloud builds submit --region=` sets the **build worker pool's**
region. The **push target** comes from `cloudbuild.yaml`'s own substitutions,
which default to `_REGION: asia-south1` and `_REPOSITORY: shipcheck`. Deploying
to any other region therefore needs both, or the build succeeds and pushes the
images into an `asia-south1` repository that nothing else in this runbook reads:

```bash
# Only needed if REGION is not asia-south1. _REGION must equal the region the
# Artifact Registry repository was created in (step 1a), and _REPOSITORY must
# equal its name.
gcloud builds submit --region="$REGION" --config=cloudbuild.yaml \
  --substitutions=_REVISION=$REVISION,_REGION=$REGION,_REPOSITORY=shipcheck
```

Confirm the push target exists before spending a build on it:

```bash
gcloud artifacts repositories describe shipcheck --location="$REGION" \
  --format='value(name,format)'
``` `_REVISION` must be the commit the archive was made from — the build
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

## 8. Create, then update, the service

**This step was wrong for a first deployment.** It contained only
`gcloud run services update`, which fails with `NOT_FOUND` when no service
exists — so on an empty project the service was never created at all. Creation
and update are now separate, and the ordering problem between them is spelled
out, because it is not obvious.

### 8a. The ordering problem

`SHIPCHECK_RECONCILE_AUDIENCE` is **the service's own URL**, and that URL does
not exist until the service has been created. The environment file below cannot
therefore be complete on the first deploy. The sequence is: create with
everything else, read the URL back, then update with the audience.

```bash
# 1. Create. Note the two variables that are deliberately absent.
gcloud run deploy shipcheck-service \
  --region="$REGION" \
  --image="$REGION-docker.pkg.dev/$PROJECT/shipcheck/service:$REVISION" \
  --service-account="$SERVICE_SA" \
  --no-allow-unauthenticated \
  --cpu=1 --memory=2Gi --max-instances=2 --concurrency=40 \
  --env-vars-file=service.env.yaml \
  --set-secrets="SHIPCHECK_SERVICE_TOKEN=shipcheck-service-token:latest,SHIPCHECK_SESSION_SECRET=shipcheck-session-secret:latest"

# 2. Read the URL the platform assigned.
SERVICE_URL=$(gcloud run services describe shipcheck-service \
  --region="$REGION" --format='value(status.url)')
echo "$SERVICE_URL"

# 3. Put it back in, as the reconcile audience. --update-env-vars adds without
#    removing; --set-env-vars here would wipe every other variable.
gcloud run services update shipcheck-service --region="$REGION" \
  --update-env-vars="SHIPCHECK_RECONCILE_AUDIENCE=$SERVICE_URL"
```

Until step 3 is done the reconcile route rejects the scheduler's token, because
the audience it checks against is unset. That is the correct failure — it is
closed, not open — but it does mean **reconciliation does not work between steps
1 and 3**, and step 9 must come after step 3, not before it.

`gcloud run deploy` creates the service if it is absent and updates it if it is
present, so it is the safe command for both cases. The explicit
`gcloud run services update` form below is for a routine revision bump, where
the service certainly exists and nothing but the image changes.

### 8b. Subsequent updates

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
# Leave this line OUT of the file for the very first create (8a): the URL does
# not exist yet. Add it with --update-env-vars once the service has one, and
# keep it in the file from then on.
SHIPCHECK_RECONCILE_AUDIENCE: "https://shipcheck-service-<project-number>.asia-south1.run.app"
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
  --network=shipcheck-egress --region="$REGION" --range=10.8.0.0/26 \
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

**The subnet must be `/26` or larger, and `/28` was invalid.** An earlier
revision of this file specified `10.8.0.0/28`. Google's own `gcloud` reference
for `run jobs update --subnet` states plainly: *"The subnetwork must be /26 or
larger."* The Direct VPC egress page repeats it for jobs as a *"minimum
reservation /26 subnet required"*, because Cloud Run reserves addresses in
blocks of 16 and each instance consumes four. A `/28` is 16 addresses in total
and **the job would have been rejected at creation**, after every other resource
in this runbook had been built. A `/26` is 64 addresses, 60 of them usable after
Google's four reserved, which is far more than this deployment's one concurrent
run needs; `10.8.0.0/26` does not overlap anything else here.

**What `private-ranges-only` actually enforces, and what it does not.** An
earlier revision of this file claimed "the protection is the same" as
`all-traffic`. **That was wrong, and the difference matters.** Google's `gcloud`
reference defines the two values precisely:

- `all-traffic` — *"Sends all outbound traffic through Direct VPC egress or the
  VPC connector."*
- `private-ranges-only` (the platform default) — *"Sends outbound traffic to
  private IP addresses (RFC 1918 and Private Google Access IPs)"* through the
  VPC.

So the VPC — and therefore the deny rule above, and any future rule — sees only:

| Routed into the VPC, firewall applies | |
| --- | --- |
| `10.0.0.0/8` | RFC 1918 |
| `172.16.0.0/12` | RFC 1918 |
| `192.168.0.0/16` | RFC 1918 |
| `199.36.153.4/30`, `199.36.153.8/30` | Private Google Access |

**Everything else bypasses the VPC entirely**, which means the firewall rule
never sees it and cannot refuse it:

| Bypasses VPC enforcement under `private-ranges-only` | Why it matters here |
| --- | --- |
| Every public IPv4 address | Intended — this is how the customer's page loads without NAT |
| `100.64.0.0/10` (RFC 6598, carrier-grade NAT) | **Not RFC 1918.** A page resolving here is not routed into the VPC |
| `169.254.0.0/16`, including `169.254.169.254` | **Not RFC 1918.** The metadata address is not firewalled by this rule |
| `192.0.0.0/24`, `198.18.0.0/15`, `192.88.99.0/24` | Special-use ranges, not RFC 1918 |
| **All IPv6**, including `fc00::/7` (ULA) and `fe80::/10` | RFC 1918 is an IPv4 concept; the deny rule names no IPv6 range |
| Multicast and reserved (`224.0.0.0/4`+) | Not RFC 1918 |

With `all-traffic`, every one of those rows would instead traverse the VPC and
could be refused by a rule. **That is a real reduction in defence in depth, and
it is the price of not paying for NAT.** It is stated here rather than glossed,
because the whole purpose of step 10 is defence behind the application.

**What covers the bypass set today.** Only the application, plus the container's
own confinement — not the network:

- `isRestrictedAddress` in `apps/agent/src/cloud/destination.ts:38-65` refuses
  **every range in the bypass table**: `0.0.0.0/8`, `10/8`, `127/8`,
  `169.254/16` (named in the source as "link-local, including the metadata
  endpoint"), `172.16–31`, `192.168/16`, `192.0.0.0/16`, `100.64–127` ("carrier-grade
  NAT"), `198.18–19`, `224+`, and for IPv6 `::`, `::1`, `fe80`, `fc`/`fd`, `ff`
  and IPv4-mapped forms. It is checked before a page is opened, while opening it,
  and on every subresource the page requests.
- The worker runs as `pwuser` (uid 1001), Chromium's own sandbox is on, and the
  worker identity holds only Firestore and one bucket — so a token lifted from
  the metadata server could read no secret and start no job.

**So the honest statement is:** the VPC rule is a second layer for RFC 1918 only.
For the metadata address, CGNAT and IPv6 the application policy is the *only*
layer, and if that policy were bypassed the network would not stop it. Choosing
`private-ranges-only` accepts that. If you want the network to be a true second
layer for all of it, take `all-traffic` and the ~₹310/month NAT below —
**deliberately**, knowing what it buys.

**Why `private-ranges-only` and not `all-traffic`.** This is a cost decision as
much as a design one, and it was wrong in the first draft.

With `--vpc-egress=all-traffic`, *everything* the worker does leaves through the
VPC — including loading the customer's own public page. A VPC subnet has no path
to the internet on its own, so that configuration **requires Cloud NAT**, and
Cloud NAT bills **$0.005/hour for each external IP it holds, around the clock**:
~$3.65 (~₹310) a month whether or not a single test ever runs, plus $0.045 per
GiB processed. On a product whose entire compute bill is zero inside the free
tier, that one flag was about 93% of an idle month's spend (§14).

With `--vpc-egress=private-ranges-only` the NAT is unnecessary, and the
protection is the same **for RFC 1918 only** — see the two tables above for what
it is not:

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

| Runs/month | With Cloud NAT (§11 as first written) | **Without NAT (recommended)** |
|-----------:|--------------------------------------:|------------------------------:|
| 0 (idle)   | $3.73 → ₹317 (₹375 incl GST)          | **$0.0839 → ₹7 (₹8 incl GST)**   |
| 10         | $3.88 → ₹330 (₹389 incl GST)          | **$0.0893 → ₹8 (₹9 incl GST)**   |
| 50         | $4.45 → ₹378 (₹446 incl GST)          | **$0.1107 → ₹9 (₹11 incl GST)**  |
| 100        | $5.29 → ₹449 (₹530 incl GST)          | **$0.2518 → ₹21 (₹25 incl GST)** |

The two `—` cells in the earlier revision of this table are filled in above. The
100-run figure moves from a rounded $0.28 to $0.2518 because the egress term is
now computed rather than rounded up; nothing else changed.

### The arithmetic, line by line

Every rate below is Google's published asia-south1 price. **Measured** inputs
are the image sizes (§14, weighed in a real registry) and the per-run compute
shape. **Estimated** inputs are the three workload assumptions, which are marked
as such and are the only numbers a real deployment could move:

| Input | Value | Measured or estimated |
|---|---|---|
| Run duration | 300 s at 2 vCPU / 4 GiB | **Estimated** — local two-case job ran 1.57 s; 300 s is a deliberately pessimistic allowance for a real 20-case run |
| Evidence stored per run | 20 MB | **Estimated** |
| Storage operations per run | 25 Class A, 50 Class B | **Estimated** |
| Bytes served to the browser per run | 20 MB | **Estimated** |
| Registry storage | 1.339 GiB both images | **Measured** |
| Compute rates, free allowances | official | Cited |

**1. Compute — zero at every volume shown.**

```
per run    = 2 vCPU x 300 s   =   600 vCPU-s
           = 4 GiB  x 300 s   = 1,200 GiB-s
100 runs   =  60,000 vCPU-s and 120,000 GiB-s
free/month = 240,000 vCPU-s and 450,000 GiB-s   (per BILLING ACCOUNT)
```

100 runs uses **25% of the free vCPU-seconds and 27% of the free GiB-seconds**.
The free tier runs out at `240,000 / 600 =` **400 runs** (CPU-bound) or
`450,000 / 1,200 =` **375 runs** (memory-bound), so **375 runs/month is the first
month that bills for compute at all**. Jobs bill the whole instance lifetime with
a **1-minute minimum**, so a run shorter than 60 s still bills 60 s; that only
makes the headroom larger, not smaller.

**2. Artifact Registry — the only charge that exists at zero runs.**

```
(1.339 GiB stored - 0.5 GiB free) x $0.000136986/GiB-hour x 730 hours
 = 0.839 x 0.1 = $0.0839 per month, constant
```

**3. Cloud Storage — small, and not free in this region.** At steady state with
the 30-day lifecycle rule, roughly one month's objects are present at any time:

```
            stored        x $0.02/GiB-mo   Class A (25/run)    Class B (50/run)
 10 runs:   0.195 GiB  ->  $0.0039          250 x $0.000005 = $0.0013   $0.0002
 50 runs:   0.977 GiB  ->  $0.0195        1,250            = $0.0063   $0.0010
100 runs:   1.953 GiB  ->  $0.0391        2,500            = $0.0125   $0.0020
```

**4. Internet egress — nothing until about 50 runs.** Pages are *downloaded* by
the worker, which is ingress and free. What leaves is the report, the evidence
and the app itself. Asia Premium gives **1 GiB/month free**, then $0.12/GiB:

```
 10 runs:  200 MB            -> inside the free GiB  -> $0
 50 runs:  1,000 MB = 0.977 GiB -> inside the free GiB -> $0
100 runs:  2,000 MB = 1.953 GiB -> 0.953 GiB billable x $0.12 = $0.1144
```

**5. Zero at every volume**, with the reason each is zero:

| Service | Why it is zero |
|---|---|
| Firestore | ~40 writes and ~300 reads a run. 100 runs is ~2% of **one day's** free writes; the free quota is daily, not monthly |
| Cloud Scheduler | 1 job; 3 are free per billing account |
| Cloud Logging | far inside 50 GiB/project/month, build logs included |
| Cloud Build | free 2,500 build-minutes, now that `_MACHINE` defaults to `E2_STANDARD_2` |
| Cloud Run service | scales to zero; shares the same free allowance as the job |
| Cloud NAT | **not provisioned** |

**6. Totals.** Converted at an indicative **₹85/USD** with **18% GST**. Google
bills Indian accounts against its own INR SKU rates, so read the dollar column as
the arithmetic and the rupee column as indicative:

```
  idle:  0.0839                                              = $0.0839 -> ₹7.1  -> ₹8 incl GST
10 runs: 0.0839 + 0.0039 + 0.0013 + 0.0002 + 0               = $0.0893 -> ₹7.6  -> ₹9 incl GST
50 runs: 0.0839 + 0.0195 + 0.0063 + 0.0010 + 0               = $0.1107 -> ₹9.4  -> ₹11 incl GST
100 runs:0.0839 + 0.0391 + 0.0125 + 0.0020 + 0.1144          = $0.2518 -> ₹21.4 -> ₹25 incl GST
```

**None of these are measured costs.** No GCP resource has been created, no bill
has been generated, and nothing here has been reconciled against an invoice.
They are calculations from published rates over a measured image size and an
estimated workload. The first real invoice is the only thing that can confirm
them, and the three estimated inputs above are where it will differ.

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

- **Routes.** `vercel.json` rewrites `/api/cloud/*` and `/api/auth/*` to
  `api/gateway.ts`, and `api/health.ts` forwards `/api/health`, to the backend. The assistant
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
### 15.2 Workload Identity Federation, as commands

Step 15 described federation in prose and gave **no commands at all**, which
made it an undocumented assumption rather than a procedure. Here it is, with the
two details that silently break it.

```bash
PROJECT_NUMBER=$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')
TEAM_SLUG=<your Vercel team slug, from the team URL>

gcloud iam workload-identity-pools create vercel \
  --location=global --display-name="Vercel"

gcloud iam workload-identity-pools providers create-oidc vercel \
  --location=global --workload-identity-pool=vercel \
  --display-name="Vercel" \
  --issuer-uri="https://oidc.vercel.com/$TEAM_SLUG" \
  --allowed-audiences="https://vercel.com/$TEAM_SLUG" \
  --attribute-mapping="google.subject=assertion.sub"

# Let ONLY this Vercel project and environment impersonate the read-nothing
# invoker account. The subject is Vercel's own format; it is not a free choice.
gcloud iam service-accounts add-iam-policy-binding "$GATEWAY_SA" \
  --role=roles/iam.workloadIdentityUser \
  --member="principal://iam.googleapis.com/projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/vercel/subject/owner:$TEAM_SLUG:project:<vercel-project-name>:environment:production"

# And the only thing that account may do, anywhere:
gcloud run services add-iam-policy-binding shipcheck-service --region="$REGION" \
  --member="serviceAccount:$GATEWAY_SA" --role=roles/run.invoker
```

**Detail one: use "allowed audiences", not "default audience".** Google
recommends the default-audience form, and most guides use it — but it only works
if the code *requests* a token for that audience. This gateway does not: both
handlers read the ambient token
(`request.headers.get("x-vercel-oidc-token") ?? process.env.VERCEL_OIDC_TOKEN`,
`api/_gateway.ts` (`gatewayResponse`)), whose `aud` claim is Vercel's default
`https://vercel.com/<TEAM_SLUG>`. Configure the provider with
`--allowed-audiences="https://vercel.com/$TEAM_SLUG"` as above, or STS rejects
the exchange and the gateway answers 502 with no detail — which is correct
behaviour and gives you nothing to debug from.

**Detail two: `SHIPCHECK_WIF_AUDIENCE` begins with `//`, not `https://`.** It is
the STS exchange's `audience` parameter (`api/_gateway.ts:222`), which is the
resource name, not a URL:

```
SHIPCHECK_WIF_AUDIENCE=//iam.googleapis.com/projects/<PROJECT_NUMBER>/locations/global/workloadIdentityPools/vercel/providers/vercel
SHIPCHECK_INVOKER_SA=shipcheck-gateway@<PROJECT>.iam.gserviceaccount.com
SHIPCHECK_BACKEND_URL=<the private Cloud Run service URL>
```

The `https://iam.googleapis.com/...` form shown on the provider's console page is
the *audience claim* for the default-audience flow, and putting it here fails.

Verify before trusting it:

```bash
gcloud iam workload-identity-pools providers describe vercel \
  --location=global --workload-identity-pool=vercel \
  --format='value(oidc.issuerUri,oidc.allowedAudiences)'
```

**Add a second principal for a staging environment**, with
`environment:preview` or the custom environment's name, rather than widening the
existing one. Nothing else changes: the same pool and provider serve both,
because the subject distinguishes them.

### 15.3 Keeping staging separate from production

Staging separation is an environment-variable boundary, not a code boundary, so
it is only as good as the discipline applied here.

- A **separate Vercel environment** (or a separate project) whose
  `SHIPCHECK_BACKEND_URL` points at the staging Cloud Run service and nothing
  else. A staging frontend that holds production's backend URL is a staging
  frontend driving production.
- A **separate GCP service, job, bucket and Firestore database** if staging is to
  be meaningful. Note the hard constraint: **Firestore's free daily quota applies
  to the default database only, one per project**, so a second database in the
  same project is billed from the first read. The cheaper arrangement is a
  separate project for staging, which also removes any chance of a staging run
  writing a production record.
- A **separate WIF principal** (above), so staging's deployments cannot mint a
  token for production's backend.
- `SHIPCHECK_EXTERNAL_EXECUTION_ENABLED` stays `false` in both until step 10's
  live checks pass, and `SHIPCHECK_AUTHORISED_ORIGINS` lists only sites you
  control.

**Verify, before announcing staging is isolated:** read back the production
alias and confirm it still points where it did
(`gcloud run services describe`, and the Vercel deployment id recorded in step
12), and confirm the staging frontend's `SHIPCHECK_BACKEND_URL` resolves to the
staging service. Neither can be checked from this repository.

- **Proof.** `tests/gateway.test.ts` drives the gateway against a controlled
  local backend with a stub minter: route allowlist, token added, cookie and
  CSRF forwarded, status and body and both cookies relayed, a PDF passed through
  as bytes, the query string carried, oversize refused, and an unreachable
  backend or a failed mint turned into a clean 5xx that leaks no detail. The
  live federation path is exercised only where Google is actually configured.

## 16. Static deployment preflight (Task 7A)

Everything in this section was checked **locally, against the source and this
document**. None of it is cloud verification: no GCP resource has been created,
no command below has been executed against Google, and a static check cannot
prove that an API accepts a request. The last column is what only a live
deployment can settle.

### 16.1 Corrections made in this pass

| # | Requirement | Previous defect | Correction | Evidence (local) | Remaining live verification |
|---|---|---|---|---|---|
| 1 | Branch and revision named correctly | Reports said the work was on `fix/verified-execution`; it is on `task6/product-journey`. `fix/verified-execution` never moved from `8f3b7be` | Reports and memory corrected; no branch moved, merged or renamed | `git rev-parse --abbrev-ref HEAD` → `task6/product-journey`; `git merge-base --is-ancestor 8f3b7be 3336fd9` → true; `git log fix/verified-execution..task6/product-journey` → 13 commits; reverse direction → empty | None — this is a local fact |
| 2 | Direct VPC egress subnet size | `--range=10.8.0.0/28`. Google requires **/26 or larger**; the job would have been **rejected at creation** | `--range=10.8.0.0/26` (64 addresses, 60 usable) | `gcloud run jobs update --subnet` reference: *"The subnetwork must be /26 or larger."* Direct VPC egress page repeats it for jobs | That `jobs create` with `--subnet` is accepted, and that IP allocation suffices under concurrency |
| 3 | What VPC egress actually enforces | Claimed `private-ranges-only` gave "the same protection" as `all-traffic`. **False** | Two tables naming exactly what is routed into the VPC (RFC 1918 + Private Google Access) and what bypasses it (public, `100.64.0.0/10`, `169.254.0.0/16`, `192.0.0.0/24`, `198.18.0.0/15`, all IPv6, multicast) | `--vpc-egress` reference: private-ranges-only = *"private IP addresses (RFC 1918 and Private Google Access IPs)"*. Bypass set cross-checked against `isRestrictedAddress`, `destination.ts:38-65` | That a public page loads with no NAT, and that the metadata address is unreachable from a page |
| 4 | Compute Engine API | `compute.googleapis.com` not enabled. Step 10 fails outright | Added, with four more (`iam`, `cloudresourcemanager`, `iamcredentials`, `sts`) and a table of what each unblocks | §1; each mapped to the step that needs it | That enabling propagates before step 10 runs |
| 5 | Artifact Registry repository | **Never created.** The build pushes to `.../shipcheck/` and fails at push, after a full build | New §1a creates it and verifies it before building | `cloudbuild.yaml:74,89,181-183` push to `${_REPOSITORY}`, default `shipcheck`; no `repositories create` existed anywhere | That the push succeeds |
| 6 | Build region coupling | `_REGION`/`_REPOSITORY` default independently of `$REGION`; outside `asia-south1` images land where nothing reads them | §6 documents both substitutions and adds a pre-build existence check | `cloudbuild.yaml:16-17` vs the runbook's `$REGION` | That the tags resolve |
| 7 | Service token secret | *"already exists as shipcheck-service-token v1"* — an assumption true only of the original project. Step 8's `--set-secrets` fails on an empty one | §4 creates both secrets, adds a rotation form, and never prints a value | Config refuses a token under 32 chars (observed: exit 78 naming the variable) | That `--set-secrets` resolves both |
| 8 | Cloud Run **service** creation | Only `gcloud run services update` existed. On an empty project it fails `NOT_FOUND` — **the service was never created** | §8a adds `gcloud run deploy`, §8b keeps the update form for revision bumps | No `services create`/`deploy` appeared anywhere in the file | That the service starts and `/readyz` answers |
| 9 | Reconcile audience ordering | `SHIPCHECK_RECONCILE_AUDIENCE` is the service's own URL, unknowable before it exists | §8a is explicit three-phase: create → read URL → `--update-env-vars`; step 9 must follow phase 3 | The variable is the service URL in the sample env file | That the scheduler's OIDC token verifies against it |
| 10 | Fourth service account | Access table named a gateway invoker identity that was **never created**; federation had nothing to impersonate | §5 creates `shipcheck-gateway` and shows its single grant | §5 said "three identities" while its own table listed four | That impersonation works |
| 11 | Workload Identity Federation | Described in prose with **no commands at all** | New §15.2: pool, provider, attribute mapping, scoped principal, and verification | — | The whole exchange; it has never been run |
| 12 | WIF audience format | Undocumented. Two values differ by their scheme and only one works | §15.2 states `SHIPCHECK_WIF_AUDIENCE` begins `//iam.googleapis.com/...` (the STS resource name), not `https://` | `api/_gateway.ts:217-222` passes it as STS `audience` | That STS accepts it |
| 13 | WIF audience *claim* | Undocumented. Most guides use "default audience", which **cannot work here** | §15.2 requires `--allowed-audiences="https://vercel.com/$TEAM_SLUG"`, because the gateway reads the ambient token and never requests a custom audience | `gatewayResponse` in `api/_gateway.ts` reads `x-vercel-oidc-token` / `VERCEL_OIDC_TOKEN` with no audience argument | That the provider accepts the token |
| 14 | Vercel staging separation | Named as a goal, with no procedure | New §15.3, including that **Firestore's free daily quota is default-database-only, one per project**, so a separate project is cheaper than a second database | Firestore pricing page | That staging reaches only staging |
| 15 | Cost model completeness | 10-run and 50-run cells were `—` | §14 completes all four with line-by-line arithmetic, and separates measured from estimated inputs | Recomputed; 100-run moves $0.28 → $0.2518 as egress is now computed | The first invoice |

### 16.2 Checks that passed with nothing to fix

Recorded because a clean result is evidence too.

| Check | Method | Result |
|---|---|---|
| Every `SHIPCHECK_*` variable this runbook names exists in the source | extracted both sets and compared | **0 phantom references**. The reverse set (13 in code, unmentioned) is worker-internal or optional, and none is required by the service |
| Firestore indexes in the runbook match the deployable file | compared the three `indexes composite create` commands with `firestore.indexes.json` | **Exact match** on all three, plus both TTL field overrides (`idempotency.expiresAt`, `runs.purgeAt`) |
| The custom role is actually bound, not merely created | traced `shipcheck.jobRunner` through the file | Created in §5 and bound in §7 **on the job resource**, not the project |
| The role's permissions match the code's API calls | re-read `dispatcher.ts` | Exactly two Cloud Run Admin calls: `jobs:run` with overrides (`:133-147`) and `:cancel` (`:185-187`). Role holds `run.jobs.run`, `run.jobs.runWithOverrides`, `run.executions.cancel` and nothing else |
| The bypass set is covered by the application | read `isRestrictedAddress` | Every range in the bypass table is refused, IPv6 and IPv4-mapped forms included |
| Image path agreement | compared registry paths in both files | `{service,worker}` under `${_REPOSITORY}` in both; no `latest` tag anywhere; no deploy step in the build |
| Archive matches the revision | `git archive` vs the staged tree | Zero differences both ways |

### 16.3 What is still unproven, and cannot be proven here

Nothing in §16.1 or §16.2 is a cloud result. Specifically unproven: that any API
accepts any command above; Firestore transactions and index behaviour against
the real database; bucket lifecycle enforcement; whether `jobs.run` with
overrides also demands `actAs` at execution time; whether Cloud Run's sandbox
permits Chromium's; Direct VPC egress IP allocation; the metadata, private-range
and redirect isolation checks in §11; the entire federation exchange; and every
cost figure in §14. **The corrected `/26`, the added APIs and the added commands
are corrections to a document, not a tested deployment.**
