// DG-584: named prepared statements. Marked constant texts go to PostgreSQL
// with a name derived from their text, unless the store's setting turns
// naming off; a connection whose prepared statement broke is discarded; a
// write transaction reports whether it has written; a bounded step names
// nothing.
import assert from "node:assert/strict";
import { test } from "node:test";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import {
  STATEMENT_NAME_LIMIT,
  prepared,
  statementName,
} from "../../server/managed/statement-names.mjs";
import {
  CONTENT_SQL,
  setSql,
} from "../../server/managed/repositories/read-models.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
// Namespace imports: a revert of a fix leaves its export undefined, so only
// the test that needs it fails (not the whole file at link time).
import * as names from "../../server/managed/statement-names.mjs";
import * as readModels from "../../server/managed/repositories/read-models.mjs";
import * as tableRows from "../../server/managed/table-rows.mjs";

function fakeDatabase(t, options = {}, fail = () => null) {
  const sent = [],
    released = [];
  t.mock.method(pg.Pool.prototype, "connect", async () => ({
    on() {},
    off() {},
    release: (discard) => released.push(Boolean(discard)),
    async query(statement) {
      sent.push(statement);
      const text = typeof statement === "string" ? statement : statement.text;
      const error = fail(text);
      if (error) throw error;
      if (/^SAVEPOINT atlas_bounded;/.test(text))
        return [
          { rows: [] },
          { rows: [{ statement_timeout: "5s", enable_seqscan: "on" }] },
        ];
      if (/^SELECT epoch FROM policy_state/.test(text))
        return { rows: [{ epoch: "1" }], rowCount: 1 };
      if (/^UPDATE/.test(text))
        return { command: "UPDATE", rows: [], rowCount: 0 };
      return { command: "SELECT", rows: [], rowCount: 0 };
    },
  }));
  const store = createPostgresStore({
    connectionString: "postgres://atlas@127.0.0.1:1/atlas",
    ssl: false,
    ...options,
  });
  t.after(() => store.close());
  return { store, sent, released };
}

const nameOf = (sent, text) =>
  sent.find((s) => typeof s === "object" && s.text === text)?.name;

test("a marked text gets a name from its text's hash; two texts never share one", () => {
  const a = prepared("SELECT 1 AS dg584_a WHERE $1::int=1"),
    b = prepared("SELECT 1 AS dg584_b WHERE $1::int=1");
  assert.equal(a, "SELECT 1 AS dg584_a WHERE $1::int=1");
  assert.match(statementName(a), /^atlas_[0-9a-f]{32}$/);
  assert.notEqual(statementName(a), statementName(b));
  // The same text marked again keeps its name.
  assert.equal(statementName(prepared(`${a}`)), statementName(a));
  assert.equal(statementName("SELECT 1 AS dg584_unmarked"), undefined);
  assert.ok(STATEMENT_NAME_LIMIT >= 64 && STATEMENT_NAME_LIMIT <= 1024);
  // The hot statements of a table row edit are marked.
  assert.ok(statementName(CONTENT_SQL));
  for (const grants of [false, true])
    for (const bases of [false, true]) {
      assert.ok(statementName(setSql(grants, bases)));
      assert.equal(setSql(grants, bases), setSql(grants, bases));
    }
});

test("the store sends a marked text with its name and the policy lock as a named statement", async (t) => {
  const { store, sent } = fakeDatabase(t);
  const text = prepared("SELECT 2 AS dg584_named WHERE $1::int=2");
  await store.read((tx) => tx.query(text, [2]));
  await store.read((tx) => tx.query("SELECT 3 AS dg584_plain", []));
  assert.equal(nameOf(sent, text), statementName(text));
  assert.equal(nameOf(sent, "SELECT 3 AS dg584_plain"), undefined);
  const lock = sent.find(
    (s) =>
      typeof s === "object" && /^SELECT epoch FROM policy_state/.test(s.text),
  );
  assert.match(lock?.name ?? "", /^atlas_[0-9a-f]{32}$/);
  // Every statement of `tx.query` still parses as exactly one statement.
  for (const s of sent.filter((s) => typeof s === "object"))
    assert.equal(s.queryMode, "extended");
});

test("a bounded step sends a marked text unnamed, so its plan without sequential scans stays its own", async (t) => {
  const { store, sent } = fakeDatabase(t);
  const text = prepared("SELECT 9 AS dg584_bounded WHERE $1::int=9");
  const step = await store.read((tx) =>
    tx.bounded(1000, (inner) => inner.query(text, [9])),
  );
  assert.equal(step.finished, true);
  const inside = sent.filter((s) => typeof s === "object" && s.text === text);
  assert.equal(inside.length, 1);
  assert.equal(inside[0].name, undefined);
  assert.equal(inside[0].queryMode, "extended");
  // Outside the step the same text goes with its name.
  await store.read((tx) => tx.query(text, [9]));
  assert.equal(
    nameOf(sent.slice(sent.indexOf(inside[0]) + 1), text),
    statementName(text),
  );
});

