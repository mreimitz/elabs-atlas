// DG-342 (owner decision 2026-11-12): a write transaction keeps its shared
// folder, owner, grant and people reads across a write that names only
// content tables (`KEEPS_POLICY_PLACE`). These tests pin how a statement's
// tables are read off its text, and that no trigger on a kept table writes
// a place table behind the statement's back (the memo behaviour itself:
// managed-role-map-cache.test.mjs, "DG-342").
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import {
  KEEPS_POLICY_PLACE,
  keepsPolicyPlace,
  namedTables,
  policyWriteMarked,
  writeKeepsPlaceReads,
} from "../../server/managed/repositories/read-models.mjs";

const MIGRATIONS = join(import.meta.dirname, "../../server/managed/migrations");
// The tables the kept reads (`s:`, `f:`, `w:`, `ar:`) answer from, and the
// policy epoch.
const PLACE_TABLES = [
  "folders",
  "folder_owners",
  "folder_grants",
  "subjects",
  "policy_state",
];

test("a statement's tables are read off its text; a statement that may hide one is null", () => {
  const cases = [
    ["INSERT INTO documents (id,title) VALUES ($1,$2)", ["documents"]],
    ["UPDATE documents SET version=version+1 WHERE id=$1", ["documents"]],
    ["DELETE FROM editing_locks WHERE document_id=$1", ["editing_locks"]],
    [
      "SELECT id FROM documents WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE",
      ["documents"],
    ],
    [
      "SELECT d.id FROM documents d JOIN revisions r ON r.id=d.head_revision_id FOR NO KEY UPDATE OF d",
      ["documents", "revisions"],
    ],
    [
      "INSERT INTO subjects (id) VALUES ($1) ON CONFLICT (id) DO UPDATE SET display_name=$2",
      ["subjects"],
    ],
    [
      "WITH c AS (UPDATE event_clock SET value=value+1 RETURNING value) INSERT INTO event_outbox (seq,payload) SELECT c.value, p FROM c, unnest($1::jsonb[]) AS p",
      ["event_clock", "event_outbox"],
    ],
    [
      "INSERT INTO public.audit (action) SELECT $1 FROM folders WHERE id=$2",
      ["audit", "folders"],
    ],
    ['UPDATE "public"."documents" SET title=$1', ["documents"]],
    ["SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", null],
    ["TRUNCATE documents", null],
    [
      "SELECT 1 FROM documents d, folders f WHERE d.folder_id=f.id FOR SHARE",
      null,
    ],
    // A comment may hide a table name from the text scan.
    ["UPDATE/**/folders SET name=$1 FROM documents d WHERE d.id=$2", null],
    ["UPDATE documents SET title=$1 -- folders\nWHERE id=$2", null],
    // A data-modifying statement always writes a real table, never a WITH
    // name: a WITH name used as a write target is refused.
    [
      "WITH folders AS (SELECT id FROM documents) UPDATE folders SET name=$1 FROM documents WHERE documents.id=$2",
      null,
    ],
    [
      "WITH d AS (SELECT id FROM documents) INSERT INTO d (id) SELECT id FROM d",
      null,
    ],
    ["WITH d AS (SELECT id FROM documents) DELETE FROM d", null],
    // A quoted name needs no space before it.
    ['UPDATE"folders" SET name=$1 FROM documents d', ["documents", "folders"]],
    ['INSERT INTO"public"."subjects" (id) VALUES ($1)', ["subjects"]],
    [null, null],
  ];
  for (const [sql, tables] of cases)
    assert.deepEqual(
      namedTables(sql) && [...namedTables(sql)].sort(),
      tables,
      String(sql),
    );
});

