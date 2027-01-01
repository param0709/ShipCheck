#!/usr/bin/env bash
# ShipCheck staging: the one-time setup that needs an owner.
#
# Run it ONCE, by you, in Cloud Shell (https://shell.cloud.google.com) with the
# repository checked out at the staging branch. It creates the identities and the
# empty resources, and a "deployer" identity that can only deploy ShipCheck. It
# never creates a key, never touches billing, and never changes anything outside
# this project. Read it first; it is idempotent, so running it twice is safe.
#
#   git clone https://github.com/param0709/shipcheck && cd shipcheck
#   git checkout staging/task7j
#   bash scripts/staging/bootstrap-access.sh            # no AI keys
#   bash scripts/staging/bootstrap-access.sh --ai       # also stores your Gemini and Groq keys
#
# Nothing secret is printed or written to a file. The invite code and the keys
# are read from your keyboard, not echoed, and go straight to Secret Manager.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=env.sh
. "$here/env.sh"
AI=false; [ "${1:-}" = "--ai" ] && AI=true
ME="$(gcloud config get-value account 2>/dev/null)"
gcloud config set project "$PROJECT" >/dev/null
PROJECT_NUMBER="$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')"

echo "== Billing check (read only)"
gcloud billing projects describe "$PROJECT" --format='value(billingEnabled,billingAccountName)' || true

echo "== APIs"
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com \
  firestore.googleapis.com storage.googleapis.com secretmanager.googleapis.com cloudscheduler.googleapis.com \
  logging.googleapis.com compute.googleapis.com iam.googleapis.com cloudresourcemanager.googleapis.com \
  iamcredentials.googleapis.com sts.googleapis.com serviceusage.googleapis.com

echo "== Identities"
for NAME in shipcheck-service shipcheck-worker shipcheck-reconciler shipcheck-gateway shipcheck-build shipcheck-deployer; do
  gcloud iam service-accounts describe "$NAME@$PROJECT.iam.gserviceaccount.com" >/dev/null 2>&1 \
    || gcloud iam service-accounts create "$NAME" --display-name="ShipCheck $NAME"
done

echo "== Registry, bucket, database"
gcloud artifacts repositories describe "$REPO" --location="$REGION" >/dev/null 2>&1 \
  || gcloud artifacts repositories create "$REPO" --repository-format=docker --location="$REGION" --description="ShipCheck images"
# Keep the registry inside its free 0.5 GB: only the newest 2 versions of each image are kept.
cat > /tmp/ar-cleanup.json <<'JSON'
[{"name":"keep-newest-two","action":{"type":"Keep"},"mostRecentVersions":{"keepCount":2}},
 {"name":"delete-the-rest","action":{"type":"Delete"},"condition":{"tagState":"any"}}]
JSON
gcloud artifacts repositories set-cleanup-policies "$REPO" --location="$REGION" --policy=/tmp/ar-cleanup.json --no-dry-run || true

gcloud storage buckets describe "gs://$BUCKET" >/dev/null 2>&1 || {
  gcloud storage buckets create "gs://$BUCKET" --location="$REGION" --uniform-bucket-level-access --public-access-prevention
  echo '{"rule":[{"action":{"type":"Delete"},"condition":{"age":7}}]}' > /tmp/lifecycle.json   # staging keeps evidence 7 days
  gcloud storage buckets update "gs://$BUCKET" --lifecycle-file=/tmp/lifecycle.json
}
# The source upload bucket Cloud Build uses, created here so the deployer need not create buckets.
SRC="gs://${PROJECT}_cloudbuild"
gcloud storage buckets describe "$SRC" >/dev/null 2>&1 || {
  gcloud storage buckets create "$SRC" --location="$REGION" --uniform-bucket-level-access --public-access-prevention
  echo '{"rule":[{"action":{"type":"Delete"},"condition":{"age":3}}]}' > /tmp/lifecycle-src.json
  gcloud storage buckets update "$SRC" --lifecycle-file=/tmp/lifecycle-src.json
}

gcloud firestore databases describe --database='(default)' >/dev/null 2>&1 \
  || gcloud firestore databases create --location="$REGION" --type=firestore-native
