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
