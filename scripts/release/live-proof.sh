#!/usr/bin/env bash
# DG-391 live proof against a throwaway local registry. NOT run by any test, gate or release;
# the lead runs it only with the owner's go-ahead (one run, on a clean checkout of the commit
# to prove). It pushes nothing outside a registry it starts itself.
#
#   ATLAS_PROOF_REGISTRY_IMAGE='registry:2@sha256:<digest>' bash scripts/release/live-proof.sh
#
# Why it exists: on 2026-11-24 the first docker push failed with "connection refused" because
# the Docker Desktop engine runs in a VM and cannot reach a registry published on the Mac's
# 127.0.0.1 only. Here the registry joins its own Docker network and its port is published on
# all interfaces, so the engine reaches it as localhost:<port> inside the VM. The port is
# open on this machine's interfaces while the script runs. A preflight pushes a one-layer
# image first and stops, having built nothing, if the engine still cannot reach the registry.
#
# Sequence: preflight push, build (rc 1), push, second push (must be refused: the fixed tags
# exist), upgrade check (new ops image against the same release's runtime image, which proves
# the script and not a real upgrade), manifest. The first rc number is used because the
# throwaway registry is empty. Exit codes: 0 only when every step behaved as expected;
# 1 a step misbehaved or something was left behind; 2 no pinned registry digest given; 3 the
# engine cannot reach the registry (nothing built); 4 a local release image tag of this
# commit, or a local tag under the run's registry prefix, already exists (nothing started);
# 130 interrupted.
#
# Cleanup (always, on exit or interrupt): the registry container and its volume, the Docker
# network, the preflight image, the release images built by this run, every local tag under
# this run's registry prefix localhost:<port>/dg391-proof/ (push.mjs tags each image there
# before its docker push) and the work directory. The release images and the prefix tags are
# removed only because the run verified, before starting, that none of them existed. The
# container and network are found by the label org.atlas.liveproof=<run id>; nothing else is
# touched. Cleanup exits 1 if anything the run created is still present afterwards.
set -euo pipefail

registry_image="${ATLAS_PROOF_REGISTRY_IMAGE:-}"
if [[ ! "$registry_image" =~ @sha256:[0-9a-f]{64}$ ]]; then
  echo "Set ATLAS_PROOF_REGISTRY_IMAGE to a registry:2 image pinned by digest (name@sha256:<64 hex>)." >&2
  exit 2
fi
repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$repo"
commit="$(git rev-parse HEAD)"
run_id="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(4).toString("hex"))')"
label="org.atlas.liveproof=$run_id"
name="atlas-liveproof-$run_id"
work="$(mktemp -d "${TMPDIR:-/tmp}/atlas-liveproof.XXXXXX")"
port="$(node -e 'const s=require("node:net").createServer().listen(0,()=>{process.stdout.write(String(s.address().port));s.close()})')"
registry="localhost:$port/dg391-proof"
built_images=()
own_prefix=0

# Local tags under this run's registry prefix (push.mjs creates them with docker tag).
prefix_tags() {
  { docker image ls --format '{{.Repository}}:{{.Tag}}' 2>/dev/null || true; } |
    awk -v p="$registry/" 'index($0, p) == 1'
}

say() { echo "[live-proof $run_id] $*" >&2; }

