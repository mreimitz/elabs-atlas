// DG-457: rollback marks on migrations and the readiness rule that reads
// them (server/managed/schema-version.mjs). The PostgreSQL side (the
// migrator records the mark, readiness serves an add-only newer schema) is
// scripts/integration/managed-rollback-readiness.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ROLLBACK_MARKS,
  SUPPORTED_SCHEMA_VERSION,
  rollbackMark,
  schemaServable,
} from "../../server/managed/schema-version.mjs";
import { migrateManaged } from "../migrate-managed.mjs";

const migrations = fileURLToPath(
  new URL("../../server/managed/migrations/", import.meta.url),
);
// The highest migration on main when DG-457 landed. Every migration above it
// must say whether an older release keeps running on the migrated database;
// the ones at or below it predate the mark and are never changed (their
// checksums are recorded in every database).
const UNMARKED_THROUGH = 110;

test("a migration's first line names its rollback mark", () => {
  assert.deepEqual(ROLLBACK_MARKS, ["add-only", "no-rollback"]);
  assert.equal(
    rollbackMark("-- rollback: add-only\nCREATE TABLE t();"),
    "add-only",
  );
  assert.equal(
    rollbackMark("-- rollback: no-rollback\r\nDROP TABLE t;"),
    "no-rollback",
  );
  // No mark: the first line is anything else, or the mark is not first.
  assert.equal(rollbackMark("-- DG-1: a table\nCREATE TABLE t();"), null);
  assert.equal(rollbackMark("CREATE TABLE t();"), null);
  assert.equal(rollbackMark("-- a table\n-- rollback: add-only\n"), null);
  assert.equal(rollbackMark(""), null);
  // A line that starts like a mark but is not one is refused, never "none".
  for (const bad of [
    "-- rollback: addonly\n",
    "-- rollback: Add-Only\n",
    "-- rollback: add-only extra\n",
    "-- rollback:add-only\n",
    "-- Rollback: add-only\n",
    "-- rollback: add-only",
  ])
    assert.throws(() => rollbackMark(bad), TypeError, JSON.stringify(bad));
});

test("readiness serves its own schema and a newer add-only one, nothing else", () => {
  const S = 110;
  // Exactly the supported schema, as counts arrive from PostgreSQL.
  assert.equal(schemaServable({ known: 110, newest: 110, unsafe: 0 }, S), true);
  assert.equal(
    schemaServable({ known: "110", newest: 110, unsafe: "0" }, S),
    true,
  );
  // Newer, and every newer migration add-only.
  assert.equal(schemaServable({ known: 110, newest: 113, unsafe: 0 }, S), true);
  // Newer, with one newer migration unmarked or marked no-rollback.
  assert.equal(
    schemaServable({ known: 110, newest: 113, unsafe: 1 }, S),
    false,
  );
  // Older schema: fewer known rows and an older newest version.
  assert.equal(
    schemaServable({ known: 109, newest: 109, unsafe: 0 }, S),
    false,
  );
  // A gap below the supported version.
  assert.equal(
    schemaServable({ known: 109, newest: 112, unsafe: 0 }, S),
    false,
  );
  // Nothing read: an empty table or a failed row.
  assert.equal(schemaServable({ known: 0, newest: null, unsafe: 0 }, S), false);
  assert.equal(schemaServable({}, S), false);
  // The default is this build's version.
  assert.equal(
    schemaServable({
      known: SUPPORTED_SCHEMA_VERSION,
      newest: SUPPORTED_SCHEMA_VERSION,
      unsafe: 0,
    }),
    true,
  );
});

test("every migration after the mark was introduced carries one", async () => {
  const files = (await readdir(migrations))
    .filter((name) => /^\d{3}-[a-z0-9-]+\.sql$/.test(name))
    .sort();
  assert.ok(files.length >= UNMARKED_THROUGH);
  for (const file of files) {
    const sql = await readFile(join(migrations, file), "utf8");
    // Never malformed, at any version.
    const mark = rollbackMark(sql);
    if (Number(file.slice(0, 3)) > UNMARKED_THROUGH)
      assert.ok(
        mark,
        `${file} must start with "-- rollback: add-only" or "-- rollback: no-rollback" (DG-457)`,
      );
  }
});

test("the migrator refuses a malformed mark before it connects", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "atlas-rollback-mark-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(
    join(dir, "001-first.sql"),
    "-- rollback: maybe\nSELECT 1;\n",
  );
  await assert.rejects(
    migrateManaged({
      // Nothing listens here: a refusal after connecting would read
      // differently (a connection error).
      connectionString: "postgres://atlas@127.0.0.1:1/atlas",
      ssl: false,
      directory: dir,
    }),
    (error) => error?.code === "migration-mark-invalid",
  );
});
