# syntax=docker/dockerfile:1
FROM docker:27-cli AS docker-cli
FROM ops
USER root
COPY --from=docker-cli /usr/local/bin/docker /usr/local/bin/docker
COPY --from=docker-cli /usr/local/libexec/docker/cli-plugins/ /usr/local/libexec/docker/cli-plugins/
COPY infra/local/operations/ ./infra/local/operations/
COPY compose.yaml ./compose.yaml
# The checkout's deploy settings give the default update repository
# (infra/local/operations/pack-default.mjs).
COPY deploy/azure/settings.json ./deploy/azure/settings.json
RUN mkdir -p /var/lib/atlas-operations && chmod 700 /var/lib/atlas-operations
# Docker Desktop socket needs root; this isolated service has no host port.
EXPOSE 8091
CMD ["node", "infra/local/operations/server.mjs"]
