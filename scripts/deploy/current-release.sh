#!/usr/bin/env bash
# Prints the ATLAS_RELEASE_VERSION of the revision that serves production
# (empty when none is recorded) and records the revision and version as step
# outputs (serving_revision, serving_version).
#
# Environment: ATLAS_RESOURCE_GROUP, ATLAS_CONTAINER_APP.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source-path=SCRIPTDIR source=lib.sh
source "${here}/lib.sh"

require_env ATLAS_RESOURCE_GROUP ATLAS_CONTAINER_APP
app="${ATLAS_CONTAINER_APP}"
rg="${ATLAS_RESOURCE_GROUP}"

revision="$(serving_revision "${app}" "${rg}")"
version="$(revision_version "${app}" "${rg}" "${revision}")"
log "Production is served by ${revision} (release ${version:-not recorded})."
set_output serving_revision "${revision}"
set_output serving_version "${version}"
printf '%s\n' "${version}"
