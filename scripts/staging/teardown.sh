#!/usr/bin/env bash
# ShipCheck staging: remove everything this deployment created, newest first.
# Needs an OWNER (run it in Cloud Shell): the deployer cannot delete identities.
# By default it removes only the staging-named service, job, scheduler job and
# evidence bucket. Identities, registry, network, secrets and the Vercel pool may
# be shared with other ShipCheck environments, so they go only with --all.
# It asks before it starts and removes only names ShipCheck created. It does not
# delete the project, the billing account, the production Vercel project, or
# the Firestore database (Firestore is kept; delete runs with the TTL or by hand).
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$here/env.sh"
read -rp "Delete ShipCheck staging resources in $PROJECT? Type yes: " A; [ "$A" = yes ] || exit 1
gcloud scheduler jobs delete shipcheck-staging-reconcile --location="$REGION" --quiet || true
gcloud run services delete "$SERVICE" --region="$REGION" --quiet || true
gcloud run jobs delete "$JOB" --region="$REGION" --quiet || true
gcloud storage rm -r "gs://$BUCKET" --quiet || true
[ "${1:-}" = "--all" ] || { echo "Staging service, job, scheduler and bucket removed. Shared resources kept (use --all to remove them)."; exit 0; }
gcloud compute firewall-rules delete shipcheck-deny-private --quiet || true
gcloud compute networks subnets delete "shipcheck-egress-$REGION" --region="$REGION" --quiet || true
gcloud compute networks delete "$NETWORK" --quiet || true
gcloud storage rm -r "gs://${PROJECT}_cloudbuild" --quiet || true
gcloud artifacts repositories delete "$REPO" --location="$REGION" --quiet || true
for S in shipcheck-service-token shipcheck-session-secret shipcheck-invite-digests shipcheck-ai-testers shipcheck-gemini-key shipcheck-groq-key; do
  gcloud secrets delete "$S" --quiet 2>/dev/null || true
done
gcloud iam workload-identity-pools providers delete vercel --location=global --workload-identity-pool=vercel --quiet || true
gcloud iam workload-identity-pools delete vercel --location=global --quiet || true
for N in shipcheck-service shipcheck-worker shipcheck-reconciler shipcheck-gateway shipcheck-build shipcheck-deployer; do
  gcloud iam service-accounts delete "$N@$PROJECT.iam.gserviceaccount.com" --quiet || true
done
gcloud iam roles delete shipcheck.jobRunner --project="$PROJECT" --quiet || true
echo "Done. Nothing remains that bills."
