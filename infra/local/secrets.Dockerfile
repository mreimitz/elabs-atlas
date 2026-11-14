# syntax=docker/dockerfile:1
# One-off secrets and certificate step of the local Docker stack (DG-102). Built
# from infra/local; the postgres image already carries OpenSSL.
FROM postgres:16
COPY init-secrets.sh /usr/local/bin/atlas-init-secrets
ENTRYPOINT ["/bin/sh", "/usr/local/bin/atlas-init-secrets"]
