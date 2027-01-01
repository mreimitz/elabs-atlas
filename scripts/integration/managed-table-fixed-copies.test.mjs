/**
 * DG-593: the fixed copies of tables a published document shows (a chart, a
 * document, a story, a whiteboard), on its own database. The parent here is a
 * diagram, because no kind takes them yet: this suite calls the functions the
 * way the review services will, in a transaction, for a request that waits.
 * Each publication shows its own copies, one a view of a table; a copy holds
 * only what was asked for, as what it is read as, and never a private answer;
 * a row deleted or erased in the table leaves every copy at once; a request
 * that waits or was declined shows nothing.
 *
 * Run: node scripts/test-managed-db.mjs --suite managed-table-fixed-copies
 */
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";
import { MCP_PATH } from "../../server/managed/routes/mcp.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createServiceContext } from "../../server/managed/service-context.mjs";
import { fixedCopyOf } from "../../server/managed/table-published.mjs";
import { createTableRowServices } from "../../server/managed/table-row-services.mjs";
import { deleteRows } from "../../server/managed/table-rows.mjs";
import { writeTableRowsDump } from "../../server/managed/table-rows-dump.mjs";
import { runTrashPurge } from "../../server/managed/trash-purge.mjs";
import { applyTableRowsDump } from "../restore-table-rows.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import { personalFolders } from "./personal-folders.mjs";
import { call, templateWorld } from "./template-versions-fixture.mjs";

const definition = (title, one, columns) =>
  `table: 1
title: ${title}
one: ${one}
columns:
${columns.map((column) => `  - { ${column} }`).join("\n")}
views:
  - { id: all, name: All, kind: grid }
`;
const suppliersText = (title) =>
  definition(title, "supplier", [
    "key: name, label: Name, type: text",
    "key: phone, label: Phone, type: text",
    "key: rate, label: Day rate, type: number",
  ]);
const ordersText = (title, suppliers) =>
  definition(title, "order", [
    "key: no, label: Order, type: text",
    "key: days, label: Days, type: number",
    `key: sup, label: Supplier, type: link, table: ws/${suppliers}`,
    "key: rate, label: Rate, type: lookup, via: sup, column: rate",
  ]);
const diagramText = (title) =>
  `diagram: "1"\ntitle: ${title}\nkind: architecture\nnodes:\n  - id: a\n  - id: b\nflows:\n  - a -> b\n`;

