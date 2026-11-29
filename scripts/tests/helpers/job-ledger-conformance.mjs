import assert from "node:assert/strict";

/**
 * DG-403 (contract E2): the one conformance suite of the job ledger, run
 * against the process ledger (scripts/tests/managed-scheduler.test.mjs) and
 * the database ledger (scripts/tests/managed-scheduled-jobs.test.mjs over a
 * model store, scripts/integration/managed-scheduled-jobs.test.mjs on
 * PostgreSQL). `makeLedger()` returns a fresh, empty ledger per case;
 * `makePair()`, optional, returns two ledgers over one shared record (two
 * processes of one deployment) and defaults to one ledger used twice.
 */
export function jobLedgerConformance({ test, name, makeLedger, makePair }) {
  const pair = async () => {
    if (makePair) return makePair();
    const ledger = await makeLedger();
    return [ledger, ledger];
  };

  test(`${name}: an empty ledger knows no day`, async () => {
    const ledger = await makeLedger();
    const none = await ledger.lastDays(["job-a", "job-b"]);
    assert.ok(none instanceof Map);
    assert.equal(none.size, 0);
    assert.equal((await ledger.lastDays([])).size, 0);
  });

  test(`${name}: a record keeps the later day and answers only the names asked`, async () => {
    const ledger = await makeLedger();
    await ledger.record("job-a", "2026-11-29");
    await ledger.record("job-a", "2026-11-28");
    await ledger.record("job-b", "2026-11-27");
    await ledger.record("job-b", "2026-11-30");
    await ledger.record("job-c", "2026-02-28");
    assert.deepEqual(
      [...(await ledger.lastDays(["job-a", "job-b", "job-d"]))].sort(),
      [
        ["job-a", "2026-11-29"],
        ["job-b", "2026-11-30"],
      ],
    );
    assert.deepEqual(
      [...(await ledger.lastDays(["job-c"]))],
      [["job-c", "2026-02-28"]],
    );
    // A repeated record of the same day changes nothing.
    await ledger.record("job-a", "2026-11-29");
    assert.deepEqual(
      [...(await ledger.lastDays(["job-a"]))],
      [["job-a", "2026-11-29"]],
    );
  });

  test(`${name}: records racing on one job from two processes leave the latest day`, async () => {
    const [first, second] = await pair();
    const days = [
      "2026-11-27",
      "2026-11-30",
      "2026-11-28",
      "2026-11-29",
      "2026-11-30",
      "2026-11-26",
    ];
    await Promise.all(
      days.map((day, i) => (i % 2 ? second : first).record("job-race", day)),
    );
    for (const ledger of [first, second])
      assert.deepEqual(
        [...(await ledger.lastDays(["job-race"]))],
        [["job-race", "2026-11-30"]],
      );
  });

  test(`${name}: a malformed name, day or list is refused before anything is stored`, async () => {
    const ledger = await makeLedger();
    for (const [job, day] of [
      ["Job", "2026-11-29"],
      ["", "2026-11-29"],
      ["9job", "2026-11-29"],
      [`j${"x".repeat(64)}`, "2026-11-29"],
      ["job; drop", "2026-11-29"],
      [null, "2026-11-29"],
      ["job", "29.11.2026"],
      ["job", "2026-13-01"],
      ["job", "2026-02-30"],
      ["job", "2026-11-29T00:00:00Z"],
      ["job", 20261129],
      ["job", null],
    ])
      await assert.rejects(ledger.record(job, day), TypeError, `${job} ${day}`);
    for (const names of [
      "job",
      null,
      ["Job"],
      [1],
      Array.from({ length: 65 }, (_, i) => `job-${i}`),
    ])
      await assert.rejects(ledger.lastDays(names), TypeError);
    assert.equal((await ledger.lastDays(["job"])).size, 0);
  });
}
