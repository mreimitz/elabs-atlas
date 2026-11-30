#!/bin/sh
# Step 4 of contract C5 (DG-393): push the edition image under its tag of contract C6 to the
# edition's own registry, and print the digest it was pushed as. Needs Docker, signed in to that
# registry (`docker login <registry>`); no GitHub, no cloud account.
#
#   ./push.sh [<image>:<tag>]
#
# The tag defaults to the one smoke.sh showed ready (.atlas-release/ready), so by default only
# an image that passed step 3 is pushed. Only the C6 tag is pushed; it is never moved. The
# digest, <image>@sha256:<64 hex>, is written to .atlas-release/digest for step 5 (the deploy
# kit) and printed as the last line. Exit 0 pushed; 1 docker push failed, or Docker named no
# single digest for the image; 2 wrong usage: no tag, a tag not of contract C6, or more than
# one argument.
set -eu
cd "$(dirname "$0")"
usage() {
  echo "push.sh: $1" >&2
  exit 2
}

digest_file=.atlas-release/digest
rm -f "$digest_file"
if [ $# -gt 1 ]; then usage 'one argument at most, the tag'; fi
if [ $# -eq 1 ]; then
  tag=$1
elif [ -s .atlas-release/ready ]; then
  tag=$(cat .atlas-release/ready)
else
  usage 'no tag: pass <image>:<tag>, or run ./smoke.sh first (it records the tag it showed ready in .atlas-release/ready)'
fi
case $tag in
  "" | *[!A-Za-z0-9._/:-]*) usage "\"$tag\" is not an image tag (letters, digits, . _ / : - only)" ;;
esac
case ${tag##*/} in
  *:[0-9]*.[0-9]*.[0-9]*-atlas[0-9]*.[0-9]*.[0-9]*) ;;
  *) usage "\"$tag\" is not a tag of contract C6, <image>:<edition version>-atlas<atlas version>" ;;
esac
image=${tag%:*}
image_re=$(printf '%s' "$image" | sed 's/\./\\./g')

out=$(docker push "$tag") || {
  status=$?
  printf '%s\n' "$out" >&2
  echo "push.sh: step 4, docker push $tag failed (status $status); no digest recorded" >&2
  exit 1
}
printf '%s\n' "$out" >&2

# The digest the registry answered for this push; else the one Docker recorded for the image.
sha=$(printf '%s\n' "$out" | sed -n 's/^.*digest: \(sha256:[0-9a-f]\{64\}\).*$/\1/p' | tail -n 1)
if [ -z "$sha" ]; then
  found=$(docker image inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' "$tag" |
    sed -n "s|^$image_re@\\(sha256:[0-9a-f]\\{64\\}\\)\$|\\1|p" | sort -u) || found=
  case $found in
    "" | *"
"*)
      echo "push.sh: $tag was pushed, but Docker names no single digest for $image; read it with: docker image inspect $tag" >&2
      exit 1
      ;;
  esac
  sha=$found
fi
mkdir -p .atlas-release
printf '%s\n' "$image@$sha" >"$digest_file"
echo "$image@$sha"
