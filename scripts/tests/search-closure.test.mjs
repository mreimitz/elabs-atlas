/**
 * DG-500: each search row stores the closure the policy walks from its
 * revision (migration 120, `search_text_closure`), and the start-up repair
 * gives every stale row its closure. The walk's kind lists follow the kind
 * registry and the policy; the migration is add-only. The PostgreSQL
 * behaviour (save, publish, repair, and the policy conformance) is
 * scripts/integration/managed-search-closure.test.mjs.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { ASSET_KINDS } from "../../server/managed/asset-kinds.mjs";
import {
  backfillSearchText,
  useSearchTextLogger,
} from "../../server/managed/search-text.mjs";

const root = new URL("../../", import.meta.url);
const migration = readFileSync(
  new URL("server/managed/migrations/120-search-closure.sql", root),
  "utf8",
);
const policy = readFileSync(new URL("server/managed/policy.mjs", root), "utf8");
const kindsOf = (predicate) =>
  ASSET_KINDS.filter(predicate)
    .map((k) => k.id)
    .sort();
const listed = (text) =>
  [...text.matchAll(/'([a-z-]+)'/g)].map((m) => m[1]).sort();
// The SQL without its comments.
const statements = migration.replace(/--[^\n]*/g, "");
// The closure function as the newest migration that defines it (DG-554:
// migration 134 replaced 120's in place to admit `chart` pins).
const migrations = new URL("server/managed/migrations/", root);
const closureStatements = readdirSync(migrations)
  .filter((name) => /^\d{3}-[a-z0-9-]+\.sql$/.test(name))
  .sort()
  .map((name) =>
    readFileSync(new URL(name, migrations), "utf8").replace(/--[^\n]*/g, ""),
  )
  .filter((sql) => /FUNCTION public\.search_text_closure\(\)/.test(sql))
  .at(-1);
// The rows the newest such migration computes anew (DG-573, 139; DG-539's
// 141 admits a new pin kind, so no stored row is stale and it recomputes none).
const recomputeStatements = readdirSync(migrations)
  .filter((name) => /^\d{3}-[a-z0-9-]+\.sql$/.test(name))
  .sort()
  .map((name) =>
    readFileSync(new URL(name, migrations), "utf8").replace(/--[^\n]*/g, ""),
  )
  .filter((sql) =>
    /UPDATE public\.document_search_text s SET closure_revision_id = NULL/.test(
      sql,
    ),
  )
  .at(-1);

test("the closure walk's kind lists are the registry's and the policy's", () => {
  // DG-554: the newest definition of the function, not 120's.
  const statements = closureStatements;
  // Followed kinds take no closure pins (policy.mjs `traverse`).
  const follow = kindsOf((k) => k.references === "follow");
  const followed = [
    ...statements.matchAll(/wd\.kind NOT IN \(([^)]*)\)/g),
    ...statements.matchAll(/vd\.kind IN \(([^)]*)\)/g),
  ].map((m) => listed(m[1]));
  assert.equal(followed.length, 2);
  for (const list of followed) assert.deepEqual(list, follow);
  // A closure pin's source is a `dependencySource: "diagram"` kind.
  assert.deepEqual(
    listed(statements.match(/x\.kind NOT IN \(([^)]*)\)/)[1]),
    kindsOf((k) => k.dependencySource === "diagram"),
  );
  // A catalog source is the one `dependencySource: "catalog"` kind.
  assert.deepEqual(
    [statements.match(/x\.kind <> '([a-z-]+)'/)[1]],
    kindsOf((k) => k.dependencySource === "catalog"),
  );
  // A followed pin's kinds are `followedPin`'s.
  const followedPin = policy.match(
    /function followedPin\(value\) \{[\s\S]*?\[([^\]]*)\]\.includes\(\s*value\.kind/,
  );
  assert.ok(followedPin, "followedPin's kind list");
  assert.deepEqual(
    listed(statements.match(/rd\.kind NOT IN \(([^)]*)\)/)[1]),
    [...followedPin[1].matchAll(/"([a-z-]+)"/g)].map((m) => m[1]).sort(),
  );
  // DG-573: the releases of a kind whose revisions name nothing else are
  // passed over (facts.mjs `firstRelease`, policy.mjs `releaseRun`), in the
  // walk and in the rows the migration computes anew.
  const passed = [
    ...statements.matchAll(/\bwd\.kind IN \(([^)]*)\)/g),
    ...recomputeStatements.matchAll(/\bd\.kind IN \(([^)]*)\)/g),
  ];
  assert.equal(passed.length, 2);
  // DG-590: no form existed before its migration, so that one computes no row anew and the newest
  // that does (173) knows no form. The walk itself names every kind.
  const newSinceRecompute = [[], ["form"]];
  for (const [at, m] of passed.entries())
    assert.deepEqual(
      [...listed(m[1]), ...newSinceRecompute[at]].sort(),
      kindsOf((k) => k.references === "none"),
    );
  // A cycle walks past the policy's largest depth limit (facts.mjs, 128).
  assert.match(
    statements,
    /WHERE w\.depth < 129 AND NOT w\.bad AND NOT w\.passed/,
  );
});

