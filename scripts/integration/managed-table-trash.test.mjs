import test from "node:test";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { call, templateWorld } from "./template-versions-fixture.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import { addRows, createStore } from "../../server/managed/table-rows.mjs";
import {
  createTableTrashServices,
  resolveLinks,
} from "../../server/managed/table-trash.mjs";
import { runTrashPurge } from "../../server/managed/trash-purge.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { createMcpProtocol } from "../../server/managed/mcp/protocol.mjs";

/**
 * DG-594: a deleted table waits in the Trash with its row store kept; while it is there a
 * link into it from another table shows none of its rows; restoring it (restore-deleted,
 * MCP deleted_restore, or its folder's restore) brings its links back where the other table
 * is live and the reader may open it, and leaves a link whose other table was purged as
 * text (no entry); the purge takes the row store for good, kept tables' entries into it
 * included, and leaves their cells as they were. Only someone allowed to restore the table
 * restores it: the raw HTTP and MCP answers of a contributor who may not are read.
 *
 * Link entries are written directly here: link columns write them in their own item
 * (DG-586), as in the DG-584 suites.
 *
 * DG-593: a table's Used in and `diagram_trash` name the charts that read it, as far as
 * the caller may open them, and count the others only for who may move it to the Trash.
 *
 * Run: node scripts/test-managed-db.mjs --suite managed-table-trash
 */
const tableText = (title) =>
  `table: 1
title: ${title}
one: item
columns:
  - { key: name, label: Name, type: text }
views:
  - { id: all, name: All, kind: grid }
`;

