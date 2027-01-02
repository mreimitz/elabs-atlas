/**
 * DG-593: what is answered of a chart that reads a table, once it waits in a
 * request or is published: the fixed copy of its rows, and never the table as it
 * is now, on its own database. The reviewer of a request reads the rows that go
 * out with it; nobody else does. No request takes a copy by itself yet, so the
 * helper takes it as a submission will.
 *
 * Each subtest names the change that turns it red ("Revert").
 *
 * Run: node scripts/test-managed-db.mjs --suite managed-chart-copy-reads
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { readCopyRows } from "../../server/managed/chart-copy-rows.mjs";
import { blockingChartChecks } from "../../server/managed/chart-publish-checks.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { MCP_PATH } from "../../server/managed/routes/mcp.mjs";
import { createServiceContext } from "../../server/managed/service-context.mjs";
import { createTableRowServices } from "../../server/managed/table-row-services.mjs";
import { runTrashPurge } from "../../server/managed/trash-purge.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import { chartText } from "./helpers/chart-of-table.mjs";
import {
  chartCopies,
  figuresChart,
} from "./helpers/published-chart-tables.mjs";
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
    "key: rate, label: Day rate, type: number",
  ]);
const ordersText = (title, suppliers) =>
  definition(title, "order", [
    "key: no, label: Order, type: text",
    "key: secret, label: Hush, type: text",
    `key: sup, label: Supplier, type: link, table: ws/${suppliers}`,
    "key: rate, label: Rate, type: lookup, via: sup, column: rate",
  ]);
const ORDER_COLUMNS = [
  ["no", "text"],
  ["rate", "number"],
];
/** What a request answers once a table behind it changed in a way that matters, with its day. */
const closedRows = (asOf) => ({
  status: "unavailable",
  asOf,
  cannotPublish: [
    "A table behind this request has changed since it was sent. Send it again.",
  ],
});
/** What no answer about fixed rows may hold, whoever reads it. */
const SERVER_ONLY = ["taken", "seqs", "storeId", "rowsVersion", "changeSeq"];