test("ATLAS_DATABASE_NAMED_STATEMENTS=off sends every statement unnamed", async (t) => {
  const config = loadManagedConfig({
    ATLAS_DATABASE_URL: "postgres://atlas@127.0.0.1:1/atlas",
    ATLAS_DATABASE_NAMED_STATEMENTS: "off",
  });
  assert.equal(config.services.store.namedStatements, "off");
  assert.equal(
    "namedStatements" in
      loadManagedConfig({
        ATLAS_DATABASE_URL: "postgres://atlas@127.0.0.1:1/atlas",
      }).services.store,
    false,
  );
  const { store, sent } = fakeDatabase(t, { namedStatements: false });
  const text = prepared("SELECT 4 AS dg584_off WHERE $1::int=4");
  await store.read((tx) => tx.query(text, [4]));
  assert.ok(sent.length > 0);
  assert.ok(sent.every((s) => typeof s === "string" || s.name === undefined));
  assert.throws(
    () =>
      createPostgresStore({
        connectionString: "postgres://atlas@127.0.0.1:1/atlas",
        ssl: false,
        namedStatements: "off",
      }),
    { code: "invalid-store-config" },
  );
});

test("a connection whose named statement broke is discarded, one whose plain statement failed is not", async (t) => {
  const broken = prepared("SELECT 5 AS dg584_broken WHERE $1::int=5");
  const { store, released } = fakeDatabase(t, {}, (text) =>
    /dg584_(broken|plain_fail)/.test(text)
      ? Object.assign(new Error("cached plan must not change result type"), {
          code: "0A000",
        })
      : null,
  );
  await assert.rejects(store.read((tx) => tx.query(broken, [5])));
  // DG-601: the read runs once more, on a fresh connection, which the fake
  // breaks too.
  assert.deepEqual(released, [true, true]);
  await assert.rejects(
    store.read((tx) => tx.query("SELECT 6 AS dg584_plain_fail", [])),
  );
  assert.deepEqual(released, [true, true, false, false]);
});

test("a write transaction has written once it sent a statement that may write, a read never", async (t) => {
  const { store } = fakeDatabase(t);
  const seen = await store.transaction(async (tx) => {
    const steps = [tx.hasWritten()];
    await tx.query("SELECT 7 AS dg584_read", []);
    steps.push(tx.hasWritten());
    await tx.query("UPDATE t SET x=1 WHERE false", []);
    steps.push(tx.hasWritten());
    return steps;
  });
  assert.deepEqual(seen, [false, false, true]);
  assert.equal(
    await store.read(async (tx) => {
      await tx.query("SELECT 8 AS dg584_read", []);
      return tx.hasWritten();
    }),
    false,
  );
});

test("ATLAS_DATABASE_NAMED_STATEMENTS reaches the store through the composition: off turns naming off, unset passes nothing, anything else leaves the store invalid", async () => {
  const compose = (namedStatements) => {
    const seen = [];
    const composed = composeManagedServices({
      services: {
        store: {
          connectionString: "postgres://atlas@127.0.0.1:1/atlas",
          tls: "disable",
          ...(namedStatements === undefined ? {} : { namedStatements }),
        },
        cursorKeys: `k1:${"A".repeat(43)}`,
      },
      logger: () => {},
      seams: {
        createStore: (options) => {
          seen.push(options);
          return { ready: async () => true, close: async () => {} };
        },
      },
    });
    return { composed, seen };
  };
  const off = compose("off");
  assert.equal(off.seen.length, 1);
  assert.equal(off.seen[0].namedStatements, false);
  assert.equal(off.composed.status.store, "configured");
  await off.composed.close();
  for (const value of [undefined, "on"]) {
    const on = compose(value);
    assert.equal(on.seen.length, 1);
    assert.equal("namedStatements" in on.seen[0], false);
    assert.equal(on.composed.status.store, "configured");
    await on.composed.close();
  }
  // From the environment, through the configuration, to the store.
  const config = loadManagedConfig({
    ATLAS_DATABASE_URL: "postgres://atlas@127.0.0.1:1/atlas",
    ATLAS_DATABASE_TLS: "disable",
    ATLAS_DATABASE_NAMED_STATEMENTS: "off",
  });
  const seen = [];
  const fromEnv = composeManagedServices({
    services: config.services,
    logger: () => {},
    seams: {
      createStore: (options) => {
        seen.push(options);
        return { ready: async () => true, close: async () => {} };
      },
    },
  });
  assert.equal(seen[0]?.namedStatements, false);
  await fromEnv.close();
  // A value that is neither on nor off builds no store: readiness stays closed.
  const bogus = compose("bogus");
  assert.equal(bogus.seen.length, 0);
  assert.equal(bogus.composed.status.store, "invalid");
  assert.equal(bogus.composed.dependencies.store, undefined);
  await bogus.composed.close();
});

