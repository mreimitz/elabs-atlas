import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import {
  MIGRATION_FILES,
  NO_MIGRATION,
  migratedFrom,
  prefixMigration,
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

const migration = "137-how-to-build-visits.sql";
// Schema of the published 0.1.0-rc.4 runtime.
const previousReleaseSchema = 129;
const migrations = new URL("../../server/managed/migrations/", import.meta.url);
const digest = () => createHash("sha256").update(randomUUID()).digest("hex");

test("the guide upgrade keeps Home for returning users and leaves first visits for new users", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();

  const name = "atlas_guide_upgrade_" + randomUUID().replaceAll("-", "");
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  const prefix = await mkdtemp(join(tmpdir(), "atlas-guide-upgrade-"));
  const database = new pg.Client({ connectionString: url.href });
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  t.after(async () => {
    await database.end();
    await store.close();
    await admin.query(`DROP DATABASE ${name}`);
    await rm(prefix, { recursive: true, force: true });
    await admin.end();
  });

  const before = MIGRATION_FILES.slice(0, previousReleaseSchema);
  await Promise.all(
    before.map((file) =>
      copyFile(new URL(file, migrations), join(prefix, file)),
    ),
  );
  const options = { connectionString: url.href, ssl: false };
  assert.deepEqual(
    await migrateManaged({ ...options, directory: prefix }),
    prefixMigration(before),
  );
  await database.connect();

  const account = (displayName) =>
    store.transaction((tx) =>
      tx.subjects.upsert({ tenantId, objectId: randomUUID(), displayName }),
    );
  const existing = await account("Returning user");
  await account("Provisioned newcomer");
  const now = Date.now();
  await store.transaction((tx) =>
    tx.sessions.create({
      subjectId: existing.id,
      tokenHash: digest(),
      csrfHash: digest(),
      absoluteExpiresAt: new Date(now + 3_600_000),
      idleExpiresAt: new Date(now + 3_600_000),
    }),
  );
  const seenAt = new Date("2026-12-01T10:00:00.000Z");
  await database.query(
    "INSERT INTO public.home_visits (subject_id, seen_at) VALUES ($1, $2)",
    [existing.id, seenAt],
  );
  const ledger = async () =>
    (
      await database.query(
        "SELECT version, name, checksum FROM public.schema_migrations ORDER BY version",
      )
    ).rows;
  const priorLedger = await ledger();

  assert.deepEqual(await migrateManaged(options), migratedFrom(before.length));
  const afterLedger = await ledger();
  assert.deepEqual(afterLedger.slice(0, before.length), priorLedger);
  assert.equal(
    afterLedger.find(({ name }) => name === migration)?.version,
    137,
  );
  assert.deepEqual(
    (await database.query("SELECT subject_id FROM public.how_to_build_visits"))
      .rows,
    [{ subject_id: existing.id }],
  );
  assert.deepEqual(
    (await database.query("SELECT subject_id, seen_at FROM public.home_visits"))
      .rows,
    [{ subject_id: existing.id, seen_at: seenAt }],
  );
  assert.deepEqual(await migrateManaged(options), NO_MIGRATION);
});
