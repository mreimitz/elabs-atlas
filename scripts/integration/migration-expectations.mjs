import { readFileSync, readdirSync } from "node:fs";
import { SUPPORTED_SCHEMA_VERSION } from "../../server/managed/postgres.mjs";

/**
 * Expected migration results for the PostgreSQL suites, derived from the
 * runtime's SUPPORTED_SCHEMA_VERSION and the migrations directory instead of a
 * number repeated in every suite. Adding a migration therefore needs no suite
 * edits, and the assertions stay exact: a suite still compares the complete
 * `{version, applied}` result or row count.
 *
 * Loading this module fails when the directory and the runtime disagree (a
 * migration added without bumping SUPPORTED_SCHEMA_VERSION, or a gap in the
 * numbering), so no suite can pass against a mismatched schema.
 *
 * This is a helper, not a suite: scripts/test-managed-db.mjs runs only the
 * `*.test.mjs` files it lists.
 */
const directory = new URL("../../server/managed/migrations/", import.meta.url);

/** Migration files in apply order, exactly as scripts/migrate-managed.mjs selects them. */
export const MIGRATION_FILES = Object.freeze(
  readdirSync(directory)
    .filter((name) => /^\d{3}-[a-z0-9-]+\.sql$/.test(name))
    .sort(),
);
if (
  MIGRATION_FILES.length !== SUPPORTED_SCHEMA_VERSION ||
  MIGRATION_FILES.some((name, index) => Number(name.slice(0, 3)) !== index + 1)
)
  throw new Error(
    `Migrations directory (${MIGRATION_FILES.length} files) does not match SUPPORTED_SCHEMA_VERSION ${SUPPORTED_SCHEMA_VERSION}.`,
  );

export { SUPPORTED_SCHEMA_VERSION };

/**
 * The exact `migrateManaged` result for a database that is at schema `from`
 * (0 for an empty database) and is migrated with the full directory.
 */
export function migratedFrom(from) {
  if (
    !Number.isSafeInteger(from) ||
    from < 0 ||
    from > SUPPORTED_SCHEMA_VERSION
  )
    throw new Error(`Invalid starting schema version ${from}.`);
  return {
    version: SUPPORTED_SCHEMA_VERSION,
    applied: SUPPORTED_SCHEMA_VERSION - from,
  };
}

/**
 * The exact `migrateManaged` result for a directory holding only a historical
 * prefix of the migrations (`files`, which must be exactly the first
 * `files.length` names of the real directory), applied to a database at schema
 * `from`. Suites that pin an older schema on purpose stay pinned to it.
 */
export function prefixMigration(files, from = 0) {
  if (
    !Array.isArray(files) ||
    !files.length ||
    files.length > MIGRATION_FILES.length ||
    files.some((name, index) => name !== MIGRATION_FILES[index]) ||
    !Number.isSafeInteger(from) ||
    from < 0 ||
    from > files.length
  )
    throw new Error("Not a prefix of the migrations directory.");
  return { version: files.length, applied: files.length - from };
}

/** A fresh database migrated to the current schema. */
export const FRESH_MIGRATION = Object.freeze(migratedFrom(0));
/** A rerun on a database already at the current schema. */
export const NO_MIGRATION = Object.freeze(
  migratedFrom(SUPPORTED_SCHEMA_VERSION),
);

/**
 * DG-319 tags for a fixture built at an older schema through today's
 * services. Those services read and copy `document_tags` and `folder_tags`
 * (migration 077) whenever they list a folder or approve a publication, so a
 * database stopped before 077 answers them `store-unavailable`. A suite that
 * writes its fixtures on such a schema creates the two tables with 077's own
 * statements (`addFixtureTagTables`, without the trigram indexes, whose
 * extension schema may not exist yet) and drops them again
 * (`dropFixtureTagTables`) before it migrates, so 077 then creates them as on
 * every upgraded server. The fixtures write no tags.
 */
