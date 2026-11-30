#!/bin/sh
# Step 5 of contract C5 for the target compose (DG-393): the deploy kit. Rolls the edition out
# by digest on this machine: sets EDITION_IMAGE in the env file Docker Compose reads to the
# digest, brings the stack up (its jobs migrate before the app starts), then checks that the
# app runs that digest and answers /api/version and /health/ready. Needs Docker and curl; no
# GitHub, no cloud account.
#
#   deploy/compose/deploy.sh [<image>@sha256:<digest>] [docker compose up options]
#
# The digest defaults to the one push.sh recorded (.atlas-release/digest of the template). A
# tag is refused: deployments pin the digest (contract C6). The env file is ATLAS_ENV_FILE,
# default .env beside this script; settings.json names only the target and holds no address.
# Only its EDITION_IMAGE line changes, replaced in one step (the file is rewritten, mode 600,
# owned by the caller; CRLF lines stay CRLF; a symbolic link is refused); the previous value is
# printed, and a failed rollout says how to roll it back.
# The last line printed is the digest. Exit 0 rolled out; 1 a failed step (docker compose up,
# the image check, the port, a request); 2 wrong usage: no digest, not a digest, no env file,
# an env file that is a symbolic link or without exactly one EDITION_IMAGE line, or no curl.
set -eu
caller=$PWD
cd "$(dirname "$0")"
usage() {
  echo "deploy.sh: $1" >&2
  exit 2
}

if [ $# -gt 0 ] && [ "${1#-}" = "$1" ]; then
  digest=$1
  shift
elif [ -s ../../.atlas-release/digest ]; then
  digest=$(cat ../../.atlas-release/digest)
else
  usage 'no digest: pass <image>@sha256:<digest>, or run ./push.sh first (it records the digest in .atlas-release/digest)'
fi
# <image>@sha256:<64 hex>, and nothing else.
is_digest() {
  case $1 in
    "" | *[!A-Za-z0-9._/:@-]* | *@*@* | @*) return 1 ;;
    *@sha256:*) ;;
    *) return 1 ;;
  esac
  hex=${1##*@sha256:}
  case $hex in
    *[!0-9a-f]*) return 1 ;;
  esac
  [ ${#hex} -eq 64 ]
}
if ! is_digest "$digest"; then
  case $digest in
    *[!A-Za-z0-9._/:@-]* | *@*@* | @* | *@sha256:*) usage "\"$digest\" is not <image>@sha256:<64 hex>" ;;
    *) usage "\"$digest\" is not a digest: deployments pin <image>@sha256:<64 hex>, never a tag" ;;
  esac
fi

# ATLAS_ENV_FILE is taken from where the script was started; the default from this folder.
env_file=${ATLAS_ENV_FILE:-}
case $env_file in
  "") env_file=.env ;;
  /*) ;;
  *) env_file=$caller/$env_file ;;
esac
# The env file is replaced by a new file (see below); a link would be replaced, not followed.
[ ! -L "$env_file" ] || usage "$env_file is a symbolic link; point ATLAS_ENV_FILE at the file itself"
[ -f "$env_file" ] || usage "no env file at $env_file: copy env.example there and fill it in, or set ATLAS_ENV_FILE"
lines=$(grep -c '^EDITION_IMAGE=' "$env_file" || true)
[ "$lines" = 1 ] || usage "$env_file has $lines EDITION_IMAGE lines; keep exactly one"
command -v curl >/dev/null 2>&1 || usage 'curl not found; the checks after the rollout need it'

# An env file with CRLF lines keeps them: the value ends before a carriage return.
cr=$(printf '\r')
previous=$(sed -n 's/^EDITION_IMAGE=//p' "$env_file" | tr -d '\r')
echo "deploy.sh: EDITION_IMAGE was $previous" >&2
# A temporary file beside the env file, renamed over it: the env file is never half written.
next=$(mktemp "$(dirname "$env_file")/.env.deploy.XXXXXX")
trap 'rm -f "$next"' EXIT
trap 'exit 1' HUP INT TERM
sed "s|^EDITION_IMAGE=[^$cr]*|EDITION_IMAGE=$digest|" "$env_file" >"$next"
mv "$next" "$env_file"
echo "deploy.sh: EDITION_IMAGE is now $digest" >&2

# The env file's image, project and port, not the calling shell's, are what Docker Compose
# starts: the shell's values would win over the file's. Other ATLAS_* values of the shell still
# win, as with any docker compose up.
unset EDITION_IMAGE COMPOSE_PROJECT_NAME EDITION_PORT
stack() {
  docker compose --env-file "$env_file" -f compose.yaml "$@"
}
if is_digest "$previous"; then
  rollback="$0 $previous"
else
  case $env_file in
    /*) shown=$env_file ;;
    *) shown=$PWD/$env_file ;;
  esac
  rollback="set EDITION_IMAGE=$previous in $shown and run docker compose up --wait"
fi
fail() {
  echo "deploy.sh: step 5, $1 failed (status $2). To roll back: $rollback" >&2
  exit 1
}

stack up --wait "$@" || fail "docker compose up --wait" "$?"
container=$(stack ps -q atlas) || fail "docker compose ps atlas" "$?"
running=$(docker inspect --format '{{.Config.Image}}' "$container") || fail "docker inspect of the app" "$?"
if [ "$running" != "$digest" ]; then
  echo "deploy.sh: the app runs $running, not $digest" >&2
  fail "the image check" 1
fi
address=$(stack port atlas 8080) || fail "docker compose port atlas 8080" "$?"
curl -fsS --max-time 10 "http://$address/api/version" || fail "the request to http://$address/api/version" "$?"
echo
curl -fsS --max-time 10 "http://$address/health/ready" || fail "the request to http://$address/health/ready" "$?"
echo
echo "$digest"
