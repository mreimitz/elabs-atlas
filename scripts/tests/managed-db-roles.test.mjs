import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import {
  AUDIT_READER,
  DbRolesError,
  ROLES,
  SQL_DIRECTORY,
  SQL_FILE_PATTERN,
  loadDbRolesEnvironment,
  loadSqlFiles,
  parseDbRolesArgs,
  scramVerifier,
} from "../db-roles-managed.mjs";
import {
  columnPrivilegeStrings,
  parseBackupGrants,
  parseRuntimeGrants,
  readBackupGrants,
  readRuntimeGrants,
  tablePrivilegeStrings,
} from "./helpers/runtime-grants.mjs";
import { migrationTables, tableColumns } from "./helpers/migration-tables.mjs";
import { BACKUP_ONLY_MODULES } from "../build-managed.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const migrationsDir = join(root, "server/managed/migrations");
const migrations = readdirSync(migrationsDir)
  .filter((name) => name.endsWith(".sql"))
  .sort()
  .map((name) => readFileSync(join(migrationsDir, name), "utf8"));
const migrationText = migrations.join("\n");
const grants = readRuntimeGrants();
const backupGrants = readBackupGrants();

// Every table the migrations (and scripts/migrate-managed.mjs) create.
const TABLES = migrationTables(root);

// Server code: every .mjs module under server/managed, comments removed so
// prose such as "holds the row FOR SHARE" is not mistaken for SQL. The
// backup-only modules run with the atlas_backup credential, never with the
// runtime's, so their statements are reviewed against 30-backup-role.sql.
function managedSources() {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (name.endsWith(".mjs"))
        out.push({
          file: relative(join(root, "server/managed"), path),
          text: readFileSync(path, "utf8")
            .replace(/\/\*[\s\S]*?\*\//g, "")
            .replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1"),
        });
    }
  };
  walk(join(root, "server/managed"));
  return out;
}
const allSources = managedSources();
const isBackupModule = (s) =>
  BACKUP_ONLY_MODULES.includes(`server/managed/${s.file}`);
// DG-125: the Trash purge runs only from scripts/purge-managed.mjs with the
// migration credential (owner of the tables), never with the runtime's; the
// runtime holds no privilege on trash_purges and no DELETE on what it removes.
// scripts/tests/managed-boundary.test.mjs keeps every server module from
// importing it.
const MIGRATION_CREDENTIAL_MODULES = ["trash-purge.mjs"];
const sources = allSources.filter(
  (s) => !isBackupModule(s) && !MIGRATION_CREDENTIAL_MODULES.includes(s.file),
);
test("the migration-credential modules exist", () => {
  for (const file of MIGRATION_CREDENTIAL_MODULES)
    assert.ok(
      allSources.some((s) => s.file === file),
      `server/managed/${file}`,
    );
});
const backupSources = allSources.filter(isBackupModule);
const code = sources.map((s) => s.text).join("\n");
const known = new Set(TABLES);

const columnsOf = tableColumns(root);

/**
 * Every statement of the backup modules as (privilege, table, column) uses:
 * SELECT for every column referenced (qualified through its alias, or bare
 * when a referenced table has it) and for a table read without a column
 * (count(*): any column suffices), INSERT for the inserted columns, SELECT
 * for RETURNING columns. Bare words after `::` (types), before `(`
 * (functions) or after `AS` (output names) are not columns.
 */
function backupStatementUses() {
  const uses = [];
  const statements = backupSources.flatMap(({ text }) =>
    [...text.matchAll(/"((?:SELECT|INSERT|WITH)\b[^"]*)"/g)].map((m) => m[1]),
  );
  for (const sql of statements) {
    const aliases = new Map();
    const tables = new Set();
    for (const m of sql.matchAll(
      /\b(?:FROM|JOIN)\s+(?:public\.)?([a-z_]+)(?:\s+([a-z_]+))?/g,
    )) {
      tables.add(m[1]);
      aliases.set(m[1], m[1]);
      if (m[2]) aliases.set(m[2], m[1]);
    }
    const insert = sql.match(
      /\bINSERT INTO\s+(?:public\.)?([a-z_]+)\s*\(([a-z_, ]+)\)/,
    );
    if (insert) {
      for (const column of insert[2].split(",").map((c) => c.trim()))
        uses.push(["INSERT", insert[1], column]);
      for (const m of sql.matchAll(/\bRETURNING ([a-z_, ]+)/g))
        for (const column of m[1].split(",").map((c) => c.trim()))
          uses.push(["SELECT", insert[1], column]);
    }
    const referenced = new Set();
    for (const m of sql.matchAll(/\b([a-z_]+)\.([a-z_]+)\b/g)) {
      const table = aliases.get(m[1]);
      assert.ok(table, `unknown alias ${m[1]} in: ${sql}`);
      uses.push(["SELECT", table, m[2]]);
      referenced.add(table);
    }
    const bare = sql
      .replace(/\b[a-z_]+\.[a-z_]+\b/g, " ")
      .replace(/::[a-z_]+(?:\[\])?/g, " ")
      .replace(/\bAS [a-z_]+/g, " ")
      .replace(/INSERT INTO[^)]*\)/g, " ")
      .replace(/RETURNING [a-z_, ]+/g, " ");
    for (const m of bare.matchAll(/(?<![\w$])([a-z_][a-z0-9_]*)\b(?!\s*\()/g))
      for (const table of tables)
        if (columnsOf[table]?.has(m[1])) {
          uses.push(["SELECT", table, m[1]]);
          referenced.add(table);
        }
    for (const table of tables)
      if (!referenced.has(table)) uses.push(["SELECT", table, null]);
  }
  return { statements, uses };
}

/**
 * The columns each INSERT statement names, by table (read only for tables
 * granted INSERT column by column).
 */
function insertedColumns(text) {
  const inserted = {};
  for (const m of text.matchAll(
    /\bINSERT INTO\s+(?:public\.)?([a-z_]+)\s*\(([a-z_, ]+)\)/g,
  ))
    for (const column of m[2].split(",").map((c) => c.trim()))
      (inserted[m[1]] ??= new Set()).add(column);
  return inserted;
}

/**
 * DG-590: columns the runtime role may insert for the row dump restore alone,
 * which runs as that role (scripts/restore-table-rows.mjs): when an answer was
 * sent and when it was deleted. The server itself never names them.
 */
const RESTORE_ONLY = ["form_answers.at", "form_answers.gone_at"];

