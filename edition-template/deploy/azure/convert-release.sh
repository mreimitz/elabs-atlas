#!/usr/bin/env bash
# Reference for deploying already-published Atlas images to your own
# installation; Atlas's release never runs it (a release only builds, checks
# and publishes images; see Atlas's docs/release-artifacts.md).
#
# Moves the private convert service (<app>-convert, DG-388) to the
# atlas-convert image of a registry task run (or ATLAS_CONVERT_IMAGE, already
# published, by digest in this registry), when the deployment runs one
# (convertService in infra/azure/main.bicep). Called by azure-release.sh
# after render-release.sh and before the app rolls over, so base image and
# package fixes of the convert image arrive with every deployment.
#
# Atlas's release publishes atlas-convert (DG-578): import it into this
# registry by digest, from the release manifest, like atlas-render.
# ATLAS_CONVERT_IMAGE=none, or no ATLAS_CONVERT_IMAGE beside ATLAS_APP_IMAGE
# (images already published), says the deployment runs no convert service;
# if it runs one all the same, the script stops.
#
# The convert app runs in single revision mode: the new revision replaces the
# old one once its /healthz probes pass (the models have loaded). A
# deployment without the convert app is left alone. A run that pushed no
# convert image, no convert image named, or a failed update fails the
# deployment before the app changes.
#
#   convert-release.sh <registry login server>
#
# Environment: ATLAS_ACR_NAME, ATLAS_RUN_ID, ATLAS_RESOURCE_GROUP,
# ATLAS_CONTAINER_APP (default atlas), optional ATLAS_CONVERT_IMAGE and
# ATLAS_APP_IMAGE.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source-path=SCRIPTDIR source=lib.sh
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

if [[ -n "${ATLAS_CONVERT_IMAGE:-}" && "${ATLAS_CONVERT_IMAGE}" != none ]]; then
  # Images already published: the Atlas release's convert image, by digest.
  in_registry "${server}" "${ATLAS_CONVERT_IMAGE}" ||
    fail "ATLAS_CONVERT_IMAGE is not ${server}/<repository>@sha256:<64 hex>; production is unchanged."
  image="${ATLAS_CONVERT_IMAGE}"
elif [[ -n "${ATLAS_APP_IMAGE:-}" || "${ATLAS_CONVERT_IMAGE:-}" == none ]]; then
  fail "This deployment runs ${convert_app}, but no ATLAS_CONVERT_IMAGE names the Atlas release's atlas-convert image; the app is unchanged."
else
  digest="$(az acr repository show --name "${ATLAS_ACR_NAME}" \
    --image "atlas-convert:${ATLAS_RUN_ID}" --query digest --output tsv)"
  [[ "${digest}" =~ ^sha256:[0-9a-f]{64}$ ]] ||
    fail "Run ${ATLAS_RUN_ID} pushed no atlas-convert image; production is unchanged."
  image="${server}/atlas-convert@${digest}"
fi
az containerapp update --name "${convert_app}" --resource-group "${ATLAS_RESOURCE_GROUP}" \
  --container-name atlas-convert --image "${image}" --output none
log "Convert service ${convert_app} on ${image}."