test("DG-594: a table in the Trash keeps its rows, hides them from links, and comes back with the links rule", async (t) => {
  const w = await templateWorld(t);
  const { owner, author, stranger, brand, hidden } = w;
  const bea = await w.employee("Bea");
  await w.grant(brand, bea, "contributor");
  const suppliersFolder = await w.restricted("Suppliers", author, []);

  const send = (who, method, path, body, extra = {}) => {
    const text = body === undefined ? undefined : JSON.stringify(body);
    return call(w.port, path, {
      method,
      headers: w.headers(who, {
        ...(text === undefined
          ? {}
          : {
              "Content-Type": "application/json",
              "Content-Length": Buffer.byteLength(text),
            }),
        ...extra,
      }),
      body: text,
    });
  };
  const etagOf = async (kind, id) =>
    aggregateEtag({
      tenantId,
      kind,
      id,
      version: (
        await w.db.query(
          `SELECT version::text AS version FROM ${kind === "folder" ? "folders" : "documents"} WHERE id=$1`,
          [id],
        )
      ).rows[0].version,
    });
  const trash = async (who, kind, id) =>
    send(who, "DELETE", `/api/v1/${kind}s/${id}`, undefined, {
      "If-Match": await etagOf(kind, id),
    });
  const restore = async (who, kind, id) =>
    send(
      who,
      "POST",
      `/api/v1/${kind}s/${id}/restore-deleted`,
      {},
      { "If-Match": await etagOf(kind, id) },
    );
  const fixture = async (sql, values) => {
    await w.db.query("BEGIN");
    try {
      await w.db.query("SET LOCAL session_replication_role = replica");
      await w.db.query(sql, values);
      await w.db.query("COMMIT");
    } catch (error) {
      await w.db.query("ROLLBACK");
      throw error;
    }
  };

  /** A table made over HTTP by `who` in `folder`, with rows named `names`. */
  async function table(who, folder, title, names) {
    const made = await send(who, "POST", "/api/v1/documents", {
      folderId: folder.id,
      title,
      kind: "table",
      yaml: tableText(title),
      schemaVersion: "1",
      dependencySelections: [],
    });
    assert.equal(made.status, 201, made.body);
    const { storeId } = await createStore(w.db, {
      tenantId,
      documentId: made.json.id,
    });
    const epoch = (
      await w.db.query("SELECT epoch::text FROM policy_state WHERE singleton")
    ).rows[0].epoch;
    const added = await addRows(w.db, {
      storeId,
      guard: {
        actorId: who.actor.id,
        epoch,
        credential: {
          kind: "session",
          id: who.actor.sessionId,
          version: who.actor.sessionVersion,
        },
      },
      columns: [{ key: "name", type: "text" }],
      rows: names.map((name) => ({ cells: { name } })),
      via: "browser",
    });
    return { id: made.json.id, storeId, rows: added.rows.map((r) => r.id) };
  }
  const link = (from, row, column, to, targetRow) =>
    w.db.query(
      "INSERT INTO table_links(store_id, row_id, column_key, target_store_id, target_row_id) VALUES ($1,$2,$3,$4,$5)",
      [from.storeId, row, column, to.storeId, targetRow],
    );
  const services = createTableTrashServices({ store: w.store, tenantId });
  const linksOf = (who, tbl, rowIds = tbl.rows) =>
    services.linksOf({ actor: who.actor, documentId: tbl.id, rowIds });
  /** `[column, row index, shown, other table or why]` sorted, for one table's links. */
  const summary = (answer, from, targets) =>
    answer.links
      .map((l) => [
        from.rows.indexOf(l.rowId),
        l.columnKey,
        l.shown,
        l.shown
          ? (Object.entries(targets).find(
              ([, tb]) => tb.id === l.targetDocumentId,
            )?.[0] ?? "?")
          : (l.why ?? "text"),
      ])
      .sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1]));
  const storeCounts = async (storeId) =>
    (
      await w.db.query(
        "SELECT (SELECT count(*)::int FROM table_stores WHERE id=$1) AS stores, (SELECT count(*)::int FROM table_rows WHERE store_id=$1) AS rows, (SELECT count(*)::int FROM table_row_changes WHERE store_id=$1) AS changes, (SELECT count(*)::int FROM table_links WHERE store_id=$1) AS links, (SELECT count(*)::int FROM table_links WHERE target_store_id=$1) AS inbound",
        [storeId],
      )
    ).rows[0];
  const deletedAt = async (id) =>
    (await w.db.query("SELECT deleted_at FROM documents WHERE id=$1", [id]))
      .rows[0].deleted_at;

  const deps = w.dependencies;
  const protocol = createMcpProtocol({
    tools: createManagedTools({
      reads: deps.reads,
      writes: deps.writes,
      deletions: deps.deletions,
      copies: deps.copies,
      proposals: deps.proposals,
      admin: deps.admin,
      usedIn: deps.usedIn,
    }),
  });
  const mcp = async (who, name, args) => {
    const response = await protocol.request(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      },
      {
        actor: who.actor,
        bodyBytes: 1024,
        requestId: randomUUID(),
        logger: { info() {}, error() {} },
      },
    );
    assert.ok(response.result, JSON.stringify(response));
    return {
      isError: response.result.isError === true,
      value: JSON.parse(response.result.content[0].text),
    };
  };

  // Orders links to Suppliers (another folder), to Secret (a table the author may not
  // open), to Notes and to Archive; one link names a Suppliers row that is gone. Rollout
  // links into Orders.
  const orders = await table(author, brand, "Orders", [
    "Order alpha",
    "Order beta",
    "Order gamma",
  ]);
  const suppliers = await table(author, suppliersFolder, "Suppliers", [
    "Alder",
    "Birch",
  ]);
  const secret = await table(stranger, hidden, "Secret", ["Classified"]);
  const notes = await table(author, brand, "Notes", ["Note one"]);
  const archive = await table(author, brand, "Archive", ["Old one"]);
  const rollout = await table(author, brand, "Rollout", ["Step one"]);
  await link(orders, orders.rows[0], "supplier", suppliers, suppliers.rows[0]);
  await link(orders, orders.rows[0], "note", notes, notes.rows[0]);
  await link(orders, orders.rows[1], "supplier", secret, secret.rows[0]);
  await link(orders, orders.rows[2], "old", archive, archive.rows[0]);
  await link(orders, orders.rows[2], "supplier", suppliers, randomUUID());
  await link(rollout, rollout.rows[0], "order", orders, orders.rows[0]);
  const targets = { suppliers, secret, notes, archive, orders };

  await t.test(
    "live: links resolve where the other table is live and readable; a row of a table the reader may not open is never shown",
    async () => {
      const answer = await linksOf(author, orders);
      assert.deepEqual(summary(answer, orders, targets), [
        [0, "note", true, "notes"],
        [0, "supplier", true, "suppliers"],
        [1, "supplier", false, "text"],
        [2, "old", true, "archive"],
        [2, "supplier", false, "row-deleted"],
      ]);
      // The hidden link carries nothing of the other table: no document id, no reason.
      const hiddenLink = answer.links.find((l) => l.rowId === orders.rows[1]);
      assert.deepEqual(Object.keys(hiddenLink).sort(), [
        "columnKey",
        "rowId",
        "shown",
        "targetRowId",
      ]);
      assert.doesNotMatch(JSON.stringify(answer), new RegExp(secret.id));
      // The owner of Secret sees nothing of Orders: not-found.
      await assert.rejects(linksOf(stranger, orders), { code: "not-found" });
      assert.deepEqual(
        summary(await linksOf(author, rollout), rollout, targets),
        [[0, "order", true, "orders"]],
      );
    },
  );

  const before = await storeCounts(orders.storeId);
  const cells = async (storeId) =>
    (
      await w.db.query(
        "SELECT id, cells, version FROM table_rows WHERE store_id=$1 ORDER BY id",
        [storeId],
      )
    ).rows;
  const ordersCells = await cells(orders.storeId);

  await t.test(
    "Trash: the deleted table waits there with its rows, changes and links kept, and a link into it shows nothing of it",
    async () => {
      const removed = await trash(author, "document", orders.id);
      assert.equal(removed.status, 204, removed.body);
      const listed = await send(author, "GET", "/api/v1/deleted-documents");
      assert.equal(listed.status, 200, listed.body);
      assert.ok(
        listed.json.items.some(
          (item) => item.id === orders.id && item.kind === "table",
        ),
        listed.body,
      );
      assert.deepEqual(await storeCounts(orders.storeId), before);
      assert.deepEqual(await cells(orders.storeId), ordersCells);
      // Its rows read as not-found, over HTTP and through the link read.
      const rows = await send(
        author,
        "GET",
        `/api/v1/tables/${orders.id}/rows`,
      );
      assert.equal(rows.status, 404, rows.body);
      await assert.rejects(linksOf(author, orders), { code: "not-found" });
      // Rollout's link into it is text: no document id, no reason, no row of Orders.
      const into = await linksOf(author, rollout);
      assert.deepEqual(into.links, [
        {
          rowId: rollout.rows[0],
          columnKey: "order",
          targetRowId: orders.rows[0],
          shown: false,
        },
      ]);
      assert.doesNotMatch(JSON.stringify(into), /Order alpha|Order beta/);
      assert.doesNotMatch(JSON.stringify(into), new RegExp(orders.id));
      // The row store's own rule, apart from the policy: even a caller whose
      // check would let it open every table gets no row of a table in the Trash.
      assert.deepEqual(
        (
          await resolveLinks(w.db, {
            storeId: rollout.storeId,
            rowIds: rollout.rows,
            mayOpen: async () => true,
          })
        ).map((l) => l.shown),
        [false],
      );
    },
  );

  await t.test(
    "rights: a contributor who may not restore the table is refused over HTTP and MCP, and it stays in the Trash",
    async () => {
      const refused = await restore(bea, "document", orders.id);
      assert.equal(refused.status, 404, refused.body);
      assert.equal(refused.json.code, "not-found", refused.body);
      const viaTool = await mcp(bea, "deleted_restore", {
        documentId: orders.id,
        etag: await etagOf("document", orders.id),
      });
      assert.equal(viaTool.isError, true, JSON.stringify(viaTool.value));
      assert.equal(viaTool.value.code, "not-found", JSON.stringify(viaTool));
      assert.ok(await deletedAt(orders.id));
      assert.deepEqual(await storeCounts(orders.storeId), before);
    },
  );

  await t.test(
    "purge: a table purged while another is in the Trash goes for good with every link entry into it; cells stay",
    async () => {
      assert.equal((await trash(author, "document", notes.id)).status, 204);
      assert.equal((await trash(author, "document", archive.id)).status, 204);
      await fixture(
        "UPDATE documents SET deleted_at='2024-01-01 00:00:00+00' WHERE id=$1",
        [archive.id],
      );
      await fixture(
        "UPDATE subjects SET atlas_administrator=true WHERE id=$1",
        [owner.actor.id],
      );
      const purge = (options) =>
        runTrashPurge({
          client: w.db,
          actorId: owner.actor.id,
          purgeAfterDays: 30,
          now: "2024-03-01 00:00:00+00",
          ...options,
        });
      const plan = await purge();
      assert.deepEqual(
        plan.entries.map((e) => [e.id, e.result]),
        [[archive.id, "purge"]],
      );
      const done = await purge({ apply: true, expectPlan: plan.planDigest });
      const entry = done.entries.find((e) => e.id === archive.id);
      assert.equal(entry.result, "purged", JSON.stringify(entry));
      assert.equal(entry.rows["table_links:unlinked"], 1);
      assert.deepEqual(await storeCounts(archive.storeId), {
        stores: 0,
        rows: 0,
        changes: 0,
        links: 0,
        inbound: 0,
      });
      // Orders, still in the Trash, lost only that entry; its rows and change log are whole.
      assert.deepEqual(await storeCounts(orders.storeId), {
        ...before,
        links: before.links - 1,
      });
      assert.deepEqual(await cells(orders.storeId), ordersCells);
    },
  );

  await t.test(
    "restore over MCP: its links come back where the other table is live; one in the Trash and one purged stay text; links into it work again",
    async () => {
      const back = await mcp(author, "deleted_restore", {
        documentId: orders.id,
        etag: await etagOf("document", orders.id),
      });
      assert.equal(back.isError, false, JSON.stringify(back.value));
      assert.equal(back.value.document.id, orders.id);
      assert.equal(back.value.document.kind, "table");
      assert.equal(await deletedAt(orders.id), null);
      const rows = await send(
        author,
        "GET",
        `/api/v1/tables/${orders.id}/rows`,
      );
      assert.equal(rows.status, 200, rows.body);
      assert.deepEqual(
        rows.json.rows.map((r) => r.cells.name),
        ["Order alpha", "Order beta", "Order gamma"],
      );
      assert.deepEqual(
        summary(await linksOf(author, orders), orders, targets),
        [
          [0, "note", false, "text"],
          [0, "supplier", true, "suppliers"],
          [1, "supplier", false, "text"],
          [2, "supplier", false, "row-deleted"],
        ],
      );
      assert.deepEqual(
        summary(await linksOf(author, rollout), rollout, targets),
        [[0, "order", true, "orders"]],
      );
    },
  );

  await t.test(
    "restore over HTTP: the other table restored brings its link back; a folder's Trash entry hides and restores the same way",
    async () => {
      const back = await restore(author, "document", notes.id);
      assert.equal(back.status, 200, back.body);
      const folder = await trash(author, "folder", suppliersFolder.id);
      assert.equal(folder.status, 204, folder.body);
      assert.deepEqual(
        summary(await linksOf(author, orders), orders, targets),
        [
          [0, "note", true, "notes"],
          [0, "supplier", false, "text"],
          [1, "supplier", false, "text"],
          [2, "supplier", false, "text"],
        ],
      );
      const folderBack = await restore(author, "folder", suppliersFolder.id);
      assert.equal(folderBack.status, 200, folderBack.body);
      assert.deepEqual(
        summary(await linksOf(author, orders), orders, targets),
        [
          [0, "note", true, "notes"],
          [0, "supplier", true, "suppliers"],
          [1, "supplier", false, "text"],
          [2, "supplier", false, "row-deleted"],
        ],
      );
      // Secret's rows never reach the author, live or restored.
      assert.doesNotMatch(
        JSON.stringify(await linksOf(author, orders)),
        new RegExp(secret.id),
      );
    },
  );

  await t.test(
    "DG-593: Used in and diagram_trash name the charts the person may open and count the others only for who may trash",
    async () => {
      const sales = await table(author, brand, "Sales", ["North"]);
      /** A chart of `who` in `folder`, whose stored text is then made `yaml`. */
      async function chart(who, folder, title, yaml) {
        const made = await send(who, "POST", "/api/v1/documents", {
          folderId: folder.id,
          title,
          kind: "chart",
          yaml: JSON.stringify({
            chart: 1,
            title,
            form: "bars",
            data: {
              columns: [
                { key: "k", label: "Name", type: "text" },
                { key: "v", label: "Value", type: "number" },
              ],
              rows: [["North", 1]],
            },
            encoding: { x: "k", y: "v" },
            text: { source: { text: "Source: sample data." } },
            parts: [{ id: "chart", kind: "chart", width: "full" }],
          }),
          schemaVersion: "1",
          dependencySelections: [],
        });
        assert.equal(made.status, 201, made.body);
        await fixture(
          "UPDATE revisions SET source_bytes=convert_to($1, 'UTF8'), content_hash='sha256:' || encode(sha256(convert_to($1, 'UTF8')), 'hex') WHERE id=(SELECT head_revision_id FROM documents WHERE id=$2)",
          [yaml, made.json.id],
        );
        return made.json.id;
      }
      const reading = (title, from = sales) =>
        JSON.stringify({
          chart: 1,
          title,
          form: "bars",
          data: {
            table: {
              ref: `ws/${from.id}`,
              columns: [{ key: "name", type: "text" }],
            },
          },
          encoding: { x: "name" },
          parts: [{ id: "chart", kind: "chart", width: "full" }],
        });
      const own = await chart(author, brand, "Alpha own", reading("Alpha own"));
      const open = await chart(bea, brand, "Beta open", reading("Beta open"));
      const closed = await chart(
        stranger,
        hidden,
        "Gamma closed",
        reading("Gamma closed"),
      );
      // Only holds the table's words: reads no table, named and counted nowhere.
      await chart(
        stranger,
        hidden,
        "Delta words",
        `chart: 1\ntitle: Notes on ws/${sales.id}\n`,
      );

      const usedIn = (who) =>
        send(who, "GET", `/api/v1/documents/${sales.id}/used-in`);
      const named = (items) =>
        items.map((item) => [item.documentId, item.kind, item.title]);
      const both = [
        [own, "chart", "Alpha own"],
        [open, "chart", "Beta open"],
      ];
      const silent = (raw) =>
        assert.doesNotMatch(raw, new RegExp(`Gamma|Delta|${closed}`));

      const asAuthor = await usedIn(author);
      assert.equal(asAuthor.status, 200, asAuthor.body);
      assert.deepEqual(named(asAuthor.json.items), both);
      assert.equal(asAuthor.json.unreadableCount, 1, asAuthor.body);
      silent(asAuthor.body);

      const asBea = await usedIn(bea);
      assert.equal(asBea.status, 200, asBea.body);
      assert.deepEqual(named(asBea.json.items), both);
      assert.deepEqual(Object.keys(asBea.json).sort(), ["items", "nextCursor"]);
      silent(asBea.body);

      // The published side: one chart whose published version alone reads the table, one
      // whose draft alone does. Both are published while they read no table.
      const released = await table(author, brand, "Released", ["North"]);
      const chartText = (title, note) =>
        JSON.stringify({
          chart: 1,
          title,
          form: "bars",
          data: {
            columns: [
              { key: "k", label: "Name", type: "text" },
              { key: "v", label: "Value", type: "number" },
            ],
            rows: [["North", 1]],
          },
          encoding: { x: "k", y: "v" },
          text: { source: { text: note } },
          parts: [{ id: "chart", kind: "chart", width: "full" }],
        });
      const head = "SELECT head_revision_id FROM documents WHERE id=$2";
      const published =
        "SELECT p.revision_id FROM publications p JOIN documents d ON d.publication_id=p.id WHERE d.id=$2";
      async function publishedChart(title, readingVersion) {
        const id = await chart(
          author,
          brand,
          title,
          chartText(title, "Source: sample data."),
        );
        const approved = await w.publish(id);
        assert.equal(approved.status, 201, approved.body);
        await w.save(author, id, chartText(title, "Source: a later draft."));
        await fixture(
          `UPDATE revisions SET source_bytes=convert_to($1, 'UTF8'), content_hash='sha256:' || encode(sha256(convert_to($1, 'UTF8')), 'hex') WHERE id=(${readingVersion})`,
          [reading(title, released), id],
        );
        return id;
      }
      const onlyPublished = await publishedChart(
        "Epsilon published",
        published,
      );
      const onlyDraft = await publishedChart("Zeta draft", head);
      const sides = await send(
        author,
        "GET",
        `/api/v1/documents/${released.id}/used-in`,
      );
      assert.equal(sides.status, 200, sides.body);
      assert.deepEqual(
        sides.json.items.map((i) => [i.documentId, i.latest, i.published]),
        [
          [onlyPublished, false, true],
          [onlyDraft, true, false],
        ],
      );

      const args = async (extra = {}) => ({
        documentId: sales.id,
        etag: await etagOf("document", sales.id),
        ...extra,
      });
      // Who may not trash learns nothing from the refusal.
      const refused = await mcp(bea, "diagram_trash", await args());
      assert.equal(refused.isError, true, JSON.stringify(refused.value));
      assert.notEqual(refused.value.code, "needs-confirmation");
      assert.doesNotMatch(
        JSON.stringify(refused.value),
        /Alpha|Beta|Gamma|unreadableCount/,
      );

      const asked = await mcp(author, "diagram_trash", await args());
      assert.equal(asked.value.code, "needs-confirmation");
      assert.deepEqual(asked.value.charts, [
        { documentId: own, title: "Alpha own" },
        { documentId: open, title: "Beta open" },
      ]);
      assert.equal(asked.value.unreadableCount, 1);
      silent(JSON.stringify(asked.value));
      assert.equal(await deletedAt(sales.id), null);

      const gone = await mcp(
        author,
        "diagram_trash",
        await args({ confirm: true }),
      );
      assert.equal(gone.isError, false, JSON.stringify(gone.value));
      assert.ok(await deletedAt(sales.id));
    },
  );
});
