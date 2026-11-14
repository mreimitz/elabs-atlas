/** Stable worker codes become actionable sentences; no raw deployment details in Settings. */
const messages: Record<string, string> = {
  "invalid-repository": "Enter a GitHub repository as owner/repository.",
  "invalid-branch": "Enter a valid Git branch name.",
  "invalid-token": "Enter a valid GitHub access token.",
  "operation-in-progress":
    "Another operation is running. Wait for it to finish.",
  "backup-not-configured":
    "Save a private backup repository and access token first.",
  "release-not-checked":
    "The available release changed. Check for updates again.",
  "release-not-newer":
    "This release is already installed or older than your version.",
  "repository-or-release-not-found":
    "GitHub could not find the repository or release. Check its name and token access.",
  "github-access-denied":
    "GitHub denied access. Check the token permissions and expiry.",
  "github-unreachable": "GitHub could not be reached. Try again later.",
  "github-request-failed":
    "GitHub could not complete the check. Try again later.",
  "stable-release-invalid": "The release is not a supported stable version.",
  "release-layout-incompatible":
    "This release does not support updating this installation. The running version was kept.",
  "schema-change-needs-manual-update":
    "This release changes database storage and needs an operator upgrade. The running version was kept.",
  "running-version-unavailable":
    "Atlas is still starting or cannot be reached. Try again shortly.",
  "update-command-failed":
    "The update could not complete. Check that Docker is running and has enough disk space, then retry.",
  "updated-app-not-healthy":
    "The new version did not start correctly. Atlas attempted to restore the previous version.",
  "update-rollback-failed":
    "Atlas could not restore the previous version automatically. The installation needs operator attention; saved data has not been reverted.",
  "operation-interrupted":
    "The operation was interrupted. Check the installed version or backup result before retrying.",
  "backup-config-invalid": "Enter a valid repository, branch and GitHub token.",
  "backup-private-required":
    "The backup repository must be private and writable.",
  "backup-repository-mismatch":
    "GitHub returned a different repository. Check the configured name.",
  "backup-repository-not-dedicated":
    "Use an empty private repository or this installation's existing Atlas backup repository.",
  "backup-access-denied":
    "GitHub denied access. Give the token Contents read and write permission for this repository.",
  "backup-remote-changed":
    "The backup branch changed during the run. Retry the backup.",
  "backup-github-unavailable":
    "GitHub could not complete the backup request. Try again later.",
  "backup-capacity-exceeded":
    "The backup is larger than the supported transfer limits.",
  "backup-database-config-invalid":
    "The backup service is not configured correctly. The installation needs operator attention.",
  "backup-failed":
    "The backup failed. No successful backup was recorded. Try again later.",
};
export function operationProblem(code: string): string {
  return (
    messages[code] ??
    "Atlas could not complete the operation. Try again; if it continues, the installation needs operator attention."
  );
}
const stages: Record<string, string> = {
  check: "Checking GitHub for a newer stable release…",
  install: "Preparing the update…",
  downloading: "Downloading the release…",
  "building-runtime": "Preparing the application…",
  "building-ops": "Preparing the update tools…",
  "building-app": "Preparing this installation…",
  setup: "Updating storage…",
  restarting: "Restarting Atlas…",
  verifying: "Checking that Atlas is ready…",
  "restoring-previous-app": "Restoring the previous version…",
};
export const operationStage = (stage: string) => stages[stage] ?? "Working…";