test("only a statement naming nothing but content tables keeps the place reads", () => {
  for (const sql of [
    "UPDATE documents SET head_revision_id=$1 WHERE id=$2",
    "INSERT INTO revisions (id) VALUES ($1)",
    "SELECT id FROM documents WHERE id=$1 FOR UPDATE",
    "INSERT INTO audit (action) VALUES ($1)",
  ])
    assert.equal(writeKeepsPlaceReads(sql), true, sql);
  for (const sql of [
    "DELETE FROM folder_grants WHERE id=$1",
    "INSERT INTO folder_owners (folder_id,subject_id) VALUES ($1,$2)",
    "UPDATE folders SET name=$1 WHERE id=$2",
    "SELECT id FROM folders WHERE id=$1 FOR UPDATE",
    "UPDATE subjects SET display_name=$1",
    "INSERT INTO sessions (id) VALUES ($1)",
    "SELECT epoch FROM policy_state WHERE id=1 FOR UPDATE",
    "UPDATE documents SET folder_id=f.id FROM folders f WHERE f.id=$1",
    "INSERT INTO some_new_table (id) VALUES ($1)",
    "SELECT pg_advisory_xact_lock($1)",
    "SAVEPOINT a",
    "WITH folders AS (SELECT id FROM documents) UPDATE folders SET name=$1 FROM documents WHERE documents.id=$2",
    "UPDATE/**/folders SET name=$1 FROM documents d WHERE d.id=$2",
    'UPDATE"folders" SET name=$1 FROM documents d',
    null,
  ])
    assert.equal(writeKeepsPlaceReads(sql), false, String(sql));
  for (const table of PLACE_TABLES) assert.ok(!keepsPolicyPlace(table), table);
  assert.ok(keepsPolicyPlace("documents"));
});

test("the kept tables cannot be changed at run time", () => {
  assert.ok(Object.isFrozen(KEEPS_POLICY_PLACE));
  assert.throws(() => KEEPS_POLICY_PLACE.push("folders"), TypeError);
  assert.throws(() => {
    KEEPS_POLICY_PLACE[0] = "folders";
  }, TypeError);
  assert.equal(typeof KEEPS_POLICY_PLACE.add, "undefined");
  assert.equal(keepsPolicyPlace("folders"), false);
});

/**
 * The triggers `sql` creates, as [table, function] pairs: each CREATE
 * TRIGGER statement, and each one a DO block creates for every name of its
 * FOREACH array (`EXECUTE format('CREATE TRIGGER ... ON %I ...', name)`,
 * migrations 001, 003, 004). A DO block whose trigger table cannot be read
 * off this way is returned as `[null, function]`, which fails the check.
 */
function triggersOf(sql) {
  const found = [];
  const trigger =
    /CREATE\s+(?:CONSTRAINT\s+)?TRIGGER\s+\w+\s[^;']*?\bON\s+(?:public\.)?("?[\w%]+"?)[^;']*?\bEXECUTE\s+(?:FUNCTION|PROCEDURE)\s+(?:public\.)?(\w+)/gi;
  const blocks = [...sql.matchAll(/\bDO\s+\$(\w*)\$([\s\S]*?)\$\1\$/gi)];
  for (const [, , body] of blocks) {
    const names = [
      ...(
        body.match(
          /\bFOREACH\s+\w+\s+IN\s+ARRAY\s+ARRAY\s*\[([^\]]*)\]/i,
        )?.[1] ?? ""
      ).matchAll(/'(\w+)'/g),
    ].map((m) => m[1].toLowerCase());
    for (const m of body.matchAll(trigger)) {
      const table = m[1].toLowerCase().replaceAll('"', "");
      if (table === "%i") {
        if (names.length === 0) found.push([null, m[2].toLowerCase()]);
        for (const name of names) found.push([name, m[2].toLowerCase()]);
      } else found.push([table, m[2].toLowerCase()]);
    }
  }
  const outside = blocks.reduce(
    (text, [block]) => text.replace(block, ""),
    sql,
  );
  for (const m of outside.matchAll(trigger)) {
    const table = m[1].toLowerCase().replaceAll('"', "");
    found.push([table === "%i" ? null : table, m[2].toLowerCase()]);
  }
  return found;
}

/**
 * The place tables (`PLACE_TABLES`) a trigger on a kept table writes, as
 * findings: directly, or through any function its function calls
 * (transitively); a reachable function with dynamic SQL (EXECUTE) or no
 * readable body is a finding too. `sql` is the migrations in order: the
 * last definition of each function wins.
 */
