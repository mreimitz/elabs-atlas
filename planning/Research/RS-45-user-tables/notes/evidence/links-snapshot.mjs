// One point in time over several tables; copies; cycles. Own EMPTY database. PG16.
import { createRequire } from "node:module"; import { performance } from "node:perf_hooks"; import assert from "node:assert/strict";
const pg = createRequire(process.env.PGMOD ?? "/var/tmp/pgnode/")("pg");
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 10, options: "-c jit=off" }); const q = (s, v) => pool.query(s, v);
const r1 = (n) => Math.round(n * 10) / 10, T = (i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
const clock = async (f, n = 15) => { const t = []; for (let i = 0; i < n; i++) { const s = performance.now(); await f(i); t.push(performance.now() - s); } t.sort((a, b) => a - b); return `${r1(t[n >> 1])} / ${r1(t[Math.floor(n * .95)])}`; };
const say = (k, v) => console.log(k.padEnd(84), typeof v === "string" ? v : JSON.stringify(v));
await q(`CREATE TABLE user_tables(id uuid PRIMARY KEY, change bigint NOT NULL DEFAULT 0, def jsonb NOT NULL DEFAULT '{}');
CREATE TABLE user_rows(table_id uuid NOT NULL, id uuid NOT NULL, position numeric NOT NULL, cells jsonb NOT NULL, PRIMARY KEY(table_id,id)); CREATE INDEX ON user_rows(table_id,position,id);
CREATE TABLE user_row_changes(table_id uuid, change bigint, row_id uuid, before jsonb, after jsonb, PRIMARY KEY(table_id,change,row_id)); CREATE INDEX ON user_row_changes(table_id,row_id,change)`);
const [CON, CUS] = [1, 2];
for (const t of [CON, CUS, 3, 4]) await q("INSERT INTO user_tables(id) VALUES($1)", [T(t)]);
await q(`INSERT INTO user_rows SELECT $1, md5('c'||g)::uuid, g, jsonb_build_object('name','Customer '||g,'credit',1000) FROM generate_series(1,5000) g`, [T(CUS)]);
await q(`INSERT INTO user_rows SELECT $1, md5('k'||g)::uuid, g, jsonb_build_object('title','Contract '||g,'amount',1000,'link',jsonb_build_array(md5('c'||(1+(g*7919)%5000))::uuid)) FROM generate_series(1,10000) g`, [T(CON)]);
await q("ANALYZE");
async function tx(f, mode = "") { const c = await pool.connect(); try { await c.query("BEGIN " + mode); const r = await f(c); await c.query("COMMIT"); return r; } catch (e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); } }
const put = async (c, t, n, row, patch) => { const b = (await c.query("SELECT cells FROM user_rows WHERE table_id=$1 AND id=$2 FOR UPDATE", [T(t), row])).rows[0].cells; const a = typeof patch === "function" ? patch(b) : { ...b, ...patch };
  if (a) await c.query("UPDATE user_rows SET cells=$3 WHERE table_id=$1 AND id=$2", [T(t), row, a]); else await c.query("DELETE FROM user_rows WHERE table_id=$1 AND id=$2", [T(t), row]);
  await c.query("INSERT INTO user_row_changes VALUES($1,$2,$3,$4,$5)", [T(t), n, row, b, a]); };
// counters are always taken in id order, so two-table changes cannot lock each other out
const bump = async (c, ts) => { const r = {}; for (const t of [...ts].sort()) r[t] = Number((await c.query("UPDATE user_tables SET change=change+1 WHERE id=$1 RETURNING change", [T(t)])).rows[0].change); return r; };
const ids = async (t) => (await q("SELECT id FROM user_rows WHERE table_id=$1 ORDER BY position", [T(t)])).rows.map((r) => r.id);
const con = await ids(CON), cus = await ids(CUS);
const ASOF = (t, n) => `SELECT r.id,r.cells FROM user_rows r WHERE r.table_id=${t} AND NOT EXISTS(SELECT 1 FROM user_row_changes f WHERE f.table_id=${t} AND f.change>${n} AND f.row_id=r.id)
 UNION ALL (SELECT * FROM (SELECT DISTINCT ON (row_id) row_id,before FROM user_row_changes WHERE table_id=${t} AND change>${n} ORDER BY row_id,change) f WHERE before IS NOT NULL)`;

