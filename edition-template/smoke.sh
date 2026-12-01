#!/bin/sh
# Step 3 of contract C5 (DG-393): start the edition image just built with deploy/compose, as a
# throwaway stack of its own, and ask it for readiness. Needs Docker and curl only: no GitHub,
# no registry, no cloud account.
#
#   ./smoke.sh [<image>:<tag>] [docker compose up options]     for example: ./smoke.sh --pull never
#
# The tag defaults to the one build.sh recorded (.atlas-release/tag). The stack reads the env
# file of deploy/compose (ATLAS_ENV_FILE, default deploy/compose/.env) with EDITION_IMAGE set to
# the tag, runs `docker compose -f deploy/compose/compose.yaml up --wait` under its own project
# (ATLAS_SMOKE_PROJECT, default <the deployment's project>-smoke; it must end in -smoke, and
# -p or --project-name among the options is refused), then requests /health/ready on
# the port it published. ATLAS_SMOKE_PORT publishes it on another port than EDITION_PORT, for a
# machine where the deployment itself runs. The stack and its volumes are removed afterwards,
# pass or fail; the deployment's own project is never touched.
#
# On success the tag is written to .atlas-release/ready for step 4 (push.sh) and printed as the
# last line. Exit 0 ready; 1 a failed step (docker compose up, the port, the smoke request);
# 2 wrong usage: no tag, a tag not of contract C6, no env file, no curl, a smoke project that
# is the deployment's own or does not end in -smoke, or a project option among the options.
set -eu
caller=$PWD
cd "$(dirname "$0")"
usage() {
  echo "smoke.sh: $1" >&2
  exit 2
}

ready=.atlas-release/ready
rm -f "$ready"
if [ $# -gt 0 ] && [ "${1#-}" = "$1" ]; then
  tag=$1
  shift
elif [ -s .atlas-release/tag ]; then
  tag=$(cat .atlas-release/tag)
else
  usage 'no tag: pass <image>:<tag>, or run ./build.sh first (it records the tag in .atlas-release/tag)'
fi
# The project is this script's to choose: the stack it names is removed with its volumes.
for option in "$@"; do
  case $option in
    -p | -p* | --project-name | --project-name=*) usage "$option: the smoke project is set by ATLAS_SMOKE_PROJECT, not by a docker compose option" ;;
  esac
done
# Contract C6: <image>:<edition version>-atlas<atlas version>, never a digest.
case $tag in
  "" | *[!A-Za-z0-9._/:-]*) usage "\"$tag\" is not an image tag (letters, digits, . _ / : - only)" ;;
esac
case ${tag##*/} in
  *:[0-9]*.[0-9]*.[0-9]*-atlas[0-9]*.[0-9]*.[0-9]*) ;;
  *) usage "\"$tag\" is not a tag of contract C6, <image>:<edition version>-atlas<atlas version>" ;;
esac

# ATLAS_ENV_FILE is taken from where the script was started; the default from this folder.
env_file=${ATLAS_ENV_FILE:-}
case $env_file in
  "") env_file=deploy/compose/.env ;;
  /*) ;;
  *) env_file=$caller/$env_file ;;
esac
[ -f "$env_file" ] || usage "no env file at $env_file: create it from env.example with mode 600 (install -m 600 env.example .env in deploy/compose) and fill it in, or set ATLAS_ENV_FILE"
command -v curl >/dev/null 2>&1 || usage 'curl not found; the smoke request needs it'

# A project name as Docker Compose reads it: blanks and a carriage return removed, a quoted
# value up to its closing quote, an unquoted one up to a comment, lower case.
name_of() {
  printf '%s' "$1" | tr -d '\r' | sed 's/^[[:space:]]*//; s/[[:space:]]*$//' | {
    IFS= read -r value || true
    case $value in
      \"*)
        value=${value#?}
        value=${value%%\"*}
        ;;
      \'*)
        value=${value#?}
        value=${value%%\'*}
        ;;
      *) value=$(printf '%s' "$value" | sed 's/[[:space:]]#.*$//; s/[[:space:]]*$//') ;;
    esac
    printf '%s' "$value" | tr '[:upper:]' '[:lower:]'
  }
}
# The deployment's project: the env file's COMPOSE_PROJECT_NAME, else compose.yaml's default
# atlas-edition (deploy.sh starts it so); a COMPOSE_PROJECT_NAME in the shell names the one a
# `docker compose up` from this shell starts. The smoke stack ends with down -v, so it takes
# neither.
# A line may start with export, and take : for =.
from_file=$(name_of "$(sed -nE 's/^[[:space:]]*(export[[:space:]]+)?COMPOSE_PROJECT_NAME[[:space:]]*[=:]//p' "$env_file" | tail -n 1)")
from_file=${from_file:-atlas-edition}
from_shell=$(name_of "${COMPOSE_PROJECT_NAME:-}")
project=${ATLAS_SMOKE_PROJECT:-${from_shell:-$from_file}-smoke}
checked=$(name_of "$project")
if [ "$checked" = "$from_file" ] || [ "$checked" = "$from_shell" ]; then
  usage "the smoke project $project is the deployment's own project; the smoke stack is removed afterwards with its volumes, so set ATLAS_SMOKE_PROJECT to another name"
fi
case $checked in
  *-smoke) ;;
  *) usage "the smoke project $project does not end in -smoke; the smoke stack is removed afterwards with its volumes, so ATLAS_SMOKE_PROJECT must end in -smoke" ;;
esac

# The shell's values win over the env file's: the image under test, and the port if given.
export EDITION_IMAGE="$tag"
if [ -n "${ATLAS_SMOKE_PORT:-}" ]; then export EDITION_PORT="$ATLAS_SMOKE_PORT"; fi
stack() {
  docker compose -p "$project" --env-file "$env_file" -f deploy/compose/compose.yaml "$@"
}
fail() {
  echo "smoke.sh: $1 failed (status $2); $tag is not shown ready" >&2
  stack ps -a >&2 || true
  stack logs --no-color --tail 50 atlas >&2 || true
  exit 1
}
trap 'stack down -v --remove-orphans >/dev/null 2>&1 || true' EXIT
trap 'exit 1' HUP INT TERM

stack up --wait "$@" || fail "step 3, docker compose up --wait" "$?"
address=$(stack port atlas 8080) || fail "docker compose port atlas 8080" "$?"
curl -fsS --max-time 10 "http://$address/health/ready" || fail "the smoke request to http://$address/health/ready" "$?"
echo
mkdir -p .atlas-release
printf '%s\n' "$tag" >"$ready"
echo "$tag"
