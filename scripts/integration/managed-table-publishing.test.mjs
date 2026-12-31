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
import test from "node:test";
import pg from "pg";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createTableRowServices } from "../../server/managed/table-row-services.mjs";
import { MCP_PATH } from "../../server/managed/routes/mcp.mjs";
import { runTrashPurge } from "../../server/managed/trash-purge.mjs";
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
  const w = await templateWorld(t, {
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

  /** The table `id` goes to the Trash, and with `forGood` is deleted for good. */
  const gone = async (id, forGood) => {
    const res = await trash(id);
    assert.ok([200, 204].includes(res.status), res.body);
    if (!forGood) return;
    const { rows: was } = await w.db.query(
      "SELECT atlas_administrator AS is FROM subjects WHERE id=$1",
      [erin.actor.id],
    );
    // No trigger may run: Erin's administration is set and put back as a
    // fixture, without a grant, a version or an audit row of its own.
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
    const administrator = (is) => [
      "UPDATE subjects SET atlas_administrator=$2 WHERE id=$1",
      [erin.actor.id, is],
    ];
    await fixture(
      [
        "UPDATE documents SET deleted_at='2024-01-01 00:00:00+00' WHERE id=$1",
        [id],
      ],
      administrator(true),
    );
    const purge = (options) =>
      runTrashPurge({
        client: w.db,
        actorId: erin.actor.id,
        purgeAfterDays: 30,
        now: "2024-03-01 00:00:00+00",
        ...options,
      });
    let done;
    try {
      const plan = await purge({});
      done = await purge({ apply: true, expectPlan: plan.planDigest });
    } finally {
      await fixture(administrator(was[0].is));
    }
    assert.equal(
      done.entries.find((entry) => entry.id === id)?.result,
      "purged",
      JSON.stringify(done.entries),
    );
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

  // DG-593: a table shown in Public that is itself a published fixed copy. The new copy is taken
  // from that copy but named after the table behind it, so a publication holds both while it
  // waits. The way in: the copy leaves Public, moved by an administrator, and is published again
  // in a team folder, so that nothing says any more that everyone may read it. Reverts, in
  // server/managed/table-publishing.mjs:
  //   without `of.linkStoreId` in the `hold` of takeTable, the delete and the erase still wait (for
  //     the older copy), and their row stays in the new copy: the last count is 1, not 0;
  //   with `ORDER BY id` in `hold`, the copy is locked before its table (55P03 in the third case).
  await w.grant(w.brand, erin, "contributor");
  const copyOutside = async () => {
    const suppliers = await table("Suppliers", suppliersText());
    const [north] = await add(suppliers, [
      { name: "North", phone: "555-1001", rate: 1450, level: "Gold" },
      { name: "South", phone: "555-1002", rate: 1100, level: "Silver" },
    ]);
    const shown = await publish(suppliers, { rows: "copy" });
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
    await w.save(
      author,
      shown,
      (await text(shown)).replace("label: Phone", "label: Telephone"),
    );
    const again = await w.approve(w.owner, await w.propose(author, shown));
    assert.equal(again.status, 201, again.body);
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
   * A transaction that has run `sql` and stays open: `{ pid, end }`, closed
   * with the test `s` at the latest. On a connection of its own: a store's
   * transaction runs no LOCK, and ends when it is idle too long.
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
});
