/**
 * DG-583: formula columns worked out on read, over HTTP, on its own database. A
 * formula reading a lookup into a table its reader may not open answers
 * `hidden-source` for that reader, never a value ("Lookups never widen"); a lookup
 * through a cell with several links gives a list that SUM takes; TODAY is the
 * server's day (a seam here); ALLROWS is worked out once per read over the whole
 * table. Every rights rule reads the raw server answer.
 *
 * DG-593: the rows of a chart that reads such a table, for its owner and for
 * people who may see less, and how long the most rows a chart draws take.
 *
 * The definitions are written as revisions; the links are written through the
 * rows API (DG-586).
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { call, templateWorld } from "./template-versions-fixture.mjs";
import { initializeResponse } from "../../server/managed/http.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import {
  MCP_PATH,
  mcpAdapter,
  mcpMethodNotAllowed,
  mcpRoutes,
} from "../../server/managed/routes/mcp.mjs";
import { createTableRowServices } from "../../server/managed/table-row-services.mjs";
import { CONTENT_RENDERER } from "../../server/managed/source-selection.mjs";
import { dateToSerial } from "../../src/spec/formula/values.mjs";
import { resolveChart } from "../../src/spec/chart-table-rows.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import { chartOfTable } from "./helpers/chart-of-table.mjs";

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

/** Verb read of the `chart` tool over `/mcp`, with an API key of one of `people`. */
async function assistant(t, w, people) {
  const keys = new Map(
    people.map((who) => [
      `atlas_${randomBytes(48).toString("base64url")}`,
      who,
    ]),
  );
  const mcp = mcpAdapter({
    ...w.dependencies,
    authenticateBearer: async (secret) => {
      const who = keys.get(secret);
      if (!who) throw new IdentityError("authentication-required");
      return who.actor;
    },
  });
  const server = createServer(async (req, res) => {
    const requestId = initializeResponse(req, res);
    const route = mcpRoutes.find((entry) => entry.method === req.method);
    await (route?.handler ?? mcpMethodNotAllowed)({
      req,
      res,
      requestId,
      dependencies: { mcp },
      logger: () => {},
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return async (who, documentId) => {
    const rpc = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "chart", arguments: { verb: "read", documentId } },
    });
    const response = await call(server.address().port, MCP_PATH, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${[...keys].find(([, p]) => p === who)[0]}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "Content-Length": Buffer.byteLength(rpc),
        "Atlas-Tool-Groups": "charts",
      },
      body: rpc,
    });
    assert.equal(response.status, 200, response.body);
    const { result } = response.json;
    assert.notEqual(result.isError, true, response.body);
    return JSON.parse(result.content[0].text);
  };
}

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
  // A private form answer that nobody gets: its store as the move to Public leaves it, where
  // whoever opens the document does not see the answers it came with (DG-590). Who reads a
  // draft with answers sees them worked in: managed-forms.test.mjs.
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
  await w.db.query("UPDATE table_stores SET history_from=1 WHERE id=$1", [
    await storeOf(suppliers),
  ]);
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

const chartColumns = [
  ["month", "date"],
  ["revenue", "number"],
  ["cost", "number"],
  ["visits", "number"],
  ["run", "number", "RUNNING({revenue})"],
];
const byMonth = { x: "month", y: ["cost", "visits", "run"] };
const table = (title, one, columns, views = []) =>
  [
    "table: 1",
    `title: ${title}`,
    `one: ${one}`,
    "columns:",
    ...columns.map((column) => `  - { ${column} }`),
    "views:",
    "  - { id: all, name: All, kind: grid }",
    ...views.map((view) => `  - { ${view} }`),
    "",
  ].join("\n");

const depotsText = (regions) =>
  table("Depots", "depot", [
    'key: name, label: Name, type: formula, formula: "{region}"',
    `key: region, label: Region, type: link, table: ws/${regions}`,
  ]);
const tripsText = (depots) =>
  table(
    "Trips",
    "trip",
    [
      "key: no, label: Trip, type: text",
      "key: month, label: Month, type: date",
      `key: depot, label: Depot, type: link, table: ws/${depots}`,
    ],
    [
      "id: right, name: Right, kind: grid, filters: [{ key: depot, op: is, value: Amber }]",
      "id: wrong, name: Wrong, kind: grid, filters: [{ key: depot, op: is, value: Nowhere }]",
    ],
  );

