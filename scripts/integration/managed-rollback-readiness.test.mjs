// DG-457 (contract A5.2: roll back the app, never the database): on
// PostgreSQL, this build's store readiness serves a database that a newer
// release migrated when every newer migration carries the rollback mark
// `add-only`, and refuses an older schema, a newer unmarked migration and a
// newer `no-rollback` one. The migrator records each migration's mark in
// `schema_migrations.rollback`, and gives a migrations table that predates
// the column its column. Each case runs in its own scratch database, cloned
// from one migrated to this build's schema; the newer migrations are
// throwaway files in a temporary directory, never in the repository.
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { migrateManaged } from "../migrate-managed.mjs";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { rollbackMark } from "../../server/managed/schema-version.mjs";
import {
  MIGRATION_FILES,
  SUPPORTED_SCHEMA_VERSION,
} from "./migration-expectations.mjs";

const connectionString = process.env.ATLAS_DB_TEST_URL;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(
    process.env.ATLAS_DB_TEST_CONTAINER ?? "",
  ) ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const source = fileURLToPath(
  new URL("../../server/managed/migrations/", import.meta.url),
);
const S = SUPPORTED_SCHEMA_VERSION;
const name = (n, slug) => `${String(n).padStart(3, "0")}-${slug}.sql`;

