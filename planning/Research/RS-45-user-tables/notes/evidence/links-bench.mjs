// Links, lookups, rollups on the shared jsonb row store. PG16, EMPTY throw-away database.
// Run: NODE_PATH=... DATABASE_URL=postgresql://... node bench.mjs
import { createRequire } from "node:module"; import { performance } from "node:perf_hooks";
const pg = createRequire(process.env.PGMOD ?? "/var/tmp/pgnode/")("pg");
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 10, options: process.env.JIT ? undefined : "-c jit=off" }); // jit=off: see report, the planner guesses 2.6M rows where there are 100k
const q = (s, v) => pool.query(s, v);
const r1 = (n) => Math.round(n * 10) / 10;
const pct = (a, p) => a.sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))];
async function time(f, n = 40) { const t = []; let last; for (let i = -4; i < n; i++) { const s = performance.now(); last = await f(i); if (i >= 0) t.push(performance.now() - s); } return `${r1(pct(t, .5))} / ${r1(pct(t, .95))}`; }
const out = {}; const say = (k, v) => { out[k] = v; console.log(k.padEnd(78), typeof v === "string" ? v : JSON.stringify(v)); };
const T = (i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
const ORD = 0, CON = 1, CUS = 2, REG = 3, HOT = 4, TABLES = Number(process.env.TABLES ?? 5000);
const size = (i) => (i === ORD ? 100000 : i === CON ? 10000 : i === CUS ? 5000 : i === REG ? 50 : i === HOT ? 10000 : i < 55 ? (i % 2 ? 5000 : 10000) : 100);
const rid = (t, g) => `md5('${t}-'||${g})::uuid`;

if (!process.env.SKIP_LOAD) {
await q(`CREATE TABLE user_tables(id uuid PRIMARY KEY, change bigint NOT NULL DEFAULT 0);
CREATE TABLE user_rows(table_id uuid NOT NULL REFERENCES user_tables, id uuid NOT NULL, position numeric NOT NULL, cells jsonb NOT NULL, version bigint NOT NULL DEFAULT 1, PRIMARY KEY(table_id,id));
CREATE INDEX user_rows_order ON user_rows(table_id,position,id);
CREATE TABLE user_row_changes(table_id uuid NOT NULL, change bigint NOT NULL, row_id uuid NOT NULL, before jsonb, after jsonb, PRIMARY KEY(table_id,change,row_id));
CREATE INDEX ON user_row_changes(table_id,row_id,change);
CREATE TABLE user_link_columns(id int PRIMARY KEY, source_table uuid NOT NULL, key text NOT NULL, target_table uuid NOT NULL, UNIQUE(source_table,key));
CREATE TABLE user_links(link int NOT NULL, source_row uuid NOT NULL, target_row uuid NOT NULL, PRIMARY KEY(link,source_row,target_row));
CREATE TABLE user_keys(table_id uuid NOT NULL, key text NOT NULL, norm text NOT NULL, row_id uuid NOT NULL, PRIMARY KEY(table_id,key,row_id))`);
let s = performance.now();
const target = (i) => (i === ORD || i === CON || i === HOT ? CUS : i === CUS ? REG : i === REG ? null : 5 + ((i - 4) % (TABLES - 5)));
for (let i = 0; i < TABLES; i++) {
  await q("INSERT INTO user_tables(id) VALUES($1)", [T(i)]);
  const t = target(i), n = size(i);
  const link = t === null ? "'{}'::jsonb" : i === HOT ? `jsonb_build_object('link', jsonb_build_array(${rid(t, 1)}))`
    : `jsonb_build_object('link', jsonb_build_array(md5('${t}-'||(1+(g::bigint*7919)%${size(t)}))::uuid))`;
  await q(`INSERT INTO user_rows(table_id,id,position,cells) SELECT $1, ${rid(i, "g")}, g, jsonb_build_object('name', left(md5('${i}n'||g),12),'status',(array['Open','Doing','Done','Blocked'])[1+g%4],'amount',round(((g*7919)%100000/10.0)::numeric,1),'date',(date '2026-01-01'+(g%365))::text,'person','person '||(g%40),'code','K-'||(10000+g),'ok',g%2=0,'note',left(md5((g*7)::text),20)) || ${link} FROM generate_series(1,${n}) g`, [T(i)]);
  if (t !== null) await q("INSERT INTO user_link_columns VALUES($1,$2,'link',$3)", [i, T(i), T(t)]);
}
await q(`INSERT INTO user_links SELECT c.id, r.id, (x)::uuid FROM user_link_columns c JOIN user_rows r ON r.table_id=c.source_table CROSS JOIN LATERAL jsonb_array_elements_text(r.cells->c.key) x`);
await q("CREATE INDEX user_links_back ON user_links(link,target_row,source_row)");
await q("INSERT INTO user_keys SELECT table_id,'code',lower(cells->>'code'),id FROM user_rows"); await q("CREATE INDEX user_keys_norm ON user_keys(table_id,key,norm)");
await q("VACUUM ANALYZE"); say("load seconds", r1((performance.now() - s) / 1000));
}
say("rows / links", (await q("SELECT (SELECT count(*) FROM user_rows) r,(SELECT count(*) FROM user_links) l")).rows[0]);
say("size MB rows+indexes / links+indexes / keys+indexes", (await q("SELECT round(pg_total_relation_size('user_rows')/1e6) r, round(pg_total_relation_size('user_links')/1e6) l, round(pg_total_relation_size('user_keys')/1e6) k")).rows[0]);
const NUM = (a, k) => `CASE WHEN jsonb_typeof(${a}.cells->'${k}')='number' THEN (${a}.cells->>'${k}')::numeric END`;

// ------------ A. read time
console.log("\nA. worked out when read, p50 / p95 ms");
const page = (t, off = 0) => q("SELECT id,cells FROM user_rows WHERE table_id=$1 ORDER BY position,id LIMIT 100 OFFSET $2", [T(t), off]);
const fetchRows = (t, ids) => q("SELECT id,cells FROM user_rows WHERE table_id=$1 AND id=ANY($2)", [T(t), ids]);
const ids = (rows) => [...new Set(rows.flatMap((r) => r.cells.link ?? []))];
say("page of 100, no lookup (10k table)", await time(() => page(CON)));
say("page of 100 + lookups through 1 link (2 statements)", await time(async () => { const p = await page(CON); await fetchRows(CUS, ids(p.rows)); }));
say("page of 100 + chain of 2 (3 statements)", await time(async () => { const p = await page(CON); const c = await fetchRows(CUS, ids(p.rows)); await fetchRows(REG, ids(c.rows)); }));
say("page of 100 of the 100k table + chain of 2", await time(async () => { const p = await page(ORD); const c = await fetchRows(CUS, ids(p.rows)); await fetchRows(REG, ids(c.rows)); }));
const ROLL = `SELECT l.target_row, count(*) n, sum(${NUM("r", "amount")}) s FROM user_links l JOIN user_rows r ON r.table_id=$1 AND r.id=l.source_row WHERE l.link=$2 AND l.target_row=ANY($3) GROUP BY 1`;
say("page of 100 customers + rollup (sum,count) over 100k orders", await time(async () => { const p = await page(CUS); await q(ROLL, [T(ORD), ORD, p.rows.map((r) => r.id)]); }));


const OWN = `SELECT r.id,r.cells FROM user_rows r WHERE r.table_id=$1 ORDER BY r.cells->>'name', r.id LIMIT 100 OFFSET $2`;
const JOIN = `WITH t AS MATERIALIZED (SELECT id, cells->>'name' v FROM user_rows WHERE table_id=$2)
 SELECT r.id,r.cells,t.v FROM user_rows r LEFT JOIN t ON t.id=(r.cells->'link'->>0)::uuid WHERE r.table_id=$1 ORDER BY t.v NULLS LAST, r.id LIMIT 100 OFFSET $3`;
const FIRST = `SELECT r.id,r.cells,t.v FROM (SELECT id, cells->>'name' v FROM user_rows WHERE table_id=$2 ORDER BY 2,1) t
 CROSS JOIN LATERAL (SELECT r.id,r.cells FROM user_links l JOIN user_rows r ON r.table_id=$1 AND r.id=l.source_row WHERE l.link=$3 AND l.target_row=t.id ORDER BY r.id) r LIMIT 100 OFFSET $4`;
// the link index alone orders the row ids, then 100 rows are fetched
const IDS = `WITH t AS MATERIALIZED (SELECT id, cells->>'name' v FROM user_rows WHERE table_id=$1)
 SELECT l.source_row id,t.v FROM user_links l LEFT JOIN t ON t.id=l.target_row WHERE l.link=$2 ORDER BY t.v NULLS LAST,l.source_row LIMIT 100 OFFSET $3`;
const viaIds = async (t, off) => { const p = (await q(IDS, [T(CUS), t, off])).rows; return fetchRows(t, p.map((r) => r.id)); };
// only (value, row id) is sorted; the 100 rows come afterwards
const NARROW = `WITH t AS MATERIALIZED (SELECT id, cells->>'name' v FROM user_rows WHERE table_id=$2)
 SELECT r.id FROM user_rows r LEFT JOIN t ON t.id=(r.cells->'link'->>0)::uuid WHERE r.table_id=$1 ORDER BY t.v NULLS LAST, r.id LIMIT 100 OFFSET $3`;
const narrow = async (t, off) => fetchRows(t, (await q(NARROW, [T(t), T(CUS), off])).rows.map((r) => r.id));
for (const [n, t] of [["10k", CON], ["100k", ORD]]) {
  const N = t === ORD ? 12 : 30, mid = size(t) / 2;
  say(`${n}: sort by OWN cell, page 1`, await time(() => q(OWN, [T(t), 0]), N));
  say(`${n}: sort by looked-up, JOIN rows, page 1`, await time(() => q(JOIN, [T(t), T(CUS), 0]), N));
  say(`${n}: sort by looked-up, JOIN rows, middle page`, await time(() => q(JOIN, [T(t), T(CUS), mid]), N));
  say(`${n}: sort by looked-up, JOIN narrow then 100 rows, page 1`, await time(() => narrow(t, 0), N));
  say(`${n}: sort by looked-up, JOIN narrow then 100 rows, middle page`, await time(() => narrow(t, mid), N));
  say(`${n}: sort by looked-up, LINK INDEX then 100 rows, page 1`, await time(() => viaIds(t, 0), N));
  say(`${n}: sort by looked-up, LINK INDEX then 100 rows, middle page`, await time(() => viaIds(t, mid), N));
  say(`${n}: sort by looked-up, TARGET FIRST, page 1`, await time(() => q(FIRST, [T(t), T(CUS), t, 0]), N));
  say(`${n}: sort by looked-up, TARGET FIRST, middle page`, await time(() => q(FIRST, [T(t), T(CUS), t, mid]), N));
  say(`${n}: filter looked-up status='Open' AND own amount>5000, sort looked-up name, total count`, await time(() => q(
    `WITH t AS MATERIALIZED (SELECT id, cells->>'name' v FROM user_rows WHERE table_id=$2 AND cells->>'status'='Open')
     SELECT r.id,r.cells,t.v,count(*) OVER () n FROM t JOIN user_rows r ON t.id=(r.cells->'link'->>0)::uuid WHERE r.table_id=$1 AND ${NUM("r", "amount")}>5000 ORDER BY t.v,r.id LIMIT 100`, [T(t), T(CUS)]), N));
  say(`${n}: sort by a value TWO links away, page 1`, await time(() => q(
    `WITH g AS MATERIALIZED (SELECT id,cells->>'name' v FROM user_rows WHERE table_id=$3), t AS MATERIALIZED (SELECT c.id,g.v FROM user_rows c LEFT JOIN g ON g.id=(c.cells->'link'->>0)::uuid WHERE c.table_id=$2)
     SELECT r.id,r.cells,t.v FROM user_rows r LEFT JOIN t ON t.id=(r.cells->'link'->>0)::uuid WHERE r.table_id=$1 ORDER BY t.v NULLS LAST,r.id LIMIT 100`, [T(t), T(CUS), T(REG)]), N));
  say(`${n}: chart: sum(amount) by the value two links away`, await time(() => q(
    `WITH g AS MATERIALIZED (SELECT id,cells->>'name' v FROM user_rows WHERE table_id=$3), t AS MATERIALIZED (SELECT c.id,g.v FROM user_rows c LEFT JOIN g ON g.id=(c.cells->'link'->>0)::uuid WHERE c.table_id=$2)
     SELECT t.v,sum(${NUM("r", "amount")}),count(*) FROM user_rows r LEFT JOIN t ON t.id=(r.cells->'link'->>0)::uuid WHERE r.table_id=$1 GROUP BY 1`, [T(t), T(CUS), T(REG)]), N));
}
const SORTROLL = `WITH a AS MATERIALIZED (SELECT (r.cells->'link'->>0)::uuid k,count(*) n,sum(${NUM("r", "amount")}) s FROM user_rows r WHERE r.table_id=$2 GROUP BY 1)
 SELECT c.id,c.cells,a.n,a.s FROM user_rows c LEFT JOIN a ON a.k=c.id WHERE c.table_id=$1 ORDER BY a.s DESC NULLS LAST,c.id LIMIT 100`;
say("5k customers sorted BY a rollup over 100k orders", await time(() => q(SORTROLL, [T(CUS), T(ORD)]), 12));
say("same, the 100k rows joined through user_links instead of the cell", await time(() => q(`WITH a AS MATERIALIZED (SELECT l.target_row k,count(*) n,sum(${NUM("r", "amount")}) s FROM user_links l JOIN user_rows r ON r.table_id=$2 AND r.id=l.source_row WHERE l.link=$3 GROUP BY 1)
 SELECT c.id,c.cells,a.n,a.s FROM user_rows c LEFT JOIN a ON a.k=c.id WHERE c.table_id=$1 ORDER BY a.s DESC NULLS LAST,c.id LIMIT 100`, [T(CUS), T(ORD), ORD]), 8));
// matched by value: no stored link, through the key index (own cell 'code' = key 'code' of the 5k table)
const VAL = `SELECT r.id,r.cells,m.n,k.cells->>'name' v FROM (SELECT id,cells,position FROM user_rows WHERE table_id=$1 ORDER BY position,id LIMIT 100) r
 LEFT JOIN LATERAL (SELECT count(*) n, min(row_id::text)::uuid row_id FROM user_keys k WHERE k.table_id=$2 AND k.key='code' AND k.norm=lower(r.cells->>'code')) m ON true
 LEFT JOIN user_rows k ON k.table_id=$2 AND k.id=m.row_id AND m.n=1 ORDER BY r.position`;
say("match by value: page of 100", await time(() => q(VAL, [T(CON), T(CUS)])));
say("match by value: sort 10k by the looked-up value", await time(() => q(`WITH t AS MATERIALIZED (SELECT k.norm, min(u.cells->>'name') v, count(*) n FROM user_keys k JOIN user_rows u ON u.table_id=$2 AND u.id=k.row_id WHERE k.table_id=$2 AND k.key='code' GROUP BY 1)
 SELECT r.id,r.cells,t.v FROM user_rows r LEFT JOIN t ON t.n=1 AND t.norm=lower(r.cells->>'code') WHERE r.table_id=$1 ORDER BY t.v NULLS LAST,r.id LIMIT 100`, [T(CON), T(CUS)]), 20));

const many = async (f, n = 60, c = 10) => { const t = []; let k = 0; const s = performance.now(); await Promise.all(Array.from({ length: c }, async () => { while (k++ < n) { const b = performance.now(); await f(); t.push(performance.now() - b); } })); return `${r1(pct(t, .5))} / ${r1(pct(t, .95))}, ${r1(n / ((performance.now() - s) / 1000))} per second`; };
say("10 people at once: page + chain of 2", await many(async () => { const p = await page(CON); const c = await fetchRows(CUS, ids(p.rows)); await fetchRows(REG, ids(c.rows)); }, 400));
say("10 people at once: sort 10k by looked-up value (narrow)", await many(() => narrow(CON, 0), 150));

// ------------ B. one cell of a target row changes and 10,000 rows look at it
console.log("\nB. fan-out: 10,000 rows look at one target row");
const hot = (await q("SELECT target_row id FROM user_links WHERE link=$1 LIMIT 1", [HOT])).rows[0].id;
async function tx(f) { const c = await pool.connect(); try { await c.query("BEGIN"); const r = await f(c); await c.query("COMMIT"); return r; } catch (e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); } }
const edit = (t, row, patch) => tx(async (c) => {
  const n = (await c.query("UPDATE user_tables SET change=change+1 WHERE id=$1 RETURNING change", [T(t)])).rows[0].change;
  const b = (await c.query("SELECT cells FROM user_rows WHERE table_id=$1 AND id=$2", [T(t), row])).rows[0].cells;
  const a = (await c.query("UPDATE user_rows SET cells=cells||$3::jsonb,version=version+1 WHERE table_id=$1 AND id=$2 RETURNING cells", [T(t), row, JSON.stringify(patch)])).rows[0].cells;
  await c.query("INSERT INTO user_row_changes VALUES($1,$2,$3,$4,$5)", [T(t), n, row, b, a]); });
