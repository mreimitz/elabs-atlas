#!/usr/bin/env bash
# Starts or updates the local Docker stack with real Entra sign-in
# (compose.entra.yaml; docs/managed-server.md, "Local Docker stack with Entra
# sign-in"):
#
#   pnpm local:entra
#
# It checks the five values in .env.entra.local without printing them, creates a
# certificate for localhost with mkcert once (no administrator rights needed; it says
# how to stop the browser warning when this Mac does not trust it), builds the Azure images
# one at a time (Docker Desktop has crashed building them in parallel), starts the
# stack and reports liveness and readiness of https://localhost:<entraPort>.
# ATLAS_ENTRA_ENV_FILE names another settings file (as in compose.entra.yaml).
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
# The stack's Compose project and HTTPS port: the active pack's local settings
# (server/local-settings.mjs; docs/organization-pack.md, "Local ports and Docker names").
while IFS= read -r setting; do export "${setting?}"; done < <(node server/local-settings.mjs --env)

env_file="${ATLAS_ENTRA_ENV_FILE:-.env.entra.local}"
certs=infra/local-entra/certs
origin="https://localhost:${ATLAS_ENTRA_PORT}"
compose=(docker compose -f compose.entra.yaml)

fail() {
  printf '%s\n' "$@" >&2
  exit 1
}

[[ -f "${env_file}" ]] || fail \
  "${env_file} is missing. Create it from the template, fill in the five Entra values, and run pnpm local:entra again:" \
  "  cp infra/local-entra/entra.env.example .env.entra.local"

# The last assignment of a name, without surrounding quotes. Never printed.
value() {
  local line
  line="$(grep -E "^$1=" "${env_file}" | tail -n 1 || true)"
  line="${line#*=}"
  line="${line%$'\r'}"
  if [[ "${line}" =~ ^\"(.*)\"$ || "${line}" =~ ^\'(.*)\'$ ]]; then
    line="${BASH_REMATCH[1]}"
  fi
  printf '%s' "${line}"
}
id='[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}'
placeholder=00000000-0000-0000-0000-000000000000
problems=()
for name in ATLAS_ENTRA_TENANT_ID ATLAS_ENTRA_CLIENT_ID ATLAS_ENTRA_READINESS_OBJECT_ID; do
  v="$(value "${name}")"
  [[ "${v}" =~ ^${id}$ && "${v}" != "${placeholder}" ]] ||
    problems+=("  ${name}: one ID such as 01234567-89ab-cdef-0123-456789abcdef.")
done
v="$(value ATLAS_ENTRA_ELIGIBILITY_GROUP_IDS)"
[[ "${v}" =~ ^${id}(,[[:space:]]*${id})*$ && "${v}" != *"${placeholder}"* ]] ||
  problems+=("  ATLAS_ENTRA_ELIGIBILITY_GROUP_IDS: one or more group object IDs, comma-separated.")
v="$(value ATLAS_ENTRA_CLIENT_SECRET)"
[[ -n "${v}" && "${v}" != replace-with-the-client-secret-value ]] ||
  problems+=("  ATLAS_ENTRA_CLIENT_SECRET: the client secret value of the app registration.")
unset v
((${#problems[@]} == 0)) || fail "${env_file} needs these values:" "${problems[@]}"

if [[ ! -s "${certs}/localhost.pem" || ! -s "${certs}/localhost-key.pem" ]]; then
  command -v mkcert >/dev/null || fail \
    "This stack needs mkcert for its localhost certificate. Install it once, then run pnpm local:entra again:" \
    "  brew install mkcert"
  # No `mkcert -install`: it needs administrator rights (sudo). mkcert creates its
  # local certificate authority itself when it is missing; trusting it is optional.
  mkdir -p "${certs}"
  chmod 700 "${certs}"
  mkcert -cert-file "${certs}/localhost.pem" -key-file "${certs}/localhost-key.pem" localhost
fi
# Whether this Mac trusts the certificate, for the hint at the end. Never fatal.
trusted=yes
if command -v security >/dev/null &&
  ! security verify-cert -q -c "${certs}/localhost.pem" -p ssl -s localhost >/dev/null 2>&1; then
  trusted=no
fi

"${compose[@]}" build runtime-image
"${compose[@]}" build ops-image
"${compose[@]}" build secrets
"${compose[@]}" up -d

# -k: these two probes send nothing secret; the browser checks the certificate.
status() { curl -sk -o /dev/null -w '%{http_code}' --max-time 10 "${origin}$1" || true; }
for _ in $(seq 1 60); do
  [[ "$(status /health/live)" == 200 ]] && break
  sleep 2
done
[[ "$(status /health/live)" == 200 ]] || fail \
  "Atlas did not come up at ${origin}. See: node scripts/local-stack.mjs entra logs atlas proxy"
for _ in $(seq 1 6); do
  ready="$(status /health/ready)"
  [[ "${ready}" == 200 ]] && break
  sleep 5
done
if [[ "${ready}" != 200 ]]; then
  fail "Atlas is running at ${origin}, but not ready (HTTP ${ready}), so sign-in will not work yet." \
    "The app log names what is not ready (its managed-services-composed line):" \
    "  node scripts/local-stack.mjs entra logs atlas | tail -40" \
    "The usual causes are in docs/managed-server.md, \"Local Docker stack with Entra sign-in\"."
fi
account="$(node scripts/pack-value.mjs signIn.accountLabel --allow-placeholder 2>/dev/null || true)"
case "${account}" in "" | *"<"*) account="organization" ;; esac
echo "Atlas is ready: open ${origin} and sign in with your ${account} account."
if [[ "${trusted}" == no ]]; then
  printf '%s\n' "" \
    "Your browser will say the connection is not private, because this Mac does not trust" \
    "the local certificate. That is expected: click Advanced, then Proceed to localhost." \
    "To stop the warning without administrator rights, trust it for your user only" \
    "(macOS asks for your own login password; Chrome and Safari, not Firefox):" \
    "  security add-trusted-cert -r trustRoot -k ~/Library/Keychains/login.keychain-db \"\$(mkcert -CAROOT)/rootCA.pem\""
fi
