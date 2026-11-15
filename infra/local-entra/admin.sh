#!/usr/bin/env bash
# Makes one person Atlas administrator on the local Entra stack (compose.entra.yaml),
# the local counterpart of scripts/deploy/start-admin-bootstrap.sh:
#
#   pnpm local:entra:admin -- --object-id <Entra object ID>
#
# Before: sign in at https://localhost:<entraPort> yourself, and the person to grant (often
# you) must have signed in once. Your session attributes the audit row. The command
# reads your session cookie value (__Host-atlas_session) from a hidden prompt, or from
# standard input when that is not a terminal, never from the arguments, and hands it
# to the admin container in its environment only. It previews the change, asks, and
# applies exactly the previewed plan. Sign out of Atlas afterwards, which revokes the
# session token the command used.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
# The stack's Compose project and HTTPS port: the active pack's local settings
# (server/local-settings.mjs; docs/organization-pack.md, "Local ports and Docker names").
while IFS= read -r setting; do export "${setting?}"; done < <(node server/local-settings.mjs --env)
origin="https://localhost:${ATLAS_ENTRA_PORT}"

compose=(docker compose -f compose.entra.yaml)
fail() {
  printf '%s\n' "$@" >&2
  exit 1
}
usage() {
  echo "Usage: pnpm local:entra:admin -- --object-id <Entra object ID of the person to grant>" >&2
  exit 2
}

object_id=""
while (($# > 0)); do
  case "$1" in
    --) shift ;;
    --object-id)
      (($# >= 2)) || usage
      object_id="$2"
      shift 2
      ;;
    *) usage ;;
  esac
done
object_id="$(printf '%s' "${object_id}" | tr 'A-F' 'a-f')"
[[ "${object_id}" =~ ^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$ ]] || usage

"${compose[@]}" ps --status running --services 2>/dev/null | grep -qx atlas ||
  fail "The local Entra stack is not running. Start it with pnpm local:entra, then sign in at ${origin}."

if [[ -t 0 ]]; then
  read -rsp "Your session cookie value (__Host-atlas_session for ${origin}, from the browser's developer tools): " token
  echo
else
  IFS= read -r token || true
fi
token="${token//[[:space:]]/}"
[[ "${token}" =~ ^[A-Za-z0-9_-]{43}$ ]] ||
  fail "That is not a session cookie value (43 letters, digits, - and _)."
export ATLAS_ADMIN_SESSION_TOKEN="${token}"
unset token

# -e NAME without a value: Docker copies it from this environment, not the arguments.
run_admin() {
  "${compose[@]}" run --rm --no-deps -T -e ATLAS_ADMIN_SESSION_TOKEN admin "$@"
}

preview="$(run_admin --object-id "${object_id}")"
printf '%s\n' "${preview}"
grep -qx "Nothing was written and nothing would change." <<<"${preview}" && exit 0
digest="$(sed -n 's/^Plan digest: //p' <<<"${preview}")"
[[ "${digest}" =~ ^sha256: ]] || fail "The preview did not return a plan digest."

[[ -r /dev/tty ]] || fail "Run this in a terminal to confirm the change."
read -rp "Apply exactly this plan? [y/N] " answer </dev/tty
[[ "${answer}" =~ ^[yY]$ ]] || fail "Nothing was written."
run_admin --object-id "${object_id}" --expect-plan "${digest}"
echo "Done. Sign out of Atlas at ${origin} now: that revokes the session token this command used."