/** Statements the server code runs, by table and kind. */
function codeUses() {
  const uses = {
    SELECT: new Set(),
    INSERT: new Set(),
    UPDATE: new Set(),
    DELETE: new Set(),
  };
  for (const m of code.matchAll(/\b(?:FROM|JOIN)\s+(?:public\.)?([a-z_]+)/g))
    if (known.has(m[1])) uses.SELECT.add(m[1]);
  for (const m of code.matchAll(/\bINSERT INTO\s+(?:public\.)?([a-z_]+)/g))
    uses.INSERT.add(m[1]);
  uses.inserted = insertedColumns(code);
  for (const m of code.matchAll(/\bUPDATE\s+(?:public\.)?([a-z_]+)\s+SET\b/g))
    uses.UPDATE.add(m[1]);
  for (const m of code.matchAll(/\bDELETE FROM\s+(?:public\.)?([a-z_]+)/g))
    uses.DELETE.add(m[1]);
  // The columns each UPDATE statement sets (simple `column=` assignments,
  // read only for tables granted UPDATE column by column).
  uses.assigned = {};
  for (const m of code.matchAll(
    /\bUPDATE\s+(?:public\.)?([a-z_]+)\s+SET\s+([^"'`]*?)(?:\s+(?:WHERE|FROM|RETURNING)\b|["'`])/g,
  ))
    for (const [, column] of m[2].matchAll(/(?:^|,)\s*([a-z_]+)\s*=/g))
      (uses.assigned[m[1]] ??= new Set()).add(column);
  return uses;
}

/** Writes performed by trigger functions that run with the caller's rights. */
function invokerTriggerWrites() {
  const definitions = new Map();
  for (const m of migrationText.matchAll(
    /CREATE (?:OR REPLACE )?FUNCTION (?:public\.)?([a-z_]+)\(([^)]*)\)([\s\S]*?)\$\$([\s\S]*?)\$\$/g,
  ))
    definitions.set(`${m[1]}(${m[2]})`, {
      definer: /SECURITY DEFINER/.test(m[3]),
      body: m[4],
    });
  const writes = { INSERT: new Set(), UPDATE: new Set(), DELETE: new Set() };
  for (const { definer, body } of definitions.values()) {
    if (definer) continue;
    for (const m of body.matchAll(/\bINSERT INTO\s+(?:public\.)?([a-z_]+)/g))
      writes.INSERT.add(m[1]);
    for (const m of body.matchAll(/\bUPDATE\s+(?:public\.)?([a-z_]+)\s+SET\b/g))
      writes.UPDATE.add(m[1]);
    for (const m of body.matchAll(/\bDELETE FROM\s+(?:public\.)?([a-z_]+)/g))
      writes.DELETE.add(m[1]);
  }
  return writes;
}

// Reviewed inventory of row-lock clauses (SELECT ... FOR UPDATE/SHARE). A
// lock needs UPDATE on at least one column of the locked table. A new lock
// site changes the count and fails here until it is reviewed.
const LOCK_SITES = {
  "postgres.mjs": ["policy_state"],
  // DG-584: each guarded row write holds the policy row shared and locks the
  // store, then its rows; a copy locks its new, empty store. DG-585: a row
  // move locks the store before it reads the positions around its anchor.
  // DG-586: a column that becomes or stops being a link locks the rows it
  // rewrites (convertColumnCells), under the store lock its caller holds.
  // DG-588: a delete locks the copies it takes the rows out of, in id order,
  // after its own store. DG-593: where a chart's copy shows a value of a
  // deleted row of another table, those copies and the table's own are locked
  // in one list by id before the delete.
  // DG-593: a table's first row locks its document shared before it makes the
  // store, in the order of a definition save.
  "table-rows.mjs": [
    "policy_state",
    "documents",
    "table_stores",
    "table_rows",
    "table_rows",
    "table_rows",
    "table_rows",
    "table_stores",
    "table_stores",
    "table_stores",
    "table_stores",
    // DG-592: a page locks the waiting store it fills, and the last step of an
    // import all of its stores, in id order, after the import and its documents.
    "table_stores",
    "table_stores",
  ],
  // DG-590: an answer locks its table's store before anything is decided from
  // it (is the table in Public, is the form's table still there).
  "form-answers.mjs": ["table_stores"],
  // DG-588: a request locks every store it copies, in id order, so the copies
  // are of one moment; an approval locks the draft's store before it moves.
  // DG-593: with the same statement an approval holds every store it will change.
  // DG-593: an approval locks the fixed copies it moves in id order, as a
  // delete locks the copies it takes rows out of.
  "table-publishing.mjs": ["table_stores", "table_stores", "table_stores"],
  // DG-594: a restore locks its table's store before it lists what changes,
  // so the list and its writes see one state.
  "table-history.mjs": ["table_stores"],
  // DG-585: a choice rename locks its table's store before it lists the
  // rows holding the old word, inside the definition save's transaction.
  // DG-586: a definition save that changes a link column does the same.
  // DG-593: a delete locks its table's store first, so it finds the copies
  // committed while it waited. A save that changes a column's type locks the
  // store also when it rewrites no cell. An erase locks the store before it
  // asks whether the table moved to Public meanwhile (DG-593).
  "table-row-services.mjs": [
    "table_stores",
    "table_stores",
    "table_stores",
    "table_stores",
  ],
  // DG-143: a reader's marks for one document, locked before they are replaced.
  "reader-marks-services.mjs": ["reader_marks"],
  // DG-397 B3: an open email invitation, locked by the sign-in that
  // consumes it (UPDATE granted, schema 110).
  "repositories/administration.mjs": ["subjects", "email_invitations"],
  // DG-401: the setup state's singleton row, before a token is issued or
  // exchanged (UPDATE of its token and session columns, schema 112), and
  // before a pending test sign-in is spent (its probe columns, schema 115).
  "repositories/setup.mjs": ["setup_state", "setup_state"],
  // DG-572 C7b: the tenant's catalog version row, before a restore writes
  // the catalog history it holds back (UPDATE granted).
  "repositories/restore-history.mjs": ["hosted_catalog_versions"],
  // DG-203: a thread before its resolve, reopen or re-attach; an entry
  // before its edit or deletion.
  "repositories/comments.mjs": ["comment_threads", "comment_entries"],
  // DG-615: a row comment holds its row until it commits, so an erasure of
  // the row waits and then erases the new thread too.
  "comment-anchors-table.mjs": ["table_rows"],
  // DG-157 added the shared document lock every Media write holds
  // (documents.lockShared, FOR SHARE).
  "repositories/content.mjs": ["documents", "documents", "documents"],
  // DG-165: one block of a document's Blocks, before its update, rename or
  // delete.
  "repositories/document-blocks.mjs": ["document_blocks"],
  // DG-157: one Media folder (FOR UPDATE or FOR SHARE), one picture and
  // every folder of a document before a move.
  // DG-181: a folder publication, locked before its decision.
  "repositories/folder-publications.mjs": ["folder_publications"],
  // DG-308: the filing worker's claim of due feedback rows (SKIP LOCKED).
  "repositories/feedback.mjs": ["feedback"],
  // DG-504: expired email request keys, skipped when another claim holds them.
  "repositories/email-request-keys.mjs": ["email_request_keys"],
  "repositories/document-media.mjs": [
    "document_folders",
    "document_folders",
    "document_media_items",
    "document_folders",
  ],
  "repositories/hosted-catalog.mjs": ["hosted_catalog_versions"],
  "repositories/identity.mjs": ["login_attempts"],
  "repositories/move-previews.mjs": ["move_previews", "move_previews"],
  "repositories/platform.mjs": ["folders", "proposals", "proposals"],
  // DG-156: the author's referencing documents, locked (SKIP LOCKED) before
  // the approval switches them to the approved Public copy.
  "review-services.mjs": ["documents"],
  // DG-245: an unextracted search-index row, before the backfill rewrites it.
  // DG-500: a row whose stored closure is stale, before the backfill's no-op
  // update recomputes it (UPDATE of updated_at, schema 44).
  "search-text.mjs": ["document_search_text", "document_search_text"],
  // The claim, and the run-token check before a renewal, folder record,
  // completion or release.
  "repositories/starter-content.mjs": ["starter_content", "starter_content"],
  // DG-592: the person's import before a part, its finish or its stop; and
  // the expired or failed one a clean-up step deletes from, skipped when somebody holds it.
  "repositories/table-imports.mjs": ["table_imports", "table_imports"],
  // DG-543: a whiteboard merge row, before a stage records its progress.
  "repositories/whiteboard-merges.mjs": ["whiteboard_merges"],
};

const hasUpdate = (table, column) =>
  grants.tables[table]?.has("UPDATE") ||
  (column
    ? grants.columns[`${table}.${column}`]?.has("UPDATE")
    : Object.keys(grants.columns).some((key) => key.startsWith(`${table}.`)));

test("every table of the migrations has an explicit runtime decision", () => {
  const decided = [...Object.keys(grants.tables), ...grants.noGrant].sort();
  assert.deepEqual(decided, TABLES);
  assert.deepEqual(grants.noGrant, [
    "backup_runs",
    "table_erasure_runs",
    "trash_purges",
  ]);
  for (const column of Object.keys(grants.columns))
    assert.ok(known.has(column.split(".")[0]), column);
  assert.equal(grants.schemaUsage, true);
  // The file starts from nothing, so a repeated run converges.
  assert.deepEqual(grants.resets, [
    "ALL ALL TABLES IN SCHEMA public",
    "ALL ALL SEQUENCES IN SCHEMA public",
    "ALL ALL FUNCTIONS IN SCHEMA public",
    "CREATE SCHEMA public",
  ]);
});

// DG-397 (contract D6, schema 105): the identity engine's schema "auth".
// Every engine table the migrations create has an explicit decision, the
// section starts from nothing, and every statement Atlas's own code runs on
// an engine table is covered. The engine's own statements run in the
// PostgreSQL suite (scripts/integration/managed-better-auth.test.mjs) as
// atlas_runtime.
test("schema auth: every engine table has an explicit runtime decision, nothing more", () => {
  const engineTables = [
    ...new Set(
      [...migrationText.matchAll(/CREATE TABLE "auth"\."([A-Za-z_]+)"/g)].map(
        (m) => m[1],
      ),
    ),
  ].sort();
  assert.deepEqual(engineTables, [
    "account",
    // DG-400: the email address single sign-on or SCIM last asserted
    // (migration 161).
    "atlasAssertedEmail",
    // DG-399: Atlas's single sign-on member decision (migration 113).
    "atlasSsoMember",
    "passkey",
    // DG-400: the SCIM plugin's tables (migration 161).
    "scimConnectionBinding",
    "scimGroup",
    "scimGroupMember",
    "scimIdentityTombstone",
    "scimProjectionGrant",
    "scimSubject",
    "scimUser",
    "session",
    "user",
    "verification",
  ]);
  const { engine } = grants;
  assert.deepEqual(
    [...Object.keys(engine.tables), ...engine.noGrant].sort(),
    engineTables,
  );
  // DG-397 B1b: the passkey challenges made verification a granted table.
  assert.deepEqual(engine.noGrant, []);
  assert.equal(engine.schemaUsage, true);
  assert.deepEqual(engine.resets, [
    "ALL ALL TABLES IN SCHEMA auth",
    "ALL ALL SEQUENCES IN SCHEMA auth",
    "ALL ALL FUNCTIONS IN SCHEMA auth",
    "CREATE SCHEMA auth",
  ]);
  // The least the engine's routes, the bridge and Atlas's logout need.
  assert.deepEqual(
    Object.fromEntries(
      Object.entries(engine.tables)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([table, p]) => [table, [...p].sort().join(",")]),
    ),
    {
      account: "INSERT,SELECT",
      // DG-400: single sign-on or SCIM records, replaces and removes the
      // asserted email address.
      atlasAssertedEmail: "DELETE,INSERT,SELECT,UPDATE",
      // DG-399: a single sign-on decides, re-decides and (refused) removes
      // the member row; never truncates.
      atlasSsoMember: "DELETE,INSERT,SELECT",
      passkey: "INSERT,SELECT",
      // DG-400: the SCIM plugin. Users, groups and tombstones change and go;
      // members and projection grants are added and removed, never changed;
      // a person's subject and the connection's binding are never deleted.
      scimConnectionBinding: "INSERT,SELECT,UPDATE",
      scimGroup: "DELETE,INSERT,SELECT,UPDATE",
      scimGroupMember: "DELETE,INSERT,SELECT",
      scimIdentityTombstone: "DELETE,INSERT,SELECT,UPDATE",
      scimProjectionGrant: "DELETE,INSERT,SELECT",
      scimSubject: "INSERT,SELECT,UPDATE",
      scimUser: "DELETE,INSERT,SELECT,UPDATE",
      session: "DELETE,INSERT,SELECT",
      user: "INSERT,SELECT",
      // The passkey plugin's challenges and (DG-398) the password reset
      // tokens: insert, read, delete on use; never update.
      verification: "DELETE,INSERT,SELECT",
    },
  );
  // Column UPDATEs: a later Google sign-in that Google now reports verified
  // sets the user's emailVerified (the engine adds updatedAt); a passkey
  // sign-in moves that passkey's signature counter.
  assert.deepEqual(
    Object.fromEntries(
      Object.entries(engine.columns).map(([column, p]) => [
        column,
        [...p].join(","),
      ]),
    ),
    {
      // DG-399: a later single sign-on re-decides the administrator flag.
      "atlasSsoMember.administrator": "UPDATE",
      "atlasSsoMember.decidedAt": "UPDATE",
      // DG-398: a password reset sets the credential account's password
      // (the engine adds updatedAt); nothing else of an account changes.
      "account.password": "UPDATE",
      "account.updatedAt": "UPDATE",
      "passkey.counter": "UPDATE",
      "user.emailVerified": "UPDATE",
      "user.updatedAt": "UPDATE",
      // DG-400: SCIM changes a provisioned person's name and email.
      "user.name": "UPDATE",
      "user.email": "UPDATE",
    },
  );
  // Atlas's own statements on engine tables (quoted names, as the engine's).
  const uses = [
    ...code.matchAll(
      /\b(SELECT\b[^;"'`]*?\bFROM|INSERT INTO|UPDATE|DELETE FROM)\s+"auth"\."([A-Za-z_]+)"/g,
    ),
  ];
  assert.ok(uses.length >= 1, "the logout's engine session delete");
  for (const [, verb, table] of uses) {
    const kind = verb.startsWith("SELECT") ? "SELECT" : verb.split(" ")[0];
    assert.ok(engine.tables[table]?.has(kind), `${kind} auth.${table}`);
  }
  // Schema public is never named for an engine table.
  for (const table of engineTables)
    assert.ok(!grants.tables[table], `public.${table} is not an engine table`);
});

// DG-397: the backup is the content backup (30-backup-role.sql) and leaves
// out sessions, sign-in attempts, keys and grants. The engine's tables are
// identity state of the same kind (password hashes, engine sessions, provider
// accounts), so the backup role gets nothing in schema auth, not even USAGE.
test("schema auth: the backup role has no grant there", () => {
  const text = readFileSync(
    join(root, "infra/azure/sql/30-backup-role.sql"),
    "utf8",
  )
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");
  assert.ok(/\bGRANT\b/.test(text), "the backup grants were read");
  assert.doesNotMatch(text, /(?:"auth"|\bauth)\s*\./);
  assert.doesNotMatch(text, /\bSCHEMA\s+"?auth\b/i);
  for (const table of ["account", "passkey", "session", "user", "verification"])
    assert.equal(backupGrants.tables[table], undefined, table);
});

test("personal profiles: the runtime reads, inserts and updates, never deletes or truncates", () => {
  assert.deepEqual([...grants.tables.subject_profiles].sort(), [
    "INSERT",
    "SELECT",
    "UPDATE",
  ]);
  assert.ok(TABLES.includes("subject_profiles"));
});

test("document Media (DG-157): the runtime reads, files, renames, moves and deletes, never truncates", () => {
  // UPDATE only on what a rename or move sets: never the document, root,
  // asset, kind, creator or creation time.
  for (const [table, columns] of [
    ["document_folders", ["name", "parent_id", "version"]],
    ["document_media_items", ["folder_id", "name", "version"]],
  ]) {
    assert.deepEqual(
      [...grants.tables[table]].sort(),
      ["DELETE", "INSERT", "SELECT"],
      table,
    );
    assert.deepEqual(
      Object.keys(grants.columns)
        .filter((key) => key.startsWith(`${table}.`))
        .map((key) => [key.slice(table.length + 1), [...grants.columns[key]]])
        .sort(),
      columns.map((column) => [column, ["UPDATE"]]),
      table,
    );
    assert.ok(TABLES.includes(table), table);
  }
});

test("document Blocks (DG-165): the runtime reads, creates, revises, renames and soft-deletes, never deletes or truncates", () => {
  // UPDATE only on what an update, rename or delete sets: never the
  // document, kind, creator or creation time.
  assert.deepEqual([...grants.tables.document_blocks].sort(), [
    "INSERT",
    "SELECT",
  ]);
  assert.deepEqual(
    Object.keys(grants.columns)
      .filter((key) => key.startsWith("document_blocks."))
      .map((key) => [
        key.slice("document_blocks.".length),
        [...grants.columns[key]],
      ])
      .sort(),
    ["deleted_at", "deleted_by", "head_revision_id", "title", "version"].map(
      (column) => [column, ["UPDATE"]],
    ),
  );
  // Block revisions and pins are append-only.
  for (const table of ["document_block_revisions", "revision_block_pins"]) {
    assert.deepEqual(
      [...grants.tables[table]].sort(),
      ["INSERT", "SELECT"],
      table,
    );
    assert.deepEqual(
      Object.keys(grants.columns).filter((key) => key.startsWith(`${table}.`)),
      [],
      table,
    );
  }
  for (const table of [
    "document_blocks",
    "document_block_revisions",
    "revision_block_pins",
  ])
    assert.ok(TABLES.includes(table), table);
});

test("search part index (DG-479): part rows are replaced, the lexicon only grows", () => {
  // A save or publication deletes the part rows of its document and source
  // and inserts the new ones; nothing updates a part row in place.
  assert.deepEqual([...grants.tables.document_search_parts].sort(), [
    "DELETE",
    "INSERT",
    "SELECT",
  ]);
  // Words are added and never removed or changed (contract 1, section 5).
  assert.deepEqual([...grants.tables.search_lexicon].sort(), [
    "INSERT",
    "SELECT",
  ]);
  for (const table of ["document_search_parts", "search_lexicon"]) {
    assert.ok(TABLES.includes(table), table);
    assert.deepEqual(
      Object.keys(grants.columns).filter((key) => key.startsWith(`${table}.`)),
      [],
      table,
    );
  }
  // The search row itself is still never deleted by the server.
  assert.ok(!grants.tables.document_search_text.has("DELETE"));
  // The two vectors and the mark are columns of the search row.
  for (const column of ["head_tsv", "tsv", "truncated"])
    assert.ok(columnsOf.document_search_text?.has(column), column);
  assert.ok(columnsOf.search_index_state?.has("parts_built_at"));
});

test("seals, receipts and migration records are read-only; nothing is truncatable", () => {
  for (const table of [
    "document_manifest_seals",
    "revision_manifest_seals",
    "publication_manifest_seals",
    "proposal_manifest_seals",
    "review_approval_receipts",
    // DG-141: a record's part seal, closed at commit by its SECURITY DEFINER trigger.
    "export_part_seals",
    "schema_migrations",
    // DG-615: an erased row's receipt, written only by the SECURITY DEFINER
    // erase_table_rows.
    "table_erasures",
  ]) {
    assert.deepEqual([...grants.tables[table]], ["SELECT"], table);
    assert.ok(
      !Object.keys(grants.columns).some((c) => c.startsWith(`${table}.`)),
      table,
    );
  }
  // Append-only records never get UPDATE or DELETE.
  for (const table of [
    "revisions",
    "revision_dependencies",
    "revision_override_bases",
    // DG-212: a revision's digest and its summary edits are append-only too.
    "revision_digests",
    "revision_summary_edits",
    "revision_assets",
    "copy_origins",
    "asset_objects",
    "publications",
    "publication_dependencies",
    "proposal_display_metadata",
    "publication_display_metadata",
    "catalog_source_descriptors",
    "revision_catalog_manifests",
    "revision_catalog_snapshots",
    "revision_catalog_sources",
    // DG-521 (schema 126): stored request answers are pruned after 7 days,
    // but only through the SECURITY DEFINER prune_idempotency_results (its
    // EXECUTE is asserted below); the runtime itself holds no DELETE.
    "idempotency_results",
    // DG-594 (schema 160): a table's changes are pruned after the kept days
    // only through the SECURITY DEFINER prune_table_row_changes.
    "table_row_changes",
    "audit",
    "event_outbox",
    "asset_bytes",
    "asset_uploads",
    "exports",
    "export_parts",
    // DG-181: a folder publication's snapshot.
    "folder_publication_folders",
    "folder_publication_items",
    // DG-339 (schema 91): each announced release version, once.
    "release_announcements",
  ])
    assert.deepEqual(
      [...grants.tables[table]].sort(),
      ["INSERT", "SELECT"],
      table,
    );
  // DG-590 (schema 179): whose answer a row is. INSERT is granted by
  // column (pinned below), UPDATE and DELETE never: an existing entry is
  // changed only by the SECURITY DEFINER functions; an entry may be inserted
  // already marked, by the restore, or by keep_form_answers for a deleted
  // answer that has none.
  assert.deepEqual([...grants.tables.form_answers], ["SELECT"]);
  // DG-590 (schema 184): a form as it was sent out is read only, until
  // publishing a form writes it.
  assert.deepEqual([...grants.tables.published_forms], ["SELECT"]);
  assert.ok(!hasUpdate("published_forms"));
  // DG-339 (schema 90): access marks are inserted and pruned, never updated;
  // the database refuses to delete the newest mark of a group.
  assert.deepEqual([...grants.tables.access_marks].sort(), [
    "DELETE",
    "INSERT",
    "SELECT",
  ]);
  // The documented schema 9/10 grants.
  assert.deepEqual([...grants.tables.api_keys].sort(), [
    "INSERT",
    "SELECT",
    "UPDATE",
  ]);
  // DG-400 (schema 161): provisioning tokens are created, used and revoked,
  // never deleted.
  assert.deepEqual([...grants.tables.provisioning_tokens].sort(), [
    "INSERT",
    "SELECT",
    "UPDATE",
  ]);
  // DG-400 (schema 162): a directory block is inserted and deleted, never
  // updated.
  assert.deepEqual([...grants.tables.subject_directory_blocks].sort(), [
    "DELETE",
    "INSERT",
    "SELECT",
  ]);
  assert.deepEqual([...grants.tables.administrator_grants].sort(), [
    "INSERT",
    "SELECT",
    "UPDATE",
  ]);
  // Schema 22: a catalog registration is released when its Public/Catalog
  // document goes to the trash, and the hosted catalog sources are its
  // projection, so both lose their source row then.
  assert.deepEqual([...grants.tables.catalog_registrations].sort(), [
    "DELETE",
    "INSERT",
    "SELECT",
  ]);
  assert.deepEqual([...grants.tables.hosted_catalog_sources].sort(), [
    "DELETE",
    "INSERT",
    "SELECT",
    "UPDATE",
  ]);
  // Schema 20: invitations are inserted and cancelled, never deleted.
  assert.deepEqual([...grants.tables.subject_invitations].sort(), [
    "INSERT",
    "SELECT",
    "UPDATE",
  ]);
  // Schema 110 (DG-397 B3): email invitations are inserted, then cancelled
  // or consumed once, never deleted.
  assert.deepEqual([...grants.tables.email_invitations].sort(), [
    "INSERT",
    "SELECT",
    "UPDATE",
  ]);
  const text = readFileSync(
    new URL("../../infra/azure/sql/20-runtime-grants.sql", import.meta.url),
    "utf8",
  ).replace(/--.*$/gm, "");
  assert.doesNotMatch(
    text,
    /TRUNCATE|REFERENCES|TRIGGER|GRANT ALL|WITH GRANT OPTION|OWNER TO|GRANT CREATE/,
  );
});

test("every statement of the server is covered by a grant", () => {
  const uses = codeUses();
  for (const m of code.matchAll(
    /\b(?:FROM|JOIN|INTO|UPDATE)\s+(?:public\.)?(backup_runs)\b/g,
  ))
    assert.fail(`runtime code uses the ${m[1]} table: ${m[0]}`);
  for (const table of uses.SELECT)
    assert.ok(grants.tables[table]?.has("SELECT"), `SELECT ${table}`);
  for (const table of uses.INSERT) {
    if (grants.tables[table]?.has("INSERT")) continue;
    // INSERT granted column by column: every column a statement names.
    assert.ok(uses.inserted[table]?.size, `INSERT ${table}`);
    for (const column of uses.inserted[table])
      assert.ok(
        grants.columns[`${table}.${column}`]?.has("INSERT"),
        `INSERT ${table}.${column}`,
      );
  }
  for (const table of uses.UPDATE) {
    if (grants.tables[table]?.has("UPDATE")) continue;
    // UPDATE granted column by column: every column a statement sets.
    assert.ok(uses.assigned[table]?.size, `UPDATE ${table}`);
    for (const column of uses.assigned[table])
      assert.ok(hasUpdate(table, column), `UPDATE ${table}.${column}`);
  }
  for (const table of uses.DELETE)
    assert.ok(grants.tables[table]?.has("DELETE"), `DELETE ${table}`);
  // Upserts need UPDATE on every assigned column.
  const upserts = [
    ...code.matchAll(
      /INSERT INTO\s+(?:public\.)?([a-z_]+)[^"'`]*?ON CONFLICT[^"'`]*?DO UPDATE SET ([^"'`]*?)(?: RETURNING [^"'`]*)?["'`]/g,
    ),
  ];
  assert.ok(upserts.length >= 2, "the subjects and folder_grants upserts");
  for (const [, table, assignments] of upserts)
    for (const [, column] of assignments.matchAll(/([a-z_]+)\s*=/g))
      assert.ok(hasUpdate(table, column), `upsert ${table}.${column}`);
  // Triggers that run with the runtime's rights.
  const writes = invokerTriggerWrites();
  // DG-339: the access mark triggers (migration 087) hold the event clock
  // row with a no-op update while they record its value.
  assert.deepEqual([...writes.UPDATE].sort(), [
    "api_keys",
    "event_clock",
    "subjects",
  ]);
  for (const [kind, tables] of Object.entries(writes))
    for (const table of tables)
      assert.ok(grants.tables[table]?.has(kind), `trigger ${kind} ${table}`);
});

test("every statement of the backup modules is covered by 30-backup-role.sql, column by column", () => {
  assert.deepEqual(
    backupSources.map((s) => `server/managed/${s.file}`).sort(),
    [...BACKUP_ONLY_MODULES].sort(),
  );
  // The column reader sees the columns the review depends on.
  for (const [table, column] of [
    ["documents", "deleted_at"],
    ["documents", "creation_xid"],
    ["folders", "personal_owner_id"],
    ["subjects", "suspension_reason"],
    ["backup_runs", "git_commit"],
    ["schema_migrations", "checksum"],
  ])
    assert.ok(columnsOf[table]?.has(column), `${table}.${column}`);
  const backupCode = backupSources.map((s) => s.text).join("\n");
  // The statement reader below reads double-quoted strings only, so a statement in a template
  // literal (or built from one) would escape the review: every statement is one plain string.
  for (const m of backupCode.matchAll(/`[^`]*`/g))
    assert.doesNotMatch(
      m[0],
      /\b(?:SELECT|INSERT|WITH|FROM|JOIN|WHERE)\b/,
      `a backup statement in a template literal escapes this review: ${m[0].slice(0, 80)}`,
    );
  assert.doesNotMatch(
    backupCode,
    /\b(?:UPDATE\s+(?:public\.)?[a-z_]+\s+SET|DELETE FROM|TRUNCATE|FOR (?:UPDATE|SHARE|NO KEY UPDATE|KEY SHARE))\b/,
  );
  const { statements, uses } = backupStatementUses();
  assert.ok(statements.length >= 8, "the backup statements were found");
  const granted = (privilege, table, column) =>
    backupGrants.tables[table]?.has(privilege) ||
    (column === null
      ? Object.entries(backupGrants.columns).some(
          ([key, set]) => key.startsWith(`${table}.`) && set.has(privilege),
        )
      : backupGrants.columns[`${table}.${column}`]?.has(privilege));
  for (const [privilege, table, column] of uses) {
    assert.ok(known.has(table), `unknown table ${table}`);
    if (column !== null)
      assert.ok(columnsOf[table]?.has(column), `unknown ${table}.${column}`);
    assert.ok(
      granted(privilege, table, column),
      `backup ${privilege} ${table}${column ? `.${column}` : ""} is not granted`,
    );
  }
  // Nothing granted that the backup code does not use.
  for (const key of Object.keys(backupGrants.columns)) {
    const [table, column] = key.split(".");
    assert.ok(columnsOf[table]?.has(column), `unknown column ${key}`);
    assert.ok(
      uses.some(([p, t, c]) => p === "SELECT" && t === table && c === column),
      `backup SELECT ${key} is granted but unused`,
    );
  }
  for (const [table, privileges] of Object.entries(backupGrants.tables))
    for (const privilege of privileges)
      assert.ok(
        uses.some(([p, t]) => p === privilege && t === table),
        `backup ${privilege} ${table} is granted but unused`,
      );
  // The only write is the backup's own immutable run row.
  assert.deepEqual(tablePrivilegeStrings(backupGrants), {
    backup_runs: "INSERT,SELECT",
  });
  assert.equal(backupGrants.schemaUsage, true);
  assert.deepEqual(backupGrants.resets, [
    "ALL ALL TABLES IN SCHEMA public",
    "ALL ALL SEQUENCES IN SCHEMA public",
    "ALL ALL FUNCTIONS IN SCHEMA public",
    "CREATE SCHEMA public",
  ]);
  // Never the tables that hold credentials, sessions, audit or access.
  for (const table of [
    "sessions",
    "login_attempts",
    "api_keys",
    "held_directory_tokens",
    // DG-400: SCIM bearer token hashes.
    "provisioning_tokens",
    // DG-400: the identity provider's directory blocks (access state).
    "subject_directory_blocks",
    "audit",
    "folder_grants",
    "folder_owners",
    "administrator_grants",
    "subject_invitations",
    "email_invitations",
    "policy_state",
    // DG-401: token and session hashes, sealed secrets.
    "setup_state",
    "deployment_settings",
  ])
    assert.ok(
      !backupGrants.tables[table] &&
        !Object.keys(backupGrants.columns).some((c) =>
          c.startsWith(`${table}.`),
        ),
      table,
    );
  for (const column of ["object_id", "suspension_reason"])
    assert.ok(!backupGrants.columns[`subjects.${column}`], column);
  assert.throws(() =>
    parseBackupGrants("GRANT UPDATE ON public.backup_runs TO atlas_backup;"),
  );
  assert.throws(() =>
    parseBackupGrants("GRANT SELECT ON public.audit TO atlas_runtime;"),
  );
});

test("row locks: reviewed sites, each with UPDATE on the locked table", () => {
  const found = {};
  for (const { file, text } of sources) {
    const count = [
      ...text.matchAll(/\bFOR (?:UPDATE|SHARE|NO KEY UPDATE|KEY SHARE|\$\{)/g),
    ].length;
    if (count) found[file] = count;
  }
  assert.deepEqual(
    found,
    Object.fromEntries(
      Object.entries(LOCK_SITES).map(([file, tables]) => [file, tables.length]),
    ),
  );
  for (const tables of Object.values(LOCK_SITES))
    for (const table of tables) assert.ok(hasUpdate(table), `lock ${table}`);
});

test("no privilege beyond what the server and its triggers use", () => {
  const uses = codeUses();
  const writes = invokerTriggerWrites();
  const restored = insertedColumns(
    readFileSync(join(root, "scripts/restore-table-rows.mjs"), "utf8"),
  );
  for (const [table, privileges] of Object.entries(grants.tables))
    for (const privilege of privileges) {
      if (privilege === "SELECT") continue;
      assert.ok(
        uses[privilege].has(table) || writes[privilege].has(table),
        `${privilege} ${table} is granted but unused`,
      );
    }
  // Column UPDATE exists only for a lock site, an upsert or a statement
  // that sets it; a table its statements update column by column gets no
  // column they do not set.
  const lockTables = new Set(Object.values(LOCK_SITES).flat());
  for (const [column, privileges] of Object.entries(grants.columns)) {
    const [table, name] = column.split(".");
    // Column INSERT only for a column an INSERT statement names; for the two
    // of RESTORE_ONLY that statement is the row dump restore's, never the
    // server's.
    if (privileges.has("INSERT")) {
      const restoreOnly = RESTORE_ONLY.includes(column);
      assert.equal(
        uses.inserted[table]?.has(name) === true,
        !restoreOnly,
        `column INSERT ${column} is granted ${restoreOnly ? "for the restore only" : "but unused"}`,
      );
      if (restoreOnly)
        assert.ok(
          restored[table]?.has(name),
          `column INSERT ${column} is granted but the restore does not use it`,
        );
    }
    if (!privileges.has("UPDATE")) continue;
    const upsert = new RegExp(
      `INSERT INTO\\s+(?:public\\.)?${table}\\b[^"'\`]*?DO UPDATE SET [^"'\`]*\\b${name}\\s*=`,
    ).test(code);
    const set = uses.assigned[table]?.has(name) === true;
    assert.ok(
      upsert || set || lockTables.has(table),
      `column UPDATE ${column}`,
    );
    if (uses.UPDATE.has(table) && !grants.tables[table]?.has("UPDATE"))
      assert.ok(upsert || set, `column UPDATE ${column} is granted but unused`);
  }
  // EXECUTE only for functions in CHECK constraints, in the condition of a trigger (DG-572:
  // it runs as whoever writes the row) or called by the server.
  const conditions = new Set(
    [...migrationText.matchAll(/WHEN \(NOT public\.([a-z_]+)\(\)\)/g)].map(
      (m) => m[1],
    ),
  );
  assert.deepEqual([...conditions], ["atlas_restoring_history"]);
  const checks = new Set(
    [...migrationText.matchAll(/CHECK\s*\(\s*([a-z_]+)\(/g)]
      .map((m) => m[1])
      .filter(
        (name) =>
          !["length", "jsonb_typeof", "octet_length", "cardinality"].includes(
            name,
          ),
      ),
  );
  assert.deepEqual([...checks].sort(), [
    "valid_catalog_descriptor",
    "valid_catalog_metadata",
  ]);
  for (const name of grants.functions.map((f) => f.split("(")[0]))
    assert.ok(
      checks.has(name) || conditions.has(name) || code.includes(`${name}(`),
      name,
    );
  for (const name of [...checks, ...conditions])
    assert.ok(
      grants.functions.some((f) => f.startsWith(`${name}(`)),
      name,
    );
  assert.deepEqual(grants.functions, [
    "atlas_restoring_history()",
    "canonical_catalog_json(jsonb)",
    "drop_import_rows(uuid,integer)",
    "drop_table_copies(uuid[])",
    "empty_copied_cells(uuid,uuid,uuid[])",
    "erase_table_rows(uuid,uuid[],uuid)",
    "prune_idempotency_results(integer)",
    "prune_table_row_changes(integer,integer)",
    "reapply_table_erasures(uuid)",
    "restore_table_erasures(uuid,jsonb)",
    "table_definition_unchanged(uuid,uuid,uuid,uuid)",
    "valid_catalog_descriptor(text,text)",
    "valid_catalog_metadata(jsonb)",
  ]);
});

test("the migrations create no sequence", () => {
  assert.doesNotMatch(
    migrationText,
    /CREATE SEQUENCE|\bserial\b(?![a-z])|\bbigserial\b|GENERATED (ALWAYS|BY DEFAULT) AS IDENTITY/i,
  );
});

test("comparable privilege strings, as the PostgreSQL suite reads them", () => {
  assert.equal(
    tablePrivilegeStrings(grants).folders,
    // GitHub #16: a deleted folder moves to the Trash (an UPDATE), never a DELETE.
    "INSERT,SELECT,UPDATE",
  );
  assert.deepEqual(columnPrivilegeStrings(grants), {
    // DG-301: an item's own sharing version and a grant's role change in place.
    // DG-591: and whether its tables may be downloaded.
    "asset_access.download_allowed": "UPDATE",
    "asset_access.updated_at": "UPDATE",
    "asset_access.version": "UPDATE",
    "asset_grants.role": "UPDATE",
    "asset_presence.seen_at": "UPDATE",
    "asset_watches.state": "UPDATE",
    "asset_watches.updated_at": "UPDATE",
    "asset_views.duration_s": "UPDATE",
    "asset_views.last_seen_at": "UPDATE",
    "comment_entries.body": "UPDATE",
    "comment_entries.deleted_at": "UPDATE",
    "comment_entries.edited_at": "UPDATE",
    "comment_entries.mention_groups": "UPDATE",
    "comment_entries.mentions": "UPDATE",
    "comment_entries.picture_id": "UPDATE",
    "comment_participants.last_read_at": "UPDATE",
    "comment_participants.muted": "UPDATE",
    // DG-543: a whiteboard merge moves a thread and its pictures to the target.
    "comment_pictures.document_id": "UPDATE",
    "comment_threads.anchor": "UPDATE",
    "comment_threads.anchor_label": "UPDATE",
    "comment_threads.document_id": "UPDATE",
    "comment_threads.orphaned": "UPDATE",
    "comment_threads.orphaned_revision_id": "UPDATE",
    "comment_threads.proposal_id": "UPDATE",
    "comment_threads.publication_id": "UPDATE",
    "comment_threads.published_anchor": "UPDATE",
    "comment_threads.published_anchor_label": "UPDATE",
    "comment_threads.resolved_at": "UPDATE",
    "comment_threads.resolved_by": "UPDATE",
    "comment_threads.resolved_note": "UPDATE",
    "comment_threads.resolved_revision_id": "UPDATE",
    "comment_threads.revision_id": "UPDATE",
    "comment_threads.status": "UPDATE",
    "document_folders.name": "UPDATE",
    "document_folders.parent_id": "UPDATE",
    "document_folders.version": "UPDATE",
    "document_search_text.body_text": "UPDATE",
    "document_search_text.extracted": "UPDATE",
    // DG-479 (schema 111): the two vectors and the truncation mark.
    "document_search_text.head_tsv": "UPDATE",
    "document_search_text.publication_id": "UPDATE",
    "document_search_text.revision_id": "UPDATE",
    "document_search_text.title_text": "UPDATE",
    "document_search_text.truncated": "UPDATE",
    "document_search_text.tsv": "UPDATE",
    "document_search_text.updated_at": "UPDATE",
    "document_media_items.folder_id": "UPDATE",
    "document_media_items.name": "UPDATE",
    "document_media_items.version": "UPDATE",
    // DG-165: a block's update, rename and soft delete.
    "document_blocks.deleted_at": "UPDATE",
    "document_blocks.deleted_by": "UPDATE",
    "document_blocks.head_revision_id": "UPDATE",
    "document_blocks.title": "UPDATE",
    "document_blocks.version": "UPDATE",
    // DG-312: a batch's claim and outcome, an announcement's end, a test's end.
    "announcement_batches.addressed": "UPDATE",
    "announcement_batches.attempts": "UPDATE",
    "announcement_batches.claimed_at": "UPDATE",
    "announcement_batches.claimed_by": "UPDATE",
    "announcement_batches.finished_at": "UPDATE",
    "announcement_batches.reason": "UPDATE",
    "announcement_batches.skipped": "UPDATE",
    "announcement_batches.status": "UPDATE",
    "announcement_tests.status": "UPDATE",
    "announcements.sent_at": "UPDATE",
    // DG-319: the end of the one-time project-tag adoption.
    "tag_adoption_state.adopted_at": "UPDATE",
    // DG-308: the filing steps of a submission and the filing settings;
    // DG-309: the fix mark and the fix notice email of a submission.
    "feedback.attempts": "UPDATE",
    "feedback.fix_emailed_at": "UPDATE",
    "feedback.fix_emailed_by": "UPDATE",
    "feedback.fixed_at": "UPDATE",
    "feedback.fixed_in_version": "UPDATE",
    "feedback.github_checked_at": "UPDATE",
    "feedback.issue_number": "UPDATE",
    "feedback.issue_requested_at": "UPDATE",
    "feedback.issue_url": "UPDATE",
    "feedback.last_error": "UPDATE",
    "feedback.lease_until": "UPDATE",
    "feedback.next_attempt_at": "UPDATE",
    "feedback.repository": "UPDATE",
    "feedback.screenshot_path": "UPDATE",
    "feedback.status": "UPDATE",
    "feedback.updated_at": "UPDATE",
    // DG-610: the brand settings' two switches and their version.
    "brand_settings.folder_systems_public": "UPDATE",
    "brand_settings.off_brand_public": "UPDATE",
    "brand_settings.updated_at": "UPDATE",
    "brand_settings.updated_by": "UPDATE",
    "brand_settings.version": "UPDATE",
    "feedback_settings.repository": "UPDATE",
    // DG-592: how far an import is, its plan or its error, and its end.
    "table_imports.commit_fingerprint": "UPDATE",
    "table_imports.commit_key": "UPDATE",
    "table_imports.error": "UPDATE",
    "table_imports.expires_at": "UPDATE",
    "table_imports.file_name": "UPDATE",
    "table_imports.finished_at": "UPDATE",
    "table_imports.idempotency_key": "UPDATE",
    "table_imports.lease_until": "UPDATE",
    "table_imports.plan": "UPDATE",
    "table_imports.received_bytes": "UPDATE",
    "table_imports.rows_compared": "UPDATE",
    "table_imports.result": "UPDATE",
    "table_imports.rows_read": "UPDATE",
    "table_imports.rows_written": "UPDATE",
    "table_imports.stage": "UPDATE",
    "table_imports.state": "UPDATE",
    "feedback_settings.sealed_token": "UPDATE",
    "feedback_settings.token_hint": "UPDATE",
    "feedback_settings.updated_at": "UPDATE",
    "feedback_settings.updated_by": "UPDATE",
    "feedback_settings.version": "UPDATE",
    // DG-551: a design link's file is marked used once.
    "design_transfer_files.content": "UPDATE",
    "design_transfer_files.used_at": "UPDATE",
    // DG-388 milestone 5: a file import job finishes, renews or is interrupted in place.
    "file_import_jobs.document_id": "UPDATE",
    "file_import_jobs.error": "UPDATE",
    "file_import_jobs.finished_at": "UPDATE",
    "file_import_jobs.lease_until": "UPDATE",
    "file_import_jobs.result": "UPDATE",
    "file_import_jobs.revision_id": "UPDATE",
    "file_import_jobs.state": "UPDATE",
    // DG-403: a daily job's last day moves forward in its upsert only.
    "scheduled_job_days.last_day": "UPDATE",
    // DG-590: whose answer a row is; its time and the mark of a deleted one
    // only for the row dump restore.
    "form_answers.at": "INSERT",
    "form_answers.form_id": "INSERT",
    "form_answers.gone_at": "INSERT",
    "form_answers.once": "INSERT",
    "form_answers.respondent": "INSERT",
    "form_answers.row_id": "INSERT",
    "form_answers.store_id": "INSERT",
    // DG-401: the first row names only the singleton and the token; the
    // token, session, pending test sign-in, its result, the tested digests
    // and (schema 117) the tested identity change in place; completed_at is
    // set only by the whole completion guard_setup_state accepts.
    "setup_state.completed_at": "UPDATE",
    "setup_state.mail_tested": "UPDATE",
    "setup_state.probe_binding_hash": "UPDATE",
    "setup_state.probe_draft": "UPDATE",
    "setup_state.probe_expires_at": "UPDATE",
    "setup_state.probe_state_hash": "UPDATE",
    "setup_state.session_expires_at": "UPDATE",
    "setup_state.session_hash": "UPDATE",
    "setup_state.sign_in_result": "UPDATE",
    "setup_state.sign_in_tested": "UPDATE",
    "setup_state.singleton": "INSERT",
    "setup_state.tested_email": "UPDATE",
    "setup_state.tested_issuer": "UPDATE",
    "setup_state.tested_name": "UPDATE",
    "setup_state.tested_object_id": "UPDATE",
    "setup_state.tested_subject": "UPDATE",
    "setup_state.tested_tenant_id": "UPDATE",
    "setup_state.token_hash": "INSERT,UPDATE",
    "setup_state.token_issued_at": "INSERT,UPDATE",
    "setup_state.token_used_at": "UPDATE",
    // DG-401: a stored setting's value is replaced in its upsert; never its key.
    "deployment_settings.sealed": "UPDATE",
    "deployment_settings.updated_at": "UPDATE",
    "deployment_settings.value": "UPDATE",
    "folder_grants.role": "UPDATE",
    "folder_publications.batch_count": "UPDATE",
    "folder_publications.decision_actor_id": "UPDATE",
    "folder_publications.decision_at": "UPDATE",
    "folder_publications.decision_comment": "UPDATE",
    "folder_publications.failure_at": "UPDATE",
    "folder_publications.failure_code": "UPDATE",
    "folder_publications.failure_position": "UPDATE",
    "folder_publications.folders_done": "UPDATE",
    "folder_publications.published_count": "UPDATE",
    "folder_publications.status": "UPDATE",
    "folder_publications.stopped_actor_id": "UPDATE",
    "folder_publications.stopped_at": "UPDATE",
    "folder_publications.version": "UPDATE",
    "held_directory_tokens.hold_until": "UPDATE",
    "held_directory_tokens.sealed": "UPDATE",
    "held_directory_tokens.updated_at": "UPDATE",
    // DG-504: an email request key's claim is finished in place.
    "email_request_keys.result": "UPDATE",
    "email_request_keys.state": "UPDATE",
    // DG-488: a person's Home mark moves forward in place (an upsert).
    "home_visits.seen_at": "UPDATE",
    // DG-493: a person's pins are replaced in place (an upsert).
    "home_pins.pins": "UPDATE",
    "home_pins.updated_at": "UPDATE",
    "login_attempts.expires_at": "UPDATE",
    "move_previews.expires_at": "UPDATE",
    "notification_settings.digest_through": "UPDATE",
    "notification_settings.email_mode": "UPDATE",
    "notification_settings.off_events": "UPDATE",
    "notification_settings.updated_at": "UPDATE",
    "project_applications.comment": "UPDATE",
    "project_applications.decided_at": "UPDATE",
    "project_applications.decided_by": "UPDATE",
    "project_applications.status": "UPDATE",
    "search_index_state.backfilled_at": "UPDATE",
    "search_index_state.parts_built_at": "UPDATE",
  });
  assert.throws(() =>
    parseRuntimeGrants("GRANT TRUNCATE ON public.audit TO atlas_runtime;"),
  );
  assert.throws(() =>
    parseRuntimeGrants("GRANT SELECT ON public.audit TO PUBLIC;"),
  );
  assert.throws(() =>
    parseRuntimeGrants(
      "GRANT SELECT ON public.audit TO atlas_runtime; GRANT INSERT ON public.audit TO atlas_runtime;",
    ),
  );
});

test("grant files: names, no transaction control, no role switching", async () => {
  const files = await loadSqlFiles();
  assert.deepEqual(
    files.map((f) => f.name),
    [
      "10-database-and-schema.sql",
      "20-runtime-grants.sql",
      "30-backup-role.sql",
      "40-audit-reader.sql",
    ],
  );
  for (const file of files) {
    assert.match(file.name, SQL_FILE_PATTERN);
    assert.match(file.sha256, /^[a-f0-9]{64}$/);
    const statements = file.sql
      .replace(/--.*$/gm, "")
      .replace(/\$\$[\s\S]*?\$\$/g, "$$$$");
    assert.doesNotMatch(
      statements,
      /^\s*(BEGIN|COMMIT|ROLLBACK|START TRANSACTION|SAVEPOINT|SET ROLE|RESET ROLE|SET SESSION|RESET SESSION|SET LOCAL ROLE)\b/im,
      file.name,
    );
  }
  assert.deepEqual(
    (await readdir(SQL_DIRECTORY)).sort(),
    files.map((f) => f.name),
  );
  const dir = await mkdtemp(join(tmpdir(), "atlas-grants-"));
  try {
    await writeFile(join(dir, "10-ok.sql"), "SELECT 1;");
    assert.equal((await loadSqlFiles(dir)).length, 1);
    await writeFile(join(dir, "README.md"), "notes");
    await assert.rejects(loadSqlFiles(dir), { code: "sql-directory-invalid" });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  assert.match(
    await readFile(join(SQL_DIRECTORY, "10-database-and-schema.sql"), "utf8"),
    /REVOKE CREATE, TEMPORARY ON DATABASE/,
  );
});

test("40-audit-reader.sql: SELECT on audit and nothing else for atlas_audit_reader", async () => {
  assert.equal(AUDIT_READER, "atlas_audit_reader");
  assert.ok(!Object.values(ROLES).includes(AUDIT_READER));
  const statements = (
    await readFile(join(SQL_DIRECTORY, "40-audit-reader.sql"), "utf8")
  )
    .replace(/--.*$/gm, "")
    .split(";")
    .map((statement) => statement.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  assert.deepEqual(statements, [
    "REVOKE ALL ON ALL TABLES IN SCHEMA public FROM atlas_audit_reader",
    "REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM atlas_audit_reader",
    "REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM atlas_audit_reader",
    "REVOKE CREATE ON SCHEMA public FROM atlas_audit_reader",
    "GRANT USAGE ON SCHEMA public TO atlas_audit_reader",
    "GRANT SELECT ON public.audit TO atlas_audit_reader",
  ]);
  // No other grant file names the role.
  for (const file of await loadSqlFiles())
    if (file.name !== "40-audit-reader.sql")
      assert.doesNotMatch(file.sql, /atlas_audit_reader/, file.name);
});

test("CLI arguments: exactly one explicit phase", () => {
  assert.deepEqual(parseDbRolesArgs(["--phase", "roles"]), { phase: "roles" });
  assert.deepEqual(parseDbRolesArgs(["--phase=grants"]), { phase: "grants" });
  for (const argv of [
    [],
    ["--phase"],
    ["--phase", "all"],
    ["--phase", "roles", "--phase", "grants"],
    ["roles"],
    ["--phase=roles", "--json"],
  ])
    assert.throws(() => parseDbRolesArgs(argv), { code: "usage" });
});

test("environment: explicit URL, loopback-only plain TCP, strong distinct passwords", () => {
  const strong = (c) => c.repeat(32);
  const env = {
    ATLAS_DB_ADMIN_URL:
      "postgresql://admin:Admin-password-1234567890@db.example.test:5432/postgres",
    ATLAS_DB_MIGRATOR_PASSWORD: strong("m"),
    ATLAS_DB_RUNTIME_PASSWORD: strong("r"),
    ATLAS_DB_BACKUP_PASSWORD: strong("b"),
  };
  const config = loadDbRolesEnvironment(env, "roles");
  assert.equal(config.database, "atlas");
  assert.equal(config.tls, "verify");
  assert.deepEqual(
    Object.keys(config.passwords).sort(),
    Object.values(ROLES).sort(),
  );
  // Grants need no role passwords.
  assert.deepEqual(
    loadDbRolesEnvironment(
      { ATLAS_DB_ADMIN_URL: env.ATLAS_DB_ADMIN_URL },
      "grants",
    ).passwords,
    {},
  );
  const refuses = (overrides, codeName, phase = "roles") =>
    assert.throws(
      () => loadDbRolesEnvironment({ ...env, ...overrides }, phase),
      (error) => error instanceof DbRolesError && error.code === codeName,
    );
  refuses({ ATLAS_DB_ADMIN_URL: "" }, "admin-url-required");
  refuses({ ATLAS_DB_ADMIN_URL: "mysql://a:b@h/d" }, "admin-url-invalid");
  refuses(
    { ATLAS_DB_ADMIN_URL: `${env.ATLAS_DB_ADMIN_URL}?sslmode=disable` },
    "admin-url-invalid",
  );
  refuses(
    { ATLAS_DB_ADMIN_URL: "postgresql://admin@h/postgres" },
    "admin-url-invalid",
  );
  refuses(
    { ATLAS_DB_ADMIN_URL: "postgresql://admin:x@h/" },
    "admin-url-invalid",
  );
  refuses({ ATLAS_DB_ADMIN_TLS: "disable" }, "tls-invalid");
  refuses({ ATLAS_DB_ADMIN_TLS: "prefer" }, "tls-invalid");
  refuses({ ATLAS_DB_NAME: "Atlas;DROP" }, "database-name-invalid");
  refuses({ ATLAS_DB_RUNTIME_PASSWORD: "short" }, "password-invalid");
  refuses({ ATLAS_DB_RUNTIME_PASSWORD: `${strong("r")}'` }, "password-invalid");
  refuses({ ATLAS_DB_BACKUP_PASSWORD: strong("r") }, "password-invalid");
  refuses({ ATLAS_DB_MIGRATOR_PASSWORD: undefined }, "password-invalid");
  assert.equal(
    loadDbRolesEnvironment(
      {
        ...env,
        ATLAS_DB_ADMIN_URL:
          "postgresql://admin:Admin-password-1234567890@127.0.0.1:5432/postgres",
        ATLAS_DB_ADMIN_TLS: "disable",
        ATLAS_DB_NAME: "atlas_test_1",
      },
      "roles",
    ).tls,
    "disable",
  );
});

test("SCRAM-SHA-256 verifier: the server's storage format, never the password", () => {
  const password = "Correct-horse-battery-staple-0123456789";
  const salt = Buffer.alloc(16, 1);
  const verifier = scramVerifier(password, { salt });
  assert.equal(verifier, scramVerifier(password, { salt }));
  assert.match(
    verifier,
    /^SCRAM-SHA-256\$4096:[A-Za-z0-9+/]{22}==\$[A-Za-z0-9+/]{43}=:[A-Za-z0-9+/]{43}=$/,
  );
  assert.ok(!verifier.includes(password));
  assert.notEqual(scramVerifier(password), scramVerifier(password));
  assert.throws(() => scramVerifier("short"), { code: "password-invalid" });
});
