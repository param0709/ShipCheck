# syntax=docker/dockerfile:1.7

# ShipCheck containers: one HTTP service and one isolated Playwright worker,
# built from the same source and the same lockfile.
#
# The base is Microsoft's official Playwright image, pinned to the exact
# Playwright version in package-lock.json (1.66.1). That pairing is the point:
# the image carries the browser build that this Playwright release expects,
# with its Linux dependencies and fonts, so nothing here reaches for a Chrome
# installed on the host. Alpine is deliberately not used — the browser and the
# ONNX runtime both want glibc.
ARG PLAYWRIGHT_VERSION=1.66.1
ARG BASE_IMAGE=mcr.microsoft.com/playwright:v${PLAYWRIGHT_VERSION}-noble
# Declared here, before the first FROM, because a FROM line can only use a
# build argument from this global scope. Declared inside a stage it would be
# empty where it is needed and the model stage would resolve to "model-".
# remote: fetch the pinned weights during the build.
# local:  copy the models/ directory from the build context.
ARG MODEL_SOURCE=remote

# ---------------------------------------------------------------------------
# base — the shared starting point for every stage below
# ---------------------------------------------------------------------------
FROM ${BASE_IMAGE} AS base
WORKDIR /app
ENV NODE_ENV=production \
    npm_config_fund=false \
    npm_config_audit=false \
    npm_config_update_notifier=false
# The engine needs Node 22 or newer; a base image that ever moves below that
# should fail the build here rather than at runtime.
RUN node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 22 ? 0 : 1)" \
 || (echo "This base image carries Node $(node -v); ShipCheck needs 22 or newer." && exit 1)

# ---------------------------------------------------------------------------
# deps — every dependency, including the ones only the build needs
# ---------------------------------------------------------------------------
FROM base AS deps
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY packages/intelligence/package.json packages/intelligence/
COPY packages/voltcart/package.json packages/voltcart/
COPY apps/agent/package.json apps/agent/
COPY apps/web/package.json apps/web/
# npm ci, from the committed lockfile, with the workspaces the root declares.
# PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: the browsers are already in this image, and
# a second copy would double its size.
RUN --mount=type=cache,target=/root/.npm,sharing=locked \
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 NODE_ENV=development npm ci --include=dev

# ---------------------------------------------------------------------------
# runtime-deps — only what the running containers need
# ---------------------------------------------------------------------------
FROM base AS runtime-deps
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY packages/intelligence/package.json packages/intelligence/
COPY packages/voltcart/package.json packages/voltcart/
COPY apps/agent/package.json apps/agent/
COPY apps/web/package.json apps/web/
RUN --mount=type=cache,target=/root/.npm,sharing=locked \
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci --omit=dev

# ---------------------------------------------------------------------------
# build — compile the workspaces that the containers run
# ---------------------------------------------------------------------------
FROM deps AS build
COPY tsconfig.base.json tsconfig.build.json ./
COPY packages ./packages
COPY apps ./apps
COPY api ./api
COPY scripts ./scripts
RUN npm run build --workspace @shipcheck/core \
 && npm run build --workspace @shipcheck/intelligence \
 && npm run build --workspace @shipcheck/web \
 && npm run build --workspace @shipcheck/agent

# ---------------------------------------------------------------------------
# model-remote / model-local — the local ranking model, provisioned once
# ---------------------------------------------------------------------------
# The weights are not in the repository, so by default they are fetched at
# build time from the pinned revision in scripts/fetch-model.mjs. A build with
# no access to huggingface.co can pass --build-arg MODEL_SOURCE=local and have
# the models/ directory copied from the build context instead. Either way the
# model is in the image: no job ever downloads it.
FROM base AS model-remote
COPY scripts/fetch-model.mjs scripts/check-model.mjs scripts/
RUN node scripts/fetch-model.mjs && node scripts/check-model.mjs /app/models

FROM base AS model-local
COPY scripts/check-model.mjs scripts/
COPY models/ /app/models/
RUN node scripts/check-model.mjs /app/models

FROM model-${MODEL_SOURCE} AS model

# ---------------------------------------------------------------------------
# service — the HTTP entrypoint
# ---------------------------------------------------------------------------
FROM base AS service
# Only what the service runs: no sources, no tests, no fixtures, no .git.
COPY --from=runtime-deps /app/node_modules ./node_modules
COPY --from=runtime-deps /app/package.json ./package.json
COPY --from=build /app/packages/core/dist ./packages/core/dist
COPY --from=build /app/packages/core/package.json ./packages/core/package.json
COPY --from=build /app/packages/intelligence/dist ./packages/intelligence/dist
COPY --from=build /app/packages/intelligence/package.json ./packages/intelligence/package.json
COPY --from=build /app/apps/agent/dist ./apps/agent/dist
COPY --from=build /app/apps/agent/package.json ./apps/agent/package.json
COPY --from=build /app/apps/web/dist ./apps/web/dist
COPY --from=model /app/models ./models

ENV PORT=8080 \
    HOST=0.0.0.0 \
    SHIPCHECK_MODEL_PATH=/app/models \
    SHIPCHECK_BROWSER_CHANNEL=chromium \
    SHIPCHECK_HEADLESS=true \
    SHIPCHECK_EVIDENCE_TRUST=unknown \
    SHIPCHECK_TMPDIR=/tmp \
    LOG_LEVEL=info
# The Playwright image ships this unprivileged account, and it owns the browser
# cache. Nothing in the image is writable by it, so no job can change the code
# it runs; /tmp is the only writable place and it is thrown away with the
# container.
USER pwuser
EXPOSE 8080
CMD ["node", "apps/agent/dist/serve-container.js"]

# ---------------------------------------------------------------------------
# worker — one job, then exit
# ---------------------------------------------------------------------------
FROM base AS worker
COPY --from=runtime-deps /app/node_modules ./node_modules
COPY --from=runtime-deps /app/package.json ./package.json
COPY --from=build /app/packages/core/dist ./packages/core/dist
COPY --from=build /app/packages/core/package.json ./packages/core/package.json
COPY --from=build /app/packages/intelligence/dist ./packages/intelligence/dist
COPY --from=build /app/packages/intelligence/package.json ./packages/intelligence/package.json
COPY --from=build /app/apps/agent/dist ./apps/agent/dist
COPY --from=build /app/apps/agent/package.json ./apps/agent/package.json
COPY --from=model /app/models ./models

ENV SHIPCHECK_MODEL_PATH=/app/models \
    SHIPCHECK_BROWSER_CHANNEL=chromium \
    SHIPCHECK_HEADLESS=true \
    SHIPCHECK_EVIDENCE_TRUST=unknown \
    SHIPCHECK_TMPDIR=/tmp \
    SHIPCHECK_JOB_FILE=- \
    SHIPCHECK_RESULT_FILE=- \
    LOG_LEVEL=info
USER pwuser
# No port and no server: a Cloud Run Job runs this to completion.
CMD ["node", "apps/agent/dist/worker-main.js"]