// 1. every change moves an amount from a contract to a customer, so the two tables together always add up
const TOTAL = 10000 * 1000 + 5000 * 1000;
let stop = false, moved = 0; const move = async () => { while (!stop) { const i = moved++; await tx(async (c) => { const n = await bump(c, [CON, CUS]); await put(c, CON, n[CON], con[(i * 13) % 10000], (b) => ({ ...b, amount: b.amount - 7 })); await put(c, CUS, n[CUS], cus[(i * 17) % 5000], (b) => ({ ...b, credit: b.credit + 7 })); }); } };
const people = Array.from({ length: 6 }, move);
const good = [], naive = [];
for (let i = 0; i < 60; i++) {
  const v = (await q("SELECT id,change FROM user_tables WHERE id=ANY($1)", [[T(CON), T(CUS)]])).rows; good.push([CON, CUS].map((t) => v.find((r) => r.id === T(t)).change));
  const a = (await q("SELECT change FROM user_tables WHERE id=$1", [T(CON)])).rows[0].change; const b = (await q("SELECT change FROM user_tables WHERE id=$1", [T(CUS)])).rows[0].change; naive.push([a, b]);
  await new Promise((r) => setTimeout(r, 15));
}
stop = true; await Promise.all(people);
const sum = async ([a, b]) => Number((await q(`SELECT (SELECT sum((cells->>'amount')::numeric) FROM (${ASOF("$1", "$2")}) x)+(SELECT sum((cells->>'credit')::numeric) FROM (${ASOF("$3", "$4")}) y) s`, [T(CON), a, T(CUS), b])).rows[0].s);
let okV = 0, okN = 0; for (const p of good) okV += (await sum(p)) === TOTAL; for (const p of naive) okN += (await sum(p)) === TOTAL;
say(`pins taken while 6 writers made ${moved} two-table changes: consistent, one statement`, `${okV} of 60`); say("  same, each table's number read on its own", `${okN} of 60`);
assert.equal(okV, 60);

// 2. the table with its lookup as it was, exactly, after edits, re-links, a deleted and a renamed target
const LIVE = "SELECT r.id, r.cells->>'title' t, c.cells->>'name' v FROM user_rows r LEFT JOIN user_rows c ON c.table_id=$2 AND c.id=(r.cells->'link'->>0)::uuid WHERE r.table_id=$1 ORDER BY v NULLS LAST, r.id";
const PIN = `WITH a AS MATERIALIZED (${ASOF("$1", "$2")}), b AS MATERIALIZED (${ASOF("$3", "$4")}) SELECT a.id,a.cells->>'title' t,b.cells->>'name' v FROM a LEFT JOIN b ON b.id=(a.cells->'link'->>0)::uuid ORDER BY v NULLS LAST,a.id`;
const pin = await tx(async (c) => ({ v: (await c.query("SELECT id,change FROM user_tables WHERE id=ANY($1) ORDER BY id", [[T(CON), T(CUS)]])).rows.map((r) => r.change), rows: (await c.query(LIVE, [T(CON), T(CUS)])).rows }), "ISOLATION LEVEL REPEATABLE READ");
const P = [T(CON), pin.v[0], T(CUS), pin.v[1]];
say("live: all 10,000 rows with lookup, sorted by it, ms p50/p95", await clock(() => q(LIVE, [T(CON), T(CUS)])));
say("as it was, 0 changes ago", await clock(() => q(PIN, P)));
let done = 0; const churn = async (k) => { for (; done < k; done++) await tx(async (c) => { const i = done; if (i % 3) { const n = await bump(c, [CON]); await put(c, CON, n[CON], con[(i * 7) % 10000], i % 2 ? { title: "x" + i } : { link: [cus[(i * 31) % 5000]] }); } else { const n = await bump(c, [CUS]); await put(c, CUS, n[CUS], cus[(i * 11) % 4000], { name: "Renamed " + i }); } }); };
for (const k of [2000, 20000]) { await churn(k); if (k === 2000) for (let i = 0; i < 50; i++) await tx(async (c) => { const n = await bump(c, [CUS]); await put(c, CUS, n[CUS], cus[4500 + i], () => null); });
  await q("ANALYZE"); assert.deepEqual((await q(PIN, P)).rows, pin.rows); say(`as it was, ${k} changes ago (exact on every row, 50 deleted targets included)`, await clock(() => q(PIN, P))); }
