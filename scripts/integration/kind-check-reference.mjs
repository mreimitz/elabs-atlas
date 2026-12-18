import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import pg from "pg";
import { migrateManaged } from "../migrate-managed.mjs";
import {
  MIGRATION_FILES,
  migratedFrom,
  prefixMigration,
} from "./migration-expectations.mjs";

/**
 * What the kind checks look like after a migration, measured on a scratch
 * database instead of listed by hand (DG-597).
 *
 * A migration-history suite proves one old migration on an upgraded
 * database. It used to keep hand lists of what every later migration adds to
 * the same checks, so each new kind or pin broke suites that had nothing to
 * do with it (migration 144 broke three; nothing noticed for six days). Now
 * a suite measures two references on a scratch database: the checks right
 * after its own migration, which it asserts exactly against the historical
 * values, and the checks after the full migration, which its upgraded
 * database must equal. Adding a migration therefore needs no edit here.
 *
 * This is a helper, not a suite: scripts/test-managed-db.mjs runs only the
 * `*.test.mjs` files it lists.
 */
const migrationsDirectory = new URL(
  "../../server/managed/migrations/",
  import.meta.url,
);

/**
 * The string literals a check definition names, such as `'story'::text`
 * (doubled quotes undone).
 */
export function definitionLiterals(definition) {
  return [...definition.matchAll(/'((?:[^']|'')*)'/g)].map((match) =>
    match[1].replaceAll("''", "'"),
  );
}

/**
 * The values the check `constraint` on `table` takes, sorted: its
 * definition is copied onto a temporary table with the same column, which
 * then takes each value or refuses it with 23514. The candidates are
 * `values` plus every literal the definition names, so a value a migration
 * adds is measured even when no caller thought to probe it (DG-597).
 */
export async function acceptedValues(db, table, column, constraint, values) {
  const { rows } = await db.query(
    `SELECT pg_get_constraintdef(c.oid) AS def
       FROM pg_constraint c
       JOIN pg_class t ON t.oid = c.conrelid
      WHERE t.relname = $1 AND c.conname = $2`,
    [table, constraint],
  );
  assert.equal(rows.length, 1, constraint);
  const probe = `probe_${randomUUID().replaceAll("-", "")}`;
  await db.query(`CREATE TEMP TABLE ${probe} (${column} text)`);
  await db.query(
    `ALTER TABLE ${probe} ADD CONSTRAINT ${probe}_check ${rows[0].def}`,
  );
  const taken = [];
  for (const value of new Set([
    ...values,
    ...definitionLiterals(rows[0].def),
  ])) {
    try {
      await db.query(`INSERT INTO ${probe} (${column}) VALUES ($1)`, [value]);
      taken.push(value);
    } catch (error) {
      assert.equal(error.code, "23514", `${constraint} ${value}`);
    }
  }
  await db.query(`DROP TABLE ${probe}`);
  return [...taken].sort();
}

/**
 * Measures `probe(db)` on a scratch database twice: once migrated through
 * `through` (that migration file included) and once after the full
 * migration. Returns `{ through, full }`, the two results.
 */
export async function kindCheckReference({ connectionString, through, probe }) {
  const position = MIGRATION_FILES.indexOf(through);
  assert.ok(position >= 0, `${through} is a migration`);
  const files = MIGRATION_FILES.slice(0, position + 1);
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_kind_reference_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  const db = new pg.Client({ connectionString: url.href });
  const prefix = await mkdtemp(join(tmpdir(), "atlas-kind-reference-"));
  try {
    await db.connect();
    for (const file of files)
      await writeFile(
        join(prefix, file),
        await readFile(new URL(file, migrationsDirectory)),
      );
    assert.deepEqual(
      await migrateManaged({
        connectionString: url.href,
        ssl: false,
        directory: prefix,
      }),
      prefixMigration(files),
    );
    const atThrough = await probe(db);
    assert.deepEqual(
      await migrateManaged({ connectionString: url.href, ssl: false }),
      migratedFrom(files.length),
    );
    const full = await probe(db);
    return { through: atThrough, full };
  } finally {
    await db.end().catch(() => {});
    await rm(prefix, { recursive: true, force: true });
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
  }
}
