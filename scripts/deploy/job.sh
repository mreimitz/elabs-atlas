#!/usr/bin/env bash
# Reference for deploying already-published Atlas images to your own
# installation; Atlas's release never runs it (a release only builds, checks
# and publishes images; see Atlas's docs/release-artifacts.md).
#
# Container Apps jobs of a deployment.
#
#   job.sh update <job> <image>   point the job's container at <image>
#   job.sh run <job> [<image>]    optionally point it at <image>, start one
#                                 execution and wait until it succeeds; on
#                                 failure or timeout the previous image is
#                                 restored and the script fails
#
# The job's container has the job's name (infra/azure/modules/jobs.bicep).
# Environment: ATLAS_RESOURCE_GROUP; optional ATLAS_JOB_TIMEOUT_SECONDS
# (default 1800) and ATLAS_POLL_SECONDS (default 10).
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source-path=SCRIPTDIR source=lib.sh
source "${here}/lib.sh"

require_env ATLAS_RESOURCE_GROUP
rg="${ATLAS_RESOURCE_GROUP}"
timeout="${ATLAS_JOB_TIMEOUT_SECONDS:-1800}"
poll="${ATLAS_POLL_SECONDS:-10}"

job_image() {
  az containerapp job show --name "$1" --resource-group "${rg}" --output json |
    jq -r --arg name "$1" '[.properties.template.containers[]? | select(.name == $name) | .image][0] // empty'
}

set_image() {
  log "Job $1: image $2"
  az containerapp job update --name "$1" --resource-group "${rg}" \
    --container-name "$1" --image "$2" --output none
}

run_job() {
  local job="$1" image="${2:-}" previous="" execution status deadline
  if [[ -n "${image}" ]]; then
    previous="$(job_image "${job}")"
    [[ -n "${previous}" ]] || fail "Job ${job} has no container named ${job}."
    [[ "${previous}" == "${image}" ]] || set_image "${job}" "${image}"
  fi
  restore() {
    if [[ -n "${previous}" && "${previous}" != "${image}" ]]; then
      set_image "${job}" "${previous}" || log "Job ${job}: could not restore ${previous}."
    fi
  }
  execution="$(az containerapp job start --name "${job}" --resource-group "${rg}" --output json | jq -r '.name // empty')" ||
    execution=""
  [[ -n "${execution}" ]] || {
    restore
    fail "Job ${job} did not start."
  }
  log "Job ${job}: execution ${execution} started."
  deadline=$((SECONDS + timeout))
  while true; do
    # A transient CLI error is not a result: keep waiting until the deadline.
    status="$(az containerapp job execution show --name "${job}" --resource-group "${rg}" \
      --job-execution-name "${execution}" --output json | jq -r '.properties.status // "Unknown"')" ||
      status="Unknown"
    case "${status}" in
      Succeeded)
        log "Job ${job}: execution ${execution} succeeded."
        return 0
        ;;
      Failed | Stopped | Degraded)
        restore
        fail "Job ${job}: execution ${execution} ended ${status}. Its console log is in the environment's Log Analytics workspace."
        ;;
    esac
    if ((SECONDS >= deadline)); then
      az containerapp job stop --name "${job}" --resource-group "${rg}" \
        --job-execution-name "${execution}" --output none || true
      restore
      fail "Job ${job}: execution ${execution} did not finish within ${timeout} s and was stopped."
    fi
    sleep "${poll}"
  done
}

case "${1:-}" in
  update)
    [[ $# -eq 3 ]] || fail "Usage: job.sh update <job> <image>"
    set_image "$2" "$3"
    ;;
  run)
    [[ $# -eq 2 || $# -eq 3 ]] || fail "Usage: job.sh run <job> [<image>]"
    run_job "$2" "${3:-}"
    ;;
  *)
    fail "Usage: job.sh update <job> <image> | job.sh run <job> [<image>]"
    ;;
esac
