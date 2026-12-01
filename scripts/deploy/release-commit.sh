#!/usr/bin/env bash
# First step of the registry release task (infra/azure/release-task.yaml,
# DG-61): the task builds only the commit that /release tested. /release
# runs its gate on one commit of GitHub main and starts the task with that
# commit's full SHA (`az acr task run --set commit=<sha>`); the task clones
# the head of main. This script refuses the run, before anything is built or
# changed, unless the clone's commit is exactly that SHA. A run started
# without the value, or after main moved past the tested commit, stops here.
# The release step then records the same SHA on the revision
# (ATLAS_RUN_COMMIT), instead of `acr-run-<id>`.
#
# Where tests run stays on the operator's machine (owner decision 2026-12-01,
# following the owner decision of 2026-11-06 that local proof runs are the
# only gate; the owner may move them into the task later).
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/deploy/lib.sh
source "${here}/lib.sh"

expected="${ATLAS_RELEASE_SHA:-}"
# An unset task value renders as an empty string or "<no value>".
[[ "${expected}" =~ ^[0-9a-f]{40}$ ]] ||
  fail "The release task needs the full SHA of the commit /release tested (az acr task run --set commit=<sha>); got '${expected:0:64}'. Nothing was built."

# The clone may belong to another user than the step's container, so git's
# ownership check is waived for this one read-only command.
head="$(git -c safe.directory='*' rev-parse --verify 'HEAD^{commit}' 2>/dev/null)" ||
  fail "The task's clone has no readable git commit, so it cannot be matched to ${expected}. Nothing was built."

[[ "${head}" == "${expected}" ]] ||
  fail "The task's clone is at ${head}, not the tested commit ${expected}: main moved after /release tested it. Run /release again. Nothing was built."

log "Building the tested commit ${expected}."
