#!/usr/bin/env bash
# Releases the images that an Azure Container Registry task run has just
# pushed (infra/azure/release-task.yaml). Runs in the Azure CLI image with the
# task's managed identity and follows the deploy job of
# .github/workflows/release.yml:
#
#   1. wait until older runs of the same task have finished, so releases
#      reach production one at a time and in the order of their commits;
#   2. name the release 1.<UTC yymmdd>.<UTC hhmmss> and refuse it unless it is
#      newer than the release serving production;
#   3. run the migrations and the database grants with the new operations
#      image, then point the other jobs at it;
#   4. move the private render service (<app>-render, DG-382), when the
#      deployment has one, to the run's atlas-render image, so Chromium
#      security fixes arrive with every release, and the private convert
#      service (<app>-convert, DG-388) to the run's atlas-convert image;
#   5. roll the Container App over with rollout.sh, which moves traffic only
#      after the readiness checks pass and moves it back if they fail after
#      the switch.
#
# Environment: ATLAS_ACR_NAME, ATLAS_RUN_ID, ATLAS_SUBSCRIPTION,
# ATLAS_RESOURCE_GROUP; optional ATLAS_RUN_COMMIT (empty on a manual run),
# ATLAS_CONTAINER_APP (default atlas) and ATLAS_QUEUE_TIMEOUT_SECONDS
# (default 3600).
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/deploy/lib.sh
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

# 1. One release at a time, oldest first.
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
    fail "Older runs (${older}) are still releasing after ${queue_timeout} s; production is unchanged by run ${run}."
  log "Waiting for older runs to finish: ${older}."
  sleep 30
done

# 2. The release name, newer than production.
stamp="$(date -u +%y%m%d.%H%M%S)"
release_version="1.$((10#${stamp%.*})).$((10#${stamp#*.}))"
[[ "${release_version}" =~ ${semver} ]] || fail "Release name ${release_version} is not MAJOR.MINOR.PATCH."
release_commit="${ATLAS_RUN_COMMIT:-acr-run-${run}}"
[[ "${release_commit}" =~ ^[a-zA-Z0-9._+-]{1,128}$ ]] || fail "Commit ${release_commit:0:64} is not a valid release commit."
deployed="$(bash "${here}/current-release.sh")"
if [[ -n "${deployed}" ]]; then
  [[ "${deployed}" =~ ${semver} ]] ||
    fail "Production runs release \"${deployed:0:64}\", which is not MAJOR.MINOR.PATCH; release by hand."
  newer_than "${release_version}" "${deployed}" ||
    fail "${release_version} is not newer than the deployed ${deployed}; production is unchanged."
fi
log "Releasing ${release_version} (${release_commit}) over ${deployed:-an unrecorded release}."

# 3. The images by digest, the database, the jobs.
server="$(az acr show --name "${registry}" --query loginServer --output tsv)"
app_digest="$(az acr repository show --name "${registry}" --image "atlas:${run}" --query digest --output tsv)"
ops_digest="$(az acr repository show --name "${registry}" --image "atlas-ops:${run}" --query digest --output tsv)"
[[ "${app_digest}" =~ ^sha256:[0-9a-f]{64}$ && "${ops_digest}" =~ ^sha256:[0-9a-f]{64}$ ]] ||
  fail "Run ${run} pushed no atlas and atlas-ops images."
app_image="${server}/atlas@${app_digest}"
ops_image="${server}/atlas-ops@${ops_digest}"
log "Runtime ${app_image}; operations ${ops_image}."
bash "${here}/job.sh" run "${app}-migrate" "${ops_image}"
bash "${here}/job.sh" run "${app}-db-roles" "${ops_image}"
for job in db-roles-init backup admin; do
  bash "${here}/job.sh" update "${app}-${job}" "${ops_image}"
done

# 4. The render service, when this deployment runs one.
bash "${here}/render-release.sh" "${server}"
# ... and the convert service, when this deployment runs one.
bash "${here}/convert-release.sh" "${server}"

# 5. The app.
suffix="v${release_version//./-}-r$(tr '[:upper:]' '[:lower:]' <<<"${run}")"
IMAGE="${app_image}" RELEASE_VERSION="${release_version}" RELEASE_COMMIT="${release_commit}" \
  REVISION_SUFFIX="${suffix}" bash "${here}/rollout.sh"
log "Released ${release_version} (${release_commit}) as ${app}--${suffix}."
