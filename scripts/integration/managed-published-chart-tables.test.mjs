/**
 * DG-593: an approval publishes a chart that reads a table only with the fixed
 * copy of its rows that the request was sent with, on its own database. The
 * copy is taken here by the function a submission will call, because no request
 * takes one yet. The approval asks the tables behind it again, under lock,
 * whether their rows may still be shown; it asks for nobody's right to them and
 * never takes a copy itself. Anything else answers 409 in one of two fixed
 * sentences, writes nothing and leaves every copy under its request.
 *
 * Each subtest names the change that turns it red ("Revert").
 *
 * Run: node scripts/test-managed-db.mjs --suite managed-published-chart-tables
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import {
  CHART_COPY_CHANGED,
  TABLE_COPY_CHANGED,
  copyRefusalMessage,
} from "../../server/managed/approval-copy-refusals.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import { chartText } from "./helpers/chart-of-table.mjs";
import { chartCopies, heldBy } from "./helpers/published-chart-tables.mjs";
import { personalFolders } from "./personal-folders.mjs";
import { call, templateWorld } from "./template-versions-fixture.mjs";

const CHART_CHANGED =
  "The chart has changed since this was sent. Send it again.";
const TABLE_CHANGED =
  "A table behind this request has changed since it was sent. Send it again.";

const definition = (title, one, columns, views = "") =>
  `table: 1
title: ${title}
one: ${one}
columns:
${columns.map((column) => `  - { ${column} }`).join("\n")}
views:
  - { id: all, name: All, kind: grid }
${views}`;
const suppliersText = (title) =>
  definition(title, "supplier", [
    "key: name, label: Name, type: text",
    "key: phone, label: Phone, type: text",
    "key: rate, label: Day rate, type: number",
  ]);
const TWICE =
  'key: twice, label: Twice, type: formula, formula: "{qty} * 31337"';
// `days` is used by the view's sort alone, `rate` by its filter alone and
// `qty` through the formula alone.
const ordersText = (title, suppliers) =>
  definition(
    title,
    "order",
    [
      "key: no, label: Order, type: text",
      "key: days, label: Days, type: number",
      "key: qty, label: Quantity, type: number",
      `key: sup, label: Supplier, type: link, table: ws/${suppliers}`,
      "key: rate, label: Rate, type: lookup, via: sup, column: rate",
      TWICE,
    ],
    "  - { id: dear, name: Dear, kind: grid, filters: [{ key: rate, op: above, value: '5' }], sort: { key: days, desc: true } }\n",
  );
const COLUMNS = [
  ["no", "text"],
  ["twice", "number"],
];
const readsTable = (table, title, columns = COLUMNS) =>
  chartText({
    table,
    view: "dear",
    columns,
    encoding: { x: columns[0][0], y: columns[1][0] },
  }).replace("Chart of a table", title);
const inlineChart = (title) =>
  JSON.stringify({
    chart: 1,
    title,
    form: "bars",
    data: {
      columns: [
        { key: "no", type: "text" },
        { key: "twice", type: "number" },
      ],
      rows: [
        ["Own", 1],
        ["Rows", 2],
      ],
    },
    encoding: { x: "no", y: "twice" },
    parts: [{ id: "chart", kind: "chart" }],
  });

test("DG-593 an approval publishes a chart with the rows its request was sent with", async (t) => {
  const w = await templateWorld(t, {
    services: {
      apiKeyPepper: Buffer.alloc(32, 9).toString("base64url"),
      mcpEnabled: true,
    },
  });
  const { author, owner, stranger, db } = w;
  const erin = await w.employee("Erin", [w.adminGroup]);
  const rita = await w.employee("Rita");
  await w.grant(w.brand, rita, "reader");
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
  const toPublic = Object.values(area.children)[0].id;
  const personal = (
    await personalFolders(folders, {
      actor: author.actor,
      requestId: randomUUID(),
    })
  ).children["personal-documents"].id;
  const copies = chartCopies(w);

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
  const document = (id) => `/api/v1/documents/${id}`;
  const rowsPath = (id) => `/api/v1/tables/${id}/rows`;
  const create = async (title, yaml, folderId = personal, who = author) =>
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
  const add = async (id, rows, who = author) =>
    ok(
      await send(who, "POST", rowsPath(id), {
        rows: rows.map((cells) => ({ cells })),
      }),
      201,
    ).rows.map((row) => row.id);
  const change = async (id, rowId, cells, who = author) => {
    const { version } = ok(await send(who, "GET", rowsPath(id))).rows.find(
      (row) => row.id === rowId,
    );
    ok(
      await send(who, "PATCH", rowsPath(id), {
        rows: [{ rowId, version, cells }],
      }),
    );
  };
  /** Sends the next definition of a table; the answer is the caller's to judge. */
  const revise = async (id, edit, who = author) => {
    const { headers } = await send(who, "GET", document(id));
    const { rows } = await db.query(
      "SELECT r.id, convert_from(r.source_bytes,'UTF8') AS text FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1",
      [id],
    );
    const yaml = edit(rows[0].text);
    assert.notEqual(yaml, rows[0].text);
    return send(
      who,
      "POST",
      `${document(id)}/revisions`,
      {
        expectedRevisionId: rows[0].id,
        yaml,
        schemaVersion: "1",
        summary: "Changed",
      },
      { "If-Match": headers.etag },
    );
  };
  const trash = async (id, who = author) => {
    const { headers } = await send(who, "GET", document(id));
    const res = await send(who, "DELETE", document(id), undefined, {
      "If-Match": headers.etag,
    });
    assert.ok([200, 204].includes(res.status), res.body);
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
  const fixture = async (...statements) => {
    await db.query("BEGIN");
    try {
      await db.query("SET LOCAL session_replication_role = replica");
      for (const [sql, values] of statements) await db.query(sql, values);
      await db.query("COMMIT");
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    }
  };

  /** Two tables of the author, filled; `folderId` holds both. */
  const tables = async (title, folderId = personal) => {
    const suppliers = await create(
      `${title} suppliers`,
      suppliersText(`${title} suppliers`),
      folderId,
    );
    const [dear, cheap] = await add(suppliers, [
      { name: "North", phone: "555-1001", rate: 10 },
      { name: "South", phone: "555-1002", rate: 2 },
    ]);
    const orders = await create(
      `${title} orders`,
      ordersText(`${title} orders`, suppliers),
      folderId,
    );
    const rows = await add(orders, [
      { no: "A1", days: 1, qty: 3, sup: [{ id: dear }] },
      { no: "A2", days: 5, qty: 5, sup: [{ id: cheap }] },
      { no: "A3", days: 9, qty: 7, sup: [{ id: dear }] },
    ]);
    return { suppliers, orders, rows };
  };
  /** What the view `dear` shows of them, in its order. */
  const SHOWN = [
    { no: "A3", twice: 7 * 31337 },
    { no: "A1", twice: 3 * 31337 },
  ];
  /** Those tables and a chart of the author in Brand that reads the orders. */
  const world = async (title, folderId) => {
    const made = await tables(title, folderId);
    const chart = await copies.createChart(
      author,
      w.brand.id,
      `${title} chart`,
      readsTable(made.orders, `${title} chart`),
    );
    return { ...made, title, chart };
  };
  const asked = (table, more = {}) => ({
    sourceDocumentId: table,
    view: "dear",
    columns: COLUMNS.map(([key, type]) => ({ key, type })),
    ...more,
  });
  /** A request for the chart of `made` with the copy of its rows; `more` changes what is copied. */
  const request = async (made, { revisionId, ...more } = {}) => {
    const proposal = await w.propose(author, made.chart);
    const [taken] = await copies.take(
      author,
      {
        shownIn: made.chart,
        proposalId: proposal.id,
        chartRevisionId: revisionId ?? proposal.submittedRevisionId,
      },
      [asked(made.orders, more)],
    );
    return { proposal, taken };
  };
  const publicationOf = async (id) => (await w.record(id)).publicationId;

  /** What an approval writes, whoever it is about. */
  const written = async () =>
    (
      await db.query(
        `SELECT (SELECT count(*)::int FROM documents) AS documents,
          (SELECT count(*)::int FROM revisions) AS revisions,
          (SELECT count(*)::int FROM proposals) AS proposals,
          (SELECT count(*)::int FROM proposals WHERE status='submitted') AS open,
          (SELECT count(*)::int FROM publications) AS publications`,
      )
    ).rows[0];
  /** `res` refuses in the sentence `said` and tells nothing else. */
  const saysOnly = (res, said, words) => {
    assert.equal(res.status, 409, res.body);
    assert.equal(res.json.code, "conflict", res.body);
    assert.ok(typeof res.json.error === "string" && res.json.error, res.body);
    assert.equal(res.json.error, said);
    for (const word of [
      ...words,
      ...["taken", "twice", "Twice", "qty", "rate", "days", "555-"],
      ...["column-", "table-", "copy-missing", "source-left", "refusal"],
      ...[CHART_COPY_CHANGED, TABLE_COPY_CHANGED],
    ])
      assert.ok(!res.body.includes(word), `${word}: ${res.body}`);
  };
  /** The approval is refused in `said`, writes nothing and leaves the copies where they are. */
  const refuses = async (made, { proposal }, said, who = owner) => {
    const state = async () => ({
      counts: await written(),
      copies: await copies.copiesOf(proposal.id),
      publicationId: await publicationOf(made.chart),
    });
    const before = await state();
    assert.ok(before.copies.length);
    saysOnly(await w.approve(who, proposal), said, [
      ...[made.orders, made.suppliers, made.title],
    ]);
    assert.deepEqual(await state(), before);
    const { rows } = await db.query(
      "SELECT status FROM proposals WHERE id=$1",
      [proposal.id],
    );
    assert.equal(rows[0].status, "submitted");
  };
  /** The approval goes; answers the publication it made. */
  const goes = async (made, { proposal }, who = owner) => {
    const res = await w.approve(who, proposal);
    assert.equal(res.status, 201, res.body);
    assert.ok(!res.body.includes("taken"), res.body);
    return publicationOf(made.chart);
  };

  await t.test("the two sentences are these", () => {
    assert.equal(copyRefusalMessage(CHART_COPY_CHANGED), CHART_CHANGED);
    assert.equal(copyRefusalMessage(TABLE_COPY_CHANGED), TABLE_CHANGED);
  });

  // Case 28. Revert: look the copy up by chart, without the request its
  // publication names (`publishedRows`, `fixedCopyOf`).
  await t.test("each publication keeps the rows it was sent with", async () => {
    const made = await world("Twice published");
    const first = await request(made);
    const one = await goes(made, first);
    assert.deepEqual(await copies.shown(one, made.orders, "dear"), SHOWN);

    await change(made.orders, made.rows[0], { qty: 4 });
    await copies.writeChart(
      author,
      made.chart,
      readsTable(made.orders, "Twice published, again"),
    );
    const second = await request(made);
    assert.notEqual(second.taken.storeId, first.taken.storeId);
    // While the second waits, the first is what is shown.
    assert.deepEqual(await copies.shown(one, made.orders, "dear"), SHOWN);
    const two = await goes(made, second);
    assert.notEqual(two, one);
    assert.deepEqual(await copies.shown(one, made.orders, "dear"), SHOWN);
    assert.deepEqual(await copies.shown(two, made.orders, "dear"), [
      SHOWN[0],
      { no: "A1", twice: 4 * 31337 },
    ]);
  });

  // Case 13. Revert: leave `published` out of the recheck (`recheckCopies`).
  // The approval asks about the tables in Public the copy relied on.
  for (const [name, leave] of [
    [
      "left Public",
      async ({ shown, team }) => {
        const preview = ok(
          await send(erin, "POST", `${document(shown)}/move-preview`, {
            destinationFolderId: team,
          }),
        );
        ok(
          await send(
            erin,
            "POST",
            `${document(shown)}/move`,
            {
              previewId: preview.id,
              destinationFolderId: team,
              expectedDestinationEtag: preview.destinationEtag,
              acknowledgeExposure: preview.broadensAccess,
            },
            { "If-Match": preview.sourceEtag },
          ),
        );
      },
    ],
    [
      "was published again",
      async ({ draft, row, publish }) => {
        await change(draft, row, { rate: 11 }, owner);
        await publish();
      },
    ],
  ])
    await t.test(
      `a table in Public the rows relied on ${name}: refused`,
      async () => {
        const title = `Relied ${name}`;
        const draft = await create(
          `${title} suppliers`,
          suppliersText(`${title} suppliers`),
          w.brand.id,
          owner,
        );
        const [row] = await add(
          draft,
          [{ name: "North", phone: "555-1001", rate: 10 }],
          owner,
        );
        const publish = async () => {
          const before = await w.record(draft);
          if (before.publishedAs)
            await w.save(
              owner,
              draft,
              suppliersText(`${title} suppliers again`),
            );
          const d = await w.record(draft);
          const proposal = ok(
            await send(owner, "POST", "/api/v1/proposals", {
              ...(d.publishedAs
                ? { targetDocumentId: d.publishedAs }
                : { targetFolderId: toPublic }),
              submittedDocumentId: draft,
              submittedRevisionId: d.headRevisionId,
              expectedPublicationId: d.publishedAs
                ? await publicationOf(d.publishedAs)
                : null,
              summary: "For everyone",
              rows: "copy",
            }),
            201,
          );
          const res = await w.approve(erin, proposal);
          assert.equal(res.status, 201, res.body);
        };
        await publish();
        const shown = (await w.record(draft)).publishedAs;
        const [there] = ok(await send(author, "GET", rowsPath(shown))).rows;
        const orders = await create(
          `${title} orders`,
          ordersText(`${title} orders`, shown),
        );
        await add(orders, [
          { no: "A1", days: 1, qty: 3, sup: [{ id: there.id }] },
        ]);
        const used = [
          ["no", "text"],
          ["rate", "number"],
        ];
        const chart = await copies.createChart(
          author,
          w.brand.id,
          `${title} chart`,
          readsTable(orders, `${title} chart`, used),
        );
        const made = { title, suppliers: shown, orders, chart };
        const columns = used.map(([key, type]) => ({ key, type }));
        const waits = await request(made, { columns });
        assert.deepEqual(waits.taken.published, {
          [shown]: await publicationOf(shown),
        });
        // In a folder whose people the author is one of: the table itself stays readable.
        const team = (
          await w.restricted(`Team: ${title}`, erin, [[author, "contributor"]])
        ).id;
        await leave({ shown, draft, row, publish, team });
        ok(await send(author, "GET", rowsPath(shown)));
        await refuses(made, waits, TABLE_CHANGED);
      },
    );

  // Case 35. Revert: look a copy up without a publication (by chart alone).
  await t.test(
    "the rows of a request that waits or ended are shown to no reader",
    async () => {
      const made = await world("Waiting");
      await copies.writeChart(author, made.chart, inlineChart("Waiting"));
      const published = await w.approve(
        owner,
        await w.propose(author, made.chart),
      );
      assert.equal(published.status, 201, published.body);
      const publicationId = await publicationOf(made.chart);
      const publishedRevision = (await w.record(made.chart)).headRevisionId;
      const draft = await copies.writeChart(
        author,
        made.chart,
        readsTable(made.orders, "Waiting, from a table"),
      );
      /** Everything a reader can ask for that could hold those rows. */
      const readerSees = async () => {
        const out = [];
        for (const path of [
          `/api/v1/charts/${made.chart}/rows?revisionId=${publishedRevision}`,
          `/api/v1/charts/${made.chart}/rows?revisionId=${draft}`,
          `/api/v1/charts/${made.chart}/rows?publicationId=${publicationId}`,
          `${document(made.chart)}/published`,
          rowsPath(made.orders),
          `${rowsPath(made.orders)}/${made.rows[0]}/changes`,
        ]) {
          const { status, json } = await send(rita, "GET", path);
          assert.ok(!JSON.stringify(json).includes("A3"), path);
          // A refusal carries the id of its request.
          const { requestId: _requestId, ...body } = json ?? {};
          // A snapshot draws a new id for itself at every read.
          if (body.snapshot?.root) {
            const { snapshotId: _snapshotId, ...root } = body.snapshot.root;
            body.snapshot = { ...body.snapshot, root };
          }
          out.push([path, status, body]);
        }
        out.push(await copies.shown(publicationId, made.orders, "dear"));
        return out;
      };
      const before = await readerSees();
      assert.equal(before.at(-1), null);
      for (const end of [
        (proposal) => decide(author, proposal, "withdraw"),
        (proposal) => decide(owner, proposal, "reject"),
      ]) {
        const { proposal } = await request(made);
        assert.equal((await copies.copiesOf(proposal.id)).length, 1);
        assert.deepEqual(await readerSees(), before);
        await end(proposal);
        assert.deepEqual(await readerSees(), before);
      }
    },
  );

  // Case 36. Revert: take the rows at the approval, as the approver.
  await t.test(
    "an approver without the table publishes the rows and still cannot open it",
    async () => {
      const made = await world("Not mine");
      const closed = async () => {
        for (const path of [
          document(made.orders),
          rowsPath(made.orders),
          `${rowsPath(made.orders)}/${made.rows[0]}/changes`,
        ]) {
          const res = await send(owner, "GET", path);
          assert.equal(res.status, 404, res.body);
          assert.ok(!res.body.includes("A1"), res.body);
        }
      };
      await closed();
      const publicationId = await goes(made, await request(made));
      assert.deepEqual(
        await copies.shown(publicationId, made.orders, "dear"),
        SHOWN,
      );
      await closed();
    },
  );

  // Case 86. Revert: ask the sender's right again at the approval.
  await t.test(
    "a sender who lost the table since: what was sent is approved",
    async () => {
      const team = await w.restricted("Team of another", stranger, [
        [author, "contributor"],
      ]);
      const made = await world("Lost", team.id);
      const waits = await request(made);
      await fixture(
        [
          "UPDATE documents SET owner_id=$2 WHERE id=ANY($1::uuid[])",
          [[made.orders, made.suppliers], stranger.actor.id],
        ],
        [
          "DELETE FROM folder_grants WHERE folder_id=$1 AND object_id=$2",
          [team.id, author.actor.objectId],
        ],
      );
      for (const id of [made.orders, made.suppliers])
        assert.equal((await send(author, "GET", rowsPath(id))).status, 404);
      const publicationId = await goes(made, waits);
      assert.deepEqual(
        await copies.shown(publicationId, made.orders, "dear"),
        SHOWN,
      );
    },
  );

  // Case 87. Revert: trust the sending, without asking again.
  await t.test(
    "a table in the Trash refuses, the linked one as well",
    async () => {
      for (const one of ["orders", "suppliers"]) {
        const made = await world(`Trashed ${one}`);
        const waits = await request(made);
        await trash(made[one]);
        await refuses(made, waits, TABLE_CHANGED);
      }
    },
  );

  const replaced = (from, to) => (text) => {
    assert.ok(text.includes(from), text);
    return text.replace(from, to);
  };
  const internal = (key) =>
    replaced(`key: ${key},`, `key: ${key}, internal: true,`);
  // Case 88. Revert: ask about the chart's own table only (the filter's case),
  // or about the columns asked for only (sort, filter and formula).
  const CHANGES = [
    ["a shown column is internal", "orders", internal("twice")],
    ["a shown column is gone", "orders", replaced(`  - { ${TWICE} }\n`, "")],
    [
      "the formula of a shown column changed",
      "orders",
      replaced("{qty} * 31337", "{qty} * 2"),
    ],
    ["the formula reads an internal column", "orders", internal("qty")],
    ["the sort reads an internal column", "orders", internal("days")],
    ["the filter reads an internal column", "suppliers", internal("rate")],
  ];
  await t.test(
    "a used column that changed since refuses the approval",
    async () => {
      for (const [name, one, edit] of CHANGES) {
        const made = await world(`Changed, ${name}`);
        const waits = await request(made);
        ok(await revise(made[one], edit), 201);
        await refuses(made, waits, TABLE_CHANGED);
      }
    },
  );
  await t.test(
    "a change that no used column sees leaves the approval open",
    async () => {
      const made = await world("Only a name");
      const waits = await request(made);
      ok(
        await revise(made.orders, replaced("label: Twice", "label: Double")),
        201,
      );
      ok(await revise(made.suppliers, internal("phone")), 201);
      const publicationId = await goes(made, waits);
      assert.deepEqual(
        await copies.shown(publicationId, made.orders, "dear"),
        SHOWN,
      );
    },
  );

  /**
   * Runs `during(pid)` while a second connection holds what `sql` locks, `pid`
   * being the connection of the approval that waits for it; then lets go.
   */
  const whileHeld = async ([sql, values], proposal, during) => {
    let letGo, holding;
    const released = new Promise((done) => (letGo = done));
    const held = new Promise((done, fail) => (holding = { done, fail }));
    const holder = w.store
      .transaction(async (tx) => {
        const { rows } = await tx.query("SELECT pg_backend_pid() AS pid");
        assert.equal((await tx.query(sql, values)).rows.length, 1);
        holding.done(rows[0].pid);
        await released;
      })
      .catch((error) => {
        holding.fail(error);
        throw error;
      });
    let approval;
    try {
      const pid = await held;
      approval = w.approve(owner, proposal);
      const waiting = await heldBy(db, pid);
      assert.ok(waiting, "the approval never waited");
      await during(waiting);
    } finally {
      letGo();
      await holder;
    }
    return approval;
  };

  // Case 89. Revert: ask before the locks (`recheckCopies` before
  // `lockDocuments` in `approveIn`): then each of these answers 201. The
  // Trash is not among them: it needs the policy lock alone, which a running
  // approval shares, so it lands before one (case 87) or after it.
  await t.test(
    "what changed just before the approval locked it counts",
    async () => {
      for (const [name, one, edit] of CHANGES) {
        const made = await world(`Meanwhile, ${name}`);
        const waits = await request(made);
        const before = {
          counts: await written(),
          copies: await copies.copiesOf(waits.proposal.id),
        };
        const res = await whileHeld(
          ["SELECT id FROM documents WHERE id=$1 FOR UPDATE", [made.chart]],
          waits.proposal,
          async () => {
            ok(await revise(made[one], edit), 201);
          },
        );
        saysOnly(res, TABLE_CHANGED, [made.orders, made.suppliers, made.title]);
        assert.deepEqual(
          {
            counts: await written(),
            copies: await copies.copiesOf(waits.proposal.id),
          },
          {
            ...before,
            counts: {
              ...before.counts,
              revisions: before.counts.revisions + 1,
            },
          },
        );
      }
    },
  );
  await t.test(
    "what changes after the approval asked waits for its end",
    async () => {
      const made = await world("Afterwards");
      const waits = await request(made);
      let later;
      const res = await whileHeld(
        [
          "SELECT id FROM table_stores WHERE id=$1 FOR UPDATE",
          [waits.taken.storeId],
        ],
        waits.proposal,
        async (approval) => {
          later = revise(made.orders, internal("twice"));
          assert.ok(await heldBy(db, approval), "the change did not wait");
        },
      );
      assert.equal(res.status, 201, res.body);
      ok(await later, 201);
      assert.deepEqual(
        await copies.shown(
          await publicationOf(made.chart),
          made.orders,
          "dear",
        ),
        SHOWN,
      );
    },
  );

  // Case 92. Revert: take the missing copy at the approval.
  await t.test(
    "a request without the copy of exactly this chart is refused",
    async () => {
      const earlier = await world("Earlier version");
      const old = await copies.headOf(earlier.chart);
      await copies.writeChart(
        author,
        earlier.chart,
        readsTable(earlier.orders, "Earlier version, changed"),
      );
      await refuses(
        earlier,
        await request(earlier, { revisionId: old }),
        CHART_CHANGED,
      );

      const view = await world("Another view");
      await refuses(view, await request(view, { view: null }), CHART_CHANGED);

      const less = await world("A column less");
      await refuses(
        less,
        await request(less, { columns: [{ key: "no", type: "text" }] }),
        CHART_CHANGED,
      );
    },
  );
  await t.test(
    "a copy whose record is missing or not whole is no copy",
    async () => {
      const made = await world("Not whole");
      const waits = await request(made);
      const { storeId } = waits.taken;
      const [{ shown_columns: whole }] = (
        await db.query("SELECT shown_columns FROM table_stores WHERE id=$1", [
          storeId,
        ])
      ).rows;
      const keeps = (value) =>
        fixture([
          "UPDATE table_stores SET shown_columns=$2::jsonb WHERE id=$1",
          [storeId, JSON.stringify(value)],
        ]);
      const { taken, ...without } = whole;
      assert.ok(taken);
      const { used, ...unused } = taken;
      assert.ok(used);
      await keeps(without);
      await refuses(made, waits, CHART_CHANGED);
      for (const bad of [null, 7, "x", [], {}, unused]) {
        await keeps({ ...without, taken: bad });
        await refuses(made, waits, CHART_CHANGED);
      }
      // Whole again, the same request goes.
      await keeps(whole);
      await goes(made, waits);
    },
  );
  await t.test(
    "a request sent without any copy answers as before",
    async () => {
      const made = await world("Never taken");
      const proposal = await w.propose(author, made.chart);
      const counts = await written();
      const res = await w.approve(owner, proposal);
      assert.equal(res.status, 422, res.body);
      assert.deepEqual(
        res.json.problems.map(({ code }) => code),
        ["reads-table"],
      );
      for (const id of [made.orders, made.suppliers])
        assert.ok(!res.body.includes(id), res.body);
      assert.deepEqual(await written(), counts);
      assert.equal(await publicationOf(made.chart), null);
    },
  );
});
