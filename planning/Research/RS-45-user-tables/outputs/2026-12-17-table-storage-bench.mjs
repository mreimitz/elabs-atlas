// RS-45 bench: where should tables that people define themselves live in Atlas's PostgreSQL?
//   A  one real table per user table   B  one shared row store, cells as jsonb
//   C  the whole table as one immutable revision per save (what every asset kind does today)
// Run: DATABASE_URL=postgresql://... node 2026-12-17-table-storage-bench.mjs   (an EMPTY throw-away database)
import pg from "pg";
import { performance } from "node:perf_hooks";
const TABLES = Number(process.env.TABLES ?? 5000), SMALL = 100, MID = [5000, 10000], BIG = 100000, MIDS = 50;
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 10 }); // Atlas: pool of 10
const q = (s, v) => pool.query(s, v);
const pick = (a, p) => a.sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))];
const ms = (n) => Math.round(n * 100) / 100;
async function time(f, n = 40) { const t = []; for (let i = -3; i < n; i++) { const s = performance.now(); await f(i); if (i >= 0) t.push(performance.now() - s); } return { p50: ms(pick(t, 0.5)), p95: ms(pick(t, 0.95)) }; }
const out = {};
const rowsOf = (i) => (i === 0 ? BIG : i <= MIDS ? MID[i % 2] : SMALL);
const id = (i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
const COLS = "md5(g::text) c1, (array['Open','Doing','Done','Blocked'])[1+g%4] c2, round((random()*10000)::numeric,2) c3, date '2026-01-01'+(g%365) c4, 'person '||(g%40) c5, g%2=0 c6, round((random()*100)::numeric,1) c7, left(md5((g*7)::text),20) c8";
const size = async (s) => Number((await q(s)).rows[0].b);

// --- B: shared row store
await q(`CREATE TABLE user_tables(id uuid PRIMARY KEY, columns jsonb NOT NULL, version bigint NOT NULL DEFAULT 1);
CREATE TABLE user_rows(table_id uuid NOT NULL REFERENCES user_tables, id uuid NOT NULL DEFAULT gen_random_uuid(), position numeric NOT NULL, cells jsonb NOT NULL, version bigint NOT NULL DEFAULT 1, PRIMARY KEY(table_id,id));
CREATE INDEX user_rows_order ON user_rows(table_id, position, id);
CREATE TABLE user_row_changes(table_id uuid NOT NULL, seq bigint GENERATED ALWAYS AS IDENTITY, row_id uuid NOT NULL, actor uuid, at timestamptz DEFAULT now(), before jsonb, after jsonb, PRIMARY KEY(table_id,seq))`);
let s = performance.now();
for (let i = 0; i < TABLES; i++) {
  await q("INSERT INTO user_tables VALUES($1,$2)", [id(i), JSON.stringify(Array.from({ length: 8 }, (_, k) => ({ key: `c${k + 1}`, type: "text" })))]);
  await q(`INSERT INTO user_rows(table_id,position,cells) SELECT $1,g,to_jsonb(x) FROM generate_series(1,${rowsOf(i)}) g, LATERAL (SELECT ${COLS}) x`, [id(i)]);
}
out.B_load_s = ms((performance.now() - s) / 1000);
await q("VACUUM ANALYZE user_rows");
out.rows = Number((await q("SELECT count(*) n FROM user_rows")).rows[0].n);
out.B_bytes = await size("SELECT pg_total_relation_size('user_rows') b");

// --- A: one real table each
const catalog = () => size("SELECT sum(pg_total_relation_size(oid)) b FROM pg_class WHERE relnamespace='pg_catalog'::regnamespace AND relkind='r'");
out.catalog_before = await catalog();
await q("CREATE SCHEMA ut"); s = performance.now();
for (let i = 0; i < TABLES; i++)
  await q(`CREATE TABLE ut.t${i}(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), position numeric NOT NULL, c1 text,c2 text,c3 numeric,c4 date,c5 text,c6 boolean,c7 numeric,c8 text, version bigint NOT NULL DEFAULT 1); CREATE INDEX ON ut.t${i}(position,id);
   INSERT INTO ut.t${i}(position,c1,c2,c3,c4,c5,c6,c7,c8) SELECT g, x.* FROM generate_series(1,${rowsOf(i)}) g, LATERAL (SELECT ${COLS}) x`);
out.A_load_s = ms((performance.now() - s) / 1000);
await q("CREATE TABLE a_changes(table_id int, seq bigint GENERATED ALWAYS AS IDENTITY, row_id uuid, before jsonb, after jsonb, PRIMARY KEY(table_id,seq))");
for (const i of [0, 1, 2]) await q(`VACUUM ANALYZE ut.t${i}`);
out.catalog_after = await catalog();
out.A_bytes = await size("SELECT sum(pg_total_relation_size(c.oid)) b FROM pg_class c WHERE relnamespace='ut'::regnamespace AND relkind='r'");

// --- C: whole table as a revision
await q(`CREATE TABLE docs(id uuid PRIMARY KEY, head uuid, version bigint NOT NULL DEFAULT 1); CREATE TABLE revs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), doc uuid NOT NULL, source bytea NOT NULL, at timestamptz DEFAULT now())`);
const csv = async (t) => (await q("SELECT cells FROM user_rows WHERE table_id=$1 ORDER BY position", [id(t)])).rows.map((r) => JSON.stringify(Object.values(r.cells))).join("\n");
const save = async (doc, text) => { const r = await q("INSERT INTO revs(doc,source) VALUES($1,$2) RETURNING id", [doc, Buffer.from(text)]); return r.rows[0].id; };

// --- the questions an asset asks
const cases = { "100 rows": 60, "10,000 rows": 1, "100,000 rows": 0 };
for (const [name, t] of Object.entries(cases)) {
  const r = (out[name] = {}), T = id(t);
  r.open_B = await time(() => q("SELECT id,version,cells FROM user_rows WHERE table_id=$1 ORDER BY position,id LIMIT 100", [T]));
  r.open_A = await time(() => q(`SELECT * FROM ut.t${t} ORDER BY position,id LIMIT 100`));
  r.filterSort_B = await time(() => q("SELECT id,cells FROM user_rows WHERE table_id=$1 AND cells->>'c2'='Open' AND (cells->>'c3')::numeric>5000 ORDER BY (cells->>'c3')::numeric DESC LIMIT 100", [T]), 20);
  r.filterSort_A = await time(() => q(`SELECT * FROM ut.t${t} WHERE c2='Open' AND c3>5000 ORDER BY c3 DESC LIMIT 100`), 20);
  r.group_B = await time(() => q("SELECT cells->>'c5' k,count(*),sum((cells->>'c3')::numeric) FROM user_rows WHERE table_id=$1 GROUP BY 1", [T]), 20);
  r.group_A = await time(() => q(`SELECT c5,count(*),sum(c3) FROM ut.t${t} GROUP BY 1`), 20);
  const ids = (await q("SELECT id FROM user_rows WHERE table_id=$1 LIMIT 60", [T])).rows, ida = (await q(`SELECT id FROM ut.t${t} LIMIT 60`)).rows;
  r.editCell_B = await time((i) => q(`WITH o AS (SELECT cells FROM user_rows WHERE table_id=$1 AND id=$2 FOR UPDATE), u AS (UPDATE user_rows SET cells=cells||$3::jsonb, version=version+1 WHERE table_id=$1 AND id=$2 RETURNING cells) INSERT INTO user_row_changes(table_id,row_id,before,after) SELECT $1,$2,o.cells,u.cells FROM o,u`, [T, ids[i + 3].id, '{"c3":42}']));
  r.editCell_A = await time((i) => q(`WITH u AS (UPDATE ut.t${t} SET c3=42, version=version+1 WHERE id=$1 RETURNING *) INSERT INTO a_changes(table_id,row_id,after) SELECT ${t},id,to_jsonb(u) FROM u`, [ida[i + 3].id]));
  const text = await csv(t), bytes = Buffer.byteLength(text);
  r.sourceKB = Math.round(bytes / 1024);
  r.editCell_C = await time(() => save(T, text), 15);
}
// every row into the server and worked out there
out.allRows_10k_to_js = await time(async () => { const r = await q("SELECT cells FROM user_rows WHERE table_id=$1", [id(1)]); return r.rows.filter((x) => x.cells.c2 === "Open").sort((a, b) => b.cells.c3 - a.cells.c3).slice(0, 100); }, 15);

// --- a poll: 500 answers from 20 people at once
async function crowd(one, n = 500, c = 20) { let next = 0, retries = 0; const s = performance.now(); const t = [];
  await Promise.all(Array.from({ length: c }, async () => { while (next < n) { const k = next++, b = performance.now(); retries += await one(k); t.push(performance.now() - b); } }));
  return { total_ms: ms(performance.now() - s), p95: ms(pick(t, 0.95)), retries }; }
const P = id(TABLES + 1); await q("INSERT INTO user_tables VALUES($1,'[]')", [P]);
out.poll_B = await crowd(async (k) => { await q("WITH r AS (INSERT INTO user_rows(table_id,position,cells) VALUES($1,$2,$3) RETURNING id,cells) INSERT INTO user_row_changes(table_id,row_id,after) SELECT $1,id,cells FROM r", [P, k, JSON.stringify({ choice: k % 4, comment: "text ".repeat(10) })]); return 0; });
out.poll_B_bytes = await size(`SELECT sum(pg_column_size(r.*)) b FROM user_rows r WHERE table_id='${P}'`) * 2;
await q("INSERT INTO docs(id) VALUES($1)", [P]); const h0 = await save(P, ""); await q("UPDATE docs SET head=$2 WHERE id=$1", [P, h0]);
out.poll_C = await crowd(async (k) => { for (let tries = 0; ; tries++) {
  const d = (await q("SELECT d.version,r.source FROM docs d JOIN revs r ON r.id=d.head WHERE d.id=$1", [P])).rows[0];
  const c = await pool.connect(); try { await c.query("BEGIN");
    const r = await c.query("INSERT INTO revs(doc,source) VALUES($1,$2) RETURNING id", [P, Buffer.concat([d.source, Buffer.from(JSON.stringify({ choice: k % 4, comment: "text ".repeat(10) }) + "\n")])]);
    const u = await c.query("UPDATE docs SET head=$2,version=version+1 WHERE id=$1 AND version=$3", [P, r.rows[0].id, d.version]);
    await c.query(u.rowCount ? "COMMIT" : "ROLLBACK"); if (u.rowCount) return tries; } finally { c.release(); } } });
out.poll_C_bytes = await size(`SELECT sum(octet_length(source)) b FROM revs WHERE doc='${P}'`);

// --- changing the shape while a report is open on the table
out.addColumn_B = await time((i) => q("UPDATE user_tables SET columns=columns||$2::jsonb, version=version+1 WHERE id=$1", [id(0), JSON.stringify({ key: `n${i}` })]), 10);
const reader = await pool.connect(); await reader.query("BEGIN"); await reader.query("SELECT count(*) FROM ut.t0");
const w = await pool.connect(); await w.query("SET lock_timeout='2s'");
out.addColumn_A_while_read = await w.query("ALTER TABLE ut.t0 ADD COLUMN n1 text").then(() => "ok", (e) => `refused after 2 s: ${e.code}`);
await reader.query("ROLLBACK"); s = performance.now(); await w.query("ALTER TABLE ut.t0 ALTER COLUMN c7 TYPE text"); out.changeType_A_ms = ms(performance.now() - s); reader.release(); w.release();

// --- memory of one long-lived connection after it has touched every table
const one = new pg.Client({ connectionString: process.env.DATABASE_URL }); await one.connect();
const mem = async () => Number((await one.query("SELECT sum(total_bytes) b FROM pg_backend_memory_contexts")).rows[0].b);
const m0 = await mem(); for (let i = 0; i < TABLES; i++) await one.query("SELECT cells FROM user_rows WHERE table_id=$1 ORDER BY position LIMIT 1", [id(i)]); const m1 = await mem();
for (let i = 0; i < TABLES; i++) await one.query(`SELECT * FROM ut.t${i} ORDER BY position LIMIT 1`); out.backendMB = { start: ms(m0 / 1e6), after_B: ms(m1 / 1e6), after_A: ms((await mem()) / 1e6) };
await one.end(); await pool.end();
console.log(JSON.stringify(out, null, 1));