test("after a whole-table read changes planner settings, the rest of the transaction is sent unnamed", async (t) => {
  assert.equal(
    names.changesPlannerSettings(
      "SELECT set_config('enable_nestloop','off',true), set_config('jit','off',true)",
    ),
    true,
  );
  assert.equal(
    names.changesPlannerSettings("SELECT set_config($1,'off',true)"),
    true,
  );
  for (const neutral of [
    "SELECT set_config('statement_timeout', $1, true)",
    "SELECT set_config('lock_timeout',$1,true),set_config('statement_timeout',$2,true)",
    "SELECT set_config('transaction_read_only','on',true)",
    "SELECT set_config('atlas.api_key_id',$1,true) AS bound",
    "SELECT 1",
    "SET LOCAL statement_timeout = 500",
    "SET lock_timeout TO '1s'",
    "RESET statement_timeout",
    "  -- bound the wait\nSET LOCAL lock_timeout = '2s'",
  ])
    assert.equal(names.changesPlannerSettings(neutral), false, neutral);
  for (const planner of [
    "SET LOCAL enable_seqscan = off",
    "SET search_path TO public",
    "set session plan_cache_mode = force_generic_plan",
    "RESET ALL",
    "RESET work_mem",
    "DO $$ BEGIN PERFORM set_config('jit','off',true); END $$",
  ])
    assert.equal(names.changesPlannerSettings(planner), true, planner);
  const { store, sent } = fakeDatabase(t);
  const text = prepared("SELECT 10 AS dg584_after_settings WHERE $1::int=10");
  const timeout = prepared("SELECT 11 AS dg584_after_timeout WHERE $1::int=11");
  await store.transaction(async (tx) => {
    // A setting that only bounds a wait keeps naming on.
    await tx.query("SELECT set_config('statement_timeout', $1, true)", ["2s"]);
    await tx.query(timeout, [11]);
    await tableRows.wholeTableRead(tx, "SELECT true AS settings_on", []);
    await tx.query(text, [10]);
  });
  assert.equal(nameOf(sent, timeout), statementName(timeout));
  const after = sent.filter((s) => typeof s === "object" && s.text === text);
  assert.equal(after.length, 1);
  assert.equal(after[0].name, undefined);
  assert.equal(after[0].queryMode, "extended");
  // The next transaction on the connection names the text again.
  await store.transaction((tx) => tx.query(text, [10]));
  assert.equal(
    nameOf(sent.slice(sent.indexOf(after[0]) + 1), text),
    statementName(text),
  );
});

test("no named read expands a table's row, so an added column never changes a named statement's result type", () => {
  // The content read lists the image row's columns.
  assert.doesNotMatch(CONTENT_SQL, /\)\.\*/);
  for (const column of readModels.ASSET_COLUMNS)
    assert.ok(CONTENT_SQL.includes(`(NULL::asset_objects).${column}`), column);
  // The per-row reads of a whole row with `*` are sent unnamed; one that
  // lists its columns is named.
  assert.ok(readModels.ROW_STAR_READS.size >= 5);
  for (const text of readModels.ROW_STAR_READS) {
    assert.match(text, /\b\w\.\*/);
    assert.equal(statementName(readModels.perRowText(text)), undefined, text);
  }
  const listed = "SELECT owner_id,folder_id,kind FROM documents WHERE id=$1";
  assert.ok(statementName(readModels.perRowText(listed)));
  // The set statement's `*` reads are of its own subqueries, never a table.
  for (const grants of [false, true])
    for (const bases of [false, true])
      assert.doesNotMatch(setSql(grants, bases), /SELECT \*|\(NULL::\w+\)\.\*/);
});