mkidx() { gcloud firestore indexes composite create --database='(default)' --collection-group=runs "$@" 2>&1 | grep -v ALREADY_EXISTS || true; }
mkidx --field-config=field-path=ownerId,order=ascending --field-config=field-path=createdAt,order=descending
mkidx --field-config=field-path=terminalAt,order=ascending --field-config=field-path=createdAt,order=ascending
mkidx --field-config=field-path=terminalAt,order=ascending --field-config=field-path=deadlineAt,order=ascending
gcloud firestore fields ttls update expiresAt --collection-group=idempotency --enable-ttl --database='(default)' || true
gcloud firestore fields ttls update purgeAt --collection-group=runs --enable-ttl --database='(default)' || true
gcloud firestore fields ttls update expiresAt --collection-group=sessions --enable-ttl --database='(default)' || true

echo "== Secrets (generated here; nothing is printed)"
mksecret() { # name, command that prints the value
  gcloud secrets describe "$1" >/dev/null 2>&1 || { bash -c "$2" | gcloud secrets create "$1" --data-file=- --replication-policy=automatic; }
}
mksecret shipcheck-service-token "openssl rand -base64 48 | tr -d '\n=+/' | cut -c1-48"
mksecret shipcheck-session-secret "openssl rand -base64 48 | tr -d '\n=+/' | cut -c1-48"
if ! gcloud secrets describe shipcheck-invite-digests >/dev/null 2>&1; then
  read -rsp "Choose an invite code for testers (you will not see it, remember it): " CODE; echo
  [ "${#CODE}" -ge 12 ] || { echo "Use at least 12 characters." >&2; exit 1; }
  DIGEST="$(printf %s "$CODE" | sha256sum | cut -d' ' -f1)"
  printf %s "$DIGEST" | gcloud secrets create shipcheck-invite-digests --data-file=- --replication-policy=automatic
  # The identifier the service gives this tester, used for the AI allowlist.
  printf %s "invite:${DIGEST:0:32}" | gcloud secrets create shipcheck-ai-testers --data-file=- --replication-policy=automatic
  unset CODE
fi
if [ "$AI" = true ]; then
  for pair in "shipcheck-gemini-key:Gemini" "shipcheck-groq-key:Groq"; do
    NAME="${pair%%:*}"; LABEL="${pair##*:}"
    gcloud secrets describe "$NAME" >/dev/null 2>&1 || {
      read -rsp "Paste your $LABEL API key (not shown): " KEY; echo
      printf %s "$KEY" | gcloud secrets create "$NAME" --data-file=- --replication-policy=automatic; unset KEY; }
  done
fi

echo "== What each identity may do"
grant() { gcloud "$@" --quiet >/dev/null; }
# The running identities (runbook section 5).
cat > /tmp/job-runner.yaml <<'YAML'
title: ShipCheck job runner
description: Start one worker execution with an override, and cancel it.
stage: GA
includedPermissions:
  - run.jobs.run
  - run.jobs.runWithOverrides
  - run.executions.cancel
YAML
gcloud iam roles describe shipcheck.jobRunner --project="$PROJECT" >/dev/null 2>&1 \
  || gcloud iam roles create shipcheck.jobRunner --project="$PROJECT" --file=/tmp/job-runner.yaml
grant projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$SERVICE_SA" --role=roles/datastore.user
grant projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$WORKER_SA" --role=roles/datastore.user
for SA in "$SERVICE_SA" "$WORKER_SA"; do
  grant storage buckets add-iam-policy-binding "gs://$BUCKET" --member="serviceAccount:$SA" --role=roles/storage.objectAdmin
done
grant iam service-accounts add-iam-policy-binding "$WORKER_SA" --member="serviceAccount:$SERVICE_SA" --role=roles/iam.serviceAccountUser
SECRETS_SERVICE="shipcheck-service-token shipcheck-session-secret shipcheck-invite-digests shipcheck-ai-testers shipcheck-gemini-key shipcheck-groq-key"
for S in $SECRETS_SERVICE; do
  gcloud secrets describe "$S" >/dev/null 2>&1 && grant secrets add-iam-policy-binding "$S" --member="serviceAccount:$SERVICE_SA" --role=roles/secretmanager.secretAccessor
done
for S in shipcheck-gemini-key shipcheck-groq-key shipcheck-ai-testers; do
  gcloud secrets describe "$S" >/dev/null 2>&1 && grant secrets add-iam-policy-binding "$S" --member="serviceAccount:$WORKER_SA" --role=roles/secretmanager.secretAccessor
