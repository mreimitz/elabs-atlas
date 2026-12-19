// DG-584: the nightly row dump of user tables and its restore against a real PostgreSQL. The dump
// runs as the atlas_backup role (SELECT only, infra/azure/sql/30-backup-role.sql) over rows made by
// the real row store; the restore runs as a runtime role holding exactly the production grants
// (infra/azure/sql/20-runtime-grants.sql) and goes into copies of the database that have the same
// documents and no rows. Every check compares the raw tables, column by column as text, so a lost
// microsecond, digit or change log entry shows. The restore never crosses a tenant or a document:
// a document of another tenant, a store id held by another document or tenant, a document's other
// store and a link into another tenant's store are each refused, and a write that lands between
// the restore's check and its write is never overwritten.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  chmod,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { gunzipSync, gzipSync } from "node:zlib";
import pg from "pg";
import { createLoadDatabase, openLoadNode } from "./helpers/sharing-load.mjs";
import {
  addRows,
  createStore,
  deleteRows,
  setRows,
} from "../../server/managed/table-rows.mjs";
import { runTableRowsDump } from "../backup-table-rows.mjs";
import { runTableRowsRestore } from "../restore-table-rows.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

const adminUrl = process.env.ATLAS_DB_TEST_URL,
  container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !adminUrl?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const COLUMNS = [
  { key: "Name", type: "text" },
  { key: "Amount", type: "number" },
];
const withDatabase = (url, name) => {
  const u = new URL(url);
  u.pathname = `/${name}`;
  return u.href;
};
const nameOf = (url) => new URL(url).pathname.slice(1);
const as = (url, user, password) => {
  const u = new URL(url);
  u.username = user;
  u.password = password;
  return u.href;
};

const TABLES = {
  table_stores:
    "SELECT id, tenant_id, document_id, change_seq::text, row_count::text, bytes::text, tail::text, created_at::text FROM table_stores ORDER BY id",
  table_rows:
    "SELECT store_id, id, position::text, cells::text, version, created_by, created_at::text, updated_by, updated_at::text, via_form, private_answer FROM table_rows ORDER BY store_id, id",
  table_row_changes:
    "SELECT store_id, seq::text, row_id, actor, via, before::text, after::text, at::text FROM table_row_changes ORDER BY store_id, seq",
  table_links:
    "SELECT store_id, row_id, column_key, target_store_id, target_row_id FROM table_links ORDER BY store_id, row_id, column_key, target_row_id",
};
const everything = async (pool) =>
  Object.fromEntries(
    await Promise.all(
      Object.entries(TABLES).map(async ([t, sql]) => [
        t,
        (await pool.query(sql)).rows,
      ]),
    ),
  );
const nothing = {
  table_stores: [],
  table_rows: [],
  table_row_changes: [],
  table_links: [],
};

/** One connection for `fn`, always ended; a server-side end never reaches the process. */
async function withClient(url, fn) {
  const client = new pg.Client({ connectionString: url });
  client.on("error", () => {});
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end().catch(() => {});
  }
}

