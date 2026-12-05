#!/usr/bin/env bash
# Part of the reference for deploying already-published Atlas images to your
# own installation; Atlas's release never runs it (a release only builds,
# checks and publishes images; see Atlas's docs/release-artifacts.md).
#
# Offline checks of the deployment definitions; no network and no Azure login:
# actionlint (which also runs shellcheck on workflow run blocks), shellcheck
# of scripts/deploy and of the edition template's deploy kit (whose Azure
# rollout scripts are copies of scripts/deploy's), and the Bicep compiler and
# linter, failing on any warning. The Bicep binary is taken from PATH or
# ~/.azure/bin/bicep and is called directly, never through `az bicep`, which
# may download or check for updates. Not part of `pnpm check`: CI does not
# install these tools.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."

missing=()
command -v actionlint >/dev/null || missing+=(actionlint)
command -v shellcheck >/dev/null || missing+=(shellcheck)
bicep="$(command -v bicep || true)"
if [[ -z "${bicep}" && -x "${HOME}/.azure/bin/bicep" ]]; then
  bicep="${HOME}/.azure/bin/bicep"
fi
[[ -n "${bicep}" ]] || missing+=(bicep)
if ((${#missing[@]} > 0)); then
  echo "infra:lint needs ${missing[*]} (none is downloaded automatically)." >&2
  exit 1
fi

actionlint
shellcheck -x scripts/deploy/*.sh edition-template/deploy/*.sh edition-template/deploy/*/*.sh
build="$("${bicep}" build infra/azure/main.bicep --stdout 2>&1 >/dev/null)"
lint="$("${bicep}" lint infra/azure/main.bicep 2>&1)"
if [[ -n "${build}${lint}" ]]; then
  printf '%s\n%s\n' "${build}" "${lint}" >&2
  exit 1
fi
echo "infra:lint passed (actionlint, shellcheck, bicep build and lint)."