const TAG_TABLES = Object.freeze(
  (() => {
    const file = MIGRATION_FILES.find((name) =>
      name.endsWith("-item-tags.sql"),
    );
    if (!file) throw new Error("the item tags migration is missing");
    const sql = readFileSync(new URL(file, directory), "utf8");
    const tables = ["document_tags", "folder_tags"].map((table) => {
      const found = sql.match(
        new RegExp(`CREATE TABLE public\\.${table} \\([\\s\\S]*?\\n\\);\\n`),
      );
      if (!found) throw new Error(`${file} no longer creates ${table}`);
      return found[0];
    });
    return tables;
  })(),
);
/**
 * Since migration 074 (owner report 2026-11-06) the approval trigger wants
 * the created Public copy owned by the proposal's author, which is what
 * today's services write; a schema before 074 still wants the approver
 * (`created.owner_id=p.decision_actor_id`). A suite approving fixtures at
 * such a schema through today's services makes exactly 074's change to the
 * trigger function that schema has (`fixturePublisherOwnsCopy`): the rest of
 * the function stays as at that schema, whose columns it names. The
 * migrations the suite later applies replace the function and 074 makes the
 * same change, as on every upgraded server.
 */
export async function fixturePublisherOwnsCopy(db) {
  const { rows } = await db.query(
    "SELECT pg_get_functiondef('public.check_review_publication()'::regprocedure) AS def",
  );
  const before = "created.owner_id=p.decision_actor_id";
  const def = rows[0].def;
  if (def.split(before).length !== 2)
    throw new Error("the approval check no longer names the approver as owner");
  await db.query(def.replace(before, "created.owner_id=p.author_id"));
}
export async function addFixtureTagTables(db) {
  for (const statement of TAG_TABLES) await db.query(statement);
}
export async function dropFixtureTagTables(db) {
  await db.query("DROP TABLE public.document_tags, public.folder_tags");
}
/**
 * DG-325 design defaults for a fixture built at an older schema through
 * today's services. An approval reads the tenant's current defaults from
 * `design_defaults` (migration 081) to resolve the published item's theme and
 * design, so a database stopped before 081 answers it `store-unavailable`. As
 * with the tag tables, such a suite creates the table with 081's own
 * statement (`addFixtureDesignTables`) and drops it again
 * (`dropFixtureDesignTables`) before it migrates. The fixtures write no
 * defaults, so an approval resolves no theme and records none.
 */
const DESIGN_TABLES = Object.freeze(
  (() => {
    const file = MIGRATION_FILES.find((name) =>
      name.endsWith("-design-records.sql"),
    );
    if (!file) throw new Error("the design records migration is missing");
    const sql = readFileSync(new URL(file, directory), "utf8");
    const found = sql.match(
      /CREATE TABLE public\.design_defaults \([\s\S]*?\n\);\n/,
    );
    if (!found) throw new Error(`${file} no longer creates design_defaults`);
    return [found[0]];
  })(),
);
export async function addFixtureDesignTables(db) {
  for (const statement of DESIGN_TABLES) await db.query(statement);
}
export async function dropFixtureDesignTables(db) {
  await db.query("DROP TABLE public.design_defaults");
}
/**
 * DG-682 starter deliveries for a fixture built at an older schema through
 * today's services. Reading the tenant's current defaults, as an approval
 * does, asks whether the release story design still awaits its move into the
 * Design area, from `starter_deliveries` (migration 034), so a database
 * stopped before 034 answers the approval `store-unavailable` (PostgreSQL
 * 42P01, the relation does not exist). As with the tag tables, such a suite
 * creates the table with 034's own statement (`addFixtureStarterDeliveries`)
 * and drops it again (`dropFixtureStarterDeliveries`) before it migrates, so
 * 034 then creates it as on every upgraded server. The same read also needs
 * `addFixtureDesignTables` and `addFixtureFolderTrash`.
 */