cleanup() {
  status=$?
  trap - EXIT INT TERM
  say "cleanup"
  docker rm -f -v "$name" >/dev/null 2>&1 || true
  docker network rm "$name" >/dev/null 2>&1 || true
  docker image rm -f "probe-$run_id:1" "localhost:$port/dg391-proof/probe:1" >/dev/null 2>&1 || true
  if ((${#built_images[@]} > 0)); then docker image rm -f "${built_images[@]}" >/dev/null 2>&1 || true; fi
  if ((own_prefix)); then
    while IFS= read -r ref; do docker image rm -f "$ref" >/dev/null 2>&1 || true; done < <(prefix_tags)
  fi
  rm -rf "$work"
  left="$( (docker ps -aq --filter "label=$label"; docker network ls -q --filter "label=$label") | wc -l | tr -d ' ')"
  [[ "$left" == "0" ]] || { say "LEFT BEHIND: $left labelled resource(s) for $label"; status=1; }
  if ((own_prefix)); then
    leftover_tags="$(prefix_tags)"
    [[ -z "$leftover_tags" ]] || { say "LEFT BEHIND: local tags under $registry/:"; echo "$leftover_tags" >&2; status=1; }
  fi
  for ref in "probe-$run_id:1" ${built_images[@]+"${built_images[@]}"}; do
    if docker image inspect "$ref" >/dev/null 2>&1; then say "LEFT BEHIND: local image $ref"; status=1; fi
  done
  [[ ! -e "$work" ]] || { say "LEFT BEHIND: work dir $work"; status=1; }
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

# The run builds <image>:sha-<12 hex> for the six images and removes them on exit. If any of
# those tags already exists locally it is the owner's, so refuse before anything is started.
short="${commit:0:12}"
for image in atlas atlas-ops atlas-render atlas-builder atlas-local atlas-convert; do
  if docker image inspect "$image:sha-$short" >/dev/null 2>&1; then
    echo "Refused: the local image $image:sha-$short already exists and the run would delete it on cleanup. Remove or retag it yourself, then run again." >&2
    exit 4
  fi
done
# Cleanup removes every local tag under the registry prefix; refuse if one already exists.
if [[ -n "$(prefix_tags)" ]]; then
  echo "Refused: local tags under $registry/ already exist and the run would delete them on cleanup:" >&2
  prefix_tags >&2
  exit 4
fi
own_prefix=1

say "commit $commit; registry $registry; work dir $work"
docker network create --label "$label" "$name" >/dev/null
docker run -d --name "$name" --label "$label" --network "$name" -p "$port:5000" "$registry_image" >/dev/null

say "preflight: can the engine push to $registry?"
# An image with no layers content to pull: an empty tar imported locally.
tar -cf - -T /dev/null | docker import - "probe-$run_id:1" >/dev/null
docker tag "probe-$run_id:1" "localhost:$port/dg391-proof/probe:1"
for attempt in 1 2 3 4 5; do
  if docker push "localhost:$port/dg391-proof/probe:1" >/dev/null 2>"$work/preflight.err"; then break; fi
  [[ "$attempt" == "5" ]] && { cat "$work/preflight.err" >&2; say "the engine cannot reach the registry; nothing was built"; exit 3; }
  sleep 2
done

say "1/6 build rc 1"
node scripts/release/build-images.mjs --channel rc --rc 1 --commit "$commit" >"$work/build.json"
built="$(tail -n 1 "$work/build.json")"
version="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).version)' "$built")"
build="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).build)' "$built")"
while IFS= read -r ref; do built_images+=("$ref"); done < <(node -e 'for (const r of Object.values(JSON.parse(process.argv[1]).images)) console.log(r)' "$built")
runtime="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).images.atlas)' "$built")"
ops="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).images["atlas-ops"])' "$built")"
package_version="${version%%-*}"

say "2/6 push $version"
node scripts/release/push.mjs --channel rc --registry "$registry" --commit "$commit" --version "$version" >"$work/digests.json"
cat "$work/digests.json" >&2

say "3/6 second push of the same version must be refused"
if node scripts/release/push.mjs --channel rc --registry "$registry" --commit "$commit" --version "$version" >/dev/null 2>"$work/second.err"; then
  say "FAIL: the second push succeeded; a fixed tag was overwritten"; exit 1
fi
cat "$work/second.err" >&2
grep -qi "exist\|fixed tag" "$work/second.err" || { say "FAIL: the second push failed, but not for an existing fixed tag"; exit 1; }
say "refused as expected"

say "4/6 upgrade check"
node scripts/release/upgrade-check.mjs --new-ops "$ops" --previous "$runtime" --version "$package_version"

say "5/6 manifest"
node scripts/release/manifest.mjs --out-dir "$work/out" --channel rc --rc 1 --commit "$commit" --build "$build" --digests "$work/digests.json" --migrations-added ""
test -s "$work/out/release-manifest.json" && test -s "$work/out/release-note.md"

say "6/6 PASS: build, push, refused second push, upgrade check and manifest all behaved. Manifest (kept only until cleanup):"
cat "$work/out/release-manifest.json"
