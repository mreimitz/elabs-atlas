import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import pg from "pg";
import { migrateManaged } from "../migrate-managed.mjs";
import {
  MIGRATION_FILES,
  NO_MIGRATION,
  earlierReceiptName,
  earlierReservedThemeNames,
  migratedFrom,
  prefixMigration,
} from "./migration-expectations.mjs";

/**
 * DG-354 (open-source split, hosted vocabulary): the neutral catalog receipts
 * migration on PostgreSQL. A database stopped just before it holds catalog
 * version rows with the three receipts under their earlier column names, set
 * and unset. Migrated through that migration only: exactly it applies, the
 * earlier migrations keep their checksums, every receipt reads the same under
 * its neutral name, and the earlier name stays readable and writable:
 * whichever name a statement writes, the other follows. The theme name check
 * refuses `base` only (the pack's reserved names are the server's), and a
 * rerun of that directory applies nothing.
 *
 * DG-355: then migrated to the current schema, the migration that drops the
 * earlier receipts applies with the ones before it. The earlier columns, the
 * mirror trigger and its function are gone, every receipt keeps its neutral
 * value, a write under the neutral name changes only that column, and a
 * rerun applies nothing.
 */
const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const FILE = MIGRATION_FILES.find((name) =>
  name.endsWith("-neutral-catalog-receipts.sql"),
);
const DROP_FILE = MIGRATION_FILES.find((name) =>
  name.endsWith("-drop-earlier-catalog-receipts.sql"),
);
/** [earlier name, neutral name] of each receipt; the earlier names are the migrations' own. */
const PAIRS = [
  "official_icons_v1_at",
  "official_collection_v1_at",
  "official_cloud_entry_v1_at",
].map((neutral) => [earlierReceiptName(neutral), neutral]);
/** The theme names the earlier check reserved besides `base`, and their capitalized forms. */
const RESERVED = earlierReservedThemeNames();
const capitalized = (name) => name[0].toUpperCase() + name.slice(1);
const OLD = PAIRS.map(([old]) => old);
const NEUTRAL = PAIRS.map(([, neutral]) => neutral);
const iso = (value) => (value === null ? null : value.toISOString());

