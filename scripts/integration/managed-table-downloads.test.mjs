/**
 * DG-591: downloads of tables and workbooks over HTTP, on their own database:
 * the statements table-downloads.mjs sends, and what the raw answers hold. A
 * customer's plan, rows and record never carry an internal cell, a value
 * worked out from one across the tables of a workbook, or a private answer,
 * its name in a link included; an internal file carries the first two. The
 * switch of the topmost document counts for its tables, on every page; it is
 * changed under If-Match with an audit row, by an owner, never on a table
 * inside a workbook. The record keeps the server's plan; a document's export
 * keeps none. Someone without access gets no more than "not found".
 *
 * The switch goes along when a table enters or leaves a workbook and when a
 * draft gets its document in Public. Published tables: a fixed copy, a draft
 * and a publication that differ, a private copy, a record by a reader.
 *
 * Rows leave a table by a copy with its rows and by a template with example
 * rows too: both ask what a download asks, over HTTP and MCP, and write
 * nothing when it is refused. Without the rows both stay allowed.
 *
 * The longest chain is a table in a chart in a document (DG-593). No command
 * makes one yet, so these are written with the repository's `chartTable`, as
 * managed-owned-tables-in-charts.test.mjs does.
 *
 * Run: node scripts/test-managed-db.mjs --suite managed-table-downloads
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { createDeletionServices } from "../../server/managed/deletion-services.mjs";
import { CONTENT_RENDERER } from "../../server/managed/source-selection.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { createMcpProtocol } from "../../server/managed/mcp/protocol.mjs";
import { CHART_STARTERS } from "../../src/spec/chart-starters.mjs";
import { personalFolders } from "./personal-folders.mjs";
import { call, templateWorld } from "./template-versions-fixture.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

const RATE = 14507;
const PRIVATE_NAME = "Private Pat";

const suppliersText = `table: 1
title: Suppliers
one: supplier
columns:
  - { key: name, label: Name, type: text }
  - { key: city, label: City, type: text }
  - { key: rate, label: Purchase rate, type: number, internal: true }
  - { key: orders, label: Order days, type: rollup, table: ws/orders, link: sup, column: days, agg: sum }
views:
  - { id: all, name: All, kind: grid }
`;
const ordersText = `table: 1
title: Orders
one: order
columns:
  - { key: no, label: Order, type: text }
  - { key: days, label: Days, type: number, total: sum }
  - { key: sup, label: Suppliers, type: link, table: ws/suppliers, many: true }
  - { key: city, label: City, type: lookup, via: sup, column: city }
  - { key: rate, label: Rate, type: lookup, via: sup, column: rate }
  - { key: cost, label: Cost, type: formula, formula: "SUM({rate}) * {days}" }
views:
  - { id: all, name: All, kind: grid }
  - { id: dear, name: Dear, kind: grid, filters: [{ key: cost, op: above, value: '1' }] }
  - { id: long, name: Long, kind: grid, filters: [{ key: days, op: above, value: '2' }], sort: { key: days, desc: true } }
colours:
  - { key: cost, op: above, value: '1', tone: attention, scope: cell }
`;
const workbookText = `workbook: 1
title: Buying
`;
const customer = { format: "xlsx", columns: "all", audience: "customer" };
const internal = { ...customer, audience: "internal" };

test("DG-591 downloads: plan, rows, switch and record", async (t) => {
  const w = await templateWorld(t);
  const { author, stranger, brand } = w;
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
  const ok = (res, status = 200) => {
    assert.equal(res.status, status, res.body);
    return res.json;
  };
  const refused = (res, status, code) => {
    assert.equal(res.status, status, res.body);
    assert.equal(res.json.code, code, res.body);
  };
  const planOf = (who, id, body = customer, kind = "tables") =>
    send(who, "POST", `/api/v1/${kind}/${id}/download-plan`, body);
  const rowsOf = (who, id, body = customer) =>
    send(who, "POST", `/api/v1/tables/${id}/download-rows`, body);
  const settingPath = (id) => `/api/v1/documents/${id}/download-setting`;
  const addRows = async (id, rows) =>
    ok(
      await send(author, "POST", `/api/v1/tables/${id}/rows`, {
        rows: rows.map((cells) => ({ cells })),
      }),
      201,
    ).rows.map((row) => row.id);
  const storeOf = async (id) =>
    (await w.db.query("SELECT id FROM table_stores WHERE document_id=$1", [id]))
      .rows[0].id;

  const made = ok(
    await send(author, "POST", "/api/v1/workbooks", {
      folderId: brand.id,
      yaml: workbookText,
      rows: "empty",
      tables: [
        { key: "orders", yaml: ordersText },
        { key: "suppliers", yaml: suppliersText },
      ],
    }),
    201,
  );
  const book = made.document.id;
  const [orders, suppliers] = ["orders", "suppliers"].map(
    (key) => made.tables.find((one) => one.key === key).id,
  );
  const [north, south] = await addRows(suppliers, [
    { name: "North", city: "Bonn", rate: RATE },
    { name: "South", city: "Rome", rate: 7 },
  ]);
  const [first] = await addRows(orders, [
    { no: "O-1", days: 3, sup: [{ id: north }, { id: south }] },
    { no: "O-2", days: 1, sup: [{ id: south }] },
  ]);
  // A private answer linked from an ordinary row, as only the store could hold it.
  const hidden = randomUUID();
  await w.db.query(
    `INSERT INTO table_rows (store_id, id, position, cells, created_by, updated_by, private_answer)
     VALUES ($1, $2, 5000, $3::jsonb, $4, $4, true)`,
    [
      await storeOf(suppliers),
      hidden,
      JSON.stringify({ name: PRIVATE_NAME, city: PRIVATE_NAME, rate: 9 }),
      author.actor.id,
    ],
  );
  await w.db.query(
    "UPDATE table_rows SET cells=jsonb_set(cells,'{sup,2}',$2::jsonb) WHERE id=$1",
    [first, JSON.stringify({ id: hidden, t: PRIVATE_NAME })],
  );
  await w.db.query(
    "INSERT INTO table_links (store_id,row_id,column_key,target_store_id,target_row_id) VALUES ($1,$2,'sup',$3,$4)",
    [await storeOf(orders), first, await storeOf(suppliers), hidden],
  );
  // Eva reads the workbook, and with it its tables, through her own grant.
  await w.store.transaction(
    async (tx) => {
      await tx.query(
        "INSERT INTO asset_grants (id,document_id,tenant_id,principal_type,object_id,role) VALUES ($1,$2,$3,'user',$4,'contributor')",
        [randomUUID(), book, tenantId, eva.actor.objectId],
      );
      await tx.query(
        "INSERT INTO asset_access (document_id,tenant_id,version) VALUES ($1,$2,2) ON CONFLICT (document_id) DO UPDATE SET version=asset_access.version+1, updated_at=clock_timestamp()",
        [book, tenantId],
      );
    },
    { policyMutation: true },
  );

  await t.test(
    "a customer's workbook plan is strict across its tables",
    async () => {
      const res = await planOf(eva, book, customer, "workbooks");
      const plan = ok(res);
      assert.equal(res.headers["cache-control"], "no-store");
      const [one, two] = plan.tables;
      assert.deepEqual([one.id, two.id], [orders, suppliers]);
      assert.ok(!one.columns.some(({ key }) => ["rate", "cost"].includes(key)));
      assert.ok(!two.columns.some(({ key }) => key === "rate"));
      assert.deepEqual(one.colours, []);
      assert.deepEqual([one.rowCount, two.rowCount], [2, 2]);
      assert.equal(two.privateAnswers, 1);
      assert.ok(!res.body.includes(PRIVATE_NAME), res.body);
    },
  );

  await t.test(
    "no internal value or private name in a customer's rows",
    async () => {
      for (const body of [customer, { ...customer, workbook: book }])
        for (const id of [orders, suppliers]) {
          const res = await rowsOf(eva, id, body);
          assert.equal(ok(res).rows.length, 2);
          assert.ok(!res.body.includes(String(RATE)), res.body);
          assert.ok(!res.body.includes(PRIVATE_NAME), res.body);
        }
      const inside = ok(
        await rowsOf(eva, orders, { ...customer, workbook: book }),
      );
      assert.deepEqual(inside.rows[0].cells.sup, [
        { text: "North", rowId: north },
        { text: "South", rowId: south },
      ]);
      const own = await rowsOf(eva, orders, internal);
      assert.ok(own.body.includes(String(RATE)), own.body);
      assert.ok(!own.body.includes(PRIVATE_NAME), own.body);
    },
  );

  await t.test("a view: its filter and order, or a refusal", async () => {
    const long = ok(await rowsOf(eva, orders, { ...customer, view: "long" }));
    assert.deepEqual(
      long.rows.map(({ cells }) => cells.no),
      ["O-1"],
    );
    const dear = { ...customer, view: "dear" };
    refused(await planOf(eva, orders, dear), 422, "view-uses-internal");
    refused(await rowsOf(eva, orders, dear), 422, "view-uses-internal");
    ok(await rowsOf(eva, orders, { ...internal, view: "dear" }));
    refused(
      await rowsOf(eva, orders, { ...customer, keys: ["rate"] }),
      400,
      "invalid-request",
    );
  });

  const record = (who, id, more = {}) =>
    send(who, "POST", `/api/v1/documents/${id}/export-records`, {
      acknowledgeUngoverned: true,
      format: "xlsx",
      audience: "customer",
      columns: "all",
      ...more,
    });
  /** Refused as `[status, code]`, with no row kept for it. */
  const recordRefused = async (who, id, more, status, code) => {
    const count = async () =>
      (await w.db.query("SELECT count(*)::int AS n FROM exports")).rows[0].n;
    const before = await count();
    const res = await record(who, id, more);
    refused(res, status, code);
    assert.equal(await count(), before);
    return res;
  };
  await t.test("the record keeps the server's plan, never a cell", async () => {
    const saved = ok(await record(eva, book), 201);
    const { rows } = await w.db.query(
      "SELECT format, audience, download_plan FROM exports WHERE id=$1",
      [saved.id],
    );
    assert.equal(rows[0].format, "xlsx");
    assert.equal(rows[0].download_plan.kind, "workbook");
    assert.deepEqual(
      rows[0].download_plan.tables.map(({ id }) => id),
      [orders, suppliers],
    );
    const text = JSON.stringify(rows[0].download_plan);
    assert.ok(!text.includes(String(RATE)) && !text.includes("North"), text);
    for (const format of ["html", "csv", "pdf"])
      ok(await record(eva, orders, { format }), 201);
    const docx = { format: "docx" };
    await recordRefused(eva, orders, docx, 400, "invalid-request");
    const dear = { view: "dear" };
    await recordRefused(eva, orders, dear, 422, "view-uses-internal");
  });

  await t.test("the switch: the workbook's, by an owner, audited", async () => {
    const before = await send(author, "GET", settingPath(book));
    assert.equal(ok(before).downloadAllowed, true);
    const off = (who, id, etag) =>
      send(
        who,
        "PUT",
        settingPath(id),
        { downloadAllowed: false },
        etag ? { "If-Match": etag } : {},
      );
    refused(await off(eva, book, before.headers.etag), 403, "forbidden");
    refused(await off(author, book), 428, "precondition-required");
    refused(await off(author, orders, before.headers.etag), 409, "conflict");
    const set = await off(author, book, before.headers.etag);
    assert.equal(ok(set).downloadAllowed, false);
    refused(
      await off(author, book, before.headers.etag),
      412,
      "precondition-failed",
    );
    const { rows } = await w.db.query(
      "SELECT details FROM audit WHERE action='document.download.set' AND resource_id=$1",
      [book],
    );
    assert.equal(rows.length, 1);

    for (const id of [orders, suppliers]) {
      refused(await planOf(eva, id), 403, "download-not-allowed");
      refused(await rowsOf(eva, id), 403, "download-not-allowed");
      ok(await planOf(author, id));
    }
    refused(
      await planOf(eva, book, customer, "workbooks"),
      403,
      "download-not-allowed",
    );
    for (const id of [book, orders])
      await recordRefused(eva, id, {}, 403, "download-not-allowed");
    const inner = ok(await send(eva, "GET", settingPath(orders)));
    assert.deepEqual(
      [inner.downloadAllowed, inner.mayDownload, inner.mayChange],
      [false, false, false],
    );
    ok(
      await send(
        author,
        "PUT",
        settingPath(book),
        { downloadAllowed: true },
        { "If-Match": set.headers.etag },
      ),
    );
  });

  await t.test("two pages, and access lost between them", async () => {
    await addRows(
      orders,
      Array.from({ length: 249 }, (_, i) => ({ no: `P-${i}`, days: 1 })),
    );
    const page = ok(await rowsOf(eva, orders));
    assert.equal(page.rows.length, 200);
    const next = { ...customer, cursor: page.nextCursor };
    const rest = ok(await rowsOf(eva, orders, next));
    assert.equal(rest.rows.length, 51);
    assert.equal(rest.nextCursor, null);
    refused(
      await rowsOf(eva, orders, { ...next, audience: "internal" }),
      400,
      "invalid-cursor",
    );
    await w.store.transaction(
      (tx) => tx.query("DELETE FROM asset_grants WHERE document_id=$1", [book]),
      { policyMutation: true },
    );
    refused(await rowsOf(eva, orders, next), 404, "not-found");
  });

  await t.test("no access: not found, and nothing named", async () => {
    for (const res of [
      await planOf(stranger, orders),
      await planOf(stranger, book, customer, "workbooks"),
      await rowsOf(stranger, orders),
      await send(stranger, "GET", settingPath(book)),
      await record(stranger, book),
    ]) {
      refused(res, 404, "not-found");
      assert.ok(!/Buying|Orders|Suppliers/.test(res.body), res.body);
    }
  });

  await t.test("a record tells no one that a document exists", async () => {
    const chart = ok(
      await send(author, "POST", "/api/v1/documents", {
        folderId: brand.id,
        title: "Secret chart",
        kind: "chart",
        yaml: chartText,
        schemaVersion: "1",
        dependencySelections: [],
      }),
      201,
    ).id;
    for (const id of [randomUUID(), orders, book, chart])
      for (const more of [{}, { format: "docx" }])
        await recordRefused(stranger, id, more, 404, "not-found");
    // Only whoever can open it learns that it is no table.
    await recordRefused(author, chart, {}, 400, "invalid-request");
  });
});

