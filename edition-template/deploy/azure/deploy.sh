#!/bin/sh
# Reference for deploying already-published Atlas images to your own
# installation; Atlas's release never runs it (a release only builds, checks
# and publishes images; see Atlas's docs/release-artifacts.md).
#
# Step 5 of contract C5 for the target azure (DG-402): rolls the edition out by digest to an
# existing Azure Container Apps deployment (docs/deploy-to-azure.md of Atlas). Started by the
# kit's entry, deploy/deploy.sh azure, which checked settings.json. Needs the Azure CLI, signed
# in with the right to run the registry task; nothing else runs on this machine.
#
#   deploy/deploy.sh azure [<image>@sha256:<digest>]
#
# It starts the registry task settings.json names (registryTask, created from
# release-task.yaml) with the digest and the Atlas release's operations, render and convert
# images (from the env file; the convert image may be none), and waits for its run. The task
# runs release.sh in the registry, under the task's managed identity: one deployment at a
# time, the migration with the operations image
# before the switch, then rollout.sh, which starts the digest as a revision without traffic,
# checks /health/ready, /api/version (the release it named), /api/session and /mcp, moves the
# traffic only then, checks again and moves it back if that fails. A failed run therefore
# leaves the traffic on the revision that served before.
#
# The digest defaults to the one push.sh recorded (.atlas-release/digest of the template); a
# tag is refused. Every image must already be in the deployment's registry (push.sh pushes the
# edition image there; env.example says how to import the others). The env file is
# ATLAS_ENV_FILE, default .env beside this script; it is read, never run, and only its
# image lines are used and printed. settings.json holds names only.
# ATLAS_DEPLOY_TIMEOUT_SECONDS (default 9000: the task's queue wait and its step) and
# ATLAS_DEPLOY_POLL_SECONDS (default 30) bound the wait.
# The last line printed is the digest. Exit 0 rolled out; 1 the run did not succeed (or did
# not finish in time: it may still be running); 2 wrong usage: no digest, not a digest, a
# setting missing or still a placeholder, no env file or an image line missing or not a digest
# (ATLAS_CONVERT_IMAGE may be missing or none: no convert service), or no az.
set -eu
caller=$PWD
cd "$(dirname "$0")"
usage() {
  echo "deploy.sh: $1" >&2
  exit 2
}

if [ $# -gt 0 ] && [ "${1#-}" = "$1" ]; then
  digest=$1
  shift
elif [ -s ../../.atlas-release/digest ]; then
  digest=$(cat ../../.atlas-release/digest)
else
  usage 'no digest: pass <image>@sha256:<digest>, or run ./push.sh first (it records the digest in .atlas-release/digest)'
fi
[ $# -eq 0 ] || usage "unexpected argument \"$1\": the azure target takes only the digest"
# <image>@sha256:<64 hex>, and nothing else.
is_digest() {
  case $1 in
    "" | *[!A-Za-z0-9._/:@-]* | *@*@* | @*) return 1 ;;
    *@sha256:*) ;;
    *) return 1 ;;
  esac
  hex=${1##*@sha256:}
  case $hex in
    *[!0-9a-f]*) return 1 ;;
  esac
  [ ${#hex} -eq 64 ]
}
if ! is_digest "$digest"; then
  case $digest in
    *[!A-Za-z0-9._/:@-]* | *@*@* | @* | *@sha256:*) usage "\"$digest\" is not <image>@sha256:<64 hex>" ;;
    *) usage "\"$digest\" is not a digest: deployments pin <image>@sha256:<64 hex>, never a tag" ;;
  esac
fi

# setting <key>: the one "<key>": "<value>" line of settings.json, a filled-in Azure name.
setting() {
  value=$(sed -n "s/^[[:space:]]*\"$1\":[[:space:]]*\"\\([^\"]*\\)\",\\{0,1\\}[[:space:]]*\$/\\1/p" settings.json)
  case $value in
    "" | *"
"* | *[!A-Za-z0-9._-]*) usage "settings.json: azure.$1 is \"$value\"; set it to the deployment's name (letters, digits, . _ -)" ;;
  esac
  printf '%s' "$value"
}
subscription=$(setting subscription)
group=$(setting resourceGroup)
registry=$(setting registry)
task=$(setting registryTask)
app=$(setting containerApp)