const STARTER_DELIVERIES = Object.freeze(
  (() => {
    const file = MIGRATION_FILES.find((name) =>
      name.endsWith("-starter-deliveries.sql"),
    );
    if (!file) throw new Error("the starter deliveries migration is missing");
    const sql = readFileSync(new URL(file, directory), "utf8");
    const found = sql.match(
      /CREATE TABLE public\.starter_deliveries \([\s\S]*?\n\);\n/,
    );
    if (!found) throw new Error(`${file} no longer creates starter_deliveries`);
    return [found[0]];
  })(),
);
export async function addFixtureStarterDeliveries(db) {
  for (const statement of STARTER_DELIVERIES) await db.query(statement);
}
export async function dropFixtureStarterDeliveries(db) {
  await db.query("DROP TABLE public.starter_deliveries");
}
/**
 * DG-682 folder Trash columns for a fixture built at an older schema through
 * today's services. Reading the tenant's current defaults, as an approval
 * does, walks the live folders of the Design area by `folders.deleted_at`
 * (migration 073), so a database stopped before 073 answers the approval
 * `store-unavailable` (PostgreSQL 42703, the column does not exist). As with
 * the tag tables, such a suite adds 073's folder columns with its own
 * statement (`addFixtureFolderTrash`) and drops them again
 * (`dropFixtureFolderTrash`) before it migrates, so 073 then adds them as on
 * every upgraded server.
 */
const FOLDER_TRASH = Object.freeze(
  (() => {
    const file = MIGRATION_FILES.find((name) =>
      name.endsWith("-folder-trash.sql"),
    );
    if (!file) throw new Error("the folder trash migration is missing");
    const sql = readFileSync(new URL(file, directory), "utf8");
    const found = sql.match(
      /ALTER TABLE public\.folders\n ADD COLUMN deleted_at[\s\S]*?;\n/,
    );
    if (!found) throw new Error(`${file} no longer adds the Trash columns`);
    return [found[0]];
  })(),
);
export async function addFixtureFolderTrash(db) {
  for (const statement of FOLDER_TRASH) await db.query(statement);
}
export async function dropFixtureFolderTrash(db) {
  await db.query(
    "ALTER TABLE public.folders DROP CONSTRAINT folder_trash_shape, DROP COLUMN deleted_at, DROP COLUMN deleted_by, DROP COLUMN deleted_root_id",
  );
}
/**
 * DG-359: the subject row today's session recheck reads, for a fixture built
 * at an older schema through today's services. Every session recheck reads
 * the actor's whole subject row in the statement that reads the session
 * (DG-337, `subjectRowSql`), column by column, with its open invitation
 * flag. A database stopped before any migration that added one of them
 * answers every authenticated service call `store-unavailable` (PostgreSQL
 * 42703 or 42P01). As with the tag tables, such a suite adds what its schema
 * lacks with those migrations' own statements (`addFixtureSubjectColumns`)
 * and drops exactly that again (`dropFixtureSubjectColumns`) before it
 * migrates, so the migrations then add it as on every upgraded server:
 *
 * - `eligibility_revoked_at` (the session eligibility migration, 007),
 * - the administration columns and their checks (009),
 * - the `subject_invitations` table (020, without its indexes and guards),
 * - `marker_color` (the comments migration, 040).
 *
 * The fixtures write none of them: the added columns keep their defaults
 * and nobody is invited.
 */
