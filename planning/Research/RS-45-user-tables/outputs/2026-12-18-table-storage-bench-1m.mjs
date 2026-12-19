// RS-45 / DG-584 measurement milestone: the shared row store of the draft contract, section 4.2,
// at 1,000,000 rows in one table and 10,000,000 in all, against the targets of section 11.
//
// A new file beside 2026-12-17-table-storage-bench.mjs, which stays as the evidence of the
// concept's numbers. This one measures only the chosen store (variant B), in the contract's
// shape: table_rows with 32 hash partitions by store, fractional position, version, links in
// table_links, changes in table_row_changes, and one guarded statement per write.
//
// SQL-level numbers through a node-postgres pool, not through the Atlas API (which does not
// exist yet). Every time includes the round trips the query needs.
//
// Run (throwaway container it starts and removes itself, under the machine's heavy lock):
//   node planning/Research/RS-45-user-tables/outputs/2026-12-18-table-storage-bench-1m.mjs --docker
// or against an EMPTY throwaway database:
//   DATABASE_URL=postgresql://... node .../2026-12-18-table-storage-bench-1m.mjs
// Settings: BIG (1000000) MID (100000) TOTAL (10000000) FILLER_ROWS (10000) RUNS (5)
//   EDIT_RATE (1000) EDIT_SECONDS (60) SHARING_PER_MINUTE (20) OUT (write the JSON there too)
//   BENCH_IMAGE (postgres:16.16; check `docker image inspect` shows the machine's architecture)
import pg from "pg";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { loadavg } from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";

const num = (name, fallback) => Number(process.env[name] ?? fallback);
const BIG = num("BIG", 1_000_000),
  MID = num("MID", 100_000),
  TOTAL = num("TOTAL", 10_000_000),
  FILLER_ROWS = num("FILLER_ROWS", 10_000),
  CUSTOMERS = 10_000,
  REGIONS = 50,
  RUNS = num("RUNS", 5),
  EDIT_RATE = num("EDIT_RATE", 1000),
  EDIT_SECONDS = num("EDIT_SECONDS", 60),
  SHARING_PER_MINUTE = num("SHARING_PER_MINUTE", 20),
  POOL_MAX = 10, // Atlas's default pool (server/managed/postgres-options.mjs)
  POLICY_POOL_MAX = 2, // and its policy pool (DG-582)
  POLICY_LOCK_MS = 500,
  POLICY_ATTEMPTS = 10;
// PostgreSQL 16 as Atlas runs it. Pin an image native to the machine: on the measuring Mac the
// local `postgres:16` tag was an amd64 image, which runs emulated and distorts every time.
const IMAGE = process.env.BENCH_IMAGE ?? "postgres:16.16";
// max_wal_size for the load (it stays for the run); everything else default unless BENCH_PG_SETTINGS
// (space-separated name=value) adds to it. BENCH_DOCKER_ARGS (space-separated) limits the
// container, e.g. "--cpus=2 --memory=4g" for a machine the size of a small managed database.
const PG_SETTINGS = ["max_wal_size=4GB", ...(process.env.BENCH_PG_SETTINGS ?? "").split(/\s+/).filter(Boolean)];
const DOCKER_ARGS = (process.env.BENCH_DOCKER_ARGS ?? "").split(/\s+/).filter(Boolean);
const log = (...a) => console.error(new Date().toISOString().slice(11, 19), ...a);
const r2 = (n) => Math.round(n * 100) / 100;
const median = (a) => {
  const s = [...a].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)];
};
const pct = (a, p) => {
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor(s.length * p))];
};

// --- the database: given, or a throwaway container ---------------------------------------
const cleanups = [];
async function cleanup() {
  while (cleanups.length) {
    try {
      await cleanups.pop()();
    } catch (error) {
      log("cleanup:", error.message);
    }
  }
}
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"])
  process.on(signal, async () => {
    await cleanup();
    process.exit(130);
  });