env_file=${ATLAS_ENV_FILE:-}
case $env_file in
  "") env_file=$PWD/.env ;;
  /*) ;;
  *) env_file=$caller/$env_file ;;
esac
[ -f "$env_file" ] || usage "no env file at $env_file: copy env.example there and fill it in, or set ATLAS_ENV_FILE"
# image <key>: the one <key>= line of the env file, a digest. Only these lines are read.
image() {
  lines=$(grep -c "^$1=" "$env_file" || true)
  [ "$lines" = 1 ] || usage "$env_file has $lines $1 lines; keep exactly one"
  value=$(sed -n "s/^$1=//p" "$env_file" | tr -d '\r')
  is_digest "$value" || usage "$1 in $env_file is not <image>@sha256:<64 hex>"
  printf '%s' "$value"
}
ops=$(image ATLAS_OPS_IMAGE)
render=$(image ATLAS_RENDER_IMAGE)
# The convert image is optional (DG-578): no line, or none, when the deployment runs no
# convert service; release.sh stops if it runs one all the same.
convert=none
if grep -q '^ATLAS_CONVERT_IMAGE=' "$env_file" &&
  [ "$(sed -n 's/^ATLAS_CONVERT_IMAGE=//p' "$env_file" | tr -d '\r')" != none ]; then
  convert=$(image ATLAS_CONVERT_IMAGE)
fi
command -v az >/dev/null 2>&1 || usage 'az not found; install the Azure CLI and sign in (az login)'

echo "deploy.sh: deploying $digest to $app ($group) with the task $task of $registry" >&2
echo "deploy.sh: operations $ops, render $render, convert $convert" >&2
run=$(az acr task run --subscription "$subscription" --registry "$registry" --name "$task" \
  --set "editionImage=$digest" --set "opsImage=$ops" --set "renderImage=$render" \
  --set "convertImage=$convert" \
  --set "subscription=$subscription" --set "resourceGroup=$group" --set "containerApp=$app" \
  --no-logs --query runId --output tsv) || {
  echo "deploy.sh: step 5, starting the task $task failed (status $?); nothing was deployed." >&2
  exit 1
}
case $run in
  "" | *[!A-Za-z0-9]*)
    echo "deploy.sh: step 5, the task $task answered no run ID (\"$run\"); see az acr task list-runs --registry $registry --name $task." >&2
    exit 1
    ;;
esac
logs="az acr task logs --subscription $subscription --registry $registry --run-id $run"
echo "deploy.sh: run $run started; its log: $logs" >&2

timeout=${ATLAS_DEPLOY_TIMEOUT_SECONDS:-9000}
poll=${ATLAS_DEPLOY_POLL_SECONDS:-30}
case $timeout$poll in *[!0-9]*) usage 'ATLAS_DEPLOY_TIMEOUT_SECONDS and ATLAS_DEPLOY_POLL_SECONDS are whole seconds' ;; esac
deadline=$(($(date +%s) + timeout))
while :; do
  status=$(az acr task show-run --subscription "$subscription" --registry "$registry" \
    --run-id "$run" --query status --output tsv) || status=unknown
  case $status in
    Succeeded) break ;;
    Failed | Canceled | Error | Timeout)
      echo "deploy.sh: step 5, run $run ended $status. The app was not switched or was switched back (rollout.sh); see $logs" >&2
      exit 1
      ;;
  esac
  if [ "$(date +%s)" -ge "$deadline" ]; then
    echo "deploy.sh: step 5, run $run is still $status after $timeout s; it may yet finish. See $logs" >&2
    exit 1
  fi
  sleep "$poll"
done
echo "deploy.sh: run $run succeeded: $app serves $digest" >&2
echo "$digest"
