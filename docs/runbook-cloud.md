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
export REVISION=9719974            # the commit the images are built from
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

The code uses collections `runs`, `runs/{runId}/events` and `idempotency`. No
index needs creating by hand: the queries are by `ownerId` with `createdAt`
descending and by `state`, and Firestore will print a ready-made index command
the first time one is missing. Create it when it does, then re-run.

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

```bash
SERVICE_SA=shipcheck-service@$PROJECT.iam.gserviceaccount.com
WORKER_SA=shipcheck-worker@$PROJECT.iam.gserviceaccount.com
```

**Service account `shipcheck-service`** — orchestrates, never executes:

| Access | On | Why |
| --- | --- | --- |
| `roles/datastore.user` | project | read and write run records |
| `roles/storage.objectAdmin` | `gs://$BUCKET` only | write requests, read reports and evidence |
| `roles/run.developer` on the job | job `shipcheck-worker` | start one execution per run |
| `roles/iam.serviceAccountUser` | `$WORKER_SA` | run the job as the worker identity |
| `roles/secretmanager.secretAccessor` | the two secrets | read the token and session key |

**Service account `shipcheck-worker`** — executes, never serves:

| Access | On | Why |
| --- | --- | --- |
| `roles/datastore.user` | project | claim a run, publish progress and the result |
| `roles/storage.objectAdmin` | `gs://$BUCKET` only | read its request, write snapshot and evidence |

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

Grant the job binding after the job exists (step 7).

## 6. Build the images

```bash
gcloud builds submit --config cloudbuild.yaml --substitutions=_REVISION=$REVISION
```

The build needs `roles/cloudbuild.builds.editor` and
`roles/iam.serviceAccountUser` for the person submitting, and
`roles/artifactregistry.writer` plus `roles/logging.logWriter` for the build
service account, because the config logs to Cloud Logging only. It builds both
targets, verifies each image from inside, and publishes
`service:$REVISION` and `worker:$REVISION`. It deploys nothing.

## 7. The production worker job

```bash
gcloud run jobs create shipcheck-worker \
  --image="$REGION-docker.pkg.dev/$PROJECT/shipcheck/worker:$REVISION" \
  --region="$REGION" \
  --service-account="$WORKER_SA" \
  --cpu=2 --memory=4Gi \
  --task-timeout=20m \
  --max-retries=0 \
  --parallelism=1 \
  --set-env-vars="SHIPCHECK_GCP_PROJECT=$PROJECT,SHIPCHECK_GCP_LOCATION=$REGION,SHIPCHECK_STORAGE_BUCKET=$BUCKET,SHIPCHECK_MODEL_PATH=/app/models,SHIPCHECK_EVIDENCE_TRUST=unknown"

# The service may start it, as the worker identity.
gcloud run jobs add-iam-policy-binding shipcheck-worker --region="$REGION" \
  --member="serviceAccount:$SERVICE_SA" --role=roles/run.developer
```

`--max-retries=0` is deliberate: a retried execution would claim nothing (the
run is already held) and exit 0, so a retry buys nothing and costs money.
`--task-timeout` should match `SHIPCHECK_RUN_DEADLINE_MINUTES`.

## 8. Update the service

```bash
gcloud run services update shipcheck-service \
  --region="$REGION" \
  --image="$REGION-docker.pkg.dev/$PROJECT/shipcheck/service:$REVISION" \
  --service-account="$SERVICE_SA" \
  --no-allow-unauthenticated \
  --cpu=1 --memory=2Gi --max-instances=2 --concurrency=40 \
  --set-env-vars="SHIPCHECK_GCP_PROJECT=$PROJECT,SHIPCHECK_GCP_LOCATION=$REGION,SHIPCHECK_STORAGE_BUCKET=$BUCKET,SHIPCHECK_WORKER_JOB=shipcheck-worker,SHIPCHECK_SIGNIN_MODE=invite,SHIPCHECK_MAX_ACTIVE_RUNS=1,SHIPCHECK_MAX_ACTIVE_RUNS_PER_USER=1,SHIPCHECK_RUN_DEADLINE_MINUTES=20,SHIPCHECK_COOKIE_SECURE=true" \
  --set-secrets="SHIPCHECK_SERVICE_TOKEN=shipcheck-service-token:latest,SHIPCHECK_SESSION_SECRET=shipcheck-session-secret:latest" \
  --update-env-vars="SHIPCHECK_INVITE_DIGESTS=<sha256 hashes, comma separated>"
```

`--no-allow-unauthenticated` stays. Opening the service to the public is a
separate decision, taken deliberately, after the checks below pass.

## 9. Reconciliation

Dispatch does not depend on a request staying open, and Cloud Run gives no CPU
after a response, so something outside must call the reconciler:

```bash
gcloud scheduler jobs create http shipcheck-reconcile \
  --location="$REGION" \
  --schedule="*/5 * * * *" \
  --uri="https://shipcheck-service-$PROJECT_NUMBER.$REGION.run.app/api/internal/reconcile" \
  --http-method=POST \
  --oidc-service-account-email="$SERVICE_SA" \
  --oidc-token-audience="https://shipcheck-service-$PROJECT_NUMBER.$REGION.run.app"
```

Every five minutes costs nothing worth counting and bounds how long a stuck run
can sit. The endpoint also needs the bearer token, so set
`--headers="Authorization=Bearer <the service token>"` or call it from a small
authenticated client; the OIDC token alone gets past Cloud Run's own door, not
past the application's.