const wal = async (f) => { const a = (await q("SELECT pg_current_wal_lsn() l")).rows[0].l; await f(); return Number((await q("SELECT pg_wal_lsn_diff(pg_current_wal_lsn(),$1) b", [a])).rows[0].b); };
say("rollup (sum,count) of ONE target with 10k linked rows", await time(() => q(ROLL, [T(HOT), HOT, [hot]]), 20));
say("read time: change the target cell (nothing else to do)", await time((i) => edit(CUS, hot, { name: "N" + i })));
say("find the 10k rows / the tables that look at it (link index)", await time(() => q("SELECT c.source_table,count(*) FROM user_link_columns c JOIN user_links l ON l.link=c.id AND l.target_row=$2 WHERE c.target_table=$1 GROUP BY 1", [T(CUS), hot]), 20));
const FAN = "UPDATE user_rows r SET cells=r.cells||jsonb_build_object('_name',$3::text) FROM user_links l WHERE l.link=$2 AND l.target_row=$4 AND r.table_id=$1 AND r.id=l.source_row";
say("cached in the row: rewrite 10k rows", await time((i) => q(FAN, [T(HOT), HOT, "N" + i, hot]), 8));
say("  WAL MB per change", r1(await wal(() => q(FAN, [T(HOT), HOT, "Nx", hot])) / 1e6));
say("  read time, WAL MB per change", Math.round(await wal(() => edit(CUS, hot, { name: "z" })) / 1e3) / 1e3);
await q("CREATE TABLE IF NOT EXISTS user_computed(table_id uuid, key text, row_id uuid, value jsonb, PRIMARY KEY(table_id,key,row_id))");
await q("INSERT INTO user_computed SELECT $1,'_name',id,'\"a\"' FROM user_rows WHERE table_id=$1 ON CONFLICT DO NOTHING", [T(HOT)]);
await q("CREATE INDEX IF NOT EXISTS user_computed_v ON user_computed(table_id,key,(value #>> '{}'))"); await q("ANALYZE user_computed");
say("cached beside the row (own table, index for sorting): rewrite 10k", await time((i) => q("UPDATE user_computed u SET value=to_jsonb($3::text) FROM user_links l WHERE l.link=$2 AND l.target_row=$4 AND u.table_id=$1 AND u.key='_name' AND u.row_id=l.source_row", [T(HOT), HOT, "N" + i, hot]), 8));
say("  and then: sort 10k by that cache, page 1", await time(() => q("SELECT r.id,r.cells FROM (SELECT row_id FROM user_computed WHERE table_id=$1 AND key='_name' ORDER BY value #>> '{}' LIMIT 100) u JOIN user_rows r ON r.table_id=$1 AND r.id=u.row_id", [T(HOT)]), 20));
// people typing in the same table while the cache is rewritten (logged like any change, so it takes the table's counter)
const hotRows = (await q("SELECT id FROM user_rows WHERE table_id=$1 LIMIT 400", [T(HOT)])).rows.map((r) => r.id);
async function crowd(withFan) { const t = []; let k = 0, stop = false; const people = Array.from({ length: 8 }, async () => { while (!stop) { const s = performance.now(); await edit(HOT, hotRows[k++ % 400], { note: "x" + k }); t.push(performance.now() - s); await new Promise((r) => setTimeout(r, 20)); } });
  for (let i = 0; i < 5; i++) { if (withFan) await tx(async (c) => { await c.query("UPDATE user_tables SET change=change+1 WHERE id=$1", [T(HOT)]); await c.query(FAN, [T(HOT), HOT, "c" + i, hot]); }); await new Promise((r) => setTimeout(r, 200)); }
  stop = true; await Promise.all(people); return `${r1(pct(t, .5))} / ${r1(pct(t, .95))} / max ${r1(Math.max(...t))}`; }
