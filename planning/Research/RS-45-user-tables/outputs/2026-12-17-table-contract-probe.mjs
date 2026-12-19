// RS-45 probe: do the risky promises of a shared jsonb row store hold? (PostgreSQL 16, EMPTY throw-away database)
import pg from "pg"; import { performance } from "node:perf_hooks"; import assert from "node:assert/strict";
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 10 }); const q = (s, v) => pool.query(s, v);
const T = "00000000-0000-4000-8000-000000000001", out = {}; const ms = (n) => Math.round(n * 10) / 10;
const clock = async (f, n = 12) => { const t = []; for (let i = 0; i < n; i++) { const s = performance.now(); await f(i); t.push(performance.now() - s); } return ms(t.sort((a, b) => a - b)[n >> 1]); };
await q(`CREATE TABLE user_tables(id uuid PRIMARY KEY, change bigint NOT NULL DEFAULT 0);
CREATE TABLE user_rows(table_id uuid REFERENCES user_tables, id uuid DEFAULT gen_random_uuid(), position numeric NOT NULL, cells jsonb NOT NULL, version bigint NOT NULL DEFAULT 1, PRIMARY KEY(table_id,id));
CREATE TABLE user_row_changes(table_id uuid, change bigint, row_id uuid, before jsonb, after jsonb, PRIMARY KEY(table_id,change,row_id)); CREATE INDEX ON user_row_changes(table_id,row_id,change)`);
await q("INSERT INTO user_tables VALUES($1)", [T]);
// every write takes the table's next change number under the table's row lock, so change numbers commit in order
const NEXT = "n AS (UPDATE user_tables SET change=change+1 WHERE id=$1 RETURNING change)";
const insert = (pos, cells) => q(`WITH ${NEXT}, r AS (INSERT INTO user_rows(table_id,position,cells) SELECT $1,$2,$3 FROM n RETURNING id,cells) INSERT INTO user_row_changes SELECT $1,n.change,r.id,NULL,r.cells FROM n,r RETURNING row_id,change`, [T, pos, JSON.stringify(cells)]);
async function edit(row, patch) { const c = await pool.connect(); try { await c.query("BEGIN");
  const n = (await c.query("UPDATE user_tables SET change=change+1 WHERE id=$1 RETURNING change", [T])).rows[0].change;
  const b = (await c.query("SELECT cells FROM user_rows WHERE table_id=$1 AND id=$2", [T, row])).rows[0].cells;
  const a = (await c.query("UPDATE user_rows SET cells=cells||$3::jsonb,version=version+1 WHERE table_id=$1 AND id=$2 RETURNING cells", [T, row, JSON.stringify(patch)])).rows[0].cells;
  await c.query("INSERT INTO user_row_changes VALUES($1,$2,$3,$4,$5)", [T, n, row, b, a]); await c.query("COMMIT"); return n; } finally { c.release(); } }
const remove = (row) => q(`WITH ${NEXT}, d AS (DELETE FROM user_rows WHERE table_id=$1 AND id=$2 RETURNING id,cells) INSERT INTO user_row_changes SELECT $1,n.change,d.id,d.cells,NULL FROM n,d`, [T, row]);
const now = async () => (await q("SELECT change FROM user_tables WHERE id=$1", [T])).rows[0].change;

// 1. two people change different cells of one row at the same moment
const r0 = (await insert(0, { a: 1, b: 1 })).rows[0].row_id;
await Promise.all(Array.from({ length: 40 }, (_, i) => edit(r0, { ["k" + i]: i })));
const merged = (await q("SELECT cells FROM user_rows WHERE id=$1", [r0])).rows[0].cells;
assert.equal(Object.keys(merged).length, 42); out["40 people, 40 different cells of one row"] = "all 40 kept";