test("the 513th text, and a text whose name is taken, are sent unnamed", () => {
  const register = names.createStatementNames();
  for (let n = 1; n <= STATEMENT_NAME_LIMIT; n++)
    assert.ok(register.name(register.prepared(`SELECT ${n} AS dg584_limit`)));
  const past = register.prepared(
    `SELECT ${STATEMENT_NAME_LIMIT + 1} AS dg584_limit`,
  );
  assert.equal(register.name(past), undefined);
  // Marked again, a named text keeps its name past the limit.
  assert.ok(register.name(register.prepared("SELECT 1 AS dg584_limit")));
  const colliding = names.createStatementNames({ hash: () => "atlas_same" });
  const first = colliding.prepared("SELECT 1 AS dg584_first");
  const second = colliding.prepared("SELECT 2 AS dg584_second");
  assert.equal(colliding.name(first), "atlas_same");
  assert.equal(colliding.name(second), undefined);
});

/**
 * The migrations' functions that write a tree table (folders, owners,
 * grants, subjects), directly or through a function they call, apart from
 * trigger functions (a trigger fires only on a write `mayWrite` counts).
 * The last definition of each function wins.
 */
const TREE_TABLES = ["folders", "folder_owners", "folder_grants", "subjects"];
function treeWritingFunctions(sql) {
  const bodies = new Map(),
    triggers = new Set();
  for (const m of sql.matchAll(
    /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+(?:public\.)?(\w+)\s*\(([^;]*?)\bAS\s+\$(\w*)\$([\s\S]*?)\$\3\$/gi,
  )) {
    const name = m[1].toLowerCase();
    bodies.set(name, m[4]);
    if (/\bRETURNS\s+trigger\b/i.test(m[2])) triggers.add(name);
    else triggers.delete(name);
  }
  const writes = (name, seen = new Set()) => {
    if (seen.has(name)) return false;
    seen.add(name);
    const body = bodies.get(name) ?? "";
    for (const m of body.matchAll(
      /\b(?:insert\s+into|update|delete\s+from|merge\s+into)\s*(?:"?public"?\.)?"?(\w+)/gi,
    ))
      if (TREE_TABLES.includes(m[1].toLowerCase())) return true;
    for (const m of body.matchAll(/\b(\w+)\s*\(/g)) {
      const called = m[1].toLowerCase();
      if (bodies.has(called) && writes(called, seen)) return true;
    }
    return false;
  };
  return [...bodies.keys()].filter((n) => !triggers.has(n) && writes(n)).sort();
}

test("no SELECT can write a tree table through a function, so an unwritten write transaction's cached tree stays its own", () => {
  // The finder finds one, directly or through another function.
  assert.deepEqual(
    treeWritingFunctions(`
CREATE FUNCTION touch() RETURNS void LANGUAGE plpgsql AS $$ BEGIN UPDATE public.folders SET name=name; END $$;
CREATE OR REPLACE FUNCTION outer_fn(x uuid) RETURNS int LANGUAGE plpgsql AS $f$ BEGIN PERFORM touch(); RETURN 1; END $f$;
CREATE FUNCTION on_row() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN INSERT INTO subjects VALUES (NEW.id); RETURN NEW; END $$;
CREATE FUNCTION harmless() RETURNS int LANGUAGE sql AS $$ SELECT 1 $$;`),
    ["outer_fn", "touch"],
  );
  const dir = join(import.meta.dirname, "../../server/managed/migrations");
  const sql = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((f) => readFileSync(join(dir, f), "utf8"))
    .join("\n");
  assert.ok(/CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION/i.test(sql));
  // None today. One added later must never be called from a SELECT the
  // store counts as a read (read-models.mjs, `mayWrite`).
  assert.deepEqual(treeWritingFunctions(sql), []);
});

test("ASSET_COLUMNS lists exactly the columns of asset_objects", () => {
  const dir = join(import.meta.dirname, "../../server/managed/migrations");
  const files = readdirSync(dir)
    .filter((name) => name.endsWith(".sql"))
    .sort();
  let columns;
  for (const name of files) {
    const sql = readFileSync(join(dir, name), "utf8");
    const create =
      /CREATE TABLE (?:public\.)?asset_objects\s*\(([^;]*)\);/i.exec(sql);
    if (create)
      columns = create[1]
        .split(/,(?![^(]*\))/)
        .map((part) => part.trim().split(/\s+/)[0])
        .filter(
          (word) => !/^(primary|unique|check|foreign|constraint)$/i.test(word),
        );
    // A later migration that adds, drops or renames a column must update
    // ASSET_COLUMNS (and this test).
    assert.doesNotMatch(
      sql,
      /ALTER TABLE (?:ONLY )?(?:public\.)?asset_objects\b[^;]*\b(ADD|DROP|RENAME)\b/i,
      name,
    );
  }
  assert.deepEqual(columns, [...readModels.ASSET_COLUMNS]);
});