done

echo "== Build identity (builds images, nothing else)"
grant artifacts repositories add-iam-policy-binding "$REPO" --location="$REGION" --member="serviceAccount:$BUILD_SA" --role=roles/artifactregistry.writer
grant projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$BUILD_SA" --role=roles/logging.logWriter
grant storage buckets add-iam-policy-binding "$SRC" --member="serviceAccount:$BUILD_SA" --role=roles/storage.objectViewer

echo "== Network isolation for the worker (runbook section 10)"
gcloud compute networks describe "$NETWORK" >/dev/null 2>&1 || gcloud compute networks create "$NETWORK" --subnet-mode=custom
gcloud compute networks subnets describe "shipcheck-egress-$REGION" --region="$REGION" >/dev/null 2>&1 \
  || gcloud compute networks subnets create "shipcheck-egress-$REGION" --network="$NETWORK" --region="$REGION" --range=10.8.0.0/26 --enable-private-ip-google-access
gcloud compute firewall-rules describe shipcheck-deny-private >/dev/null 2>&1 \
  || gcloud compute firewall-rules create shipcheck-deny-private --network="$NETWORK" --direction=EGRESS --action=DENY \
       --rules=all --destination-ranges=10.0.0.0/8,172.16.0.0/12,192.168.0.0/16 --priority=110

echo "== Vercel to Google without a key (Workload Identity Federation, runbook 15.2)"
gcloud iam workload-identity-pools describe vercel --location=global >/dev/null 2>&1 \
  || gcloud iam workload-identity-pools create vercel --location=global --display-name="Vercel"
gcloud iam workload-identity-pools providers describe vercel --location=global --workload-identity-pool=vercel >/dev/null 2>&1 \
  || gcloud iam workload-identity-pools providers create-oidc vercel --location=global --workload-identity-pool=vercel \
       --display-name="Vercel" --issuer-uri="https://oidc.vercel.com/$VERCEL_TEAM_SLUG" \
       --allowed-audiences="https://vercel.com/$VERCEL_TEAM_SLUG" --attribute-mapping="google.subject=assertion.sub"
# Only this Vercel project's PREVIEW deployments. Production is not granted anything.
grant iam service-accounts add-iam-policy-binding "$GATEWAY_SA" --role=roles/iam.workloadIdentityUser \
  --member="principal://iam.googleapis.com/projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/vercel/subject/owner:$VERCEL_TEAM_SLUG:project:$VERCEL_PROJECT:environment:preview"

echo "== The deployer: may deploy ShipCheck, may not touch IAM policy, billing, or anything else"
for ROLE in roles/run.admin roles/cloudbuild.builds.editor roles/cloudscheduler.admin roles/logging.viewer roles/datastore.viewer roles/serviceusage.serviceUsageConsumer roles/secretmanager.viewer; do
  grant projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$DEPLOYER_SA" --role="$ROLE"
done
grant storage buckets add-iam-policy-binding "$SRC" --member="serviceAccount:$DEPLOYER_SA" --role=roles/storage.objectAdmin
grant storage buckets add-iam-policy-binding "gs://$BUCKET" --member="serviceAccount:$DEPLOYER_SA" --role=roles/storage.objectViewer
grant artifacts repositories add-iam-policy-binding "$REPO" --location="$REGION" --member="serviceAccount:$DEPLOYER_SA" --role=roles/artifactregistry.reader
for SA in "$SERVICE_SA" "$WORKER_SA" "$SCHEDULER_SA" "$BUILD_SA"; do
  grant iam service-accounts add-iam-policy-binding "$SA" --member="serviceAccount:$DEPLOYER_SA" --role=roles/iam.serviceAccountUser
done
grant iam service-accounts add-iam-policy-binding "$DEPLOYER_SA" --member="user:$ME" --role=roles/iam.serviceAccountTokenCreator

cat <<DONE

== Done. Nothing secret was printed.

Next, to give me one hour of deployer access:

  gcloud auth print-access-token --impersonate-service-account=$DEPLOYER_SA

That prints a token that works for one hour and only as the deployer. Do NOT paste it here.
Save it as a network secret exactly as the chat message says.
DONE
