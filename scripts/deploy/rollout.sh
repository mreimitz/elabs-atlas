#!/usr/bin/env bash
# Reference for deploying already-published Atlas images to your own
# installation; Atlas's release never runs it (a release only builds, checks
# and publishes images; see Atlas's docs/release-artifacts.md).
#
# Rolls the Container App `atlas` to a new image without routing traffic to
# it before it is ready (docs/managed-deployment.md):
#
#   1. find the revision serving production and pin all traffic to it by
#      name, so a new revision receives none;
#   2. create the new revision (image, ATLAS_RELEASE_VERSION/COMMIT) with
#      0 % traffic;
#   3. poll the new revision's own FQDN until /health/ready answers 200
#      (bounded), then check its release version, the anonymous session
#      refusal (401) and that hosted MCP matches the switch the revision
#      reports in /health/ready (on: 401 without a key; off: 503);
#   4. switch 100 % of traffic to it;
#   5. repeat the checks through the app's FQDN; if they do not pass,
#      switch traffic back to the previous revision and fail;
#   6. deactivate every active revision except the new and the previous one.
#
# A failure before step 4 deactivates the new revision and leaves production
# untouched. Environment: ATLAS_RESOURCE_GROUP, ATLAS_CONTAINER_APP, IMAGE,
# RELEASE_VERSION, RELEASE_COMMIT, REVISION_SUFFIX; optional
# READY_TIMEOUT_SECONDS (900), POLL_SECONDS (10), POST_CHECK_ATTEMPTS (12),
# EXPECT_MCP_STATUS (overrides the status expected from POST /mcp without a
# key, which otherwise follows the readiness body's "mcp": "enabled" gives
# 401 and "disabled" gives 503).
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source-path=SCRIPTDIR source=lib.sh
source "${here}/lib.sh"

require_env ATLAS_RESOURCE_GROUP ATLAS_CONTAINER_APP IMAGE RELEASE_VERSION RELEASE_COMMIT REVISION_SUFFIX
app="${ATLAS_CONTAINER_APP}"
rg="${ATLAS_RESOURCE_GROUP}"
ready_timeout="${READY_TIMEOUT_SECONDS:-900}"
poll="${POLL_SECONDS:-10}"
post_attempts="${POST_CHECK_ATTEMPTS:-12}"
expect_mcp_override="${EXPECT_MCP_STATUS:-}"
new="${app}--${REVISION_SUFFIX}"
body="$(mktemp)"
previous=""
switched=false

# Any unexpected exit after the switch (for example an Azure CLI error)
# puts traffic back on the previous revision before the script ends.
on_exit() {
  local status=$?
  rm -f "${body}"
  if [[ ${status} -ne 0 && "${switched}" == true ]]; then
    log "Unexpected failure after the switch; returning traffic to ${previous}."
    az containerapp ingress traffic set --name "${app}" --resource-group "${rg}" \
      --revision-weight "${previous}=100" "${new}=0" --output none ||
      log "Could not return traffic to ${previous}; switch it by hand."
  fi
}
trap on_exit EXIT

traffic_to() {
  log "Traffic: $*"
  az containerapp ingress traffic set --name "${app}" --resource-group "${rg}" \
    --revision-weight "$@" --output none
}

deactivate() {
  log "Deactivating ${1}."
  az containerapp revision deactivate --name "${app}" --resource-group "${rg}" \
    --revision "$1" --output none || log "Could not deactivate ${1}."
}

# check_endpoints BASE_URL: the release, the auth boundary and the MCP switch.
check_endpoints() {
  local base="$1" status version mcp expect_mcp
  status="$(http_status GET "${base}/health/ready" "${body}")"
  [[ "${status}" == "200" ]] || {
    log "${base}/health/ready answered ${status}."
    return 1
  }
  mcp="$(jq -r '.mcp // empty' "${body}" 2>/dev/null || true)"
  case "${expect_mcp_override}:${mcp}" in
    :enabled) expect_mcp=401 ;;
    :disabled) expect_mcp=503 ;;
    :*)
      log "${base}/health/ready reported no hosted MCP state (${mcp:-none})."
      return 1
      ;;
    *) expect_mcp="${expect_mcp_override}" ;;
  esac
  status="$(http_status GET "${base}/api/version" "${body}")"
  version="$(jq -r '.releaseVersion // empty' "${body}" 2>/dev/null || true)"
  [[ "${status}" == "200" && "${version}" == "${RELEASE_VERSION}" ]] || {
    log "${base}/api/version answered ${status} with release ${version:-none}."
    return 1
  }
  status="$(http_status GET "${base}/api/session" "${body}")"
  [[ "${status}" == "401" ]] || {
    log "Anonymous ${base}/api/session answered ${status}, expected 401."
    return 1
  }
  status="$(http_status POST "${base}/mcp" "${body}" \
    --header 'Content-Type: application/json' \
    --data '{"jsonrpc":"2.0","id":1,"method":"ping"}')"
  [[ "${status}" == "${expect_mcp}" ]] || {
    log "POST ${base}/mcp answered ${status}, expected ${expect_mcp}."
    return 1
  }
}

