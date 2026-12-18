#!/usr/bin/env bash
# Reference for deploying already-published Atlas images to your own
# installation; Atlas's release never runs it (a release only builds, checks
# and publishes images; see Atlas's docs/release-artifacts.md).
#
# Rolls the Container App `atlas` to a new image without routing traffic to
# it before it is ready (docs/managed-deployment.md):
#
#   0. if the app is fenced for a migration (its ingress disabled, DG-531),
#      confirm that no revision runs a replica, so nothing that might not
#      read the new schema writes to it, then enable the ingress again (it
#      stays disabled and the script fails when a replica still runs); the
#      previous revision stays inactive, so until the switch the app's
#      address serves nothing;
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
#      switch traffic back to the previous revision and fail, but only when
#      the previous revision answers /health/ready on its own FQDN: after a
#      migration it cannot read (unmarked or no-rollback, DG-457) it never
#      does, so the app is taken out of service instead (ingress disabled)
#      and the recovery step is named (DG-531);
#   6. deactivate every active revision except the new and the previous one.
#
# A failure before step 4 deactivates the new revision and leaves production
# untouched. An unexpected failure after step 4 takes the same way back as
# step 5. Environment: ATLAS_RESOURCE_GROUP, ATLAS_CONTAINER_APP, IMAGE,
# RELEASE_VERSION, RELEASE_COMMIT, REVISION_SUFFIX; optional
# READY_TIMEOUT_SECONDS (900), POLL_SECONDS (10), POST_CHECK_ATTEMPTS (12),
# INGRESS_TYPE (external), INGRESS_TARGET_PORT (8080) and INGRESS_TRANSPORT
# (http) for reopening a fenced app (the templates' settings),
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
reopened=false
closed=false

# DG-531: whether the previous revision answers ready on the database as it
# is now. Its readiness refuses a schema it cannot read (a newer migration
# that is unmarked or no-rollback, DG-457), so a 200 means traffic may go
# back to it. Asked on its own FQDN, a few times, since a revision without
# traffic may first have to start a replica.
previous_ready() {
  local fqdn attempt
  fqdn="$(az containerapp revision show --name "${app}" --resource-group "${rg}" \
    --revision "${previous}" --output json | jq -r '.properties.fqdn // empty')" || return 1
  [[ -n "${fqdn}" ]] || return 1
  for ((attempt = 1; attempt <= post_attempts; attempt++)); do
    [[ "$(http_status GET "https://${fqdn}/health/ready" "${body}")" == "200" ]] && return 0
    sleep "${poll}"
  done
  return 1
}

# DG-531: the way back after the switch. Traffic returns to the previous
# revision only when it is ready on this database; otherwise no release
# that can serve it is left, so the app is taken out of service and stays
# out until the operator recovers. Prints what happened; never exits.
go_back() {
  if previous_ready; then
    az containerapp ingress traffic set --name "${app}" --resource-group "${rg}" \
      --revision-weight "${previous}=100" "${new}=0" --output none || {
      log "Could not return traffic to ${previous}; switch it by hand."
      return
    }
    log "The way back: traffic is back on ${previous}."
    return
  fi
  log "${previous} is not ready on this database (a migration it cannot read), so traffic does not go back to it."
  close_ingress
  log "Recovery: restore the backup taken before the migration to a new database server and start the previous release there, or deploy a fixed release; then enable the ingress again (docs/managed-deployment.md, Recovery after any other schema change)."
}

# Takes the app out of service: its ingress disabled. Never exits.
close_ingress() {
  if az containerapp ingress disable --name "${app}" --resource-group "${rg}" --output none; then
    closed=true
    log "The app is out of service: its ingress is disabled (it was external, target port 8080 in the templates)."
  else
    log "Could not disable the ingress of ${app}; disable it by hand."
  fi
}

# Any unexpected exit after the switch (for example an Azure CLI error)
# takes the way back before the script ends. A rollout that reopened a fenced
# app and fails before it is done fences it again: the previous revision is
# inactive, so the app has nothing else to serve.
on_exit() {
  local status=$?
  if [[ ${status} -ne 0 && "${switched}" == true ]]; then
    switched=false
    log "Unexpected failure after the switch."
    go_back
  fi
  if [[ ${status} -ne 0 && "${reopened}" == true && "${closed}" != true ]]; then
    log "The rollout reopened the fenced app and did not finish."
    close_ingress
  fi
  rm -f "${body}"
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

# 0. DG-531: reopen an app fenced for a migration. Its ingress is enabled
# only after every revision is confirmed to run no replica, and before any
# probe, since a revision's own FQDN is served through the app's ingress.
ingress="$(az containerapp show --name "${app}" --resource-group "${rg}" --output json |
  jq -c '.properties.configuration.ingress // empty')"
if [[ -z "${ingress}" ]]; then
  log "The ingress of ${app} is disabled: the app is fenced. Confirming that no revision runs a replica."
  revisions="$(az containerapp revision list --name "${app}" --resource-group "${rg}" --output json |
    jq -r '.[].name')"
  for revision in ${revisions}; do
    replicas="$(az containerapp replica list --name "${app}" --resource-group "${rg}" \
      --revision "${revision}" --output json | jq 'length')" ||
      fail "Could not count the replicas of ${revision}; the ingress stays disabled."
    [[ "${replicas}" == "0" ]] ||
      fail "The fence is incomplete: ${revision} runs ${replicas} replica(s). Deactivate it (az containerapp revision deactivate), confirm that it runs none, then start the rollout again; the ingress stays disabled."
  done
  reopened=true
  az containerapp ingress enable --name "${app}" --resource-group "${rg}" \
    --type "${INGRESS_TYPE:-external}" --target-port "${INGRESS_TARGET_PORT:-8080}" \
    --transport "${INGRESS_TRANSPORT:-http}" --output none
  log "No revision runs a replica; the ingress of ${app} is enabled again (${INGRESS_TYPE:-external}, target port ${INGRESS_TARGET_PORT:-8080})."
fi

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
  switched=false
  go_back
  fail "The app has no ingress FQDN."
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
  switched=false
  go_back
  fail "Post-switch checks of ${new} failed."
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