say("8 people typing, nothing cached: one edit p50/p95/max", await crowd(false));
say("8 people typing while the 10k cache is rewritten: one edit", await crowd(true));

// ------------ C. write cost of links
console.log("\nC. writing links");
const cust = (await q("SELECT id FROM user_rows WHERE table_id=$1 LIMIT 200", [T(CUS)])).rows.map((r) => r.id), con = (await q("SELECT id FROM user_rows WHERE table_id=$1 LIMIT 200", [T(CON)])).rows.map((r) => r.id);
say("change a plain cell", await time((i) => edit(CON, con[i + 4], { amount: i })));
say("change a link cell (cell + link index + log)", await time((i) => tx(async (c) => {
  const row = con[i + 60], to = cust[i + 4], n = (await c.query("UPDATE user_tables SET change=change+1 WHERE id=$1 RETURNING change", [T(CON)])).rows[0].change;
  const ok = (await c.query("SELECT count(*)::int n FROM user_rows WHERE table_id=$1 AND id=ANY($2)", [T(CUS), [to]])).rows[0].n; if (ok !== 1) throw Error("target");
  const b = (await c.query("SELECT cells FROM user_rows WHERE table_id=$1 AND id=$2", [T(CON), row])).rows[0].cells;
  const a = (await c.query("UPDATE user_rows SET cells=cells||$3::jsonb,version=version+1 WHERE table_id=$1 AND id=$2 RETURNING cells", [T(CON), row, JSON.stringify({ link: [to] })])).rows[0].cells;
  await c.query("INSERT INTO user_row_changes VALUES($1,$2,$3,$4,$5)", [T(CON), n, row, b, a]);
  await c.query("DELETE FROM user_links WHERE link=$1 AND source_row=$2", [CON, row]); await c.query("INSERT INTO user_links SELECT $1,$2,unnest($3::uuid[])", [CON, row, [to]]); })));
