#!/usr/bin/env bash
# Reference for deploying already-published Atlas images to your own
# installation; Atlas's release never runs it (a release only builds, checks
# and publishes images; see Atlas's docs/release-artifacts.md).
#
# Deploys one set of images to the Container App of an Azure deployment: the
# deploy step of a registry task the installation's operator creates. One file
# for both kits (DG-402): scripts/deploy/azure-release.sh and an edition's
# deploy/azure/release.sh (run by deploy/azure/release-task.yaml of the
# edition template), each a byte-identical copy of the other
# (scripts/tests/deploy-scripts.test.mjs compares them). Runs in the Azure CLI
# image with the task's managed identity:
#
#   1. wait until older runs of the same task have finished, so deployments
#      reach production one at a time and in the order they were started;
#   2. name the deployed version 1.<UTC yymmdd>.<UTC hhmmss> and refuse it
#      unless it is newer than the version serving production;
#   3. run the migrations and the database grants with the new operations
#      image, then point the other jobs at it;
#   4. move the private render service (<app>-render, DG-382), when the
#      deployment has one, to the given atlas-render image, so Chromium
#      security fixes arrive with every deployment, and the private convert
#      service (<app>-convert, DG-388) to the given atlas-convert image the
#      same way (convert-release.sh);
#   5. roll the Container App over with rollout.sh, which moves traffic only
#      after the readiness checks pass and moves it back if they fail after
#      the switch.
#
# The images, always by digest and always from this registry:
# - A task that builds the images itself (ATLAS_APP_IMAGE unset): atlas,
#   atlas-ops and atlas-render as this run pushed them (<image>:<run ID>).
#   Atlas's own repository has no such task (DG-553).
# - Images already published (an edition's task): ATLAS_APP_IMAGE (the
#   edition image), ATLAS_OPS_IMAGE and ATLAS_RENDER_IMAGE (the Atlas
#   release's, imported into this registry), each
#   <login server>/<repository>@sha256:<64 hex>; all three or none. With
#   them, ATLAS_CONVERT_IMAGE (the release's atlas-convert, the same way) or
#   none when the deployment runs no convert service (DG-578).
#
# Environment: ATLAS_ACR_NAME, ATLAS_RUN_ID, ATLAS_SUBSCRIPTION,
# ATLAS_RESOURCE_GROUP; optional ATLAS_RUN_COMMIT (empty on a manual run),
# ATLAS_CONTAINER_APP (default atlas), ATLAS_QUEUE_TIMEOUT_SECONDS
# (default 3600) and the four image variables above.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source-path=SCRIPTDIR source=lib.sh
source "${here}/lib.sh"

require_env ATLAS_ACR_NAME ATLAS_RUN_ID ATLAS_SUBSCRIPTION ATLAS_RESOURCE_GROUP
export ATLAS_CONTAINER_APP="${ATLAS_CONTAINER_APP:-atlas}"
registry="${ATLAS_ACR_NAME}"
run="${ATLAS_RUN_ID}"
app="${ATLAS_CONTAINER_APP}"
queue_timeout="${ATLAS_QUEUE_TIMEOUT_SECONDS:-3600}"
semver='^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$'

