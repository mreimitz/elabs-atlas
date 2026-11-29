#!/bin/sh
# Steps 1 and 2 of contract C5 (DG-393): check the edition, then build its image under the tag
# of contract C6, <image>:<edition version>-atlas<atlas version>. Needs Docker only: no Atlas
# source, no GitHub, no cloud account. The builder and the runtime base are pulled by the
# digests atlas.edition.json names; every command inside them runs without a network.
#
#   ./build.sh [docker build options]      for example: ./build.sh --no-cache
#
# The last line printed is the tag. Exit 0 built, 1 a failed check or build, 2 wrong usage.
# ATLAS_BUILDER_LOCAL=<image> uses that local image in place of atlas.builder (a builder that
# was never pushed, for testing); the build then does not use the declared digest.
set -eu
cd "$(dirname "$0")"

builder=$(sed -n 's/^[[:space:]]*"builder":[[:space:]]*"\([^"]*\)".*$/\1/p' atlas.edition.json)
if [ -z "$builder" ]; then
  echo 'build.sh: atlas.edition.json names no atlas.builder (one line "builder": "<image>@sha256:<digest>")' >&2
  exit 2
fi
image=${ATLAS_BUILDER_LOCAL:-$builder}
in_builder() {
  docker run --rm --network none -v "$PWD:/edition:ro" "$image" atlas "$@"
}

# Step 1: the declaration and the pack (the build repeats it, and checks its arguments too).
in_builder pack check --edition /edition
tag=$(in_builder edition tag /edition)
args=$(in_builder edition args /edition)

# One NAME=value a line; a value may hold spaces (the pack's range), so no word splitting.
while IFS= read -r line; do
  if [ -n "$line" ]; then set -- "$@" --build-arg "$line"; fi
done <<ARGS
$args
ARGS
if [ -n "${ATLAS_BUILDER_LOCAL:-}" ]; then
  echo "build.sh: atlas.builder replaced by the local image $ATLAS_BUILDER_LOCAL; the declared digest is not used." >&2
  set -- "$@" --build-context "$builder=docker-image://$ATLAS_BUILDER_LOCAL"
fi

# Step 2: the edition image.
docker build --network none "$@" --tag "$tag" .
echo "$tag"
