// Agent 2, part 2: what one cell edit costs through Atlas's REAL store, session check, facts loader and policy
// (commit c82d733f84), against prototypes of a row-edit path. Network delay to the database is simulated.
// Run: ATLAS_DIR=<checkout with node_modules> DB=postgres://bench@127.0.0.1:5542/postgres node 2-scale-atlas-path.mjs
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
const A = process.env.ATLAS_DIR, at = (p) => import(pathToFileURL(join(A, p)).href);
const pg = createRequire(join(A, "package.json"))("pg");
const { createPostgresStore } = await at("server/managed/postgres.mjs");
const { composeManagedServices } = await at("server/managed/composition.mjs");
const { createServiceContext, commandAudit } = await at("server/managed/service-context.mjs");
const { migrateManaged } = await at("scripts/migrate-managed.mjs");
const { buildManagedEngine } = await at("scripts/build-managed-engine.mjs");
const { configInput, tenantId } = await at("scripts/tests/helpers/identity-harness.mjs");
const { createContentServices } = await at("server/managed/content-services.mjs");
const { createContentCompatibility } = await at("server/managed/content-compatibility.mjs");
const { createCatalogCompatibility } = await at("server/managed/catalog-compatibility.mjs");

// --- round trip simulation and statement counting on the driver itself
let RTT = 0, count = 0, log = null; const orig = pg.Client.prototype.query;
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
let measured = false;
pg.Client.prototype.query = function (...a) {
  if (!measured || typeof a.at(-1) === "function") return orig.apply(this, a);
  count++; log?.push(typeof a[0] === "string" ? a[0] : a[0].text);
  if (!RTT) return orig.apply(this, a);
  return (async () => { await nap(RTT / 2); try { return await orig.apply(this, a); } finally { await nap(RTT / 2); } })();
};
const admin = new pg.Client({ connectionString: process.env.DB }); await admin.connect();
const name = "atlas_path_" + randomUUID().slice(0, 8); await admin.query(`CREATE DATABASE ${name}`);
const u = new URL(process.env.DB); u.pathname = "/" + name; const url = u.href;
await migrateManaged({ connectionString: url, ssl: false });
const store = createPostgresStore({ connectionString: url, ssl: false, poolMax: 10 });
const db = new pg.Pool({ connectionString: url, max: 4 });
const sha = (v) => createHash("sha256").update(v).digest("hex"), now = Date.now();
async function person(displayName) {
  const s = await store.transaction((tx) => tx.subjects.upsert({ tenantId, objectId: randomUUID(), displayName }));
  const ses = await store.transaction((tx) => tx.sessions.create({ subjectId: s.id, tokenHash: sha(randomBytes(9)), csrfHash: sha(randomBytes(9)), absoluteExpiresAt: new Date(now + 3.6e6), idleExpiresAt: new Date(now + 3.6e6) }));
  return { ...s, eligible: true, complete: true, groupIds: [], verifiedAt: now - 1, expiresAt: now + 3.6e6, writableUntil: now + 3.6e6, identityVersion: "1", sessionId: ses.id, sessionVersion: String(ses.version) };
}
const P = []; for (let i = 0; i < 20; i++) P.push(await person(["Bea", "Cyril", "Ada", "Dan", "Eva"][i % 5] + i));
const folder = await store.transaction(async (tx) => {
  const f = await tx.folders.create({ audit: { actorId: P[0].id, action: "fx", requestId: randomUUID() }, name: "Northwind", ownerIds: [P[0].id], accessMode: "restricted" });
  for (const p of P) await tx.grants.add({ folderId: f.id, tenantId, principalType: "user", objectId: p.objectId, role: p === P[0] ? "folder-owner" : "contributor" });
  return f;
}, { policyMutation: true });
const dir = await mkdtemp(join(tmpdir(), "eng-")); await buildManagedEngine({ outDir: dir });
const engine = await import(pathToFileURL(join(dir, "content-engine.mjs")).href);
const compat = { contentCompatibility: createContentCompatibility({ loadEngine: () => engine }), catalogCompatibility: createCatalogCompatibility({ loadEngine: () => engine }) };
let contents;
const composed = composeManagedServices({ services: { store: null, identity: configInput, cursorKeys: `it:${Buffer.alloc(32, 23).toString("base64url")}` },
  seams: { store, loadEngine: () => engine, oidcConfigurationFactory: async () => { throw 0; }, directory: { operationTimeoutMs: 1e3, async inspect() {}, async inspectGroup() {} },
    createContentServices: (c) => (contents = createContentServices({ ...c, ...compat })) } });
