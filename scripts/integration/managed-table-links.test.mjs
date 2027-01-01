/**
 * DG-586: links, lookups and rollups between tables, over HTTP, on its own
 * database. A name typed into a link column becomes a link when it names
 * exactly one row; the linked row's name now is answered; lookups and rollups
 * are worked out on read, through two tables too, and sort, filter and add up
 * by what the reader sees. A person who may not open the linked table gets
 * `hidden-source`, only the names someone typed, and no write, read from the
 * raw answers. A definition save turns names into links and back, refuses a
 * table its person cannot open, a circle, and links or tables past the
 * limits; two saves at once cannot close a circle between them. A copy keeps
 * its links, a link to itself points into the copy; a row's history and a
 * restore show and write links.
 *
 * Run: node scripts/test-managed-db.mjs --suite managed-table-links
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { call, templateWorld } from "./template-versions-fixture.mjs";
import { createTableRowServices } from "../../server/managed/table-row-services.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

const definition = (title, one, columns, views = []) =>
  `table: 1
title: ${title}
one: ${one}
columns:
${columns.map((column) => `  - { ${column} }`).join("\n")}
views:
  - { id: all, name: All, kind: grid }
${views.map((view) => `  - { ${view} }`).join("\n")}`.trimEnd() + "\n";

const suppliersText = definition("Suppliers", "supplier", [
  "key: name, label: Name, type: text",
  "key: rate, label: Rate, type: number",
  "key: ok, label: Approved, type: check",
  "key: since, label: Since, type: date",
]);
const ordersText = (suppliers, extra = []) =>
  definition(
    "Orders",
    "order",
    [
      "key: no, label: Order, type: text",
      "key: days, label: Days, type: number",
      `key: sup, label: Supplier, type: link, table: ws/${suppliers}`,
      "key: rate, label: Rate, type: lookup, via: sup, column: rate",
      "key: ok, label: Approved, type: lookup, via: sup, column: ok",
      'key: cost, label: Cost, type: formula, formula: "{rate} * {days}"',
      ...extra,
    ],
    [
      'id: approved, name: Approved, kind: grid, filters: [{ key: ok, op: is, value: "true" }]',
    ],
  );

test("DG-586 links, lookups and rollups between tables", async (t) => {
  let services;
  // DG-593: a test's own step inside a row write (each try of it, before its
  // statement) and inside a save (once its cells are rewritten, before it commits).
  let duringWrite = null;
  let duringSave = null;
  const w = await templateWorld(t, {
    seams: {
      createTableRowServices: (config) => {
        services = createTableRowServices({
          ...config,
          beforeWrite: (tx, info) => duringWrite?.(tx, info),
        });
        return {
          ...services,
          applyDefinition: async (...args) => {
            const result = await services.applyDefinition(...args);
            await duringSave?.(...args);
            return result;
          },
        };
      },
    },
  });
  const { author } = w;
  const eva = await w.employee("Eva");

  const send = (who, method, path, body, extra = {}) => {
    const text = body === undefined ? undefined : JSON.stringify(body);
    return call(w.port, path, {
      method,
      headers: w.headers(who, {
        ...(text === undefined
          ? {}
          : {
              "Content-Type": "application/json",
              "Content-Length": String(Buffer.byteLength(text)),
            }),
        ...extra,
      }),
      body: text,
    });
  };
  const create = (title, yaml, who = author, folderId = w.brand.id) =>
    send(who, "POST", "/api/v1/documents", {
      folderId,
      title,
      kind: "table",
      yaml,
      schemaVersion: "1",
      dependencySelections: [],
    });
  const table = async (title, yaml, folderId) => {
    const res = await create(title, yaml, author, folderId);
    assert.equal(res.status, 201, res.body);
    return res.json.id;
  };
  const head = async (id, who = author) => {
    const res = await send(who, "GET", `/api/v1/documents/${id}`);
    assert.equal(res.status, 200, res.body);
    return { ...res.json, etag: res.headers.etag };
  };
  const saveOn = (at, yaml, who = author) =>
    send(
      who,
      "POST",
      `/api/v1/documents/${at.id}/revisions`,
      {
        expectedRevisionId: at.headRevisionId,
        yaml,
        schemaVersion: "1",
        summary: "Change",
      },
      { "If-Match": at.etag },
    );
  const save = async (id, yaml, who = author) =>
    saveOn(await head(id), yaml, who);
  const saved = async (id, yaml) => {
    const res = await save(id, yaml);
    assert.ok([200, 201].includes(res.status), res.body);
    return res;
  };
  const path = (id, rest = "") => `/api/v1/tables/${id}/rows${rest}`;
  const add = async (id, rows, who = author) => {
    const res = await send(who, "POST", path(id), {
      rows: rows.map((cells) => ({ cells })),
    });
    assert.equal(res.status, 201, res.body);
    return { ids: res.json.rows.map((row) => row.id), ...res.json };
  };
  const change = (id, rows, who = author) =>
    send(who, "PATCH", path(id), { rows });
  const page = async (id, params = {}, who = author) => {
    const q = new URLSearchParams();
    for (const [key, value] of Object.entries(params))
      q.set(key, typeof value === "string" ? value : JSON.stringify(value));
    return send(who, "GET", path(id, `?${q}`));
  };
  const read = async (id, params, who) => {
    const res = await page(id, params, who);
    assert.equal(res.status, 200, res.body);
    return res.json;
  };
  const order = async (id, params, who) =>
    (await read(id, params, who)).rows.map((row) => row.cells.no);
  const query = (id, body, who = author) =>
    send(who, "POST", path(id, "/query"), body);
  const problems = (res, code) => {
    assert.equal(res.status, 422, res.body);
    assert.ok(res.body.includes(`"${code}"`), res.body);
    return res;
  };
  /** A Reader of `documentId` through its own grant (DG-301), with no folder grant. */
  const grant = (documentId, who, role = "reader") =>
    w.store.transaction(
      async (tx) => {
        await tx.query(
          "INSERT INTO asset_grants (id,document_id,tenant_id,principal_type,object_id,role) VALUES ($1,$2,$3,'user',$4,$5)",
          [randomUUID(), documentId, tenantId, who.actor.objectId, role],
        );
        await tx.query(
          "INSERT INTO asset_access (document_id,tenant_id,version) VALUES ($1,$2,2) ON CONFLICT (document_id) DO UPDATE SET version=asset_access.version+1, updated_at=clock_timestamp()",
          [documentId, tenantId],
        );
      },
      { policyMutation: true },
    );

  const suppliers = await table("Suppliers", suppliersText);
  const [north, south, twinA, twinB] = (
    await add(suppliers, [
      { name: "North", rate: 1450, ok: true, since: "2024-01-05" },
      { name: "South", rate: 1100, ok: false, since: "2023-03-01" },
      { name: "Twin", rate: 1 },
      { name: "Twin", rate: 2 },
    ])
  ).ids;
  const orders = await table("Orders", ordersText(suppliers));
  let rows;

  await t.test("a typed name links to the one row it names", async () => {
    const written = await add(orders, [
      { no: "O-1", days: 2, sup: "north " },
      { no: "O-2", days: 3, sup: [{ id: south }] },
      { no: "O-3", days: 1, sup: "Brightlne" },
      { no: "O-4", days: 5, sup: "Twin" },
      { no: "O-5", days: 4 },
    ]);
    rows = written.ids;
    const links = Object.fromEntries(
      written.links.map((item) => [rows.indexOf(item.rowId), item]),
    );
    assert.deepEqual(links[0].cell, [{ id: north, text: "North" }]);
    assert.deepEqual(links[1].cell, [{ id: south, text: "South" }]);
    assert.deepEqual(links[2].cell, [{ text: "Brightlne" }]);
    assert.equal(links[2].choices, undefined);
    assert.deepEqual(links[3].cell, [{ text: "Twin" }]);
    assert.deepEqual(
      links[3].choices[0].rows.map((row) => row.id).sort(),
      [twinA, twinB].sort(),
    );
    assert.equal(links[4], undefined);
    const { rows: held } = await w.db.query(
      "SELECT row_id, target_row_id FROM table_links WHERE column_key='sup'",
    );
    assert.deepEqual(
      held.map((row) => [row.row_id, row.target_row_id]).sort(),
      [
        [rows[0], north],
        [rows[1], south],
      ].sort(),
    );
  });

  await t.test("lookups are worked out on read, and described", async () => {
    const answer = await read(orders);
    const cells = Object.fromEntries(
      answer.rows.map((row) => [row.cells.no, row.cells]),
    );
    assert.equal(cells["O-1"].rate, 1450);
    assert.equal(cells["O-1"].ok, true);
    assert.equal(cells["O-1"].cost, 2900);
    assert.equal(cells["O-2"].cost, 3300);
    assert.equal("rate" in cells["O-3"], false);
    assert.equal("sup" in cells["O-5"], false);
    assert.deepEqual(answer.hiddenColumns, []);
    assert.equal(answer.closedLinks, undefined);
    assert.deepEqual(answer.linkedColumns.sup, {
      type: "text",
      many: false,
      table: { id: suppliers, title: "Suppliers" },
    });
    assert.equal(answer.linkedColumns.rate.type, "number");
    assert.equal(answer.linkedColumns.ok.type, "check");
    assert.equal(answer.linkedColumns.cost, undefined);
  });

  await t.test("sort, filter, view, sum and group through a link", async () => {
    assert.deepEqual(await order(orders, { sort: "rate" }), [
      "O-2",
      "O-1",
      "O-3",
      "O-4",
      "O-5",
    ]);
    assert.deepEqual(
      (await order(orders, { sort: "-sup" })).slice(0, 4),
      ["O-4", "O-2", "O-1", "O-3"],
      "a link sorts by the name shown",
    );
    // A page at a time, the cursor holds the looked-up value.
    const first = await read(orders, { sort: "rate", limit: "1" });
    assert.deepEqual(
      await order(orders, {
        sort: "rate",
        limit: "1",
        after: first.nextCursor,
      }),
      ["O-1"],
    );
    assert.deepEqual(
      await order(orders, { filter: [{ key: "rate", op: "gt", value: 1200 }] }),
      ["O-1"],
    );
    assert.deepEqual(
      await order(orders, {
        filter: [{ key: "sup", op: "is", value: "South" }],
      }),
      ["O-2"],
    );
    assert.deepEqual(await order(orders, { view: "approved" }), ["O-1"]);
    const sum = await query(orders, { sum: "rate", groupBy: "sup" });
    assert.equal(sum.status, 200, sum.body);
    const groups = Object.fromEntries(
      sum.json.sum.groups.map((group) => [group.value, group.total]),
    );
    assert.equal(groups.North, 1450);
    assert.equal(groups.South, 1100);
    const cost = await query(orders, { sum: "cost" });
    assert.equal(cost.json.sum.total, 6200);
  });

  await t.test("a rename shows at once, without a write here", async () => {
    const at = (await read(suppliers)).rows.find((row) => row.id === north);
    const res = await change(suppliers, [
      { rowId: north, version: at.version, cells: { name: "Northwind" } },
    ]);
    assert.equal(res.status, 200, res.body);
    const row = (await read(orders)).rows[0];
    assert.deepEqual(row.cells.sup, [{ id: north, text: "Northwind" }]);
    assert.equal(row.version, 1);
  });

  let suppliersWithTotals;
  await t.test("rollups add up what links here, two tables deep", async () => {
    suppliersWithTotals = suppliersText.replace(
      "views:",
      `  - { key: n, label: Orders, type: rollup, table: ws/${orders}, link: sup, agg: count }
  - { key: days, label: Days, type: rollup, table: ws/${orders}, link: sup, column: days, agg: sum }
  - { key: big, label: Big days, type: rollup, table: ws/${orders}, link: sup, column: days, agg: largest, where: { key: no, value: O-2 } }
views:`,
    );
    await saved(suppliers, suppliersWithTotals);
    const cells = Object.fromEntries(
      (await read(suppliers)).rows.map((row) => [row.id, row.cells]),
    );
    assert.equal(cells[north].n, 1);
    assert.equal(cells[north].days, 2);
    assert.equal("big" in cells[north], false);
    assert.equal(cells[south].big, 3);
    assert.equal(cells[twinA].n, 0);
    assert.equal("days" in cells[twinA], false);
    const sorted = await read(suppliers, { sort: "-days" });
    assert.deepEqual(
      sorted.rows.slice(0, 2).map((row) => row.id),
      [south, north],
    );
    // Through a second link: a delivery shows its order's supplier's days.
    const deliveries = await table(
      "Deliveries",
      definition("Deliveries", "delivery", [
        "key: no, label: No, type: text",
        `key: ord, label: Order, type: link, table: ws/${orders}, many: true`,
        "key: rates, label: Rates, type: lookup, via: ord, column: rate",
        'key: total, label: Total, type: formula, formula: "SUM({rates})"',
      ]),
    );
    await add(deliveries, [
      { no: "D-1", ord: "O-1; O-2" },
      { no: "D-2", ord: ["O-1"] },
      { no: "D-3" },
    ]);
    const deep = await read(deliveries);
    assert.deepEqual(deep.rows[0].cells.rates, [1450, 1100]);
    assert.equal(deep.rows[0].cells.total, 2550);
    assert.equal(deep.rows[1].cells.total, 1450);
    assert.equal(deep.rows[2].cells.total, 0);
    assert.deepEqual(await order(deliveries, { sort: "-total" }), [
      "D-1",
      "D-2",
      "D-3",
    ]);
    const list = await query(deliveries, { sum: "rates" });
    assert.equal(list.status, 400, list.body);
  });

  await t.test("a formula answering a list sorts and filters", async () => {
    const orderNames = (id, params) =>
      read(id, params).then((res) => res.rows.map((row) => row.cells.no));
    const lists = await table(
      "Lists",
      definition("Lists", "list", [
        "key: no, label: No, type: text",
        `key: sup, label: Suppliers, type: link, table: ws/${suppliers}, many: true`,
        "key: rates, label: Rates, type: lookup, via: sup, column: rate",
        "key: since, label: Since, type: lookup, via: sup, column: since",
        'key: held, label: Held, type: formula, formula: "{rates}"',
        'key: days, label: Days, type: formula, formula: "{since}"',
      ]),
    );
    await add(lists, [
      { no: "L-1", sup: [{ id: north }, { id: south }] },
      { no: "L-2", sup: [{ id: twinA }] },
      { no: "L-3" },
      { no: "L-4", sup: [{ id: north }] },
    ]);
    const all = await read(lists);
    assert.deepEqual(all.unsortableColumns ?? [], []);
    assert.deepEqual(all.rows[0].cells.held, [1450, 1100]);
    assert.deepEqual(all.rows[0].cells.days, ["2024-01-05", "2023-03-01"]);
    // By the least entry, as numbers and not as text; empty last.
    assert.deepEqual(await orderNames(lists, { sort: "held" }), [
      "L-2",
      "L-1",
      "L-4",
      "L-3",
    ]);
    const having = (key, op, value) =>
      orderNames(lists, { filter: [{ key, op, value }] });
    assert.deepEqual(await having("held", "is", 1450), ["L-1", "L-4"]);
    assert.deepEqual(await having("held", "lt", 1200), ["L-1", "L-2"]);
    assert.deepEqual(await having("days", "is", "2023-03-01"), ["L-1"]);
    // Its values belong to no one group, and add up in no one row.
    for (const body of [{ groupBy: "held" }, { sum: "held" }]) {
      const res = await query(lists, body);
      assert.equal(res.status, 400, res.body);
    }
  });

  await t.test(
    "without access to the linked table: hidden-source, typed names only, no write",
    async () => {
      const both = await add(orders, [
        { no: "O-6", days: 1, sup: { id: south } },
      ]);
      await grant(orders, eva, "contributor");
      assert.equal((await page(suppliers, {}, eva)).status, 404);
      const res = await page(orders, {}, eva);
      assert.equal(res.status, 200, res.body);
      const raw = JSON.stringify(res.json.rows.map((row) => row.cells));
      for (const secret of ["1450", "1100", "2900", "3300", "Northwind"])
        assert.ok(!raw.includes(secret), `${secret} in ${raw}`);
      for (const id of [north, south, twinA])
        assert.ok(!res.body.includes(id), res.body);
      assert.ok(!res.body.includes(suppliers), res.body);
      assert.deepEqual([...res.json.hiddenColumns].sort(), [
        "cost",
        "ok",
        "rate",
      ]);
      assert.deepEqual(res.json.closedLinks, ["sup"]);
      const cells = Object.fromEntries(
        res.json.rows.map((row) => [row.cells.no, row.cells]),
      );
      assert.equal(cells["O-1"].rate.error, "hidden-source");
      // What was typed stays; a name Atlas took from Suppliers does not show.
      assert.deepEqual(cells["O-3"].sup, [{ text: "Brightlne" }]);
      assert.equal(cells["O-1"].sup[0].id, undefined);
      assert.equal("sup" in cells["O-6"], false);
      for (const params of [
        { sort: "rate" },
        { filter: [{ key: "rate", op: "gt", value: 1 }] },
        { view: "approved" },
        { sort: "cost" },
      ]) {
        const refused = await page(orders, params, eva);
        assert.equal(refused.status, 403, refused.body);
        assert.ok(refused.body.includes("hidden-source"), refused.body);
      }
      const sum = await query(orders, { sum: "rate" }, eva);
      assert.equal(sum.status, 403, sum.body);
      // One transaction's history hides them too.
      const history = await send(
        eva,
        "GET",
        path(orders, `/${both.ids[0]}/changes`),
      );
      assert.equal(history.status, 200, history.body);
      assert.ok(!history.body.includes(south), history.body);
      assert.ok(!history.body.includes("South"), history.body);
    },
  );

  await t.test("a link write into a closed table is refused", async () => {
    const at = (await read(orders)).rows[0];
    const before = (await w.db.query("SELECT count(*)::int n FROM table_links"))
      .rows[0].n;
    // Eva changes rows where the table lets contributors.
    const res = await change(
      orders,
      [{ rowId: at.id, version: at.version, cells: { sup: "South" } }],
      eva,
    );
    assert.equal(res.status, 403, res.body);
    assert.equal(
      (await w.db.query("SELECT count(*)::int n FROM table_links")).rows[0].n,
      before,
    );
    assert.deepEqual((await read(orders)).rows[0].cells.sup, at.cells.sup);
  });

  await t.test("a row that is gone is named and marked", async () => {
    const temp = (await add(suppliers, [{ name: "Short" }])).ids[0];
    const [row] = (await add(orders, [{ no: "O-7", sup: "Short" }])).ids;
    const res = await send(author, "DELETE", path(suppliers), {
      rows: [{ rowId: temp, version: 1 }],
    });
    assert.equal(res.status, 200, res.body);
    const cells = (await read(orders)).rows.find((r) => r.id === row).cells;
    assert.deepEqual(cells.sup, [{ id: temp, text: "Short", deleted: true }]);
    assert.equal("rate" in cells, false);
  });

  await t.test(
    "a delete says how many rows still name the row, and undo links them again",
    async () => {
      const firms = await table("Firms in use", suppliersText);
      const naming = await table("Names firms", ordersText(firms));
      const [firm] = (await add(firms, [{ name: "Delta", rate: 7 }])).ids;
      await add(naming, [
        { no: "N-1", days: 1, sup: "Delta" },
        { no: "N-2", days: 2, sup: "Delta" },
        { no: "N-3", days: 3 },
      ]);
      const remove = async (who, version, extra = {}) =>
        send(who, "DELETE", path(firms), {
          rows: [{ rowId: firm, version }],
          ...extra,
        });
      const cells = async () =>
        (await read(naming)).rows.map((row) => row.cells);
      const versionOf = async () => (await read(firms)).rows[0].version;

      // Eva may change the firms, and cannot open the table that names them.
      await grant(firms, eva, "contributor");
      const unseen = await remove(eva, await versionOf(), { dryRun: true });
      assert.equal(unseen.status, 200, unseen.body);
      assert.equal("linked" in unseen.json, false, unseen.body);

      const gone = await remove(author, await versionOf());
      assert.equal(gone.status, 200, gone.body);
      assert.equal(gone.json.deleted, 1);
      assert.equal(gone.json.linked, 2);
      assert.deepEqual(
        (await cells()).map(({ sup, rate }) => [sup, rate]),
        [
          [[{ id: firm, text: "Delta", deleted: true }], undefined],
          [[{ id: firm, text: "Delta", deleted: true }], undefined],
          [undefined, undefined],
        ],
      );

      // Nothing new links to it; the rows that name it can still be changed.
      const third = (await read(naming)).rows[2];
      const refused = await change(naming, [
        {
          rowId: third.id,
          version: third.version,
          cells: { sup: [{ id: firm }] },
        },
      ]);
      assert.equal(refused.status, 400, refused.body);
      const first = (await read(naming)).rows[0];
      const kept = await change(naming, [
        {
          rowId: first.id,
          version: first.version,
          cells: { days: 9, sup: first.cells.sup },
        },
      ]);
      assert.equal(kept.status, 200, kept.body);

      const back = await send(author, "POST", path(firms, "/undelete"), {
        ids: [firm],
      });
      assert.ok([200, 201].includes(back.status), back.body);
      assert.deepEqual(
        (await cells()).map(({ sup, rate }) => [sup, rate]),
        [
          [[{ id: firm, text: "Delta" }], 7],
          [[{ id: firm, text: "Delta" }], 7],
          [undefined, undefined],
        ],
      );
      const { rows: index } = await w.db.query(
        "SELECT count(*)::int n FROM table_links WHERE target_row_id=$1",
        [firm],
      );
      assert.equal(index[0].n, 2);
    },
  );

  await t.test(
    "clearing and changing a link follows in the store",
    async () => {
      const at = (await read(orders)).rows[1];
      const res = await change(orders, [
        { rowId: at.id, version: at.version, cells: { sup: "Northwind" } },
      ]);
      assert.equal(res.status, 200, res.body);
      assert.deepEqual(res.json.links[0].cell, [
        { id: north, text: "Northwind" },
      ]);
      const cleared = await change(orders, [
        { rowId: at.id, version: at.version + 1, cells: { sup: null } },
      ]);
      assert.equal(cleared.status, 200, cleared.body);
      assert.equal(
        (
          await w.db.query(
            "SELECT count(*)::int n FROM table_links WHERE row_id=$1",
            [at.id],
          )
        ).rows[0].n,
        0,
      );
      // The row's history shows both, and one change goes back.
      const history = await send(
        author,
        "GET",
        path(orders, `/${at.id}/changes`),
      );
      assert.equal(history.status, 200, history.body);
      assert.equal(history.json.changes[0].after.sup, null);
      assert.deepEqual(history.json.changes[0].before.sup, [
        { id: north, text: "Northwind" },
      ]);
    },
  );

  await t.test(
    "a definition save turns names into links and back",
    async () => {
      const plain = (type) =>
        definition("Visits", "visit", [
          "key: no, label: No, type: text",
          `key: who, label: Who, ${type}`,
        ]);
      const visits = await table("Visits", plain("type: text"));
      await add(visits, [
        { no: "V-1", who: "South" },
        { no: "V-2", who: "nobody" },
        { no: "V-3", who: "Twin" },
        { no: "V-4" },
      ]);
      await saved(visits, plain(`type: link, table: ws/${suppliers}`));
      const linked = (await read(visits)).rows.map((row) => row.cells.who);
      assert.deepEqual(linked, [
        [{ id: south, text: "South" }],
        [{ text: "nobody" }],
        [{ text: "Twin" }],
        undefined,
      ]);
      await saved(visits, plain("type: text"));
      const back = (await read(visits)).rows.map((row) => row.cells.who);
      assert.deepEqual(back, ["South", "nobody", "Twin", undefined]);
      assert.equal(
        (
          await w.db.query(
            "SELECT count(*)::int n FROM table_links l JOIN table_stores s ON s.id=l.store_id WHERE s.document_id=$1",
            [visits],
          )
        ).rows[0].n,
        0,
      );
    },
  );

  /** The name a reader sees in each row's link `key`, by `no`; null for none. */
  const shownNames = async (id, key, who) =>
    Object.fromEntries(
      (await read(id, {}, who)).rows.map(({ cells }) => [
        cells.no,
        (cells[key] ?? [])
          .map(({ text }) => text)
          .filter(Boolean)
          .join("; ") || null,
      ]),
    );
  /**
   * DG-593: a table of firms and one that links to it, whose reader Eva sees
   * no name in some cells. C-2's firm lost its name; C-3's is gone, and C-4's
   * names no row: both keep a name Atlas took that holds a person's id. C-5's
   * was typed.
   */
  const emptiedNames = async () => {
    const PERSON_TEXT = `By ${randomUUID()}`;
    const firms = await table("Emptied firms", suppliersText);
    const [delta, blank, gone] = (
      await add(firms, [{ name: "Delta" }, { name: "Blank" }, { name: "Gone" }])
    ).ids;
    const calls = await table(
      "Calls",
      definition("Calls", "call", [
        "key: no, label: No, type: text",
        "key: days, label: Days, type: number",
        `key: sup, label: Firm, type: link, table: ws/${firms}`,
        `key: sups, label: Firms, type: link, table: ws/${firms}, many: true`,
      ]),
    );
    const { ids } = await add(calls, [
      { no: "C-1", days: 1, sup: { id: delta }, sups: [{ id: delta }] },
      {
        no: "C-2",
        days: 2,
        sup: { id: blank },
        sups: [{ id: blank }, { id: delta }],
      },
      { no: "C-3", days: 4, sup: { id: gone }, sups: [{ id: gone }] },
      { no: "C-4", days: 8, sup: "Words", sups: "Words" },
      { no: "C-5", days: 16, sup: "Typed", sups: ["Typed", "Other"] },
      { no: "C-6", days: 32 },
    ]);
    const held = (await read(firms)).rows;
    const versionOf = (id) => held.find((row) => row.id === id).version;
    const cleared = await change(firms, [
      { rowId: blank, version: versionOf(blank), cells: { name: null } },
    ]);
    assert.equal(cleared.status, 200, cleared.body);
    const removed = await send(author, "DELETE", path(firms), {
      rows: [{ rowId: gone, version: versionOf(gone) }],
    });
    assert.equal(removed.status, 200, removed.body);
    // As a link stored before names were kept from being ids.
    for (const [rowId, entry] of [
      [ids[2], { id: gone, t: PERSON_TEXT, p: true }],
      [ids[3], { t: PERSON_TEXT, p: true }],
    ])
      await w.db.query(
        "UPDATE table_rows SET cells=cells || jsonb_build_object('sup', $2::jsonb, 'sups', $2::jsonb) WHERE id=$1",
        [rowId, JSON.stringify([entry])],
      );
    await grant(firms, eva);
    await grant(calls, eva);
    return { calls, PERSON_TEXT };
  };
  const SEEN = {
    "C-1": "Delta",
    "C-2": null,
    "C-3": null,
    "C-4": null,
    "C-5": "Typed",
    "C-6": null,
  };

  // Red without the fix: in `viaSql` (table-rows.mjs, the branch for `name`) put
  // `const v` back to NULLIF(COALESCE(<name cell>, n->>'t'), '').
  await t.test(
    "rows are grouped by the linked names their reader sees, and by no other",
    async () => {
      const { calls, PERSON_TEXT } = await emptiedNames();
      const seen = await shownNames(calls, "sup", eva);
      assert.deepEqual(seen, SEEN);
      const counted = new Map();
      for (const name of Object.values(seen))
        counted.set(name, (counted.get(name) ?? 0) + 1);
      const res = await query(calls, { groupBy: "sup" }, eva);
      assert.equal(res.status, 200, res.body);
      assert.deepEqual(
        new Map(
          (res.json.groups ?? res.json.sum.groups).map((group) => [
            group.value ?? null,
            group.count,
          ]),
        ).size,
        counted.size,
        res.body,
      );
      for (const group of res.json.groups ?? res.json.sum.groups)
        assert.equal(group.count, counted.get(group.value ?? null), res.body);
      for (const name of ["Blank", "Gone", PERSON_TEXT])
        assert.ok(!res.body.includes(name), res.body);
      const sum = await query(calls, { sum: "days", groupBy: "sup" }, eva);
      assert.equal(sum.status, 200, sum.body);
      assert.deepEqual(
        sum.json.sum.groups
          .map(({ value, total }) => [value ?? "", total])
          .sort(),
        [
          ["", 46],
          ["Delta", 1],
          ["Typed", 16],
        ],
      );
      // A group kept by its size says no more.
      const kept = await query(
        calls,
        { groupBy: "sup", having: [{ of: "count", op: "gte", value: 1 }] },
        eva,
      );
      assert.equal(kept.status, 200, kept.body);
      assert.ok(!/Blank|Gone|By /.test(kept.body), kept.body);
    },
  );

  // Red without the same line of `viaSql` as the case above.
  await t.test(
    "a filter for a linked name its reader does not see finds what a name nobody has finds",
    async () => {
      const { calls, PERSON_TEXT } = await emptiedNames();
      for (const key of ["sup", "sups"]) {
        const seen = await shownNames(calls, key, eva);
        const found = (op, value) =>
          order(
            calls,
            {
              filter: [value === undefined ? { key, op } : { key, op, value }],
            },
            eva,
          );
        const empty = Object.keys(seen).filter((no) => seen[no] === null);
        assert.deepEqual(await found("empty"), empty, key);
        assert.deepEqual(
          await found("not-empty"),
          Object.keys(seen).filter((no) => seen[no] !== null),
        );
        for (const hidden of ["Blank", "Gone", PERSON_TEXT])
          for (const op of ["is", "contains", "is-not"]) {
            const filter = (value) => ({
              filter: [{ key, op, value }],
              limit: "2",
            });
            const [asked, nobody] = [
              await read(calls, filter(hidden), eva),
              await read(calls, filter("Nobody has this"), eva),
            ];
            // The same rows, and a further page or none alike.
            assert.deepEqual(
              asked.rows.map(({ id }) => id),
              nobody.rows.map(({ id }) => id),
              `${key} ${op} ${hidden}`,
            );
            assert.equal(Boolean(asked.nextCursor), Boolean(nobody.nextCursor));
          }
      }
      // Of several names each is found by its own rule.
      const among = (value) =>
        order(calls, { filter: [{ key: "sups", op: "is", value }] }, eva);
      assert.deepEqual(await among("Delta"), ["C-1", "C-2"]);
      assert.deepEqual(await among("Other"), ["C-5"]);
    },
  );

  // Red without the same line of `viaSql`: C-2 to C-4 then stand among the names.
  await t.test(
    "a page sorted by a link goes on by the names its reader sees",
    async () => {
      const { calls, PERSON_TEXT } = await emptiedNames();
      for (const sort of ["sup", "-sup"]) {
        const seen = [];
        let after;
        for (let n = 0; n < 10; n += 1) {
          const one = await read(
            calls,
            { sort, limit: "1", ...(after ? { after } : {}) },
            eva,
          );
          seen.push(...one.rows.map(({ cells }) => cells.no));
          // The cursor tells no name either.
          for (const name of ["Blank", "Gone", PERSON_TEXT]) {
            const cursor = String(one.nextCursor ?? "");
            assert.ok(
              !Buffer.from(cursor, "base64url").toString().includes(name),
            );
          }
          after = one.nextCursor;
          if (!after) break;
        }
        // Names first, in either direction; cells without one last, as they stand.
        const names = seen.filter((no) => SEEN[no] !== null);
        assert.deepEqual(
          names,
          sort === "sup" ? ["C-1", "C-5"] : ["C-5", "C-1"],
        );
        assert.deepEqual(seen.slice(0, 2), names, sort);
        assert.equal(new Set(seen).size, 6, sort);
      }
    },
  );

  // Red without the fix: with `viaSql` (table-rows.mjs) as it was, each of these
  // reads is 503, because the statement binds the linked store and never uses
  // it: PostgreSQL cannot tell the parameter's type.
  await t.test(
    "a link into a table without a name its reader sees is read, and tells no name",
    async () => {
      const regions = await table(
        "Closed regions",
        definition("Closed regions", "region", [
          "key: name, label: Name, type: text",
        ]),
      );
      const [amber] = (await add(regions, [{ name: "Amber" }])).ids;
      // Named by a formula over the closed regions: for Eva it has no name.
      const depots = await table(
        "Depots",
        definition("Depots", "depot", [
          'key: name, label: Name, type: formula, formula: "{region}"',
          `key: region, label: Region, type: link, table: ws/${regions}`,
        ]),
      );
      const [depot] = (await add(depots, [{ region: { id: amber } }])).ids;
      // A table of checks alone has no name for anyone.
      const sizes = await table(
        "Sizes",
        definition("Sizes", "size", ["key: big, label: Big, type: check"]),
      );
      const [size] = (await add(sizes, [{ big: true }])).ids;
      const trips = await table(
        "Depot trips",
        definition(
          "Depot trips",
          "trip",
          [
            "key: no, label: No, type: text",
            `key: depot, label: Depot, type: link, table: ws/${depots}`,
            `key: size, label: Size, type: link, table: ws/${sizes}`,
          ],
          [
            "id: right, name: Right, kind: grid, filters: [{ key: depot, op: is, value: Amber }]",
            "id: wrong, name: Wrong, kind: grid, filters: [{ key: depot, op: is, value: Nowhere }]",
          ],
        ),
      );
      await add(trips, [
        { no: "T-1", depot: { id: depot }, size: { id: size } },
        { no: "T-2" },
      ]);
      for (const id of [depots, sizes, trips]) await grant(id, eva);
      assert.equal((await page(regions, {}, eva)).status, 404);

      assert.deepEqual(await order(trips, { view: "right" }), ["T-1"]);
      assert.deepEqual(await order(trips, { view: "wrong" }), []);
      const all = await page(trips, {}, eva);
      assert.equal(all.status, 200, all.body);
      assert.equal(all.json.rows.length, 2);
      assert.ok(!all.body.includes("Amber"), all.body);
      for (const view of ["right", "wrong"])
        assert.deepEqual(await order(trips, { view }, eva), [], view);
      for (const [key, who] of [
        ["depot", eva],
        ["size", eva],
        ["size", author],
      ]) {
        const by = (params) => order(trips, params, who);
        assert.deepEqual(await by({ sort: key }), ["T-1", "T-2"], key);
        assert.deepEqual(await by({ filter: [{ key, op: "empty" }] }), [
          "T-1",
          "T-2",
        ]);
        const res = await query(trips, { groupBy: key }, who);
        assert.equal(res.status, 200, res.body);
        assert.ok(!res.body.includes("Amber"), res.body);
        assert.deepEqual(
          (res.json.groups ?? res.json.sum.groups).map(({ value, count }) => [
            value ?? null,
            count,
          ]),
          [[null, 2]],
        );
      }
    },
  );

  // Red without the fix: in `applyDefinition` (table-row-services.mjs) take the
  // `traced` line out of the link's `to`. In `asColumnsNow`
  // (table-person-history.mjs) `entry` is what the restore at the end needs.
  await t.test(
    "a link that became text and the same link again keeps the names Atlas took from who cannot open its table",
    async () => {
      const firms = await table("Closed firms", suppliersText);
      const [alpha, beta] = (
        await add(firms, [{ name: "Alpha" }, { name: "Beta" }])
      ).ids;
      const text = (type) =>
        definition("Trips", "trip", [
          "key: no, label: No, type: text",
          `key: who, label: Firm, ${type}`,
        ]);
      const link = `type: link, table: ws/${firms}`;
      const trips = await table("Trips", text(link));
      const { ids } = await add(trips, [
        { no: "1", who: { id: alpha } },
        { no: "2", who: { id: beta } },
        { no: "3", who: "Typed before" },
        { no: "4" },
        { no: "5", who: "Alpha" },
      ]);
      await grant(trips, eva);
      assert.equal((await page(firms, {}, eva)).status, 404);
      const closed = await shownNames(trips, "who", eva);
      assert.equal(closed["1"], null);
      assert.equal(closed["3"], "Typed before");

      await saved(trips, text("type: text"));
      const plain = (await read(trips)).rows;
      const typed = await change(trips, [
        {
          rowId: ids[3],
          version: plain.find((row) => row.id === ids[3]).version,
          cells: { who: "Typed between" },
        },
      ]);
      assert.equal(typed.status, 200, typed.body);
      await saved(trips, text(link));

      // Who can open the firms loses nothing.
      const open = Object.fromEntries(
        (await read(trips)).rows.map(({ cells }) => [cells.no, cells.who]),
      );
      assert.deepEqual(open["1"], [{ id: alpha, text: "Alpha" }]);
      assert.deepEqual(open["2"], [{ id: beta, text: "Beta" }]);
      assert.deepEqual(open["4"], [{ text: "Typed between" }]);
      // Who cannot sees what people typed, as before.
      const raw = await page(trips, {}, eva);
      assert.equal(raw.status, 200, raw.body);
      assert.ok(!raw.body.includes("Beta"), raw.body);
      assert.deepEqual(await shownNames(trips, "who", eva), {
        ...closed,
        4: "Typed between",
      });
      for (const body of [
        { groupBy: "who" },
        { groupBy: "who", having: [{ of: "count", op: "gte", value: 1 }] },
      ]) {
        const res = await query(trips, body, eva);
        assert.equal(res.status, 403, res.body);
        assert.ok(!/Alpha|Beta/.test(res.body), res.body);
      }
      const answers = [];
      for (const value of ["Beta", "Nobody has this"]) {
        const res = await page(
          trips,
          { filter: [{ key: "who", op: "is", value }] },
          eva,
        );
        answers.push([res.status, res.json?.code]);
      }
      assert.equal(answers[0][0], 403);
      assert.deepEqual(answers[0], answers[1]);

      // The value of the time as text, put back: still no word of this person's.
      const at = (await read(trips)).rows.find((row) => row.id === ids[1]);
      const { rows: log } = await w.db.query(
        "SELECT c.seq::int AS seq FROM table_row_changes c WHERE c.row_id=$1 AND c.after->'who'='\"Beta\"'::jsonb ORDER BY c.seq DESC LIMIT 1",
        [ids[1]],
      );
      const back = await send(
        author,
        "POST",
        `/api/v1/tables/${trips}/restore`,
        { scope: "cell", rowId: at.id, key: "who", seq: log[0].seq },
      );
      assert.ok([200, 201].includes(back.status), back.body);
      assert.equal((await shownNames(trips, "who", eva))["2"], null);
    },
  );

  // ----- DG-593: words of a text that name no row of the table linked to -----

  /** Firms Eva cannot open, and the texts of a table that links to them. */
  const wordsWorld = async (firmNames, folderId) => {
    const firms = await table("Closed firms", suppliersText, folderId);
    const { ids } = await add(
      firms,
      firmNames.map((name) => ({ name })),
    );
    assert.equal((await page(firms, {}, eva)).status, 404);
    return {
      firms,
      ids,
      link: `type: link, table: ws/${firms}`,
      text: (type) =>
        definition("Trips", "trip", [
          "key: no, label: No, type: text",
          `key: who, label: Firm, ${type}`,
        ]),
    };
  };
  /** Writes `cells` into the row numbered `no`. */
  const write = async (id, no, cells) => {
    const row = (await read(id)).rows.find((one) => one.cells.no === no);
    const res = await change(id, [
      { rowId: row.id, version: row.version, cells },
    ]);
    assert.equal(res.status, 200, res.body);
    return row.id;
  };
  /** What stands in `who` of each row, by `no`. */
  const standing = async (id) =>
    Object.fromEntries(
      (await read(id)).rows.map(({ cells }) => [cells.no, cells.who]),
    );

  // Red without the fix: take `kp.id IS NOT NULL OR ` out of the old link's
  // pieces in `convertColumnCells` (table-rows.mjs): "Beta" is lost from both
  // tables. Eva's two nulls after the link to another table: take
  // ` OR kp.id IS NOT NULL` out of its `taken`.
  await t.test(
    "a word of the text that names no firm stays when the link becomes text or another link",
    async () => {
      const at = await wordsWorld(["Alpha", "Beta"]);
      const desks = await table("Closed desks", suppliersText);
      assert.equal((await page(desks, {}, eva)).status, 404);
      const made = async () => {
        const id = await table("Trips", at.text(at.link));
        await add(id, [
          { no: "1", who: { id: at.ids[0] } },
          { no: "2", who: { id: at.ids[1] } },
          { no: "3" },
          { no: "4", who: { id: at.ids[1] } },
        ]);
        await saved(id, at.text("type: text"));
        await write(id, "3", { who: "Typed" });
        await grant(id, eva);
        return id;
      };
      const [plain, moved] = [await made(), await made()];
      const firm = (await read(at.firms)).rows.find(
        ({ cells }) => cells.name === "Beta",
      );
      const renamed = await change(at.firms, [
        {
          rowId: firm.id,
          version: firm.version,
          cells: { name: "Beta Limited" },
        },
      ]);
      assert.equal(renamed.status, 200, renamed.body);
      const none = { 1: null, 2: null, 3: "Typed", 4: null };
      for (const id of [plain, moved]) {
        await saved(id, at.text(at.link));
        assert.deepEqual(await shownNames(id, "who", eva), none);
      }
      // A cell somebody changed since holds what they wrote.
      await write(plain, "4", { who: "Written since" });

      await saved(plain, at.text("type: text"));
      assert.deepEqual(await standing(plain), {
        1: "Alpha",
        2: "Beta",
        3: "Typed",
        4: "Written since",
      });

      await saved(moved, at.text(`type: link, table: ws/${desks}`));
      assert.deepEqual(await shownNames(moved, "who"), {
        1: "Alpha",
        2: "Beta",
        3: "Typed",
        4: "Beta",
      });
      const raw = await page(moved, {}, eva);
      assert.equal(raw.status, 200, raw.body);
      assert.ok(!/Alpha|Beta/.test(raw.body), raw.body);
      assert.deepEqual(await shownNames(moved, "who", eva), none);
    },
  );

  // Red without the fix: in `ev` (`typedWordsSql`, table-rows.mjs) let `sure`
  // also be true for a change after one with a link in it, as it was before
  // (`OR c.seq > min(c.seq) FILTER (WHERE ... 'array') OVER (PARTITION BY l.id)`):
  // Eva reads "Bella".
  await t.test(
    "an older text brought back after the clean-up is not taken for a typed one",
    async () => {
      const at = await wordsWorld(["Bella"]);
      const id = await table("Trips", at.text(at.link));
      await add(id, [{ no: "1", who: { id: at.ids[0] } }]);
      await saved(id, at.text("type: text"));
      const row = await write(id, "1", { who: null });
      await saved(id, at.text(at.link));
      await write(id, "1", { who: "Zed" });
      await saved(id, at.text("type: text"));
      const seqOf = async (value) =>
        (
          await w.db.query(
            "SELECT min(c.seq)::int AS seq FROM table_row_changes c WHERE c.row_id=$1 AND c.after->'who'=$2::jsonb",
            [row, JSON.stringify(value)],
          )
        ).rows[0].seq;
      const back = await send(author, "POST", `/api/v1/tables/${id}/restore`, {
        scope: "cell",
        rowId: row,
        key: "who",
        seq: await seqOf("Bella"),
      });
      assert.ok([200, 201].includes(back.status), back.body);
      assert.deepEqual(await standing(id), { 1: "Bella" });
      // The add, the change to text and the emptied cell go; "Zed" stays in the log.
      const { rowCount } = await w.db.query(
        "DELETE FROM table_row_changes c WHERE c.row_id=$1 AND c.seq<$2",
        [row, await seqOf([{ t: "Zed" }])],
      );
      assert.equal(rowCount, 3);
      await saved(id, at.text(at.link));
      await grant(id, eva);
      assert.deepEqual(await shownNames(id, "who"), { 1: "Bella" });
      assert.deepEqual(await shownNames(id, "who", eva), { 1: null });
    },
  );

  // Red without the fix: the first `standing` as above (`kp.id IS NOT NULL OR `).
  // Ines's null: take `AND NOT (lg.copied AND c.before IS NULL)` out of `sure`.
  await t.test(
    "a word of a copied table stays hidden in the link, and is text again after it",
    async () => {
      // Ines works in the folder of the trips and, at first, in that of the firms.
      const ines = await w.employee("Ines");
      await w.grant(w.brand, ines, "contributor");
      const firmsFolder = await w.restricted("Firms", w.owner, [
        [author, "contributor"],
        [ines, "contributor"],
      ]);
      const at = await wordsWorld(["Beta"], firmsFolder.id);
      const id = await table("Trips", at.text(at.link));
      await add(id, [{ no: "1", who: { id: at.ids[0] } }]);
      await saved(id, at.text("type: text"));
      const approved = await w.publish(id);
      assert.equal(approved.status, 201, approved.body);
      // A copy is a private draft of the person who took it, read only while
      // they may read its source: Ines leaves the folder of the firms alone.
      const res = await send(ines, "POST", "/api/v1/copies", {
        sourcePublicationId: (await w.record(id)).publicationId,
        rows: "with",
      });
      assert.equal(res.status, 201, res.body);
      const copy = res.json.documentId;
      const savedCopy = async (yaml) => {
        const done = await saveOn(await head(copy, ines), yaml, ines);
        assert.ok([200, 201].includes(done.status), done.body);
      };
      const retyped = (type) =>
        w.db
          .query(
            "SELECT convert_from(r.source_bytes,'UTF8') AS yaml FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1",
            [copy],
          )
          .then(({ rows: [now] }) =>
            now.yaml.replace(
              /(label: Firm, )type: [^}]*?( *\})/,
              `$1${type}$2`,
            ),
          );
      const [firm] = (await read(at.firms)).rows;
      const renamed = await change(at.firms, [
        {
          rowId: firm.id,
          version: firm.version,
          cells: { name: "Beta Limited" },
        },
      ]);
      assert.equal(renamed.status, 200, renamed.body);
      await savedCopy(await retyped(at.link));
      assert.deepEqual(await shownNames(copy, "who", ines), { 1: "Beta" });
      await w.store.transaction(
        (tx) =>
          tx.query(
            "DELETE FROM folder_grants WHERE folder_id=$1 AND object_id=$2",
            [firmsFolder.id, ines.actor.objectId],
          ),
        { policyMutation: true },
      );
      assert.equal((await page(at.firms, {}, ines)).status, 404);
      assert.deepEqual(await shownNames(copy, "who", ines), { 1: null });
      await w.grant(firmsFolder, ines, "contributor");
      await savedCopy(await retyped("type: text"));
      assert.deepEqual(
        (await read(copy, {}, ines)).rows.map(({ cells }) => cells.who),
        ["Beta"],
      );
    },
  );

  await t.test(
    "a link into a table its person cannot open is refused",
    async () => {
      const missing = problems(
        await create("Broken", ordersText(randomUUID())),
        "table-not-found",
      );
      assert.ok(missing.body.includes("columns[2].table"), missing.body);
      const lone = await table(
        "Lone",
        suppliersText.replace("Suppliers", "Lone"),
      );
      await grant(lone, eva, "contributor");
      const res = await save(
        lone,
        suppliersText.replace(
          "views:",
          `  - { key: s, label: S, type: link, table: ws/${suppliers} }\nviews:`,
        ),
        eva,
      );
      assert.ok([403, 404, 422].includes(res.status), res.body);
      if (res.status === 422) problems(res, "table-not-found");
      assert.ok(!res.body.includes("Suppliers"), res.body);
    },
  );

  await t.test("a circle is refused, also by two saves at once", async () => {
    const text = (title, extra = []) =>
      definition(title, "row", ["key: no, label: No, type: text", ...extra]);
    const a = await table("A", text("A"));
    const b = await table("B", text("B"));
    const linkTo = (other, column) => [
      `key: l, label: Link, type: link, table: ws/${other}`,
      `key: v, label: Value, type: lookup, via: l, column: ${column}`,
    ];
    // Two tables may link to each other; only values that read each other may not.
    await saved(a, text("A", linkTo(b, "no")));
    await saved(b, text("B", linkTo(a, "no")));
    const [atA, atB] = [await head(a), await head(b)];
    const both = await Promise.all([
      saveOn(atA, text("A", linkTo(b, "v"))),
      saveOn(atB, text("B", linkTo(a, "v"))),
    ]);
    const statuses = both.map((res) => res.status).sort();
    assert.ok(
      statuses[0] < 300 && statuses[1] === 422,
      both.map((res) => res.body).join("\n"),
    );
    const refused = problems(
      both.find((res) => res.status === 422),
      "circle",
    );
    assert.match(refused.body, /would work itself out/);
    // Alone in one table as well.
    problems(
      await save(
        a,
        text("A", [
          `key: l, label: Link, type: link, table: ws/${a}`,
          "key: v, label: Value, type: lookup, via: l, column: v",
        ]),
      ),
      "circle",
    );
  });

  await t.test(
    "a refused circle is named after the column the save changed, not the first one on its way",
    async () => {
      const goods = (extra = []) =>
        definition("Goods", "good", [
          "key: no, label: No, type: text",
          ...extra,
        ]);
      const parts = (days) =>
        definition("Parts", "part", [
          "key: no, label: No, type: text",
          `key: good, label: Good, type: link, table: ws/${g}`,
          "key: all, label: Good days, type: lookup, via: good, column: days",
          `key: days, label: Days, ${days}`,
        ]);
      const g = await table("Goods", goods());
      const p = await table(
        "Parts",
        definition("Parts", "part", [
          "key: no, label: No, type: text",
          `key: good, label: Good, type: link, table: ws/${g}`,
          "key: days, label: Days, type: number",
        ]),
      );
      await saved(
        g,
        goods([
          `key: days, label: Days, type: rollup, table: ws/${p}, link: good, column: days, agg: sum`,
        ]),
      );
      await saved(p, parts("type: number"));
      const refused = problems(
        await save(p, parts('type: formula, formula: "{all} * 2"')),
        "circle",
      );
      assert.match(
        refused.body,
        /The column Days would work itself out: Days, then /,
      );
    },
  );

  await t.test(
    "too many link columns, and too many links in a row",
    async () => {
      const text = (title, extra) =>
        definition(title, "row", ["key: no, label: No, type: text", ...extra]);
      problems(
        await create(
          "Wide",
          text(
            "Wide",
            Array.from(
              { length: 21 },
              (_, i) =>
                `key: l${i}, label: Link ${i}, type: link, table: ws/${suppliers}`,
            ),
          ),
        ),
        "too-many-links",
      );
      let last = suppliers;
      let column = "rate";
      for (let i = 1; i <= 4; i++) {
        const res = await create(
          `Step ${i}`,
          text(`Step ${i}`, [
            `key: l, label: Link, type: link, table: ws/${last}`,
            `key: v, label: Value, type: lookup, via: l, column: ${column}`,
          ]),
        );
        if (i === 4) problems(res, "links-too-deep");
        else assert.equal(res.status, 201, res.body);
        last = res.json.id;
        column = "v";
      }
    },
  );

  await t.test(
    "a column whose names stand in another table is offered",
    async () => {
      const names = [
        "Ada",
        "Bo",
        "Cy",
        "Dee",
        "Eli",
        "Fay",
        "Gus",
        "Brightline",
      ];
      const contacts = await table(
        "Contacts",
        definition("Contacts", "contact", [
          "key: who, label: Who, type: text",
          "key: phone, label: Phone, type: text",
          "key: rate, label: Day rate, type: number",
          "key: since, label: Since, type: date",
        ]),
      );
      await add(
        contacts,
        names.map((who, i) => ({ who, phone: `+43 ${i}`, rate: i })),
      );
      const visitsText = definition("Visits", "visit", [
        "key: no, label: Visit, type: text",
        "key: who, label: With, type: text",
      ]);
      const visits = await table("Visits", visitsText);
      // 8 of 10 names: all but Brightlne and Zed; one stands twice, one in capitals.
      await add(
        visits,
        [...names, "Brightlne", "Zed", " ADA "].map((who, i) => ({
          no: `V-${i}`,
          who,
        })),
      );
      const offers = async (id, who = author) => {
        const res = await send(who, "GET", `/api/v1/tables/${id}/offers`);
        assert.equal(res.status, 200, res.body);
        return res;
      };
      const dismiss = (body, who = author) =>
        send(who, "POST", `/api/v1/tables/${visits}/offers/dismiss`, body);

      assert.deepEqual((await offers(visits)).json, {
        documentId: visits,
        offers: [
          {
            key: "who",
            table: { id: contacts, title: "Contacts" },
            found: 8,
            of: 10,
            left: [{ text: "Brightlne", near: "Brightline" }, { text: "Zed" }],
            leftCount: 2,
            shows: ["Phone", "Day rate"],
          },
        ],
      });
      // One more name that is not there: 8 of 11 is too few.
      const [extra] = (await add(visits, [{ no: "V-x", who: "Nobody" }])).ids;
      assert.deepEqual((await offers(visits)).json.offers, []);
      assert.equal(
        (
          await send(author, "DELETE", path(visits), {
            rows: [{ rowId: extra }],
          })
        ).status,
        200,
      );
      assert.equal((await offers(visits)).json.offers.length, 1);

      // Asked for one table, it says how many names are there, however few.
      const fit = async (query, who = author) =>
        send(who, "GET", `/api/v1/tables/${visits}/offers?${query}`);
      const pair = `key=who&table=${contacts}`;
      const few = (
        await add(
          visits,
          ["Nobody", "None", "Neither"].map((who, i) => ({
            no: `N-${i}`,
            who,
          })),
        )
      ).ids;
      assert.deepEqual((await offers(visits)).json.offers, []);
      assert.deepEqual((await fit(pair)).json, {
        documentId: visits,
        offers: [
          {
            key: "who",
            table: { id: contacts, title: "Contacts" },
            found: 8,
            of: 13,
            left: ["Brightlne", "Neither", "Nobody", "None", "Zed"].map(
              (text) => ({ text }),
            ),
            leftCount: 5,
            shows: [],
          },
        ],
      });
      assert.equal(
        (
          await send(author, "DELETE", path(visits), {
            rows: few.map((rowId) => ({ rowId })),
          })
        ).status,
        200,
      );
      assert.equal((await fit("key=who")).status, 400);
      assert.equal((await fit(`table=${contacts}`)).status, 400);
      assert.deepEqual(
        (await fit(`key=nowhere&table=${contacts}`)).json.offers,
        [],
      );

      // Someone who only reads the table, and may open both, gets none and may decline none.
      await grant(visits, eva);
      await grant(contacts, eva);
      assert.deepEqual((await fit(pair, eva)).json.offers, []);
      assert.deepEqual((await offers(visits, eva)).json.offers, []);
      assert.equal(
        (await dismiss({ key: "who", table: contacts }, eva)).status,
        403,
      );
      // Someone who may change it but not open the other table: not a word of it.
      await grant(visits, w.stranger, "contributor");
      for (const raw of [
        await offers(visits, w.stranger),
        await fit(pair, w.stranger),
      ]) {
        assert.deepEqual(raw.json.offers, []);
        for (const word of ["Contacts", contacts, "Brightline"])
          assert.ok(!raw.body.includes(word), raw.body);
      }
      assert.equal(
        (await dismiss({ key: "who", table: contacts }, w.stranger)).status,
        404,
      );
      // It is the other table that is missing: opened to them, it is offered.
      await grant(contacts, w.stranger);
      assert.equal((await offers(visits, w.stranger)).json.offers.length, 1);

      // A table of each person's own rows is not offered.
      const open = definition("Contacts", "contact", [
        "key: who, label: Who, type: text",
        "key: phone, label: Phone, type: text",
        "key: rate, label: Day rate, type: number",
        "key: since, label: Since, type: date",
      ]);
      await saved(
        contacts,
        open.replace("columns:", "rows: { own: true }\ncolumns:"),
      );
      assert.deepEqual((await offers(visits)).json.offers, []);
      assert.deepEqual((await fit(pair)).json.offers, []);
      await saved(contacts, open);
      assert.equal((await offers(visits)).json.offers.length, 1);

      // A name standing twice there: not every name is one row's.
      const [twin] = (await add(contacts, [{ who: "ada" }])).ids;
      assert.deepEqual((await offers(visits)).json.offers, []);
      assert.equal(
        (
          await send(author, "DELETE", path(contacts), {
            rows: [{ rowId: twin }],
          })
        ).status,
        200,
      );

      assert.equal(
        (await dismiss({ key: "nope", table: contacts })).status,
        422,
      );
      const declined = await dismiss({ key: "who", table: contacts });
      assert.equal(declined.status, 200, declined.body);
      assert.deepEqual(declined.json, {
        documentId: visits,
        key: "who",
        table: contacts,
      });
      assert.equal(
        (await dismiss({ key: "who", table: contacts })).status,
        200,
      );
      assert.deepEqual((await offers(visits)).json.offers, []);
      assert.deepEqual((await offers(visits, w.stranger)).json.offers, []);
    },
  );

  await t.test("a row is told which rows link to it", async () => {
    const firms = await table(
      "Firms",
      definition("Firms", "firm", [
        "key: name, label: Name, type: text",
        "key: state, label: State, type: choice, options: [Open, Closed]",
        "key: days, label: Days, type: number",
      ]),
    );
    const from = async (id, { row, who = author } = {}) => {
      const res = await send(
        who,
        "GET",
        `/api/v1/tables/${id}/linking-columns${row ? `?row=${row}` : ""}`,
      );
      assert.equal(res.status, 200, res.body);
      return res;
    };
    const [one, two] = (await add(firms, [{ name: "One" }, { name: "Two" }]))
      .ids;
    assert.deepEqual((await from(firms)).json, {
      documentId: firms,
      links: [],
    });
    const visitText = definition("Site visits", "visit", [
      `key: firm, label: Firm, type: link, table: ws/${firms}`,
      "key: no, label: Visit, type: text",
      "key: hours, label: Hours, type: number",
      "key: kind, label: Kind, type: choice, options: [Short, Long]",
      "key: state, label: Firm state, type: lookup, via: firm, column: state",
      'key: twice, label: Twice, type: formula, formula: "{hours} * 2"',
    ]);
    const visits = await table("Site visits", visitText);
    // Found by its definition, before any cell holds a link.
    const [empty] = (await from(firms, { row: one })).json.links;
    assert.deepEqual([empty.count, empty.rows], [0, []]);
    const ids = (
      await add(visits, [
        { no: "V-1", hours: 1, firm: "One" },
        { no: "V-2", hours: 2, firm: "Two" },
        { no: "V-3", hours: 3, firm: "One" },
      ])
    ).ids;
    const plain = {
      table: { id: visits, title: "Site visits" },
      key: "firm",
      label: "Firm",
      columns: [
        { key: "no", label: "Visit", type: "text" },
        { key: "hours", label: "Hours", type: "number" },
        {
          key: "kind",
          label: "Kind",
          type: "choice",
          options: ["Short", "Long"],
        },
        {
          key: "state",
          label: "Firm state",
          type: "choice",
          options: ["Open", "Closed"],
        },
        { key: "twice", label: "Twice", type: "number" },
      ],
    };
    assert.deepEqual((await from(firms)).json.links, [plain]);
    assert.deepEqual((await from(firms, { row: one })).json.links, [
      {
        ...plain,
        count: 2,
        rows: [
          { id: ids[0], name: "V-1" },
          { id: ids[2], name: "V-3" },
        ],
      },
    ]);
    assert.equal((await from(firms, { row: two })).json.links[0].count, 1);
    // The looked-up choice answers its choices, for its colours and filters.
    assert.deepEqual((await read(visits)).linkedColumns.state.options, [
      "Open",
      "Closed",
    ]);

    // Someone who may open only the linked table: not a word of the other.
    await grant(firms, w.stranger);
    for (const row of [undefined, one]) {
      const raw = await from(firms, { row, who: w.stranger });
      assert.deepEqual(raw.json.links, []);
      for (const word of ["Site visits", visits, "V-1"])
        assert.ok(!raw.body.includes(word), raw.body);
    }
    await grant(visits, w.stranger);
    assert.equal(
      (await from(firms, { row: one, who: w.stranger })).json.links[0].count,
      2,
    );
    assert.equal(
      (await send(eva, "GET", `/api/v1/tables/${firms}/linking-columns`))
        .status,
      404,
    );
    // A table of each person's own rows is left out.
    await saved(
      visits,
      visitText.replace("columns:", "rows: { own: true }\ncolumns:"),
    );
    assert.deepEqual((await from(firms, { row: one })).json.links, []);
    assert.equal(
      (
        await send(
          author,
          "GET",
          `/api/v1/tables/${firms}/linking-columns?row=x`,
        )
      ).status,
      400,
    );
  });

  await t.test(
    "asks across tables, with conditions on the results",
    async () => {
      const firms = await table("Askers", suppliersText);
      const [a, b] = (
        await add(firms, [
          { name: "Alder", rate: 100 },
          { name: "Birch", rate: 200 },
        ])
      ).ids;
      const jobs = await table("Asked", ordersText(firms));
      await add(jobs, [
        { no: "1", days: 3, sup: { id: a } },
        { no: "2", days: 4, sup: { id: a } },
        { no: "3", days: 5, sup: { id: b } },
        { no: "4", days: 1, sup: "Brightlne" },
        { no: "5", days: 1, sup: "Brightlne" },
        { no: "6", days: 1, sup: "Nobody" },
      ]);
      const groups = async (body) => {
        const res = await query(jobs, { groupBy: "sup", ...body });
        assert.equal(res.status, 200, res.body);
        return (res.json.groups ?? res.json.sum.groups).map((g) => [
          g.value,
          g.count ?? g.total,
        ]);
      };
      assert.deepEqual((await groups({})).slice(0, 2), [
        ["Alder", 2],
        ["Birch", 1],
      ]);
      assert.deepEqual(
        await groups({ having: [{ of: "count", op: "gte", value: 2 }] }),
        [
          ["Alder", 2],
          ["Brightlne", 2],
        ],
      );
      // Days a supplier, only over 5: the total; only of two orders: the count.
      assert.deepEqual(
        await groups({
          sum: "days",
          having: [{ of: "total", op: "gt", value: 5 }],
        }),
        [["Alder", 7]],
      );
      assert.deepEqual(
        await groups({
          sum: "days",
          having: [
            { of: "count", op: "is", value: 2 },
            { of: "total", op: "lt", value: 7 },
          ],
        }),
        [["Brightlne", 2]],
      );
      // The filter comes first: one of Alder's two orders is left.
      assert.deepEqual(
        await groups({
          filter: [{ key: "days", op: "gte", value: 4 }],
          having: [{ of: "count", op: "is", value: 1 }],
        }),
        [
          ["Alder", 1],
          ["Birch", 1],
        ],
      );
      for (const body of [
        { having: [{ of: "count", op: "gt", value: 1 }] },
        { groupBy: "sup", having: [{ of: "total", op: "gt", value: 1 }] },
        { groupBy: "sup", having: [{ of: "count", op: "contains", value: 1 }] },
        { groupBy: "sup", having: [] },
        { groupBy: "sup", having: [{ of: "count", op: "gt", value: "1" }] },
      ])
        assert.equal(
          (await query(jobs, body)).status,
          400,
          JSON.stringify(body),
        );

      // The names that match no row, counted; none told of a table one cannot open.
      const gaps = (who) =>
        services.linkGaps({ actor: who.actor, documentId: jobs });
      assert.deepEqual((await gaps(author)).unmatched, {
        sup: {
          count: 3,
          names: [
            { name: "Brightlne", count: 2 },
            { name: "Nobody", count: 1 },
          ],
        },
      });
      await assert.rejects(gaps(eva), { code: "not-found" });
      await grant(jobs, eva);
      assert.deepEqual((await gaps(eva)).unmatched, {});
    },
  );

  await t.test(
    "a person looked up from a closed table is never named by a query",
    async () => {
      const contacts = await table(
        "Contacts",
        definition("Contacts", "contact", [
          "key: name, label: Name, type: text",
          "key: lead, label: Lead, type: person",
          "key: size, label: Size, type: number",
        ]),
      );
      const lead = author.actor.id;
      const [one] = (await add(contacts, [{ name: "One", lead, size: 4 }])).ids;
      const visits = await table(
        "Calls",
        definition("Calls", "call", [
          "key: no, label: No, type: text",
          `key: who, label: Who, type: link, table: ws/${contacts}`,
          "key: lead, label: Lead, type: lookup, via: who, column: lead",
          "key: n, label: N, type: number",
        ]),
      );
      await add(visits, [{ no: "1", n: 2, who: { id: one } }]);
      const open = await query(visits, { sum: "n", groupBy: "lead" });
      assert.equal(open.status, 200, open.body);
      const name = open.json.people[lead];
      assert.ok(name, open.body);
      await grant(visits, eva);
      for (const body of [
        { sum: "n", groupBy: "lead" },
        { groupBy: "lead" },
        { filter: [{ key: "lead", op: "is", value: lead }] },
      ]) {
        const res = await query(visits, body, eva);
        assert.equal(res.status, 403, res.body);
        assert.ok(res.body.includes("hidden-source"), res.body);
        assert.ok(!res.body.includes(name) && !res.body.includes(lead));
      }
      const rows = await page(visits, {}, eva);
      assert.equal(rows.status, 200, rows.body);
      assert.deepEqual(rows.json.people, {});
      assert.ok(!rows.body.includes(name));
    },
  );

  await t.test(
    "rows are worked out from a definition not saved yet, as this person may see them",
    async () => {
      const crews = await table(
        "Crews",
        definition("Crews", "crew", [
          "key: name, label: Name, type: text",
          "key: fee, label: Fee, type: number",
        ]),
      );
      const [crew] = (await add(crews, [{ name: "Blue", fee: 731 }])).ids;
      const text = (extra = []) =>
        definition("Shifts", "shift", [
          "key: no, label: No, type: text",
          "key: hours, label: Hours, type: number",
          `key: crew, label: Crew, type: link, table: ws/${crews}, many: true`,
          ...extra,
        ]);
      const shifts = await table("Shifts", text());
      const { ids } = await add(shifts, [
        { no: "1", hours: 2, crew: { id: crew } },
        { no: "2", hours: 3, crew: { id: crew } },
      ]);
      const next = text([
        "key: fee, label: Fee, type: lookup, via: crew, column: fee",
        'key: cost, label: Cost, type: formula, formula: "SUM({fee}) * {hours}"',
      ]);
      const list = (who, input) =>
        services.list({ actor: who.actor, documentId: shifts, ...input });
      const mine = await list(author, { ids: [ids[0]], definition: next });
      assert.equal(mine.rows.length, 1);
      assert.deepEqual(mine.rows[0].cells.fee, [731]);
      assert.equal(mine.rows[0].cells.cost, 1462);
      // Nothing is saved by asking.
      assert.equal("fee" in (await read(shifts)).rows[0].cells, false);
      // The crews' own total, before the column exists.
      const totals = await services.list({
        actor: author.actor,
        documentId: crews,
        ids: [crew],
        definition: definition("Crews", "crew", [
          "key: name, label: Name, type: text",
          "key: fee, label: Fee, type: number",
          `key: sum, label: Hours, type: rollup, table: ws/${shifts}, link: crew, column: hours, agg: sum`,
        ]),
      });
      assert.equal(totals.rows[0].cells.sum, 5);
      await grant(shifts, eva);
      const theirs = await list(eva, { ids: [ids[0]], definition: next });
      assert.equal(theirs.rows[0].cells.fee.error, "hidden-source");
      assert.equal(theirs.rows[0].cells.cost.error, "hidden-source");
      assert.ok(!/731|1462|Blue/.test(JSON.stringify(theirs)));
      // Only for named rows, and only a table's text.
      for (const input of [
        { definition: next },
        { ids: [ids[0]], definition: "title: Not a table" },
      ])
        await assert.rejects(list(author, input), { code: "invalid-input" });
    },
  );

  await t.test("a copy keeps its links, its own to itself", async () => {
    const text = (id) =>
      definition("Tasks", "task", [
        "key: no, label: No, type: text",
        `key: sup, label: Supplier, type: link, table: ws/${suppliers}`,
        ...(id
          ? [
              `key: up, label: Part of, type: link, table: ws/${id}`,
              `key: n, label: Parts, type: rollup, table: ws/${id}, link: up, agg: count`,
            ]
          : []),
      ]);
    const tasks = await table("Tasks", text());
    await saved(tasks, text(tasks));
    await add(tasks, [{ no: "T-1", sup: "South" }]);
    await add(tasks, [{ no: "T-2", up: "T-1" }]);
    assert.equal((await read(tasks)).rows[0].cells.n, 1);
    const approved = await w.publish(tasks);
    assert.equal(approved.status, 201, approved.body);
    const res = await send(author, "POST", "/api/v1/copies", {
      sourcePublicationId: (await w.record(tasks)).publicationId,
      rows: "with",
    });
    assert.equal(res.status, 201, res.body);
    const copy = res.json.documentId;
    const { rows: texts } = await w.db.query(
      "SELECT convert_from(r.source_bytes,'UTF8') AS yaml FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1",
      [copy],
    );
    assert.ok(texts[0].yaml.includes(`ws/${copy}`));
    assert.ok(!texts[0].yaml.includes(tasks));
    const answer = await read(copy);
    const [one, two] = answer.rows;
    assert.equal(one.cells.n, 1);
    assert.deepEqual(one.cells.sup, [{ id: south, text: "South" }]);
    assert.deepEqual(two.cells.up, [{ id: one.id, text: "T-1" }]);
    assert.ok(
      !(await read(tasks)).rows.some((row) => row.id === one.id),
      "the copy links to its own row",
    );
  });

  // ----- DG-593: a Person column that changes type, and its way back -----

  const visitsText = (who) =>
    definition("Visits", "visit", [
      "key: no, label: No, type: text",
      ...(who ? [`key: who, label: Who, ${who}`] : []),
    ]);
  const PERSON = "type: person";
  const TEXT = "type: text";
  const me = author.actor.id;
  const her = eva.actor.id;
  const whoOf = async (id, person) =>
    (await read(id, undefined, person)).rows.map((row) => row.cells.who);
  /** The change log of `id`, oldest first, as stored. */
  const logOf = async (id) =>
    (
      await w.db.query(
        "SELECT c.before, c.after FROM table_row_changes c JOIN table_stores s ON s.id=c.store_id WHERE s.document_id=$1 ORDER BY c.seq",
        [id],
      )
    ).rows;
  /** Somebody of the tenant whom nothing else names, so they can go again. */
  const passing = async (name) =>
    (
      await w.db.query(
        "INSERT INTO subjects (id,tenant_id,object_id,display_name) VALUES ($1,$2,$3,$4) RETURNING id",
        [randomUUID(), tenantId, randomUUID(), name],
      )
    ).rows[0].id;

  await t.test("no type brings out a person's id", async () => {
    for (const type of [
      TEXT,
      "type: number",
      "type: date",
      "type: check",
      "type: choice, options: [Open]",
      "type: link, table: ws/" + suppliers,
      `type: formula, formula: "{no}"`,
    ]) {
      const id = await table("Visits", visitsText(PERSON));
      await add(id, [
        { no: "V-1", who: me },
        { no: "V-2", who: randomUUID() },
        { no: "V-3" },
      ]);
      const res = await saved(id, visitsText(type));
      assert.equal(res.json.namesWritten, true, type);
      const raw = `${type}: ${JSON.stringify(await whoOf(id))}`;
      assert.ok(!JSON.stringify(await whoOf(id)).includes(me), raw);
      if (!type.includes("formula"))
        assert.ok(JSON.stringify((await whoOf(id))[0]).includes("Author"), raw);
      // By way of a type that shows no cell of its own: still the name.
      await saved(id, visitsText(TEXT));
      assert.deepEqual(await whoOf(id), ["Author", undefined, undefined], type);
    }
  });

  // The name stands in the number column and does not fit there: the page sorted
  // by it counts it. Expected red without `sortNotFit` in `notFit` (readPage,
  // table-rows.mjs): marked 0. And without `isPerson(old) !== isPerson(column) ||`
  // in `turned` (applyDefinition, table-row-services.mjs): the id stays.
  await t.test("a value that does not fit says so", async () => {
    const id = await table("Visits", visitsText(PERSON));
    await add(id, [{ no: "V-1", who: me }]);
    await saved(id, visitsText("type: number"));
    const asNumber = await read(id, { sort: "who" });
    assert.equal(asNumber.marked, 1);
    const cell = JSON.stringify(asNumber.rows[0].cells.who);
    assert.ok(cell.includes("Author"), cell);
    assert.ok(!cell.includes(me), cell);
  });

  await t.test(
    "the way back gives the person again, step by step",
    async () => {
      const gone = await passing("Gone Soon");
      const unknown = randomUUID();
      const id = await table("Visits", visitsText(PERSON));
      const { ids } = await add(id, [
        { no: "V-1", who: me },
        { no: "V-2", who: her },
        { no: "V-3", who: gone },
        { no: "V-4", who: unknown },
        { no: "V-5" },
        { no: "V-6", who: her },
      ]);
      await saved(id, visitsText(TEXT));
      assert.deepEqual(await whoOf(id), [
        "Author",
        "Eva",
        "Gone Soon",
        undefined,
        undefined,
        "Eva",
      ]);
      assert.equal(
        (await logOf(id)).filter((c) => c.before?.["@person"]?.who === true)
          .length,
        5,
      );
      // Another cell of the row may change; the last cell gets a new value.
      const versions = (await read(id)).rows.map((row) => row.version);
      const edited = await change(id, [
        { rowId: ids[0], version: versions[0], cells: { no: "V-1b" } },
        { rowId: ids[5], version: versions[5], cells: { who: "Somebody" } },
      ]);
      assert.equal(edited.status, 200, edited.body);
      await w.db.query("DELETE FROM subjects WHERE id=$1", [gone]);
      await saved(id, visitsText(PERSON));
      const back = [
        me,
        her,
        undefined,
        undefined,
        undefined,
        { v: "Somebody", bad: true },
      ];
      assert.deepEqual(
        (await whoOf(id)).map((cell) =>
          cell && typeof cell === "object" ? { v: cell.v, bad: true } : cell,
        ),
        back,
      );
      // The second round undoes only the second change.
      await saved(id, visitsText(TEXT));
      assert.deepEqual(await whoOf(id), [
        "Author",
        "Eva",
        undefined,
        undefined,
        undefined,
        "Somebody",
      ]);
      await saved(id, visitsText(PERSON));
      assert.deepEqual((await whoOf(id)).slice(0, 5), back.slice(0, 5));
    },
  );

  await t.test(
    "a name typed since stays, also when it is the same one",
    async () => {
      const id = await table("Visits", visitsText(PERSON));
      const {
        ids: [row],
      } = await add(id, [{ no: "V-1", who: me }]);
      await saved(id, visitsText(TEXT));
      for (const who of ["Somebody", "Author"]) {
        const { version } = (await read(id)).rows[0];
        const res = await change(id, [{ rowId: row, version, cells: { who } }]);
        assert.equal(res.status, 200, res.body);
      }
      await saved(id, visitsText(PERSON));
      const [cell] = await whoOf(id);
      assert.notEqual(cell, me);
      assert.ok(JSON.stringify(cell).includes("Author"), JSON.stringify(cell));
    },
  );

  await t.test("the way back ends with the change log", async () => {
    const id = await table("Visits", visitsText(PERSON));
    await add(id, [{ no: "V-1", who: me }]);
    await saved(id, visitsText(TEXT));
    await w.db.query(
      "DELETE FROM table_row_changes c USING table_stores s WHERE s.id=c.store_id AND s.document_id=$1",
      [id],
    );
    await saved(id, visitsText(PERSON));
    assert.notEqual((await whoOf(id))[0], me);
    await saved(id, visitsText(TEXT));
    assert.deepEqual(await whoOf(id), ["Author"]);
  });

  await t.test(
    "Undo and a removed column restored under another type",
    async () => {
      const id = await table("Visits", visitsText(PERSON));
      await add(id, [{ no: "V-1", who: me }]);
      const restore = async (revisionId) => {
        const at = await head(id);
        const res = await send(
          author,
          "POST",
          `/api/v1/documents/${id}/restore`,
          {
            revisionId,
            expectedRevisionId: at.headRevisionId,
            summary: "Back",
          },
          { "If-Match": at.etag },
        );
        assert.ok([200, 201].includes(res.status), res.body);
        return res.json;
      };
      const asPerson = (await head(id)).headRevisionId;
      await saved(id, visitsText(TEXT));
      const asText = (await head(id)).headRevisionId;
      assert.equal("namesWritten" in (await restore(asPerson)), false);
      assert.deepEqual(await whoOf(id), [me]);
      // Removed as a Person column, restored as the text it once was.
      await saved(id, visitsText(null));
      assert.equal((await restore(asText)).namesWritten, true);
      assert.deepEqual(await whoOf(id), ["Author"]);
    },
  );

  await t.test("the mark of the way back stays on the server", async () => {
    const id = await table("Visits", visitsText(PERSON));
    const {
      ids: [row],
    } = await add(id, [{ no: "V-1", who: me }]);
    const changed = await saved(id, visitsText(TEXT));
    assert.ok((await logOf(id)).some((c) => c.before?.["@person"]?.who));
    const copy = await w.publish(id);
    assert.equal(copy.status, 201, copy.body);
    const made = await send(author, "POST", "/api/v1/copies", {
      sourcePublicationId: (await w.record(id)).publicationId,
      rows: "with",
    });
    assert.equal(made.status, 201, made.body);
    for (const res of [
      changed,
      await page(id),
      await page(made.json.documentId),
      await send(author, "GET", path(id, `/${row}/changes`)),
      await send(author, "GET", `/api/v1/tables/${id}/changes?after=0`),
    ]) {
      assert.ok([200, 201].includes(res.status), res.body);
      assert.ok(!res.body.includes("@person"), res.body);
    }
    // The copy's log starts with the names: nothing in it was a person.
    for (const { before, after } of await logOf(made.json.documentId))
      assert.deepEqual([before, after["@person"]], [null, {}]);
  });

  await t.test(
    "a link to rows named by people gives their names, and only to someone who may read them",
    async () => {
      const crew = await table(
        "Crew",
        definition("Crew", "member", [
          `key: lead, label: Lead, ${PERSON}`,
          'key: shown, label: Shown, type: formula, formula: "{lead}"',
        ]),
      );
      const [first, second] = (await add(crew, [{ lead: me }, { lead: her }]))
        .ids;
      const LINK = `type: link, table: ws/${crew}`;
      const id = await table("Visits", visitsText(TEXT));
      await add(id, [
        { no: "V-1", who: "author" },
        { no: "V-2", who: "Eva" },
        // An id typed as text names nobody.
        { no: "V-3", who: me },
      ]);
      await saved(id, visitsText(LINK));
      const linked = await whoOf(id);
      assert.deepEqual(
        linked.map((cell) => cell[0].id),
        [first, second, undefined],
      );
      // Eva may change this table and may not open Crew: nothing of it.
      const twin = await table("Visits", visitsText(LINK));
      await add(twin, [{ no: "V-1", who: [{ id: first }] }]);
      await grant(twin, eva, "contributor");
      const closed = await saveOn(await head(twin, eva), visitsText(TEXT), eva);
      assert.ok([200, 201].includes(closed.status), closed.body);
      assert.deepEqual(await whoOf(twin), [undefined]);
      // Whoever reads Crew gets the names; what was typed stays as typed.
      const res = await saved(id, visitsText(TEXT));
      assert.equal(res.json.namesWritten, true);
      assert.deepEqual(await whoOf(id), ["Author", "Eva", me]);
    },
  );

  // ----- DG-593: a row write and a type change at the same moment -----

  /** Whether somebody waits on a lock here; false once `over()` says the awaited call ended. */
  const waitsForLock = async (over) => {
    for (let i = 0; i < 200 && !over(); i += 1) {
      const { rows } = await w.db.query(
        "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'",
      );
      if (rows[0].n > 0) return true;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    return false;
  };
  /** Starts `call`, and answers `{ done, waited }` once it waits on a lock or ended. */
  const startUntilLocked = async (call) => {
    let over = false;
    const done = call().finally(() => {
      over = true;
    });
    done.catch(() => {});
    return { waited: await waitsForLock(() => over), done };
  };
  /** The store's row as `db` sees it: another `xmin` once it was written, the same while it is only locked. */
  const storeRow = async (db, id) =>
    (
      await db.query(
        "SELECT xmin::text AS xmin FROM table_stores WHERE document_id=$1::uuid",
        [id],
      )
    ).rows[0]?.xmin;
  /**
   * Saves `id` as `yaml`; before that save commits, `call` starts and waits for it.
   * `wrote` in the answer: whether the save changed the store's row, or only held it.
   */
  const saveFirst = async (id, yaml, call) => {
    const at = await head(id);
    const row = await storeRow(w.db, id);
    let wrote;
    let write;
    let tries = 0;
    duringWrite = () => {
      tries += 1;
    };
    duringSave = async (tx) => {
      duringSave = null;
      wrote = (await storeRow(tx, id)) !== row;
      write = await startUntilLocked(call);
    };
    try {
      const res = await saveOn(at, yaml);
      assert.ok([200, 201].includes(res.status), res.body);
      const answer = await write.done;
      return { answer, waited: write.waited, wrote, tries: () => tries };
    } finally {
      duringWrite = duringSave = null;
    }
  };
  /** `call` holds the table; before it writes, the save of `id` starts and waits for it. */
  const writeFirst = async (id, yaml, call) => {
    const at = await head(id);
    let save;
    duringWrite = async (tx) => {
      duringWrite = null;
      // The lock the write's own statement takes, taken a moment earlier.
      await tx.query(
        "SELECT id FROM table_stores WHERE document_id=$1 FOR NO KEY UPDATE",
        [id],
      );
      save = await startUntilLocked(() => saveOn(at, yaml));
    };
    try {
      const answer = await call();
      const res = await save.done;
      assert.ok([200, 201].includes(res.status), res.body);
      return { answer, waited: save.waited };
    } finally {
      duringWrite = null;
    }
  };
  const addWho = (id, who, key = randomUUID()) =>
    send(
      author,
      "POST",
      path(id),
      { rows: [{ cells: { no: "V-9", who } }] },
      { "Idempotency-Key": key },
    );

  await t.test(
    "the type changes first: a write that waited is done again with the new type",
    async () => {
      const id = await table("Visits", visitsText(PERSON));
      const {
        ids: [row],
      } = await add(id, [{ no: "V-1" }]);
      const edit = await saveFirst(id, visitsText(TEXT), () =>
        change(id, [{ rowId: row, version: 1, cells: { who: me } }]),
      );
      assert.equal(edit.answer.status, 200, edit.answer.body);
      assert.equal(edit.waited, true);
      assert.equal(edit.tries(), 2);
      assert.deepEqual(await whoOf(id), ["Author"]);

      // The same for a new row; the try that was rolled back left no record of its key.
      await saved(id, visitsText(PERSON));
      const key = randomUUID();
      const added = await saveFirst(id, visitsText(TEXT), () =>
        addWho(id, her, key),
      );
      assert.equal(added.answer.status, 201, added.answer.body);
      assert.deepEqual(await whoOf(id), ["Author", "Eva"]);
      const again = await addWho(id, her, key);
      assert.equal(again.status, 201, again.body);
      assert.deepEqual(
        again.json.rows.map((r) => r.id),
        added.answer.json.rows.map((r) => r.id),
      );
      assert.equal((await whoOf(id)).length, 2);
    },
  );

  // The statement that waited asks for the definition itself (migration 183).
  // Expected red, each of the two alone, with STABLE for VOLATILE there: the
  // definition from before the wait still fits, and the value is stored as the
  // old type has it: an id as text, "7" instead of 7. A Person column writes
  // the store row whatever its cells hold; text to number writes no cell.
  for (const [held, [from, first], [to, sent], after, wrote] of [
    [
      "changed the table's store row",
      [PERSON, { who: me }],
      [TEXT, her],
      ["Author", "Eva"],
      true,
    ],
    [
      "only locked the store row",
      [TEXT, {}],
      ["type: number", "7"],
      [undefined, 7],
      false,
    ],
  ])
    await t.test(
      `a write that waited sees the new definition: the save ${held}`,
      async () => {
        const id = await table("Visits", visitsText(from));
        await add(id, [{ no: "V-1", ...first }]);
        const added = await saveFirst(id, visitsText(to), () =>
          addWho(id, sent),
        );
        assert.equal(added.answer.status, 201, added.answer.body);
        assert.equal(added.waited, true);
        assert.equal(added.wrote, wrote);
        assert.equal(added.tries(), 2);
        assert.deepEqual(await whoOf(id), after);
      },
    );

  await t.test(
    "the write comes first: the type change waits and rewrites its cell",
    async () => {
      const id = await table("Visits", visitsText(PERSON));
      const {
        ids: [row],
      } = await add(id, [{ no: "V-1" }]);
      const { answer, waited } = await writeFirst(id, visitsText(TEXT), () =>
        change(id, [{ rowId: row, version: 1, cells: { who: me } }]),
      );
      assert.equal(answer.status, 200, answer.body);
      assert.equal(waited, true);
      assert.deepEqual(await whoOf(id), ["Author"]);
    },
  );

  await t.test("the first row of a table, in both orders", async () => {
    const late = await table("Visits", visitsText(PERSON));
    const after = await saveFirst(late, visitsText(TEXT), () =>
      addWho(late, me),
    );
    assert.equal(after.answer.status, 201, after.answer.body);
    assert.equal(after.waited, true);
    assert.deepEqual(await whoOf(late), ["Author"]);

    const early = await table("Visits", visitsText(PERSON));
    const before = await writeFirst(early, visitsText(TEXT), () =>
      addWho(early, me),
    );
    assert.equal(before.answer.status, 201, before.answer.body);
    assert.equal(before.waited, true);
    assert.deepEqual(await whoOf(early), ["Author"]);
  });

  await t.test(
    "a new title, a new column or another column's type stops no write",
    async () => {
      const id = await table("Visits", visitsText(PERSON));
      const {
        ids: [row],
      } = await add(id, [{ no: "V-1" }]);
      const other = visitsText(PERSON)
        .replace("title: Visits", "title: Calls")
        .replace(
          "key: no, label: No, type: text",
          "key: no, label: No, type: number",
        )
        .replace(
          "views:",
          "  - { key: more, label: More, type: text }\nviews:",
        );
      const { answer, tries } = await saveFirst(id, other, () =>
        change(id, [{ rowId: row, version: 1, cells: { who: me } }]),
      );
      assert.equal(answer.status, 200, answer.body);
      assert.equal(tries(), 1);
      assert.deepEqual(await whoOf(id), [me]);
    },
  );

  // ----- DG-593: earlier values of a column that changed to or from Person -----

  const ok = (res) => {
    assert.ok([200, 201].includes(res.status), res.body);
    assert.ok(!res.body.includes("@person"), res.body);
    return res.json;
  };
  /** What a row's history shows in `who`, newest first, as `[before, after]`. */
  const history = async (id, row) =>
    ok(await send(author, "GET", path(id, `/${row}/changes`))).changes.map(
      ({ before, after }) => [before?.who, after?.who],
    );
  const restore = (id, body) =>
    send(author, "POST", `/api/v1/tables/${id}/restore`, body);
  const remove = async (id, rows) =>
    ok(
      await send(author, "DELETE", path(id), {
        rows: rows.map(({ id: rowId, version }) => ({ rowId, version })),
      }),
    );
  const undelete = (id, ids) =>
    send(author, "POST", path(id, "/undelete"), { ids });
  const edit = async (id, row, cells) => {
    const { version } = (await read(id)).rows.find((r) => r.id === row);
    ok(await change(id, [{ rowId: row, version, cells }]));
  };
  /** Takes the mark off every change of `id`: they are from before it existed. */
  const fromBefore = async (id) => {
    await w.db.query("BEGIN");
    try {
      await w.db.query("SET LOCAL session_replication_role = replica");
      await w.db.query(
        "UPDATE table_row_changes c SET before=c.before - '@person', after=c.after - '@person' FROM table_stores s WHERE s.id=c.store_id AND s.document_id=$1",
        [id],
      );
      await w.db.query("COMMIT");
    } catch (error) {
      await w.db.query("ROLLBACK");
      throw error;
    }
  };

  await t.test("every change says which cells were people", async () => {
    const id = await table("Visits", visitsText(PERSON));
    const {
      ids: [row, bare],
    } = await add(id, [{ no: "V-1", who: me }, { no: "V-2" }]);
    await edit(id, row, { who: her });
    await edit(id, row, { no: "V-1b" });
    await saved(id, visitsText(TEXT));
    await edit(id, row, { who: "Somebody" });
    await saved(id, visitsText(null));
    await remove(id, (await read(id)).rows);
    ok(await undelete(id, [row, bare]));
    const marks = (await logOf(id)).map(({ before, after }) => [
      before?.["@person"],
      after?.["@person"],
    ]);
    const [people, none] = [{ who: true }, {}];
    assert.deepEqual(marks.slice(0, 6), [
      [undefined, people],
      [undefined, none],
      [people, people],
      [none, none],
      [people, none],
      [none, none],
    ]);
    // The column is gone, its text still in one row: nobody says what it is.
    assert.deepEqual(
      marks.slice(6, 8).map(([before]) => JSON.stringify(before)),
      ['{"who":null}', "{}"],
    );
    assert.deepEqual(marks.slice(8), [
      [undefined, none],
      [undefined, none],
    ]);
  });

  await t.test(
    "earlier people show and come back as their names, and an id someone typed as typed",
    async () => {
      const id = await table("Visits", visitsText(PERSON));
      const unknown = randomUUID();
      const {
        ids: [row, gone, lost],
      } = await add(id, [
        { no: "V-1", who: me },
        { no: "V-2", who: her },
        { no: "V-3", who: unknown },
      ]);
      await edit(id, row, { who: her });
      await edit(id, lost, { who: her });
      await remove(
        id,
        (await read(id)).rows.filter((r) => r.id === gone),
      );
      const added = 1;
      await saved(id, visitsText(TEXT));
      // A real person's id, typed as text.
      await edit(id, row, { who: me });
      await edit(id, row, { who: "Somebody" });
      assert.deepEqual(await history(id, row), [
        [me, "Somebody"],
        ["Eva", me],
        ["Eva", "Eva"],
        ["Author", "Eva"],
        [undefined, "Author"],
      ]);
      const deleted = ok(
        await send(author, "GET", `/api/v1/tables/${id}/rows/deleted`),
      );
      assert.ok(JSON.stringify(deleted).includes('"who":"Eva"'));
      ok(await undelete(id, [gone]));
      const cell = (seq, rowId = row) =>
        restore(id, { scope: "cell", rowId, key: "who", seq });
      ok(await cell(added));
      assert.deepEqual((await whoOf(id)).slice(0, 2), ["Author", "Eva"]);
      // Somebody nobody can name: refused, never their id.
      const refused = await cell(added + 2, lost);
      assert.equal(refused.status, 409, refused.body);
      assert.ok(refused.body.includes("Who"), refused.body);
      assert.ok(!refused.body.includes(unknown), refused.body);
      // The live changes name such a cell without its value.
      const live = ok(
        await send(author, "GET", `/api/v1/tables/${id}/changes?after=0`),
      );
      const first = live.changes.find((c) => c.seq === added);
      assert.ok(first.keys.includes("who"));
      assert.equal("who" in first.values, false);
    },
  );

  await t.test(
    "a text that looks like an id never turns into a person",
    async () => {
      const id = await table("Visits", visitsText(TEXT));
      const {
        ids: [row],
      } = await add(id, [{ no: "V-1", who: me }]);
      await edit(id, row, { who: "Somebody" });
      await saved(id, visitsText(PERSON));
      ok(await restore(id, { scope: "cell", rowId: row, key: "who", seq: 1 }));
      const { rows } = await w.db.query(
        "SELECT cells->'who' AS who FROM table_rows WHERE id=$1",
        [row],
      );
      assert.deepEqual(rows[0].who, { v: me, bad: true });
    },
  );

  await t.test(
    "changes from before the mark: exact when the type never changed, else empty and never written",
    async () => {
      for (const type of [PERSON, TEXT]) {
        const same = await table("Visits", visitsText(type));
        const {
          ids: [row],
        } = await add(same, [{ no: "V-1", who: me }]);
        await edit(same, row, { who: type === PERSON ? her : "Somebody" });
        await saved(same, visitsText(type).replace("Visits", "Trips"));
        await fromBefore(same);
        ok(
          await restore(same, {
            scope: "cell",
            rowId: row,
            key: "who",
            seq: 1,
          }),
        );
        assert.deepEqual(await whoOf(same), [me], type);
      }
      const id = await table("Visits", visitsText(PERSON));
      const {
        ids: [row, gone],
      } = await add(id, [
        { no: "V-1", who: me },
        { no: "V-2", who: her },
      ]);
      await edit(id, row, { no: "V-1b", who: her });
      await remove(
        id,
        (await read(id)).rows.filter((r) => r.id === gone),
      );
      await saved(id, visitsText(TEXT));
      await fromBefore(id);
      // The conversion's own new side is a name already: it reads as written.
      assert.deepEqual(await history(id, row), [
        [null, "Eva"],
        [null, null],
        [undefined, null],
      ]);
      const refused = await restore(id, {
        scope: "cell",
        rowId: row,
        key: "who",
        seq: 1,
      });
      assert.equal(refused.status, 409, refused.body);
      assert.ok(refused.body.includes("Who"), refused.body);
      // A whole row comes back, but keeps the name that is there.
      ok(await restore(id, { scope: "row", rowId: row, seq: 1 }));
      ok(await undelete(id, [gone]));
      assert.deepEqual(
        (await read(id)).rows.map(({ cells }) => [cells.no, cells.who]),
        [
          ["V-1", "Eva"],
          ["V-2", undefined],
        ],
      );
    },
  );

  await t.test(
    "a restore and an undelete that waited for a type change write the name",
    async () => {
      const id = await table("Visits", visitsText(PERSON));
      const {
        ids: [row, gone],
      } = await add(id, [
        { no: "V-1", who: me },
        { no: "V-2", who: her },
      ]);
      await edit(id, row, { who: her });
      const back = await saveFirst(id, visitsText(TEXT), () =>
        restore(id, { scope: "cell", rowId: row, key: "who", seq: 1 }),
      );
      ok(back.answer);
      assert.equal(back.waited, true);
      assert.deepEqual(await whoOf(id), ["Author", "Eva"]);

      await saved(id, visitsText(PERSON));
      await remove(
        id,
        (await read(id)).rows.filter((r) => r.id === gone),
      );
      const undone = await saveFirst(id, visitsText(TEXT), () =>
        undelete(id, [gone]),
      );
      ok(undone.answer);
      assert.equal(undone.waited, true);
      assert.deepEqual(await whoOf(id), ["Author", "Eva"]);
    },
  );
});
