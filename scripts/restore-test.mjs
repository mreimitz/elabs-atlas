import { INFRASTRUCTURE } from "../server/managed/source-selection.mjs";

/**
 * DG-572: how a restore test ends. `--test` of the restore CLI
 * (scripts/restore-managed.mjs) and of the restore job
 * (scripts/restore-job.mjs) fetches, checks and plans a backup commit exactly
 * as a restore would and writes no content; these rules say whether that
 * proves the backup usable:
 *
 * - `failed`: the backup cannot be fetched or read, its checks fail, it is not
 *   this installation's, it lacks a named document, or it holds a document
 *   whose own file can never be restored;
 * - `passed`: otherwise. A document the running server holds back (its folder
 *   is gone, more people would read it now) is counted, not a fault: the same
 *   backup restores it with a fallback folder or after a change here;
 * - neither: the test did not run, for a reason outside the backup. Nothing
 *   is recorded and no line says it failed.
 */
const DID_NOT_RUN = new Set([
  ...INFRASTRUCTURE,
  "usage",
  "database-config-required",
  "identity-required",
  "store-not-ready",
  "actor-mismatch",
  "session-too-old",
  "administrator-required",
]);
// Reasons that lie in the backup's own file of a document.
const UNUSABLE = new Set([
  "kind-not-restorable",
  "too-large",
  "not-utf8",
  "catalog-source-missing",
  "image-file-missing",
]);
const CODE = /^[a-z][a-z0-9-]{0,63}$/;

/** The code a failed test carries, or null when the error means it did not run. */
export function restoreTestFailure(error) {
  const code = typeof error?.code === "string" ? error.code : "";
  if (DID_NOT_RUN.has(code)) return null;
  return CODE.test(code) ? code : "restore-failed";
}

/** The outcome of a test whose preview came back. */
export function restoreTestOutcome(report) {
  const rejected = report.items.filter((item) => item.action === "rejected"),
    unusable = rejected.filter((item) => UNUSABLE.has(item.reason)).length,
    counts = {
      restorable: report.items.length - rejected.length,
      heldBack: rejected.length - unusable,
      unusable,
    };
  return unusable > 0
    ? { outcome: "failed", code: "documents-unusable", counts }
    : { outcome: "passed", counts };
}

/**
 * The one line the alert `restore-test` reads
 * (infra/azure/modules/monitoring.bicep): words, counts and codes only.
 */
export function restoreTestLine({ kind, outcome, code, counts, recorded }) {
  const rest = {
    kind,
    ...(code === undefined ? {} : { code }),
    ...counts,
    recorded,
  };
  return JSON.stringify(
    outcome === "passed"
      ? { restoreTest: "passed", ...rest }
      : { restoreTest: "failed", ...rest },
  );
}
