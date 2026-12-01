#!/bin/sh
# Step 5 of contract C5 for the target compose (DG-393, DG-402): rolls the edition out by digest
# on this machine. Started by the kit's entry, deploy/deploy.sh compose, which checked
# settings.json; it can also be run on its own. Needs Docker and curl; no GitHub, no cloud
# account.
#
#   deploy/deploy.sh compose [<image>@sha256:<digest>] [docker compose up options]
#
# 1. The candidate: the app's service on the digest (compose service `candidate`, profile
#    rollout), beside the running app, on a port Docker picks on 127.0.0.1. `up --wait` starts
#    the database jobs first, so the migration runs before the candidate starts. The candidate
#    must run the digest, answer /api/version with the release its image's labels name
#    (org.opencontainers.image.version, org.atlas.build, org.opencontainers.image.revision),
#    and answer /health/ready. It is then removed. If any of this fails, or the rollout is
#    interrupted (HUP, INT, TERM), the candidate is removed and the app is not switched: the
#    app keeps running its image and the env file keeps its EDITION_IMAGE. The migration and
#    the grants may already have run, and the render service follows the env file's
#    ATLAS_RENDER_IMAGE, as on every docker compose up.
# 2. The switch: EDITION_IMAGE in the env file becomes the digest, the stack comes up, and the
#    app is checked the same way. A failure here says how to roll back.
#
# The digest defaults to the one push.sh recorded (.atlas-release/digest of the template). A
# tag is refused: deployments pin the digest (contract C6). The env file is ATLAS_ENV_FILE,
# default .env beside this script; settings.json names only the target and holds no address.
# Only its EDITION_IMAGE line changes, replaced in one step (the file is rewritten, mode 600,
# owned by the caller; CRLF lines stay CRLF; a symbolic link is refused); the previous value is
# printed. No value of the env file other than the two images is printed. The env file holds
# the deployment's secrets, so before it is read it is restricted to its owner: a file that
# grants its group or others anything (a plain cp under the usual umask 022 leaves 644) loses
# those bits (chmod go=, so 644 becomes 600) and the script says so on stderr.
# The last line printed is the digest. Exit 0 rolled out; 1 a failed step (the candidate, or
# docker compose up, the image check, the port, a request after the switch); 2 wrong usage: no
# digest, not a digest, no env file, an env file that is a symbolic link, that cannot be
# restricted to its owner, or without exactly one EDITION_IMAGE line, or no curl.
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
[ -f "$env_file" ] || usage "no env file at $env_file: create it from env.example with mode 600 (install -m 600 env.example .env in deploy/compose) and fill it in, or set ATLAS_ENV_FILE"
# Its secrets are its owner's only (DG-64): any group or other bit is removed before it is read.
open_bits=$(find "$env_file" -prune \( -perm -040 -o -perm -020 -o -perm -010 -o -perm -004 -o -perm -002 -o -perm -001 \) -print) ||
  usage "cannot read the mode of $env_file"
if [ -n "$open_bits" ]; then
  chmod go= "$env_file" || usage "$env_file is open to its group or others and could not be restricted; run chmod 600 on it as its owner"
  echo "deploy.sh: $env_file was open to its group or others; now only its owner can read or change it (chmod go=). Rotate its secrets if anyone else could read it." >&2
fi
lines=$(grep -c '^EDITION_IMAGE=' "$env_file" || true)
[ "$lines" = 1 ] || usage "$env_file has $lines EDITION_IMAGE lines; keep exactly one"
command -v curl >/dev/null 2>&1 || usage 'curl not found; the checks after the rollout need it'

# An env file with CRLF lines keeps them: the value ends before a carriage return.
cr=$(printf '\r')
previous=$(sed -n 's/^EDITION_IMAGE=//p' "$env_file" | tr -d '\r')
echo "deploy.sh: EDITION_IMAGE is $previous" >&2