function keptTriggerPlaceWrites(sql) {
  const bodies = new Map();
  for (const m of sql.matchAll(
    /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+(?:public\.)?(\w+)\s*\([^;]*?\bAS\s+\$(\w*)\$([\s\S]*?)\$\2\$/gi,
  ))
    bodies.set(m[1].toLowerCase(), m[3]);
  const findings = [];
  const triggers = triggersOf(sql);
  for (const [table, fn] of triggers) {
    if (table === null) {
      findings.push(`${fn}: a trigger whose table cannot be read`);
      continue;
    }
    if (!keepsPolicyPlace(table)) continue;
    const seen = new Set(),
      queue = [fn];
    while (queue.length) {
      const name = queue.shift();
      if (seen.has(name)) continue;
      seen.add(name);
      const body = bodies.get(name);
      if (body === undefined) {
        findings.push(`${table}: ${name} has no readable body`);
        continue;
      }
      if (/\bEXECUTE\b(?!\s+(?:FUNCTION|PROCEDURE)\b)/i.test(body))
        findings.push(`${table}: ${name} runs dynamic SQL`);
      for (const m of body.matchAll(
        /\b(?:insert\s+into|update|delete\s+from|merge\s+into)\s*(?:"?public"?\.)?"?(\w+)/gi,
      ))
        if (PLACE_TABLES.includes(m[1].toLowerCase()))
          findings.push(`${table}: ${name} (from ${fn}) writes ${m[1]}`);
      for (const m of body.matchAll(/\b(\w+)\s*\(/g)) {
        const called = m[1].toLowerCase();
        if (bodies.has(called) && !seen.has(called)) queue.push(called);
      }
    }
  }
  return { triggers, findings };
}

test("the trigger scan finds triggers a DO loop creates and place writes behind a called function", () => {
  const sql = `
CREATE FUNCTION touch_place() RETURNS void LANGUAGE plpgsql AS $$ BEGIN UPDATE public.folders SET name=name; END $$;
CREATE FUNCTION on_content() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM touch_place(); RETURN NEW; END $$;
CREATE FUNCTION harmless() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;
CREATE FUNCTION dynamic() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN EXECUTE 'SELECT 1'; RETURN NEW; END $$;
DO $$ DECLARE name text; BEGIN FOREACH name IN ARRAY ARRAY['documents','revisions'] LOOP EXECUTE format('CREATE TRIGGER t BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.on_content()',name); END LOOP; END $$;
DO $$ BEGIN EXECUTE format('CREATE TRIGGER t2 BEFORE INSERT ON %I FOR EACH ROW EXECUTE FUNCTION harmless()', 'audit'); END $$;
CREATE TRIGGER t3 AFTER INSERT ON audit FOR EACH ROW EXECUTE FUNCTION dynamic();
CREATE TRIGGER t4 AFTER INSERT ON folders FOR EACH ROW EXECUTE FUNCTION on_content();
`;
  const { triggers, findings } = keptTriggerPlaceWrites(sql);
  assert.deepEqual(triggers, [
    ["documents", "on_content"],
    ["revisions", "on_content"],
    [null, "harmless"],
    ["audit", "dynamic"],
    ["folders", "on_content"],
  ]);
  assert.deepEqual(findings, [
    "documents: touch_place (from on_content) writes folders",
    "revisions: touch_place (from on_content) writes folders",
    "harmless: a trigger whose table cannot be read",
    "audit: dynamic runs dynamic SQL",
  ]);
});

test("no trigger on a kept table writes a place table, directly or through a called function", () => {
  const sql = readdirSync(MIGRATIONS)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((f) => readFileSync(join(MIGRATIONS, f), "utf8"))
    .join("\n");
  const { triggers, findings } = keptTriggerPlaceWrites(sql);
  assert.ok(triggers.length > 20, "the migrations' triggers were found");
  const onKept = triggers.filter(([table]) => keepsPolicyPlace(table));
  assert.ok(onKept.length > 5, "triggers on kept tables were found");
  for (const name of ["revisions", "event_outbox", "audit"])
    assert.ok(
      onKept.some(([table]) => table === name),
      `the DO loop trigger on ${name} was found`,
    );
  assert.deepEqual(findings, []);
});

test("tx.policyWrite marks the transaction, so its writes keep no shared read; a refused one marks nothing", async (t) => {
  t.mock.method(pg.Pool.prototype, "connect", async () => ({
    on() {},
    off() {},
    release() {},
    async query(sql) {
      const text = typeof sql === "string" ? sql : sql.text;
      if (/FROM policy_state/.test(text))
        return { rows: [{ epoch: "1" }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    },
  }));
  const store = createPostgresStore({
    connectionString: "postgres://atlas@127.0.0.1:1/atlas",
    ssl: false,
  });
  t.after(() => store.close?.());
  await store.transaction(
    async (tx) => {
      assert.equal(policyWriteMarked(tx), false);
      tx.policyWrite();
      assert.equal(policyWriteMarked(tx), true);
    },
    { policyMutation: true },
  );
  await store.transaction(async (tx) => {
    assert.throws(() => tx.policyWrite(), { code: "policy-lock-required" });
    assert.equal(policyWriteMarked(tx), false);
  });
});
