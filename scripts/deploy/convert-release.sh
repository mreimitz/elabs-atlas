#!/usr/bin/env bash
# Reference for deploying already-published Atlas images to your own
# installation; Atlas's release never runs it (a release only builds, checks
# and publishes images; see Atlas's docs/release-artifacts.md).
#
# Moves the private convert service (<app>-convert, DG-388) to the
# atlas-convert image of a registry task run, when the deployment runs one
# (convertService in infra/azure/main.bicep). Called by azure-release.sh
# after render-release.sh and before the app rolls over.
#
# Atlas's release publishes no atlas-convert image: an installation that runs
# the convert service pushes atlas-convert:<run ID> to its own registry before
# this script runs; without it the script stops.
#
# The convert app runs in single revision mode: the new revision replaces the
# old one once its /healthz probes pass (the models have loaded). A
# deployment without the convert app is left alone. A run that pushed no
# convert image, or a failed update, fails the deployment before the
# app changes.
#
#   convert-release.sh <registry login server>
#
# Environment: ATLAS_ACR_NAME, ATLAS_RUN_ID, ATLAS_RESOURCE_GROUP,
# ATLAS_CONTAINER_APP (default atlas).
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/deploy/lib.sh
source "${here}/lib.sh"

require_env ATLAS_ACR_NAME ATLAS_RUN_ID ATLAS_RESOURCE_GROUP
server="${1:-}"
[[ "${server}" =~ ^[a-z0-9.-]{1,253}$ ]] || fail "Usage: convert-release.sh <registry login server>."
convert_app="${ATLAS_CONTAINER_APP:-atlas}-convert"

found="$(az containerapp list --resource-group "${ATLAS_RESOURCE_GROUP}" \
  --query "[?name=='${convert_app}'].name" --output tsv)"
if [[ "${found}" != "${convert_app}" ]]; then
  log "No convert service ${convert_app} in this deployment; file import stays off."
  exit 0
fi

digest="$(az acr repository show --name "${ATLAS_ACR_NAME}" \
  --image "atlas-convert:${ATLAS_RUN_ID}" --query digest --output tsv)"
[[ "${digest}" =~ ^sha256:[0-9a-f]{64}$ ]] ||
  fail "Run ${ATLAS_RUN_ID} pushed no atlas-convert image; production is unchanged."
image="${server}/atlas-convert@${digest}"
az containerapp update --name "${convert_app}" --resource-group "${ATLAS_RESOURCE_GROUP}" \
  --container-name atlas-convert --image "${image}" --output none
log "Convert service ${convert_app} on ${image}."
