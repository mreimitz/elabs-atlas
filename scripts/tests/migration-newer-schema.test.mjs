// DG-496: a rollback through the release workflow after an add-only
// migration. The previous release's migrator accepts rows past its own last
// migration when every one is marked add-only (scripts/migrate-managed.mjs,
// `compareApplied`), and its grants phase accepts the schemas its build can
// serve through the same columns the store readiness reads
// (server/managed/schema-version.mjs, `schemaStateColumns`). The PostgreSQL
// side is the last step of scripts/integration/managed-db-roles.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { SUPERSEDED_CHECKSUMS, compareApplied } from "../migrate-managed.mjs";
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

test("DG-519: only migration 108's first checksum is accepted in place of its current one", async () => {
  // The pin is exactly one triple: version 108, its file name, and the
  // checksum of its first text (kept as a fixture, which the DB suite
  // managed-folder-title-order migrates a database with).
  assert.deepEqual(JSON.parse(JSON.stringify(SUPERSEDED_CHECKSUMS)), {
    108: {
      name: "108-folder-title-order.sql",
      checksums: [
        "fa5d3bfd9bdbe5f38f2e9f4725a5db4e662c0a25b65f7801884a51120bf0bff0",
      ],
    },
  });
  const sha = async (path) =>
    createHash("sha256")
      .update(await readFile(new URL(path, import.meta.url), "utf8"))
      .digest("hex");
  const first = await sha(
    "../fixtures/migrations/108-folder-title-order.first.sql",
  );
  const current = await sha(
    "../../server/managed/migrations/108-folder-title-order.sql",
  );
  assert.equal(first, SUPERSEDED_CHECKSUMS[108].checksums[0]);
  assert.notEqual(current, first);

  // A build's files 1..110 with 108 as it is today; a database that ran
  // the first 108 migrates on, one that ran today's does too.
  const build = files(110).map((f) =>
    f.version === 108
      ? { ...f, file: "108-folder-title-order.sql", checksum: current }
      : f,
  );
  const applied = (version, name, checksum, n = 110) =>
    build
      .slice(0, n)
      .map((f) => ({ version: f.version, name: f.file, checksum: f.checksum }))
      .map((r) => (r.version === version ? { ...r, name, checksum } : r));
  for (const checksum of [first, current])
    assert.deepEqual(
      compareApplied(
        applied(108, "108-folder-title-order.sql", checksum, 109),
        build,
      ),
      { pending: [build[109]], newer: 0 },
    );
  // Any other checksum on 108, the first checksum under another name or on
  // another version, still drifts.
  for (const [version, name, checksum] of [
    [108, "108-folder-title-order.sql", "f".repeat(64)],
    [108, "108-folder-title-order.sql", first.toUpperCase()],
    [108, "108-renamed.sql", first],
    [107, build[106].file, first],
    [109, build[108].file, first],
  ])
    assert.throws(
      () => compareApplied(applied(version, name, checksum), build),
      code("migration-checksum-drift"),
      `${version} ${name} ${checksum.slice(0, 8)}`,
    );
  // The first checksum is accepted only where the build's 108 is that file:
  // a build whose 108 is something else refuses it.
  const otherBuild = build.map((f) =>
    f.version === 108 ? { ...f, file: "108-m108.sql" } : f,
  );
  assert.throws(
    () => compareApplied(applied(108, "108-m108.sql", first), otherBuild),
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
