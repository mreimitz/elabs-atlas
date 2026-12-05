#!/usr/bin/env bash
# Part of the reference for deploying already-published Atlas images to your
# own installation; Atlas's release never runs it (a release only builds,
# checks and publishes images; see Atlas's docs/release-artifacts.md).
#
# Starts one execution of the atlas-admin job to grant the first Atlas
# administrator (docs/managed-deployment.md, "Provisioning order", step 6).
# Run it on your own machine after `az login`, once you have signed in to
# Atlas:
#
#   bash scripts/deploy/start-admin-bootstrap.sh --resource-group <rg> \
#     --actor <your Atlas subject ID> --object-id <Entra object ID> \
#     --reason <text> --ticket <reference> \
#     [--apply --expect-plan <sha256:...>] [--job atlas-admin]
#
# Without --apply the job previews the change and writes nothing; its log
# shows the plan digest to pass with --apply --expect-plan.
#
# Your session cookie value (__Host-atlas_session) is read from a hidden
# prompt, or from standard input when that is not a terminal, never from the
# arguments. It reaches the job only inside an execution template
# (`az containerapp job start --yaml`), written with mode 0600 into a private
# temporary directory that is removed on every exit. The template copies the
# job's own image, command, environment (secret references included) and
# resources from `az containerapp job show` and adds the administrator CLI's
# arguments and ATLAS_ADMIN_SESSION_TOKEN. It cannot carry volume mounts, so
# a job that mounts one is refused. The token is visible to readers of the
# job execution: sign out of Atlas afterwards, which revokes it.
#
# Environment: optional ATLAS_JOB_TIMEOUT_SECONDS (900) and
# ATLAS_POLL_SECONDS (10).
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/deploy/lib.sh
source "${here}/lib.sh"

usage() {
  cat >&2 <<'EOF'
Usage: start-admin-bootstrap.sh --resource-group <rg> --actor <Atlas subject ID>
  --object-id <Entra object ID> --reason <text> --ticket <reference>
  [--apply --expect-plan <sha256:...>] [--job atlas-admin]
The session cookie value is read from a hidden prompt or standard input.
EOF
}