const blocks = composed.dependencies.blocks;
const mk = async (title, kind, text) => (await contents.create({ actor: P[0], input: { folderId: folder.id, title, kind, yaml: text, schemaVersion: kind === "document" ? "document-v1" : "1", dependencySelections: [] }, requestId: randomUUID() }));
const pick1 = (r) => r?.value ?? r;
const yaml = (n) => `diagram: "1"\nnodes:\n${Array.from({ length: n }, (_, i) => `  - id: n${i}\n`).join("")}edges: []\n`;
const docs = []; for (let i = 0; i < 20; i++) docs.push(pick1(await mk("Asset " + i, "diagram", yaml(2))).id);

// --- prototype row store, one table per "asset"
await db.query(`CREATE SCHEMA data; CREATE TABLE data.user_tables(id uuid PRIMARY KEY, change bigint NOT NULL DEFAULT 0);
CREATE TABLE data.user_rows(table_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(), position numeric NOT NULL, cells jsonb NOT NULL, version bigint NOT NULL DEFAULT 1, PRIMARY KEY(table_id,id)) WITH (fillfactor=85);
CREATE TABLE data.user_row_changes(table_id uuid NOT NULL, change bigint NOT NULL, row_id uuid NOT NULL, actor_id uuid NOT NULL, at timestamptz NOT NULL DEFAULT now(), before jsonb, after jsonb, PRIMARY KEY(table_id,change,row_id))`);
const rows = {}; for (const d of docs) { await db.query("INSERT INTO data.user_tables VALUES($1)", [d]);
  rows[d] = (await db.query(`INSERT INTO data.user_rows(table_id,position,cells) SELECT $1,g,jsonb_build_object('c1',md5(g::text),'c2','Open','c3',g,'c4','2026-01-01','c5','person '||g%40,'c6',true,'c7',g*2,'c8','note '||g) FROM generate_series(1,1000) g RETURNING id`, [d])).rows.map((r) => r.id); }
// One statement for a batch of cell edits: base values compared per CELL, changed keys only in the log.
const WRITE = (guard) => `WITH ${guard}i AS (SELECT * FROM jsonb_to_recordset($2::jsonb) AS x(id uuid, base jsonb, patch jsonb)),
 l AS (SELECT r.id, r.cells, i.base, i.patch FROM data.user_rows r JOIN i USING(id) WHERE r.table_id=$1 ${guard ? "AND EXISTS(SELECT 1 FROM g)" : ""} ORDER BY r.id FOR UPDATE OF r),
 ok AS (SELECT * FROM l WHERE cells @> base),
 n AS (UPDATE data.user_tables SET change=change+1 WHERE id=$1 AND EXISTS(SELECT 1 FROM ok) RETURNING change),
 w AS (UPDATE data.user_rows r SET cells=r.cells||ok.patch, version=r.version+1 FROM ok WHERE r.table_id=$1 AND r.id=ok.id RETURNING r.id),
 c AS (INSERT INTO data.user_row_changes(table_id,change,row_id,actor_id,before,after) SELECT $1,n.change,ok.id,$3,(SELECT jsonb_object_agg(k,ok.cells->k) FROM jsonb_object_keys(ok.patch) k),ok.patch FROM n,ok)
 SELECT (SELECT change FROM n) change,(SELECT count(*)::int FROM ok) applied,(SELECT count(*)::int FROM l) found ${guard ? ",(SELECT count(*)::int FROM g) admitted" : ""}`;