# newer_than A B: true when MAJOR.MINOR.PATCH A is greater than B.
newer_than() {
  local -a a b
  local i
  IFS=. read -r -a a <<<"$1"
  IFS=. read -r -a b <<<"$2"
  for i in 0 1 2; do
    ((10#${a[i]} > 10#${b[i]})) && return 0
    ((10#${a[i]} < 10#${b[i]})) && return 1
  done
  return 1
}

log "Signing in with the task's managed identity."
az login --identity --output none
az account set --subscription "${ATLAS_SUBSCRIPTION}"
az extension add --name containerapp --upgrade --only-show-errors

# 1. One deployment at a time, oldest first.
mine="$(az acr task show-run --registry "${registry}" --run-id "${run}" --output json)"
task="$(jq -r '.task // empty' <<<"${mine}")"
created="$(jq -r '.createTime // empty' <<<"${mine}")"
[[ -n "${task}" && -n "${created}" ]] || fail "Run ${run} is not a run of a registry task."
deadline=$((SECONDS + queue_timeout))
while true; do
  older="$(az acr task list-runs --registry "${registry}" --name "${task}" --top 50 --output json |
    jq -r --arg run "${run}" --arg created "${created}" '[.[]
      | select(.runId != $run and .createTime < $created
        and (.status == "Queued" or .status == "Started" or .status == "Running"))
      | .runId] | join(" ")')"
  [[ -n "${older}" ]] || break
  ((SECONDS < deadline)) ||
    fail "Older runs (${older}) are still deploying after ${queue_timeout} s; production is unchanged by run ${run}."
  log "Waiting for older runs to finish: ${older}."
  sleep 30
done

# 2. The deployed version's name, newer than production.
stamp="$(date -u +%y%m%d.%H%M%S)"
release_version="1.$((10#${stamp%.*})).$((10#${stamp#*.}))"
[[ "${release_version}" =~ ${semver} ]] || fail "Release name ${release_version} is not MAJOR.MINOR.PATCH."
release_commit="${ATLAS_RUN_COMMIT:-acr-run-${run}}"
[[ "${release_commit}" =~ ^[a-zA-Z0-9._+-]{1,128}$ ]] || fail "Commit ${release_commit:0:64} is not a valid release commit."
deployed="$(bash "${here}/current-release.sh")"
if [[ -n "${deployed}" ]]; then
  [[ "${deployed}" =~ ${semver} ]] ||
    fail "Production runs release \"${deployed:0:64}\", which is not MAJOR.MINOR.PATCH; deploy by hand."
  newer_than "${release_version}" "${deployed}" ||
    fail "${release_version} is not newer than the deployed ${deployed}; production is unchanged."
fi
log "Deploying release ${release_version} (${release_commit}) over ${deployed:-an unrecorded release}."

# 3. The images by digest, the database, the jobs.
server="$(az acr show --name "${registry}" --query loginServer --output tsv)"
if [[ -n "${ATLAS_APP_IMAGE:-}${ATLAS_OPS_IMAGE:-}${ATLAS_RENDER_IMAGE:-}${ATLAS_CONVERT_IMAGE:-}" ]]; then
  # Images already published (an edition's task): the images it names, each in this
  # registry by digest.
  for name in ATLAS_APP_IMAGE ATLAS_OPS_IMAGE ATLAS_RENDER_IMAGE; do
    # One expansion with a default: under set -u, bash 5 refuses "${!name:0:200}" for an unset
    # name before fail can say which image is missing.
    image="${!name:-}"
    in_registry "${server}" "${image}" ||
      fail "${name} is not ${server}/<repository>@sha256:<64 hex> (\"${image:0:200}\"); production is unchanged."
  done
  # The convert image is optional: none, or unset, when the deployment runs no convert
  # service (convert-release.sh stops if it runs one all the same).
  convert_image="${ATLAS_CONVERT_IMAGE:-none}"
  [[ "${convert_image}" == none ]] || in_registry "${server}" "${convert_image}" ||
    fail "ATLAS_CONVERT_IMAGE is not ${server}/<repository>@sha256:<64 hex> or none (\"${convert_image:0:200}\"); production is unchanged."
  app_image="${ATLAS_APP_IMAGE}"
  ops_image="${ATLAS_OPS_IMAGE}"
else
  app_digest="$(az acr repository show --name "${registry}" --image "atlas:${run}" --query digest --output tsv)"
  ops_digest="$(az acr repository show --name "${registry}" --image "atlas-ops:${run}" --query digest --output tsv)"
  [[ "${app_digest}" =~ ^sha256:[0-9a-f]{64}$ && "${ops_digest}" =~ ^sha256:[0-9a-f]{64}$ ]] ||
    fail "Run ${run} pushed no atlas and atlas-ops images."
  app_image="${server}/atlas@${app_digest}"
  ops_image="${server}/atlas-ops@${ops_digest}"
fi
log "Runtime ${app_image}; operations ${ops_image}."
bash "${here}/job.sh" run "${app}-migrate" "${ops_image}"
bash "${here}/job.sh" run "${app}-db-roles" "${ops_image}"
for job in db-roles-init backup admin; do
  bash "${here}/job.sh" update "${app}-${job}" "${ops_image}"
done

# 4. The render and convert services, each when this deployment runs one
# (render-release.sh and convert-release.sh take ATLAS_RENDER_IMAGE and
# ATLAS_CONVERT_IMAGE when an edition names them).
bash "${here}/render-release.sh" "${server}"
bash "${here}/convert-release.sh" "${server}"

# 5. The app.
suffix="v${release_version//./-}-r$(tr '[:upper:]' '[:lower:]' <<<"${run}")"
IMAGE="${app_image}" RELEASE_VERSION="${release_version}" RELEASE_COMMIT="${release_commit}" \
  REVISION_SUFFIX="${suffix}" bash "${here}/rollout.sh"
log "Deployed release ${release_version} (${release_commit}) as ${app}--${suffix}."
