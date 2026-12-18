// What noticing costs with 5,000 tables. Runs on the database of bench.mjs (user_keys: one key column per table, 1M values).
import { createRequire } from "node:module"; import { performance } from "node:perf_hooks";
const pg = createRequire(process.env.PGMOD ?? "/var/tmp/pgnode/")("pg");
const c = new pg.Client({ connectionString: process.env.DATABASE_URL, options: "-c jit=off" }); await c.connect(); const q = (s, v) => c.query(s, v);
const r1 = (n) => Math.round(n * 10) / 10, pct = (a, p) => a.sort((x, y) => x - y)[Math.floor(a.length * p)];
const time = async (f, n = 30) => { const t = []; for (let i = -3; i < n; i++) { const s = performance.now(); await f(i); if (i >= 0) t.push(performance.now() - s); } return `${r1(pct(t, .5))} / ${r1(pct(t, .95))} ms`; };
let s = performance.now(); await q("DROP TABLE IF EXISTS key_values"); await q("CREATE TABLE key_values(h bigint NOT NULL, col int NOT NULL, row_id uuid NOT NULL)");
// 5,000 key columns; names differ per table, codes repeat in every table (the worst case: one value is a key in 5,000 tables)
await q("CREATE TABLE IF NOT EXISTS key_columns(id int PRIMARY KEY, table_id uuid NOT NULL, key text NOT NULL, n int)"); await q("TRUNCATE key_columns");
await q("INSERT INTO key_columns SELECT row_number() OVER (ORDER BY table_id)::int, table_id,'name',count(*) FROM user_rows GROUP BY table_id");
await q("INSERT INTO key_columns SELECT id+100000,table_id,'code',n FROM key_columns WHERE key='name'");
await q("INSERT INTO key_values SELECT hashtextextended(lower(r.cells->>k.key),0),k.id,r.id FROM key_columns k JOIN user_rows r ON r.table_id=k.table_id"); await q("CREATE INDEX key_values_h ON key_values(h,col)"); await q("CREATE INDEX key_values_row ON key_values(col,row_id)"); await q("VACUUM ANALYZE key_values"); await q("ANALYZE key_columns");
console.log("2 key columns on each of 5,000 tables:", (await q("SELECT count(*) n, round(pg_total_relation_size('key_values')/1e6) mb FROM key_values")).rows[0], r1((performance.now() - s) / 1000), "s to build");
const FIND = "SELECT v.col,count(DISTINCT v.h) n FROM key_values v JOIN key_columns k ON k.id=v.col WHERE v.h=ANY(SELECT hashtextextended(x,0) FROM unnest($1::text[]) x) AND k.table_id=ANY($2) GROUP BY 1 HAVING count(DISTINCT v.h)>=5 ORDER BY 2 DESC LIMIT 8";
const tables = (await q("SELECT id FROM user_tables")).rows.map((r) => r.id);
for (const [n, readable] of [["all 5,000 tables readable", tables], ["200 tables readable", tables.slice(0, 200)]]) {
  for (const k of [20, 200]) { const names = (await q("SELECT lower(cells->>'name') v FROM user_rows WHERE table_id=$1 LIMIT $2", [tables[2], k])).rows.map((r) => r.v), codes = (await q("SELECT lower(cells->>'code') v FROM user_rows WHERE table_id=$1 ORDER BY position LIMIT $2", [tables[2], k])).rows.map((r) => r.v);
    console.log(`${n}, ${k} pasted values, names: `, await time(() => q(FIND, [names, readable]))); console.log(`${n}, ${k} pasted values, each a key in 50 to 5,000 tables: `, await time(() => q(FIND, [codes, readable]), 8)); } }
const all = (await q("SELECT lower(cells->>'name') v FROM user_rows WHERE table_id=$1", [tables[2]])).rows.map((r) => r.v);
console.log("then check all 5,000 values against one candidate:", await time(() => q("SELECT count(*) FROM key_values v WHERE v.col=3 AND v.h=ANY(SELECT hashtextextended(x,0) FROM unnest($1::text[]) x)", [all])));
await c.end();