const c = createServiceContext({ store, tenantId });
const op = (d, k) => JSON.stringify([{ id: rows[d][k % 1000], base: {}, patch: { ["c" + (1 + (k % 8))]: "v" + k } }]);
const everything = (p, d, k) => store.transaction(async (tx) => { // what a kind built like document-block does today, plus event
  const s = await c.authenticate(tx, p); await tx.documents.lockShared(d); await c.refresh(tx, p, s);
  const f = await c.load(tx, p, s, "document.write", { kind: "document", id: d }); c.decide(f, p, s.now, "document.write", { kind: "document", id: d, revisionId: f.documents[d].headRevisionId });
  const r = await tx.query(WRITE(""), [d, op(d, k), p.id]);
  await tx.audit.append({ ...commandAudit(p, "table.rows.change", randomUUID()), resourceId: d, details: { rows: 1 } }); tx.outbox.enqueue({ type: "document.changed", resourceId: d, requestId: "r" }); return r.rows[0]; });
const lean = (p, d, k) => store.transaction(async (tx) => { // same decision, no audit row, no global event
  const s = await c.authenticate(tx, p); const f = await c.load(tx, p, s, "document.write", { kind: "document", id: d }); c.decide(f, p, s.now, "document.write", { kind: "document", id: d, revisionId: f.documents[d].headRevisionId });
  return (await tx.query(WRITE(""), [d, op(d, k), p.id])).rows[0]; });
// One round trip: the full policy decision is remembered with every fact it rested on, and the write statement itself
// rechecks those facts (policy epoch, session row, person, document version) under the same share lock, else does nothing.
const passes = new Map();
const GUARD = `g AS (SELECT 1 FROM public.policy_state ps, public.sessions s, public.subjects u, public.documents d WHERE ps.singleton AND ps.epoch=$4 AND s.id=$5 AND s.version=$6 AND s.revoked_at IS NULL AND s.absolute_expires_at>now() AND s.idle_expires_at>now() AND u.id=$3 AND u.suspended_at IS NULL AND d.id=$1 AND d.version=$7 AND d.deleted_at IS NULL FOR SHARE OF ps),`;
async function pass(p, d) { return store.read(async (tx) => { const s = await c.authenticate(tx, p, { effect: "mutation" }); const f = await c.load(tx, p, s, "document.write", { kind: "document", id: d }); c.decide(f, p, s.now, "document.write", { kind: "document", id: d, revisionId: f.documents[d].headRevisionId });
  return { epoch: tx.policyEpoch, version: (await tx.query("SELECT version FROM documents WHERE id=$1", [d])).rows[0].version }; }); }
const hot = new pg.Pool({ connectionString: url, max: 10 }); for (const x of [hot, db]) x.on('error', () => {});
const GW = WRITE(GUARD);
async function guarded(p, d, k, ops = op(d, k), event = false) { const key = p.id + d; for (let t = 0; t < 3; t++) { let g = passes.get(key); if (!g) passes.set(key, (g = await pass(p, d)));
  const cl = await hot.connect(); let r; try { const st = { name: "gw", text: GW, values: [d, ops, p.id, g.epoch, p.sessionId, p.sessionVersion, g.version] };
    if (!event) r = (await cl.query(st)).rows[0]; else { await cl.query("BEGIN"); r = (await cl.query(st)).rows[0]; await cl.query("WITH c AS (UPDATE event_clock SET sequence=sequence+1 WHERE singleton RETURNING sequence) INSERT INTO event_outbox(sequence,id,type,resource_id,request_id) SELECT sequence,gen_random_uuid(),'document.changed',$1,'r' FROM c", [d]); await cl.query("COMMIT"); } } finally { cl.release(); } if (r.admitted) return r; passes.delete(key); } throw Error("refused"); }

const q50 = (a, p = 0.5) => Math.round(a.sort((x, y) => x - y)[Math.floor(a.length * p)] * 10) / 10;
async function seq(f, n = 40) { for (let i = 0; i < 5; i++) await f(i); const t = []; measured = true; count = 0; for (let i = 5; i < n + 5; i++) { const s = performance.now(); await f(i); t.push(performance.now() - s); } measured = false; return { statements: count / n, p50: q50(t), p95: q50(t, 0.95) }; }
async function crowd(f, people = 20, secs = 4) { const t = []; let k = 1e4, err = 0; const end = performance.now() + secs * 1e3; measured = true;
  await Promise.all(Array.from({ length: people }, async (_, i) => { while (performance.now() < end) { const s = performance.now(); try { await f(i, k++); t.push(performance.now() - s); } catch (e) { err++; } } })); measured = false; return { perSecond: Math.round(t.length / secs), p50: q50(t), p95: q50(t, 0.95), err }; }
