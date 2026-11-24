# syntax=docker/dockerfile:1
# An edition built from atlas-builder (contract A3, DG-390): the build context holds only this
# file, its .dockerignore and pack/<id>/. Minimal on purpose: the edition template of contract C
# ships its own copy with the edition labels. `pnpm builder:parity` builds it.
#   ATLAS_BUILDER       the atlas-builder image (by digest in a release)
#   ATLAS_RUNTIME_BASE  the pinned runtime base `atlas version` prints as runtimeBase
#   ATLAS_PACK          the pack id under pack/
ARG ATLAS_BUILDER
ARG ATLAS_RUNTIME_BASE

FROM ${ATLAS_BUILDER} AS build
ARG ATLAS_PACK
COPY pack/${ATLAS_PACK}/ ./pack/${ATLAS_PACK}/
RUN test -n "${ATLAS_PACK}" && atlas build --pack "${ATLAS_PACK}" --out /out/runtime

FROM ${ATLAS_RUNTIME_BASE} AS runtime
WORKDIR /app
ENV NODE_ENV=production ATLAS_HOST=0.0.0.0 PORT=8080 ATLAS_DIST_DIR=/app/dist
# Root-owned so the unprivileged runtime user cannot modify it (the builder ran as node).
COPY --from=build --chown=0:0 /out/runtime/ ./
USER node
EXPOSE 8080
CMD ["node", "server/managed/start.mjs"]
