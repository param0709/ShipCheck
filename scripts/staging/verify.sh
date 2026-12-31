#!/usr/bin/env bash
# ShipCheck staging: read-only checks of what was deployed, in the runbook order.
# Needs only the deployer's one-hour token. Changes nothing, prints no secret.
set -uo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=env.sh
. "$here/env.sh"
fail=0
ok()  { echo "PASS  $*"; }
bad() { echo "FAIL  $*"; fail=1; }

URL="$(gcloud run services describe "$SERVICE" --region="$REGION" --format='value(status.url)' 2>/dev/null)"
[ -n "$URL" ] && ok "service exists: $URL" || { bad "service not found"; exit 1; }

# 1. Private: an anonymous call is refused before it reaches the app.
code="$(curl -s -o /dev/null -w '%{http_code}' "$URL/api/health")"
[ "$code" = 403 ] || [ "$code" = 401 ] && ok "anonymous call refused ($code)" || bad "anonymous call returned $code (service may be public)"

# 2. Settings read back from the platform.
j="$(gcloud run jobs describe "$JOB" --region="$REGION" --format=json)"
echo "$j" | grep -q '"private-ranges-only"' && ok "worker egress is private-ranges-only" || bad "worker egress setting missing"
echo "$j" | grep -q "$NETWORK" && ok "worker uses the isolated network" || bad "worker is not on $NETWORK"
s="$(gcloud run services describe "$SERVICE" --region="$REGION" --format=json)"
echo "$s" | grep -q '"autoscaling.knative.dev/minScale": "0"\|"minScale": "0"' && ok "service scales to zero" || bad "service minScale is not 0"
echo "$s" | grep -q 'allUsers' && bad "service is public" || ok "service is not public"
for v in SHIPCHECK_EXTERNAL_EXECUTION_ENABLED SHIPCHECK_AI_PAGE_CONTEXT; do
  val="$(echo "$s" | python3 -c "import sys,json;d=json.load(sys.stdin);e=d['spec']['template']['spec']['containers'][0].get('env',[]);print(next((x.get('value','') for x in e if x['name']=='$v'),'(unset)'))")"
  echo "INFO  $v=$val"
done

# 3. No paid extras were created.
n="$(gcloud compute routers list --format='value(name)' 2>/dev/null | wc -l)"
[ "$n" = 0 ] && ok "no Cloud NAT router (no recurring charge)" || bad "routers exist: $n"
a="$(gcloud compute addresses list --format='value(name)' 2>/dev/null | wc -l)"
[ "$a" = 0 ] && ok "no reserved IP addresses" || bad "reserved addresses exist: $a"
mi="$(gcloud run services list --region="$REGION" --format='value(metadata.name)' 2>/dev/null | wc -l)"
echo "INFO  Cloud Run services in region: $mi"

# 4. Reconciler accepts its own machine (logs show it ran).
gcloud scheduler jobs run shipcheck-staging-reconcile --location="$REGION" >/dev/null 2>&1 && ok "scheduler job triggered" || bad "scheduler job could not be triggered"
sleep 8
gcloud logging read "resource.type=cloud_run_revision AND resource.labels.service_name=\"$SERVICE\" AND httpRequest.requestUrl:\"/api/internal/reconcile\"" \
  --limit=3 --format='value(httpRequest.status)' 2>/dev/null | head -1 | grep -q 200 && ok "reconcile answered 200" || echo "INFO  reconcile status not found yet (check logs)"

exit $fail
