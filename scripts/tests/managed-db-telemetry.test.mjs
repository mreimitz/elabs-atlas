import assert from "node:assert/strict";
import { test } from "node:test";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import {
  DB_TELEMETRY_KEYS,
  recordDatabaseTelemetry,
} from "../../server/managed/db-telemetry.mjs";
import { createScheduler } from "../../server/managed/scheduler.mjs";
import { configInput } from "./helpers/identity-harness.mjs";

/**
 * DG-81 (supervisor decision 2026-11-30): the daily db-telemetry job writes
 * one line with sizes and counts only. Its keys are exactly
 * DB_TELEMETRY_KEYS and every value but the event name is a non-negative
 * integer, so no title, person, ID or row text can ride along.
 */
const cursorKeys = `k1:${"A".repeat(43)}`;

const SIZES = {
  databaseBytes: 52428800,
  tables: {
    revisions: { bytes: 4096000, rows: 1200 },
    asset_bytes: { bytes: 2048000, rows: 40 },
    audit: { bytes: 819200, rows: 5300 },
    event_outbox: { bytes: 409600, rows: 2100 },
  },
};

function sizesStore(sizes = SIZES) {
  const reads = [];
  return {
    reads,
    store: {
      read: async (work) => {
        reads.push("read");
        return work({ scheduledJobs: { databaseSizes: async () => sizes } });
      },
      transaction: async () => assert.fail("the job never writes"),
    },
  };
}

test("db-telemetry writes one line of exactly the documented keys, numbers only", async () => {
  const lines = [];
  const { store, reads } = sizesStore();
  assert.deepEqual(
    await recordDatabaseTelemetry({ store, log: (e) => lines.push(e) }),
    {},
  );
  assert.deepEqual(reads, ["read"]);
  assert.equal(lines.length, 1);
  const [line] = lines;
  assert.deepEqual(Object.keys(line), [...DB_TELEMETRY_KEYS]);
  assert.deepEqual(line, {
    event: "db-telemetry",
    databaseBytes: 52428800,
    revisionBytes: 4096000,
    revisionRows: 1200,
    uploadBytes: 2048000,
    uploadRows: 40,
    auditBytes: 819200,
    auditRows: 5300,
    outboxBytes: 409600,
    outboxRows: 2100,
  });
  for (const key of DB_TELEMETRY_KEYS.slice(1))
    assert.ok(Number.isSafeInteger(line[key]) && line[key] >= 0, key);
});

test("db-telemetry refuses a size that is not a count and writes nothing", async () => {
  for (const bad of [
    { ...SIZES, databaseBytes: "52428800" },
    { ...SIZES, databaseBytes: -1 },
    { ...SIZES, tables: { ...SIZES.tables, audit: { bytes: 1, rows: 0.5 } } },
    { ...SIZES, tables: { ...SIZES.tables, event_outbox: undefined } },
    // A title smuggled in as a size.
    {
      ...SIZES,
      tables: {
        ...SIZES.tables,
        revisions: { bytes: "Quarterly plan", rows: 1 },
      },
    },
  ]) {
    const lines = [];
    await assert.rejects(
      recordDatabaseTelemetry({
        store: sizesStore(bad).store,
        log: (e) => lines.push(e),
      }),
      TypeError,
    );
    assert.deepEqual(lines, []);
  }
  await assert.rejects(
    recordDatabaseTelemetry({ store: {}, log: () => {} }),
    TypeError,
  );
  await assert.rejects(
    recordDatabaseTelemetry({ store: sizesStore().store }),
    TypeError,
  );
});

test("composition registers db-telemetry as a daily job where the services compose", async () => {
  const schedulers = [];
  const ledger = {
    lastDays: async (names) => new Map(names.map((n) => [n, "2026-11-28"])),
    record: async () => {},
  };
  const store = {
    ready: async () => true,
    read: async (work) => work({ scheduledJobs: ledger }),
    transaction: async (work) => work({ scheduledJobs: ledger }),
    close: async () => {},
  };
  const composed = composeManagedServices({
    services: { identity: configInput, cursorKeys },
    seams: {
      store,
      createDailyJobs: (options) => {
        const scheduler = createScheduler(options);
        schedulers.push(scheduler);
        return scheduler;
      },
    },
  });
  assert.equal(schedulers.length, 1);
  assert.ok(schedulers[0].names().includes("db-telemetry"));
  await composed.close();
});
