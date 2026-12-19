#!/usr/bin/env bash
# Part of the reference for deploying already-published Atlas images to your
# own installation; Atlas's release never runs it (a release only builds,
# checks and publishes images; see Atlas's docs/release-artifacts.md).
#
# Starts one execution of the atlas-restore job: documents of one nightly
# backup commit restored into the running server, never overwriting anything
# (docs/managed-runbooks.md, "8a. Documents from the nightly git backup").
# Run it on your own machine after `az login`, within 15 minutes of signing
# in to Atlas as an administrator:
#
#   bash scripts/deploy/start-restore.sh --resource-group <rg> \
#     --actor <your Atlas subject ID> --commit <40-character backup commit> \
#     (--document <id>... | --path <backup path>... | --all) \
#     [--fallback-folder <folder ID>] [--skip-review-history] \
#     [--without-table-rows] \
#     [--apply --expect-plan <sha256:...> --confirm <app> --confirm <app>] \
#     [--app atlas] [--job atlas-restore]
#
# A restore test (docs/managed-runbooks.md, "9h. Restore test"): with --test
# instead of --apply the job checks and plans the same restore, writes no
# content and records how the test ended. After a test restore of the database
# into a separate server (8b), record how that one ended, without a commit:
#
#   bash scripts/deploy/start-restore.sh --resource-group <rg> \
#     --actor <your Atlas subject ID> --record-database-test passed|failed
#
# Without --apply the job previews and writes nothing; its log shows the plan
# digest to pass with --apply --expect-plan. Applying also needs the app's
# name twice (--confirm), the same as --app. There is no target parameter:
# the job restores into the database of the server it belongs to.
#
# A selection holding tables needs --without-table-rows (DG-594): the job has
# no storage for the nightly row dump, so it restores their definitions empty;
# their rows come back afterwards from the row dump (docs/managed-runbooks.md,
# 8c).
#
# The job exists only when the template ran with restoreJob=true, which needs
# the Key Vault secret atlas-backup-git-read-key (a read-only deploy key of
# the backup repository); without it this script refuses before starting
# anything. The image is the one atlas-migrate runs, which every deployment
# updates, so the restore runs the code of the release that is live.
#
# Your session cookie value (__Host-atlas_session) is read from a hidden
# prompt, or from standard input when that is not a terminal, never from the
# arguments. It reaches the job only inside an execution template
# (`az containerapp job start --yaml`), written with mode 0600 into a private
# temporary directory that is removed on every exit. The token is visible to
# readers of the job execution, which a deploy identity can read: sign out
# of Atlas right after the run, which revokes it.
#
# Environment: optional ATLAS_JOB_TIMEOUT_SECONDS (3900) and
# ATLAS_POLL_SECONDS (10).
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/deploy/lib.sh
source "${here}/lib.sh"

usage() {
  cat >&2 <<'EOF'
Usage: start-restore.sh --resource-group <rg> --actor <Atlas subject ID>
  --commit <40-character backup commit>
  (--document <id>... | --path <backup path>... | --all) [--fallback-folder <folder ID>]
  [--skip-review-history] [--without-table-rows]
  [--test | --apply --expect-plan <sha256:...> --confirm <app> --confirm <app>]
  [--app atlas] [--job atlas-restore]
Or: start-restore.sh --resource-group <rg> --actor <Atlas subject ID>
  --record-database-test passed|failed [--job atlas-restore]
The session cookie value is read from a hidden prompt or standard input.
EOF
}

