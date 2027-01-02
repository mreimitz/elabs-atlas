import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { call, templateWorld } from "./template-versions-fixture.mjs";
import { personalFolders } from "./personal-folders.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import {
  chartCopies,
  figuresChart,
} from "./helpers/published-chart-tables.mjs";
import { withRestoreWorld } from "./helpers/restore-world.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { CONTENT_RENDERER } from "../../server/managed/source-selection.mjs";
import { createChartConversionServices } from "../../server/managed/chart-conversion-services.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createDeletionServices } from "../../server/managed/deletion-services.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createImportServices } from "../../server/managed/import-services.mjs";
import { CHART_TABLE_REFUSED } from "../../server/managed/import-references.mjs";
import { OWNED_CHART_REFUSALS } from "../../server/managed/owned-charts.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { createMcpProtocol } from "../../server/managed/mcp/protocol.mjs";
import { addRows, createStore } from "../../server/managed/table-rows.mjs";
import { runTrashPurge } from "../../server/managed/trash-purge.mjs";
import { CHART_STARTERS } from "../../src/spec/chart-starters.mjs";
import { loadChartDefinition } from "../../src/spec/chart-source.mjs";

/**
 * DG-593 on PostgreSQL: a table that belongs to a chart, where the chart may belong to a
 * document, story or whiteboard.
 * - The database accepts that shape and no longer or other one, with one table for a chart.
 * - The document at the top decides who reads the table; it moves, is trashed, restored,
 *   handed over and purged with it.
 * - A table that went to the Trash alone comes back as a table of the library.
 * - Nothing a person or an assistant can ask for makes such a table yet: the tables here are
 *   written by `chartTable: true` in this file.
 *
 * Run: node scripts/test-managed-db.mjs --suite managed-owned-tables-in-charts
 */
const chartText = `${CHART_STARTERS["chart-only"].trimEnd()}\n`;
/** The same chart, reading its rows from `table`. */
const chartReading = (table) => {
  const text = chartText.replace(
    /^data:\n( {2}columns:\n(?: {4}- .*\n)+) {2}rows:\n(?: {4}- .*\n)+/m,
    (_, columns) =>
      `data:\n  table:\n    ref: ws/${table}\n${columns.replace(/^/gm, "  ").trimEnd()}\n`,
  );
  assert.equal(
    loadChartDefinition(text).chart?.rowsFrom?.ref,
    `ws/${table}`,
    text,
  );
  return text;
};
const tableText = (title) => `table: 1
title: ${title}
one: item
columns:
  - { key: name, label: Name, type: text }
views:
  - { id: all, name: All, kind: grid }
`;
const board = () =>
  readFile(
    new URL("../tests/fixtures/whiteboards/wb-small.yaml", import.meta.url),
    "utf8",
  );
const ok = (response, status = 200) => {
  assert.equal(response.status, status, response.body);
  return response.json;
};

