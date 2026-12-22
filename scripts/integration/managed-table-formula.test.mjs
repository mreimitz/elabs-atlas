/**
 * DG-583: formula columns worked out on read, over HTTP, on its own database. A
 * formula reading a lookup into a table its reader may not open answers
 * `hidden-source` for that reader, never a value ("Lookups never widen"); a lookup
 * through a cell with several links gives a list that SUM takes; TODAY is the
 * server's day (a seam here); ALLROWS is worked out once per read over the whole
 * table. Every rights rule reads the raw server answer.
 *
 * The definitions are written as revisions; the links are written through the
 * rows API (DG-586).
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { call, templateWorld } from "./template-versions-fixture.mjs";
import { createTableRowServices } from "../../server/managed/table-row-services.mjs";
import { CONTENT_RENDERER } from "../../server/managed/source-selection.mjs";
import { dateToSerial } from "../../src/spec/formula/values.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

const suppliersText = `table: 1
title: Suppliers
one: supplier
columns:
  - { key: name, label: Name, type: text }
  - { key: rate, label: Rate, type: number }
views:
  - { id: all, name: All suppliers, kind: grid }
`;

const ordersText = (suppliers) => `table: 1
title: Orders
one: order
columns:
  - { key: no, label: Order, type: text }
  - { key: due, label: Due, type: date }
  - { key: status, label: Status, type: text }
  - { key: sup, label: Suppliers, type: link, table: ws/${suppliers}, many: true }
  - { key: rate, label: Rate, type: lookup, via: sup, column: rate }
  - { key: total, label: Total, type: formula, formula: "SUM({rate})" }
  - { key: cost, label: Cost, type: formula, formula: "{total} * 2" }
  - key: soon
    label: Soon
    type: formula
    formula: 'IF(AND({due} < TODAY() + 7, {status} <> "Done"), "Soon", "")'
  - { key: count, label: Count, type: formula, formula: "COUNTA(ALLROWS({no}))" }
views:
  - { id: all, name: All orders, kind: grid }
`;

test("DG-583 formula columns: worked out on read, never through a closed table", async (t) => {
  const w = await templateWorld(t, {
    seams: {
      createTableRowServices: (config) =>
        createTableRowServices({
          ...config,
          // The fixture's day: TODAY() is 2026-12-17 on the server.
          formulaToday: () => dateToSerial("2026-12-17"),
        }),
    },
  });
  const { owner, stranger } = w;
  const eva = await w.employee("Eva");

  const table = async (title, text) => {
    const made = await w.store.transaction((tx) =>
      tx.documents.createWithRevision({
        folderId: w.brand.id,
        ownerId: owner.actor.id,
        title,
        kind: "table",
        visibility: "shared",
        revision: {
          sourceBytes: Buffer.from(text),
          actorId: owner.actor.id,
          valid: true,
          schemaVersion: "1",
          rendererVersion: CONTENT_RENDERER,
        },
        audit: {
          actorId: owner.actor.id,
          action: "table-formula.fixture",
          requestId: randomUUID(),
        },
      }),
    );
    const id = made.document?.id ?? made.id;
    assert.match(id, /^[0-9a-f-]{36}$/);
    return id;
  };
  /** A Reader of `documentId` through its own grant (DG-301), with no folder grant. */
  const assetReader = (documentId, who) =>
    w.store.transaction(
      async (tx) => {
        await tx.query(
          "INSERT INTO asset_grants (id,document_id,tenant_id,principal_type,object_id,role) VALUES ($1,$2,$3,'user',$4,'reader')",
          [randomUUID(), documentId, tenantId, who.actor.objectId],
        );
        await tx.query(
          "INSERT INTO asset_access (document_id,tenant_id,version) VALUES ($1,$2,2) ON CONFLICT (document_id) DO UPDATE SET version=asset_access.version+1, updated_at=clock_timestamp()",
          [documentId, tenantId],
        );
      },
      { policyMutation: true },
    );
  const path = (id) => `/api/v1/tables/${id}/rows`;
  const add = async (who, id, rows) => {
    const payload = JSON.stringify({ rows: rows.map((cells) => ({ cells })) });
    const res = await call(w.port, path(id), {
      method: "POST",
      headers: w.headers(who, {
        "Content-Type": "application/json",
        "Content-Length": String(Buffer.byteLength(payload)),
      }),
      body: payload,
    });
    assert.equal(res.status, 201, res.body);
    return res.json.rows.map((row) => row.id);
  };
  const list = async (who, id) => {
    const res = await w.get(who, path(id));
    assert.equal(res.status, 200, res.body);
    assert.equal(res.headers["cache-control"], "no-store");
    return res;
  };
  const storeOf = async (documentId) =>
    (
      await w.db.query("SELECT id FROM table_stores WHERE document_id=$1", [
        documentId,
      ])
    ).rows[0].id;
  const suppliers = await table("Suppliers", suppliersText);
  const orders = await table("Orders", ordersText(suppliers));
  const [north, south] = await add(owner, suppliers, [
    { name: "North", rate: 1450 },
    { name: "South", rate: 1100 },
  ]);
  // A private form answer: never read through a link.
  const hiddenSupplier = randomUUID();
  await w.db.query(
    `INSERT INTO table_rows (store_id, id, position, cells, created_by, updated_by, private_answer)
     VALUES ($1, $2, 5000, $3::jsonb, $4, $4, true)`,
    [
      await storeOf(suppliers),
      hiddenSupplier,
      JSON.stringify({ name: "Private", rate: 900000 }),
      owner.actor.id,
    ],
  );
  const [linked] = await add(owner, orders, [
    {
      no: "O-1",
      due: "2026-12-22",
      status: "In progress",
      sup: [{ id: north }, { id: south }],
    },
    { no: "O-2", due: "2027-03-01", status: "In progress" },
  ]);
  // A link to the private answer, as only the store could hold it: it reads as
  // a row that is gone.
  await w.db.query(
    "UPDATE table_rows SET cells=jsonb_set(cells,'{sup,2}',$2::jsonb) WHERE id=$1",
    [linked, JSON.stringify({ id: hiddenSupplier, t: "Typed" })],
  );
  await w.db.query(
    "INSERT INTO table_links (store_id,row_id,column_key,target_store_id,target_row_id) VALUES ($1,$2,'sup',$3,$4)",
    [await storeOf(orders), linked, await storeOf(suppliers), hiddenSupplier],
  );
  await assetReader(orders, eva);

  const cellsText = (page) =>
    JSON.stringify(page.json.rows.map((row) => row.cells));
  const cellsOf = (page) =>
    Object.fromEntries(page.json.rows.map((row) => [row.cells.no, row.cells]));

  await t.test(
    "a lookup through two links is a list: SUM gives 2550, over no links 0",
    async () => {
      const page = await list(owner, orders);
      assert.deepEqual(page.json.hiddenColumns, []);
      const cells = cellsOf(page);
      assert.equal(cells["O-1"].total, 2550);
      assert.equal(cells["O-1"].cost, 5100);
      assert.equal(cells["O-2"].total, 0);
      assert.equal(cells["O-2"].cost, 0);
      assert.deepEqual(cells["O-1"].sup, [
        { id: north, text: "North" },
        { id: south, text: "South" },
        { id: hiddenSupplier, text: "Typed", deleted: true },
      ]);
      assert.deepEqual(cells["O-1"].rate, [1450, 1100]);
      assert.ok(!cellsText(page).includes("900000"), page.body);
    },
  );

  await t.test(
    "TODAY is the server's day: Due 2026-12-22, In progress, gives Soon on 2026-12-17",
    async () => {
      const cells = cellsOf(await list(owner, orders));
      assert.equal(cells["O-1"].soon, "Soon");
      // An empty answer is left out of the row.
      assert.equal("soon" in cells["O-2"], false);
    },
  );

  await t.test("ALLROWS reads the whole table once per read", async () => {
    const cells = cellsOf(await list(owner, orders));
    assert.equal(cells["O-1"].count, 2);
    assert.equal(cells["O-2"].count, 2);
  });

  await t.test(
    "Eva, who may not open Suppliers, gets hidden-source, never the value",
    async () => {
      // Eva reads Orders through her own grant, and not Suppliers.
      const closed = await w.get(eva, path(suppliers));
      assert.equal(closed.status, 404, closed.body);
      const page = await list(eva, orders);
      // The row ids are random hex: only the cells are searched for numbers.
      const raw = cellsText(page);
      assert.ok(!raw.includes("2550") && !raw.includes("5100"), raw);
      assert.ok(!raw.includes("1450") && !raw.includes("1100"), raw);
      assert.deepEqual([...page.json.hiddenColumns].sort(), [
        "cost",
        "rate",
        "total",
      ]);
      for (const row of page.json.rows) {
        assert.equal(row.cells.total.error, "hidden-source", raw);
        assert.equal(row.cells.cost.error, "hidden-source", raw);
      }
      // What does not read Suppliers stays hers.
      const cells = cellsOf(page);
      assert.equal(cells["O-1"].soon, "Soon");
      assert.equal(cells["O-1"].count, 2);
    },
  );

  await t.test(
    "someone without access to Orders gets 404, no formula answer",
    async () => {
      const res = await w.get(stranger, path(orders));
      assert.equal(res.status, 404, res.body);
      assert.ok(!res.body.includes("hidden-source"), res.body);
    },
  );
});
