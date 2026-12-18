import assert from "node:assert/strict";
import { test } from "node:test";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import {
  loadManagedConfig,
  ManagedConfigError,
} from "../../server/managed/config.mjs";
import {
  recordRestoreTestStatus,
  RESTORE_TEST_DAYS_MAX,
  RESTORE_TEST_STATUS_KEYS,
} from "../../server/managed/restore-test-status.mjs";
import { createScheduler } from "../../server/managed/scheduler.mjs";
import {
  restoreTestFailure,
  restoreTestLine,
  restoreTestOutcome,
} from "../restore-test.mjs";
import { configInput } from "./helpers/identity-harness.mjs";

/**
 * DG-572: the daily line on the restore tests and the rules for how one test
 * ends. The alert that reads both lines is proven in
 * monitoring-alerts.test.mjs, the CLI in managed-restore.test.mjs.
 */
const T = "a7a50000-0000-4000-8000-000000000001";
const DAY = 86400000;
const NOW = Date.parse("2026-12-01T12:00:00Z");
const ago = (days) => new Date(NOW - days * DAY);

/** One kind as the repository reports it: never tested unless a test says otherwise. */
const kind = (test = {}) => ({ failing: false, lastPassAt: null, ...test });

/** The line's word, the kinds it is about, and the days since each kind passed. */
async function statusOf(
  { documents, database, installedAt = ago(400) },
  { limitDays = null } = {},
) {
  const lines = [];
  const result = await recordRestoreTestStatus({
    store: {
      read: (work) =>
        work({
          scheduledJobs: {
            restoreTests: async (tenantId) => {
              assert.equal(tenantId, T);
              return {
                documents: kind(documents),
                database: kind(database),
                installedAt,
              };
            },
          },
        }),
      transaction: async () => assert.fail("the job never writes"),
    },
    tenantId: T,
    log: (entry) => lines.push(entry),
    limitDays,
    clock: () => NOW,
  });
  assert.deepEqual(result, {});
  assert.equal(lines.length, 1);
  const [line] = lines;
  assert.deepEqual(Object.keys(line), [...RESTORE_TEST_STATUS_KEYS]);
  assert.equal(line.event, "restore-test-status");
  assert.equal(line.limitDays, limitDays);
  return [
    line.restoreTest,
    line.kinds,
    line.documentsPassDays,
    line.databasePassDays,
  ];
}
const BOTH = ["documents", "database"];
const passed = (days) => ({ lastPassAt: ago(days) });

test("each kind of restore test is judged by itself: a pass of one never stands for the other", async () => {
  const limit = { limitDays: 90 };
  // Only documents pass, every month, on an installation older than the limit.
  assert.deepEqual(await statusOf({ documents: passed(20) }, limit), [
    "overdue",
    ["database"],
    20,
    null,
  ]);
  // Only the database passes.
  assert.deepEqual(await statusOf({ database: passed(20) }, limit), [
    "overdue",
    ["documents"],
    null,
    20,
  ]);
  // Both pass.
  assert.deepEqual(
    await statusOf({ documents: passed(20), database: passed(90.9) }, limit),
    ["passed", BOTH, 20, 90],
  );
  // One of them is too old, either way round.
  assert.deepEqual(
    await statusOf({ documents: passed(20), database: passed(91) }, limit),
    ["overdue", ["database"], 20, 91],
  );
  assert.deepEqual(
    await statusOf({ documents: passed(91), database: passed(20) }, limit),
    ["overdue", ["documents"], 91, 20],
  );
  // Young enough that nothing is overdue: the kind that never passed is said.
  assert.deepEqual(
    await statusOf({ documents: passed(20), installedAt: ago(90) }, limit),
    ["never", ["database"], 20, null],
  );
});

test("the daily line says failed, overdue, never or passed, in that order", async () => {
  const limit = { limitDays: 90 };
  // A failed test is the first thing to say, however recent the last pass,
  // and although the other kind is overdue.
  assert.deepEqual(
    await statusOf(
      { documents: { failing: true, ...passed(1) }, database: passed(200) },
      limit,
    ),
    ["failed", ["documents"], 1, 200],
  );
  // Without a pass the installation's age counts.
  assert.deepEqual(await statusOf({ installedAt: ago(90) }, limit), [
    "never",
    BOTH,
    null,
    null,
  ]);
  assert.deepEqual(await statusOf({ installedAt: ago(91) }, limit), [
    "overdue",
    BOTH,
    null,
    null,
  ]);
  // No limit, no reminder; a failed test is still said.
  assert.deepEqual(await statusOf({}), ["never", BOTH, null, null]);
  assert.deepEqual(
    await statusOf({ documents: passed(1000), database: passed(1000) }),
    ["passed", BOTH, 1000, 1000],
  );
  assert.deepEqual(await statusOf({ database: { failing: true } }), [
    "failed",
    ["database"],
    null,
    null,
  ]);
  // A database clock ahead of this one.
  assert.deepEqual(
    await statusOf({ documents: passed(-2), database: passed(0) }, limit),
    ["passed", BOTH, 0, 0],
  );
});