const freePort = () =>
  new Promise((resolve, reject) => {
    const s = createServer();
    s.unref();
    s.on("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

async function waitForLoad(limit = 12) {
  while (loadavg()[0] >= limit) {
    log(`one-minute load ${loadavg()[0].toFixed(1)}; waiting for it to drop below ${limit}`);
    await new Promise((r) => setTimeout(r, 15000));
  }
}

async function database() {
  if (!process.argv.includes("--docker")) {
    if (!process.env.DATABASE_URL) throw Error("set DATABASE_URL or pass --docker");
    return process.env.DATABASE_URL;
  }
  // The machine-wide lock for heavy runs, when run inside an Atlas checkout.
  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd: here, encoding: "utf8" }).trim();
    const { holdHeavyLock } = await import(path.join(root, "scripts/heavy-lock.mjs"));
    const release = await holdHeavyLock("RS-45 table store bench (1M rows)");
    cleanups.push(async () => release());
    log("holding the heavy lock");
  } catch (error) {
    log("no heavy lock taken:", error.message);
  }
  await waitForLoad();
  const name = `atlas-rs45-bench-${randomBytes(4).toString("hex")}`;
  const port = await freePort();
  execFileSync("docker", [
    "run", "-d", "--rm", "--name", name,
    "-e", "POSTGRES_PASSWORD=bench", "-e", "POSTGRES_USER=bench", "-e", "POSTGRES_DB=bench",
    "-p", `127.0.0.1:${port}:5432`, "--shm-size=1g", ...DOCKER_ARGS, IMAGE,
    ...PG_SETTINGS.flatMap((s) => ["-c", s]),
  ], { stdio: "ignore" });
  cleanups.push(async () => {
    execFileSync("docker", ["rm", "-f", "-v", name], { stdio: "ignore" });
    log(`container ${name} removed`);
  });
  log(`container ${name} on port ${port}, image ${IMAGE} ${DOCKER_ARGS.join(" ")} ${PG_SETTINGS.join(" ")}`);
  const url = `postgresql://bench:bench@127.0.0.1:${port}/bench`;
  for (let i = 0; ; i++) {
    const c = new pg.Client({ connectionString: url });
    try {
      await c.connect();
      await c.query("SELECT 1");
      await c.end();
      break;
    } catch {
      await c.end().catch(() => {});
      if (i > 120) throw Error("database did not start");
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  // the image's init restarts the server once; make sure we hold the final one
  await new Promise((r) => setTimeout(r, 2000));
  return url;
}

// --- the store, contract section 4.2 -------------------------------------------------------
const SCHEMA = `
CREATE TABLE policy_state(singleton boolean PRIMARY KEY CHECK (singleton), epoch bigint NOT NULL);
INSERT INTO policy_state VALUES (true, 1);
CREATE TABLE subjects(id uuid PRIMARY KEY, suspended_at timestamptz);
CREATE TABLE sessions(id uuid PRIMARY KEY, subject_id uuid NOT NULL, version int NOT NULL DEFAULT 1,
  revoked_at timestamptz, absolute_expires_at timestamptz NOT NULL, idle_expires_at timestamptz NOT NULL);
CREATE TABLE documents(id uuid PRIMARY KEY, tenant_id uuid NOT NULL, version bigint NOT NULL DEFAULT 1, deleted_at timestamptz);
CREATE TABLE table_stores(id uuid PRIMARY KEY, tenant_id uuid NOT NULL, document_id uuid NOT NULL UNIQUE,
  change_seq bigint NOT NULL DEFAULT 0, row_count bigint NOT NULL DEFAULT 0, bytes bigint NOT NULL DEFAULT 0);
CREATE TABLE table_rows(store_id uuid NOT NULL, id uuid NOT NULL, position numeric NOT NULL, cells jsonb NOT NULL,
  version int NOT NULL DEFAULT 1, created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(), via_form uuid,
  private_answer boolean NOT NULL DEFAULT false) PARTITION BY HASH (store_id);
CREATE TABLE table_row_changes(store_id uuid NOT NULL, seq bigint NOT NULL, row_id uuid NOT NULL, actor uuid NOT NULL,
  via text NOT NULL CHECK (via IN ('browser','mcp','form','import')), before jsonb, after jsonb,
  at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (store_id, seq));
CREATE TABLE table_links(store_id uuid NOT NULL, row_id uuid NOT NULL, column_key text NOT NULL,
  target_store_id uuid NOT NULL, target_row_id uuid NOT NULL);
${Array.from({ length: 32 }, (_, i) => `CREATE TABLE table_rows_p${i} PARTITION OF table_rows FOR VALUES WITH (MODULUS 32, REMAINDER ${i});`).join("\n")}`;
// Indexes are built after the load, which is faster; an import into a live store writes into them instead (not measured).
const INDEXES = [
  "ALTER TABLE table_rows ADD PRIMARY KEY (store_id, id)",
  "CREATE INDEX table_rows_order ON table_rows(store_id, position, id)",
  "ALTER TABLE table_links ADD PRIMARY KEY (store_id, row_id, column_key, target_row_id)",
  "CREATE INDEX table_links_back ON table_links(target_store_id, target_row_id)",
];

const ACTOR = "00000000-0000-4000-8000-00000000a0a0";
const TENANT = "00000000-0000-4000-8000-00000000e0e0";
const storeId = (n) => `00000000-0000-4000-a000-${String(n).padStart(12, "0")}`;
const docId = (n) => `00000000-0000-4000-d000-${String(n).padStart(12, "0")}`;
// Row ids are derived, so a link can name its target without a lookup: md5(store:g) as uuid.
const ROW_ID = (store, g) => `md5(${store}::text||':'||${g})::uuid`;
// A number that does not fit ("about 12") once in every 100,000 rows, kept as typed and marked.
const AMOUNT = (g) =>
  `CASE WHEN ${g} % 100000 = 7 THEN '{"v":"about 12","bad":true}'::jsonb ELSE to_jsonb(round(((${g}::bigint*7919) % 1000000 / 100.0)::numeric, 2)) END`;
const S_BIG = storeId(1), S_MID = storeId(2), S_CUS = storeId(3), S_REG = storeId(4);

async function load(pool) {
  const q = (s, v) => pool.query(s, v);
  await q(SCHEMA);
  await q("INSERT INTO subjects SELECT ('00000000-0000-4000-b000-'||lpad(g::text,12,'0'))::uuid FROM generate_series(1,20) g");
  await q(`INSERT INTO sessions SELECT ('00000000-0000-4000-c000-'||lpad(g::text,12,'0'))::uuid, ('00000000-0000-4000-b000-'||lpad(g::text,12,'0'))::uuid,
    1, NULL, now()+interval '1 day', now()+interval '1 day' FROM generate_series(1,20) g`);
  const fillers = Math.max(0, Math.ceil((TOTAL - BIG - MID - CUSTOMERS - REGIONS) / FILLER_ROWS));
  const stores = 4 + fillers;
  await q(`INSERT INTO documents(id,tenant_id) SELECT ('00000000-0000-4000-d000-'||lpad(g::text,12,'0'))::uuid,$1 FROM generate_series(1,$2::int) g`, [TENANT, stores]);
  await q(`INSERT INTO table_stores(id,tenant_id,document_id) SELECT ('00000000-0000-4000-a000-'||lpad(g::text,12,'0'))::uuid,$1,('00000000-0000-4000-d000-'||lpad(g::text,12,'0'))::uuid FROM generate_series(1,$2::int) g`, [TENANT, stores]);

  const insert = (store, from, to, cells) =>
    q(`INSERT INTO table_rows(store_id,id,position,cells,created_by,updated_by)
       SELECT $1::uuid, ${ROW_ID("$1", "g")}, g, ${cells}, $2, $2 FROM generate_series($3::int,$4::int) g`, [store, ACTOR, from, to]);
  const s0 = performance.now();
  // regions and customers: what the big tables look up
  await insert(S_REG, 1, REGIONS, `jsonb_build_object('name', 'Region '||left(md5('r'||g),6))`);
  await insert(S_CUS, 1, CUSTOMERS, `jsonb_build_object('name', left(md5('c'||g),10), 'region', jsonb_build_array(${ROW_ID(`'${S_REG}'`, `1+(g % ${REGIONS})`)}))`);
  // a row of the measured tables: 8 plain cells and a link to one customer
  const measured = `jsonb_build_object('name', left(md5($1::text||g),12), 'status', (array['Open','Doing','Done','Blocked'])[1+g%4],
     'amount', ${AMOUNT("g")}, 'date', (date '2026-01-01'+(g%365))::text, 'person', 'person '||(g%40), 'ok', g%2=0,
     'note', left(md5((g*7)::text),20), 'customer', jsonb_build_array(${ROW_ID(`'${S_CUS}'`, `1+((g::bigint*7) % ${CUSTOMERS})`)}))`;
  await insert(S_MID, 1, MID, measured);
  for (let from = 1; from <= BIG; from += 100_000) {
    await insert(S_BIG, from, Math.min(BIG, from + 99_999), measured);
    log(`big table: ${Math.min(BIG, from + 99_999)} rows`);
  }
  // filler tables (other people's tables in the same store), no link column
  const filler = `jsonb_build_object('name', left(md5($1::text||g),12), 'status', (array['Open','Doing','Done','Blocked'])[1+g%4],
     'amount', ${AMOUNT("g")}, 'date', (date '2026-01-01'+(g%365))::text, 'person', 'person '||(g%40), 'ok', g%2=0, 'note', left(md5((g*7)::text),20))`;
  for (let i = 0; i < fillers; i++) {
    await insert(storeId(5 + i), 1, FILLER_ROWS, filler);
    if ((i + 1) % 100 === 0) log(`filler tables: ${i + 1} of ${fillers}`);
  }
  // the link index, rebuildable from cells
  await q(`INSERT INTO table_links SELECT r.store_id, r.id, 'customer', $3::uuid, (x)::uuid FROM table_rows r
     CROSS JOIN LATERAL jsonb_array_elements_text(r.cells->'customer') x WHERE r.store_id IN ($1::uuid,$2::uuid)`, [S_BIG, S_MID, S_CUS]);
  await q(`INSERT INTO table_links SELECT r.store_id, r.id, 'region', $2::uuid, (x)::uuid FROM table_rows r
     CROSS JOIN LATERAL jsonb_array_elements_text(r.cells->'region') x WHERE r.store_id = $1::uuid`, [S_CUS, S_REG]);
  const loadS = (performance.now() - s0) / 1000;
  const s1 = performance.now();
  for (const sql of INDEXES) {
    log(sql.slice(0, 60));
    await q(sql);
  }
  const indexS = (performance.now() - s1) / 1000;
  await q("UPDATE table_stores s SET row_count = c.n FROM (SELECT store_id, count(*) n FROM table_rows GROUP BY 1) c WHERE c.store_id = s.id");
  const s2 = performance.now();
  await q("VACUUM ANALYZE table_rows");
  await q("VACUUM ANALYZE table_links");
  await q("VACUUM ANALYZE table_stores");
  return { fillerTables: fillers, stores, load_s: r2(loadS), indexes_s: r2(indexS), vacuumAnalyze_s: r2((performance.now() - s2) / 1000) };
}

// --- the questions -------------------------------------------------------------------------
const NUM = (a, k) => `CASE WHEN jsonb_typeof(${a}.cells->'${k}')='number' THEN (${a}.cells->>'${k}')::numeric END`;
const MARKED = (a, k) => `(${a}.cells ? '${k}' AND jsonb_typeof(${a}.cells->'${k}') <> 'number')`;
const PAGE = "SELECT id, position, version, cells FROM table_rows WHERE store_id=$1 ORDER BY position, id LIMIT 100";
const PAGE_AFTER = "SELECT id, position, version, cells FROM table_rows WHERE store_id=$1 AND (position, id) > ($2::numeric, $3::uuid) ORDER BY position, id LIMIT 100";
const BY_IDS = "SELECT id, cells FROM table_rows WHERE store_id=$1 AND id = ANY($2::uuid[])";
const FILTER_SORT = `SELECT r.id, r.version, r.cells FROM table_rows r WHERE r.store_id=$1 AND r.cells->>'status'='Open' AND ${NUM("r", "amount")} > 5000
  ORDER BY ${NUM("r", "amount")} DESC, r.id LIMIT 100`;
const FILTER_SORT_COUNT = `SELECT r.id, r.version, r.cells, count(*) OVER () matching FROM table_rows r WHERE r.store_id=$1 AND r.cells->>'status'='Open' AND ${NUM("r", "amount")} > 5000
  ORDER BY ${NUM("r", "amount")} DESC, r.id LIMIT 100`;
const SUM = `SELECT sum(${NUM("r", "amount")}) total, count(*) FILTER (WHERE ${MARKED("r", "amount")}) marked, count(*) n FROM table_rows r WHERE r.store_id=$1`;
const GROUP_SUM = `SELECT r.cells->>'person' k, sum(${NUM("r", "amount")}) total, count(*) FILTER (WHERE ${MARKED("r", "amount")}) marked, count(*) n FROM table_rows r WHERE r.store_id=$1 GROUP BY 1`;
// Sort by a looked-up value (the customer's name), general way: the link read from the cell.
const LOOKUP_SORT = `WITH t AS MATERIALIZED (SELECT id, cells->>'name' v FROM table_rows WHERE store_id=$2)
  SELECT r.id, r.version, r.cells, t.v FROM table_rows r LEFT JOIN t ON t.id = (r.cells->'customer'->>0)::uuid
  WHERE r.store_id=$1 ORDER BY t.v NULLS LAST, r.id LIMIT 100 OFFSET $3`;
// Same, over table_links: sort the ids, then fetch 100 rows by id (two statements).
const LOOKUP_SORT_IDS = `WITH t AS MATERIALIZED (SELECT id, cells->>'name' v FROM table_rows WHERE store_id=$2)
  SELECT l.row_id id, t.v FROM table_links l LEFT JOIN t ON t.id = l.target_row_id
  WHERE l.store_id=$1 AND l.column_key='customer' ORDER BY t.v NULLS LAST, l.row_id LIMIT 100 OFFSET $3`;
// Same, starting from the target table (first page only; rows without a link would come last).
const LOOKUP_SORT_FROM_TARGET = `SELECT r.id, r.version, r.cells, t.v FROM (SELECT id, cells->>'name' v FROM table_rows WHERE store_id=$2 ORDER BY 2, 1) t
  CROSS JOIN LATERAL (SELECT r.id, r.version, r.cells FROM table_links l JOIN table_rows r ON r.store_id=$1 AND r.id=l.row_id
    WHERE l.target_store_id=$2 AND l.target_row_id=t.id AND l.store_id=$1 AND l.column_key='customer' ORDER BY r.id) r LIMIT 100`;

async function measure(fn, runs = RUNS, warm = 2) {
  const t = [];
  let last;
  for (let i = -warm; i < runs; i++) {
    const s = performance.now();
    last = await fn(i);
    if (i >= 0) t.push(performance.now() - s);
  }
  return { median_ms: r2(median(t)), min_ms: r2(Math.min(...t)), max_ms: r2(Math.max(...t)), runs: t.length, last };
}
// A whole-table query runs as the contract says: nested loops and JIT off, in one transaction.
async function wholeTable(pool, sql, values) {
  const c = await pool.connect();
  try {
    await c.query("BEGIN; SET LOCAL enable_nestloop = off; SET LOCAL jit = off");
    const r = await c.query(sql, values);
    await c.query("COMMIT");
    return r;
  } finally {
    c.release();
  }
}
async function plan(pool, sql, values, whole = false) {
  const c = await pool.connect();
  try {
    await c.query(`BEGIN${whole ? "; SET LOCAL enable_nestloop = off; SET LOCAL jit = off" : ""}`);
    const r = await c.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT TEXT) ${sql}`, values);
    await c.query("ROLLBACK");
    return r.rows.map((x) => x["QUERY PLAN"]);
  } finally {
    c.release();
  }
}

async function reads(pool) {
  const out = {};
  const q = (s, v) => pool.query(s, v);
  out.roundTrip_SELECT_1 = await measure(() => q("SELECT 1").then((x) => x.rowCount), 20);
  for (const [label, S, n] of [["100k", S_MID, MID], ["1m", S_BIG, BIG]]) {
    const r = (out[label] = {});
    log(`reads at ${label}`);
    r.page_first = await measure(() => q(PAGE, [S]).then((x) => x.rowCount));
    const mid = (await q("SELECT position, id FROM table_rows WHERE store_id=$1 AND position = $2", [S, Math.floor(n / 2)])).rows[0];
    r.page_deep_keyset = await measure(() => q(PAGE_AFTER, [S, mid.position, mid.id]).then((x) => x.rowCount));
    r.page_deep_offset = await measure(() => q(`${PAGE} OFFSET ${Math.floor(n / 2)}`, [S]).then((x) => x.rowCount));
    // a page of 100 rows, two links deep: the page, its customers by id, their regions by id
    r.page_two_links = await measure(async () => {
      const page = await q(PAGE, [S]);
      const cus = await q(BY_IDS, [S_CUS, [...new Set(page.rows.map((x) => x.cells.customer[0]))]]);
      const reg = await q(BY_IDS, [S_REG, [...new Set(cus.rows.map((x) => x.cells.region[0]))]]);
      return { rows: page.rowCount, customers: cus.rowCount, regions: reg.rowCount };
    });
    r.filter_sort = await measure(() => wholeTable(pool, FILTER_SORT, [S]).then((x) => x.rowCount));
    r.filter_sort_with_count = await measure(() => wholeTable(pool, FILTER_SORT_COUNT, [S]).then((x) => ({ rows: x.rowCount, matching: Number(x.rows[0]?.matching) })));
    r.sum_typed = await measure(() => wholeTable(pool, SUM, [S]).then((x) => ({ total: x.rows[0].total, marked: Number(x.rows[0].marked), n: Number(x.rows[0].n) })));
    r.group_sum_typed = await measure(() => wholeTable(pool, GROUP_SUM, [S]).then((x) => ({ groups: x.rowCount })));
    r.lookup_sort_general = await measure(() => wholeTable(pool, LOOKUP_SORT, [S, S_CUS, 0]).then((x) => x.rowCount));
    r.lookup_sort_general_middle_page = await measure(() => wholeTable(pool, LOOKUP_SORT, [S, S_CUS, Math.floor(n / 2)]).then((x) => x.rowCount));
    r.lookup_sort_link_index = await measure(async () => {
      const ids = await wholeTable(pool, LOOKUP_SORT_IDS, [S, S_CUS, 0]);
      const rows = await q(BY_IDS, [S, ids.rows.map((x) => x.id)]);
      return rows.rowCount;
    });
    r.lookup_sort_from_target_first_page = await measure(() => wholeTable(pool, LOOKUP_SORT_FROM_TARGET, [S, S_CUS]).then((x) => x.rowCount));
  }
  out.plans_1m = {
    page_deep_keyset: await plan(pool, PAGE_AFTER, [S_BIG, BIG / 2, (await q("SELECT id FROM table_rows WHERE store_id=$1 AND position=$2", [S_BIG, BIG / 2])).rows[0].id]),
    filter_sort: await plan(pool, FILTER_SORT, [S_BIG], true),
    sum_typed: await plan(pool, SUM, [S_BIG], true),
    lookup_sort_general: await plan(pool, LOOKUP_SORT, [S_BIG, S_CUS, 0], true),
  };
  return out;
}

// --- writes: one guarded statement per cell edit, with sharing changes alongside -----------
// The guard takes the policy-queue lock shared and the policy row FOR SHARE, as every Atlas
// transaction does since DG-582, and rechecks the epoch, the session, the person and the
// document; the row is locked and its version compared; the store's counter gives the change
// its gapless seq; the change is appended. One round trip. A refused guard (epoch moved) makes
// the writer refresh its remembered decision (here: read the epoch; in Atlas: decide again).
const GUARDED = `WITH g AS (SELECT 1 FROM policy_state ps, sessions s, subjects u, documents d
    WHERE ps.singleton AND pg_advisory_xact_lock_shared(hashtextextended('atlas.policy-queue',0)) IS NOT NULL AND ps.epoch=$4
      AND s.id=$5 AND s.version=$6 AND s.revoked_at IS NULL AND s.absolute_expires_at>now() AND s.idle_expires_at>now()
      AND u.id=$3 AND u.suspended_at IS NULL AND d.id=$7 AND d.deleted_at IS NULL FOR SHARE OF ps),
  l AS (SELECT r.id, r.cells, r.version FROM table_rows r WHERE r.store_id=$1 AND r.id=$2 AND EXISTS (SELECT 1 FROM g) FOR UPDATE OF r),
  ok AS (SELECT * FROM l WHERE l.version=$9),
  n AS (UPDATE table_stores SET change_seq=change_seq+1 WHERE id=$1 AND EXISTS (SELECT 1 FROM ok) RETURNING change_seq),
  w AS (UPDATE table_rows r SET cells=r.cells||$8::jsonb, version=r.version+1, updated_by=$3, updated_at=now() FROM ok
    WHERE r.store_id=$1 AND r.id=ok.id RETURNING r.version),
  c AS (INSERT INTO table_row_changes(store_id,seq,row_id,actor,via,before,after)
    SELECT $1, n.change_seq, ok.id, $3, 'browser', (SELECT jsonb_object_agg(k, ok.cells->k) FROM jsonb_object_keys($8::jsonb) k), $8::jsonb FROM n, ok)
SELECT (SELECT count(*)::int FROM g) admitted, (SELECT count(*)::int FROM l) found, (SELECT count(*)::int FROM ok) applied,
  (SELECT version FROM w) version, (SELECT change_seq FROM n) seq, (SELECT cells FROM l WHERE NOT EXISTS (SELECT 1 FROM ok)) current`;
const SHARING = `SELECT epoch FROM policy_state WHERE singleton=true AND pg_advisory_xact_lock(hashtextextended('atlas.policy-queue',0)) IS NOT NULL FOR UPDATE`;
const person = (i) => ({ subject: `00000000-0000-4000-b000-${String(1 + (i % 20)).padStart(12, "0")}`, session: `00000000-0000-4000-c000-${String(1 + (i % 20)).padStart(12, "0")}` });

async function writes(url) {
  const out = {};
  const pool = new pg.Pool({ connectionString: url, max: POOL_MAX });
  const policyPool = new pg.Pool({ connectionString: url, max: POLICY_POOL_MAX });
  for (const p of [pool, policyPool]) p.on("error", () => {});
  let epoch = Number((await pool.query("SELECT epoch FROM policy_state")).rows[0].epoch);
  let refreshes = 0;
  // the k-th edit changes the 'note' cell of row k of the big table (distinct rows, version 1)
  const ids = (await pool.query("SELECT id FROM table_rows WHERE store_id=$1 ORDER BY position LIMIT $2", [S_BIG, Math.min(BIG, EDIT_RATE * EDIT_SECONDS + 200_000)])).rows.map((x) => x.id);
  let next = 0;
  async function edit(k, { expected = 1, row = ids[next++ % ids.length], who = person(k) } = {}) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const r = (await pool.query({ name: "guarded", text: GUARDED, values: [S_BIG, row, who.subject, epoch, who.session, 1, docId(1), JSON.stringify({ note: `edit ${k}` }), expected] })).rows[0];
      if (r.admitted) return r;
      refreshes++;
      epoch = Number((await pool.query("SELECT epoch FROM policy_state")).rows[0].epoch);
    }
    throw Error("refused three times");
  }
  // correctness of the guard first
  const one = await edit(0);
  out.guard_checks = { applied: one.applied, version: one.version, seq: Number(one.seq) };
  const clash = await edit(1, { expected: 1, row: ids[0] });
  out.guard_checks.stale_version = { found: clash.found, applied: clash.applied, currentNote: clash.current?.note };
  await pool.query("UPDATE sessions SET revoked_at=now() WHERE id=$1", [person(19).session]);
  out.guard_checks.revoked_session = await pool.query({ name: "guarded", text: GUARDED, values: [S_BIG, ids[5], person(19).subject, epoch, person(19).session, 1, docId(1), '{"note":"x"}', 1] }).then((x) => x.rows[0]);
  await pool.query("UPDATE sessions SET revoked_at=NULL WHERE id=$1", [person(19).session]);

  // single-edit latency, one at a time
  const single = [];
  for (let i = 0; i < 200; i++) {
    const s = performance.now();
    await edit(100 + i);
    if (i >= 20) single.push(performance.now() - s);
  }
  out.single_edit_ms = { p50: r2(pct(single, 0.5)), p95: r2(pct(single, 0.95)) };

  // closed loop: 10 writers (the pool) without pause for 10 s
  {
    const stop = performance.now() + 10_000;
    let done = 0;
    await Promise.all(Array.from({ length: POOL_MAX }, async (_, w) => {
      while (performance.now() < stop) {
        await edit(10_000 + w);
        done++;
      }
    }));
    out.closed_loop_10_writers_per_s = r2(done / 10);
  }

  // paced: EDIT_RATE edits a second for EDIT_SECONDS, sharing changes alongside
  log(`paced edits: ${EDIT_RATE}/s for ${EDIT_SECONDS} s with ${SHARING_PER_MINUTE} sharing changes a minute`);
  refreshes = 0;
  let notApplied = 0;
  const lat = [], perSecond = new Array(EDIT_SECONDS + 30).fill(0), errors = [];
  const sharing = [];
  const start = performance.now();
  const total = EDIT_RATE * EDIT_SECONDS;
  const sharingEvery = 60_000 / SHARING_PER_MINUTE;
  async function sharingChange(i) {
    const s = performance.now();
    for (let attempt = 1; attempt <= POLICY_ATTEMPTS; attempt++) {
      const c = await policyPool.connect();
      try {
        await c.query(`BEGIN; SET LOCAL lock_timeout = '${POLICY_LOCK_MS}ms'`);
        await c.query(SHARING);
        await c.query("UPDATE policy_state SET epoch=epoch+1 WHERE singleton=true");
        await c.query("COMMIT");
        sharing.push({ i, ok: true, attempts: attempt, ms: r2(performance.now() - s) });
        return;
      } catch (error) {
        await c.query("ROLLBACK").catch(() => {});
        if (error.code !== "55P03") {
          sharing.push({ i, ok: false, error: error.code ?? error.message });
          return;
        }
      } finally {
        c.release();
      }
    }
    sharing.push({ i, ok: false, attempts: POLICY_ATTEMPTS, ms: r2(performance.now() - s) });
  }
  const sharingRuns = [];
  for (let i = 0; i < Math.round((EDIT_SECONDS * SHARING_PER_MINUTE) / 60); i++)
    sharingRuns.push(new Promise((r) => setTimeout(r, 1500 + i * sharingEvery)).then(() => sharingChange(i)));
  const inflight = [];
  for (let k = 0; k < total; k++) {
    const due = start + (k * 1000) / EDIT_RATE;
    const wait = due - performance.now();
    if (wait > 1) await new Promise((r) => setTimeout(r, wait));
    inflight.push(edit(1_000_000 + k).then(
      (r) => {
        const now = performance.now();
        lat.push(now - due);
        if (!r.applied) notApplied++;
        const second = Math.floor((now - start) / 1000);
        perSecond[second] = (perSecond[second] ?? 0) + 1;
      },
      (e) => errors.push(e.code ?? e.message),
    ));
  }
  await Promise.all(inflight);
  const wall = (performance.now() - start) / 1000;
  await Promise.all(sharingRuns);
  const full = perSecond.slice(1, EDIT_SECONDS - 1);
  out.paced = {
    target_per_s: EDIT_RATE, seconds: EDIT_SECONDS, issued: total, succeeded: lat.length - notApplied, not_applied: notApplied, failed: errors.length, firstErrors: errors.slice(0, 5),
    wall_s: r2(wall), achieved_per_s: r2(lat.length / wall),
    slowest_full_second: Math.min(...full), fastest_full_second: Math.max(...full),
    latency_from_schedule_ms: { p50: r2(pct(lat, 0.5)), p95: r2(pct(lat, 0.95)), p99: r2(pct(lat, 0.99)), max: r2(Math.max(...lat)) },
    guard_refused_then_retried: refreshes,
  };
  out.sharing = {
    planned: sharingRuns.length, succeeded: sharing.filter((x) => x.ok).length,
    ms: { p50: r2(pct(sharing.filter((x) => x.ok).map((x) => x.ms), 0.5)), max: r2(Math.max(...sharing.filter((x) => x.ok).map((x) => x.ms))) },
    maxAttempts: Math.max(...sharing.map((x) => x.attempts ?? 0)), failures: sharing.filter((x) => !x.ok),
  };
  const seq = (await pool.query("SELECT change_seq FROM table_stores WHERE id=$1", [S_BIG])).rows[0].change_seq;
  const changes = (await pool.query("SELECT count(*) n, max(seq) m FROM table_row_changes WHERE store_id=$1", [S_BIG])).rows[0];
  out.change_log = { change_seq: Number(seq), rows: Number(changes.n), max_seq: Number(changes.m), gapless: Number(changes.n) === Number(changes.m) && Number(changes.m) === Number(seq) };
  await pool.end();
  await policyPool.end();
  return out;
}

async function machine(pool) {
  const q = async (s, v) => (await pool.query(s, v)).rows;
  const settings = await q(`SELECT name, setting, unit FROM pg_settings WHERE name IN ('shared_buffers','work_mem','effective_cache_size','max_wal_size',
    'max_parallel_workers_per_gather','random_page_cost','jit','synchronous_commit','wal_level','checkpoint_timeout','maintenance_work_mem')`);
  const size = async (sql, v) => Number((await q(sql, v))[0].b);
  const bigPartition = (await q("SELECT tableoid::regclass::text p FROM table_rows WHERE store_id=$1 LIMIT 1", [S_BIG]))[0].p;
  return {
    postgres: (await q("SELECT version() v"))[0].v,
    settings: Object.fromEntries(settings.map((s) => [s.name, s.unit ? `${s.setting} ${s.unit}` : s.setting])),
    rows_total: Number((await q("SELECT count(*) n FROM table_rows"))[0].n),
    links_total: Number((await q("SELECT count(*) n FROM table_links"))[0].n),
    bytes: {
      table_rows_total: await size("SELECT sum(pg_total_relation_size(inhrelid)) b FROM pg_inherits WHERE inhparent='table_rows'::regclass"),
      table_rows_heap_and_toast: await size("SELECT sum(pg_table_size(inhrelid)) b FROM pg_inherits WHERE inhparent='table_rows'::regclass"),
      table_rows_indexes: await size("SELECT sum(pg_indexes_size(inhrelid)) b FROM pg_inherits WHERE inhparent='table_rows'::regclass"),
      table_links_total: await size("SELECT pg_total_relation_size('table_links') b"),
      database: await size("SELECT pg_database_size(current_database()) b"),
      big_table_cells: await size("SELECT sum(pg_column_size(cells)) b FROM table_rows WHERE store_id=$1", [S_BIG]),
      big_table_partition: { name: bigPartition, rows: Number((await q(`SELECT count(*) n FROM ${bigPartition}`))[0].n), total: await size(`SELECT pg_total_relation_size('${bigPartition}') b`) },
    },
  };
}

try {
  const url = await database();
  const pool = new pg.Pool({ connectionString: url, max: POOL_MAX });
  pool.on("error", () => {});
  await pool.query("SET statement_timeout = 0");
  const out = { settings: { IMAGE, DOCKER_ARGS, PG_SETTINGS, BIG, MID, TOTAL, FILLER_ROWS, CUSTOMERS, REGIONS, RUNS, EDIT_RATE, EDIT_SECONDS, SHARING_PER_MINUTE, POOL_MAX }, startedAt: new Date().toISOString(), loadavg_start: loadavg().map(r2) };
  log("loading");
  out.load = await load(pool);
  out.machine = await machine(pool);
  log("loaded", JSON.stringify(out.load));
  await waitForLoad();
  out.loadavg_reads = loadavg().map(r2);
  out.reads = await reads(pool);
  await pool.end();
  await waitForLoad();
  out.loadavg_writes = loadavg().map(r2);
  out.writes = await writes(url);
  out.finishedAt = new Date().toISOString();
  const text = JSON.stringify(out, null, 1);
  if (process.env.OUT) writeFileSync(process.env.OUT, text);
  console.log(text);
} catch (error) {
  log("failed:", error.stack ?? error.message);
  process.exitCode = 1;
} finally {
  await cleanup();
}
