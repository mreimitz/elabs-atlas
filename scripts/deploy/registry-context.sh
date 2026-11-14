#!/usr/bin/env bash
# Prepares the build context of the registry release task
# (infra/azure/release-task.yaml) before the images are built. Runs in the
# task's clone of the repository, which holds tracked files only.
#
# The registry's builder ignores the root .dockerignore's file exceptions
# below a nested folder (`!workspace/starters/*/*.yaml`,
# `!workspace/components/**/*.yaml`), so released images lost starter,
# example, template and component files. Here the four release folders are
# re-included as whole folders, ahead of the explicit exclusions, after
# every file in them that is not YAML has been removed from the clone. The
# image then receives the same files as a local build. The committed
# .dockerignore stays unchanged.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/deploy/lib.sh
source "${here}/lib.sh"

ignore=.dockerignore
marker='# Explicit exclusions apply even below allowed directories.'
folders=(workspace/starters workspace/examples workspace/templates workspace/components)

# prune DIR: removes every file below DIR that is not YAML.
prune() {
  local entry
  for entry in "$1"/* "$1"/.[!.]* "$1"/..?*; do
    [[ -e "${entry}" || -L "${entry}" ]] || continue
    if [[ -d "${entry}" && ! -L "${entry}" ]]; then
      prune "${entry}"
    elif [[ "${entry}" != *.yaml ]]; then
      rm -f -- "${entry}"
    fi
  done
}

for folder in "${folders[@]}"; do
  [[ -d "${folder}" ]] || fail "The clone has no ${folder}."
  prune "${folder}"
done

found=0
out=""
while IFS= read -r line || [[ -n "${line}" ]]; do
  if [[ "${line}" == "${marker}" ]]; then
    found=1
    for folder in "${folders[@]}"; do
      out+="!${folder}/"$'\n'
    done
  fi
  out+="${line}"$'\n'
done <"${ignore}"
((found)) || fail "${ignore} has no line \"${marker}\"; update scripts/deploy/registry-context.sh."
printf '%s' "${out}" >"${ignore}"
log "Build context ready: ${#folders[@]} release folders re-included, YAML only."
