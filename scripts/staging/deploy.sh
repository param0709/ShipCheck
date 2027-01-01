#!/usr/bin/env bash
# ShipCheck staging: build, then create or update the worker job, the service and
# the reconcile schedule. Runs with the deployer identity (one-hour token), after
# bootstrap-access.sh. It is idempotent: running it again updates in place.
#
#   ORIGINS=https://my-preview.vercel.app bash scripts/staging/deploy.sh
#
# What it will not do: enable external execution, allow unauthenticated access,
# set a minimum instance count above zero, or touch anything not named
# shipcheck-staging*. Prints no secrets and writes none to disk.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$here/../.."
# shellcheck source=env.sh
. "$here/env.sh"

: "${ORIGINS:?Set ORIGINS to the comma-separated origins staging may test, e.g. https://shipcheck-woad.vercel.app}"
AI_MODE="${AI_MODE:-off}"                        # off | allowlist
REVISION="${REVISION:-$(git rev-parse --short=7 HEAD)}"
SKIP_BUILD="${SKIP_BUILD:-false}"
PROJECT_NUMBER="$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')"
IMG="$REGION-docker.pkg.dev/$PROJECT/$REPO"

if [ "$SKIP_BUILD" != true ]; then
  echo "== Build (free build minutes: E2_STANDARD_2 only)"
  gcloud builds submit --region="$REGION" --config=cloudbuild.yaml \
    --service-account="projects/$PROJECT/serviceAccounts/$BUILD_SA" \
    --gcs-source-staging-dir="gs://${PROJECT}_cloudbuild/source" \
    --substitutions="_REVISION=$REVISION" .
fi

secret_exists() { gcloud secrets describe "$1" >/dev/null 2>&1; }

echo "== Worker job (scale to zero by nature: it exists only while a run executes)"
cat > /tmp/worker.env.yaml <<YAML
SHIPCHECK_GCP_PROJECT: "$PROJECT"
SHIPCHECK_GCP_LOCATION: "$REGION"
SHIPCHECK_STORAGE_BUCKET: "$BUCKET"
SHIPCHECK_MODEL_PATH: "/app/models"
SHIPCHECK_EVIDENCE_TRUST: "unknown"
SHIPCHECK_EVIDENCE_RETENTION_DAYS: "7"
SHIPCHECK_EXTERNAL_EXECUTION_ENABLED: "${EXTERNAL:-false}"
SHIPCHECK_AUTHORISED_ORIGINS: "$ORIGINS"
SHIPCHECK_AI_PAGE_CONTEXT: "$AI_MODE"
YAML
WORKER_SECRETS=""
for pair in GEMINI_API_KEY:shipcheck-gemini-key GROQ_API_KEY:shipcheck-groq-key; do
  secret_exists "${pair#*:}" && WORKER_SECRETS="$WORKER_SECRETS,${pair%%:*}=${pair#*:}:latest"
done
if [ "$AI_MODE" != off ]; then
  secret_exists shipcheck-ai-testers && WORKER_SECRETS="$WORKER_SECRETS,SHIPCHECK_AI_PAGE_CONTEXT_TESTERS=shipcheck-ai-testers:latest"
fi
WORKER_SECRETS="${WORKER_SECRETS#,}"
JOB_FLAGS=(--image="$IMG/worker:$REVISION" --region="$REGION" --service-account="$WORKER_SA"
  --cpu=2 --memory=4Gi --task-timeout=20m --max-retries=0 --parallelism=1 --tasks=1
  --env-vars-file=/tmp/worker.env.yaml
  --network="$NETWORK" --subnet="shipcheck-egress-$REGION" --vpc-egress=private-ranges-only)
[ -n "$WORKER_SECRETS" ] && JOB_FLAGS+=(--set-secrets="$WORKER_SECRETS")
if gcloud run jobs describe "$JOB" --region="$REGION" >/dev/null 2>&1; then
  gcloud run jobs update "$JOB" "${JOB_FLAGS[@]}"
else
  gcloud run jobs create "$JOB" "${JOB_FLAGS[@]}"
fi
gcloud run jobs add-iam-policy-binding "$JOB" --region="$REGION" --member="serviceAccount:$SERVICE_SA" \
  --role="projects/$PROJECT/roles/shipcheck.jobRunner" --quiet >/dev/null

