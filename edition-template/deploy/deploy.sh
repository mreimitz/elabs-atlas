#!/bin/sh
# Reference for deploying already-published Atlas images to your own
# installation; Atlas's release never runs it (a release only builds, checks
# and publishes images; see Atlas's docs/release-artifacts.md).
#
# The deploy kit (contract C5 step 5, DG-402): one command for every target.
#
#   deploy/deploy.sh <target> [<image>@sha256:<digest>] [target options]
#
# <target> is a folder of deploy/ (contract C4): compose (Docker Compose on one machine) or
# azure (Azure Container Apps through the registry's release task). The folder holds
# settings.json, whose "target" must be the folder's name, and the target's own deploy.sh,
# which this command runs with the remaining arguments. The digest defaults to the one push.sh
# recorded (.atlas-release/digest); a tag is refused by every target. What each target does,
# and the backup schedule each needs: Atlas's docs/edition-repository.md, "The deploy kit".
#
# Exit: the target's own status (0 rolled out; 1 a failed step, the app left on its image);
# 2 wrong usage: no target, a name that is no folder of deploy/ with a settings.json and a
# deploy.sh, or a settings.json that names another target.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
targets() {
  for settings in "$here"/*/settings.json; do
    [ -f "$settings" ] || continue
    folder=${settings%/settings.json}
    if [ -f "$folder/deploy.sh" ]; then printf ' %s' "${folder##*/}"; fi
  done
}
usage() {
  echo "deploy.sh: $1 (targets:$(targets))" >&2
  echo "usage: deploy/deploy.sh <target> [<image>@sha256:<digest>] [target options]" >&2
  exit 2
}

[ $# -gt 0 ] || usage 'no target'
target=$1
shift
case $target in
  "" | -* | *[!a-z0-9-]*) usage "\"$target\" is not a target name (lower-case letters, digits, -)" ;;
esac
if [ ! -f "$here/$target/settings.json" ] || [ ! -f "$here/$target/deploy.sh" ]; then
  usage "no target $target: deploy/$target/ holds no settings.json and deploy.sh"
fi
# Exactly one "target" line, naming the folder: a copied folder must not deploy as another.
named=$(sed -n 's/^[[:space:]]*"target":[[:space:]]*"\([^"]*\)",\{0,1\}[[:space:]]*$/\1/p' "$here/$target/settings.json")
[ "$named" = "$target" ] ||
  usage "deploy/$target/settings.json names the target \"$named\", not \"$target\""
exec sh "$here/$target/deploy.sh" "$@"
