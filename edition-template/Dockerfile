# The edition image (contract C3, DG-393). Build it with ./build.sh: it reads every argument
# below from atlas.edition.json, the pack and the builder (`atlas edition args`), and this
# build refuses an argument that differs from them. The build context holds only this file,
# .dockerignore, atlas.edition.json and pack/<id>/; no Atlas source.
#   ATLAS_BUILDER   atlas.builder: the atlas-builder image by digest
#   ATLAS_RUNTIME   atlas.runtime: the runtime base by digest, as `atlas version` prints it
#   LABEL_*         the labels of contracts A4 and C3, see the runtime stage
#   ATLAS_BUILDER_LOCAL  set by build.sh only for a local builder; an edge builder needs it
# No `# syntax=` line: Docker's built-in Dockerfile frontend builds this file, so nothing is
# pulled besides the two pinned base images.
ARG ATLAS_BUILDER
ARG ATLAS_RUNTIME

FROM ${ATLAS_BUILDER} AS build
COPY atlas.edition.json /edition/
COPY pack/ /edition/pack/
COPY pack/ ./pack/
# Step 1 of contract C5, then the build of the pack the declaration names.
RUN atlas pack check --edition /edition
RUN atlas build --edition /edition --out /out/runtime
# Declared after the build, so a new build time does not repeat it. --in-build: this builder
# is the Atlas release atlas.edition.json names, and every argument equals what it says.
ARG ATLAS_BUILDER
ARG ATLAS_RUNTIME
ARG LABEL_VERSION
ARG LABEL_REVISION
ARG LABEL_CREATED
ARG LABEL_SOURCE
ARG LABEL_BUILD
ARG LABEL_PACK_CONTRACT
ARG LABEL_SCHEMA
ARG LABEL_PACK
ARG LABEL_EDITION
ARG LABEL_EDITION_VERSION
ARG LABEL_EDITION_ATLAS_RANGE
ARG ATLAS_BUILDER_LOCAL
RUN atlas pack check --edition /edition --in-build

# The runtime, as the core's runtime stage: the staged files, root-owned, run as node.
FROM ${ATLAS_RUNTIME} AS runtime
WORKDIR /app
ENV NODE_ENV=production ATLAS_HOST=0.0.0.0 PORT=8080 ATLAS_DIST_DIR=/app/dist
# Root-owned so the unprivileged runtime user cannot modify it (the builder ran as node).
COPY --from=build --chown=0:0 /out/runtime/ ./
ARG LABEL_VERSION
ARG LABEL_REVISION
ARG LABEL_CREATED
ARG LABEL_SOURCE
ARG LABEL_BUILD
ARG LABEL_PACK_CONTRACT
ARG LABEL_SCHEMA
ARG LABEL_PACK
ARG LABEL_EDITION
ARG LABEL_EDITION_VERSION
ARG LABEL_EDITION_ATLAS_RANGE
# Contract A4 (the Atlas release the builder is) and contract C3 (the edition).
LABEL org.opencontainers.image.version="${LABEL_VERSION}" \
      org.opencontainers.image.revision="${LABEL_REVISION}" \
      org.opencontainers.image.created="${LABEL_CREATED}" \
      org.opencontainers.image.source="${LABEL_SOURCE}" \
      org.atlas.build="${LABEL_BUILD}" \
      org.atlas.pack-contract="${LABEL_PACK_CONTRACT}" \
      org.atlas.schema="${LABEL_SCHEMA}" \
      org.atlas.pack="${LABEL_PACK}" \
      org.atlas.edition="${LABEL_EDITION}" \
      org.atlas.edition.version="${LABEL_EDITION_VERSION}" \
      org.atlas.edition.atlas-range="${LABEL_EDITION_ATLAS_RANGE}"
# The app reads these (GET /api/version), as in the core's runtime image.
ENV ATLAS_VERSION=${LABEL_VERSION} ATLAS_BUILD=${LABEL_BUILD} ATLAS_COMMIT=${LABEL_REVISION}
# And the edition's own id and version, beside the Atlas release (DG-522); the core sets neither.
ENV ATLAS_EDITION=${LABEL_EDITION} ATLAS_EDITION_VERSION=${LABEL_EDITION_VERSION}
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD ["node", "--input-type=module", "-e", "const r=await fetch('http://127.0.0.1:'+process.env.PORT+'/health/live',{signal:AbortSignal.timeout(4000)});process.exit(r.status===200?0:1)"]
CMD ["node", "server/managed/start.mjs"]
