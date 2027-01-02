// DG-584: the nightly row dump of user tables and its restore against a real PostgreSQL. The dump
// runs as the atlas_backup role (SELECT only, infra/azure/sql/30-backup-role.sql) over rows made by
// the real row store; the restore runs as a runtime role holding exactly the production grants
// (infra/azure/sql/20-runtime-grants.sql) and goes into copies of the database that have the same
// documents and no rows. Every check compares the raw tables, column by column as text, so a lost
// microsecond, digit or change log entry shows. The restore never crosses a tenant or a document:
// a document of another tenant, a store id held by another document or tenant, a document's other
// store and a link into another tenant's store are each refused, and a write that lands between
// the restore's check and its write is never overwritten.
// DG-615 milestone 5: a restore never brings an erased row back, whether the receipts survive in
// the server or come from an exported file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  mkdir,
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
import { fileURLToPath } from "node:url";
import { inspect } from "node:util";
import { gunzipSync, gzipSync } from "node:zlib";
import pg from "pg";
import { createLoadDatabase, openLoadNode } from "./helpers/sharing-load.mjs";
import {
  addRows,
  createStore,
  deleteRows,
  restoreRows,
  setRows,
} from "../../server/managed/table-rows.mjs";
import { runTableRowsDump } from "../backup-table-rows.mjs";
import { readTableRowsDump } from "../restore-managed.mjs";
import {
  countWithoutAuthorAhead,
  runErasureReceipts,
  runTableRowsRestore,
} from "../restore-table-rows.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import { answersIn } from "../tests/helpers/answers-scope.mjs";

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
    "SELECT id, tenant_id, document_id, kind, shown_in, source_store_id, proposal_id, shown_columns::text, source_document_id, source_view, history_from::text, change_seq::text, row_count::text, bytes::text, tail::text, created_at::text FROM table_stores ORDER BY id",
  table_rows:
    "SELECT store_id, id, position::text, cells::text, version, created_by, created_at::text, updated_by, updated_at::text, via_form, private_answer FROM table_rows ORDER BY store_id, id",
  table_row_changes:
    "SELECT store_id, seq::text, row_id, actor, via, before::text, after::text, at::text FROM table_row_changes ORDER BY store_id, seq",
  table_links:
    "SELECT store_id, row_id, column_key, target_store_id, target_row_id FROM table_links ORDER BY store_id, row_id, column_key, target_row_id",
  form_answers:
    "SELECT store_id, row_id, form_id, respondent, once, at::text, gone_at::text FROM form_answers ORDER BY store_id, row_id",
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
  form_answers: [],
};

/**
 * DG-590: one answer of a form as its own write makes it, whose name the row hides. Answers the
 * row's id.
 */
const sendAnswer = async (pool, { storeId, guard, formId, once }) =>
  (
    await addRows(pool, {
      storeId,
      guard,
      columns: COLUMNS,
      via: "form",
      rows: [{ cells: { Name: "An answer" } }],
      answer: { formId, once, private: true, hidden: true, padding: 0 },
    })
  ).rows[0].id;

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