const SUBJECT_SHAPE = Object.freeze(
  [
    {
      suffix: "-session-eligibility.sql",
      pattern:
        /ALTER TABLE public\.subjects ADD COLUMN eligibility_revoked_at [^;]*;/,
      columns: ["eligibility_revoked_at"],
    },
    {
      suffix: "-administration.sql",
      pattern:
        /ALTER TABLE public\.subjects\s+ADD COLUMN admin_version [\s\S]*?;\n/,
      columns: [
        "admin_version",
        "admin_changed_xid",
        "atlas_administrator",
        "suspended_at",
        "suspended_by",
        "suspension_reason",
        "last_sign_in_at",
      ],
    },
    {
      suffix: "-invitations.sql",
      pattern: /CREATE TABLE public\.subject_invitations \([\s\S]*?\n\);\n/,
      table: "subject_invitations",
    },
    {
      suffix: "-comments.sql",
      pattern: /ALTER TABLE public\.subjects\s+ADD COLUMN marker_color [^;]*;/,
      columns: ["marker_color"],
    },
  ].map(({ suffix, pattern, columns, table }) => {
    const file = MIGRATION_FILES.find((name) => name.endsWith(suffix));
    if (!file) throw new Error(`no migration ends with ${suffix}`);
    const sql = readFileSync(new URL(file, directory), "utf8");
    const found = sql.match(pattern);
    if (!found)
      throw new Error(
        `${file} no longer adds ${table ?? columns.join(", ")} as expected`,
      );
    for (const column of columns ?? [])
      if (!found[0].includes(`ADD COLUMN ${column} `))
        throw new Error(`${file} no longer adds subjects.${column}`);
    return Object.freeze({ statement: found[0], columns, table });
  }),
);
const addedSubjectShape = new WeakMap();
export async function addFixtureSubjectColumns(db) {
  const added = [];
  for (const part of SUBJECT_SHAPE) {
    const present = part.table
      ? (
          await db.query("SELECT to_regclass($1) IS NOT NULL AS present", [
            `public.${part.table}`,
          ])
        ).rows[0].present
      : (
          await db.query(
            "SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema='public' AND table_name='subjects' AND column_name=ANY($1::text[])",
            [part.columns],
          )
        ).rows[0].n > 0;
    if (present) continue;
    await db.query(part.statement);
    added.push(part);
  }
  addedSubjectShape.set(db, added);
}
export async function dropFixtureSubjectColumns(db) {
  const added = addedSubjectShape.get(db);
  if (!added) throw new Error("addFixtureSubjectColumns did not run on db");
  addedSubjectShape.delete(db);
  for (const part of [...added].reverse())
    await db.query(
      part.table
        ? `DROP TABLE public.${part.table}`
        : `ALTER TABLE public.subjects ${part.columns.map((c) => `DROP COLUMN ${c}`).join(", ")}`,
    );
}
/**
 * DG-359: access marks for a fixture built at an older schema through
 * today's services. Since DG-339 a change that widens access without a
 * policy epoch advance (an approval's new publication) writes a tenant-wide
 * mark to `access_marks` (migration 087) in the transaction's outbox step,
 * so a database stopped before 087 answers it `store-unavailable`
 * (PostgreSQL 42P01, the relation does not exist). As with the tag tables,
 * such a suite creates the table with 087's own statement
 * (`addFixtureAccessMarks`, without its indexes and immutability trigger)
 * and drops it again (`dropFixtureAccessMarks`) before it migrates, so 087
 * then creates it as on every upgraded server. The marks the fixtures write
 * go with it, as 087 itself writes the one mark existing events need.
 */
const ACCESS_MARK_TABLES = Object.freeze(
  (() => {
    const file = MIGRATION_FILES.find((name) =>
      name.endsWith("-event-access-marks.sql"),
    );
    if (!file) throw new Error("the event access marks migration is missing");
    const sql = readFileSync(new URL(file, directory), "utf8");
    const found = sql.match(
      /CREATE TABLE public\.access_marks \([\s\S]*?\n\);\n/,
    );
    if (!found) throw new Error(`${file} no longer creates access_marks`);
    return [found[0]];
  })(),
);
export async function addFixtureAccessMarks(db) {
  for (const statement of ACCESS_MARK_TABLES) await db.query(statement);
}
export async function dropFixtureAccessMarks(db) {
  await db.query("DROP TABLE public.access_marks");
}
/**
 * DG-502 folder grant time for a fixture built at an older schema through
 * today's services. Since the folder grant time migration (122) a folder
 * create or an access change names `granted_by` in its grant insert, so a
 * database stopped before 122 answers it `store-unavailable` (PostgreSQL
 * 42703, the column does not exist). As with the tag tables, such a suite
 * adds the two columns with 122's own statement (`addFixtureFolderGrantTime`,
 * without its default and index) and drops them again
 * (`dropFixtureFolderGrantTime`) before it migrates, so 122 then adds them as
 * on every upgraded server: every grant written before it keeps NULL.
 */