test("the daily line refuses a wrong limit or a row it cannot read, and writes nothing", async () => {
  for (const limitDays of [0, -1, 1.5, "90", RESTORE_TEST_DAYS_MAX + 1])
    await assert.rejects(statusOf({}, { limitDays }), TypeError);
  for (const row of [
    { documents: { failing: null } },
    { database: { failing: undefined } },
    { database: { lastPassAt: "2026-11-01" } },
    { installedAt: "a title" },
  ])
    await assert.rejects(statusOf(row, { limitDays: 90 }), TypeError);
});

test("ATLAS_RESTORE_TEST_DAYS: a whole number of days, nothing or 0 for no limit, anything else stops the start", () => {
  const daysOf = (value) =>
    loadManagedConfig(
      value === undefined ? {} : { ATLAS_RESTORE_TEST_DAYS: value },
      { requireDist: false },
    ).services.restoreTestDays;
  assert.equal(daysOf(undefined), undefined);
  assert.equal(daysOf(""), undefined);
  assert.equal(daysOf("0"), undefined);
  assert.equal(daysOf("90"), 90);
  assert.equal(daysOf("3650"), 3650);
  for (const value of ["3651", "-1", "1.5", "090", "90 days", "ninety"])
    assert.throws(
      () => daysOf(value),
      (error) =>
        error instanceof ManagedConfigError &&
        error.setting === "ATLAS_RESTORE_TEST_DAYS" &&
        error.message.includes(JSON.stringify(value)),
      value,
    );
});

test("composition runs the restore-test job with the configured limit", async () => {
  const schedulers = [],
    logged = [];
  const ledger = {
    lastDays: async (names) =>
      new Map(
        names.map((n) => [n, n === "restore-test" ? null : "2026-12-01"]),
      ),
    record: async () => {},
    restoreTests: async () => ({
      documents: kind(passed(31)),
      database: kind(passed(1)),
      installedAt: ago(400),
    }),
  };
  const work = async (run) => run({ scheduledJobs: ledger });
  const composed = composeManagedServices({
    services: {
      identity: configInput,
      cursorKeys: `k1:${"A".repeat(43)}`,
      restoreTestDays: 30,
    },
    clock: () => NOW,
    logger: (event) => logged.push(event),
    seams: {
      store: {
        ready: async () => true,
        read: work,
        transaction: work,
        close: async () => {},
      },
      createDailyJobs: (options) => {
        const scheduler = createScheduler(options);
        schedulers.push(scheduler);
        return scheduler;
      },
    },
  });
  assert.deepEqual(await schedulers[0].runDue({ now: NOW }), {
    ran: ["restore-test"],
    failed: [],
  });
  const [line] = logged.filter((e) => e.event === "restore-test-status");
  assert.equal(line.limitDays, 30);
  assert.equal(line.restoreTest, "overdue");
  assert.deepEqual(line.kinds, ["documents"]);
  await composed.close();
});

const failure = (code) => Object.assign(new Error("x"), { code });

test("a fault of the backup fails a restore test; a test that could not run is none", () => {
  for (const code of [
    "git-fetch-failed",
    "git-commit-mismatch",
    "backup-integrity-failed",
    "backup-manifest-invalid",
    "backup-unreadable",
    "backup-tenant-mismatch",
  ])
    assert.equal(restoreTestFailure(failure(code)), code);
  for (const code of [
    "usage",
    "identity-required",
    "store-not-ready",
    "session-too-old",
    "administrator-required",
    "actor-mismatch",
    "store-unavailable",
    "capacity-exceeded",
  ])
    assert.equal(restoreTestFailure(failure(code)), null, code);
  // An error nobody expected is a failed test, without its text.
  assert.equal(restoreTestFailure(new Error("secret")), "restore-failed");
  assert.equal(restoreTestFailure(failure("A secret")), "restore-failed");
});

test("documents the server holds back pass a restore test, documents the backup cannot give back fail it", () => {
  const items = [
    { action: "create" },
    { action: "skip-identical", reason: "current" },
    { action: "rejected", reason: "folder-missing" },
    { action: "rejected", reason: "audience-wider-now" },
  ];
  assert.deepEqual(restoreTestOutcome({ items }), {
    outcome: "passed",
    counts: { restorable: 2, heldBack: 2, unusable: 0 },
  });
  assert.deepEqual(
    restoreTestOutcome({
      items: [...items, { action: "rejected", reason: "image-file-missing" }],
    }),
    {
      outcome: "failed",
      code: "documents-unusable",
      counts: { restorable: 2, heldBack: 2, unusable: 1 },
    },
  );
});

test("the line of a test holds its outcome, code and counts only", () => {
  assert.deepEqual(
    JSON.parse(
      restoreTestLine({
        kind: "documents",
        outcome: "failed",
        code: "documents-unusable",
        counts: { restorable: 2, heldBack: 0, unusable: 1 },
        recorded: true,
        title: "never in the line",
      }),
    ),
    {
      restoreTest: "failed",
      kind: "documents",
      code: "documents-unusable",
      restorable: 2,
      heldBack: 0,
      unusable: 1,
      recorded: true,
    },
  );
  assert.equal(
    restoreTestLine({ kind: "database", outcome: "passed", recorded: true }),
    '{"restoreTest":"passed","kind":"database","recorded":true}',
  );
});