test("the nightly row dump, restored into a fresh database, gives the same rows, links, change log and answers' entries", async () => {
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
    // Who sent a hidden answer cannot delete it in the table; somebody else does.
    const { owner } = fixture;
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

    const guard = async (by = alice) => ({
      actorId: by.id,
      epoch: Number(
        (await pool.query("SELECT epoch FROM policy_state WHERE singleton"))
          .rows[0].epoch,
      ),
      credential: {
        kind: "session",
        id: by.sessionId,
        version: by.sessionVersion,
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

    // DG-590: two answers of one person whose names the rows hide; the second is deleted, and its
    // entry stays, marked, while its changes are kept.
    const form = randomUUID();
    await sendAnswer(pool, {
      storeId: a,
      guard: await guard(),
      formId: form,
      once: true,
    });
    const deletedAnswer = await sendAnswer(pool, {
      storeId: a,
      guard: await guard(),
      formId: form,
      once: false,
    });
    await deleteRows(pool, {
      storeId: a,
      guard: await guard(owner),
      via: "browser",
      rows: [{ id: deletedAnswer }],
      answers: answersIn(pool, a),
    });

    const before = await everything(pool);
    assert.equal(before.table_stores.length, 4);
    assert.equal(before.table_rows.length, 27);
    assert.ok(before.table_row_changes.length >= 32);
    assert.equal(before.form_answers.length, 2);
    assert.deepEqual(
      before.form_answers
        .filter((e) => e.gone_at !== null)
        .map((e) => [e.row_id, e.respondent]),
      [[deletedAnswer, alice.id]],
    );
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

    // The role reads the five tables and writes none.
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
      await assert.rejects(
        role.query("DELETE FROM form_answers"),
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
      [
        report.stores,
        report.rows,
        report.links,
        report.changes,
        report.answers,
      ],
      [4, 27, 2, before.table_row_changes.length, 2],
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
      rows: 27,
      links: 2,
      changes: before.table_row_changes.length,
      answers: 2,
    });
    assert.deepEqual(preview.skipped, []);
    assert.deepEqual(await everything(freshPool), nothing);

    // The runtime role puts an entry back, mark included, and may do nothing else to it.
    const sourceRuntime = as(source.url, runtimeRole, runtimePassword);
    await withClient(sourceRuntime, async (rt) => {
      for (const sql of [
        "UPDATE form_answers SET gone_at = NULL",
        "DELETE FROM form_answers",
      ])
        await assert.rejects(rt.query(sql), (e) => e.code === "42501");
    });

    // A dump whose stores claim fewer bytes than their rows hold (edited, digest rewritten)
    // writes nothing: the byte count is what the table's size limit and later deletes trust.
    const objects = gunzipSync(await readFile(dump))
      .toString("utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l));
    const restoreEdited = async (name, edited, ...flags) => {
      const body = edited.slice(0, -1).map((o) => `${JSON.stringify(o)}\n`);
      const hash = createHash("sha256");
      for (const l of body) hash.update(l);
      const path = join(dir, name);
      await writeFile(
        path,
        gzipSync(
          `${body.join("")}${JSON.stringify({ ...edited.at(-1), sha256: `sha256:${hash.digest("hex")}` })}\n`,
        ),
        { mode: 0o600 },
      );
      return runTableRowsRestore({
        argv: ["--file", path, ...flags],
        env: {
          ATLAS_RESTORE_DATABASE_URL: as(fresh, runtimeRole, runtimePassword),
          ATLAS_RESTORE_DATABASE_TLS: "disable",
          ATLAS_RESTORE_TENANT_ID: tenantId,
        },
      });
    };
    const low = objects.map((o) =>
      o.t === "store" && o.bytes !== "0"
        ? { ...o, bytes: String(BigInt(o.bytes) - 1n) }
        : o,
    );
    // DG-590: the same for an entry whose answer is gone but which says it lives, and for a marked
    // one of a row that has neither a row nor a change: nothing would ever remove it.
    const living = objects.map((o) =>
      o.t === "answer" && o.rowId === deletedAnswer
        ? { ...o, goneAt: null }
        : o,
    );
    const orphan = objects.map((o) =>
      o.t === "answer" && o.rowId === deletedAnswer
        ? { ...o, rowId: randomUUID() }
        : o,
    );
    // An entry marked before it was sent.
    const early = objects.map((o) =>
      o.t === "answer" && o.rowId === deletedAnswer
        ? { ...o, goneAt: "2001-01-01 00:00:00+00" }
        : o,
    );
    for (const [name, edited] of Object.entries({ low, living, orphan, early }))
      await assert.rejects(
        restoreEdited(`${name}.dump`, edited, "--apply"),
        (e) => e.code === "table-rows-dump-invalid",
        name,
      );
    assert.deepEqual(await everything(freshPool), nothing);

    // A dump of format version 3, from before entries were carried, brings the rows back.
    const { answers: _, ...counted } = objects.at(-1).counts;
    const older = await restoreEdited("version-3.dump", [
      { ...objects[0], version: 3 },
      ...objects.slice(1, -1).filter((o) => o.t !== "answer"),
      { ...objects.at(-1), counts: counted },
    ]);
    assert.deepEqual(older.restored, { ...preview.restored, answers: 0 });
    // DG-590: its one living answer to a form that hides names has no author any more, and the
    // report counts it; the dump of version 4 brings the entry, so its report says nothing.
    assert.equal(older.answersWithoutAuthor, 1);
    assert.equal("answersWithoutAuthor" in preview, false);

    const emptyFresh = async () => {
      for (const table of [
        "table_links",
        "table_row_changes",
        "table_rows",
        "table_stores",
      ])
        await freshPool.query(`DELETE FROM ${table}`);
      assert.deepEqual(await everything(freshPool), nothing);
    };

    // DG-592: an older release knows no kind 'import' and writes the stores of a file on its way in
    // into its dump. They are left out with their rows, links and changes and counted; everything
    // else comes back. Reverts: `if (waiting.take(o)) return;` in scripts/restore-table-rows.mjs
    // (the dump is refused whole); `importsLeftOut` in its report.
    const [waitingA, waitingB] = [randomUUID(), randomUUID()].sort();
    const at = objects.find((o) => o.t === "store").createdAt;
    const waitingRow = { [waitingA]: randomUUID(), [waitingB]: randomUUID() };
    const cells = '{"name": "Ada"}';
    const extra = {
      store: [waitingA, waitingB].map((id) => ({
        t: "store",
        id,
        documentId: null,
        kind: "import",
        shownIn: null,
        sourceStoreId: null,
        proposalId: null,
        shownColumns: null,
        sourceDocumentId: null,
        sourceView: null,
        historyFrom: at,
        changeSeq: "1",
        rowCount: "1",
        bytes: String(cells.length),
        tail: "1024",
        createdAt: at,
      })),
      row: [waitingA, waitingB].map((storeId) => ({
        t: "row",
        storeId,
        id: waitingRow[storeId],
        position: "1024",
        cells,
        version: 1,
        createdBy: alice.id,
        createdAt: at,
        updatedBy: alice.id,
        updatedAt: at,
        viaForm: null,
        privateAnswer: false,
      })),
      link: [
        {
          t: "link",
          storeId: waitingA,
          rowId: waitingRow[waitingA],
          columnKey: "other",
          targetStoreId: waitingB,
          targetRowId: waitingRow[waitingB],
        },
      ],
      change: [waitingA, waitingB].map((storeId) => ({
        t: "change",
        storeId,
        seq: "1",
        rowId: waitingRow[storeId],
        actor: alice.id,
        via: "import",
        before: null,
        after: cells,
        at,
      })),
      answer: [],
    };
    const end = objects.at(-1);
    const importing = [
      objects[0],
      ...["store", "row", "link", "change", "answer"].flatMap((t) => [
        ...objects.filter((o) => o.t === t),
        ...extra[t],
      ]),
      {
        ...end,
        counts: {
          ...end.counts,
          stores: end.counts.stores + 2,
          rows: end.counts.rows + 2,
          links: end.counts.links + 1,
          changes: end.counts.changes + 2,
        },
      },
    ];
    for (const flags of [[], ["--apply"]]) {
      const left = await restoreEdited("importing.dump", importing, ...flags);
      assert.equal(left.importsLeftOut, 2);
      assert.deepEqual(left.restored, preview.restored);
      assert.deepEqual(left.skipped, []);
      assert.ok(!left.documents.some((d) => waitingRow[d.storeId]));
    }
    assert.deepEqual(await everything(freshPool), before);
    assert.equal("importsLeftOut" in preview, false);
    await emptyFresh();

    const applied = await restore(fresh, "--apply");
    assert.equal(applied.tableRowsRestore, "applied");
    assert.deepEqual(applied.restored, preview.restored);
    // The same stores (tail included), rows, links and change log, value for value.
    assert.deepEqual(await everything(freshPool), before);
    // DG-590: the runtime role put the deleted answer's entry back already marked, with the time it
    // was sent and the time it was deleted, not those of the restore.
    const timesOf = async (p) =>
      (
        await p.query(
          "SELECT at::text, gone_at::text FROM form_answers WHERE row_id = $1",
          [deletedAnswer],
        )
      ).rows[0];
    const times = await timesOf(freshPool);
    assert.ok(times.at && times.gone_at);
    assert.deepEqual(times, await timesOf(pool));

    // A second restore overwrites nothing: the two stores that hold rows stay as they are; the
    // empty tables have nothing to overwrite and are set again to the same values.
    const again = await restore(fresh, "--apply");
    assert.deepEqual(again.restored, {
      stores: 2,
      rows: 0,
      links: 0,
      changes: 0,
      answers: 0,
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
        answers: 0,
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
      answers: 0,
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
      answers: 0,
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
      rows: 25,
      links: 1,
      changes: before.table_row_changes.filter((x) => x.store_id === a).length,
      answers: 2,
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
      answers: 0,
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

    // DG-588: what a table in Public shows (a fixed copy, the rows of a private table, a number)
    // is a store without a document of its own; the dump carries it and the restore brings it back.
    for (const [kind, columns] of [
      ["copy", null],
      // Read from an older copy: it holds that one's day and nothing else.
      ["copy", { asOf: "2026-11-30T10:00:00.000Z" }],
      ["source", { columns: ["Name"], asOf: "2026-11-30T10:00:00.000Z" }],
      ["numbers", { columns: ["Amount"], asOf: "2026-11-30T10:00:00.000Z" }],
    ]) {
      const id = randomUUID();
      const cells = JSON.stringify({ Name: `In a ${kind}` });
      await pool.query(
        `INSERT INTO table_stores(id, tenant_id, kind, shown_in, source_store_id, proposal_id, shown_columns, row_count, bytes, tail, history_from, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,1,octet_length($8::jsonb::text),1,3,'2026-12-01T10:00:00Z')`,
        [
          id,
          tenantId,
          kind,
          docB,
          a,
          randomUUID(),
          columns && JSON.stringify(columns),
          cells,
        ],
      );
      await pool.query(
        "INSERT INTO table_rows(store_id, id, position, cells, created_by, updated_by) VALUES ($1,$2,1,$3::jsonb,$4,$4)",
        [id, added.rows[2].id, cells, alice.id],
      );
    }
    const shown = await everything(pool);
    assert.equal(shown.table_stores.length, 8);
    const second = join(dir, "second");
    await mkdir(second, { mode: 0o700 });
    await runTableRowsDump({
      argv: ["--out-dir", second],
      env: {
        ATLAS_BACKUP_DATABASE_URL: backupUrl,
        ATLAS_BACKUP_DATABASE_TLS: "disable",
        ATLAS_BACKUP_TENANT_ID: tenantId,
      },
    });
    await emptyFresh();
    const [secondFile] = await readdir(second);
    const whole = await runTableRowsRestore({
      argv: ["--file", join(second, secondFile), "--apply"],
      env: {
        ATLAS_RESTORE_DATABASE_URL: as(fresh, runtimeRole, runtimePassword),
        ATLAS_RESTORE_DATABASE_TLS: "disable",
        ATLAS_RESTORE_TENANT_ID: tenantId,
      },
    });
    assert.deepEqual(whole.skipped, []);
    assert.deepEqual(await everything(freshPool), shown);
    // DG-593: the day their values are from comes back too, beside the day they were taken. Revert:
    // `shown_columns - 'asOf'` in the store query of server/managed/table-rows-dump.mjs. Only for a
    // copy of a whole table: `o.shownColumns !== null ||` in `storeLine` (scripts/restore-table-rows.mjs)
    // refuses the whole dump.
    const { rows: dated } = await freshPool.query(
      "SELECT kind, shown_columns->>'asOf' AS day FROM table_stores WHERE kind<>'table' ORDER BY kind, day NULLS FIRST",
    );
    assert.deepEqual(dated, [
      { kind: "copy", day: null },
      ...["copy", "numbers", "source"].map((kind) => ({
        kind,
        day: "2026-11-30T10:00:00.000Z",
      })),
    ]);

    // DG-590: a restore does not keep a deleted answer longer. Its changes in this dump are older
    // than the kept days; the next clean-up after the restore takes them, and the entry with them.
    await emptyFresh();
    const daysAgo = (n) => new Date(Date.now() - n * 86_400_000).toISOString();
    const aged = objects.map((o) =>
      o.rowId !== deletedAnswer
        ? o
        : o.t === "change"
          ? { ...o, at: daysAgo(100) }
          : o.t === "answer"
            ? { ...o, at: daysAgo(101), goneAt: daysAgo(100) }
            : o,
    );
    const agedChanges = aged.filter(
      (o) => o.t === "change" && o.rowId === deletedAnswer,
    ).length;
    assert.equal(agedChanges, 2);
    assert.equal(
      (await restoreEdited("aged.dump", aged, "--apply")).restored.answers,
      2,
    );
    assert.equal((await everything(freshPool)).form_answers.length, 2);
    await withClient(as(fresh, runtimeRole, runtimePassword), async (rt) =>
      assert.equal(
        (
          await rt.query(
            "SELECT public.prune_table_row_changes(90, 1000)::int AS n",
          )
        ).rows[0].n,
        agedChanges,
      ),
    );
    const pruned = await everything(freshPool);
    assert.ok(
      pruned.table_row_changes.every((x) => x.row_id !== deletedAnswer),
    );
    assert.deepEqual(
      pruned.form_answers,
      before.form_answers.filter((e) => e.row_id !== deletedAnswer),
    );

    // DG-590: the person has answered the same form in another table since. The restore writes
    // nothing at all and says so without the person: not in the error, not on the command's
    // output, and PostgreSQL refuses no statement, so its log has nothing to quote either.
    await emptyFresh();
    const { storeId: since } = await createStore(freshPool, {
      tenantId,
      documentId: docOther,
    });
    await sendAnswer(freshPool, {
      storeId: since,
      guard: await guard(),
      formId: form,
      once: true,
    });
    const answered = await everything(freshPool);
    assert.equal(answered.form_answers[0].respondent, alice.id);
    const clashEnv = {
      ATLAS_RESTORE_DATABASE_URL: as(fresh, runtimeRole, runtimePassword),
      ATLAS_RESTORE_DATABASE_TLS: "disable",
      ATLAS_RESTORE_TENANT_ID: tenantId,
    };
    const SENTENCE =
      "This form already has an answer from the same person in another table; nothing was restored.";
    const refusals = [];
    const clash = await runTableRowsRestore({
      argv: ["--file", dump, "--apply"],
      env: clashEnv,
      deps: {
        createClient: (options) => {
          const client = new pg.Client(options);
          const query = client.query.bind(client);
          client.query = (...args) =>
            query(...args).catch((error) => {
              refusals.push(error.code);
              throw error;
            });
          return client;
        },
      },
    }).then(
      () => assert.fail("the restore went through"),
      (error) => error,
    );
    assert.deepEqual(
      [clash.code, clash.message],
      ["table-rows-answer-clash", SENTENCE],
    );
    assert.ok(!inspect(clash, { depth: 9 }).includes(alice.id));
    assert.deepEqual(refusals, []);
    const command = await new Promise((done) =>
      execFile(
        process.execPath,
        [
          fileURLToPath(new URL("../restore-table-rows.mjs", import.meta.url)),
          "--file",
          dump,
          "--apply",
        ],
        { env: { PATH: process.env.PATH, ...clashEnv } },
        (error, stdout, stderr) =>
          done({ code: error?.code ?? 0, stdout, stderr }),
      ),
    );
    assert.deepEqual([command.code, command.stdout], [1, ""]);
    assert.deepEqual(JSON.parse(command.stderr), {
      tableRowsRestore: "failed",
      code: "table-rows-answer-clash",
      message: SENTENCE,
    });
    assert.deepEqual(await everything(freshPool), answered);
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

// DG-593: a published copy that comes back from a dump shows no row that its table lost since. The
// dump holds a table and its copy, and a second copy whose table is removed for good afterwards.
// Revert notes, each in scripts/restore-table-rows.mjs unless named otherwise:
//   rule 1 (tables first, also in one run): restore each store where its line is read, and in
//     "both" the copy, whose id sorts before its table's, is left out as `source-gone`;
//   rule 2: without the `dropLeftRows` loop at the end of applyTableRowsDump, "kept" gets five rows;
//   rule 3: without the `source-gone` lines of restoreStore, the second copy comes back unasked;
//   rule 4: without the `copyWithoutSource` branch at the end of applyTableRowsDump there is no
//     preview of that one copy, and without its `table-copy-has-source` check the refusal is gone;
//   rule 5: without `st.source_store_id` in the two receipt checks of migration 180, the erased row
//     stays in the first copy, and in the second one when its receipt arrives last;
//   a table in the Trash: with `AND EXISTS (SELECT 1 FROM documents d WHERE d.id = st.document_id
//     AND d.deleted_at IS NULL)` in lockSources, that copy is previewed instead of refused;
//   a delete meanwhile: without `FOR NO KEY UPDATE OF st` in lockSources and `FOR UPDATE` in
//     restoreStore the delete does not wait, and its row comes back in the copy.
test("a copy restored from the row dump shows no row its table lost since, and comes back without its table only when asked (DG-593)", async () => {
  const source = await createLoadDatabase(adminUrl);
  const node = await openLoadNode({ url: source.url });
  const admin = new pg.Client({ connectionString: adminUrl });
  admin.on("error", () => {});
  await admin.connect();
  const copy = (what) =>
    withDatabase(
      adminUrl,
      `atlas_copies_${what}_${randomUUID().replaceAll("-", "")}`,
    );
  const kept = copy("kept"),
    both = copy("both");
  const copies = [];
  const pools = [];
  const openPool = (connectionString, max = 2) => {
    const p = new pg.Pool({ connectionString, max });
    p.on("error", () => {});
    pools.push(p);
    return p;
  };
  /** Fixture writes that no route makes, with the triggers off. */
  const asOwner = (url, fn) =>
    withClient(url, async (c) => {
      await c.query("BEGIN");
      await c.query("SET LOCAL session_replication_role = replica");
      await fn(c);
      await c.query("COMMIT");
    });
  const dropStores = async (c, stores) => {
    for (const table of ["table_links", "table_row_changes", "table_rows"])
      await c.query(`DELETE FROM ${table} WHERE store_id = ANY($1::uuid[])`, [
        stores,
      ]);
    await c.query("DELETE FROM table_stores WHERE id = ANY($1::uuid[])", [
      stores,
    ]);
  };
  let dir;
  const password = randomBytes(24).toString("hex");
  const runtimeRole = `atlas_rt_${randomBytes(8).toString("hex")}`,
    runtimePassword = randomBytes(24).toString("hex");
  let runtimeMade = false;
  try {
    const fixture = await node.seed({ people: 1, documents: 3 });
    const [alice] = fixture.typists;
    await node.close();
    const grants = (
      await readFile(
        new URL("../../infra/azure/sql/20-runtime-grants.sql", import.meta.url),
        "utf8",
      )
    ).replaceAll("atlas_runtime", runtimeRole);
    const [docA, docB, shownIn] = fixture.documents;
    await asOwner(source.url, (c) =>
      c.query("UPDATE documents SET kind='table' WHERE id = ANY($1)", [
        [docA, docB],
      ]),
    );
    await withClient(source.url, async (c) => {
      await c.query(
        `CREATE ROLE ${runtimeRole} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD '${runtimePassword}'`,
      );
      runtimeMade = true;
      await c.query(`BEGIN; ${grants}; COMMIT;`);
    });
    let pool = openPool(source.url, 4);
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
    const a = (await createStore(pool, { tenantId, documentId: docA })).storeId;
    const b = (await createStore(pool, { tenantId, documentId: docB })).storeId;
    const fill = async (storeId, names) =>
      (
        await addRows(pool, {
          storeId,
          guard: await guard(),
          columns: COLUMNS,
          via: "browser",
          rows: names.map((Name, i) => ({ cells: { Name, Amount: i + 0.5 } })),
        })
      ).rows.map((r) => r.id);
    const rowsA = await fill(a, [
      "Stays",
      "Deleted",
      "Deleted and undone",
      "Undone, its changes gone",
      "Erased",
      "Stays too",
    ]);
    const rowsB = await fill(b, ["First", "Second"]);
    const wasA = (
      await pool.query(
        "SELECT id, position::text, cells FROM table_rows WHERE store_id = $1",
        [a],
      )
    ).rows;
    // Each copy's id sorts before its table's, so the dump names the copy first.
    const copyA = "00000000-0000-4000-8000-00000000000a",
      copyB = "00000000-0000-4000-8000-00000000000b";
    const requestB = randomUUID();
    for (const [id, from, requestId] of [
      [copyA, a, randomUUID()],
      [copyB, b, requestB],
    ]) {
      await pool.query(
        `INSERT INTO table_stores(id, tenant_id, kind, shown_in, source_store_id, proposal_id, shown_columns, row_count, bytes, tail)
         SELECT $1, $2, 'source', $3, $4, $5, '{"columns":["Name","Amount"]}'::jsonb, count(*), sum(octet_length(cells::text)), max(position)
           FROM table_rows WHERE store_id = $4`,
        [id, tenantId, shownIn, from, requestId],
      );
      await pool.query(
        "INSERT INTO table_rows(store_id, id, position, cells, created_by, updated_by) SELECT $1, id, position, cells, created_by, updated_by FROM table_rows WHERE store_id = $2",
        [id, from],
      );
    }

    // The nightly dump, with both tables and both copies.
    await withClient(source.url, async (owner) => {
      const exists = (
        await owner.query("SELECT 1 FROM pg_roles WHERE rolname='atlas_backup'")
      ).rowCount;
      await owner.query(
        `${exists ? "ALTER" : "CREATE"} ROLE atlas_backup LOGIN PASSWORD '${password}'`,
      );
      await owner.query(
        await readFile(
          new URL("../../infra/azure/sql/30-backup-role.sql", import.meta.url),
          "utf8",
        ),
      );
    });
    dir = await mkdtemp(join(tmpdir(), "atlas-copy-restore-"));
    await chmod(dir, 0o700);
    await runTableRowsDump({
      argv: ["--out-dir", dir],
      env: {
        ATLAS_BACKUP_DATABASE_URL: as(source.url, "atlas_backup", password),
        ATLAS_BACKUP_DATABASE_TLS: "disable",
        ATLAS_BACKUP_TENANT_ID: tenantId,
      },
    });
    const [dumpName] = await readdir(dir);
    const dump = join(dir, dumpName);

    // Both copies are lost. Then their table loses rows, which reaches no copy any more: one is
    // deleted, two are deleted and brought back (the changes of one are pruned since), one is
    // erased, which leaves a receipt for the table alone.
    await asOwner(source.url, (c) => dropStores(c, [copyA, copyB]));
    const undone = [rowsA[2], rowsA[3]];
    await deleteRows(pool, {
      storeId: a,
      guard: await guard(),
      via: "browser",
      rows: [rowsA[1], ...undone].map((id) => ({ id })),
    });
    await restoreRows(pool, {
      storeId: a,
      guard: await guard(),
      columns: COLUMNS,
      via: "browser",
      rows: wasA.filter((r) => undone.includes(r.id)),
    });
    await asOwner(source.url, async (c) => {
      const pruned = await c.query(
        "DELETE FROM table_row_changes WHERE store_id = $1 AND row_id = $2 AND after IS NULL",
        [a, rowsA[3]],
      );
      assert.equal(pruned.rowCount, 1);
    });
    await withClient(as(source.url, runtimeRole, runtimePassword), async (rt) =>
      assert.equal(
        (
          await rt.query(
            "SELECT public.erase_table_rows($1, $2::uuid[], $3) AS n",
            [a, [rowsA[4]], alice.id],
          )
        ).rows[0].n,
        1,
      ),
    );
    // The second table is removed for good, with its rows.
    await asOwner(source.url, async (c) => {
      await dropStores(c, [b]);
      await c.query("DELETE FROM documents WHERE id = $1", [docB]);
    });
    await pool.end();
    for (const url of [kept, both]) {
      await admin.query(
        `CREATE DATABASE ${nameOf(url)} TEMPLATE ${nameOf(source.url)}`,
      );
      copies.push(url);
    }
    // "both" also lost the first table's rows, which come back in the same run as the copy.
    await asOwner(both, (c) => dropStores(c, [a]));
    pool = openPool(source.url);
    const keptPool = openPool(kept);
    const bothPool = openPool(both);

    const env = (url) => ({
      ATLAS_RESTORE_DATABASE_URL: as(url, runtimeRole, runtimePassword),
      ATLAS_RESTORE_DATABASE_TLS: "disable",
      ATLAS_RESTORE_TENANT_ID: tenantId,
    });
    const restore = (url, ...argv) =>
      runTableRowsRestore({ argv: ["--file", dump, ...argv], env: env(url) });
    const rowsOf = async (p, store) =>
      (
        await p.query(
          "SELECT id FROM table_rows WHERE store_id = $1 ORDER BY position",
          [store],
        )
      ).rows.map((r) => r.id);
    const countersMatch = async (p) =>
      assert.equal(
        (
          await p.query(
            "SELECT 1 FROM table_stores s WHERE s.row_count <> (SELECT count(*) FROM table_rows r WHERE r.store_id = s.id) OR s.bytes <> (SELECT COALESCE(sum(octet_length(r.cells::text)), 0) FROM table_rows r WHERE r.store_id = s.id)",
          )
        ).rowCount,
        0,
      );
    const reasons = (report) =>
      Object.fromEntries(report.skipped.map((s) => [s.storeId, s.reason]));

    // The table is there: its copy comes back without what the table lost, and the table itself
    // is left as it is. The copy whose table is gone is not brought back, and the report says so.
    const untouched = await everything(keptPool);
    const preview = await restore(kept);
    assert.deepEqual(await everything(keptPool), untouched);
    const back = await restore(kept, "--apply");
    assert.deepEqual(back, { ...preview, tableRowsRestore: "applied" });
    assert.deepEqual(reasons(back), {
      [a]: "store-in-use",
      [b]: "document-missing",
      [copyB]: "source-gone",
    });
    assert.deepEqual(back.copies, [
      { storeId: copyA, leftOut: 2, undecided: 1 },
    ]);
    assert.equal(back.reErased, 1);
    assert.deepEqual([back.restored.stores, back.restored.rows], [1, 3]);
    assert.deepEqual(await rowsOf(keptPool, copyA), [rowsA[0], rowsA[5]]);
    const after = await everything(keptPool);
    assert.deepEqual(
      after.table_stores.filter((s) => s.id !== copyA),
      untouched.table_stores,
    );
    assert.deepEqual(
      after.table_rows.filter((r) => r.store_id !== copyA),
      untouched.table_rows,
    );
    await countersMatch(keptPool);
    // The report names no person and no cell.
    for (const secret of [alice.id, "Stays", "Deleted", ...rowsA])
      assert.ok(!JSON.stringify(back).includes(secret));

    // Asked for by name, the copy without its table is previewed first and written only then.
    const alone = await restore(kept, "--copy-without-source", copyB);
    assert.equal(alone.tableRowsRestore, "preview");
    const { notes, ...counts } = alone.copyWithoutSource;
    assert.deepEqual(counts, {
      storeId: copyB,
      receipts: 0,
      rows: 2,
      leftOut: 0,
    });
    assert.match(notes.join(" "), /may be included.*not carried over yet/);
    assert.deepEqual(await everything(keptPool), after);
    await assert.rejects(
      restore(kept, "--copy-without-source", copyA, "--apply"),
      (error) => error.code === "table-copy-has-source",
    );
    assert.deepEqual(await everything(keptPool), after);
    // DG-593: never into Public, and not while a request to go there waits. Revert: in
    // restore-table-rows.mjs delete the line that calls `requireOutsidePublic`; the preview then
    // answers and nothing is refused.
    const {
      rows: [{ folder_id: place, head_revision_id: revision }],
    } = await keptPool.query(
      "SELECT folder_id, head_revision_id FROM documents WHERE id = $1",
      [shownIn],
    );
    const publicRoot = randomUUID();
    await asOwner(kept, (c) =>
      c.query(
        "INSERT INTO folders(id, parent_id, name, access_mode, policy_revision, slot) VALUES ($1, NULL, 'Public', 'restricted', $2, 'public-root')",
        [publicRoot, randomUUID()],
      ),
    );
    const moveTo = (folderId) =>
      asOwner(kept, (c) =>
        c.query("UPDATE documents SET folder_id = $2 WHERE id = $1", [
          shownIn,
          folderId,
        ]),
      );
    const notIntoPublic = async () => {
      for (const more of [[], ["--apply"]])
        await assert.rejects(
          restore(kept, "--copy-without-source", copyB, ...more),
          (error) => error.code === "table-copy-in-public",
        );
      assert.deepEqual(await everything(keptPool), after);
    };
    await moveTo(publicRoot);
    await notIntoPublic();
    await moveTo(place);
    await asOwner(kept, (c) =>
      c.query(
        "INSERT INTO proposals(id, target_folder_id, submitted_document_id, submitted_revision_id, author_id, status) VALUES ($1, $2, $3, $4, $5, 'submitted')",
        [requestB, publicRoot, shownIn, revision, alice.id],
      ),
    );
    await notIntoPublic();
    await asOwner(kept, (c) =>
      c.query("DELETE FROM proposals WHERE id = $1", [requestB]),
    );
    // Until the restore is written, the document and the folder it lies in cannot be moved.
    // Revert: in restore-table-rows.mjs delete the line that calls `holdPlace`; both changes then
    // go through at once and `blocked` stays empty.
    const blocked = [];
    await runTableRowsRestore({
      argv: ["--file", dump, "--copy-without-source", copyB, "--apply"],
      env: env(kept),
      deps: {
        createClient: (options) => {
          const client = new pg.Client(options);
          const query = client.query.bind(client);
          client.query = async (...args) => {
            if (args[0] === "COMMIT")
              for (const [change, id] of [
                [
                  "UPDATE documents SET folder_id = folder_id WHERE id = $1",
                  shownIn,
                ],
                [
                  "UPDATE folders SET parent_id = parent_id WHERE id = $1",
                  place,
                ],
              ])
                await withClient(kept, async (c) => {
                  await c.query("SET session_replication_role = replica");
                  await c.query("SET lock_timeout = '500ms'");
                  await c.query(change, [id]).catch((error) => {
                    blocked.push(error.code);
                  });
                });
            return query(...args);
          };
          return client;
        },
      },
    });
    assert.deepEqual(blocked, ["55P03", "55P03"]);
    assert.deepEqual(await rowsOf(keptPool, copyB), rowsB);
    assert.deepEqual(await rowsOf(keptPool, copyA), [rowsA[0], rowsA[5]]);

    // The receipt of the removed table arrives after its copy came back: the row leaves the copy.
    const file = join(dir, "receipts.json");
    await writeFile(
      file,
      JSON.stringify({
        kind: "atlas-table-erasures",
        version: 1,
        tenantId,
        receipts: [
          {
            store: b,
            row: rowsB[0],
            actor: alice.id,
            at: new Date(Date.now() - 60_000).toISOString(),
          },
        ],
      }),
    );
    const receipts = () =>
      runErasureReceipts({
        argv: ["erasures", "apply", "--file", file, "--apply"],
        env: env(kept),
      });
    const applied = await receipts();
    assert.deepEqual([applied.recorded, applied.reErased], [1, 1]);
    assert.deepEqual(await rowsOf(keptPool, copyB), [rowsB[1]]);
    const again = await receipts();
    assert.deepEqual([again.recorded, again.reErased], [0, 0]);
    await countersMatch(keptPool);
    // Lost once more: the receipt is known now, and the row it names stays out.
    await asOwner(kept, (c) => dropStores(c, [copyB]));
    const known = (
      await restore(kept, "--copy-without-source", copyB, "--apply")
    ).copyWithoutSource;
    assert.deepEqual([known.receipts, known.rows, known.leftOut], [1, 1, 1]);
    assert.equal(known.notes.length, 1);
    assert.deepEqual(await rowsOf(keptPool, copyB), [rowsB[1]]);
    await countersMatch(keptPool);

    // A table whose document is in the Trash is still there to compare with: its copy is not
    // brought back without it.
    const inTrash = (at) =>
      asOwner(kept, (c) =>
        c.query("UPDATE documents SET deleted_at = $2 WHERE id = $1", [
          docA,
          at,
        ]),
      );
    await inTrash(new Date());
    const trashed = await everything(keptPool);
    await assert.rejects(
      restore(kept, "--copy-without-source", copyA, "--apply"),
      (error) => error.code === "table-copy-has-source",
    );
    assert.deepEqual(await everything(keptPool), trashed);
    await inTrash(null);

    // A row deleted while the restore brings the copy back, on two connections: the restore stops
    // before its COMMIT, the delete waits for the table it holds, and then finds the new copy. The
    // delete takes the store first, in a statement of its own, as both callers of `deleteRows` do.
    // Without a receipt here, so that only the restore's own locks hold the table.
    await asOwner(kept, async (c) => {
      await dropStores(c, [copyA]);
      await c.query("DELETE FROM table_erasures WHERE store_id = $1", [a]);
    });
    let restorer, reached, commit;
    const written = new Promise((resolve) => (reached = resolve));
    const held = new Promise((resolve) => (commit = resolve));
    const restoring = runTableRowsRestore({
      argv: ["--file", dump, "--apply"],
      env: env(kept),
      deps: {
        createClient: (options) => {
          restorer = new pg.Client(options);
          const query = restorer.query.bind(restorer);
          restorer.query = async (...args) => {
            if (args[0] === "COMMIT") {
              reached();
              await held;
            }
            return query(...args);
          };
          return restorer;
        },
      },
    });
    await Promise.race([written, restoring]);
    const byAlice = await guard();
    const deleting = withClient(kept, async (c) => {
      await c.query("BEGIN");
      await c.query(
        "SELECT id FROM table_stores WHERE id = $1 FOR NO KEY UPDATE",
        [a],
      );
      const done = await deleteRows(c, {
        storeId: a,
        guard: byAlice,
        via: "browser",
        rows: [{ id: rowsA[5] }],
      });
      await c.query("COMMIT");
      return done;
    });
    let waits = false;
    try {
      for (let i = 0; i < 200 && !waits; i++) {
        waits =
          (
            await admin.query(
              "SELECT 1 FROM pg_stat_activity WHERE $1::int = ANY(pg_blocking_pids(pid))",
              [restorer.processID],
            )
          ).rowCount > 0;
        if (!waits) await delay(25);
      }
    } finally {
      commit();
      await Promise.allSettled([restoring, deleting]);
    }
    assert.deepEqual((await restoring).copies, [
      { storeId: copyA, leftOut: 3, undecided: 1 },
    ]);
    assert.equal((await deleting).deleted, 1);
    assert.ok(waits, "the delete waits for the restore");
    assert.deepEqual(await rowsOf(keptPool, copyA), [rowsA[0]]);
    await countersMatch(keptPool);

    // Table and copy lost together: both come back in one run, as the dump has them, without the
    // erased row in either.
    const whole = await restore(both, "--apply");
    assert.deepEqual(reasons(whole), {
      [b]: "document-missing",
      [copyB]: "source-gone",
    });
    assert.deepEqual(whole.copies, [
      { storeId: copyA, leftOut: 0, undecided: 0 },
    ]);
    assert.equal(whole.reErased, 2);
    const left = rowsA.filter((id) => id !== rowsA[4]);
    assert.deepEqual(await rowsOf(bothPool, a), left);
    assert.deepEqual(await rowsOf(bothPool, copyA), left);
    await countersMatch(bothPool);
  } finally {
    for (const p of pools) await p.end().catch(() => {});
    await node.close().catch(() => {});
    for (const url of copies)
      await admin
        .query(`DROP DATABASE IF EXISTS ${nameOf(url)} WITH (FORCE)`)
        .catch(() => {});
    await source.drop().catch(() => {});
    if (runtimeMade)
      await admin.query(`DROP ROLE IF EXISTS ${runtimeRole}`).catch(() => {});
    await admin.end().catch(() => {});
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

// DG-615 milestone 5: a restore never brings an erased row back. The dump is taken before the
// erasure; the row dump restore into a database that lost the tables erases the row again from
// its receipt, and a restore to a moment before the erasure gets the receipts carried over and
// erases again too. The person who erased is gone (no subject row anywhere afterwards), and the
// switch is not read: a receipt is a promise already made, and it must hold even if the switch is
// later turned off. Applying the same receipts again writes nothing and erases nothing.
const RECEIPTS =
  "SELECT store_id, row_id, tenant_id, actor, at::text FROM table_erasures ORDER BY store_id, row_id";

test("an erased row stays erased after a row dump restore and after a restore to a moment, whoever erased it (DG-615)", async () => {
  const source = await createLoadDatabase(adminUrl);
  const node = await openLoadNode({ url: source.url });
  const admin = new pg.Client({ connectionString: adminUrl });
  admin.on("error", () => {});
  await admin.connect();
  const copy = (what) =>
    withDatabase(
      adminUrl,
      `atlas_erase_${what}_${randomUUID().replaceAll("-", "")}`,
    );
  const pit = copy("pit"),
    lost = copy("lost"),
    bare = copy("bare");
  const copies = [];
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
  // The person who erases: a member of the workspace when erasing, gone afterwards.
  const ghost = randomUUID();
  try {
    const fixture = await node.seed({ people: 1, documents: 3 });
    const [alice] = fixture.typists;
    // Who sent a hidden answer cannot delete it in the table; somebody else does.
    const { owner } = fixture;
    await node.close();
    const grants = (
      await readFile(
        new URL("../../infra/azure/sql/20-runtime-grants.sql", import.meta.url),
        "utf8",
      )
    ).replaceAll("atlas_runtime", runtimeRole);
    const [docA, docB, docC] = fixture.documents;
    await withClient(source.url, async (c) => {
      await c.query("BEGIN");
      await c.query("SET LOCAL session_replication_role = replica");
      await c.query("UPDATE documents SET kind='table' WHERE id = ANY($1)", [
        [docA, docB, docC],
      ]);
      await c.query("COMMIT");
      await c.query(
        `CREATE ROLE ${runtimeRole} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD '${runtimePassword}'`,
      );
      runtimeMade = true;
      await c.query(`BEGIN; ${grants}; COMMIT;`);
    });
    const runtime = (url) => as(url, runtimeRole, runtimePassword);

    let pool = openPool(source.url, 4);
    const guard = async (by = alice) => ({
      actorId: by.id,
      epoch: Number(
        (await pool.query("SELECT epoch FROM policy_state WHERE singleton"))
          .rows[0].epoch,
      ),
      credential: {
        kind: "session",
        id: by.sessionId,
        version: by.sessionVersion,
      },
    });
    const a = (await createStore(pool, { tenantId, documentId: docA })).storeId;
    const b = (await createStore(pool, { tenantId, documentId: docB })).storeId;
    const rowsA = (
      await addRows(pool, {
        storeId: a,
        guard: await guard(),
        columns: COLUMNS,
        via: "browser",
        rows: Array.from({ length: 4 }, (_, i) => ({
          cells: { Name: `Row ${i + 1}`, Amount: i + 0.5 },
        })),
      })
    ).rows.map((r) => r.id);
    const rowsB = (
      await addRows(pool, {
        storeId: b,
        guard: await guard(),
        columns: COLUMNS,
        via: "browser",
        rows: [{ cells: { Name: "Other" } }, { cells: { Name: "Odd é中" } }],
      })
    ).rows.map((r) => r.id);
    await setRows(pool, {
      storeId: a,
      guard: await guard(),
      columns: COLUMNS,
      via: "mcp",
      rows: [{ id: rowsA[1], version: 1, cells: { Amount: 99 } }],
    });
    // Links from and to the rows erased below, across both tables.
    await pool.query(
      "INSERT INTO table_links(store_id, row_id, column_key, target_store_id, target_row_id) VALUES ($1,$2,'Next',$3,$4), ($3,$5,'Next',$1,$6), ($1,$7,'Next',$1,$6), ($1,$8,'Next',$3,$5)",
      [a, rowsA[0], b, rowsB[0], rowsB[1], rowsA[1], rowsA[2], rowsA[3]],
    );
    // DG-590: three answers of one person. One is erased below, one is deleted now and erased
    // below (its entry is in the dump, marked), and one stays.
    const forms = [randomUUID(), randomUUID(), randomUUID()];
    const answers = [];
    for (const formId of forms)
      answers.push(
        await sendAnswer(pool, {
          storeId: a,
          guard: await guard(),
          formId,
          once: true,
        }),
      );
    await deleteRows(pool, {
      storeId: a,
      guard: await guard(owner),
      via: "browser",
      rows: [{ id: answers[1] }],
      answers: answersIn(pool, a),
    });
    const beforeErasure = await everything(pool);
    assert.equal(beforeErasure.form_answers.length, 3);

    // A copy as the database stood before the erasure: what a restore to a moment brings back.
    await pool.end();
    await admin.query(
      `CREATE DATABASE ${nameOf(pit)} TEMPLATE ${nameOf(source.url)}`,
    );
    copies.push(pit);

    // The nightly dump, taken before the erasure.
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
    dir = await mkdtemp(join(tmpdir(), "atlas-erase-restore-"));
    await chmod(dir, 0o700);
    await runTableRowsDump({
      argv: ["--out-dir", dir],
      env: {
        ATLAS_BACKUP_DATABASE_URL: as(source.url, "atlas_backup", password),
        ATLAS_BACKUP_DATABASE_TLS: "disable",
        ATLAS_BACKUP_TENANT_ID: tenantId,
      },
    });
    const [dumpName] = await readdir(dir);
    const dump = join(dir, dumpName);

    // The erasure, by a person who is then removed from the workspace and the database.
    pool = openPool(source.url, 4);
    const since = (await pool.query("SELECT clock_timestamp() AS t")).rows[0].t;
    await pool.query(
      "INSERT INTO subjects (id, tenant_id, object_id, display_name) VALUES ($1, $2, $3, 'Leaves soon')",
      [ghost, tenantId, randomUUID()],
    );
    await withClient(runtime(source.url), async (rt) => {
      for (const [store, rows] of [
        [a, [rowsA[1], answers[0], answers[1]]],
        [b, [rowsB[0]]],
      ])
        assert.equal(
          (
            await rt.query(
              "SELECT public.erase_table_rows($1, $2::uuid[], $3) AS n",
              [store, rows, ghost],
            )
          ).rows[0].n,
          rows.length,
        );
    });
    await withClient(source.url, async (c) => {
      await c.query("BEGIN");
      await c.query("SET LOCAL session_replication_role = replica");
      await c.query("DELETE FROM subjects WHERE id = $1", [ghost]);
      await c.query("COMMIT");
    });
    const truth = await everything(pool);
    const receipts = (await pool.query(RECEIPTS)).rows;
    assert.equal(receipts.length, 4);
    assert.equal(truth.table_rows.length, beforeErasure.table_rows.length - 3);
    assert.deepEqual(
      truth.form_answers.map((e) => e.row_id),
      [answers[2]],
    );
    assert.ok(
      truth.table_links.every(
        (l) =>
          ![l.row_id, l.target_row_id].some(
            (r) => r === rowsA[1] || r === rowsB[0],
          ),
      ),
    );
    assert.ok(truth.table_links.length >= 1);

    // Two databases that lost both tables (their stores, rows, changes and links): "lost" kept
    // the receipts, which have no foreign key and outlive the table (a row dump restore into the
    // same server); "bare" lost them too, as a server rebuilt from the backups does, which carry
    // no receipts (content-coverage: excluded).
    await pool.end();
    for (const url of [lost, bare]) {
      await admin.query(
        `CREATE DATABASE ${nameOf(url)} TEMPLATE ${nameOf(source.url)}`,
      );
      copies.push(url);
      await withClient(url, async (c) => {
        await c.query("BEGIN");
        await c.query("SET LOCAL session_replication_role = replica");
        for (const table of [
          "table_links",
          "table_row_changes",
          "table_rows",
          "form_answers",
        ])
          await c.query(`DELETE FROM ${table}`);
        await c.query("DELETE FROM table_stores");
        if (url === bare) await c.query("DELETE FROM table_erasures");
        await c.query("COMMIT");
      });
    }
    pool = openPool(source.url, 2);
    const lostPool = openPool(lost);
    const barePool = openPool(bare);
    const pitPool = openPool(pit);
    assert.deepEqual(await everything(lostPool), nothing);
    assert.deepEqual(await everything(barePool), nothing);
    assert.deepEqual((await lostPool.query(RECEIPTS)).rows, receipts);
    assert.deepEqual((await barePool.query(RECEIPTS)).rows, []);
    // Nobody of that name exists where the restores run.
    for (const p of [lostPool, barePool, pitPool])
      assert.equal(
        (await p.query("SELECT 1 FROM subjects WHERE id = $1", [ghost]))
          .rowCount,
        0,
      );

    const env = (url, tenant = tenantId) => ({
      ATLAS_RESTORE_DATABASE_URL: runtime(url),
      ATLAS_RESTORE_DATABASE_TLS: "disable",
      ATLAS_RESTORE_TENANT_ID: tenant,
    });

    // The receipts live in the database that is being replaced, never in a backup: the operator
    // exports those written since the restore point (or since the dump's day) from it before it
    // is set aside, and supplies the file to the restored database.
    const file = join(dir, "receipts.json");
    const exported = await runErasureReceipts({
      argv: [
        "erasures",
        "export",
        "--since",
        new Date(since).toISOString(),
        "--out",
        file,
      ],
      env: env(source.url),
    });
    assert.deepEqual(exported, { tableErasures: "exported", receipts: 4 });

    // 1. The row dump restore: the preview says what it would erase again and writes nothing;
    // the restore brings the tables back without the erased rows, counters matching.
    const preview = await runTableRowsRestore({
      argv: ["--file", dump],
      env: env(lost),
    });
    assert.equal(preview.reErased, 4);
    assert.deepEqual(await everything(lostPool), nothing);
    const restored = await runTableRowsRestore({
      argv: ["--file", dump, "--apply"],
      env: env(lost),
    });
    assert.equal(restored.tableRowsRestore, "applied");
    assert.equal(restored.restored.rows, beforeErasure.table_rows.length);
    assert.equal(restored.restored.answers, 3);
    assert.equal(restored.reErased, 4);
    assert.deepEqual(await everything(lostPool), truth);
    assert.deepEqual((await lostPool.query(RECEIPTS)).rows, receipts);
    // Again: nothing more to erase, the report says 0.
    const again = await runErasureReceiptsApply(lost);
    assert.deepEqual([again.recorded, again.reErased], [0, 0]);
    assert.deepEqual(await everything(lostPool), truth);

    // 1b. The same dump restored into a server rebuilt without any receipt: the rows come back,
    // erased ones too, and the receipts file erases them again.
    const bareRestored = await runTableRowsRestore({
      argv: ["--file", dump, "--apply"],
      env: env(bare),
    });
    assert.equal(bareRestored.reErased, 0);
    assert.deepEqual(await everything(barePool), beforeErasure);
    const bareApplied = await runErasureReceiptsApply(bare, file);
    assert.deepEqual(
      [bareApplied.tableErasures, bareApplied.recorded, bareApplied.reErased],
      ["applied", 4, 4],
    );
    assert.deepEqual(await everything(barePool), truth);
    assert.deepEqual((await barePool.query(RECEIPTS)).rows, receipts);

    // 2. A restore to a moment before the erasure: the receipts written since then, exported
    // above from the database being replaced, are applied to the restored one.
    assert.deepEqual(await everything(pitPool), beforeErasure);
    const pitPreview = await runErasureReceipts({
      argv: ["erasures", "apply", "--file", file],
      env: env(pit),
    });
    assert.deepEqual([pitPreview.recorded, pitPreview.reErased], [4, 4]);
    assert.deepEqual(await everything(pitPool), beforeErasure);
    assert.deepEqual((await pitPool.query(RECEIPTS)).rows, []);
    const pitApplied = await runErasureReceiptsApply(pit, file);
    assert.deepEqual(
      [pitApplied.tableErasures, pitApplied.recorded, pitApplied.reErased],
      ["applied", 4, 4],
    );
    assert.deepEqual(await everything(pitPool), truth);
    // The same receipts, with their person and time, though that person is gone.
    assert.deepEqual((await pitPool.query(RECEIPTS)).rows, receipts);
    const twice = await runErasureReceiptsApply(pit, file);
    assert.deepEqual([twice.recorded, twice.reErased], [0, 0]);
    assert.deepEqual(await everything(pitPool), truth);

    // 3. Receipts never cross a workspace: a file naming this workspace's tables, applied as
    // another workspace, is refused and writes nothing.
    const otherTenant = randomUUID();
    const foreignFile = join(dir, "foreign.json");
    await writeFile(
      foreignFile,
      JSON.stringify({
        ...JSON.parse(await readFile(file, "utf8")),
        tenantId: otherTenant,
      }),
    );
    await assert.rejects(
      runErasureReceiptsApply(pit, foreignFile, otherTenant),
      (e) => e.code === "22023",
    );
    assert.deepEqual((await pitPool.query(RECEIPTS)).rows, receipts);
    assert.deepEqual(await everything(pitPool), truth);

    // 4. DG-590: since the erasure the person has answered the first form again, in a table the
    // dump does not hold. The erased answer's entry is no second answer: the restore goes through,
    // the erased rows go again, and the newer answer stays as it was.
    const answeredIn = async (formId) => {
      await withClient(lost, async (c) => {
        await c.query("BEGIN");
        await c.query("SET LOCAL session_replication_role = replica");
        for (const table of [
          "table_links",
          "table_row_changes",
          "table_rows",
          "form_answers",
          "table_stores",
        ])
          await c.query(`DELETE FROM ${table}`);
        await c.query("COMMIT");
      });
      const { storeId } = await createStore(lostPool, {
        tenantId,
        documentId: docC,
      });
      const rowId = await sendAnswer(lostPool, {
        storeId,
        guard: await guard(),
        formId,
        once: true,
      });
      return { storeId, rowId, state: await everything(lostPool) };
    };
    const newer = await answeredIn(forms[0]);
    assert.equal(newer.state.form_answers[0].respondent, alice.id);
    const through = await runTableRowsRestore({
      argv: ["--file", dump, "--apply"],
      env: env(lost),
    });
    assert.deepEqual([through.restored.answers, through.reErased], [3, 4]);
    const together = await everything(lostPool);
    // What came back is what the source has, and beside it only the newer answer's table.
    const split = (own) =>
      Object.fromEntries(
        Object.entries(together).map(([table, rows]) => [
          table,
          rows.filter(
            (x) =>
              own ===
              ((table === "table_stores" ? x.id : x.store_id) ===
                newer.storeId),
          ),
        ]),
      );
    assert.deepEqual(split(true), newer.state);
    assert.deepEqual(split(false), truth);
    assert.deepEqual(
      together.form_answers.map((e) => e.row_id).sort(),
      [answers[2], newer.rowId].sort(),
    );
    // An answer that was not erased is still a clash, and still stops everything.
    const kept = await answeredIn(forms[2]);
    await assert.rejects(
      runTableRowsRestore({
        argv: ["--file", dump, "--apply"],
        env: env(lost),
      }),
      (e) => e.code === "table-rows-answer-clash",
    );
    assert.deepEqual(await everything(lostPool), kept.state);

    // 5. DG-590: the same dump as a release from before version 4 wrote it, without entries. Two
    // living answers in it name only their form; one was erased since, so one comes back without a
    // known author. Both previews and the restore say that number, and the newer answer, which
    // has its entry, is not in it.
    const objects = gunzipSync(await readFile(dump))
      .toString("utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l));
    const { answers: _, ...counts } = objects.at(-1).counts;
    const body = [
      { ...objects[0], version: 3 },
      ...objects.slice(1, -1).filter((o) => o.t !== "answer"),
    ]
      .map((o) => `${JSON.stringify(o)}\n`)
      .join("");
    const older = join(dir, "table-rows-2026-01-01.dump");
    await writeFile(
      older,
      gzipSync(
        `${body}${JSON.stringify({ ...objects.at(-1), counts, sha256: `sha256:${createHash("sha256").update(body).digest("hex")}` })}\n`,
      ),
      { mode: 0o600 },
    );
    const { withoutAuthor } = await readTableRowsDump(older, {
      cwd: dir,
      tenantId,
    });
    assert.deepEqual(
      withoutAuthor.map((x) => x.row_id).sort(),
      [answers[0], answers[2]].sort(),
    );
    // What the operator restore's preview asks, as the runtime role.
    const ahead = () =>
      withClient(runtime(lost), (rt) =>
        countWithoutAuthorAhead(rt, withoutAuthor, tenantId),
      );
    assert.equal(await ahead(), 1);
    // A receipt of another workspace for the same table and row says nothing about this one's
    // answer. Red without `e.tenant_id = $2::uuid` in WITHOUT_AUTHOR_AHEAD (0 instead of 1).
    const living = withoutAuthor.find((x) => x.row_id === answers[2]);
    await withClient(lost, async (c) => {
      await c.query("BEGIN");
      await c.query(
        "INSERT INTO table_erasures(store_id, row_id, tenant_id, actor) VALUES ($1,$2,$3,$4)",
        [living.store_id, living.row_id, otherTenant, randomUUID()],
      );
      assert.equal(
        await countWithoutAuthorAhead(c, withoutAuthor, tenantId),
        1,
      );
      await c.query("ROLLBACK");
    });
    const olderRestore = (...flags) =>
      runTableRowsRestore({
        argv: ["--file", older, ...flags],
        env: env(lost),
      });
    assert.equal((await olderRestore()).answersWithoutAuthor, 1);
    assert.deepEqual(await everything(lostPool), kept.state);
    const authorless = await olderRestore("--apply");
    assert.deepEqual(
      [authorless.answersWithoutAuthor, authorless.reErased],
      [1, 4],
    );
    assert.deepEqual(
      (await everything(lostPool)).form_answers,
      kept.state.form_answers,
    );
    // The table is in use now: a second restore would bring nothing, and neither count says so.
    assert.equal(await ahead(), 0);
    assert.equal("answersWithoutAuthor" in (await olderRestore()), false);

    async function runErasureReceiptsApply(url, path = file, tenant) {
      return runErasureReceipts({
        argv: ["erasures", "apply", "--file", path, "--apply"],
        env: env(url, tenant),
      });
    }
  } finally {
    for (const p of pools) await p.end().catch(() => {});
    await node.close().catch(() => {});
    for (const url of copies)
      await admin
        .query(`DROP DATABASE IF EXISTS ${nameOf(url)} WITH (FORCE)`)
        .catch(() => {});
    await source.drop().catch(() => {});
    if (runtimeMade)
      await admin.query(`DROP ROLE IF EXISTS ${runtimeRole}`).catch(() => {});
    await admin.end().catch(() => {});
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});
