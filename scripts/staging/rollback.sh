#!/usr/bin/env bash
# ShipCheck staging: go back one step without deleting anything.
#   bash scripts/staging/rollback.sh revision <service-revision-name>   # route traffic to an older revision
#   bash scripts/staging/rollback.sh stop                               # stop new runs and the reconciler; keeps data
#   bash scripts/staging/rollback.sh start                              # undo "stop"
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$here/env.sh"
case "${1:-}" in
  revision) gcloud run services update-traffic "$SERVICE" --region="$REGION" --to-revisions="${2:?revision name}=100" ;;
  stop)
    gcloud scheduler jobs pause shipcheck-staging-reconcile --location="$REGION"
    gcloud run services update "$SERVICE" --region="$REGION" --max-instances=0 --quiet ;;
  start)
    gcloud run services update "$SERVICE" --region="$REGION" --max-instances=2 --quiet
    gcloud scheduler jobs resume shipcheck-staging-reconcile --location="$REGION" ;;
  *) echo "usage: rollback.sh revision <name> | stop | start" >&2; exit 2 ;;
esac
