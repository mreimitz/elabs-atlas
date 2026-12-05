#!/bin/sh
# Part of the reference for deploying already-published Atlas images to your
# own installation; Atlas's release never runs it (a release only builds,
# checks and publishes images; see Atlas's docs/release-artifacts.md).
#
# The certificate step of deploy/compose (contract C4, DG-393). Runs as root in the postgres
# image with the volume `tls` at /tls and no network, on every `docker compose up`. It creates
# once, and never replaces: a private CA, a certificate for the host `db` signed by it (ten
# years), and the pg_hba.conf that admits network connections only over TLS. The CA key is
# discarded: nothing else is ever signed with it. To renew, remove the volume `tls`.
#
#   postgres/  uid 999 (postgres): server.crt, server.key, pg_hba.conf
#   client/    readable by all: ca.crt, which every client verifies the database against
set -eu
umask 077
T=/tls
mkdir -p "$T/postgres" "$T/client"
if [ ! -s "$T/client/ca.crt" ] || [ ! -s "$T/postgres/server.crt" ] || [ ! -s "$T/postgres/server.key" ]; then
  work=$(mktemp -d)
  openssl req -x509 -new -noenc -newkey ec -pkeyopt ec_paramgen_curve:P-256 \
    -days 3650 -subj "/CN=Atlas edition database CA" \
    -addext "basicConstraints=critical,CA:TRUE" \
    -addext "keyUsage=critical,keyCertSign,cRLSign" \
    -keyout "$work/ca.key" -out "$work/ca.crt" 2>/dev/null
  openssl req -new -noenc -newkey ec -pkeyopt ec_paramgen_curve:P-256 \
    -subj "/CN=db" -keyout "$work/server.key" -out "$work/server.csr" 2>/dev/null
  printf '%s\n' "subjectAltName=DNS:db" "basicConstraints=critical,CA:FALSE" \
    "keyUsage=critical,digitalSignature" "extendedKeyUsage=serverAuth" > "$work/server.ext"
  openssl x509 -req -in "$work/server.csr" -CA "$work/ca.crt" -CAkey "$work/ca.key" \
    -CAcreateserial -days 3650 -extfile "$work/server.ext" -out "$work/server.crt" 2>/dev/null
  mv "$work/server.crt" "$work/server.key" "$T/postgres/"
  mv "$work/ca.crt" "$T/client/"
  rm -rf "$work"
fi
cat > "$T/postgres/pg_hba.conf" <<'HBA'
# Written by deploy/compose/init-tls.sh. The local socket serves the image's own
# initialization and health check inside the container; the network only over TLS.
local   all  all                trust
hostssl all  all  0.0.0.0/0     scram-sha-256
hostssl all  all  ::/0          scram-sha-256
HBA
chown -R 999:999 "$T/postgres" && chmod 700 "$T/postgres"
chmod 600 "$T/postgres/server.key" && chmod 644 "$T/postgres/server.crt" "$T/postgres/pg_hba.conf"
chmod 755 "$T" "$T/client" && chmod 444 "$T/client/ca.crt"
echo '{"tls":"ready"}'
