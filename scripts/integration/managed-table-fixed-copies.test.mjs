/**
 * DG-593: the fixed copies of tables a published document shows (a chart, a
 * document, a story, a whiteboard), on its own database. The parent here is a
 * diagram, because no kind takes them yet: this suite calls the functions the
 * way the review services will, in a transaction, for a request that waits.
 * Each publication shows its own copies, one a view of a table; a copy holds
 * only what was asked for, as what it is read as, and never a private answer;
 * a row deleted or erased in the table leaves every copy at once; a request
 * that waits or was declined shows nothing. A chart's copy keeps how it was
 * taken, on the server alone, and its approval asks whether that still holds.
 *
 * Run: node scripts/test-managed-db.mjs --suite managed-table-fixed-copies
 */
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";
import { MCP_PATH } from "../../server/managed/routes/mcp.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createServiceContext } from "../../server/managed/service-context.mjs";
import {
  fixedCopyOf,
  takenOf,
  waitingCopyOf,
} from "../../server/managed/table-published.mjs";
import { createTableRowServices } from "../../server/managed/table-row-services.mjs";
import {
  countErasure,
  deleteRows,
  rowsNaming,
} from "../../server/managed/table-rows.mjs";
import { writeTableRowsDump } from "../../server/managed/table-rows-dump.mjs";
import { repeatOnTypeChange } from "../../server/managed/table-type-check.mjs";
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
  /** A chart's copies as its submission will take them, all in one transaction, and what it may show. */
  const takeForChart = (who, { shownIn, proposalId, chartRevisionId }, asked) =>
    w.store.transaction(async (tx) => {
      const state = await context.authenticate(tx, who.actor);
      await publishing.holdSources(tx, who.actor, state, asked);
      const done = [];
      for (const copy of asked) {
        const internal = await publishing.internalUse(
          tx,
          who.actor,
          state,
          copy,
        );
        const { rowIds } = await publishing.viewRows(
          tx,
          who.actor,
          state,
          copy,
        );
        const one = await publishing.takeFixedCopy(tx, who.actor, state, {
          shownIn,
          proposalId,
          chartRevisionId,
          ...copy,
          rowIds,
        });
        done.push({
          ...one,
          internal,
          may: await publishing.mayShowAll(tx, who.actor, one.reads),
        });
      }
      return done;
    });
  /** The request of a new chart with the copies `asked`. */
  const chartOf = async (title, asked) => {
    const id = await parent(title);
    const proposal = await w.propose(author, id);
    const { headRevisionId } = await w.record(id);
    const chart = {
      shownIn: id,
      proposalId: proposal.id,
      chartRevisionId: headRevisionId,
    };
    return {
      id,
      proposal,
      chart,
      taken: await takeForChart(author, chart, asked),
    };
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
  /** What the purge says about `id`, which is in the Trash, as if it had been there for months. */
  const purgeEntry = async (id) => {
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
      done.entries.map((entry) => entry.id),
      [id],
    );
    // What the purge keeps would be due in every later run.
    if (done.entries[0].result !== "purged")
      await fixture([
        "UPDATE documents SET deleted_at=clock_timestamp() WHERE id=$1",
        [id],
      ]);
    return done.entries[0];
  };
  const purge = async (id) => {
    const entry = await purgeEntry(id);
    assert.equal(entry.result, "purged", JSON.stringify(entry));
  };
  /**
   * DG-593: the purge keeps the table `id` for the copies that `documentId`
   * shows, `copies` says what they belong to. Revert for each call: in
   * `decideEntry` (trash-purge.mjs) `skipped: reason ? { reason } : null`; the
   * table is then "purged".
   */
  const keeps = async (id, documentId, copies) => {
    const { result, reason, heldBy, holders } = await purgeEntry(id);
    assert.deepEqual(
      { result, reason, heldBy, holders },
      {
        result: "skipped",
        reason: "copied:table_stores.source_store_id",
        heldBy: 1,
        holders: [
          {
            documentId,
            parentDocumentId: null,
            inTrash: false,
            copies,
            tables: [id],
          },
        ],
      },
    );
  };
  /**
   * The table `id`, in the Trash, is gone for good although copies of it are
   * there, as after a purge from before DG-593: they name nothing meanwhile.
   * Which of its rows a value of a copy was worked out with went with it then,
   * as the key of `table_links` demands.
   */
  const lose = async (id) => {
    const { rows } = await w.db.query(
      "SELECT id FROM table_stores WHERE document_id=$1",
      [id],
    );
    const nobody = randomUUID();
    const renamed = (from, to) => [
      "UPDATE table_stores SET source_store_id=$2 WHERE source_store_id=$1",
      [from, to],
    ];
    await fixture(renamed(rows[0].id, nobody), [
      "DELETE FROM table_links l USING table_stores s WHERE s.id=l.store_id AND l.target_store_id=$1 AND s.kind IN ('source','numbers')",
      [rows[0].id],
    ]);
    await purge(id);
    await fixture(renamed(nobody, rows[0].id));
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

      // The table in the Trash: the publications keep what they show, and a
      // row deleted or erased before stays away. They and the request that
      // waits hold the table, also when the Trash is cleared.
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
      await keeps(source, id, [
        "earlier-publication",
        "published",
        "waiting-request",
      ]);
      assert.equal((await leftOf([stores[0].id])).table_stores.length, 1);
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

      // A request taken back takes its copies along, and the published ones go
      // with the document: they stay while it is in the Trash, from where it
      // can come back, and leave when it is purged. Only then the table goes.
      await decide(author, waiting.proposal, "withdraw");
      assert.equal(await copiesOf(waiting.proposal.id), 0);
      await keeps(source, id, ["earlier-publication", "published"]);
      const published = [...copies, ...later.slice(0, 2)];
      const whole = await leftOf(published);
      assert.equal(whole.table_stores.length, 4);
      await trash(owner, id);
      assert.deepEqual(await leftOf(published), whole);
      await purge(id);
      assert.deepEqual(await leftOf([...copies, ...later]), nothing);
      await purge(source);
      assert.deepEqual(await leftOf([stores[0].id]), nothing);
    },
  );

  // The copies of a chart whose request is sent back stay (`keepCharts`), and nobody can withdraw it
  // then. The decision does not ask for that yet, so its outcome is set here as it will be.
  await t.test(
    "a request sent back holds the table until its document is deleted for good",
    async () => {
      const source = await table("Held by what came back");
      await add(source, [{ name: "North", phone: "555-1001" }]);
      const { id, proposal, taken } = await chartOf("Sent back", [
        { sourceDocumentId: source, columns: ["name", "phone"] },
      ]);
      await w.store.transaction((tx) =>
        publishing.drop(tx, proposal.id, { keepCharts: true }),
      );
      await fixture([
        "UPDATE proposals SET status='changes-requested', version=version+1, decision_actor_id=$2, decision_at=clock_timestamp(), decision_comment='Not now' WHERE id=$1",
        [proposal.id, owner.actor.id],
      ]);
      const [{ storeId }] = taken;
      await trash(author, source);
      await keeps(source, id, ["sent-back-request"]);
      assert.deepEqual(await stored(storeId), [
        { name: "North", phone: "555-1001" },
      ]);
      // Decided otherwise it is not said to be sent back. Revert: in `copiesKept` (trash-purge.mjs)
      // `ELSE 'sent-back-request'` for `ELSE 'other-request'`.
      const decided = (status) =>
        fixture([
          "UPDATE proposals SET status=$2 WHERE id=$1",
          [proposal.id, status],
        ]);
      await decided("rejected");
      await keeps(source, id, ["other-request"]);
      await decided("changes-requested");
      await trash(owner, id);
      await purge(id);
      assert.deepEqual(await leftOf([storeId]), nothing);
      await purge(source);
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

  // Expected red without `publishedAs` in `openStores` (table-publishing.mjs):
  // the draft gets an empty store of its own, which hides the rows in Public
  // from it, and nothing is done again (`tries` is 1).
  await t.test(
    "a first copy makes no store beside the one that went to Public meanwhile",
    async () => {
      const source = await table("Sent while it is copied");
      const id = await parent("Shows it meanwhile");
      const { id: proposalId } = await w.propose(author, id);
      const toPublic = async () => {
        const { headRevisionId } = await w.record(source);
        const proposal = ok(
          await send(author, "POST", "/api/v1/proposals", {
            targetFolderId: area.children["public-assets"].id,
            submittedDocumentId: source,
            submittedRevisionId: headRevisionId,
            expectedPublicationId: null,
            summary: "For everyone",
            rows: "move",
          }),
          201,
        );
        const res = await w.approve(erin, proposal);
        assert.ok([200, 201].includes(res.status), res.body);
      };
      let tries = 0;
      // The whole transaction, as a caller has to run it. The first try is held
      // after it read the table and before it makes the store.
      const copy = await repeatOnTypeChange(() => {
        tries += 1;
        const first = tries === 1;
        return w.store.transaction(async (real) => {
          const tx = Object.create(real, {
            query: {
              value: async (sql, values) => {
                if (
                  first &&
                  sql.startsWith(
                    "INSERT INTO table_stores(id, tenant_id, document_id)",
                  )
                )
                  await toPublic();
                return real.query(sql, values);
              },
            },
          });
          const state = await context.authenticate(tx, author.actor);
          return publishing.takeFixedCopy(tx, author.actor, state, {
            shownIn: id,
            proposalId,
            sourceDocumentId: source,
            columns: ["name"],
          });
        });
      });
      assert.equal(tries, 2);
      assert.equal(copy.rowCount, 0);
      assert.equal(await copiesOf(proposalId), 1);
      const { publishedAs: shown } = await w.record(source);
      assert.ok(shown);
      const { rows } = await w.db.query(
        "SELECT id, document_id FROM table_stores WHERE document_id=ANY($1::uuid[])",
        [[source, shown]],
      );
      assert.deepEqual(
        rows.map((row) => row.document_id),
        [shown],
      );
      // The draft and its place in Public still have the same rows.
      await add(source, [{ name: "First" }]);
      assert.deepEqual(await stored(rows[0].id), [{ name: "First" }]);
    },
  );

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

  /** Nothing like these may be in what is kept with a copy. */
  const TELLING = "Brightline Unmistakable";
  /** Suppliers and the orders that name them, filled: `{ suppliers, north, south, orders, rows }`. */
  const world = async (title) => {
    const suppliers = await create(
      "table",
      `${title} suppliers`,
      suppliersText(`${title} suppliers`),
      w.brand.id,
    );
    const [north, south] = await add(suppliers, [
      { name: TELLING, rate: 987654 },
      { name: "South", rate: 2 },
    ]);
    const orders = await create(
      "table",
      `${title} orders`,
      `${ordersText(`${title} orders`, suppliers).replace(
        "views:",
        '  - { key: twice, label: Twice, type: formula, formula: "{days} * 31337" }\nviews:',
      )}  - { id: dear, name: Dear, kind: grid, filters: [{ key: rate, op: above, value: '5' }], sort: { key: days, desc: true } }\n`,
      w.brand.id,
    );
    const rows = await add(orders, [
      { no: "A1", days: 1, sup: [{ id: north }] },
      { no: "A2", days: 2, sup: [{ id: south }] },
      { no: "A3", days: 3, sup: [{ id: north }] },
    ]);
    return { suppliers, north, south, orders, rows };
  };
  const keptWith = async (storeId) =>
    (
      await w.db.query("SELECT shown_columns FROM table_stores WHERE id=$1", [
        storeId,
      ])
    ).rows[0].shown_columns.taken;
  const recheck = async (storeId) =>
    (
      await w.store.transaction((tx) =>
        publishing.recheckCopies(tx, { storeIds: [storeId] }),
      )
    ).get(storeId);
  const newer = (storeId) =>
    w.store.read((tx) => publishing.newerRows(tx, { storeId }));
  const waiting = (chart, sourceDocumentId, view = null) =>
    w.store.read((tx) =>
      waitingCopyOf(tx, {
        proposalId: chart.proposalId,
        chartId: chart.shownIn,
        chartRevisionId: chart.chartRevisionId,
        sourceDocumentId,
        view,
        tenantId,
      }),
    );
  const seqOf = async (documentId) =>
    (
      await w.db.query(
        "SELECT id, change_seq::text AS seq FROM table_stores WHERE document_id=$1",
        [documentId],
      )
    ).rows[0];
  const revise = async (id, edit) => {
    const { headers, json } = await send(
      author,
      "GET",
      `/api/v1/documents/${id}`,
    );
    const { rows } = await w.db.query(
      "SELECT source_bytes AS bytes FROM revisions WHERE id=$1",
      [json.headRevisionId],
    );
    ok(
      await send(
        author,
        "POST",
        `/api/v1/documents/${id}/revisions`,
        {
          expectedRevisionId: json.headRevisionId,
          yaml: edit(Buffer.from(rows[0].bytes).toString("utf8")),
          schemaVersion: "1",
          summary: "Changed",
        },
        { "If-Match": headers.etag },
      ),
      201,
    );
  };

  await t.test(
    "a chart's copy keeps how it was taken, and nobody reads that",
    async () => {
      const { suppliers, orders } = await world("Kept");
      const { id, proposal, chart, taken } = await chartOf("Kept with it", [
        { sourceDocumentId: orders, view: "dear", columns: ["no", "twice"] },
      ]);
      const [{ storeId, reads, internal, may }] = taken;
      assert.deepEqual([internal, may], [[], true]);
      assert.deepEqual(reads.sort(), [orders, suppliers].sort());
      // The view's rows in its order.
      assert.deepEqual(await stored(storeId), [
        { no: "A3", twice: 94011 },
        { no: "A1", twice: 31337 },
      ]);
      const kept = await keptWith(storeId);
      assert.deepEqual(takenOf({ taken: kept }), kept);
      assert.equal(kept.chartRevisionId, chart.chartRevisionId);
      const stores = [await seqOf(orders), await seqOf(suppliers)];
      assert.deepEqual(
        kept.seqs,
        Object.fromEntries(stores.map(({ id: store, seq }) => [store, seq])),
      );
      assert.deepEqual(
        kept.used
          .map(({ documentId, column }) =>
            [documentId === orders ? "orders" : "suppliers", column].join("."),
          )
          .sort(),
        [
          "orders.days",
          "orders.no",
          "orders.rate",
          "orders.sup",
          "orders.twice",
          "suppliers.rate",
        ],
      );
      assert.doesNotMatch(
        JSON.stringify(kept),
        /Brightline|987654|A1|A3|31337|94011|\{days\}/,
      );
      const secret = new RegExp(
        [
          "seqs",
          "meaning",
          "chart_?revision_?id",
          ...stores.map((one) => one.id),
          ...kept.used.map(({ meaning }) => meaning),
        ].join("|"),
        "i",
      );
      const waits = await waiting(chart, orders, "dear");
      assert.equal(waits.storeId, storeId);
      assert.deepEqual(waits.notes, []);
      assert.doesNotMatch(
        JSON.stringify({ ...waits, chartRevisionId: null }).replace(
          '"chartRevisionId":null',
          "",
        ),
        secret,
      );
      // Of another version of the chart there is none.
      assert.equal(
        await waiting(
          { ...chart, chartRevisionId: randomUUID() },
          orders,
          "dear",
        ),
        null,
      );
      assert.equal(await recheck(storeId), null);
      const request = await send(
        owner,
        "GET",
        `/api/v1/proposals/${proposal.id}`,
      );
      assert.equal(request.status, 200, request.body);
      assert.doesNotMatch(
        request.body,
        new RegExp(kept.used.map(({ meaning }) => meaning).join("|")),
      );
      await w.store.transaction((tx) =>
        publishing.holdCopies(tx, { proposalId: proposal.id }),
      );
      const res = await w.approve(owner, proposal);
      assert.equal(res.status, 201, res.body);
      const { publicationId } = await w.record(id);
      const shown = await find(publicationId, orders, "dear");
      assert.equal(shown.storeId, storeId);
      assert.doesNotMatch(JSON.stringify(shown), secret);
      // Published, it still says whether the table has something newer.
      assert.equal(await newer(storeId), false);
      assert.deepEqual(await keptWith(storeId), kept);
    },
  );

  await t.test(
    "every table a chart's copy read is asked about, not only its own",
    async () => {
      const { suppliers, south, orders } = await world("Asked");
      const copy = { sourceDocumentId: orders, columns: ["no", "rate"] };
      const mayShow = async (one) => {
        const [{ may }] = (await chartOf("Asks", [one])).taken;
        return may;
      };
      assert.equal(await mayShow(copy), true);
      const ownedBy = (who) =>
        fixture([
          "UPDATE documents SET owner_id=$2 WHERE id=$1",
          [suppliers, who.actor.id],
        ]);
      // A table of somebody else that the author may read.
      await ownedBy(stranger);
      ok(await send(author, "GET", rowsPath(suppliers)));
      assert.equal(await mayShow(copy), false);
      assert.equal(await mayShow({ ...copy, columns: ["no"] }), true);
      // Only the view reads it.
      assert.equal(
        await mayShow({ ...copy, view: "dear", columns: ["no"] }),
        false,
      );
      await ownedBy(author);
      assert.equal(await mayShow(copy), true);
      // A private answer in it, which no copy would hold anyway.
      await w.db.query(
        "UPDATE table_rows SET private_answer=true WHERE id=$1",
        [south],
      );
      assert.equal(await mayShow(copy), false);
    },
  );

  /** Jobs naming firms and firms naming areas, filled. `more` are further columns of the jobs. */
  const inARow = async (title, more = [], views = "") => {
    const named = async (one, columns, extra = "") =>
      create(
        "table",
        `${title} ${one}s`,
        `${definition(`${title} ${one}s`, one, [
          "key: name, label: Name, type: text",
          ...columns,
        ])}${extra}`,
        w.brand.id,
      );
    const areas = await named("area", []);
    const [valley, coast] = await add(areas, [
      { name: "Valley" },
      { name: "Coast" },
    ]);
    const firms = await named("firm", [
      `key: area, label: Area, type: link, table: ws/${areas}`,
      "key: zone, label: Zone, type: lookup, via: area, column: name",
    ]);
    const [acme, bolt] = await add(firms, [
      { name: "Acme", area: [{ id: valley }] },
      { name: "Bolt", area: [{ id: coast }] },
    ]);
    const jobs = await named(
      "job",
      [
        `key: firm, label: Firm, type: link, table: ws/${firms}`,
        "key: zone, label: Zone, type: lookup, via: firm, column: zone",
        ...more.map((column) => column.replace("FIRMS", `ws/${firms}`)),
      ],
      views,
    );
    const [first, second] = await add(jobs, [
      { name: "J1", firm: [{ id: acme }] },
      { name: "J2", firm: [{ id: bolt }] },
    ]);
    return {
      ...{ areas, valley, coast, firms, acme, bolt },
      ...{ jobs, first, second },
    };
  };
  /** Deletes one row of `table` the way a person does. */
  const removeOne = async (table, rowId) =>
    ok(
      await remove(table, [
        { rowId, version: (await rowOf(table, rowId)).version },
      ]),
    );
  /** How many rows of other tables each row of a copy names, by the row. */
  const originsOf = async (copy) =>
    Object.fromEntries(
      (
        await w.db.query(
          "SELECT row_id, count(*)::int AS n FROM table_links WHERE store_id=$1 GROUP BY row_id",
          [copy],
        )
      ).rows.map(({ row_id: id, n }) => [id, n]),
    );

  /**
   * A chart's copy of the jobs (`inARow`) in Public and one that waits.
   * `takeAway(table, row)` is how a row goes.
   */
  const cellsGoWith = async (title, takeAway) => {
    const made = await inARow(title);
    const { areas, valley, firms, acme, jobs, first, second } = made;
    const asked = [
      { sourceDocumentId: jobs, columns: ["name", "firm", "zone"] },
    ];
    const shown = await chartOf(`${title} shown`, asked);
    const res = await w.approve(owner, shown.proposal);
    assert.equal(res.status, 201, res.body);
    const waits = await chartOf(`${title} waits`, asked);
    const copies = [shown, waits].map(({ taken }) => taken[0].storeId);
    const [whole] = await stored(copies[0]);
    assert.deepEqual(Object.keys(whole).sort(), ["firm", "name", "zone"]);
    assert.match(JSON.stringify(whole), /Acme.*Valley|Valley.*Acme/);
    const other = (await stored(copies[0]))[1];
    /** Both copies hold `cells` of the first job, and the second job whole. */
    const hold = async (cells, origins) => {
      for (const copy of copies) {
        assert.deepEqual(await stored(copy), [cells, other]);
        assert.equal(await counted(copy), 2);
        assert.deepEqual(await originsOf(copy), {
          ...(origins ? { [first]: origins } : {}),
          [second]: 3,
        });
      }
    };
    await hold(whole, 3);
    const lines = await dumped();
    // Two tables away: the one cell it was read into, with all its origins.
    await takeAway(areas, valley);
    await hold({ name: whole.name, firm: whole.firm }, 1);
    await takeAway(firms, acme);
    await hold({ name: whole.name }, 0);
    return { ...made, lines, shown, waits, copies, hold, whole };
  };

  await t.test(
    "an erased row leaves the cells it was shown in, and a dump does not bring them back",
    async () => {
      const { lines, shown, waits, copies, hold, whole } = await cellsGoWith(
        "Erased",
        erase,
      );
      // Lost, and back from a dump of before: the receipts speak for the cells.
      await w.db.query("SELECT drop_table_copies($1::uuid[])", [copies]);
      const { skipped } = await restoreDump(lines, [shown.id, waits.id]);
      assert.deepEqual(skipped, []);
      await hold({ name: whole.name }, 0);
      const { rows } = await w.db.query(
        "SELECT reapply_table_erasures($1)::int AS n",
        [tenantId],
      );
      assert.equal(rows[0].n, 0);
    },
  );

  await t.test(
    "a deleted row leaves the cells it was shown in, for good",
    async () => {
      const made = await cellsGoWith("Deleted", removeOne);
      const { lines, shown, waits, copies, hold, whole } = made;
      const { areas, valley, firms, acme } = made;
      /** The copies lost, and back from a dump of before the deletes. */
      const again = async () => {
        await w.db.query("SELECT drop_table_copies($1::uuid[])", [copies]);
        const report = await restoreDump(lines, [shown.id, waits.id]);
        assert.deepEqual(report.skipped, []);
        const said = Object.fromEntries(
          report.copies.map(({ storeId, ...counts }) => [storeId, counts]),
        );
        for (const copy of copies)
          assert.deepEqual(said[copy], {
            leftOut: 0,
            undecided: 0,
            emptied: 2,
          });
        await hold({ name: whole.name }, 0);
      };
      await again();
      // Brought back, the rows are in their tables and in no copy.
      for (const [table, rowId] of [
        [areas, valley],
        [firms, acme],
      ])
        ok(
          await send(author, "POST", `${rowsPath(table)}/undelete`, {
            ids: [rowId],
          }),
        );
      await hold({ name: whole.name }, 0);
      await again();
    },
  );

  await t.test(
    "a copy comes back without what was made from a table that did not",
    async () => {
      const { areas, jobs, first, second } = await inARow("Without");
      const { id, taken } = await chartOf("Without an area", [
        { sourceDocumentId: jobs, columns: ["name", "firm", "zone"] },
      ]);
      const [{ storeId }] = taken;
      const before = await stored(storeId);
      const lines = await dumped();
      const gone = [(await seqOf(areas)).id];
      await w.db.query("SELECT drop_table_copies($1::uuid[])", [[storeId]]);
      await fixture(
        [
          "DELETE FROM table_links WHERE target_store_id=ANY($1::uuid[])",
          [gone],
        ],
        ...[
          ["table_row_changes", "store_id"],
          ["table_rows", "store_id"],
          ["table_stores", "id"],
        ].map(([name, key]) => [
          `DELETE FROM ${name} WHERE ${key}=ANY($1::uuid[])`,
          [gone],
        ]),
      );
      const { copies, skipped } = await restoreDump(lines, [id]);
      assert.deepEqual(skipped, []);
      assert.deepEqual(copies, [
        { storeId, leftOut: 0, undecided: 0, emptied: 2 },
      ]);
      assert.deepEqual(
        await stored(storeId),
        before.map(({ name, firm }) => ({ name, firm })),
      );
      assert.equal(await counted(storeId), 2);
      assert.deepEqual(await originsOf(storeId), { [first]: 1, [second]: 1 });
    },
  );

  await t.test(
    "a cell made from several rows goes as a whole, and a number over several rows stays",
    async () => {
      const { firms, acme, bolt, jobs, first, second } = await inARow(
        "Several",
        [
          "key: firms, label: Firms, type: link, table: FIRMS, many: true",
          "key: names, label: Names, type: lookup, via: firms, column: name",
          `key: said, label: Said, type: formula, formula: '"By " & {zone}'`,
        ],
      );
      for (const [row, ids] of [
        [first, [acme, bolt]],
        [second, [bolt]],
      ])
        await change(jobs, row, { firms: ids.map((id) => ({ id })) });
      const hours = await create(
        "table",
        "Several hours",
        definition("Several hours", "entry", [
          `key: job, label: Job, type: link, table: ws/${jobs}`,
          "key: n, label: Hours, type: number",
        ]),
        w.brand.id,
      );
      const [, most, only] = await add(hours, [
        { job: [{ id: first }], n: 3 },
        { job: [{ id: first }], n: 9 },
        { job: [{ id: second }], n: 1 },
      ]);
      const totals = [
        ["largest", ", column: n"],
        ["smallest", ", column: n"],
        ["sum", ", column: n"],
        ["average", ", column: n"],
        ["count", ""],
      ];
      await revise(jobs, (yaml) =>
        yaml.replace(
          "views:",
          `${totals
            .map(
              ([agg, of]) =>
                `  - { key: ${agg}, label: ${agg}, type: rollup, table: ws/${hours}, link: job, agg: ${agg}${of} }\n`,
            )
            .join("")}views:`,
        ),
      );
      const keys = ["firms", "names", "said", ...totals.map(([agg]) => agg)];
      const { taken } = await chartOf("Several shown", [
        { sourceDocumentId: jobs, columns: ["name", ...keys] },
      ]);
      const [{ storeId }] = taken;
      const before = await stored(storeId);
      for (const cells of before)
        assert.deepEqual(Object.keys(cells).sort(), ["name", ...keys].sort());
      /** The copy holds all but these cells of the first and the second job. */
      const without = async (...left) => {
        assert.deepEqual(
          await stored(storeId),
          before.map((cells, i) =>
            Object.fromEntries(
              Object.entries(cells).filter(([key]) => !left[i].includes(key)),
            ),
          ),
        );
        assert.equal(await counted(storeId), 2);
      };
      assert.equal(await newer(storeId), false);
      await removeOne(firms, acme);
      const named = ["firms", "names", "said"];
      await without(named, []);
      // It went from a table the copy only refers to, and the copy says so.
      assert.equal(await newer(storeId), true);
      await removeOne(hours, most);
      await without([...named, "largest"], []);
      // The only entry of the second job: a known limit, its sum still says it.
      await removeOne(hours, only);
      await without([...named, "largest"], ["largest", "smallest"]);
    },
  );

  await t.test(
    "of a table read through its fixed copy only a deleted row counts as newer",
    async () => {
      const { firms, acme, bolt, jobs } = await inARow("Behind");
      const { taken } = await chartOf("Behind shown", [
        { sourceDocumentId: jobs, columns: ["name"] },
      ]);
      const [{ storeId }] = taken;
      const kept = await keptWith(storeId);
      assert.deepEqual(kept.behind, {});
      const { id, seq } = await seqOf(firms);
      // As a copy that read the firms through their place in Public keeps it.
      await fixture([
        "UPDATE table_stores SET shown_columns=jsonb_set(shown_columns, '{taken}', $2::jsonb) WHERE id=$1",
        [storeId, JSON.stringify({ ...kept, behind: { [id]: seq } })],
      ]);
      assert.equal(await newer(storeId), false);
      await change(firms, bolt, { name: "Bolt again" });
      assert.equal(await newer(storeId), false);
      await removeOne(firms, acme);
      assert.equal(await newer(storeId), true);
    },
  );

  await t.test(
    "nothing anywhere tells which rows a chart's copy was made from",
    async () => {
      const made = await inARow(
        "Untold",
        [],
        "  - { id: byfirm, name: By firm, kind: grid, sort: { key: firm } }\n",
      );
      const { areas, valley, coast, firms, acme, bolt, jobs, first } = made;
      const { secret } = ok(
        await send(author, "POST", "/api/v1/me/api-keys", {
          name: "origins",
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
        return JSON.parse(result.content[0].text);
      };
      /** What the assistant is told of a table, without the time of the call. */
      const described = async (id) => {
        const { asOf, ...rest } = await tool({ verb: "describe", table: id });
        assert.equal(typeof asOf, "string");
        assert.equal(new Date(asOf).toISOString(), asOf);
        return rest;
      };
      const stores = Object.fromEntries(
        await Promise.all(
          [areas, firms, jobs].map(async (id) => [id, (await seqOf(id)).id]),
        ),
      );
      const got = async (path) => ok(await send(author, "GET", path));
      const inside = (work) =>
        w.store.transaction(async (tx) => {
          const state = await context.authenticate(tx, author.actor);
          return work(tx, state);
        });
      const guardOf = (tx) => ({
        actorId: author.actor.id,
        epoch: tx.policyEpoch,
        credential: {
          kind: "session",
          id: author.actor.sessionId,
          version: author.actor.sessionVersion,
        },
      });
      /** Every way that reads the links of these tables, or shows a row of them. */
      const said = async () => ({
        linkedFrom: [
          await got(`/api/v1/tables/${firms}/linking-columns?row=${acme}`),
          await got(`/api/v1/tables/${areas}/linking-columns?row=${valley}`),
        ],
        rows: [await got(rowsPath(jobs)), await got(rowsPath(firms))],
        history: await got(`${rowsPath(jobs)}/${first}/changes`),
        download: ok(
          await send(author, "POST", `/api/v1/tables/${jobs}/download-rows`, {
            format: "xlsx",
            columns: "all",
            audience: "customer",
          }),
        ),
        assistant: [await described(firms), await described(areas)],
        // What a delete says and what an erase would take.
        naming: await w.store.read(async (tx) => [
          await rowsNaming(tx, {
            storeId: stores[firms],
            rowIds: [acme],
            limit: 1,
          }),
          await rowsNaming(tx, {
            storeId: stores[areas],
            rowIds: [valley],
            limit: 1,
          }),
        ]),
        erasure: await inside((tx) =>
          countErasure(tx, {
            storeId: stores[areas],
            guard: guardOf(tx),
            rows: [{ id: valley }],
          }),
        ),
      });
      const before = await said();
      assert.deepEqual(before.naming, [
        [
          {
            documentId: jobs,
            keys: ["firm"],
            count: 1,
            answers: 0,
            storeId: stores[jobs],
            moved: false,
          },
        ],
        [
          {
            documentId: firms,
            keys: ["area"],
            count: 1,
            answers: 0,
            storeId: stores[firms],
            moved: false,
          },
        ],
      ]);
      assert.equal(before.erasure.links, 1);
      const asked = [
        { sourceDocumentId: jobs, columns: ["name", "firm", "zone"] },
      ];
      const waits = await chartOf("Untold waits", asked);
      const shown = await chartOf("Untold shown", asked);
      const res = await w.approve(owner, shown.proposal);
      assert.equal(res.status, 201, res.body);
      const copies = [waits, shown].map(({ taken }) => taken[0].storeId);
      for (const copy of copies)
        assert.equal((await originsOf(copy))[first], 3);
      assert.deepEqual(await said(), before);

      // What the chart's readers and its reviewers get names none of the rows.
      const { publicationId } = await w.record(shown.id);
      const { rows: ownLinks } = await w.db.query(
        "SELECT DISTINCT l.column_key AS key FROM table_links l JOIN table_stores s ON s.id=l.store_id WHERE s.source_document_id IS NULL AND l.target_store_id=ANY($1::uuid[]) ORDER BY 1",
        [Object.values(stores)],
      );
      assert.deepEqual(ownLinks, [{ key: "area" }, { key: "firm" }]);
      const told = JSON.stringify([
        await find(publicationId, jobs),
        await waiting(waits.chart, jobs),
        await stored(copies[0]),
        await stored(copies[1]),
        await got(`/api/v1/proposals/${waits.proposal.id}`),
      ]);
      for (const id of [acme, bolt, valley, coast, ...Object.values(stores)])
        assert.ok(!told.includes(id), id);

      // A row that became a private answer after the copy was taken, and that
      // the table names no more: only a copy's origin still leads to it.
      await change(jobs, first, { firm: [{ id: bolt }] });
      await w.db.query(
        "UPDATE table_rows SET private_answer=true WHERE id=$1",
        [acme],
      );
      assert.deepEqual(
        await inside((tx, state) =>
          publishing.internalUse(tx, author.actor, state, {
            sourceDocumentId: jobs,
            view: "byfirm",
            columns: ["name"],
          }),
        ),
        [],
      );
      await w.db.query(
        "UPDATE table_rows SET private_answer=false WHERE id=$1",
        [acme],
      );

      // The answer to a delete: one row named the area, whatever the copies hold.
      assert.equal((await removeOne(areas, valley)).linked, 1);
    },
  );

  await t.test(
    "a table sent to Public takes none of what a chart's copy was made from",
    async () => {
      const suppliers = await table("Sent suppliers");
      const [north] = await add(suppliers, [{ name: "North", rate: 7 }]);
      const orders = await table(
        "Sent orders",
        ordersText("Sent orders", suppliers),
      );
      await add(orders, [{ no: "S1", days: 1, sup: [{ id: north }] }]);
      const { taken } = await chartOf("Beside the sent table", [
        { sourceDocumentId: orders, columns: ["no", "rate"] },
      ]);
      const [{ storeId }] = taken;
      const origins = await originsOf(storeId);
      assert.equal(Object.values(origins)[0], 1);
      const { headRevisionId } = await w.record(orders);
      const proposal = ok(
        await send(author, "POST", "/api/v1/proposals", {
          targetFolderId: area.children["public-assets"].id,
          submittedDocumentId: orders,
          submittedRevisionId: headRevisionId,
          expectedPublicationId: null,
          summary: "For everyone",
          sourceAnswers: [{ source: suppliers, answer: "show" }],
        }),
        201,
      );
      const res = await w.approve(erin, proposal);
      assert.ok([200, 201].includes(res.status), res.body);
      const { rows } = await w.db.query(
        `SELECT DISTINCT l.column_key AS key FROM table_links l JOIN table_stores s ON s.id=l.store_id
          WHERE s.source_document_id IS NULL AND (s.proposal_id=$1 OR s.document_id=ANY($2::uuid[]))`,
        [proposal.id, [orders, (await w.record(orders)).publishedAs]],
      );
      assert.deepEqual(rows, [{ key: "sup" }]);
      // The chart's own keeps them.
      assert.deepEqual(await originsOf(storeId), origins);
    },
  );

  // Revert, in mayHaveOrigins (table-links.mjs): `false` for `node.given`. The chart then names
  // the firm only, and keeps the zone of the deleted area.
  await t.test(
    "a chart on a published table loses a value with its row in a table further away",
    async () => {
      const { areas, valley, firms, jobs, first } = await inARow("Chained");
      const { headRevisionId } = await w.record(jobs);
      const proposal = ok(
        await send(author, "POST", "/api/v1/proposals", {
          targetFolderId: area.children["public-assets"].id,
          submittedDocumentId: jobs,
          submittedRevisionId: headRevisionId,
          expectedPublicationId: null,
          summary: "For everyone",
          sourceAnswers: [{ source: firms, answer: "show" }],
        }),
        201,
      );
      const res = await w.approve(erin, proposal);
      assert.ok([200, 201].includes(res.status), res.body);
      const shown = (await w.record(jobs)).publishedAs;
      const { taken } = await chartOf("Of the published jobs", [
        { sourceDocumentId: shown, columns: ["name", "firm", "zone"] },
      ]);
      const [{ storeId }] = taken;
      // The firm for its name, the firm and its area for the zone.
      assert.equal((await originsOf(storeId))[first], 3);
      const { rows: behind } = await w.db.query(
        "SELECT id FROM table_stores WHERE proposal_id=$1 AND kind='source'",
        [proposal.id],
      );
      assert.equal(behind.length, 1);
      const copies = [storeId, behind[0].id];
      const zones = async () =>
        Promise.all(
          copies.map(async (copy) =>
            JSON.stringify(await stored(copy)).includes("Valley"),
          ),
        );
      assert.deepEqual(await zones(), [true, true]);
      assert.equal((await removeOne(areas, valley)).linked, 1);
      assert.deepEqual(await zones(), [false, false]);
      const [one, two] = await stored(storeId);
      assert.deepEqual(Object.keys(one).sort(), ["firm", "name"]);
      assert.match(JSON.stringify(two), /Coast/);
    },
  );

  await t.test(
    "a refused chart takes nothing, and a private answer is no row of a view",
    async () => {
      const { orders, rows } = await world("Private");
      await w.db.query(
        "UPDATE table_rows SET private_answer=true WHERE id=$1",
        [rows[0]],
      );
      const copy = {
        sourceDocumentId: orders,
        view: "dear",
        columns: ["no"],
      };
      const { taken, proposal } = await chartOf("Without it", [copy]);
      assert.equal(taken[0].may, false);
      assert.deepEqual(await stored(taken[0].storeId), [{ no: "A3" }]);
      // The caller's refusal takes the copy back with its transaction.
      const id = await parent("Refused");
      const other = await w.propose(author, id);
      let may;
      await assert.rejects(
        w.store.transaction(async (tx) => {
          const state = await context.authenticate(tx, author.actor);
          const one = await publishing.takeFixedCopy(tx, author.actor, state, {
            ...copy,
            shownIn: id,
            proposalId: other.id,
          });
          may = await publishing.mayShowAll(tx, author.actor, one.reads);
          throw new Error("refused");
        }),
      );
      assert.equal(may, false);
      assert.equal(await copiesOf(other.id), 0);
      assert.equal(await copiesOf(proposal.id), 1);
      // More rows than a chart takes are refused, never cut.
      await assert.rejects(
        w.store.transaction(async (tx) => {
          const state = await context.authenticate(tx, author.actor);
          await publishing.viewRows(tx, author.actor, state, {
            sourceDocumentId: orders,
            limit: 1,
          });
        }),
        refusedWith("too-many-rows-shown"),
      );
    },
  );

  await t.test(
    "a row of a referenced table waits while a chart's copies are taken",
    async () => {
      const { suppliers, south, orders } = await world("Held");
      let commit, copied;
      const ready = new Promise((resolve) => (copied = resolve));
      const until = new Promise((resolve) => (commit = resolve));
      const holding = w.store.transaction(async (tx) => {
        const state = await context.authenticate(tx, author.actor);
        const { rows } = await tx.query("SELECT pg_backend_pid() AS pid");
        await publishing.holdSources(tx, author.actor, state, [
          { sourceDocumentId: orders, view: "dear", columns: ["no"] },
        ]);
        copied(rows[0].pid);
        await until;
      });
      const pid = await Promise.race([ready, holding]);
      const deleting = remove(suppliers, [{ rowId: south, version: 1 }]);
      let waits = false;
      try {
        for (let i = 0; i < 60 && !waits; i += 1) {
          const { rows } = await w.db.query(
            "SELECT 1 FROM pg_stat_activity WHERE $1::int=ANY(pg_blocking_pids(pid)) AND wait_event_type='Lock'",
            [pid],
          );
          waits = rows.length > 0;
          if (!waits) await new Promise((resolve) => setTimeout(resolve, 25));
        }
      } finally {
        commit();
        await Promise.allSettled([holding, deleting]);
      }
      assert.ok(waits, "the delete waits for the copies");
      await holding;
      ok(await deleting);
    },
  );

  await t.test(
    "a deleted row leaves the charts of every document, and only what is new counts as newer",
    async () => {
      const { suppliers, north, orders, rows } = await world("Newer");
      const own = { sourceDocumentId: orders, columns: ["no", "days"] };
      const plain = async (title) =>
        (await chartOf(title, [own])).taken[0].storeId;
      const charts = [await plain("First chart"), await plain("Second chart")];
      const [{ storeId: rated }] = (
        await chartOf("Rated", [{ ...own, columns: ["no", "rate"] }])
      ).taken;
      const all = [...charts, rated];
      const said = () => Promise.all(all.map(newer));
      assert.deepEqual(await said(), [false, false, false]);
      const { json: before } = await send(
        author,
        "GET",
        `${rowsPath(orders)}/${rows[1]}/changes`,
      );
      assert.ok(before);
      const at = (await seqOf(orders)).seq;
      ok(await remove(orders, [{ rowId: rows[1], version: 1 }]));
      for (const copy of all)
        assert.deepEqual(
          (await stored(copy)).map(({ no }) => no),
          ["A1", "A3"],
        );
      // It has left the copies, so it is nothing they lack.
      assert.deepEqual(await said(), [false, false, false]);
      // A row taken out of the log altogether is a change no one can tell.
      await fixture([
        "DELETE FROM table_row_changes h USING table_stores s WHERE s.id=h.store_id AND s.document_id=$1",
        [orders],
      ]);
      assert.deepEqual(await said(), [true, true, true]);
      await fixture([
        "UPDATE table_stores SET change_seq=$2::bigint WHERE document_id=$1",
        [orders, at],
      ]);
      assert.deepEqual(await said(), [false, false, false]);
      // Of a table the copy only refers to, every change counts.
      await change(suppliers, north, { rate: 6 });
      assert.deepEqual(await said(), [false, false, true]);
      await change(orders, rows[0], { days: 9 });
      assert.deepEqual(await said(), [true, true, true]);
      assert.deepEqual(
        (await stored(charts[0])).map(({ days }) => days),
        [1, 3],
      );
    },
  );

  await t.test(
    "a table restored to an earlier moment takes its later rows from a chart, and brings back rows that are newer",
    async () => {
      const { orders, rows } = await world("Restored");
      await new Promise((resolve) => setTimeout(resolve, 20));
      const { rows: now } = await w.db.query("SELECT clock_timestamp() AS at");
      await new Promise((resolve) => setTimeout(resolve, 20));
      await add(orders, [{ no: "A4", days: 4 }]);
      await change(orders, rows[1], { no: "A2 (new)" });
      const copy = { sourceDocumentId: orders, columns: ["no"] };
      const [{ storeId: early }] = (await chartOf("Has the row", [copy])).taken;
      ok(await remove(orders, [{ rowId: rows[0], version: 1 }]));
      const [{ storeId: late }] = (await chartOf("Lacks a row", [copy])).taken;
      const body = { scope: "table", at: now[0].at.toISOString() };
      const path = `/api/v1/tables/${orders}/restore`;
      const plan = ok(
        await send(author, "POST", path, { ...body, dryRun: true }),
      );
      ok(await send(author, "POST", path, { ...body, basedOn: plan.basedOn }));
      assert.equal((await rowOf(orders, rows[1])).cells.no, "A2");
      // What was published stays as it was, but for the rows that are gone.
      for (const store of [early, late])
        assert.deepEqual(await stored(store), [
          { no: "A2 (new)" },
          { no: "A3" },
        ]);
      assert.equal(await newer(late), true);
    },
  );

  await t.test(
    "a waiting chart's copy is refused once what it was taken from changed",
    async () => {
      const copyOf = async (title) => {
        const made = await world(title);
        const { taken } = await chartOf(`${title} chart`, [
          { sourceDocumentId: made.orders, columns: ["no", "rate"] },
        ]);
        return { ...made, storeId: taken[0].storeId };
      };
      const one = await copyOf("Changed");
      // A name, a new column and other rows change nothing of it.
      await revise(one.suppliers, (yaml) =>
        yaml.replace("label: Day rate", "label: Price a day"),
      );
      assert.equal(await recheck(one.storeId), null);
      await revise(one.suppliers, (yaml) =>
        yaml.replace(
          "label: Price a day, type: number",
          "label: Price a day, type: number, internal: true",
        ),
      );
      assert.equal(await recheck(one.storeId), "column-internal");
      const two = await copyOf("Reworked");
      await revise(two.orders, (yaml) =>
        yaml.replace("via: sup, column: rate", "via: sup, column: phone"),
      );
      assert.equal(await recheck(two.storeId), "column-changed");
      const three = await copyOf("Put away");
      // Who made it puts it away, though others' tables name it.
      await fixture([
        "UPDATE documents SET deleted_at=clock_timestamp() WHERE id=$1",
        [three.suppliers],
      ]);
      assert.equal(await recheck(three.storeId), "table-in-trash");
      assert.equal(await recheck(randomUUID()), "copy-missing");
    },
  );

  await t.test(
    "an erased row counts as newer, also one the chart's copy only refers to",
    async () => {
      const { suppliers, south, orders, rows } = await world("Erased");
      const shown = async (title, columns) =>
        (await chartOf(title, [{ sourceDocumentId: orders, columns }])).taken[0]
          .storeId;
      const rated = await shown("Erased rate", ["no", "rate"]);
      const plain = await shown("Erased plain", ["no"]);
      assert.deepEqual(
        [await newer(rated), await newer(plain)],
        [false, false],
      );
      const { id, seq } = await seqOf(suppliers);
      assert.equal((await keptWith(rated)).erased[id], "0");
      await erase(suppliers, south);
      // No change says so, only the receipt.
      assert.equal((await seqOf(suppliers)).seq, seq);
      assert.deepEqual([await newer(rated), await newer(plain)], [true, false]);
      // Taken anew it knows of it.
      const again = await shown("Erased rate again", ["no", "rate"]);
      assert.equal((await keptWith(again)).erased[id], "1");
      assert.equal(await newer(again), false);
      // A row of the chart's own table has left the copy, which lacks nothing.
      await erase(orders, rows[0]);
      assert.equal(await newer(plain), false);
    },
  );

  await t.test(
    "a column that takes single values out of a whole table is in no chart's copy",
    async () => {
      const { suppliers, orders } = await world("Whole table");
      const best = (formula) => (yaml) =>
        yaml.replace(
          /^( *- \{ key: rate, .*)$/m,
          `$1\n  - { key: best, label: Best, type: formula, formula: "${formula}" }`,
        );
      await revise(suppliers, best("SUM(ALLROWS({rate}))"));
      await revise(orders, (yaml) =>
        yaml.replace(
          "\nviews:",
          "\n  - { key: far, label: Far, type: lookup, via: sup, column: best }\nviews:",
        ),
      );
      const own = [{ sourceDocumentId: suppliers, columns: ["name", "best"] }];
      const far = [{ sourceDocumentId: orders, columns: ["no", "far"] }];
      const waits = [
        (await chartOf("Sum of all", own)).taken[0].storeId,
        (await chartOf("Sum of all, far", far)).taken[0].storeId,
      ];
      for (const storeId of waits) assert.equal(await recheck(storeId), null);
      await revise(suppliers, (yaml) =>
        yaml.replace("SUM(ALLROWS", "MAX(ALLROWS"),
      );
      for (const storeId of waits)
        assert.equal(await recheck(storeId), "column-whole-table-value");
      for (const asked of [own, far])
        await assert.rejects(
          chartOf("Best of all", asked),
          refusedWith("column-whole-table-value"),
        );
      // Without that column both are taken.
      await chartOf("Names only", [{ ...own[0], columns: ["name"] }]);
      await chartOf("Numbers only", [{ ...far[0], columns: ["no"] }]);
    },
  );

  /**
   * Sends the author's own table `id` to Public, a next version too, and approves it: its place
   * there. `answers` is what it shows of other tables, where it reads any.
   */
  const tableToPublic = async (id, answers = {}) => {
    const at = await w.record(id);
    if (at.publishedAs) {
      // A next version names the publication it was made from, as the app saves it.
      const { rows } = await w.db.query(
        "SELECT source_bytes AS bytes FROM revisions WHERE id=$1",
        [at.headRevisionId],
      );
      await w.save(author, id, Buffer.from(rows[0].bytes).toString("utf8"));
    }
    const { headRevisionId } = await w.record(id);
    const proposal = ok(
      await send(author, "POST", "/api/v1/proposals", {
        ...(at.publishedAs
          ? { targetDocumentId: at.publishedAs }
          : { targetFolderId: area.children["public-assets"].id }),
        submittedDocumentId: id,
        submittedRevisionId: headRevisionId,
        expectedPublicationId: at.publishedAs
          ? (await w.record(at.publishedAs)).publicationId
          : null,
        summary: "For everyone",
        rows: "copy",
        ...answers,
      }),
      201,
    );
    const res = await w.approve(erin, proposal);
    assert.ok([200, 201].includes(res.status), res.body);
    return (await w.record(id)).publishedAs;
  };
  /**
   * Suppliers in Public, which belong to the author or (`theirs`) to somebody
   * else, and four waiting charts that read their rate: one shows it, one picks
   * its rows by it, one orders them by it, and one picks them by it through one
   * more table. `said()` is what the approval says of each.
   */
  const readingRates = async (title, theirs) => {
    const draft = await table(`${title} suppliers`);
    const [north] = await add(draft, [
      { name: "North", rate: 9 },
      { name: "South", rate: 2 },
    ]);
    const shown = await tableToPublic(draft);
    const ownedBy = (who) =>
      fixture([
        "UPDATE documents SET owner_id=$2 WHERE id=$1",
        [shown, who.actor.id],
      ]);
    await ownedBy(theirs ? stranger : author);
    const orders = await table(
      `${title} orders`,
      `${ordersText(`${title} orders`, shown)}  - { id: dear, name: Dear, kind: grid, filters: [{ key: rate, op: above, value: '5' }] }
  - { id: sorted, name: Sorted, kind: grid, sort: { key: rate } }
`,
    );
    await add(orders, [
      { no: "A1", days: 1, sup: "North" },
      { no: "A2", days: 2, sup: "South" },
    ]);
    const lines = await table(
      `${title} lines`,
      `${definition(`${title} lines`, "line", [
        "key: no, label: Line, type: text",
        `key: order, label: Order, type: link, table: ws/${orders}`,
        "key: far, label: Far, type: lookup, via: order, column: rate",
      ])}  - { id: dear, name: Dear, kind: grid, filters: [{ key: far, op: above, value: '5' }] }
`,
    );
    await add(lines, [
      { no: "L1", order: "A1" },
      { no: "L2", order: "A2" },
    ]);
    const copies = {};
    for (const [name, asked] of Object.entries({
      shown: { sourceDocumentId: orders, columns: ["no", "rate"] },
      filter: { sourceDocumentId: orders, view: "dear", columns: ["no"] },
      sort: { sourceDocumentId: orders, view: "sorted", columns: ["no"] },
      further: { sourceDocumentId: lines, view: "dear", columns: ["no"] },
    })) {
      const { taken } = await chartOf(`${title} ${name}`, [asked]);
      assert.equal(taken[0].may, true, name);
      copies[name] = taken[0].storeId;
    }
    // From here on the author sends the table again, as its owner.
    await ownedBy(author);
    const { publicationId } = await w.record(shown);
    return {
      ...{ draft, north, shown, publicationId, copies },
      said: async () => {
        const said = {};
        for (const [name, storeId] of Object.entries(copies))
          said[name] = await recheck(storeId);
        return said;
      },
    };
  };
  const ofAll = (said) => ({
    shown: said,
    filter: said,
    sort: said,
    further: said,
  });

  // Revert for these three, each fails: in takeFixedCopy (table-publishing.mjs) delete the line
  // `...picked,` in the call of publishedValues. Then only `shown` is as expected, and with
  // somebody else's table also all that leaves Public. The unit cases are in
  // table-fixed-source.test.mjs ("the published tables its view picks and orders rows by").
  for (const theirs of [false, true])
    await t.test(
      `a chart waits for the published table its view reads, ${theirs ? "somebody else's" : "the author's own"}`,
      async () => {
        const one = await readingRates(theirs ? "Borrowed" : "Owned", theirs);
        const { draft, north, shown, publicationId, copies, said } = one;
        assert.deepEqual(await stored(copies.filter), [{ no: "A1" }]);
        assert.deepEqual(await stored(copies.sort), [
          { no: "A2" },
          { no: "A1" },
        ]);
        assert.deepEqual(await stored(copies.further), [{ no: "L1" }]);
        for (const [name, storeId] of Object.entries(copies)) {
          const { published } = await keptWith(storeId);
          assert.deepEqual(published, { [shown]: publicationId }, name);
        }
        assert.deepEqual(await said(), ofAll(null));
        // Out of Public, and back where it was.
        const { folderId } = await w.record(shown);
        const moveTo = (id) =>
          fixture([
            "UPDATE documents SET folder_id=$2 WHERE id=$1",
            [shown, id],
          ]);
        await moveTo(w.brand.id);
        assert.deepEqual(await said(), ofAll("source-left-public"));
        await moveTo(folderId);
        assert.deepEqual(await said(), ofAll(null));
        // Published again with another rate, and the same columns.
        await change(draft, north, { rate: 3 });
        assert.equal(await tableToPublic(draft), shown);
        assert.notEqual((await w.record(shown)).publicationId, publicationId);
        assert.deepEqual(await said(), ofAll("source-left-public"));
      },
    );

  await t.test(
    "a published table loses the column a chart's view reads, and its draft has it again",
    async () => {
      const { draft, shown, said } = await readingRates("Without rate", true);
      const rate = /^ *- \{ key: rate, .*\n/m;
      await revise(draft, (yaml) => {
        assert.match(yaml, rate);
        return yaml.replace(rate, "");
      });
      assert.equal(await tableToPublic(draft), shown);
      // The column says so itself.
      assert.deepEqual(await said(), ofAll("column-gone"));
      // A removed column comes back only with the version that had it. The author restores it in
      // their own table: that publishes nothing, so Public stays without the column.
      const { publicationId } = await w.record(shown);
      const { headers, json } = await send(
        author,
        "GET",
        `/api/v1/documents/${draft}`,
      );
      const { rows } = await w.db.query(
        "SELECT id FROM revisions WHERE document_id=$1 ORDER BY created_at LIMIT 1",
        [draft],
      );
      ok(
        await send(
          author,
          "POST",
          `/api/v1/documents/${draft}/restore`,
          {
            revisionId: rows[0].id,
            expectedRevisionId: json.headRevisionId,
            summary: "With the rate again",
          },
          { "If-Match": headers.etag },
        ),
        201,
      );
      const { headRevisionId } = await w.record(draft);
      const { rows: now } = await w.db.query(
        "SELECT source_bytes AS bytes FROM revisions WHERE id=$1",
        [headRevisionId],
      );
      assert.match(Buffer.from(now[0].bytes).toString("utf8"), rate);
      assert.equal((await w.record(shown)).publicationId, publicationId);
      assert.deepEqual(await said(), ofAll("source-left-public"));
    },
  );

  await t.test(
    "nothing is copied from a fixed copy whose own table was deleted for good",
    async () => {
      const suppliers = await table("Gone suppliers");
      const [north] = await add(suppliers, [{ name: "North", rate: 7 }]);
      const orders = await table(
        "Gone orders",
        ordersText("Gone orders", suppliers),
      );
      await add(orders, [{ no: "G1", days: 1, sup: [{ id: north }] }]);
      const { headRevisionId } = await w.record(orders);
      const proposal = ok(
        await send(author, "POST", "/api/v1/proposals", {
          targetFolderId: area.children["public-assets"].id,
          submittedDocumentId: orders,
          submittedRevisionId: headRevisionId,
          expectedPublicationId: null,
          summary: "For everyone",
          sourceAnswers: [{ source: suppliers, answer: "show" }],
        }),
        201,
      );
      const res = await w.approve(erin, proposal);
      assert.ok([200, 201].includes(res.status), res.body);
      const shown = (await w.record(orders)).publishedAs;
      assert.ok(shown);
      await trash(author, suppliers);
      await keeps(suppliers, shown, ["published"]);
      await lose(suppliers);
      // The published table still shows the value, but no delete reaches it.
      await assert.rejects(
        chartOf("Of what is gone", [
          { sourceDocumentId: shown, columns: ["no", "rate"] },
        ]),
        refusedWith("source-removed"),
      );
      const { taken } = await chartOf("Of what is there", [
        { sourceDocumentId: shown, columns: ["no"] },
      ]);
      assert.deepEqual(await stored(taken[0].storeId), [{ no: "G1" }]);
    },
  );

  await t.test(
    "what is kept with a copy and not whole counts as no copy",
    async () => {
      const { orders } = await world("Not whole");
      const { chart, taken } = await chartOf("Not whole chart", [
        { sourceDocumentId: orders, columns: ["no"] },
      ]);
      const [{ storeId }] = taken;
      const kept = await keptWith(storeId);
      const put = (value) =>
        fixture([
          "UPDATE table_stores SET shown_columns=jsonb_set(shown_columns, '{taken}', $2::jsonb) WHERE id=$1",
          [storeId, JSON.stringify(value)],
        ]);
      for (const key of Object.keys(kept))
        for (const value of [null, 7, "x"]) {
          await put({ ...kept, [key]: value });
          assert.equal(await waiting(chart, orders), null, key);
          assert.equal(await recheck(storeId), "copy-missing", key);
          assert.equal(await newer(storeId), true, key);
        }
      await put(kept);
      assert.equal((await waiting(chart, orders)).storeId, storeId);
    },
  );

  await t.test(
    "one request with a table's own copies and a chart's of the same table",
    async () => {
      const suppliers = await table("Both suppliers");
      const [north] = await add(suppliers, [{ name: "North", rate: 7 }]);
      const orders = await table(
        "Both orders",
        ordersText("Both orders", suppliers),
      );
      await add(orders, [{ no: "B1", days: 1, sup: [{ id: north }] }]);
      const sendIt = async () => {
        const { headRevisionId } = await w.record(orders);
        return ok(
          await send(author, "POST", "/api/v1/proposals", {
            targetFolderId: area.children["public-assets"].id,
            submittedDocumentId: orders,
            submittedRevisionId: headRevisionId,
            expectedPublicationId: null,
            summary: "For everyone",
            sourceAnswers: [{ source: suppliers, answer: "show" }],
          }),
          201,
        );
      };
      const chartId = await parent("Beside the table", personal);
      const chartFor = async (proposal) => {
        const chart = {
          shownIn: chartId,
          proposalId: proposal.id,
          chartRevisionId: (await w.record(chartId)).headRevisionId,
        };
        const [{ storeId }] = await takeForChart(author, chart, [
          { sourceDocumentId: suppliers, columns: ["name", "phone"] },
        ]);
        return { chart, storeId };
      };
      const shownIn = async (storeId) =>
        (
          await w.db.query("SELECT shown_in FROM table_stores WHERE id=$1", [
            storeId,
          ])
        ).rows[0]?.shown_in;
      const back = await sendIt();
      const requested = (proposal) =>
        w.store.read((tx) =>
          publishing.requested(tx, {
            id: proposal.id,
            submittedDocumentId: orders,
          }),
        );
      const before = await requested(back);
      const sent = await chartFor(back);
      // The request says of the table what it said without the chart.
      assert.deepEqual(await requested(back), before);
      // Sent back: the table's own copies go, the chart's stays to look at.
      const own = async (proposal) =>
        (
          await w.db.query(
            "SELECT id FROM table_stores WHERE proposal_id=$1 AND source_document_id IS NULL",
            [proposal.id],
          )
        ).rows.length;
      assert.ok((await own(back)) > 0);
      await w.store.transaction((tx) =>
        publishing.drop(tx, back.id, { keepCharts: true }),
      );
      assert.equal(await own(back), 0);
      assert.equal(
        (await waiting(sent.chart, suppliers)).storeId,
        sent.storeId,
      );
      await w.store.transaction((tx) => publishing.drop(tx, back.id));
      assert.equal(await shownIn(sent.storeId), undefined);
      await decide(erin, back, "reject");

      const proposal = await sendIt();
      const { storeId } = await chartFor(proposal);
      assert.deepEqual(await stored(storeId), [{ name: "North" }]);
      assert.equal(await shownIn(storeId), chartId);
      const res = await w.approve(erin, proposal);
      assert.ok([200, 201].includes(res.status), res.body);
      // The table's own copies moved to its place in Public, the chart's did not.
      const shown = (await w.record(orders)).publishedAs;
      const { rows } = await w.db.query(
        "SELECT DISTINCT shown_in FROM table_stores WHERE proposal_id=$1 AND source_document_id IS NULL",
        [proposal.id],
      );
      assert.deepEqual(rows, [{ shown_in: shown }]);
      // It is still there, with its rows, where the chart is.
      assert.equal(await shownIn(storeId), chartId);
      assert.deepEqual(await stored(storeId), [{ name: "North" }]);
    },
  );

  await t.test(
    "a dump brings back how a chart's copy was taken, as it was",
    async () => {
      const { suppliers, orders } = await world("Brought back");
      const { id, chart, taken } = await chartOf("Brought back chart", [
        { sourceDocumentId: orders, columns: ["no", "rate"] },
      ]);
      const [{ storeId }] = taken;
      const kept = await keptWith(storeId);
      const stores = [await seqOf(orders), await seqOf(suppliers)];
      const ids = [storeId, ...stores.map((one) => one.id)];
      const before = await leftOf(ids);
      const lines = await dumped();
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
      const { skipped } = await restoreDump(lines, [id, orders, suppliers]);
      assert.deepEqual(skipped, []);
      assert.deepEqual(await leftOf(ids), before);
      assert.deepEqual(await keptWith(storeId), kept);
      // The tables have the keys and the change numbers the copy names.
      assert.deepEqual([await seqOf(orders), await seqOf(suppliers)], stores);
      assert.deepEqual(
        kept.seqs,
        Object.fromEntries(stores.map((one) => [one.id, one.seq])),
      );
      assert.equal(await newer(storeId), false);
      assert.equal(await recheck(storeId), null);
      assert.equal((await waiting(chart, orders)).storeId, storeId);
    },
  );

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