test("migration 120 is add-only: new columns, index, function and trigger, no rewrite", () => {
  assert.equal(migration.split("\n")[0], "-- rollback: add-only");
  assert.doesNotMatch(
    statements,
    /\bDROP\b|\bDELETE\b|\bTRUNCATE\b|\bRENAME\b/i,
  );
  assert.doesNotMatch(statements, /ALTER COLUMN|SET NOT NULL|SET DATA TYPE/i);
  // No stored search row is rewritten: the repair gives each its closure.
  assert.doesNotMatch(statements, /UPDATE\s+(public\.)?document_search_text/i);
  // Every added column has a default or is nullable.
  for (const m of statements.matchAll(/ADD COLUMN ([a-z_]+) ([^,;]+)/g))
    assert.ok(
      !/NOT NULL/.test(m[2]) || /DEFAULT/.test(m[2]),
      `${m[1]} needs a default`,
    );
  assert.match(
    statements,
    /WHEN \(NEW\.closure_revision_id IS DISTINCT FROM NEW\.revision_id\)/,
  );
  assert.match(
    statements,
    /REVOKE ALL ON FUNCTION public\.search_text_closure\(\) FROM PUBLIC/,
  );
  assert.doesNotMatch(statements, /SECURITY DEFINER/);
});

/**
 * A schema-120 store with `stale` stale closures and nothing else to
 * repair: the queries of each transaction are recorded.
 */
function closureStore({ stale, closures = true }) {
  const sql = [];
  let left = stale;
  const tx = {
    canWrite() {
      return true;
    },
    write() {},
    async query(text, values = []) {
      sql.push({ text, values });
      if (text.includes("attname='revision_kind'"))
        return {
          rows: [
            Object.fromEntries(
              [
                "revision_kind",
                "digests",
                "summary_edits",
                "comments",
                "search_text",
                "search_parts",
                "asset_grants",
                "override_bases",
                "folder_publications",
                "folder_publication_items",
                "editing_locks",
              ].map((k) => [k, true]),
            ),
          ],
        };
      if (text.includes("attname='closure_revision_id'"))
        return { rows: [{ closures }] };
      if (text.startsWith("SELECT backfilled_at"))
        return { rows: [{ backfilled_at: new Date() }] };
      if (text.includes("pg_try_advisory_xact_lock"))
        return { rows: [{ locked: true }] };
      if (text.includes("FOR UPDATE OF s SKIP LOCKED")) return { rows: [] };
      if (text.startsWith("UPDATE document_search_text s SET updated_at")) {
        const n = Math.min(left, values[0]);
        left -= n;
        return { rows: [], rowCount: n };
      }
      return { rows: [], rowCount: 0 };
    },
  };
  return {
    sql,
    left: () => left,
    read: async (work) => work(tx),
    transaction: async (work) => work(tx),
  };
}

test("the repair gives every stale row its closure, a batch at a time, before the part index is ready", async (t) => {
  const logged = [];
  useSearchTextLogger((entry) => logged.push(entry));
  t.after(() =>
    useSearchTextLogger((entry) => console.log(JSON.stringify(entry))),
  );
  const store = closureStore({ stale: 5 });
  const result = await backfillSearchText(store, { batch: 2 });
  assert.deepEqual(result, { backfilled: 0, repaired: 0, done: true });
  assert.equal(store.left(), 0);
  const closing = store.sql.filter((q) =>
    q.text.startsWith("UPDATE document_search_text s SET updated_at"),
  );
  // 2, 2, 1: the third batch closes fewer than the batch and ends the pass.
  assert.equal(closing.length, 3);
  for (const q of closing) {
    assert.deepEqual(q.values, [2]);
    assert.match(
      q.text,
      /WHERE closure_revision_id IS DISTINCT FROM revision_id ORDER BY document_id,source LIMIT \$1 FOR UPDATE SKIP LOCKED/,
    );
  }
  const ready = store.sql.filter((q) => q.text.includes("parts_built_at="));
  assert.equal(ready.length, 1);
  assert.match(
    ready[0].text,
    /NOT EXISTS \(SELECT 1 FROM document_search_text WHERE closure_revision_id IS DISTINCT FROM revision_id\)/,
  );
  // Counts only, per batch that closed any.
  assert.deepEqual(
    logged.filter((e) => e.pass === "closure").map((e) => e.rows),
    [2, 2, 1],
  );
});

test("before migration 120 the repair asks for no closure", async () => {
  const store = closureStore({ stale: 5, closures: false });
  const result = await backfillSearchText(store, { batch: 2 });
  assert.deepEqual(result, { backfilled: 0, repaired: 0, done: true });
  assert.ok(!store.sql.some((q) => q.text.includes("SET updated_at")));
  const ready = store.sql.filter((q) => q.text.includes("parts_built_at="));
  assert.equal(ready.length, 1);
  assert.doesNotMatch(ready[0].text, /closure_revision_id/);
});
