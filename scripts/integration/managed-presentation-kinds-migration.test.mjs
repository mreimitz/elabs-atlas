import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import pg from "pg";
import { ASSET_KIND_IDS } from "../../server/managed/asset-kinds.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import {
  MIGRATION_FILES,
  NO_MIGRATION,
  migratedFrom,
  prefixMigration,
} from "./migration-expectations.mjs";

/**
 * Migration 039, presentation kinds (DG-221), on PostgreSQL. A database
 * stopped at schema 38 through the real runner refuses both kinds in its
 * three stored-kind checks. After the full migration: exactly 039 applies and
 * is recorded with the file's checksum; 001-038 keep their checksums; each
 * of the three checks takes every registry kind and still refuses an unknown
 * one (23514); a rerun applies nothing.
 */
const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const FILE = "039-presentation-kinds.sql";
const PRESENTATION_KINDS = ["presentation", "presentation-template"];
/** Their names in the registry since 075 (DG-287), which renames them. */
const STORY_KINDS = ["story", "story-template"];
/** The kinds later migrations add (048, 057, 080, 130, 132, 138). */
const LATER_KINDS = [
  "project",
  "product",
  "theme",
  "document-design",
  "whiteboard",
  "chart",
  "design-package",
];
/** The three stored-kind checks: table, column and constraint name. */
const CHECKS = [
  ["documents", "kind", "documents_kind_check"],
  [
    "proposal_display_metadata",
    "submitted_kind",
    "proposal_display_metadata_submitted_kind_check",
  ],
  [
    "publication_display_metadata",
    "kind",
    "publication_display_metadata_kind_check",
  ],
];

/**
 * The kinds the stored check `constraint` takes: its definition is copied
 * onto a temporary table with the same column, which then takes each value
 * or refuses it with 23514.
 */
async function acceptedKinds(db, table, column, constraint, kinds) {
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
  const accepted = [];
  for (const kind of kinds) {
    try {
      await db.query(`INSERT INTO ${probe} (${column}) VALUES ($1)`, [kind]);
      accepted.push(kind);
    } catch (error) {
      assert.equal(error.code, "23514", `${constraint} ${kind}`);
    }
  }
  await db.query(`DROP TABLE ${probe}`);
  return accepted;
}

test("migration 039: presentation kinds on an upgraded PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_presentation_mig_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  const prefixDirectory = await mkdtemp(
    join(tmpdir(), "atlas-presentation-kinds-migrations-"),
  );
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  t.after(async () => {
    await db.end();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
    await rm(prefixDirectory, { recursive: true, force: true });
  });

  // The database stops at schema 38.
  const migrationsDirectory = new URL(
    "../../server/managed/migrations/",
    import.meta.url,
  );
  const position = MIGRATION_FILES.indexOf(FILE);
  assert.equal(position, 38);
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
  assert.equal(priorChecks.length, 38);

  // A kind a later migration adds (048: project, DG-260; 057: product,
  // DG-256; 080: theme and document-design, DG-320; 130: whiteboard, DG-533;
  // 132: chart, DG-554; 138: design-package, DG-547) is refused at schema 38
  // too.
  const older = ASSET_KIND_IDS.filter(
    (kind) =>
      !PRESENTATION_KINDS.includes(kind) &&
      !STORY_KINDS.includes(kind) &&
      !LATER_KINDS.includes(kind),
  );
  // DG-287: after the full migration the former names pass no check.
  const probed = [
    ...ASSET_KIND_IDS,
    ...PRESENTATION_KINDS,
    "deck",
    "Presentation",
    "",
  ];
  for (const [table, column, constraint] of CHECKS)
    assert.deepEqual(
      await acceptedKinds(db, table, column, constraint, probed),
      older,
      `${constraint} at schema 38`,
    );

  // The full migration applies exactly 039.
  assert.deepEqual(
    await migrateManaged({ connectionString: url.href, ssl: false }),
    migratedFrom(position),
  );

  await t.test(
    "039 is recorded with its checksum and 001-038 are unchanged",
    async () => {
      const sql = await readFile(new URL(FILE, migrationsDirectory));
      const rows = (
        await db.query(
          "SELECT version,name,checksum FROM schema_migrations ORDER BY version",
        )
      ).rows;
      assert.deepEqual(rows.slice(0, 38), priorChecks);
      // Later migrations (040 onward) may follow; this test owns only 039.
      assert.deepEqual(rows.slice(38, 39), [
        {
          version: 39,
          name: FILE,
          checksum: createHash("sha256").update(sql.toString()).digest("hex"),
        },
      ]);
    },
  );

  await t.test(
    "each stored-kind check takes every registry kind and refuses an unknown one",
    async () => {
      for (const [table, column, constraint] of CHECKS)
        assert.deepEqual(
          await acceptedKinds(db, table, column, constraint, probed),
          [...ASSET_KIND_IDS],
          constraint,
        );
    },
  );

  await t.test("a rerun applies nothing", async () => {
    assert.deepEqual(
      await migrateManaged({ connectionString: url.href, ssl: false }),
      NO_MIGRATION,
    );
  });
});