const miss = (await q(LIVE, [T(CON), T(CUS)])).rows.filter((r) => r.v === null).length; say("live now: rows whose target was deleted show nothing, the link itself is kept", miss);
await tx(async (c) => { const n = await bump(c, [CUS]); for (let i = 0; i < 50; i++) await c.query("WITH x AS (INSERT INTO user_rows SELECT $1,row_id,0,before FROM user_row_changes WHERE table_id=$1 AND row_id=$2 AND after IS NULL RETURNING *) INSERT INTO user_row_changes SELECT $1,$3,id,NULL,cells FROM x", [T(CUS), cus[4500 + i], n[CUS]]); });
say("  after the 50 rows come back from the Trash, rows without a target", (await q(LIVE, [T(CON), T(CUS)])).rows.filter((r) => r.v === null).length);
say("frozen result: write the 10,000 resolved rows as one file", await clock(async () => JSON.stringify((await q(PIN, P)).rows)) + `, ${r1(JSON.stringify(pin.rows.map((r) => Object.values(r))).length / 1e3)} KB`);
say("change log after that, MB", (await q("SELECT round(pg_total_relation_size('user_row_changes')/1e6,1) m, (SELECT count(*) FROM user_row_changes) n")).rows[0]);

// 3. copying two linked tables (publishing to Public): row ids are kept, only the table in the definition changes
const s = performance.now(); await tx(async (c) => { for (const [a, b] of [[CON, 3], [CUS, 4]]) await c.query("INSERT INTO user_rows SELECT $2,id,position,cells FROM user_rows WHERE table_id=$1", [T(a), T(b)]); });
const same = async (a, b) => JSON.stringify((await q(LIVE, [T(a), T(b)])).rows); assert.equal(await same(3, 4), await same(CON, CUS)); say("copy 15,000 linked rows; every lookup equal in the copy, no cell rewritten", `${r1(performance.now() - s)} ms incl. check`);

// 4. two people each save one half of a circle at the same moment
const reads = (defs, start) => { const seen = new Set(); const walk = (n) => { for (const d of defs[n] ?? []) { if (d === start) return true; if (!seen.has(d)) { seen.add(d); if (walk(d)) return true; } } return false; }; return walk(start); };
const save = (t, col, on, lock) => tx(async (c) => { if (lock) await c.query("SELECT pg_advisory_xact_lock(4545)"); await c.query("SELECT 1 FROM user_tables WHERE id=$1 FOR UPDATE", [T(t)]);
  const defs = Object.assign({}, ...(await c.query("SELECT def FROM user_tables")).rows.map((r) => r.def)); defs[`${t}.${col}`] = on; await new Promise((r) => setTimeout(r, 30)); if (reads(defs, `${t}.${col}`)) return "refused"; await c.query("UPDATE user_tables SET def=$2 WHERE id=$1", [T(t), { [`${t}.${col}`]: on }]); return "saved"; });
for (const lock of [false, true]) { await q("UPDATE user_tables SET def='{}'"); say(`circle saved from both sides at once, ${lock ? "with" : "without"} a common lock`, (await Promise.all([save(1, "x", ["2.y"], lock), save(2, "y", ["1.x"], lock)])).sort().join(" and ")); }
await pool.end();
