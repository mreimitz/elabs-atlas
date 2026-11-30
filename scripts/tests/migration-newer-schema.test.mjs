// DG-496: a rollback through the release workflow after an add-only
// migration. The previous release's migrator accepts rows past its own last
// migration when every one is marked add-only (scripts/migrate-managed.mjs,
// `compareApplied`), and its grants phase accepts the schemas its build can
// serve through the same columns the store readiness reads
// (server/managed/schema-version.mjs, `schemaStateColumns`). The PostgreSQL
// side is the last step of scripts/integration/managed-db-roles.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { compareApplied } from "../migrate-managed.mjs";
import {
  SUPPORTED_SCHEMA_VERSION,
  schemaStateColumns,
} from "../../server/managed/schema-version.mjs";

const file = (version) => ({
  version,
  file: `${String(version).padStart(3, "0")}-m${version}.sql`,
  checksum: String(version).padStart(64, "0"),
});
const files = (n) => Array.from({ length: n }, (_, i) => file(i + 1));
const row = (version, rollback = null) => {
  const { file: name, checksum } = file(version);
  return { version, name, checksum, rollback };
};
const rows = (n, rollback) =>
  Array.from({ length: n }, (_, i) => row(i + 1, rollback));
const code = (expected) => (error) => error?.code === expected;

test("rows this build has files for: pending files apply, nothing newer", () => {
  assert.deepEqual(compareApplied([], files(3)), {
    pending: files(3),
    newer: 0,
  });
  assert.deepEqual(compareApplied(rows(2), files(3)), {
    pending: [file(3)],
    newer: 0,
  });
  assert.deepEqual(compareApplied(rows(3), files(3)), {
    pending: [],
    newer: 0,
  });
});

test("rows past this build's last migration: accepted only when all add-only", () => {
  assert.deepEqual(
    compareApplied(
      [...rows(3), row(4, "add-only"), row(5, "add-only")],
      files(3),
    ),
    { pending: [], newer: 2 },
  );
  // Rows this build knows may carry any mark, or none.
  assert.deepEqual(
    compareApplied([...rows(3, "no-rollback"), row(4, "add-only")], files(3)),
    { pending: [], newer: 1 },
  );
  for (const mark of [null, "no-rollback", undefined, "Add-Only"])
    assert.throws(
      () =>
        compareApplied(
          [...rows(3), row(4, "add-only"), row(5, mark)],
          files(3),
        ),
      code("migration-schema-newer"),
      String(mark),
    );
  // A newer row with no rollback column at all (a table read before the
  // column was added) is unknown, so refused.
  const { rollback: _dropped, ...legacy } = row(4);
  assert.throws(
    () => compareApplied([...rows(3), legacy], files(3)),
    code("migration-schema-newer"),
  );
});

test("drift at or below this build's migrations is refused, newer rows or not", () => {
  const changed = (n, field, value) =>
    rows(3).map((r) => (r.version === n ? { ...r, [field]: value } : r));
  for (const [field, value] of [
    ["checksum", "f".repeat(64)],
    ["name", "002-renamed.sql"],
    ["version", 7],
  ]) {
    assert.throws(
      () => compareApplied(changed(2, field, value), files(3)),
      code("migration-checksum-drift"),
      field,
    );
    assert.throws(
      () =>
        compareApplied(
          [...changed(2, field, value), row(4, "add-only")],
          files(3),
        ),
      code("migration-checksum-drift"),
      `${field} with a newer row`,
    );
  }
  // A gap among the newer rows is drift, never an accepted newer schema.
  assert.throws(
    () => compareApplied([...rows(3), row(5, "add-only")], files(3)),
    code("migration-checksum-drift"),
  );
});

test("the grants phase and readiness read the same schema columns", () => {
  const text = schemaStateColumns();
  assert.match(
    text,
    new RegExp(
      `version<=${SUPPORTED_SCHEMA_VERSION}\\)::int FROM schema_migrations\\) AS known`,
    ),
  );
  assert.match(
    text,
    /\(SELECT max\(version\) FROM schema_migrations\) AS newest/,
  );
  assert.match(
    text,
    new RegExp(
      `version>${SUPPORTED_SCHEMA_VERSION} AND \\(to_jsonb\\(m\\)->>'rollback'\\) IS DISTINCT FROM 'add-only'\\)::int FROM schema_migrations m\\) AS unsafe$`,
    ),
  );
  assert.equal(
    schemaStateColumns(7, "public.schema_migrations"),
    "(SELECT count(*) FILTER (WHERE version<=7)::int FROM public.schema_migrations) AS known,(SELECT max(version) FROM public.schema_migrations) AS newest,(SELECT count(*) FILTER (WHERE version>7 AND (to_jsonb(m)->>'rollback') IS DISTINCT FROM 'add-only')::int FROM public.schema_migrations m) AS unsafe",
  );
  // Only a positive integer version and the migrations table reach SQL.
  for (const bad of [0, -1, 1.5, "110", "110; DROP TABLE x"])
    assert.throws(() => schemaStateColumns(bad), TypeError, String(bad));
  for (const bad of [
    "audit",
    "schema_migrations; --",
    "other.schema_migrations",
  ])
    assert.throws(() => schemaStateColumns(110, bad), TypeError, bad);
});
