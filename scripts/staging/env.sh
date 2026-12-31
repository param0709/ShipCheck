# Shared settings for the staging scripts. Source it; it prints nothing and
# changes nothing. Every name carries "staging" so nothing here can be mistaken
# for, or collide with, a production resource.
export PROJECT="${PROJECT:-project-da95f5f4-5b98-49da-afe}"
export REGION="${REGION:-asia-south1}"
export STAGE=staging
export SERVICE="shipcheck-$STAGE"
export JOB="shipcheck-$STAGE-worker"
export BUCKET="shipcheck-$STAGE-evidence-$PROJECT"
export REPO=shipcheck
export SERVICE_SA="shipcheck-service@$PROJECT.iam.gserviceaccount.com"
export WORKER_SA="shipcheck-worker@$PROJECT.iam.gserviceaccount.com"
export SCHEDULER_SA="shipcheck-reconciler@$PROJECT.iam.gserviceaccount.com"
export GATEWAY_SA="shipcheck-gateway@$PROJECT.iam.gserviceaccount.com"
export BUILD_SA="shipcheck-build@$PROJECT.iam.gserviceaccount.com"
export DEPLOYER_SA="shipcheck-deployer@$PROJECT.iam.gserviceaccount.com"
export NETWORK=shipcheck-egress
export VERCEL_TEAM_SLUG="${VERCEL_TEAM_SLUG:-param-663c}"
export VERCEL_PROJECT=shipcheck
