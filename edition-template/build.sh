#!/bin/sh
# Steps 1 and 2 of contract C5 (DG-393): check the edition, then build its image under the tag
# of contract C6, <image>:<edition version>-atlas<atlas version>. Needs Docker only: no Atlas
# source, no GitHub, no cloud account. The builder and the runtime base are pulled by the
# digests atlas.edition.json names; every command inside them runs without a network.
#
#   ./build.sh [docker build options]      for example: ./build.sh --no-cache
#
# The last line printed is the tag, which is also written to .atlas-release/tag for step 3
# (smoke.sh); a run first removes what an earlier run left there. Exit 0 built; 1 a failed
# step (the check, the tag, the arguments or docker build, whatever status Docker or the
# builder gave) or an atlas.builder line that differs from the declaration the builder read;
# 2 no single atlas.builder line.
# ATLAS_BUILDER_LOCAL=<image> uses that local image in place of atlas.builder (a builder that
# was never pushed, for testing); the build then does not use the declared digest. Only then
# does an edge builder (0.0.0-edge.<commit>) build at all.
set -eu
cd "$(dirname "$0")"
# A new build voids the tag, the readiness and the digest an earlier run recorded.
rm -f .atlas-release/tag .atlas-release/ready .atlas-release/digest

builder=$(sed -n 's/^[[:space:]]*"builder":[[:space:]]*"\([^"]*\)".*$/\1/p' atlas.edition.json)
if [ -z "$builder" ]; then
  echo 'build.sh: atlas.edition.json names no atlas.builder (one line "builder": "<image>@sha256:<digest>")' >&2
  exit 2
fi
case $builder in
  *"
"*)
    echo 'build.sh: atlas.edition.json has more than one "builder" line; keep exactly one, atlas.builder' >&2
    exit 2
    ;;
esac
local_builder=${ATLAS_BUILDER_LOCAL:-}
image=${local_builder:-$builder}
in_builder() {
  if [ -n "$local_builder" ]; then
    docker run --rm --network none -v "$PWD:/edition:ro" -e "ATLAS_BUILDER_LOCAL=$local_builder" "$image" atlas "$@"
  else
    docker run --rm --network none -v "$PWD:/edition:ro" "$image" atlas "$@"
  fi
}
fail() {
  echo "build.sh: $1 failed (status $2); nothing was built" >&2
  exit 1
}

# Step 1: the declaration and the pack (the build repeats it, and checks its arguments too).
in_builder pack check --edition /edition || fail "step 1, atlas pack check --edition" "$?"
tag=$(in_builder edition tag /edition) || fail "atlas edition tag" "$?"
args=$(in_builder edition args /edition) || fail "atlas edition args" "$?"

# The builder read the declaration with a JSON parser; this script read one line with sed.
# They must name the same image, or the FROM below would not be the builder that checked.
declared=$(printf '%s\n' "$args" | sed -n 's/^ATLAS_BUILDER=//p')
if [ "$declared" != "$builder" ]; then
  echo "build.sh: atlas.builder is \"$declared\" to the builder but \"$builder\" in the \"builder\" line this script reads; fix atlas.edition.json" >&2
  exit 1
fi

# One NAME=value a line; a value may hold spaces (the pack's range), so no word splitting.
while IFS= read -r line; do
  if [ -n "$line" ]; then set -- "$@" --build-arg "$line"; fi
done <<ARGS
$args
ARGS
if [ -n "$local_builder" ]; then
  echo "build.sh: atlas.builder replaced by the local image $local_builder; the declared digest is not used." >&2
  set -- "$@" --build-context "$builder=docker-image://$local_builder" --build-arg "ATLAS_BUILDER_LOCAL=$local_builder"
fi

# Step 2: the edition image.
docker build --network none "$@" --tag "$tag" . || fail "step 2, docker build" "$?"
mkdir -p .atlas-release
printf '%s\n' "$tag" >.atlas-release/tag
echo "$tag"
