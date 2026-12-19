# syntax=docker/dockerfile:1
# Pin the multi-platform Node 22 image manifest; update it deliberately with validation.
# The pack-independent sources: dependencies and the release sources, no pack. The
# in-tree build (`build`) and the edition build tool (`builder`) both start here.
FROM node:22-bookworm-slim@sha256:43ac6c60b8f89723f746e8a92ce91abd5017e627ce1ddfe4238355d3a30b772c AS source
WORKDIR /app
ENV NODE_OPTIONS=--max-old-space-size=8192
RUN corepack enable
COPY package.json pnpm-lock.yaml ./
COPY patches/ ./patches/
RUN pnpm install --frozen-lockfile
COPY index.html tsconfig.json ./
COPY schema/arch-diagram.v1.schema.json schema/managed-api.v1.json schema/organization-pack.v2.json ./schema/
COPY scripts/build-managed.mjs scripts/build-managed-engine.mjs scripts/build-viewer.mjs ./scripts/
COPY scripts/managed-release-sources.mjs ./scripts/
COPY server/authoring-guidance.mjs server/catalog-core.mjs server/catalog-hierarchy.mjs server/compose-edits.mjs server/tables-and-keys-erd.mjs ./server/
COPY server/font-notices.mjs ./server/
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
COPY public/ ./public/

# The in-tree build: the sources plus every organization pack of the checkout.
FROM source AS build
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
COPY scripts/admin-managed.mjs scripts/backup-managed.mjs scripts/backup-nightly.mjs scripts/backup-table-rows.mjs scripts/convert-charts-managed.mjs scripts/db-roles-managed.mjs ./scripts/
COPY scripts/export-managed.mjs scripts/import-managed.mjs scripts/managed-output.mjs scripts/migrate-managed.mjs ./scripts/
COPY scripts/restore-job.mjs scripts/restore-managed.mjs scripts/restore-table-rows.mjs scripts/restore-test.mjs ./scripts/
# DG-596 M4: the chart formula conversion command.
COPY scripts/convert-chart-formulas.mjs ./scripts/
COPY infra/azure/sql/ ./infra/azure/sql/
RUN node scripts/build-managed.mjs --stage-ops /ops

# The pack test kit's data (test-kit/data.mjs, DG-529): the authoring package's sources (its
# manifest, every source it lists and the served skills) and the core fixtures the kit carries
# (FIXTURE_DATA), staged at /kit-data/<name>/ so the builder carries them under test-kit/data/
# without a docs/ folder or core tests (contract A3). Nothing else of this stage reaches an image.
FROM source AS test-kit-data
COPY mcp/authoring-package.json ./mcp/
COPY mcp/skills/ ./mcp/skills/
COPY docs/illustration-authoring.md ./docs/
COPY schema/illustration-build.v1.json ./schema/
COPY scripts/authoring-package.mjs scripts/authoring-package-launch.mjs scripts/illustration-author.mjs ./scripts/
COPY tests/fixtures/presentations/ ./tests/fixtures/presentations/
COPY src/spec/dialect/__fixtures__/ ./src/spec/dialect/__fixtures__/
COPY scripts/fixtures/kind-baseline/ ./scripts/fixtures/kind-baseline/
COPY scripts/fixtures/layout-baseline/ ./scripts/fixtures/layout-baseline/
COPY scripts/fixtures/layout-quality/ ./scripts/fixtures/layout-quality/
COPY scripts/tests/fixtures/banking-model.json ./scripts/tests/fixtures/
COPY tests/fixtures/stories/ ./tests/fixtures/stories/
COPY tests/fixtures/story-ops/ ./tests/fixtures/story-ops/
COPY tests/fixtures/design/ ./tests/fixtures/design/
# The story player's fixture sources by name (not its screenshot baselines or Vite entries).
COPY tests/fixtures/story-player/box-slide.md tests/fixtures/story-player/canvas-scenes.mjs tests/fixtures/story-player/detail-level-gateway.yaml tests/fixtures/story-player/media-scenes.mjs tests/fixtures/story-player/morph-scenes.md tests/fixtures/story-player/print-plan-parity.json tests/fixtures/story-player/scene-illustration.yaml tests/fixtures/story-player/slide-probe.md tests/fixtures/story-player/slide-scene.mjs tests/fixtures/story-player/stage-scenes.md tests/fixtures/story-player/til-layers-embed.mjs tests/fixtures/story-player/til-layers.yaml ./tests/fixtures/story-player/
COPY tests/story-template-harness/fixtures.mjs ./tests/story-template-harness/
COPY test-kit/data.mjs ./test-kit/
RUN node test-kit/data.mjs /kit-data

# atlas-builder (contract A3, DG-390): the build tool for editions, never deployed.
# The pack-independent sources and every dependency (development ones included),
# the neutral pack every pack layers over, the ops-build inputs (`atlas build --ops`)
# and the `atlas` command. An edition copies its pack to /app/pack/<id>/ and runs
# `atlas build --pack <id> --out /out/runtime` (docs/release-artifacts.md). No .git,
# planning, docs or core tests (.dockerignore). The pack test kit of contract B4
# (/app/test-kit/, the only module a pack check imports) is copied below, with its staged data
# (test-kit/data/) and the authoring package tool its authoringPackage() runs.
FROM source AS builder
# pnpm of the packageManager pin, readable by node and never downloaded again.
ENV COREPACK_HOME=/usr/local/share/corepack COREPACK_ENABLE_NETWORK=0
RUN cp -R /root/.cache/node/corepack /usr/local/share/corepack \
  && chmod -R a+rX /usr/local/share/corepack