// 2. 500 answers from 20 people, with ordered change numbers
let next = 0; let s = performance.now(); const t = [];
await Promise.all(Array.from({ length: 20 }, async () => { while (next < 500) { const k = next++, b = performance.now(); await insert(k, { choice: k % 4 }); t.push(performance.now() - b); } }));
out["500 poll answers, 20 at once, ordered"] = { total_ms: ms(performance.now() - s), p95_ms: ms(t.sort((a, b) => a - b)[475]) };
const gaps = (await q("SELECT max(change)-count(DISTINCT change) g FROM user_row_changes WHERE table_id=$1", [T])).rows[0].g; assert.equal(Number(gaps), 0);

// 3. the table exactly as it was at change N, worked out from the log, no copies
await q(`WITH g AS (SELECT gen_random_uuid() id, g p, jsonb_build_object('name','row '||g,'n',g) c FROM generate_series(1,10000) g), ${NEXT}, i AS (INSERT INTO user_rows(table_id,id,position,cells) SELECT $1,id,p,c FROM g RETURNING id,cells) INSERT INTO user_row_changes SELECT $1,n.change,i.id,NULL,i.cells FROM n,i`, [T]);
const N = await now(); const live = async () => new Map((await q("SELECT id,cells FROM user_rows WHERE table_id=$1", [T])).rows.map((r) => [r.id, JSON.stringify(r.cells)]));
const before = await live(); const ids = [...before.keys()];
for (let i = 0; i < 1500; i++) await edit(ids[(i * 7) % 3000], { n: -i }); for (let i = 0; i < 200; i++) await remove(ids[4000 + i]); for (let i = 0; i < 200; i++) await insert(i, { late: i });
const ASOF = `WITH f AS (SELECT DISTINCT ON (row_id) row_id,before FROM user_row_changes WHERE table_id=$1 AND change>$2 ORDER BY row_id,change)
 SELECT r.id,r.cells FROM user_rows r WHERE r.table_id=$1 AND NOT EXISTS(SELECT 1 FROM f WHERE f.row_id=r.id) UNION ALL SELECT row_id,before FROM f WHERE before IS NOT NULL`;
await q("ANALYZE"); const then = new Map((await q(ASOF, [T, N])).rows.map((r) => [r.id, JSON.stringify(r.cells)]));
assert.equal(then.size, before.size); for (const [k, v] of before) assert.equal(then.get(k), v);
out["10,500 rows as they were 1,900 changes ago"] = { exact: true, p50_ms: await clock(() => q(ASOF, [T, N])) };

// 4. a number column in which someone typed text
await insert(1, { n: "about 12" });
out["sum with a plain cast"] = await q("SELECT sum((cells->>'n')::numeric) FROM user_rows WHERE table_id=$1", [T]).then(() => "ok", (e) => "whole query fails: " + e.code);
const GUARD = "SELECT sum(CASE WHEN jsonb_typeof(cells->$2)='number' THEN (cells->>$2)::numeric END) s, count(*) FILTER (WHERE cells ? $2 AND jsonb_typeof(cells->$2)<>'number') bad FROM user_rows WHERE table_id=$1";
const g = (await q(GUARD, [T, "n"])).rows[0]; assert.equal(g.bad, "1"); out["sum with a type guard"] = { bad_cells_reported: 1, p50_ms: await clock(() => q(GUARD, [T, "n"])) };

// 5. a column named like an attack: names are bound values, never SQL text
const evil = "x'; DROP TABLE user_rows; --"; await insert(2, { [evil]: 5 });
assert.equal((await q(GUARD, [T, evil])).rows[0].s, "5"); out["hostile column name"] = "treated as data";

// 6. freezing an approved version as one immutable file
out["freeze 10,000 rows as one file"] = { p50_ms: await clock(async () => JSON.stringify((await q("SELECT id,cells FROM user_rows WHERE table_id=$1 ORDER BY position,id", [T])).rows)) };
console.log(JSON.stringify(out, null, 1)); await pool.end();