rg=""
actor=""
commit=""
fallback=""
all=false
skip_history=false
without_table_rows=false
apply=false
run_test=false
database_test=""
expect_plan=""
app="atlas"
job="atlas-restore"
image_job="atlas-migrate"
documents=()
paths=()
confirms=()
value_of() {
  [[ $# -ge 2 && -n "$2" && "$2" != --* ]] || {
    usage
    fail "$1 needs a value."
  }
}
while (($# > 0)); do
  case "$1" in
    --resource-group | --actor | --commit | --fallback-folder | --expect-plan | --record-database-test | --app | --job | --document | --path | --confirm)
      value_of "$@"
      case "$1" in
        --resource-group) rg="$2" ;;
        --actor) actor="$2" ;;
        --commit) commit="$2" ;;
        --fallback-folder) fallback="$2" ;;
        --expect-plan) expect_plan="$2" ;;
        --record-database-test) database_test="$2" ;;
        --app) app="$2" ;;
        --job) job="$2" ;;
        --document) documents+=("$2") ;;
        --path) paths+=("$2") ;;
        --confirm) confirms+=("$2") ;;
      esac
      shift 2
      ;;
    --all)
      all=true
      shift
      ;;
    --skip-review-history)
      skip_history=true
      shift
      ;;
    --without-table-rows)
      without_table_rows=true
      shift
      ;;
    --test)
      run_test=true
      shift
      ;;
    --apply)
      apply=true
      shift
      ;;
    -h | --help)
      usage
      exit 0
      ;;
    *)
      # Not echoed: it could be a pasted token.
      usage
      fail "Unexpected argument; the session cookie value is never an argument."
      ;;
  esac
done

uuid='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
name='^[a-z][a-z0-9-]{0,30}[a-z0-9]$'
[[ "${rg}" =~ ^[A-Za-z0-9._()-]{1,90}$ ]] || fail "--resource-group must be a resource group name."
[[ "${job}" =~ ${name} ]] || fail "--job must be a Container Apps job name."
[[ "${app}" =~ ${name} ]] || fail "--app must be a Container App name."
[[ "${actor}" =~ ${uuid} ]] || fail "--actor must be your Atlas subject ID, a lowercase UUID (Settings > Access > Identity)."
if [[ -n "${database_test}" ]]; then
  [[ "${database_test}" == passed || "${database_test}" == failed ]] || fail "--record-database-test must be passed or failed."
else
  [[ "${commit}" =~ ^[0-9a-f]{40}$ ]] || fail "--commit must be the full 40-character lowercase SHA of the backup commit to restore from."
