#!/usr/bin/env bash
# Reference for deploying already-published Atlas images to your own
# installation; Atlas's release never runs it (a release only builds, checks
# and publishes images; see Atlas's docs/release-artifacts.md).
#
# Prints the ATLAS_RELEASE_VERSION of the revision that serves production
# (empty when none is recorded) and nothing else on stdout: the deploy steps
# read it as the deployed version.
#
# On stderr it also names the last good release to roll back to (DG-81): the
# newest active revision that takes no traffic, which rollout.sh keeps active
# as the previous release. Each revision is shown with its version and commit.
# A commit that is empty or a registry run's acr-run-<id> stand-in shows as
# "commit not recorded": that run was not given the source commit.
#
# Step outputs: serving_revision, serving_version, serving_commit,
# rollback_revision, rollback_version, rollback_commit (a commit output is
# empty when the commit is not recorded; the rollback outputs are empty when
# no other revision is active).
#
# Environment: ATLAS_RESOURCE_GROUP, ATLAS_CONTAINER_APP.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source-path=SCRIPTDIR source=lib.sh
source "${here}/lib.sh"

require_env ATLAS_RESOURCE_GROUP ATLAS_CONTAINER_APP
app="${ATLAS_CONTAINER_APP}"
rg="${ATLAS_RESOURCE_GROUP}"

# ATLAS_RELEASE_COMMIT of a revision's atlas container, empty when it is unset
# or only a registry run's acr-run-<id> stand-in.
revision_commit() {
  az containerapp revision show --name "${app}" --resource-group "${rg}" --revision "$1" --output json |
    jq -r '[.properties.template.containers[]? | select(.name == "atlas") | .env[]?
      | select(.name == "ATLAS_RELEASE_COMMIT") | .value][0] // empty
      | if startswith("acr-run-") then "" else . end'
}

revision="$(serving_revision "${app}" "${rg}")"
version="$(revision_version "${app}" "${rg}" "${revision}")"
commit="$(revision_commit "${revision}")"
log "Production is served by ${revision} (release ${version:-not recorded}, ${commit:-commit not recorded})."

rollback="$(az containerapp revision list --name "${app}" --resource-group "${rg}" --output json |
  jq -r --arg serving "${revision}" '
    [ .[] | select(.properties.active == true and .name != $serving) ]
    | sort_by(.properties.createdTime // "") | last | .name // empty')"
rollback_version=""
rollback_commit=""
if [[ -n "${rollback}" ]]; then
  rollback_version="$(revision_version "${app}" "${rg}" "${rollback}")"
  rollback_commit="$(revision_commit "${rollback}")"
  log "The last good release to roll back to is ${rollback} (release ${rollback_version:-not recorded}, ${rollback_commit:-commit not recorded})."
else
  log "No other revision is active; there is no release to roll back to."
fi

set_output serving_revision "${revision}"
set_output serving_version "${version}"
set_output serving_commit "${commit}"
set_output rollback_revision "${rollback}"
set_output rollback_version "${rollback_version}"
set_output rollback_commit "${rollback_commit}"
printf '%s\n' "${version}"
