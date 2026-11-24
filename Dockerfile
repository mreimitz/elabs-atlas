# syntax=docker/dockerfile:1
# Pin the multi-platform Node 22 image manifest; update it deliberately with validation.
FROM node:22-bookworm-slim@sha256:43ac6c60b8f89723f746e8a92ce91abd5017e627ce1ddfe4238355d3a30b772c AS build
WORKDIR /app
ENV NODE_OPTIONS=--max-old-space-size=4096
RUN corepack enable
COPY package.json pnpm-lock.yaml ./
COPY patches/ ./patches/
RUN pnpm install --frozen-lockfile
COPY index.html tsconfig.json ./
COPY schema/arch-diagram.v1.schema.json schema/managed-api.v1.json schema/organization-pack.v1.json ./schema/
COPY scripts/build-managed.mjs scripts/build-managed-engine.mjs scripts/build-viewer.mjs ./scripts/
COPY scripts/managed-release-sources.mjs ./scripts/
COPY server/authoring-guidance.mjs server/catalog-core.mjs server/catalog-hierarchy.mjs server/compose-edits.mjs server/tables-and-keys-erd.mjs ./server/
COPY server/organization-pack.mjs server/organization-pack-plugin.mjs server/pack-catalog-files.mjs server/organization-pack-starters.mjs server/organization-pack-decorations.mjs ./server/
COPY server/managed/ ./server/managed/
COPY src/ ./src/
# DG-103: release content, the catalog sources and the starters (never other workspace files).
COPY catalog/*.yaml catalog/.folders.yaml ./catalog/
COPY catalog/parts/ ./catalog/parts/
COPY workspace/starters/ ./workspace/starters/
# DG-109: the base starter Examples and Templates (YAML, plus the Markdown
# document templates of DG-140; .dockerignore), layered with the active pack's
# starters folder (COPY pack/ below) and staged as starter-content/ for the seed
# in server/managed/starter-seed.mjs. The base has no Components; a pack may add them.
COPY workspace/examples/ ./workspace/examples/
COPY workspace/templates/ ./workspace/templates/
COPY public/icons/ ./public/icons/
# The organization packs (docs/organization-pack.md; .dockerignore keeps each pack's
# split/ working folder out). ATLAS_PACK chooses one (--build-arg ATLAS_PACK=<id>);
# unset or empty, the loader's default rule applies. `pnpm image:*` passes the host-resolved
# pack id as ATLAS_PACK: it selects the bundled pack here and is the org.atlas.pack label below.
COPY pack/ ./pack/
ARG ATLAS_PACK=
RUN pnpm build:managed
# Explicit runtime allowlist (RUNTIME_ALLOWLIST and RUNTIME_DEPENDENCIES in
# scripts/build-managed.mjs): managed build, private content engine, managed
# server modules and migrations, API contract, and the production closure of
# the server's runtime packages. No sources, tests, package manager files or
# dev dependencies.
RUN node scripts/build-managed.mjs --stage-runtime /runtime

# Operations tree for the atlas-ops image (OPS_SCRIPTS, OPS_DATA_FILES and
# OPS_DEPENDENCIES in scripts/build-managed.mjs): the operator CLIs, the
# managed modules they import (the backup export included, the development
# identity provider never), the private content engine of the same build,
# the migrations, the database grant files and the production closure of
# the same runtime packages. Built only for `--target ops`.
FROM build AS ops-build
COPY scripts/admin-managed.mjs scripts/backup-managed.mjs scripts/backup-nightly.mjs scripts/db-roles-managed.mjs ./scripts/
COPY scripts/export-managed.mjs scripts/import-managed.mjs scripts/managed-output.mjs scripts/migrate-managed.mjs ./scripts/
COPY infra/azure/sql/ ./infra/azure/sql/
RUN node scripts/build-managed.mjs --stage-ops /ops

# atlas-ops: the image of every Container Apps job (atlas-db-roles,
# atlas-db-roles-init, atlas-migrate, atlas-backup, atlas-admin). Each job
# names the CLI it runs; git and the OpenSSH client serve the nightly backup.
FROM node:22-bookworm-slim@sha256:43ac6c60b8f89723f746e8a92ce91abd5017e627ce1ddfe4238355d3a30b772c AS ops
RUN apt-get update \
  && apt-get install --yes --no-install-recommends git openssh-client \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production
# Root-owned (COPY default) so the unprivileged user cannot modify it.
COPY --from=ops-build /ops/ ./
# Contract A4 labels (DG-389). `pnpm image:*` passes the real values from
# scripts/release/version.mjs; a build without these arguments (the registry task
# until DG-391) carries the placeholders below, never an empty label.
ARG ATLAS_VERSION=
ARG ATLAS_BUILD=
ARG ATLAS_COMMIT=
ARG ATLAS_CREATED=
ARG ATLAS_SOURCE=
ARG ATLAS_SCHEMA=
ARG ATLAS_PACK_CONTRACT=
ARG ATLAS_PACK=
LABEL org.opencontainers.image.version="${ATLAS_VERSION:-0.0.0-unreleased}" \
      org.opencontainers.image.revision="${ATLAS_COMMIT:-unknown}" \
      org.opencontainers.image.created="${ATLAS_CREATED:-1970-01-01T00:00:00Z}" \
      org.opencontainers.image.source="${ATLAS_SOURCE:-unknown}" \
      org.atlas.build="${ATLAS_BUILD:-unreleased}" \
      org.atlas.pack-contract="${ATLAS_PACK_CONTRACT:-unknown}" \
      org.atlas.schema="${ATLAS_SCHEMA:-unknown}" \
      org.atlas.pack="${ATLAS_PACK:-unknown}"
USER node
CMD ["node", "-e", "console.error('atlas-ops runs one operator CLI per job, for example: node scripts/migrate-managed.mjs');process.exit(2)"]

# The runtime stays the last stage and the default target: pnpm image:managed
# builds it, and the release workflow checks that it is what was smoke-tested.
FROM node:22-bookworm-slim@sha256:43ac6c60b8f89723f746e8a92ce91abd5017e627ce1ddfe4238355d3a30b772c AS runtime
WORKDIR /app
ENV NODE_ENV=production ATLAS_HOST=0.0.0.0 PORT=8080 ATLAS_DIST_DIR=/app/dist
# Root-owned (COPY default) so the unprivileged runtime user cannot modify it.
COPY --from=build /runtime/ ./
# Contract A4 labels (DG-389). `pnpm image:*` passes the real values from
# scripts/release/version.mjs; a build without these arguments (the registry task
# until DG-391) carries the placeholders below, never an empty label.
ARG ATLAS_VERSION=
ARG ATLAS_BUILD=
ARG ATLAS_COMMIT=
ARG ATLAS_CREATED=
ARG ATLAS_SOURCE=
ARG ATLAS_SCHEMA=
ARG ATLAS_PACK_CONTRACT=
ARG ATLAS_PACK=
LABEL org.opencontainers.image.version="${ATLAS_VERSION:-0.0.0-unreleased}" \
      org.opencontainers.image.revision="${ATLAS_COMMIT:-unknown}" \
      org.opencontainers.image.created="${ATLAS_CREATED:-1970-01-01T00:00:00Z}" \
      org.opencontainers.image.source="${ATLAS_SOURCE:-unknown}" \
      org.atlas.build="${ATLAS_BUILD:-unreleased}" \
      org.atlas.pack-contract="${ATLAS_PACK_CONTRACT:-unknown}" \
      org.atlas.schema="${ATLAS_SCHEMA:-unknown}" \
      org.atlas.pack="${ATLAS_PACK:-unknown}"
# The app reads these (server/managed/config.mjs); an empty value means unset, so the
# placeholders above never become the reported version.
ENV ATLAS_VERSION=${ATLAS_VERSION} ATLAS_BUILD=${ATLAS_BUILD} ATLAS_COMMIT=${ATLAS_COMMIT}
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD ["node", "--input-type=module", "-e", "const r=await fetch('http://127.0.0.1:'+process.env.PORT+'/health/live',{signal:AbortSignal.timeout(4000)});process.exit(r.status===200?0:1)"]
CMD ["node", "server/managed/start.mjs"]
