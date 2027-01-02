/**
 * DG-588: a table published to Public with its rows, over HTTP, on its own
 * database. The table itself moves and its author goes on working in it, or
 * a fixed copy stands still. What it shows of a table the new readers may not
 * open is asked, refused without an answer that names the table, and then
 * fixed in the request: shown as it was, left out, or sent along. A reader
 * without rights is checked on the raw answers. A request declined leaves
 * nothing behind, and private answers never go along.
 *
 * Run: node scripts/test-managed-db.mjs --suite managed-table-publishing
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import pg from "pg";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { SHOWN_IN_PUBLIC } from "../../server/managed/table-in-public.mjs";
import { createTableHistoryServices } from "../../server/managed/table-history.mjs";
import { createTableRowServices } from "../../server/managed/table-row-services.mjs";
import { createStore } from "../../server/managed/table-rows.mjs";
import { MCP_PATH } from "../../server/managed/routes/mcp.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { writeTableRowsDump } from "../../server/managed/table-rows-dump.mjs";
import { runTrashPurge } from "../../server/managed/trash-purge.mjs";
import { HIDDEN_SOURCE } from "../../src/spec/table-formula.mjs";
import { applyTableRowsDump } from "../restore-table-rows.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import { chartOfTable } from "./helpers/chart-of-table.mjs";
import { restoreTools } from "./helpers/restore-world.mjs";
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

const suppliersText = (title = "Suppliers") =>
  definition(title, "supplier", [
    "key: name, label: Name, type: text",
    "key: phone, label: Phone, type: text",
    "key: rate, label: Day rate, type: number",
    "key: level, label: Level, type: choice, options: [Gold, Silver, Blocked]",
  ]);
const ordersText = (suppliers, title = "Orders") =>
  definition(title, "order", [
    "key: no, label: Order, type: text",
    "key: days, label: Days, type: number",
    `key: sup, label: Supplier, type: link, table: ws/${suppliers}`,
    "key: phone, label: Phone, type: lookup, via: sup, column: phone",
    "key: rate, label: Rate, type: lookup, via: sup, column: rate",
    "key: level, label: Level, type: lookup, via: sup, column: level",
    'key: cost, label: Cost, type: formula, formula: "{rate} * {days}"',
  ]);

test("DG-588 a table published to Public with its rows", async (t) => {
  // DG-593: runs once an approval or a save rewrote a table's cells, before it commits.
  let afterCells = null;
  // DG-593: runs inside a row write, between its preparation and its statement,
  // and inside a restore or an undelete before it locks the rows.
  let duringWrite = null;
  /** The server's `request-complete` entries, by request id. */
  const completed = new Map();
  const w = await templateWorld(t, {
    logger: (entry) => {
      if (entry?.event === "request-complete")
        completed.set(entry.requestId, entry);
    },
    seams: {
      createTableRowServices: (config) => {
        const services = createTableRowServices({
          ...config,
          beforeWrite: (tx, info) => duringWrite?.(tx, info),
        });
        return {
          ...services,
          applyDefinition: async (...args) => {
            const result = await services.applyDefinition(...args);
            await afterCells?.(...args);
            return result;
          },
        };
      },
      createTableHistoryServices: (config) =>
        createTableHistoryServices({
          ...config,
          beforeLock: (tx, info) => duringWrite?.(tx, info),
        }),
    },
    services: {
      apiKeyPepper: Buffer.alloc(32, 9).toString("base64url"),
      mcpEnabled: true,
      tableErasure: true,
    },
  });
  const { author } = w;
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
  const table = async (title, yaml, folderId = personal, who = author) =>
    ok(
      await send(who, "POST", "/api/v1/documents", {
        folderId,
        title,
        kind: "table",
        yaml,
        schemaVersion: "1",
        dependencySelections: [],
      }),
      201,
    ).id;
  const head = async (id, who = author) => {
    const res = await send(who, "GET", `/api/v1/documents/${id}`);
    return { ...ok(res), etag: res.headers.etag };
  };
  const rowsPath = (id) => `/api/v1/tables/${id}/rows`;
  const add = async (id, rows, who = author) =>
    ok(
      await send(who, "POST", rowsPath(id), {
        rows: rows.map((cells) => ({ cells })),
      }),
      201,
    ).rows.map((row) => row.id);
  const page = (id, who = author) => send(who, "GET", rowsPath(id));
  const read = async (id, who) => ok(await page(id, who));
  const cells = async (id, who) =>
    (await read(id, who)).rows.map((row) => row.cells);
  const change = async (id, rowId, set, who = author) => {
    const row = (await read(id, who)).rows.find((one) => one.id === rowId);
    return send(who, "PATCH", rowsPath(id), {
      rows: [{ rowId, version: row.version, cells: set }],
    });
  };
  const text = async (id) =>
    (
      await w.db.query(
        "SELECT convert_from(r.source_bytes,'UTF8') AS yaml FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1",
        [id],
      )
    ).rows[0].yaml;
  const submit = async (id, answers = {}, who = author) => {
    // A next version names the publication it was made from, as the app saves it.
    if ((await head(id, who)).publishedAs)
      await w.save(who, id, await text(id));
    const d = await head(id, who);
    return send(who, "POST", "/api/v1/proposals", {
      ...(d.publishedAs
        ? { targetDocumentId: d.publishedAs }
        : { targetFolderId: toFolder }),
      submittedDocumentId: id,
      submittedRevisionId: d.headRevisionId,
      expectedPublicationId: d.publishedAs
        ? (
            await w.db.query(
              "SELECT publication_id FROM documents WHERE id=$1",
              [d.publishedAs],
            )
          ).rows[0].publication_id
        : null,
      summary: "For everyone",
      ...answers,
    });
  };
  const publishedAs = async (id) =>
    (await w.db.query("SELECT published_as FROM documents WHERE id=$1", [id]))
      .rows[0].published_as;
  const approve = async (proposal) => {
    const res = await w.approve(erin, proposal);
    assert.ok([200, 201].includes(res.status), res.body);
    return res.json;
  };
  const publish = async (id, answers) => {
    await approve(ok(await submit(id, answers), 201));
    return publishedAs(id);
  };
  const stores = async (where, values) =>
    (
      await w.db.query(
        `SELECT kind, document_id, shown_in, row_count::int AS n FROM table_stores WHERE ${where} ORDER BY kind`,
        values,
      )
    ).rows;
  const refused = (res, code, words = []) => {
    assert.equal(res.status, 422, res.body);
    assert.ok(res.body.includes(`"${code}"`), res.body);
    for (const word of words) assert.ok(res.body.includes(word), res.body);
  };
  /** A save as the app sends it: what is in Public is published with it. */
  const write = async (id, change, who = author) => {
    const at = await head(id, who);
    return send(
      who,
      "POST",
      `/api/v1/documents/${id}/revisions`,
      {
        expectedRevisionId: at.headRevisionId,
        yaml: change(await text(id)),
        schemaVersion: "1",
        summary: "Changed",
      },
      { "If-Match": at.etag },
    );
  };
  /** `{ id, [key]: table id }` of a new workbook, its tables given by key. */
  const workbook = async (title, tables, folderId = personal, who = author) => {
    const made = ok(
      await send(who, "POST", "/api/v1/workbooks", {
        folderId,
        yaml: `workbook: 1\ntitle: ${title}\n`,
        rows: "empty",
        tables: Object.entries(tables).map(([key, yaml]) => ({ key, yaml })),
      }),
      201,
    );
    return {
      id: made.document.id,
      ...Object.fromEntries(made.tables.map(({ key, id }) => [key, id])),
    };
  };
  const tablesOf = async (id, who) =>
    ok(await send(who, "GET", `/api/v1/documents/${id}/tables`)).tables.map(
      ({ title }) => title,
    );
  const planOf = async (id) =>
    ok(await send(author, "GET", `/api/v1/tables/${id}/publish-plan`));
  const trash = async (id, who = author) =>
    send(who, "DELETE", `/api/v1/documents/${id}`, undefined, {
      "If-Match": (await head(id, who)).etag,
    });
  /** A raw answer without ids and times, whose digits may hold any number. */
  const said = (body) =>
    body
      .replace(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, "")
      .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "");
  /** Two private suppliers in use, one that no order names, and two orders. */
  const world = async () => {
    const suppliers = await table("Suppliers", suppliersText());
    const [north, south, secret] = await add(suppliers, [
      { name: "North", phone: "555-1001", rate: 1450, level: "Gold" },
      { name: "South", phone: "555-1002", rate: 1100, level: "Silver" },
      { name: "Hushhush", phone: "555-9999", rate: 7777, level: "Blocked" },
    ]);
    const orders = await table("Orders", ordersText(suppliers));
    const [first, second] = await add(orders, [
      { no: "A1", days: 2, sup: "North" },
      { no: "A2", days: 3, sup: "South" },
    ]);
    return { suppliers, north, south, secret, orders, first, second };
  };

  await t.test("the table itself moves, and stays one table", async () => {
    const id = await table("Plain", suppliersText("Plain"));
    const [row] = await add(id, [{ name: "One", rate: 1 }]);
    const proposal = ok(await submit(id, { rows: "move" }), 201);
    assert.equal((await page(id, eva)).status, 404);
    // Rows go on living while the request waits.
    ok(await change(id, row, { rate: 2 }));
    await approve(proposal);
    const shown = await publishedAs(id);
    assert.notEqual(shown, null);
    assert.deepEqual(await cells(shown, eva), [{ name: "One", rate: 2 }]);
    assert.deepEqual(await cells(id), [{ name: "One", rate: 2 }]);
    assert.deepEqual(await stores("document_id=ANY($1)", [[id, shown]]), [
      { kind: "table", document_id: shown, shown_in: null, n: 1 },
    ]);
    // The entry in Personal opens the same rows.
    ok(await change(id, row, { rate: 3 }));
    assert.equal((await cells(shown, eva))[0].rate, 3);
    // A reader reads.
    assert.equal(
      (
        await send(eva, "POST", rowsPath(shown), {
          rows: [{ cells: { name: "No" } }],
        })
      ).status,
      403,
    );
  });

  await t.test("a fixed copy stands still, and can be renewed", async () => {
    const id = await table("Copied", suppliersText("Copied"));
    const [row] = await add(id, [{ name: "One", rate: 1 }]);
    const shown = await publish(id, { rows: "copy" });
    ok(await change(id, row, { rate: 5 }));
    await add(id, [{ name: "Two" }]);
    assert.deepEqual(await cells(shown, eva), [{ name: "One", rate: 1 }]);
    refused(await submit(id, { rows: "move" }), "way-fixed");
    assert.equal(await publish(id), shown);
    assert.deepEqual(
      (await cells(shown, eva)).map(({ name }) => name),
      ["One", "Two"],
    );
    assert.deepEqual(
      (await stores("shown_in=$1", [shown])).map(({ kind, n }) => [kind, n]),
      [["copy", 2]],
    );
  });

  await t.test("a deleted row leaves the fixed copy at once", async () => {
    const id = await table("Erased", suppliersText("Erased"));
    const [row] = await add(id, [{ name: "Gone" }, { name: "Stays" }]);
    const shown = await publish(id, { rows: "copy" });
    const { version } = (await read(id)).rows.find((one) => one.id === row);
    ok(
      await send(author, "DELETE", rowsPath(id), {
        rows: [{ rowId: row, version }],
      }),
    );
    assert.deepEqual(await cells(shown, eva), [{ name: "Stays" }]);
  });

  await t.test("a private source needs an answer that names it", async () => {
    const { suppliers, orders } = await world();
    const res = await submit(orders);
    refused(res, "answer-missing", [
      "Suppliers",
      suppliers,
      "Supplier, Phone, Rate and Level",
    ]);
    refused(
      await submit(orders, {
        sourceAnswers: [
          { source: suppliers, answer: "show" },
          { source: suppliers, answer: "leave-out" },
        ],
      }),
      "answer-twice",
    );
    const stranger = randomUUID();
    refused(
      await submit(orders, {
        sourceAnswers: [
          { source: suppliers, answer: "show" },
          { source: stranger, answer: "show" },
        ],
      }),
      "not-asked",
      [stranger],
    );
    // A refusal leaves no request and no copy.
    assert.deepEqual(await stores("shown_in=$1", [orders]), []);
    assert.equal(
      (
        await w.db.query(
          "SELECT count(*)::int AS n FROM proposals WHERE submitted_document_id=$1",
          [orders],
        )
      ).rows[0].n,
      0,
    );
  });

  await t.test("shown as they are today, and nothing else", async () => {
    const { suppliers, north, orders } = await world();
    const proposal = ok(
      await submit(orders, {
        sourceAnswers: [{ source: `ws/${suppliers}`, answer: "show" }],
      }),
      201,
    );
    ok(await change(suppliers, north, { phone: "555-7000", rate: 9 }));
    await approve(proposal);
    const shown = await publishedAs(orders);
    const res = await page(shown, eva);
    const [first] = ok(res).rows;
    assert.equal(first.cells.sup[0].text, "North");
    assert.equal(first.cells.rate, 1450);
    assert.equal(first.cells.phone, "555-1001");
    assert.equal(first.cells.level, "Gold");
    assert.equal(first.cells.cost, 2900);
    for (const word of ["Hushhush", "555-9999", "7777", "Blocked", "555-7000"])
      assert.ok(!said(res.body).includes(word), word);
    // Everyone reads the same there, its author too.
    assert.equal((await cells(shown))[0].rate, 1450);
    assert.equal((await page(suppliers, eva)).status, 404);
    // The author's own entry goes on with today's.
    assert.equal((await cells(orders))[0].rate, 9);
  });

  /**
   * Firms named by the person who leads them, and visits to them: what the
   * firms work out from a person is shown where a visit names one.
   */
  const led = async (named = "{lead}") => {
    const firms = await table(
      "Led firms",
      definition("Led firms", "firm", [
        "key: lead, label: Lead, type: person",
        `key: called, label: Called, type: formula, formula: "${named}"`,
        `key: cut, label: Cut, type: formula, formula: "LEFT({lead},8)"`,
        `key: digits, label: Digits, type: formula, formula: 'FIND("-",{lead})'`,
      ]),
    );
    const known = author.actor.id;
    const unknown = randomUUID();
    const [first, second, later] = await add(firms, [
      { lead: known },
      { lead: unknown },
      { lead: known },
    ]);
    const visits = await table(
      "Visits",
      definition("Visits", "visit", [
        "key: no, label: Visit, type: text",
        `key: firm, label: Firm, type: link, table: ws/${firms}`,
        "key: cut, label: Cut, type: lookup, via: firm, column: cut",
        "key: digits, label: Digits, type: lookup, via: firm, column: digits",
      ]),
    );
    const [one] = await add(visits, [
      { no: known, firm: [{ id: first }] },
      { no: "V2", firm: [{ id: second }] },
    ]);
    return { firms, visits, known, first, second, later, one };
  };
  /** The cells of the copies of kind `kind` that `shown` shows, as stored. */
  const copied = async (shown, kind) =>
    (
      await w.db.query(
        "SELECT r.id, r.cells FROM table_rows r JOIN table_stores s ON s.id=r.store_id WHERE s.shown_in=$1 AND s.kind=$2 ORDER BY r.position",
        [shown, kind],
      )
    ).rows;

  await t.test("a copy names people and holds nothing of an id", async () => {
    const { firms, visits, known, first, second } = await led();
    const shown = await publish(visits, {
      rows: "copy",
      sourceAnswers: [{ source: firms, answer: "show" }],
    });
    const byId = async (kind) =>
      Object.fromEntries(
        (await copied(shown, kind)).map(({ id, cells }) => [id, cells]),
      );
    // Somebody unknown here has no name; a cut id and a number from one are empty.
    assert.deepEqual(await byId("source"), {
      [first]: { called: "Author" },
      [second]: {},
    });
    // The name Atlas took for a link stays behind, and a text someone typed
    // stays, whatever it looks like.
    const kept = (await copied(shown, "copy")).map(({ cells }) => cells);
    assert.deepEqual(kept, [
      { no: known, firm: [{ id: first, t: "", p: true }] },
      { no: "V2", firm: [{ id: second, t: "", p: true }] },
    ]);
    const [row] = await cells(shown, eva);
    assert.equal(row.firm[0].text, "Author");
    assert.equal(row.cut, undefined);
    assert.equal(row.digits, undefined);

    // A row added after publishing goes the same way, and so does the question.
    const moved = await led();
    const there = await publish(moved.visits, {
      sourceAnswers: [{ source: moved.firms, answer: "show" }],
    });
    const asked = await change(moved.visits, moved.one, {
      firm: [{ id: moved.later }],
    });
    assert.equal(asked.status, 409, asked.body);
    assert.deepEqual(asked.json.shows[0].rows, [
      { id: moved.later, text: "Author" },
    ]);
    const { version } = (await read(moved.visits)).rows.find(
      ({ id }) => id === moved.one,
    );
    ok(
      await send(author, "PATCH", rowsPath(moved.visits), {
        rows: [
          {
            rowId: moved.one,
            version,
            cells: { firm: [{ id: moved.later }] },
          },
        ],
        confirm: true,
      }),
    );
    assert.deepEqual(
      (await copied(there, "source")).find(({ id }) => id === moved.later)
        .cells,
      { called: "Author" },
    );
  });

  await t.test(
    "the publisher and the reviewer read what stays empty",
    async () => {
      const { firms, visits } = await led();
      const notes = [
        ["cut", "Cut"],
        ["digits", "Digits"],
      ].map(([key, label]) => ({
        key,
        label,
        message: `${label} in Led firms uses a person in a way that cannot be published yet, so it is left empty.`,
      }));
      // Before anything is sent: only what showing it takes, never a name or id.
      const [source] = (await planOf(visits)).sources;
      assert.deepEqual(source.notes, notes);
      // The request keeps what applied when its copy was taken.
      const proposal = ok(
        await submit(visits, {
          rows: "copy",
          sourceAnswers: [{ source: firms, answer: "show" }],
        }),
        201,
      );
      const at = `/api/v1/proposals/${proposal.id}/table`;
      const shownTo = async (who) =>
        ok(await send(who, "GET", at)).table.sources[0];
      assert.deepEqual((await shownTo(erin)).notes, notes);
      assert.deepEqual((await shownTo(author)).notes, notes);
      // One sent before notes were kept says nothing.
      await w.db.query(
        "UPDATE table_publication_answers SET answers=answers-'notes' WHERE proposal_id=$1",
        [proposal.id],
      );
      assert.ok(!("notes" in (await shownTo(erin))));
      await approve(proposal);
      const { body } = await page(await publishedAs(visits), eva);
      assert.ok(!body.includes("cannot be published yet"), body);

      // A table that uses no person has none, and neither has one left out.
      const { suppliers, orders } = await world();
      assert.ok(!("notes" in (await planOf(orders)).sources[0]));
      ok(
        await submit(orders, {
          sourceAnswers: [{ source: suppliers, answer: "leave-out" }],
        }),
        201,
      );
      const other = await led();
      const without = ok(
        await submit(other.visits, {
          sourceAnswers: [{ source: other.firms, answer: "leave-out" }],
        }),
        201,
      );
      const [left] = ok(
        await send(erin, "GET", `/api/v1/proposals/${without.id}/table`),
      ).table.sources;
      assert.ok(!("notes" in left));
    },
  );

  await t.test("a note names no column that must stay hidden", async () => {
    const { firms, visits } = await led();
    // Marked only for us: the sentence is there, its name is not.
    await w.save(
      author,
      firms,
      (await text(firms)).replace(/key: cut,/, "key: cut, internal: true,"),
    );
    const [marked] = (await planOf(visits)).sources;
    assert.deepEqual(marked.notes.map(({ key }) => key ?? null).sort(), [
      "digits",
      null,
    ]);
    assert.ok(!JSON.stringify(marked.notes).includes("Cut"));
    // A column of the table that nothing here shows is not in any note.
    await w.save(
      author,
      visits,
      (await text(visits)).replace(/^.*column: digits.*\n/m, ""),
    );
    const [fewer] = (await planOf(visits)).sources;
    assert.equal(fewer.notes.length, 1);
    assert.ok(!JSON.stringify(fewer.notes).includes("Digits"));

    // Somebody else's table: shown to nobody by this person, so no note.
    const theirs = await table(
      "Their firms",
      definition("Their firms", "firm", [
        "key: lead, label: Lead, type: person",
        `key: cut, label: Unseen, type: formula, formula: "LEFT({lead},8)"`,
      ]),
      w.brand.id,
      w.owner,
    );
    const mine = await table(
      "Borrowed visits",
      definition("Borrowed visits", "visit", [
        "key: no, label: Visit, type: text",
        `key: firm, label: Firm, type: link, table: ws/${theirs}`,
        "key: cut, label: Borrowed, type: lookup, via: firm, column: cut",
      ]),
    );
    const plan = await planOf(mine);
    assert.equal(plan.sources[0].mine, false);
    assert.ok(!("notes" in plan.sources[0]));
    assert.ok(!JSON.stringify(plan).includes("cannot be published yet"));
  });

  await t.test("a name made from an id is no name in Public", async () => {
    const { firms, visits, known, first } = await led("RIGHT({lead},12)");
    const shown = await publish(visits, {
      rows: "copy",
      sourceAnswers: [{ source: firms, answer: "show" }],
    });
    assert.deepEqual(
      (await copied(shown, "source")).map(({ cells }) => cells),
      [{}, {}],
    );
    assert.deepEqual((await copied(shown, "copy"))[0].cells, {
      no: known,
      firm: [{ id: first, t: "", p: true }],
    });
    const { body } = await page(shown, eva);
    assert.ok(!body.replaceAll(known, "").includes(known.slice(-12)), body);
  });

  /** The links of the table `id` itself, as stored: `[[entry]]`, a list a row. */
  const linksOf = async (id) =>
    (
      await w.db.query(
        "SELECT r.cells->'firm' AS firm FROM table_rows r JOIN table_stores s ON s.id=r.store_id WHERE s.document_id=$1 ORDER BY r.position",
        [id],
      )
    ).rows.map(({ firm }) => firm);
  const drop = async (id, rowId) => {
    const { version } = (await read(id)).rows.find((one) => one.id === rowId);
    ok(
      await send(author, "DELETE", rowsPath(id), {
        rows: [{ rowId, version }],
      }),
    );
  };

  await t.test(
    "a name a link took before the naming changed is not copied",
    async () => {
      const show = (firms) => ({
        rows: "copy",
        sourceAnswers: [{ source: firms, answer: "show" }],
      });
      // Named by the person when linked, by a text column since.
      const added = await led();
      assert.equal((await linksOf(added.visits))[0][0].t, added.known);
      ok(
        await write(added.firms, (yaml) =>
          yaml.replace(
            "columns:\n",
            "columns:\n  - { key: name, label: Name, type: text }\n",
          ),
        ),
        201,
      );
      const first = await publish(added.visits, show(added.firms));
      assert.deepEqual(
        (await copied(first, "copy")).map(({ cells }) => cells.firm[0].t),
        ["", ""],
      );
      assert.equal((await cells(first, eva))[0].firm[0].text, "");
      // Its own rows stay as they are.
      assert.equal((await linksOf(added.visits))[0][0].t, added.known);

      // Named by a piece of the id when linked, by the person since.
      const turned = await led("LEFT({lead},8)");
      assert.equal(
        (await linksOf(turned.visits))[0][0].t,
        turned.known.slice(0, 8),
      );
      ok(
        await write(turned.firms, (yaml) =>
          yaml.replace(
            `label: Called, type: formula, formula: "LEFT({lead},8)"`,
            `label: Called, type: formula, formula: "{lead}"`,
          ),
        ),
        201,
      );
      const second = await publish(turned.visits, show(turned.firms));
      assert.deepEqual(
        (await copied(second, "copy")).map(({ cells }) => cells.firm[0].t),
        ["", ""],
      );
      assert.equal((await cells(second, eva))[0].firm[0].text, "Author");
    },
  );

  await t.test(
    "a copy keeps no name of a row or a table that is gone",
    async () => {
      const { firms, visits, first, second } = await led();
      await drop(firms, first);
      const shown = await publish(visits, {
        rows: "copy",
        sourceAnswers: [{ source: firms, answer: "show" }],
      });
      assert.deepEqual(
        (await copied(shown, "copy")).map(({ cells }) => cells.firm),
        [[{ id: first, t: "", p: true }], [{ id: second, t: "", p: true }]],
      );
      assert.equal((await cells(shown, eva))[0].firm, undefined);

      // A table in the Trash is closed to the person who publishes.
      const other = await led();
      assert.equal((await linksOf(other.visits))[0][0].t, other.known);
      const res = await trash(other.firms);
      assert.ok([200, 204].includes(res.status), res.body);
      const without = await publish(other.visits, {
        rows: "copy",
        sourceAnswers: [{ source: other.firms, answer: "leave-out" }],
      });
      assert.deepEqual(
        (await copied(without, "copy")).map(({ cells }) => cells.firm[0].t),
        ["", ""],
      );
    },
  );

  /** The document `id` goes to the Trash. */
  const away = async (id) => {
    const res = await trash(id);
    assert.ok([200, 204].includes(res.status), res.body);
  };
  /**
   * `[sql, values]` statements in one transaction in which no trigger runs: state
   * is set as a fixture, without a grant, a version or an audit row of its own.
   * It never waits long for a lock.
   */
  const fixture = async (...statements) => {
    await w.db.query("BEGIN");
    try {
      await w.db.query("SET LOCAL session_replication_role = replica");
      await w.db.query("SET LOCAL lock_timeout = '1500ms'");
      for (const [sql, values] of statements) await w.db.query(sql, values);
      await w.db.query("COMMIT");
    } catch (error) {
      await w.db.query("ROLLBACK");
      throw error;
    }
  };
  const DAY_MS = 86_400_000;
  let purges = 0;
  /**
   * What the real purge (preview, then apply) says about the entry `id`, a
   * document or with `folder` a folder. Each call gives it an older day than any
   * call before, so that nothing else in the Trash is due. `hooks` is asked with
   * `{ live, trashed }`: take the entry out of the Trash, and put it back.
   */
  const dueEntry = async (
    id,
    { folder = false, client = w.db, hooks = () => ({}) } = {},
  ) => {
    purges += 1;
    const day = Date.UTC(2023, 0, 1) - purges * 60 * DAY_MS;
    const at = (when) => [
      `UPDATE ${folder ? "folders" : "documents"} SET deleted_at=$2::timestamptz WHERE id=$1`,
      [id, when],
    ];
    const old = at(new Date(day).toISOString());
    const administrator = (is) => [
      "UPDATE subjects SET atlas_administrator=$2 WHERE id=$1",
      [erin.actor.id, is],
    ];
    const { rows: was } = await w.db.query(
      "SELECT atlas_administrator AS is FROM subjects WHERE id=$1",
      [erin.actor.id],
    );
    await fixture(old, administrator(true));
    const purge = (options) =>
      runTrashPurge({
        client,
        actorId: erin.actor.id,
        purgeAfterDays: 30,
        now: new Date(day + 31 * DAY_MS).toISOString(),
        ...options,
      });
    let plan, done;
    try {
      plan = await purge({});
      done = await purge({
        apply: true,
        expectPlan: plan.planDigest,
        hooks: hooks({
          live: () => fixture(at(null)),
          trashed: () => fixture(old),
        }),
      });
    } finally {
      await fixture(administrator(was[0].is));
    }
    assert.deepEqual(
      done.entries.map((entry) => entry.id),
      [id],
      "only this entry is due",
    );
    return done.entries[0];
  };
  /** `id`, in the Trash, is removed for good. */
  const released = async (id, options) => {
    const entry = await dueEntry(id, options);
    assert.equal(entry.result, "purged", JSON.stringify(entry));
  };
  /** The table `id` goes to the Trash, and with `forGood` is deleted for good. */
  const gone = async (id, forGood) => {
    await away(id);
    if (forGood) await released(id);
  };
  /**
   * The table `id` is deleted for good although copies of it are there. The
   * purge keeps it then (DG-593), so this is how it is after a purge from before
   * that rule, or after an operator's restore of a copy without its table: the
   * ties are taken away for the purge, and the copies name the table again after it.
   */
  const lost = async (id) => {
    await away(id);
    const { rows } = await w.db.query(
      "SELECT id FROM table_stores WHERE document_id=$1",
      [id],
    );
    const own = rows[0].id;
    const nobody = randomUUID();
    const renamed = (from, to) => [
      "UPDATE table_stores SET source_store_id=$2 WHERE source_store_id=$1",
      [from, to],
    ];
    await fixture(renamed(own, nobody), [
      "DELETE FROM table_links l USING table_stores s WHERE s.id=l.store_id AND l.target_store_id=$1 AND s.kind IN ('source','numbers')",
      [own],
    ]);
    await released(id);
    await fixture(renamed(nobody, own));
  };
  /** What Orders asks about a table its author can not read any more. */
  const asksOfGone = async (orders, suppliers) => {
    const { sources } = await planOf(orders);
    assert.equal(sources.length, 1);
    const [source] = sources;
    assert.deepEqual(
      {
        documentId: source.documentId,
        title: source.title,
        mine: source.mine,
        columns: source.columns,
        usedRows: source.usedRows,
        rowCount: source.rowCount,
        sourceColumns: source.sourceColumns,
        shownColumns: source.shownColumns,
        answers: source.answers,
        before: source.before,
      },
      {
        documentId: suppliers,
        title: null,
        mine: false,
        columns: ["Supplier", "Phone", "Rate", "Level"],
        usedRows: 0,
        rowCount: null,
        sourceColumns: [],
        shownColumns: [],
        answers: ["leave-out"],
        before: null,
      },
    );
  };
  /** The copy in Public shows the orders and nothing of the suppliers. */
  const withoutSuppliers = async (shown) => {
    const res = await page(shown, eva);
    const body = ok(res);
    assert.deepEqual(
      body.rows.map(({ cells: { no, days } }) => [no, days]),
      [
        ["A1", 2],
        ["A2", 3],
      ],
    );
    for (const word of ["North", "South", "555-", "1450", "2900", "Gold"])
      assert.ok(!said(res.body).includes(word), `${word}: ${res.body}`);
  };

  for (const [how, forGood] of [
    ["in the Trash", false],
    ["deleted for good", true],
  ])
    await t.test(
      `a table whose linked table is ${how} is published without it`,
      async () => {
        const { suppliers, orders } = await world();
        await gone(suppliers, forGood);
        await asksOfGone(orders, suppliers);
        refused(await submit(orders, { rows: "copy" }), "answer-missing", [
          "a table you cannot open",
        ]);
        const shown = await publish(orders, {
          rows: "copy",
          sourceAnswers: [{ source: suppliers, answer: "leave-out" }],
        });
        await withoutSuppliers(shown);
      },
    );

  await t.test(
    "an earlier answer to show a table that is gone is not offered again",
    async () => {
      const { suppliers, orders } = await world();
      await publish(orders, {
        rows: "copy",
        sourceAnswers: [{ source: suppliers, answer: "show" }],
      });
      assert.equal((await planOf(orders)).sources[0].before, "show");
      await gone(suppliers, false);
      await asksOfGone(orders, suppliers);
      const shown = await publish(orders, {
        rows: "copy",
        sourceAnswers: [{ source: suppliers, answer: "leave-out" }],
      });
      await withoutSuppliers(shown);
      // The answer that is still offered is handed back.
      assert.equal((await planOf(orders)).sources[0].before, "leave-out");
    },
  );

  await t.test(
    "a row write asks about another table while a linked table is gone",
    async () => {
      const { suppliers } = await world();
      const depots = await table(
        "Depots",
        definition("Depots", "depot", ["key: name, label: Name, type: text"]),
      );
      const [, west] = await add(depots, [{ name: "East" }, { name: "West" }]);
      const orders = await table(
        "Orders",
        ordersText(suppliers).replace(
          "columns:\n",
          `columns:\n  - { key: depot, label: Depot, type: link, table: ws/${depots} }\n`,
        ),
      );
      const [first] = await add(orders, [
        { no: "A1", days: 2, sup: "North", depot: "East" },
      ]);
      const shown = await publish(orders, {
        sourceAnswers: [
          { source: suppliers, answer: "show" },
          { source: depots, answer: "show" },
        ],
      });
      await gone(suppliers, false);
      // The write goes through the entry whose rows moved to Public, and
      // newly shows a row of the table that is still there.
      const asked = await change(orders, first, { depot: "West" });
      assert.equal(asked.status, 409, asked.body);
      assert.equal(asked.json.code, "needs-confirmation");
      assert.deepEqual(asked.json.shows, [
        {
          documentId: depots,
          title: "Depots",
          columns: ["Name"],
          rows: [{ id: west, text: "West" }],
          count: 1,
        },
      ]);
      const { version } = (await read(orders)).rows.find(
        (row) => row.id === first,
      );
      ok(
        await send(author, "PATCH", rowsPath(orders), {
          rows: [{ rowId: first, version, cells: { depot: "West" } }],
          confirm: true,
        }),
      );
      assert.equal((await cells(shown, eva))[0].depot[0].text, "West");
    },
  );

  await t.test("a copy still names and sorts by the linked rows", async () => {
    const orderBy = async (id, sort) =>
      ok(await send(eva, "GET", `${rowsPath(id)}?sort=${sort}`)).rows.map(
        ({ cells: { no, firm } }) => [no, firm[0].text],
      );
    for (const [columns, one, two] of [
      [
        "- { key: name, label: Name, type: text }",
        { name: "B" },
        { name: "A" },
      ],
      // Named by a formula, which is worked out when the copy is read.
      [
        `- { key: ok, label: Agreed, type: check }\n  - { key: called, label: Called, type: formula, formula: 'IF({ok},"B","A")' }`,
        { ok: true },
        { ok: false },
      ],
    ]) {
      const firms = await table(
        "Open firms",
        `table: 1\ntitle: Open firms\none: firm\ncolumns:\n  ${columns}\nviews:\n  - { id: all, name: All, kind: grid }\n`,
      );
      const [b, a] = await add(firms, [one, two]);
      const visits = await table(
        "Visits",
        definition("Visits", "visit", [
          "key: no, label: Visit, type: text",
          `key: firm, label: Firm, type: link, table: ws/${firms}`,
        ]),
      );
      await add(visits, [
        { no: "V1", firm: [{ id: b }] },
        { no: "V2", firm: [{ id: a }] },
      ]);
      await publish(firms);
      const shown = await publish(visits, { rows: "copy" });
      const byName = [
        ["V2", "A"],
        ["V1", "B"],
      ];
      assert.deepEqual(await orderBy(shown, "firm"), byName);
      assert.deepEqual(await orderBy(shown, "-firm"), [...byName].reverse());
      // Gone after publishing: the reader is told so, without its name.
      await drop(firms, a);
      const [, gone] = (await read(shown, eva)).rows;
      assert.deepEqual(gone.cells.firm, [{ id: a, text: "", deleted: true }]);
    }
  });

  await t.test("left out, and locked with what it works out", async () => {
    const { suppliers, orders } = await world();
    const shown = await publish(orders, {
      sourceAnswers: [{ source: suppliers, answer: "leave-out" }],
    });
    const res = await page(shown, eva);
    const body = ok(res);
    assert.deepEqual(
      body.rows.map(({ cells: { no, days } }) => [no, days]),
      [
        ["A1", 2],
        ["A2", 3],
      ],
    );
    for (const word of ["North", "South", "555-", "1450", "2900", "Gold"])
      assert.ok(!said(res.body).includes(word), `${word}: ${res.body}`);
    assert.deepEqual([...body.leftOut].sort(), [
      "cost",
      "level",
      "phone",
      "rate",
      "sup",
    ]);
    assert.equal((await cells(orders))[0].rate, 1450);
    // The author's entry still shows them all, and names the ones Public does not.
    const mine = ok(await page(orders));
    assert.deepEqual([...mine.leftOut].sort(), [...body.leftOut].sort());
    assert.deepEqual(mine.hiddenColumns, []);
  });

  await t.test("sent along, each table is asked for itself", async () => {
    const { suppliers, orders } = await world();
    const proposal = ok(
      await submit(orders, {
        sourceAnswers: [{ source: suppliers, answer: "publish" }],
      }),
      201,
    );
    const also = (
      await w.db.query(
        "SELECT id, submitted_revision_id, expected_publication_id FROM proposals WHERE submitted_document_id=$1 AND status='submitted'",
        [suppliers],
      )
    ).rows;
    assert.equal(also.length, 1);
    await approve(proposal);
    const shown = await publishedAs(orders);
    // Until its own approval the suppliers stay closed.
    assert.ok(!(await page(shown, eva)).body.includes("555-1001"));
    await approve({
      id: also[0].id,
      submittedRevisionId: also[0].submitted_revision_id,
      expectedPublicationId: also[0].expected_publication_id,
    });
    assert.equal((await cells(shown, eva))[0].phone, "555-1001");
    const { inPublic } = ok(
      await send(author, "GET", `/api/v1/tables/${orders}/publish-plan`),
    );
    assert.deepEqual([inPublic.shows, inPublic.stays], [[], ["Suppliers"]]);
  });

  await t.test("another person's table cannot be shown or sent", async () => {
    const brand = w.brand.id;
    const suppliers = await table(
      "Theirs",
      suppliersText("Theirs"),
      brand,
      w.owner,
    );
    await add(suppliers, [{ name: "North", phone: "555-1001" }], w.owner);
    const orders = await table("Orders", ordersText(suppliers));
    await add(orders, [{ no: "A1", sup: "North" }]);
    for (const answer of ["show", "publish"])
      refused(
        await submit(orders, {
          sourceAnswers: [{ source: suppliers, answer }],
        }),
        "answer-not-offered",
        ["is not yours to show"],
      );
  });

  /** A table of somebody else the author may read, published with its rows (or a copy of them): `{ draft, shown, row }`. */
  const theirs = async (title, rows = "move") => {
    const draft = await table(title, suppliersText(title), w.brand.id, w.owner);
    const [row] = await add(
      draft,
      [{ name: "North", phone: "555-1001", rate: 1450, level: "Gold" }],
      w.owner,
    );
    await approve(ok(await submit(draft, { rows }, w.owner), 201));
    return { draft, shown: await publishedAs(draft), row };
  };
  /** The real move of a published table, by an administrator. */
  const moveTo = async (id, destinationFolderId) => {
    const at = `/api/v1/documents/${id}`;
    const preview = ok(
      await send(erin, "POST", `${at}/move-preview`, { destinationFolderId }),
    );
    ok(
      await send(
        erin,
        "POST",
        `${at}/move`,
        {
          previewId: preview.id,
          destinationFolderId,
          expectedDestinationEtag: preview.destinationEtag,
          acknowledgeExposure: preview.broadensAccess,
        },
        { "If-Match": preview.sourceEtag },
      ),
    );
  };
  /** A team folder whose people are its owner Erin and the author. */
  const team = (await w.restricted("Team", erin, [[author, "contributor"]])).id;
  /**
   * Two tables of the author that read `source` through a private one of
   * theirs (`lines`): `orders` shows its rate, `regions` adds it up.
   */
  const through = async (source) => {
    const names = ["key: name, label: Name, type: text"];
    const regions = await table(
      "Regions",
      definition("Regions", "region", names),
    );
    await add(regions, [{ name: "East" }]);
    const lines = await table(
      "Lines",
      definition("Lines", "line", [
        ...names,
        `key: sup, label: Supplier, type: link, table: ws/${source}`,
        "key: rate, label: Rate, type: lookup, via: sup, column: rate",
        `key: reg, label: Region, type: link, table: ws/${regions}`,
        `key: tag, label: Tag, type: formula, formula: '{sup} & "!"'`,
      ]),
    );
    await add(lines, [{ name: "Line one", sup: "North", reg: "East" }]);
    await w.save(
      author,
      regions,
      definition("Regions", "region", [
        ...names,
        `key: total, label: Total, type: rollup, table: ws/${lines}, link: reg, column: rate, agg: sum`,
      ]),
    );
    const orders = await table(
      "Line orders",
      definition("Line orders", "order", [
        "key: no, label: Order, type: text",
        `key: line, label: Line, type: link, table: ws/${lines}`,
        "key: rate, label: Rate, type: lookup, via: line, column: rate",
      ]),
    );
    await add(orders, [{ no: "A1", line: "Line one" }]);
    assert.equal((await cells(orders))[0].rate, 1450);
    assert.equal((await cells(regions))[0].total, 1450);
    return { lines, orders, regions };
  };
  const asks = async (id) =>
    (await planOf(id)).sources.map(({ documentId, answers }) => [
      documentId,
      answers.includes("show"),
    ]);
  const answered = (source, answer) => ({
    sourceAnswers: [{ source, answer }],
  });
  /** A reader in Public gets the table, and nothing of the supplier. */
  const silent = async (id) => {
    const res = await page(id, eva);
    assert.equal(ok(res).rows.length, 1);
    for (const word of ["North", "555-1001", "1450", "1999", "2900", "Gold"])
      assert.ok(!said(res.body).includes(word), `${word}: ${res.body}`);
  };

  await t.test("a table that left Public is asked about again", async () => {
    const { shown: source, row } = await theirs("Moved out");
    const make = async (title) => {
      const id = await table(title, ordersText(source, title));
      // By its row: a name typed by hand would stay readable.
      await add(id, [{ no: "A1", days: 2, sup: [{ id: row }] }]);
      return id;
    };
    const orders = await make("Later orders");
    assert.deepEqual(await asks(orders), []);
    const early = await publish(await make("Early orders"));
    assert.equal((await cells(early, eva))[0].rate, 1450);

    await moveTo(source, team);
    assert.equal((await page(source, eva)).status, 404);
    assert.deepEqual(await asks(orders), [[source, false]]);
    refused(await submit(orders), "answer-missing", [source]);
    refused(
      await submit(orders, answered(source, "show")),
      "answer-not-offered",
      ["is not yours to show"],
    );
    await silent(await publish(orders, answered(source, "leave-out")));

    // One published before holds no copy of it: each reader's own right decides.
    await silent(early);
    // Its other columns can still be changed there; nothing more of the source is shown unasked.
    const versions = async () =>
      (
        await w.db.query(
          "SELECT d.head_revision_id AS head, p.revision_id AS shown FROM documents d JOIN publications p ON p.id=d.publication_id WHERE d.id=$1",
          [early],
        )
      ).rows[0];
    const renamed = await write(
      early,
      (yaml) => yaml.replace("label: Days", "label: Hours"),
      erin,
    );
    assert.equal(renamed.status, 201, renamed.body);
    const before = await versions();
    assert.equal(before.shown, before.head);
    // This save is kept, but the publication that follows it is refused (the
    // reason is only logged), so it stays a draft. The words of the refusal:
    // scripts/tests/table-published-itself.test.mjs, "published without new
    // answers, a newly shown closed source is refused in words".
    const widened = await write(
      early,
      (yaml) =>
        yaml.replace(
          "views:",
          "  - { key: again, label: Again, type: lookup, via: sup, column: phone }\nviews:",
        ),
      erin,
    );
    assert.equal(widened.status, 201, widened.body);
    const after = await versions();
    assert.notEqual(after.head, before.head);
    assert.equal(after.shown, before.shown);
    const { publication, snapshot } = ok(
      await send(eva, "GET", `/api/v1/documents/${early}/published`),
    );
    assert.equal(publication.revisionId, before.shown);
    assert.ok(snapshot.root.yaml.includes("label: Hours"));
    assert.ok(!snapshot.root.yaml.includes("Again"), snapshot.root.yaml);
    await silent(early);
  });

  await t.test(
    "a table that left Public is not shown through one's own table",
    async () => {
      const { shown: source } = await theirs("Moved behind");
      const { lines, orders, regions } = await through(source);
      for (const id of [orders, regions])
        assert.deepEqual(await asks(id), [[lines, true]]);
      await moveTo(source, team);
      // As a looked-up value, and as a number added up from it.
      for (const id of [orders, regions]) {
        assert.deepEqual(await asks(id), [[lines, false]]);
        refused(
          await submit(id, answered(lines, "show")),
          "answer-not-offered",
        );
        await silent(await publish(id, answered(lines, "leave-out")));
      }
    },
  );

  await t.test(
    "a draft counts as open only while its table is in Public",
    async () => {
      const { draft, shown, row } = await theirs("Moved draft");
      const direct = await table("Draft orders", ordersText(draft));
      await add(direct, [{ no: "A1", days: 2, sup: [{ id: row }] }]);
      const { lines, orders } = await through(draft);
      // Linked directly it is open; behind a table of one's own it never is.
      assert.deepEqual(await asks(direct), []);
      assert.deepEqual(await asks(orders), [[lines, false]]);
      refused(
        await submit(orders, answered(lines, "show")),
        "answer-not-offered",
        ["link to the published table Moved draft instead of its draft"],
      );
      await moveTo(shown, team);
      assert.deepEqual(await asks(direct), [[draft, false]]);
      refused(await submit(direct), "answer-missing", [draft]);
      refused(
        await submit(orders, answered(lines, "show")),
        "answer-not-offered",
      );
      // The published table is no way out any more, so it is not offered as one.
      const left = await submit(orders);
      refused(left, "answer-missing", [lines]);
      assert.ok(!left.body.includes("Moved draft"), left.body);
      await silent(await publish(direct, answered(draft, "leave-out")));
      await silent(await publish(orders, answered(lines, "leave-out")));
    },
  );

  // With `openToAll` instead of the rule in `copyRight`
  // (table-publishing.mjs) `show` is offered in both cases below, the request
  // is accepted with 201 instead of 422, and Eva then reads 2900 or "Hushhush".
  await t.test(
    "newer rows of somebody else's draft stay out of Public",
    async () => {
      const { draft, shown } = await theirs("Copied source", "copy");
      await add(
        draft,
        [{ name: "Newer", phone: "555-1003", rate: 2900 }],
        w.owner,
      );
      assert.equal((await cells(shown, eva)).length, 1);
      const { lines, orders, regions } = await through(draft);
      await add(lines, [{ name: "Line two", sup: "Newer", reg: "East" }]);
      await add(orders, [{ no: "A2", line: "Line two" }]);
      assert.equal((await cells(orders))[1].rate, 2900);
      for (const id of [orders, regions]) {
        assert.deepEqual(await asks(id), [[lines, false]]);
        refused(
          await submit(id, answered(lines, "show")),
          "answer-not-offered",
          ["link to the published table Copied source instead of its draft"],
        );
        const res = await page(
          await publish(id, answered(lines, "leave-out")),
          eva,
        );
        ok(res);
        for (const word of ["Newer", "2900", "4350", "1450"])
          assert.ok(!said(res.body).includes(word), `${word}: ${res.body}`);
      }
    },
  );

  await t.test(
    "a column added to somebody else's draft stays out of Public",
    async () => {
      for (const way of ["move", "copy"]) {
        const title = `Widened by ${way}`;
        const { draft, shown, row } = await theirs(title, way);
        await w.save(
          w.owner,
          draft,
          (await text(draft)).replace(
            "views:",
            "  - { key: margin, label: Margin, type: text }\nviews:",
          ),
        );
        ok(await change(draft, row, { margin: "Hushhush" }, w.owner));
        assert.ok(!(await page(shown, eva)).body.includes("Hushhush"));
        const { lines } = await through(draft);
        await w.save(
          author,
          lines,
          (await text(lines)).replace(
            "views:",
            "  - { key: margin, label: Margin, type: lookup, via: sup, column: margin }\nviews:",
          ),
        );
        const margins = await table(
          "Margins",
          definition("Margins", "order", [
            "key: no, label: Order, type: text",
            `key: line, label: Line, type: link, table: ws/${lines}`,
            "key: margin, label: Margin, type: lookup, via: line, column: margin",
          ]),
        );
        await add(margins, [{ no: "A1", line: "Line one" }]);
        assert.equal((await cells(margins))[0].margin, "Hushhush");
        assert.deepEqual(await asks(margins), [[lines, false]]);
        refused(
          await submit(margins, answered(lines, "show")),
          "answer-not-offered",
          [`link to the published table ${title} instead of its draft`],
        );
        const at = await publish(margins, answered(lines, "leave-out"));
        await silent(at);
        assert.ok(!(await page(at, eva)).body.includes("Hushhush"));
      }
    },
  );

  // Guard: a rule that closes more than somebody else's draft turns this red.
  await t.test(
    "the published table, and one's own draft, can still be shown",
    async () => {
      const { shown: source } = await theirs("Linked itself", "copy");
      const own = await table("Own source", suppliersText("Own source"));
      await add(own, [{ name: "North", rate: 1450 }]);
      const ownShown = await publish(own, { rows: "move" });
      const alone = await table("Own alone", suppliersText("Own alone"));
      await add(alone, [{ name: "North", rate: 1450 }]);
      for (const id of [source, own, ownShown, alone]) {
        const { lines, orders } = await through(id);
        assert.deepEqual(await asks(orders), [[lines, true]]);
        const shown = await publish(orders, answered(lines, "show"));
        assert.equal((await cells(shown, eva))[0].rate, 1450);
      }
    },
  );

  // With `openToAll` instead of `publishedItself` in `stillOpen`
  // (table-publishing.mjs) the approval answers 201 instead of 422. No request
  // sent today relies on a draft, so the kept entry is rewritten here.
  await t.test("an approval does not take a draft for its table", async () => {
    const { draft, shown: source } = await theirs("Approved by draft");
    const { lines, orders } = await through(source);
    const proposal = ok(await submit(orders, answered(lines, "show")), 201);
    const { rows: kept } = await w.db.query(
      "SELECT answers->'whileOpen' AS ids FROM table_publication_answers WHERE proposal_id=$1",
      [proposal.id],
    );
    assert.deepEqual(kept[0].ids, [source]);
    await w.db.query(
      "UPDATE table_publication_answers SET answers=jsonb_set(answers, '{whileOpen}', $2::jsonb) WHERE proposal_id=$1",
      [proposal.id, JSON.stringify([draft])],
    );
    const res = await w.approve(erin, proposal);
    refused(res, "source-left-public", ["has to be sent again"]);
    assert.ok(!res.body.includes("Approved by draft"), res.body);
    assert.equal(await publishedAs(orders), null);
  });

  // With `reach` instead of `shows` in `shownBy` (table-publishing.mjs) the
  // approvals below answer 201 instead of 422, `show` stays offered after the
  // move, and Eva then reads "North".
  await t.test("the names of a table that left Public go with it", async () => {
    const { shown: source, row } = await theirs("Named behind");
    const { lines, regions } = await through(source);
    const reading = async (title, of, column, cell) => {
      const id = await table(
        title,
        definition(title, "order", [
          "key: no, label: Order, type: text",
          `key: at, label: At, type: link, table: ws/${of}`,
          ...(column
            ? [
                `key: seen, label: Seen, type: lookup, via: at, column: ${column}`,
              ]
            : []),
        ]),
      );
      await add(id, [{ no: "A1", at: cell }]);
      return id;
    };
    // Its rows have no plain name: they are named by a formula over the link.
    const codes = await table(
      "Codes",
      definition("Codes", "code", [
        `key: sup, label: Supplier, type: link, table: ws/${source}`,
        `key: tag, label: Tag, type: formula, formula: '{sup} & "!"'`,
      ]),
    );
    const [code] = await add(codes, [{ sup: [{ id: row }] }]);
    const linked = await reading("Linked names", lines, "sup", "Line one");
    const worked = await reading("Worked-out names", lines, "tag", "Line one");
    const named = await reading("Row names", codes, null, [{ id: code }]);
    assert.equal((await cells(linked))[0].seen, "North");
    assert.equal((await cells(worked))[0].seen, "North!");
    assert.equal((await cells(named))[0].at[0].text, "North!");
    await w.save(
      author,
      regions,
      definition("Regions", "region", [
        "key: name, label: Name, type: text",
        `key: total, label: Total, type: rollup, table: ws/${lines}, link: reg, agg: count, where: { key: sup, value: North }`,
      ]),
    );
    assert.equal((await cells(regions))[0].total, 1);
    const all = [
      [linked, lines],
      [worked, lines],
      [named, codes],
      [regions, lines],
    ];
    const waiting = new Map();
    for (const [id, from] of all) {
      assert.deepEqual(await asks(id), [[from, true]]);
      waiting.set(id, ok(await submit(id, answered(from, "show")), 201));
    }

    await moveTo(source, team);
    for (const [id, from] of all) {
      const proposal = waiting.get(id);
      const res = await w.approve(erin, proposal);
      refused(res, "source-left-public", ["has to be sent again"]);
      assert.ok(!res.body.includes("North"), res.body);
      assert.equal(await publishedAs(id), null);
      const at = await send(author, "GET", `/api/v1/proposals/${proposal.id}`);
      ok(
        await send(
          author,
          "POST",
          `/api/v1/proposals/${proposal.id}/decision`,
          { decision: "withdraw", comment: "" },
          { "If-Match": at.headers.etag },
        ),
      );
      assert.deepEqual(await asks(id), [[from, false]]);
      refused(await submit(id, answered(from, "show")), "answer-not-offered");
      const shown = await publish(id, answered(from, "leave-out"));
      await silent(shown);
      assert.equal((await cells(shown, eva))[0].total, undefined);
    }
  });

  // Without `stillOpen` in table-publishing.mjs each refused approval below
  // answers 201 instead of 422, and Eva then reads 1450: in `attach` for
  // `orders` and `regions`, in `published` for `later`, in `handOver` for the
  // workbook.
  await t.test(
    "a request whose source left Public while it waited is sent again",
    async () => {
      const { shown: source, row } = await theirs("Moved while waiting");
      const { lines, orders, regions } = await through(source);
      const direct = await table("Waiting orders", ordersText(source));
      await add(direct, [{ no: "A1", days: 2, sup: [{ id: row }] }]);
      const { lines: laterLines, orders: later } = await through(source);
      const laterShown = await publish(
        later,
        answered(laterLines, "leave-out"),
      );
      await silent(laterShown);
      const book = await workbook("Waiting book", {
        orders: await text(orders),
      });
      await add(book.orders, [{ no: "A1", line: "Line one" }]);

      const show = answered(lines, "show");
      const waiting = new Map();
      for (const [id, answers] of [
        [orders, show],
        [regions, show],
        [later, answered(laterLines, "show")],
        [book.id, { rows: "move", ...show }],
      ])
        waiting.set(id, ok(await submit(id, answers), 201));
      const unasked = ok(await submit(direct), 201);
      // Which tables the approval asks about again stays on the server.
      const review = await send(
        erin,
        "GET",
        `/api/v1/proposals/${waiting.get(orders).id}/table`,
      );
      ok(review);
      assert.ok(!review.body.includes("whileOpen"), review.body);
      assert.ok(!review.body.includes(source), review.body);

      await moveTo(source, team);
      ok(await change(source, row, { rate: 1999 }, erin));
      for (const proposal of waiting.values()) {
        const res = await w.approve(erin, proposal);
        refused(res, "source-left-public", ["has to be sent again"]);
        // The approver may not know that table: neither its name nor its id.
        for (const word of ["Moved while waiting", source, "1450", "1999"])
          assert.ok(!res.body.includes(word), res.body);
        const at = await send(erin, "GET", `/api/v1/proposals/${proposal.id}`);
        assert.equal(ok(at).status, "submitted");
      }
      for (const id of [orders, regions, book.id, book.orders])
        assert.equal(await publishedAs(id), null);
      await silent(laterShown);
      // Nothing was copied for the direct link: approved, and nothing of it is shown.
      await approve(unasked);
      await silent(await publishedAs(direct));

      // Sent again it cannot show them; without them it goes through.
      for (const [id, proposal] of waiting) {
        const at = await send(
          author,
          "GET",
          `/api/v1/proposals/${proposal.id}`,
        );
        ok(
          await send(
            author,
            "POST",
            `/api/v1/proposals/${proposal.id}/decision`,
            { decision: "withdraw", comment: "" },
            { "If-Match": at.headers.etag },
          ),
        );
        const from = id === later ? laterLines : lines;
        const rows = id === book.id ? { rows: "move" } : {};
        refused(
          await submit(id, { ...rows, ...answered(from, "show") }),
          "answer-not-offered",
        );
        await publish(id, { ...rows, ...answered(from, "leave-out") });
        await silent(await publishedAs(id === book.id ? book.orders : id));
      }
    },
  );

  // Values of a published fixed copy count as today's only while it is the one
  // published now. Without the comparison with `whilePublished` in `stillOpen`
  // (table-publishing.mjs) both approvals answer 201 instead of 422, and Eva
  // reads the 1450 of a version that is not published any more.
  await t.test(
    "a request whose source was published again while it waited is sent again",
    async () => {
      const {
        draft,
        shown: source,
        row,
      } = await theirs("Published while waiting", "copy");
      const { lines, orders, regions } = await through(source);
      const waiting = [];
      for (const id of [orders, regions])
        waiting.push([id, ok(await submit(id, answered(lines, "show")), 201)]);
      // Which publications the approval asks about again stays on the server.
      for (const [, proposal] of waiting) {
        const review = await send(
          erin,
          "GET",
          `/api/v1/proposals/${proposal.id}/table`,
        );
        ok(review);
        assert.ok(!review.body.includes("whilePublished"), review.body);
        assert.ok(!review.body.includes(source), review.body);
      }

      ok(await change(draft, row, { rate: 1999 }, w.owner));
      await approve(ok(await submit(draft, { rows: "copy" }, w.owner), 201));
      for (const [id, proposal] of waiting) {
        const res = await w.approve(erin, proposal);
        refused(res, "source-left-public", [
          "published again or left Public since",
          "has to be sent again",
        ]);
        for (const word of ["Published while waiting", source, "1450", "1999"])
          assert.ok(!res.body.includes(word), res.body);
        const at = await send(erin, "GET", `/api/v1/proposals/${proposal.id}`);
        assert.equal(ok(at).status, "submitted");
        assert.equal(await publishedAs(id), null);
        // Sent again it shows what is published by now.
        ok(
          await send(
            author,
            "POST",
            `/api/v1/proposals/${proposal.id}/decision`,
            { decision: "withdraw", comment: "" },
            { "If-Match": at.headers.etag },
          ),
        );
      }
      const shown = await publish(orders, answered(lines, "show"));
      assert.equal((await cells(shown, eva))[0].rate, 1999);
    },
  );

  await t.test("a table deep in Public stays open to everyone", async () => {
    const below = async (parentId, name) => {
      const who = {
        type: "user",
        tenantId,
        objectId: erin.actor.objectId,
      };
      return (
        await folders.create({
          actor: erin.actor,
          input: {
            parentId,
            name,
            accessMode: "inherited",
            owners: [who],
            grants: [{ principal: who, role: "folder-owner" }],
          },
          requestId: randomUUID(),
        })
      ).value.id;
    };
    const { draft, shown: source } = await theirs("Moved deeper");
    await moveTo(source, await below(await below(toFolder, "Group"), "Part"));
    for (const id of [source, draft]) {
      const direct = await table("Deep orders", ordersText(id));
      await add(direct, [{ no: "A1", days: 2, sup: "North" }]);
      assert.deepEqual(await asks(direct), []);
      assert.equal((await cells(await publish(direct), eva))[0].rate, 1450);
    }
    const { lines, orders } = await through(source);
    assert.deepEqual(await asks(orders), [[lines, true]]);
    const shown = await publish(orders, answered(lines, "show"));
    assert.equal((await cells(shown, eva))[0].rate, 1450);
  });

  /** A section of Public whose folders may be hidden; below Products none may. */
  const assets = area.children["public-assets"].id;
  const person = (who) => ({
    type: "user",
    tenantId,
    objectId: who.actor.objectId,
  });
  /** A folder of Erin's in Public; a hidden one is read by the author and nobody else. */
  const inPublic = async (parentId, name, accessMode) =>
    (
      await folders.create({
        actor: erin.actor,
        input: {
          parentId,
          name,
          accessMode,
          owners: [person(erin)],
          grants: [
            { principal: person(erin), role: "folder-owner" },
            ...(accessMode === "restricted"
              ? [{ principal: person(author), role: "reader" }]
              : []),
          ],
        },
        requestId: randomUUID(),
      })
    ).value.id;

  // Without `everyone` in `inPublicBy` (table-publishing.mjs) `show` is offered
  // for both folders, the request is accepted with 201 instead of 422, and
  // everyone in Public then reads 1450 out of a folder only the author may open.
  await t.test(
    "a table in a hidden folder of Public is not open to everyone",
    async () => {
      const hidden = await inPublic(assets, "Hidden", "restricted");
      const inside = await inPublic(hidden, "Inside", "inherited");
      for (const [title, folderId] of [
        ["Hidden source", hidden],
        ["Deeper source", inside],
      ]) {
        const { draft, shown: source, row } = await theirs(title);
        await moveTo(source, folderId);
        assert.equal((await page(source, eva)).status, 404);
        for (const id of [source, draft]) {
          const { lines, orders } = await through(id);
          assert.deepEqual(await asks(orders), [[lines, false]]);
          const res = await submit(orders, answered(lines, "show"));
          refused(res, "answer-not-offered");
          // Linking to the published table would not help, so none is named.
          assert.ok(!res.body.includes(title), res.body);
          await silent(await publish(orders, answered(lines, "leave-out")));
          // Linked directly nothing is copied: not asked, and each reader's own right decides.
          const direct = await table("Hidden orders", ordersText(id));
          await add(direct, [{ no: "A1", days: 2, sup: [{ id: row }] }]);
          assert.deepEqual(await asks(direct), []);
          await silent(await publish(direct));
        }
      }
    },
  );

  // With `publishedItself` asking without `everyone` (table-publishing.mjs) the
  // approval answers 201 instead of 422, and Eva then reads 1450.
  await t.test(
    "a folder hidden while a request waits stops its approval",
    async () => {
      const folderId = await inPublic(assets, "Later hidden", "inherited");
      const { shown: source } = await theirs("Hidden while waiting");
      await moveTo(source, folderId);
      const { lines, orders } = await through(source);
      assert.deepEqual(await asks(orders), [[lines, true]]);
      const proposal = ok(await submit(orders, answered(lines, "show")), 201);
      const { rows } = await w.db.query(
        "SELECT version FROM folders WHERE id=$1",
        [folderId],
      );
      await folders.setGrants({
        actor: erin.actor,
        folderId,
        input: {
          accessMode: "restricted",
          owners: [person(erin)],
          grants: [
            { principal: person(erin), role: "folder-owner" },
            { principal: person(author), role: "reader" },
          ],
        },
        ifMatch: aggregateEtag({
          tenantId,
          kind: "folder",
          id: folderId,
          version: String(rows[0].version),
        }),
        requestId: randomUUID(),
      });
      assert.equal((await page(source, eva)).status, 404);
      const res = await w.approve(erin, proposal);
      refused(res, "source-left-public", ["has to be sent again"]);
      assert.ok(!res.body.includes("Hidden while waiting"), res.body);
      assert.equal(await publishedAs(orders), null);
    },
  );

  // Without `current: true` in `copyRight` (table-publishing.mjs) `show` is
  // offered for the version nobody published, and the request is accepted.
  await t.test(
    "a published table with a newer version nobody published is a draft",
    async () => {
      const { draft, shown: source } = await theirs("Saved in Public");
      const { lines, orders } = await through(source);
      // Guard: published again from its own draft, it can still be shown.
      await approve(ok(await submit(draft, { rows: "move" }, w.owner), 201));
      assert.deepEqual(await asks(orders), [[lines, true]]);
      // Only the save: its publication did not go through.
      await w.save(
        erin,
        source,
        (await text(source)).replace("label: Phone", "label: Telephone"),
      );
      assert.deepEqual(await asks(orders), [[lines, false]]);
      const res = await submit(orders, answered(lines, "show"));
      refused(res, "answer-not-offered");
      assert.ok(!res.body.includes("Saved in Public"), res.body);
    },
  );

  // With "its newest saved version was published at some time" instead of
  // `p.revision_id=o.head_revision_id` in `inPublicBy` (table-publishing.mjs)
  // `show` is offered again in the end, and the request is accepted.
  await t.test(
    "a table approved outside Public is not shown by its older saved version",
    async () => {
      const { draft, shown: source } = await theirs("Approved elsewhere");
      const { lines, orders } = await through(source);
      assert.deepEqual(await asks(orders), [[lines, true]]);
      await w.save(
        w.owner,
        draft,
        (await text(draft)).replace("label: Phone", "label: Telephone"),
      );
      const proposal = ok(await submit(draft, { rows: "move" }, w.owner), 201);
      await moveTo(source, team);
      await approve(proposal);
      await moveTo(source, toFolder);
      // Outside Public the approved text is not saved into the table itself:
      // its saved version is the first one, published once, but not now.
      const { rows } = await w.db.query(
        `SELECT p.revision_id=d.head_revision_id AS now,
                EXISTS (SELECT 1 FROM publications h WHERE h.document_id=d.id AND h.revision_id=d.head_revision_id) AS once
           FROM documents d JOIN publications p ON p.id=d.publication_id WHERE d.id=$1`,
        [source],
      );
      assert.deepEqual(rows, [{ now: false, once: true }]);
      assert.deepEqual(await asks(orders), [[lines, false]]);
      refused(
        await submit(orders, answered(lines, "show")),
        "answer-not-offered",
      );
    },
  );

  /**
   * Orders in Public with `show`, naming one of two Lines. Lines are named by
   * their column Tag, worked out from a table of the author's own; they also
   * link to somebody else's draft, whose row has a name nobody published.
   */
  const tagged = async (title) => {
    const { draft, row } = await theirs(title, "copy");
    ok(await change(draft, row, { name: "Hushhush" }, w.owner));
    const own = await table("Own parts", suppliersText("Own parts"));
    const [one, two] = await add(own, [{ name: "Part A" }, { name: "Part B" }]);
    const lines = await table(
      "Tagged lines",
      definition("Tagged lines", "line", [
        `key: own, label: Own, type: link, table: ws/${own}`,
        `key: far, label: Far, type: link, table: ws/${draft}`,
        `key: tag, label: Tag, type: formula, formula: '{own} & "!"'`,
      ]),
    );
    const [first, second] = await add(
      lines,
      [one, two].map((id) => ({ own: [{ id }], far: [{ id: row }] })),
    );
    const orders = await table(
      "Tagged orders",
      definition("Tagged orders", "order", [
        "key: no, label: Order, type: text",
        `key: line, label: Line, type: link, table: ws/${lines}`,
      ]),
    );
    await add(orders, [{ no: "A1", line: [{ id: first }] }]);
    assert.deepEqual(await asks(orders), [[lines, true]]);
    const shown = await publish(orders, answered(lines, "show"));
    assert.equal((await cells(shown, eva))[0].line[0].text, "Part A!");
    /** Lines get a column Title, which names their rows from now on. */
    const retitle = async (more = (yaml) => yaml) => {
      await w.save(
        author,
        lines,
        more(await text(lines)).replace(
          "views:",
          "  - { key: title, label: Title, type: text }\nviews:",
        ),
      );
      ok(await change(lines, second, { title: "Plain" }));
    };
    const further = (extra = {}) =>
      send(author, "POST", rowsPath(orders), {
        rows: [{ cells: { no: "A2", line: [{ id: second }] } }],
        ...extra,
      });
    return { lines, second, shown, retitle, further };
  };

  // Without the `barred` check in `exposed` (table-publishing.mjs) the row is
  // asked about with 409 instead of saved, and after the yes Eva reads "Hushhush!".
  await t.test(
    "a further row does not bring somebody else's draft into an old column",
    async () => {
      const { shown, retitle, further } = await tagged("Read by the tag");
      await retitle((yaml) => yaml.replace("{own} &", "{far} &"));
      for (const extra of [{ dryRun: true }, {}, { confirm: true }]) {
        const res = await further(extra);
        assert.ok([200, 201].includes(res.status), res.body);
        assert.ok(!res.body.includes("needs-confirmation"), res.body);
      }
      const { body } = await page(shown, eva);
      for (const word of ["Hushhush", "Plain", "Part B"])
        assert.ok(!body.includes(word), `${word}: ${body}`);
      assert.ok(body.includes("Part A!"), body);
    },
  );

  // With `nameKeyOf(target)` instead of `plainNameKey` of the copy in `exposed`
  // (table-publishing.mjs) the question says "Plain", and Eva reads "Part B!".
  await t.test(
    "the question names a further row as Public will name it",
    async () => {
      const { lines, second, shown, retitle, further } =
        await tagged("Beside the tag");
      await retitle();
      const res = await further();
      assert.equal(res.status, 409, res.body);
      assert.deepEqual(res.json.shows, [
        {
          documentId: lines,
          title: "Tagged lines",
          columns: ["Tag"],
          rows: [{ id: second, text: "Part B!" }],
          count: 1,
        },
      ]);
      ok(await further({ confirm: true }), 201);
      assert.equal((await cells(shown, eva))[1].line[0].text, "Part B!");
    },
  );

  // With `openToAll` instead of the rule in `copyRight` (table-publishing.mjs)
  // the further row is asked about with 409 instead of saved.
  await t.test(
    "what is shown stays when its table turns to somebody else's draft",
    async () => {
      const { draft, shown: source } = await theirs("Turned to", "copy");
      const { lines, orders } = await through(source);
      const shown = await publish(orders, answered(lines, "show"));
      const turned = await write(lines, (yaml) =>
        yaml.replaceAll(source, draft),
      );
      assert.equal(turned.status, 201, turned.body);
      await add(lines, [{ name: "Line two", sup: "North" }]);
      // Saved without a question, and out of Public.
      await add(orders, [{ no: "A2", line: "Line two" }]);
      const res = await page(shown, eva);
      assert.equal(ok(res).rows[0].cells.rate, 1450);
      assert.equal(res.json.rows[1].cells.rate, undefined);
    },
  );

  await t.test("a request turned down leaves nothing behind", async () => {
    const { suppliers, orders } = await world();
    const proposal = ok(
      await submit(orders, {
        rows: "copy",
        sourceAnswers: [{ source: suppliers, answer: "show" }],
      }),
      201,
    );
    assert.deepEqual(
      (await stores("shown_in=$1", [orders])).map(({ kind }) => kind),
      ["copy", "source"],
    );
    const at = await send(author, "GET", `/api/v1/proposals/${proposal.id}`);
    ok(
      await send(
        author,
        "POST",
        `/api/v1/proposals/${proposal.id}/decision`,
        { decision: "withdraw", comment: "Not yet" },
        { "If-Match": at.headers.etag },
      ),
    );
    assert.deepEqual(await stores("shown_in=$1", [orders]), []);
    assert.equal((await cells(orders))[0].rate, 1450);
  });

  await t.test("one question before Public shows another row", async () => {
    const { suppliers, north, secret, orders, first, second } = await world();
    const shown = await publish(orders, {
      sourceAnswers: [{ source: suppliers, answer: "show" }],
    });
    const audits = async () =>
      (
        await w.db.query(
          "SELECT details FROM audit WHERE resource_id=$1 AND action='table.exposure.confirm'",
          [shown],
        )
      ).rows.map(({ details }) => details);
    const pick = async (rowId, set, extra = {}) => {
      const { version } = (await read(orders)).rows.find(
        (row) => row.id === rowId,
      );
      return send(author, "PATCH", rowsPath(orders), {
        rows: [{ rowId, version, cells: set }],
        ...extra,
      });
    };
    // A row Public already shows, or no link at all, is not asked about.
    ok(await pick(second, { sup: "North", days: 4 }));
    for (const extra of [{}, { dryRun: true }]) {
      const res = await pick(first, { sup: "Hushhush" }, extra);
      assert.equal(res.status, 409, res.body);
      assert.equal(res.json.code, "needs-confirmation");
      assert.deepEqual(res.json.shows, [
        {
          documentId: suppliers,
          title: "Suppliers",
          columns: ["Name", "Phone", "Day rate", "Level"],
          rows: [{ id: secret, text: "Hushhush" }],
          count: 1,
        },
      ]);
    }
    const asked = await send(author, "POST", rowsPath(orders), {
      rows: [{ cells: { no: "A3", sup: "Hushhush" } }],
    });
    assert.equal(asked.json.code, "needs-confirmation");
    // Nothing was saved, and nobody sees anything.
    assert.equal((await cells(orders)).length, 2);
    assert.equal((await cells(orders))[0].sup[0].text, "North");
    assert.ok(!(await page(shown, eva)).body.includes("Hushhush"));
    assert.deepEqual(await audits(), []);
    // A trial with the yes saves nothing either.
    ok(await pick(first, { sup: "Hushhush" }, { confirm: true, dryRun: true }));
    assert.ok(!(await page(shown, eva)).body.includes("Hushhush"));
    assert.deepEqual(await audits(), []);

    ok(await pick(first, { sup: "Hushhush" }, { confirm: true }));
    const [one] = await cells(shown, eva);
    assert.equal(one.sup[0].text, "Hushhush");
    assert.equal(one.phone, "555-9999");
    assert.equal(one.rate, 7777);
    assert.equal(one.level, "Blocked");
    assert.equal(one.cost, 7777 * 2);
    assert.deepEqual(await audits(), [{ source: suppliers, rows: 1 }]);
    // Asked once: the row is there now.
    ok(await pick(second, { sup: "Hushhush" }));
    // What the copy already held stands as it was.
    ok(await change(suppliers, north, { rate: 1 }));
    ok(await pick(second, { sup: "North" }));
    assert.equal((await cells(shown, eva))[1].rate, 1450);
  });

  await t.test("who may not show a table is not asked", async () => {
    const { suppliers, orders, first } = await world();
    const shown = await publish(orders, {
      sourceAnswers: [{ source: suppliers, answer: "leave-out" }],
    });
    // Left out: nothing would be shown, so nothing is asked.
    ok(await change(orders, first, { sup: "Hushhush" }));
    const { body } = await page(shown, eva);
    for (const word of ["Hushhush", "555-9999", "7777"])
      assert.ok(!said(body).includes(word), word);
  });

  await t.test("an answer that would show more is given anew", async () => {
    const { suppliers } = await world();
    const whole = ordersText(suppliers);
    // Rate and level are not there the first time.
    const orders = await table(
      "Orders",
      whole
        .split("\n")
        .filter((line) => !/key: (rate|level|cost),/.test(line))
        .join("\n"),
    );
    await add(orders, [{ no: "A1", days: 2, sup: "North" }]);
    const plan = async () => {
      const { sources } = ok(
        await send(author, "GET", `/api/v1/tables/${orders}/publish-plan`),
      );
      assert.equal(sources.length, 1);
      return sources[0];
    };
    assert.equal((await plan()).before, null);
    await publish(orders, {
      sourceAnswers: [{ source: suppliers, answer: "show" }],
    });
    assert.equal((await plan()).before, "show");
    await w.save(author, orders, whole);
    const again = await plan();
    assert.equal(again.before, null);
    assert.ok(again.shownColumns.includes("Day rate"));
  });

  await t.test("private answers never go along", async () => {
    const id = await table("Answers", suppliersText("Answers"));
    const [mine] = await add(id, [{ name: "Private" }, { name: "Open" }]);
    await w.db.query("UPDATE table_rows SET private_answer=true WHERE id=$1", [
      mine,
    ]);
    refused(await submit(id, { rows: "move" }), "holds-private-answers");
    const shown = await publish(id, { rows: "copy" });
    assert.deepEqual(await cells(shown, eva), [{ name: "Open" }]);
  });

  await t.test(
    "a private answer that arrives while the request waits",
    async () => {
      const id = await table("Later form", suppliersText("Later form"));
      const [mine] = await add(id, [{ name: "Private" }, { name: "Open" }]);
      const proposal = ok(await submit(id, { rows: "move" }), 201);
      const flag = (on) =>
        w.db.query("UPDATE table_rows SET private_answer=$2 WHERE id=$1", [
          mine,
          on,
        ]);
      await flag(true);
      refused(await w.approve(erin, proposal), "holds-private-answers");
      assert.equal(await publishedAs(id), null);
      // Nothing moved; without the answer the same request goes through.
      await flag(false);
      await approve(proposal);
      assert.equal((await cells(await publishedAs(id), eva)).length, 2);
    },
  );

  await t.test("comments on a deleted row go wherever they were", async () => {
    const said = async (id, rowId, body, who = author) =>
      ok(
        await send(who, "POST", `/api/v1/documents/${id}/comments`, {
          anchor: { kind: "row", rowId },
          body,
        }),
        201,
      );
    const left = async () =>
      (
        await w.db.query(
          "SELECT body FROM comment_entries WHERE body LIKE 'TALK %' ORDER BY body",
        )
      ).rows.map(({ body }) => body);
    const erase = async (documentId, rowId) =>
      w.db.query(
        "SELECT public.erase_table_rows((SELECT id FROM table_stores WHERE document_id=$1 AND kind='table'), ARRAY[$2]::uuid[], $3)",
        [documentId, rowId, author.actor.id],
      );
    const moved = await table("Talked", suppliersText("Talked"));
    const [gone, stays] = await add(moved, [{ name: "One" }, { name: "Two" }]);
    await said(moved, gone, "TALK before the move");
    await said(moved, stays, "TALK kept");
    const there = await publish(moved, { rows: "move" });
    await said(there, gone, "TALK in Public", erin);
    await erase(there, gone);
    assert.deepEqual(await left(), ["TALK kept"]);

    const fixed = await table("Copied talk", suppliersText("Copied talk"));
    const [row] = await add(fixed, [{ name: "One" }]);
    const copy = await publish(fixed, { rows: "copy" });
    await said(fixed, row, "TALK on the draft");
    await erase(fixed, row);
    assert.deepEqual(await cells(copy, eva), []);
    assert.deepEqual(await left(), ["TALK kept"]);
  });

  await t.test("taken back, the rows are the author's again", async () => {
    const id = await table("Returned", suppliersText("Returned"));
    const [row] = await add(id, [{ name: "One" }]);
    const shown = await publish(id, { rows: "move" });
    ok(await change(id, row, { name: "Changed there" }));
    const { etag } = await head(shown, erin);
    const res = await send(
      author,
      "DELETE",
      `/api/v1/documents/${shown}`,
      undefined,
      { "If-Match": etag },
    );
    assert.ok([200, 204].includes(res.status), res.body);
    assert.equal((await page(shown, eva)).status, 404);
    assert.deepEqual(await cells(id), [{ name: "Changed there" }]);
    ok(await change(id, row, { name: "Mine again" }));
    assert.equal((await cells(id))[0].name, "Mine again");
    // Found again under the draft's own id, by its author only.
    const rowServices = createTableRowServices({
      store: w.store,
      tenantId,
      clock: Date.now,
      administratorEvidence: w.administratorEvidence,
      directory: w.directory,
    });
    const found = (who) =>
      rowServices.findRows({ actor: who.actor, text: "Mine again" });
    assert.deepEqual(
      (await found(author)).rows.map(({ documentId }) => documentId),
      [id],
    );
    assert.deepEqual((await found(eva)).rows, []);
  });

  await t.test("taking it back names what leaves and what stays", async () => {
    const { suppliers, orders } = await world();
    const planOf = async (id) =>
      ok(await send(author, "GET", `/api/v1/tables/${id}/publish-plan`));
    assert.equal((await planOf(orders)).inPublic, null);
    const shown = await publish(orders, {
      rows: "move",
      sourceAnswers: [{ source: suppliers, answer: "show" }],
    });
    const users = await table("Deliveries", ordersText(shown, "Deliveries"));
    const { inPublic } = await planOf(orders);
    assert.equal(inPublic.documentId, shown);
    assert.deepEqual(inPublic.shows, ["Suppliers"]);
    assert.deepEqual(inPublic.stays, []);
    assert.deepEqual(inPublic.usedBy, [
      { documentId: users, title: "Deliveries" },
    ]);
    // The version it names is the one a delete needs, though the author never reads its head.
    const gone = await send(
      author,
      "DELETE",
      `/api/v1/documents/${shown}`,
      undefined,
      { "If-Match": inPublic.etag },
    );
    assert.ok([200, 204].includes(gone.status), gone.body);
    assert.equal((await planOf(orders)).inPublic, null);
    assert.equal((await page(shown, eva)).status, 404);
    assert.equal((await cells(orders)).length, 2);
  });

  await t.test(
    "an assistant takes it back for its publisher only",
    async () => {
      const keys = new Map();
      for (const who of [author, eva])
        keys.set(
          who,
          ok(
            await send(who, "POST", "/api/v1/me/api-keys", {
              name: "publishing",
              validity: "7d",
            }),
            201,
          ).secret,
        );
      const tool = async (who, name, args) => {
        const body = JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name, arguments: args },
        });
        const { result } = ok(
          await call(w.port, MCP_PATH, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${keys.get(who)}`,
              "Content-Type": "application/json",
              Accept: "application/json, text/event-stream",
              "Content-Length": String(Buffer.byteLength(body)),
              "Atlas-Tool-Groups": "tables,documents,diagrams,proposals",
            },
            body,
          }),
        );
        return {
          ok: result.isError !== true,
          value: JSON.parse(result.content[0].text),
        };
      };
      const id = await table("Taken back", suppliersText("Taken back"));
      await add(id, [{ name: "One" }]);
      const shown = await publish(id, { rows: "move" });
      const { inPublic } = ok(
        await send(author, "GET", `/api/v1/tables/${id}/publish-plan`),
      );
      const args = { documentId: shown, etag: inPublic.etag };
      // Public is only changed after the person said so.
      const unasked = await tool(author, "diagram_trash", args);
      assert.equal(unasked.ok, false);
      assert.equal(unasked.value.reason, "public-live-edit-required");
      // A reader who knows the version still may not.
      const reader = await tool(eva, "diagram_trash", {
        ...args,
        editLive: true,
      });
      assert.equal(reader.ok, false, JSON.stringify(reader.value));
      assert.equal(
        reader.value.reason,
        "public-live-edit-refused",
        JSON.stringify(reader.value),
      );
      assert.equal((await cells(shown, eva)).length, 1);
      const gone = await tool(author, "diagram_trash", {
        ...args,
        editLive: true,
      });
      assert.equal(gone.ok, true, JSON.stringify(gone.value));
      assert.equal(gone.value.live, true);
      assert.equal((await page(shown, eva)).status, 404);
      assert.equal((await cells(id)).length, 1);
      // From the Trash it is in Public again, with its rows.
      const back = await tool(author, "deleted_restore", {
        documentId: shown,
        etag: gone.value.etag,
      });
      assert.equal(back.ok, true, JSON.stringify(back.value));
      assert.equal((await cells(shown, eva)).length, 1);

      // While a request waits, describe names it and define changes no column.
      const waits = await table("Waits there", suppliersText("Waits there"));
      const proposal = ok(await submit(waits, { rows: "move" }), 201);
      const about = await tool(author, "table", {
        verb: "describe",
        table: waits,
      });
      assert.equal(about.value.waitingRequest, proposal.id);
      const wider = await tool(author, "table", {
        verb: "define",
        table: waits,
        changes: [
          {
            op: "addColumn",
            column: { key: "more", label: "More", type: "text" },
          },
        ],
      });
      assert.equal(wider.ok, false, JSON.stringify(wider.value));
      assert.ok(
        wider.value.error.includes("The request that waits for approval"),
        JSON.stringify(wider.value),
      );
    },
  );

  await t.test("whoever decides reads what the request shows", async () => {
    const { suppliers, orders, first } = await world();
    const proposal = ok(
      await submit(orders, {
        rows: "move",
        sourceAnswers: [{ source: suppliers, answer: "leave-out" }],
      }),
      201,
    );
    ok(await change(orders, first, { days: 8 }));
    const at = `/api/v1/proposals/${proposal.id}/table`;
    const { table: body } = ok(await send(erin, "GET", at));
    assert.equal(body.rows, "move");
    assert.equal(body.rowCount, 2);
    assert.equal(body.rowsChanged, 1);
    assert.deepEqual(
      body.sources.map(({ answer, columns }) => [answer, columns]),
      [["leave-out", ["Supplier", "Phone", "Rate", "Level"]]],
    );
    assert.equal((await send(eva, "GET", at)).status, 404);
    assert.equal(
      (await send(eva, "GET", `/api/v1/tables/${orders}/publish-plan`)).status,
      404,
    );
  });

  await t.test("columns are fixed while a request waits", async () => {
    const yaml = definition("Waits", "row", [
      "key: name, label: Name, type: text",
    ]);
    const id = await table("Waits", yaml);
    const [row] = await add(id, [{ name: "Findable waits" }]);
    assert.equal((await read(id)).waitingRequest, undefined);
    const proposal = ok(await submit(id, { rows: "move" }), 201);
    assert.equal((await read(id)).waitingRequest, proposal.id);
    const wider = yaml.replace(
      "views:",
      "  - { key: more, label: More, type: text }\nviews:",
    );
    await assert.rejects(w.save(author, id, wider), (error) => {
      assert.equal(error.code, "invalid-content");
      assert.deepEqual(
        error.storyProblems.map(({ code }) => code),
        ["request-waiting"],
      );
      return true;
    });
    // A column's width, the title's text and the rows are not what was sent for.
    await w.save(
      author,
      id,
      yaml.replace("type: text }", "type: text, width: 240 }"),
    );
    ok(await change(id, row, { name: "Findable still" }));
    const at = `/api/v1/proposals/${proposal.id}`;
    const { headers } = await send(author, "GET", at);
    ok(
      await send(
        author,
        "POST",
        `${at}/decision`,
        { decision: "withdraw", comment: "" },
        { "If-Match": headers.etag },
      ),
    );
    assert.equal((await read(id)).waitingRequest, undefined);
    await w.save(author, id, wider);
  });

  await t.test("numbers added up from a private table are fixed", async () => {
    const suppliers = await table("Totals", suppliersText("Totals"));
    const [north] = await add(suppliers, [{ name: "North", rate: 1 }]);
    const orders = await table(
      "Secret orders",
      definition("Secret orders", "order", [
        "key: no, label: Order, type: text",
        "key: days, label: Days, type: number",
        `key: sup, label: Supplier, type: link, table: ws/${suppliers}`,
      ]),
    );
    const [first] = await add(orders, [
      { no: "HIDDEN-1", days: 2, sup: "North" },
      { no: "HIDDEN-2", days: 3, sup: "North" },
    ]);
    await w.save(
      author,
      suppliers,
      suppliersText("Totals").replace(
        "views:",
        `  - { key: total, label: Total, type: rollup, table: ws/${orders}, link: sup, column: days, agg: sum }\nviews:`,
      ),
    );
    assert.equal((await cells(suppliers))[0].total, 5);
    refused(await submit(suppliers), "answer-missing", [orders]);
    const shown = await publish(suppliers, {
      sourceAnswers: [{ source: orders, answer: "show" }],
    });
    ok(await change(orders, first, { days: 40 }));
    const res = await page(shown, eva);
    assert.equal(ok(res).rows[0].cells.total, 5);
    assert.ok(!res.body.includes("HIDDEN"), res.body);
    assert.equal((await cells(suppliers))[0].total, 43);
    // The rows themselves go on living beside the fixed number.
    ok(await change(suppliers, north, { rate: 2 }));
    assert.equal((await cells(shown, eva))[0].rate, 2);
  });

  await t.test("deleted for good, a table's copies go with it", async () => {
    // A copy whose document no request ties to another one: it can be purged alone.
    const alone = await table("Alone", suppliersText("Alone"));
    const storeId = randomUUID();
    await w.db.query(
      `INSERT INTO table_stores(id, tenant_id, kind, shown_in, source_store_id, proposal_id, row_count, bytes, tail)
       VALUES ($1,$2,'copy',$3,$4,$5,1,octet_length('{"name": "Kept"}'::jsonb::text),1)`,
      [storeId, tenantId, alone, randomUUID(), randomUUID()],
    );
    await w.db.query(
      `INSERT INTO table_rows(store_id, id, position, cells, created_by, updated_by) VALUES ($1,$2,1,'{"name": "Kept"}',$3,$3)`,
      [storeId, randomUUID(), author.actor.id],
    );
    const { suppliers, orders } = await world();
    const shown = await publish(orders, {
      rows: "copy",
      sourceAnswers: [{ source: suppliers, answer: "show" }],
    });
    const kinds = async () =>
      (await stores("shown_in=$1", [shown])).map(({ kind }) => kind);
    assert.deepEqual(await kinds(), ["copy", "source"]);
    const { inPublic } = ok(
      await send(author, "GET", `/api/v1/tables/${orders}/publish-plan`),
    );
    for (const [id, etag] of [
      [shown, inPublic.etag],
      [orders, (await head(orders)).etag],
      [alone, (await head(alone)).etag],
    ]) {
      const res = await send(
        author,
        "DELETE",
        `/api/v1/documents/${id}`,
        undefined,
        { "If-Match": etag },
      );
      assert.ok([200, 204].includes(res.status), res.body);
    }
    await w.db.query("BEGIN");
    await w.db.query("SET LOCAL session_replication_role = replica");
    await w.db.query(
      "UPDATE documents SET deleted_at='2024-01-01 00:00:00+00' WHERE id=ANY($1)",
      [[shown, orders, alone]],
    );
    await w.db.query(
      "UPDATE subjects SET atlas_administrator=true WHERE id=$1",
      [erin.actor.id],
    );
    await w.db.query("COMMIT");
    const purge = (options) =>
      runTrashPurge({
        client: w.db,
        actorId: erin.actor.id,
        purgeAfterDays: 30,
        now: "2024-03-01 00:00:00+00",
        ...options,
      });
    const plan = await purge({});
    const done = await purge({ apply: true, expectPlan: plan.planDigest });
    const result = Object.fromEntries(
      done.entries.map((entry) => [entry.id, entry.result]),
    );
    // A published pair shares its request, so the purge keeps both whole (as for every kind).
    assert.deepEqual(result, {
      [shown]: "skipped",
      [orders]: "skipped",
      [alone]: "purged",
    });
    assert.deepEqual(await kinds(), ["copy", "source"]);
    assert.deepEqual(await stores("id=$1", [storeId]), []);
    const { rows: left } = await w.db.query(
      "SELECT 1 FROM table_rows WHERE store_id=$1",
      [storeId],
    );
    assert.deepEqual(left, []);
    // The private table the published one took rows from is whole.
    assert.equal((await cells(suppliers)).length, 3);
  });

  /** Orders and suppliers in one workbook, a row of each. */
  const pair = async (title) => {
    const book = await workbook(title, {
      orders: ordersText("suppliers"),
      suppliers: suppliersText(),
    });
    await add(book.suppliers, [
      { name: "North", phone: "555-1001", rate: 1450, level: "Gold" },
    ]);
    const [order] = await add(book.orders, [
      { no: "A1", days: 2, sup: "North" },
    ]);
    return { ...book, order };
  };

  await t.test(
    "a workbook goes to Public as one, its tables with it",
    async () => {
      const book = await pair("Buying");
      const plan = await planOf(book.id);
      assert.equal(plan.tables, 2);
      assert.equal(plan.rowCount, 2);
      // What is in the workbook goes along: nothing to ask about it.
      assert.deepEqual(plan.sources, []);
      const proposal = ok(await submit(book.id, { rows: "move" }), 201);
      assert.equal((await page(book.orders, eva)).status, 404);
      // Its columns stand still while it waits, its rows do not.
      refused(
        await write(book.orders, (yaml) =>
          yaml.replace("label: Days", "label: Hours"),
        ),
        "request-waiting",
      );
      ok(await change(book.orders, book.order, { days: 3 }));
      await approve(proposal);
      const shown = await publishedAs(book.id);
      const orders = await publishedAs(book.orders);
      const suppliers = await publishedAs(book.suppliers);
      assert.ok(shown && orders && suppliers);
      assert.deepEqual(await tablesOf(shown, eva), ["Orders", "Suppliers"]);
      // A reader who opens a table of it learns which workbook it is in.
      const read = async (id) =>
        ok(await send(eva, "GET", `/api/v1/documents/${id}/published`));
      assert.equal((await read(orders)).parentDocumentId, shown);
      assert.equal("parentDocumentId" in (await read(shown)), false);
      // The version shown is the one a reader's own template is made of.
      for (const id of [shown, orders]) {
        const kept = ok(
          await send(
            eva,
            "POST",
            `/api/v1/documents/${id}/template`,
            { title: "Eva's own", rows: "examples" },
            { "Idempotency-Key": randomUUID() },
          ),
          201,
        );
        assert.equal(kept.kind, "workbook");
        assert.equal(kept.ownerId, eva.actor.id);
      }
      const [row] = await cells(orders, eva);
      assert.equal(row.days, 3);
      assert.equal(row.sup[0].text, "North");
      assert.equal(row.phone, "555-1001");
      assert.equal(row.cost, 4350);
      // One table each, not a copy beside the draft.
      assert.deepEqual(
        (await stores("document_id=ANY($1)", [[orders, suppliers]])).map(
          ({ kind, n }) => [kind, n],
        ),
        [
          ["table", 1],
          ["table", 1],
        ],
      );
      ok(await change(book.orders, book.order, { days: 4 }));
      assert.equal((await cells(orders, eva))[0].days, 4);
      // The private drafts stay closed.
      assert.equal((await page(book.orders, eva)).status, 404);
      assert.equal(
        (await send(eva, "GET", `/api/v1/documents/${book.id}/tables`)).status,
        404,
      );
    },
  );

  await t.test(
    "a workbook's fixed copy, and what comes from outside it",
    async () => {
      const { suppliers } = await world();
      const book = await workbook("Outside", {
        first: ordersText(suppliers, "First"),
        second: ordersText(suppliers, "Second"),
      });
      await add(book.first, [{ no: "F1", days: 1, sup: "North" }]);
      await add(book.second, [{ no: "S1", days: 2, sup: "South" }]);
      const plan = await planOf(book.id);
      // Both tables show it; it is asked about once.
      assert.deepEqual(
        plan.sources.map(({ documentId }) => documentId),
        [suppliers],
      );
      refused(await submit(book.id, { rows: "copy" }), "answer-missing", [
        "Suppliers",
        suppliers,
      ]);
      const proposal = ok(
        await submit(book.id, {
          rows: "copy",
          sourceAnswers: [{ source: suppliers, answer: "show" }],
        }),
        201,
      );
      const asked = ok(
        await send(erin, "GET", `/api/v1/proposals/${proposal.id}/table`),
      ).table;
      assert.equal(asked.tables, 2);
      assert.equal(asked.rows, "copy");
      await add(book.first, [{ no: "F2" }]);
      await approve(proposal);
      const first = await publishedAs(book.first);
      const second = await publishedAs(book.second);
      const one = await page(first, eva);
      assert.deepEqual(
        ok(one).rows.map((row) => [row.cells.no, row.cells.phone]),
        [["F1", "555-1001"]],
      );
      const two = await page(second, eva);
      assert.deepEqual(
        ok(two).rows.map((row) => [row.cells.no, row.cells.phone]),
        [["S1", "555-1002"]],
      );
      for (const { body } of [one, two])
        for (const word of ["Hushhush", "555-9999", "7777", "Blocked"])
          assert.ok(!said(body).includes(word), word);
      assert.equal((await page(suppliers, eva)).status, 404);
    },
  );

  await t.test(
    "the next version of a workbook adds, renames and removes tables",
    async () => {
      const book = await pair("Growing");
      const shown = await publish(book.id, { rows: "copy" });
      const orders = await publishedAs(book.orders);
      ok(
        await send(author, "POST", `/api/v1/documents/${book.id}/tables`, {
          tables: [{ key: "notes", yaml: suppliersText("Notes") }],
          rows: "empty",
        }),
        201,
      );
      assert.equal((await trash(book.orders)).status, 204);
      ok(
        await send(
          author,
          "PATCH",
          `/api/v1/documents/${book.suppliers}`,
          { title: "Vendors" },
          { "If-Match": (await head(book.suppliers, author)).etag },
        ),
      );
      assert.equal((await planOf(book.id)).gone, 1);
      // Public stays as it is until the change is approved.
      assert.deepEqual(await tablesOf(shown, eva), ["Orders", "Suppliers"]);
      const proposal = ok(await submit(book.id), 201);
      assert.deepEqual(await tablesOf(shown, eva), ["Orders", "Suppliers"]);
      await approve(proposal);
      assert.equal(await publishedAs(book.id), shown);
      assert.deepEqual(await tablesOf(shown, eva), ["Vendors", "Notes"]);
      assert.equal((await page(orders, eva)).status, 404);
    },
  );

  await t.test(
    "a workbook made in Public is published with its tables, and grows",
    async () => {
      const book = await workbook(
        "In place",
        { orders: ordersText("suppliers"), suppliers: suppliersText() },
        toFolder,
        erin,
      );
      assert.deepEqual(await tablesOf(book.id, eva), ["Orders", "Suppliers"]);
      await add(book.suppliers, [{ name: "North" }], erin);
      assert.deepEqual(
        (await cells(book.suppliers, eva)).map(({ name }) => name),
        ["North"],
      );
      const { tables } = ok(
        await send(erin, "POST", `/api/v1/documents/${book.id}/tables`, {
          tables: [{ key: "notes", yaml: suppliersText("Notes") }],
          rows: "empty",
        }),
        201,
      );
      assert.deepEqual(await tablesOf(book.id, eva), [
        "Orders",
        "Suppliers",
        "Notes",
      ]);
      const saved = await write(
        tables[0].id,
        (yaml) => yaml.replace("label: Phone", "label: Call"),
        erin,
      );
      assert.equal(saved.status, 201, saved.body);
      // The tag it answers is the published one: the next save matches it.
      assert.equal(saved.headers.etag, (await head(tables[0].id, erin)).etag);
      assert.ok((await page(tables[0].id, eva)).body.includes("rows"));
      assert.equal(
        (
          await w.db.query(
            "SELECT p.revision_id=d.head_revision_id AS now FROM documents d JOIN publications p ON p.id=d.publication_id WHERE d.id=$1",
            [tables[0].id],
          )
        ).rows[0].now,
        true,
      );
    },
  );

  await t.test(
    "neither a workbook nor a table inside it is copied, and each refusal says so",
    async () => {
      const book = await pair("Copied");
      await publish(book.id, { rows: "copy" });
      const copyOf = async (id, more = {}) =>
        send(eva, "POST", "/api/v1/copies", {
          sourcePublicationId: (
            await w.db.query(
              "SELECT publication_id FROM documents WHERE published_as IS NULL AND id=(SELECT published_as FROM documents WHERE id=$1)",
              [id],
            )
          ).rows[0].publication_id,
          ...more,
        });
      const refusal = await copyOf(book.id);
      assert.equal(refusal.status, 409, refusal.body);
      assert.match(refusal.json.error, /cannot be copied with its tables yet/);
      const one = await copyOf(book.suppliers, { rows: "empty" });
      assert.equal(one.status, 409, one.body);
      assert.match(one.json.error, /^This table belongs to Copied\./);
    },
  );

  await t.test("a workbook taken back takes its tables with it", async () => {
    const book = await pair("Returned");
    const shown = await publish(book.id, { rows: "move" });
    const orders = await publishedAs(book.orders);
    const { inPublic } = await planOf(book.id);
    assert.equal(inPublic.documentId, shown);
    const gone = await send(
      author,
      "DELETE",
      `/api/v1/documents/${shown}`,
      undefined,
      { "If-Match": inPublic.etag },
    );
    assert.equal(gone.status, 204, gone.body);
    for (const id of [orders, shown])
      assert.equal(
        (await send(eva, "GET", `/api/v1/documents/${id}`)).status,
        404,
      );
    assert.equal((await page(orders, eva)).status, 404);
    // The author has the rows again.
    ok(await change(book.orders, book.order, { days: 9 }));
    assert.equal((await cells(book.orders))[0].days, 9);
  });

  await t.test(
    "a workbook's declined request leaves nothing behind",
    async () => {
      const book = await pair("Declined");
      const proposal = ok(await submit(book.id, { rows: "copy" }), 201);
      const etag = (
        await send(author, "GET", `/api/v1/proposals/${proposal.id}`)
      ).headers.etag;
      ok(
        await send(
          author,
          "POST",
          `/api/v1/proposals/${proposal.id}/decision`,
          { decision: "withdraw", comment: "" },
          { "If-Match": etag },
        ),
      );
      assert.deepEqual(await stores("proposal_id=$1", [proposal.id]), []);
      assert.equal(await publishedAs(book.orders), null);
      const saved = await write(book.orders, (yaml) =>
        yaml.replace("label: Days", "label: Hours"),
      );
      assert.equal(saved.status, 201, saved.body);
    },
  );

  const visits = (who) =>
    definition("Visits", "visit", [
      "key: no, label: No, type: text",
      `key: who, label: Who, ${who}`,
    ]);

  // DG-593, expected red on the base f8a11470: only links were converted, so
  // the cells kept the people's ids, in the table and in its Public copy.
  await t.test(
    "a Person column that becomes text holds names, here and in Public",
    async () => {
      const id = await table("Visits", visits("type: person"));
      await add(id, [
        { no: "V-1", who: author.actor.id },
        { no: "V-2", who: eva.actor.id },
        { no: "V-3", who: randomUUID() },
        { no: "V-4" },
      ]);
      const saved = await write(id, (yaml) =>
        yaml.replace("type: person", "type: text"),
      );
      assert.equal(saved.status, 201, saved.body);
      const inTable = await page(id);
      const shown = await publish(id, { rows: "copy" });
      const inPublic = await page(shown, eva);
      const expected = [
        { no: "V-1", who: "Author" },
        { no: "V-2", who: "Eva" },
        { no: "V-3" },
        { no: "V-4" },
      ];
      for (const res of [inTable, inPublic]) {
        assert.deepEqual(
          ok(res).rows.map((row) => row.cells),
          expected,
        );
        for (const who of [author, eva])
          assert.ok(!res.body.includes(`"who":"${who.actor.id}"`), res.body);
      }
      // The page learns that names were written, and only then.
      assert.equal(saved.json.namesWritten, true, saved.body);
      const again = await write(id, (yaml) =>
        yaml.replace("label: Who", "label: Visitor"),
      );
      assert.equal(again.status, 201, again.body);
      assert.equal("namesWritten" in again.json, false, again.body);
    },
  );

  await t.test("an assistant's change of a Person column too", async () => {
    const id = await table("Asked", visits("type: person"));
    await add(id, [{ no: "V-1", who: eva.actor.id }]);
    const { secret } = ok(
      await send(author, "POST", "/api/v1/me/api-keys", {
        name: "person column",
        validity: "7d",
      }),
      201,
    );
    const at = await head(id);
    const body = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: "table",
        arguments: {
          verb: "define",
          table: id,
          expectedRevisionId: at.headRevisionId,
          etag: at.etag,
          changes: [{ op: "setColumn", key: "who", set: { type: "text" } }],
        },
      },
    });
    const { result } = ok(
      await call(w.port, MCP_PATH, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${secret}`,
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          "Content-Length": String(Buffer.byteLength(body)),
          "Atlas-Tool-Groups": "tables,documents",
        },
        body,
      }),
    );
    assert.notEqual(result.isError, true, result.content[0].text);
    assert.ok(!result.content[0].text.includes("@person"));
    assert.deepEqual(await cells(id), [{ no: "V-1", who: "Eva" }]);
  });

  // ----- DG-593: an approval that changes a column's type in Public -----

  const PERSON = "type: person";
  const TEXT = "type: text";
  const retype = (to) => (yaml) =>
    yaml.replace(/(key: who, label: Who, )type: \w+/, `$1${to}`);
  const whoOf = async (id, who) => (await cells(id, who)).map((row) => row.who);
  const publicationOf = async (id) =>
    (
      await w.db.query(
        "SELECT publication_id AS id FROM documents WHERE id=$1",
        [id],
      )
    ).rows[0].id;
  /** Sends back a private copy of `target` without its rows, with `who` retyped: the raw answer. */
  const sendCopy = async (target, to, who = author) => {
    const base = await publicationOf(target);
    const { documentId: copy } = ok(
      await send(who, "POST", "/api/v1/copies", {
        sourcePublicationId: base,
        rows: "empty",
      }),
      201,
    );
    await w.save(who, copy, retype(to)(await text(copy)), {
      reviewBasePublicationId: base,
    });
    return send(who, "POST", "/api/v1/proposals", {
      targetDocumentId: target,
      submittedDocumentId: copy,
      submittedRevisionId: (await head(copy, who)).headRevisionId,
      expectedPublicationId: base,
      summary: "Another type",
    });
  };
  /** The same, accepted. */
  const proposeCopy = async (...args) => ok(await sendCopy(...args), 201);
  /** Everything an approval could have changed of `id`, as stored. */
  const stored = async (id) => ({
    text: await text(id),
    publication: await publicationOf(id),
    rows: (
      await w.db.query(
        "SELECT r.id, r.version, r.cells FROM table_rows r JOIN table_stores s ON s.id=r.store_id WHERE s.document_id=$1 ORDER BY r.id",
        [id],
      )
    ).rows,
    log: (
      await w.db.query(
        "SELECT c.seq, c.actor, c.after FROM table_row_changes c JOIN table_stores s ON s.id=c.store_id WHERE s.document_id=$1 ORDER BY c.seq",
        [id],
      )
    ).rows,
  });
  /** `{ id, shown, rows }`: a private table, and its place in Public where its rows are. */
  const moved = async (title, type, people) => {
    const id = await table(
      title,
      visits(type).replace("title: Visits", `title: ${title}`),
    );
    const rows = await add(
      id,
      people.map((who, i) => ({
        no: `V-${i + 1}`,
        ...(who === null ? {} : { who }),
      })),
    );
    return { id, rows, shown: await publish(id, { rows: "move" }) };
  };

  // Migration 183 asks in a row write what SHOWN_IN_PUBLIC asks everywhere
  // else, in a second text. Expected red when either loses one of its two
  // EXISTS conditions, and when the function stops comparing a head.
  await t.test(
    "a row write asks Public by the same rule as every read",
    async () => {
      const some = randomUUID();
      const unchanged = async (store, id, head, shown) =>
        (
          await w.db.query(
            "SELECT public.table_definition_unchanged($1::uuid, $2::uuid, $3::uuid, $4::uuid) AS yes",
            [store, id, head, shown],
          )
        ).rows[0].yes;
      const heads = async (id) =>
        (
          await w.db.query(
            "SELECT head_revision_id AS head, published_as AS there, (SELECT p.head_revision_id FROM documents p WHERE p.id=d.published_as) AS published FROM documents d WHERE d.id=$1",
            [id],
          )
        ).rows[0];
      /** Both answer that the draft `id` shows `shown` of Public, null for none. */
      const both = async (title, id, shown) => {
        const { rows } = await w.db.query(
          `SELECT o.head_revision_id AS shown FROM documents d ${SHOWN_IN_PUBLIC} WHERE d.id=$1`,
          [id],
        );
        assert.deepEqual(rows, [{ shown }], title);
        const { head, published } = await heads(id);
        assert.equal(await unchanged(some, id, head, shown), true, title);
        for (const other of [some, shown === null ? published : null])
          if (other !== shown)
            assert.equal(await unchanged(some, id, head, other), false, title);
        assert.equal(await unchanged(some, id, some, shown), false, title);
        // Without a head of its own to compare, only Public counts.
        assert.equal(await unchanged(some, id, null, shown), true, title);
        assert.equal(await unchanged(some, id, null, some), false, title);
        // Without a store nothing was locked.
        assert.equal(await unchanged(null, id, head, shown), false, title);
      };

      const there = await moved("Rule moved", PERSON, [null]);
      const at = await heads(there.id);
      assert.equal(at.there, there.shown);
      await both("its rows are in Public", there.id, at.published);

      const copy = await table("Rule copied", visits(PERSON));
      await add(copy, [{ no: "V-1" }]);
      assert.notEqual(await publish(copy, { rows: "copy" }), null);
      await both("Public shows a fixed copy", copy, null);

      const empty = await table("Rule empty", visits(PERSON));
      const shownEmpty = await publish(empty, { rows: "move" });
      assert.notEqual(shownEmpty, null);
      // Sending a table makes its store, still empty, and the approval moves it.
      assert.deepEqual(
        await stores("document_id=ANY($1)", [[empty, shownEmpty]]),
        [{ kind: "table", document_id: shownEmpty, shown_in: null, n: 0 }],
      );
      await both(
        "nobody wrote a row there yet",
        empty,
        (await heads(empty)).published,
      );
      // No path of Atlas leaves the place in Public without a store, and both
      // must still not name it: nobody's rows are there.
      await w.db.query("BEGIN");
      try {
        const { rowCount } = await w.db.query(
          "DELETE FROM table_stores WHERE document_id=$1",
          [shownEmpty],
        );
        assert.equal(rowCount, 1);
        await both("no store in Public", empty, null);
      } finally {
        await w.db.query("ROLLBACK");
      }

      const alone = await table("Rule private", visits(PERSON));
      await add(alone, [{ no: "V-1" }]);
      await both("never published", alone, null);

      // A store of its own beside the one in Public: no path of Atlas leaves a
      // draft so, and both must still name the draft's own rows.
      await w.db.query("BEGIN");
      try {
        await w.db.query(
          "INSERT INTO table_stores(id, tenant_id, document_id) SELECT $1::uuid, tenant_id, $2::uuid FROM table_stores WHERE document_id=$3::uuid",
          [randomUUID(), there.id, there.shown],
        );
        await both("a store of its own", there.id, null);
      } finally {
        await w.db.query("ROLLBACK");
      }

      assert.equal((await trash(there.shown, erin)).status, 204);
      await both(
        "the document in Public is in the Trash",
        there.id,
        (await heads(there.id)).published,
      );

      // No such document: nothing to agree with.
      assert.equal(await unchanged(some, some, null, null), false);
      assert.equal(await unchanged(some, some, some, null), false);
    },
  );

  // A Person column costs a write nothing. A fixed copy in Public costs an add
  // and an edit one statement, the `documents` query of `withPublicTypes`
  // (table-in-public.mjs): it can join no other, because its answer decides
  // which store the write's own statement goes to. Expected red for the Person
  // column with `unchangedSql` (table-rows.mjs) answering null, and for the copy
  // without `read.ownStore` in `writable` and `restorable`: one more each. 13 is
  // the measured count of a plain add and edit. That limit turns red with
  // `unchangedSql` null, not the comparison: the plain table then sends one more
  // too.
  await t.test(
    "a Person column and a copy in Public keep a row write within its statements",
    async () => {
      const sent = async (res, status) => {
        ok(res, status);
        const id = res.headers["x-request-id"];
        for (let i = 0; i < 200 && !completed.has(id); i++)
          await new Promise((resolve) => setTimeout(resolve, 5));
        assert.ok(completed.has(id), `no request-complete entry for ${id}`);
        return completed.get(id).dbStatements;
      };
      /** What a second add, edit and restore of `id` send: the first fills what is kept. */
      const costs = async (id, who) => {
        const first = ok(
          await send(author, "POST", rowsPath(id), {
            rows: [{ cells: { no: "V-1", ...who } }],
          }),
          201,
        );
        const row = first.rows[0].id;
        const steps = {
          add: async (n) =>
            sent(
              await send(author, "POST", rowsPath(id), {
                rows: [{ cells: { no: `N-${n}`, ...who } }],
              }),
              201,
            ),
          set: async (n) =>
            sent(await change(id, row, { no: `S-${n}`, ...who })),
          restore: async () =>
            sent(
              await send(author, "POST", `/api/v1/tables/${id}/restore`, {
                scope: "cell",
                rowId: row,
                key: "no",
                seq: first.changeSeq,
              }),
            ),
        };
        const out = {};
        for (const [name, step] of Object.entries(steps)) {
          await step(1);
          // Something to put back, each time.
          if (name === "restore") ok(await change(id, row, { no: "Other" }));
          out[name] = await step(2);
        }
        assert.ok(Object.values(out).every((n) => n > 0));
        return out;
      };
      const plain = await costs(await table("Cost plain", visits(TEXT)), {});
      const who = { who: eva.actor.id };
      const person = await costs(
        await table("Cost person", visits(PERSON)),
        who,
      );
      const copy = await table("Cost copied", visits(PERSON));
      await add(copy, [{ no: "V-0" }]);
      assert.notEqual(await publish(copy, { rows: "copy" }), null);
      const published = await costs(copy, who);
      const all = JSON.stringify({ plain, person, published });
      for (const step of ["add", "set"]) {
        assert.ok(plain[step] <= 13, all);
        assert.ok(person[step] <= plain[step], all);
        assert.ok(published[step] <= plain[step] + 1, all);
        assert.ok(published[step] <= 14, all);
      }
      assert.ok(person.restore <= plain.restore, all);
      assert.ok(published.restore <= plain.restore, all);
    },
  );

  // Expected red without `await rowsFollow(tx, actor, d, headRevisionId);` in
  // appendSwitched (review-services.mjs): the ids stay. The same call in
  // appendAgain is not reached here; only a unit test reads that it is there.
  await t.test(
    "a copy approved over Public turns people into names, and those names back",
    async () => {
      const a = await moved("Names", PERSON, [
        author.actor.id,
        eva.actor.id,
        randomUUID(),
        null,
      ]);
      // DG-593: the approval says that names became text; its repeat does too, no read does.
      const proposal = await proposeCopy(a.shown, TEXT),
        key = randomUUID();
      for (let again = 0; again < 2; again++) {
        const answer = await w.approve(erin, proposal, key);
        assert.ok([200, 201].includes(answer.status), answer.body);
        assert.equal(answer.json.namesWritten, true);
        const read = await send(
          erin,
          "GET",
          `/api/v1/publications/${answer.json.id}`,
        );
        assert.ok(!Object.hasOwn(ok(read), "namesWritten"), read.body);
      }
      const res = await page(a.shown, eva);
      assert.deepEqual(
        ok(res).rows.map((row) => row.cells.who),
        ["Author", "Eva", undefined, undefined],
      );
      assert.doesNotMatch(res.body, /"who":"[0-9a-f]{8}-/);
      // The log names who approved it.
      const { log } = await stored(a.shown);
      assert.equal(log.at(-1).actor, erin.actor.id);
      // And back: the names this change wrote become the people they were.
      await approve(await proposeCopy(a.shown, PERSON));
      assert.deepEqual(await whoOf(a.shown, erin), [
        author.actor.id,
        eva.actor.id,
        undefined,
        undefined,
      ]);

      // Typed text never becomes a person, not even the name of one.
      const b = await moved("People", TEXT, ["Eva", "Nobody Known"]);
      const back = await approve(await proposeCopy(b.shown, PERSON));
      assert.ok(!Object.hasOwn(back, "namesWritten"));
      assert.deepEqual(await whoOf(b.shown, erin), [
        { v: "Eva", bad: true },
        { v: "Nobody Known", bad: true },
      ]);
    },
  );

  // DG-593: the move into Public converts too, when the draft's column differs
  // from the version sent (`move`, table-publishing.mjs). A waiting request
  // holds the columns still (`request-waiting`), so the author sends the
  // version from before the change. Expected red when `noteNames(state, ...)`
  // around `attach` in intoFolder (review-services.mjs) is a plain `await`:
  // the answer has no `namesWritten`.
  await t.test(
    "the approval says that the move into Public wrote names",
    async () => {
      const id = await table(
        "Sent as text",
        visits(TEXT).replace("title: Visits", "title: Sent as text"),
      );
      const sent = (await head(id)).headRevisionId;
      ok(await write(id, retype(PERSON)), 201);
      await add(id, [{ no: "V-1", who: eva.actor.id }]);
      const proposal = ok(
        await send(author, "POST", "/api/v1/proposals", {
          targetFolderId: toFolder,
          submittedDocumentId: id,
          submittedRevisionId: sent,
          expectedPublicationId: null,
          summary: "For everyone",
          rows: "move",
        }),
        201,
      );
      const answer = await approve(proposal);
      assert.equal(answer.namesWritten, true);
      assert.deepEqual(await whoOf(await publishedAs(id), erin), ["Eva"]);
    },
  );

  /** Moves `shown` out of Public into a folder where Eva only reads: a save there publishes nothing. */
  const outOfPublic = async (shown, name, more = []) => {
    const team = await w.restricted(name, erin, [[eva, "reader"], ...more]);
    const plan = ok(
      await send(erin, "POST", `/api/v1/documents/${shown}/move-preview`, {
        destinationFolderId: team.id,
      }),
    );
    ok(
      await send(
        erin,
        "POST",
        `/api/v1/documents/${shown}/move`,
        {
          previewId: plan.id,
          destinationFolderId: plan.destinationFolderId,
          expectedDestinationEtag: plan.destinationEtag,
          acknowledgeExposure: true,
        },
        { "If-Match": plan.sourceEtag },
      ),
    );
  };
  /** The folder's owner `by` makes `who` the owner of `id`, as its page does. */
  const handOver = async (id, who, by = w.owner) => {
    const at = `/api/v1/documents/${id}/owner`;
    const now = await send(by, "GET", at);
    ok(now);
    ok(
      await send(
        by,
        "PUT",
        at,
        {
          owner: {
            type: "user",
            tenantId,
            objectId: who.actor.objectId,
          },
        },
        { "If-Match": now.headers.etag },
      ),
    );
  };

  // Who owns a table in Public approves changes to it, and holds no other role
  // there than reader. Expected red without `await rowsFollow(tx, actor, target,
  // head.headRevisionId);` in `appendSwitched` (review-services.mjs): the id
  // stays. And without the owner's half of `reviewer` (policy.mjs): he cannot
  // even open the request.
  // Nobody who approves in Public is refused its rows: `rowsWrite` (policy.mjs)
  // gives them to the same owner and the same administrators. And only in Public
  // does an approval write a table's text, so no approver here could show that
  // his right to the rows is not asked. table-person-column.test.mjs does ("an
  // approval rewrites the rows of an approver who may not write them"). Expected
  // red there with, in `applyDefinition` (table-row-services.mjs), both
  // `opened` = `await readable(tx, actor, state, documentId)` for an approval too
  // and its `{ ownOnly: false, store: ... }` replaced by `await writable(tx,
  // actor, state, opened, next)`.
  await t.test(
    "an owner who is only a reader in Public approves, and the rows follow",
    async () => {
      const gil = await w.employee("Gil");
      const { rows, shown } = await moved("Team visits", PERSON, [
        eva.actor.id,
      ]);
      await handOver(shown, gil, erin);
      const proposal = await proposeCopy(shown, TEXT);
      assert.deepEqual(await whoOf(shown, gil), [eva.actor.id]);
      const res = await w.approve(gil, proposal);
      assert.ok([200, 201].includes(res.status), res.body);
      assert.deepEqual(await whoOf(shown), ["Eva"]);
      assert.equal((await stored(shown)).log.at(-1).actor, gil.actor.id);
      // As its owner he may also fill it in, though he only reads there.
      ok(await change(shown, rows[0], { no: "V-2" }, gil));
    },
  );

  // Atlas merges no table on approval (`proposalMergeMode`), so an older request
  // cannot change the column's type over a newer version. Expected red when a
  // table gets a merge: then its rows must follow, for an approver without
  // rights on them too, and this case has to say so.
  await t.test(
    "a request behind Public changes neither the column nor its rows",
    async () => {
      const gil = await w.employee("Gil Late");
      await w.grant(w.brand, gil, "reader");
      const id = await table("Late visits", visits(PERSON), w.brand.id);
      await add(id, [{ no: "V-1", who: eva.actor.id }]);
      const first = await w.publish(id);
      assert.equal(first.status, 201, first.body);
      const late = await proposeCopy(id, TEXT);
      // In a team folder a save publishes nothing: a newer version is approved.
      const newer = await w.publish(
        id,
        (await text(id)).replace("label: No", "label: Nr"),
      );
      assert.equal(newer.status, 201, newer.body);
      await handOver(id, gil);
      assert.notEqual(await publicationOf(id), late.expectedPublicationId);
      const before = await stored(id);
      const res = await w.approve(gil, late);
      assert.equal(res.status, 409, res.body);
      assert.deepEqual(await stored(id), before);
      assert.deepEqual(await whoOf(id), [eva.actor.id]);
    },
  );

  // Expected red without `rowsFollow(tx, actor, linked, ...)` in nextOwned.
  await t.test("a workbook's table follows its approved version", async () => {
    const book = await workbook("Rounds", { visits: visits(PERSON) });
    await add(book.visits, [{ no: "V-1", who: eva.actor.id }, { no: "V-2" }]);
    await publish(book.id, { rows: "move" });
    const shown = await publishedAs(book.visits);
    // Public makes it text; the draft still says Person and is sent again.
    ok(await write(shown, retype(TEXT), erin), 201);
    assert.deepEqual(await whoOf(shown, eva), ["Eva", undefined]);
    await publish(book.id);
    assert.match(await text(shown), /label: Who, type: person/);
    assert.deepEqual(await whoOf(shown, erin), [eva.actor.id, undefined]);
  });

  // Expected red with `rowsFollow` started in a transaction of its own, or its
  // error swallowed: the text or the rows would have changed.
  await t.test(
    "an approval whose rows cannot follow publishes nothing",
    async () => {
      const { shown } = await moved("Kept", PERSON, [eva.actor.id]);
      const proposal = await proposeCopy(shown, TEXT);
      const before = await stored(shown);
      let reached = 0;
      afterCells = (tx, { documentId }) => {
        if (documentId !== shown) return;
        reached += 1;
        throw new StoreError("store-unavailable");
      };
      try {
        const res = await w.approve(erin, proposal);
        assert.ok(res.status >= 500, res.body);
      } finally {
        afterCells = null;
      }
      assert.ok(reached > 0);
      assert.deepEqual(await stored(shown), before);
      assert.equal(
        ok(await send(erin, "GET", `/api/v1/proposals/${proposal.id}`)).status,
        "submitted",
      );
      // The same request is approved once it works again.
      await approve(proposal);
      assert.deepEqual(await whoOf(shown, eva), ["Eva"]);
    },
  );

  /**
   * `first` and `second` both wait for the rows of `id`, in this order, on a
   * lock a connection of its own holds; then it lets them go.
   */
  const inOrder = async (id, first, second) => {
    const { host, port, user, password, database } = w.db.connectionParameters;
    const gate = new pg.Client({ host, port, user, password, database });
    await gate.connect();
    const waiting = async (n, call) => {
      let over = false;
      const done = call().finally(() => {
        over = true;
      });
      done.catch(() => {});
      for (let i = 0; i < 200 && !over; i += 1) {
        const { rows } = await w.db.query(
          "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'",
        );
        // In an array: an async function would wait for a promise it returns.
        if (rows[0].n >= n) return [done];
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      assert.fail(`call ${n} never waited for the rows`);
    };
    try {
      await gate.query("BEGIN");
      await gate.query(
        "SELECT id FROM table_stores WHERE document_id=$1 FOR NO KEY UPDATE",
        [id],
      );
      const one = await waiting(1, first);
      const two = await waiting(2, second);
      await gate.query("COMMIT");
      return await Promise.all([...one, ...two]);
    } finally {
      await gate.end();
    }
  };

  // Approval first: expected red without `await checkTypes(check, input);` in
  // setRows (table-rows.mjs). Row first: without the store's lock in
  // applyDefinition (`FOR NO KEY UPDATE OF st`), which reads the cells before.
  await t.test(
    "a row changed while the approval runs, both orders",
    async () => {
      for (const approvalFirst of [true, false]) {
        const { shown, rows } = await moved(
          approvalFirst ? "Approved first" : "Written first",
          PERSON,
          [author.actor.id],
        );
        const proposal = await proposeCopy(shown, TEXT);
        const approval = () => w.approve(erin, proposal);
        const edit = () => change(shown, rows[0], { who: eva.actor.id }, erin);
        const answers = await inOrder(
          shown,
          ...(approvalFirst ? [approval, edit] : [edit, approval]),
        );
        const [approved, edited] = approvalFirst ? answers : answers.reverse();
        assert.ok([200, 201].includes(approved.status), approved.body);
        // After the approval the row has another version: the page reads it anew.
        assert.ok([200, 409].includes(edited.status), edited.body);
        assert.deepEqual(await whoOf(shown, eva), [
          edited.status === 200 ? "Eva" : "Author",
        ]);
        if (!approvalFirst) assert.equal(edited.status, 200, edited.body);
        // A new row has no version to be behind of.
        const other = await moved(
          approvalFirst ? "Added after" : "Added before",
          PERSON,
          [author.actor.id],
        );
        const next = await proposeCopy(other.shown, TEXT);
        const both = [
          () => w.approve(erin, next),
          () => add(other.shown, [{ no: "V-9", who: eva.actor.id }], erin),
        ];
        await inOrder(other.shown, ...(approvalFirst ? both : both.reverse()));
        assert.deepEqual(await whoOf(other.shown, eva), ["Author", "Eva"]);
      }
    },
  );

  // ----- DG-593: a draft whose rows are in Public, where a column changed -----

  /** Every read through the draft `id`, as raw answers by name. */
  const readsOf = async (id, row, who = author) => {
    const at = rowsPath(id);
    const file = {
      format: "xlsx",
      columns: "all",
      audience: "internal",
    };
    const chart = await chartOfTable(w, {
      table: id,
      columns: [
        ["who", "text"],
        ["one", "number", "1"],
      ],
      encoding: { x: "who", y: "one" },
      readers: [who],
    });
    return {
      page: await page(id, who),
      chart: await send(who, "GET", chart.path),
      sorted: await send(who, "GET", `${at}?sort=who`),
      filtered: await send(
        who,
        "GET",
        `${at}?filter=${encodeURIComponent('[{"key":"who","op":"not-empty"}]')}`,
      ),
      grouped: await send(who, "POST", `${at}/query`, { groupBy: "who" }),
      history: await send(who, "GET", `${at}/${row}/changes`),
      deleted: await send(who, "GET", `${at}/deleted`),
      changes: await send(who, "GET", `/api/v1/tables/${id}/changes?after=0`),
      plan: await send(who, "POST", `/api/v1/tables/${id}/download-plan`, file),
      file: await send(who, "POST", `/api/v1/tables/${id}/download-rows`, file),
    };
  };
  const withoutIds = (reads) => {
    for (const [name, res] of Object.entries(reads)) {
      assert.equal(res.status, 200, `${name}: ${res.body}`);
      assert.ok(!res.body.includes(eva.actor.id), `${name}: ${res.body}`);
    }
  };
  const dropRow = async (id, row, who = author) => {
    const { version } = (await read(id, who)).rows.find((r) => r.id === row);
    ok(
      await send(who, "DELETE", rowsPath(id), {
        rows: [{ rowId: row, version }],
      }),
    );
  };
  /** 409 naming the column and how to go on, and nothing of `shown` changed. */
  const namesColumn = async (shown, run) => {
    const before = await stored(shown);
    const res = await run();
    assert.equal(res.status, 409, res.body);
    assert.equal(res.json.code, "conflict");
    assert.equal(
      res.json.error,
      "The column Who was changed in Public. Nothing was saved. Give it the same type here as in Public, then try again.",
    );
    assert.deepEqual(await stored(shown), before);
  };

  // Expected red with `withPublicTypes(...)` answering `read` unchanged at its
  // three callers (row services, history, downloads): ids in the answers, and
  // the writes go in. Each refusal: without its `refuseRetyped(...)` call.
  for (const [there, here, title, typed] of [
    [TEXT, PERSON, "Public says text", false],
    [PERSON, TEXT, "Public says person", true],
  ])
    await t.test(
      `a draft reads and writes by the type in Public: ${title}`,
      async () => {
        const { id, shown, rows } = await moved(
          title,
          here,
          typed
            ? ["Eva", "Nobody Known", "Eva"]
            : [eva.actor.id, null, eva.actor.id],
        );
        await dropRow(id, rows[2]);
        ok(await write(shown, retype(there), erin), 201);
        const reads = await readsOf(id, rows[0]);
        withoutIds(reads);
        const drawn = (await read(id)).rows.map((row) => row.cells.who);
        assert.deepEqual(
          drawn,
          typed
            ? ["Eva", "Nobody Known"]
            : [{ v: "Eva", bad: true }, undefined],
        );
        // DG-593: a chart of the draft. Expected red in `chartTableRows`
        // without `drawn`, or with `origins` of the draft's types alone.
        assert.deepEqual(
          reads.chart.json.rows.map((row) => row.cells.who),
          typed
            ? ["Eva", "Nobody Known"]
            : [{ error: "not-usable" }, undefined],
        );
        const person = typed ? "Eva" : eva.actor.id;
        await namesColumn(shown, () => change(id, rows[0], { who: person }));
        await namesColumn(shown, () =>
          send(author, "POST", rowsPath(id), {
            rows: [{ cells: { no: "V-8", who: person } }],
          }),
        );
        await namesColumn(shown, () =>
          send(author, "POST", `${rowsPath(id)}/undelete`, { ids: [rows[2]] }),
        );
        const { log } = await stored(shown);
        await namesColumn(shown, () =>
          send(author, "POST", `/api/v1/tables/${id}/restore`, {
            scope: "cell",
            rowId: rows[0],
            key: "who",
            seq: Number(log[0].seq),
          }),
        );
        // Another column, a new row without that column and a delete go on.
        ok(await change(id, rows[0], { no: "V-1b" }));
        const [extra] = await add(id, [{ no: "V-7" }]);
        await dropRow(id, extra);

        // The way out: the type Public has, and not one cell is written.
        const before = await stored(shown);
        const other = await write(id, retype("type: number"));
        assert.equal(other.status, 422, other.body);
        assert.ok(other.body.includes("column-in-public"), other.body);
        const same = await write(id, retype(there));
        assert.equal(same.status, 201, same.body);
        assert.equal("namesWritten" in same.json, false);
        assert.deepEqual(await stored(shown), before);
        // Back in step the draft writes by the type Public has: a typed name is
        // marked text in a Person column. A typed id stays the text it is, and
        // is seen only because somebody who knew it typed it.
        ok(await change(id, rows[0], { who: person }));
        assert.deepEqual(
          (await whoOf(shown, erin))[0],
          typed ? { v: "Eva", bad: true } : eva.actor.id,
        );
      },
    );

  // The document in Public goes to the Trash while the draft differs. Expected
  // red with `AND o.deleted_at IS NULL` in SHOWN_IN_PUBLIC
  // (table-in-public.mjs): the draft's text column shows the person's id. And
  // with `store.documentId` for `home` in `applyDefinition`
  // (table-row-services.mjs): the type change is taken and rewrites the rows.
  await t.test("the document in Public is in the Trash", async () => {
    const { id, shown, rows } = await moved("In the Trash", TEXT, ["Eva"]);
    ok(await write(shown, retype(PERSON), erin), 201);
    assert.equal((await trash(shown, erin)).status, 204);
    withoutIds(await readsOf(id, rows[0]));
    assert.deepEqual(
      (await read(id)).rows.map((row) => row.cells.who),
      ["Eva"],
    );
    const before = await stored(shown);
    const other = await write(id, retype("type: number"));
    assert.equal(other.status, 422, other.body);
    assert.ok(other.body.includes("column-in-public"), other.body);
    ok(await write(id, retype(PERSON)), 201);
    assert.deepEqual(await stored(shown), before);
  });

  // Public changes the column while the draft's row write waits for the rows.
  // Expected red without the comparison of `shown` in typeCheck
  // (table-type-check.mjs, `const moved = ...`): the id is written as text.
  await t.test("Public changes the column while the draft writes", async () => {
    const { id, shown, rows } = await moved("Meanwhile", PERSON, [null]);
    let edit = null;
    const at = await read(id);
    afterCells = async (tx, { documentId }) => {
      if (documentId !== shown || edit) return;
      let over = false;
      const sent = send(author, "PATCH", rowsPath(id), {
        rows: [
          {
            rowId: rows[0],
            version: at.rows[0].version,
            cells: { who: eva.actor.id },
          },
        ],
      }).finally(() => {
        over = true;
      });
      edit = { sent };
      for (let i = 0; i < 200 && !over; i += 1) {
        const { rows: found } = await w.db.query(
          "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'",
        );
        if (found[0].n > 0) break;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      edit.waited = !over;
    };
    try {
      ok(await write(shown, retype(TEXT), erin), 201);
    } finally {
      afterCells = null;
    }
    const res = await edit.sent;
    assert.equal(edit.waited, true);
    assert.equal(res.status, 409, res.body);
    assert.match(res.json.error, /^The column Who was changed in Public\./);
    assert.deepEqual(await whoOf(shown, eva), [undefined]);
  });

  // ----- DG-593: the table moves to Public while a row write is under way -----

  /**
   * The answer of `run()`, a row write, where Erin's approval of `proposal`
   * commits after the write decided what it may do and before it holds the
   * rows. The write holds no document and no rows by then, and the approval
   * of one table shares the policy lock, so neither waits for the other.
   * `again` is how often the write was prepared once more after that.
   */
  let again = 0;
  const whileApproved = async (proposal, run) => {
    let approval = null;
    let failed = null;
    again = 0;
    duringWrite = async () => {
      // Once: a write that starts again finds the table moved.
      duringWrite = () => {
        again += 1;
      };
      try {
        approval = await w.approve(erin, proposal);
      } catch (error) {
        // Thrown in here it would only be the write's 503.
        failed = error;
      }
    };
    let res;
    try {
      res = await run();
    } finally {
      duringWrite = null;
    }
    if (failed) throw failed;
    assert.ok([200, 201].includes(approval?.status), approval?.body);
    return res;
  };
  /**
   * A table in a team folder where Eva contributes, with two rows and a
   * deleted one: `{ id, writes }`, `writes` every request by which she changes
   * its rows, each with the version she read before.
   */
  const teamTable = async (title) => {
    const folder = await w.restricted(title, erin, [
      [author, "contributor"],
      [eva, "contributor"],
    ]);
    const id = await table(title, suppliersText(title), folder.id);
    const [row] = await add(id, [{ name: "One", rate: 1 }]);
    const [second, gone] = await add(id, [{ name: "Two" }, { name: "Gone" }]);
    ok(await change(id, row, { rate: 5 }));
    await dropRow(id, gone);
    const { rows } = await read(id, eva);
    const [{ version }, { version: of }] = rows;
    assert.deepEqual(
      rows.map((one) => one.id),
      [row, second],
    );
    const at = rowsPath(id);
    const sent = (method, body, path = at) => {
      const run = () => send(eva, method, path, body);
      return run;
    };
    return {
      id,
      writes: {
        change: sent("PATCH", {
          rows: [{ rowId: row, version, cells: { rate: 2 } }],
        }),
        move: sent("PATCH", {
          rows: [{ rowId: second, version: of, after: null }],
        }),
        add: sent("POST", { rows: [{ cells: { name: "Three" } }] }),
        "add an empty row": sent("POST", { rows: [{ cells: {} }] }),
        delete: sent("DELETE", { rows: [{ rowId: row, version }] }),
        erase: sent("POST", { rows: [{ rowId: row }] }, `${at}/erase`),
        undelete: sent("POST", { ids: [gone] }, `${at}/undelete`),
        restore: sent(
          "POST",
          { scope: "cell", rowId: row, key: "rate", seq: 1 },
          `/api/v1/tables/${id}/restore`,
        ),
      },
    };
  };
  const mayNotWrite = (res) => {
    assert.equal(res.status, 403, res.body);
    assert.equal(res.json.code, "forbidden");
  };

  // What the cases below rely on, without anything at the same moment.
  await t.test(
    "who contributes in the folder only reads in Public",
    async () => {
      // Each of them is hers to do before.
      for (const kind of Object.keys((await teamTable("Team kinds")).writes)) {
        const own = await teamTable(`Team own ${kind}`);
        const res = await own.writes[kind]();
        assert.ok([200, 201].includes(res.status), `${kind}: ${res.body}`);
      }
      const { id, writes } = await teamTable("Team before");
      const shown = await publish(id, { rows: "move" });
      const before = await stored(shown);
      for (const run of Object.values(writes)) mayNotWrite(await run());
      assert.deepEqual(await stored(shown), before);
    },
  );

  // Every one of them is made in Public, with 200 or 201, without the line with
  // `heldBy` in `check` (table-type-check.mjs). Expected red one by one:
  // - change, move: without `check: w.check` of `setRows` in `change`
  //   (table-row-services.mjs); add, add an empty row: the same of `addRows`;
  // - move, add an empty row: with `if (touched.length)` before `check` in
  //   `checkTypes`, or `!touchedKeys(input).length` in `unchangedSql`
  //   (table-rows.mjs), which then has to answer for `unchanged`;
  // - delete: without `await w.check(...)` in `remove`;
  // - erase: without the block `if (w.store)` before `countErasure` in `erase`;
  // - undelete, restore: without their `await typeCheck(...)` in
  //   table-history.mjs.
  for (const kind of [
    "change",
    "move",
    "add",
    "add an empty row",
    "delete",
    "erase",
    "undelete",
    "restore",
  ])
    await t.test(`no right left once the table moved: ${kind}`, async () => {
      const { id, writes } = await teamTable(`Team ${kind}`);
      const proposal = ok(await submit(id, { rows: "move" }), 201);
      const before = await stored(id);
      assert.equal(before.rows.length, 2);
      const res = await whileApproved(proposal, writes[kind]);
      const shown = await publishedAs(id);
      assert.notEqual(shown, null);
      mayNotWrite(res);
      const after = await stored(shown);
      assert.deepEqual(after.rows, before.rows);
      assert.deepEqual(after.log, before.log);
    });

  /** Orders sent to Public, and the first one's link to a supplier not among them. */
  const linking = async () => {
    const at = await world();
    const proposal = ok(
      await submit(at.orders, {
        rows: "move",
        sourceAnswers: [{ source: at.suppliers, answer: "show" }],
      }),
      201,
    );
    const { version } = (await read(at.orders)).rows.find(
      (one) => one.id === at.first,
    );
    return {
      ...at,
      proposal,
      pick: (extra = {}) =>
        send(author, "PATCH", rowsPath(at.orders), {
          rows: [{ rowId: at.first, version, cells: { sup: "Hushhush" } }],
          ...extra,
        }),
    };
  };
  const confirmed = async (shown) =>
    (
      await w.db.query(
        "SELECT details FROM audit WHERE resource_id=$1 AND action='table.exposure.confirm'",
        [shown],
      )
    ).rows.map(({ details }) => details);

  // Expected red without the line with `heldBy`: 200, the link saved without a
  // question.
  await t.test(
    "the question is asked though the table just moved",
    async () => {
      const { suppliers, secret, orders, proposal, pick } = await linking();
      const before = await stored(orders);
      const res = await whileApproved(proposal, () => pick());
      const shown = await publishedAs(orders);
      assert.notEqual(shown, null);
      assert.equal(res.status, 409, res.body);
      assert.equal(res.json.code, "needs-confirmation");
      assert.deepEqual(res.json.shows, [
        {
          documentId: suppliers,
          title: "Suppliers",
          columns: ["Name", "Phone", "Day rate", "Level"],
          rows: [{ id: secret, text: "Hushhush" }],
          count: 1,
        },
      ]);
      const after = await stored(shown);
      assert.deepEqual(after.rows, before.rows);
      assert.deepEqual(after.log, before.log);
      assert.deepEqual(await confirmed(shown), []);
      // The same request with the yes goes through.
      ok(await pick({ confirm: true }));
      assert.equal((await cells(shown, eva))[0].sup[0].text, "Hushhush");
      assert.deepEqual(await confirmed(shown), [
        { source: suppliers, rows: 1 },
      ]);
    },
  );

  // Expected red without the line with `heldBy`: 200 as well, but the yes is
  // lost. Public does not show the supplier, and no entry says that its author
  // agreed.
  await t.test("a yes counts though the table just moved", async () => {
    const { suppliers, orders, proposal, pick } = await linking();
    ok(await whileApproved(proposal, () => pick({ confirm: true })));
    const shown = await publishedAs(orders);
    assert.notEqual(shown, null);
    assert.equal((await cells(shown, eva))[0].sup?.[0]?.text, "Hushhush");
    assert.deepEqual(await confirmed(shown), [{ source: suppliers, rows: 1 }]);
  });

  /** The kept answers under a retry key, by the operation that kept them. */
  const keptUnder = async (key) =>
    (
      await w.db.query(
        "SELECT operation FROM idempotency_results WHERE key=$1 ORDER BY operation",
        [key],
      )
    ).rows.map(({ operation }) => operation);

  // A try that was stopped leaves nothing. Expected red without the line with
  // `heldBy`: nothing is done again (`again` is 0) and the yes is not kept.
  await t.test(
    "a new row made while the table moved is there once, with all that belongs to it",
    async () => {
      const { suppliers, orders, proposal } = await linking();
      const before = await stored(orders);
      const key = randomUUID();
      const post = () =>
        send(
          author,
          "POST",
          rowsPath(orders),
          {
            rows: [{ cells: { no: "A3", days: 1, sup: "Hushhush" } }],
            confirm: true,
          },
          { "Idempotency-Key": key },
        );
      const first = ok(await whileApproved(proposal, post), 201);
      assert.equal(again, 1);
      const shown = await publishedAs(orders);
      const after = await stored(shown);
      assert.equal(after.rows.length, before.rows.length + 1);
      assert.equal(after.log.length, before.log.length + 1);
      assert.deepEqual(await confirmed(shown), [
        { source: suppliers, rows: 1 },
      ]);
      assert.deepEqual(await keptUnder(key), ["table.rows.add"]);
      // The same key answers the row that is there, and makes none.
      assert.deepEqual(ok(await post(), 201), first);
      assert.deepEqual(await stored(shown), after);
      assert.equal((await confirmed(shown)).length, 1);
    },
  );

  // Nobody's rows are there yet: a store made for the draft now would hide
  // Public's from it. Expected red without `publishedAs` in `createStore`
  // (table-rows.mjs). That `writeOnce` hands it over is held by
  // scripts/tests/managed-table-erasure.test.mjs.
  await t.test(
    "no first row's store is made beside the one that moved",
    async () => {
      const id = await table("Moved empty", suppliersText("Moved empty"));
      const shown = await publish(id, { rows: "move" });
      await assert.rejects(
        createStore(w.db, { tenantId, documentId: id, publishedAs: null }),
        (error) => error.typesChanged === true,
      );
      assert.deepEqual(await stores("document_id=ANY($1)", [[id, shown]]), [
        { kind: "table", document_id: shown, shown_in: null, n: 0 },
      ]);
      await add(id, [{ name: "First" }]);
      assert.deepEqual(await cells(shown, eva), [{ name: "First" }]);
      // Read as it is, a table gets its store.
      const alone = await table("Never sent", suppliersText("Never sent"));
      await createStore(w.db, {
        tenantId,
        documentId: alone,
        publishedAs: null,
      });
      assert.deepEqual(await stores("document_id=$1", [alone]), [
        { kind: "table", document_id: alone, shown_in: null, n: 0 },
      ]);
    },
  );

  /**
   * Every kind of row write on `id` by `who`, each of them done at once: a
   * stable table that counted as moved would be tried three times and refused.
   */
  const eachOnce = async (state, id, who, { history = true } = {}) => {
    const at = rowsPath(id);
    const once = async (what, method, path, body) => {
      let tries = 0;
      duringWrite = () => {
        tries += 1;
      };
      let res;
      try {
        res = await send(who, method, path, body);
      } finally {
        duringWrite = null;
      }
      const title = `${state}, ${what}`;
      assert.ok([200, 201].includes(res.status), `${title}: ${res.body}`);
      assert.equal(tries, 1, title);
      return res.json;
    };
    const versionOf = async (rowId) =>
      (await read(id, who)).rows.find((row) => row.id === rowId).version;
    const made = await once("add", "POST", at, {
      rows: [{ cells: { name: "New", rate: 1 } }],
    });
    const rowId = made.rows[0].id;
    const empty = (
      await once("add an empty row", "POST", at, { rows: [{ cells: {} }] })
    ).rows[0].id;
    await once("change", "PATCH", at, {
      rows: [{ rowId, version: await versionOf(rowId), cells: { rate: 2 } }],
    });
    await once("move", "PATCH", at, {
      rows: [{ rowId: empty, version: await versionOf(empty), after: null }],
    });
    if (history)
      await once("restore", "POST", `/api/v1/tables/${id}/restore`, {
        scope: "cell",
        rowId,
        key: "rate",
        seq: made.changeSeq,
      });
    await once("delete", "DELETE", at, {
      rows: [{ rowId, version: await versionOf(rowId) }],
    });
    if (history)
      await once("undelete", "POST", `${at}/undelete`, { ids: [rowId] });
    await once("erase", "POST", `${at}/erase`, { rows: [{ rowId: empty }] });
  };

  /** A save by Erin that stays unpublished. */
  const unpublished = async (shown, edit) => {
    const before = await publicationOf(shown);
    ok(await write(shown, edit, erin), 201);
    assert.equal(await publicationOf(shown), before, "nothing was published");
  };

  // A table in Public without a version, and one read as published whose rows
  // are with another table in Public, are in scripts/tests/table-type-check.test.mjs.
  // Expected red with `heldBy` of `writeOnce` or of `restorable` as
  // `store?.documentId`: the one in the Trash; and as `d.id`: the two drafts
  // whose rows are in Public.
  await t.test(
    "an ordinary write is done once, wherever the rows are",
    async () => {
      const plain = (title) => table(title, suppliersText(title));
      const alone = await plain("Once alone");
      await eachOnce("a draft only, from its first row", alone, author);

      const copied = await plain("Once copied");
      await add(copied, [{ name: "One" }]);
      await publish(copied, { rows: "copy" });
      await eachOnce("a draft beside a fixed copy", copied, author);

      const id = await plain("Once moved");
      await add(id, [{ name: "One" }]);
      const shown = await publish(id, { rows: "move" });
      await eachOnce("a draft whose rows are in Public", id, author);
      await eachOnce("the table in Public", shown, erin);
      assert.equal((await trash(shown, erin)).status, 204);
      await eachOnce("the same draft, Public in the Trash", id, author);

      const open = await table(
        "Once read",
        suppliersText("Once read").replace(
          "columns:",
          "rows: { change: readers }\ncolumns:",
        ),
      );
      await add(open, [{ name: "One" }]);
      const readers = await publish(open, { rows: "move" });
      // Who reads only what is published restores nothing.
      const only = { history: false };
      await eachOnce("read as published", readers, eva, only);
      await outOfPublic(readers, "Once read moved out");
      await unpublished(readers, (yaml) =>
        yaml.replace("label: Phone", "label: Telephone"),
      );
      await eachOnce("the same with a newer version", readers, eva, only);
    },
  );

  // ----- DG-593: a draft's column that Public does not have -----

  const without = (yaml) => yaml.replace(/.*key: who.*\n/, "");
  /** 422 that says Public lacks the column and how to go on; nothing of `shown` changed. */
  const notInPublic = async (shown, run) => {
    const before = await stored(shown);
    const res = await run();
    assert.equal(res.status, 422, res.body);
    assert.ok(res.body.includes('"column-in-public"'), res.body);
    assert.ok(
      res.body.includes(
        "which does not have the column Who. Add a new column instead of changing its type.",
      ),
      res.body,
    );
    assert.deepEqual(await stored(shown), before);
  };

  // Expected red without `!there.columns.has(key) ||` in applyDefinition
  // (table-row-services.mjs): the change is taken and no cell is converted.
  await t.test(
    "Public removed the Person column, then the draft makes it text",
    async () => {
      const { id, shown, rows } = await moved("Removed first", PERSON, [
        eva.actor.id,
      ]);
      ok(await write(shown, without, erin), 201);
      await notInPublic(shown, () => write(id, retype(TEXT)));
      // Still a Person column here and in the cells: it goes on as one.
      assert.deepEqual(await whoOf(id), [eva.actor.id]);
      ok(await change(id, rows[0], { who: author.actor.id }));
      assert.deepEqual(await whoOf(id), [author.actor.id]);
    },
  );

  // Expected red with `there.get(own.key)` alone for `found` in retypedColumns
  // (table-in-public.mjs): the ids come back in every read.
  await t.test(
    "the draft says text already when Public removes the Person column",
    async () => {
      const { id, shown, rows } = await moved("Removed later", TEXT, [
        "Eva",
        "Nobody Known",
        "Eva",
      ]);
      ok(await write(shown, retype(PERSON), erin), 201);
      await dropRow(id, rows[2]);
      withoutIds(await readsOf(id, rows[0]));
      const before = await whoOf(id);
      assert.deepEqual(before, ["Eva", "Nobody Known"]);
      ok(await write(shown, without, erin), 201);
      withoutIds(await readsOf(id, rows[0]));
      assert.deepEqual(await whoOf(id), before);
      const kept = await stored(shown);
      const res = await change(id, rows[0], { who: "Author" });
      assert.equal(res.status, 409, res.body);
      assert.equal(
        res.json.error,
        "The column Who was removed in Public. Nothing was saved. Add a new column here for these values.",
      );
      assert.deepEqual(await stored(shown), kept);
      ok(await change(id, rows[0], { no: "V-1b" }));
    },
  );

  // Expected red without `!there.columns.has(key) ||` in applyDefinition: the
  // draft then shows the ids as text.
  await t.test(
    "a Person column only the draft has stays one, and cannot become text",
    async () => {
      const id = await table(
        "Own column",
        without(visits(TEXT)).replace("title: Visits", "title: Own column"),
      );
      const [row] = await add(id, [{ no: "V-1" }]);
      const shown = await publish(id, { rows: "move" });
      ok(
        await write(id, (yaml) =>
          yaml.replace(
            "views:",
            `  - { key: who, label: Who, ${PERSON} }\nviews:`,
          ),
        ),
        201,
      );
      assert.match(await text(id), /key: who, label: Who, type: person/);
      ok(await change(id, row, { who: eva.actor.id }));
      assert.deepEqual(await whoOf(id), [eva.actor.id]);
      await notInPublic(shown, () => write(id, retype(TEXT)));
    },
  );

  // ----- DG-593: text that only looks like a person's id -----

  // Expected red with `ELSE cell` alone for `to.people` in convertColumnCells
  // (table-rows.mjs, without the line that marks a text): the typed id becomes
  // Eva, and the way back writes her name and removes the other two.
  await t.test("text shaped like an id survives Person and back", async () => {
    const typed = [eva.actor.id, randomUUID(), randomUUID().toUpperCase()];
    const id = await table("Serial numbers", visits(TEXT));
    await add(
      id,
      typed.map((who, i) => ({ no: `V-${i + 1}`, who })),
    );
    ok(await write(id, retype(PERSON)), 201);
    assert.deepEqual(
      await whoOf(id),
      typed.map((v) => ({ v, bad: true })),
    );
    ok(await write(id, retype(TEXT)), 201);
    assert.deepEqual(await whoOf(id), typed);
  });

  // Expected red without `WHEN bk.id IS NOT NULL THEN bk.cell` first in the
  // same statement: the names stay as marked text.
  await t.test("the way back still brings the people back", async () => {
    const id = await table("There and back", visits(PERSON));
    await add(id, [{ no: "V-1", who: eva.actor.id }, { no: "V-2" }]);
    ok(await write(id, retype(TEXT)), 201);
    assert.deepEqual(await whoOf(id), ["Eva", undefined]);
    ok(await write(id, retype(PERSON)), 201);
    assert.deepEqual(await whoOf(id), [eva.actor.id, undefined]);
  });

  // ----- DG-593: a linked table whose publication is older than its text -----

  const evasOwn = async () =>
    (
      await personalFolders(folders, {
        actor: eva.actor,
        requestId: randomUUID(),
      })
    ).children["personal-documents"].id;
  /** Eva's own calls, each linked to a visit in `shown`, with the visitor looked up. */
  const callsTo = async (shown, title) =>
    table(
      title,
      definition(title, "call", [
        "key: no, label: No, type: text",
        `key: sup, label: Visit, type: link, table: ws/${shown}`,
        "key: far, label: Visitor, type: lookup, via: sup, column: who",
      ]),
      await evasOwn(),
      eva,
    );

  // Outside Public a save publishes nothing: Eva reads the version that says
  // text, while its cells follow the newest, where the column is Person. The
  // link's text is the person's name: a linked table is read as its reader
  // sees it, and the reader of a publication sees names now, where this case
  // only asked for no id before. Expected red with `withOwnHead` answering
  // `read` unchanged (table-in-public.mjs): the id is written as the text.
  await t.test("a link to an older publication writes no id", async () => {
    const named = (type) =>
      definition("Guests", "guest", [`key: who, label: Who, ${type}`]);
    const id = await table("Guests", named(TEXT));
    const [guest] = await add(id, [{ who: "Visitor" }]);
    const shown = await publish(id, { rows: "move" });
    const calls = await table(
      "Calls",
      definition("Calls", "call", [
        "key: no, label: No, type: text",
        `key: sup, label: Guest, type: link, table: ws/${shown}`,
      ]),
      await evasOwn(),
      eva,
    );
    await add(calls, [{ no: "C-1", sup: "Visitor" }], eva);
    await outOfPublic(shown, "Moved out");
    await unpublished(shown, retype(PERSON));
    ok(await change(shown, guest, { who: author.actor.id }, erin));
    const unlinked = await write(
      calls,
      (yaml) => yaml.replace(/(label: Guest, )type: link.*\}/, `$1${TEXT} }`),
      eva,
    );
    assert.equal(unlinked.status, 201, unlinked.body);
    assert.deepEqual(await cells(calls, eva), [{ no: "C-1", sup: "Author" }]);
  });

  const paula = await w.employee("Paula");
  const { secret: evasKey } = ok(
    await send(eva, "POST", "/api/v1/me/api-keys", {
      name: "reads a publication",
      validity: "7d",
    }),
    201,
  );
  /** A call of the table tool by Eva's assistant, or by whose key `secret` is: the raw answer. */
  const asked = (args, secret = evasKey) => {
    const body = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "table", arguments: args },
    });
    return call(w.port, MCP_PATH, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${secret}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "Content-Length": String(Buffer.byteLength(body)),
        "Atlas-Tool-Groups": "tables",
      },
      body,
    });
  };
  // As the browser's above, for an assistant that brings a retry key. Expected
  // red without the line with `heldBy` in `check` (table-type-check.mjs).
  await t.test(
    "an assistant's write made while the table moved is there once, under its key",
    async () => {
      const { secret } = ok(
        await send(author, "POST", "/api/v1/me/api-keys", {
          name: "writes while it moves",
          validity: "7d",
        }),
        201,
      );
      const { suppliers, orders, first, proposal } = await linking();
      const { version } = (await read(orders)).rows.find(
        (one) => one.id === first,
      );
      const before = await stored(orders);
      const key = randomUUID();
      const pick = async () => {
        const res = await asked(
          {
            verb: "write",
            table: orders,
            operations: [
              {
                op: "set",
                rowId: first,
                expectedVersion: version,
                cells: { sup: "Hushhush" },
              },
            ],
            confirm: true,
            idempotencyKey: key,
          },
          secret,
        );
        return { status: res.status, body: res.body, told: res.json?.result };
      };
      const said = ({ status, body, told }) => {
        assert.equal(status, 200, body);
        assert.notEqual(told.isError, true, body);
        return JSON.parse(told.content[0].text);
      };
      assert.equal(
        said(await whileApproved(proposal, pick)).idempotencyKey,
        key,
      );
      assert.equal(again, 1);
      const shown = await publishedAs(orders);
      const after = await stored(shown);
      assert.equal(after.rows.length, before.rows.length);
      assert.equal(after.log.length, before.log.length + 1);
      assert.deepEqual(await confirmed(shown), [
        { source: suppliers, rows: 1 },
      ]);
      assert.deepEqual(await keptUnder(key), ["mcp.write"]);
      // Sent again under its key nothing is written, though the version is old.
      assert.equal(said(await pick()).replayed, true);
      assert.deepEqual(await stored(shown), after);
      assert.equal((await confirmed(shown)).length, 1);
    },
  );
  /** The rows of `id` as Eva's assistant reads them. */
  const askedRows = (id) => asked({ verb: "read", table: id });
  /** `id` gets another name, as its page does it. */
  const rename = async (id, title, who) =>
    ok(
      await send(
        who,
        "PATCH",
        `/api/v1/documents/${id}`,
        { title },
        { "If-Match": (await head(id, who)).etag },
      ),
    );
  /** The assistant's answer holds the rows, people and closed columns of her page, no more. */
  const asOnPage = (reads) => {
    const { result } = reads.assistant.json;
    assert.notEqual(result.isError, true, reads.assistant.body);
    const told = JSON.parse(result.content[0].text);
    const { rows, people, hiddenColumns = [] } = reads.page.json;
    assert.deepEqual(
      [told.rows, told.people, told.hiddenColumns],
      [rows, people ?? {}, hiddenColumns],
    );
  };
  /** Every read a mere reader of `shown` has, as raw answers by name. */
  const readersReads = async (shown) => {
    const at = rowsPath(shown);
    const get = (query) => send(eva, "GET", `${at}?${query}`);
    const file = { format: "csv", columns: "all", audience: "internal" };
    const download = (what) =>
      send(eva, "POST", `/api/v1/tables/${shown}/download-${what}`, file);
    const first = await get("sort=who&limit=1");
    const cursor = ok(first).nextCursor;
    assert.ok(cursor, first.body);
    return {
      page: await page(shown, eva),
      first,
      second: await get(`sort=who&limit=1&after=${encodeURIComponent(cursor)}`),
      filtered: await get(
        `filter=${encodeURIComponent('[{"key":"who","op":"not-empty"}]')}`,
      ),
      grouped: await send(eva, "POST", `${at}/query`, { groupBy: "who" }),
      plan: await download("plan"),
      csv: await download("rows"),
      assistant: await askedRows(shown),
    };
  };
  const nothingOf = (ids, reads) => {
    for (const [name, res] of Object.entries(reads)) {
      assert.equal(res.status, 200, `${name}: ${res.body}`);
      for (const id of ids)
        assert.ok(!res.body.includes(id), `${name}: ${res.body}`);
    }
  };
  const searched = async (text) =>
    (
      await createTableRowServices({
        store: w.store,
        tenantId,
        clock: Date.now,
        administratorEvidence: w.administratorEvidence,
        directory: w.directory,
      }).findRows({ actor: eva.actor, text })
    ).rows;

  // Each part is red by itself. Rows, groups, filter, sort, search and the
  // assistant: with `read` for `withOwnHead(...)` in `publishedTable`
  // (table-row-services.mjs). The download: the same in `readable`
  // (table-downloads.mjs). The lookup: with `asSeen` answering its node
  // unchanged (table-links.mjs).
  await t.test("a reader of an older publication reads names", async () => {
    const nobody = randomUUID();
    const { shown, rows } = await moved("Visitors", TEXT, ["One", "Two"]);
    const calls = await callsTo(shown, "Calls to visitors");
    await add(
      calls,
      [
        { no: "C-1", sup: [{ id: rows[0] }] },
        { no: "C-2", sup: [{ id: rows[1] }] },
      ],
      eva,
    );
    await outOfPublic(shown, "Visitors moved out");
    await unpublished(shown, retype(PERSON));
    ok(await change(shown, rows[0], { who: paula.actor.id }, erin));
    ok(await change(shown, rows[1], { who: nobody }, erin));
    const ids = [paula.actor.id, nobody];
    assert.deepEqual(await whoOf(shown, erin), ids, "stored as people");

    const reads = await readersReads(shown);
    nothingOf(ids, reads);
    asOnPage(reads);
    assert.deepEqual(
      reads.page.json.rows.map((row) => row.cells.who),
      ["Paula", undefined],
    );
    assert.deepEqual(
      [reads.first, reads.second]
        .flatMap(({ json }) => json.rows.map(({ id }) => id))
        .sort(),
      [...rows].sort(),
    );
    for (const name of ["filtered", "grouped", "csv", "assistant"])
      assert.ok(reads[name].body.includes("Paula"), reads[name].body);

    // Found by what is a text there, never by a person's id.
    const found = (await searched("V-1")).filter(
      ({ documentId }) => documentId === shown,
    );
    assert.deepEqual(
      found.map(({ rowId }) => rowId),
      [rows[0]],
    );
    for (const id of ids) {
      assert.ok(!JSON.stringify(found).includes(id));
      assert.deepEqual(await searched(id), []);
    }

    const own = await page(calls, eva);
    nothingOf(ids, { own });
    assert.deepEqual(
      own.json.rows.map((row) => row.cells.far),
      ["Paula", undefined],
    );
  });

  // Expected red with `read` for `withOwnHead(...)` in `publishedTable`: the
  // words stand in the answer as if they were people.
  await t.test("and the text, where a Person column became text", async () => {
    const { shown, rows } = await moved("Visitors before", PERSON, [
      paula.actor.id,
      paula.actor.id,
    ]);
    await outOfPublic(shown, "Visitors before moved out");
    await unpublished(shown, retype(TEXT));
    ok(await change(shown, rows[1], { who: "Typed" }, erin));
    const reads = await readersReads(shown);
    nothingOf([paula.actor.id], reads);
    asOnPage(reads);
    assert.deepEqual(
      reads.page.json.rows.map((row) => row.cells.who),
      [
        { v: "Paula", bad: true },
        { v: "Typed", bad: true },
      ],
    );
    for (const name of ["grouped", "csv", "assistant"])
      assert.ok(reads[name].body.includes("Typed"), reads[name].body);
  });

  // Eva reads only the publication, so she writes no row, and the refusal is the
  // one she got before a newer version existed: code, words, details and all.
  // Expected red with `refuseRetyped(opened.behind, input.rows.flatMap((r) =>
  // Object.keys(r.cells ?? {})));` before `await writable(` in `writeOnce`
  // (table-row-services.mjs): the refusal names a column as changed in Public.
  // And with `return { ownOnly: false };` for the last `throw` of `decideWrite`
  // there: her write is no longer refused for her rights.
  await t.test("a refused write names no newer version", async () => {
    const { shown, rows } = await moved("Visits told", TEXT, ["One", "Two"]);
    await outOfPublic(shown, "Visits told moved out");
    const [{ version }] = (await read(shown, eva)).rows;
    const [rowId] = rows;
    const at = rowsPath(shown);
    const three = { who: "Three" };
    const byAssistant = (...operations) =>
      asked({ verb: "write", table: shown, operations });
    const refusals = async () => ({
      assistant: {
        add: await byAssistant({ op: "add", cells: three }),
        set: await byAssistant({
          op: "set",
          rowId,
          expectedVersion: version,
          cells: three,
        }),
        delete: await byAssistant({
          op: "delete",
          rowId,
          expectedVersion: version,
        }),
      },
      page: {
        add: await send(eva, "POST", at, { rows: [{ cells: three }] }),
        set: await send(eva, "PATCH", at, {
          rows: [{ rowId, version, cells: three }],
        }),
        delete: await send(eva, "DELETE", at, { rows: [{ rowId, version }] }),
      },
    });
    /** What a refusal says, but for the number of its own request. */
    const said = (told) => {
      const { requestId, ...rest } = told;
      assert.ok(requestId, JSON.stringify(told));
      return rest;
    };
    const saidToAssistant = (res) => {
      const { result } = ok(res);
      assert.equal(result.isError, true, res.body);
      // The server makes this key itself when a call brings none.
      const { idempotencyKey, ...rest } = JSON.parse(result.content[0].text);
      assert.match(
        String(idempotencyKey),
        /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/,
      );
      return said(rest);
    };
    const wordsOf = ({ assistant, page: onPage }) => ({
      assistant: Object.fromEntries(
        Object.entries(assistant).map(([op, res]) => [
          op,
          saidToAssistant(res),
        ]),
      ),
      page: Object.fromEntries(
        Object.entries(onPage).map(([op, res]) => {
          assert.equal(res.status, 403, res.body);
          return [op, said(res.json)];
        }),
      ),
    });
    const before = wordsOf(await refusals());

    await unpublished(shown, (yaml) =>
      retype(PERSON)(yaml)
        .replace(/title: .*/, "title: Newer title")
        .replace("label: Who", "label: Newer label")
        .replace(
          "views:",
          "  - { key: later, label: Newer column, type: text }\nviews:",
        ),
    );
    await rename(shown, "Newer title", erin);
    const { headRevisionId } = await head(shown, erin);
    assert.match(await text(shown), /Newer title[^]*Newer label[^]*key: later/);

    const after = await refusals();
    assert.deepEqual(wordsOf(after), before);
    // The assistant is refused as the page is.
    for (const op of ["add", "set", "delete"]) {
      assert.equal(before.page[op].code, "forbidden");
      assert.equal(before.assistant[op].code, "forbidden");
      assert.equal(before.assistant[op].error, before.page[op].error);
      for (const res of [after.assistant[op], after.page[op]])
        for (const newer of ["Newer", "later", headRevisionId])
          assert.ok(!res.body.includes(newer), `${op}: ${res.body}`);
    }
    // Naming the newer version's column is naming one that is nowhere.
    const naming = async (key) => {
      const res = await byAssistant({ op: "add", cells: { [key]: "x" } });
      assert.ok(!res.body.includes("Newer"), res.body);
      return JSON.stringify(saidToAssistant(res)).replaceAll(key, "KEY");
    };
    const unknown = await naming("later");
    assert.ok(unknown.includes('"unknown-column"'), unknown);
    assert.equal(unknown, await naming("nowhere"));
    const named = async (key) => {
      const res = await send(eva, "POST", at, {
        rows: [{ cells: { [key]: "x" } }],
      });
      assert.equal(res.status, 403, res.body);
      return said(res.json);
    };
    assert.deepEqual(await named("later"), before.page.add);
    assert.deepEqual(await named("nowhere"), before.page.add);
    assert.deepEqual(
      (await whoOf(shown, eva)).map((cell) => cell?.v ?? cell),
      ["One", "Two"],
    );
  });

  // DG-593: the live services read the newest version only, so for Eva they know
  // no table. Expected red without the `catch` on `about` in `describe`
  // (mcp/table-tools.mjs): not-found. And with `d` for `{ ...d, title: ... }` in
  // `publishedTable` (table-row-services.mjs): her own table names the visits
  // by their newer title.
  await t.test(
    "an assistant describes a table she reads only as published",
    async () => {
      const { shown } = await moved("Visits described", TEXT, ["One", "Two"]);
      const calls = await callsTo(shown, "Calls described");
      await outOfPublic(shown, "Visits described moved out");
      const described = async (id, secret) => {
        const res = await asked({ verb: "describe", table: id }, secret);
        const { result } = ok(res);
        assert.notEqual(result.isError, true, res.body);
        const { asOf, requestId, ...told } = JSON.parse(result.content[0].text);
        assert.ok(asOf, res.body);
        return { body: res.body, told };
      };
      const { told: before } = await described(shown);
      assert.equal(before.table.title, "Visits described");
      assert.deepEqual(
        before.columns.map(({ key, label }) => [key, label]),
        [
          ["no", "No"],
          ["who", "Who"],
        ],
      );
      assert.deepEqual(
        [before.here, before.rowsRight, before.offers, before.etag],
        [[], "none", [], null],
      );
      assert.equal(before.count, 2);
      assert.equal("waitingRequest" in before, false);

      await unpublished(shown, (yaml) =>
        yaml
          .replace(/title: .*/, "title: Newer title")
          .replace("label: Who", "label: Newer label")
          .replace(
            "views:",
            "  - { key: later, label: Newer column, type: text }\nviews:",
          ),
      );
      await rename(shown, "Newer title", erin);
      const { headRevisionId } = await head(shown, erin);
      const after = await described(shown);
      assert.deepEqual(after.told, before);
      const linking = await described(calls);
      assert.deepEqual(
        linking.told.columns.find(({ key }) => key === "sup").linksTo,
        { id: shown, title: "Visits described" },
      );
      for (const { body } of [after, linking])
        for (const newer of ["Newer", "later", headRevisionId])
          assert.ok(!body.includes(newer), body);

      // Who has no way to the table is told of none.
      const { secret: paulasKey } = ok(
        await send(paula, "POST", "/api/v1/me/api-keys", {
          name: "describes nothing",
          validity: "7d",
        }),
        201,
      );
      const refusal = ok(
        await asked({ verb: "describe", table: shown }, paulasKey),
      ).result;
      assert.equal(refusal.isError, true);
      assert.equal(JSON.parse(refusal.content[0].text).code, "not-found");
    },
  );

  // DG-593: who reads only the publication is told the title it recorded, so a
  // table of a workbook that only got another name is published again for it.
  // Expected red with `if (same.content) continue;` in `deliverTables`
  // (review-services.mjs): the reader keeps the old name everywhere.
  await t.test(
    "a workbook's table that only got another name has it in Public, once",
    async () => {
      const book = await pair("Renamed inside");
      await publish(book.id, { rows: "move" });
      const orders = await publishedAs(book.orders);
      const suppliers = await publishedAs(book.suppliers);
      const stateOf = async () => ({
        publications: [
          await publicationOf(orders),
          await publicationOf(suppliers),
        ],
        // Nothing of the rows is taken or written anew.
        stores: (
          await w.db.query(
            "SELECT id, kind, change_seq::text AS seq, row_count::int AS n FROM table_stores WHERE document_id=ANY($1) ORDER BY id",
            [[orders, suppliers]],
          )
        ).rows,
      });
      const named = async (title, old) => {
        assert.equal(
          ok(await page(orders, eva)).linkedColumns.sup.table.title,
          title,
        );
        assert.deepEqual(
          (await searched("555-1001"))
            .filter(({ documentId }) => documentId === suppliers)
            .map((row) => row.title),
          [title],
        );
        const file = { format: "csv", columns: "all", audience: "internal" };
        for (const what of ["plan", "rows"]) {
          const { body, status } = await send(
            eva,
            "POST",
            `/api/v1/tables/${suppliers}/download-${what}`,
            file,
          );
          assert.equal(status, 200, body);
          // Only the plan names the table; the rows carry no title.
          assert.ok(!body.includes(old), body);
          if (what === "plan") assert.ok(body.includes(title), body);
          else assert.ok(body.includes("555-1001"), body);
        }
        const { result } = ok(
          await asked({ verb: "describe", table: suppliers }),
        );
        const told = JSON.parse(result.content[0].text);
        assert.equal(told.table?.title, title, result.content[0].text);
        assert.equal(told.count, 1);
        assert.deepEqual(
          (await cells(suppliers, eva)).map(({ name, phone }) => [name, phone]),
          [["North", "555-1001"]],
        );
        assert.equal((await cells(orders, eva))[0].sup[0].text, "North");
      };
      const sentAgain = async () => approve(ok(await submit(book.id), 201));
      await named("Suppliers", "Vendors");
      const first = await stateOf();

      // Sent again with nothing else: no table is published again.
      await sentAgain();
      assert.deepEqual(await stateOf(), first);

      await rename(book.suppliers, "Vendors", author);
      await named("Suppliers", "Vendors");
      await sentAgain();
      await named("Vendors", "Suppliers");
      const second = await stateOf();
      assert.equal(second.publications[0], first.publications[0]);
      assert.notEqual(second.publications[1], first.publications[1]);
      assert.deepEqual(second.stores, first.stores);

      // The same again, also where the table in Public was called otherwise meanwhile.
      await sentAgain();
      assert.deepEqual(await stateOf(), second);
      await rename(suppliers, "Firms", erin);
      await named("Vendors", "Firms");
      await sentAgain();
      assert.deepEqual(await stateOf(), second);
      assert.equal((await head(suppliers, erin)).title, "Vendors");
    },
  );

  // DG-593: the cells are of the unpublished text's types, and no row is written for a name.
  // Expected red with `if (same.content && same.title) continue;` in `deliverTables`
  // (review-services.mjs): every cell is converted twice, in the approver's name.
  await t.test(
    "another name waits while an unpublished version is above the published one",
    async () => {
      const book = await pair("Renamed under a draft");
      await publish(book.id, { rows: "move" });
      const orders = await publishedAs(book.orders);
      const erins = (
        await personalFolders(folders, {
          actor: erin.actor,
          requestId: randomUUID(),
        })
      ).children["personal-documents"].id;
      const hers = await table(
        "Only hers",
        suppliersText("Only hers"),
        erins,
        erin,
      );
      const SUP = /^ *- \{ key: sup, .*$/m;
      await unpublished(orders, (yaml) => {
        assert.match(yaml, SUP);
        return yaml
          .replace(
            SUP,
            // Nobody else opens the table the second one links to: no publication.
            `  - { key: sup, label: Supplier, type: text }\n  - { key: own, label: Own, type: link, table: ws/${hers} }`,
          )
          .replace(/^ *- \{ key: (phone|rate|level|cost), .*\n/gm, "");
      });
      const stateOf = async () => ({
        text: await text(orders),
        rows: (
          await w.db.query(
            "SELECT r.id, r.version::text AS version, r.cells FROM table_rows r JOIN table_stores s ON s.id=r.store_id WHERE s.document_id=$1 AND s.kind='table' ORDER BY r.id",
            [orders],
          )
        ).rows,
        changes: (
          await w.db.query(
            "SELECT s.change_seq::text AS seq, (SELECT count(*)::int FROM table_row_changes c WHERE c.store_id=s.id) AS n FROM table_stores s WHERE s.document_id=$1 AND s.kind='table'",
            [orders],
          )
        ).rows,
      });
      const before = await stateOf();
      assert.equal(before.rows.length, 1);
      assert.equal(before.rows[0].cells.sup, "North", "the save wrote text");
      const shown = await publicationOf(orders);
      const was = ok(await page(orders, eva)).rows;

      await rename(book.orders, "Bills", author);
      await approve(ok(await submit(book.id), 201));
      assert.equal(await publicationOf(orders), shown);
      assert.deepEqual(await stateOf(), before);
      assert.deepEqual(ok(await page(orders, eva)).rows, was);
    },
  );

  const { secret: authorsKey } = ok(
    await send(author, "POST", "/api/v1/me/api-keys", {
      name: "reads what links here",
      validity: "7d",
    }),
    201,
  );
  /** What links to `target` for `who`, by page and, with their `key`, by assistant: the same. */
  const listed = async (target, who, key) => {
    const onPage = await send(
      who,
      "GET",
      `/api/v1/tables/${target}/linking-columns`,
    );
    const told = await asked({ verb: "describe", table: target }, key);
    assert.notEqual(ok(told).result.isError, true, told.body);
    const { linkedFrom } = JSON.parse(told.json.result.content[0].text);
    const { links } = ok(onPage);
    assert.deepEqual(
      linkedFrom,
      links.map(({ table: from, key: column, label }) => ({
        table: from,
        key: column,
        label,
      })),
    );
    return { bodies: [onPage.body, told.body], linkedFrom };
  };

  // The change of type writes the firm's name as words into Calls, as Erin may
  // read it. Expected red with `found` for `head.published ? closed(found) :
  // found` in `asStored` (table-in-public.mjs): the page shows the name.
  await t.test("nothing of a linked table she cannot open", async () => {
    const own = await w.restricted("Firms", erin, [[author, "contributor"]]);
    const firms = await table(
      "Firms",
      definition("Firms", "firm", ["key: name, label: Name, type: text"]),
      own.id,
    );
    await add(firms, [{ name: "Northwind" }]);
    assert.equal((await page(firms, eva)).status, 404);
    // Eva opens and changes this one: its rows are linked from Firm calls too.
    const shared = await w.restricted("Desks", erin, [
      [author, "contributor"],
      [eva, "contributor"],
    ]);
    const desks = await table(
      "Desks",
      definition("Desks", "desk", ["key: name, label: Name, type: text"]),
      shared.id,
    );
    const [desk] = await add(desks, [{ name: "Front desk" }]);
    const id = await table(
      "Firm calls",
      definition("Firm calls", "call", [
        "key: no, label: No, type: text",
        `key: sup, label: Firm, type: link, table: ws/${firms}`,
        `key: at, label: Desk, type: link, table: ws/${desks}`,
      ]),
    );
    await add(id, [{ no: "C-1", sup: "Northwind", at: "Front desk" }]);
    const shown = await publish(id, {
      rows: "move",
      sourceAnswers: [
        { source: firms, answer: "leave-out" },
        { source: desks, answer: "leave-out" },
      ],
    });
    const calls = await table(
      "Calls to firm calls",
      definition("Calls to firm calls", "note", [
        "key: no, label: No, type: text",
        `key: call, label: Call, type: link, table: ws/${shown}`,
        "key: far, label: Firm, type: lookup, via: call, column: sup",
      ]),
      await evasOwn(),
      eva,
    );
    await add(calls, [{ no: "N-1", call: "C-1" }], eva);
    await outOfPublic(shown, "Firm calls moved out", [[author, "reader"]]);
    await rename(id, "Firm calls draft", author);
    await unpublished(shown, (yaml) =>
      yaml.replace(/(label: Firm, )type: link.*\}/, `$1${TEXT} }`),
    );
    assert.deepEqual(
      (await cells(shown, erin)).map(({ no, sup }) => [no, sup]),
      [["C-1", "Northwind"]],
    );

    const at = rowsPath(shown);
    const file = { format: "csv", columns: "all", audience: "internal" };
    const reads = {
      page: await page(shown, eva),
      plan: await send(
        eva,
        "POST",
        `/api/v1/tables/${shown}/download-plan`,
        file,
      ),
      csv: await send(
        eva,
        "POST",
        `/api/v1/tables/${shown}/download-rows`,
        file,
      ),
      assistant: await askedRows(shown),
      "from her own table": await page(calls, eva),
    };
    nothingOf(["Northwind"], reads);
    asOnPage(reads);
    assert.deepEqual(
      reads.page.json.rows.map((row) => row.cells),
      [{ no: "C-1" }],
    );
    assert.deepEqual(await searched("Northwind"), []);
    const filter = encodeURIComponent(
      '[{"key":"sup","op":"contains","value":"North"}]',
    );
    for (const res of [
      await send(eva, "GET", `${at}?filter=${filter}`),
      await send(eva, "GET", `${at}?sort=sup`),
      await send(eva, "POST", `${at}/query`, { groupBy: "sup" }),
    ]) {
      assert.equal(res.status, 403, res.body);
      assert.ok(res.body.includes("hidden-source"), res.body);
      assert.ok(!res.body.includes("Northwind"), res.body);
    }

    // The closed column names no table. Expected red with `textKey(column.table)`
    // for `tableRef(column)` in `findLinkedFrom` and `countRowsNaming`
    // (table-linked-from.mjs): both answer 500.
    const linking = await send(
      eva,
      "GET",
      `/api/v1/tables/${desks}/linking-columns?row=${desk}`,
    );
    nothingOf(["Northwind", '"sup"'], { linking });
    assert.deepEqual(
      linking.json.links.map(({ table: from, key, count, rows }) => [
        from.id,
        key,
        count,
        rows.map(({ name }) => name),
      ]),
      [[shown, "at", 1, ["C-1"]]],
    );

    // The draft and its place are one table, listed once: its author gets the
    // draft, whichever of the two was saved last. Expected red with `links` for
    // `more` in `openTables` (table-linked-from.mjs): two entries. Eva cannot
    // open the draft: with the id asked for instead of `source.documentId` her
    // answer names it. His page is also told the place, which an "Add up"
    // column may hold: expected red without `entry.published = ...` there. Hers
    // and the assistant are told of none: red with the field always written.
    const forEva = async () => {
      const { bodies, linkedFrom } = await listed(desks, eva, evasKey);
      assert.deepEqual(
        linkedFrom.map(({ table: from, key, label }) => [from.id, key, label]),
        [[shown, "at", "Desk"]],
      );
      for (const body of bodies)
        for (const ofDraft of [id, "Firm calls draft", "publishedTableId"])
          assert.ok(!body.includes(ofDraft), body);
    };
    const forAuthor = async () => {
      const { bodies, linkedFrom } = await listed(desks, author, authorsKey);
      assert.deepEqual(
        linkedFrom.map(({ table: from, key }) => [from.id, key]),
        [[id, "at"]],
      );
      const [onPage, told] = bodies;
      assert.deepEqual(
        JSON.parse(onPage).links.map((link) => link.publishedTableId),
        [shown],
      );
      assert.ok(!told.includes("publishedTableId"), told);
    };
    await forEva();
    await forAuthor();
    ok(
      await write(id, (yaml) => yaml.replace("label: No,", "label: Nr,")),
      201,
    );
    await forEva();
    await forAuthor();

    const [{ version }] = (await read(desks, eva)).rows;
    const gone = ok(
      await send(eva, "DELETE", rowsPath(desks), {
        rows: [{ rowId: desk, version }],
      }),
    );
    assert.deepEqual([gone.deleted, gone.linked], [1, 1]);
  });

  // A fixed copy in Public has rows of its own, so a list that showed its author
  // the place would count old rows. Expected red with the place listed before its
  // drafts in `openTables` (table-linked-from.mjs): the author gets the copy and
  // one row. `{ itself: true }` there is not needed here, as the author's draft
  // opens as itself anyway: table-own-head.test.mjs holds it ("what links here:
  // the draft for who may open it, ..." and "... each column from the draft ...").
  await t.test(
    "what links here is the author's own table, not its copy in Public",
    async () => {
      const shared = await w.restricted("Rooms", erin, [
        [author, "contributor"],
        [eva, "contributor"],
      ]);
      const rooms = await table(
        "Rooms",
        definition("Rooms", "room", ["key: name, label: Name, type: text"]),
        shared.id,
      );
      const [room] = await add(rooms, [{ name: "Blue room" }]);
      const id = await table(
        "Bookings",
        definition("Bookings", "booking", [
          "key: no, label: No, type: text",
          `key: at, label: Room, type: link, table: ws/${rooms}`,
        ]),
      );
      await add(id, [{ no: "B-1", at: "Blue room" }]);
      const shown = await publish(id, {
        rows: "copy",
        sourceAnswers: [{ source: rooms, answer: "leave-out" }],
      });
      await rename(id, "Bookings draft", author);
      await add(id, [{ no: "B-2", at: "Blue room" }]);

      const drawer = async (who) => {
        const res = await send(
          who,
          "GET",
          `/api/v1/tables/${rooms}/linking-columns?row=${room}`,
        );
        const links = ok(res).links.map(({ table: from, key, count, rows }) => [
          from.id,
          from.title,
          key,
          count,
          rows.map(({ name }) => name).sort(),
        ]);
        const places = res.json.links.map((link) => link.publishedTableId);
        return { body: res.body, links, places };
      };
      // The published table keeps the title it was sent with. Eva has no other
      // way to it: `GET /documents/{id}` is its contributors'.
      const publicTitle = ok(
        await send(eva, "GET", `/api/v1/documents/${shown}/published`),
      ).document.title;
      assert.equal(publicTitle, "Bookings");
      const check = async () => {
        const authors = await drawer(author);
        assert.deepEqual(authors.links, [
          [id, "Bookings draft", "at", 2, ["B-1", "B-2"]],
        ]);
        assert.deepEqual(authors.places, [shown]);
        const evas = await drawer(eva);
        assert.deepEqual(evas.links, [[shown, publicTitle, "at", 1, ["B-1"]]]);
        const forAuthor = await listed(rooms, author, authorsKey);
        assert.deepEqual(
          forAuthor.linkedFrom.map(({ table: from }) => from),
          [{ id, title: "Bookings draft" }],
        );
        const forEva = await listed(rooms, eva, evasKey);
        assert.deepEqual(
          forEva.linkedFrom.map(({ table: from }) => from),
          [{ id: shown, title: publicTitle }],
        );
        for (const body of [evas.body, ...forEva.bodies])
          for (const ofDraft of [
            id,
            "Bookings draft",
            "B-2",
            "publishedTableId",
          ])
            assert.ok(!body.includes(ofDraft), body);
      };
      await check();
      // The other order: the one saved last comes first.
      ok(
        await write(id, (yaml) => yaml.replace("label: No,", "label: Nr,")),
        201,
      );
      await check();
    },
  );

  /**
   * Firms Eva cannot open, with the row `firm` "Northwind", desks she can, and
   * `rename` for the firm. A link names the firm by its id: a typed name
   * counts as said by a person and always stays.
   */
  const firmsAndDesks = async (name) => {
    const own = await w.restricted(`${name} firms`, erin, [
      [author, "contributor"],
    ]);
    const firms = await table(
      "Firms",
      definition("Firms", "firm", ["key: name, label: Name, type: text"]),
      own.id,
    );
    const [firm] = await add(firms, [{ name: "Northwind" }]);
    assert.equal((await page(firms, eva)).status, 404);
    const shared = await w.restricted(`${name} desks`, erin, [
      [author, "contributor"],
      [eva, "contributor"],
    ]);
    const desks = await table(
      "Desks",
      definition("Desks", "desk", ["key: name, label: Name, type: text"]),
      shared.id,
    );
    return {
      firms,
      firm,
      desks,
      rename: async () =>
        ok(await change(firms, firm, { name: "Another firm" })),
    };
  };
  /** The columns `one` and `two` as `type`, in any version of the table. */
  const firmColumns = (type) => (yaml) =>
    yaml.replace(
      /(label: Firm (?:one|two), )type: [^}]*?( *\})/g,
      `$1${type}$2`,
    );

  // The text in between was never published: Eva was told nothing of it.
  // Expected red with `return true;` as the first line of `wasOpen`
  // (table-row-services.mjs): "Northwind" stands in the column that is text
  // again. Erin's read says so first; Eva's, once the table is back in Public
  // and published there with its rows, is the one that matters.
  await t.test(
    "a name its readers never read does not come back as text",
    async () => {
      const at = await firmsAndDesks("Unread");
      const link = `type: link, table: ws/${at.firms}`;
      const id = await table(
        "Unread calls",
        definition("Unread calls", "call", [
          "key: no, label: No, type: text",
          `key: one, label: Firm one, ${link}`,
          `key: two, label: Firm two, ${link}`,
        ]),
      );
      await add(id, [
        { no: "C-1", one: { id: at.firm }, two: { id: at.firm } },
      ]);
      const shown = await publish(id, {
        rows: "move",
        sourceAnswers: [{ source: at.firms, answer: "leave-out" }],
      });
      await outOfPublic(shown, "Unread calls moved out", [
        [author, "contributor"],
      ]);
      await unpublished(shown, firmColumns(TEXT));
      assert.deepEqual(await cells(shown, erin), [
        { no: "C-1", one: "Northwind", two: "Northwind" },
      ]);
      await at.rename();
      await unpublished(shown, firmColumns(link));
      nothingOf(["Northwind"], { linked: await page(shown, eva) });
      // One column becomes text, the other a link to a table she can open.
      await unpublished(shown, (yaml) =>
        firmColumns(TEXT)(yaml).replace(
          /(label: Firm two, )type: [^}]*?( *\})/,
          `$1type: link, table: ws/${at.desks}$2`,
        ),
      );
      assert.deepEqual(await cells(shown, erin), [{ no: "C-1" }]);
      await unpublished(shown, firmColumns(TEXT));
      // In a team folder a publication shows Eva no rows: back to Public.
      await moveTo(shown, toFolder);
      const before = await publicationOf(shown);
      await w.save(erin, shown, await text(shown));
      await approve(
        ok(
          await send(erin, "POST", "/api/v1/proposals", {
            targetDocumentId: shown,
            submittedDocumentId: shown,
            submittedRevisionId: (await head(shown, erin)).headRevisionId,
            expectedPublicationId: before,
            summary: "Text again",
            rows: "move",
          }),
          201,
        ),
      );
      assert.notEqual(await publicationOf(shown), before);
      const seen = await page(shown, eva);
      nothingOf(["Northwind"], { seen });
      assert.deepEqual(
        seen.json.rows.map((row) => row.cells),
        [{ no: "C-1" }],
      );
    },
  );

  // The control of the one above: here the text was published, so Eva has read
  // the word. Expected red with `return false;` as the first line of `wasOpen`:
  // the word is lost.
  await t.test("a word its readers have read stays", async () => {
    const at = await firmsAndDesks("Read");
    const link = `type: link, table: ws/${at.firms}`;
    const id = await table(
      "Read calls",
      definition("Read calls", "call", [
        "key: no, label: No, type: text",
        `key: one, label: Firm one, ${link}`,
      ]),
    );
    await add(id, [{ no: "C-1", one: { id: at.firm } }]);
    ok(await write(id, firmColumns(TEXT)), 201);
    const shown = await publish(id, { rows: "move" });
    await outOfPublic(shown, "Read calls moved out");
    const word = [{ no: "C-1", one: "Northwind" }];
    assert.deepEqual(await cells(shown, eva), word);
    await at.rename();
    await unpublished(shown, firmColumns(link));
    nothingOf(["Northwind"], { linked: await page(shown, eva) });
    await unpublished(shown, firmColumns(TEXT));
    assert.deepEqual(await cells(shown, erin), word);
    assert.deepEqual(await cells(shown, eva), word);
  });

  // The control: the copy holds what was published, and what looks like an id
  // there was typed. It is green with and without `withOwnHead`; a unit test
  // (table-own-head.test.mjs) holds that a copy is never read by a later type.
  await t.test("a fixed copy stays as it was published", async () => {
    const id = await table("Serials", visits(TEXT));
    await add(id, [
      { no: "V-1", who: paula.actor.id },
      { no: "V-2", who: "Plain" },
    ]);
    const shown = await publish(id, { rows: "copy" });
    await outOfPublic(shown, "Serials moved out");
    await unpublished(shown, (yaml) =>
      yaml.replace("label: Who", "label: Serial"),
    );
    assert.deepEqual(await whoOf(shown, eva), [paula.actor.id, "Plain"]);
  });

  /** `{ id, shown }`: a private table whose place in Public shows a fixed copy of its rows. */
  const fixedCopy = async (title, type, who) => {
    const id = await table(
      title,
      visits(type).replace("title: Visits", `title: ${title}`),
    );
    await add(id, [{ no: "V-1", who }]);
    return { id, shown: await publish(id, { rows: "copy" }) };
  };
  /** Erin takes `id` back to its version `revisionId`, as the page's history does. */
  const backTo = async (id, revisionId) => {
    const { headRevisionId, etag } = await head(id, erin);
    return send(
      erin,
      "POST",
      `/api/v1/documents/${id}/restore`,
      {
        revisionId,
        expectedRevisionId: headRevisionId,
        summary: "Back to an older version",
      },
      { "If-Match": etag },
    );
  };
  const inFixedCopy = (res) => refused(res, "column-in-fixed-copy", ["Who"]);

  // Each `inFixedCopy` is expected red with `if (apart.length)` replaced by
  // `if (false)` in `keepsCopy` (table-row-services.mjs): the change is taken,
  // and Eva reads her id as text. The step named with it alone turns it red too.
  await t.test(
    "a fixed copy in Public takes no text that reads its people as words",
    async () => {
      const { id, shown } = await fixedCopy("Fixed", TEXT, "Eva");
      const asWords = (await head(shown, erin)).headRevisionId;
      ok(await write(id, retype(PERSON)), 201);
      ok(await change(id, (await read(id)).rows[0].id, { who: eva.actor.id }));
      assert.equal(await publish(id, { rows: "copy" }), shown);
      const held = (await head(shown, erin)).headRevisionId;
      const first = await publicationOf(shown);
      assert.deepEqual(await whoOf(shown, eva), [eva.actor.id]);
      // `if (part.carries) await fitsCopy(...)` in `submitted` (table-publishing.mjs).
      inFixedCopy(await sendCopy(shown, TEXT));
      // `await keepsCopy(tx, documentId, next)` in `applyDefinition`.
      inFixedCopy(await write(shown, retype(TEXT), erin));
      assert.equal(await publicationOf(shown), first);
      assert.deepEqual(await whoOf(shown, eva), [eva.actor.id]);
      // Removed in one version, the cells are still there. A save never brings
      // the key back; going back to an older version does.
      ok(
        await write(shown, (yaml) => yaml.replace(/.*key: who.*\n/, ""), erin),
        201,
      );
      assert.deepEqual(await cells(shown, eva), [{ no: "V-1" }]);
      inFixedCopy(await backTo(shown, asWords));
      assert.deepEqual(await cells(shown, eva), [{ no: "V-1" }]);
      ok(await backTo(shown, held), 201);
      assert.deepEqual(await whoOf(shown, eva), [eva.actor.id]);

      // The other way round.
      const words = await fixedCopy("Fixed words", TEXT, "Eva");
      inFixedCopy(await sendCopy(words.shown, PERSON));

      // The way out: the author's own table follows, and a new copy is taken of it.
      // Expected red with the `keepsCopy` of `published` asked before the new
      // copy is shown there: the approval is refused.
      ok(await write(id, retype(TEXT)), 201);
      assert.deepEqual(await whoOf(id), ["Eva"]);
      await publish(id, { rows: "copy" });
      const res = await page(shown, eva);
      assert.deepEqual(
        ok(res).rows.map((row) => row.cells.who),
        ["Eva"],
      );
      assert.ok(!res.body.includes(eva.actor.id), res.body);
    },
  );

  // Expected red without `await dropCopies(tx, rows);` in `published`
  // (table-publishing.mjs): the older copy stays beside the new one.
  await t.test(
    "a new copy of corrected rows replaces the ids of the older one",
    async () => {
      const { id, shown } = await fixedCopy("Corrected", TEXT, eva.actor.id);
      assert.deepEqual(await whoOf(shown, eva), [eva.actor.id]);
      ok(await change(id, (await read(id)).rows[0].id, { who: "Eva" }));
      assert.equal(await publish(id, { rows: "copy" }), shown);
      const res = await page(shown, eva);
      assert.deepEqual(
        ok(res).rows.map((row) => row.cells.who),
        ["Eva"],
      );
      assert.ok(!res.body.includes(eva.actor.id), res.body);
      assert.equal((await stores("shown_in=$1", [shown])).length, 1);
    },
  );

  // The linked table's column becomes text: the rows that look it up, and the
  // copy taken of them, hold the name. Expected red without `isPerson(old) !==
  // isPerson(column) ||` in `turned` (applyDefinition, table-row-services.mjs):
  // the id is shown as text in both.
  await t.test(
    "what reaches a person through a link holds the name once it is text",
    async () => {
      const visitors = await table("Looked up", visits(PERSON));
      const [visit] = await add(visitors, [{ no: "V-1", who: eva.actor.id }]);
      const calls = await table(
        "Looking up",
        definition("Looking up", "call", [
          "key: no, label: No, type: text",
          `key: sup, label: Visit, type: link, table: ws/${visitors}`,
          "key: far, label: Visitor, type: lookup, via: sup, column: who",
        ]),
      );
      await add(calls, [{ no: "C-1", sup: [{ id: visit }] }]);
      ok(await write(visitors, retype(TEXT)), 201);
      const copy = await publish(calls, {
        rows: "copy",
        sourceAnswers: [{ source: visitors, answer: "show" }],
      });
      for (const res of [await page(calls), await page(copy, w.stranger)]) {
        assert.deepEqual(
          ok(res).rows.map((row) => row.cells.far),
          ["Eva"],
        );
        assert.ok(!res.body.includes(eva.actor.id), res.body);
      }
    },
  );

  // Sent before this rule: while it is sent the copy stands at the draft, so
  // nothing is compared, as on a server without the rule. Expected red without
  // `await keepsCopy(tx, target.id, read.table, {...})` in `published`
  // (table-publishing.mjs): it is published, and Eva reads her id as text.
  await t.test(
    "a request for such a text that already waits is refused at its approval",
    async () => {
      const { id, shown } = await fixedCopy("Waiting", PERSON, eva.actor.id);
      const showCopyAt = async (from, to) => {
        await w.db.query("BEGIN");
        await w.db.query("SET LOCAL session_replication_role = replica");
        const { rowCount } = await w.db.query(
          "UPDATE table_stores SET shown_in=$2 WHERE shown_in=$1 AND kind='copy'",
          [from, to],
        );
        await w.db.query("COMMIT");
        assert.equal(rowCount, 1);
      };
      await showCopyAt(shown, id);
      const proposal = ok(await sendCopy(shown, TEXT), 201);
      await showCopyAt(id, shown);
      const before = await stored(shown);
      inFixedCopy(await w.approve(erin, proposal));
      assert.deepEqual(await stored(shown), before);
      assert.equal(
        ok(await send(erin, "GET", `/api/v1/proposals/${proposal.id}`)).status,
        "submitted",
      );
      assert.match(await text(shown), /label: Who, type: person/);
      assert.deepEqual(await whoOf(shown, eva), [eva.actor.id]);
    },
  );

  // In a team folder a next version takes no new copy. Expected red without
  // the `fitsCopy` before the early return of `submitted` (table-publishing.mjs).
  await t.test(
    "the author's own next version fits the fixed copy a team folder shows",
    async () => {
      const { id, shown } = await fixedCopy("Left", PERSON, eva.actor.id);
      await outOfPublic(shown, "Left Public", [[author, "contributor"]]);
      ok(await write(id, retype(TEXT)), 201);
      inFixedCopy(await submit(id));
      assert.deepEqual(await whoOf(shown, eva), [eva.actor.id]);
    },
  );

  // Expected red without `await fitsRows(` in `takeTable` (table-publishing.mjs):
  // the older text is taken, and the copy holds Eva's id as a text.
  await t.test(
    "an older version whose column was text takes no fixed copy",
    async () => {
      const id = await table("Outdated", visits(TEXT));
      const older = (await head(id)).headRevisionId;
      const [row] = await add(id, [{ no: "V-1", who: "Eva" }]);
      ok(await write(id, retype(PERSON)), 201);
      ok(await change(id, row, { who: eva.actor.id }));
      assert.deepEqual(await whoOf(id), [eva.actor.id]);
      const sendVersion = (submittedRevisionId) =>
        send(author, "POST", "/api/v1/proposals", {
          targetFolderId: toFolder,
          submittedDocumentId: id,
          submittedRevisionId,
          expectedPublicationId: null,
          summary: "For everyone",
          rows: "copy",
        });
      refused(await sendVersion(older), "column-of-older-version", [
        "Who",
        "newest version",
      ]);
      assert.deepEqual(await stores("shown_in=$1", [id]), []);
      ok(await sendVersion((await head(id)).headRevisionId), 201);
      assert.equal((await stores("shown_in=$1", [id])).length, 1);
    },
  );

  // The draft says text while its rows, in Public, hold people. The other table
  // looks the visitor up in the draft, and a copy of it goes to Public. Expected
  // red in `askOf` (table-publishing.mjs) with `{ d, table: read.table }` for
  // `await asStoredIn(tx, d, read)`: the copy holds the id as text.
  await t.test(
    "a table shown with a draft takes names from the draft's own rows",
    async () => {
      const id = await table("Looped", visits(TEXT));
      const diary = await table(
        "Diary",
        definition("Diary", "entry", [
          "key: no, label: No, type: text",
          `key: at, label: Visit, type: link, table: ws/${id}`,
          "key: far, label: Visitor, type: lookup, via: at, column: who",
        ]),
      );
      ok(
        await write(id, (yaml) =>
          yaml.replace(
            "views:",
            `  - { key: entry, label: Entry, type: link, table: ws/${diary} }\n  - { key: seen, label: Seen, type: lookup, via: entry, column: far }\nviews:`,
          ),
        ),
        201,
      );
      const [visit] = await add(id, [{ no: "V-1", who: "Eva" }]);
      await add(diary, [{ no: "D-1", at: "V-1" }]);
      ok(await change(id, visit, { entry: "D-1" }));
      const shown = await publish(id, {
        rows: "move",
        sourceAnswers: [{ source: diary, answer: "leave-out" }],
      });
      await approve(await proposeCopy(shown, PERSON));
      ok(await change(shown, visit, { who: eva.actor.id }, erin));
      assert.deepEqual(await whoOf(shown, eva), [eva.actor.id]);
      const sent = ok(
        await submit(id, {
          sourceAnswers: [{ source: diary, answer: "show" }],
        }),
        201,
      );
      const { rows } = await w.db.query(
        "SELECT r.cells FROM table_rows r JOIN table_stores s ON s.id=r.store_id WHERE s.proposal_id=$1 AND s.kind='source'",
        [sent.id],
      );
      assert.equal(rows.length, 1);
      const copied = JSON.stringify(rows);
      assert.ok(!copied.includes(eva.actor.id), copied);
      assert.ok(copied.includes('"Eva"'), copied);
    },
  );

  // ----- DG-593: an operator's restore of an older text -----

  // Each case below is expected red without `await rowsFollowText(tx, {...});`
  // after the append in restore-services.mjs: the older text is written and the
  // cells stay as the newer one left them. The draft's case is the exception;
  // its own comment says what turns it red.
  const temp = await realpath(
    await mkdtemp(join(tmpdir(), "atlas-restore-tables-")),
  );
  t.after(() => rm(temp, { recursive: true, force: true }));
  const url = new URL(process.env.ATLAS_DB_TEST_URL);
  url.pathname = `/${w.db.database}`;
  const operator = await restoreTools({
    databaseUrl: url.href,
    client: w.db,
    temp,
    tenantId,
    members: randomUUID(),
    settings: {
      store: w.store,
      tenantId,
      clock: Date.now,
      contentCompatibility: createContentCompatibility(),
      catalogCompatibility: createCatalogCompatibility(),
      administratorEvidence: w.administratorEvidence,
    },
  });
  t.after(operator.close);
  /** The text of `id` as `backup` holds it, written by the real command as the production role. */
  const restored = async (id, backup) => {
    const argv = ["--document", id, "--without-table-rows"];
    const plan = await operator.cli(erin.actor, argv, backup);
    assert.deepEqual(
      plan.items.map(({ action, reason }) => [action, reason ?? null]),
      [["append", null]],
    );
    const done = await operator.cli(
      erin.actor,
      [...argv, "--apply", "--expect-plan", plan.planDigest],
      backup,
    );
    assert.deepEqual(
      done.items.map(({ result, code }) => [result, code ?? null]),
      [["appended", null]],
    );
    const { rows } = await w.db.query(
      "SELECT count(*)::int AS n FROM audit WHERE action='operator.restore.append' AND resource_id=$1",
      [id],
    );
    assert.equal(rows[0].n, 1, "one audit entry");
  };
  /** The rows come back to a deleted one, as its page asks for it. */
  const undeleted = async (id, row) =>
    ok(await send(author, "POST", `${rowsPath(id)}/undelete`, { ids: [row] }));
  /** A fixed copy of `id`, as somebody who knows nothing else of it reads it. */
  const copyOf = async (id) => {
    // Who sends a version has written it: the restored one is the operator's.
    ok(
      await write(id, (yaml) => yaml.replace("label: No,", "label: Nr,")),
      201,
    );
    const shown = await publish(id, { rows: "copy" });
    const copy = await page(shown, w.stranger);
    ok(copy);
    return copy;
  };
  const copiesWithoutId = async (id) => {
    const copy = await copyOf(id);
    assert.ok(!copy.body.includes(eva.actor.id), copy.body);
    return copy.json.rows.map((row) => row.cells.who);
  };

  await t.test("a restored text column holds names, never ids", async () => {
    const id = await table("Restored to text", visits(TEXT));
    const backup = await operator.exportBackup("to-text");
    ok(await write(id, retype(PERSON)), 201);
    const rows = await add(id, [
      { no: "V-1", who: eva.actor.id },
      { no: "V-2", who: randomUUID() },
      { no: "V-3", who: eva.actor.id },
    ]);
    await dropRow(id, rows[2]);
    await restored(id, backup);
    assert.match(await text(id), /key: who, label: Who, type: text/);
    assert.deepEqual(await whoOf(id), ["Eva", undefined]);
    withoutIds(await readsOf(id, rows[0]));
    // Deleted before the restore: its id was logged as a person and comes back as one.
    await undeleted(id, rows[2]);
    const back = (await whoOf(id))[2];
    assert.ok(back === undefined || back === "Eva", JSON.stringify(back));
    withoutIds(await readsOf(id, rows[2]));
    assert.deepEqual(await copiesWithoutId(id), ["Eva", undefined, back]);
  });

  await t.test("a restored Person column marks what was typed", async () => {
    const id = await table("Restored to person", visits(PERSON));
    const backup = await operator.exportBackup("to-person");
    ok(await write(id, retype(TEXT)), 201);
    const rows = await add(id, [
      { no: "V-1", who: "Eva" },
      { no: "V-2" },
      { no: "V-3", who: "Typed" },
    ]);
    await dropRow(id, rows[2]);
    await restored(id, backup);
    assert.deepEqual(await whoOf(id), [{ v: "Eva", bad: true }, undefined]);
    await undeleted(id, rows[2]);
    assert.deepEqual((await whoOf(id))[2], { v: "Typed", bad: true });
    ok(await change(id, rows[0], { who: eva.actor.id }));
    // A Person column holds the person's id, with the name beside it in
    // `people`, also in a copy: there and nowhere else. What was typed stays
    // marked text. Expected red without `rowsFollowText`, as all of these.
    const copy = await copyOf(id);
    const { people, rows: shownRows, ...rest } = copy.json;
    assert.deepEqual(
      shownRows.map((row) => row.cells.who),
      [eva.actor.id, undefined, { v: "Typed", bad: true }],
    );
    assert.deepEqual(people, { [eva.actor.id]: "Eva" });
    delete shownRows[0].cells.who;
    const others = JSON.stringify([rest, shownRows, Object.values(people)]);
    assert.ok(!others.includes(eva.actor.id), others);
  });

  // The rows belong to the table in Public and stay as they are. Expected red
  // with `ownStore` answering the shared rows for a draft, or with
  // `withPublicTypes(...)` answering `read` unchanged (row services).
  await t.test("a restored draft leaves the rows in Public alone", async () => {
    const { id, shown, rows } = await moved("Restored draft", TEXT, ["Eva"]);
    const backup = await operator.exportBackup("draft");
    ok(await write(shown, retype(PERSON), erin), 201);
    ok(await write(id, retype(PERSON)), 201);
    ok(await change(shown, rows[0], { who: eva.actor.id }, erin));
    const before = await stored(shown);
    await restored(id, backup);
    assert.match(await text(id), /key: who, label: Who, type: text/);
    assert.deepEqual(await stored(shown), before);
    withoutIds(await readsOf(id, rows[0]));
    assert.deepEqual(await whoOf(id), ["Eva"]);
    await namesColumn(shown, () => change(id, rows[0], { who: "Author" }));
  });

  // DG-593: a table shown in Public that is itself a published fixed copy. The new copy is taken
  // from that copy but named after the table behind it, so a publication holds both while it
  // waits. The way in: the copy leaves Public, moved by an administrator, and is published again
  // in a team folder, so that nothing says any more that everyone may read it. Reverts, in
  // server/managed/table-publishing.mjs:
  //   without `of.linkStoreId` in the `hold` of takeTable, the delete and the erase still wait (for
  //     the older copy), and their row stays in the new copy: the last count is 1, not 0;
  //   with `ORDER BY id` in `hold`, the copy is locked before its table (55P03 in the third case).
  await w.grant(w.brand, erin, "contributor");
  /** An administrator moves a document out of Public into a team folder. */
  const moveOut = async (shown) => {
    const { etag } = await head(shown, erin);
    const at = `/api/v1/documents/${shown}`;
    const { id, destinationFolderId, destinationEtag, broadensAccess } = ok(
      await send(erin, "POST", `${at}/move-preview`, {
        destinationFolderId: w.brand.id,
      }),
    );
    const moved = await send(
      erin,
      "POST",
      `${at}/move`,
      {
        previewId: id,
        destinationFolderId,
        expectedDestinationEtag: destinationEtag,
        acknowledgeExposure: broadensAccess,
      },
      { "If-Match": etag },
    );
    assert.ok([200, 204].includes(moved.status), moved.body);
  };
  /** Moved out, then saved by its owner and published again there. */
  const takeOut = async (shown) => {
    await moveOut(shown);
    await w.save(
      author,
      shown,
      (await text(shown)).replace("label: Phone", "label: Phone again"),
    );
    const again = await w.approve(w.owner, await w.propose(author, shown));
    assert.equal(again.status, 201, again.body);
  };
  const copyOutside = async () => {
    const suppliers = await table("Suppliers", suppliersText());
    const [north] = await add(suppliers, [
      { name: "North", phone: "555-1001", rate: 1450, level: "Gold" },
      { name: "South", phone: "555-1002", rate: 1100, level: "Silver" },
    ]);
    const shown = await publish(suppliers, { rows: "copy" });
    await takeOut(shown);
    const {
      rows: [{ id: taken, source_store_id: original }],
    } = await w.db.query(
      "SELECT id, source_store_id FROM table_stores WHERE shown_in=$1 AND kind='copy'",
      [shown],
    );
    // The copy's id sorts before its table's, so that the order of the locks shows.
    const copy = `00000000${randomUUID().slice(8)}`;
    await w.db.query("BEGIN");
    await w.db.query("SET LOCAL session_replication_role = replica");
    for (const [name, column] of [
      ["table_stores", "id"],
      ["table_rows", "store_id"],
      ["table_links", "store_id"],
      ["table_links", "target_store_id"],
    ])
      await w.db.query(`UPDATE ${name} SET ${column}=$2 WHERE ${column}=$1`, [
        taken,
        copy,
      ]);
    await w.db.query("COMMIT");
    const orders = await table("Orders", ordersText(shown));
    await add(orders, [
      { no: "A1", days: 2, sup: "North" },
      { no: "A2", days: 3, sup: "South" },
    ]);
    refused(await submit(orders), "answer-missing", [shown]);
    return { suppliers, north, shown, copy, original, orders };
  };
  const showing = ({ orders, shown }) =>
    submit(orders, { sourceAnswers: [{ source: shown, answer: "show" }] });
  /**
   * A transaction that has run `sql` and stays open: `{ pid, run, end }`,
   * closed with the test `s` at the latest; `run` sends it one more statement.
   * On a connection of its own: a store's transaction runs no LOCK, and ends
   * when it is idle too long.
   */
  const holding = async (s, sql, values) => {
    const url = new URL(process.env.ATLAS_DB_TEST_URL);
    url.pathname = `/${w.db.database}`;
    const client = new pg.Client({ connectionString: url.href });
    await client.connect();
    let ended;
    // Closing the connection rolls back what is still open.
    const close = () => (ended ??= client.end());
    s.after(close);
    try {
      await client.query("BEGIN");
      await client.query(sql, values);
      const { rows } = await client.query("SELECT pg_backend_pid() AS pid");
      return {
        pid: rows[0].pid,
        run: (more, given) => client.query(more, given),
        end: async () => {
          if (ended) return ended;
          try {
            await client.query("COMMIT");
          } finally {
            await close();
          }
        },
      };
    } catch (error) {
      await close();
      throw error;
    }
  };
  /** The connection that waits for the one of `pid`; null when none does in all `tries`. */
  const waiterOf = async (pid, tries = 400) => {
    for (let i = 0; i < tries; i += 1) {
      const { rows } = await w.db.query(
        "SELECT pid FROM pg_stat_activity WHERE $1::int=ANY(pg_blocking_pids(pid)) AND wait_event_type='Lock'",
        [pid],
      );
      if (rows.length) return rows[0].pid;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return null;
  };

  /** Whether `n` connections to this database wait for a lock, asked until they do. */
  const waiting = async (n) => {
    for (let i = 0; i < 80; i += 1) {
      const { rows } = await w.db.query(
        "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'",
      );
      if (rows[0].n >= n) return true;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return false;
  };

  // An approval holds the documents and then the store; an erase holds the
  // store and never asks for a document (its comment in table-row-services.mjs
  // has the whole order). Expected red when the erase locks the table's
  // document after the store: the database stops one of the two.
  for (const order of [
    ["approval", "erase"],
    ["erase", "approval"],
  ])
    await t.test(
      `an approval and an erase at once both finish, the ${order[0]} first`,
      async (s) => {
        const title = `Raced ${order[0]}`;
        const id = await table(title, suppliersText(title));
        const [keep, gone] = await add(id, [
          { name: "Keep" },
          { name: "Gone" },
        ]);
        const proposal = ok(await submit(id, { rows: "move" }), 201);
        const calls = {
          approval: () => w.approve(erin, proposal),
          erase: () =>
            send(author, "POST", `${rowsPath(id)}/erase`, {
              rows: [{ rowId: gone }],
            }),
        };
        // Both come to the store while another holds it, one after the other.
        const gate = await holding(
          s,
          "SELECT id FROM table_stores WHERE document_id=$1 FOR UPDATE",
          [id],
        );
        const running = {};
        const waited = [];
        try {
          for (const [i, name] of order.entries()) {
            running[name] = calls[name]();
            running[name].catch(() => {});
            waited.push(await waiting(i + 1));
          }
        } finally {
          await gate.end();
          await Promise.allSettled(Object.values(running));
        }
        assert.deepEqual(waited, [true, true], "both wait for the rows");
        const approval = await running.approval;
        assert.ok([200, 201].includes(approval.status), approval.body);
        assert.equal(ok(await running.erase).erased, 1);
        const shown = await publishedAs(id);
        assert.deepEqual(
          (await stored(shown)).rows.map((row) => row.id),
          [keep],
        );
        assert.deepEqual(await stores("document_id=ANY($1)", [[id, shown]]), [
          { kind: "table", document_id: shown, shown_in: null, n: 1 },
        ]);
      },
    );

  // The erase takes the two tables by id, the workbook shows them the other way
  // round. It stands still in the first with that table held, and the approval
  // comes to it then. The server repeats neither, so a deadlock is the 503 of
  // one of the two.
  // Revert: in review-services.mjs `approveIn`, the three calls `await holdTables();`.
  // The approval then holds the other table when it waits for this one.
  await t.test(
    "a workbook is approved while a person's answers in all its tables are erased",
    async (s) => {
      const person = await w.employee("Petra");
      const book = await workbook("Answered", {
        one: suppliersText("One"),
        two: suppliersText("Two"),
      });
      const answered = [];
      for (const id of [book.one, book.two]) {
        const [, answer] = await add(id, [
          { name: "Kept" },
          { name: "Petra's answer" },
        ]);
        answered.push(answer);
      }
      const { rowCount } = await w.db.query(
        "UPDATE table_rows SET created_by=$2, via_form=$3 WHERE id=ANY($1::uuid[])",
        [answered, person.actor.id, randomUUID()],
      );
      assert.equal(rowCount, 2);
      const { rows: byId } = await w.db.query(
        "SELECT s.id AS store, s.document_id AS id, r.id AS answer FROM table_stores s JOIN table_rows r ON r.store_id=s.id WHERE r.id=ANY($1::uuid[]) ORDER BY s.id",
        [answered],
      );
      // The workbook shows them the other way round. As the store records a
      // change: the version advances with the document's audit entry.
      await w.store.transaction(async (tx) => {
        const { rows: placed } = await tx.query(
          "UPDATE documents SET position=CASE id WHEN $1::uuid THEN 1 ELSE 0 END, version=version+1 WHERE id=ANY($2::uuid[]) RETURNING id, version",
          [byId[0].id, byId.map(({ id }) => id)],
        );
        for (const { id, version } of placed)
          await tx.audit.append({
            actorId: author.actor.id,
            action: "table-publishing.fixture",
            requestId: randomUUID(),
            resourceId: id,
            resourceVersion: String(version),
          });
      });
      const proposal = ok(await submit(book.id, { rows: "move" }), 201);
      const { rows: sent } = await w.db.query(
        "SELECT answers->'order' AS ids FROM table_publication_answers WHERE proposal_id=$1",
        [proposal.id],
      );
      assert.deepEqual(sent[0].ids, [byId[1].id, byId[0].id]);

      const gate = await holding(
        s,
        "SELECT id FROM table_rows WHERE store_id=$1 AND id=$2 FOR UPDATE",
        [byId[0].store, byId[0].answer],
      );
      let erase = null,
        approval = null,
        erasing,
        approving;
      try {
        erasing = send(
          erin,
          "POST",
          `/api/v1/admin/users/${person.actor.id}/answers/erase`,
          {},
        );
        erasing.catch(() => {});
        erase = await waiterOf(gate.pid);
        if (erase !== null) {
          approving = w.approve(erin, proposal);
          approving.catch(() => {});
          // Under the two seconds a lock is waited for.
          approval = await waiterOf(erase, 100);
        }
      } finally {
        await gate.end();
        await Promise.allSettled([erasing, approving]);
      }
      assert.notEqual(erase, null, "the erase waits in its first table");
      assert.notEqual(approval, null, "the approval waits for the erase");
      const erased = await erasing;
      const approved = await approving;
      const both = `${erased.body}\n${approved.body}`;
      assert.equal(erased.status, 200, both);
      assert.ok([200, 201].includes(approved.status), both);
      assert.deepEqual(erased.json, { erased: 2, remaining: 0 });
      for (const { store, id } of byId) {
        const shown = await publishedAs(id);
        assert.notEqual(shown, null);
        assert.deepEqual(await cells(shown, eva), [{ name: "Kept" }]);
        assert.deepEqual(await stores("id=$1", [store]), [
          { kind: "table", document_id: shown, shown_in: null, n: 1 },
        ]);
      }
      const { rows: left } = await w.db.query(
        "SELECT 1 FROM table_rows WHERE id=ANY($1::uuid[]) UNION ALL SELECT 1 FROM table_row_changes WHERE row_id=ANY($1::uuid[])",
        [answered],
      );
      assert.deepEqual(left, []);
    },
  );

  // Published again without a new copy, a table keeps its copy and gets other
  // columns. With that copy compared instead of the publication the columns were
  // read with (`publishedValues` in table-publishing.mjs) the request is accepted
  // with 201 instead of 422, and its approval would show 2900, not 4350.
  await t.test(
    "a formula changed in Public while a request reads it is not taken as today's",
    async (s) => {
      const withTwice = (yaml) =>
        yaml.replace(
          "views:",
          '  - { key: twice, label: Twice, type: formula, formula: "{rate} * 2" }\nviews:',
        );
      const draft = await table(
        "Changed meanwhile",
        withTwice(suppliersText("Changed meanwhile")),
        w.brand.id,
        w.owner,
      );
      await add(draft, [{ name: "North", rate: 1450 }], w.owner);
      await approve(ok(await submit(draft, { rows: "copy" }, w.owner), 201));
      const source = await publishedAs(draft);
      const lines = await table(
        "Read lines",
        definition("Read lines", "line", [
          "key: name, label: Name, type: text",
          `key: sup, label: Supplier, type: link, table: ws/${source}`,
          "key: twice, label: Twice, type: lookup, via: sup, column: twice",
        ]),
      );
      await add(lines, [{ name: "Line one", sup: "North" }]);
      const orders = await table(
        "Read orders",
        definition("Read orders", "order", [
          "key: no, label: Order, type: text",
          `key: line, label: Line, type: link, table: ws/${lines}`,
          "key: twice, label: Twice, type: lookup, via: line, column: twice",
        ]),
      );
      await add(orders, [{ no: "A1", line: "Line one" }]);
      assert.deepEqual(await asks(orders), [[lines, true]]);
      const now = async () =>
        (
          await w.db.query(
            `SELECT d.publication_id AS publication,
                    p.revision_id=d.head_revision_id AS current,
                    ARRAY(SELECT s.id FROM table_stores s WHERE s.shown_in=d.id AND s.kind='copy') AS copies
               FROM documents d JOIN publications p ON p.id=d.publication_id WHERE d.id=$1`,
            [source],
          )
        ).rows[0];
      const before = await now();

      // The request stops where it counts the rows in use: it has read the
      // columns of the table by then, and not yet which publication that has.
      const gate = await holding(
        s,
        "LOCK TABLE table_links IN ACCESS EXCLUSIVE MODE",
      );
      const sending = submit(orders, answered(lines, "show"));
      sending.catch(() => {});
      let waits = null,
        changed;
      try {
        waits = await waiterOf(gate.pid);
        // Under the two seconds a lock is waited for.
        if (waits !== null)
          changed = await write(
            source,
            (yaml) => yaml.replace("{rate} * 2", "{rate} * 3"),
            erin,
          );
      } finally {
        await gate.end();
        await Promise.allSettled([sending]);
      }
      assert.notEqual(waits, null, "the request waits between the two");
      assert.equal(changed.status, 201, changed.body);
      const after = await now();
      assert.notEqual(after.publication, before.publication);
      assert.equal(after.current, true);
      assert.deepEqual(after.copies, before.copies);
      refused(await sending, "answer-not-offered");

      // Sent again it shows what is published by now.
      const shown = await publish(orders, answered(lines, "show"));
      assert.equal((await cells(shown, eva))[0].twice, 4350);
    },
  );

  for (const [what, method, path] of [
    ["deleted", "DELETE", ""],
    ["erased", "POST", "/erase"],
  ])
    await t.test(
      `a row ${what} behind a fixed copy while that copy is shown is in neither copy`,
      async (s) => {
        const made = await copyOutside();
        const { suppliers, north, shown, orders } = made;
        const { version } = (await read(suppliers)).rows.find(
          (row) => row.id === north,
        );
        const row =
          what === "erased" ? { rowId: north } : { rowId: north, version };
        // The request stops where it writes its answers, with its copies taken.
        const gate = await holding(
          s,
          "LOCK TABLE table_publication_answers IN SHARE ROW EXCLUSIVE MODE",
        );
        const sending = showing(made);
        sending.catch(() => {});
        let publication = null,
          removal = null,
          removing;
        try {
          publication = await waiterOf(gate.pid);
          if (publication !== null) {
            removing = send(author, method, `${rowsPath(suppliers)}${path}`, {
              rows: [row],
            });
            removing.catch(() => {});
            // Under the two seconds a lock is waited for.
            removal = await waiterOf(publication, 100);
          }
        } finally {
          await gate.end();
          await Promise.allSettled([sending, removing]);
        }
        ok(await sending, 201);
        assert.notEqual(publication, null, "the request waits with its copies");
        ok(await removing);
        assert.notEqual(removal, null, `the row is ${what} after the request`);
        const { rows: left } = await w.db.query(
          `SELECT s.kind, s.row_count::int AS n,
                  (SELECT count(*)::int FROM table_rows r WHERE r.store_id=s.id AND r.id=$2) AS gone
             FROM table_stores s WHERE s.shown_in=ANY($1) AND s.kind IN ('copy', 'source') ORDER BY s.kind`,
          [[shown, orders], north],
        );
        assert.deepEqual(left, [
          { kind: "copy", n: 1, gone: 0 },
          { kind: "source", n: 1, gone: 0 },
        ]);
      },
    );

  await t.test(
    "a request takes a table before the copy it shows of it",
    async (s) => {
      const made = await copyOutside();
      const gate = await holding(
        s,
        "SELECT id FROM table_stores WHERE id=$1 FOR NO KEY UPDATE",
        [made.original],
      );
      const sending = showing(made);
      sending.catch(() => {});
      let waits = null,
        refusal = null;
      try {
        waits = await waiterOf(gate.pid);
        await w.db
          .query(
            "SELECT id FROM table_stores WHERE id=$1 FOR NO KEY UPDATE NOWAIT",
            [made.copy],
          )
          .catch(({ code }) => (refusal = code));
      } finally {
        await gate.end();
        await Promise.allSettled([sending]);
      }
      ok(await sending, 201);
      assert.notEqual(waits, null, "the request waits for the table");
      assert.equal(refusal, null, "and holds none of its copies yet");
    },
  );

  // DG-593: the copy outside Public goes to Public again itself. Whatever a copy was read from, it
  // is named after the table whose rows it holds: a delete there looks no further than that name.
  // Reverts, in takeTable, submitted and waysOf of server/managed/table-publishing.mjs:
  //   1. `from: store` for `from: original` in the `copy` store: "a row deleted in the table" and
  //      "three copies deep" fail, the row stays in the later copies;
  //   2. `from: store` for `from: original` in the `numbers` store: "added-up numbers" fails;
  //   3. `free` without its `isCopy` answer: "has no table to move" and "a workbook with" fail,
  //      the request is accepted and its table would show no rows at all.
  /** `[{ kind, shown, source, ids }]` of the copies shown in `ids`, their row ids sorted. */
  const copiesIn = async (ids) =>
    (
      await w.db.query(
        `SELECT s.kind, s.shown_in AS shown, s.source_store_id AS source,
                ARRAY(SELECT r.id::text FROM table_rows r WHERE r.store_id=s.id ORDER BY 1) AS ids
           FROM table_stores s WHERE s.shown_in=ANY($1) AND s.kind<>'table'
          ORDER BY array_position($1::uuid[], s.shown_in), s.kind`,
        [ids],
      )
    ).rows;
  const ownStore = async (id) =>
    (await w.db.query("SELECT id FROM table_stores WHERE document_id=$1", [id]))
      .rows[0].id;
  const removeRow = async (id, rowId) => {
    const { version } = (await read(id)).rows.find((row) => row.id === rowId);
    return ok(
      await send(author, "DELETE", rowsPath(id), {
        rows: [{ rowId, version }],
      }),
    );
  };

  await t.test(
    "a row deleted in the table leaves a copy made from its copy",
    async () => {
      const { suppliers, north, shown, original } = await copyOutside();
      const next = await publish(shown, { rows: "copy" });
      assert.notEqual(next, shown);
      assert.equal((await cells(next, eva)).length, 2);
      assert.deepEqual(
        (await copiesIn([shown, next])).map(({ source }) => source),
        [original, original],
      );
      await removeRow(suppliers, north);
      for (const { ids } of await copiesIn([shown, next])) {
        assert.equal(ids.length, 1);
        assert.ok(!ids.includes(north));
      }
      const res = await page(next, eva);
      assert.deepEqual(
        ok(res).rows.map((row) => row.cells.name),
        ["South"],
      );
      assert.ok(!said(res.body).includes("555-1001"), res.body);
    },
  );

  // The erase alone passes without the fix too: it always went from copy to copy.
  await t.test(
    "three copies deep, a deleted and an erased row are in none",
    async () => {
      const { suppliers, north, shown, original } = await copyOutside();
      const second = await publish(shown);
      await takeOut(second);
      const third = await publish(second);
      const all = [shown, second, third];
      assert.equal(new Set(all).size, 3);
      assert.deepEqual(
        (await copiesIn(all)).map(({ source, ids }) => [source, ids.length]),
        all.map(() => [original, 2]),
      );
      await removeRow(suppliers, north);
      const [{ id: south }] = (await read(suppliers)).rows;
      assert.deepEqual(
        (await copiesIn(all)).map(({ ids }) => ids),
        all.map(() => [south]),
      );
      ok(
        await send(author, "POST", `${rowsPath(suppliers)}/erase`, {
          rows: [{ rowId: south }],
        }),
      );
      assert.deepEqual(
        (await copiesIn(all)).map(({ ids }) => ids),
        all.map(() => []),
      );
    },
  );

  await t.test(
    "added-up numbers beside such a copy are named after the table too",
    async () => {
      const suppliers = await table("Sums", suppliersText("Sums"));
      const [north] = await add(suppliers, [{ name: "North" }]);
      const orders = await table(
        "Sums orders",
        definition("Sums orders", "order", [
          "key: no, label: Order, type: text",
          "key: days, label: Days, type: number",
          `key: sup, label: Supplier, type: link, table: ws/${suppliers}`,
        ]),
      );
      await add(orders, [{ no: "A1", days: 2, sup: "North" }]);
      await w.save(
        author,
        suppliers,
        suppliersText("Sums").replace(
          "views:",
          `  - { key: total, label: Total, type: rollup, table: ws/${orders}, link: sup, column: days, agg: sum }\nviews:`,
        ),
      );
      const answers = { sourceAnswers: [{ source: orders, answer: "show" }] };
      const shown = await publish(suppliers, { rows: "copy", ...answers });
      await takeOut(shown);
      const next = await publish(shown, answers);
      assert.equal((await cells(next, eva))[0].total, 2);
      const original = await ownStore(suppliers);
      assert.deepEqual(
        (await copiesIn([next])).map(({ kind, source }) => [kind, source]),
        [
          ["copy", original],
          ["numbers", original],
        ],
      );
      await removeRow(suppliers, north);
      for (const { ids } of await copiesIn([shown, next]))
        assert.deepEqual(ids, []);
    },
  );

  await t.test(
    "a table that only shows a copy has no table to move",
    async () => {
      const { shown } = await copyOutside();
      const { way, ways } = await planOf(shown);
      assert.deepEqual([way, ways], ["copy", ["copy"]]);
      const held = () =>
        Promise.all([
          copiesIn([shown]),
          w.db
            .query(
              "SELECT id FROM proposals WHERE submitted_document_id=$1 ORDER BY id",
              [shown],
            )
            .then(({ rows }) => rows),
        ]);
      const before = await held();
      refused(await submit(shown, { rows: "move" }), "way-fixed", [
        "is itself a fixed copy",
      ]);
      assert.deepEqual(await held(), before);
      assert.equal(await publishedAs(shown), null);
    },
  );

  await t.test(
    "a workbook with such a table and a new one offers only a copy",
    async () => {
      const book = await workbook("Mixed", { suppliers: suppliersText() });
      await add(book.suppliers, [{ name: "North" }]);
      const shown = await publish(book.id, { rows: "copy" });
      await moveOut(shown);
      ok(
        await send(author, "POST", `/api/v1/documents/${shown}/tables`, {
          tables: [{ key: "notes", yaml: suppliersText("Notes") }],
          rows: "empty",
        }),
        201,
      );
      const { tables, way, ways } = await planOf(shown);
      assert.deepEqual([tables, way, ways], [2, "copy", ["copy"]]);
    },
  );

  // What the first copy does not hold, the next one cannot show. Reverts, in `copyTable`: take every
  // key of `r.cells` (first case); drop `AND NOT r.private_answer` (second case).
  await t.test(
    "a column the first copy left out stays empty in the next one",
    async () => {
      const whole = suppliersText("Narrow");
      const id = await table("Narrow", whole);
      await add(id, [{ name: "North", rate: 1450 }]);
      const column = "  - { key: rate, label: Day rate, type: number }\n";
      assert.ok(whole.includes(column));
      await w.save(author, id, whole.replace(column, ""));
      const shown = await publish(id, { rows: "copy" });
      await takeOut(shown);
      // The owner of the copy asks for the column again.
      await w.save(author, shown, whole);
      const res = await page(await publish(shown), eva);
      assert.deepEqual(
        ok(res).rows.map((row) => row.cells),
        [{ name: "North" }],
      );
      assert.ok(!said(res.body).includes("1450"), res.body);
    },
  );

  await t.test(
    "a private answer is in neither the copy nor the copy of it",
    async () => {
      const id = await table("Asked", suppliersText("Asked"));
      const [mine] = await add(id, [{ name: "Private" }, { name: "Open" }]);
      await w.db.query(
        "UPDATE table_rows SET private_answer=true WHERE id=$1",
        [mine],
      );
      const shown = await publish(id, { rows: "copy" });
      await takeOut(shown);
      const next = await publish(shown);
      assert.deepEqual(await cells(next, eva), [{ name: "Open" }]);
      for (const { ids } of await copiesIn([shown, next]))
        assert.ok(!ids.includes(mine));
    },
  );

  // What the copy shows of other tables, and from which day. Reverts, in server/managed:
  //   1. `missing = false` in `questions` (table-publishing.mjs): "left out of the first copy",
  //      "never asked about" and "works something else out" fail, `show` is offered and taken;
  //   2. `return null` at the top of `heldBy` (table-publishing.mjs): "shows what it holds" and
  //      "the first copy's day" fail, nothing the copy holds is offered;
  //      with 1. as well, "shows what it holds" shows the rate of today, 9;
  //   3. no `...valuesOfDay([one.target])` in takeTable: "the first copy's day" and "another row"
  //      fail for the looked-up columns; no `...valuesOfDay(from)`: the first fails for the total;
  //      "read from a copy of a copy" fails for either, as it has one of each;
  //   4. no `...size[0].shown_columns` in `exposed`: "another row" fails, the day is today's;
  //   5. `shown?.asOf ?? null` in `valuesFrom` (table-published.mjs): "made before it kept a day";
  //   6. no `shown: behind?.asOf ...` in takeTable, or `null` for `s.shown_columns` in the second
  //      half of `BEHIND` (table-published.mjs): "the first copy's day", "says the day its rows are
  //      from" and "read from a copy of a copy" fail, each shows the day the second copy was taken;
  //   7. `shown: valuesOfDay([behind])` there, without its condition: every first copy is refused
  //      by the database, as `{}` is no day.
  const DAY = "2020-01-02T03:04:05.000Z";
  /** As if the copies shown in `shown` were taken on that day, by code that knew no other date. */
  const backdate = async (shown) =>
    assert.notEqual(
      (
        await w.db.query(
          "UPDATE table_stores SET created_at=$2 WHERE shown_in=$1 AND kind<>'table'",
          [shown, DAY],
        )
      ).rowCount,
      0,
    );
  const answersOf = async (id) =>
    Object.fromEntries(
      (await planOf(id)).sources.map(({ documentId, answers }) => [
        documentId,
        answers,
      ]),
    );
  /** `source` can only be left out of the next copy of `shown`, whatever is sent. */
  const onlyLeftOut = async (shown, source, others = []) => {
    assert.deepEqual((await answersOf(shown))[source], ["leave-out"]);
    const before = await copiesIn([shown]);
    for (const answer of ["show", "publish"])
      refused(
        await submit(shown, {
          sourceAnswers: [...others, { source, answer }],
        }),
        "answer-not-offered",
        [source, "which this fixed copy does not hold"],
      );
    assert.deepEqual(await copiesIn([shown]), before);
    assert.equal(await publishedAs(shown), null);
    return publish(shown, {
      sourceAnswers: [...others, { source, answer: "leave-out" }],
    });
  };
  /** `world`, its orders also adding up the hours of a third private table. */
  const summed = async () => {
    const made = await world();
    const hours = await table(
      "Hours",
      definition("Hours", "entry", [
        "key: what, label: What, type: text",
        "key: n, label: Hours, type: number",
        `key: ord, label: Order, type: link, table: ws/${made.orders}`,
      ]),
    );
    const [entry] = await add(hours, [
      { what: "One", n: 4, ord: "A1" },
      { what: "Two", n: 3, ord: "A1" },
    ]);
    await w.save(
      author,
      made.orders,
      (await text(made.orders)).replace(
        "views:",
        `  - { key: total, label: Total, type: rollup, table: ws/${hours}, link: ord, column: n, agg: sum }\nviews:`,
      ),
    );
    const show = [made.suppliers, hours].map((source) => ({
      source,
      answer: "show",
    }));
    return { ...made, hours, entry, show };
  };

  await t.test(
    "a table left out of the first copy is only left out of the next one",
    async () => {
      const { suppliers, orders } = await world();
      const shown = await publish(orders, {
        rows: "copy",
        sourceAnswers: [{ source: suppliers, answer: "leave-out" }],
      });
      await takeOut(shown);
      const { body } = await page(await onlyLeftOut(shown, suppliers), eva);
      for (const word of ["North", "555-", "1450"])
        assert.ok(!said(body).includes(word), `${word}: ${body}`);
    },
  );

  await t.test(
    "a table the first copy was never asked about is only left out",
    async () => {
      const { suppliers, orders } = await world();
      // In Public itself at the time, so there was nothing to ask.
      await publish(suppliers, { rows: "move" });
      assert.deepEqual(await answersOf(orders), {});
      const shown = await publish(orders, { rows: "copy" });
      const { inPublic } = await planOf(suppliers);
      const gone = await send(
        author,
        "DELETE",
        `/api/v1/documents/${inPublic.documentId}`,
        undefined,
        { "If-Match": inPublic.etag },
      );
      assert.equal(gone.status, 204, gone.body);
      await takeOut(shown);
      const { body } = await page(await onlyLeftOut(shown, suppliers), eva);
      for (const word of ["555-", "1450"])
        assert.ok(!said(body).includes(word), `${word}: ${body}`);
    },
  );

  await t.test(
    "a copy of a copy shows what it holds, not today's values",
    async () => {
      const { suppliers, north, orders, hours, entry, show } = await summed();
      const shown = await publish(orders, {
        rows: "copy",
        sourceAnswers: show,
      });
      ok(await change(suppliers, north, { phone: "555-7000", rate: 9 }));
      ok(await change(hours, entry, { n: 90 }));
      await takeOut(shown);
      assert.deepEqual(await answersOf(shown), {
        [suppliers]: ["show", "leave-out"],
        [hours]: ["show", "leave-out"],
      });
      const res = await page(
        await publish(shown, { sourceAnswers: show }),
        eva,
      );
      const [{ cells: first }] = ok(res).rows;
      assert.equal(first.sup[0].text, "North");
      assert.deepEqual(
        [first.phone, first.rate, first.level, first.cost, first.total],
        ["555-1001", 1450, "Gold", 2900, 7],
      );
      assert.ok(!said(res.body).includes("555-7000"), res.body);
    },
  );

  await t.test(
    "a total that works something else out is not in the copy",
    async () => {
      const { suppliers, orders, hours, show } = await summed();
      const shown = await publish(orders, {
        rows: "copy",
        sourceAnswers: show,
      });
      await takeOut(shown);
      await w.save(
        author,
        shown,
        (await text(shown)).replace("agg: sum", "agg: largest"),
      );
      const next = await onlyLeftOut(shown, hours, [
        { source: suppliers, answer: "show" },
      ]);
      const [first] = await cells(next, eva);
      assert.deepEqual([first.rate, first.total], [1450, undefined]);
    },
  );

  await t.test(
    "three copies, and what they show of other tables, keep the first copy's day",
    async () => {
      const { orders, show } = await summed();
      const days = async (id) => {
        const { copiedAt, linkedColumns } = await read(id, eva);
        return [
          copiedAt,
          ...["phone", "total"].map((key) => linkedColumns[key].asOf),
        ];
      };
      const first = await publish(orders, {
        rows: "copy",
        sourceAnswers: show,
      });
      await backdate(first);
      assert.deepEqual(await days(first), [DAY, DAY, DAY]);
      await takeOut(first);
      const second = await publish(first, { sourceAnswers: show });
      assert.deepEqual(await days(second), [DAY, DAY, DAY]);
      await takeOut(second);
      const third = await publish(second, { sourceAnswers: show });
      assert.deepEqual(await days(third), [DAY, DAY, DAY]);
      // The day each copy itself was taken stays what it was.
      const { rows } = await w.db.query(
        "SELECT DISTINCT kind FROM table_stores WHERE shown_in=ANY($1) AND created_at > $2::timestamptz + interval '1 year' ORDER BY 1",
        [[second, third], DAY],
      );
      assert.deepEqual(
        rows.map(({ kind }) => kind),
        ["copy", "numbers", "source"],
      );
    },
  );

  await t.test(
    "the day stays when Public shows another row and another choice",
    async () => {
      const suppliers = await table("Dated", suppliersText("Dated"));
      await add(suppliers, [
        { name: "North", phone: "555-1001", level: "Gold" },
        { name: "South", phone: "555-1002", level: "Blocked" },
      ]);
      const copy = await publish(suppliers, { rows: "copy" });
      await backdate(copy);
      await takeOut(copy);
      const orders = await table("Dated orders", ordersText(copy));
      const [order] = await add(orders, [{ no: "A1", days: 2, sup: "North" }]);
      const shown = await publish(orders, {
        rows: "move",
        sourceAnswers: [{ source: copy, answer: "show" }],
      });
      const held = async () =>
        (
          await w.db.query(
            "SELECT row_count::int AS n, shown_columns->>'asOf' AS day, shown_columns::text LIKE '%Blocked%' AS blocked FROM table_stores WHERE shown_in=$1 AND kind='source'",
            [shown],
          )
        ).rows;
      assert.deepEqual(await held(), [{ n: 1, day: DAY, blocked: false }]);
      const { version } = (await read(orders)).rows[0];
      ok(
        await send(author, "PATCH", rowsPath(orders), {
          rows: [{ rowId: order, version, cells: { sup: "South" } }],
          confirm: true,
        }),
      );
      assert.deepEqual(await held(), [{ n: 2, day: DAY, blocked: true }]);
      const { rows, linkedColumns } = await read(shown, eva);
      assert.equal(rows[0].cells.level, "Blocked");
      assert.equal(linkedColumns.level.asOf, DAY);
    },
  );

  await t.test(
    "a copy made before it kept a day shows when it was taken",
    async () => {
      const { suppliers, orders } = await world();
      const shown = await publish(orders, {
        rows: "copy",
        sourceAnswers: [{ source: suppliers, answer: "show" }],
      });
      await backdate(shown);
      const { rows } = await w.db.query(
        "SELECT shown_columns ? 'asOf' AS dated FROM table_stores WHERE shown_in=$1 AND kind='source'",
        [shown],
      );
      assert.deepEqual(rows, [{ dated: false }]);
      const { copiedAt, linkedColumns } = await read(shown, eva);
      assert.deepEqual([copiedAt, linkedColumns.phone.asOf], [DAY, DAY]);
    },
  );

  const keptOn = async (shown) =>
    (
      await w.db.query(
        "SELECT kind, shown_columns AS kept FROM table_stores WHERE shown_in=$1 AND kind<>'table' ORDER BY kind",
        [shown],
      )
    ).rows;

  // Expected red with `if (apart.length)` replaced by `if (false)` in
  // `keepsCopy` (table-row-services.mjs): either change is taken, and the
  // copy's reader sees Eva's id as text.
  await t.test(
    "a copy of a copy keeps its Person column, as the first does",
    async () => {
      const id = await table(
        "Copied twice",
        definition("Copied twice", "visit", [
          "key: no, label: No, type: text",
          "key: phone, label: Phone, type: text",
          `key: who, label: Who, ${PERSON}`,
        ]),
      );
      await add(id, [{ no: "V-1", phone: "1", who: eva.actor.id }]);
      const keptAsPerson = async (shown) => {
        await takeOut(shown);
        inFixedCopy(await write(shown, retype(TEXT)));
        const { rows, people } = await read(shown);
        assert.deepEqual(
          [rows.map((row) => row.cells.who), people],
          [[eva.actor.id], { [eva.actor.id]: "Eva" }],
        );
      };
      const first = await publish(id, { rows: "copy" });
      await keptAsPerson(first);
      const second = await publish(first);
      assert.notEqual(second, first);
      await keptAsPerson(second);
    },
  );

  await t.test("a copy of a copy says the day its rows are from", async () => {
    const { shown } = await copyOutside();
    await backdate(shown);
    // Taken from the table itself: its own day counts, and nothing else is kept.
    assert.deepEqual(await keptOn(shown), [{ kind: "copy", kept: null }]);
    assert.equal((await read(shown)).copiedAt, DAY);
    const next = await publish(shown);
    assert.equal((await read(next, eva)).copiedAt, DAY);
    assert.deepEqual(await keptOn(next), [
      { kind: "copy", kept: { asOf: DAY } },
    ]);
  });

  await t.test(
    "what is read from a copy of a copy has the first copy's day",
    async () => {
      const projects = await table(
        "Projects",
        definition("Projects", "project", [
          "key: no, label: Project, type: text",
        ]),
      );
      await add(projects, [{ no: "A1" }]);
      const hours = await table(
        "Hours",
        definition("Hours", "entry", [
          "key: what, label: What, type: text",
          "key: phone, label: Phone, type: text",
          "key: n, label: Hours, type: number",
          `key: ord, label: Project, type: link, table: ws/${projects}`,
        ]),
      );
      await add(hours, [
        { what: "One", phone: "555-1001", n: 4, ord: "A1" },
        { what: "Two", phone: "555-1002", n: 3, ord: "A1" },
      ]);
      const sourceAnswers = [{ source: projects, answer: "show" }];
      const first = await publish(hours, { rows: "copy", sourceAnswers });
      await backdate(first);
      await takeOut(first);
      const second = await publish(first, { sourceAnswers });
      await takeOut(second);
      // One table looks a value up in that copy, one adds its numbers up.
      const visits = await table(
        "Visits",
        definition("Visits", "visit", [
          "key: no, label: Visit, type: text",
          `key: entry, label: Entry, type: link, table: ws/${second}`,
          "key: phone, label: Phone, type: lookup, via: entry, column: phone",
        ]),
      );
      await add(visits, [{ no: "V1", entry: "One" }]);
      await w.save(
        author,
        projects,
        (await text(projects)).replace(
          "views:",
          `  - { key: total, label: Total, type: rollup, table: ws/${second}, link: ord, column: n, agg: sum }\nviews:`,
        ),
      );
      for (const [id, kind, key, value] of [
        [visits, "source", "phone", "555-1001"],
        [projects, "numbers", "total", 7],
      ]) {
        const shown = await publish(id, {
          rows: "move",
          sourceAnswers: [{ source: second, answer: "show" }],
        });
        const { rows, linkedColumns } = await read(shown, eva);
        assert.equal(rows[0].cells[key], value, kind);
        assert.equal(linkedColumns[key].asOf, DAY, kind);
        assert.equal(
          (await keptOn(shown)).find((one) => one.kind === kind).kept.asOf,
          DAY,
        );
      }
    },
  );

  // A table shown in another one that is itself only a fixed copy. Reverts, in table-publishing.mjs:
  //   1. no `|| [...found.tables].some(...)` in `missing` (`questions`): "behind a fixed copy" and
  //      "a total of what" fail, `show` is offered and would bring today's 1450 and 2900 to Public;
  //      `!missing` for `!(missing && held)`: "a live table in between" fails, `publish` is gone;
  //      `() => true` in that `some`: it fails once the published suppliers are linked, `show` is
  //      gone; `openToAll` for `publishedNow` at `behind` (`questions`): it fails at the second
  //      `closed()`, the draft counts; no `...behind` in `whileOpen`: it fails as the request
  //      is approved after the suppliers left Public;
  //   2. `tables.add(node.documentId)` at the top of `strays`: "its own formula" fails, `show` is
  //      not offered;
  //   3. no `...valuesOfDay(read)` in `questions`: "its own formula" fails at the plan's day and at
  //      the words; no `...day` in `requested`: it fails at the reviewer's day;
  //   4. `own?.row_count ?? 0` for `rowsIn(tx, target.storeId)` in `questions`: it fails at 0 rows;
  //   5. no `offerOneDay([asking.asked])` in `plan`: "totals of different days" fails at the plan;
  //      no `offerOneDay(taking.map(...))` in `submitted`: it fails as the request is accepted;
  //   6. no `days` in the `entry` of `takeTable`, or `null` for `entry.days` in `requested`: "the
  //      reviewer still reads the day" fails, as the copies that had it are gone.
  /** `{ id, answers }` of a new table whose one column shows `column` of `copy`. */
  const visiting = async (copy, entry, column) => {
    const id = await table(
      "Visits",
      definition("Visits", "visit", [
        "key: no, label: Visit, type: text",
        `key: entry, label: Entry, type: link, table: ws/${copy}`,
        `key: shown, label: Shown, type: lookup, via: entry, column: ${column}`,
      ]),
    );
    await add(id, [{ no: "V1", entry }]);
    return id;
  };
  /**
   * Orders, in a team folder as a fixed copy that holds nothing of its suppliers. They were left
   * out as it was published, and then it was published again in that folder, without answers: no
   * answer says any more that they are left out. The case of that answer itself is below.
   */
  const orphanedCopy = async () => {
    const { suppliers, orders } = await world();
    const copy = await publish(orders, {
      rows: "copy",
      sourceAnswers: [{ source: suppliers, answer: "leave-out" }],
    });
    await takeOut(copy);
    return { suppliers, copy };
  };
  const notShown = async (id, copy) => {
    assert.deepEqual(await answersOf(id), { [copy]: ["leave-out"] });
    for (const answer of ["show", "publish"])
      refused(
        await submit(id, { sourceAnswers: [{ source: copy, answer }] }),
        "answer-not-offered",
        [copy, "which a fixed copy behind Orders does not hold in full"],
      );
    assert.deepEqual(await copiesIn([id]), []);
    return publish(id, {
      rows: "move",
      sourceAnswers: [{ source: copy, answer: "leave-out" }],
    });
  };

  await t.test(
    "what is worked out behind a fixed copy from a table it left out is not shown",
    async () => {
      const { copy } = await orphanedCopy();
      for (const [column, today] of [
        ["rate", "1450"],
        ["cost", "2900"],
      ]) {
        const visits = await visiting(copy, "A1", column);
        // Its author may read the suppliers, and so sees today's value.
        assert.equal((await cells(visits))[0].shown, Number(today));
        const shown = await notShown(visits, copy);
        const { body } = await page(shown, eva);
        assert.ok(!said(body).includes(today), body);
        const { rows } = await w.db.query(
          "SELECT r.cells::text AS cells FROM table_rows r JOIN table_stores s ON s.id=r.store_id WHERE s.shown_in=$1",
          [shown],
        );
        assert.ok(!rows.some(({ cells: kept }) => kept.includes(today)));
      }
    },
  );

  await t.test("a total of what that copy left out is not shown", async () => {
    const { suppliers, copy } = await orphanedCopy();
    await w.save(
      author,
      suppliers,
      (await text(suppliers)).replace(
        "views:",
        `  - { key: total, label: Total, type: rollup, table: ws/${copy}, link: sup, column: cost, agg: sum }\nviews:`,
      ),
    );
    assert.equal(
      (await cells(suppliers)).find(({ name }) => name === "North").total,
      2900,
    );
    const shown = await notShown(suppliers, copy);
    const { body } = await page(shown, eva);
    assert.ok(!said(body).includes("2900"), body);
    assert.deepEqual(
      (await copiesIn([shown])).filter(({ kind }) => kind === "numbers"),
      [],
    );
  });

  // The copy only moved here, so its publication with the answers is still the current one. Revert,
  // in `follow` (table-links.mjs): delete the line `if (leftOut(node, column)) return null;`. The
  // suppliers are then read as they are today, and the author's value is 1450. The two cases above
  // stay green with it, as their copy has no answers.
  await t.test(
    "what a fixed copy's own answer leaves out is hidden behind it, from its author too",
    async () => {
      const { suppliers, orders } = await world();
      const copy = await publish(orders, {
        rows: "copy",
        sourceAnswers: [{ source: suppliers, answer: "leave-out" }],
      });
      const answeredNow = async () =>
        (
          await w.db.query(
            `SELECT a.answers->'sources' AS sources
               FROM documents d JOIN publications p ON p.id=d.publication_id
               JOIN table_publication_answers a ON a.proposal_id=p.proposal_id
              WHERE d.id=$1`,
            [copy],
          )
        ).rows;
      const leftOut = [{ sources: { [suppliers]: "leave-out" } }];
      assert.deepEqual(await answeredNow(), leftOut);
      await moveOut(copy);
      assert.deepEqual(await answeredNow(), leftOut);

      /** `show` is refused and takes nothing; then `id` is published without it. */
      const withoutIt = async (id, today) => {
        assert.deepEqual(await answersOf(id), {
          [copy]: ["leave-out", "publish"],
        });
        refused(
          await submit(id, {
            sourceAnswers: [{ source: copy, answer: "show" }],
          }),
          "answer-not-offered",
          [copy, "which the new readers cannot open"],
        );
        assert.deepEqual(await copiesIn([id]), []);
        const shown = await publish(id, {
          rows: "move",
          sourceAnswers: [{ source: copy, answer: "leave-out" }],
        });
        const res = await page(shown, eva);
        assert.ok(ok(res).rows.length > 0, res.body);
        assert.ok(!said(res.body).includes(today), res.body);
        // Its own rows, which moved there, and whatever was copied for it.
        const { rows } = await w.db.query(
          "SELECT r.cells::text AS cells FROM table_rows r JOIN table_stores s ON s.id=r.store_id WHERE $1 IN (s.document_id, s.shown_in)",
          [shown],
        );
        assert.ok(rows.length > 0);
        for (const { cells: kept } of rows)
          assert.ok(!said(kept).includes(today), kept);
      };

      // A looked-up column of the copy, and a formula made from it.
      for (const [column, today] of [
        ["rate", "1450"],
        ["cost", "2900"],
      ]) {
        const visits = await visiting(copy, "A1", column);
        assert.deepEqual((await cells(visits))[0].shown, HIDDEN_SOURCE, column);
        // Sent along, the copy is asked about its suppliers itself. Without that answer nothing is
        // sent, neither of the two.
        refused(
          await submit(visits, {
            sourceAnswers: [{ source: copy, answer: "publish" }],
          }),
          "answer-missing",
          ["which this fixed copy does not hold", "leave them out", suppliers],
        );
        const { rows: sent } = await w.db.query(
          "SELECT id FROM proposals WHERE submitted_document_id=ANY($1) AND status='submitted'",
          [[visits, copy]],
        );
        assert.deepEqual(sent, []);
        await withoutIt(visits, today);
      }

      // A total over that formula.
      await w.save(
        author,
        suppliers,
        (await text(suppliers)).replace(
          "views:",
          `  - { key: total, label: Total, type: rollup, table: ws/${copy}, link: sup, column: cost, agg: sum }\nviews:`,
        ),
      );
      assert.deepEqual(
        (await cells(suppliers)).find(({ name }) => name === "North").total,
        HIDDEN_SOURCE,
      );
      await withoutIt(suppliers, "2900");
    },
  );

  await t.test(
    "its own formula is shown from the copy's cells, with the copy's day and counts",
    async () => {
      const items = await table(
        "Items",
        definition("Items", "item", [
          "key: name, label: Name, type: text",
          "key: phone, label: Phone, type: text",
          "key: n, label: N, type: number",
          'key: twice, label: Twice, type: formula, formula: "{n} * 2"',
        ]),
      );
      const [one] = await add(items, [
        { name: "One", n: 4 },
        { name: "Two", n: 5 },
      ]);
      const copy = await publish(items, { rows: "copy" });
      await backdate(copy);
      ok(await change(items, one, { n: 50 }));
      await add(items, [{ name: "Three", n: 6 }]);
      await takeOut(copy);
      const visits = await visiting(copy, "One", "twice");
      const [source] = (await planOf(visits)).sources;
      assert.deepEqual(
        [source.asOf, source.usedRows, source.rowCount, source.answers],
        // The copy is its author's own shared table now, so it can also be sent again itself.
        [DAY, 1, 2, ["show", "leave-out", "publish"]],
      );
      refused(await submit(visits), "answer-missing", [
        `show them as in the fixed copy of ${DAY.slice(0, 10)}`,
      ]);
      const proposal = ok(
        await submit(visits, {
          rows: "move",
          sourceAnswers: [{ source: copy, answer: "show" }],
        }),
        201,
      );
      const reviewed = ok(
        await send(author, "GET", `/api/v1/proposals/${proposal.id}/table`),
      ).table.sources;
      assert.deepEqual(
        reviewed.map(({ documentId, asOf, rowCount }) => [
          documentId,
          asOf,
          rowCount,
        ]),
        [[copy, DAY, 1]],
      );
      await approve(proposal);
      const shown = await publishedAs(visits);
      assert.deepEqual(
        (await keptOn(shown)).map(({ kind, kept }) => [kind, kept.asOf]),
        [["source", DAY]],
      );
      assert.equal((await cells(shown, eva))[0].shown, 8);
    },
  );

  await t.test(
    "through a live table in between, only the published table itself can be behind a copy",
    async () => {
      const tripsOn = async (copy, column = "rate") => {
        const visits = await visiting(copy, "A1", column);
        const trips = await table(
          "Trips",
          definition("Trips", "trip", [
            "key: no, label: Trip, type: text",
            `key: visit, label: Visit, type: link, table: ws/${visits}`,
            "key: fee, label: Fee, type: lookup, via: visit, column: shown",
          ]),
        );
        await add(trips, [{ no: "T1", visit: "V1" }]);
        return {
          trips,
          visits,
          show: { sourceAnswers: [{ source: visits, answer: "show" }] },
        };
      };
      const { suppliers, copy } = await orphanedCopy();
      const { trips, visits, show } = await tripsOn(copy);
      const closed = async () => {
        assert.deepEqual(await answersOf(trips), {
          [visits]: ["leave-out", "publish"],
        });
        refused(await submit(trips, show), "answer-not-offered", [
          "which a fixed copy behind Visits does not hold in full",
        ]);
      };
      await closed();
      // The copy links to their draft, which may hold what nobody published.
      await publish(suppliers, { rows: "move" });
      await closed();

      // Linked to the published table itself, which nobody is asked about.
      const draft = await table("Suppliers", suppliersText());
      await add(draft, [{ name: "North", rate: 1450 }]);
      const source = await publish(draft, { rows: "move" });
      const orders = await table("Orders", ordersText(source));
      await add(orders, [{ no: "A1", days: 2, sup: "North" }]);
      const open = await publish(orders, { rows: "copy" });
      await takeOut(open);
      const first = await tripsOn(open);
      assert.deepEqual(await answersOf(first.trips), {
        [first.visits]: ["show", "leave-out", "publish"],
      });
      const shown = await publish(first.trips, { rows: "move", ...first.show });
      assert.equal((await cells(shown, eva))[0].fee, 1450);

      // What the copy does hold is of its day, beside the live names of the visits.
      // It is not in Public, so it is no version published now: without that
      // question in `publishedValues` `show` is offered here.
      await backdate(open);
      const mixed = await tripsOn(open, "days");
      assert.deepEqual(await answersOf(mixed.trips), {
        [mixed.visits]: ["leave-out", "publish"],
      });
      refused(await submit(mixed.trips, mixed.show), "answer-not-offered", [
        `those values are of different days (Visit as of today and Fee as of ${DAY.slice(0, 10)}), so they cannot be shown as a whole`,
      ]);
      assert.deepEqual(await copiesIn([mixed.trips]), []);

      // It left Public while a request waited: nothing of it goes there.
      const second = await tripsOn(open);
      const proposal = ok(
        await submit(second.trips, { rows: "move", ...second.show }),
        201,
      );
      await moveOut(source);
      refused(await w.approve(erin, proposal), "source-left-public", [
        "has to be sent again",
      ]);
      assert.equal(await publishedAs(second.trips), null);
      assert.deepEqual(await answersOf(second.trips), {
        [second.visits]: ["leave-out", "publish"],
      });
    },
  );

  await t.test("totals of different days are not shown together", async () => {
    const projects = await table(
      "Projects",
      definition("Projects", "project", [
        "key: no, label: Project, type: text",
      ]),
    );
    await add(projects, [{ no: "A1" }]);
    const entries = async (title) => {
      const id = await table(
        title,
        definition(title, "entry", [
          "key: what, label: What, type: text",
          "key: n, label: Hours, type: number",
          `key: ord, label: Project, type: link, table: ws/${projects}`,
        ]),
      );
      await add(id, [{ what: "One", n: 4, ord: "A1" }]);
      return id;
    };
    const live = await entries("Hours");
    const copy = await publish(await entries("Plans"), {
      rows: "copy",
      sourceAnswers: [{ source: projects, answer: "show" }],
    });
    await backdate(copy);
    await takeOut(copy);
    const sum = (key, id) =>
      `  - { key: ${key}, label: ${key}, type: rollup, table: ws/${id}, link: ord, column: n, agg: sum }\n`;
    await w.save(
      author,
      projects,
      (await text(projects)).replace(
        "views:",
        `${sum("worked", live)}${sum("planned", copy)}views:`,
      ),
    );
    assert.deepEqual(await answersOf(projects), {
      [live]: ["leave-out", "publish"],
      [copy]: ["leave-out", "publish"],
    });
    const answer = (name) =>
      [live, copy].map((source) => ({ source, answer: name }));
    refused(
      await submit(projects, { sourceAnswers: answer("show") }),
      "answer-not-offered",
      [
        "its totals are of different days (",
        "so they cannot be shown together",
      ],
    );
    assert.deepEqual(await copiesIn([projects]), []);
    const shown = await publish(projects, {
      rows: "move",
      sourceAnswers: answer("leave-out"),
    });
    assert.deepEqual(await keptOn(shown), []);
  });

  await t.test(
    "the reviewer still reads the day when the request was taken back",
    async () => {
      const items = await table("Dated items", suppliersText("Dated items"));
      await add(items, [{ name: "North", phone: "555-1001" }]);
      const copy = await publish(items, { rows: "copy" });
      await backdate(copy);
      await takeOut(copy);
      const visits = await visiting(copy, "North", "phone");
      const proposal = ok(
        await submit(visits, {
          rows: "move",
          sourceAnswers: [{ source: copy, answer: "show" }],
        }),
        201,
      );
      const days = async () =>
        ok(
          await send(author, "GET", `/api/v1/proposals/${proposal.id}/table`),
        ).table.sources.map(({ documentId, asOf }) => [documentId, asOf]);
      assert.deepEqual(await days(), [[copy, DAY]]);
      const { etag } = (
        await send(author, "GET", `/api/v1/proposals/${proposal.id}`)
      ).headers;
      ok(
        await send(
          author,
          "POST",
          `/api/v1/proposals/${proposal.id}/decision`,
          { decision: "withdraw", comment: "" },
          { "If-Match": etag },
        ),
      );
      assert.deepEqual(await copiesIn([visits]), []);
      assert.deepEqual(await days(), [[copy, DAY]]);
    },
  );

  // Reverts, in the table-copy-day migration: `=` for `IS NOT DISTINCT FROM` lets `{}` in;
  // without `shown_columns - 'asOf' = '{}'::jsonb` another key beside the day gets in; without
  // the line of `jsonb_typeof(shown_columns->'asOf')` a day that is no text does; without
  // `AND shown_columns IS NOT NULL` in the last branch the other two kinds lose theirs.
  await t.test("the database keeps nothing but a day on a copy", async () => {
    const { orders, show } = await summed();
    const shown = await publish(orders, { rows: "copy", sourceAnswers: show });
    const set = (kind, value) =>
      w.db.query(
        "UPDATE table_stores SET shown_columns=$3::jsonb WHERE shown_in=$1 AND kind=$2",
        [shown, kind, value],
      );
    for (const [kind, value, constraint = "table_stores_owner_check"] of [
      ["copy", "{}"],
      ["copy", '{"title":"x"}'],
      ["copy", `{"asOf":"${DAY}","title":"x"}`],
      ["copy", '{"asOf":5}'],
      ["copy", '{"asOf":null}'],
      ["copy", '{"asOf":{}}'],
      // No object at all: two checks refuse it, whichever speaks first.
      ["copy", "null", null],
      ["copy", "[]", null],
      ["copy", `"${DAY}"`, null],
      ["source", null],
      ["numbers", null],
    ])
      await assert.rejects(
        set(kind, value),
        (error) =>
          error.code === "23514" &&
          (constraint === null || error.constraint === constraint),
        `${kind}: ${value}`,
      );
    assert.equal((await set("copy", `{"asOf":"${DAY}"}`)).rowCount, 1);
    assert.equal((await read(shown, eva)).copiedAt, DAY);
    assert.equal((await set("copy", null)).rowCount, 1);
  });

  // DG-593: what a table in Public shows can come from a table further away. Orders show a value
  // of firms, and firms look it up in regions: a row deleted in regions leaves Public too, through
  // the origins kept under the copy of firms (migration 187).
  // Reverts, each alone:
  //   1. in copySource (table-publishing.mjs) no `await addOrigins(tx, storeId, behind)`: every
  //      case fails whose name says deleted, erased, Trash, for good, waited or dump;
  //   2. in `through` of behindCells (table-links.mjs) no `...more[i]`: "three tables away" and
  //      "in a circle" fail;
  //   3. in copyNumbers the same as 1: "the row with the largest value" fails;
  //   4. in migration 187 `cp.source_document_id IS NOT NULL` for `cp.kind IN ('source', 'numbers')`:
  //      in empty_copied_cells every case fails, in erase_table_rows each "erased" one, and in
  //      reapply_table_erasures "a receipt alone";
  //   5. the same in holdsOrigins (table-rows.mjs): every "deleted" case fails, and the preview of
  //      an erase counts the origins as links.
  const FAR = "Farword";
  const STAYS = "Stayword";
  /** Every table `id` asks about, shown. */
  const showAll = async (id) => ({
    sourceAnswers: (await planOf(id)).sources.map(({ documentId }) => ({
      source: documentId,
      answer: "show",
    })),
  });
  const withColumns = async (id, ...columns) =>
    w.save(
      author,
      id,
      (await text(id)).replace(
        "views:",
        `${columns.map((column) => `  - { ${column} }\n`).join("")}views:`,
      ),
    );
  /** Orders that show the word of their firm. */
  const firmOrders = (title, firms) =>
    definition(title, "order", [
      "key: no, label: Order, type: text",
      `key: firm, label: Firm, type: link, table: ws/${firms}`,
      "key: word, label: Word, type: lookup, via: firm, column: word",
    ]);
  /**
   * Regions have a word, firms show their region's and orders their firm's;
   * with `deep` visits show their order's. The first row of each leads to
   * `FAR`, the second to `STAYS`. `top` is the table to publish.
   */
  const inLine = async (title, { deep = false } = {}) => {
    const regions = await table(
      `${title} regions`,
      definition(`${title} regions`, "region", [
        "key: name, label: Name, type: text",
        "key: word, label: Word, type: text",
      ]),
    );
    const [region] = await add(regions, [
      { name: "Alps", word: FAR },
      { name: "Sea", word: STAYS },
    ]);
    const firms = await table(
      `${title} firms`,
      definition(`${title} firms`, "firm", [
        "key: name, label: Name, type: text",
        `key: region, label: Region, type: link, table: ws/${regions}`,
        "key: word, label: Word, type: lookup, via: region, column: word",
      ]),
    );
    const [firm] = await add(firms, [
      { name: "North", region: "Alps" },
      { name: "South", region: "Sea" },
    ]);
    const orders = await table(
      `${title} orders`,
      firmOrders(`${title} orders`, firms),
    );
    const [first, second] = await add(orders, [
      { no: "A1", firm: "North" },
      { no: "A2", firm: "South" },
    ]);
    const made = { regions, region, firms, firm, orders, first, second };
    if (!deep) return { ...made, top: orders };
    const visits = await table(
      `${title} visits`,
      definition(`${title} visits`, "visit", [
        "key: no, label: Visit, type: text",
        `key: order, label: Order, type: link, table: ws/${orders}`,
        "key: word, label: Word, type: lookup, via: order, column: word",
      ]),
    );
    await add(visits, [
      { no: "V1", order: "A1" },
      { no: "V2", order: "A2" },
    ]);
    return { ...made, visits, top: visits };
  };
  /**
   * The same in a circle: a region shows the word of the firm that leads it,
   * and a firm its region's. North reaches the word of South through the Alps.
   */
  const inCircle = async (title) => {
    const regions = await table(
      `${title} regions`,
      definition(`${title} regions`, "region", [
        "key: name, label: Name, type: text",
      ]),
    );
    const firms = await table(
      `${title} firms`,
      definition(`${title} firms`, "firm", [
        "key: name, label: Name, type: text",
        "key: motto, label: Motto, type: text",
        `key: region, label: Region, type: link, table: ws/${regions}`,
      ]),
    );
    await withColumns(
      regions,
      `key: chief, label: Chief, type: link, table: ws/${firms}`,
      "key: word, label: Word, type: lookup, via: chief, column: motto",
    );
    await withColumns(
      firms,
      "key: word, label: Word, type: lookup, via: region, column: word",
    );
    const [south] = await add(firms, [
      { name: "South", motto: FAR },
      { name: "East", motto: STAYS },
    ]);
    await add(regions, [
      { name: "Alps", chief: "South" },
      { name: "Sea", chief: "East" },
    ]);
    await add(firms, [
      { name: "North", region: "Alps" },
      { name: "West", region: "Sea" },
    ]);
    const top = await table(
      `${title} orders`,
      definition(`${title} orders`, "order", [
        "key: no, label: Order, type: text",
        `key: firm, label: Firm, type: link, table: ws/${firms}`,
        "key: word, label: Word, type: lookup, via: firm, column: word",
      ]),
    );
    await add(top, [
      { no: "A1", firm: "North" },
      { no: "A2", firm: "West" },
    ]);
    // The row with the word, named as in `inLine`.
    return { regions: firms, region: south, top };
  };
  const eraseRow = async (id, rowId, more = {}) =>
    ok(
      await send(author, "POST", `${rowsPath(id)}/erase`, {
        rows: [{ rowId }],
        ...more,
      }),
    );
  /** Whether `word` is in a cell of a copy shown in `id`. */
  const inCopies = async (id, word) =>
    (
      await w.db.query(
        "SELECT 1 FROM table_rows r JOIN table_stores s ON s.id=r.store_id WHERE s.shown_in=$1 AND strpos(r.cells::text, $2) > 0",
        [id, word],
      )
    ).rowCount > 0;
  /** `FAR` is in Public and in its copies, or in neither; the other word always stays. */
  const holds = async (shown, far) => {
    const res = await page(shown, eva);
    ok(res);
    assert.deepEqual(
      {
        read: res.body.includes(FAR),
        kept: await inCopies(shown, FAR),
        other: [res.body.includes(STAYS), await inCopies(shown, STAYS)],
      },
      { read: far, kept: far, other: [true, true] },
    );
  };
  const copiesOf = async (id) =>
    (
      await w.db.query(
        "SELECT id, kind, shown_columns AS kept FROM table_stores WHERE shown_in=$1 AND kind<>'table' ORDER BY id",
        [id],
      )
    ).rows;
  const originsIn = async (id) =>
    (
      await w.db.query(
        "SELECT count(*)::int AS n FROM table_links l JOIN table_stores s ON s.id=l.store_id WHERE s.shown_in=$1 AND s.kind IN ('source','numbers')",
        [id],
      )
    ).rows[0].n;

  for (const [where, make] of [
    ["two tables away", (title) => inLine(title)],
    ["three tables away", (title) => inLine(title, { deep: true })],
    ["reached in a circle", inCircle],
  ])
    for (const how of ["deleted", "erased"])
      await t.test(
        `a value ${where} leaves Public when its row is ${how}`,
        async () => {
          const { regions, region, top } = await make(`${where} ${how}`);
          const shown = await publish(top, await showAll(top));
          await holds(shown, true);
          assert.ok((await originsIn(shown)) > 0);
          // One row links to it. What a copy was worked out with is no link.
          assert.equal(
            (await eraseRow(regions, region, { dryRun: true })).counts.links,
            1,
          );
          await holds(shown, true);
          if (how === "deleted")
            assert.equal((await removeRow(regions, region)).linked, 1);
          else {
            assert.equal((await eraseRow(regions, region)).erased, 1);
            const { rowCount } = await w.db.query(
              "SELECT 1 FROM table_erasures WHERE store_id=$1 AND row_id=$2",
              [await ownStore(regions), region],
            );
            assert.equal(rowCount, 1, "the receipt");
          }
          await holds(shown, false);
        },
      );

  /** A firm that adds up its two orders of 41 and 7 days; `most` is the order of 41. */
  const withEnds = async (title) => {
    const firms = await table(
      `${title} firms`,
      definition(`${title} firms`, "firm", [
        "key: name, label: Name, type: text",
      ]),
    );
    const [firm] = await add(firms, [{ name: "North" }]);
    const orders = await table(
      `${title} orders`,
      definition(`${title} orders`, "order", [
        "key: no, label: Order, type: text",
        "key: days, label: Days, type: number",
        `key: firm, label: Firm, type: link, table: ws/${firms}`,
      ]),
    );
    const [most] = await add(orders, [
      { no: "A1", days: 41, firm: "North" },
      { no: "A2", days: 7, firm: "North" },
    ]);
    await withColumns(
      firms,
      ...["largest", "smallest", "sum"].map(
        (agg) =>
          `key: ${agg}, label: ${agg}, type: rollup, table: ws/${orders}, link: firm, column: days, agg: ${agg}`,
      ),
    );
    return { firms, firm, orders, most };
  };
  await t.test(
    "the row with the largest value is deleted: that value leaves Public, a sum stays",
    async () => {
      const { firms, orders, most } = await withEnds("Ends");
      const shown = await publish(firms, await showAll(firms));
      const row = async () => (await cells(shown, eva))[0];
      assert.deepEqual(await row(), {
        name: "North",
        largest: 41,
        smallest: 7,
        sum: 48,
      });
      await removeRow(orders, most);
      assert.deepEqual(await row(), { name: "North", smallest: 7, sum: 48 });
      assert.deepEqual(
        (await copied(shown, "numbers")).map((one) => one.cells),
        [{ smallest: 7, sum: 48 }],
      );
    },
  );

  for (const [how, forGood] of [
    ["in the Trash", false],
    ["deleted for good", true],
  ])
    await t.test(
      `a value two tables away leaves Public while the table between is ${how}`,
      async () => {
        const { regions, region, firms, orders } = await inLine(
          `Between ${how}`,
        );
        const shown = await publish(orders, await showAll(orders));
        await (forGood ? lost(firms) : gone(firms, false));
        await holds(shown, true);
        await removeRow(regions, region);
        await holds(shown, false);
      },
    );

  // Revert, in `through` of behindCells (table-links.mjs): only `...more[i]`, without the linked
  // row itself. Nothing else names the firm, whose row is in no copy.
  await t.test(
    "a row on the way is deleted and the last one stays: the value leaves Public",
    async () => {
      const { regions, firms, firm, visits } = await inLine("On the way", {
        deep: true,
      });
      const shown = await publish(visits, await showAll(visits));
      await holds(shown, true);
      await removeRow(firms, firm);
      await holds(shown, false);
      assert.equal((await cells(regions)).length, 2);
    },
  );

  await t.test(
    "a row brought back is in Public again only with the next publication",
    async () => {
      const { regions, region, orders } = await inLine("Back");
      const publishNow = async () =>
        publish(orders, { rows: "copy", ...(await showAll(orders)) });
      const shown = await publishNow();
      await removeRow(regions, region);
      await holds(shown, false);
      await undeleted(regions, region);
      await holds(shown, false);
      assert.equal(await publishNow(), shown);
      await holds(shown, true);
    },
  );

  await t.test(
    "a row deleted while the request waited is not in what is approved",
    async () => {
      const { regions, region, orders } = await inLine("Waited");
      const proposal = ok(await submit(orders, await showAll(orders)), 201);
      assert.equal(await inCopies(orders, FAR), true);
      await removeRow(regions, region);
      assert.equal(await inCopies(orders, FAR), false);
      await approve(proposal);
      await holds(await publishedAs(orders), false);
    },
  );

  // A request sent before the update has copies without origins. It is approved as it is: what it
  // shows was seen and sent. What it shows from further away stays until the next publication.
  await t.test(
    "a request from before the origins were kept is published as it was sent",
    async () => {
      const { regions, region, orders } = await inLine("Before the update");
      const answers = async () => ({
        rows: "copy",
        ...(await showAll(orders)),
      });
      const proposal = ok(await submit(orders, await answers()), 201);
      await w.db.query(
        "DELETE FROM table_links l USING table_stores s WHERE s.id=l.store_id AND s.shown_in=$1 AND s.kind='source'",
        [orders],
      );
      await w.db.query(
        "UPDATE table_stores SET shown_columns=shown_columns - 'originStores' WHERE shown_in=$1 AND kind='source'",
        [orders],
      );
      await approve(proposal);
      const shown = await publishedAs(orders);
      await holds(shown, true);
      await removeRow(regions, region);
      await holds(shown, true);
      assert.equal(await publish(orders, await answers()), shown);
      await holds(shown, false);
    },
  );

  // Revert: `...sources.held` left out of the `hold` in `submitted`.
  await t.test("a request waits for a delete two tables away", async (s) => {
    const { regions, orders } = await inLine("Held");
    const answers = await showAll(orders);
    const gate = await holding(
      s,
      "SELECT id FROM table_stores WHERE id=$1 FOR NO KEY UPDATE",
      [await ownStore(regions)],
    );
    const sending = submit(orders, answers);
    sending.catch(() => {});
    let waits = null;
    try {
      waits = await waiterOf(gate.pid);
    } finally {
      await gate.end();
      await Promise.allSettled([sending]);
    }
    ok(await sending, 201);
    assert.notEqual(waits, null, "the request waits for the far table");
  });

  /**
   * What `sending` is answered when another transaction holds the rows of `tables`, and runs
   * `meanwhile` and commits only once the request has asked its questions and waits at its `hold`.
   * Asked of the database itself, so the commit comes long before the two seconds a lock may take.
   */
  const whileItWaits = async (s, tables, sending, meanwhile) => {
    const gate = await holding(
      s,
      "SELECT id FROM table_stores WHERE id=ANY($1::uuid[]) ORDER BY id FOR NO KEY UPDATE",
      [await Promise.all(tables.map(ownStore))],
    );
    const asked = sending();
    asked.catch(() => {});
    let at = null;
    try {
      const waits = await waiterOf(gate.pid);
      if (waits !== null) {
        const { rows } = await w.db.query(
          "SELECT query FROM pg_stat_activity WHERE pid=$1",
          [waits],
        );
        at = rows[0].query;
        await meanwhile(gate.run);
      }
    } finally {
      await gate.end();
      await Promise.allSettled([asked]);
    }
    // The statement of `hold`, which comes after all questions.
    assert.match(
      at ?? "nothing waited",
      /^SELECT id, change_seq FROM table_stores/,
    );
    return asked;
  };
  /** As a delete does it: no copy names the row yet. */
  const rowGoes = (run, store, rowId) =>
    run(
      "WITH gone AS (DELETE FROM table_rows WHERE store_id=$1 AND id=$2 RETURNING id) UPDATE table_stores SET row_count=row_count-(SELECT count(*) FROM gone) WHERE id=$1",
      [store, rowId],
    );
  const answerComes = async (run, store, given) => {
    const rowId = randomUUID();
    await run(
      "INSERT INTO table_rows(store_id,id,position,cells,created_by,updated_by,private_answer) VALUES ($1,$2,5000,$3::jsonb,$4,$4,true)",
      [store, rowId, JSON.stringify(given), author.actor.id],
    );
    await run("UPDATE table_stores SET row_count=row_count+1 WHERE id=$1", [
      store,
    ]);
    return rowId;
  };
  const linkComes = (run, store, rowId, target, targetId) =>
    run(
      "INSERT INTO table_links(store_id,row_id,column_key,target_store_id,target_row_id) VALUES ($1,$2,'firm',$3,$4)",
      [store, rowId, target, targetId],
    );
  /** Whether a copy shown in `id` names the row `rowId` as one it was worked out with. */
  const named = async (id, rowId) =>
    (
      await w.db.query(
        "SELECT 1 FROM table_links l JOIN table_stores s ON s.id=l.store_id WHERE s.shown_in=$1 AND s.kind IN ('source','numbers') AND l.target_row_id=$2",
        [id, rowId],
      )
    ).rowCount > 0;

  // Revert, for both: `...sources.held` left out of the `hold` in `submitted`. Nothing waits then,
  // and the request copies a row that is being deleted.
  await t.test(
    "a row two tables away is deleted while the request waits: its value is in no copy",
    async (s) => {
      const { regions, region, orders } = await inLine("Gate");
      const answers = await showAll(orders);
      const far = await ownStore(regions);
      const res = await whileItWaits(
        s,
        [regions],
        () => submit(orders, answers),
        (run) => rowGoes(run, far, region),
      );
      const proposal = ok(res, 201);
      assert.equal(await inCopies(orders, FAR), false);
      assert.equal(await inCopies(orders, STAYS), true);
      assert.equal(await named(orders, region), false);
      await approve(proposal);
      await holds(await publishedAs(orders), false);
    },
  );

  await t.test(
    "the same for a workbook: its value is in no copy of any table",
    async (s) => {
      const { regions, region, firms } = await inLine("Gate book");
      const book = await workbook("Gate book", {
        one: firmOrders("Gate one", firms),
        two: firmOrders("Gate two", firms),
      });
      const both = [book.one, book.two];
      for (const id of both)
        await add(id, [
          { no: "B1", firm: "North" },
          { no: "B2", firm: "South" },
        ]);
      const answers = await showAll(book.id);
      const far = await ownStore(regions);
      const res = await whileItWaits(
        s,
        [regions],
        () => submit(book.id, answers),
        (run) => rowGoes(run, far, region),
      );
      const proposal = ok(res, 201);
      for (const id of both) {
        assert.equal(await inCopies(id, FAR), false);
        assert.equal(await inCopies(id, STAYS), true);
        assert.equal(await named(id, region), false);
      }
      await approve(proposal);
      for (const id of both) await holds(await publishedAs(id), false);
    },
  );

  // Revert, in takeTable: no second `usedRows` (`one.used` as it was asked about). The copy then
  // has the firm the order named before, and not the one it names now.
  await t.test(
    "another row is linked while the request waits: it is copied with its origins",
    async (s) => {
      const { regions, firms, firm, orders, second } =
        await inLine("Gate link");
      const [peak] = await add(regions, [{ name: "Peak", word: "Lateword" }]);
      const [east] = await add(firms, [{ name: "East", region: "Peak" }]);
      const answers = await showAll(orders);
      const [own, to] = [await ownStore(orders), await ownStore(firms)];
      const res = await whileItWaits(
        s,
        [orders, regions],
        () => submit(orders, answers),
        async (run) => {
          await run("DELETE FROM table_links WHERE store_id=$1 AND row_id=$2", [
            own,
            second,
          ]);
          await linkComes(run, own, second, to, east);
          await run(
            "UPDATE table_rows SET cells=jsonb_set(cells,'{firm}',$3::jsonb), version=version+1 WHERE store_id=$1 AND id=$2",
            [own, second, JSON.stringify([{ id: east }])],
          );
        },
      );
      const proposal = ok(res, 201);
      assert.deepEqual(
        (await copied(orders, "source")).map(({ id }) => id).sort(),
        [firm, east].sort(),
      );
      assert.equal(await inCopies(orders, "Lateword"), true);
      assert.equal(await inCopies(orders, STAYS), false);
      assert.equal(await named(orders, peak), true);
      await approve(proposal);
      const shown = await publishedAs(orders);
      assert.ok((await page(shown, eva)).body.includes("Lateword"));
      await removeRow(regions, peak);
      assert.ok(!(await page(shown, eva)).body.includes("Lateword"));
      assert.equal(await inCopies(shown, "Lateword"), false);
      assert.equal(await inCopies(shown, FAR), true);
    },
  );

  // Revert: no `privateAnswers` in takeTable. The request is taken, and refused only when it is
  // approved.
  await t.test(
    "a private answer comes to the sent table while the request waits: it is refused",
    async (s) => {
      const { regions, orders } = await inLine("Gate sent");
      const answers = { rows: "move", ...(await showAll(orders)) };
      const own = await ownStore(orders);
      const res = await whileItWaits(
        s,
        [orders, regions],
        () => submit(orders, answers),
        (run) => answerComes(run, own, { no: "Secretword" }),
      );
      refused(res, "holds-private-answers");
      assert.ok(!res.body.includes("Secretword"), res.body);
      assert.deepEqual(await copiesIn([orders]), []);
      assert.equal(await publishedAs(orders), null);
    },
  );

  // Revert, in the total of `viaSql` (table-rows.mjs): no `AND NOT x.private_answer`. The answer
  // is then the largest value, and in the sum. (The request does not ask about such an answer
  // again; only its value is kept out.)
  await t.test(
    "a private answer comes to a table that is read while the request waits: its value is in no copy",
    async (s) => {
      const { firms, firm, orders, most } = await withEnds("Gate read");
      const answers = await showAll(firms);
      const [from, to] = [await ownStore(orders), await ownStore(firms)];
      let secret;
      const res = await whileItWaits(
        s,
        [orders],
        () => submit(firms, answers),
        async (run) => {
          secret = await answerComes(run, from, {
            no: "Secretword",
            days: 90909,
            firm: [{ id: firm }],
          });
          await linkComes(run, from, secret, to, firm);
        },
      );
      const proposal = ok(res, 201);
      assert.deepEqual(
        (await copied(firms, "numbers")).map((one) => one.cells),
        [{ largest: 41, smallest: 7, sum: 48 }],
      );
      assert.equal(await named(firms, most), true);
      assert.equal(await named(firms, secret), false);
      await approve(proposal);
      const shown = await publishedAs(firms);
      for (const word of ["Secretword", "90909"]) {
        assert.equal(await inCopies(shown, word), false);
        assert.ok(!said((await page(shown, eva)).body).includes(word), word);
      }
    },
  );

  // Reverts, in `exposed`: no `addOrigins` there, and the word stays; `...stores.held` left out of
  // the `hold`, and the write waits for nothing.
  await t.test(
    "a row confirmed for Public leaves with a row two tables away as well",
    async (s) => {
      const { regions, firms, orders, second } = await inLine("Confirmed");
      const shown = await publish(orders, await showAll(orders));
      const [peak] = await add(regions, [{ name: "Peak", word: "Lateword" }]);
      await add(firms, [{ name: "East", region: "Peak" }]);
      const asking = await change(orders, second, { firm: "East" });
      assert.equal(asking.status, 409, asking.body);
      assert.equal(asking.json.code, "needs-confirmation");
      const { version } = (await read(orders)).rows.find(
        (row) => row.id === second,
      );
      const far = await ownStore(regions);
      const gate = await holding(
        s,
        "SELECT id FROM table_stores WHERE id=$1 FOR NO KEY UPDATE",
        [far],
      );
      const saving = send(author, "PATCH", rowsPath(orders), {
        rows: [{ rowId: second, version, cells: { firm: "East" } }],
        confirm: true,
      });
      saving.catch(() => {});
      let waits = null;
      try {
        waits = await waiterOf(gate.pid);
      } finally {
        await gate.end();
        await Promise.allSettled([saving]);
      }
      ok(await saving);
      assert.notEqual(waits, null, "the write waits for the far table");
      assert.ok((await page(shown, eva)).body.includes("Lateword"));
      assert.deepEqual(
        (await copiesOf(shown)).map(({ kept }) => kept.originStores),
        [[far]],
      );
      await removeRow(regions, peak);
      const { body } = await page(shown, eva);
      assert.ok(!body.includes("Lateword"), body);
      assert.equal(await inCopies(shown, "Lateword"), false);
      assert.ok(body.includes(FAR), "the other rows keep theirs");
    },
  );

  /** The lines of a dump of every table's rows. */
  const dumped = async () => {
    const lines = [];
    await w.store.read((tx) =>
      writeTableRowsDump(tx, {
        tenantId,
        takenAt: Date.now(),
        emit: (line) => {
          lines.push(line.trimEnd());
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
  const reapply = async () =>
    (
      await w.db.query("SELECT reapply_table_erasures($1)::int AS n", [
        tenantId,
      ])
    ).rows[0].n;
  // Revert for the deleted row, in applyTableRowsDump (restore-table-rows.mjs): `lost` filled for
  // `o.sourceDocumentId` only, as before.
  for (const [how, takeAway] of [
    ["deleted", removeRow],
    ["erased", eraseRow],
  ])
    await t.test(
      `a dump from before a row was ${how} does not bring its value back two tables away`,
      async () => {
        const { regions, region, orders } = await inLine(`Dump ${how}`);
        const shown = await publish(orders, {
          rows: "copy",
          ...(await showAll(orders)),
        });
        const before = await originsIn(shown);
        const copies = (await copiesOf(shown)).map(({ id }) => id);
        const lines = await dumped();
        const again = async () => {
          await w.db.query("SELECT drop_table_copies($1::uuid[])", [copies]);
          assert.deepEqual(await copiesOf(shown), []);
          const { skipped } = await restoreDump(lines, [shown]);
          assert.deepEqual(skipped, []);
          assert.deepEqual(
            (await copiesOf(shown)).map(({ id }) => id),
            copies,
          );
        };
        // Nothing gone yet: all of it comes back, the origins too.
        await again();
        await holds(shown, true);
        assert.equal(await originsIn(shown), before);
        await takeAway(regions, region);
        await holds(shown, false);
        await again();
        await holds(shown, false);
        assert.equal(await reapply(), 0, "nothing was left to erase again");
      },
    );

  await t.test(
    "a receipt alone empties the cells two tables away",
    async () => {
      const { regions, region, orders } = await inLine("Receipt");
      const shown = await publish(orders, await showAll(orders));
      // As a restore of the database leaves it: the receipt, and the row still there.
      await w.db.query(
        "INSERT INTO table_erasures(store_id,row_id,tenant_id,actor) VALUES ($1,$2,$3,$4)",
        [await ownStore(regions), region, tenantId, author.actor.id],
      );
      await holds(shown, true);
      assert.ok((await reapply()) > 0);
      await holds(shown, false);
      assert.equal((await cells(regions)).length, 1);
    },
  );

  // The purge keeps a table while a fixed copy of it is there ("held" below), so a copy outlives its
  // table only from before that rule, or after an operator brought it back alone (`lost`). Even then
  // it was never sent by itself: a request keeps the table it names. So these tables went to Public
  // with their workbook, which is the document the request names.
  /** `id` is deleted for good, and the table with every row of it is no longer there. */
  const purged = async (id) => {
    const store = await ownStore(id);
    const left = async () =>
      (
        await w.db.query(
          `SELECT (SELECT count(*)::int FROM documents WHERE id=$1) AS documents,
                  (SELECT count(*)::int FROM table_stores WHERE id=$2 OR document_id=$1) AS stores,
                  (SELECT count(*)::int FROM table_rows WHERE store_id=$2) AS rows`,
          [id, store],
        )
      ).rows[0];
    const { rows, ...before } = await left();
    assert.deepEqual(before, { documents: 1, stores: 1 });
    assert.ok(rows > 0, "it had no rows");
    await lost(id);
    assert.deepEqual(await left(), { documents: 0, stores: 0, rows: 0 });
  };
  /**
   * A workbook with the table `yaml` and one more, published as a fixed copy
   * and moved out of Public by `leave`: `{ book, published, source, shown }`, the
   * workbook, the one that was published, the table in the workbook and its
   * fixed copy. `fill(source)` adds its rows.
   */
  const bookOutside = async (
    title,
    yaml,
    fill,
    answers = {},
    leave = moveOut,
  ) => {
    const book = await workbook(title, {
      source: yaml,
      notes: suppliersText("Notes"),
    });
    await fill(book.source);
    const published = await publish(book.id, { rows: "copy", ...answers });
    const shown = await publishedAs(book.source);
    assert.ok(shown && shown !== book.source);
    await leave(published);
    return { book: book.id, published, source: book.source, shown };
  };

  // Revert for this case and the next one, both fail: in takeTable (table-publishing.mjs) delete the
  // one line `await allThere(tx, stores, held, () => removed);`. Each request is then accepted, and
  // its new copy could never lose a row of the table that is gone.
  await t.test(
    "nothing new is taken from a fixed copy whose table is gone for good",
    async () => {
      const { source, shown } = await bookOutside(
        "Gone with its workbook",
        suppliersText(),
        (id) =>
          add(id, [
            { name: "North", phone: "555-1001", rate: 1450, level: "Gold" },
            { name: "South", phone: "555-1002", rate: 1100, level: "Silver" },
          ]),
      );
      const orders = await table("Orders", ordersText(shown));
      await add(orders, [
        { no: "A1", days: 2, sup: "North" },
        { no: "A2", days: 3, sup: "South" },
      ]);
      const one = await table("One order", ordersText(shown, "One order"));
      const [row] = await add(one, [{ no: "B1", days: 1, sup: "North" }]);
      const inPublic = await publish(one, {
        sourceAnswers: [{ source: shown, answer: "show" }],
      });
      assert.equal((await cells(inPublic, eva))[0].phone, "555-1001");
      await purged(source);
      // The author still reads the copy, and is still asked whether to show it.
      assert.deepEqual(
        (await cells(orders)).map(({ phone }) => phone),
        ["555-1001", "555-1002"],
      );
      assert.ok((await answersOf(orders))[shown].includes("show"));
      const res = await showing({ orders, shown });
      refused(res, "source-removed", [
        "Supplier, Phone, Rate and Level are made from a fixed copy",
        "deleted for good",
        "remove these columns",
      ]);
      assert.ok(!res.body.includes("Suppliers"), res.body);
      assert.deepEqual(await copiesIn([orders]), []);
      assert.equal(await publishedAs(orders), null);
      // What is in Public stays. A further row can not be linked any more, as its table is gone:
      // that is refused, without the question whether everyone may see it, and nothing is saved.
      assert.equal((await cells(inPublic, eva))[0].phone, "555-1001");
      const linked = await change(one, row, { sup: "South" });
      assert.equal(linked.status, 400, linked.body);
      assert.ok(linked.body.includes('"invalid-request"'), linked.body);
      assert.ok(!linked.body.includes("555-1002"), linked.body);
      assert.equal((await cells(one))[0].phone, "555-1001");
      const { body } = await page(inPublic, eva);
      assert.ok(said(body).includes("555-1001"), body);
      assert.ok(!said(body).includes("555-1002"), body);
      // The way out that the words name.
      await publish(orders, {
        sourceAnswers: [{ source: shown, answer: "leave-out" }],
      });
    },
  );

  // As for a chart (`holdSources`): a total holds no row, but it is refused like the rest, so that
  // there is one rule. Revert: as for the case before.
  await t.test(
    "totals over a fixed copy whose table is gone for good are refused too",
    async () => {
      const projects = await table(
        "Gone projects",
        definition("Gone projects", "project", [
          "key: no, label: Project, type: text",
        ]),
      );
      await add(projects, [{ no: "A1" }]);
      const { source, shown: copy } = await bookOutside(
        "Gone hours with its workbook",
        definition("Gone hours", "entry", [
          "key: what, label: What, type: text",
          "key: n, label: Hours, type: number",
          `key: ord, label: Project, type: link, table: ws/${projects}`,
        ]),
        (id) => add(id, [{ what: "One", n: 4, ord: "A1" }]),
        { sourceAnswers: [{ source: projects, answer: "show" }] },
      );
      await purged(source);
      const plain = await text(projects);
      for (const agg of ["sum", "average", "count", "largest", "smallest"]) {
        await w.save(
          author,
          projects,
          plain.replace(
            "views:",
            `  - { key: total, label: Made total, type: rollup, table: ws/${copy}, link: ord, ${agg === "count" ? "" : "column: n, "}agg: ${agg} }\nviews:`,
          ),
        );
        // There is a total to show: the copy's row still counts.
        assert.equal(
          (await cells(projects))[0].total,
          agg === "count" ? 1 : 4,
          agg,
        );
        refused(
          await submit(projects, {
            sourceAnswers: [{ source: copy, answer: "show" }],
          }),
          "source-removed",
          ["The column Made total is made from a fixed copy"],
        );
        assert.deepEqual(await copiesIn([projects]), [], agg);
        assert.equal(await publishedAs(projects), null, agg);
      }
    },
  );

  // The table that is gone never went to Public, not with a workbook either: the fixed copy of
  // another table shows its values. Nobody owns it any more, so `show` is not offered, and the rule
  // above is not reached. Revert, in `copyRight` (table-publishing.mjs), the condition of `others`:
  //   facts.has(id) &&
  //   (facts.get(id).owner_id !== actor.id || facts.get(id).private_answers === true),
  // `show` is then still offered after the purge, and `offered(false)` fails.
  await t.test(
    "values of a table that is gone for good are not shown through the fixed copy of another",
    async () => {
      const far = await table("Hushed firms", suppliersText("Hushed firms"));
      await add(far, [
        { name: "North", phone: "555-1001", rate: 1450, level: "Gold" },
      ]);
      const jobs = await table(
        "Jobs",
        definition("Jobs", "job", ["key: no, label: Job, type: text"]),
      );
      await add(jobs, [{ no: "J1" }]);
      const between = await table(
        "Between",
        definition("Between", "order", [
          "key: no, label: Order, type: text",
          `key: sup, label: Supplier, type: link, table: ws/${far}`,
          "key: phone, label: Phone, type: lookup, via: sup, column: phone",
          "key: rate, label: Rate, type: lookup, via: sup, column: rate",
          `key: job, label: Job, type: link, table: ws/${jobs}`,
        ]),
      );
      await add(between, [{ no: "A1", sup: "North", job: "J1" }]);
      const copy = await publish(between, {
        rows: "copy",
        ...(await showAll(between)),
      });
      await moveOut(copy);
      const sourceAnswers = [{ source: copy, answer: "show" }];
      const before = await visiting(copy, "A1", "phone");
      const inPublic = await publish(before, { sourceAnswers });
      const visits = await visiting(copy, "A1", "phone");
      const aggs = ["sum", "average", "largest", "smallest"];
      await withColumns(
        jobs,
        ...aggs.map(
          (agg) =>
            `key: made${agg}, label: Made ${agg}, type: rollup, table: ws/${copy}, link: job, column: rate, agg: ${agg}`,
        ),
      );
      /** The author reads the values, whether or not they may be shown. */
      const offered = async (show) => {
        assert.equal((await cells(visits))[0].shown, "555-1001");
        const [job] = await cells(jobs);
        for (const agg of aggs) assert.equal(job[`made${agg}`], 1450, agg);
        for (const id of [visits, jobs])
          assert.equal((await answersOf(id))[copy].includes("show"), show);
      };
      await offered(true);
      assert.equal(
        (
          await w.db.query(
            "SELECT 1 FROM proposals WHERE submitted_document_id=$1",
            [far],
          )
        ).rowCount,
        0,
      );
      await purged(far);
      await offered(false);
      for (const [id, labels] of [
        [visits, "Entry and Shown"],
        [jobs, "Made sum, Made average, Made largest and Made smallest"],
      ]) {
        const res = await submit(id, { sourceAnswers });
        refused(res, "answer-not-offered", [labels, "leave them out"]);
        for (const word of ["Hushed firms", far])
          assert.ok(!res.body.includes(word), res.body);
        assert.deepEqual(await copiesIn([id]), []);
        assert.equal(await publishedAs(id), null);
      }
      // What is in Public stays, and leaving the columns out is a way.
      assert.equal((await cells(inPublic, eva))[0].shown, "555-1001");
      const without = await publish(visits, {
        sourceAnswers: [{ source: copy, answer: "leave-out" }],
      });
      const res = await page(without, eva);
      assert.ok(ok(res).rows.length === 1, res.body);
      assert.ok(!said(res.body).includes("555-1001"), res.body);
    },
  );

  // Revert, in `copyRead` or `copiesShown` (table-published.mjs): answer `shown_columns` whole.
  await t.test(
    "nothing anywhere tells which tables a published value was worked out with",
    async () => {
      const { regions, region, orders, first } = await inLine("Untold");
      const answers = async () => ({
        rows: "copy",
        ...(await showAll(orders)),
      });
      const shown = await publish(orders, await answers());
      const waits = ok(await submit(orders, await answers()), 201);
      const far = await ownStore(regions);
      for (const id of [shown, orders])
        assert.deepEqual(
          (await copiesOf(id))
            .filter(({ kind }) => kind === "source")
            .map(({ kept }) => kept.originStores),
          [[far]],
        );
      const got = (path, who = author) => send(who, "GET", path);
      // The document itself is its contributors'; a reader has the publication.
      assert.equal((await got(`/api/v1/documents/${shown}`, eva)).status, 404);
      const proposal = `/api/v1/proposals/${waits.id}`;
      const file = (format) =>
        send(eva, "POST", `/api/v1/tables/${shown}/download-rows`, {
          format,
          columns: "all",
          audience: "internal",
        });
      // `[what, the answer, a word it must hold]`: the looked-up value itself wherever the answer
      // has cells of other tables, else what only a whole answer has.
      const answered = [
        ["rows, a reader", await page(shown, eva), FAR],
        ["rows, the author", await page(shown), FAR],
        ["rows of the draft", await page(orders), FAR],
        [
          "the publication",
          await got(`/api/v1/documents/${shown}/published`, eva),
          "label: Word",
        ],
        [
          "the publish plan",
          await got(`/api/v1/tables/${orders}/publish-plan`),
          '"Word"',
        ],
        ["the request", await got(proposal), waits.id],
        ["the tables of the request", await got(`${proposal}/table`), '"Word"'],
        [
          "the changes of a row",
          await got(`${rowsPath(orders)}/${first}/changes`),
          '"A1"',
        ],
        ["a workbook file", await file("xlsx"), FAR],
        ["a text file", await file("csv"), FAR],
        [
          "describe, a reader's assistant",
          await asked({ verb: "describe", table: shown }),
          "Word",
        ],
        [
          "read, a reader's assistant",
          await asked({ verb: "read", table: shown }),
          FAR,
        ],
        [
          "describe, the author's assistant",
          await asked({ verb: "describe", table: orders }, authorsKey),
          "Word",
        ],
        [
          "read, the author's assistant",
          await asked({ verb: "read", table: orders }, authorsKey),
          FAR,
        ],
      ];
      for (const [what, res, holdsIt] of answered) {
        assert.equal(res.status, 200, `${what}: ${res.body}`);
        // An assistant's refusal is answered with 200 too.
        assert.notEqual(res.json.result?.isError, true, `${what}: ${res.body}`);
        assert.ok(
          res.body.includes(holdsIt),
          `${what} has no ${holdsIt}: ${res.body}`,
        );
        for (const word of ["originStores", far, region])
          assert.ok(!res.body.includes(word), `${what} ${word}: ${res.body}`);
      }
    },
  );

  // DG-593: a formula over all rows of a table (ALLROWS) names none of the rows it read, so what a
  // published table takes of other tables may use it only inside SUM, AVERAGE or COUNT.
  // Reverts in table-publishing.mjs, each alone; what is not named stays green:
  //   1. `takeTable`: `if (singles.length)` becomes `if (false)`. The four cases "is refused",
  //      "stays until it is published again", "reads back its own version" and "an assistant is
  //      told the same" fail.
  //   2. `holdAll`: without the line `await wholeAtApproval(tx, { proposalId, answers });` the
  //      three cases "an approval of a request" and "an approver who may not open" fail.
  //   3. `wholeAtApproval`: `if (!shown.length) continue;` becomes
  //      `if (!shown.length || !entry.used) continue;`. The two "from before the check" fail.
  //   4. `exposed`: without the line `!whole &&` the case "a further row" fails.
  //   5. `takeTable`: `const taken = showing.flatMap(({ columns }) => columnsOf(columns));` becomes
  //      `const taken = read.table.columns;`. Both cases "a table's own largest value" fail, and
  //      the two with the table's own version in Public, which cannot be published first.
  const WHOLE = "column-whole-table-value";
  const LARGEST_PAY = "MAX(ALLROWS({pay}))";
  const SUM_OF_PAY = "SUM(ALLROWS({pay}))";
  const TOP_PAY =
    "key: top, label: Top pay, type: lookup, via: lead, column: best";
  /** Staff with a column Best worked out by `formula`; a team led by Ann, with `more` columns. */
  const paid = async (title, formula, ...more) => {
    const staff = await table(
      `${title} staff`,
      definition(`${title} staff`, "person", [
        "key: name, label: Name, type: text",
        "key: pay, label: Pay, type: number",
        `key: best, label: Best, type: formula, formula: "${formula}"`,
      ]),
    );
    const [ann, bob] = await add(staff, [
      { name: "Ann", pay: 7001 },
      { name: "Bob", pay: 9003 },
    ]);
    const teams = await table(
      `${title} teams`,
      definition(`${title} teams`, "team", [
        "key: name, label: Name, type: text",
        `key: lead, label: Lead, type: link, table: ws/${staff}`,
        ...more,
      ]),
    );
    await add(teams, [{ name: "North", lead: [{ id: ann }] }]);
    return { staff, bob, teams };
  };
  const reformed = async (id, from, to) => {
    const now = await text(id);
    assert.ok(now.includes(from), now);
    await w.save(author, id, now.replace(from, to));
  };
  /** Sent with every source shown it is refused by its column `label`; nothing is copied. */
  const notTaken = async (id, label, others = [], answers = {}) => {
    const before = await copiesOf(id);
    const res = await submit(id, { ...answers, ...(await showAll(id)) });
    refused(res, WHOLE, [
      `The column ${label} in `,
      "Use a sum, an average or a count over all rows there instead",
    ]);
    for (const other of others) assert.ok(!res.body.includes(other), res.body);
    assert.deepEqual(await copiesOf(id), before);
  };

  await t.test(
    "a looked-up value out of a whole table is refused, a sum, an average and a count go to Public",
    async () => {
      const { staff, teams } = await paid("Whole lookup", LARGEST_PAY, TOP_PAY);
      await notTaken(teams, "Top pay", ["Whole lookup staff", staff]);
      let last = LARGEST_PAY;
      for (const [name, value] of [
        ["SUM", 16004],
        ["AVERAGE", 8002],
        ["COUNT", 2],
      ]) {
        const next = `${name}(ALLROWS({pay}))`;
        await reformed(staff, last, next);
        last = next;
        const shown = await publish(teams, {
          rows: "copy",
          ...(await showAll(teams)),
        });
        assert.equal((await cells(shown, eva))[0].top, value, name);
      }
    },
  );

  await t.test(
    "a linked row's name out of a whole table is refused",
    async () => {
      // Without a plain column its rows are named by what they work out.
      const { staff, bob } = await paid("Whole name", LARGEST_PAY);
      const ranks = await table(
        "Whole name ranks",
        definition("Whole name ranks", "rank", [
          `key: who, label: Who, type: link, table: ws/${staff}`,
          "key: seen, label: Seen, type: lookup, via: who, column: best",
          'key: called, label: Called, type: formula, formula: "{seen} * 1"',
        ]),
      );
      const [rank] = await add(ranks, [{ who: [{ id: bob }] }]);
      const teams = await table(
        "Whole name crews",
        definition("Whole name crews", "team", [
          "key: name, label: Name, type: text",
          `key: lead, label: Lead, type: link, table: ws/${ranks}`,
        ]),
      );
      await add(teams, [{ name: "North", lead: [{ id: rank }] }]);
      await notTaken(teams, "Lead", ["Whole name ranks"]);
    },
  );

  await t.test(
    "a total of values out of a whole table is refused",
    async () => {
      const { staff, teams } = await paid("Whole total", LARGEST_PAY);
      await withColumns(
        staff,
        `key: team, label: Team, type: link, table: ws/${teams}`,
      );
      await withColumns(
        teams,
        `key: sum, label: Sum of best, type: rollup, table: ws/${staff}, link: team, column: best, agg: sum`,
      );
      await notTaken(teams, "Sum of best", ["Whole total staff"]);
    },
  );

  await t.test(
    "a value out of a whole table further away is refused through the table between",
    async () => {
      const { teams } = await paid("Whole middle", LARGEST_PAY, TOP_PAY);
      const visits = await table(
        "Whole middle visits",
        definition("Whole middle visits", "visit", [
          "key: no, label: Visit, type: text",
          `key: team, label: Team, type: link, table: ws/${teams}`,
          "key: seen, label: Seen, type: lookup, via: team, column: top",
        ]),
      );
      await add(visits, [{ no: "V1", team: "North" }]);
      await notTaken(visits, "Seen", [
        "Whole middle teams",
        "Whole middle staff",
        "Top pay",
      ]);
    },
  );

  for (const [when, before] of [
    ["sent now", false],
    ["from before the check", true],
  ])
    await t.test(
      `an approval of a request ${when} asks again for values out of a whole table`,
      async () => {
        const title = `Whole approval ${before}`;
        const { staff, teams } = await paid(title, SUM_OF_PAY, TOP_PAY);
        const proposal = ok(await submit(teams, await showAll(teams)), 201);
        if (before) {
          const { rowCount } = await w.db.query(
            "UPDATE table_publication_answers SET answers=answers - 'used' WHERE proposal_id=$1 AND answers ? 'used'",
            [proposal.id],
          );
          assert.equal(rowCount, 1);
        }
        const copies = await copiesOf(teams);
        await reformed(staff, SUM_OF_PAY, LARGEST_PAY);
        const res = await w.approve(erin, proposal);
        refused(res, WHOLE, [
          "The column Top pay takes single values",
          "This has to be sent again",
        ]);
        for (const word of [staff, `${title} staff`])
          assert.ok(!res.body.includes(word), res.body);
        // Nothing went to Public, and the request still waits with its copies.
        assert.equal(await publishedAs(teams), null);
        assert.deepEqual(await copiesOf(teams), copies);
        // With the sum again it is approved as it was sent.
        await reformed(staff, LARGEST_PAY, SUM_OF_PAY);
        await approve(proposal);
        const [row] = await cells(await publishedAs(teams), eva);
        assert.equal(row.top, 16004);
      },
    );

  // A guard: what the approval says is read by somebody who may open none of the other tables.
  await t.test(
    "an approver who may not open the tables further away reads only the column sent",
    async () => {
      const { staff, teams } = await paid("Whole far", SUM_OF_PAY, TOP_PAY);
      const visits = await table(
        "Whole far visits",
        definition("Whole far visits", "visit", [
          "key: no, label: Visit, type: text",
          `key: team, label: Team, type: link, table: ws/${teams}`,
          "key: seen, label: Seen, type: lookup, via: team, column: top",
        ]),
      );
      await add(visits, [{ no: "V1", team: "North" }]);
      const proposal = ok(await submit(visits, await showAll(visits)), 201);
      for (const other of [staff, teams])
        assert.equal(
          (await send(erin, "GET", `/api/v1/documents/${other}`)).status,
          404,
        );
      await reformed(staff, SUM_OF_PAY, LARGEST_PAY);
      const res = await w.approve(erin, proposal);
      refused(res, WHOLE, [
        "The column Seen takes single values",
        "This has to be sent again",
      ]);
      for (const word of [
        staff,
        teams,
        "Whole far staff",
        "Whole far teams",
        "Top pay",
        "Best",
      ])
        assert.ok(!res.body.includes(word), `${word}: ${res.body}`);
      assert.equal(await publishedAs(visits), null);
    },
  );

  /**
   * Staff in Public whose Twice is the largest pay, by way of Best. Teams in Public look it up
   * there, and the author's own visits look that up in the teams, with a column Seen worked out by
   * `seen`. The next version of the staff has no Best, its Twice is a sum, and it looks up Seen.
   * With `straight` the visits look it up in the author's own staff, with no teams between.
   */
  const roundAbout = async (title, seen, straight = false) => {
    const best = `  - { key: best, label: Best, type: formula, formula: "${LARGEST_PAY}" }\n`;
    const staff = await table(
      `${title} staff`,
      definition(`${title} staff`, "person", [
        "key: name, label: Name, type: text",
        "key: pay, label: Pay, type: number",
        `key: best, label: Best, type: formula, formula: "${LARGEST_PAY}"`,
        'key: twice, label: Twice, type: formula, formula: "{best} * 1"',
      ]),
    );
    await add(staff, [
      { name: "Ann", pay: 7001 },
      { name: "Bob", pay: 9003 },
    ]);
    const shown = await publish(staff, { rows: "move" });
    const teams = await table(
      `${title} teams`,
      definition(`${title} teams`, "team", [
        "key: name, label: Name, type: text",
        `key: lead, label: Lead, type: link, table: ws/${shown}`,
        "key: top, label: Top pay, type: lookup, via: lead, column: twice",
      ]),
    );
    await add(teams, [{ name: "North", lead: "Ann" }]);
    const shownTeams = await publish(teams, { rows: "move" });
    const visits = await table(
      `${title} visits`,
      definition(`${title} visits`, "visit", [
        "key: no, label: Visit, type: text",
        `key: from, label: From, type: link, table: ws/${straight ? staff : shownTeams}`,
        `key: top, label: Top, type: lookup, via: from, column: ${straight ? "twice" : "top"}`,
        `key: seen, label: Seen, type: formula, formula: "${seen}"`,
      ]),
    );
    await add(visits, [{ no: "V1", from: straight ? "Ann" : "North" }]);
    await reformed(staff, "{best} * 1", SUM_OF_PAY);
    await reformed(staff, best, "");
    await withColumns(
      staff,
      `key: visit, label: Visit, type: link, table: ws/${visits}`,
      "key: far, label: Far, type: lookup, via: visit, column: seen",
    );
    const ann = (await read(staff)).rows.find(
      (row) => row.cells.name === "Ann",
    );
    ok(await change(staff, ann.id, { visit: "V1" }));
    /** What Public has: the publication, the requests and the rows, as Eva reads them. */
    const inPublic = async () => ({
      publication: (
        await w.db.query("SELECT publication_id FROM documents WHERE id=$1", [
          shown,
        ])
      ).rows[0].publication_id,
      requests: (
        await w.db.query(
          "SELECT id FROM proposals WHERE submitted_document_id=$1 ORDER BY id",
          [staff],
        )
      ).rows,
      rows: await cells(shown, eva),
      copies: await copiesOf(shown),
    });
    return { staff, shown, visits, inPublic };
  };

  // Revert, in table-internal-columns.mjs, `scopeOf` inside `createColumnWalk`:
  //   const sent = node ? isSent(node) : from === topScope;
  // becomes
  //   const sent = true;
  // Then the text sent is followed where the one in Public is read, and the request is taken.
  await t.test(
    "a table that reads back its own version in Public takes no largest value out of it",
    async () => {
      const { staff, inPublic } = await roundAbout("Whole round", "{top} * 1");
      // The largest pay really comes back, not the sum its next version works out.
      const [ann] = await cells(staff);
      assert.equal(ann.far, 9003);
      assert.equal(ann.twice, 16004);
      const before = await inPublic();
      assert.equal(before.requests.length, 1);
      await notTaken(staff, "Far", ["Whole round teams", "Whole round visits"]);
      assert.deepEqual(await inPublic(), before);
    },
  );

  // The same revert. Only a request from before the check can meet this at its approval: what a
  // newer one read of its own version in Public cannot change while it waits. The old one did not
  // keep which version the visits read, so the one in Public counts as well.
  await t.test(
    "an approval of a request from before the check follows the table's own version in Public",
    async () => {
      const { staff, shown, visits, inPublic } = await roundAbout(
        "Whole late",
        "1 + 1",
        true,
      );
      const proposal = ok(await submit(staff, await showAll(staff)), 201);
      const { rowCount } = await w.db.query(
        "UPDATE table_publication_answers SET answers=answers - 'used' WHERE proposal_id=$1 AND answers ? 'used'",
        [proposal.id],
      );
      assert.equal(rowCount, 1);
      await reformed(visits, "1 + 1", "{top} * 1");
      const before = await inPublic();
      const res = await w.approve(erin, proposal);
      refused(res, WHOLE, [
        "The column Far takes single values",
        "This has to be sent again",
      ]);
      assert.deepEqual(await inPublic(), before);
      // Harmless again it is approved as it was sent.
      await reformed(visits, "{top} * 1", "1 + 1");
      await approve(proposal);
      assert.equal((await cells(shown, eva))[0].far, 2);
    },
  );

  // It is worked out from the rows there are, in a fixed copy too.
  for (const rows of ["move", "copy"])
    await t.test(
      `a table's own largest value leaves Public with its row (${rows})`,
      async () => {
        const { staff, bob } = await paid(`Whole own ${rows}`, LARGEST_PAY);
        const shown = await publish(staff, { rows });
        const best = async () =>
          (await cells(shown, eva)).map((row) => row.best);
        assert.deepEqual(await best(), [9003, 9003]);
        const { rows: kept } = await w.db.query(
          "SELECT r.cells FROM table_rows r JOIN table_stores s ON s.id=r.store_id WHERE s.shown_in=$1 OR s.document_id=ANY($2::uuid[])",
          [shown, [shown, staff]],
        );
        // The table's two rows, and in a fixed copy the same two again.
        assert.equal(kept.length, rows === "copy" ? 4 : 2);
        for (const { cells: stored } of kept)
          assert.ok(!Object.hasOwn(stored, "best"));
        await removeRow(staff, bob);
        assert.deepEqual(await best(), [7001]);
      },
    );

  await t.test(
    "what was in Public before the check stays until it is published again with a sum",
    async () => {
      const copy = { rows: "copy" };
      const { staff, bob, teams } = await paid(
        "Whole before",
        SUM_OF_PAY,
        TOP_PAY,
      );
      const again = async () =>
        publish(teams, { ...copy, ...(await showAll(teams)) });
      const shown = await again();
      // As a copy from before the check holds it.
      await reformed(staff, SUM_OF_PAY, LARGEST_PAY);
      const { rowCount } = await w.db.query(
        "UPDATE table_rows r SET cells=jsonb_set(r.cells, '{best}', '9003') FROM table_stores s WHERE s.id=r.store_id AND s.shown_in=$1 AND s.kind='source'",
        [shown],
      );
      assert.equal(rowCount, 1);
      const top = async () => (await cells(shown, eva))[0].top;
      await removeRow(staff, bob);
      assert.equal(await top(), 9003);
      await notTaken(teams, "Top pay", [], copy);
      assert.equal(await top(), 9003);
      await reformed(staff, LARGEST_PAY, SUM_OF_PAY);
      assert.equal(await again(), shown);
      assert.equal(await top(), 7001);
    },
  );

  await t.test(
    "a further row does not join a copy with values out of a whole table",
    async () => {
      const { staff, bob, teams } = await paid(
        "Whole further",
        SUM_OF_PAY,
        TOP_PAY,
      );
      const shown = await publish(teams, {
        rows: "move",
        ...(await showAll(teams)),
      });
      const further = (extra = {}) =>
        send(author, "POST", rowsPath(teams), {
          rows: [{ cells: { name: "South", lead: [{ id: bob }] } }],
          ...extra,
        });
      const first = await further();
      assert.equal(first.status, 409, first.body);
      assert.equal(first.json.code, "needs-confirmation");
      await reformed(staff, SUM_OF_PAY, LARGEST_PAY);
      for (const extra of [{}, { confirm: true }])
        ok(await further(extra), 201);
      const res = await page(shown, eva);
      assert.ok(!res.body.includes("Bob"), res.body);
      assert.deepEqual(
        res.json.rows.map((row) => row.cells.top),
        [16004, undefined, undefined],
      );
    },
  );

  /** A call of the tool `name` by the author's assistant: the raw answer. */
  const assistant = (name, args) => {
    const body = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    });
    return call(w.port, MCP_PATH, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${authorsKey}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "Content-Length": String(Buffer.byteLength(body)),
        "Atlas-Tool-Groups": "documents",
      },
      body,
    });
  };
  const askedToShow = async (id) => ({
    targetFolderId: toFolder,
    submittedDocumentId: id,
    submittedRevisionId: (await head(id)).headRevisionId,
    expectedPublicationId: null,
    ...(await showAll(id)),
  });
  /** `answered`, `[what, the answer, a word it holds]`, tell nothing of the columns request `id` read. */
  const keptToItself = async (id, answered) => {
    const { rows } = await w.db.query(
      "SELECT answers->'used' AS used FROM table_publication_answers WHERE proposal_id=$1",
      [id],
    );
    const kept = rows.flatMap(({ used }) => used).flatMap(({ used }) => used);
    assert.ok(kept.length, "the request kept what it read");
    for (const [what, res, holdsIt] of answered) {
      assert.ok([200, 201].includes(res.status), `${what}: ${res.body}`);
      assert.notEqual(res.json.result?.isError, true, `${what}: ${res.body}`);
      assert.ok(res.body.includes(holdsIt), `${what}: ${res.body}`);
      // An assistant's answer is text within JSON.
      assert.doesNotMatch(res.body, /\\?"(?:used|meaning)\\?":/, what);
      for (const { meaning } of kept) {
        assert.match(meaning, /^[0-9a-f]{64}$/);
        assert.ok(!res.body.includes(meaning), `${what}: ${res.body}`);
      }
    }
  };

  // Guards: the columns a request read, in tables its reader may not open, stay with the server.
  await t.test(
    "no answer in the browser tells which columns a request read",
    async () => {
      const { teams } = await paid("Whole kept", SUM_OF_PAY, TOP_PAY);
      const got = (path, who = author) => send(who, "GET", `/api/v1/${path}`);
      const plan = await got(`tables/${teams}/publish-plan`);
      const sent = await submit(teams, await showAll(teams));
      const { id } = ok(sent, 201);
      await keptToItself(id, [
        ["the plan", plan, "Top pay"],
        ["the answer to sending", sent, id],
        ["the request", await got(`proposals/${id}`), id],
        ["the request, its approver", await got(`proposals/${id}`, erin), id],
        [
          "its tables",
          await got(`proposals/${id}/table`, erin),
          "Whole kept staff",
        ],
        ["the history", await got(`documents/${teams}/history`), "items"],
      ]);
      await approve(sent.json);
      const shown = await publishedAs(teams);
      await keptToItself(id, [
        ["the request, approved", await got(`proposals/${id}`), id],
        ["its history then", await got(`documents/${teams}/history`), "items"],
        [
          "the publication",
          await got(`documents/${shown}/published`, eva),
          "Top pay",
        ],
        ["its rows", await page(shown, eva), "16004"],
      ]);
    },
  );

  await t.test(
    "no answer to an assistant tells which columns a request read",
    async () => {
      const { teams } = await paid("Whole told of", SUM_OF_PAY, TOP_PAY);
      const sent = await assistant("proposal_submit", await askedToShow(teams));
      assert.notEqual(ok(sent).result.isError, true, sent.body);
      const { rows } = await w.db.query(
        "SELECT id FROM proposals WHERE submitted_document_id=$1",
        [teams],
      );
      assert.equal(rows.length, 1);
      const [{ id }] = rows;
      await keptToItself(id, [
        ["the answer to sending", sent, id],
        [
          "the request",
          await assistant("proposal_get", { proposalId: id }),
          id,
        ],
        [
          "the versions",
          await assistant("history_list", { documentId: teams }),
          "items",
        ],
        [
          "the history",
          await assistant("history", { verb: "list", documentId: teams }),
          "items",
        ],
      ]);
    },
  );

  await t.test("an assistant is told the same", async () => {
    const { teams } = await paid("Whole told", LARGEST_PAY, TOP_PAY);
    const res = await assistant("proposal_submit", await askedToShow(teams));
    // A tool answers the sentence, not the code of the problem.
    const { result } = ok(res);
    assert.equal(result.isError, true, res.body);
    const { issues } = JSON.parse(result.content[0].text);
    assert.equal(issues.length, 1, res.body);
    for (const word of [
      "The column Top pay in Whole told teams takes single values",
      "Use a sum, an average or a count over all rows there instead",
    ])
      assert.ok(issues[0].includes(word), issues[0]);
    assert.ok(!res.body.includes("Whole told staff"), res.body);
    assert.deepEqual(await copiesOf(teams), []);
  });

  // DG-593 (supervisor decision 2027-01-02): a table stays in the Trash while a copy elsewhere still
  // carries its values, and is released once the copy is gone. Reverts, in server/managed:
  //   1. `skipped: reason ? { reason } : null` in `decideEntry` (trash-purge.mjs): every case that
  //      calls `held` fails at once, the entry is "purged" instead of "skipped";
  //   2. the second half of `tie` in `copiesKept` (the join with `holdsOrigins`): "two tables away"
  //      and "a largest and a smallest value" fail, nothing else names that table;
  //   3. no `NOT EXISTS(SELECT 1 FROM going ...)` in `kept`: "goes with both in it" fails, the folder
  //      is held by a copy inside it;
  //   4. no `await lockStores(...)` in `decideEntry`: "taken at the same moment holds the table"
  //      fails, the table is purged under the copy that was just made;
  //   5. no line `if (missing.some((id) => own.has(id)))` in `allThere` (table-publishing.mjs):
  //      "comes second" fails, the answer is the 503 that says to try again.
  // Cases 6 to 9 are named where they stand.
  /** The entry `id` stays, for the copies in `holders`; `key` is the tie the report names. */
  const held = async (
    id,
    holders,
    { key = "table_stores.source_store_id", ...options } = {},
  ) => {
    const { result, reason, heldBy, ...entry } = await dueEntry(id, options);
    assert.deepEqual(
      { result, reason, heldBy, holders: entry.holders },
      {
        result: "skipped",
        reason: `copied:${key}`,
        heldBy: holders.length,
        holders: holders.sort((a, b) => (a.documentId < b.documentId ? -1 : 1)),
      },
    );
  };
  const ORIGIN = { key: "table_links.target_store_id" };
  /** As the report names it: what `documentId` shows holds the tables `tables`. */
  const holder = (documentId, tables, more = {}) => ({
    documentId,
    parentDocumentId: null,
    inTrash: false,
    copies: ["published"],
    tables: [...tables].sort(),
    ...more,
  });
  const show = (source) => ({
    rows: "copy",
    sourceAnswers: [{ source, answer: "show" }],
  });
  const leaveOut = (source) => ({
    rows: "copy",
    sourceAnswers: [{ source, answer: "leave-out" }],
  });
  const thereAre = async (ids) =>
    (
      await w.db.query(
        "SELECT count(*)::int AS n FROM documents WHERE id=ANY($1::uuid[])",
        [ids],
      )
    ).rows[0].n;
  /** As if every copy of the table `id`, and every value worked out with it, were gone. */
  const copiesGo = async (id) => {
    const own = await ownStore(id);
    const copies = `(SELECT id FROM table_stores WHERE source_store_id=$1)`;
    await fixture(
      [
        "DELETE FROM table_links l USING table_stores s WHERE s.id=l.store_id AND l.target_store_id=$1 AND s.kind IN ('source','numbers')",
        [own],
      ],
      [`DELETE FROM table_links WHERE store_id IN ${copies}`, [own]],
      [`DELETE FROM table_rows WHERE store_id IN ${copies}`, [own]],
      ["DELETE FROM table_stores WHERE source_store_id=$1", [own]],
    );
  };
  /** A folder of the author into which Erin may move things. */
  const folderOf = async (name) =>
    (await w.restricted(name, author, [[erin, "contributor"]])).id;
  const trashFolder = async (id) => {
    const { rows } = await w.db.query(
      "SELECT version FROM folders WHERE id=$1",
      [id],
    );
    const res = await send(
      author,
      "DELETE",
      `/api/v1/folders/${id}`,
      undefined,
      {
        "If-Match": aggregateEtag({
          tenantId,
          kind: "folder",
          id,
          version: rows[0].version,
        }),
      },
    );
    assert.ok([200, 204].includes(res.status), res.body);
  };
  const twoFirms = (id) =>
    add(id, [
      { name: "North", phone: "555-1001", rate: 1450, level: "Gold" },
      { name: "South", phone: "555-1002", rate: 1100, level: "Silver" },
    ]);
  /** A table of orders with two rows that link to the suppliers `id`. */
  const ordersOf = async (id, folderId = personal) => {
    const orders = await table("Orders", ordersText(id), folderId);
    await add(orders, [
      { no: "A1", days: 2, sup: "North" },
      { no: "A2", days: 3, sup: "South" },
    ]);
    return orders;
  };

  await t.test(
    "held: a private table another table shows in Public",
    async () => {
      const { suppliers, orders } = await world();
      const shown = await publish(orders, show(suppliers));
      await away(suppliers);
      await held(suppliers, [holder(shown, [suppliers])]);
      // It is whole, and so is what Public shows.
      assert.equal(await inCopies(shown, "555-1001"), true);
      assert.equal((await stores("document_id=$1", [suppliers]))[0].n, 3);
      // The next request leaves the table out. While it waits, the publication still holds it.
      const next = ok(await submit(orders, leaveOut(suppliers)), 201);
      await held(suppliers, [holder(shown, [suppliers])]);
      await approve(next);
      await released(suppliers);
      await withoutSuppliers(shown);
    },
  );

  await t.test("held: a request that waits holds the table", async () => {
    const { suppliers, orders } = await world();
    const proposal = ok(await submit(orders, show(suppliers)), 201);
    await away(suppliers);
    await held(suppliers, [
      holder(orders, [suppliers], { copies: ["waiting-request"] }),
    ]);
    await approve(proposal);
    const shown = await publishedAs(orders);
    await held(suppliers, [holder(shown, [suppliers])]);
    await publish(orders, leaveOut(suppliers));
    await released(suppliers);
  });

  await t.test(
    "held: a table whose own publication was taken back",
    async () => {
      const book = await workbook("Held and returned", {
        suppliers: suppliersText(),
      });
      await twoFirms(book.suppliers);
      const orders = await ordersOf(book.suppliers);
      const shown = await publish(orders, show(book.suppliers));
      const published = await publish(book.id, { rows: "move" });
      const { inPublic } = await planOf(book.id);
      const back = await send(
        author,
        "DELETE",
        `/api/v1/documents/${published}`,
        undefined,
        { "If-Match": inPublic.etag },
      );
      assert.equal(back.status, 204, back.body);
      // The rows went to the table in Public when it was approved (`move`, table-publishing.mjs) and
      // stay its own in the Trash; the author's table only reads them there. So the author's table
      // holds nothing, and goes although the copy is there.
      const moved = await publishedAs(book.suppliers);
      const rowsThere = async () => [
        (await stores("document_id=$1", [book.suppliers])).length,
        (await stores("document_id=$1", [moved]))[0].n,
        await inCopies(shown, "555-1001"),
      ];
      assert.deepEqual(await rowsThere(), [0, 2, true]);
      await away(book.suppliers);
      await released(book.suppliers);
      assert.deepEqual(await rowsThere(), [0, 2, true]);
      // What has the rows stays, already for the request between it and the author's workbook, which
      // is looked at before the copies. The next case is without that.
      const { result, reason } = await dueEntry(published);
      assert.deepEqual(
        { result, reason },
        {
          result: "skipped",
          reason: "shared:proposals.proposal_submitted_revision",
        },
      );
      assert.deepEqual(await rowsThere(), [0, 2, true]);
    },
  );

  // Revert: `skipped: reason ? { reason } : null` in `decideEntry` (trash-purge.mjs). The folder is
  // then "purged" with the rows.
  await t.test(
    "held: a published table with the rows, deleted together with the table it came from",
    async () => {
      const place = await folderOf("Held with its rows");
      const book = await workbook(
        "Held with rows",
        { suppliers: suppliersText() },
        place,
      );
      await twoFirms(book.suppliers);
      const orders = await ordersOf(book.suppliers);
      const shown = await publish(orders, show(book.suppliers));
      const published = await publish(book.id, { rows: "move" });
      const moved = await publishedAs(book.suppliers);
      await moveTo(published, place);
      await trashFolder(place);
      // The report names the table that has the rows, not the one they came from.
      await held(place, [holder(shown, [moved])], { folder: true });
      assert.equal((await stores("document_id=$1", [moved]))[0].n, 2);
      await copiesGo(moved);
      await released(place, { folder: true });
      assert.equal(
        await thereAre([book.id, book.suppliers, published, moved]),
        0,
      );
    },
  );

  await t.test(
    "held: a copy moved out of Public with its workbook still holds the table",
    async () => {
      const { published, source, shown } = await bookOutside(
        "Held outside",
        suppliersText(),
        twoFirms,
      );
      await away(source);
      await held(source, [
        holder(shown, [source], { parentDocumentId: published }),
      ]);
      await copiesGo(source);
      await released(source);
    },
  );

  await t.test(
    "held: a deleted folder with the table, the copy outside it",
    async () => {
      const place = await folderOf("Held folder");
      const suppliers = await table("Suppliers", suppliersText(), place);
      await twoFirms(suppliers);
      const orders = await ordersOf(suppliers);
      const shown = await publish(orders, show(suppliers));
      await trashFolder(place);
      await held(place, [holder(shown, [suppliers])], { folder: true });
      assert.equal(await thereAre([suppliers]), 1);
      await publish(orders, leaveOut(suppliers));
      await released(place, { folder: true });
      assert.equal(await thereAre([suppliers]), 0);
      await withoutSuppliers(shown);
    },
  );

  await t.test(
    "held: a deleted folder with a table that was sent by itself stays whole",
    async () => {
      const place = await folderOf("Sent folder");
      const suppliers = await table("Suppliers", suppliersText(), place);
      await twoFirms(suppliers);
      const other = await table("Other", suppliersText("Other"), place);
      await publish(suppliers, { rows: "copy" });
      await trashFolder(place);
      // Its request leads to its publication, and that to the published table, which is not in the
      // folder. `blocker` finds that before the copies are looked at, as it did before DG-593.
      const { result, reason } = await dueEntry(place, { folder: true });
      assert.deepEqual(
        { result, reason },
        { result: "skipped", reason: "contains-other-entry" },
      );
      assert.equal(await thereAre([suppliers, other]), 2);
    },
  );

  await t.test(
    "held: a deleted folder goes with both in it, the table and its copy",
    async () => {
      const place = await folderOf("Whole folder");
      const book = await workbook(
        "Whole book",
        { suppliers: suppliersText() },
        place,
      );
      await twoFirms(book.suppliers);
      const published = await publish(book.id, { rows: "copy" });
      const copy = await publishedAs(book.suppliers);
      await moveTo(published, place);
      await trashFolder(place);
      await released(place, { folder: true });
      assert.equal(
        await thereAre([book.id, book.suppliers, published, copy]),
        0,
      );
    },
  );

  await t.test(
    "held: a deleted workbook is kept whole for one table in it",
    async () => {
      const book = await workbook("Held book", {
        suppliers: suppliersText(),
        notes: suppliersText("Notes"),
      });
      await twoFirms(book.suppliers);
      const orders = await ordersOf(book.suppliers);
      const shown = await publish(orders, show(book.suppliers));
      await away(book.id);
      await held(book.id, [holder(shown, [book.suppliers])]);
      const all = [book.id, book.suppliers, book.notes];
      assert.equal(await thereAre(all), 3);
      await publish(orders, leaveOut(book.suppliers));
      await released(book.id);
      assert.equal(await thereAre(all), 0);
    },
  );

  await t.test("held: a table two tables away", async () => {
    const { regions, firms, orders } = await inLine("Held far");
    const shown = await publish(orders, {
      rows: "copy",
      ...(await showAll(orders)),
    });
    await away(regions);
    await held(regions, [holder(shown, [regions])], ORIGIN);
    await holds(shown, true);
    await publish(orders, leaveOut(firms));
    await released(regions);
    assert.equal(await inCopies(shown, FAR), false);
  });

  await t.test(
    "held: a table whose largest and smallest value are in Public",
    async () => {
      const { firms, orders } = await withEnds("Held ends");
      const shown = await publish(firms, {
        rows: "copy",
        ...(await showAll(firms)),
      });
      assert.equal((await cells(shown, eva))[0].largest, 41);
      await away(orders);
      await held(orders, [holder(shown, [orders])], ORIGIN);
      await publish(firms, leaveOut(orders));
      await released(orders);
      assert.deepEqual(await cells(shown, eva), [{ name: "North" }]);
    },
  );

  await t.test(
    "a table that is only linked is deleted for good, and the links into it go",
    async () => {
      const { suppliers, orders } = await world();
      const shown = await publish(orders, leaveOut(suppliers));
      const own = await ownStore(suppliers);
      const links = async () =>
        (
          await w.db.query(
            "SELECT count(*)::int AS n FROM table_links WHERE target_store_id=$1",
            [own],
          )
        ).rows[0].n;
      assert.ok((await links()) > 0);
      await gone(suppliers, true);
      assert.equal(await links(), 0);
      assert.equal(await thereAre([suppliers]), 0);
      assert.deepEqual(
        (await cells(orders)).map(({ no }) => no),
        ["A1", "A2"],
      );
      await withoutSuppliers(shown);
    },
  );

  // Runbook 11 says so. Revert 6, in the erase of a person's answers (table-row-services.mjs): only
  // tables that are not in the Trash; or 1. above, the table is then gone before the erase.
  await t.test(
    "held: a person's answers are erased from the table in the Trash and from its copies",
    async () => {
      const person = await w.employee("Pauline");
      const { suppliers, north, orders } = await world();
      const { rowCount } = await w.db.query(
        "UPDATE table_rows SET created_by=$2, via_form=$3 WHERE id=$1",
        [north, person.actor.id, randomUUID()],
      );
      assert.equal(rowCount, 1);
      const shown = await publish(orders, show(suppliers));
      await away(suppliers);
      await held(suppliers, [holder(shown, [suppliers])]);
      assert.equal(await inCopies(shown, "555-1001"), true);
      const erased = await send(
        erin,
        "POST",
        `/api/v1/admin/users/${person.actor.id}/answers/erase`,
        {},
      );
      assert.deepEqual(ok(erased), { erased: 1, remaining: 0 });
      assert.equal(await inCopies(shown, "555-1001"), false);
      assert.equal(await inCopies(shown, "555-1002"), true);
      const res = await page(shown, eva);
      assert.ok(!said(ok(res) && res.body).includes("555-1001"), res.body);
      assert.equal((await stores("document_id=$1", [suppliers]))[0].n, 2);
      // The other supplier still holds it.
      await held(suppliers, [holder(shown, [suppliers])]);
      await publish(orders, leaveOut(suppliers));
      await released(suppliers);
    },
  );

  // A published table and its draft are removed only together, in one folder. So each of the two
  // lies with its published copy in a folder of its own. Revert 1.
  await t.test(
    "held: two tables in the Trash that hold each other name each other",
    async () => {
      const columns = [
        "key: name, label: Name, type: text",
        "key: word, label: Word, type: text",
      ];
      const places = [
        await folderOf("Circle one"),
        await folderOf("Circle two"),
      ];
      const ids = [];
      for (const [i, title] of ["Circle left", "Circle right"].entries()) {
        const id = await table(
          title,
          definition(title, "entry", columns),
          places[i],
        );
        await add(id, [{ name: title, word: `${title} word` }]);
        ids.push(id);
      }
      for (const [i, id] of ids.entries())
        await withColumns(
          id,
          `key: other, label: Other, type: link, table: ws/${ids[1 - i]}`,
          "key: seen, label: Seen, type: lookup, via: other, column: word",
        );
      const names = ["Circle left", "Circle right"];
      for (const [i, id] of ids.entries()) {
        const { rows } = await read(id);
        ok(await change(id, rows[0].id, { other: names[1 - i] }));
      }
      const shown = [];
      for (const [i, id] of ids.entries()) {
        shown.push(await publish(id, show(ids[1 - i])));
        assert.equal(await inCopies(shown[i], `${names[1 - i]} word`), true);
        // Outside Public, so that the second one is still asked about the first.
        await moveTo(shown[i], places[i]);
      }
      for (const place of places) await trashFolder(place);
      const circle = (i) =>
        held(places[i], [holder(shown[1 - i], [ids[i]], { inTrash: true })], {
          folder: true,
        });
      await circle(0);
      await circle(1);
      // Once one of them is let go, both are.
      await copiesGo(ids[0]);
      await released(places[0], { folder: true });
      await released(places[1], { folder: true });
      assert.equal(await thereAre([...ids, ...shown]), 0);
    },
  );

  const SAME_WORDS =
    "Suppliers is a fixed copy, and the table it was copied from has been deleted for good. It can't go to Public again, because single rows could no longer be removed from it there. Remove Suppliers from this workbook, or replace it with a new table, then send the workbook again.";
  /** A workbook whose fixed copies left Public for the team folder. */
  const suppliersOutside = (title) =>
    bookOutside(title, suppliersText(), twoFirms, {}, (id) => moveTo(id, team));

  // Revert 7, in `submitted` (table-publishing.mjs): `orphan` is always undefined. The request is
  // then accepted with 201.
  await t.test(
    "a workbook with a copy whose table is gone is not sent to Public again",
    async () => {
      const { published, source, shown } = await suppliersOutside("Sent again");
      await lost(source);
      const before = await copiesIn([shown]);
      refused(await submit(published, { rows: "copy" }), "source-removed", [
        SAME_WORDS,
      ]);
      assert.deepEqual(await copiesIn([shown]), before);
      assert.equal(await publishedAs(published), null);
      // The way out that the words name.
      await away(shown);
      ok(await submit(published, { rows: "copy" }), 201);
    },
  );

  // Revert 8, in `holdAll` (table-publishing.mjs): no `goneOriginals`. The approval then goes through.
  await t.test(
    "a workbook whose table is gone by the approval is refused with the same words",
    async () => {
      const { published, source, shown } =
        await suppliersOutside("Approved late");
      const proposal = ok(await submit(published, { rows: "copy" }), 201);
      // The copy of the table inside names the workbook's request: by that the restore of a copy
      // finds that it waits for Public (`requireOutsidePublic`, restore-table-rows.mjs). Revert, in
      // `newStore`: null for `proposalId`.
      const waiting = await stores("proposal_id=$1 AND kind='copy'", [
        proposal.id,
      ]);
      assert.ok(waiting.some((one) => one.shown_in === shown));
      await lost(source);
      refused(await w.approve(erin, proposal), "source-removed", [SAME_WORDS]);
      assert.equal(await publishedAs(published), null);
    },
  );

  // Revert 9, in move-services.mjs: no `requireOriginals` in the preview, the first refusal fails;
  // none in the commit, the second one does.
  await t.test(
    "a workbook with a copy whose table is gone is not moved back into Public",
    async () => {
      const { published, source } = await suppliersOutside("Moved back");
      const at = `/api/v1/documents/${published}`;
      const asked = () =>
        send(erin, "POST", `${at}/move-preview`, {
          destinationFolderId: toFolder,
        });
      const preview = ok(await asked());
      await lost(source);
      const words = [
        "Suppliers is a fixed copy, and the table it was copied from has been deleted for good.",
        "Take Suppliers out of what you move",
      ];
      refused(await asked(), "source-removed", words);
      const moved = await send(
        erin,
        "POST",
        `${at}/move`,
        {
          previewId: preview.id,
          destinationFolderId: toFolder,
          expectedDestinationEtag: preview.destinationEtag,
          acknowledgeExposure: preview.broadensAccess,
        },
        { "If-Match": preview.sourceEtag },
      );
      refused(moved, "source-removed", words);
      const { rows } = await w.db.query(
        "SELECT folder_id FROM documents WHERE id=$1",
        [published],
      );
      assert.equal(rows[0].folder_id, team);
    },
  );

  // Two connections: whoever takes a copy holds the row stores it reads, in the order of their ids,
  // and the purge locks the stores of its entry before it looks for copies. The sender can only
  // start while the table is not in the Trash, so it starts just before the purge comes to the
  // entry. `gate` holds the store of the orders, and so says where the sender stands.
  /** `world`, its two stores in this order: the one the sender holds first, and the one it waits for. */
  const worldWith = async (first) => {
    for (let i = 0; i < 40; i += 1) {
      const made = await world();
      const [suppliers, orders] = [
        await ownStore(made.suppliers),
        await ownStore(made.orders),
      ];
      if (suppliers < orders === (first === "suppliers"))
        return { ...made, store: orders };
    }
    return assert.fail("no two stores in this order");
  };
  const anotherClient = async (s) => {
    const url = new URL(process.env.ATLAS_DB_TEST_URL);
    url.pathname = `/${w.db.database}`;
    const client = new pg.Client({ connectionString: url.href });
    await client.connect();
    s.after(() => client.end());
    return client;
  };
  const gateOn = (s, store) =>
    holding(s, "SELECT id FROM table_stores WHERE id=$1 FOR NO KEY UPDATE", [
      store,
    ]);

  await t.test(
    "held: a copy taken at the same moment holds the table",
    async (s) => {
      const { suppliers, orders, store } = await worldWith("suppliers");
      const client = await anotherClient(s);
      const gate = await gateOn(s, store);
      let sending, sender, goingOn, purger;
      try {
        await held(
          suppliers,
          [holder(orders, [suppliers], { copies: ["waiting-request"] })],
          {
            client,
            hooks: ({ live, trashed }) => ({
              beforeEntry: async () => {
                await live();
                sending = submit(orders, show(suppliers));
                sending.catch(() => {});
                // It holds the suppliers by now and waits for the orders.
                sender = await waiterOf(gate.pid);
                await trashed();
                // Once the purge waits for the sender, the sender goes on.
                goingOn = waiterOf(sender, 150).then(async (pid) => {
                  purger = pid;
                  await gate.end();
                });
              },
            }),
          },
        );
      } finally {
        await gate.end();
        await Promise.allSettled([sending, goingOn]);
      }
      assert.notEqual(sender, null, "the sender waits for the orders");
      assert.equal(purger, client.processID, "the purge waits for the sender");
      ok(await sending, 201);
      assert.equal(await inCopies(orders, "555-1001"), true);
    },
  );

  await t.test(
    "a copy that comes second is told that the table is deleted for good",
    async (s) => {
      const { suppliers, orders, store } = await worldWith("orders");
      const client = await anotherClient(s);
      const gate = await gateOn(s, store);
      let sending, sender, waited;
      try {
        await released(suppliers, {
          client,
          hooks: ({ live, trashed }) => ({
            beforeEntry: async () => {
              await live();
              sending = submit(orders, show(suppliers));
              sending.catch(() => {});
              sender = await waiterOf(gate.pid);
              await trashed();
            },
            // All is removed and not committed: the sender comes to the suppliers now.
            beforeCommit: async () => {
              await gate.end();
              waited = await waiterOf(client.processID, 150);
            },
          }),
        });
      } finally {
        await gate.end();
        await Promise.allSettled([sending]);
      }
      assert.notEqual(sender, null, "the sender waits for the orders");
      assert.equal(waited, sender, "the sender waits for the purge");
      refused(await sending, "source-removed", [
        "Supplier, Phone, Rate and Level show values of a table that has been deleted for good.",
        "Nothing new of them can go to Public.",
      ]);
      assert.deepEqual(await copiesIn([orders]), []);
      assert.equal(await publishedAs(orders), null);
    },
  );
});
