// A table imported a minute ago: PostgreSQL's statistics do not know it yet. Runs on the database of bench.mjs.
import { createRequire } from "node:module"; import { performance } from "node:perf_hooks";
const pg = createRequire(process.env.PGMOD ?? "/var/tmp/pgnode/")("pg");
const c = new pg.Client({ connectionString: process.env.DATABASE_URL, options: "-c jit=off" }); await c.connect(); const q = (s, v) => c.query(s, v);
const A = "00000000-0000-4000-9000-000000000001", B = "00000000-0000-4000-9000-000000000002";
await q("ALTER TABLE user_rows SET (autovacuum_enabled=off)"); await q("DELETE FROM user_rows WHERE table_id IN ($1,$2)", [A, B]); await q("INSERT INTO user_tables(id) VALUES($1),($2) ON CONFLICT DO NOTHING", [A, B]);
await q("INSERT INTO user_rows(table_id,id,position,cells) SELECT $1, md5('b'||g)::uuid, g, jsonb_build_object('name',md5(g::text)) FROM generate_series(1,5000) g", [B]);
await q("INSERT INTO user_rows(table_id,id,position,cells) SELECT $1, md5('a'||g)::uuid, g, jsonb_build_object('link',jsonb_build_array(md5('b'||(1+g%5000))::uuid)) FROM generate_series(1,10000) g", [A]);
const PLAIN = "SELECT r.id,t.cells->>'name' v FROM user_rows r LEFT JOIN user_rows t ON t.table_id=$2 AND t.id=(r.cells->'link'->>0)::uuid WHERE r.table_id=$1 ORDER BY v NULLS LAST,r.id LIMIT 100";
const CTE = "WITH t AS MATERIALIZED (SELECT id,cells->>'name' v FROM user_rows WHERE table_id=$2) SELECT r.id,t.v FROM user_rows r LEFT JOIN t ON t.id=(r.cells->'link'->>0)::uuid WHERE r.table_id=$1 ORDER BY t.v NULLS LAST,r.id LIMIT 100";
const run = async (n, s, pre = "", post = "") => { await q(pre || "SELECT 1"); await q("SET statement_timeout='60s'"); const t = []; for (let i = 0; i < 5; i++) { const b = performance.now(); try { await q(s, [A, B]); } catch (e) { t.push(Infinity); break; } t.push(performance.now() - b); if (b && t.at(-1) > 5000) break; }
  console.log(n.padEnd(66), Math.round(t.sort((a, b) => a - b)[t.length >> 1]), "ms", "| join:", (await q("EXPLAIN " + s, [A, B])).rows.map((r) => r["QUERY PLAN"]).filter((l) => /Join|Nested/.test(l)).map((l) => l.trim().replace(/^->\s*/, "").split(" ")[0] + " " + l.trim().replace(/^->\s*/, "").split(" ")[1]).join(",")); await q(post || "SELECT 1"); };
await run("fresh, plain join", PLAIN); await run("fresh, target read first (MATERIALIZED)", CTE);
await run("fresh, target first + enable_nestloop=off", CTE, "SET enable_nestloop=off", "RESET enable_nestloop"); await run("fresh, plain join + enable_nestloop=off", PLAIN, "SET enable_nestloop=off", "RESET enable_nestloop");
let s = performance.now(); await q("ANALYZE user_rows"); console.log("ANALYZE of the 1M-row store takes", Math.round(performance.now() - s), "ms");
await run("after ANALYZE, plain join", PLAIN); await run("after ANALYZE, target first", CTE);
await q("DELETE FROM user_rows WHERE table_id IN ($1,$2)", [A, B]); await q("ALTER TABLE user_rows RESET (autovacuum_enabled)"); await c.end();
