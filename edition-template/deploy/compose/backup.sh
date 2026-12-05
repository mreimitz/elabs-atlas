#!/bin/sh
# Part of the reference for deploying already-published Atlas images to your
# own installation; Atlas's release never runs it (a release only builds,
# checks and publishes images; see Atlas's docs/release-artifacts.md).
#
# The nightly backup of the compose target (contract E2, DG-402): runs the compose service
# `backup` (profile backup) once, which commits the current YAML of every document to the
# private Git repository ATLAS_BACKUP_GIT_URL names, over SSH, as the atlas_backup account.
# An operations job, not part of the app: the host's schedule starts it, daily at 02:00 UTC,
# with atlas-backup.timer (systemd) or backup.cron. The app's own daily jobs run inside the app
# and need no schedule. Restore: Atlas's docs/edition-repository.md, "Backup and restore".
#
#   deploy/compose/backup.sh
#
# The env file is ATLAS_ENV_FILE, default .env beside this script, as for deploy.sh; it needs
# ATLAS_BACKUP_GIT_URL and ATLAS_BACKUP_GIT_SSH_KEY (see env.example). Nothing of it is
# printed. Exit: the backup's own status (0 committed or nothing to commit); 2 no env file.
set -eu
caller=$PWD
cd "$(dirname "$0")"
env_file=${ATLAS_ENV_FILE:-}
case $env_file in
  "") env_file=.env ;;
  /*) ;;
  *) env_file=$caller/$env_file ;;
esac
if [ ! -f "$env_file" ]; then
  echo "backup.sh: no env file at $env_file: copy env.example there and fill it in, or set ATLAS_ENV_FILE" >&2
  exit 2
fi
# The env file's project, not the calling shell's: the backup reads the deployment's database.
unset COMPOSE_PROJECT_NAME
exec docker compose --env-file "$env_file" -f compose.yaml --profile backup run --rm backup