test("DG-593 a published chart and a waiting one are read from their fixed rows", async (t) => {
  const w = await templateWorld(t, {
    services: {
      apiKeyPepper: Buffer.alloc(32, 9).toString("base64url"),
      mcpEnabled: true,
    },
  });
  // The tables are in the author's Personal area: the owner of Brand reviews its
  // charts and, like its reader Rita, cannot open them.
  const { author, owner, db } = w;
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
  const rowsPath = (id) => `/api/v1/tables/${id}/rows`;
  const tableRows = async (id) =>
    ok(await send(author, "GET", rowsPath(id))).rows;
  const rowNamed = async (id, key, name) => {
    const row = (await tableRows(id)).find(({ cells }) => cells[key] === name);
    assert.ok(row, name);
    return row;
  };
  const change = async (id, key, name, cells) => {
    const { id: rowId, version } = await rowNamed(id, key, name);
    ok(
      await send(author, "PATCH", rowsPath(id), {
        rows: [{ rowId, version, cells }],
      }),
    );
  };
  const remove = async (id, ...names) => {
    const rows = [];
    for (const name of names) {
      const { id: rowId, version } = await rowNamed(id, "name", name);
      rows.push({ rowId, version });
    }
    ok(await send(author, "DELETE", rowsPath(id), { rows }));
  };

  /** What the rows route answers `who` of the version `{ publicationId | proposalId | revisionId }`. */
  const ask = (who, chart, version) =>
    send(
      who,
      "GET",
      `/api/v1/charts/${chart}/rows?${new URLSearchParams(version)}`,
    );
  const read = async (who, chart, version) => {
    const res = await ask(who, chart, version);
    const answer = ok(res);
    for (const word of SERVER_ONLY)
      assert.ok(!res.body.includes(`"${word}"`), `${word}: ${res.body}`);
    return answer;
  };
  const values = (answer, keys = ["name", "n"]) => {
    assert.equal(answer.status, "rows", JSON.stringify(answer));
    return answer.rows.map(({ cells }) => keys.map((key) => cells[key]));
  };
  /** The same answer as for an id that does not exist. */
  const notFound = async (who, chart, version) => {
    const [name] = Object.keys(version);
    const [res, none] = [
      await ask(who, chart, version),
      await ask(who, chart, { [name]: randomUUID() }),
    ];
    assert.equal(res.status, 404, res.body);
    const said = ({ status, json: { requestId: _id, ...rest } }) => ({
      status,
      ...rest,
    });
    assert.deepEqual(said(res), said(none));
  };
  /** `who` owns `folder` too: the owner and the grant that goes with it, which the policy wants both. */
  const owns = (folder, who) =>
    w.store.transaction(
      async (tx) => {
        await tx.query(
          "INSERT INTO folder_owners(folder_id,subject_id) VALUES($1,$2)",
          [folder.id, who.actor.id],
        );
        await tx.grants.add({
          folderId: folder.id,
          tenantId,
          principalType: "user",
          objectId: who.actor.objectId,
          role: "folder-owner",
        });
      },
      { policyMutation: true },
    );
  /** `who` has no role in `folder` any more. */
  const leaves = (folder, who) =>
    w.store.transaction(
      async (tx) => {
        await tx.query(
          "DELETE FROM folder_owners WHERE folder_id=$1 AND subject_id=$2",
          [folder.id, who.actor.id],
        );
        await tx.query(
          "DELETE FROM folder_grants WHERE folder_id=$1 AND object_id=$2",
          [folder.id, who.actor.objectId],
        );
      },
      { policyMutation: true },
    );
  const throwAway = async (who, table) => {
    const path = `/api/v1/documents/${table}`;
    const { headers } = await send(who, "GET", path);
    const gone = await send(who, "DELETE", path, undefined, {
      "If-Match": headers.etag,
    });
    assert.ok([200, 204].includes(gone.status), gone.body);
  };
  /**
   * The purge meets a table that has been in the Trash for months: it leaves the
   * table there, because the chart's fixed copy outside it still shows its values.
   */
  const purgeKeeps = async (table) => {
    await db.query("BEGIN");
    try {
      await db.query("SET LOCAL session_replication_role = replica");
      await db.query(
        "UPDATE documents SET deleted_at='2024-01-01 00:00:00+00' WHERE id=$1",
        [table],
      );
      await db.query(
        "UPDATE subjects SET atlas_administrator=true WHERE id=$1",
        [erin.actor.id],
      );
      await db.query("COMMIT");
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    }
    const run = (options) =>
      runTrashPurge({
        client: db,
        actorId: erin.actor.id,
        purgeAfterDays: 30,
        now: "2024-03-01 00:00:00+00",
        ...options,
      });
    const plan = await run({});
    const done = await run({ apply: true, expectPlan: plan.planDigest });
    assert.deepEqual(
      done.entries
        .filter((entry) => entry.id === table)
        .map((entry) => [entry.result, entry.reason]),
      [["skipped", "copied:table_stores.source_store_id"]],
    );
  };
  const publicationOf = async (id) => (await w.record(id)).publicationId;

  const FIGURES = [
    ["North", 10],
    ["South", 20],
    ["West", 30],
  ];
  /** A table of the author and a chart of it in `folder`. */
  const figures = async (title, folder = w.brand, rows = FIGURES) => {
    const table = await copies.createFigures(author, personal, title, rows);
    const chart = await copies.createChart(
      author,
      folder.id,
      `${title} chart`,
      figuresChart(table, `${title} chart`),
    );
    return { title, table, chart };
  };
  /** The request for the chart as it is now, with the copy of its rows. */
  const request = async ({ chart, table }) => {
    const proposal = await w.propose(author, chart);
    const [taken] = await copies.takeFigures(author, proposal, chart, table);
    return { proposal, taken, version: { proposalId: proposal.id } };
  };
  const approve = async ({ chart }, { proposal }, who = owner) => {
    const res = await w.approve(who, proposal);
    assert.equal(res.status, 201, res.body);
    return { publicationId: await publicationOf(chart) };
  };
  const publish = async (made) => approve(made, await request(made));
  const published = async (...args) => {
    const made = await figures(...args);
    return { ...made, version: await publish(made) };
  };
  /**
   * Two tables, the orders looking into the suppliers, and a chart of the orders. All three are the
   * author's, the tables in their Personal area; or `maker`'s in two folders, and `chartOwner`'s.
   */
  const orders = async (
    title,
    {
      maker = author,
      suppliersIn = personal,
      ordersIn = personal,
      chartOwner = author,
    } = {},
  ) => {
    const create = async (folderId, name, yaml) =>
      ok(
        await send(maker, "POST", "/api/v1/documents", {
          folderId,
          title: name,
          kind: "table",
          yaml,
          schemaVersion: "1",
          dependencySelections: [],
        }),
        201,
      ).id;
    const add = async (id, rows) =>
      ok(
        await send(maker, "POST", rowsPath(id), {
          rows: rows.map((cells) => ({ cells })),
        }),
        201,
      ).rows.map((row) => row.id);
    const suppliers = await create(
      suppliersIn,
      `${title} suppliers`,
      suppliersText(`${title} suppliers`),
    );
    const [north] = await add(suppliers, [{ name: "North", rate: 10 }]);
    const table = await create(
      ordersIn,
      `${title} orders`,
      ordersText(`${title} orders`, suppliers),
    );
    await add(table, [
      { no: "A1", secret: "Hushed value", sup: [{ id: north }] },
    ]);
    const text = chartText({
      table,
      view: "all",
      columns: ORDER_COLUMNS,
      encoding: { x: "no", y: "rate" },
    });
    const chart = await copies.createChart(
      chartOwner,
      w.brand.id,
      `${title} chart`,
      text,
    );
    // What the author proposes is their own version.
    if (chartOwner !== author)
      await copies.writeChart(
        author,
        chart,
        `${text}\n# as the author has it\n`,
      );
    const requested = async () => {
      const proposal = await w.propose(author, chart);
      await copies.take(
        author,
        {
          shownIn: chart,
          proposalId: proposal.id,
          chartRevisionId: proposal.submittedRevisionId,
        },
        [
          {
            sourceDocumentId: table,
            view: "all",
            columns: ORDER_COLUMNS.map(([key, type]) => ({ key, type })),
          },
        ],
      );
      return { proposal, version: { proposalId: proposal.id } };
    };
    return { title, suppliers, table, chart, requested };
  };

  // Case 59. Revert: read the rows of the table as it is now for a request.
  await t.test("the reviewer sees the rows that are published", async () => {
    const made = await figures("Reviewed");
    const waits = await request(made);
    await change(made.table, "name", "North", { n: 11 });
    await copies.addFigures(author, made.table, [["Late", 99]]);
    const review = await read(owner, made.chart, waits.version);
    assert.deepEqual(values(review), FIGURES);
    assert.equal(review.cannotPublish, null);
    const version = await approve(made, waits);
    assert.deepEqual(values(await read(rita, made.chart, version)), FIGURES);
  });

  // Case 60. Revert: answer the copy by its request without deciding the right
  // to review (`requestReader`).
  await t.test(
    "the review opens nothing else, and ends with the decision or the role",
    async () => {
      const made = await orders("Closed");
      const waits = await made.requested();
      const mia = await w.employee("Mia");
      await owns(w.brand, mia);
      for (const who of [owner, mia]) {
        const res = await ask(who, made.chart, waits.version);
        assert.deepEqual(values(ok(res), ["no", "rate"]), [["A1", 10]]);
        for (const word of ["Hush", "secret", made.suppliers, made.title])
          assert.ok(!res.body.includes(word), `${word}: ${res.body}`);
        for (const id of [made.table, made.suppliers])
          assert.equal((await send(who, "GET", rowsPath(id))).status, 404);
      }
      await notFound(rita, made.chart, waits.version);
      await leaves(w.brand, mia);
      await notFound(mia, made.chart, waits.version);
      assert.equal(
        (await read(owner, made.chart, waits.version)).status,
        "rows",
      );
      await approve(made, waits);
      await notFound(owner, made.chart, waits.version);
      await notFound(rita, made.chart, waits.version);
    },
  );

  // A chart submitted by itself, read by the request alone. The author's own
  // entry goes to a folder, so there is no target and its id is nobody else's
  // business. Revert: answer `published` or the document with the rows
  // (`requestChartRowsIn`), or look the document up before `requestReader`.
  await t.test(
    "the reviewer reads a submitted chart by its request, which never names the document",
    async () => {
      // Only a Public folder takes a document sent to a folder; its owner reviews.
      const area = await folders.ensurePublicArea({
        actor: erin.actor,
        requestId: randomUUID(),
      });
      const made = await figures("Sent by itself", { id: personal });
      const { headRevisionId } = await w.record(made.chart);
      const proposal = ok(
        await send(author, "POST", "/api/v1/proposals", {
          targetFolderId: area.children["public-assets"].id,
          submittedDocumentId: made.chart,
          submittedRevisionId: headRevisionId,
          expectedPublicationId: null,
          summary: "For everyone",
        }),
        201,
      );
      await copies.takeFigures(author, proposal, made.chart, made.table);
      const version = { proposalId: proposal.id };
      const byRequest = (who, id = proposal.id) =>
        send(who, "GET", `/api/v1/proposals/${id}/chart-rows`);
      const said = [];
      const hides = (res) => {
        const whole = JSON.stringify([res.status, res.headers, res.body]);
        assert.ok(!whole.toLowerCase().includes(made.chart), whole);
        said.push(res.status);
        return res;
      };
      const first = hides(await byRequest(erin));
      assert.deepEqual(values(ok(first)), FIGURES);
      assert.equal(first.json.cannotPublish, null);
      for (const who of [erin, author])
        assert.equal(
          (await byRequest(who)).body,
          (await ask(who, made.chart, version)).body,
        );
      const plain = ({ status, json: { requestId: _id, ...rest } }) => ({
        status,
        ...rest,
      });
      const none = hides(await byRequest(erin, randomUUID()));
      assert.equal(none.status, 404);
      assert.deepEqual(plain(hides(await byRequest(rita))), plain(none));

      // Closed for a table that changed, then sent back: the author alone.
      await throwAway(author, made.table);
      assert.deepEqual(
        ok(hides(await byRequest(erin))),
        closedRows(first.json.asOf),
      );
      assert.deepEqual(ok(hides(await byRequest(author))), {
        status: "unavailable",
        asOf: first.json.asOf,
      });
      const path = `/api/v1/proposals/${proposal.id}`;
      const { headers } = await send(erin, "GET", path);
      ok(
        await send(
          erin,
          "POST",
          `${path}/decision`,
          { decision: "request-changes", comment: "Please look again." },
          { "If-Match": headers.etag },
        ),
      );
      assert.deepEqual(plain(hides(await byRequest(erin))), plain(none));
      assert.deepEqual(said, [200, 404, 404, 200, 200, 404]);

      // A request that submits no chart is one refusal.
      const { id: note } = ok(
        await send(author, "POST", "/api/v1/documents", {
          folderId: w.brand.id,
          title: "A note",
          kind: "doc",
          yaml: "# A note\n",
          schemaVersion: "1",
          dependencySelections: [],
        }),
        201,
      );
      const other = await w.propose(author, note);
      const refused = await byRequest(owner, other.id);
      assert.deepEqual(
        [refused.status, refused.json.code],
        [400, "invalid-request"],
      );
      assert.ok(!refused.body.includes(note), refused.body);
    },
  );

  // Revert: drop the charts' copies too when a request is sent back (`decideIn`); give the author the rows without the table's right
  // (`requestRowsIn`), or answer closed, Trash and gone each in its own way.
  // The chart is the owner's, so its author may not approve the request.
  await t.test(
    "an author who may not approve reads the rows with the table, without it the day alone",
    async () => {
      const ways = {
        "still theirs": null,
        closed: ({ folder }) => leaves(folder, author),
        "in the Trash": ({ table }) => throwAway(w.stranger, table),
        "kept by the purge": async ({ table }) => {
          await throwAway(w.stranger, table);
          await purgeKeeps(table);
        },
      };
      for (const [name, lose] of Object.entries(ways)) {
        const folder = await w.restricted(`Lent, ${name}`, w.stranger, [
          [author, "contributor"],
        ]);
        const title = `Lent ${name}`;
        const table = await copies.createFigures(
          w.stranger,
          folder.id,
          title,
          FIGURES,
        );
        const chart = await copies.createChart(
          owner,
          w.brand.id,
          title,
          figuresChart(table, title),
        );
        await copies.writeChart(
          author,
          chart,
          figuresChart(table, `${title}, again`),
        );
        const { proposal, version } = await request({ chart, table });
        const open = await read(author, chart, version);
        assert.deepEqual(values(open), FIGURES, name);
        assert.ok(!("cannotPublish" in open), name);

        await lose?.({ folder, table });
        const left = lose ? { status: "unavailable", asOf: open.asOf } : open;
        assert.deepEqual(await read(author, chart, version), left, name);
        // The owner reviews it: closed to them alone it is still theirs to read.
        const review = await read(owner, chart, version);
        if (name === "still theirs" || name === "closed") {
          assert.deepEqual(values(review), FIGURES, name);
          assert.equal(review.cannotPublish, null, name);
        } else assert.deepEqual(review, closedRows(open.asOf), name);

        const path = `/api/v1/proposals/${proposal.id}`;
        const { headers } = await send(owner, "GET", path);
        const sentBack = ok(
          await send(
            owner,
            "POST",
            `${path}/decision`,
            { decision: "request-changes", comment: "Please look again." },
            { "If-Match": headers.etag },
          ),
        );
        assert.equal(sentBack.status, "changes-requested", name);
        assert.deepEqual(await read(author, chart, version), left, name);
        await notFound(owner, chart, version);
      }
    },
  );

  // The copies of a table's own request go in every case. Revert: leave
  // `keepCharts` out of `decideIn`, or pass it for every decision.
  await t.test(
    "only a request sent back keeps the copies of its charts",
    async () => {
      const area = await folders.ensurePublicArea({
        actor: erin.actor,
        requestId: randomUUID(),
      });
      const ends = [
        ["request-changes", "changes-requested", erin, { own: 0, charts: 1 }],
        ["reject", "rejected", erin, { own: 0, charts: 0 }],
        ["withdraw", "withdrawn", author, { own: 0, charts: 0 }],
      ];
      for (const [decision, status, who, left] of ends) {
        const made = await orders(`Ends ${decision}`);
        const { headRevisionId } = await w.record(made.table);
        const proposal = ok(
          await send(author, "POST", "/api/v1/proposals", {
            targetFolderId: area.children["public-assets"].id,
            submittedDocumentId: made.table,
            submittedRevisionId: headRevisionId,
            expectedPublicationId: null,
            summary: "For everyone",
            sourceAnswers: [{ source: made.suppliers, answer: "show" }],
          }),
          201,
        );
        await copies.take(
          author,
          {
            shownIn: made.chart,
            proposalId: proposal.id,
            chartRevisionId: (await w.record(made.chart)).headRevisionId,
          },
          [
            {
              sourceDocumentId: made.table,
              view: "all",
              columns: ORDER_COLUMNS.map(([key, type]) => ({ key, type })),
            },
          ],
        );
        const kept = async () => {
          const { rows } = await db.query(
            "SELECT (source_document_id IS NOT NULL) AS chart FROM table_stores WHERE proposal_id=$1",
            [proposal.id],
          );
          const charts = rows.filter(({ chart }) => chart).length;
          return { own: rows.length - charts, charts };
        };
        const before = await kept();
        assert.ok(before.own > 0, decision);
        assert.equal(before.charts, 1, decision);

        const path = `/api/v1/proposals/${proposal.id}`;
        const { headers } = await send(who, "GET", path);
        const ended = ok(
          await send(
            who,
            "POST",
            `${path}/decision`,
            { decision, comment: "Not now." },
            { "If-Match": headers.etag },
          ),
        );
        assert.equal(ended.status, status, decision);
        assert.deepEqual(await kept(), left, decision);
      }
    },
  );

  // The right to the chart's own table decides, and it alone. Revert: answer an
  // author by the right to every table the copy was made from; or give the
  // author the rows without the right to the chart's table (`requestRowsIn`).
  await t.test(
    "an author without the table it looks into keeps the value as sent",
    async () => {
      const folder = (name) =>
        w.restricted(name, w.stranger, [[author, "contributor"]]);
      const suppliersIn = await folder("Lent suppliers");
      const ordersIn = await folder("Lent orders");
      const made = await orders("Looked up", {
        maker: w.stranger,
        suppliersIn: suppliersIn.id,
        ordersIn: ordersIn.id,
        chartOwner: owner,
      });
      const { version } = await made.requested();
      const opens = async (table) =>
        (await send(author, "GET", rowsPath(table))).status;
      const open = await read(author, made.chart, version);
      assert.deepEqual(values(open, ["no", "rate"]), [["A1", 10]]);
      assert.ok(!("cannotPublish" in open));

      await leaves(suppliersIn, author);
      assert.deepEqual(
        [await opens(made.table), await opens(made.suppliers)],
        [200, 404],
      );
      // The live table hides the value from them; the request shows what they sent.
      const live = ok(await send(author, "GET", rowsPath(made.table))).rows;
      assert.notEqual(live[0].cells.rate, 10);
      assert.deepEqual(await read(author, made.chart, version), open);

      await leaves(ordersIn, author);
      assert.equal(await opens(made.table), 404);
      assert.deepEqual(await read(author, made.chart, version), {
        status: "unavailable",
        asOf: open.asOf,
      });
    },
  );

  // Revert, each alone: leave the condition on the tenant, on the source or on
  // private answers out of `readCopyRows`.
  await t.test("only a fixed copy of this tenant is read as one", async () => {
    const made = await figures("Own rows");
    const { taken } = await request(made);
    const rowsOf = (asked) => w.store.read((tx) => readCopyRows(tx, asked));
    const copy = { storeId: taken.storeId, tenantId };
    assert.equal((await rowsOf(copy)).length, FIGURES.length);
    assert.equal(await rowsOf({ ...copy, tenantId: randomUUID() }), null);
    const { rows: own } = await db.query(
      "SELECT id FROM table_stores WHERE document_id=$1",
      [made.table],
    );
    assert.equal(own.length, 1);
    assert.equal(await rowsOf({ ...copy, storeId: own[0].id }), null);
    // The reader does not ask for the kind: the database lets no other kind name a source.
    await assert.rejects(
      db.query(
        "UPDATE table_stores SET source_document_id=document_id WHERE id=$1",
        [own[0].id],
      ),
      { constraint: "table_stores_source_document_check" },
    );
    // No path puts a private answer into a copy: written here by hand.
    await db.query(
      "UPDATE table_rows SET private_answer=true WHERE id=(SELECT id FROM table_rows WHERE store_id=$1 ORDER BY position, id LIMIT 1)",
      [taken.storeId],
    );
    assert.equal((await rowsOf(copy)).length, FIGURES.length - 1);
    // The same rows as what a table itself shows of another one.
    await db.query(
      "UPDATE table_stores SET source_document_id=NULL, source_view=NULL WHERE id=$1",
      [taken.storeId],
    );
    assert.equal(await rowsOf(copy), null);
  });

  // Two reads in one transaction of `store.read`: in the first the question
  // itself fails on PostgreSQL, or outlasts the read's 2 seconds. Revert: let
  // the error through in `copyRowsIn`; or ask without `tx.bounded`.
  await t.test(
    "a question the database refuses or stops closes the rows, and the next read goes on",
    async () => {
      const made = await figures("Unsure");
      const waits = await request(made);
      const open = await read(owner, made.chart, waits.version);
      for (const [statement, codes] of [
        ["SELECT 1/0", ["22012"]],
        // Stopped by the limit: no failure to log.
        ["SELECT pg_sleep(5)", []],
      ]) {
        const store = {
          ...w.store,
          read: (fn) =>
            w.store.read(async (tx) => [await fn(tx), await fn(tx)]),
        };
        const config = {
          store,
          tenantId,
          clock: Date.now,
          administratorEvidence: w.administratorEvidence,
          directory: w.directory,
        };
        const logged = [];
        let asks = 0;
        const services = createTableRowServices({
          ...config,
          context: createServiceContext(config),
          logger: (event) => logged.push(event),
          copiesStillGo: async (tx, { storeIds }) => {
            if (++asks === 1) await tx.query(statement);
            return new Map(storeIds.map((id) => [id, null]));
          },
        });
        const began = Date.now();
        const answers = await services.chartRows({
          actor: owner.actor,
          documentId: made.chart,
          proposalId: waits.proposal.id,
          publishChecks: blockingChartChecks,
        });
        assert.ok(Date.now() - began < 4500, statement);
        assert.deepEqual(answers, [closedRows(open.asOf), open], statement);
        assert.equal(asks, 2, statement);
        assert.deepEqual(
          logged.map(({ event, storeId, code }) => [event, storeId, code]),
          codes.map((code) => [
            "chart-rows-recheck-failed",
            waits.taken.storeId,
            code,
          ]),
          statement,
        );
      }
    },
  );

  // The first proof of `copiesStillGo` on PostgreSQL: it is asked by the real
  // `chartRows`, through the route, in a transaction of `store.read`. That it
  // takes no lock and writes nothing is shown in table-fixed-source.test.mjs.
  // Revert: read the rows of a request without asking `copiesStillGo`
  // (`requestRowsIn`).
  await t.test(
    "a column made internal since closes the rows of the request",
    async () => {
      const made = await orders("Made internal");
      const waits = await made.requested();
      const open = await read(owner, made.chart, waits.version);
      assert.deepEqual(values(open, ["no", "rate"]), [["A1", 10]]);
      // Nothing that matters changed: the definition is saved again as it was.
      const text = ordersText(`${made.title} orders`, made.suppliers);
      await w.save(author, made.table, `${text}# saved again\n`);
      const same = await read(owner, made.chart, waits.version);
      assert.deepEqual(values(same, ["no", "rate"]), [["A1", 10]]);
      const key = "key: no, label: Order,";
      assert.ok(text.includes(key));
      await w.save(
        author,
        made.table,
        text.replace(key, `${key} internal: true,`),
      );
      // The reviewer cannot open the table; its author can.
      assert.equal(
        (await send(owner, "GET", rowsPath(made.table))).status,
        404,
      );
      for (const who of [owner, author]) {
        const res = await ask(who, made.chart, waits.version);
        assert.deepEqual(ok(res), closedRows(open.asOf));
        for (const word of ["Order", "A1", "Rate", made.title, "internal"])
          assert.ok(!res.body.includes(word), `${word}: ${res.body}`);
      }
      await notFound(rita, made.chart, waits.version);
    },
  );

  // Case 61. Revert: leave `notes` out of the answer of a request. The note is
  // written into the copy: a chart whose column is made from a person cannot be
  // sent by the helper's figures.
  await t.test(
    "the reviewer reads what was left empty, without the table's title",
    async () => {
      const made = await figures("Noted");
      const waits = await request(made);
      assert.deepEqual(
        (await read(owner, made.chart, waits.version)).notes,
        [],
      );
      const changed = await db.query(
        "UPDATE table_stores SET shown_columns=jsonb_set(shown_columns,'{taken,notes}',$2::jsonb) WHERE id=$1 AND shown_columns ? 'taken'",
        [
          waits.taken.storeId,
          JSON.stringify([
            { code: "made-from-person", column: "n" },
            { code: "made-from-person", column: "gone" },
          ]),
        ],
      );
      assert.equal(changed.rowCount, 1);
      const words =
        "uses a person in a way that cannot be published yet, so it is left empty.";
      const { notes } = await read(owner, made.chart, waits.version);
      assert.deepEqual(notes, [
        `Number in the table ${words}`,
        `A column in the table ${words}`,
      ]);
      assert.deepEqual((await read(author, made.chart, waits.version)).notes, [
        `Number in ${made.title} ${words}`,
        `A column in ${made.title} ${words}`,
      ]);
    },
  );

  // Case 62. Revert: answer the rows from a list kept with the request.
  await t.test(
    "a row deleted while the request waits is in neither",
    async () => {
      const made = await figures("Deleted");
      const waits = await request(made);
      await remove(made.table, "South");
      const left = [FIGURES[0], FIGURES[2]];
      assert.deepEqual(
        values(await read(owner, made.chart, waits.version)),
        left,
      );
      const version = await approve(made, waits);
      assert.deepEqual(values(await read(rita, made.chart, version)), left);
    },
  );

  // Case 96. Revert: answer the time of the read as `asOf`.
  await t.test("the date is that of the copy", async () => {
    const made = await figures("Dated");
    const waits = await request(made);
    const { rows } = await db.query(
      "SELECT created_at AS at FROM table_stores WHERE id=$1",
      [waits.taken.storeId],
    );
    const at = rows[0].at.toISOString();
    await new Promise((done) => setTimeout(done, 50));
    await change(made.table, "name", "North", { n: 12 });
    for (const who of [owner, author])
      assert.equal((await read(who, made.chart, waits.version)).asOf, at);
    const version = await approve(made, waits);
    assert.equal((await read(rita, made.chart, version)).asOf, at);
  });

  // Case 97. Revert: compare only the change number of the chart's own table;
  // then, apart, answer the number.
  await t.test(
    "newer rows are a yes or a no, also of a table it looks into",
    async () => {
      const own = await orders("Newer");
      const looked = await orders("Newer behind");
      for (const [made, edit] of [
        [own, () => change(own.table, "no", "A1", { no: "Renamed" })],
        [
          looked,
          () => change(looked.suppliers, "name", "North", { rate: 77123 }),
        ],
      ]) {
        const waits = await made.requested();
        const before = await read(owner, made.chart, waits.version);
        assert.equal(before.newerRows, false, made.title);
        await edit();
        const after = await read(owner, made.chart, waits.version);
        assert.deepEqual(after, { ...before, newerRows: true }, made.title);
      }
    },
  );

  // Cases 63 and 71. Revert: answer the rows of the table as it is now for a
  // publication.
  await t.test("a published chart keeps its rows, for everyone", async () => {
    const made = await published("Kept");
    const before = (await ask(rita, made.chart, made.version)).body;
    await change(made.table, "name", "North", { n: 4711 });
    await copies.addFigures(author, made.table, [["Late", 4712]]);
    const after = await ask(rita, made.chart, made.version);
    assert.equal(after.body, before);
    assert.deepEqual(values(after.json), FIGURES);
    for (const key of ["newerRows", "notes", "cannotPublish"])
      assert.ok(!(key in after.json), key);
    // Also for the owner of the table, and for the saved version she reads it live.
    assert.deepEqual(
      values(await read(author, made.chart, made.version)),
      FIGURES,
    );
    const { headRevisionId: revisionId } = await w.record(made.chart);
    assert.equal(
      values(ok(await ask(author, made.chart, { revisionId }))).length,
      4,
    );
  });

  // Case 64. Revert: look the copy up before the right on the publication is
  // decided (`chartRowsIn`).
  await t.test(
    "a publication that is closed to a person answers as none does",
    async () => {
      const closed = await w.restricted("Closed to Rita", owner, [
        [author, "contributor"],
      ]);
      const made = await published("Behind a door", closed);
      assert.deepEqual(
        values(await read(owner, made.chart, made.version)),
        FIGURES,
      );
      await notFound(rita, made.chart, made.version);
      // A copy of another chart's publication is not one of this chart's.
      const open = await published("In the open");
      await notFound(rita, open.chart, made.version);
    },
  );

  // Case 65. Revert: resolve a published version with the rows of the saved one
  // (`tableRead` in mcp/chart-tools.mjs).
  await t.test("an assistant reads the published rows", async () => {
    // With a point in it, so no id in an answer can hold it.
    const NOW = 4711.25;
    const made = await published("Assisted");
    await change(made.table, "name", "North", { n: NOW });
    const tool = async (who, args) => {
      const { secret } = ok(
        await send(who, "POST", "/api/v1/me/api-keys", {
          name: "chart rows",
          validity: "7d",
        }),
        201,
      );
      const body = JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "chart",
          arguments: { documentId: made.chart, ...args },
        },
      });
      const res = await call(w.port, MCP_PATH, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${secret}`,
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          "Content-Length": String(Buffer.byteLength(body)),
          "Atlas-Tool-Groups": "charts",
        },
        body,
      });
      return ok(res).result;
    };
    for (const as of ["text", "csv"]) {
      const result = await tool(rita, { verb: "read", as });
      const text = JSON.stringify(result);
      assert.notEqual(result.isError, true, text);
      assert.ok(text.includes("North,10"), text);
      assert.ok(!text.includes(String(NOW)), text);
    }
    // Who may open the table reads the saved version, with the rows it has now.
    const saved = JSON.stringify(await tool(author, { verb: "read" }));
    assert.ok(saved.includes(String(NOW)), saved);
    // No picture of either yet, and nothing of the rows in the refusal.
    for (const who of [rita, author]) {
      const refused = await tool(who, { verb: "render" });
      const text = JSON.stringify(refused);
      assert.equal(refused.isError, true, text);
      assert.ok(text.includes("rows-not-loaded"), text);
      for (const word of ["North", String(NOW)])
        assert.ok(!text.includes(word), text);
    }
  });

  // Case 67. Revert: leave the copies of charts out of `deleteRows`.
  await t.test(
    "a deleted row leaves every publication of a chart at once",
    async () => {
      const made = await published("Published twice");
      await copies.writeChart(
        author,
        made.chart,
        figuresChart(made.table, "Published twice, again"),
      );
      const second = await publish(made);
      assert.notEqual(second.publicationId, made.version.publicationId);
      await remove(made.table, "South");
      for (const version of [made.version, second])
        assert.deepEqual(values(await read(owner, made.chart, version)), [
          FIGURES[0],
          FIGURES[2],
        ]);
    },
  );

  // Case 68. Revert: the same, for the second chart of a table.
  await t.test("and every chart of the table", async () => {
    const one = await published("Shared");
    const chart = await copies.createChart(
      author,
      w.brand.id,
      "Second of it",
      figuresChart(one.table, "Second of it"),
    );
    const two = { ...one, chart };
    two.version = await publish(two);
    await remove(one.table, "North");
    for (const made of [one, two])
      assert.deepEqual(
        values(await read(rita, made.chart, made.version)),
        FIGURES.slice(1),
      );
  });

  // Case 70. Revert: restore a table without `deleteRows` (table-history.mjs).
  await t.test(
    "a table taken back takes its later rows from the publication",
    async () => {
      const made = await figures("Taken back");
      const pause = () => new Promise((done) => setTimeout(done, 20));
      await pause();
      const { rows: now } = await db.query("SELECT clock_timestamp() AS at");
      await pause();
      await copies.addFigures(author, made.table, [["Late", 99]]);
      await change(made.table, "name", "North", { n: 11 });
      const version = await publish(made);
      const before = values(await read(rita, made.chart, version));
      assert.deepEqual(before, [
        ["North", 11],
        ...FIGURES.slice(1),
        ["Late", 99],
      ]);
      const path = `/api/v1/tables/${made.table}/restore`;
      const body = { scope: "table", at: now[0].at.toISOString() };
      const plan = ok(
        await send(author, "POST", path, { ...body, dryRun: true }),
      );
      ok(await send(author, "POST", path, { ...body, basedOn: plan.basedOn }));
      assert.equal(
        (await rowNamed(made.table, "name", "North")).cells.n,
        FIGURES[0][1],
      );
      // The value that was taken back stays as it was published.
      assert.deepEqual(
        values(await read(rita, made.chart, version)),
        before.slice(0, -1),
      );
    },
  );

  // Case 72. Revert: answer a copy without rows as `unavailable`.
  await t.test("without its last row it is an empty chart", async () => {
    const made = await published("Emptied");
    await remove(made.table, "North", "South", "West");
    const answer = await read(rita, made.chart, made.version);
    assert.deepEqual(values(answer), []);
    assert.deepEqual(
      answer.table.columns.map(({ key }) => key),
      ["name", "n"],
    );
  });

  // Case 73. Revert: find the copy through the documents that are not in the
  // Trash, or through the table's own store.
  await t.test(
    "a table in the Trash, and there when the purge comes, leaves the publication",
    async () => {
      const made = await published("Thrown away");
      const body = async () => {
        const res = await ask(rita, made.chart, made.version);
        assert.deepEqual(values(ok(res)), FIGURES);
        return res.body;
      };
      const before = await body();
      await throwAway(author, made.table);
      assert.equal(await body(), before);
      await purgeKeeps(made.table);
      assert.equal(await body(), before);
    },
  );

  // Case 101. Revert: run the publishing checks where a publication is read.
  // That the next request is refused with that check belongs to the slice that
  // takes the copy when a chart is sent.
  await t.test(
    "a chart that would not be published any more is still read",
    async () => {
      const table = await copies.createFigures(author, personal, "Shares", [
        ["North", 10],
        ["South", -5],
        ["West", 3],
      ]);
      const columns = [
        ["name", "text"],
        ["n", "number"],
        ["run", "number", "RUNNING({n})"],
      ];
      const chart = await copies.createChart(
        author,
        w.brand.id,
        "Shares chart",
        chartText({
          table,
          view: "all",
          columns,
          encoding: { x: "name", y: "run" },
          form: "pie",
        }),
      );
      const made = { table, chart };
      const waits = await request(made);
      assert.equal(
        (await read(owner, chart, waits.version)).cannotPublish,
        null,
      );
      const version = await approve(made, waits);
      await remove(table, "North");
      assert.deepEqual(values(await read(rita, chart, version)), [
        ["South", -5],
        ["West", 3],
      ]);
    },
  );
});