test("DG-593 a chart reads the rows of its table", async (t) => {
  let onPage = null;
  const w = await templateWorld(t, {
    seams: {
      createTableRowServices: (config) =>
        createTableRowServices({
          ...config,
          beforeChartPage: (tx, at) => onPage?.(tx, at),
        }),
    },
  });
  const { owner, stranger } = w;
  const eva = await w.employee("Eva");

  const send = (who, method, path, body, extra = {}) => {
    const text = JSON.stringify(body);
    return call(w.port, path, {
      method,
      headers: w.headers(who, {
        "Content-Type": "application/json",
        "Content-Length": String(Buffer.byteLength(text)),
        ...extra,
      }),
      body: text,
    });
  };
  const create = async (title, yaml) => {
    const res = await send(owner, "POST", "/api/v1/documents", {
      folderId: w.brand.id,
      title,
      kind: "table",
      yaml,
      schemaVersion: "1",
      dependencySelections: [],
    });
    assert.equal(res.status, 201, res.body);
    return res.json.id;
  };
  const rowsPath = (id) => `/api/v1/tables/${id}/rows`;
  const add = async (id, rows) => {
    const res = await send(owner, "POST", rowsPath(id), {
      rows: rows.map((cells) => ({ cells })),
    });
    assert.equal(res.status, 201, res.body);
    return res.json.rows.map((row) => row.id);
  };
  const storeOf = async (id) =>
    (await w.db.query("SELECT id FROM table_stores WHERE document_id=$1", [id]))
      .rows[0].id;
  const grantTable = (documentId, who) =>
    w.store.transaction(
      async (tx) => {
        await tx.query(
          "INSERT INTO asset_grants (id,document_id,tenant_id,principal_type,object_id,role) VALUES ($1,$2,$3,'user',$4,'contributor')",
          [randomUUID(), documentId, tenantId, who.actor.objectId],
        );
        await tx.query(
          "INSERT INTO asset_access (document_id,tenant_id,version) VALUES ($1,$2,2) ON CONFLICT (document_id) DO UPDATE SET version=asset_access.version+1, updated_at=clock_timestamp()",
          [documentId, tenantId],
        );
      },
      { policyMutation: true },
    );
  const rowsOf = async (who, chart) => {
    const res = await w.get(who, chart.path);
    assert.equal(res.status, 200, res.body);
    assert.equal(res.headers["cache-control"], "no-store");
    assert.equal(res.json.status, "rows", res.body);
    return res;
  };
  const draw = (chart, { hiddenColumns: hidden, ...answer }) =>
    resolveChart(chart.yaml, { ...answer, hidden });

  // Sales link to a region (a lookup) and are counted by the visits that link
  // to them (a rollup); `cost` is a formula over the lookup.
  const regions = await create(
    "Regions",
    table("Regions", "region", [
      "key: name, label: Name, type: text",
      "key: factor, label: Factor, type: number",
    ]),
  );
  const [amber, cobalt] = await add(regions, [
    { name: "Amber", factor: 2 },
    { name: "Cobalt", factor: 3 },
  ]);
  const salesText = (extra = []) =>
    table(
      "Sales",
      "sale",
      [
        "key: no, label: Sale, type: text",
        "key: month, label: Month, type: date",
        "key: revenue, label: Revenue, type: number",
        `key: region, label: Region, type: link, table: ws/${regions}`,
        "key: factor, label: Factor, type: lookup, via: region, column: factor",
        'key: cost, label: Cost, type: formula, formula: "{revenue} * {factor}"',
        ...extra,
      ],
      [
        "id: amber, name: Amber, kind: grid, filters: [{ key: region, op: is, value: Amber }]",
        "id: byRegion, name: By region, kind: grid, sort: { key: region }",
        'id: big, name: Big, kind: grid, filters: [{ key: revenue, op: above, value: "1" }]',
      ],
    );
  const sales = await create("Sales", salesText());
  const visits = await create(
    "Visits",
    table("Visits", "visit", [
      "key: no, label: Visit, type: text",
      `key: sale, label: Sale, type: link, table: ws/${sales}`,
    ]),
  );
  await w.save(
    owner,
    sales,
    salesText([
      `key: visits, label: Visits, type: rollup, table: ws/${visits}, link: sale, agg: count`,
    ]),
  );
  const [first] = await add(sales, [
    { no: "S-1", month: "2026-01-01", revenue: 1, region: [{ id: amber }] },
    { no: "S-2", month: "2026-02-01", revenue: 2, region: [{ id: cobalt }] },
    { no: "S-3", month: "2026-03-01", revenue: 4 },
  ]);
  await add(visits, [
    { no: "V-1", sale: [{ id: first }] },
    { no: "V-2", sale: [{ id: first }] },
  ]);

  await t.test("the owner gets the view's rows, and the chart", async () => {
    const chart = await chartOfTable(w, {
      form: "line",
      table: sales,
      view: "big",
      columns: chartColumns,
      encoding: byMonth,
    });
    const { json } = await rowsOf(owner, chart);
    assert.deepEqual(
      json.rows.map(({ cells }) => cells),
      [
        { month: "2026-02-01", revenue: 2, cost: 6, visits: 0 },
        { month: "2026-03-01", revenue: 4, cost: 0, visits: 0 },
      ],
    );
    const drawn = draw(chart, json);
    assert.equal(drawn.state, "ready", JSON.stringify(drawn.diagnostics));
    assert.deepEqual(
      drawn.chart.data.rows.map((row) => row.at(-1)),
      [2, 6],
    );
  });

  // Expected red when `closedTable` no longer catches the refusal of
  // `readable` in `chartRowsIn` (a 404 for the closed table), or when that
  // catch answers anything of `reads.tableId`.
  await t.test(
    "a person without the table gets the answer of a table that does not exist",
    async () => {
      const of = (id) =>
        chartOfTable(w, {
          form: "line",
          table: id,
          columns: chartColumns,
          encoding: byMonth,
          readers: [eva],
        });
      assert.equal((await w.get(eva, rowsPath(sales))).status, 404);
      const closed = await w.get(eva, (await of(sales)).path);
      const missing = await w.get(eva, (await of(randomUUID())).path);
      assert.equal(closed.status, 200, closed.body);
      assert.equal(missing.status, 200, missing.body);
      assert.equal(closed.body, missing.body);
      assert.equal(closed.body, '{"status":"unavailable"}');
      const chart = await of(sales);
      assert.equal((await w.get(stranger, chart.path)).status, 404);
    },
  );

  // The same two people through an assistant, over the real `/mcp`. Expected
  // red when `createManagedTools` stops handing `tableRows` to `chartTools`
  // (the owner gets `not-loaded`), and when `closedTable` no longer catches the
  // refusal of `readable` in `chartRowsIn` (Eva gets not-found).
  await t.test(
    "an assistant of a person without the table gets the definition and no rows",
    async () => {
      const chart = await chartOfTable(w, {
        form: "line",
        table: sales,
        columns: chartColumns,
        encoding: byMonth,
        readers: [eva],
      });
      const read = await assistant(t, w, [owner, eva]);
      const own = await read(owner, chart.id);
      assert.equal(own.tableData.status, "rows", JSON.stringify(own));
      assert.match(own.csv, /2026-02-01,2,6,0/);
      const other = await read(eva, chart.id);
      assert.equal(other.text, chart.yaml);
      assert.equal("csv" in other, false);
      assert.deepEqual(other.tableData, {
        status: "unavailable",
        message: "The rows of this chart cannot be shown to you.",
      });
    },
  );

  await t.test(
    "a column closed to a person holds no value, and a link no name",
    async () => {
      await grantTable(sales, eva);
      const chart = (more) =>
        chartOfTable(w, {
          form: "line",
          table: sales,
          columns: [
            ["month", "date"],
            ["revenue", "number"],
            ["region", "text"],
            ["factor", "number"],
            ["cost", "number"],
          ],
          encoding: { x: "month", y: "revenue", series: "region" },
          readers: [eva],
          ...more,
        });
      const grouped = await chart();
      const res = await rowsOf(eva, grouped);
      for (const secret of ["Amber", "Cobalt", amber, cobalt, regions])
        assert.ok(!res.body.includes(secret), `${secret} in ${res.body}`);
      assert.deepEqual([...res.json.hiddenColumns].sort(), ["cost", "factor"]);
      assert.deepEqual(res.json.closedLinks, ["region"]);
      for (const { cells } of res.json.rows) {
        assert.deepEqual(cells.cost, { error: "hidden-source" });
        assert.equal("region" in cells, false);
      }
      assert.equal(draw(grouped, res.json).state, "closed");
      assert.ok((await rowsOf(owner, grouped)).body.includes("Amber"));
      // Which rows a view keeps, and their order, would tell a name too.
      // Expected red without `graph.refuseHidden` in `chartTableRows`.
      for (const view of ["amber", "byRegion"]) {
        const through = await chart({ view });
        await rowsOf(owner, through);
        const refused = await w.get(eva, through.path);
        assert.equal(refused.status, 403, refused.body);
        assert.equal(refused.json.code, "hidden-source");
      }
    },
  );

  // Eva may open Trips and Depots, not Regions. A depot is named by a formula
  // over its region, so a trip's depot has a name she may not see.
  const byDepot = {};
  await t.test("a view filters by the computed name of a link", async () => {
    const depots = await create("Depots", depotsText(regions));
    const [depot] = await add(depots, [{ region: [{ id: amber }] }]);
    const trips = await create("Trips", tripsText(depots));
    await add(trips, [
      { no: "T-1", month: "2026-01-01", depot: [{ id: depot }] },
    ]);
    await grantTable(depots, eva);
    await grantTable(trips, eva);
    for (const [view, count] of [
      ["right", 1],
      ["wrong", 0],
      [undefined, 1],
    ]) {
      const chart = await chartOfTable(w, {
        form: "line",
        table: trips,
        view,
        columns: [
          ["month", "date"],
          ["no", "text"],
          ["depot", "text"],
          ["one", "number", "1"],
        ],
        encoding: { x: "month", y: "one", series: "depot" },
        readers: [eva],
      });
      byDepot[view ?? "all"] = chart;
      const { json } = await rowsOf(owner, chart);
      assert.equal(json.rows.length, count, view);
    }
  });

  // Two ways to a link's name in the database (`viaSql` in table-rows.mjs).
  //
  // Here the only name of the linked table is a formula closed to Eva, so for
  // her that table has no name column. Without the correction the statement
  // binds a store it does not use, and PostgreSQL refuses it: 503.
  await t.test(
    "a view that filters by the hidden computed name of an open table tells nothing",
    async () => {
      const [right, wrong, all] = await Promise.all(
        ["right", "wrong", "all"].map((view) => rowsOf(eva, byDepot[view])),
      );
      for (const res of [right, wrong, all])
        assert.ok(!res.body.includes("Amber"), res.body);
      assert.deepEqual(right.json.rows, []);
      assert.deepEqual(wrong.json.rows, []);
      // Not because she gets no row at all.
      assert.equal(all.json.rows.length, 1, all.body);
    },
  );

  // Here the linked row lost its plain name. Without the correction the database
  // falls back to the name the link stored, and the filter tells it: 1 row, not 0.
  await t.test(
    "a view that filters by a name the linked row no longer has tells nothing",
    async () => {
      const depots = await create(
        "Plain depots",
        table("Plain depots", "depot", ["key: name, label: Name, type: text"]),
      );
      const [depot] = await add(depots, [{ name: "Amber" }]);
      const trips = await create("Plain trips", tripsText(depots));
      await add(trips, [
        { no: "T-1", month: "2026-01-01", depot: [{ id: depot }] },
      ]);
      await grantTable(depots, eva);
      await grantTable(trips, eva);
      const charts = {};
      for (const view of ["right", "wrong", undefined])
        charts[view ?? "all"] = await chartOfTable(w, {
          form: "line",
          table: trips,
          view,
          columns: [
            ["month", "date"],
            ["no", "text"],
            ["depot", "text"],
            ["one", "number", "1"],
          ],
          encoding: { x: "month", y: "one", series: "depot" },
          readers: [eva],
        });
      const count = async (view) =>
        (await rowsOf(eva, charts[view])).json.rows.length;
      assert.equal(await count("right"), 1, "named so far");
      const [held] = (await w.get(owner, rowsPath(depots))).json.rows;
      const cleared = await send(owner, "PATCH", rowsPath(depots), {
        rows: [{ rowId: depot, version: held.version, cells: { name: null } }],
      });
      assert.equal(cleared.status, 200, cleared.body);
      const all = await rowsOf(eva, charts.all);
      assert.equal(all.json.rows.length, 1, all.body);
      assert.ok(!all.body.includes("Amber"), all.body);
      assert.equal(await count("wrong"), 0);
      assert.equal(await count("right"), 0, "the old name still keeps the row");
    },
  );

  const ids = {
    regions: await storeOf(regions),
    sales: await storeOf(sales),
    visits: await storeOf(visits),
  };
  /** Sales `low` to `high`, each with its region and one visit, straight into the store. */
  const sell = async (low, high) => {
    const rows = `INSERT INTO table_rows (store_id, id, position, cells, created_by, updated_by)
      SELECT $1::uuid, md5($3 || g)::uuid, 1000 + g, `;
    const range =
      ", $2::uuid, $2::uuid FROM generate_series($4::int, $5::int) g";
    await w.db.query(
      `${rows} jsonb_build_object('no', 'N-' || g, 'month', to_char(date '2020-01-01' + g, 'YYYY-MM-DD'), 'revenue', g,
        'region', jsonb_build_array(jsonb_build_object('id', (ARRAY[$6,$7]::text[])[1 + g % 2], 't', '', 'p', true)))${range}`,
      [ids.sales, owner.actor.id, "sale", low, high, amber, cobalt],
    );
    await w.db.query(
      `${rows} jsonb_build_object('no', 'N-' || g, 'sale', jsonb_build_array(jsonb_build_object('id', md5('sale' || g)::uuid, 't', '', 'p', true)))${range}`,
      [ids.visits, owner.actor.id, "visit", low, high],
    );
    await w.db.query(
      `INSERT INTO table_links (store_id,row_id,column_key,target_store_id,target_row_id)
      SELECT $1::uuid, md5('sale' || g)::uuid, 'region', $2::uuid, (ARRAY[$3,$4]::uuid[])[1 + g % 2] FROM generate_series($5::int, $6::int) g`,
      [ids.sales, ids.regions, amber, cobalt, low, high],
    );
    await w.db.query(
      `INSERT INTO table_links (store_id,row_id,column_key,target_store_id,target_row_id)
      SELECT $1::uuid, md5('visit' || g)::uuid, 'sale', $2::uuid, md5('sale' || g)::uuid FROM generate_series($3::int, $4::int) g`,
      [ids.visits, ids.sales, low, high],
    );
    await w.db.query("ANALYZE table_rows, table_links");
  };
  const whole = await chartOfTable(w, {
    form: "line",
    table: sales,
    columns: chartColumns,
    encoding: byMonth,
  });

  // More than one page, and few enough to stay far from the time limit.
  // Expected red without the comparisons with `rowsVersion` in `chartTableRows`.
  await t.test(
    "a row written during the read: read again once, then refused",
    async () => {
      await sell(4, 250);
      const write = async () => {
        const listed = await w.get(owner, `${rowsPath(sales)}?limit=1`);
        const [{ id, version }] = listed.json.rows;
        assert.equal(id, first);
        const done = await send(owner, "PATCH", rowsPath(sales), {
          rows: [{ rowId: first, version, cells: { revenue: version * 100 } }],
        });
        assert.equal(done.status, 200, done.body);
        return version * 100;
      };
      const pages = [];
      let written;
      onPage = async (_tx, { page }) => {
        pages.push(page);
        if (pages.length === 2) written = await write();
      };
      try {
        const again = await rowsOf(owner, whole);
        assert.deepEqual(pages, [0, 1, 0, 1]);
        assert.equal(again.json.rows.length, 250);
        assert.equal(again.json.rows[0].cells.revenue, written);
        onPage = async (_tx, { page }) => {
          if (page === 1) await write();
        };
        const busy = await w.get(owner, whole.path);
        assert.equal(busy.status, 503, busy.body);
      } finally {
        onPage = null;
      }
    },
  );

  await t.test(
    "5,000 rows are drawn, measured; 5,001 are refused",
    async (t) => {
      await sell(251, 5000);
      const times = [];
      let res;
      for (let n = 0; n < 6; n++) {
        const started = performance.now();
        res = await rowsOf(owner, whole);
        // The first read warms the caches and is not counted.
        if (n) times.push(Math.round(performance.now() - started));
      }
      times.sort((a, b) => a - b);
      t.diagnostic(
        `chart rows: ${res.json.rows.length} rows with a lookup, a rollup and a formula: median ${times[2]} ms (${times[0]} to ${times[4]}), ${Buffer.byteLength(res.body)} bytes`,
      );
      assert.equal(res.json.rows.length, 5000);
      const last = res.json.rows.at(-1).cells;
      assert.deepEqual(
        [last.revenue, last.cost, last.visits],
        [5000, 10000, 1],
      );

      await sell(5001, 5001);
      const refused = await w.get(owner, whole.path);
      assert.equal(refused.status, 422, refused.body);
      assert.equal(refused.json.code, "too-large-to-draw");
      assert.equal(refused.json.reason, "rows");
      assert.equal(refused.json.max, 5000);
      assert.equal("rows" in refused.json, false);
    },
  );
});