# 1. Pin production to the revision serving it now.
previous="$(serving_revision "${app}" "${rg}")"
[[ "${previous}" != "${new}" ]] || fail "Revision ${new} already serves production."
log "Production is served by ${previous}."
traffic_to "${previous}=100"

# 2. The new revision, with no traffic.
log "Creating ${new} from ${IMAGE}."
az containerapp update --name "${app}" --resource-group "${rg}" \
  --container-name atlas --image "${IMAGE}" --revision-suffix "${REVISION_SUFFIX}" \
  --set-env-vars "ATLAS_RELEASE_VERSION=${RELEASE_VERSION}" "ATLAS_RELEASE_COMMIT=${RELEASE_COMMIT}" \
  --output none
if [[ "$(revision_weight "${app}" "${rg}" "${new}")" != "0" ]]; then
  traffic_to "${previous}=100" "${new}=0"
  fail "The new revision ${new} received traffic before its checks; traffic is back on ${previous}."
fi
set_output new_revision "${new}"
set_output previous_revision "${previous}"

# 3. Readiness and checks on the new revision's own FQDN.
fqdn="$(az containerapp revision show --name "${app}" --resource-group "${rg}" \
  --revision "${new}" --output json | jq -r '.properties.fqdn // empty')"
[[ -n "${fqdn}" ]] || {
  deactivate "${new}"
  fail "Revision ${new} has no FQDN."
}
log "Waiting up to ${ready_timeout} s for https://${fqdn}/health/ready."
deadline=$((SECONDS + ready_timeout))
while true; do
  status="$(http_status GET "https://${fqdn}/health/ready" "${body}")"
  [[ "${status}" == "200" ]] && break
  state="$(az containerapp revision show --name "${app}" --resource-group "${rg}" \
    --revision "${new}" --output json | jq -r '.properties.provisioningState // "Unknown"')" ||
    state="Unknown"
  if [[ "${state}" == "Failed" ]]; then
    deactivate "${new}"
    fail "Revision ${new} failed to provision; production stays on ${previous}."
  fi
  if ((SECONDS >= deadline)); then
    deactivate "${new}"
    fail "Revision ${new} was not ready within ${ready_timeout} s (last answer ${status}); production stays on ${previous}."
  fi
  sleep "${poll}"
done
check_endpoints "https://${fqdn}" || {
  deactivate "${new}"
  fail "Revision ${new} is ready but failed its checks; production stays on ${previous}."
}

# 4. Switch.
switched=true
traffic_to "${new}=100" "${previous}=0"

# 5. The same checks through the app's own FQDN, then roll back if needed.
app_fqdn="$(az containerapp show --name "${app}" --resource-group "${rg}" --output json |
  jq -r '.properties.configuration.ingress.fqdn // empty')"
[[ -n "${app_fqdn}" ]] || {
  traffic_to "${previous}=100" "${new}=0"
  switched=false
  fail "The app has no ingress FQDN; traffic is back on ${previous}."
}
passed=false
for ((attempt = 1; attempt <= post_attempts; attempt++)); do
  if check_endpoints "https://${app_fqdn}"; then
    passed=true
    break
  fi
  sleep "${poll}"
done
if [[ "${passed}" != true ]]; then
  traffic_to "${previous}=100" "${new}=0"
  switched=false
  fail "Post-switch checks of ${new} failed; traffic is back on ${previous}."
fi
switched=false
log "Production is served by ${new} (release ${RELEASE_VERSION})."

# 6. Keep the new and the previous revision active; deactivate the rest.
az containerapp revision list --name "${app}" --resource-group "${rg}" --output json |
  jq -r --arg new "${new}" --arg previous "${previous}" \
    '.[] | select(.properties.active == true) | .name | select(. != $new and . != $previous)' |
  while read -r revision; do
    if [[ -n "${revision}" ]]; then deactivate "${revision}"; fi
  done
