# syntax=docker/dockerfile:1
# Local layer of the Docker Desktop stack (DG-102, compose.yaml): the Azure runtime
# image, unchanged, plus the development identity provider in automatic single-user
# mode. compose.yaml builds `runtime` from the main Dockerfile and passes it in as a
# build context. The fresh-start content (DG-104) is the runtime image's own
# /app/starter-content/ (DG-109). Never pushed or deployed.
FROM runtime
# The development provider refuses production; the container flag lets it listen on
# 0.0.0.0 inside the container (compose.yaml publishes the port on 127.0.0.1 only).
ENV NODE_ENV=development ATLAS_DEV_IDENTITY=1 ATLAS_DEV_IDENTITY_CONTAINER=1
# Root-owned (COPY default) like the rest of /app; the user stays `node`.
COPY server/managed/dev-identity.mjs ./server/managed/
COPY infra/local/start-local.mjs infra/local/operations-gateway.mjs ./infra/local/
# A fresh named volume mounted here inherits this ownership (the marker is written as `node`).
USER root
RUN mkdir -p /var/lib/atlas-local && chown node:node /var/lib/atlas-local
USER node
CMD ["node", "infra/local/start-local.mjs"]