## 10. Network isolation

The destination policy in the application refuses loopback, private ranges,
link-local, the metadata address and internal names, before opening a page,
when opening it, and on every request the page makes. That is defence in the
application. Add defence in the infrastructure:

```bash
# A VPC with no private routes the worker could use, and egress through Cloud
# NAT to the internet only.
gcloud compute networks create shipcheck-egress --subnet-mode=custom
gcloud compute networks subnets create shipcheck-egress-$REGION \
  --network=shipcheck-egress --region="$REGION" --range=10.8.0.0/28
gcloud compute routers create shipcheck-router --network=shipcheck-egress --region="$REGION"
gcloud compute routers nats create shipcheck-nat \
  --router=shipcheck-router --region="$REGION" \
  --auto-allocate-nat-external-ips --nat-all-subnet-ip-ranges

gcloud run jobs update shipcheck-worker --region="$REGION" \
  --network=shipcheck-egress --subnet=shipcheck-egress-$REGION \
  --vpc-egress=all-traffic

# Deny the metadata server and the private ranges from that subnet.
gcloud compute firewall-rules create shipcheck-deny-metadata \
  --network=shipcheck-egress --direction=EGRESS --action=DENY \
  --destination-ranges=169.254.0.0/16 --priority=100
gcloud compute firewall-rules create shipcheck-deny-private \
  --network=shipcheck-egress --direction=EGRESS --action=DENY \
  --destination-ranges=10.0.0.0/8,172.16.0.0/12,192.168.0.0/16 --priority=110
```

Firestore and Cloud Storage are reached over Private Google Access, which the
subnet needs switched on (`--enable-private-ip-google-access`). Until this is in
place, treat arbitrary customer URLs as not yet permitted and keep the
deployment to sites you control.

## 11. Verify, in this order

```bash
URL=https://shipcheck-service-$PROJECT_NUMBER.$REGION.run.app
TOKEN=$(gcloud secrets versions access latest --secret=shipcheck-service-token)

curl -s -o /dev/null -w '%{http_code}\n' "$URL/api/health"                      # 403: private service
curl -s -H "Authorization: Bearer $(gcloud auth print-identity-token)" "$URL/api/health" | jq .
#   expect service "shipcheck-cloud", runtime "cloud", storage naming Firestore and the bucket
curl -s -o /dev/null -w '%{http_code}\n' -H "Authorization: Bearer $(gcloud auth print-identity-token)" \
  "$URL/api/internal/runs"                                                       # 401 without the app token
curl -s -H "Authorization: Bearer $(gcloud auth print-identity-token)" \
  -H "Authorization: Bearer $TOKEN" "$URL/api/internal/runs"                     # 200 with it

# Sign in as a person would, then start one run against a site you control.
# Then watch the job:
gcloud run jobs executions list --job=shipcheck-worker --region="$REGION"
gcloud logging read \
  'resource.type=cloud_run_job AND labels."run.googleapis.com/execution_name">""' \
  --limit=50 --format='value(textPayload)'
```

What to look for in the worker's log, in order: `run claimed`, the engine's own
case lines, `chromium` launching **without** any mention of an unsandboxed
fallback, progress being published, and a clean exit. Then read the report in
the page. If Chromium cannot start its own sandbox on Cloud Run, the remedy is
an explicit `SHIPCHECK_BROWSER_ARGS=--no-sandbox` on that one job, recorded as a
decision — not a silent change in the image.

## 12. Rollback

```bash
# The service: back to the previous revision, instantly.
gcloud run services update-traffic shipcheck-service --region="$REGION" --to-revisions=PREVIOUS=100

# The job: point it at the previous image.
gcloud run jobs update shipcheck-worker --region="$REGION" \
  --image="$REGION-docker.pkg.dev/$PROJECT/shipcheck/worker:<previous revision>"
```

Run records survive a rollback; a run that was going when the service changed is
picked up by reconciliation and timed out if its worker never finishes.

## 13. Cleanup

```bash
gcloud scheduler jobs delete shipcheck-reconcile --location="$REGION"
gcloud run jobs delete shipcheck-worker --region="$REGION"
gcloud run services delete shipcheck-service --region="$REGION"
gcloud storage rm -r "gs://$BUCKET"
gcloud firestore databases delete --database='(default)'
gcloud artifacts docker images delete \
  "$REGION-docker.pkg.dev/$PROJECT/shipcheck/service" --delete-tags
```

## 14. What actually costs money

- **Cloud Run Jobs**: 2 vCPU and 4 GiB for the length of a run. A run of a
  dozen cases is minutes, so a few rupees each; the 20-minute task timeout is
  the ceiling per run and one active run at a time is the ceiling overall.
- **Cloud Run service**: scales to zero, `--max-instances=2`. Idle costs
  nothing; the reconciler wakes it every five minutes for a few milliseconds.
- **Firestore**: a handful of writes per run plus one document per event.
  Reads are driven by the page's cursor, which stops when a run ends.
- **Cloud Storage**: screenshots and snapshots, deleted after 30 days.
- **Artifact Registry**: two images per revision, around 2 GiB together. Delete
  old revisions, they are the quiet cost.
- **Model providers**: only with the person's consent, and only if keys are set.

A budget alert does not stop spending. The limits that do are
`SHIPCHECK_MAX_ACTIVE_RUNS`, the run deadline, the job's `--task-timeout`,
`--max-retries=0`, and the bucket's lifecycle rule.