say("turn a 5,000-row text column into links (exact match, all in one transaction)", await time(() => tx(async (c) => {
  await c.query("CREATE TEMP TABLE m ON COMMIT DROP AS SELECT r.id,min(k.row_id::text)::uuid t,count(*) n FROM user_rows r JOIN user_keys k ON k.table_id=$2 AND k.key='code' AND k.norm=lower(r.cells->>'code') WHERE r.table_id=$1 GROUP BY 1", [T(5), T(CUS)]); await c.query("ANALYZE m");
  const n = (await c.query("UPDATE user_tables SET change=change+1 WHERE id=$1 RETURNING change", [T(5)])).rows[0].change;
  await c.query("WITH o AS (SELECT r.id,r.cells FROM user_rows r JOIN m USING(id) WHERE table_id=$1 AND n=1), u AS (UPDATE user_rows r SET cells=r.cells||jsonb_build_object('l2',jsonb_build_array(m.t)),version=version+1 FROM m WHERE r.table_id=$1 AND r.id=m.id AND m.n=1 RETURNING r.id,r.cells) INSERT INTO user_row_changes SELECT $1,$2,o.id,o.cells,u.cells FROM o JOIN u USING(id)", [T(5), n]);
  await c.query("DELETE FROM user_links WHERE link=999999"); await c.query("INSERT INTO user_links SELECT 999999,id,t FROM m WHERE n=1"); }), 4));
await pool.end();