test("DG-593 the fixed copies of tables a published document shows", async (t) => {
  const w = await templateWorld(t, {
    services: {
      apiKeyPepper: Buffer.alloc(32, 9).toString("base64url"),
      mcpEnabled: true,
    },
  });
  const { author, owner, stranger } = w;
  const erin = await w.employee("Erin", [w.adminGroup]);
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
  const personal = (
    await personalFolders(folders, {
      actor: author.actor,
      requestId: randomUUID(),
    })
  ).children["personal-documents"].id;
  const context = createServiceContext({
    store: w.store,
    tenantId,
    clock: Date.now,
    administratorEvidence: w.administratorEvidence,
  });
  const { publishing } = createTableRowServices({
    context,
    store: w.store,
    tenantId,
    clock: Date.now,
    administratorEvidence: w.administratorEvidence,
    directory: w.directory,
  });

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
  const create = async (kind, title, yaml, folderId) =>
    ok(
      await send(author, "POST", "/api/v1/documents", {
        folderId,
        title,
        kind,
        yaml,
        schemaVersion: "1",
        dependencySelections: [],
      }),
      201,
    ).id;
  const table = (title, yaml = suppliersText(title)) =>
    create("table", title, yaml, personal);
  const parent = (title, folderId = w.brand.id) =>
    create("diagram", title, diagramText(title), folderId);
  const rowsPath = (id) => `/api/v1/tables/${id}/rows`;
  const add = async (id, rows) =>
    ok(
      await send(author, "POST", rowsPath(id), {
        rows: rows.map((cells) => ({ cells })),
      }),
      201,
    ).rows.map((row) => row.id);
  const rowOf = async (id, rowId) =>
    ok(await send(author, "GET", rowsPath(id))).rows.find(
      (row) => row.id === rowId,
    );
  const change = async (id, rowId, cells) =>
    ok(
      await send(author, "PATCH", rowsPath(id), {
        rows: [{ rowId, version: (await rowOf(id, rowId)).version, cells }],
      }),
    );
  const erase = (id, rowId) =>
    w.db.query(
      "SELECT public.erase_table_rows((SELECT id FROM table_stores WHERE document_id=$1 AND kind='table'), ARRAY[$2]::uuid[], $3)",
      [id, rowId, author.actor.id],
    );

  /** Takes copies as a submission will: in one transaction, as `who`. */
  const take = (who, copies) =>
    w.store.transaction(async (tx) => {
      const state = await context.authenticate(tx, who.actor);
      const done = [];
      for (const copy of copies)
        done.push(await publishing.takeFixedCopy(tx, who.actor, state, copy));
      return done;
    });
  const find = (publicationId, sourceDocumentId, view, tenant = tenantId) =>
    w.store.read((tx) =>
      fixedCopyOf(tx, {
        publicationId,
        sourceDocumentId,
        view,
        tenantId: tenant,
      }),
    );
  /** The cells a store holds, exactly as stored. */
  const stored = async (storeId) =>
    (
      await w.db.query(
        "SELECT cells FROM table_rows WHERE store_id=$1 ORDER BY position, id",
        [storeId],
      )
    ).rows.map(({ cells }) => cells);
  /** The rows a publication shows of a table. */
  const shows = async (publicationId, source, view) =>
    stored((await find(publicationId, source, view)).storeId);
  const copiesOf = async (proposalId) =>
    (
      await w.db.query(
        "SELECT count(*)::int AS n FROM table_stores WHERE proposal_id=$1",
        [proposalId],
      )
    ).rows[0].n;
  const counted = async (storeId) => {
    const { rows } = await w.db.query(
      `SELECT s.row_count::int AS said, s.bytes::int AS bytes,
              (SELECT count(*)::int FROM table_rows r WHERE r.store_id=s.id) AS n,
              (SELECT COALESCE(sum(octet_length(r.cells::text)), 0)::int FROM table_rows r WHERE r.store_id=s.id) AS size
         FROM table_stores s WHERE s.id=$1`,
      [storeId],
    );
    assert.equal(rows[0].said, rows[0].n);
    assert.equal(rows[0].bytes, rows[0].size);
    return rows[0].n;
  };
  /** A request for `id` with the copies `asked`, waiting. */
  const request = async (id, asked) => {
    const proposal = await w.propose(author, id);
    const taken = await take(
      author,
      asked.map((copy) => ({
        shownIn: id,
        proposalId: proposal.id,
        ...copy,
      })),
    );
    return { proposal, taken };
  };
  /** Publishes `id` with the copies `asked`: `{ publicationId, taken }`. */
  const publish = async (id, asked) => {
    const { proposal, taken } = await request(id, asked);
    const res = await w.approve(owner, proposal);
    assert.equal(res.status, 201, res.body);
    return { publicationId: (await w.record(id)).publicationId, taken };
  };
  const decide = async (who, proposal, decision) => {
    const path = `/api/v1/proposals/${proposal.id}`;
    const { headers } = await send(who, "GET", path);
    ok(
      await send(
        who,
        "POST",
        `${path}/decision`,
        { decision, comment: "Not now" },
        { "If-Match": headers.etag },
      ),
    );
  };
  const refusedWith = (code) => (error) => {
    assert.ok(
      error.code === code ||
        JSON.stringify(error.storyProblems ?? null).includes(`"${code}"`),
      `${code}: ${error.code} ${error.message}`,
    );
    return true;
  };

  const remove = (id, rows) => send(author, "DELETE", rowsPath(id), { rows });
  /** What is left in the database of the stores `ids`, whole. */
  const leftOf = async (ids) =>
    Object.fromEntries(
      await Promise.all(
        [
          ["table_stores", "id"],
          ["table_rows", "store_id"],
          ["table_links", "store_id"],
          ["table_row_changes", "store_id"],
        ].map(async ([name, key]) => [
          name,
          (
            await w.db.query(
              `SELECT to_jsonb(x) AS row FROM ${name} x WHERE x.${key}=ANY($1::uuid[]) ORDER BY to_jsonb(x)::text`,
              [ids],
            )
          ).rows.map(({ row }) => row),
        ]),
      ),
    );
  const nothing = {
    table_stores: [],
    table_rows: [],
    table_links: [],
    table_row_changes: [],
  };
  const fixture = async (...statements) => {
    await w.db.query("BEGIN");
    try {
      await w.db.query("SET LOCAL session_replication_role = replica");
      for (const [sql, values] of statements) await w.db.query(sql, values);
      await w.db.query("COMMIT");
    } catch (error) {
      await w.db.query("ROLLBACK");
      throw error;
    }
  };
  const trash = async (who, id) => {
    const path = `/api/v1/documents/${id}`;
    const { headers } = await send(who, "GET", path);
    const res = await send(who, "DELETE", path, undefined, {
      "If-Match": headers.etag,
    });
    assert.ok([200, 204].includes(res.status), res.body);
  };
  /** Purges `id`, which is in the Trash, as if it had been there for months. */
  const purge = async (id) => {
    await fixture(
      [
        "UPDATE documents SET deleted_at='2024-01-01 00:00:00+00' WHERE id=$1",
        [id],
      ],
      [
        "UPDATE subjects SET atlas_administrator=true WHERE id=$1",
        [erin.actor.id],
      ],
    );
    const run = (options) =>
      runTrashPurge({
        client: w.db,
        actorId: erin.actor.id,
        purgeAfterDays: 30,
        now: "2024-03-01 00:00:00+00",
        ...options,
      });
    const plan = await run({});
    const done = await run({ apply: true, expectPlan: plan.planDigest });
    assert.deepEqual(
      done.entries.map((entry) => [entry.id, entry.result]),
      [[id, "purged"]],
    );
  };
  /** The lines of a dump of every table's rows. */
  const dumped = async () => {
    const lines = [];
    await w.store.read((tx) =>
      writeTableRowsDump(tx, {
        tenantId,
        takenAt: Date.now(),
        emit: (text) => {
          lines.push(text.trimEnd());
        },
      }),
    );
    return lines;
  };
  const restoreDump = async (lines, documentIds) => {
    await w.db.query("BEGIN");
    try {
      const report = await applyTableRowsDump(w.db, {
        lines: (async function* () {
          yield* lines;
        })(),
        tenantId,
        documentIds: new Set(documentIds),
      });
      await w.db.query("COMMIT");
      return report;
    } catch (error) {
      await w.db.query("ROLLBACK");
      throw error;
    }
  };

  await t.test("two tables in one document, each its own copy", async () => {
    const first = await table("First list");
    const second = await table("Second list");
    await add(first, [{ name: "North", phone: "555-1001", rate: 10 }]);
    await add(second, [{ name: "South", phone: "555-1002", rate: 20 }]);
    const id = await parent("Two tables");
    const { publicationId, taken } = await publish(id, [
      { sourceDocumentId: first, columns: ["name", "rate"] },
      { sourceDocumentId: second, columns: ["name"] },
    ]);
    assert.notEqual(taken[0].storeId, taken[1].storeId);
    assert.deepEqual(
      taken.map(({ rowCount, reads }) => ({ rowCount, reads })),
      [
        { rowCount: 1, reads: [first] },
        { rowCount: 1, reads: [second] },
      ],
    );
    const one = await find(publicationId, first);
    assert.equal(one.storeId, taken[0].storeId);
    assert.deepEqual(one.table, {
      title: "First list",
      columns: [
        { key: "name", label: "Name", type: "text" },
        { key: "rate", label: "Day rate", type: "number" },
      ],
      views: [],
    });
    assert.ok(Math.abs(Date.now() - Date.parse(one.asOf)) < 600_000);
    assert.deepEqual(await shows(publicationId, first), [
      { name: "North", rate: 10 },
    ]);
    assert.deepEqual(await shows(publicationId, second), [{ name: "South" }]);
    // A column that was not asked for is nowhere in what is stored.
    const { rows } = await w.db.query(
      "SELECT shown_columns::text || COALESCE((SELECT string_agg(r.cells::text, '') FROM table_rows r WHERE r.store_id=s.id), '') AS all FROM table_stores s WHERE s.id=ANY($1)",
      [taken.map(({ storeId }) => storeId)],
    );
    for (const { all } of rows) assert.doesNotMatch(all, /phone|555-/i);
    // Another tenant finds nothing, and a table it does not show is none.
    assert.equal(await find(publicationId, first, null, randomUUID()), null);
    assert.equal(await find(publicationId, randomUUID()), null);
  });

  await t.test("a column that was not asked for is not stored", async () => {
    const staff = await table(
      "Staff",
      definition("Staff", "person", [
        "key: name, label: Name, type: text",
        "key: salary, label: Yearly pay, type: number",
        "key: remark, label: Internal remark, type: text",
        `key: twice, label: Twice, type: formula, formula: "{salary} * 2"`,
      ]),
    );
    await add(staff, [{ name: "Ada", salary: 71234, remark: "Leaves soon" }]);
    const { publicationId, taken } = await publish(await parent("Shown part"), [
      { sourceDocumentId: staff, columns: ["name"] },
      { sourceDocumentId: staff, view: "worked", columns: ["name", "twice"] },
    ]);
    const answers = [
      await find(publicationId, staff),
      await find(publicationId, staff, "worked"),
    ];
    assert.deepEqual(
      answers.map((answer) => answer.table.columns),
      [
        [{ key: "name", label: "Name", type: "text" }],
        [
          { key: "name", label: "Name", type: "text" },
          { key: "twice", label: "Twice", type: "number" },
        ],
      ],
    );
    assert.deepEqual(await shows(publicationId, staff), [{ name: "Ada" }]);
    assert.deepEqual(await shows(publicationId, staff, "worked"), [
      { name: "Ada", twice: 142468 },
    ]);
    // Everything the database keeps of them, not only what is answered: no
    // value, no key, no label, and not the formula that names the column.
    const left = await leftOf(taken.map(({ storeId }) => storeId));
    assert.equal(left.table_stores.length, 2);
    assert.equal(left.table_rows.length, 2);
    assert.deepEqual(left.table_links, []);
    assert.deepEqual(left.table_row_changes, []);
    assert.doesNotMatch(
      JSON.stringify([left, answers]),
      /salary|71234|Yearly pay|remark|Leaves soon/i,
    );
    assert.doesNotMatch(
      JSON.stringify(
        left.table_stores.find((store) => store.source_view === null),
      ),
      /twice/i,
    );
  });

  await t.test("two views of one table are two copies", async () => {
    const suppliers = await table("Rates");
    await add(suppliers, [{ name: "North", rate: 1450 }]);
    const orders = await table("Orders", ordersText("Orders", suppliers));
    const [a, b, c] = await add(orders, [
      { no: "A1", days: 2, sup: "North" },
      { no: "A2", days: 3, sup: "North" },
      { no: "A3", days: 4, sup: "North" },
    ]);
    const id = await parent("Two views");
    const short = {
      sourceDocumentId: orders,
      view: "short",
      columns: ["no", "days"],
      rowIds: [a, b],
    };
    const priced = {
      sourceDocumentId: orders,
      view: "priced",
      columns: ["no", "rate"],
      rowIds: [c, b],
    };
    const whole = { sourceDocumentId: orders, columns: ["no"] };
    const { proposal, taken } = await request(id, [short, priced, whole]);
    assert.equal(new Set(taken.map(({ storeId }) => storeId)).size, 3);
    // A value another table works out is a plain value here, and it is named.
    assert.deepEqual(
      taken.map(({ reads }) => [...reads].sort()),
      [[orders], [orders, suppliers].sort(), [orders]],
    );
    // The same view twice, and the table without a view twice.
    for (const copy of [short, whole])
      await assert.rejects(
        take(author, [{ shownIn: id, proposalId: proposal.id, ...copy }]),
        refusedWith("copy-twice"),
      );
    // The database refuses them too, also two copies without a view.
    for (const { storeId } of [taken[0], taken[2]])
      await assert.rejects(
        w.db.query(
          `INSERT INTO table_stores(id, tenant_id, kind, shown_in, source_store_id, proposal_id, shown_columns, source_document_id, source_view)
             SELECT $2::uuid, tenant_id, kind, shown_in, source_store_id, proposal_id, shown_columns, source_document_id, source_view
               FROM table_stores WHERE id=$1`,
          [storeId, randomUUID()],
        ),
        (error) =>
          error.code === "23505" &&
          error.constraint === "table_stores_fixed_copy",
      );
    assert.equal(await copiesOf(proposal.id), 3);
    assert.equal((await w.approve(owner, proposal)).status, 201);
    const { publicationId } = await w.record(id);
    // Each holds its own rows and columns, and nothing of the other.
    assert.deepEqual(await shows(publicationId, orders, "short"), [
      { no: "A1", days: 2 },
      { no: "A2", days: 3 },
    ]);
    assert.deepEqual(await shows(publicationId, orders, "priced"), [
      { no: "A3", rate: 1450 },
      { no: "A2", rate: 1450 },
    ]);
    assert.deepEqual(await shows(publicationId, orders), [
      { no: "A1" },
      { no: "A2" },
      { no: "A3" },
    ]);
    assert.deepEqual(
      (await find(publicationId, orders, "priced")).table.columns.map(
        ({ key }) => key,
      ),
      ["no", "rate"],
    );
    assert.deepEqual(
      (await find(publicationId, orders, "priced")).table.views,
      [{ id: "priced" }],
    );
    assert.equal(await find(publicationId, orders, "other"), null);
    // A row deleted in the table leaves every copy.
    const { version } = await rowOf(orders, b);
    ok(
      await send(author, "DELETE", rowsPath(orders), {
        rows: [{ rowId: b, version }],
      }),
    );
    assert.deepEqual(await shows(publicationId, orders, "short"), [
      { no: "A1", days: 2 },
    ]);
    assert.deepEqual(await shows(publicationId, orders, "priced"), [
      { no: "A3", rate: 1450 },
    ]);
    assert.deepEqual(await shows(publicationId, orders), [
      { no: "A1" },
      { no: "A3" },
    ]);
  });

  await t.test("given rows keep the order they are given in", async () => {
    const source = await table("In order");
    const ids = await add(
      source,
      ["One", "Two", "Three"].map((name) => ({ name })),
    );
    const [one, two, three] = ids;
    const { publicationId, taken } = await publish(
      await parent("Ordered"),
      [
        { view: "own", rowIds: null },
        { view: "reverse", rowIds: [three, two, one] },
        // Twice counts once, at its first place; a row that is gone is left out.
        { view: "twice", rowIds: [two, randomUUID(), one, two.toUpperCase()] },
      ].map((copy) => ({
        ...copy,
        sourceDocumentId: source,
        columns: ["name"],
      })),
    );
    assert.deepEqual(
      taken.map(({ rowCount }) => rowCount),
      [3, 3, 2],
    );
    const names = async (view) =>
      (await shows(publicationId, source, view)).map(({ name }) => name);
    assert.deepEqual(await names("own"), ["One", "Two", "Three"]);
    assert.deepEqual(await names("reverse"), ["Three", "Two", "One"]);
    assert.deepEqual(await names("twice"), ["Two", "One"]);
  });

  await t.test("what cannot be copied is refused, whole", async () => {
    const source = await table("Refusals");
    await add(source, [{ name: "One" }]);
    const id = await parent("Refused");
    const proposal = await w.propose(author, id);
    const copy = { shownIn: id, proposalId: proposal.id };
    const good = { ...copy, sourceDocumentId: source, columns: ["name"] };
    await assert.rejects(
      take(author, [{ ...good, columns: ["name", "nothing"] }]),
      refusedWith("unknown-column"),
    );
    await assert.rejects(
      take(author, [{ ...good, columns: [] }]),
      refusedWith("no-columns"),
    );
    await assert.rejects(
      take(author, [{ ...good, columns: [{ key: "name", type: "check" }] }]),
      refusedWith("bad-column-type"),
    );
    for (const columns of [
      [
        { key: "name", type: "text" },
        { key: "name", type: "number" },
      ],
      ["name", { key: "name", type: "text" }],
    ])
      await assert.rejects(
        take(author, [{ ...good, columns }]),
        refusedWith("column-twice"),
      );
    // Who may not read the table takes nothing, and is told no more.
    await assert.rejects(take(stranger, [good]), refusedWith("not-found"));
    await assert.rejects(
      take(author, [{ ...good, sourceDocumentId: randomUUID() }]),
      refusedWith("not-found"),
    );
    // The first copy goes back with the refusal of the second.
    await assert.rejects(take(author, [good, good]), refusedWith("copy-twice"));
    assert.equal(await copiesOf(proposal.id), 0);
  });

  await t.test("a column is kept as what it is read as", async () => {
    const firms = await table(
      "Dated firms",
      definition("Dated firms", "firm", [
        "key: name, label: Name, type: text",
        "key: rate, label: Rate, type: number",
        "key: since, label: Since, type: date",
      ]),
    );
    await add(firms, [
      { name: "North", rate: 10, since: "2026-03-01" },
      { name: "South", rate: 20, since: "2026-04-02" },
    ]);
    const jobs = await table(
      "Jobs",
      definition("Jobs", "job", [
        "key: no, label: Job, type: text",
        "key: cost, label: Cost, type: number",
        "key: owner, label: Owner, type: person",
        "key: note, label: Note, type: text",
        "key: paid, label: Paid, type: check",
        `key: sup, label: Firms, type: link, table: ws/${firms}, many: true`,
        "key: rate, label: Rate, type: lookup, via: sup, column: rate",
        "key: since, label: Since, type: lookup, via: sup, column: since",
        `key: mixed, label: Mixed, type: formula, formula: 'IF({cost}=0,"n/a",10/{cost})'`,
        `key: done, label: Done, type: formula, formula: "{paid}"`,
        `key: who, label: Who, type: formula, formula: "{owner}"`,
        `key: says, label: Says, type: formula, formula: '{owner} & " - " & {no}'`,
      ]),
    );
    const known = author.actor.id;
    const unknown = randomUUID();
    await add(jobs, [
      {
        no: "J1",
        cost: 0,
        owner: known,
        note: known,
        paid: true,
        sup: ["North"],
      },
      {
        no: "J2",
        cost: 4,
        owner: unknown,
        note: unknown,
        paid: false,
        sup: ["North", "South"],
      },
    ]);
    const as = (type, ...keys) => keys.map((key) => ({ key, type }));
    const asked = {
      number: as("number", "mixed", "rate", "no"),
      text: as("text", "mixed", "rate", "done"),
      date: as("date", "since", "cost", "rate"),
      plain: ["mixed", "rate", "since", "done", "cost"],
      people: as("text", "who", "says", "owner", "note"),
      plainPeople: ["who", "says", "owner", "note"],
    };
    const { publicationId } = await publish(
      await parent("Read as"),
      Object.entries(asked).map(([view, columns]) => ({
        sourceDocumentId: jobs,
        view,
        columns,
      })),
    );
    const types = async (view) =>
      Object.fromEntries(
        (await find(publicationId, jobs, view)).table.columns.map((column) => {
          // Stored as jsonb, which keeps no order of keys.
          assert.deepEqual(Object.keys(column).sort(), [
            "key",
            "label",
            "type",
          ]);
          return [column.key, column.type];
        }),
      );
    const is = async (view, columns, cells) => {
      assert.deepEqual(await types(view), columns, view);
      assert.deepEqual(await shows(publicationId, jobs, view), cells, view);
    };
    // One number, or a list of one; "n/a", several and a text are empty, and
    // a column in which nothing fits is an empty one.
    await is("number", { mixed: "number", rate: "number", no: "number" }, [
      { rate: 10 },
      { mixed: 2.5 },
    ]);
    await is("text", { mixed: "text", rate: "text", done: "text" }, [
      { mixed: "n/a", rate: "10", done: "Yes" },
      { mixed: "2.5", rate: "10; 20", done: "No" },
    ]);
    // A stored number read as a date stays the number it is.
    await is("date", { since: "text", cost: "number", rate: "text" }, [
      { since: "2026-03-01", cost: 0, rate: "10" },
      { since: "2026-03-01; 2026-04-02", cost: 4, rate: "10; 20" },
    ]);
    await is(
      "plain",
      {
        mixed: "text",
        rate: "text",
        since: "text",
        done: "check",
        cost: "number",
      },
      [
        { mixed: "n/a", rate: "10", since: "2026-03-01", done: true, cost: 0 },
        {
          mixed: "2.5",
          rate: "10; 20",
          since: "2026-03-01; 2026-04-02",
          done: false,
          cost: 4,
        },
      ],
    );
    // A person answered unchanged is a name, one of nobody here is nothing. A
    // text joined with one is empty for everybody: it was made from the id. A
    // person column keeps the id, and what someone typed is never touched.
    for (const view of ["people", "plainPeople"])
      await is(
        view,
        { who: "text", says: "text", owner: "person", note: "text" },
        [
          { who: "Author", owner: known, note: known },
          { owner: unknown, note: unknown },
        ],
      );
  });

  await t.test("nothing made from a person's id is in a copy", async () => {
    const teams = await table(
      "Teams",
      definition("Teams", "team", [
        "key: lead, label: Lead, type: person",
        "key: size, label: Size, type: number",
        `key: called, label: Called, type: formula, formula: "{lead}"`,
        `key: cut, label: Cut, type: formula, formula: "LEFT({lead},8)"`,
        `key: digits, label: Digits, type: formula, formula: 'FIND("-",{lead})'`,
        `key: long, label: Long, type: formula, formula: "LEN({lead})"`,
        `key: open, label: Open, type: formula, formula: 'IF(ISBLANK({lead}),"Open",{lead})'`,
        `key: mine, label: Mine, type: formula, formula: 'IF({lead}="Author",1,0)'`,
        "key: note, label: Note, type: text",
      ]),
    );
    const known = author.actor.id;
    const unknown = randomUUID();
    const joined = `see ${known}`;
    const [first, second, third] = await add(teams, [
      { lead: known, size: 1, note: known },
      { lead: unknown, size: 2, note: joined },
      { size: 3, note: unknown },
    ]);
    // Rows named by a text cut from an id, in a table of its own.
    const codes = await table(
      "Codes",
      definition("Codes", "code", [
        "key: lead, label: Lead, type: person",
        `key: code, label: Code, type: formula, formula: "LEFT({lead},8)"`,
      ]),
    );
    const [code] = await add(codes, [{ lead: known }]);
    // Rows named by a formula that is the person: no plain column names them.
    const leads = await table(
      "Leads",
      definition("Leads", "lead", [
        "key: lead, label: Lead, type: person",
        `key: called, label: Called, type: formula, formula: "{lead}"`,
      ]),
    );
    const [knownLead, unknownLead] = await add(leads, [
      { lead: known },
      { lead: unknown },
    ]);
    const jobs = await table(
      "Team jobs",
      definition("Team jobs", "job", [
        "key: no, label: Job, type: text",
        `key: team, label: Team, type: link, table: ws/${teams}`,
        `key: code, label: Code, type: link, table: ws/${codes}`,
        `key: who, label: Who, type: link, table: ws/${leads}`,
        "key: lead, label: Lead, type: lookup, via: team, column: lead",
        "key: called, label: Called, type: lookup, via: team, column: called",
        "key: cut, label: Cut, type: lookup, via: team, column: cut",
        "key: open, label: Open, type: lookup, via: team, column: open",
        `key: again, label: Again, type: formula, formula: 'UPPER({called})'`,
        `key: both, label: Both, type: formula, formula: '{no} & {size}'`,
        "key: size, label: Size, type: lookup, via: team, column: size",
      ]),
    );
    await add(jobs, [
      {
        no: "J1",
        team: [{ id: first }],
        code: [{ id: code }],
        who: [{ id: knownLead }],
      },
      { no: "J2", team: [{ id: second }], who: [{ id: unknownLead }] },
      { no: "J3", team: [{ id: third }] },
    ]);
    const all = (type, ...keys) =>
      type ? keys.map((key) => ({ key, type })) : keys;
    const ofTeams = "called cut digits long open mine note".split(" ");
    const ofJobs = "no team code who lead called cut open again both".split(
      " ",
    );
    const { publicationId, taken } = await publish(await parent("People"), [
      { sourceDocumentId: teams, columns: all(null, ...ofTeams) },
      {
        sourceDocumentId: teams,
        view: "text",
        columns: all("text", ...ofTeams),
      },
      {
        sourceDocumentId: teams,
        view: "number",
        columns: all("number", "cut", "digits", "long", "called"),
      },
      { sourceDocumentId: jobs, columns: all(null, ...ofJobs) },
      { sourceDocumentId: jobs, view: "text", columns: all("text", ...ofJobs) },
    ]);
    for (const [view, long] of [
      [null, known.length],
      ["text", `${known.length}`],
    ])
      assert.deepEqual(await shows(publicationId, teams, view), [
        { called: "Author", long, open: "Author", note: known },
        { long, note: joined },
        { long: view ? "0" : 0, open: "Open", note: unknown },
      ]);
    assert.deepEqual(await shows(publicationId, teams, "number"), [
      { long: known.length },
      { long: unknown.length },
      { long: 0 },
    ]);
    // A team is named by its first plain column, the size; a lead by the
    // person, and somebody unknown here has no name.
    for (const view of [null, "text"])
      assert.deepEqual(await shows(publicationId, jobs, view), [
        {
          no: "J1",
          team: "1",
          who: "Author",
          lead: known,
          called: "Author",
          open: "Author",
          both: "J11",
        },
        { no: "J2", team: "2", lead: unknown, both: "J22" },
        { no: "J3", team: "3", open: "Open", both: "J33" },
      ]);
    // An empty column is still there, and the publisher is told why.
    const { table: shown } = await find(publicationId, teams, null);
    assert.deepEqual(
      shown.columns.map(({ key }) => key),
      ofTeams,
    );
    const says = (label, title) =>
      `${label} in ${title} uses a person in a way that cannot be published yet, so it is left empty.`;
    assert.deepEqual(
      taken.map(({ notes }) => notes.map(({ key }) => key)),
      [
        ["cut", "digits", "mine"],
        ["cut", "digits", "mine"],
        ["cut", "digits"],
        ["code", "cut", "again"],
        ["code", "cut", "again"],
      ],
    );
    assert.deepEqual(taken[0].notes[0], {
      key: "cut",
      label: "Cut",
      message: says("Cut", "Teams"),
    });
    assert.equal(taken[3].notes[2].message, says("Again", "Team jobs"));
    for (const { storeId, notes } of taken) {
      assert.doesNotMatch(
        JSON.stringify(notes),
        new RegExp(`${known}|${unknown}|Author`),
      );
      // The id is only where someone chose or typed it, no part of it anywhere.
      for (const cells of await stored(storeId))
        for (const [key, value] of Object.entries(cells))
          if (key !== "lead" && key !== "note")
            assert.doesNotMatch(
              `${value}`,
              new RegExp(`${known.slice(0, 8)}|${unknown.slice(0, 8)}`, "i"),
              key,
            );
    }
  });

  await t.test("a note never names a column marked only for us", async () => {
    const crew = await table(
      "Crew",
      definition("Crew", "member", [
        "key: lead, label: Lead, type: person",
        `key: cut, label: Unseen, internal: true, type: formula, formula: "LEFT({lead},8)"`,
      ]),
    );
    await add(crew, [{ lead: author.actor.id }]);
    const { publicationId, taken } = await publish(await parent("Unseen"), [
      { sourceDocumentId: crew, columns: ["cut"] },
      ...["number", "text"].map((type) => ({
        sourceDocumentId: crew,
        view: type,
        columns: [{ key: "cut", type }],
      })),
    ]);
    for (const { notes } of taken)
      assert.deepEqual(notes, [
        {
          message:
            "A column only for us in Crew uses a person in a way that cannot be published yet, so it is left empty.",
        },
      ]);
    // What the note went by is not part of the copy's own columns.
    const { table: shown } = await find(publicationId, crew, "number");
    assert.ok(!("internal" in shown.columns[0]));
  });

  await t.test("links without a row, and values that failed", async () => {
    const firms = await table("Firms that go");
    const [gone, taken] = await add(firms, [
      { name: "Gone", rate: 5 },
      { name: "Taken", rate: 6 },
    ]);
    const visits = await table(
      "Visits",
      definition("Visits", "visit", [
        "key: no, label: Visit, type: text",
        "key: days, label: Days, type: number",
        "key: lead, label: Lead, type: person",
        `key: sup, label: Firm, type: link, table: ws/${firms}`,
        "key: rate, label: Rate, type: lookup, via: sup, column: rate",
        `key: part, label: Part, type: formula, formula: "1 / {days}"`,
      ]),
    );
    const lead = author.actor.id;
    await add(visits, [
      { no: "V1", days: 0, lead, sup: "Gone" },
      { no: "V2", days: 2, sup: "Nobody" },
      { no: "V3", sup: [{ id: taken }] },
    ]);
    for (const rowId of [gone, taken]) {
      const { version } = await rowOf(firms, rowId);
      ok(
        await send(author, "DELETE", rowsPath(firms), {
          rows: [{ rowId, version }],
        }),
      );
    }
    const keys = ["no", "lead", "sup", "rate", "part"];
    const chart = ["text", "text", "text", "number", "number"];
    const { publicationId } = await publish(await parent("Loose ends"), [
      { sourceDocumentId: visits, columns: keys },
      {
        sourceDocumentId: visits,
        view: "chart",
        columns: keys.map((key, i) => ({ key, type: chart[i] })),
      },
    ]);
    for (const view of [null, "chart"]) {
      const { table: shown } = await find(publicationId, visits, view);
      assert.deepEqual(
        shown.columns.map(({ type }) => type),
        ["text", "person", "text", "number", "number"],
      );
      // The name as it was typed, never one taken from a row that is gone; no
      // value of such a row either, and no error.
      assert.deepEqual(await shows(publicationId, visits, view), [
        { no: "V1", lead, sup: "Gone" },
        { no: "V2", sup: "Nobody", part: 0.5 },
        { no: "V3" },
      ]);
    }
    // The names of linked rows come from their table, so it is told as well.
    const { taken: copies } = await publish(await parent("Names only"), [
      { sourceDocumentId: visits, columns: ["no", "sup"] },
    ]);
    assert.deepEqual([...copies[0].reads].sort(), [visits, firms].sort());
  });

  await t.test("nothing of a table they cannot open is copied", async () => {
    const make = (title, yaml) => create("table", title, yaml, w.brand.id);
    const closed = await make("Undisclosed", suppliersText("Undisclosed"));
    await add(closed, [{ name: "Brightline", rate: 987654321 }]);
    const open = await make(
      "Open orders",
      definition("Open orders", "order", [
        "key: no, label: Order, type: text",
        `key: sup, label: Supplier, type: link, table: ws/${closed}`,
        "key: rate, label: Rate, type: lookup, via: sup, column: rate",
        `key: twice, label: Twice, type: formula, formula: "{rate} * 2"`,
      ]),
    );
    await add(open, [{ no: "A1", sup: "Brightline" }]);
    await w.store.transaction(
      async (tx) => {
        await tx.query(
          "INSERT INTO asset_grants (id,document_id,tenant_id,principal_type,object_id,role) VALUES ($1,$2,$3,'user',$4,'reader')",
          [randomUUID(), open, tenantId, stranger.actor.objectId],
        );
        await tx.query(
          "INSERT INTO asset_access (document_id,tenant_id,version) VALUES ($1,$2,2) ON CONFLICT (document_id) DO UPDATE SET version=asset_access.version+1, updated_at=clock_timestamp()",
          [open, tenantId],
        );
      },
      { policyMutation: true },
    );
    const id = await parent("Not all of it");
    const proposal = await w.propose(author, id);
    const copy = {
      shownIn: id,
      proposalId: proposal.id,
      sourceDocumentId: open,
    };
    const secret = new RegExp(
      `Undisclosed|Brightline|987654321|1975308642|${closed}`,
    );
    for (const key of ["sup", "rate", "twice"])
      for (const column of [
        key,
        { key, type: "text" },
        { key, type: "number" },
      ])
        await assert.rejects(
          take(stranger, [{ ...copy, columns: ["no", column] }]),
          (error) => {
            refusedWith("column-not-readable")(error);
            assert.doesNotMatch(
              `${error.message} ${JSON.stringify(error)} ${JSON.stringify(error.storyProblems)}`,
              secret,
            );
            return true;
          },
        );
    assert.equal(await copiesOf(proposal.id), 0);
    // The rest of that table they may take, and it tells nothing of the other.
    const [{ storeId, reads }] = await take(stranger, [
      { ...copy, columns: ["no"] },
    ]);
    assert.deepEqual(reads, [open]);
    assert.deepEqual(await stored(storeId), [{ no: "A1" }]);
    const { rows } = await w.db.query(
      "SELECT s.shown_columns::text || r.cells::text AS all FROM table_stores s JOIN table_rows r ON r.store_id=s.id WHERE s.id=$1",
      [storeId],
    );
    assert.doesNotMatch(rows[0].all, secret);
  });

  await t.test("private answers are in no copy", async () => {
    const source = await table("Answers");
    const [mine] = await add(source, [{ name: "Private" }, { name: "Open" }]);
    await w.db.query("UPDATE table_rows SET private_answer=true WHERE id=$1", [
      mine,
    ]);
    const all = { sourceDocumentId: source, columns: ["name"] };
    const { publicationId } = await publish(await parent("Open answers"), [
      all,
    ]);
    assert.deepEqual(await shows(publicationId, source), [{ name: "Open" }]);
    // Asking for the row by its id does not bring it either.
    const named = await publish(await parent("Named answer"), [
      { ...all, rowIds: [mine] },
    ]);
    assert.equal(named.taken[0].rowCount, 0);
    assert.deepEqual(await shows(named.publicationId, source), []);
  });

  await t.test(
    "an earlier publication keeps its copy; a deleted and an erased row leave every one",
    async () => {
      const source = await table("Over time");
      const [kept, deleted, erased] = await add(source, [
        { name: "Kept", rate: 1 },
        { name: "Deleted", rate: 1 },
        { name: "Erased", rate: 1 },
      ]);
      const asked = [{ sourceDocumentId: source, columns: ["name", "rate"] }];
      const id = await parent("Two publications");
      const before = await publish(id, asked);
      await change(source, kept, { rate: 2 });
      await w.save(author, id, diagramText("Second version"));
      const after = await publish(id, asked);
      assert.notEqual(before.publicationId, after.publicationId);
      assert.notEqual(before.taken[0].storeId, after.taken[0].storeId);
      const both = async () => [
        await shows(before.publicationId, source),
        await shows(after.publicationId, source),
      ];
      const row = (name, rate) => ({ name, rate });
      assert.deepEqual(await both(), [
        [row("Kept", 1), row("Deleted", 1), row("Erased", 1)],
        [row("Kept", 2), row("Deleted", 1), row("Erased", 1)],
      ]);

      const { version } = await rowOf(source, deleted);
      ok(
        await send(author, "DELETE", rowsPath(source), {
          rows: [{ rowId: deleted, version }],
        }),
      );
      assert.deepEqual(await both(), [
        [row("Kept", 1), row("Erased", 1)],
        [row("Kept", 2), row("Erased", 1)],
      ]);
      await erase(source, erased);
      assert.deepEqual(await both(), [[row("Kept", 1)], [row("Kept", 2)]]);
      for (const { taken } of [before, after])
        assert.equal(await counted(taken[0].storeId), 1);
    },
  );

  await t.test("a choice no row of the copy uses is not named", async () => {
    const source = await table(
      "Levels",
      definition("Levels", "firm", [
        "key: name, label: Name, type: text",
        "key: level, label: Level, type: choice, options: [Gold, Silver, Blocked]",
      ]),
    );
    const [, silver] = await add(source, [
      { name: "North", level: "Gold" },
      { name: "South", level: "Silver" },
      { name: "West", level: "Gold" },
    ]);
    const { publicationId } = await publish(await parent("Shows levels"), [
      { sourceDocumentId: source, columns: ["name", "level"] },
    ]);
    const options = async () =>
      (await find(publicationId, source)).table.columns.map(
        (column) => column.options,
      );
    assert.deepEqual(await options(), [undefined, ["Gold", "Silver"]]);
    ok(await remove(source, [{ rowId: silver, version: 1 }]));
    assert.deepEqual(await options(), [undefined, ["Gold"]]);
  });

  // Two transactions on two connections: the delete really waits for the one
  // that takes the copy, which commits only once the database says so. The
  // delete locks the table's store in a statement of its own. Without that one
  // it still waits, inside the statement that deletes: that goes on with what
  // it read before the copy was committed, does not know the copy, and leaves
  // the row in it. The wait is watched for less than the 2 s a statement may
  // wait for a lock, past which the delete ends as "busy" and shows neither. The
  // same lock covers what a published table shows of another one: that copy
  // is taken under the same store lock and found by the same statement.
  await t.test(
    "a row deleted while a copy is being taken is not in the copy",
    async () => {
      const source = await table("Deleted meanwhile");
      const [, gone] = await add(source, [{ name: "Kept" }, { name: "Gone" }]);
      const id = await parent("Taken meanwhile");
      const proposal = await w.propose(author, id);
      let copied, commit;
      const ready = new Promise((resolve) => (copied = resolve));
      const held = new Promise((resolve) => (commit = resolve));
      const taking = w.store.transaction(async (tx) => {
        const state = await context.authenticate(tx, author.actor);
        const { rows } = await tx.query("SELECT pg_backend_pid() AS pid");
        const { storeId } = await publishing.takeFixedCopy(
          tx,
          author.actor,
          state,
          {
            shownIn: id,
            proposalId: proposal.id,
            sourceDocumentId: source,
            columns: ["name"],
          },
        );
        copied({ pid: rows[0].pid, storeId });
        await held;
      });
      const { pid, storeId } = await Promise.race([ready, taking]);
      const deleting = remove(source, [{ rowId: gone, version: 1 }]);
      let waits = false;
      try {
        // Up to about 1.5 s; the pause only spaces the questions. What waits is
        // not asked for by its text, which the database keeps the start of only.
        for (let i = 0; i < 60 && !waits; i += 1) {
          const { rows } = await w.db.query(
            "SELECT 1 FROM pg_stat_activity WHERE $1::int=ANY(pg_blocking_pids(pid)) AND wait_event_type='Lock'",
            [pid],
          );
          waits = rows.length > 0;
          if (!waits) await new Promise((resolve) => setTimeout(resolve, 25));
        }
        assert.ok(waits, "the delete waits for the transaction with the copy");
      } finally {
        commit();
        await Promise.allSettled([taking, deleting]);
      }
      await taking;
      ok(await deleting);
      assert.equal(await rowOf(source, gone), undefined);
      assert.deepEqual(await stored(storeId), [{ name: "Kept" }]);
      assert.equal(await counted(storeId), 1);
    },
  );

  // Every way to delete rows ends in one of two functions, and both find the
  // copies by the table's own store, whatever they were taken for:
  // - `deleteRows` (table-rows.mjs), called by `remove` in
  //   table-row-services.mjs (DELETE /tables/{id}/rows and the table tool's
  //   write op delete) and by `restore` in table-history.mjs (a table taken
  //   back to an earlier moment, over HTTP and the tool). An import only adds
  //   and changes rows.
  // - `erase_table_rows` in the database, called by `eraseRows`.
  await t.test(
    "a deleted row leaves every copy at once, however it is deleted, and only a new publication brings it back",
    async () => {
      const source = await table("Deleted from");
      const names = ["One", "Two", "Three", "Four", "Five", "Six", "Seven"];
      const ids = Object.fromEntries(
        (
          await add(
            source,
            names.map((name) => ({ name })),
          )
        ).map((id, i) => [names[i], id]),
      );
      const { rows: stores } = await w.db.query(
        "SELECT id, change_seq::int AS seq FROM table_stores WHERE document_id=$1 AND kind='table'",
        [source],
      );
      [ids.Late] = await add(source, [{ name: "Late" }]);
      const id = await parent("Shows them");
      const asked = [null, "named"].map((view) => ({
        sourceDocumentId: source,
        view,
        columns: ["name"],
      }));
      const first = await publish(id, asked);
      const copies = first.taken.map(({ storeId }) => storeId);
      /** The names in each copy, read by `db`: the same in both. */
      const inCopies = async (db = w.db) => {
        const { rows } = await db.query(
          "SELECT store_id, cells->>'name' AS name FROM table_rows WHERE store_id=ANY($1::uuid[]) ORDER BY position, id",
          [copies],
        );
        const [a, b] = copies.map((copy) =>
          rows.filter((row) => row.store_id === copy).map((row) => row.name),
        );
        assert.deepEqual(a, b);
        return a;
      };
      const inTable = async () =>
        ok(await send(author, "GET", rowsPath(source)))
          .rows.map((row) => row.cells.name)
          .sort();
      const all = [...names, "Late"];
      assert.deepEqual(await inCopies(), all);

      // In the delete's own transaction: gone there already, and back with it.
      const undone = new Error("taken back");
      await assert.rejects(
        w.store.transaction(async (tx) => {
          await context.authenticate(tx, author.actor);
          const { deleted } = await deleteRows(tx, {
            storeId: stores[0].id,
            guard: {
              actorId: author.actor.id,
              epoch: tx.policyEpoch,
              credential: {
                kind: "session",
                id: author.actor.sessionId,
                version: author.actor.sessionVersion,
              },
            },
            rows: [{ id: ids.One }],
            via: "browser",
          });
          assert.equal(deleted, 1);
          assert.deepEqual(
            await inCopies(tx),
            all.filter((name) => name !== "One"),
          );
          throw undone;
        }),
        // The store answers any error of its caller as an outage and keeps it as the cause: a
        // failed check or statement above has another one, and shows here.
        (error) => {
          assert.equal(error.cause, undone);
          return true;
        },
      );
      assert.deepEqual(await inCopies(), all);

      // A refused delete takes nothing, not even the rows it could have.
      assert.equal(
        (
          await remove(source, [
            { rowId: ids.One, version: 1 },
            { rowId: ids.Two, version: 9 },
          ])
        ).status,
        409,
      );
      assert.deepEqual(await inCopies(), all);

      // One row, then many.
      ok(await remove(source, [{ rowId: ids.One, version: 1 }]));
      assert.deepEqual(await inCopies(), all.slice(1));
      ok(
        await remove(
          source,
          ["Two", "Three"].map((name) => ({ rowId: ids[name], version: 1 })),
        ),
      );
      assert.deepEqual(await inCopies(), all.slice(3));

      // An assistant, with a trial run first.
      const { secret } = ok(
        await send(author, "POST", "/api/v1/me/api-keys", {
          name: "copies",
          validity: "7d",
        }),
        201,
      );
      const tool = async (args) => {
        const body = JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "table", arguments: args },
        });
        const { result } = ok(
          await call(w.port, MCP_PATH, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${secret}`,
              "Content-Type": "application/json",
              Accept: "application/json, text/event-stream",
              "Content-Length": String(Buffer.byteLength(body)),
              "Atlas-Tool-Groups": "tables",
            },
            body,
          }),
        );
        assert.notEqual(result.isError, true, result.content[0].text);
      };
      const write = {
        verb: "write",
        table: source,
        operations: [{ op: "delete", rowId: ids.Four }],
      };
      await tool({ ...write, dryRun: true });
      assert.deepEqual(await inCopies(), all.slice(3));
      await tool(write);
      assert.deepEqual(await inCopies(), all.slice(4));

      // Undoing a delete brings the row back to the table, not to a copy.
      ok(
        await send(author, "POST", `${rowsPath(source)}/undelete`, {
          ids: [ids.Four, ids.Two],
        }),
      );
      assert.deepEqual(
        await inTable(),
        ["Two", "Four", "Five", "Six", "Seven", "Late"].sort(),
      );
      assert.deepEqual(await inCopies(), all.slice(4));

      // Taking the table back deletes the row added since, also from the
      // copies, and brings the deleted ones back to the table alone.
      ok(
        await send(author, "POST", `/api/v1/tables/${source}/restore`, {
          scope: "table",
          seq: stores[0].seq,
        }),
      );
      assert.deepEqual(await inTable(), [...names].sort());
      assert.deepEqual(await inCopies(), ["Five", "Six", "Seven"]);

      await erase(source, ids.Five);
      assert.deepEqual(await inCopies(), ["Six", "Seven"]);
      for (const copy of copies) assert.equal(await counted(copy), 2);

      // What is published next shows the table as it is now.
      await w.save(author, id, diagramText("Shows them again"));
      const next = await publish(id, asked);
      assert.deepEqual(
        (await shows(next.publicationId, source))
          .map(({ name }) => name)
          .sort(),
        names.filter((name) => name !== "Five").sort(),
      );
      assert.deepEqual(await inCopies(), ["Six", "Seven"]);

      // The table deleted for good: the publications keep what they show, and
      // a row deleted or erased before stays away.
      ok(
        await remove(source, [
          {
            rowId: ids.Six,
            version: (await rowOf(source, ids.Six)).version,
          },
        ]),
      );
      await w.save(author, id, diagramText("Asked for once more"));
      const waiting = await request(id, asked);
      const later = [...next.taken, ...waiting.taken].map(
        ({ storeId }) => storeId,
      );
      await trash(author, source);
      await purge(source);
      assert.deepEqual(await leftOf([stores[0].id]), nothing);
      assert.deepEqual(await inCopies(), ["Seven"]);
      const remaining = names.filter((name) => !["Five", "Six"].includes(name));
      for (const copy of later)
        assert.deepEqual(
          (await stored(copy)).map(({ name }) => name).sort(),
          [...remaining].sort(),
        );
      assert.equal(
        (await find(next.publicationId, source)).storeId,
        next.taken[0].storeId,
      );

      // Without the table, a request taken back still takes its copies along,
      // and the published ones go with the document: they stay while it is in
      // the Trash, from where it can come back, and leave when it is purged.
      await decide(author, waiting.proposal, "withdraw");
      assert.equal(await copiesOf(waiting.proposal.id), 0);
      const published = [...copies, ...later.slice(0, 2)];
      const whole = await leftOf(published);
      assert.equal(whole.table_stores.length, 4);
      await trash(owner, id);
      assert.deepEqual(await leftOf(published), whole);
      await purge(id);
      assert.deepEqual(await leftOf([...copies, ...later]), nothing);
    },
  );

  await t.test(
    "a publication deleted for good leaves nothing of its copies",
    async () => {
      const source = await table("Shown for a while");
      const [kept] = await add(source, [{ name: "One" }, { name: "Two" }]);
      const id = await parent("To be purged");
      const asked = [null, "one"].map((view) => ({
        sourceDocumentId: source,
        view,
        columns: ["name"],
        rowIds: view && [kept],
      }));
      const { publicationId, taken } = await publish(id, asked);
      const copies = taken.map(({ storeId }) => storeId);
      const whole = await leftOf(copies);
      assert.equal(whole.table_stores.length, 2);
      assert.equal(whole.table_rows.length, 3);
      // While the publication exists they stay, also when the request behind
      // it is cleaned up and when the document is in the Trash.
      const { proposal_id: proposalId } = whole.table_stores[0];
      await w.store.transaction((tx) => publishing.drop(tx, proposalId));
      assert.deepEqual(await leftOf(copies), whole);
      await trash(owner, id);
      assert.deepEqual(await leftOf(copies), whole);
      await purge(id);
      assert.deepEqual(
        (
          await w.db.query("SELECT 1 FROM publications WHERE id=$1", [
            publicationId,
          ])
        ).rows,
        [],
      );
      assert.deepEqual(await leftOf(copies), nothing);
      assert.equal(await copiesOf(proposalId), 0);
      // The table they were taken of is untouched.
      assert.equal(
        ok(await send(author, "GET", rowsPath(source))).rows.length,
        2,
      );
    },
  );

  await t.test(
    "a request that waits or was declined shows nothing",
    async () => {
      const source = await table("Requests");
      await add(source, [{ name: "One" }]);
      const asked = [{ sourceDocumentId: source, columns: ["name"] }];
      const id = await parent("Asked for");
      const { publicationId, taken } = await publish(id, asked);
      for (const [who, decision] of [
        [author, "withdraw"],
        [owner, "reject"],
      ]) {
        await w.save(author, id, diagramText(`Next, to ${decision}`));
        const waiting = await request(id, asked);
        assert.equal(await copiesOf(waiting.proposal.id), 1);
        const copy = [waiting.taken[0].storeId];
        assert.equal((await leftOf(copy)).table_rows.length, 1);
        // The publication answers its own copy, and the request is none.
        assert.equal(
          (await find(publicationId, source)).storeId,
          taken[0].storeId,
        );
        assert.equal(await find(waiting.proposal.id, source), null);
        await decide(who, waiting.proposal, decision);
        assert.equal(await copiesOf(waiting.proposal.id), 0);
        assert.deepEqual(await leftOf(copy), nothing);
        assert.deepEqual(await shows(publicationId, source), [{ name: "One" }]);
      }
    },
  );

  await t.test("a draft's copies move to what it is published as", async () => {
    const source = await table("Moves");
    await add(source, [{ name: "One" }]);
    const draft = await parent("From a draft", personal);
    const { headRevisionId } = await w.record(draft);
    const proposal = ok(
      await send(author, "POST", "/api/v1/proposals", {
        targetFolderId: area.children["public-assets"].id,
        submittedDocumentId: draft,
        submittedRevisionId: headRevisionId,
        expectedPublicationId: null,
        summary: "For everyone",
      }),
      201,
    );
    await take(author, [
      {
        shownIn: draft,
        proposalId: proposal.id,
        sourceDocumentId: source,
        columns: ["name"],
      },
    ]);
    const res = await w.approve(erin, proposal);
    assert.ok([200, 201].includes(res.status), res.body);
    const shown = (await w.record(draft)).publishedAs;
    const { publicationId } = await w.record(shown);
    assert.equal(await find(publicationId, source), null);
    await w.store.transaction((tx) =>
      publishing.moveFixedCopies(tx, {
        proposalId: proposal.id,
        from: draft,
        to: shown,
      }),
    );
    assert.deepEqual(await shows(publicationId, source), [{ name: "One" }]);
    // What a decision drops leaves what a publication shows alone.
    await w.store.transaction((tx) => publishing.drop(tx, proposal.id));
    assert.deepEqual(await shows(publicationId, source), [{ name: "One" }]);
  });

  await t.test(
    "a part published by its own request keeps its copy, one left behind has none",
    async () => {
      const source = await table("Parts");
      await add(source, [{ name: "One" }]);
      const id = await parent("Holds parts");
      const went = await parent("Went along");
      const behind = await parent("Left behind");
      const proposal = await w.propose(author, id);
      const taken = await take(
        author,
        [id, went, behind].map((shownIn) => ({
          shownIn,
          proposalId: proposal.id,
          sourceDocumentId: source,
          columns: ["name"],
        })),
      );
      const publicationOf = async (request, documentId) => {
        const res = await w.approve(owner, request);
        assert.equal(res.status, 201, res.body);
        return (await w.record(documentId)).publicationId;
      };
      const whole = await publicationOf(proposal, id);
      const own = await w.propose(author, went);
      const part = await publicationOf(own, went);
      assert.equal(await find(part, source), null);
      await w.store.transaction(async (tx) => {
        await publishing.moveFixedCopies(tx, {
          proposalId: proposal.id,
          from: went,
          to: went,
          toProposalId: own.id,
        });
        await publishing.drop(tx, proposal.id);
      });
      assert.deepEqual(await leftOf([taken[2].storeId]), nothing);
      assert.equal((await find(whole, source)).storeId, taken[0].storeId);
      assert.equal((await find(part, source)).storeId, taken[1].storeId);
      await w.store.transaction((tx) => publishing.drop(tx, own.id));
      for (const publication of [whole, part])
        assert.deepEqual(await shows(publication, source), [{ name: "One" }]);
    },
  );

  await t.test("the copies come back from the rows dump", async () => {
    const one = await table("Dumped");
    const two = await table("Dumped too");
    const [a, b, c] = await add(one, [
      { name: "One", rate: 1 },
      { name: "Two", rate: 2 },
      { name: "Three", rate: 3 },
    ]);
    await add(two, [{ name: "Other", rate: 2 }]);
    const id = await parent("Dumped copies");
    const { publicationId, taken } = await publish(id, [
      { sourceDocumentId: one, columns: ["name", "rate"] },
      { sourceDocumentId: two, columns: ["name"] },
      {
        sourceDocumentId: one,
        view: "names",
        columns: ["name"],
        rowIds: [c, a, b],
      },
    ]);
    const ids = taken.map(({ storeId }) => storeId);
    const state = async () => [
      await find(publicationId, one),
      await find(publicationId, two),
      await find(publicationId, one, "names"),
      ...(await Promise.all(ids.map(stored))),
      await leftOf(ids),
    ];
    const before = await state();
    assert.deepEqual(before[5], [
      { name: "Three" },
      { name: "One" },
      { name: "Two" },
    ]);
    const lines = await dumped();
    await w.db.query("SELECT drop_table_copies($1::uuid[])", [ids]);
    assert.deepEqual(await leftOf(ids), nothing);
    const { restored, skipped } = await restoreDump(lines, [id]);
    assert.deepEqual(skipped, []);
    assert.equal(restored.stores, 3);
    assert.equal(restored.rows, 7);
    assert.deepEqual(await state(), before);
    // Once there, they are left as they are.
    assert.deepEqual(
      (await restoreDump(lines, [id])).skipped.map(({ reason }) => reason),
      ["store-in-use", "store-in-use", "store-in-use"],
    );
    assert.deepEqual(await state(), before);
  });

  await t.test("a dump from before fixed copies still restores", async () => {
    const source = await table("Dumped before");
    await add(source, [{ name: "One", rate: 1 }, { name: "Two" }]);
    const id = await parent("Shown before");
    const { publicationId, taken } = await publish(id, [
      { sourceDocumentId: source, columns: ["name"] },
    ]);
    const { rows: own } = await w.db.query(
      "SELECT id FROM table_stores WHERE document_id=$1",
      [source],
    );
    const ids = [own[0].id, taken[0].storeId];
    const before = await leftOf(ids);
    assert.equal(before.table_rows.length, 4);
    // Version 2 has neither key: a table's own rows, and a store of plain
    // values that says nothing of a view or the table's document.
    const older = (await dumped()).slice(0, -1).map((line) => {
      const { sourceDocumentId, sourceView, ...rest } = JSON.parse(line);
      if (rest.t === "store") {
        assert.notEqual(sourceDocumentId, undefined);
        assert.notEqual(sourceView, undefined);
      }
      return JSON.stringify(
        rest.t === "header" ? { ...rest, version: 2 } : rest,
      );
    });
    const count = (kind) =>
      older.filter((line) => JSON.parse(line).t === kind).length;
    older.push(
      JSON.stringify({
        t: "end",
        counts: {
          stores: count("store"),
          rows: count("row"),
          links: count("link"),
          changes: count("change"),
        },
        sha256: `sha256:${createHash("sha256")
          .update(older.map((line) => `${line}\n`).join(""))
          .digest("hex")}`,
      }),
    );
    await fixture(
      ...[
        ["table_links", "store_id"],
        ["table_row_changes", "store_id"],
        ["table_rows", "store_id"],
        ["table_stores", "id"],
      ].map(([name, key]) => [
        `DELETE FROM ${name} WHERE ${key}=ANY($1::uuid[])`,
        [ids],
      ]),
    );
    assert.deepEqual(await leftOf(ids), nothing);
    const { restored, skipped } = await restoreDump(older, [source, id]);
    assert.deepEqual(skipped, []);
    assert.equal(restored.stores, 2);
    assert.equal(restored.rows, 4);
    const plain = ({ table_stores: stores, ...rest }) => ({
      ...rest,
      stores: stores
        .map((store) => ({
          ...store,
          source_document_id: null,
          source_view: null,
        }))
        .sort((x, y) => (x.id < y.id ? -1 : 1)),
    });
    const after = await leftOf(ids);
    assert.deepEqual(plain(after), plain(before));
    for (const store of after.table_stores)
      assert.deepEqual(
        [store.source_document_id, store.source_view],
        [null, null],
      );
    // It is not taken for a fixed copy, which it does not say it is.
    assert.equal(await find(publicationId, source), null);
  });
});
