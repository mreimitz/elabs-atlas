/**
 * DG-587: workbooks over HTTP, on their own database. A workbook and its
 * tables are made in one step with new ids everywhere, their connections and
 * shared choices in place, with or without the example rows; a repeated create
 * answers what the first made; a bad table makes nothing. Tables are added to a
 * workbook and to a document; a table of the library gets a workbook around it
 * and keeps its id, rows, history and the people it was shared with; a table
 * stands alone again. A table goes to the Trash by itself and comes back,
 * wherever its workbook went meanwhile. A shared choice renamed in the
 * workbook changes every table that uses it, one revision each, cells and
 * filters included. The raw answers a person without access gets are read.
 *
 * Run: node scripts/test-managed-db.mjs --suite managed-workbooks
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import {
  newWorkbookText,
  templateParts,
} from "../../src/spec/table-workbook.mjs";
import { runTrashPurge } from "../../server/managed/trash-purge.mjs";
import { MCP_PATH } from "../../server/managed/routes/mcp.mjs";
import { call, templateWorld } from "./template-versions-fixture.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

const suppliersText = `# who delivers
table: 1
title: Suppliers
one: supplier
columns:
  - { key: name, label: Name, type: text }
  - { key: days, label: Days, type: number }
  - key: status
    label: State
    type: choice
    list: status
    options:
      - stale
  - { key: open, label: Open orders, type: rollup, table: ws/orders, link: sup, agg: count, where: { key: status, value: Open } }
views:
  - { id: all, name: All, kind: grid }
examples:
  - { name: North, days: 3, status: Open }
  - { name: South, days: 5, status: Done }
`;
const ordersText = `table: 1
title: Orders
one: order
columns:
  - { key: no, label: Order, type: text }
  - { key: sup, label: Supplier, type: link, table: ws/suppliers }
  - { key: days, label: Days, type: lookup, via: sup, column: days }
  - { key: state, label: Supplier is, type: lookup, via: sup, column: status }
  - key: status
    label: Status
    type: choice
    list: status
    options:
      - Open
      - Done
views:
  - { id: all, name: All, kind: grid }
  - { id: open, name: Open ones, kind: grid, filters: [{ key: status, op: is, value: Open }] }
  - { id: ready, name: Ready ones, kind: grid, filters: [{ key: state, op: is, value: Open }] }
examples:
  - { no: A-1, sup: North, status: Open }
  - { no: A-2, sup: South, status: Done }
`;
const workbookText = `# kept
workbook: 1
title: Buying
about: Who delivers what
lists:
  status:
    options:
      - Open
      - Done
`;
const plainText = (title) => `table: 1
title: ${title}
one: item
columns:
  - { key: name, label: Name, type: text }
views:
  - { id: all, name: All, kind: grid }
`;
const pair = [
  { key: "orders", yaml: ordersText },
  { key: "suppliers", yaml: suppliersText },
];

test("DG-587 workbooks: made together, grown, taken apart, trashed and restored", async (t) => {
  const w = await templateWorld(t, {
    services: {
      apiKeyPepper: Buffer.alloc(32, 9).toString("base64url"),
      mcpEnabled: true,
    },
  });
  const { author, owner, stranger, brand } = w;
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
  const refused = (res, status, text) => {
    assert.equal(res.status, status, res.body);
    if (text) assert.match(res.body, text);
  };
  const head = async (id, who = author) => {
    const res = await send(who, "GET", `/api/v1/documents/${id}`);
    const now = ok(res);
    const at = await send(
      who,
      "GET",
      `/api/v1/documents/${id}/revisions/${now.headRevisionId}`,
    );
    return { ...now, yaml: ok(at).yaml, etag: res.headers.etag };
  };
  const etagOf = (id, version) =>
    aggregateEtag({ tenantId, kind: "document", id, version });
  const etagNow = async (id) =>
    etagOf(
      id,
      (
        await w.db.query(
          "SELECT version::text AS version FROM documents WHERE id=$1",
          [id],
        )
      ).rows[0].version,
    );
  const make = (body, who = author, extra) =>
    send(
      who,
      "POST",
      "/api/v1/workbooks",
      { folderId: brand.id, yaml: workbookText, rows: "empty", ...body },
      extra,
    );
  const tablesOf = async (id, who = author) =>
    ok(await send(who, "GET", `/api/v1/documents/${id}/tables`)).tables;
  const rowsOf = async (id, who = author) =>
    ok(await send(who, "GET", `/api/v1/tables/${id}/rows`)).rows;
  const addRows = async (id, cells) =>
    ok(
      await send(author, "POST", `/api/v1/tables/${id}/rows`, {
        rows: cells.map((c) => ({ cells: c })),
      }),
      201,
    ).rows;
  const trash = async (id, who = author) =>
    send(who, "DELETE", `/api/v1/documents/${id}`, undefined, {
      "If-Match": await etagNow(id),
    });
  const bring = async (id, who = author) =>
    send(
      who,
      "POST",
      `/api/v1/documents/${id}/restore-deleted`,
      {},
      { "If-Match": await etagNow(id) },
    );
  const command = async (id, name, body, who = author) =>
    send(who, "POST", `/api/v1/tables/${id}/${name}`, body, {
      "If-Match": await etagNow(id),
    });
  const standard = async (title, yaml, who = author) =>
    ok(
      await send(who, "POST", "/api/v1/documents", {
        folderId: brand.id,
        title,
        kind: yaml.startsWith("table") ? "table" : "doc",
        yaml,
        schemaVersion: "1",
        dependencySelections: [],
      }),
      201,
    ).id;
  const personalOf = async (who) =>
    ok(await send(who, "GET", "/api/v1/personal")).root.id;
  const idOf = (made, key) => made.tables.find((x) => x.key === key).id;
  const count = async (sql, values) =>
    Number((await w.db.query(sql, values)).rows[0].count);
  const revisions = (id) =>
    count("SELECT count(*) FROM revisions WHERE document_id=$1", [id]);

  let book, orders, suppliers;
  await t.test("a workbook and its tables, with the example rows", async () => {
    const res = await make({ tables: pair, rows: "examples" });
    const made = ok(res, 201);
    book = made.document.id;
    orders = idOf(made, "orders");
    suppliers = idOf(made, "suppliers");
    assert.equal(made.document.kind, "workbook");
    assert.equal(made.document.title, "Buying");
    assert.deepEqual(
      made.tables.map(({ title }) => title),
      ["Orders", "Suppliers"],
    );
    const [first, second] = await tablesOf(book);
    assert.equal(first.id, orders);
    assert.equal(second.id, suppliers);
    assert.deepEqual([first.rows, second.rows], [2, 2]);
    const text = (await head(orders)).yaml;
    assert.ok(text.includes(`ws/${suppliers}`), text);
    assert.ok(!text.includes("examples"), text);
    const sup = (await head(suppliers)).yaml;
    assert.ok(sup.startsWith("# who delivers\n"), sup);
    assert.ok(!sup.includes("stale") && sup.includes("Done"), sup);
    const rows = await rowsOf(orders);
    assert.deepEqual(
      rows.map(({ cells }) => [cells.no, cells.sup?.[0]?.text, cells.status]),
      [
        ["A-1", "North", "Open"],
        ["A-2", "South", "Done"],
      ],
    );
    assert.ok(rows.every(({ cells }) => cells.sup?.[0]?.id));
    // Only the rows with the choice are counted.
    assert.deepEqual(
      (await rowsOf(suppliers)).map(({ cells }) => cells.open),
      [1, 0],
    );
    assert.equal((await head(orders)).parentDocumentId, book);
  });

  await t.test("without the example rows, twice from one text", async () => {
    const [a, b] = [
      ok(await make({ tables: pair }), 201),
      ok(await make({ tables: pair }), 201),
    ];
    const ids = [a, b].flatMap((m) => [
      m.document.id,
      ...m.tables.map((x) => x.id),
    ]);
    assert.equal(new Set([...ids, book, orders, suppliers]).size, 9);
    assert.deepEqual(
      (await tablesOf(a.document.id)).map(({ rows }) => rows),
      [0, 0],
    );
    for (const id of ids.slice(0, 3)) {
      const raw = (await send(author, "GET", `/api/v1/documents/${id}`)).body;
      assert.ok(!raw.includes(orders) && !raw.includes(suppliers), raw);
    }
  });

  await t.test("a repeated create answers what the first made", async () => {
    const headers = { "Idempotency-Key": randomUUID() };
    const first = ok(await make({ tables: pair }, author, headers), 201);
    const again = ok(await make({ tables: pair }, author, headers), 201);
    assert.deepEqual(again.tables, first.tables);
    assert.equal(again.document.id, first.document.id);
    const other = await make({ tables: [pair[1]] }, author, headers);
    assert.ok([409, 422].includes(other.status), other.body);
  });

  await t.test("a table that does not fit makes nothing", async () => {
    const before = await count("SELECT count(*) FROM documents", []);
    const circle = [
      {
        key: "a",
        yaml: plainText("A").replace(
          "views:",
          "  - { key: x, label: X, type: link, table: ws/b }\n  - { key: y, label: Y, type: lookup, via: x, column: z }\nviews:",
        ),
      },
      {
        key: "b",
        yaml: plainText("B").replace(
          "views:",
          "  - { key: w, label: W, type: link, table: ws/a }\n  - { key: z, label: Z, type: lookup, via: w, column: y }\nviews:",
        ),
      },
    ];
    refused(await make({ tables: circle }), 422);
    refused(
      await make({ tables: [pair[0], { key: "bad", yaml: "table: 1\n" }] }),
      422,
    );
    refused(await make({ tables: [pair[1], pair[1]] }), 400);
    refused(await make({ tables: pair, yaml: plainText("No") }), 422);
    // Stranger cannot see the folder: no more than "not found".
    refused(await make({ tables: pair }, stranger), 404);
    assert.equal(await count("SELECT count(*) FROM documents", []), before);
  });

  await t.test("a left-out table: its names become text", async () => {
    const made = ok(await make({ tables: [pair[0]], rows: "examples" }), 201);
    const id = idOf(made, "orders");
    const text = (await head(id)).yaml;
    assert.ok(!text.includes("ws/") && !text.includes("lookup"), text);
    assert.deepEqual(
      (await rowsOf(id)).map(({ cells }) => cells.sup),
      ["North", "South"],
    );
  });

  await t.test("no access: nothing of the workbook", async () => {
    for (const [method, path, body] of [
      ["GET", `/api/v1/documents/${book}/tables`],
      [
        "POST",
        `/api/v1/documents/${book}/tables`,
        { tables: [pair[1]], rows: "empty" },
      ],
    ]) {
      const res = await send(stranger, method, path, body);
      refused(res, 404);
      assert.ok(!/Buying|Orders|Suppliers/.test(res.body), res.body);
    }
    refused(await command(orders, "stand-alone", {}, stranger), 404);
  });

  await t.test(
    "over MCP: a dry run writes nothing, the call does",
    async () => {
      const made = await w.post(author, "/api/v1/me/api-keys", {
        name: "workbooks",
        validity: "7d",
      });
      const secret = ok(made, 201).secret;
      let id = 1;
      const tool = async (args) => {
        const text = JSON.stringify({
          jsonrpc: "2.0",
          id: id++,
          method: "tools/call",
          params: { name: "workbook", arguments: args },
        });
        const { result } = ok(
          await call(w.port, MCP_PATH, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${secret}`,
              "Content-Type": "application/json",
              Accept: "application/json, text/event-stream",
              "Content-Length": String(Buffer.byteLength(text)),
              "Atlas-Tool-Groups": "tables",
            },
            body: text,
          }),
        );
        const said = result.content[0].text;
        assert.notEqual(result.isError, true, said);
        return JSON.parse(said);
      };
      /** Everything a table command may write, in one line. */
      const written = async () =>
        (
          await w.db.query(`SELECT
          (SELECT count(*) FROM documents) AS documents,
          (SELECT count(*) FROM revisions) AS revisions,
          (SELECT sum(version) FROM documents) AS versions,
          (SELECT count(*) FROM table_stores) AS stores,
          (SELECT count(*) FROM table_rows) AS rows,
          (SELECT count(*) FROM audit) AS audit,
          (SELECT count(*) FROM idempotency_results) AS kept`)
        ).rows[0];
      const sheet = await standard("Loose", plainText("Loose"));
      const calls = [
        {
          verb: "create",
          title: "By key",
          folderId: brand.id,
          template: "orders",
          rows: "examples",
        },
        { verb: "add-table", workbook: book, title: "Extra", blank: true },
        { verb: "add-table", workbook: sheet, title: "Beside", blank: true },
      ];
      for (const args of calls) {
        const before = await written();
        const dry = await tool({ ...args, dryRun: true });
        assert.equal(dry.dryRun, true, JSON.stringify(dry));
        assert.deepEqual(await written(), before, args.verb);
        const real = await tool(args);
        const after = await written();
        assert.ok(Number(after.documents) > Number(before.documents));
        const names = ({ added, tables }) =>
          (added ?? tables).map(({ title }) => title);
        assert.deepEqual(names(real), names(dry), args.verb);
      }
      const described = await tool({ verb: "describe", workbook: book });
      assert.deepEqual(
        described.tables.map(({ title }) => title),
        ["Orders", "Suppliers", "Extra"],
      );
      // The next tests start from the two tables.
      const extra = (await tablesOf(book)).find((x) => x.title === "Extra").id;
      assert.ok((await trash(extra)).status < 300);
    },
  );

  await t.test("a template by one person, used by another", async () => {
    const save = (id, body, who = author, extra) =>
      send(who, "POST", `/api/v1/documents/${id}/template`, body, extra);
    const own = async (who) =>
      ok(await send(who, "GET", "/api/v1/table-templates")).templates;
    refused(await save(book, { title: "No", rows: "none" }, stranger), 404);
    refused(await save(book, { title: "No", rows: "all" }), 400);
    const key = { "Idempotency-Key": randomUUID() };
    const body = { title: "Buying again", rows: "examples" };
    const made = ok(await save(book, body, author, key), 201);
    assert.equal(ok(await save(book, body, author, key), 201).id, made.id);
    assert.equal(made.kind, "workbook");
    assert.notEqual(made.folderId, brand.id);
    const bare = ok(await save(orders, { title: "Bare", rows: "none" }), 201);
    const listed = await own(author);
    assert.deepEqual(listed.map(({ title }) => title).sort(), [
      "Bare",
      "Buying again",
    ]);
    // Nobody else's list or read shows it.
    assert.deepEqual(await own(eva), []);
    refused(await send(eva, "GET", `/api/v1/documents/${made.id}`), 404);

    const text = listed.find(({ documentId }) => documentId === made.id).yaml;
    for (const id of [book, orders, suppliers, author.id])
      assert.ok(!text.includes(id), id);
    assert.ok(!text.includes("who delivers"), "comments stay behind");
    const { tables, lists } = templateParts(text);
    assert.deepEqual(
      tables.map(({ title }) => title),
      ["Orders", "Suppliers"],
    );
    // One table alone: its connection is text, and no row came along.
    const alone = templateParts(
      listed.find(({ documentId }) => documentId === bare.id).yaml,
    ).tables;
    assert.equal(alone.length, 1);
    assert.ok(!/examples|A-1|type: link/.test(alone[0].yaml), alone[0].yaml);

    const started = await make(
      {
        folderId: await personalOf(eva),
        yaml: newWorkbookText({ title: "Eva's buying", lists }),
        tables: tables.map(({ key: name, yaml }) => ({ key: name, yaml })),
        rows: "examples",
      },
      eva,
    );
    const hers = ok(started, 201);
    const seen = [started.body];
    for (const { id } of hers.tables) {
      seen.push((await head(id, eva)).yaml);
      seen.push((await send(eva, "GET", `/api/v1/tables/${id}/rows`)).body);
    }
    for (const id of [book, orders, suppliers, made.id])
      assert.ok(!seen.join("").includes(id), id);
    assert.deepEqual(
      (await rowsOf(idOf(hers, "orders"), eva)).map(({ cells }) => [
        cells.no,
        cells.sup?.[0]?.text,
      ]),
      [
        ["A-1", "North"],
        ["A-2", "South"],
      ],
    );

    // A template holds its tables itself; a workbook owns them. Never both.
    refused(
      await send(author, "POST", `/api/v1/documents/${made.id}/tables`, {
        tables: [pair[1]],
        rows: "empty",
      }),
      422,
      /template-tables/,
    );
    refused(await make({ yaml: text, tables: pair }), 422, /template-tables/);
    refused(await save(made.id, body), 422, /template-tables/);
    assert.ok((await trash(made.id)).status < 300);
    assert.deepEqual(
      (await own(author)).map(({ title }) => title),
      ["Bare"],
    );
  });

  let parts;
  await t.test("tables added to a workbook share its choices", async () => {
    const same = plainText("Parts").replace(
      "views:",
      "  - { key: s, label: S, type: choice, list: status, options: [Open, Done] }\nviews:",
    );
    const own = same
      .replace("Parts", "Tools")
      .replace("Open, Done", "Open, Lost");
    const made = ok(
      await send(author, "POST", `/api/v1/documents/${book}/tables`, {
        tables: [
          { key: "parts", yaml: same },
          { key: "tools", yaml: own },
        ],
        rows: "empty",
      }),
      201,
    );
    parts = idOf(made, "parts");
    assert.deepEqual(
      (await tablesOf(book)).map(({ title }) => title),
      ["Orders", "Suppliers", "Parts", "Tools"],
    );
    assert.match((await head(parts)).yaml, /list: status/);
    const tools = (await head(idOf(made, "tools"))).yaml;
    assert.ok(!tools.includes("list:") && tools.includes("Lost"), tools);
    refused(
      await send(author, "POST", `/api/v1/documents/${book}/tables`, {
        tables: Array.from({ length: 17 }, (_, n) => ({
          key: `t${n}`,
          yaml: plainText(`T${n}`),
        })),
        rows: "empty",
      }),
      409,
      /20 tables/,
    );
  });

  await t.test("a table cannot change the choices it shares", async () => {
    const before = await head(parts);
    const save = (yaml, at) =>
      send(
        author,
        "POST",
        `/api/v1/documents/${parts}/revisions`,
        {
          expectedRevisionId: at.headRevisionId,
          yaml,
          schemaVersion: "1",
          summary: "Choices",
        },
        { "If-Match": at.etag },
      );
    const res = await save(before.yaml.replace("Done", "Finished"), before);
    refused(res, 422, /shared by the tables of this workbook/);
    assert.match(res.body, /shared-choices/);
    assert.equal((await head(parts)).headRevisionId, before.headRevisionId);
    // Everything else of the column is the table's own.
    ok(
      await save(before.yaml.replace("label: S,", "label: State,"), before),
      201,
    );
  });

  await t.test("tables in a document", async () => {
    const doc = await standard("Report", "# Report\n\nText\n");
    const made = ok(
      await send(author, "POST", `/api/v1/documents/${doc}/tables`, {
        tables: pair,
        rows: "examples",
      }),
      201,
    );
    assert.deepEqual(
      (await tablesOf(doc)).map(({ title, rows }) => [title, rows]),
      [
        ["Orders", 2],
        ["Suppliers", 2],
      ],
    );
    // A document has no shared choices: each table keeps its own.
    assert.ok(
      !(await head(idOf(made, "orders"))).yaml.includes("list:"),
      "list",
    );
    refused(
      await send(author, "POST", `/api/v1/documents/${orders}/tables`, {
        tables: [pair[1]],
        rows: "empty",
      }),
      400,
    );
  });

  await t.test("a workbook around a table of the library", async () => {
    const lone = await standard("Lone", plainText("Lone"));
    const [row] = await addRows(lone, [{ name: "Kept" }]);
    await w.store.transaction(
      async (tx) => {
        await tx.query(
          "INSERT INTO asset_grants (id,document_id,tenant_id,principal_type,object_id,role) VALUES ($1,$2,$3,'user',$4,'reader')",
          [randomUUID(), lone, tenantId, eva.actor.objectId],
        );
        await tx.query(
          "INSERT INTO asset_access (document_id,tenant_id,version) VALUES ($1,$2,2)",
          [lone, tenantId],
        );
      },
      { policyMutation: true },
    );
    assert.equal((await rowsOf(lone, eva)).length, 1);
    // A reader may not: the table is there for them, the command is not.
    const reader = await command(lone, "workbook", {}, eva);
    assert.ok([403, 404].includes(reader.status), reader.body);
    const stale = await send(
      author,
      "POST",
      `/api/v1/tables/${lone}/workbook`,
      {},
      { "If-Match": etagOf(lone, "99") },
    );
    refused(stale, 412);
    const made = ok(
      await command(lone, "workbook", {
        tables: [{ key: "next", yaml: plainText("Next") }],
      }),
    );
    assert.equal(made.document.title, "Lone and more");
    assert.deepEqual(
      made.tables.map(({ title }) => title),
      ["Lone", "Next"],
    );
    assert.equal(made.tables[0].id, lone);
    assert.equal((await head(lone)).parentDocumentId, made.document.id);
    assert.equal((await rowsOf(lone))[0].id, row.id);
    assert.equal(await revisions(lone), 1);
    // Eva could open the table; now the workbook with it, and only reads.
    assert.equal((await tablesOf(made.document.id, eva)).length, 2);
    assert.equal((await rowsOf(lone, eva)).length, 1);
    refused(await command(lone, "workbook", {}), 409, /already/);

    const alone = ok(await command(lone, "stand-alone", {}));
    assert.equal(alone.parentDocumentId ?? null, null);
    assert.deepEqual(
      (await tablesOf(made.document.id)).map(({ title }) => title),
      ["Next"],
    );
    refused(await command(lone, "stand-alone", {}), 409, /alone already/);
  });

  await t.test("a table that stands alone owns its choices", async () => {
    ok(await command(parts, "stand-alone", {}));
    const text = (await head(parts)).yaml;
    assert.ok(!text.includes("list:") && text.includes("Done"), text);
  });

  await t.test(
    "a shared choice renamed: every table, one revision",
    async () => {
      const [before, two] = [
        await revisions(orders),
        await revisions(suppliers),
      ];
      const at = await head(book);
      const res = await send(
        author,
        "POST",
        `/api/v1/documents/${book}/revisions`,
        {
          expectedRevisionId: at.headRevisionId,
          yaml: at.yaml.replace("- Open", "- Running"),
          schemaVersion: "1",
          summary: "Rename",
          renameOptions: [{ key: "status", from: "Open", to: "Running" }],
        },
        { "If-Match": at.etag },
      );
      assert.ok([200, 201].includes(res.status), res.body);
      assert.equal(await revisions(orders), before + 1);
      assert.equal(await revisions(suppliers), two + 1);
      const text = (await head(orders)).yaml;
      assert.ok(!/- Open\b|\[Open|value: Open/.test(text), text);
      assert.match(text, /value: Running/);
      assert.deepEqual(
        (await rowsOf(orders)).map(({ cells }) => cells.status),
        ["Running", "Done"],
      );
      assert.equal((await rowsOf(suppliers))[0].cells.status, "Running");
      // The count over the renamed choice still finds its rows.
      assert.deepEqual(
        (await rowsOf(suppliers)).map(({ cells }) => cells.open),
        [1, 0],
      );

      // An older version of the table comes back with the choices of today.
      const first = (
        await w.db.query(
          "SELECT id FROM revisions WHERE document_id=$1 AND parent_revision_id IS NULL",
          [orders],
        )
      ).rows[0].id;
      const now = await head(orders);
      const back = await send(
        author,
        "POST",
        `/api/v1/documents/${orders}/restore`,
        {
          expectedRevisionId: now.headRevisionId,
          revisionId: first,
          summary: "Back",
        },
        { "If-Match": now.etag },
      );
      assert.ok([200, 201].includes(back.status), back.body);
      const restored = (await head(orders)).yaml;
      assert.match(restored, /Running/);
      assert.ok(!/- Open\b|\[Open/.test(restored), restored);
    },
  );

  await t.test("one table in the Trash, its workbook stays", async () => {
    ok({ ...(await trash(suppliers)), status: 200 });
    assert.deepEqual(
      (await tablesOf(book)).map(({ title }) => title),
      ["Orders", "Tools"],
    );
    const listed = ok(
      await send(author, "GET", "/api/v1/deleted-documents?limit=50"),
    );
    assert.ok(JSON.stringify(listed).includes(suppliers));
    // The names stay readable as text while it is away.
    assert.equal((await rowsOf(orders))[0].cells.sup?.[0]?.text, "North");
    const back = await bring(suppliers);
    assert.equal(back.status, 200, back.body);
    assert.deepEqual(
      (await tablesOf(book)).map(({ title }) => title),
      ["Orders", "Suppliers", "Tools"],
    );
    assert.equal((await rowsOf(suppliers)).length, 2);
  });

  await t.test("the workbook follows, then comes back without it", async () => {
    assert.ok([200, 204].includes((await trash(suppliers)).status));
    assert.ok([200, 204].includes((await trash(book)).status));
    const listed = JSON.stringify(
      ok(await send(author, "GET", "/api/v1/deleted-documents?limit=50")),
    );
    assert.ok(listed.includes(book));
    assert.ok(!listed.includes(suppliers), "goes under its workbook now");
    refused(await bring(suppliers), 404);
    assert.equal((await bring(book)).status, 200);
    assert.deepEqual(
      (await tablesOf(book)).map(({ title }) => title),
      ["Orders", "Tools"],
    );
    assert.equal((await bring(suppliers)).status, 200);
  });

  await t.test("the workbook moves while a table is in the Trash", async () => {
    assert.ok([200, 204].includes((await trash(suppliers)).status));
    const other = await w.restricted("Other", owner, [[author, "contributor"]]);
    const preview = ok(
      await send(owner, "POST", `/api/v1/documents/${book}/move-preview`, {
        destinationFolderId: other.id,
      }),
    );
    const moved = await send(
      owner,
      "POST",
      `/api/v1/documents/${book}/move`,
      {
        previewId: preview.id,
        destinationFolderId: other.id,
        expectedDestinationEtag: preview.destinationEtag,
        acknowledgeExposure: true,
        acknowledgeLockout: true,
      },
      { "If-Match": await etagNow(book) },
    );
    assert.equal(moved.status, 200, moved.body);
    assert.equal((await bring(suppliers)).status, 200);
    const rows = (
      await w.db.query(
        "SELECT DISTINCT folder_id FROM documents WHERE id=ANY($1::uuid[])",
        [[book, orders, suppliers]],
      )
    ).rows;
    assert.deepEqual(rows, [{ folder_id: other.id }]);
    refused(
      await send(stranger, "GET", `/api/v1/documents/${book}/tables`),
      404,
    );
  });

  await t.test(
    "the purge takes a table alone, then the whole workbook",
    async () => {
      const operator = await w.employee("Operator");
      // Test data only: the grant's own history guard is not what is tested here.
      await w.db.query("SET session_replication_role = replica");
      await w.db.query(
        "UPDATE subjects SET atlas_administrator=true WHERE id=$1",
        [operator.actor.id],
      );
      await w.db.query("SET session_replication_role = origin");
      const now = new Date(Date.now() + 60 * 86_400_000).toISOString();
      const purge = (options) =>
        runTrashPurge({
          client: w.db,
          actorId: operator.actor.id,
          purgeAfterDays: 30,
          now,
          ...options,
        });
      // What the steps above left in the Trash goes first.
      const old = await purge({});
      await purge({ apply: true, expectPlan: old.planDigest });
      const purged = async (ids) => {
        const due = await purge({});
        assert.deepEqual(due.entries.map(({ id }) => id).sort(), ids.sort());
        const done = await purge({ apply: true, expectPlan: due.planDigest });
        assert.deepEqual(done.counts, {
          due: ids.length,
          purged: ids.length,
          skipped: 0,
          failed: 0,
        });
      };
      const left = (ids) =>
        count("SELECT count(*) FROM documents WHERE id=ANY($1::uuid[])", [ids]);
      assert.ok([200, 204].includes((await trash(suppliers)).status));
      await purged([suppliers]);
      assert.equal(await left([book, orders, suppliers]), 2);
      assert.equal(
        await count("SELECT count(*) FROM table_stores WHERE document_id=$1", [
          suppliers,
        ]),
        0,
      );
      // The names stay as text where the table was linked.
      assert.equal((await rowsOf(orders))[0].cells.sup?.[0]?.text, "North");
      const tables = (await tablesOf(book)).map(({ id }) => id);
      assert.ok([200, 204].includes((await trash(tables[1])).status));
      assert.ok([200, 204].includes((await trash(book)).status));
      await purged([book]);
      assert.equal(await left([book, ...tables]), 0);
    },
  );
});