echo "== Service (private, scale to zero, at most 2 instances)"
URL_GUESS="https://$SERVICE-$PROJECT_NUMBER.$REGION.run.app"
cat > /tmp/service.env.yaml <<YAML
SHIPCHECK_GCP_PROJECT: "$PROJECT"
SHIPCHECK_GCP_LOCATION: "$REGION"
SHIPCHECK_STORAGE_BUCKET: "$BUCKET"
SHIPCHECK_WORKER_JOB: "$JOB"
SHIPCHECK_SIGNIN_MODE: "invite"
SHIPCHECK_MAX_ACTIVE_RUNS: "1"
SHIPCHECK_MAX_ACTIVE_RUNS_PER_USER: "1"
SHIPCHECK_RUN_DEADLINE_MINUTES: "20"
SHIPCHECK_COOKIE_SECURE: "true"
SHIPCHECK_EXTERNAL_EXECUTION_ENABLED: "${EXTERNAL:-false}"
SHIPCHECK_AUTHORISED_ORIGINS: "$ORIGINS"
SHIPCHECK_RECONCILER_ACCOUNTS: "$SCHEDULER_SA"
SHIPCHECK_RECONCILE_AUDIENCE: "$URL_GUESS"
SHIPCHECK_AI_PAGE_CONTEXT: "$AI_MODE"
YAML
SERVICE_SECRETS="SHIPCHECK_SERVICE_TOKEN=shipcheck-service-token:latest,SHIPCHECK_SESSION_SECRET=shipcheck-session-secret:latest,SHIPCHECK_INVITE_DIGESTS=shipcheck-invite-digests:latest"
for pair in GEMINI_API_KEY:shipcheck-gemini-key GROQ_API_KEY:shipcheck-groq-key; do
  secret_exists "${pair#*:}" && SERVICE_SECRETS="$SERVICE_SECRETS,${pair%%:*}=${pair#*:}:latest"
done
if [ "$AI_MODE" != off ] && secret_exists shipcheck-ai-testers; then
  SERVICE_SECRETS="$SERVICE_SECRETS,SHIPCHECK_AI_PAGE_CONTEXT_TESTERS=shipcheck-ai-testers:latest"
fi
gcloud run deploy "$SERVICE" --region="$REGION" --image="$IMG/service:$REVISION" \
  --service-account="$SERVICE_SA" --no-allow-unauthenticated \
  --cpu=1 --memory=2Gi --min-instances=0 --max-instances=2 --concurrency=40 \
  --env-vars-file=/tmp/service.env.yaml --set-secrets="$SERVICE_SECRETS"
SERVICE_URL="$(gcloud run services describe "$SERVICE" --region="$REGION" --format='value(status.url)')"
if [ "$SERVICE_URL" != "$URL_GUESS" ]; then
  # The deterministic URL differs from the one the platform assigned: correct the audience.
  gcloud run services update "$SERVICE" --region="$REGION" --update-env-vars="SHIPCHECK_RECONCILE_AUDIENCE=$SERVICE_URL"
fi

echo "== Who may call the service: the reconciler and the Vercel gateway, nobody else"
gcloud run services add-iam-policy-binding "$SERVICE" --region="$REGION" --member="serviceAccount:$SCHEDULER_SA" --role=roles/run.invoker --quiet >/dev/null
gcloud run services add-iam-policy-binding "$SERVICE" --region="$REGION" --member="serviceAccount:$GATEWAY_SA" --role=roles/run.invoker --quiet >/dev/null

echo "== Reconciler (every 10 minutes: bounds a stuck run, costs nothing)"
SCHED=(--location="$REGION" --schedule="*/10 * * * *" --uri="$SERVICE_URL/api/internal/reconcile" --http-method=POST
  --oidc-service-account-email="$SCHEDULER_SA" --oidc-token-audience="$SERVICE_URL")
if gcloud scheduler jobs describe shipcheck-staging-reconcile --location="$REGION" >/dev/null 2>&1; then
  gcloud scheduler jobs update http shipcheck-staging-reconcile "${SCHED[@]}"
else
  gcloud scheduler jobs create http shipcheck-staging-reconcile "${SCHED[@]}"
fi

echo
echo "REVISION=$REVISION"
echo "SERVICE_URL=$SERVICE_URL"
echo "Next: bash scripts/staging/verify.sh"
