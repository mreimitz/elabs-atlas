#!/usr/bin/env bash
# Pushes the verified local images to Azure Container Registry once and
# records their digests as step outputs (app_image, ops_image).
#
# Each image is tagged with the release version and the commit. A version tag
# is never overwritten: if it exists already (a re-run, or a deliberate
# redeploy of an older release), its image is reused, but only when the same
# registry digest also carries this commit's tag; otherwise the run fails.
# A newly pushed version is locked against overwriting and deletion.
#
# Environment: ATLAS_ACR_NAME, RELEASE_VERSION, RELEASE_COMMIT, APP_LOCAL_TAG,
# OPS_LOCAL_TAG. Requires an `az login` session with push rights.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/deploy/lib.sh
source "${here}/lib.sh"

require_env ATLAS_ACR_NAME RELEASE_VERSION RELEASE_COMMIT APP_LOCAL_TAG OPS_LOCAL_TAG
acr="${ATLAS_ACR_NAME}"
server="$(az acr show --name "${acr}" --output json | jq -r '.loginServer // empty')"
[[ -n "${server}" ]] || fail "Registry ${acr} not found."
az acr login --name "${acr}" --output none

registry_digest() {
  az acr repository show --name "${acr}" --image "$1" --output json 2>/dev/null |
    jq -r '.digest // empty' || true
}

publish() {
  local local_tag="$1" repository="$2" existing commit_digest digest
  existing="$(registry_digest "${repository}:${RELEASE_VERSION}")"
  if [[ -n "${existing}" ]]; then
    commit_digest="$(registry_digest "${repository}:${RELEASE_COMMIT}")"
    [[ "${commit_digest}" == "${existing}" ]] ||
      fail "${repository}:${RELEASE_VERSION} exists for another commit; a version tag is never reused for different code."
    log "Reusing ${repository}:${RELEASE_VERSION} (${existing})."
    digest="${existing}"
  else
    docker tag "${local_tag}" "${server}/${repository}:${RELEASE_VERSION}"
    docker tag "${local_tag}" "${server}/${repository}:${RELEASE_COMMIT}"
    docker push --quiet "${server}/${repository}:${RELEASE_VERSION}" >&2
    docker push --quiet "${server}/${repository}:${RELEASE_COMMIT}" >&2
    digest="$(registry_digest "${repository}:${RELEASE_VERSION}")"
    [[ -n "${digest}" ]] || fail "Pushed ${repository}:${RELEASE_VERSION} but the registry reports no digest."
    az acr repository update --name "${acr}" --image "${repository}:${RELEASE_VERSION}" \
      --write-enabled false --delete-enabled false --output none
    log "Pushed ${repository}:${RELEASE_VERSION} (${digest})."
  fi
  printf '%s/%s@%s\n' "${server}" "${repository}" "${digest}"
}

app_image="$(publish "${APP_LOCAL_TAG}" atlas)"
ops_image="$(publish "${OPS_LOCAL_TAG}" atlas-ops)"
set_output app_image "${app_image}"
set_output ops_image "${ops_image}"
printf 'app_image=%s\nops_image=%s\n' "${app_image}" "${ops_image}"
