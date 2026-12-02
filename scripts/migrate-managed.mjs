import pg from "pg";
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { StoreError, storeError } from "../server/managed/store-errors.mjs";
import { rollbackMark } from "../server/managed/schema-version.mjs";
const defaultDirectory = fileURLToPath(
  new URL("../server/managed/migrations/", import.meta.url),
);
/**
 * Earlier checksums of a migration whose text was changed after it landed,
 * by version: `{ name, checksums }`. A database that applied the earlier
 * text migrates on instead of refusing with `migration-checksum-drift`; a
 * later migration brings it to what the changed text builds. Each entry
 * needs a reason no release carried the earlier text: a rollback from a
 * release with the changed text to one with the earlier text would drift.
 *
 * - 108 (DG-519): the first text indexed the whole title, which fails on an
 *   older live title past the btree row limit. It landed 2026-11-30 and was
 *   changed before any release carried it (the newest release then was
 *   1.261107.185743, 2026-11-07); migration 125 rebuilds the indexes on a
 *   database that ran it.
 */
export const SUPERSEDED_CHECKSUMS = Object.freeze({
  108: Object.freeze({
    name: "108-folder-title-order.sql",
    checksums: Object.freeze([
      "fa5d3bfd9bdbe5f38f2e9f4725a5db4e662c0a25b65f7801884a51120bf0bff0",
    ]),
  }),
});
const superseded = (version, name, checksum) => {
  const entry = Object.hasOwn(SUPERSEDED_CHECKSUMS, version)
    ? SUPERSEDED_CHECKSUMS[version]
    : null;
  return Boolean(
    entry && entry.name === name && entry.checksums.includes(checksum),
  );
};
/**
 * What a migration run does with the rows `schema_migrations` already holds
 * (`applied`, by version) and this build's migration files (`migrations`).
 * Every row this build has a file for must match it (version, name,
 * checksum), or the run refuses with `migration-checksum-drift`. Rows past
 * this build's last migration were written by a newer release: the run
 * applies nothing and reports them (`newer`) when every one of them is
 * marked add-only, so a rollback through the release workflow after an
 * add-only migration migrates cleanly (DG-496); any other newer row (unmarked
 * or no-rollback) refuses with `migration-schema-newer`, and a gap among them
 * with `migration-checksum-drift`.
 *
 * One exception, `SUPERSEDED_CHECKSUMS`: a migration changed after it landed
 * also matches the checksum its earlier text recorded. Only these exact
 * (version, name, checksum) triples are accepted.
 */