rg=""
actor=""
object_id=""
reason=""
ticket=""
apply=false
expect_plan=""
job="atlas-admin"
value_of() {
  [[ $# -ge 2 && -n "$2" && "$2" != --* ]] || {
    usage
    fail "$1 needs a value."
  }
}
while (($# > 0)); do
  case "$1" in
    --resource-group | --actor | --object-id | --reason | --ticket | --expect-plan | --job)
      value_of "$@"
      case "$1" in
        --resource-group) rg="$2" ;;
        --actor) actor="$2" ;;
        --object-id) object_id="$2" ;;
        --reason) reason="$2" ;;
        --ticket) ticket="$2" ;;
        --expect-plan) expect_plan="$2" ;;
        --job) job="$2" ;;
      esac
      shift 2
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
[[ "${rg}" =~ ^[A-Za-z0-9._()-]{1,90}$ ]] || fail "--resource-group must be a resource group name."
[[ "${job}" =~ ^[a-z][a-z0-9-]{0,30}[a-z0-9]$ ]] || fail "--job must be a Container Apps job name."
[[ "${actor}" =~ ${uuid} ]] || fail "--actor must be your Atlas subject ID, a lowercase UUID (Settings > Access > Identity)."
[[ "${object_id}" =~ ${uuid} ]] || fail "--object-id must be a lowercase Entra object ID (az ad signed-in-user show --query id -o tsv)."
for field in reason ticket; do
  value="${!field}"
  limit=500
  [[ "${field}" == ticket ]] && limit=200
  if [[ -z "${value}" || ${#value} -gt ${limit} || "${value}" =~ [[:cntrl:]] ]]; then
    fail "--${field} is required: one line of at most ${limit} characters."
  fi
done
if [[ "${apply}" == true ]]; then
  [[ "${expect_plan}" =~ ^sha256:[a-f0-9]{64}$ ]] || fail "--apply requires --expect-plan with the digest of a reviewed preview."
elif [[ -n "${expect_plan}" ]]; then
  fail "--expect-plan requires --apply."
fi
timeout="${ATLAS_JOB_TIMEOUT_SECONDS:-900}"
poll="${ATLAS_POLL_SECONDS:-10}"
[[ "${timeout}" =~ ^[0-9]+$ && "${poll}" =~ ^[0-9]+$ ]] || fail "ATLAS_JOB_TIMEOUT_SECONDS and ATLAS_POLL_SECONDS must be whole seconds."

# The session token: never an argument, never echoed.
token=""
if [[ -t 0 ]]; then
  printf 'Atlas session cookie value (__Host-atlas_session; input hidden): ' >&2
  IFS= read -r -s token || true
  printf '\n' >&2
else
  IFS= read -r token || true
fi
token="${token%$'\r'}"
token="${token#__Host-atlas_session=}"
[[ "${token}" =~ ^[A-Za-z0-9_-]{43}$ ]] || fail "That is not an Atlas session cookie value (43 characters of A-Z a-z 0-9 _ -)."

umask 077
work="$(mktemp -d "${TMPDIR:-/tmp}/atlas-admin-bootstrap.XXXXXX")"
cleanup() {
  rm -rf "${work}"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
chmod 700 "${work}"

log "Reading job ${job} in ${rg}."
az containerapp job show --name "${job}" --resource-group "${rg}" --output json >"${work}/job.json" ||
  fail "Could not read job ${job} in ${rg} (are you signed in with az login?)."
# Exactly the administrator bootstrap: one container named like the job,
# running the administrator CLI, with no init container or volume mount
# (an execution template cannot carry mounts).
jq -e --arg job "${job}" '
  .properties.template as $t
  | ($t.containers | length) == 1
    and $t.containers[0].name == $job
    and $t.containers[0].command == ["node", "scripts/admin-managed.mjs"]
    and (($t.initContainers // []) | length) == 0
    and (($t.containers[0].volumeMounts // []) | length) == 0
    and ($t.containers[0].image | type) == "string"' "${work}/job.json" >/dev/null ||
  fail "Job ${job} is not the administrator bootstrap job of infra/azure/modules/jobs.bicep (one container ${job} running node scripts/admin-managed.mjs without volume mounts); nothing was started."

# The execution template, as JSON (a subset of YAML) with ASCII escapes; the
# token arrives on standard input from a shell builtin, never in an argument.
printf '%s' "${token}" |
  jq --raw-input --slurp --ascii-output \
    --slurpfile job "${work}/job.json" \
    --arg actor "${actor}" --arg object "${object_id}" \
    --arg reason "${reason}" --arg ticket "${ticket}" \
    --arg apply "${apply}" --arg plan "${expect_plan}" '
    . as $token
    | $job[0].properties.template.containers[0] as $c
    | {containers: [{
        name: $c.name,
        image: $c.image,
        command: $c.command,
        args: (["--actor", $actor, "--object-id", $object, "--grant",
                "--reason", $reason, "--ticket", $ticket]
               + (if $apply == "true" then ["--apply", "--expect-plan", $plan] else [] end)),
        env: ([($c.env // [])[]
                | select(.name != "ATLAS_ADMIN_SESSION_TOKEN")
                | if .secretRef then {name, secretRef} else {name, value} end]
              + [{name: "ATLAS_ADMIN_SESSION_TOKEN", value: $token}]),
        resources: (($c.resources // {}) | {cpu, memory} | with_entries(select(.value != null)))
      }]}' >"${work}/execution.yaml"
chmod 600 "${work}/execution.yaml"
token=""

mode="preview"
[[ "${apply}" == true ]] && mode="apply"
log "Starting one ${mode} execution of ${job}."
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
printf 'Its output (the plan digest of a preview, or the result) is the console log of that execution:\n'
printf '  Azure portal: Container Apps job %s > Execution history > %s > Console logs\n' "${job}" "${execution}"
printf '  Log Analytics: ContainerAppConsoleLogs_CL | where ContainerJobName_s == "%s" and ContainerGroupName_s startswith "%s" | project TimeGenerated, Log_s\n' "${job}" "${execution}"
printf 'Sign out of Atlas when you are done: that revokes the session token the execution received.\n'
[[ "${status}" == Succeeded ]]