test("readiness serves a newer schema only past add-only migrations", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const databases = [];
  const closers = [];
  t.after(async () => {
    for (const close of closers.reverse()) await close().catch(() => {});
    for (const db of databases)
      await admin.query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
    await admin.end();
  });
  const urlOf = (db) => {
    const url = new URL(connectionString);
    url.pathname = `/${db}`;
    return url.href;
  };
  const database = async (label, template) => {
    const db = `atlas_rollback_${label}_${randomUUID().replaceAll("-", "")}`;
    await admin.query(
      `CREATE DATABASE ${db}${template ? ` TEMPLATE ${template}` : ""}`,
    );
    databases.push(db);
    return { db, url: urlOf(db) };
  };
  const query = async (url, sql) => {
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    try {
      return (await client.query(sql)).rows;
    } finally {
      await client.end();
    }
  };
  // The store's own readiness, on a pool closed afterwards so the database
  // can be cloned or dropped.
  const ready = async (url) => {
    const store = createPostgresStore({ connectionString: url, ssl: false });
    try {
      return await store.ready();
    } finally {
      await store.close();
    }
  };
  // A migrations directory: this build's files up to `through`, then the
  // given extra files.
  const directory = async (through, extra = {}) => {
    const dir = await mkdtemp(join(tmpdir(), "atlas-rollback-readiness-"));
    t.after(() => rm(dir, { recursive: true, force: true }));
    for (const file of MIGRATION_FILES.slice(0, through))
      await writeFile(join(dir, file), await readFile(join(source, file)));
    for (const [file, sql] of Object.entries(extra))
      await writeFile(join(dir, file), sql);
    return dir;
  };
  const migrate = (url, dir) =>
    migrateManaged({ connectionString: url, ssl: false, directory: dir });
  const marks = async (url, from) =>
    (
      await query(
        url,
        `SELECT version, rollback FROM schema_migrations WHERE version>=${from} ORDER BY version`,
      )
    ).map((row) => [row.version, row.rollback]);

  // An older schema: one migration short of this build's.
  const base = await database("base");
  await migrate(base.url, await directory(S - 1));
  assert.equal(await ready(base.url), false, "older schema");

  // Exactly this build's schema: ready. The row records the mark on its
  // file's first line (NULL for a migration at or below 110, which predate
  // the mark; every later one carries it).
  assert.deepEqual(await migrate(base.url, await directory(S)), {
    version: S,
    applied: 1,
  });
  assert.equal(await ready(base.url), true, "exact schema");
  assert.deepEqual(await marks(base.url, S), [
    [
      S,
      rollbackMark(
        await readFile(join(source, MIGRATION_FILES[S - 1]), "utf8"),
      ),
    ],
  ]);

  const addOnly = `-- rollback: add-only\nCREATE TABLE public.dg457_added(id integer PRIMARY KEY);\n`;
  const noRollback = `-- rollback: no-rollback\nCREATE TABLE public.dg457_breaking(id integer PRIMARY KEY);\n`;
  const unmarked = `-- A newer migration without a mark.\nCREATE TABLE public.dg457_unmarked(id integer PRIMARY KEY);\n`;

  // A newer release added one add-only migration: still ready, and the mark
  // is recorded. Then one more marked no-rollback: refused.
  const newer = await database("newer", base.db);
  await migrate(
    newer.url,
    await directory(S, { [name(S + 1, "dg457-added")]: addOnly }),
  );
  assert.deepEqual(await marks(newer.url, S + 1), [[S + 1, "add-only"]]);
  assert.equal(await ready(newer.url), true, "newer add-only schema");
  await migrate(
    newer.url,
    await directory(S, {
      [name(S + 1, "dg457-added")]: addOnly,
      [name(S + 2, "dg457-breaking")]: noRollback,
    }),
  );
  assert.deepEqual(await marks(newer.url, S + 1), [
    [S + 1, "add-only"],
    [S + 2, "no-rollback"],
  ]);
  assert.equal(await ready(newer.url), false, "past a no-rollback migration");

  // A newer migration without a mark reads as unknown: refused.
  const blind = await database("unmarked", base.db);
  await migrate(
    blind.url,
    await directory(S, { [name(S + 1, "dg457-unmarked")]: unmarked }),
  );
  assert.deepEqual(await marks(blind.url, S + 1), [[S + 1, null]]);
  assert.equal(await ready(blind.url), false, "newer unmarked migration");

  // A migrations table recorded by a migrator older than the column:
  // readiness still answers on the exact schema and refuses a newer row it
  // cannot judge; the migrator gives the table its column back.
  const legacy = await database("legacy", base.db);
  await query(legacy.url, "ALTER TABLE schema_migrations DROP COLUMN rollback");
  assert.equal(await ready(legacy.url), true, "exact schema, no column");
  await query(
    legacy.url,
    `INSERT INTO schema_migrations(version,name,checksum) VALUES(${S + 1},'${name(S + 1, "dg457-legacy")}','${"0".repeat(64)}')`,
  );
  assert.equal(await ready(legacy.url), false, "newer row, no column");
  const relabel = await database("relabel", base.db);
  await query(
    relabel.url,
    "ALTER TABLE schema_migrations DROP COLUMN rollback",
  );
  assert.deepEqual(await migrate(relabel.url, await directory(S)), {
    version: S,
    applied: 0,
  });
  assert.deepEqual(
    await query(
      relabel.url,
      "SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name='schema_migrations' AND column_name='rollback'",
    ),
    [{ column_name: "rollback", data_type: "text", is_nullable: "YES" }],
  );
  // The column refuses a value that is not a mark.
  await assert.rejects(
    query(
      relabel.url,
      `INSERT INTO schema_migrations(version,name,checksum,rollback) VALUES(${S + 1},'x.sql','${"0".repeat(64)}','maybe')`,
    ),
    (error) => error?.code === "23514",
  );

  // A malformed mark refuses the whole run: nothing newer is applied.
  const refused = await database("refused", base.db);
  await assert.rejects(
    migrate(
      refused.url,
      await directory(S, {
        [name(S + 1, "dg457-bad")]:
          `-- rollback: sometimes\nCREATE TABLE public.dg457_bad(id integer);\n`,
      }),
    ),
    (error) => error?.code === "migration-mark-invalid",
  );
  assert.deepEqual(
    await query(refused.url, "SELECT max(version) AS v FROM schema_migrations"),
    [{ v: S }],
  );
});