const FOLDER_GRANT_TIME = Object.freeze(
  (() => {
    const file = MIGRATION_FILES.find((name) =>
      name.endsWith("-folder-grant-time.sql"),
    );
    if (!file) throw new Error("the folder grant time migration is missing");
    const sql = readFileSync(new URL(file, directory), "utf8");
    const found = sql.match(
      /ALTER TABLE public\.folder_grants\n {2}ADD COLUMN created_at[\s\S]*?;\n/,
    );
    if (!found) throw new Error(`${file} no longer adds the grant columns`);
    return [found[0]];
  })(),
);
export async function addFixtureFolderGrantTime(db) {
  for (const statement of FOLDER_GRANT_TIME) await db.query(statement);
}
export async function dropFixtureFolderGrantTime(db) {
  await db.query(
    "ALTER TABLE public.folder_grants DROP COLUMN created_at, DROP COLUMN granted_by",
  );
}
/**
 * DG-354 neutral catalog receipts for a fixture built at an older schema
 * through today's services. Since the neutral catalog receipts migration the
 * official icon upgrade reads and writes `official_icons_v1_at`; a schema
 * before it holds that receipt under the name migration 014 gave it
 * (`earlierReceiptName`).
 * A suite that runs the upgrade on such a schema gives the column today's
 * name for the call and its own name back after it
 * (`withNeutralIconsReceipt`, on a connection of its own outside the
 * store transaction), so the migration later fills the neutral
 * column from it, as on every upgraded server.
 */
const migrationText = (file) => readFileSync(new URL(file, directory), "utf8");
const NEUTRAL_RECEIPTS_FILE = MIGRATION_FILES.find((name) =>
  name.endsWith("-neutral-catalog-receipts.sql"),
);
/**
 * The earlier column name of a neutral catalog receipt, read from the
 * migrations instead of repeated in the suites: the neutral catalog receipts
 * migration fills `neutral = earlier`, and `earlier` is the column a migration
 * before it added. Throws when either no longer holds.
 */
export function earlierReceiptName(neutral) {
  if (!NEUTRAL_RECEIPTS_FILE)
    throw new Error("the neutral catalog receipts migration is missing");
  const fill = new RegExp(`^\\s*${neutral} = ([a-z][a-z0-9_]*),?$`, "m").exec(
    migrationText(NEUTRAL_RECEIPTS_FILE),
  );
  if (!fill || fill[1] === neutral)
    throw new Error(`${NEUTRAL_RECEIPTS_FILE} no longer fills ${neutral}`);
  const earlier = fill[1];
  const added = new RegExp(`ADD COLUMN ${earlier} timestamptz`);
  if (
    !MIGRATION_FILES.slice(
      0,
      MIGRATION_FILES.indexOf(NEUTRAL_RECEIPTS_FILE),
    ).some((file) => added.test(migrationText(file)))
  )
    throw new Error(
      `no migration before ${NEUTRAL_RECEIPTS_FILE} adds ${earlier}`,
    );
  return earlier;
}
/**
 * The theme names besides `base` that the design records migration reserved
 * in the theme name check, which the neutral catalog receipts migration
 * relaxes to `base` only; read from that migration, never repeated here.
 */
export function earlierReservedThemeNames() {
  const file = MIGRATION_FILES.find((name) =>
    name.endsWith("-design-records.sql"),
  );
  const list =
    file && /theme_name NOT IN \(([^)]*)\)/.exec(migrationText(file));
  const names = list
    ? [...list[1].matchAll(/'([a-z][a-z0-9-]*)'/g)]
        .map(([, name]) => name)
        .filter((name) => name !== "base")
    : [];
  if (!names.length)
    throw new Error("the design records migration reserves no theme name");
  return names;
}
const ICONS_RECEIPT = Object.freeze({
  neutral: "official_icons_v1_at",
  earlier: earlierReceiptName("official_icons_v1_at"),
});
export async function withNeutralIconsReceipt(client, fn) {
  const rename = (from, to) =>
    client.query(
      `ALTER TABLE public.hosted_catalog_versions RENAME COLUMN ${from} TO ${to}`,
    );
  await rename(ICONS_RECEIPT.earlier, ICONS_RECEIPT.neutral);
  try {
    return await fn();
  } finally {
    await rename(ICONS_RECEIPT.neutral, ICONS_RECEIPT.earlier);
  }
}