/** The world with its helpers: people, a team folder, and tables written under charts. */
async function world(t) {
  const w = await templateWorld(t, {
    services: {
      apiKeyPepper: Buffer.alloc(32, 9).toString("base64url"),
      mcpEnabled: true,
    },
  });
  const { store, db, owner, author } = w;
  const send = (who, method, path, body, extra = {}) => {
    const text = body === undefined ? undefined : JSON.stringify(body);
    return call(w.port, path, {
      method,
      headers: w.headers(who, {
        ...(text === undefined
          ? {}
          : {
              "Content-Type": "application/json",
              "Content-Length": Buffer.byteLength(text),
            }),
        ...extra,
      }),
      body: text,
    });
  };
  const row = async (id) =>
    (await db.query("SELECT * FROM documents WHERE id=$1", [id])).rows[0];
  const etagOf = async (kind, id) =>
    aggregateEtag({
      tenantId,
      kind,
      id,
      version: (
        await db.query(
          `SELECT version::text AS version FROM ${kind === "folder" ? "folders" : "documents"} WHERE id=$1`,
          [id],
        )
      ).rows[0].version,
    });
  const trash = async (who, kind, id) =>
    send(who, "DELETE", `/api/v1/${kind}s/${id}`, undefined, {
      "If-Match": await etagOf(kind, id),
    });
  const restore = async (who, kind, id) =>
    send(
      who,
      "POST",
      `/api/v1/${kind}s/${id}/restore-deleted`,
      {},
      { "If-Match": await etagOf(kind, id) },
    );
  /** Writes `sql` with the database rules off: a state no command can make. */
  const planted = async (sql, values) => {
    await db.query("BEGIN");
    try {
      await db.query("SET LOCAL session_replication_role = replica");
      await db.query(sql, values);
      await db.query("COMMIT");
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    }
  };
  const written = (who, input, revision) => ({
    ...input,
    revision: {
      sourceBytes: Buffer.from(revision),
      actorId: who.actor.id,
      valid: true,
      schemaVersion: "1",
      rendererVersion: CONTENT_RENDERER,
    },
    audit: {
      actorId: who.actor.id,
      action: "document.create",
      requestId: randomUUID(),
    },
  });
  const create = async (who, folder, title, kind, text, visibility) =>
    (
      await store.transaction((tx) =>
        tx.documents.createWithRevision(
          written(
            who,
            {
              folderId: folder.id ?? folder,
              ownerId: who.actor.id,
              title,
              kind,
              visibility: visibility ?? "shared",
            },
            text,
          ),
        ),
      )
    ).id;
  /** A document of `kind` in `parentId`, by the code that may say `chartTable`. */
  const inside = async (who, parentId, title, kind, extra = {}) => {
    const parent = await row(parentId);
    return (
      await store.transaction((tx) =>
        tx.documents.createWithRevision(
          written(
            who,
            {
              folderId: parent.folder_id,
              ownerId: parent.owner_id,
              title,
              kind,
              visibility: parent.visibility,
              parentDocumentId: parentId,
              chartTable: true,
              ...extra,
            },
            kind === "table" ? tableText(title) : chartText,
          ),
        ),
      )
    ).id;
  };
  /** A document with a chart that has a table. */
  const trio = async (
    who,
    folder,
    title,
    { kind = "doc", text = `# ${title}\n`, visibility } = {},
  ) => {
    const top = await create(who, folder, title, kind, text, visibility);
    const chart = await inside(who, top, `${title} chart`, "chart");
    const table = await inside(who, chart, `${title} data`, "table");
    return { top, chart, table };
  };
  /** Every table under a chart, in the Trash or not. */
  const chartTables = async () =>
    (
      await db.query(
        "SELECT t.id FROM documents t JOIN documents c ON c.id=t.parent_document_id WHERE t.kind='table' AND c.kind='chart' ORDER BY t.id",
      )
    ).rows.map(({ id }) => id);
  const documents = async () =>
    (await db.query("SELECT count(*)::int AS n FROM documents")).rows[0].n;
  /** `run` leaves the same documents and the same tables under charts. */
  const writesNothing = async (run) => {
    const before = [await documents(), await chartTables()];
    const answer = await run();
    assert.deepEqual([await documents(), await chartTables()], before);
    return answer;
  };
  const deletions = createDeletionServices({
    store,
    tenantId,
    clock: Date.now,
    administratorEvidence: w.administratorEvidence,
  });
  /** The chart's table to the Trash alone, as only this server's own code can. */
  const trashAlone = async (who, id) =>
    deletions.deleteDocument(
      {
        actor: who.actor,
        documentId: id,
        ifMatch: await etagOf("document", id),
        requestId: randomUUID(),
      },
      { chartTable: true },
    );
  const deps = w.dependencies;
  const protocol = createMcpProtocol({
    tools: createManagedTools({
      reads: deps.reads,
      writes: deps.writes,
      deletions: deps.deletions,
      copies: deps.copies,
      proposals: deps.proposals,
      admin: deps.admin,
      tableRows: deps.tableRows,
      usedIn: deps.usedIn,
    }),
  });
  const mcp = async (who, name, args) => {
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
  const reads = async (who, id) =>
    (await send(who, "GET", `/api/v1/documents/${id}`)).status;
  const movePreview = (who, id, destinationFolderId, kind = "document") =>
    send(who, "POST", `/api/v1/${kind}s/${id}/move-preview`, {
      destinationFolderId,
    });
  const moveCommit = (who, id, preview, kind = "document") =>
    send(
      who,
      "POST",
      `/api/v1/${kind}s/${id}/move`,
      {
        previewId: preview.id,
        destinationFolderId: preview.destinationFolderId,
        expectedDestinationEtag: preview.destinationEtag,
        acknowledgeExposure: preview.broadensAccess,
      },
      { "If-Match": preview.sourceEtag },
    );
  const move = async (who, id, destinationFolderId, kind) => {
    const preview = await movePreview(who, id, destinationFolderId, kind);
    if (![200, 201].includes(preview.status)) return preview;
    return moveCommit(who, id, preview.json, kind);
  };
  const bea = await w.employee("Bea");
  await w.grant(w.brand, bea, "contributor");
  return {
    ...w,
    owner,
    author,
    bea,
    send,
    row,
    etagOf,
    trash,
    restore,
    planted,
    create,
    inside,
    trio,
    chartTables,
    writesNothing,
    trashAlone,
    mcp,
    reads,
    move,
    movePreview,
    moveCommit,
  };
}
/** The database's own message behind a store error. */
const refusedByDatabase = (pattern) => (error) => {
  assert.match(String(error.cause?.message ?? error.message), pattern);
  return true;
};

test("DG-593: the database keeps a table under a chart, and no other shape", async (t) => {
  const x = await world(t);
  const { db, store, author, brand, hidden, row, inside, trio, create } = x;

  await t.test("a document, its chart and the chart's table", async () => {
    const { top, chart, table } = await trio(author, brand, "Sales");
    assert.equal((await row(table)).parent_document_id, chart);
    assert.equal((await row(chart)).parent_document_id, top);
    const alone = await create(author, brand, "Library", "chart", chartText);
    const data = await inside(author, alone, "Library data", "table");
    assert.equal((await row(data)).parent_document_id, alone);
  });

  await t.test("a second live table of one chart is refused", async () => {
    const { chart } = await trio(author, brand, "Twice");
    await assert.rejects(
      inside(author, chart, "Second", "table"),
      refusedByDatabase(/chart has a table already/),
    );
  });

  await t.test(
    "two tables made for one chart at the same time: one is",
    async () => {
      const chart = await create(author, brand, "Race", "chart", chartText);
      const made = await Promise.allSettled([
        inside(author, chart, "First", "table"),
        inside(author, chart, "Second", "table"),
      ]);
      assert.deepEqual(made.map(({ status }) => status).sort(), [
        "fulfilled",
        "rejected",
      ]);
      refusedByDatabase(/chart has a table already/)(
        made.find(({ status }) => status === "rejected").reason,
      );
    },
  );

  await t.test("a third level and any other kind are refused", async () => {
    const { chart, table } = await trio(author, brand, "Deep");
    for (const [parent, kind] of [
      [table, "table"],
      [table, "chart"],
      [chart, "chart"],
    ])
      await assert.rejects(
        inside(author, parent, "Too deep", kind),
        refusedByDatabase(/document parent invalid/),
        `${kind} under ${parent === chart ? "a chart" : "a table"}`,
      );
  });

  await t.test(
    "a table that disagrees with its chart, and a loop, are refused",
    async () => {
      const { chart, table } = await trio(author, brand, "Apart");
      for (const extra of [
        { folderId: hidden.id },
        { ownerId: x.owner.actor.id },
        { visibility: "private" },
      ]) {
        const other = await create(author, brand, "Other", "chart", chartText);
        await assert.rejects(
          inside(author, other, "Elsewhere", "table", extra),
          refusedByDatabase(/differs from its parent/),
          JSON.stringify(extra),
        );
      }
      for (const [id, parent] of [
        [chart, table],
        [chart, chart],
        [table, table],
      ])
        await assert.rejects(
          db.query(
            "UPDATE documents SET parent_document_id=$2,version=version+1 WHERE id=$1",
            [id, parent],
          ),
          /document parent is set at creation/,
        );
    },
  );

  await t.test(
    "a table of the library, or of another chart, is not put under a chart later",
    async () => {
      const free = await create(
        author,
        brand,
        "Free",
        "table",
        tableText("Free"),
      );
      const { table } = await trio(author, brand, "From");
      const target = await create(author, brand, "To", "chart", chartText);
      for (const id of [free, table])
        await assert.rejects(
          db.query(
            "UPDATE documents SET parent_document_id=$2,version=version+1 WHERE id=$1",
            [id, target],
          ),
          /document parent is set at creation/,
        );
    },
  );

  await t.test(
    "the store writes one only for the code that says so",
    async () => {
      const chart = await create(author, brand, "Closed", "chart", chartText);
      await assert.rejects(
        inside(author, chart, "Data", "table", { chartTable: false }),
        (error) => error.refusal === "chart-table",
      );
      assert.equal(
        (await store.read((tx) => tx.documents.ownedTables(chart))).length,
        0,
      );
    },
  );
});

test("DG-593: the document at the top decides for the chart's table", async (t) => {
  const x = await world(t);
  const { db, owner, author, bea, stranger, brand } = x;
  const { row, etagOf, send, trash, restore, planted, trio, reads, mcp } = x;

  await t.test("who may read the document reads the table", async () => {
    const { table } = await trio(author, brand, "Shared");
    for (const who of [owner, author, bea])
      assert.equal(await reads(who, table), 200);
    assert.equal(await reads(stranger, table), 404);
  });

  await t.test(
    "a grant found on the chart or on its table opens nothing",
    async () => {
      const { chart, table } = await trio(author, brand, "Planted");
      for (const id of [chart, table])
        await planted(
          "INSERT INTO asset_grants(id,document_id,tenant_id,principal_type,object_id,role) VALUES(gen_random_uuid(),$1,$2,'user',$3,'contributor')",
          [id, tenantId, stranger.actor.objectId],
        );
      for (const id of [chart, table])
        assert.equal(await reads(stranger, id), 404);
    },
  );

  await t.test("the table of a private document is its author's", async () => {
    const { table } = await trio(author, brand, "Private", {
      visibility: "private",
    });
    assert.equal(await reads(author, table), 200);
    for (const who of [owner, bea, stranger])
      assert.equal(await reads(who, table), 404);
  });

  await t.test(
    "the table does not leave, move, change hands or go to the Trash by itself",
    async () => {
      const wide = await x.restricted("Elsewhere", owner, []);
      const { chart, table } = await trio(author, brand, "Fixed");
      const before = await row(table);
      const answers = {
        trash: await trash(author, "document", table),
        "stand alone": await send(
          author,
          "POST",
          `/api/v1/tables/${table}/stand-alone`,
          {},
          { "If-Match": await etagOf("document", table) },
        ),
        move: await x.move(owner, table, wide.id),
        owner: await send(
          owner,
          "PUT",
          `/api/v1/documents/${table}/owner`,
          {
            owner: { type: "user", tenantId, objectId: bea.actor.objectId },
          },
          { "If-Match": await etagOf("document", table) },
        ),
      };
      for (const [what, answer] of Object.entries(answers)) {
        assert.equal(answer.status, 409, `${what}: ${answer.body}`);
        assert.match(answer.json.error, /^This table holds the data of /, what);
      }
      for (const [name, args] of [
        [
          "diagram_trash",
          { documentId: table, etag: await etagOf("document", table) },
        ],
        ["workbook", { verb: "remove-table", table }],
        ["workbook", { verb: "detach-table", table }],
      ]) {
        const tool = await mcp(author, name, args);
        assert.equal(tool.isError, true, tool.text);
        assert.match(tool.text, /This table holds the data of /, name);
      }
      assert.deepEqual(await row(table), before);
      assert.equal((await row(chart)).deleted_at, null);
    },
  );

  await t.test(
    "Trash and restore take the table along at every level",
    async () => {
      const { top, chart, table } = await trio(author, brand, "Cycle");
      ok(await trash(author, "document", top), 204);
      for (const id of [top, chart, table])
        assert.ok((await row(id)).deleted_at);
      assert.equal((await row(table)).trashed_alone, false);
      const listed = ok(await send(author, "GET", "/api/v1/deleted-documents"));
      assert.deepEqual(
        listed.items
          .map(({ id }) => id)
          .filter((id) => [top, chart, table].includes(id)),
        [top],
      );
      ok(await restore(author, "document", top));
      for (const id of [top, chart, table])
        assert.equal((await row(id)).deleted_at, null);
      assert.equal((await row(table)).parent_document_id, chart);
      // A chart of the library takes its table along as well.
      const alone = await x.create(author, brand, "Solo", "chart", chartText);
      const data = await x.inside(author, alone, "Solo data", "table");
      ok(await trash(author, "document", alone), 204);
      assert.ok((await row(data)).deleted_at);
      ok(await restore(author, "document", alone));
      assert.equal((await row(data)).deleted_at, null);
      assert.equal((await row(data)).parent_document_id, alone);
    },
  );

  await t.test("a folder's Trash entry holds all three", async () => {
    const folder = await x.restricted("Cabinet", author, []);
    const { top, chart, table } = await trio(author, folder, "Filed");
    ok(await trash(author, "folder", folder.id), 204);
    for (const id of [top, chart, table])
      assert.equal((await row(id)).deleted_with_folder_id, folder.id);
    ok(await restore(author, "folder", folder.id));
    for (const id of [top, chart, table])
      assert.equal((await row(id)).deleted_at, null);
    assert.equal((await row(table)).parent_document_id, chart);
  });

  await t.test(
    "a document moves, and changes hands, with the table",
    async () => {
      const wide = await x.restricted("Wide", owner, []);
      const { top, chart, table } = await trio(author, brand, "Mover");
      ok(await x.move(owner, top, wide.id));
      for (const id of [top, chart, table])
        assert.equal((await row(id)).folder_id, wide.id);
      const handed = await trio(author, brand, "Handed");
      ok(
        await send(
          owner,
          "PUT",
          `/api/v1/documents/${handed.top}/owner`,
          { owner: { type: "user", tenantId, objectId: bea.actor.objectId } },
          { "If-Match": await etagOf("document", handed.top) },
        ),
      );
      const { rows } = await db.query(
        "SELECT owner_id FROM documents WHERE title LIKE 'Handed%'",
      );
      assert.deepEqual(
        rows.map((r) => r.owner_id),
        [bea.actor.id, bea.actor.id, bea.actor.id],
      );
    },
  );

  /** A chart of the library, made by `who`, with a table whose first draft is by `drafter`. */
  const pair = async (who, folder, title, drafter = who) => {
    const chart = await x.create(who, folder, title, "chart", chartText);
    const table = await x.inside(drafter, chart, `${title} data`, "table");
    return { chart, table };
  };
  const foldersOf = async (...ids) => {
    const folders = [];
    for (const id of ids) folders.push((await row(id)).folder_id);
    return folders;
  };

  await t.test("a library chart moves with its table", async () => {
    const next = await x.restricted("Next", owner, []);
    const { chart, table } = await pair(author, brand, "Goes");
    const answer = ok(await x.move(owner, chart, next.id));
    assert.equal(JSON.stringify(answer).includes(table), false);
    assert.deepEqual(await foldersOf(chart, table), [next.id, next.id]);
    const now = await row(table);
    assert.equal(now.parent_document_id, chart);
    assert.equal(now.deleted_at, null);
    // The table's own audit row names the chart it went with.
    const { rows } = await db.query(
      "SELECT details->>'withDocumentId' AS chart FROM audit WHERE resource_id=$1 AND action='resource.move'",
      [table],
    );
    assert.deepEqual(rows, [{ chart }]);
    // A chart without a table moves as before.
    const plain = await x.create(author, brand, "Plain", "chart", chartText);
    ok(await x.move(owner, plain, next.id));
    assert.deepEqual(await foldersOf(plain), [next.id]);
  });

  await t.test(
    "a preview from before the table changed moves nothing",
    async () => {
      const next = await x.restricted("Too late", owner, []);
      const { chart, table } = await pair(author, brand, "Stale");
      const preview = await x.movePreview(owner, chart, next.id);
      assert.ok([200, 201].includes(preview.status), preview.body);
      const before = await row(table);
      await x.store.transaction((tx) =>
        tx.documents.append({
          documentId: table,
          expectedHeadRevisionId: before.head_revision_id,
          expectedVersion: String(before.version),
          revision: {
            sourceBytes: Buffer.from(tableText("Stale data, changed")),
            actorId: author.actor.id,
            valid: true,
            schemaVersion: "1",
            rendererVersion: CONTENT_RENDERER,
          },
          audit: {
            actorId: author.actor.id,
            action: "document.write",
            requestId: randomUUID(),
          },
        }),
      );
      const late = await x.moveCommit(owner, chart, preview.json);
      assert.equal(late.status, 409, late.body);
      assert.equal(late.body.includes(table), false, late.body);
      assert.deepEqual(await foldersOf(chart, table), [brand.id, brand.id]);
      // A new preview shows the new state, and the move works.
      ok(await x.move(owner, chart, next.id));
      assert.deepEqual(await foldersOf(chart, table), [next.id, next.id]);
    },
  );

  await t.test(
    "without the rights nothing moves, and nothing names the table",
    async () => {
      const next = await x.restricted("Not theirs", owner, []);
      const { chart, table } = await pair(author, brand, "Kept back");
      for (const who of [author, bea, stranger]) {
        const answer = await x.move(who, chart, next.id);
        assert.equal(answer.status, 404, answer.body);
        for (const secret of [table, "Kept back data"])
          assert.equal(answer.body.includes(secret), false, answer.body);
      }
      assert.deepEqual(await foldersOf(chart, table), [brand.id, brand.id]);
    },
  );

  await t.test(
    "someone else's unpublished table draft is not opened to new draft readers",
    async () => {
      const wide = await x.restricted("Wider", owner, [
        [author, "contributor"],
        [bea, "contributor"],
        [stranger, "contributor"],
      ]);
      const theirs = await pair(owner, brand, "Theirs", author);
      const preview = await x.movePreview(owner, theirs.chart, wide.id);
      assert.ok([200, 201].includes(preview.status), preview.body);
      assert.equal(preview.json.broadensAccess, true);
      assert.equal(preview.json.blockedRestrictedHistory, true);
      const refused = await x.moveCommit(owner, theirs.chart, preview.json);
      assert.equal(refused.status, 409, refused.body);
      for (const secret of [theirs.table, "Theirs data"])
        assert.equal(refused.body.includes(secret), false, refused.body);
      assert.deepEqual(await foldersOf(theirs.chart, theirs.table), [
        brand.id,
        brand.id,
      ]);
      // The mover's own draft goes along.
      const own = await pair(owner, brand, "Own");
      ok(await x.move(owner, own.chart, wide.id));
      assert.deepEqual(await foldersOf(own.chart, own.table), [
        wide.id,
        wide.id,
      ]);
    },
  );

  await t.test(
    "a folder with such a chart moves, its table live or in the Trash",
    async () => {
      const next = await x.restricted("New home", owner, []);
      const box = await x.store.transaction(
        (tx) =>
          tx.folders.create({
            audit: {
              actorId: owner.actor.id,
              action: "folder.create",
              requestId: randomUUID(),
            },
            name: "Box",
            ownerIds: [owner.actor.id],
            accessMode: "inherited",
            parentId: brand.id,
          }),
        { policyMutation: true },
      );
      await x.grant(box, owner, "folder-owner");
      const live = await pair(owner, box, "Live");
      const gone = await pair(owner, box, "Gone");
      await x.trashAlone(owner, gone.table);
      ok(await x.move(owner, box.id, next.id, "folder"));
      const { rows } = await db.query(
        "SELECT parent_id FROM folders WHERE id=$1",
        [box.id],
      );
      assert.deepEqual(rows, [{ parent_id: next.id }]);
      assert.deepEqual(
        await foldersOf(live.chart, live.table, gone.chart, gone.table),
        [box.id, box.id, box.id, box.id],
      );
      assert.equal((await row(gone.table)).trashed_alone, true);
    },
  );

  await t.test(
    "a chart whose table went to the Trash alone moves, and the table stays with it there",
    async () => {
      const next = await x.restricted("Without data", owner, []);
      const { chart, table } = await pair(owner, brand, "Emptied");
      await x.trashAlone(owner, table);
      ok(await x.move(owner, chart, next.id));
      // The store carries it (`trashedAloneFollow` in repositories/content.mjs): the database
      // compares the folder of such a table too.
      assert.deepEqual(await foldersOf(chart, table), [next.id, next.id]);
      const now = await row(table);
      assert.equal(now.trashed_alone, true);
      assert.notEqual(now.deleted_at, null);
      assert.equal(now.parent_document_id, chart);
      // It comes back where the chart is now, as a table of the library.
      ok(await restore(owner, "document", table));
      const back = await row(table);
      assert.equal(back.folder_id, next.id);
      assert.equal(back.parent_document_id, null);
    },
  );

  await t.test(
    "someone else's draft of a chart's table in the Trash is not opened to new draft readers",
    async () => {
      const wide = await x.restricted("Wider still", owner, [
        [author, "contributor"],
        [bea, "contributor"],
        [stranger, "contributor"],
      ]);
      const theirs = await pair(owner, brand, "Laid aside", author);
      await x.trashAlone(owner, theirs.table);
      const refused = await x.move(owner, theirs.chart, wide.id);
      assert.equal(refused.status, 409, refused.body);
      for (const secret of [theirs.table, "Laid aside data"])
        assert.equal(refused.body.includes(secret), false, refused.body);
      assert.deepEqual(await foldersOf(theirs.chart, theirs.table), [
        brand.id,
        brand.id,
      ]);
      // The mover's own draft goes along.
      const own = await pair(owner, brand, "Laid aside too");
      await x.trashAlone(owner, own.table);
      ok(await x.move(owner, own.chart, wide.id));
      assert.deepEqual(await foldersOf(own.chart, own.table), [
        wide.id,
        wide.id,
      ]);
    },
  );

  await t.test(
    "a chart moved to the library keeps its table; no list names the table",
    async () => {
      const { chart, table } = await trio(author, brand, "Leaver");
      ok(
        await send(
          author,
          "POST",
          `/api/v1/documents/${chart}/move-to-library`,
          {},
          { "If-Match": await etagOf("document", chart) },
        ),
      );
      assert.equal((await row(chart)).parent_document_id, null);
      assert.equal((await row(table)).parent_document_id, chart);
      assert.equal(await reads(bea, table), 200);
      const listed = await send(
        author,
        "GET",
        `/api/v1/documents?view=shared-drafts&folderId=${brand.id}&limit=100`,
      );
      assert.equal(listed.status, 200, listed.body);
      assert.match(listed.body, new RegExp(chart));
      assert.doesNotMatch(listed.body, new RegExp(table));
    },
  );

  await t.test("a purge takes chart and table with the document", async () => {
    const { top, chart, table } = await trio(author, brand, "Old");
    const kept = await trio(author, brand, "Kept");
    ok(await trash(author, "document", top), 204);
    await x.trashAlone(author, kept.table);
    await planted(
      "UPDATE documents SET deleted_at='2024-01-01 00:00:00+00' WHERE id=ANY($1::uuid[])",
      [[top, chart, table, kept.table]],
    );
    await planted("UPDATE subjects SET atlas_administrator=true WHERE id=$1", [
      owner.actor.id,
    ]);
    const purge = (options) =>
      runTrashPurge({
        client: db,
        actorId: owner.actor.id,
        purgeAfterDays: 30,
        now: "2024-03-01 00:00:00+00",
        ...options,
      });
    const plan = await purge();
    assert.deepEqual(
      plan.entries.map((e) => [e.id, e.result]).sort(),
      [
        [top, "purge"],
        [kept.table, "purge"],
      ].sort(),
    );
    const done = await purge({ apply: true, expectPlan: plan.planDigest });
    assert.ok(done.entries.every((e) => e.result === "purged"));
    for (const id of [top, chart, table, kept.table])
      assert.equal(await row(id), undefined);
    for (const id of [kept.top, kept.chart])
      assert.equal((await row(id)).deleted_at, null);
  });
});

test("DG-593: a move counts the drafts of tables that lie in the Trash on their own", async (t) => {
  const x = await world(t);
  const { owner, author, bea, stranger, brand, db, row, trash, restore } = x;
  const ok = (res, ...statuses) =>
    assert.ok(
      (statuses.length ? statuses : [200, 201, 204]).includes(res.status),
      res.body,
    );
  const wide = await x.restricted("Wide", owner, [
    [author, "contributor"],
    [bea, "contributor"],
    [stranger, "contributor"],
  ]);
  /** The owner's document in `folder`; its table, drafted by `drafter`, lies in the Trash. */
  const laidAside = async (folder, title, drafter) => {
    const top = await x.create(owner, folder, title, "doc", `# ${title}\n`);
    const table = await x.inside(drafter, top, `${title} data`, "table");
    ok(await trash(owner, "document", table));
    assert.equal((await row(table)).trashed_alone, true);
    return { top, table };
  };
  const foldersOf = async (...ids) => {
    const folders = [];
    for (const id of ids) folders.push((await row(id)).folder_id);
    return folders;
  };
  const refusedFor = async ({ table }, title, id, kind) => {
    const preview = await x.movePreview(owner, id, wide.id, kind);
    ok(preview);
    assert.equal(preview.json.broadensAccess, true);
    assert.equal(preview.json.blockedRestrictedHistory, true);
    const refused = await x.moveCommit(owner, id, preview.json, kind);
    assert.equal(refused.status, 409, refused.body);
    for (const secret of [table, `${title} data`])
      for (const { body } of [preview, refused])
        assert.equal(body.includes(secret), false, body);
  };

  await t.test("another person's draft keeps the document", async () => {
    const theirs = await laidAside(brand, "Theirs", author);
    await refusedFor(theirs, "Theirs", theirs.top);
    assert.deepEqual(await foldersOf(theirs.top, theirs.table), [
      brand.id,
      brand.id,
    ]);
    assert.equal((await row(theirs.table)).trashed_alone, true);
    // Where nobody new reads drafts it moves, the table with it.
    const same = await x.restricted("Same people", owner, [
      [author, "contributor"],
    ]);
    ok(await x.move(owner, theirs.top, same.id));
    assert.deepEqual(await foldersOf(theirs.top, theirs.table), [
      same.id,
      same.id,
    ]);
    ok(await restore(owner, "document", theirs.table));
    assert.equal((await row(theirs.table)).parent_document_id, theirs.top);
  });

  await t.test("a table of a chart of the document counts too", async () => {
    const top = await x.create(owner, brand, "Report", "doc", "# Report\n");
    const chart = await x.inside(owner, top, "Report chart", "chart");
    const table = await x.inside(author, chart, "Report data", "table");
    await x.trashAlone(owner, table);
    await refusedFor({ table }, "Report", top);
    assert.deepEqual(await foldersOf(top, chart, table), [
      brand.id,
      brand.id,
      brand.id,
    ]);
  });

  await t.test("the mover's own draft goes along", async () => {
    const own = await laidAside(brand, "Own", owner);
    ok(await x.move(owner, own.top, wide.id));
    assert.deepEqual(await foldersOf(own.top, own.table), [wide.id, wide.id]);
    assert.equal((await row(own.table)).trashed_alone, true);
  });

  await t.test("a move of the folder that holds it is refused", async () => {
    const box = await x.store.transaction(
      (tx) =>
        tx.folders.create({
          audit: {
            actorId: owner.actor.id,
            action: "folder.create",
            requestId: randomUUID(),
          },
          name: "Drawer",
          ownerIds: [owner.actor.id],
          accessMode: "inherited",
          parentId: brand.id,
        }),
      { policyMutation: true },
    );
    await x.grant(box, owner, "folder-owner");
    const theirs = await laidAside(box, "In a folder", author);
    await refusedFor(theirs, "In a folder", box.id, "folder");
    const { rows } = await db.query(
      "SELECT parent_id FROM folders WHERE id=$1",
      [box.id],
    );
    assert.deepEqual(rows, [{ parent_id: brand.id }]);
    assert.deepEqual(await foldersOf(theirs.top, theirs.table), [
      box.id,
      box.id,
    ]);
  });
});

test("DG-593: a chart's table restored alone is a table of the library", async (t) => {
  const x = await world(t);
  const { db, owner, author, bea, stranger, brand } = x;
  const { row, restore, trash, planted, trio, reads, trashAlone } = x;
  /** The table is live, stands alone and is where it was. */
  const standsAlone = async (table, before) => {
    const now = await row(table);
    assert.equal(now.deleted_at, null);
    assert.equal(now.parent_document_id, null);
    assert.equal(now.position, null);
    assert.equal(now.trashed_alone, false);
    for (const key of ["folder_id", "owner_id", "visibility"])
      assert.equal(now[key], before[key], key);
  };

  await t.test(
    "with its rows, and the record of it names the chart",
    async () => {
      const { chart, table } = await trio(author, brand, "Back");
      const before = await row(table);
      const { storeId } = await createStore(db, {
        tenantId,
        documentId: table,
      });
      await addRows(db, {
        storeId,
        guard: {
          actorId: author.actor.id,
          epoch: (
            await db.query(
              "SELECT epoch::text FROM policy_state WHERE singleton",
            )
          ).rows[0].epoch,
          credential: {
            kind: "session",
            id: author.actor.sessionId,
            version: author.actor.sessionVersion,
          },
        },
        columns: [{ key: "name", type: "text" }],
        rows: [{ cells: { name: "Alpha" } }],
        via: "browser",
      });
      await trashAlone(author, table);
      assert.equal((await row(table)).trashed_alone, true);
      const listed = ok(
        await x.send(author, "GET", "/api/v1/deleted-documents"),
      );
      assert.ok(listed.items.some(({ id }) => id === table));
      // The chart may have another table by then.
      const next = await x.inside(author, chart, "Next data", "table");
      ok(await restore(author, "document", table));
      await standsAlone(table, before);
      assert.equal((await row(next)).parent_document_id, chart);
      assert.deepEqual(
        ok(
          await x.send(author, "GET", `/api/v1/tables/${table}/rows`),
        ).rows.map((r) => r.cells.name),
        ["Alpha"],
      );
      const { rows } = await db.query(
        "SELECT details FROM audit WHERE resource_id=$1 AND action='document.restore'",
        [table],
      );
      assert.equal(rows[0].details.parentDocumentId, chart);
    },
  );

  await t.test("a private table stays its author's alone", async () => {
    const { table } = await trio(author, brand, "Mine", {
      visibility: "private",
    });
    const before = await row(table);
    await trashAlone(author, table);
    for (const who of [owner, bea, stranger])
      assert.ok(
        [403, 404].includes((await restore(who, "document", table)).status),
      );
    ok(await restore(author, "document", table));
    await standsAlone(table, before);
    assert.equal((await row(table)).visibility, "private");
    assert.equal(await reads(author, table), 200);
    for (const who of [owner, bea, stranger])
      assert.equal(await reads(who, table), 404);
    // Every rule of the database holds for the row as it stands: written again, it is accepted.
    await db.query("BEGIN");
    try {
      await db.query(
        "UPDATE documents SET folder_id=folder_id,owner_id=owner_id,visibility=visibility,deleted_at=deleted_at,parent_document_id=parent_document_id,trashed_alone=trashed_alone,version=version+1 WHERE id=$1",
        [table],
      );
      await db.query(
        "INSERT INTO audit(id,actor_id,action,resource_id,resource_version,request_id,details) SELECT $1,$2,'document.fixture',id,version,$3,'{}' FROM documents WHERE id=$4",
        [randomUUID(), author.actor.id, randomUUID(), table],
      );
      await db.query("COMMIT");
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    }
  });

  await t.test(
    "the document's sharing does not come along, nor a grant found on the table",
    async () => {
      const guest = await x.employee("Guest");
      const { top, table } = await trio(author, brand, "Lent");
      await planted(
        "INSERT INTO asset_grants(id,document_id,tenant_id,principal_type,object_id,role) VALUES(gen_random_uuid(),$1,$3,'user',$4,'reader'),(gen_random_uuid(),$2,$3,'user',$5,'contributor')",
        [top, table, tenantId, guest.actor.objectId, stranger.actor.objectId],
      );
      // While the table is the chart's, the document's sharing opens it.
      assert.equal(await reads(guest, table), 200);
      assert.equal(await reads(stranger, table), 404);
      await trashAlone(author, table);
      ok(await restore(author, "document", table));
      for (const who of [guest, stranger])
        assert.equal(await reads(who, table), 404);
      const { rows } = await db.query(
        "SELECT 1 FROM asset_grants WHERE document_id=$1",
        [table],
      );
      assert.equal(rows.length, 0);
    },
  );

  await t.test(
    "its owner who may not add to the folder is refused, and told why",
    async () => {
      const carol = await x.employee("Carol");
      await x.grant(brand, carol, "reader");
      const { table } = await trio(carol, brand, "Helped");
      await trashAlone(owner, table);
      const refused = await restore(carol, "document", table);
      assert.equal(refused.status, 409, refused.body);
      assert.equal(refused.json.error, OWNED_CHART_REFUSALS["table-folder"]);
      assert.ok((await row(table)).deleted_at);
      ok(await restore(owner, "document", table));
    },
  );

  await t.test(
    "with the chart, or the document above it, in the Trash too",
    async () => {
      const a = await trio(author, brand, "Both");
      const before = await row(a.table);
      await trashAlone(author, a.table);
      ok(await trash(author, "document", a.top), 204);
      ok(await restore(author, "document", a.table));
      await standsAlone(a.table, before);
      assert.ok((await row(a.chart)).deleted_at);
      // And the document comes back without it.
      ok(await restore(author, "document", a.top));
      assert.equal((await row(a.chart)).deleted_at, null);
      assert.equal((await row(a.table)).parent_document_id, null);
    },
  );

  await t.test(
    "the document restored first leaves the table in the Trash, where it still comes back",
    async () => {
      const a = await trio(author, brand, "Order");
      const before = await row(a.table);
      await trashAlone(author, a.table);
      ok(await trash(author, "document", a.top), 204);
      ok(await restore(author, "document", a.top));
      assert.ok((await row(a.table)).deleted_at);
      ok(await restore(author, "document", a.table));
      await standsAlone(a.table, before);
    },
  );
});

test("DG-593: nothing a person or an assistant asks for makes a table under a chart", async (t) => {
  const x = await world(t);
  const { db, store, author, owner, brand } = x;
  const { send, etagOf, row, trio, mcp, writesNothing, chartTables } = x;
  const sales = await trio(author, brand, "Sales");
  const bare = await x.create(author, brand, "Bare", "chart", chartText);
  const free = await x.create(
    author,
    brand,
    "Free",
    "table",
    tableText("Free"),
  );
  const body = (extra) => ({
    title: "Data",
    kind: "table",
    yaml: tableText("Data"),
    schemaVersion: "1",
    dependencySelections: [],
    ...extra,
  });
  const refusal = (response, code) => {
    assert.equal(response.status, 409, response.body);
    assert.equal(response.json.error, OWNED_CHART_REFUSALS[code]);
  };

  await t.test("create over HTTP", async () => {
    for (const extra of [{}, { chartTable: true }]) {
      const answer = await writesNothing(() =>
        send(
          author,
          "POST",
          "/api/v1/documents",
          body({ parentDocumentId: bare, ...extra }),
        ),
      );
      assert.ok([400, 422].includes(answer.status), answer.body);
    }
  });

  await t.test("tables added to a chart over HTTP", async () => {
    const answer = await writesNothing(() =>
      send(author, "POST", `/api/v1/documents/${bare}/tables`, {
        tables: [{ key: "data", yaml: tableText("Data") }],
        rows: "empty",
      }),
    );
    assert.ok([400, 404, 422].includes(answer.status), answer.body);
  });

  await t.test("create over MCP", async () => {
    for (const [name, args] of [
      // A tool that makes a chart makes no table, and no chart in a chart.
      ["chart", { verb: "create", parentDocumentId: bare, title: "Data" }],
      // Tables added to the chart itself, and beside the chart's own table.
      [
        "workbook",
        { verb: "add-table", workbook: bare, title: "Data", blank: true },
      ],
      [
        "workbook",
        {
          verb: "add-table",
          workbook: sales.table,
          title: "Data",
          blank: true,
        },
      ],
    ]) {
      const answer = await writesNothing(() => mcp(author, name, args));
      assert.equal(answer.isError, true, `${name}: ${answer.text}`);
    }
  });

  await t.test("a workbook made around the chart's table", async () => {
    const answer = await writesNothing(async () =>
      send(
        author,
        "POST",
        `/api/v1/tables/${sales.table}/workbook`,
        { title: "Book", tables: [], rows: "empty" },
        { "If-Match": await etagOf("document", sales.table) },
      ),
    );
    refusal(answer, "table-owned");
    assert.equal((await row(sales.table)).parent_document_id, sales.chart);
  });

  await t.test("a local copy of the chart", async () => {
    refusal(
      await writesNothing(async () =>
        send(author, "POST", `/api/v1/documents/${sales.chart}/local-copy`, {
          parentDocumentId: sales.top,
          revisionId: (await row(sales.chart)).head_revision_id,
        }),
      ),
      "chart-copy",
    );
  });

  await t.test(
    "a copy of a whiteboard, and a merge of one, with such a chart",
    async () => {
      const text = await board();
      const from = await trio(author, brand, "Board", {
        kind: "whiteboard",
        text,
      });
      const target = await x.create(
        author,
        brand,
        "Target",
        "whiteboard",
        text,
      );
      refusal(
        await writesNothing(() =>
          send(author, "POST", `/api/v1/documents/${from.top}/copy`, {}),
        ),
        "board-copy",
      );
      refusal(
        await writesNothing(() =>
          send(
            author,
            "GET",
            `/api/v1/documents/${from.top}/whiteboard-merge-preview?targetDocumentId=${target}`,
          ),
        ),
        "board-copy",
      );
      refusal(
        await writesNothing(() =>
          send(author, "POST", "/api/v1/whiteboard-merges", {
            sourceDocumentId: from.top,
            targetDocumentId: target,
          }),
        ),
        "board-copy",
      );
      assert.equal((await row(from.top)).deleted_at, null);
    },
  );

  await t.test("a copy of a published chart of the library", async () => {
    const chart = await x.create(author, brand, "Known", "chart", chartText);
    await x.inside(author, chart, "Known data", "table");
    ok(await x.approve(owner, await x.propose(author, chart)), 201);
    refusal(
      await writesNothing(async () =>
        send(author, "POST", "/api/v1/copies", {
          sourcePublicationId: (await row(chart)).publication_id,
        }),
      ),
      "chart-copy",
    );
  });

  await t.test("a move has no place for a parent", async () => {
    const answer = await writesNothing(() =>
      send(author, "POST", `/api/v1/documents/${free}/move-preview`, {
        destinationFolderId: brand.id,
        parentDocumentId: bare,
      }),
    );
    assert.ok([400, 422].includes(answer.status), answer.body);
    assert.equal((await row(free)).parent_document_id, null);
  });

  await t.test("the conversion of old charts", async () => {
    const before = await chartTables();
    const doc = await x.create(
      author,
      brand,
      "Inline",
      "doc",
      '# Inline\n\n:::chart{type=bar title="Revenue"}\nQuarter,Revenue\nQ1,10\nQ2,12\n:::\n',
    );
    await createChartConversionServices({ store }).convertDocument(doc);
    const { rows } = await db.query(
      "SELECT kind FROM documents WHERE parent_document_id=$1",
      [doc],
    );
    assert.deepEqual(rows, [{ kind: "chart" }]);
    assert.deepEqual(await chartTables(), before);
  });

  await t.test(
    "an approval gives no Public chart a table, and a folder publication refuses such a chart",
    async () => {
      const text = (chart) => `# Shown\n\n::chart-asset{ref=ws/${chart}}\n`;
      const inPlace = await trio(author, brand, "In place");
      await x.save(author, inPlace.top, text(inPlace.chart));
      const before = await chartTables();
      ok(await x.approve(owner, await x.propose(author, inPlace.top)), 201);
      assert.deepEqual(await chartTables(), before);

      const admin = await x.employee("Admin", [x.adminGroup]);
      const folders = createFolderServices({
        store,
        tenantId,
        clock: Date.now,
        administratorEvidence: x.administratorEvidence,
        directory: x.directory,
      });
      const area = await folders.ensurePublicArea({
        actor: admin.actor,
        requestId: randomUUID(),
      });
      const to = (who) => ({
        type: "user",
        tenantId,
        objectId: who.actor.objectId,
      });
      const team = (
        await folders.create({
          actor: admin.actor,
          input: {
            parentId: area.children["public-assets"].id,
            name: "Team",
            accessMode: "inherited",
            owners: [to(owner)],
            grants: [{ principal: to(owner), role: "folder-owner" }],
          },
          requestId: randomUUID(),
        })
      ).value;
      const mine = (
        await personalFolders(folders, {
          actor: author.actor,
          requestId: randomUUID(),
        })
      ).children["personal-documents"];
      const sent = await trio(author, mine.id, "Sent");
      await x.save(author, sent.top, text(sent.chart));
      const known = await chartTables();
      const made = await send(author, "POST", "/api/v1/folder-publications", {
        sourceFolderId: mine.id,
        destinationFolderId: team.id,
      });
      assert.equal(made.status, 409, made.body);
      assert.deepEqual(await chartTables(), known);
      assert.equal((await row(sent.top)).published_as, null);

      // Alone, the document goes with its chart, and without the chart's table.
      const proposal = await x.review.submit({
        actor: author.actor,
        input: {
          targetFolderId: team.id,
          submittedDocumentId: sent.top,
          submittedRevisionId: (await row(sent.top)).head_revision_id,
          expectedPublicationId: null,
          summary: "Share it.",
        },
        requestId: randomUUID(),
      });
      ok(await x.approve(owner, proposal), 201);
      const { rows } = await db.query(
        "SELECT c.kind FROM documents c JOIN documents p ON p.id=c.parent_document_id WHERE p.title='Sent' AND p.id<>$1",
        [sent.top],
      );
      assert.deepEqual(rows, [{ kind: "chart" }]);
      assert.deepEqual(await chartTables(), known);
      const table = await row(sent.table);
      assert.equal(table.published_as, null);
      assert.equal(table.publication_id, null);

      // A folder with each shape: what has, reads or shows a chart's table stays out.
      const folder = (
        await folders.create({
          actor: author.actor,
          input: {
            parentId: mine.id,
            name: "Quarter",
            accessMode: "inherited",
            grants: [],
          },
          requestId: randomUUID(),
        })
      ).value.id;
      const template = await x.createTemplate(
        author,
        "Story design",
        x.manifest("1.0.0"),
      );
      ok(await x.publish(template.id), 201);
      const wbText = await board();
      const showing = {
        doc: (_, chart) => text(chart),
        story: (title, chart) =>
          `${x.deck(title)}\n--- {#s-chart layout=title-content}\n# The chart\n\n::chart-asset{ref=ws/${chart}}\n`,
        whiteboard: (_, chart) =>
          wbText.replace(
            "\nareas:\n",
            () =>
              `\n  - { id: p-chart, type: placement, asset: ${chart}, resolution: live, box: { x: 0, y: 600, w: 300, h: 200 } }\nareas:\n`,
          ),
      };
      for (const [title, kind, first] of [
        ["Note", "doc", "# Note\n"],
        ["Pitch", "story", x.deck("Pitch")],
        ["Wall", "whiteboard", wbText],
      ]) {
        const made = await trio(author, folder, title, { kind, text: first });
        await x.save(author, made.top, showing[kind](title, made.chart));
      }
      const revenue = await x.create(
        author,
        folder,
        "Revenue",
        "chart",
        chartText,
      );
      await x.inside(author, revenue, "Revenue data", "table");
      const numbers = await x.create(
        author,
        brand,
        "Numbers",
        "table",
        tableText("Numbers"),
      );
      await x.create(author, folder, "Reads", "chart", chartReading(numbers));
      // These go: a chart nobody shows, and one with its rows in its text.
      await trio(author, folder, "Spare");
      const plain = await x.create(author, folder, "Plain", "doc", "# Plain\n");
      const inline = await x.inside(author, plain, "Plain chart", "chart");
      await x.save(author, plain, text(inline));

      const plan = ok(
        await send(
          author,
          "POST",
          `/api/v1/folders/${folder}/publish-preview`,
          {
            destinationFolderId: team.id,
          },
        ),
      );
      assert.deepEqual(
        plan.blockers.map(({ code, title }) => [code, title]).sort(),
        ["Note", "Pitch", "Reads", "Revenue", "Wall"].map((title) => [
          "holds-tables",
          title,
        ]),
      );
      // None of them can be published by itself either, and the answer says so.
      assert.deepEqual(
        plan.blockers.map((b) => b.reads),
        plan.blockers.map(() => true),
      );
      assert.deepEqual(
        Object.fromEntries(plan.items.map((i) => [i.title, i.action])),
        { Plain: "create", "Plain chart": "create", Spare: "create" },
      );

      // Published documents that gained a table of their own: one stays out once its
      // chart changed, though its text did not; one where nothing changed stays as it is.
      const again = (
        await folders.create({
          actor: author.actor,
          input: {
            parentId: mine.id,
            name: "Again",
            accessMode: "inherited",
            grants: [],
          },
          requestId: randomUUID(),
        })
      ).value.id;
      const shows = {};
      for (const title of ["Changed", "Still"]) {
        const top = await x.create(author, again, title, "doc", `# ${title}\n`);
        const chart = await x.inside(author, top, `${title} chart`, "chart");
        await x.save(author, top, text(chart));
        shows[title] = { top, chart };
      }
      const asked = await send(author, "POST", "/api/v1/folder-publications", {
        sourceFolderId: again,
        destinationFolderId: team.id,
      });
      ok(asked, 201);
      ok(
        await send(
          owner,
          "POST",
          `/api/v1/folder-publications/${asked.json.id}/approve`,
          { comment: "Approved." },
          {
            "If-Match": asked.headers.etag,
            "Idempotency-Key": randomUUID(),
          },
        ),
        201,
      );
      for (const [title, { top }] of Object.entries(shows)) {
        assert.ok((await row(top)).published_as, title);
        await x.inside(author, top, `${title} data`, "table");
      }
      const newer = chartText.replace(/^title: .*$/m, "title: Newer");
      assert.notEqual(newer, chartText);
      await x.save(author, shows.Changed.chart, newer);
      await x.create(author, again, "New", "doc", "# New\n");
      const next = ok(
        await send(
          author,
          "POST",
          `/api/v1/folders/${again}/publish-preview`,
          {},
        ),
      );
      assert.deepEqual(
        next.blockers.map((b) => [b.code, b.documentId, b.kept]),
        [["holds-tables", shows.Changed.top, true]],
      );
      // Its chart has its rows in its text: the document can go by itself.
      assert.ok(!Object.hasOwn(next.blockers[0], "reads"));
      assert.deepEqual(
        Object.fromEntries(next.items.map((i) => [i.title, i.action])),
        { Still: "unchanged", "Still chart": "unchanged", New: "create" },
      );
    },
  );
});

/**
 * The ways an approval publishes a part along, each without the answers a table needs: the part's
 * first Public copy, its newer head into the Public document it was published as, and a draft in
 * Public. The refusal is the whole approval's, and the part published by itself is the way out.
 */
test("DG-593: an approval that would publish a part without its table publishes nothing", async (t) => {
  const x = await world(t);
  const { db, store, owner, author, brand, send, row } = x;
  const admin = await x.employee("Admin", [x.adminGroup]);
  const folders = createFolderServices({
    store,
    tenantId,
    clock: Date.now,
    administratorEvidence: x.administratorEvidence,
    directory: x.directory,
  });
  const area = await folders.ensurePublicArea({
    actor: admin.actor,
    requestId: randomUUID(),
  });
  const to = { type: "user", tenantId, objectId: owner.actor.objectId };
  const team = async (name) =>
    (
      await folders.create({
        actor: admin.actor,
        input: {
          parentId: area.children["public-assets"].id,
          name,
          accessMode: "inherited",
          owners: [to],
          grants: [{ principal: to, role: "folder-owner" }],
        },
        requestId: randomUUID(),
      })
    ).value;
  const here = await team("Here");
  const elsewhere = await team("Elsewhere");
  const mine = (
    await personalFolders(folders, {
      actor: author.actor,
      requestId: randomUUID(),
    })
  ).children["personal-documents"];
  const numbers = await x.create(
    author,
    brand,
    "Numbers",
    "table",
    tableText("Numbers"),
  );

  const shows = (title, chart) =>
    `# ${title}\n${chart ? `\n::chart-asset{ref=ws/${chart}}\n` : ""}`;
  /** A document, with a chart of its own that its text shows. */
  const withChart = async (who, folder, title) => {
    const top = await x.create(who, folder, title, "doc", `# ${title}\n`);
    const chart = await x.inside(who, top, `${title} chart`, "chart");
    await x.save(who, top, shows(title, chart));
    return { top, chart };
  };
  /** A document that includes `part`, pinned at what `part` is now. */
  const including = async (who, folder, title, part) => {
    const id = await x.create(who, folder, title, "doc", `# ${title}\n`);
    await x.save(who, id, `# ${title}\n\n::include{ref=ws/${part}}\n`);
    const { rows } = await db.query(
      "SELECT 1 FROM revision_dependencies WHERE revision_id=$1 AND document_id=$2",
      [(await row(id)).head_revision_id, part],
    );
    assert.equal(rows.length, 1);
    return id;
  };
  /** The next version of a chart, written as no save can write it yet. */
  const writeChart = async (who, id, text) => {
    const d = await row(id);
    // As `save`: reviewed against what it was published as.
    const base = d.published_as
      ? (await row(d.published_as)).publication_id
      : d.publication_id;
    await store.transaction((tx) =>
      tx.documents.append({
        documentId: id,
        expectedHeadRevisionId: d.head_revision_id,
        expectedVersion: String(d.version),
        revision: {
          sourceBytes: Buffer.from(text),
          actorId: who.actor.id,
          valid: true,
          schemaVersion: "1",
          rendererVersion: CONTENT_RENDERER,
          reviewBasePublicationId: base,
        },
        audit: {
          actorId: who.actor.id,
          action: "document.update",
          requestId: randomUUID(),
        },
      }),
    );
  };
  /** The author's request to publish `id` into `folder`, or into what it was published as. */
  const ask = async (id, folder, extra = {}) => {
    const d = await row(id);
    return ok(
      await send(author, "POST", "/api/v1/proposals", {
        ...(d.published_as
          ? { targetDocumentId: d.published_as }
          : { targetFolderId: folder.id }),
        submittedDocumentId: id,
        submittedRevisionId: d.head_revision_id,
        expectedPublicationId: d.published_as
          ? (await row(d.published_as)).publication_id
          : null,
        summary: "For everyone.",
        ...extra,
      }),
      201,
    );
  };
  const addTable = async (id) =>
    ok(
      await send(author, "POST", `/api/v1/documents/${id}/tables`, {
        tables: [{ key: "data", yaml: tableText("Data") }],
        rows: "empty",
      }),
      201,
    );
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
  /** The approval of `proposal` is refused, leaves nothing, and names `part` only when `named`. */
  const refuses = async (proposal, part, { named = false } = {}) => {
    const before = await written();
    const answer = await x.approve(owner, proposal);
    assert.equal(answer.status, 409, answer.body);
    assert.equal(answer.json.code, "conflict");
    assert.equal(answer.body.includes(part), named, answer.body);
    assert.deepEqual(await written(), before);
  };
  const goes = async (proposal) => ok(await x.approve(owner, proposal), 201);
  /** The Public text of `id` includes the Public document that `part` was published as. */
  const includesPublic = async (id, part) => {
    const shown = (await row(part)).published_as;
    assert.ok(shown);
    const { rows } = await db.query(
      "SELECT convert_from(r.source_bytes,'UTF8') AS text FROM documents d JOIN publications p ON p.id=d.publication_id JOIN revisions r ON r.id=p.revision_id WHERE d.id=$1",
      [(await row(id)).published_as],
    );
    assert.ok(rows[0].text.includes(`ws/${shown}`), rows[0].text);
  };

  /** What readers get of `id`: its publication and the text of it. */
  const inPublic = async (id) =>
    (
      await db.query(
        "SELECT p.id, p.revision_id, convert_from(r.source_bytes,'UTF8') AS text FROM documents d JOIN publications p ON p.id=d.publication_id JOIN revisions r ON r.id=p.revision_id WHERE d.id=$1",
        [id],
      )
    ).rows[0];

  /*
   * Two paths to Public that never ask `holdingTables`: the approval of a chart's own request, and
   * the publication a save of an own chart makes. Both start from a chart that is published with
   * its own rows and then reads a table. What closes them is the check of every publication
   * (chart-publish-checks.mjs).
   *
   * Fail-without-fix: take the line `if (readsTable(text)) return [READS_TABLE];` out of
   * `blockingChartChecks`. The first case then answers 201, the second publishes.
   */
  await t.test("the approval of a chart's own request", async () => {
    const chart = await x.create(owner, here, "Alone", "chart", chartText);
    await goes(await x.propose(owner, chart));
    const before = await inPublic(chart);
    assert.equal(before.text, chartText);

    await writeChart(owner, chart, chartReading(numbers));
    const proposal = await x.propose(owner, chart);
    const counts = await written();
    const answer = await x.approve(owner, proposal);
    assert.equal(answer.status, 422, answer.body);
    assert.equal(answer.json.code, "validation-failed");
    assert.deepEqual(
      answer.json.problems.map(({ code }) => code),
      ["reads-table"],
    );
    assert.ok(!answer.body.includes(numbers), answer.body);
    assert.deepEqual(await inPublic(chart), before);
    assert.deepEqual(await written(), counts);
  });

  await t.test("the publication a save of an own chart makes", async () => {
    const { top, chart } = await withChart(owner, here, "Saved");
    await goes(await x.propose(owner, top));
    const first = await inPublic(chart);
    assert.equal(first.text, chartText);
    // What a save calls once the version is written; no save can write a table yet.
    const publishes = async () => {
      const refused = [];
      const answer = await store.transaction((tx) =>
        x.review.publishSavedOwned(tx, {
          actor: owner.actor,
          documentId: chart,
          requestId: randomUUID(),
          refused: (error) => refused.push(error),
        }),
      );
      return { answer, refused };
    };
    // The path is open: new rows of its own are published at once, with the document.
    const again = chartText.replace(/^title: .*$/m, "title: Saved again");
    assert.notEqual(again, chartText);
    await writeChart(owner, chart, again);
    const open = await publishes();
    assert.deepEqual(open.refused, []);
    assert.ok(open.answer);
    const before = [await inPublic(top), await inPublic(chart)];
    assert.equal(before[1].text, again);
    assert.notEqual(before[1].id, first.id);

    await writeChart(owner, chart, chartReading(numbers));
    const draft = (await row(chart)).head_revision_id;
    const counts = await written();
    const { answer, refused } = await publishes();
    assert.equal(answer, null);
    assert.deepEqual(
      refused.map(({ code, checks }) => [code, checks?.map(({ id }) => id)]),
      [["chart-checks-refused", ["reads-table"]]],
    );
    assert.deepEqual([await inPublic(top), await inPublic(chart)], before);
    assert.deepEqual(await written(), counts);
    // The save itself stays, as a draft.
    assert.equal((await row(chart)).head_revision_id, draft);
  });

  await t.test("a part's first Public copy", async () => {
    const plain = await withChart(author, mine.id, "First plain");
    const before = await including(author, mine.id, "First before", plain.top);
    await goes(await ask(before, here));
    await includesPublic(before, plain.top);

    // The chart gains a table after the request was sent.
    const part = await withChart(author, mine.id, "First part");
    const whole = await including(author, mine.id, "First whole", part.top);
    const proposal = await ask(whole, here);
    await x.inside(author, part.chart, "First data", "table");
    await refuses(proposal, part.top);
    assert.equal((await row(part.top)).published_as, null);
    assert.equal((await row(whole)).published_as, null);

    // Or its text reads one.
    const reads = await withChart(author, mine.id, "First reads");
    await writeChart(author, reads.chart, chartReading(numbers));
    await x.save(author, reads.top, shows("First reads, again", reads.chart));
    await refuses(
      await ask(
        await including(author, mine.id, "First reader", reads.top),
        here,
      ),
      reads.top,
    );
  });

  await t.test("a newer head of a part that is in Public", async () => {
    const publishedPart = async (title) => {
      const part = await withChart(author, mine.id, title);
      await goes(await ask(part.top, here));
      return part;
    };
    const plain = await publishedPart("Again plain");
    await x.save(author, plain.top, shows("Again plain, new", plain.chart));
    const before = await including(author, mine.id, "Again before", plain.top);
    const shown = (await row(plain.top)).published_as,
      first = (await row(shown)).publication_id;
    await goes(await ask(before, here));
    assert.notEqual((await row(shown)).publication_id, first);
    await includesPublic(before, plain.top);

    // New text that starts to read a table.
    const reads = await publishedPart("Again reads");
    await writeChart(author, reads.chart, chartReading(numbers));
    await x.save(author, reads.top, shows("Again reads, new", reads.chart));
    const reader = await including(author, mine.id, "Again reader", reads.top);
    const copy = (await row(reads.top)).published_as,
      current = (await row(copy)).publication_id;
    await refuses(await ask(reader, here), reads.top);
    assert.equal((await row(copy)).publication_id, current);

    // A table gained after the request was sent.
    const late = await publishedPart("Again late");
    await x.save(author, late.top, shows("Again late, new", late.chart));
    const proposal = await ask(
      await including(author, mine.id, "Again whole", late.top),
      here,
    );
    await x.inside(author, late.chart, "Again data", "table");
    await refuses(proposal, late.top);
  });

  await t.test("a draft in Public", async () => {
    const own = async (title, part) =>
      x.propose(owner, await including(owner, here, title, part));
    const plain = await withChart(owner, here, "Draft plain");
    await goes(await own("Draft before", plain.top));
    assert.ok((await row(plain.top)).publication_id);

    const part = await withChart(owner, here, "Draft part");
    const proposal = await own("Draft whole", part.top);
    await x.inside(owner, part.chart, "Draft data", "table");
    await refuses(proposal, part.top, { named: true });
    assert.equal((await row(part.top)).publication_id, null);

    const reads = await withChart(owner, here, "Draft reads");
    await writeChart(owner, reads.chart, chartReading(numbers));
    await refuses(await own("Draft reader", reads.top), reads.top, {
      named: true,
    });

    // A table of the document's own is published with it as it stands, as before.
    const holds = await x.create(owner, here, "Holds", "doc", "# Holds\n");
    const table = await x.inside(owner, holds, "Held", "table");
    await goes(await own("Holder", holds));
    assert.ok((await row(holds)).publication_id);
    const held = await row(table),
      { rows: published } = await db.query(
        "SELECT revision_id FROM publications WHERE id=$1",
        [held.publication_id],
      );
    assert.equal(published[0]?.revision_id, held.head_revision_id);
  });

  await t.test(
    "a document with its own table, published by itself first: the same approval of its first copy goes through",
    async () => {
      const part = await x.create(author, mine.id, "Alone", "doc", "# Alone\n");
      await addTable(part);
      const whole = await including(author, mine.id, "With alone", part);
      const proposal = await ask(whole, here);
      await refuses(proposal, part);
      assert.equal((await row(part)).published_as, null);

      await goes(await ask(part, elsewhere, { rows: "copy" }));
      const shown = (await row(part)).published_as,
        publication = (await row(shown)).publication_id;
      assert.equal((await row(shown)).folder_id, elsewhere.id);

      await goes(proposal);
      await includesPublic(whole, part);
      // Nothing was published into it again, and no second copy was made.
      assert.equal((await row(part)).published_as, shown);
      assert.equal((await row(shown)).publication_id, publication);
    },
  );

  await t.test(
    "the same for the newer head of a document that is in Public",
    async () => {
      const part = await x.create(author, mine.id, "Later", "doc", "# Later\n");
      await goes(await ask(part, elsewhere));
      await addTable(part);
      await x.save(author, part, "# Later\n\nNow with a table.\n");
      const whole = await including(author, mine.id, "With later", part);
      const proposal = await ask(whole, here);
      const shown = (await row(part)).published_as,
        first = (await row(shown)).publication_id;
      await refuses(proposal, part);
      assert.equal((await row(shown)).publication_id, first);

      await goes(await ask(part, elsewhere, { rows: "copy" }));
      const publication = (await row(shown)).publication_id;
      assert.notEqual(publication, first);

      await goes(proposal);
      await includesPublic(whole, part);
      assert.equal((await row(shown)).publication_id, publication);
    },
  );

  // Case 94. Goes red when `publishSavedOwned` (server/managed/review-services.mjs) takes a
  // table under a chart again: remove its early return for a table whose parent is a chart.
  await t.test(
    "saving the definition of a chart's own table publishes neither the table nor the chart",
    async () => {
      const rita = await x.employee("Rita");
      const publications = async () =>
        (await db.query("SELECT count(*)::int AS n FROM publications")).rows[0]
          .n;
      // A chart of the library, and one that belongs to a published document.
      const alone = await x.create(
        owner,
        here,
        "Saved alone",
        "chart",
        chartText,
      );
      await goes(await x.propose(owner, alone));
      const shown = await withChart(owner, here, "Saved shown");
      await goes(await x.propose(owner, shown.top));

      for (const [chart, title] of [
        [alone, "Saved alone data"],
        [shown.chart, "Saved shown data"],
      ]) {
        const published = (await row(chart)).publication_id;
        assert.ok(published, title);
        const table = await x.inside(owner, chart, title, "table");
        const { storeId } = await createStore(db, {
          tenantId,
          documentId: table,
        });
        await addRows(db, {
          storeId,
          guard: {
            actorId: owner.actor.id,
            epoch: (
              await db.query(
                "SELECT epoch::text FROM policy_state WHERE singleton",
              )
            ).rows[0].epoch,
            credential: {
              kind: "session",
              id: owner.actor.sessionId,
              version: owner.actor.sessionVersion,
            },
          },
          columns: [{ key: "name", type: "text" }],
          rows: [{ cells: { name: "Alpha" } }],
          via: "browser",
        });
        const renamed = tableText(title).replace("label: Name", "label: Plant");
        assert.notEqual(renamed, tableText(title));
        const before = await publications(),
          head = (await row(table)).head_revision_id;
        // Over HTTP: the server's own save asks `publishSavedOwned`.
        ok(
          await send(
            owner,
            "POST",
            `/api/v1/documents/${table}/revisions`,
            {
              expectedRevisionId: head,
              yaml: renamed,
              schemaVersion: "1",
              summary: "Rename a column",
              reviewBasePublicationId: null,
            },
            { "If-Match": await x.etagOf("document", table) },
          ),
          201,
        );
        const saved = await row(table);
        assert.notEqual(saved.head_revision_id, head);
        assert.equal(saved.publication_id, null);
        assert.equal((await row(chart)).publication_id, published);
        assert.equal(await publications(), before);
        // A reader has the published chart, and neither the table nor its rows.
        // The plain address is for those who may open the draft: not this reader.
        ok(await send(rita, "GET", `/api/v1/documents/${chart}/published`));
        for (const path of [chart, table, `${table}/published`])
          ok(await send(rita, "GET", `/api/v1/documents/${path}`), 404);
        ok(await send(rita, "GET", `/api/v1/tables/${table}/rows`), 404);
      }
    },
  );

  /*
   * The same approvals when the request holds the fixed copy of the rows a chart reads. No request
   * takes one by itself yet: `takeFigures` takes it, as a submission will. The approver cannot open
   * the table of the author's.
   */
  const copies = chartCopies(x);
  const WAS = [
    ["Alpha", 1],
    ["Beta", 2],
  ];
  const publishedOf = async (id) => (await row(id)).published_as ?? id;
  /** Everything that waits under a request. */
  const waiting = async ({ id }) =>
    (
      await db.query(
        "SELECT id, shown_in, source_document_id FROM table_stores WHERE proposal_id=$1 ORDER BY id",
        [id],
      )
    ).rows;
  /** The approval is refused for a changed table, names none of `words`, and leaves everything. */
  const refusesRows = async (proposal, ...words) => {
    const before = [await written(), await waiting(proposal)];
    assert.ok(before[1].length);
    const answer = await x.approve(owner, proposal);
    assert.equal(answer.status, 409, answer.body);
    assert.equal(answer.json.code, "conflict");
    assert.equal(
      answer.json.error,
      "A table behind this request has changed since it was sent. Send it again.",
    );
    for (const word of words)
      assert.ok(!answer.body.includes(word), `${word}: ${answer.body}`);
    assert.deepEqual([await written(), await waiting(proposal)], before);
  };
  /** `made.chart` reads `figures` from now on, and the document that shows it is saved again. */
  const readsFigures = async (who, made, title, figures) => {
    await writeChart(who, made.chart, figuresChart(figures, title));
    if (made.top)
      await x.save(who, made.top, shows(`${title}, again`, made.chart));
  };

  /*
   * Cases 31, 41, 42 and 43. Each way is approved once with rows that may still be shown, and once
   * after their table went to the Trash.
   *
   * Fail-without-fix, in server/managed/review-services.mjs: let `requireSentCopy` ignore the
   * answer of `recheckCopies`, and every second half answers 201. Leave `sentAs` out where
   * `createOwned` publishes (31), or the `run.sent` branch out of `refuseTables` (41, 42, 43), and
   * the first half of that case answers 409.
   */
  const WAYS = [
    [
      "Case 31: the chart of the document that was sent",
      async (title, figures) => {
        const made = await withChart(author, mine.id, title);
        await readsFigures(author, made, title, figures);
        return { ...made, send: () => ask(made.top, here) };
      },
    ],
    [
      "Case 41: the first Public copy of a part",
      async (title, figures) => {
        const made = await withChart(author, mine.id, title);
        await readsFigures(author, made, title, figures);
        const whole = await including(
          author,
          mine.id,
          `${title} whole`,
          made.top,
        );
        return { ...made, send: () => ask(whole, here) };
      },
    ],
    [
      "Case 42: a newer head of a part in Public",
      async (title, figures) => {
        const made = await withChart(author, mine.id, title);
        await goes(await ask(made.top, here));
        await readsFigures(author, made, title, figures);
        const whole = await including(
          author,
          mine.id,
          `${title} whole`,
          made.top,
        );
        return { ...made, send: () => ask(whole, here) };
      },
    ],
    [
      "Case 43: a document drafted in Public",
      async (title, figures) => {
        const made = await withChart(owner, here, title);
        await readsFigures(owner, made, title, figures);
        const whole = await including(owner, here, `${title} whole`, made.top);
        return { ...made, send: () => x.propose(owner, whole) };
      },
    ],
    [
      "Case 43: a library chart drafted in Public",
      async (title, figures) => {
        const chart = await x.create(owner, here, title, "chart", chartText);
        await readsFigures(owner, { chart }, title, figures);
        const whole = await x.create(
          owner,
          here,
          `${title} whole`,
          "doc",
          `# ${title}\n`,
        );
        await x.save(owner, whole, shows(`${title} whole`, chart));
        return { chart, send: () => x.propose(owner, whole) };
      },
    ],
  ];
  for (const [n, [name, make]] of WAYS.entries())
    await t.test(
      `${name} goes with the rows that were sent, or nothing goes`,
      async () => {
        for (const may of [true, false]) {
          const title = `Rows ${n} ${may ? "shown" : "gone"}`,
            who = name.startsWith("Case 43") ? owner : author;
          const figures = await copies.createFigures(
            who,
            who === owner ? brand.id : mine.id,
            `${title} figures`,
            WAS,
          );
          const { chart, send: sends } = await make(title, figures);
          const proposal = await sends();
          await copies.takeFigures(who, proposal, chart, figures);
          await copies.addFigures(who, figures, [["Gamma", 3]]);
          const publishedBefore = await inPublic(await publishedOf(chart));
          if (name.startsWith("Case 42"))
            assert.equal(publishedBefore.text, chartText);

          if (!may) {
            ok(await x.trash(who, "document", figures), 204);
            await refusesRows(proposal, figures, chart, title);
            // What readers had, they still have.
            assert.deepEqual(
              await inPublic(await publishedOf(chart)),
              publishedBefore,
            );
            continue;
          }
          await goes(proposal);
          const shown = await publishedOf(chart);
          assert.notEqual(
            (await inPublic(shown)).id,
            publishedBefore?.id ?? null,
          );
          assert.deepEqual(await copies.figuresIn(shown, figures), WAS);
          assert.deepEqual(await copies.copiesOf(proposal.id), []);
          const table = await row(figures);
          assert.deepEqual(
            [table.publication_id, table.published_as],
            [null, null],
          );
        }
      },
    );

  /*
   * Case 34. Fail-without-fix: in `approveIn` (server/managed/review-services.mjs) ask
   * `holdingTables` about the chart's head instead of the revision that was sent: refused then.
   */
  await t.test(
    "Case 34: a table the chart gained after the request stays out, and what was sent goes",
    async () => {
      const figures = await copies.createFigures(
        author,
        mine.id,
        "Late figures",
        WAS,
      );
      const alone = await x.create(owner, here, "Late", "chart", chartText);
      const reads = await x.create(owner, here, "Late too", "chart", chartText);
      const { top, chart } = await withChart(author, mine.id, "Late shown");
      const sent = [
        await x.propose(owner, alone),
        await x.propose(owner, reads),
        await ask(top, here),
      ];
      const table = await x.inside(owner, alone, "Late data", "table");
      await writeChart(owner, reads, figuresChart(figures, "Late too"));
      await writeChart(author, chart, figuresChart(figures, "Late shown"));
      for (const proposal of sent) await goes(proposal);
      for (const id of [alone, reads, await publishedOf(chart)])
        assert.equal((await inPublic(id)).text, chartText);
      const ray = await x.employee("Ray");
      for (const id of [table, figures]) {
        const { publication_id, published_as } = await row(id);
        assert.deepEqual([publication_id, published_as], [null, null]);
        ok(await send(ray, "GET", `/api/v1/documents/${id}`), 404);
        ok(await send(ray, "GET", `/api/v1/tables/${id}/rows`), 404);
      }
    },
  );

  /*
   * Case 38. Fail-without-fix: let `mayOwnDocuments` (server/managed/owned-charts.mjs) answer true
   * for a chart, so that `deliverTables` takes its table: the table is then published.
   */
  await t.test(
    "Case 38: a chart's own table is not published with the chart or its document",
    async () => {
      const ray = await x.employee("Ray of charts");
      const alone = await x.create(owner, here, "Has one", "chart", chartText);
      const { top, chart } = await withChart(owner, here, "Shows one");
      const tables = [];
      for (const id of [alone, chart]) {
        const table = await x.inside(owner, id, "One of its own", "table");
        await createStore(db, { tenantId, documentId: table });
        tables.push(table);
      }
      await goes(await x.propose(owner, alone));
      await goes(await x.propose(owner, top));
      for (const id of [alone, chart])
        assert.equal((await inPublic(id)).text, chartText);
      for (const id of tables) {
        const { publication_id, published_as } = await row(id);
        assert.deepEqual([publication_id, published_as], [null, null]);
        for (const path of [
          `documents/${id}`,
          `documents/${id}/published`,
          `tables/${id}/rows`,
        ])
          ok(await send(ray, "GET", `/api/v1/${path}`), 404);
        ok(
          await send(ray, "POST", `/api/v1/tables/${id}/download-plan`, {
            format: "xlsx",
            columns: "all",
            audience: "customer",
          }),
          404,
        );
      }
    },
  );

  /*
   * Fail-without-fix: drop a request's copies as soon as the first publication is written (call
   * `dropSent` in `bringRows`): the table of the document's own then has no rows to go with.
   */
  await t.test(
    "a document's own table and the rows of its chart go together, each as itself",
    async () => {
      for (const may of [true, false]) {
        const title = `Both ${may ? "shown" : "gone"}`;
        const figures = await copies.createFigures(
          author,
          mine.id,
          `${title} figures`,
          WAS,
        );
        const made = await withChart(author, mine.id, title);
        await addTable(made.top);
        const own = (
          await db.query(
            "SELECT id FROM documents WHERE parent_document_id=$1 AND kind='table'",
            [made.top],
          )
        ).rows[0].id;
        ok(
          await send(author, "POST", `/api/v1/tables/${own}/rows`, {
            rows: [{ cells: { name: "Own" } }],
          }),
          201,
        );
        await readsFigures(author, made, title, figures);
        const proposal = await ask(made.top, here, { rows: "copy" });
        await copies.takeFigures(author, proposal, made.chart, figures);
        // One copy for the chart, and the own table's beside it.
        assert.equal((await copies.copiesOf(proposal.id)).length, 1);
        assert.ok((await waiting(proposal)).length > 1);
        if (!may) {
          ok(await x.trash(author, "document", figures), 204);
          await refusesRows(proposal, figures, title);
          assert.equal((await row(own)).published_as, null);
          continue;
        }
        await goes(proposal);
        const shown = (await row(own)).published_as;
        assert.ok((await row(shown)).publication_id);
        const { rows } = ok(
          await send(owner, "GET", `/api/v1/tables/${shown}/rows`),
        );
        assert.deepEqual(
          rows.map(({ cells }) => cells.name),
          ["Own"],
        );
        assert.deepEqual(
          await copies.figuresIn(await publishedOf(made.chart), figures),
          WAS,
        );
        assert.equal((await row(figures)).published_as, null);
        assert.deepEqual(await copies.copiesOf(proposal.id), []);
      }
    },
  );
});

test("DG-593: what asks whether a document holds tables answers for a chart as before", async (t) => {
  const x = await world(t);
  const { author, brand, send, mcp } = x;
  const chart = await x.create(author, brand, "Plain", "chart", chartText);
  await x.inside(author, chart, "Plain data", "table");

  await t.test("the tables of a document", async () =>
    ok(await send(author, "GET", `/api/v1/documents/${chart}/tables`), 404),
  );
  await t.test("what publishing a table asks", async () =>
    ok(await send(author, "GET", `/api/v1/tables/${chart}/publish-plan`), 404),
  );
  await t.test("a dry run of a proposal", async () => {
    const answer = await mcp(author, "proposal_submit", {
      targetDocumentId: chart,
      submittedDocumentId: chart,
      submittedRevisionId: (await x.row(chart)).head_revision_id,
      expectedPublicationId: null,
      summary: "Share it.",
      dryRun: true,
    });
    assert.equal(answer.isError, true, answer.text);
    assert.match(answer.text, /only for a table or what holds tables/);
  });
});

test("DG-593: neither a backup nor an import gives a chart a table, and both name a reason", () =>
  withRestoreWorld(async (world) => {
    const { client, store, settings, person, folder, create, lose, cli } =
      world;
    const operator = await person("Operator", [
      world.members,
      world.administrators,
    ]);
    const place = await folder("Team", operator);
    const doc = await create(operator, place, "Sales", "# Sales\n", {
      kind: "doc",
    });
    const chart = await create(operator, place, "Revenue", chartText, {
      kind: "chart",
      parentDocumentId: doc.id,
    });
    const table = await store.transaction((tx) =>
      tx.documents.createWithRevision({
        folderId: place.id,
        ownerId: operator.id,
        title: "Data",
        kind: "table",
        visibility: "shared",
        parentDocumentId: chart.id,
        chartTable: true,
        revision: {
          sourceBytes: Buffer.from(tableText("Data")),
          actorId: operator.id,
          valid: true,
          schemaVersion: "1",
          rendererVersion: "fixture",
        },
        audit: {
          actorId: operator.id,
          action: "document.create",
          requestId: randomUUID(),
        },
      }),
    );
    const chartTables = async () =>
      (
        await client.query(
          "SELECT count(*)::int AS n FROM documents t JOIN documents c ON c.id=t.parent_document_id WHERE t.kind='table' AND c.kind='chart'",
        )
      ).rows[0].n;

    const backup = await world.exportBackup("with-table");
    await lose([doc, chart, table]);
    assert.equal(await chartTables(), 0);
    const args = ["--all", "--without-table-rows"];
    const plan = await cli(operator, args, backup);
    const planned = plan.items.find((i) => i.sourceDocumentId === table.id);
    assert.equal(planned.action, "rejected", JSON.stringify(planned));
    assert.equal(planned.reason, CHART_TABLE_REFUSED);
    await cli(
      operator,
      [...args, "--apply", "--expect-plan", plan.planDigest],
      backup,
    );
    assert.equal(await chartTables(), 0);
    const { rows } = await client.query(
      "SELECT kind FROM documents ORDER BY kind",
    );
    assert.deepEqual(rows, [{ kind: "chart" }, { kind: "doc" }]);

    const ids = { doc: randomUUID(), chart: randomUUID(), table: randomUUID() };
    await buildManagedEngine({ outDir: join(world.temp, "import-engine") });
    const engine = await import(
      pathToFileURL(join(world.temp, "import-engine", "content-engine.mjs"))
        .href
    );
    const imports = createImportServices({
      ...settings,
      loadEngine: () => engine,
      directory: {
        operationTimeoutMs: 1000,
        inspect: async (id) =>
          id === operator.objectId ? operator : undefined,
        inspectGroup: async (objectId) => ({
          tenantId: world.tenantId,
          objectId,
          displayName: "Group",
          complete: true,
          verifiedAt: world.now - 1,
          expiresAt: world.now + 1000,
        }),
      },
      contentServices: createContentServices(settings),
      folderServices: createFolderServices(settings),
    });
    const run = {
      actor: operator,
      folderId: place.id,
      items: [
        ["documents/New.md", "# New\n", ids.doc, null],
        ["charts/New.yaml", chartText, ids.chart, ids.doc],
        ["tables/New.yaml", tableText("New"), ids.table, ids.chart],
      ].map(([path, text, documentId, parentDocumentId]) => ({
        path,
        bytes: new Uint8Array(Buffer.from(text)),
        exported: { documentId, parentDocumentId, title: "New" },
      })),
      gitCommit: "c".repeat(40),
    };
    const preview = await imports.preview({ ...run, requestId: randomUUID() });
    // An import takes no table at all: the file is refused by its folder, before its parent is asked.
    // (A file refused by its folder is reported without its path.)
    assert.deepEqual(
      preview.items.map(({ sourcePath, action, reason }) => [
        sourcePath,
        action === "rejected" ? reason : "taken",
      ]),
      [
        ["documents/New.md", "taken"],
        ["charts/New.yaml", "taken"],
        [null, "not-a-document"],
      ],
      JSON.stringify(preview.items),
    );
    await imports.apply({
      ...run,
      requestId: randomUUID(),
      expectedPlanDigest: preview.planDigest,
    });
    assert.equal(await chartTables(), 0);
    // The document and its chart did come in.
    const { rows: imported } = await client.query(
      "SELECT d.kind,p.kind AS parent FROM documents d LEFT JOIN documents p ON p.id=d.parent_document_id WHERE d.title='New' ORDER BY d.kind",
    );
    assert.deepEqual(imported, [
      { kind: "chart", parent: "doc" },
      { kind: "doc", parent: null },
    ]);
  }));