/** An MCP tool's answer, over the services the world `w` serves over HTTP. */
function assistant(w) {
  const deps = w.dependencies;
  const protocol = createMcpProtocol({
    tools: createManagedTools({
      reads: deps.reads,
      writes: deps.writes,
      moves: deps.moves,
      deletions: deps.deletions,
      personal: deps.personal,
      copies: deps.copies,
      proposals: deps.proposals,
      admin: deps.admin,
      tableRows: deps.tableRows,
      tableDownloads: deps.tableDownloads,
    }),
  });
  return async (who, name, args) => {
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
      text: response.result.content[0].text,
    };
  };
}
const chartText = `${CHART_STARTERS["chart-only"].trimEnd()}\n`;
/** The calls the tests below share, over the world `w`. */
function client(w) {
  const { author } = w;
  const send = (who, method, path, body, extra = {}) => {
    const text = body === undefined ? undefined : JSON.stringify(body);
    return call(w.port, `/api/v1${path}`, {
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
  const ok = (res, status = 200) => {
    assert.equal(res.status, status, res.body);
    return res.json;
  };
  const refused = (res, status, code) => {
    assert.equal(res.status, status, res.body);
    assert.equal(res.json.code, code, res.body);
  };
  const etagNow = async (id) =>
    aggregateEtag({
      tenantId,
      kind: "document",
      id,
      version: (
        await w.db.query(
          "SELECT version::text AS version FROM documents WHERE id=$1",
          [id],
        )
      ).rows[0].version,
    });
  return {
    send,
    ok,
    refused,
    etagNow,
    table: async (title, yaml, folderId) =>
      ok(
        await send(author, "POST", "/documents", {
          folderId,
          title,
          kind: "table",
          yaml,
          schemaVersion: "1",
          dependencySelections: [],
        }),
        201,
      ).id,
    add: async (id, rows) =>
      ok(
        await send(author, "POST", `/tables/${id}/rows`, {
          rows: rows.map((cells) => ({ cells })),
        }),
        201,
      ).rows.map((row) => row.id),
    command: async (id, name, body = {}) =>
      send(author, "POST", `/tables/${id}/${name}`, body, {
        "If-Match": await etagNow(id),
      }),
    allowed: async (id) =>
      ok(await send(author, "GET", `/documents/${id}/download-setting`))
        .downloadAllowed,
    turn: async (id, downloadAllowed, who = author) => {
      const path = `/documents/${id}/download-setting`;
      const at = await send(who, "GET", path);
      ok(at);
      return ok(
        await send(
          who,
          "PUT",
          path,
          { downloadAllowed },
          { "If-Match": at.headers.etag },
        ),
      );
    },
    share: (id, who, role) =>
      w.store.transaction(
        async (tx) => {
          await tx.query(
            "INSERT INTO asset_grants (id,document_id,tenant_id,principal_type,object_id,role) VALUES ($1,$2,$3,'user',$4,$5)",
            [randomUUID(), id, tenantId, who.actor.objectId, role],
          );
          await tx.query(
            "INSERT INTO asset_access (document_id,tenant_id,version) VALUES ($1,$2,2) ON CONFLICT (document_id) DO UPDATE SET version=asset_access.version+1, updated_at=clock_timestamp()",
            [id, tenantId],
          );
        },
        { policyMutation: true },
      ),
    planOf: (who, id, body = customer) =>
      send(who, "POST", `/tables/${id}/download-plan`, body),
    rowsOf: (who, id, body = customer) =>
      send(who, "POST", `/tables/${id}/download-rows`, body),
    /** The switch each audit row of `action` on `id` names; rows naming none are left out. */
    noted: async (action, id) =>
      (
        await w.db.query(
          "SELECT details FROM audit WHERE action=$1 AND resource_id=$2 AND details ? 'downloadAllowed'",
          [action, id],
        )
      ).rows.map(({ details }) => details.downloadAllowed),
  };
}
const definition = (title, columns) => `table: 1
title: ${title}
one: item
columns:
${columns.map((column) => `  - { ${column} }`).join("\n")}
views:
  - { id: all, name: All, kind: grid }
`;
const plainText = (title) =>
  definition(title, ["key: name, label: Name, type: text"]);
const omittedOf = (table) =>
  Object.fromEntries(table.omitted.map(({ label, reason }) => [label, reason]));

test("DG-591 the switch goes along into and out of a workbook", async (t) => {
  const w = await templateWorld(t);
  const { brand } = w;
  const c = client(w);
  const eva = await w.employee("Eva");
  const accessRows = async (id) =>
    (
      await w.db.query(
        "SELECT download_allowed FROM asset_access WHERE document_id=$1",
        [id],
      )
    ).rows.map((row) => row.download_allowed);
  const next = { tables: [{ key: "next", yaml: plainText("Next") }] };

  for (const shared of [false, true])
    for (const on of [false, true])
      await t.test(
        `${on ? "on" : "off"} stays so, ${shared ? "with" : "without"} grants`,
        async () => {
          const id = await c.table("Lone", plainText("Lone"), brand.id);
          if (shared) await c.share(id, eva, "reader");
          if (!on) await c.turn(id, false);

          const book = c.ok(await c.command(id, "workbook", next)).document.id;
          assert.equal(await c.allowed(book), on);
          assert.equal(await c.allowed(id), on);
          // No row is written only to say "on".
          if (on && !shared) assert.deepEqual(await accessRows(book), []);
          if (shared) {
            const res = await c.planOf(eva, id);
            if (on) c.ok(res);
            else c.refused(res, 403, "download-not-allowed");
          }

          c.ok(await c.command(id, "stand-alone"));
          assert.equal(await c.allowed(id), on);
          if (on && !shared) assert.deepEqual(await accessRows(id), []);
        },
      );

  await t.test("the workbook's switch goes with a table leaving", async () => {
    // Switched off for the workbook alone: the table never had one.
    const one = await c.table("One", plainText("One"), brand.id);
    const first = c.ok(await c.command(one, "workbook", next)).document.id;
    await c.turn(first, false);
    c.ok(await c.command(one, "stand-alone"));
    assert.equal(await c.allowed(one), false);
    assert.equal(await c.allowed(first), false);
    // Switched on again for the workbook: the table's own old "off" is over.
    const two = await c.table("Two", plainText("Two"), brand.id);
    await c.turn(two, false);
    const second = c.ok(await c.command(two, "workbook", next)).document.id;
    await c.turn(second, true);
    c.ok(await c.command(two, "stand-alone"));
    assert.equal(await c.allowed(two), true);
  });

  await t.test("taken out by an assistant, it stays off", async () => {
    const mcp = assistant(w);
    const id = await c.table("Asked", plainText("Asked"), brand.id);
    const book = c.ok(await c.command(id, "workbook", next)).document.id;
    await c.turn(book, false);
    const out = await mcp(w.author, "workbook", {
      verb: "detach-table",
      table: id,
    });
    assert.equal(out.isError, false, out.text);
    const { rows } = await w.db.query(
      "SELECT parent_document_id FROM documents WHERE id=$1",
      [id],
    );
    assert.equal(rows[0].parent_document_id, null);
    assert.equal(await c.allowed(id), false);
  });

  await t.test("an assistant reads the plan and sets the switch", async () => {
    const mcp = assistant(w);
    const ask = async (who, name, args) => {
      const answer = await mcp(who, name, args);
      assert.equal(answer.isError, false, answer.text);
      return JSON.parse(answer.text);
    };
    const id = await c.table("Planned", plainText("Planned"), brand.id);
    const book = c.ok(await c.command(id, "workbook", next)).document.id;
    await c.share(book, eva, "reader");

    const plan = await ask(w.owner, "workbook", {
      verb: "download-plan",
      workbook: book,
      audience: "customer",
    });
    assert.deepEqual(plan.tables.map(({ title }) => title).sort(), [
      "Next",
      "Planned",
    ]);

    // The etag of the people list is the one the switch is set under.
    const before = await ask(w.owner, "asset_access_get", { documentId: book });
    assert.equal(before.downloadAllowed, true);
    assert.equal(before.grants.length, 1);
    const set = await ask(w.owner, "asset_access_set", {
      documentId: book,
      etag: before.etag,
      downloadAllowed: false,
    });
    assert.equal(set.downloadAllowed, false);
    const after = await ask(w.owner, "asset_access_get", { documentId: book });
    assert.equal(after.downloadAllowed, false);
    assert.equal(after.etag, set.etag);
    assert.notEqual(after.etag, before.etag);
    assert.deepEqual(after.grants, before.grants);
    assert.equal(await c.allowed(book), false);

    // Its author owns the workbook, not the folder: the access tool refuses
    // them, and they set the switch in Atlas.
    const refused = await mcp(w.author, "asset_access_get", {
      documentId: book,
    });
    assert.equal(refused.isError, true);
    assert.equal(JSON.parse(refused.text).code, "not-found");
    await c.turn(book, true);
    assert.equal(await c.allowed(book), true);
  });

  await t.test("a Co-owner always downloads and sets the switch", async () => {
    const id = await c.table("Owned", plainText("Owned"), brand.id);
    await c.turn(id, false);
    await c.share(id, eva, "co-owner");
    c.ok(await c.planOf(eva, id));
    c.ok(await c.rowsOf(eva, id));
    const mine = c.ok(
      await c.send(eva, "GET", `/documents/${id}/download-setting`),
    );
    assert.deepEqual([mine.mayDownload, mine.mayChange], [true, true]);
    await c.turn(id, true, eva);
    assert.equal(await c.allowed(id), true);
  });
});

test("DG-591 the table of a chart in a document", async (t) => {
  const w = await templateWorld(t);
  const { author, brand } = w;
  const c = client(w);
  const eva = await w.employee("Eva");
  const mcp = assistant(w);
  const deletions = createDeletionServices({
    store: w.store,
    tenantId,
    clock: Date.now,
    administratorEvidence: w.administratorEvidence,
  });
  const made = async (title, kind, text, parentDocumentId) =>
    (
      await w.store.transaction((tx) =>
        tx.documents.createWithRevision({
          folderId: brand.id,
          ownerId: author.actor.id,
          title,
          kind,
          visibility: "shared",
          ...(parentDocumentId ? { parentDocumentId, chartTable: true } : {}),
          revision: {
            sourceBytes: Buffer.from(text),
            actorId: author.actor.id,
            valid: true,
            schemaVersion: "1",
            rendererVersion: CONTENT_RENDERER,
          },
          audit: {
            actorId: author.actor.id,
            action: "document.create",
            requestId: randomUUID(),
          },
        }),
      )
    ).id;
  const trio = async (title) => {
    const top = await made(title, "doc", `# ${title}\n`);
    const chart = await made(`${title} chart`, "chart", chartText, top);
    const name = `${title} data`;
    return {
      top,
      chart,
      table: await made(name, "table", plainText(name), chart),
    };
  };
  const setting = (who, id) =>
    c.send(who, "GET", `/documents/${id}/download-setting`);
  const parentOf = async (id) =>
    (
      await w.db.query("SELECT parent_document_id FROM documents WHERE id=$1", [
        id,
      ])
    ).rows[0].parent_document_id;
  const trashAlone = async (id) =>
    deletions.deleteDocument(
      {
        actor: author.actor,
        documentId: id,
        ifMatch: await c.etagNow(id),
        requestId: randomUUID(),
      },
      { chartTable: true },
    );
  const restored = async (id) =>
    c.ok(
      await c.send(
        author,
        "POST",
        `/documents/${id}/restore-deleted`,
        {},
        { "If-Match": await c.etagNow(id) },
      ),
    );

  await t.test("the document's switch and rights count, alone", async () => {
    const { top, chart, table } = await trio("Sales");
    await c.share(top, eva, "reader");
    c.ok(await c.planOf(eva, table));
    await c.turn(top, false);
    for (const id of [chart, table]) {
      const read = await setting(author, id);
      const value = c.ok(read);
      assert.deepEqual(
        [value.downloadAllowed, value.mayChange, value.mayDownload],
        [false, false, true],
      );
      assert.equal(read.headers.etag, undefined);
      c.refused(
        await c.send(
          author,
          "PUT",
          `/documents/${id}/download-setting`,
          { downloadAllowed: true },
          { "If-Match": '"any"' },
        ),
        409,
        "conflict",
      );
    }
    c.refused(await c.planOf(eva, table), 403, "download-not-allowed");
    c.refused(await c.rowsOf(eva, table), 403, "download-not-allowed");
    c.ok(await c.planOf(author, table));
    // A row left on the table or on the chart says nothing.
    await c.turn(top, true);
    await w.db.query(
      "INSERT INTO asset_access (document_id,tenant_id,version,download_allowed) VALUES ($1,$3,2,false),($2,$3,2,false)",
      [chart, table, tenantId],
    );
    assert.equal(await c.allowed(table), true);
    c.ok(await c.planOf(eva, table));
  });

  for (const topInTrash of [false, true])
    await t.test(
      `a table back from the Trash alone stays off, its document ${topInTrash ? "in the Trash too" : "still there"}`,
      async () => {
        const { top, table } = await trio(topInTrash ? "Gone" : "Kept");
        await c.turn(top, false);
        await trashAlone(table);
        // A grant left on the table: removing it moves the version, not the switch.
        await c.share(table, eva, "reader");
        if (topInTrash)
          c.ok(
            await c.send(author, "DELETE", `/documents/${top}`, undefined, {
              "If-Match": await c.etagNow(top),
            }),
            204,
          );
        await restored(table);
        assert.equal(await parentOf(table), null);
        assert.equal(await c.allowed(table), false);
        assert.deepEqual(await c.noted("document.restore", table), [false]);
        // It has the switch itself now.
        await c.turn(table, true);
        assert.equal(await c.allowed(table), true);
      },
    );

  await t.test("a chart leaving its document stays off", async () => {
    const { top, chart, table } = await trio("Left");
    await c.turn(top, false);
    c.ok(
      await c.send(
        author,
        "POST",
        `/documents/${chart}/move-to-library`,
        {},
        { "If-Match": await c.etagNow(chart) },
      ),
    );
    assert.equal(await parentOf(chart), null);
    for (const id of [chart, table]) assert.equal(await c.allowed(id), false);
    assert.deepEqual(await c.noted("document.library.move", chart), [false]);
    await c.turn(top, true);
    assert.equal(await c.allowed(table), false);
  });

  await t.test("the same two ways through an assistant", async () => {
    const back = await trio("Asked back");
    await c.turn(back.top, false);
    await trashAlone(back.table);
    const left = await trio("Asked out");
    await c.turn(left.top, false);
    for (const [id, name, args] of [
      [back.table, "deleted_restore", {}],
      [left.chart, "chart", { verb: "move-to-library" }],
    ]) {
      const answer = await mcp(author, name, {
        ...args,
        documentId: id,
        etag: await c.etagNow(id),
      });
      assert.equal(answer.isError, false, answer.text);
      assert.equal(await parentOf(id), null);
      assert.equal(await c.allowed(id), false);
    }
    assert.equal(await c.allowed(left.table), false);
  });

  await t.test("every other way out is refused", async () => {
    const { top, chart, table } = await trio("Held");
    await c.turn(top, false);
    // A chart's table does not leave its chart.
    c.refused(await c.command(table, "stand-alone"), 409, "conflict");
    const detached = await mcp(author, "workbook", {
      verb: "detach-table",
      table,
    });
    assert.equal(detached.isError, true, detached.text);
    // The service's own reason, not a refusal of the call itself.
    assert.match(detached.text, /holds the data of Held chart/);
    // Neither is moved to a folder on its own.
    const other = await w.restricted("Other", w.owner, []);
    for (const [id, reason] of [
      [chart, /This chart belongs to Held\. Move it to the library first/],
      [table, /holds the data of Held chart/],
    ]) {
      c.refused(
        await c.send(w.owner, "POST", `/documents/${id}/move-preview`, {
          destinationFolderId: other.id,
        }),
        409,
        "conflict",
      );
      const moved = await mcp(w.owner, "diagram_move", {
        resourceType: "document",
        resourceId: id,
        destinationFolderId: other.id,
      });
      assert.equal(moved.isError, true, moved.text);
      assert.match(moved.text, reason);
    }
    // The same tool, person and folder do move the document that holds them.
    const whole = await mcp(w.owner, "diagram_move", {
      resourceType: "document",
      resourceId: top,
      destinationFolderId: other.id,
    });
    assert.equal(whole.isError, false, whole.text);
    assert.equal(await parentOf(chart), top);
    assert.equal(await parentOf(table), chart);
    assert.equal(await c.allowed(table), false);
  });
});

test("DG-591 downloads of what is in Public", async (t) => {
  const w = await templateWorld(t);
  const { author } = w;
  const c = client(w);
  const erin = await w.employee("Erin", [w.adminGroup]);
  const eva = await w.employee("Eva");
  const folders = createFolderServices({
    store: w.store,
    tenantId,
    clock: Date.now,
    administratorEvidence: w.administratorEvidence,
    directory: w.directory,
  });
  const area = await folders.ensurePublicArea({
    actor: erin.actor,
    requestId: randomUUID(),
  });
  const toFolder = Object.values(area.children)[0].id;
  const personal = (
    await personalFolders(folders, {
      actor: author.actor,
      requestId: randomUUID(),
    })
  ).children["personal-documents"].id;
  const publish = async (id, answers) => {
    const d = c.ok(await c.send(author, "GET", `/documents/${id}`));
    const proposal = c.ok(
      await c.send(author, "POST", "/proposals", {
        targetFolderId: toFolder,
        submittedDocumentId: id,
        submittedRevisionId: d.headRevisionId,
        expectedPublicationId: null,
        summary: "For everyone",
        ...answers,
      }),
      201,
    );
    const res = await w.approve(erin, proposal);
    assert.ok([200, 201].includes(res.status), res.body);
    return (
      await w.db.query("SELECT published_as FROM documents WHERE id=$1", [id])
    ).rows[0].published_as;
  };
  const listText = (mark) =>
    definition("List", [
      "key: name, label: Name, type: text",
      `key: rate, label: Rate, type: number${mark}`,
      'key: twice, label: Twice, type: formula, formula: "{rate} * 2"',
    ]);

  await t.test("a new document in Public starts as its draft was", async () => {
    for (const on of [false, true]) {
      const id = await c.table("Sent", plainText("Sent"), personal);
      if (!on) await c.turn(id, false);
      const shown = await publish(id, { rows: "move" });
      assert.equal(await c.allowed(shown), on);
      assert.deepEqual(
        await c.noted("publication.approve", id),
        on ? [] : [false],
      );
      const res = await c.planOf(eva, shown);
      if (on) c.ok(res);
      else c.refused(res, 403, "download-not-allowed");
    }
  });

  await t.test("a new chart in Public starts as its draft was", async () => {
    const { id } = c.ok(
      await c.send(author, "POST", "/documents", {
        folderId: personal,
        title: "Shown",
        kind: "chart",
        yaml: chartText,
        schemaVersion: "1",
        dependencySelections: [],
      }),
      201,
    );
    await c.turn(id, false);
    assert.equal(await c.allowed(await publish(id, {})), false);
    assert.deepEqual(await c.noted("publication.approve", id), [false]);
  });

  await t.test("internal in the draft or in Public is internal", async () => {
    const internalMark = ", internal: true";
    for (const [published, draft] of [
      ["", internalMark],
      [internalMark, ""],
    ]) {
      const id = await c.table("List", listText(published), personal);
      await c.add(id, [{ name: "A", rate: RATE }]);
      const shown = await publish(id, { rows: "copy" });
      await w.save(author, id, listText(draft));
      // Eva reads the publication, the author the draft.
      for (const [who, of] of [
        [eva, shown],
        [author, id],
      ]) {
        const [plan] = c.ok(await c.planOf(who, of)).tables;
        assert.deepEqual(omittedOf(plan), {
          Rate: "internal",
          Twice: "worked-out",
        });
        const res = await c.rowsOf(who, of);
        assert.equal(c.ok(res).rows.length, 1);
        assert.ok(!res.body.includes(String(RATE)), res.body);
        const own = await c.rowsOf(who, of, internal);
        assert.ok(own.body.includes(String(RATE)), own.body);
      }
    }
  });

  await t.test(
    "a fixed copy named by a column that is internal now",
    async () => {
      const suppliers = await c.table(
        "Suppliers",
        definition("Suppliers", [
          "key: name, label: Name, type: text",
          "key: code, label: Code, type: text",
        ]),
        personal,
      );
      const [north] = await c.add(suppliers, [
        { name: "Northwind", code: "S1" },
      ]);
      const orders = await c.table(
        "Orders",
        definition("Orders", [
          "key: no, label: Order, type: text",
          `key: sup, label: Supplier, type: link, table: ws/${suppliers}`,
        ]),
        personal,
      );
      await c.add(orders, [{ no: "O-1", sup: [{ id: north }] }]);
      const shown = await publish(orders, {
        sourceAnswers: [{ source: suppliers, answer: "show" }],
      });
      const before = await c.rowsOf(eva, shown);
      c.ok(before);
      assert.ok(before.body.includes("Northwind"), before.body);
      await w.save(
        author,
        suppliers,
        definition("Suppliers", [
          "key: code, label: Code, type: text",
          "key: name, label: Name, type: text, internal: true",
        ]),
      );
      const [plan] = c.ok(await c.planOf(eva, shown)).tables;
      assert.deepEqual(omittedOf(plan), { Supplier: "worked-out" });
      const after = await c.rowsOf(eva, shown);
      assert.equal(c.ok(after).rows.length, 1);
      assert.ok(!after.body.includes("Northwind"), after.body);
    },
  );

  await t.test("a reader's record names the publication", async () => {
    const id = await c.table(
      "Recorded",
      listText(", internal: true"),
      personal,
    );
    await c.add(id, [{ name: "A", rate: RATE }]);
    const shown = await publish(id, { rows: "move" });
    const saved = c.ok(
      await c.send(eva, "POST", `/documents/${shown}/export-records`, {
        acknowledgeUngoverned: true,
        format: "xlsx",
        audience: "customer",
        columns: "all",
      }),
      201,
    );
    const { rows } = await w.db.query(
      `SELECT e.publication_id, d.publication_id AS shown, e.source_kind, e.download_plan
         FROM exports e JOIN documents d ON d.id=$2 WHERE e.id=$1`,
      [saved.id, shown],
    );
    assert.equal(rows[0].publication_id, rows[0].shown);
    assert.equal(rows[0].source_kind, "publication");
    const [plan] = rows[0].download_plan.tables;
    assert.deepEqual(omittedOf(plan), {
      Rate: "internal",
      Twice: "worked-out",
    });
    assert.ok(!JSON.stringify(plan).includes(String(RATE)));
  });

  await t.test("a private copy is its author's alone", async () => {
    const id = await c.table("Original", plainText("Original"), personal);
    await c.add(id, [{ name: "A" }]);
    const shown = await publish(id, { rows: "move" });
    const { rows } = await w.db.query(
      "SELECT publication_id FROM documents WHERE id=$1",
      [shown],
    );
    const copy = c.ok(
      await c.send(eva, "POST", "/copies", {
        sourcePublicationId: rows[0].publication_id,
        rows: "empty",
      }),
      201,
    ).documentId;
    await c.turn(copy, false, eva);
    c.ok(await c.planOf(eva, copy));
    c.refused(await c.planOf(author, copy), 404, "not-found");
    c.refused(await c.planOf(erin, copy), 404, "not-found");
  });

  await t.test("a reader in Public takes no rows of it either", async () => {
    const id = await c.table("Seen", plainText("Seen"), personal);
    await c.add(id, [{ name: "Secret Sam" }]);
    await c.turn(id, false);
    const shown = await publish(id, { rows: "move" });
    const template = (rows) =>
      c.send(
        eva,
        "POST",
        `/documents/${shown}/template`,
        { title: "Kept", rows },
        { "Idempotency-Key": randomUUID() },
      );
    c.refused(await template("examples"), 403, "rows-copy-not-allowed");
    c.ok(await template("none"), 201);
  });

  await t.test("a folder publication takes the switch along", async () => {
    const mine = { type: "user", tenantId, objectId: author.actor.objectId };
    const folder = (
      await folders.create({
        actor: author.actor,
        input: {
          parentId: personal,
          name: "Handbook",
          accessMode: "inherited",
          owners: [mine],
          grants: [{ principal: mine, role: "folder-owner" }],
        },
        requestId: randomUUID(),
      })
    ).value.id;
    const sources = {};
    for (const [title, on] of [
      ["Closed", false],
      ["Open", true],
    ]) {
      const { id } = c.ok(
        await c.send(author, "POST", "/documents", {
          folderId: folder,
          title,
          kind: "doc",
          yaml: `# ${title}\n`,
          schemaVersion: "1",
          dependencySelections: [],
        }),
        201,
      );
      if (!on) await c.turn(id, false);
      sources[id] = on;
    }
    const request = await c.send(author, "POST", "/folder-publications", {
      sourceFolderId: folder,
      destinationFolderId: toFolder,
    });
    const { id: publication } = c.ok(request, 201);
    const approved = c.ok(
      await c.send(
        erin,
        "POST",
        `/folder-publications/${publication}/approve`,
        { comment: "Ok." },
        {
          "If-Match": request.headers.etag,
          "Idempotency-Key": randomUUID(),
        },
      ),
      201,
    );
    assert.equal(approved.status, "approved");
    for (const [id, on] of Object.entries(sources)) {
      const { publishedAs } = await w.record(id);
      assert.equal(await c.allowed(publishedAs), on);
      const { rows } = await w.db.query(
        "SELECT details FROM audit WHERE action='folder-publication.approve' AND resource_id=$1 AND details ? 'downloadAllowed'",
        [id],
      );
      assert.deepEqual(
        rows.map(({ details }) => details.downloadAllowed),
        on ? [] : [false],
      );
    }
  });
});

test("DG-591 rows leave by a copy or a template only as by a download", async (t) => {
  const w = await templateWorld(t);
  const { author, brand } = w;
  const c = client(w);
  const mcp = assistant(w);
  const eva = await w.employee("Eva");
  // A copy is made of the publication, which only a reader of its folder reads; the rows in it
  // ask for the draft as well, which a share gives. Finn has both, Eva the share alone.
  const finn = await w.employee("Finn");
  await w.grant(brand, finn, "reader");
  const documents = async () =>
    (await w.db.query("SELECT count(*)::int AS n FROM documents")).rows[0].n;
  const nothingMade = async (run) => {
    const before = await documents();
    await run();
    assert.equal(await documents(), before);
  };
  const names = async (id) =>
    (
      await w.db.query(
        `SELECT r.cells->>'name' AS name FROM table_rows r
           JOIN table_stores s ON s.id=r.store_id
          WHERE s.document_id=$1 ORDER BY r.position`,
        [id],
      )
    ).rows.map((row) => row.name);
  const headText = async (id) =>
    (
      await w.db.query(
        "SELECT convert_from(r.source_bytes,'UTF8') AS yaml FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1",
        [id],
      )
    ).rows[0].yaml;
  /** A published table of the author with one row, and `who`, who may read its draft. */
  const shared = async (title, on, who = eva) => {
    const id = await c.table(title, plainText(title), brand.id);
    await c.add(id, [{ name: "Secret Sam" }]);
    const approved = await w.publish(id);
    assert.equal(approved.status, 201, approved.body);
    await c.share(id, who, "reader");
    if (!on) await c.turn(id, false);
    return id;
  };
  const copy = async (who, id, rows) =>
    c.send(who, "POST", "/copies", {
      sourcePublicationId: (await w.record(id)).publicationId,
      rows,
    });
  const template = (who, id, rows) =>
    c.send(
      who,
      "POST",
      `/documents/${id}/template`,
      { title: "Kept", rows },
      { "Idempotency-Key": randomUUID() },
    );

  await t.test(
    "a copy with rows asks the switch, an empty one not",
    async () => {
      const id = await shared("Closed", false, finn);
      await nothingMade(async () => {
        const res = await copy(finn, id, "with");
        c.refused(res, 403, "rows-copy-not-allowed");
        assert.match(res.json.error, /only without its rows/);
      });
      const empty = c.ok(await copy(finn, id, "empty"), 201).documentId;
      assert.deepEqual(await names(empty), []);
      // The copy is Finn's own: the switch is Finn's, and it starts allowed.
      assert.equal(
        c.ok(await c.send(finn, "GET", `/documents/${empty}/download-setting`))
          .downloadAllowed,
        true,
      );
      // The owner always may, and so may Finn once it is allowed.
      const own = c.ok(await copy(author, id, "with"), 201).documentId;
      assert.deepEqual(await names(own), ["Secret Sam"]);
      await c.turn(id, true);
      const finns = c.ok(await copy(finn, id, "with"), 201).documentId;
      assert.deepEqual(await names(finns), ["Secret Sam"]);
    },
  );

  await t.test("who cannot read the rows learns nothing of it", async () => {
    for (const on of [true, false]) {
      const id = await shared(on ? "Open" : "Shut", on);
      for (const res of [
        await copy(w.stranger, id, "with"),
        await template(w.stranger, id, "examples"),
      ])
        c.refused(res, 404, "not-found");
    }
  });

  await t.test("a template takes example rows by the same rule", async () => {
    const id = await shared("Pattern", false);
    await nothingMade(async () =>
      c.refused(
        await template(eva, id, "examples"),
        403,
        "rows-copy-not-allowed",
      ),
    );
    const bare = c.ok(await template(eva, id, "none"), 201).id;
    assert.ok(!(await headText(bare)).includes("Secret Sam"));
    c.ok(await template(author, id, "examples"), 201);
    await c.turn(id, true);
    const full = c.ok(await template(eva, id, "examples"), 201).id;
    assert.ok((await headText(full)).includes("Secret Sam"));
  });

  await t.test("in a workbook the workbook's switch counts", async () => {
    const id = await c.table("Inner", plainText("Inner"), brand.id);
    await c.add(id, [{ name: "Secret Sam" }]);
    const book = c.ok(
      await c.command(id, "workbook", {
        tables: [{ key: "next", yaml: plainText("Next") }],
      }),
    ).document.id;
    await c.share(book, eva, "reader");
    c.ok(await template(eva, book, "examples"), 201);
    await c.turn(book, false);
    for (const from of [book, id]) {
      await nothingMade(async () =>
        c.refused(
          await template(eva, from, "examples"),
          403,
          "rows-copy-not-allowed",
        ),
      );
      c.ok(await template(eva, from, "none"), 201);
    }
  });

  // One table of a workbook cannot be closed by itself: the workbook's switch,
  // owner and sharing count for each. A row left on one of them says nothing.
  await t.test("two filled tables: the template is refused whole", async () => {
    const first = await c.table("First", plainText("First"), brand.id);
    const made = c.ok(
      await c.command(first, "workbook", {
        tables: [{ key: "second", yaml: plainText("Second") }],
      }),
    );
    const book = made.document.id;
    const { rows } = await w.db.query(
      "SELECT id FROM documents WHERE parent_document_id=$1 AND id<>$2",
      [book, first],
    );
    assert.equal(rows.length, 1);
    const second = rows[0].id;
    await c.add(first, [{ name: "Secret Sam" }]);
    await c.add(second, [{ name: "Hidden Hal" }]);
    await c.share(book, eva, "reader");
    await w.db.query(
      "INSERT INTO asset_access (document_id,tenant_id,version,download_allowed) VALUES ($1,$2,2,false)",
      [second, tenantId],
    );
    const text = await headText(
      c.ok(await template(eva, book, "examples"), 201).id,
    );
    for (const name of ["Secret Sam", "Hidden Hal"])
      assert.ok(text.includes(name), text);
    await w.db.query(
      "UPDATE asset_access SET download_allowed=true WHERE document_id=$1",
      [second],
    );
    await c.turn(book, false);
    await nothingMade(async () => {
      const res = await template(eva, book, "examples");
      c.refused(res, 403, "rows-copy-not-allowed");
      assert.ok(!/Secret Sam|Hidden Hal/.test(res.body), res.body);
    });
  });

  await t.test("an assistant is refused the same, in words", async () => {
    const id = await shared("Asked for", false, finn);
    await nothingMade(async () => {
      for (const [name, args] of [
        ["document_copy", { documentId: id, rows: "with" }],
        [
          "workbook",
          {
            verb: "save-template",
            workbook: id,
            title: "Kept",
            rows: "examples",
          },
        ],
      ]) {
        const answer = await mcp(finn, name, args);
        assert.equal(answer.isError, true, answer.text);
        assert.match(answer.text, /rows-copy-not-allowed/);
        assert.match(answer.text, /does not allow this table's rows/);
      }
    });
    const empty = await mcp(finn, "document_copy", {
      documentId: id,
      rows: "empty",
    });
    assert.equal(empty.isError, false, empty.text);
  });

  await t.test("a switch that goes along is named in the audit", async () => {
    const id = await c.table("Noted", plainText("Noted"), brand.id);
    await c.turn(id, false);
    c.ok(
      await c.command(id, "workbook", {
        tables: [{ key: "next", yaml: plainText("Next") }],
      }),
    );
    const { rows } = await w.db.query(
      "SELECT details FROM audit WHERE action='document.workbook.enter' AND resource_id=$1",
      [id],
    );
    assert.deepEqual(
      rows.map(({ details }) => details.downloadAllowed),
      [false],
    );
  });
});