fi
[[ -z "${fallback}" || "${fallback}" =~ ${uuid} ]] || fail "--fallback-folder must be a lowercase UUID."
selections=0
((${#documents[@]} > 0)) && selections=$((selections + 1))
((${#paths[@]} > 0)) && selections=$((selections + 1))
[[ "${all}" == true ]] && selections=$((selections + 1))
if [[ -n "${database_test}" ]]; then
  if [[ -n "${commit}" || -n "${fallback}" || "${skip_history}" == true || "${without_table_rows}" == true || "${apply}" == true || "${run_test}" == true ]] || ((selections > 0)); then
    fail "--record-database-test only records a test that is already done: it takes no commit, no selection and no other option."
  fi
else
  ((selections == 1)) || fail "Choose exactly one of --document, --path or --all."
fi
if [[ "${run_test}" == true ]]; then
  [[ "${apply}" == false ]] || fail "--test writes no content: it cannot be combined with --apply."
  [[ "${skip_history}" == false ]] || fail "--test checks everything a document comes back with: it cannot be combined with --skip-review-history."
  [[ "${without_table_rows}" == false ]] || fail "--test checks the documents of the backup: it cannot be combined with --without-table-rows."
fi
for document in ${documents[@]+"${documents[@]}"}; do
  [[ "${document}" =~ ${uuid} ]] || fail "--document must be a lowercase UUID."
done
for path in ${paths[@]+"${paths[@]}"}; do
  if [[ ${#path} -gt 1024 || "${path}" =~ [[:cntrl:]] ]]; then
    fail "--path must be one line of at most 1024 characters."
  fi
done
if [[ "${apply}" == true ]]; then
  [[ "${expect_plan}" =~ ^sha256:[a-f0-9]{64}$ ]] || fail "--apply requires --expect-plan with the digest of a reviewed preview."
  if [[ ${#confirms[@]} -ne 2 || "${confirms[0]}" != "${app}" || "${confirms[1]}" != "${app}" ]]; then
    fail "--apply writes into the running server ${app}: confirm by passing --confirm ${app} twice."
  fi
else
  [[ -z "${expect_plan}" ]] || fail "--expect-plan requires --apply."
  ((${#confirms[@]} == 0)) || fail "--confirm requires --apply."
fi
timeout="${ATLAS_JOB_TIMEOUT_SECONDS:-3900}"
poll="${ATLAS_POLL_SECONDS:-10}"
[[ "${timeout}" =~ ^[0-9]+$ && "${poll}" =~ ^[0-9]+$ ]] || fail "ATLAS_JOB_TIMEOUT_SECONDS and ATLAS_POLL_SECONDS must be whole seconds."

# The session token: never an argument, never echoed.
token=""
if [[ -t 0 ]]; then
  printf 'Atlas session cookie value (__Host-atlas_session, signed in within 15 minutes; input hidden): ' >&2
  IFS= read -r -s token || true
  printf '\n' >&2
else
  IFS= read -r token || true
fi
token="${token%$'\r'}"
token="${token#__Host-atlas_session=}"
[[ "${token}" =~ ^[A-Za-z0-9_-]{43}$ ]] || fail "That is not an Atlas session cookie value (43 characters of A-Z a-z 0-9 _ -)."

umask 077
work="$(mktemp -d "${TMPDIR:-/tmp}/atlas-restore.XXXXXX")"
cleanup() {
  rm -rf "${work}"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
chmod 700 "${work}"

if [[ "${apply}" == true ]]; then
  log "Checking that ${app} is the Container App in ${rg}."
  az containerapp show --name "${app}" --resource-group "${rg}" --output json >"${work}/app.json" ||
    fail "Could not read the Container App ${app} in ${rg}; nothing was started."
  jq -e --arg app "${app}" '.name == $app' "${work}/app.json" >/dev/null ||
    fail "The Container App in ${rg} is not named ${app}; nothing was started."
fi

log "Reading job ${job} in ${rg}."
az containerapp job show --name "${job}" --resource-group "${rg}" --output json >"${work}/job.json" ||
  fail "Could not read job ${job} in ${rg}. It exists only after a deployment with restoreJob=true, which needs the Key Vault secret atlas-backup-git-read-key (a read-only deploy key of the backup repository, never the backup job's push key); or you are not signed in with az login. Nothing was started."
# Exactly the restore job: manual, one container named like the job, running
# the restore job script, with no init container or volume mount (an
# execution template cannot carry mounts).
jq -e --arg job "${job}" '
  .properties.template as $t
  | .properties.configuration.triggerType == "Manual"
    and ($t.containers | length) == 1
    and $t.containers[0].name == $job
    and $t.containers[0].command == ["node", "scripts/restore-job.mjs"]
    and (($t.initContainers // []) | length) == 0
    and (($t.containers[0].volumeMounts // []) | length) == 0' "${work}/job.json" >/dev/null ||
  fail "Job ${job} is not the restore job of infra/azure/modules/jobs.bicep (manual, one container ${job} running node scripts/restore-job.mjs without volume mounts); nothing was started."

# The ops image of the release that is live: the one atlas-migrate runs.
log "Reading the ops image of ${image_job}."
az containerapp job show --name "${image_job}" --resource-group "${rg}" --output json >"${work}/image.json" ||
  fail "Could not read job ${image_job} in ${rg}; nothing was started."
image="$(jq -r '.properties.template.containers[0].image // empty' "${work}/image.json")"
[[ ${#image} -le 512 && "${image}" =~ ^[A-Za-z0-9./:@_-]+$ ]] || fail "Job ${image_job} has no readable image; nothing was started."

# The restore CLI's arguments, without the backup directory (restore-job.mjs
# adds its own checkout).
args=()
[[ -n "${commit}" ]] && args+=(--commit "${commit}")
args+=(--actor "${actor}")
[[ -n "${database_test}" ]] && args+=(--record-database-test "${database_test}")
for document in ${documents[@]+"${documents[@]}"}; do args+=(--document "${document}"); done
for path in ${paths[@]+"${paths[@]}"}; do args+=(--path "${path}"); done
[[ "${all}" == true ]] && args+=(--all)
[[ -n "${fallback}" ]] && args+=(--fallback-folder "${fallback}")
[[ "${skip_history}" == true ]] && args+=(--skip-review-history)
[[ "${without_table_rows}" == true ]] && args+=(--without-table-rows)
[[ "${run_test}" == true ]] && args+=(--test)
[[ "${apply}" == true ]] && args+=(--apply --expect-plan "${expect_plan}")

# One argument per line (every value was checked to hold no control
# character), read back by jq as a JSON array: no argument ever reaches jq's
# own option parser.
printf '%s\n' "${args[@]}" | jq --raw-input --slurp --ascii-output 'split("\n") | .[:-1]' >"${work}/args.json"

# The execution template, as JSON (a subset of YAML) with ASCII escapes; the
# token arrives on standard input from a shell builtin, never in an argument.
printf '%s' "${token}" |
  jq --raw-input --slurp --ascii-output \
    --slurpfile job "${work}/job.json" \
    --slurpfile argv "${work}/args.json" \
    --arg image "${image}" '
    . as $token
    | $job[0].properties.template.containers[0] as $c
    | {containers: [{
        name: $c.name,
        image: $image,
        command: $c.command,
        args: $argv[0],
        env: ([($c.env // [])[]
                | select(.name != "ATLAS_RESTORE_SESSION_TOKEN")
                | if .secretRef then {name, secretRef} else {name, value} end]
              + [{name: "ATLAS_RESTORE_SESSION_TOKEN", value: $token}]),
        resources: (($c.resources // {}) | {cpu, memory} | with_entries(select(.value != null)))
      }]}' >"${work}/execution.yaml"
chmod 600 "${work}/execution.yaml"
token=""

mode="preview"
[[ "${apply}" == true ]] && mode="apply"
[[ "${run_test}" == true ]] && mode="restore test"
[[ -n "${database_test}" ]] && mode="record-only"
log "Starting one ${mode} execution of ${job} (${commit:+backup commit ${commit}, }image ${image})."
az containerapp job start --name "${job}" --resource-group "${rg}" \
  --yaml "${work}/execution.yaml" --output json >"${work}/start.json" ||
  fail "Job ${job} did not start."
execution="$(jq -r '.name // empty' "${work}/start.json")"
[[ "${execution}" =~ ^[A-Za-z0-9-]{1,100}$ ]] || fail "Job ${job} started, but its execution name is unknown; check its execution history."
log "Execution ${execution} started."

status="Unknown"
deadline=$((SECONDS + timeout))
while true; do
  # The execution includes its template (the token), so only its status is
  # read. A transient CLI error is not a result: keep waiting.
  status="$(az containerapp job execution show --name "${job}" --resource-group "${rg}" \
    --job-execution-name "${execution}" --output json | jq -r '.properties.status // "Unknown"')" ||
    status="Unknown"
  case "${status}" in
    Succeeded | Failed | Stopped | Degraded) break ;;
  esac
  if ((SECONDS >= deadline)); then
    status="still running after ${timeout} s"
    break
  fi
  sleep "${poll}"
done

printf 'Execution %s of %s: %s.\n' "${execution}" "${job}" "${status}"
printf 'Its report (the plan digest of a preview, or each item'"'"'s result, documents by ID) is the console log of that execution:\n'
printf '  Azure portal: Container Apps job %s > Execution history > %s > Console logs\n' "${job}" "${execution}"
printf '  Log Analytics: ContainerAppConsoleLogs_CL | where ContainerJobName_s == "%s" and ContainerGroupName_s startswith "%s" | project TimeGenerated, Log_s\n' "${job}" "${execution}"
printf 'Sign out of Atlas now: that revokes the session token the execution received.\n'
[[ "${status}" == Succeeded ]]
