# syntax=docker/dockerfile:1
# Local layer of the Docker Desktop stack (DG-102, compose.yaml): the Azure runtime
# image, unchanged, plus the development identity provider in automatic single-user
# mode. compose.yaml builds `runtime` from the main Dockerfile and passes it in as a
# build context. The fresh-start content (DG-104) is the runtime image's own
# /app/starter-content/ (DG-109).
# Each release also publishes this layer as `atlas-local` (DG-528, owner decision
# 2026-12-03), built on that release's own `atlas` image, for the one-file stack in
# deploy/docker-desktop/compose.yaml. It is the one published image that carries the
# development identity, and it serves only a port published on 127.0.0.1; it is
# never deployed anywhere else.
FROM runtime
# The development provider refuses production; the container flag lets it listen on
# 0.0.0.0 inside the container (compose.yaml publishes the port on 127.0.0.1 only).
ENV NODE_ENV=development ATLAS_DEV_IDENTITY=1 ATLAS_DEV_IDENTITY_CONTAINER=1
# The release name: the runtime image's baked ATLAS_VERSION (empty, so unset, in a
# build without the release arguments). compose.yaml overrides it with `local`.
ENV ATLAS_RELEASE_VERSION=${ATLAS_VERSION}
# Root-owned (COPY default) like the rest of /app; the user stays `node`. The secrets
# script is the one the source stack's secrets image runs; the published stack copies
# it out (to /var/lib/atlas-setup) for a postgres:16 job, since this image has no OpenSSL.
COPY server/managed/dev-identity.mjs ./server/managed/
COPY infra/local/start-local.mjs infra/local/operations-gateway.mjs infra/local/init-secrets.sh ./infra/local/
# A fresh named volume mounted here inherits this ownership (the marker is written as `node`).
USER root
RUN mkdir -p /var/lib/atlas-local /var/lib/atlas-setup && chown node:node /var/lib/atlas-local /var/lib/atlas-setup
USER node
CMD ["node", "infra/local/start-local.mjs"]
