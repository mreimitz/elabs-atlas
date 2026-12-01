/**
 * The database schema version this build is written for: the number of the
 * last migration in server/managed/migrations/. The backup export
 * (backup-export-services.mjs) refuses any other version. The runtime
 * store's readiness (postgres.mjs) also serves a newer schema of the same
 * major when every newer migration is marked add-only (DG-457, contract A5.2:
 * roll back the app, never the database); see `schemaServable`. Kept in its
 * own import-free module so the backup does not load the runtime store and
 * its repositories.
 */
export const SUPPORTED_SCHEMA_VERSION = 122;

/**
 * The rollback marks a migration may carry on its first line, as
 * `-- rollback: add-only` or `-- rollback: no-rollback` (DG-457). The
 * migrator (scripts/migrate-managed.mjs) records the mark in
 * `schema_migrations.rollback`; a migration without the line records NULL.
 *
 * - `add-only`: the migration only adds (tables, columns with a default or
 *   nullable, indexes, functions nothing older calls), so code of an older
 *   release keeps working on the migrated database.
 * - `no-rollback`: an older release must not run on the migrated database;
 *   the release note says so (contract A5.5). A new major marks its first
 *   migration this way.
 */
export const ROLLBACK_MARKS = Object.freeze(["add-only", "no-rollback"]);

/** The first line of a migration that carries a mark, and only that line. */
export const ROLLBACK_MARK_LINE = /^-- rollback: ([a-z-]+)\r?\n/;

/**
 * The mark of one migration file's text: `add-only`, `no-rollback`, or null
 * when its first line is not a rollback mark. A first line that starts like
 * a mark but names an unknown one throws, so a typo never reads as "no
 * mark".
 */
export function rollbackMark(sql) {
  const line = ROLLBACK_MARK_LINE.exec(sql);
  if (!line) {
    if (/^-- rollback:/i.test(sql))
      throw new TypeError("Malformed rollback mark on the first line.");
    return null;
  }
  if (!ROLLBACK_MARKS.includes(line[1]))
    throw new TypeError(`Unknown rollback mark "${line[1]}".`);
  return line[1];
}

/**
 * Whether a build written for schema `supported` may serve a database whose
 * `schema_migrations` reads as:
 *
 * - `known`: the number of rows with a version at or below `supported`;
 * - `newest`: the highest version recorded;
 * - `unsafe`: the number of rows above `supported` whose mark is not
 *   `add-only` (NULL, `no-rollback`, or anything else).
 *
 * Ready on exactly the supported schema, and on a newer one only when every
 * newer migration is add-only. Not ready on an older schema, on a gap below
 * `supported`, or past any newer migration that is unmarked or marked
 * no-rollback.
 */
export function schemaServable(
  { known, newest, unsafe },
  supported = SUPPORTED_SCHEMA_VERSION,
) {
  return (
    Number.isInteger(supported) &&
    supported > 0 &&
    Number(known) === supported &&
    Number(newest) >= supported &&
    Number(unsafe) === 0
  );
}

/**
 * The three columns `schemaServable` reads (`known`, `newest`, `unsafe`), as
 * a SELECT list over `table`. The mark is read through `to_jsonb`, so the
 * list also answers on a migrations table recorded before the `rollback`
 * column existed (every newer row then counts as unsafe). Used by the store
 * readiness (postgres.mjs) and the grants phase (scripts/db-roles-managed.mjs,
 * DG-496), so both accept the same schemas.
 */
export function schemaStateColumns(
  supported = SUPPORTED_SCHEMA_VERSION,
  table = "schema_migrations",
) {
  if (!Number.isInteger(supported) || supported <= 0)
    throw new TypeError("The supported schema version is a positive integer.");
  if (!/^(?:public\.)?schema_migrations$/.test(table))
    throw new TypeError("The migrations table is schema_migrations.");
  return `(SELECT count(*) FILTER (WHERE version<=${supported})::int FROM ${table}) AS known,(SELECT max(version) FROM ${table}) AS newest,(SELECT count(*) FILTER (WHERE version>${supported} AND (to_jsonb(m)->>'rollback') IS DISTINCT FROM 'add-only')::int FROM ${table} m) AS unsafe`;
}
