#!/bin/sh
# Secrets step of the local Docker stack (DG-102, compose.yaml). Runs as root in the
# postgres image with the `secrets` volume at /secrets, before anything else, on every
# `docker compose up`. It creates what Key Vault holds on Azure, once, and never
# replaces a value: a new API key pepper would void every personal API key, and a new
# administrator password would no longer match the database.
#
#   values/    root only: the generated values (source of truth)
#   postgres/  uid 999 (postgres): administrator password, TLS certificate and key, pg_hba
#   roles/     uid 1000 (node): db-roles-init and db-grants environment, CA certificate
#   migrate/   uid 1000: migrate environment, CA certificate
#   app/       uid 1000: app environment, CA certificate
#
# Each service mounts only its own directory (compose volume subpath).
set -eu
umask 077
S=/secrets
PG_UID=999
APP_UID=1000
mkdir -p "$S/values" "$S/postgres" "$S/roles" "$S/migrate" "$S/app" "$S/operations"

# URL-unreserved characters only, so values go into postgresql:// URLs unencoded.
generate() { # name, random bytes
  f="$S/values/$1"
  [ -s "$f" ] || openssl rand -base64 "$2" | tr '+/' '-_' | tr -d '=\n' > "$f"
  grep -Eq '^[A-Za-z0-9_-]{43,}$' "$f" || {
    echo "{\"secrets\":\"failed\",\"code\":\"invalid-$1\"}" >&2
    exit 1
  }
}
generate admin-password 48
generate migrator-password 48
generate runtime-password 48
generate backup-password 48
generate cursor-key 32
generate api-key-pepper 32
generate operations-token 32
generate operations-key 32

# A local CA and a server certificate for the host `db`, valid ten years. The CA key
# is discarded: nothing else is ever signed with it.
if [ ! -s "$S/values/ca.crt" ] || [ ! -s "$S/values/server.crt" ] || [ ! -s "$S/values/server.key" ]; then
  work=$(mktemp -d)
  openssl req -x509 -new -noenc -newkey ec -pkeyopt ec_paramgen_curve:P-256 \
    -days 3650 -subj "/CN=Atlas local CA" \
    -addext "basicConstraints=critical,CA:TRUE" \
    -addext "keyUsage=critical,keyCertSign,cRLSign" \
    -keyout "$work/ca.key" -out "$work/ca.crt" 2>/dev/null
  openssl req -new -noenc -newkey ec -pkeyopt ec_paramgen_curve:P-256 \
    -subj "/CN=db" -keyout "$work/server.key" -out "$work/server.csr" 2>/dev/null
  printf '%s\n' "subjectAltName=DNS:db" "basicConstraints=critical,CA:FALSE" \
    "keyUsage=critical,digitalSignature" "extendedKeyUsage=serverAuth" > "$work/server.ext"
  openssl x509 -req -in "$work/server.csr" -CA "$work/ca.crt" -CAkey "$work/ca.key" \
    -CAcreateserial -days 3650 -extfile "$work/server.ext" -out "$work/server.crt" 2>/dev/null
  mv "$work/ca.crt" "$work/server.crt" "$work/server.key" "$S/values/"
  rm -rf "$work"
fi

v() { cat "$S/values/$1"; }

# PostgreSQL: network connections only over TLS, as on Azure (require_secure_transport).
cp "$S/values/admin-password" "$S/postgres/admin-password"
cp "$S/values/server.crt" "$S/values/server.key" "$S/postgres/"
cat > "$S/postgres/pg_hba.conf" <<'HBA'
# Written by the local secrets step (DG-102). The local socket serves the image's
# own initialization and health check inside the container.
local   all  all                trust
hostssl all  all  0.0.0.0/0     scram-sha-256
hostssl all  all  ::/0          scram-sha-256
HBA

write_env() { # directory, content
  printf '%s\n' "$2" > "$S/$1/$1.env.tmp"
  mv "$S/$1/$1.env.tmp" "$S/$1/$1.env"
  cp "$S/values/ca.crt" "$S/$1/ca.crt"
}
write_env roles "ATLAS_DB_ADMIN_URL=postgresql://postgres:$(v admin-password)@db:5432/postgres
ATLAS_DB_MIGRATOR_PASSWORD=$(v migrator-password)
ATLAS_DB_RUNTIME_PASSWORD=$(v runtime-password)
ATLAS_DB_BACKUP_PASSWORD=$(v backup-password)"
write_env migrate "ATLAS_MIGRATION_DATABASE_URL=postgresql://atlas_migrator:$(v migrator-password)@db:5432/atlas"
write_env app "ATLAS_DATABASE_URL=postgresql://atlas_runtime:$(v runtime-password)@db:5432/atlas
ATLAS_CURSOR_KEYS=local:$(v cursor-key)
ATLAS_API_KEY_PEPPER=$(v api-key-pepper)
ATLAS_OPERATIONS_TOKEN=$(v operations-token)"
write_env operations "ATLAS_OPERATIONS_TOKEN=$(v operations-token)
ATLAS_OPERATIONS_KEY=$(v operations-key)
ATLAS_BACKUP_DATABASE_URL=postgresql://atlas_backup:$(v backup-password)@db:5432/atlas
ATLAS_BACKUP_DATABASE_TLS=verify
ATLAS_BACKUP_DATABASE_CA=/run/atlas/ca.crt
ATLAS_BACKUP_TENANT_ID=de000000-0000-4000-8000-000000000000"

chown -R root:root "$S/values" && chmod 700 "$S/values" && chmod 600 "$S/values/"*
chown -R "$PG_UID:$PG_UID" "$S/postgres" && chmod 700 "$S/postgres"
chmod 600 "$S/postgres/admin-password" "$S/postgres/server.key"
chmod 644 "$S/postgres/server.crt" "$S/postgres/pg_hba.conf"
for d in roles migrate app operations; do
  uid="$APP_UID"
  [ "$d" != operations ] || uid=0
  chown -R "$uid:$uid" "$S/$d" && chmod 500 "$S/$d"
  chmod 400 "$S/$d/$d.env" && chmod 444 "$S/$d/ca.crt"
done
chmod 755 "$S"
echo '{"secrets":"ready"}'