COPY pack/neutral/ ./pack/neutral/
COPY test-kit/ ./test-kit/
COPY --from=test-kit-data /kit-data/ ./test-kit/data/
# The authoring package tool of the kit's authoringPackage(); the launcher is the package
# source it names as data (the closure test counts the quoted path).
COPY scripts/authoring-package.mjs scripts/authoring-package-launch.mjs ./scripts/
# The kit's organizationWords() reads the words guard; the file catalog and the dialect v2 and
# story template schemas are there for the kit's schema and catalog checks of a pack.
COPY scripts/check-organization-words.mjs ./scripts/
# The measurement scripts of the kit's layoutHarness(): they import only kit modules and read
# their fixtures from the staged kit data (test-kit/data/kind-baseline, layout-baseline,
# layout-quality and dialect).
COPY scripts/kind-baseline.mjs scripts/layout-baseline.mjs scripts/layout-quality.mjs scripts/acts-measure.mjs ./scripts/
# The catalog curation of the kit's curateCatalog(): the command's regeneration and its settings.
COPY scripts/curate-pack-catalog.mjs scripts/pack-curation.mjs ./scripts/
COPY server/catalog-fs.mjs ./server/
COPY schema/arch-diagram.v2.schema.json schema/story-template.v1.json ./schema/
COPY scripts/admin-managed.mjs scripts/backup-managed.mjs scripts/backup-nightly.mjs scripts/backup-table-rows.mjs scripts/convert-charts-managed.mjs scripts/db-roles-managed.mjs ./scripts/
COPY scripts/export-managed.mjs scripts/import-managed.mjs scripts/managed-output.mjs scripts/migrate-managed.mjs ./scripts/
COPY scripts/restore-job.mjs scripts/restore-managed.mjs scripts/restore-table-rows.mjs scripts/restore-test.mjs ./scripts/
# DG-596 M4: the chart formula conversion command.
COPY scripts/convert-chart-formulas.mjs ./scripts/
COPY infra/azure/sql/ ./infra/azure/sql/
# The atlas command and its imports; the Dockerfile names the runtime base `atlas version` prints.
COPY Dockerfile ./
COPY scripts/atlas.mjs scripts/pack-checks.mjs scripts/register-css-test-loader.mjs scripts/css-test-loader.mjs scripts/pack-check-reporter.mjs ./scripts/
COPY scripts/release/version.mjs ./scripts/release/
# `atlas pack check --edition` and `atlas edition` (DG-393) read the declaration schema at this path.
COPY scripts/edition-check.mjs scripts/edition-image.mjs ./scripts/
COPY edition-template/atlas.edition.schema.json ./edition-template/
# `atlas dev` (scripts/dev-managed.mjs --external-database) and what it imports beyond the
# build: local settings and the viewer plugin of its Vite. illustration-author.mjs is the
# authoring CLI the illustration provenance table names as data (src/illustration/authoring/);
# nothing imports it at runtime, the closure test counts the quoted path. dev-entra-fake.mjs
# is the fake Entra tenant `atlas dev --setup-walk` loads (DG-401); dev-sso-fake.mjs (with the
# saml-certificate.mjs it makes its certificate with) is the fake single sign-on provider
# `atlas dev --sso` loads (DG-399); the runtime image never has them.
COPY scripts/dev-managed.mjs scripts/illustration-author.mjs scripts/dev-entra-fake.mjs scripts/dev-sso-fake.mjs scripts/saml-certificate.mjs ./scripts/
COPY server/local-settings.mjs server/viewer-plugin.mjs ./server/
# The sources and /app itself stay root-owned; node writes only the build outputs, the
# pack folder, the Vite caches of `atlas build` and `atlas dev`, and /out (the default
# /runtime and /ops need root: only root may create a top-level folder).
RUN printf '#!/bin/sh\nexec node /app/scripts/atlas.mjs "$@"\n' > /usr/local/bin/atlas \
  && chmod 755 /usr/local/bin/atlas \
  && mkdir -p /app/pack /app/dist /app/.managed /app/.viewer /app/node_modules/.vite /app/node_modules/.vite-atlas-managed /out \
  && chown node:node /app/pack /app/dist /app/.managed /app/.viewer /app/node_modules/.vite /app/node_modules/.vite-atlas-managed /out
# Contract A4 labels (DG-389), as in the ops and runtime stages; `pnpm image:builder`
# passes org.atlas.pack=neutral, the only pack the builder carries.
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
# `atlas version` reads these without .git; an empty value means unset.
ENV ATLAS_VERSION=${ATLAS_VERSION} ATLAS_BUILD=${ATLAS_BUILD} ATLAS_COMMIT=${ATLAS_COMMIT}
# The builder has no git remote either: `atlas version` prints this source.
ENV ATLAS_SOURCE=${ATLAS_SOURCE}
USER node
CMD ["atlas", "--help"]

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
