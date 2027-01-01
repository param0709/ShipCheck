#!/usr/bin/env bash
# Enable the report assistant and PRD planning on the private staging SERVICE.
# The browser worker receives no provider secrets; page-context sharing and
# unrestricted external execution remain off pending live isolation verification.
# Run only after current test executions are finished. No image rebuild,
# new secret, resource creation, or production change is needed.
set -euo pipefail
set +x
PROJECT="project-da95f5f4-5b98-49da-afe"
REGION="asia-south1"
SERVICE="shipcheck-staging"
JOB="shipcheck-staging-worker"

if [[ "$#" != 0 ]]; then
  echo "Usage: bash scripts/staging/update-ai.sh (no image revision required)" >&2
  exit 1
fi

SERVICE_SA="$(gcloud run services describe "$SERVICE" --project="$PROJECT" --region="$REGION" --format='value(spec.template.spec.serviceAccountName)')"
WORKER_SA="$(gcloud run jobs describe "$JOB" --project="$PROJECT" --region="$REGION" --format='value(spec.template.spec.template.spec.serviceAccountName)')"
[[ "$SERVICE_SA" == shipcheck-stg-*@"$PROJECT".iam.gserviceaccount.com && "$WORKER_SA" == shipcheck-stg-*@"$PROJECT".iam.gserviceaccount.com && "$SERVICE_SA" != "$WORKER_SA" ]] || { echo "Unexpected or shared staging identities; no update made." >&2; exit 1; }

MOUNT=""
for PAIR in GEMINI_API_KEY:shipcheck-gemini-key GROQ_API_KEY:shipcheck-groq-key; do
  ENV_NAME="${PAIR%%:*}"
  SECRET="${PAIR#*:}"
  VERSION="$(gcloud secrets versions list "$SECRET" --project="$PROJECT" --filter='state=ENABLED' --limit=1 --format='value(name)')"
  VERSION="${VERSION##*/}"
  [[ "$VERSION" =~ ^[0-9]+$ ]] || { echo "Missing enabled secret version: $SECRET. No update made." >&2; exit 1; }
  MOUNT="${MOUNT:+$MOUNT,}$ENV_NAME=$SECRET:$VERSION"
done

# Keep all existing image, networking and unrelated environment settings.
# Guard both sides of the dispatcher before enabling the assistant.
SAFE_FLAGS='SHIPCHECK_EXTERNAL_EXECUTION_ENABLED=false,SHIPCHECK_AI_PAGE_CONTEXT=off'
gcloud run jobs update "$JOB" --project="$PROJECT" --region="$REGION" --update-env-vars="$SAFE_FLAGS"
gcloud run services update "$SERVICE" --project="$PROJECT" --region="$REGION" --update-env-vars="$SAFE_FLAGS"
for SECRET in shipcheck-gemini-key shipcheck-groq-key; do
  gcloud secrets add-iam-policy-binding "$SECRET" --project="$PROJECT" \
    --member="serviceAccount:$SERVICE_SA" --role=roles/secretmanager.secretAccessor --quiet >/dev/null
done
gcloud run services update "$SERVICE" --project="$PROJECT" --region="$REGION" \
  --update-secrets="$MOUNT"
echo "Staging service AI configured. Worker has no new provider credentials. External execution and page-context sharing remain off."
