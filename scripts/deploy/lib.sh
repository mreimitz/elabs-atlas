#!/usr/bin/env bash
# Reference for deploying already-published Atlas images to your own
# installation; Atlas's release never runs it (a release only builds, checks
# and publishes images; see Atlas's docs/release-artifacts.md).
#
# Helpers shared by the deployment scripts (DG-402: Atlas's
# scripts/deploy and the edition template's azure target hold byte-identical
# copies; scripts/tests/deploy-scripts.test.mjs compares them).
# Sourced, never run.
# Nothing here prints a secret: the scripts handle image references,
# revision names, versions and HTTP status codes only.
# shellcheck shell=bash

log() {
  printf '[%s] %s\n' "$(date -u +%H:%M:%S)" "$*" >&2
}

fail() {
  printf '::error::%s\n' "$*" >&2
  exit 1
}

require_env() {
  local name
  for name in "$@"; do
    [[ -n "${!name:-}" ]] || fail "Missing required environment variable ${name}."
  done
}

# Records a step output when running in GitHub Actions.
set_output() {
  if [[ -n "${GITHUB_OUTPUT:-}" ]]; then
    printf '%s=%s\n' "$1" "$2" >>"${GITHUB_OUTPUT}"
  fi
}

# http_status METHOD URL BODY_FILE [curl arguments...]
# Prints the HTTP status (000 when there was no answer) and writes the body.
http_status() {
  local method="$1" url="$2" body="$3"
  shift 3
  curl --silent --show-error --max-time 15 --request "${method}" \
    --output "${body}" --write-out '%{http_code}' "$@" "${url}" || true
}

# The one revision that holds all production traffic of the app, resolving a
# "latest revision" entry. Fails when traffic is split or on no revision.
serving_revision() {
  local app="$1" rg="$2" traffic latest serving
  traffic="$(az containerapp ingress traffic show --name "${app}" --resource-group "${rg}" --output json)"
  latest="$(az containerapp show --name "${app}" --resource-group "${rg}" --output json | jq -r '.properties.latestRevisionName // empty')"
  serving="$(jq -r --arg latest "${latest}" '
    [ .[] | select((.weight // 0) > 0)
      | {name: (.revisionName // (if .latestRevision then $latest else "" end)), weight} ]
    | if (length > 0) and (map(.name) | unique | length) == 1 and (map(.weight) | add) == 100
        and .[0].name != "" then .[0].name else "" end' <<<"${traffic}")"
  [[ -n "${serving}" ]] || fail "Production traffic of ${app} is not on exactly one revision; set it by hand before deploying."
  printf '%s\n' "${serving}"
}

# ATLAS_RELEASE_VERSION of a revision's atlas container (empty when unset).
revision_version() {
  local app="$1" rg="$2" revision="$3"
  az containerapp revision show --name "${app}" --resource-group "${rg}" --revision "${revision}" --output json |
    jq -r '[.properties.template.containers[]? | select(.name == "atlas") | .env[]?
      | select(.name == "ATLAS_RELEASE_VERSION") | .value][0] // empty'
}

# Traffic weight of one revision, by name or as the latest revision.
revision_weight() {
  local app="$1" rg="$2" revision="$3" latest
  latest="$(az containerapp show --name "${app}" --resource-group "${rg}" --output json | jq -r '.properties.latestRevisionName // empty')"
  az containerapp ingress traffic show --name "${app}" --resource-group "${rg}" --output json |
    jq -r --arg name "${revision}" --arg latest "${latest}" \
      '[.[] | select(.revisionName == $name or (.latestRevision == true and $latest == $name)) | (.weight // 0)] | add // 0'
}

# in_registry SERVER IMAGE: true when IMAGE is SERVER/<repository>@sha256:<64 hex>.
in_registry() {
  [[ "$2" =~ ^([a-z0-9.-]{1,253})/[a-z0-9][a-z0-9._/-]{0,254}@sha256:[0-9a-f]{64}$ && "${BASH_REMATCH[1]}" == "$1" ]]
}