const out = {};
const bd = pick1(await mk("Doc", "document", "# Hello\n\ntext\n").catch((e) => { out.docErr = String(e.code ?? e); }));
for (const rtt of process.env.ONLY === 'policy' ? [] : [0, 2.2]) { RTT = rtt; const o = (out[`rtt ${rtt} ms`] = {});
  if (bd) { const def = (i) => "caption: People\ndata: |\n  Name,Age,Note\n" + Array.from({ length: 1000 }, (_, j) => `  person ${j},${j === 5 ? i : j},note ${j}\n`).join("");
    try { let b = pick1(await blocks.create({ actor: P[0], documentId: bd.id, input: { kind: "datatable", title: "t" + rtt, definition: def(0) }, requestId: randomUUID() }));
      o["one cell of a 1,000-row datatable block (existing)"] = await seq(async (i) => { b = pick1(await blocks.update({ actor: P[0], documentId: bd.id, blockId: b.id, input: { definition: def(i + 1) }, ifMatch: b.etag, requestId: randomUUID() })); }, 15); } catch (e) { out.blockErr = String(e.code ?? e) + JSON.stringify(e.problems ?? ""); } }
  let head = docs[19]; 
  o["lock heartbeat (existing)"] = await seq(() => composed.dependencies.locks?.acquire?.({ actor: P[0], documentId: head, requestId: randomUUID() }) ?? (() => { throw Error("no locks"); })()).catch((e) => String(e.message));
  o["save a 2-node diagram (existing)"] = await seq(async (i) => { const d = await store.read((tx) => tx.readModels.documents.getProjectionRecord({ tenantId, id: head })); const { aggregateEtag } = await at("server/managed/preconditions.mjs");
    return contents.save({ actor: P[0], documentId: head, input: { expectedRevisionId: d.headRevisionId, yaml: yaml(2 + (i % 5)), schemaVersion: "1", summary: "s" }, ifMatch: aggregateEtag({ tenantId, kind: "document", id: head, version: String(d.version) }), requestId: randomUUID() }); }, 15).catch((e) => String(e.message + e.code));
  for (const [n, f] of Object.entries({ "everything per cell": everything, "lean (decision in each tx)": lean, "guarded single statement": guarded, "guarded, plus Atlas's global event per edit": (p, d, k) => guarded(p, d, k, op(d, k), true) })) {
    o[n] = { alone: await seq((i) => f(P[1], docs[0], i)), "20 people, one table": await crowd((i, k) => f(P[i], docs[0], k)), "20 people, 20 tables": await crowd((i, k) => f(P[i], docs[i % 19], k)) }; }
  o["guarded, 20 cells in one batch"] = await seq((i) => guarded(P[1], docs[0], i, JSON.stringify(Array.from({ length: 20 }, (_, j) => ({ id: rows[docs[0]][(i * 20 + j) % 1000], base: {}, patch: { c1: "b" + i } })))));
}
// paced edits: how many per second until a sharing change is refused?
RTT = 2.2; for (const [n, f] of Object.entries({ lean, "guarded single statement": guarded })) for (const rate of [5, 10, 15, 20, 30, 60]) {
  measured = true; let k = 0, done = 0, stop = false; const timer = setInterval(() => { const i = k++; f(P[i % 20], docs[(i % 20) % 19], i).then(() => done++, () => {}); }, 1000 / rate); await nap(500); const t = [], bad = [];
  for (let i = 0; i < 6; i++) { const s = performance.now(); try { await store.transaction((tx) => tx.grants.add({ folderId: folder.id, tenantId, principalType: "group", objectId: randomUUID(), role: "reader" }), { policyMutation: true }); t.push(performance.now() - s); } catch (e) { bad.push(e.code); } await nap(100); }
  clearInterval(timer); await nap(500); measured = false; (out["a sharing change under paced edits"] ??= {})[`${n}, ${rate}/s`] = { p50: t.length ? q50(t) : null, max: t.length ? q50(t, 0.99) : null, refused: bad.length, of: 6, edits: done }; }
