#!/usr/bin/env bash
# Staging-only in-place update. No new cloud resources are created and no
# secret value is accessed, printed, or passed on a command line.
set -euo pipefail
PROJECT="project-da95f5f4-5b98-49da-afe"
REGION="asia-south1"
SERVICE="shipcheck-staging"
JOB="shipcheck-staging-worker"
IMAGE_BASE="$REGION-docker.pkg.dev/$PROJECT/shipcheck-staging"
REVISION="${1:?Pass the tested image revision as the first argument}"
[[ "$REVISION" =~ ^[a-f0-9]{40}$ ]] || { echo "Expected a full commit SHA."; exit 1; }

# Discover the actual running identities instead of guessing their names.
SERVICE_SA="$(gcloud run services describe "$SERVICE" --project="$PROJECT" --region="$REGION" --format='value(spec.template.spec.serviceAccountName)')"
WORKER_SA="$(gcloud run jobs describe "$JOB" --project="$PROJECT" --region="$REGION" --format='value(spec.template.spec.template.spec.serviceAccountName)')"
[[ "$SERVICE_SA" == shipcheck-stg-*@* && "$WORKER_SA" == shipcheck-stg-*@* ]] || { echo "Unexpected staging service accounts; no update made."; exit 1; }

# Only use secrets that exist and have an enabled version. Provision missing
# keys separately through Cloud Shell's hidden input, never in source control.
MOUNT=""
for PAIR in GEMINI_API_KEY:shipcheck-gemini-key GROQ_API_KEY:shipcheck-groq-key SHIPCHECK_AI_PAGE_CONTEXT_TESTERS:shipcheck-ai-testers; do
  ENV_NAME="${PAIR%%:*}"
  SECRET="${PAIR#*:}"
  VERSION="$(gcloud secrets versions list "$SECRET" --project="$PROJECT" --filter='state=ENABLED' --limit=1 --format='value(name)')"
  VERSION="${VERSION##*/}"
  [[ "$VERSION" =~ ^[0-9]+$ ]] || { echo "Missing enabled secret version: $SECRET. No deployment made."; exit 1; }
  MOUNT="${MOUNT:+$MOUNT,}$ENV_NAME=$SECRET:$VERSION"
done

# Both containers need provider access. Grants are scoped to these existing
# staging identities and these specific secrets; nothing is made public.
for SECRET in shipcheck-gemini-key shipcheck-groq-key shipcheck-ai-testers; do
  for SA in "$SERVICE_SA" "$WORKER_SA"; do
    gcloud secrets add-iam-policy-binding "$SECRET" --project="$PROJECT" \
      --member="serviceAccount:$SA" --role=roles/secretmanager.secretAccessor --quiet >/dev/null
  done
done
# Keep all other current environment variables, secrets and networking.
gcloud run jobs update "$JOB" --project="$PROJECT" --region="$REGION" \
  --image="$IMAGE_BASE/worker:$REVISION" --update-secrets="$MOUNT" \
  --update-env-vars='SHIPCHECK_AI_PAGE_CONTEXT=allowlist'
gcloud run services update "$SERVICE" --project="$PROJECT" --region="$REGION" \
  --image="$IMAGE_BASE/service:$REVISION" --update-secrets="$MOUNT" \
  --update-env-vars='SHIPCHECK_AI_PAGE_CONTEXT=allowlist'
echo "Staging backend and worker updated. Existing invite-only access remains."
