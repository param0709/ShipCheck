#!/usr/bin/env bash
# Runs the container test matrix against images built by container-build.sh.
# Every check here is an actual run: if the runtime is missing the script says
# so and stops, rather than reporting checks it did not perform.
set -uo pipefail

cd "$(dirname "$0")/.."

SERVICE_IMAGE="${SERVICE_IMAGE:-shipcheck/service:local}"
WORKER_IMAGE="${WORKER_IMAGE:-shipcheck/worker:local}"
TOKEN="${SHIPCHECK_SERVICE_TOKEN:-$(node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))")}"
NET="shipcheck-verify-$$"
pass=0
fail=0

say() { printf '%-58s %s\n' "$1" "$2"; }
check() { if [ "$1" = "0" ]; then pass=$((pass + 1)); say "$2" "PASS"; else fail=$((fail + 1)); say "$2" "FAIL"; fi; }

if ! docker info >/dev/null 2>&1; then
  echo "No container runtime is reachable, so nothing was verified." >&2
  exit 69
fi

cleanup() {
  docker rm -f shipcheck-svc shipcheck-fixtures shipcheck-job >/dev/null 2>&1
  docker network rm "$NET" >/dev/null 2>&1
}
trap cleanup EXIT

docker network create "$NET" >/dev/null

# A. the images exist and carry no secrets in their configuration
docker image inspect "$SERVICE_IMAGE" >/dev/null 2>&1; check $? "A. service image present"
docker image inspect "$WORKER_IMAGE" >/dev/null 2>&1; check $? "A. worker image present"
docker image inspect "$SERVICE_IMAGE" "$WORKER_IMAGE" --format '{{json .Config.Env}}{{json .Config.Labels}}' \
  | grep -Eqi '(api[_-]?key|secret|token|password)=[^"]' ; [ $? -ne 0 ]
check $? "Q. no secrets in image configuration"

# the fixture site both containers test against
docker run -d --name shipcheck-fixtures --network "$NET" \
  -e SITES_PORT=4326 -e SITES_HOST=0.0.0.0 \
  -v "$PWD/tests/fixtures:/fixtures:ro" --read-only --tmpfs /tmp --tmpfs /home/pwuser \
  "$SERVICE_IMAGE" node /fixtures/serve-sites.mjs >/dev/null
sleep 2

# B/C. the service starts and answers both probes without opening a browser
start=$(date +%s%3N)
docker run -d --name shipcheck-svc --network "$NET" -p 127.0.0.1:8080:8080 \
  -e SHIPCHECK_SERVICE_TOKEN="$TOKEN" --read-only --tmpfs /tmp --tmpfs /home/pwuser --init \
  "$SERVICE_IMAGE" >/dev/null
ready=1
for _ in $(seq 1 40); do
  if curl -fsS http://127.0.0.1:8080/readyz >/dev/null 2>&1; then ready=0; break; fi
  sleep 0.25
done
check $ready "B. service starts"
say "    startup to ready" "$(( $(date +%s%3N) - start )) ms"
curl -fsS http://127.0.0.1:8080/healthz | grep -q alive; check $? "C. liveness and readiness answer"

