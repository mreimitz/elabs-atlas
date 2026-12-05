#!/usr/bin/env bash
# Reference for deploying already-published Atlas images to your own
# installation; Atlas's release never runs it (a release only builds, checks
# and publishes images; see Atlas's docs/release-artifacts.md).
#
# Moves the private render service (<app>-render, DG-382) to the atlas-render
# image of a registry task run (or ATLAS_RENDER_IMAGE, already published,
# by digest in this registry), when the deployment runs one (renderService
# in infra/azure/main.bicep). Called by azure-release.sh before the app rolls
# over, so Chromium security fixes arrive with every deployment.
#
# The render app runs in single revision mode: the new revision replaces the
# old one once its /healthz probes pass. A deployment without the render app
# is left alone. A run that pushed no render image, or a failed update, fails
# the deployment before the app changes.
#
#   render-release.sh <registry login server>
#
# Environment: ATLAS_ACR_NAME, ATLAS_RUN_ID, ATLAS_RESOURCE_GROUP,
# ATLAS_CONTAINER_APP (default atlas), optional ATLAS_RENDER_IMAGE.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source-path=SCRIPTDIR source=lib.sh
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

if [[ -n "${ATLAS_RENDER_IMAGE:-}" ]]; then
  # Images already published: the Atlas release's render image, by digest.
  in_registry "${server}" "${ATLAS_RENDER_IMAGE}" ||
    fail "ATLAS_RENDER_IMAGE is not ${server}/<repository>@sha256:<64 hex>; production is unchanged."
  image="${ATLAS_RENDER_IMAGE}"
else
  digest="$(az acr repository show --name "${ATLAS_ACR_NAME}" \
    --image "atlas-render:${ATLAS_RUN_ID}" --query digest --output tsv)"
  [[ "${digest}" =~ ^sha256:[0-9a-f]{64}$ ]] ||
    fail "Run ${ATLAS_RUN_ID} pushed no atlas-render image; production is unchanged."
  image="${server}/atlas-render@${digest}"
fi
az containerapp update --name "${render_app}" --resource-group "${ATLAS_RESOURCE_GROUP}" \
  --container-name atlas-render --image "${image}" --output none
log "Render service ${render_app} on ${image}."