# The env file's project and port, not the calling shell's, are what Docker Compose uses: the
# shell's values would win over the file's. The image is the env file's too, except for the
# candidate, which gets the digest from this shell (it wins over the file). Other ATLAS_*
# values of the shell still win, as with any docker compose up.
unset EDITION_IMAGE COMPOSE_PROJECT_NAME EDITION_PORT
stack() {
  docker compose --env-file "$env_file" -f compose.yaml "$@"
}
candidate() {
  EDITION_IMAGE=$digest docker compose --env-file "$env_file" -f compose.yaml --profile rollout "$@"
}

# check <service> <how>: the service runs the digest and answers the release and readiness.
check() {
  container=$($2 ps -q "$1") || {
    why="docker compose ps $1 (status $?)"
    return 1
  }
  running=$(docker inspect --format '{{.Config.Image}}' "$container") || {
    why="docker inspect of $1 (status $?)"
    return 1
  }
  if [ "$running" != "$digest" ]; then
    why="the image check: $1 runs $running, not $digest"
    return 1
  fi
  address=$($2 port "$1" 8080) || {
    why="docker compose port $1 8080 (status $?)"
    return 1
  }
  answer=$(curl -fsS --max-time 10 "http://$address/api/version") || {
    why="the request to http://$address/api/version (status $?)"
    return 1
  }
  case $answer in
    *"$release"*) ;;
    *)
      why="the version check: $1 answered $answer, not $release"
      return 1
      ;;
  esac
  ready=$(curl -fsS --max-time 10 "http://$address/health/ready") || {
    why="the request to http://$address/health/ready (status $?)"
    return 1
  }
  echo "deploy.sh: $1 runs $digest, answers $answer and $ready" >&2
}

# 1. The candidate.
not_switched() {
  candidate rm -fsv candidate >/dev/null 2>&1 || true
  echo "deploy.sh: step 5, $1. The app was not switched: it still runs $previous, and the env file is unchanged." >&2
  exit 1
}
# Interrupted before the switch: the candidate goes, the app and the env file stay. The
# switch below sets its own traps.
trap 'not_switched "the rollout was interrupted"' HUP INT TERM
candidate up --wait "$@" candidate || not_switched "the candidate's docker compose up --wait failed (status $?)"
# The release the digest's labels name, as /api/version answers it (compact JSON): three
# non-empty labels of plain characters, so the expected answer needs no JSON escape.
labels=$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.version"}} {{index .Config.Labels "org.atlas.build"}} {{index .Config.Labels "org.opencontainers.image.revision"}}' "$digest") ||
  not_switched "docker image inspect of $digest failed (status $?)"
printf '%s\n' "$labels" | grep -Eqx '[A-Za-z0-9._+:-]+ [A-Za-z0-9._+:-]+ [A-Za-z0-9._+:-]+' ||
  not_switched "the labels of $digest (version, build, revision) are missing or not plain: \"$labels\""
release=$(printf '%s\n' "$labels" | sed 's/^\([^ ]*\) \([^ ]*\) \([^ ]*\)$/"release":{"version":"\1","build":"\2","commit":"\3"}/')
check candidate candidate || not_switched "the candidate failed at $why"
candidate rm -fsv candidate >/dev/null || not_switched "removing the checked candidate failed (status $?)"

# 2. The switch. A temporary file beside the env file, renamed over it: the env file is never
# half written.
next=$(mktemp "$(dirname "$env_file")/.env.deploy.XXXXXX")
trap 'rm -f "$next"' EXIT
trap 'exit 1' HUP INT TERM
sed "s|^EDITION_IMAGE=[^$cr]*|EDITION_IMAGE=$digest|" "$env_file" >"$next"
mv "$next" "$env_file"
echo "deploy.sh: EDITION_IMAGE is now $digest (was $previous)" >&2

if is_digest "$previous"; then
  rollback="$(cd .. && pwd)/deploy.sh compose $previous"
else
  case $env_file in
    /*) shown=$env_file ;;
    *) shown=$PWD/$env_file ;;
  esac
  rollback="set EDITION_IMAGE=$previous in $shown and run docker compose up --wait"
fi
fail() {
  echo "deploy.sh: step 5, $1 failed after the switch. To roll back: $rollback" >&2
  exit 1
}
stack up --wait "$@" || fail "docker compose up --wait (status $?)"
check atlas stack || fail "$why"
echo "$digest"