test("the nightly row dump, restored into a fresh database, gives the same rows, links and change log", async () => {
  const source = await createLoadDatabase(adminUrl);
  const node = await openLoadNode({ url: source.url });
  const admin = new pg.Client({ connectionString: adminUrl });
  admin.on("error", () => {});
  await admin.connect();
  const copy = (what) =>
    withDatabase(
      adminUrl,
      `atlas_rows_${what}_${randomUUID().replaceAll("-", "")}`,
    );
  const fresh = copy("fresh"),
    taken = copy("taken"),
    foreign = copy("foreign");
  const copies = [];
  const empty = await createLoadDatabase(adminUrl);
  // Every pool ends before any database is dropped; none may outlive the test.
  const pools = [];
  const openPool = (connectionString, max = 2) => {
    const p = new pg.Pool({ connectionString, max });
    p.on("error", () => {});
    pools.push(p);
    return p;
  };
  let dir;
  const password = randomBytes(24).toString("hex");
  const runtimeRole = `atlas_rt_${randomBytes(8).toString("hex")}`,
    runtimePassword = randomBytes(24).toString("hex");
  let runtimeMade = false;
  const otherTenant = randomUUID();
  try {
    const fixture = await node.seed({ people: 1, documents: 6 });
    const [alice] = fixture.typists;
    await node.close();
    const grants = (
      await readFile(
        new URL("../../infra/azure/sql/20-runtime-grants.sql", import.meta.url),
        "utf8",
      )
    ).replaceAll("atlas_runtime", runtimeRole);

    // Five documents become tables (the row store keeps rows of a table only); the last stays a
    // diagram. A fixture write with triggers off. Then the runtime role, with the production
    // grants, which the copies below inherit.
    const tables = fixture.documents.slice(0, 5);
    await withClient(source.url, async (c) => {
      await c.query("BEGIN");
      await c.query("SET LOCAL session_replication_role = replica");
      await c.query("UPDATE documents SET kind='table' WHERE id = ANY($1)", [
        tables,
      ]);
      await c.query("COMMIT");
      await c.query(
        `CREATE ROLE ${runtimeRole} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD '${runtimePassword}'`,
      );
      runtimeMade = true;
      await c.query(`BEGIN; ${grants}; COMMIT;`);
    });
    await withClient(empty.url, (c) => c.query(`BEGIN; ${grants}; COMMIT;`));

    // The copies: the same documents and people, and no rows yet.
    for (const url of [fresh, taken, foreign]) {
      await admin.query(
        `CREATE DATABASE ${nameOf(url)} TEMPLATE ${nameOf(source.url)}`,
      );
      copies.push(url);
    }
    const pool = openPool(source.url, 4);
    const freshPool = openPool(fresh);
    const takenPool = openPool(taken);
    const foreignPool = openPool(foreign);
    const emptyPool = openPool(empty.url);

    const guard = async () => ({
      actorId: alice.id,
      epoch: Number(
        (await pool.query("SELECT epoch FROM policy_state WHERE singleton"))
          .rows[0].epoch,
      ),
      credential: {
        kind: "session",
        id: alice.sessionId,
        version: alice.sessionVersion,
      },
    });
    const [docA, docB, docC, docD, docOther] = tables;
    const newStore = async (documentId) =>
      (await createStore(pool, { tenantId, documentId })).storeId;
    const a = await newStore(docA);
    const b = await newStore(docB);
    // Two tables with no rows, so an empty store comes back too.
    const c = await newStore(docC);
    const d = await newStore(docD);
    const added = await addRows(pool, {
      storeId: a,
      guard: await guard(),
      columns: COLUMNS,
      via: "browser",
      rows: Array.from({ length: 25 }, (_, i) => ({
        cells: { Name: `Row ${i + 1}`, Amount: i + 0.1234567890123 },
      })),
    });
    await setRows(pool, {
      storeId: a,
      guard: await guard(),
      columns: COLUMNS,
      via: "mcp",
      rows: [{ id: added.rows[0].id, version: 1, cells: { Amount: 99 } }],
    });
    await deleteRows(pool, {
      storeId: a,
      guard: await guard(),
      via: "browser",
      rows: [{ id: added.rows[1].id }],
    });
    const other = await addRows(pool, {
      storeId: b,
      guard: await guard(),
      columns: COLUMNS,
      via: "browser",
      rows: [{ cells: { Name: "Other" } }, { cells: { Name: "Odd é中" } }],
    });
    await pool.query(
      "INSERT INTO table_links(store_id, row_id, column_key, target_store_id, target_row_id) VALUES ($1,$2,'Next',$3,$4), ($1,$5,'Next',$6,$7)",
      [
        a,
        added.rows[2].id,
        b,
        other.rows[0].id,
        added.rows[3].id,
        a,
        added.rows[4].id,
      ],
    );

    const before = await everything(pool);
    assert.equal(before.table_stores.length, 4);
    assert.equal(before.table_rows.length, 26);
    assert.ok(before.table_row_changes.length >= 29);
    assert.equal(before.table_links.length, 2);
    assert.ok(before.table_stores.some((s) => s.tail !== "0"));
    for (const p of [freshPool, takenPool, foreignPool])
      assert.deepEqual(await everything(p), nothing);

    // The backup role, as the deployment creates it.
    await withClient(source.url, async (owner) => {
      const exists = (
        await owner.query("SELECT 1 FROM pg_roles WHERE rolname='atlas_backup'")
      ).rowCount;
      if (exists)
        await owner.query(`ALTER ROLE atlas_backup PASSWORD '${password}'`);
      else
        await owner.query(
          `CREATE ROLE atlas_backup LOGIN PASSWORD '${password}'`,
        );
      await owner.query(
        await readFile(
          new URL("../../infra/azure/sql/30-backup-role.sql", import.meta.url),
          "utf8",
        ),
      );
    });
    const backupUrl = as(source.url, "atlas_backup", password);

    // The role reads the four tables and writes none.
    await withClient(backupUrl, async (role) => {
      for (const table of Object.keys(TABLES))
        assert.ok((await role.query(`SELECT count(*) FROM ${table}`)).rowCount);
      await assert.rejects(
        role.query("UPDATE table_stores SET bytes = 0"),
        (e) => e.code === "42501",
      );
      await assert.rejects(
        role.query("DELETE FROM table_rows"),
        (e) => e.code === "42501",
      );
    });

    dir = await mkdtemp(join(tmpdir(), "atlas-rows-dump-"));
    await chmod(dir, 0o700);
    const report = await runTableRowsDump({
      argv: ["--out-dir", dir],
      env: {
        ATLAS_BACKUP_DATABASE_URL: backupUrl,
        ATLAS_BACKUP_DATABASE_TLS: "disable",
        ATLAS_BACKUP_TENANT_ID: tenantId,
      },
    });
    assert.deepEqual(
      [report.stores, report.rows, report.links, report.changes],
      [4, 26, 2, before.table_row_changes.length],
    );
    const [file] = await readdir(dir);
    assert.match(file, /^table-rows-\d{4}-\d{2}-\d{2}\.dump$/);
    assert.deepEqual(await readdir(dir), [file]);
    const dump = join(dir, file);

    // The restore connects as the runtime role, with the production grants only.
    const restore = (url, ...flags) =>
      runTableRowsRestore({
        argv: ["--file", dump, ...flags],
        env: {
          ATLAS_RESTORE_DATABASE_URL: as(url, runtimeRole, runtimePassword),
          ATLAS_RESTORE_DATABASE_TLS: "disable",
          ATLAS_RESTORE_TENANT_ID: tenantId,
        },
      });
    const reasons = (result) =>
      Object.fromEntries(result.skipped.map((s) => [s.storeId, s.reason]));

    // A preview reports what would come back and writes nothing.
    const preview = await restore(fresh);
    assert.equal(preview.tableRowsRestore, "preview");
    assert.deepEqual(preview.restored, {
      stores: 4,
      rows: 26,
      links: 2,
      changes: before.table_row_changes.length,
    });
    assert.deepEqual(preview.skipped, []);
    assert.deepEqual(await everything(freshPool), nothing);

    // A dump whose stores claim fewer bytes than their rows hold (edited, digest rewritten)
    // writes nothing: the byte count is what the table's size limit and later deletes trust.
    const objects = gunzipSync(await readFile(dump))
      .toString("utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l));
    const low = objects.map((o) =>
      o.t === "store" && o.bytes !== "0"
        ? { ...o, bytes: String(BigInt(o.bytes) - 1n) }
        : o,
    );
    const body = low.slice(0, -1).map((o) => `${JSON.stringify(o)}\n`);
    const hash = createHash("sha256");
    for (const l of body) hash.update(l);
    const lowDump = join(dir, "low-bytes.dump");
    await writeFile(
      lowDump,
      gzipSync(
        `${body.join("")}${JSON.stringify({ ...low.at(-1), sha256: `sha256:${hash.digest("hex")}` })}\n`,
      ),
      { mode: 0o600 },
    );
    await assert.rejects(
      runTableRowsRestore({
        argv: ["--file", lowDump, "--apply"],
        env: {
          ATLAS_RESTORE_DATABASE_URL: as(fresh, runtimeRole, runtimePassword),
          ATLAS_RESTORE_DATABASE_TLS: "disable",
          ATLAS_RESTORE_TENANT_ID: tenantId,
        },
      }),
      (e) => e.code === "table-rows-dump-invalid",
    );
    assert.deepEqual(await everything(freshPool), nothing);

    const applied = await restore(fresh, "--apply");
    assert.equal(applied.tableRowsRestore, "applied");
    assert.deepEqual(applied.restored, preview.restored);
    // The same stores (tail included), rows, links and change log, value for value.
    assert.deepEqual(await everything(freshPool), before);

    // A second restore overwrites nothing: the two stores that hold rows stay as they are; the
    // empty tables have nothing to overwrite and are set again to the same values.
    const again = await restore(fresh, "--apply");
    assert.deepEqual(again.restored, {
      stores: 2,
      rows: 0,
      links: 0,
      changes: 0,
    });
    assert.deepEqual(reasons(again), {
      [a]: "store-in-use",
      [b]: "store-in-use",
    });
    assert.deepEqual(await everything(freshPool), before);

    // A write between the restore's check and its write: another session holds store c's row
    // and changes it. The restore waits for it, sees the store in use and leaves it alone.
    await withClient(fresh, async (writer) => {
      await writer.query("BEGIN");
      await writer.query(
        "UPDATE table_stores SET change_seq = 1 WHERE id = $1",
        [c],
      );
      const racing = restore(fresh, "--apply");
      racing.catch(() => {});
      let waited = false;
      for (let i = 0; i < 200 && !waited; i++) {
        waited =
          (
            await admin.query(
              "SELECT 1 FROM pg_stat_activity WHERE datname = $1 AND usename = $2 AND wait_event_type = 'Lock'",
              [nameOf(fresh), runtimeRole],
            )
          ).rowCount > 0;
        if (!waited) await delay(50);
      }
      assert.ok(waited, "the restore waits for the store's lock");
      await writer.query("COMMIT");
      const raced = await racing;
      assert.deepEqual(raced.restored, {
        stores: 1,
        rows: 0,
        links: 0,
        changes: 0,
      });
      assert.deepEqual(reasons(raced), {
        [a]: "store-in-use",
        [b]: "store-in-use",
        [c]: "store-in-use",
      });
    });
    const afterRace = await everything(freshPool);
    assert.equal(
      afterRace.table_stores.find((s) => s.id === c).change_seq,
      "1",
    );
    assert.deepEqual(afterRace.table_rows, before.table_rows);
    assert.deepEqual(afterRace.table_row_changes, before.table_row_changes);

    // The documents belong to another tenant: nothing comes back, not even into a free document.
    await withClient(foreign, async (f) => {
      await f.query("BEGIN");
      await f.query("SET LOCAL session_replication_role = replica");
      await f.query(
        "UPDATE subjects SET tenant_id = $1 WHERE id IN (SELECT owner_id FROM documents WHERE id = ANY($2))",
        [otherTenant, tables],
      );
      await f.query("COMMIT");
    });
    const crossed = await restore(foreign, "--apply");
    assert.deepEqual(crossed.restored, {
      stores: 0,
      rows: 0,
      links: 0,
      changes: 0,
    });
    assert.deepEqual(reasons(crossed), {
      [a]: "document-missing",
      [b]: "document-missing",
      [c]: "document-missing",
      [d]: "document-missing",
    });
    assert.deepEqual(await everything(foreignPool), nothing);

    // Stores already there: store a's id held by another table, store b's id held by another
    // tenant for the same document, and document C with a store of another id. None is written;
    // document D, free, gets its store back.
    const placed = [
      [a, tenantId, docOther],
      [b, otherTenant, docB],
      [randomUUID(), tenantId, docC],
    ];
    for (const [id, tenant, document] of placed)
      await takenPool.query(
        "INSERT INTO table_stores(id, tenant_id, document_id) VALUES ($1, $2, $3)",
        [id, tenant, document],
      );
    const held = (await everything(takenPool)).table_stores;
    const differs = await restore(taken, "--apply");
    assert.deepEqual(differs.restored, {
      stores: 1,
      rows: 0,
      links: 0,
      changes: 0,
    });
    assert.deepEqual(reasons(differs), {
      [a]: "store-differs",
      [b]: "store-differs",
      [c]: "store-differs",
    });
    const afterDiffers = await everything(takenPool);
    assert.deepEqual(
      afterDiffers.table_stores.filter((s) => s.id !== d),
      held,
    );
    assert.deepEqual(afterDiffers.table_rows, []);
    assert.deepEqual(afterDiffers.table_row_changes, []);

    // Store a's id is free again; store b's id still belongs to another tenant. Store a comes
    // back with its rows and its link to itself; its link into the other tenant's store does not.
    await takenPool.query("DELETE FROM table_stores WHERE id = $1", [a]);
    const linked = await restore(taken, "--apply");
    assert.deepEqual(linked.restored, {
      stores: 2,
      rows: 24,
      links: 1,
      changes: before.table_row_changes.filter((x) => x.store_id === a).length,
    });
    assert.deepEqual(
      (await everything(takenPool)).table_links,
      before.table_links.filter((l) => l.target_store_id === a),
    );

    // A server without those documents takes nothing and says why.
    const none = await restore(empty.url, "--apply");
    assert.deepEqual(none.restored, {
      stores: 0,
      rows: 0,
      links: 0,
      changes: 0,
    });
    assert.equal(none.skipped.length, 4);
    assert.ok(none.skipped.every((s) => s.reason === "document-missing"));
    assert.deepEqual(await everything(emptyPool), nothing);

    // A restored table is writable again: the change numbering continues.
    const next = await addRows(freshPool, {
      storeId: a,
      guard: await guard(),
      columns: COLUMNS,
      via: "browser",
      rows: [{ cells: { Name: "After restore" } }],
    });
    assert.equal(
      next.seq,
      Number(before.table_stores.find((s) => s.id === a).change_seq) + 1,
    );
  } finally {
    // Every connection ends before a database is dropped (a forced drop ends what is left, and
    // an ended connection without a listener would end the test process).
    for (const p of pools) await p.end().catch(() => {});
    await node.close().catch(() => {});
    for (const url of copies)
      await admin
        .query(`DROP DATABASE IF EXISTS ${nameOf(url)} WITH (FORCE)`)
        .catch(() => {});
    await source.drop().catch(() => {});
    await empty.drop().catch(() => {});
    if (runtimeMade)
      await admin.query(`DROP ROLE IF EXISTS ${runtimeRole}`).catch(() => {});
    await admin.end().catch(() => {});
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});