// policy change while 20 people type
RTT = 2.2; for (const [n, f] of Object.entries({ idle: null, lean, "guarded single statement": guarded })) {
  let stop = false, edits = 0; measured = true; const w = f ? Array.from({ length: 20 }, async (_, i) => { let k = i; while (!stop) { await f(P[i], docs[i % 19], (k += 20)).then(() => edits++, () => {}); } }) : []; await nap(300); const t = [], bad = [];
  for (let i = 0; i < 10; i++) { const s = performance.now(); try { await store.transaction(async (tx) => { await tx.grants.add({ folderId: folder.id, tenantId, principalType: "group", objectId: randomUUID(), role: "reader" }); }, { policyMutation: true }); t.push(performance.now() - s); } catch (e) { bad.push(`${e.code}/${e.stage ?? ""}`); } await nap(100); }
  stop = true; await Promise.all(w); measured = false; (out["a folder change while 20 people edit"] ??= {})[n] = { p50: t.length ? q50(t) : null, max: t.length ? q50(t, 0.99) : null, refused: bad, edits }; }
// one document.changed event, N open pages: the real per-reader filter, 4 scans at a time as the hub runs them
{ const { createEventServices } = await at("server/managed/event-services.mjs"); const ev = createEventServices({ store, tenantId }); for (const rtt of [0, 2.2]) { RTT = rtt; measured = true; for (const pages of [20, 100]) for (const events of [1, 10]) {
  const from = await store.read((tx) => tx.outbox.head()); for (let i = 0; i < events; i++) await store.transaction(async (tx) => tx.outbox.enqueue({ type: "document.changed", resourceId: docs[i], requestId: "r" })); let n = 0, seen = 0; count = 0; const s = performance.now();
  await Promise.all(Array.from({ length: 4 }, async () => { while (n < pages) { const p = P[(n++ % 4) + 6]; const got = (await ev.listVisible({ actor: p, after: from, limit: 100 })).items.length; seen += got; } }));
  (out["existing change stream: time until the last page has the news"] ??= {})[`${pages} pages, ${events} event(s), rtt ${rtt}`] = { ms: q50([performance.now() - s]), statements: count, delivered: seen }; } measured = false; } }
// what the guard refuses
RTT = 0; await guarded(P[5], docs[1], 1); await db.query("UPDATE sessions SET revoked_at=now(),version=version+1 WHERE id=$1", [P[5].sessionId]); out["revoked session, next edit"] = await guarded(P[5], docs[1], 2).then((r) => r, (e) => "refused: " + (e.code ?? e.message));
out["two people, same cell, same base"] = await (async () => { const id = rows[docs[2]][7], b = { c2: "Open" }; const r = await Promise.all([1, 2].map((i) => guarded(P[i], docs[2], 0, JSON.stringify([{ id, base: b, patch: { c2: "by" + i } }])))); return r.map((x) => `${x.applied} applied of ${x.found}`); })();
out["two people, different cells of one row"] = await (async () => { const id = rows[docs[2]][8]; const r = await Promise.all([1, 2].map((i) => guarded(P[i], docs[2], 0, JSON.stringify([{ id, base: i === 1 ? { c2: "Open" } : { c3: 9 }, patch: i === 1 ? { c2: "x" } : { c3: 1 } }])))); return r.map((x) => `${x.applied} applied of ${x.found}`); })();
out["edit a row someone deleted"] = await (async () => { const id = rows[docs[2]][9]; await db.query("DELETE FROM data.user_rows WHERE table_id=$1 AND id=$2", [docs[2], id]); const r = await guarded(P[1], docs[2], 0, JSON.stringify([{ id, base: {}, patch: { c2: "x" } }])); return `${r.applied} applied of ${r.found} found`; })();
console.log(JSON.stringify(out, null, 1).replace(/\n {3,}/g, " "));
await composed.close?.(); await nap(300); await hot.end(); await db.end(); await admin.query(`DROP DATABASE ${name} WITH (FORCE)`); await admin.end(); process.exit(0);
