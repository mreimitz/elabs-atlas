/**
 * DG-572 (the recovery-test alert from DG-81): the daily restore test line.
 *
 * A restore test needs an administrator's fresh session, so nothing can run
 * one unattended. What runs unattended is this: the daily job "restore-test"
 * (composition.mjs), at start and once per UTC day, reads the audit rows the
 * operator's tests leave (action `operator.restore.test`,
 * `restore-services.mjs`) and writes one line that says how they stand:
 *
 * - `failed`: the newest test of a kind failed;
 * - `overdue`: the last passed test of a kind is older than `limitDays`, or
 *   that kind never passed and the installation itself is older than that;
 * - `never`: a kind never passed, and nothing is overdue;
 * - `passed`: both kinds passed, and neither is overdue.
 *
 * The documents and the database come back by different ways, so each kind is
 * judged by itself: a pass of one never stands for the other. `kinds` names
 * the ones the word is about, and each has its own whole days.
 *
 * Without a limit (ATLAS_RESTORE_TEST_DAYS unset or 0) nothing is overdue.
 * The alert `restore-test` (infra/azure/modules/monitoring.bicep) reads
 * `failed` and `overdue`; docs/managed-runbooks.md, 9h says what to do.
 *
 * The line carries these words and whole days only: never who tested, what
 * was tested or any ID. `RESTORE_TEST_STATUS_KEYS` is its exact key list.
 */
export const RESTORE_TEST_STATUS_KEYS = Object.freeze([
  "event",
  "restoreTest",
  "kinds",
  "documentsPassDays",
  "databasePassDays",
  "limitDays",
]);
/** What a restore test tests: the documents of a git backup, or a restored database. */
export const RESTORE_TEST_KINDS = Object.freeze(["documents", "database"]);
export const RESTORE_TEST_DAYS_MAX = 3650;

const DAY_MS = 86400000;

/** Whole days from `at` to `now`; null without `at`, 0 for a clock that runs behind. */
function daysSince(at, now) {
  if (at === null) return null;
  const then = at instanceof Date ? at.getTime() : NaN;
  if (!Number.isFinite(then)) throw new TypeError("Invalid restore test time.");
  return Math.max(0, Math.floor((now - then) / DAY_MS));
}

export async function recordRestoreTestStatus({
  store,
  tenantId,
  log,
  limitDays = null,
  clock = Date.now,
}) {
  if (
    typeof store?.read !== "function" ||
    typeof tenantId !== "string" ||
    typeof log !== "function" ||
    typeof clock !== "function" ||
    !(
      limitDays === null ||
      (Number.isSafeInteger(limitDays) &&
        limitDays >= 1 &&
        limitDays <= RESTORE_TEST_DAYS_MAX)
    )
  )
    throw new TypeError("Invalid restore test status.");
  const { installedAt, ...tests } = await store.read((tx) =>
    tx.scheduledJobs.restoreTests(tenantId),
  );
  const now = clock(),
    installedDays = daysSince(installedAt, now);
  const stands = RESTORE_TEST_KINDS.map((kind) => {
    const { failing, lastPassAt } = tests[kind] ?? {};
    if (typeof failing !== "boolean")
      throw new TypeError("Invalid restore test status.");
    const passDays = daysSince(lastPassAt, now),
      untested = passDays ?? installedDays;
    return {
      kind,
      passDays,
      failed: failing,
      overdue: limitDays !== null && untested !== null && untested > limitDays,
    };
  });
  const [documents, database] = stands;
  const line = (status, about) =>
    log({
      event: "restore-test-status",
      ...status,
      kinds: about.map((s) => s.kind),
      documentsPassDays: documents.passDays,
      databasePassDays: database.passDays,
      limitDays,
    });
  const failed = stands.filter((s) => s.failed),
    overdue = stands.filter((s) => s.overdue),
    never = stands.filter((s) => s.passDays === null);
  if (failed.length) line({ restoreTest: "failed" }, failed);
  else if (overdue.length) line({ restoreTest: "overdue" }, overdue);
  else if (never.length) line({ restoreTest: "never" }, never);
  else line({ restoreTest: "passed" }, stands);
  return {};
}
