#!/usr/bin/env bash
# Builds both ShipCheck images from the committed lockfile.
#
#   scripts/container-build.sh                 # both images
#   scripts/container-build.sh service         # one of them
#   MODEL_SOURCE=local scripts/container-build.sh   # use ./models instead of fetching
#
# Nothing here needs a cloud account, and no secret is ever passed as a build
# argument: the images carry no keys and no tokens.
set -euo pipefail

cd "$(dirname "$0")/.."

TARGETS=("${@:-service worker}")
MODEL_SOURCE="${MODEL_SOURCE:-remote}"
PLATFORM="${PLATFORM:-linux/amd64}"

if ! docker info >/dev/null 2>&1; then
  echo "No container runtime is reachable. Start Docker (or set DOCKER_HOST) and try again." >&2
  exit 69
fi

for target in ${TARGETS[*]}; do
  echo "building ${target} (model source: ${MODEL_SOURCE}, platform: ${PLATFORM})"
  DOCKER_BUILDKIT=1 docker build \
    --platform "${PLATFORM}" \
    --file docker/Dockerfile \
    --target "${target}" \
    --build-arg "MODEL_SOURCE=${MODEL_SOURCE}" \
    --tag "shipcheck/${target}:local" \
    .
  docker image inspect "shipcheck/${target}:local" \
    --format '{{.RepoTags}} {{printf "%.0f" (divf .Size 1048576)}} MiB'
done