test("neutral catalog receipts on an upgraded PostgreSQL", async (t) => {
  assert.ok(FILE, "the neutral catalog receipts migration exists");
  assert.ok(DROP_FILE, "the migration that drops the earlier receipts exists");
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_neutral_receipts_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  const prefixDirectory = await mkdtemp(
    join(tmpdir(), "atlas-neutral-receipts-migrations-"),
  );
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  t.after(async () => {
    await db.end();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
    await rm(prefixDirectory, { recursive: true, force: true });
  });

  // The database stops just before the migration.
  const migrationsDirectory = new URL(
    "../../server/managed/migrations/",
    import.meta.url,
  );
  const position = MIGRATION_FILES.indexOf(FILE);
  const BEFORE = MIGRATION_FILES.slice(0, position);
  for (const file of BEFORE)
    await writeFile(
      join(prefixDirectory, file),
      await readFile(new URL(file, migrationsDirectory)),
    );
  assert.deepEqual(
    await migrateManaged({
      connectionString: url.href,
      ssl: false,
      directory: prefixDirectory,
    }),
    prefixMigration(BEFORE),
  );
  const priorChecks = (
    await db.query(
      "SELECT version,name,checksum FROM schema_migrations ORDER BY version",
    )
  ).rows;
  assert.equal(priorChecks.length, position);

  const stamped = randomUUID();
  const partly = randomUUID();
  const unset = randomUUID();
  const at = [
    new Date("2026-01-02T03:04:05.000Z"),
    new Date("2026-02-03T04:05:06.000Z"),
    new Date("2026-03-04T05:06:07.000Z"),
  ];
  await db.query(
    `INSERT INTO public.hosted_catalog_versions (tenant_id,version,${OLD.join(",")})
     VALUES ($1,1,$2,$3,$4),($5,1,$2,NULL,NULL),($6,1,NULL,NULL,NULL)`,
    [stamped, ...at, partly, unset],
  );
  const theme = async () =>
    (
      await db.query(
        `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
         WHERE conname='content_theme_publications_theme_name_check'
           AND conrelid='public.content_theme_publications'::regclass`,
      )
    ).rows.map((row) => row.def);
  const themeBefore = await theme();
  assert.equal(themeBefore.length, 1);
  for (const reserved of RESERVED)
    assert.match(themeBefore[0], new RegExp(`'${reserved}'`));

  // Then through the neutral catalog receipts migration only.
  const THROUGH = [...BEFORE, FILE];
  await writeFile(
    join(prefixDirectory, FILE),
    await readFile(new URL(FILE, migrationsDirectory)),
  );
  const throughFile = () =>
    migrateManaged({
      connectionString: url.href,
      ssl: false,
      directory: prefixDirectory,
    });
  assert.deepEqual(await throughFile(), prefixMigration(THROUGH, position));
  const tenants = [stamped, partly, unset];

  const receipts = async (tenant) => {
    const row = (
      await db.query(
        `SELECT ${[...OLD, ...NEUTRAL].join(",")} FROM public.hosted_catalog_versions WHERE tenant_id=$1`,
        [tenant],
      )
    ).rows[0];
    return {
      old: OLD.map((column) => iso(row[column])),
      neutral: NEUTRAL.map((column) => iso(row[column])),
    };
  };

  await t.test(
    "the migration is recorded with its checksum and the earlier ones are unchanged",
    async () => {
      const sql = await readFile(new URL(FILE, migrationsDirectory));
      const rows = (
        await db.query(
          "SELECT version,name,checksum FROM schema_migrations ORDER BY version",
        )
      ).rows;
      assert.deepEqual(rows.slice(0, position), priorChecks);
      assert.deepEqual(rows.slice(position, position + 1), [
        {
          version: position + 1,
          name: FILE,
          checksum: createHash("sha256").update(sql.toString()).digest("hex"),
        },
      ]);
    },
  );

  await t.test(
    "every receipt reads the same under its neutral name",
    async () => {
      const all = at.map(iso);
      assert.deepEqual(await receipts(stamped), { old: all, neutral: all });
      const first = [all[0], null, null];
      assert.deepEqual(await receipts(partly), { old: first, neutral: first });
      const none = [null, null, null];
      assert.deepEqual(await receipts(unset), { old: none, neutral: none });
    },
  );

  await t.test(
    "a write under the neutral name reaches the earlier one",
    async () => {
      const later = new Date("2026-04-05T06:07:08.000Z");
      await db.query(
        `UPDATE public.hosted_catalog_versions SET ${NEUTRAL.map((c, i) => `${c}=$${i + 2}`).join(",")} WHERE tenant_id=$1`,
        [unset, later, later, later],
      );
      const all = [later, later, later].map(iso);
      assert.deepEqual(await receipts(unset), { old: all, neutral: all });
      await db.query(
        `UPDATE public.hosted_catalog_versions SET ${NEUTRAL[1]}=NULL WHERE tenant_id=$1`,
        [unset],
      );
      const cleared = [all[0], null, all[2]];
      assert.deepEqual(await receipts(unset), {
        old: cleared,
        neutral: cleared,
      });
    },
  );

  await t.test(
    "a write under the earlier name, as the previous revision makes it, reaches the neutral one",
    async () => {
      const later = new Date("2026-05-06T07:08:09.000Z");
      await db.query(
        `UPDATE public.hosted_catalog_versions SET ${OLD[1]}=$2,${OLD[2]}=$2 WHERE tenant_id=$1`,
        [partly, later],
      );
      const now = [at[0], later, later].map(iso);
      assert.deepEqual(await receipts(partly), { old: now, neutral: now });
      await db.query(
        `UPDATE public.hosted_catalog_versions SET ${OLD[0]}=NULL WHERE tenant_id=$1`,
        [partly],
      );
      const cleared = [null, now[1], now[2]];
      assert.deepEqual(await receipts(partly), {
        old: cleared,
        neutral: cleared,
      });
      // An update that names neither receipt leaves both as they are.
      await db.query(
        "UPDATE public.hosted_catalog_versions SET version=version+1 WHERE tenant_id=$1",
        [partly],
      );
      assert.deepEqual(await receipts(partly), {
        old: cleared,
        neutral: cleared,
      });
    },
  );

  await t.test("a new row takes whichever name it sets", async () => {
    const byOld = randomUUID();
    const byNeutral = randomUUID();
    await db.query(
      `INSERT INTO public.hosted_catalog_versions (tenant_id,version,${OLD.join(",")}) VALUES ($1,1,$2,$3,$4)`,
      [byOld, ...at],
    );
    await db.query(
      `INSERT INTO public.hosted_catalog_versions (tenant_id,version,${NEUTRAL.join(",")}) VALUES ($1,1,$2,$3,$4)`,
      [byNeutral, ...at],
    );
    const all = at.map(iso);
    assert.deepEqual(await receipts(byOld), { old: all, neutral: all });
    assert.deepEqual(await receipts(byNeutral), { old: all, neutral: all });
    tenants.push(byOld, byNeutral);
  });

  await t.test(
    "the theme name check refuses base only; the pack's names are the server's",
    async () => {
      const [after] = await theme();
      assert.ok(after);
      for (const reserved of RESERVED)
        assert.doesNotMatch(after, new RegExp(reserved));
      assert.match(after, /'base'/);
      // The stored definition itself, applied to a probe table.
      await db.query(
        `CREATE TEMP TABLE theme_probe (theme_name text NOT NULL, CONSTRAINT theme_probe_check ${after})`,
      );
      await db.query("INSERT INTO theme_probe SELECT unnest($1::text[])", [
        [...RESERVED, "acme-dark"],
      ]);
      for (const refused of ["base", ...RESERVED.map(capitalized), "1st"])
        await assert.rejects(
          db.query("INSERT INTO theme_probe VALUES ($1)", [refused]),
          { code: "23514" },
        );
      assert.equal(
        after,
        "CHECK (((theme_name ~ '^[a-z][a-z0-9-]{0,63}$'::text) AND (theme_name <> 'base'::text)))",
      );
    },
  );

  await t.test("a rerun of that directory applies nothing", async () => {
    assert.deepEqual(
      await throughFile(),
      prefixMigration(THROUGH, THROUGH.length),
    );
  });

  // DG-355: the earlier receipts leave once no revision that reads them can serve.
  const neutralReceipts = async () =>
    Object.fromEntries(
      (
        await db.query(
          `SELECT tenant_id,${NEUTRAL.join(",")} FROM public.hosted_catalog_versions WHERE tenant_id = ANY($1::uuid[])`,
          [tenants],
        )
      ).rows.map((row) => [
        row.tenant_id,
        NEUTRAL.map((column) => iso(row[column])),
      ]),
    );
  const kept = await neutralReceipts();
  assert.equal(Object.keys(kept).length, 5);
  const throughChecks = (
    await db.query(
      "SELECT version,name,checksum FROM schema_migrations ORDER BY version",
    )
  ).rows;
  assert.equal(throughChecks.length, position + 1);
  const dropPosition = MIGRATION_FILES.indexOf(DROP_FILE);
  assert.ok(dropPosition > position);

  assert.deepEqual(
    await migrateManaged({ connectionString: url.href, ssl: false }),
    migratedFrom(position + 1),
  );

  await t.test(
    "the drop is recorded with its checksum and the earlier ones are unchanged",
    async () => {
      const sql = await readFile(new URL(DROP_FILE, migrationsDirectory));
      const rows = (
        await db.query(
          "SELECT version,name,checksum FROM schema_migrations ORDER BY version",
        )
      ).rows;
      assert.deepEqual(rows.slice(0, position + 1), throughChecks);
      assert.deepEqual(rows.slice(dropPosition, dropPosition + 1), [
        {
          version: dropPosition + 1,
          name: DROP_FILE,
          checksum: createHash("sha256").update(sql.toString()).digest("hex"),
        },
      ]);
    },
  );

  await t.test(
    "the earlier receipts, the mirror trigger and its function are gone",
    async () => {
      const columns = (
        await db.query(
          `SELECT column_name FROM information_schema.columns
           WHERE table_schema='public' AND table_name='hosted_catalog_versions'`,
        )
      ).rows.map((row) => row.column_name);
      for (const column of OLD) assert.ok(!columns.includes(column), column);
      for (const column of NEUTRAL) assert.ok(columns.includes(column), column);
      assert.deepEqual(
        (
          await db.query(
            `SELECT tgname FROM pg_trigger
             WHERE tgrelid='public.hosted_catalog_versions'::regclass
               AND tgname='mirror_catalog_receipts'`,
          )
        ).rows,
        [],
      );
      assert.equal(
        (
          await db.query(
            "SELECT to_regprocedure('public.mirror_catalog_receipts()') AS fn",
          )
        ).rows[0].fn,
        null,
      );
      for (const column of OLD)
        await assert.rejects(
          db.query(
            `UPDATE public.hosted_catalog_versions SET ${column}=NULL WHERE tenant_id=$1`,
            [stamped],
          ),
          { code: "42703" },
        );
    },
  );

  await t.test("every receipt keeps its neutral value", async () => {
    assert.deepEqual(await neutralReceipts(), kept);
  });

  await t.test("a write under the neutral name works as before", async () => {
    const later = new Date("2026-06-07T08:09:10.000Z");
    await db.query(
      `UPDATE public.hosted_catalog_versions SET ${NEUTRAL[0]}=$2,${NEUTRAL[2]}=NULL WHERE tenant_id=$1`,
      [stamped, later],
    );
    const fresh = randomUUID();
    await db.query(
      `INSERT INTO public.hosted_catalog_versions (tenant_id,version,${NEUTRAL[1]}) VALUES ($1,1,$2)`,
      [fresh, later],
    );
    tenants.push(fresh);
    assert.deepEqual(await neutralReceipts(), {
      ...kept,
      [stamped]: [iso(later), kept[stamped][1], null],
      [fresh]: [null, iso(later), null],
    });
  });

  await t.test("a rerun applies nothing", async () => {
    assert.deepEqual(
      await migrateManaged({ connectionString: url.href, ssl: false }),
      NO_MIGRATION,
    );
  });
});