export function compareApplied(applied, migrations) {
  const shared = Math.min(applied.length, migrations.length);
  for (let i = 0; i < shared; i++) {
    const old = applied[i];
    const next = migrations[i];
    if (
      old.version !== next.version ||
      old.name !== next.file ||
      (old.checksum !== next.checksum &&
        !superseded(old.version, old.name, old.checksum))
    )
      throw new StoreError("migration-checksum-drift");
  }
  if (applied.length <= migrations.length)
    return { pending: migrations.slice(applied.length), newer: 0 };
  const beyond = applied.slice(migrations.length);
  beyond.forEach((row, i) => {
    if (row.version !== migrations.length + i + 1)
      throw new StoreError("migration-checksum-drift");
  });
  if (beyond.some((row) => row.rollback !== "add-only"))
    throw new StoreError("migration-schema-newer");
  return { pending: [], newer: beyond.length };
}
export async function migrateManaged({
  connectionString,
  ssl = { rejectUnauthorized: true },
  directory = defaultDirectory,
} = {}) {
  if (!connectionString || !/^postgres(?:ql)?:\/\//.test(connectionString))
    throw new StoreError("invalid-store-config");
  let connectionUrl;
  try {
    connectionUrl = new URL(connectionString);
  } catch {
    throw new StoreError("invalid-store-config");
  }
  if (
    !connectionUrl.hostname ||
    !connectionUrl.username ||
    connectionUrl.pathname.length < 2 ||
    connectionUrl.searchParams.size
  )
    throw new StoreError("invalid-store-config");
  if (
    ssl !== false &&
    (typeof ssl !== "object" || ssl === null || ssl.rejectUnauthorized !== true)
  )
    throw new StoreError("invalid-store-config");
  if (
    ssl === false &&
    !["127.0.0.1", "localhost", "[::1]"].includes(connectionUrl.hostname)
  )
    throw new StoreError("invalid-store-config");
  const files = (await readdir(directory))
    .filter((v) => /^\d{3}-[a-z0-9-]+\.sql$/.test(v))
    .sort();
  const migrations = await Promise.all(
    files.map(async (file, index) => {
      const version = Number(file.slice(0, 3));
      if (version !== index + 1)
        throw new StoreError("migration-order-invalid");
      const sql = await readFile(resolve(directory, file), "utf8");
      // DG-457: the optional first-line rollback mark; a malformed one
      // refuses the whole run before anything is applied.
      let rollback;
      try {
        rollback = rollbackMark(sql);
      } catch (cause) {
        throw new StoreError("migration-mark-invalid", { cause });
      }
      return {
        version,
        file,
        sql,
        rollback,
        checksum: createHash("sha256").update(sql).digest("hex"),
      };
    }),
  );
  if (!migrations.length) throw new StoreError("migration-order-invalid");
  const client = new pg.Client({
    connectionString,
    ssl,
    connectionTimeoutMillis: 5000,
    statement_timeout: 60000,
    lock_timeout: 10000,
    application_name: "atlas-migrator",
  });
  let connected = false;
  try {
    await client.connect();
    connected = true;
    await client.query("SELECT pg_advisory_lock(742913001)");
    await client.query(
      "CREATE TABLE IF NOT EXISTS schema_migrations(version integer PRIMARY KEY CHECK(version>0),name text NOT NULL,checksum text NOT NULL CHECK(checksum ~ '^[a-f0-9]{64}$'),applied_at timestamptz NOT NULL DEFAULT clock_timestamp())",
    );
    // DG-457: each row records its migration's rollback mark, so an older
    // release's readiness can tell an add-only newer schema from one it
    // must refuse. Nullable: rows recorded before this column, and
    // migrations without a mark, read NULL ("unknown"). Added only when
    // missing, so a migrated database takes no ACCESS EXCLUSIVE lock here.
    const hasRollback = (
      await client.query(
        "SELECT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='schema_migrations'::regclass AND attname='rollback' AND NOT attisdropped) AS present",
      )
    ).rows[0].present;
    if (!hasRollback)
      await client.query(
        "ALTER TABLE schema_migrations ADD COLUMN IF NOT EXISTS rollback text CONSTRAINT schema_migrations_rollback_mark CHECK(rollback IN ('add-only','no-rollback'))",
      );
    const applied = (
      await client.query("SELECT * FROM schema_migrations ORDER BY version")
    ).rows;
    const { pending, newer } = compareApplied(applied, migrations);
    for (const migration of pending) {
      await client.query("BEGIN");
      try {
        await client.query(migration.sql);
        await client.query(
          "INSERT INTO schema_migrations(version,name,checksum,rollback) VALUES($1,$2,$3,$4)",
          [
            migration.version,
            migration.file,
            migration.checksum,
            migration.rollback,
          ],
        );
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        // 044-search-index.sql: the server does not allow pg_trgm.
        if (error?.code === "AT044")
          throw new StoreError("migration-extension-unavailable", {
            cause: error,
          });
        throw error;
      }
    }
    await client.query("REVOKE ALL ON schema_migrations FROM PUBLIC");
    return newer
      ? { version: applied.at(-1).version, applied: 0, newer }
      : {
          version: migrations.at(-1).version,
          applied: pending.length,
        };
  } catch (error) {
    throw storeError(error);
  } finally {
    if (connected)
      try {
        await client.query("SELECT pg_advisory_unlock(742913001)");
      } catch {
        /* connection may be lost */
      }
    await client.end();
  }
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    // Explicit migration credential, never startup or inherited PG* defaults.
    const connectionString = process.env.ATLAS_MIGRATION_DATABASE_URL;
    const caPath = process.env.ATLAS_MIGRATION_DATABASE_CA;
    const ssl = caPath
      ? { rejectUnauthorized: true, ca: await readFile(caPath, "utf8") }
      : { rejectUnauthorized: true };
    const result = await migrateManaged({ connectionString, ssl });
    console.log(JSON.stringify({ migration: "complete", ...result }));
  } catch (error) {
    console.error(
      JSON.stringify({ migration: "failed", code: storeError(error).code }),
    );
    process.exitCode = 1;
  }
}
