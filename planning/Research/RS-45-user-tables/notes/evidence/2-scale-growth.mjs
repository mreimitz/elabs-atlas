// Agent 2, parts 4, 6, 8: growth of one shared jsonb row table. Rows of different tables are written INTERLEAVED, as
// real use does, next to the earlier benchmark's best case (each table written in one go).
// Run: DB=postgres://bench@127.0.0.1:5542/postgres N=1000000 LAYOUT=mixed|packed|hash node 2-scale-growth.mjs
import { createRequire } from "node:module"; const pg = createRequire("./package.json")("pg");
const N = Number(process.env.N ?? 1e6), L = process.env.LAYOUT ?? "mixed", name = `grow_${L}_${N}`;
const admin = new pg.Client({ connectionString: process.env.DB }); await admin.connect();
await admin.query(`DROP DATABASE IF EXISTS ${name}`); await admin.query(`CREATE DATABASE ${name}`);
const u = new URL(process.env.DB); u.pathname = "/" + name; const db = new pg.Client({ connectionString: u.href }); await db.connect(); const q = (s, v) => db.query(s, v);
const r1 = (x) => Math.round(x * 10) / 10, out = { layout: L, rows: N };
const time = async (f, n = 9) => { const t = []; for (let i = 0; i < n; i++) { const s = performance.now(); await f(i); t.push(performance.now() - s); } const first = t[0]; t.sort((a, b) => a - b); return { first: r1(first), p50: r1(t[n >> 1]) }; };
// tables: 0 = 100,000 rows; 1..10 = 10,000 rows; the rest 100 rows each
await q(`CREATE FUNCTION tid(i bigint) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5('t'||i)::uuid $$;
CREATE TABLE user_rows(table_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(), position numeric NOT NULL, cells jsonb NOT NULL, version bigint NOT NULL DEFAULT 1) ${L === "hash" ? "PARTITION BY HASH(table_id)" : "WITH (fillfactor=85)"}`);
if (L === "hash") for (let i = 0; i < 32; i++) await q(`CREATE TABLE user_rows_${i} PARTITION OF user_rows FOR VALUES WITH (MODULUS 32, REMAINDER ${i}) WITH (fillfactor=85)`);
await q(`CREATE UNLOGGED TABLE src AS SELECT CASE WHEN g<100000 THEN 0 WHEN g<200000 THEN 1+(g-100000)/10000 ELSE 11+(g-200000)/100 END::bigint t, g FROM generate_series(0,${N - 1}) g`);
let s = performance.now();
await q(`SET work_mem='256MB'`); await q(`INSERT INTO user_rows(table_id,id,position,cells) SELECT tid(t),gen_random_uuid(),g,jsonb_build_object('c1',md5(g::text),'c2',(array['Open','Doing','Done','Blocked'])[1+g%4],'c3',(g::bigint*7919)%100000,'c4',date '2026-01-01'+(g%365)::int,'c5','person '||(g%40),'c6',g%2=0,'c7',(g%1000)/10.0,'c8',left(md5((g::bigint*7)::text),20)) FROM src ${L === "packed" ? "ORDER BY g" : "ORDER BY hashint8(g)"}`);
await q(`ALTER TABLE user_rows ADD PRIMARY KEY(table_id,id)`); await q(`CREATE INDEX user_rows_order ON user_rows(table_id,position,id)`); await q("DROP TABLE src"); await q("RESET work_mem"); await q("VACUUM ANALYZE user_rows"); out.load_s = r1((performance.now() - s) / 1000);
const size = async () => Number((await q(`SELECT sum(pg_total_relation_size(oid)) b FROM pg_class WHERE relname LIKE 'user_rows%' AND relkind='r'`)).rows[0].b); out.GB = r1((await size("user_rows")) / 1e8) / 10; out.bytesPerRow = Math.round((await size("user_rows")) / N);
const T = async (i) => (await q("SELECT tid($1) t", [i])).rows[0].t; const big = await T(0), mid = await T(1);
// cold: empty both PostgreSQL's and the machine's cache is not possible here for the machine; shared buffers are reset by the runner between layouts
const smalls = []; for (let i = 0; i < 60; i++) smalls.push(await T(11 + ((i * 7919) % Math.max(1, (N - 200000) / 100 | 0))));
const buf = async (sql, v) => { const p = (await q("EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) " + sql, v)).rows[0]["QUERY PLAN"][0].Plan; return { pages: p["Shared Hit Blocks"] + p["Shared Read Blocks"], node: p.Plans?.[0]?.["Node Type"] ?? p["Node Type"] }; };
const OPEN = "SELECT id,version,cells FROM user_rows WHERE table_id=$1 ORDER BY position,id LIMIT 100";
const FS = "SELECT id,cells FROM user_rows WHERE table_id=$1 AND cells->>'c2'='Open' AND CASE WHEN jsonb_typeof(cells->'c3')='number' THEN (cells->>'c3')::numeric END>50000 ORDER BY CASE WHEN jsonb_typeof(cells->'c3')='number' THEN (cells->>'c3')::numeric END DESC,id LIMIT 100";
const GR = "SELECT cells->>'c5' k,count(*),sum(CASE WHEN jsonb_typeof(cells->'c3')='number' THEN (cells->>'c3')::numeric END) FROM user_rows WHERE table_id=$1 GROUP BY 1";
out.open_small = { ...(await time((i) => q(OPEN, [smalls[i]]), 60)), ...(await buf(OPEN, [smalls[0]])) };
out.open_big = { ...(await time(() => q(OPEN, [big]))), ...(await buf(OPEN, [big])) };
for (const [k, t] of [["10k", mid], ["100k", big]]) { out["filter+sort " + k] = { ...(await time(() => q(FS, [t]))), ...(await buf(FS, [t])) }; out["group " + k] = await time(() => q(GR, [t])); }
out["contains text 100k"] = await time(() => q("SELECT id FROM user_rows WHERE table_id=$1 AND cells->>'c8' ILIKE '%abc%' LIMIT 100", [big]));
// what would a per-table index buy, and cost
if (process.env.IDX) { s = performance.now(); await q(`CREATE INDEX part_c3 ON user_rows((CASE WHEN jsonb_typeof(cells->'c3')='number' THEN (cells->>'c3')::numeric END) DESC, id) WHERE table_id='${big}'`); out["per-table index build ms"] = r1(performance.now() - s); await q("ANALYZE user_rows"); out["sort+filter with it"] = { ...(await time(() => q(FS.replace("$1", `'${big}'`)))) }; await q("DROP INDEX part_c3");
  s = performance.now(); await q("CREATE INDEX gin_cells ON user_rows USING gin(cells jsonb_path_ops)"); out["GIN build s"] = r1((performance.now() - s) / 1000); out["GIN GB"] = r1(Number((await q("SELECT pg_relation_size('gin_cells') b")).rows[0].b) / 1e8) / 10; await q("ANALYZE user_rows"); out["one value with GIN 100k"] = await time(() => q("SELECT id FROM user_rows WHERE table_id=$1 AND cells @> '{\"c2\":\"Open\",\"c5\":\"person 4\"}'", [big]));
  const ids = (await q("SELECT id FROM user_rows WHERE table_id=$1 LIMIT 3000", [big])).rows; const churn = async () => { const a = performance.now(); for (let i = 0; i < 3000; i++) await q("UPDATE user_rows SET cells=cells||$3::jsonb WHERE table_id=$1 AND id=$2", [big, ids[i].id, `{"c3":${i}}`]); return r1((performance.now() - a) / 3000 * 100) / 100; };
  out["edit ms with GIN"] = await churn(); await q("DROP INDEX gin_cells"); out["edit ms without"] = await churn(); }
if (L === "hash") { const part = (await q("SELECT DISTINCT tableoid::regclass::text p FROM user_rows WHERE table_id=$1", [big])).rows[0].p; const idx = (await q("SELECT indexrelid::regclass::text i FROM pg_index WHERE indrelid=$1::regclass AND NOT indisprimary", [part])).rows[0].i; s = performance.now(); await q(`CLUSTER ${part} USING ${idx}`); out["CLUSTER one partition ms (locks 1/32 of tables)"] = r1(performance.now() - s); await q("ANALYZE " + part); out["filter+sort 100k after CLUSTER"] = { ...(await time(() => q(FS, [big]))), ...(await buf(FS, [big])) }; }
console.log(JSON.stringify(out)); await db.end(); await admin.end();
