import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import {
  AUTH_TABLE_COVERAGE,
  KIND_COVERAGE,
  RESTORABLE_KINDS,
  TABLE_COVERAGE,
} from "../../server/managed/backup-coverage.mjs";
import { ASSET_KIND_IDS } from "../../server/managed/asset-kinds.mjs";
import * as restore from "../../server/managed/restore-services.mjs";
import { readBackupGrants } from "./helpers/runtime-grants.mjs";
import {
  authTables,
  migrationTables,
  tableColumns,
} from "./helpers/migration-tables.mjs";

/**
 * DG-572: the register of what the backup carries and the restore returns
 * (server/managed/backup-coverage.mjs) is complete. A failure here means a new
 * kind, table or column has no decision yet: add its entry to the register,
 * and the backup or restore code when it is content.
 *
 * The grants of the backup role stand for what the backup reads:
 * managed-db-roles.test.mjs proves the two are equal, column by column.
 */
const root = fileURLToPath(new URL("../../", import.meta.url));
const columnsOf = tableColumns(root);
const grants = readBackupGrants();
// Read for the backup's own run and its schema check, not as content.
const OWN_TABLES = ["backup_runs", "schema_migrations"];

// What is still missing (DG-572). These lists only ever get shorter: new
// content is carried and restored, or excluded with a reason, when it ships.
const OPEN_KINDS = [
  "catalog-entry",
  "chart",
  "design-package",
  "document-design",
  "image",
  "product",
  "project",
  "story",
  "story-template",
  "theme",
  "whiteboard",
];
const OPEN_TABLES = [
  "content_package_publications",
  "content_theme_publications",
  "design_defaults",
  "design_package_draft_members",
  "design_package_members",
  "design_package_memberships",
  "design_package_proposal_members",
  "document_folders",
  "document_import_sources",
  "document_media_items",
  "document_publication_designs",
  "hosted_catalog_history",
  "hosted_catalog_images",
  "review_approval_receipts",
  "story_publication_templates",
  "template_review_stories",
];

const named = (entries, test) =>
  Object.entries(entries)
    .filter(([, entry]) => test(entry))
    .map(([name]) => name)
    .sort();
const hasReason = (entry) =>
  typeof entry.reason === "string" && entry.reason.trim().length >= 5;

test("every asset kind has a restore entry", () => {
  assert.deepEqual(
    Object.keys(KIND_COVERAGE).sort(),
    [...ASSET_KIND_IDS].sort(),
  );
  for (const [kind, entry] of Object.entries(KIND_COVERAGE)) {
    assert.ok(["restored", "open"].includes(entry.restore), kind);
    if (entry.restore !== "restored") assert.ok(hasReason(entry), kind);
  }
  assert.deepEqual(
    named(KIND_COVERAGE, (e) => e.restore === "open"),
    OPEN_KINDS,
  );
});

test("the restore tool takes exactly the kinds the register calls restored", () => {
  assert.deepEqual(
    [...RESTORABLE_KINDS].sort(),
    named(KIND_COVERAGE, (e) => e.restore === "restored"),
  );
  assert.equal(restore.RESTORABLE_KINDS, RESTORABLE_KINDS);
});

test("every table of the migrations has a backup entry", () => {
  assert.deepEqual(Object.keys(TABLE_COVERAGE).sort(), migrationTables(root));
  assert.deepEqual(Object.keys(AUTH_TABLE_COVERAGE).sort(), authTables(root));
  for (const [table, entry] of [
    ...Object.entries(TABLE_COVERAGE),
    ...Object.entries(AUTH_TABLE_COVERAGE),
  ]) {
    assert.ok(
      ["carried", "open", "derived", "excluded"].includes(entry.backup),
      table,
    );
    if (entry.backup === "carried")
      assert.ok(["restored", "context", "open"].includes(entry.restore), table);
    else {
      assert.equal(entry.restore, undefined, table);
      assert.equal(entry.omits, undefined, table);
    }
    if (entry.restore !== "restored") assert.ok(hasReason(entry), table);
  }
  assert.deepEqual(
    named(TABLE_COVERAGE, (e) => e.backup === "open"),
    OPEN_TABLES,
  );
});

test("the backup reads exactly the tables and columns the register says it carries", () => {
  const read = {};
  for (const key of Object.keys(grants.columns)) {
    const [table, column] = key.split(".");
    (read[table] ??= new Set()).add(column);
  }
  for (const table of OWN_TABLES) delete read[table];
  assert.deepEqual(
    Object.keys(read).sort(),
    named(TABLE_COVERAGE, (e) => e.backup === "carried"),
  );
  for (const [table, columns] of Object.entries(read)) {
    const omitted = Object.entries(TABLE_COVERAGE[table].omits ?? {}).flatMap(
      ([reason, names]) => {
        assert.ok(reason.trim().length >= 5, table);
        return names;
      },
    );
    assert.deepEqual(
      [...columns, ...omitted].sort(),
      [...columnsOf[table]].sort(),
      `every column of ${table} is read by the backup or omitted with a reason`,
    );
  }
});