# D. protected routes refuse an unauthorised caller and accept the token
code=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8080/api/session)
[ "$code" = "401" ]; check $? "D. protected route refuses without a token (got $code)"
code=$(curl -s -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $TOKEN" http://127.0.0.1:8080/api/session)
[ "$code" = "200" ]; check $? "D. protected route accepts the token (got $code)"

# E/F. Chromium launches and the ranking model loads, inside the worker image
docker run --rm --network "$NET" --read-only --tmpfs /tmp --tmpfs /home/pwuser "$WORKER_IMAGE" \
  node -e "const {chromium}=require('playwright');const t=Date.now();chromium.launch({headless:true}).then(async b=>{console.log('chromium launched in',Date.now()-t,'ms',b.version());await b.close();}).catch(e=>{console.error(e.message);process.exit(1)})"
check $? "E. Chromium launches in the worker image"
docker run --rm --read-only --tmpfs /tmp --tmpfs /home/pwuser "$WORKER_IMAGE" node scripts/check-model.mjs /app/models >/dev/null 2>&1
check $? "F. ranking model files are complete in the image"

# E2/F2. the same in-image verification Cloud Build runs: production modules
# import, the model really embeds, the backend answers and refuses
# unauthenticated calls, and Chromium starts under its own sandbox.
for target in service worker; do
  image="$SERVICE_IMAGE"
  [ "$target" = "worker" ] && image="$WORKER_IMAGE"
  docker run --rm --read-only --tmpfs /tmp --tmpfs /home/pwuser \
    --volume "$PWD/scripts:/verify:ro" "$image" node /verify/image-verify.mjs "$target"
  check $? "E2. $target image verifies from inside"
done

# G–K. a real job against the fixture site, with no provider keys at all
job=$(node scripts/make-worker-job.mjs http://shipcheck-fixtures:4326/shop)
echo "$job" | docker run --rm -i --network "$NET" --read-only --tmpfs /tmp --tmpfs /home/pwuser \
  -e GEMINI_API_KEY= -e GROQ_API_KEY= "$WORKER_IMAGE" > /tmp/shipcheck-result.json
code=$?
check $code "G/J. a controlled job completes with no provider keys (exit $code)"
node -e "const r=require('/tmp/shipcheck-result.json');process.exit(r.status==='completed'&&r.counts.passed+r.counts.failed+r.counts.unchecked>0?0:1)" 2>/dev/null
check $? "G. the result is structured and complete"

# L. an invalid job is refused safely
echo '{"version":9,"nope":true}' | docker run --rm -i --read-only --tmpfs /tmp --tmpfs /home/pwuser "$WORKER_IMAGE" >/dev/null 2>&1
[ $? -eq 64 ]; check $? "L. invalid input is refused with exit 64"

# N. two jobs in a row share no state
echo "$job" | docker run --rm -i --network "$NET" --read-only --tmpfs /tmp --tmpfs /home/pwuser \
  -e GEMINI_API_KEY= -e GROQ_API_KEY= "$WORKER_IMAGE" > /tmp/shipcheck-result-2.json
node -e "const a=require('/tmp/shipcheck-result.json'),b=require('/tmp/shipcheck-result-2.json');process.exit(a.runId!==b.runId&&JSON.stringify(a.counts)===JSON.stringify(b.counts)?0:1)" 2>/dev/null
check $? "N. sequential jobs are independent and repeatable"

# M. a job stops on SIGTERM, closes the browser and reports cancellation
slow=$(node scripts/make-worker-job.mjs "http://shipcheck-fixtures:4326/js?delay=8000")
echo "$slow" | docker run -d -i --name shipcheck-job --network "$NET" --read-only --tmpfs /tmp --tmpfs /home/pwuser --init \
  -e GEMINI_API_KEY= -e GROQ_API_KEY= "$WORKER_IMAGE" >/dev/null
sleep 3
docker stop -t 20 shipcheck-job >/dev/null 2>&1
code=$(docker inspect shipcheck-job --format '{{.State.ExitCode}}' 2>/dev/null)
[ "$code" = "75" ]; check $? "M. a cancelled job exits 75 (got $code)"
docker rm -f shipcheck-job >/dev/null 2>&1

# Q. no private environment file and no key-shaped file reached the image
docker run --rm --read-only --tmpfs /tmp --tmpfs /home/pwuser --entrypoint node "$WORKER_IMAGE" \
  -e "const {readdirSync}=require('node:fs');const bad=readdirSync('/app').filter(n=>/^\.env|\.pem$|\.key$|credentials|service-account/i.test(n));if(bad.length){console.error(bad.join(','));process.exit(1)}" >/dev/null 2>&1
check $? "Q. no credential files in the image"

# M. the service stops gracefully on SIGTERM
docker stop -t 20 shipcheck-svc >/dev/null 2>&1; check $? "M. service stops on SIGTERM"

# O. nothing is left running
left=$(docker ps --filter name=shipcheck- --format '{{.Names}}' | grep -v shipcheck-fixtures | wc -l)
[ "$left" -eq 0 ]; check $? "O. no service containers left running"

echo
echo "passed: $pass   failed: $fail"
[ "$fail" -eq 0 ]
