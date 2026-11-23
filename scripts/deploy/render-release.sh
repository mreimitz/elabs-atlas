#!/usr/bin/env bash
# Moves the private render service (<app>-render, DG-382) to the atlas-render
# image of a registry task run, when the deployment runs one (renderService
# in infra/azure/main.bicep). Called by azure-release.sh before the app rolls
# over, so Chromium security fixes arrive with every release.
#
# The render app runs in single revision mode: the new revision replaces the
# old one once its /healthz probes pass. A deployment without the render app
# is left alone. A run that pushed no render image, or a failed update, fails
# the release before the app changes.
#
#   render-release.sh <registry login server>
#
# Environment: ATLAS_ACR_NAME, ATLAS_RUN_ID, ATLAS_RESOURCE_GROUP,
# ATLAS_CONTAINER_APP (default atlas).
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/deploy/lib.sh
source "${here}/lib.sh"

require_env ATLAS_ACR_NAME ATLAS_RUN_ID ATLAS_RESOURCE_GROUP
server="${1:-}"
[[ "${server}" =~ ^[a-z0-9.-]{1,253}$ ]] || fail "Usage: render-release.sh <registry login server>."
render_app="${ATLAS_CONTAINER_APP:-atlas}-render"

found="$(az containerapp list --resource-group "${ATLAS_RESOURCE_GROUP}" \
  --query "[?name=='${render_app}'].name" --output tsv)"
if [[ "${found}" != "${render_app}" ]]; then
  log "No render service ${render_app} in this deployment; story pictures and the story PDF stay off."
  exit 0
fi

digest="$(az acr repository show --name "${ATLAS_ACR_NAME}" \
  --image "atlas-render:${ATLAS_RUN_ID}" --query digest --output tsv)"
[[ "${digest}" =~ ^sha256:[0-9a-f]{64}$ ]] ||
  fail "Run ${ATLAS_RUN_ID} pushed no atlas-render image; production is unchanged."
image="${server}/atlas-render@${digest}"
az containerapp update --name "${render_app}" --resource-group "${ATLAS_RESOURCE_GROUP}" \
  --container-name atlas-render --image "${image}" --output none
log "Render service ${render_app} on ${image}."
