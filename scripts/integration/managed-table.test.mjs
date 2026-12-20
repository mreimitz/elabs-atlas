import test from "node:test";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { call, templateWorld } from "./template-versions-fixture.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import { addRows, createStore } from "../../server/managed/table-rows.mjs";
import { CHART_STARTERS } from "../../src/spec/chart-starters.mjs";
import { defineTable } from "../../src/spec/table-define.mjs";

/**
 * DG-584: the hosted table kind on PostgreSQL through the real managed server. A table is
 * a definition (YAML in revisions) beside a row store; the document routes serve the
 * definition as they serve every kind. An author creates a table and reads its exact text
 * back; a save appends a revision and never touches the rows; a save that changes a column's
 * key is refused with 422 at that key; the history lists every revision and a restore
 * appends; the Trash takes a table and gives it back with its rows; a move changes its folder
 * and keeps its rows. A person without access reads nothing (404); a Reader through a grant on
 * the table alone (DG-301) reads it and cannot save it (404, as the contract answers
 * every refused save). A copy asks "with" rows or
 * "empty": with copies the rows, empty copies none, a table copy naming neither and another
 * kind's copy naming one are refused (400), and a copy of a table the caller may not read is
 * 404 and writes nothing. A copy "with" rows of a publication that is not of the table's
 * current definition is refused (409 rows-not-at-publication) and "empty" still copies it; a
 * design or package draft never copies a table. A restore and an approval meet the key rule
 * as a save does, against the head they replace. DG-585: a removed column's key never comes
 * back in a later save (its own table's, or a copy's of the source up to the copy); a restore
 * brings the column back.
 *
 * Run: node scripts/test-managed-db.mjs --suite managed-table
 */
const tableText = (title, { daysLabel = "Days", daysKey = "days" } = {}) =>
  `table: 1
title: ${title}
one: order
about: Orders to suppliers.
columns:
  - { key: no, label: Order, type: text, about: The supplier's order number. }
  - { key: ${daysKey}, label: ${daysLabel}, type: number }
views:
  - { id: all, name: All orders, kind: grid }
`;
const COLUMNS = [
  { key: "no", type: "text" },
  { key: "days", type: "number" },
];

test("DG-584: the table kind is created, read, saved, trashed, moved, guarded and copied through the document routes", async (t) => {
  const w = await templateWorld(t);
  const { owner, author, stranger, brand } = w;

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
  const create = (who, title, yaml = tableText(title), folder = brand) =>
    send(who, "POST", "/api/v1/documents", {
      folderId: folder.id,
      title,
      kind: "table",
      yaml,
      schemaVersion: "1",
      dependencySelections: [],
    });
  const made = async (title, yaml) => {
    const response = await create(author, title, yaml);
    assert.equal(response.status, 201, response.body);
    assert.equal(response.json.kind, "table");
    return response.json;
  };
  const open = async (who, id) => {
    const response = await send(who, "GET", `/api/v1/documents/${id}`);
    assert.equal(response.status, 200, response.body);
    return { ...response.json, etag: response.headers.etag };
  };
  /** A save by `who` on the head as its author reads it (so a refusal is the save's own). */
  const save = async (who, id, yaml, summary = "Change") => {
    const current = await open(author, id);
    return send(
      who,
      "POST",
      `/api/v1/documents/${id}/revisions`,
      {
        expectedRevisionId: current.headRevisionId,
        yaml,
        schemaVersion: "1",
        summary,
      },
      { "If-Match": current.etag },
    );
  };
  const headText = async (id) =>
    (
      await w.db.query(
        "SELECT convert_from(r.source_bytes,'UTF8') AS yaml FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1",
        [id],
      )
    ).rows[0].yaml;
  const revisionCount = async (id) =>
    (
      await w.db.query(
        "SELECT count(*)::int AS n FROM revisions WHERE document_id=$1",
        [id],
      )
    ).rows[0].n;
  /** Everything the row store holds, for comparing before and after. */
  const rowStore = async () => ({
    stores: (
      await w.db.query(
        "SELECT id, document_id, change_seq::int, row_count::int, bytes::int FROM table_stores ORDER BY id",
      )
    ).rows,
    rows: (
      await w.db.query(
        "SELECT store_id, id, position::text, cells, version FROM table_rows ORDER BY store_id, id",
      )
    ).rows,
    changes: (
      await w.db.query("SELECT count(*)::int AS n FROM table_row_changes")
    ).rows[0].n,
  });
  /** The cells of a table's rows in position order; [] when it has no store. */
  const cellsOf = async (documentId) =>
    (
      await w.db.query(
        "SELECT r.cells FROM table_stores s JOIN table_rows r ON r.store_id=s.id WHERE s.document_id=$1 ORDER BY r.position, r.id",
        [documentId],
      )
    ).rows.map((row) => row.cells);
  const storeOf = async (documentId) =>
    (
      await w.db.query(
        "SELECT id, row_count::int FROM table_stores WHERE document_id=$1",
        [documentId],
      )
    ).rows[0] ?? null;
  /** Rows written as the row routes will write them: one guarded write as `who`. */
  const seedRows = async (who, documentId, cells) => {
    const { storeId } = await createStore(w.db, { tenantId, documentId });
    const epoch = (
      await w.db.query("SELECT epoch::text FROM policy_state WHERE singleton")
    ).rows[0].epoch;
    await addRows(w.db, {
      storeId,
      guard: {
        actorId: who.actor.id,
        epoch,
        credential: {
          kind: "session",
          id: who.actor.sessionId,
          version: who.actor.sessionVersion,
        },
      },
      columns: COLUMNS,
      rows: cells.map((c) => ({ cells: c })),
      via: "browser",
    });
    return storeId;
  };
  const ROWS = [
    { no: "A-1", days: 3 },
    { no: "A-2", days: 5 },
  ];

  await t.test(
    "create, read and save: the definition is stored as kind table, read back byte for byte, and a save appends a revision without touching the rows",
    async () => {
      const text = tableText("Supplier orders");
      const table = await made("Supplier orders", text);
      assert.equal(table.folderId, brand.id);
      const opened = await open(author, table.id);
      assert.equal(opened.kind, "table");
      const revision = await send(
        author,
        "GET",
        `/api/v1/documents/${table.id}/revisions/${opened.headRevisionId}`,
      );
      assert.equal(revision.status, 200, revision.body);
      assert.equal(revision.json.yaml, text);
      assert.equal(await headText(table.id), text);
      // A new table starts empty: the create made no row store (decision 19).
      assert.equal(await storeOf(table.id), null);

      await seedRows(author, table.id, ROWS);
      const before = await rowStore();
      const next = tableText("Supplier orders", { daysLabel: "Lead time" });
      const saved = await save(author, table.id, next, "Rename a label");
      assert.equal(saved.status, 201, saved.body);
      assert.equal(await headText(table.id), next);
      assert.equal(await revisionCount(table.id), 2);
      assert.deepEqual(
        await rowStore(),
        before,
        "a save of the definition never touches rows",
      );
    },
  );

  await t.test(
    "a save that changes a column's key is refused at that key, and nothing is stored",
    async () => {
      const table = await made("Keyed orders");
      const head = await headText(table.id);
      const refused = await save(
        author,
        table.id,
        tableText("Keyed orders", { daysKey: "leadDays" }),
      );
      assert.equal(refused.status, 422, refused.body);
      assert.equal(refused.json.code, "validation-failed", refused.body);
      assert.ok(
        (refused.json.problems ?? []).some((problem) =>
          String(problem.message).startsWith("columns[1].key"),
        ),
        refused.body,
      );
      assert.equal(await headText(table.id), head);
      assert.equal(await revisionCount(table.id), 1);
    },
  );

  await t.test(
    "history and restore: every revision is listed, and a restore brings the first definition back as a new revision",
    async () => {
      const first = tableText("Restored orders");
      const table = await made("Restored orders", first);
      const firstRevision = (await w.record(table.id)).headRevisionId;
      const saved = await save(
        author,
        table.id,
        tableText("Restored orders", { daysLabel: "Lead time" }),
      );
      assert.equal(saved.status, 201, saved.body);
      const history = await send(
        author,
        "GET",
        `/api/v1/documents/${table.id}/history?limit=50`,
      );
      assert.equal(history.status, 200, history.body);
      for (const revisionId of [firstRevision, saved.json.id])
        assert.ok(history.body.includes(revisionId), revisionId);
      const current = await open(author, table.id);
      const restored = await send(
        author,
        "POST",
        `/api/v1/documents/${table.id}/restore`,
        {
          revisionId: firstRevision,
          expectedRevisionId: current.headRevisionId,
          summary: "Back to the first labels",
        },
        { "If-Match": current.etag },
      );
      assert.equal(restored.status, 201, restored.body);
      assert.equal(await headText(table.id), first);
      assert.equal(await revisionCount(table.id), 3);
    },
  );

  await t.test(
    "Trash: a deleted table reads as not-found, and restored it reads again with its rows",
    async () => {
      const table = await made("Trashed orders");
      await seedRows(author, table.id, ROWS);
      const current = await open(author, table.id);
      const removed = await send(
        author,
        "DELETE",
        `/api/v1/documents/${table.id}`,
        undefined,
        { "If-Match": current.etag },
      );
      assert.equal(removed.status, 204, removed.body);
      const gone = await send(author, "GET", `/api/v1/documents/${table.id}`);
      assert.equal(gone.status, 404, gone.body);
      const listed = await send(author, "GET", "/api/v1/deleted-documents");
      assert.equal(listed.status, 200, listed.body);
      assert.ok(
        listed.json.items.some((item) => item.id === table.id),
        listed.body,
      );
      const back = await send(
        author,
        "POST",
        `/api/v1/documents/${table.id}/restore-deleted`,
        {},
        { "If-Match": removed.headers.etag },
      );
      assert.ok([200, 201].includes(back.status), back.body);
      assert.equal((await open(author, table.id)).kind, "table");
      assert.deepEqual(await cellsOf(table.id), ROWS);
    },
  );

  await t.test(
    "move: the folder's owner moves a table to another folder, and its rows go with it",
    async () => {
      const archive = await w.restricted("Archive", owner, [
        [author, "contributor"],
      ]);
      const table = await made("Moved orders");
      const storeId = await seedRows(author, table.id, ROWS);
      const preview = await send(
        owner,
        "POST",
        `/api/v1/documents/${table.id}/move-preview`,
        { destinationFolderId: archive.id },
      );
      assert.equal(preview.status, 200, preview.body);
      const p = preview.json;
      const moved = await send(
        owner,
        "POST",
        `/api/v1/documents/${table.id}/move`,
        {
          previewId: p.id,
          destinationFolderId: p.destinationFolderId,
          expectedDestinationEtag: p.destinationEtag,
          acknowledgeExposure: true,
        },
        { "If-Match": p.sourceEtag },
      );
      assert.equal(moved.status, 200, moved.body);
      assert.equal(moved.json.folderId, archive.id);
      assert.equal((await open(author, table.id)).folderId, archive.id);
      assert.equal((await storeOf(table.id)).id, storeId);
      assert.deepEqual(await cellsOf(table.id), ROWS);
    },
  );

  await t.test(
    "rights: a person without access gets not-found from every read of a table, and its save changes nothing",
    async () => {
      const text = tableText("Guarded orders");
      const table = await made("Guarded orders", text);
      const head = (await w.record(table.id)).headRevisionId;
      for (const path of [
        `/api/v1/documents/${table.id}`,
        `/api/v1/documents/${table.id}/revisions/${head}`,
        `/api/v1/documents/${table.id}/history`,
      ]) {
        const hidden = await send(stranger, "GET", path);
        assert.equal(hidden.status, 404, `${path}: ${hidden.body}`);
        assert.equal(hidden.json.code, "not-found", path);
        assert.ok(!hidden.body.includes("Guarded orders"), path);
      }
      const outsiderSave = await save(
        stranger,
        table.id,
        tableText("Guarded orders", { daysLabel: "Stranger" }),
      );
      assert.equal(outsiderSave.status, 404, outsiderSave.body);
      assert.equal(await headText(table.id), text);
      assert.equal(await revisionCount(table.id), 1);
    },
  );

  await t.test(
    "rights: a Reader through a grant on the table alone reads it and cannot save its definition (404, as the contract answers every refused save)",
    async () => {
      const reader = await w.employee("Single reader");
      const text = tableText("Shared orders");
      const table = await made("Shared orders", text);
      // Before the grant the table is not theirs to read.
      const early = await send(reader, "GET", `/api/v1/documents/${table.id}`);
      assert.equal(early.status, 404, early.body);
      // Sharing is the table's Co-owners': here the owner of its folder.
      const access = await send(
        owner,
        "GET",
        `/api/v1/documents/${table.id}/access`,
      );
      assert.equal(access.status, 200, access.body);
      const shared = await send(
        owner,
        "PUT",
        `/api/v1/documents/${table.id}/access`,
        {
          grants: [
            {
              principal: {
                type: "user",
                tenantId,
                objectId: reader.actor.objectId,
              },
              role: "reader",
            },
          ],
        },
        { "If-Match": access.headers.etag },
      );
      assert.equal(shared.status, 200, shared.body);
      const read = await send(reader, "GET", `/api/v1/documents/${table.id}`);
      assert.equal(read.status, 200, read.body);
      assert.equal(read.json.kind, "table");
      const refused = await save(
        reader,
        table.id,
        tableText("Shared orders", { daysLabel: "Reader's label" }),
      );
      // The contract answers a reader's save as it answers a stranger's: 404, so a save never
      // tells whether the document exists (docs/managed-platform-contract.md, "a reader, a
      // non-member and an unknown document are the same 404, as for saveRevision").
      assert.equal(refused.status, 404, refused.body);
      assert.equal(refused.json.code, "not-found", refused.body);
      // DG-585 design A: "Save for everyone" of a moved and widened column is the same save of
      // the definition (moveColumn and setColumn width, as the browser and MCP define write it),
      // and a Reader's is refused the same way; the head keeps its order and widths.
      const arranged = defineTable(text, [
        { op: "moveColumn", key: "days", after: null },
        { op: "setColumn", key: "no", set: { width: 320 } },
      ]).yaml;
      assert.notEqual(arranged, text);
      const arrangedRefused = await save(reader, table.id, arranged);
      assert.equal(arrangedRefused.status, 404, arrangedRefused.body);
      assert.equal(arrangedRefused.json.code, "not-found");
      assert.equal(await headText(table.id), text);
      assert.equal(await revisionCount(table.id), 1);
      // The author's same save lands: one revision, the order and width as sent.
      const landed = await save(author, table.id, arranged);
      assert.equal(landed.status, 201, landed.body);
      assert.equal(await headText(table.id), arranged);
      assert.equal(await revisionCount(table.id), 2);
    },
  );

  await t.test(
    "copy: with copies the rows, empty copies none, the choice is a table's alone, and an unreadable source writes nothing",
    async () => {
      const table = await made("Published orders");
      await seedRows(author, table.id, ROWS);
      const approved = await w.publish(table.id);
      assert.equal(approved.status, 201, approved.body);
      const publicationId = (await w.record(table.id)).publicationId;
      assert.ok(publicationId);
      const copy = (who, body) => send(who, "POST", "/api/v1/copies", body);

      const withRows = await copy(author, {
        sourcePublicationId: publicationId,
        rows: "with",
      });
      assert.equal(withRows.status, 201, withRows.body);
      const copied = withRows.json.documentId;
      assert.equal((await open(author, copied)).kind, "table");
      assert.deepEqual(await cellsOf(copied), ROWS);
      const copiedStore = await storeOf(copied);
      assert.notEqual(copiedStore.id, (await storeOf(table.id)).id);
      assert.equal(copiedStore.row_count, ROWS.length);
      // The copied rows are the copy's own: new ids, written by the copier.
      const authors = (
        await w.db.query(
          "SELECT DISTINCT created_by FROM table_rows WHERE store_id=$1",
          [copiedStore.id],
        )
      ).rows.map((row) => row.created_by);
      assert.deepEqual(authors, [author.actor.id]);

      const empty = await copy(author, {
        sourcePublicationId: publicationId,
        rows: "empty",
      });
      assert.equal(empty.status, 201, empty.body);
      assert.equal((await open(author, empty.json.documentId)).kind, "table");
      assert.deepEqual(await cellsOf(empty.json.documentId), []);
      assert.equal(await storeOf(empty.json.documentId), null);

      // A table copy naming no choice, and another kind's naming one, are refused.
      const before = await rowStore();
      const documents = async () =>
        (await w.db.query("SELECT count(*)::int AS n FROM documents")).rows[0]
          .n;
      const count = await documents();
      const noChoice = await copy(author, {
        sourcePublicationId: publicationId,
      });
      assert.equal(noChoice.status, 400, noChoice.body);
      assert.equal(noChoice.json.code, "invalid-request", noChoice.body);
      const chart = await send(author, "POST", "/api/v1/documents", {
        folderId: brand.id,
        title: "Published chart",
        kind: "chart",
        yaml: CHART_STARTERS["chart-only"],
        schemaVersion: "1",
        dependencySelections: [],
      });
      assert.equal(chart.status, 201, chart.body);
      assert.equal((await w.publish(chart.json.id)).status, 201);
      const chartPublication = (await w.record(chart.json.id)).publicationId;
      const chartCount = await documents();
      const chartRows = await copy(author, {
        sourcePublicationId: chartPublication,
        rows: "with",
      });
      assert.equal(chartRows.status, 400, chartRows.body);
      assert.equal(chartRows.json.code, "invalid-request", chartRows.body);
      assert.equal(await documents(), chartCount);
      assert.equal(chartCount, count + 1, "the chart, and no copy");

      // Someone who may not read the table copies nothing of it.
      const hidden = await copy(stranger, {
        sourcePublicationId: publicationId,
        rows: "with",
      });
      assert.equal(hidden.status, 404, hidden.body);
      assert.equal(hidden.json.code, "not-found", hidden.body);
      assert.ok(!hidden.body.includes("Published orders"));
      assert.equal(await documents(), chartCount);
      assert.deepEqual(await rowStore(), before);
    },
  );

  /** A table whose columns are `columns` ([key, label] pairs of text columns). */
  const columnsText = (title, columns) =>
    `table: 1
title: ${title}
one: order
columns:
${columns.map(([key, label]) => `  - { key: ${key}, label: ${label}, type: text }`).join("\n")}
views:
  - { id: all, name: All orders, kind: grid }
`;
  const documentCount = async () =>
    (await w.db.query("SELECT count(*)::int AS n FROM documents")).rows[0].n;

  await t.test(
    "copy: a reader of the publication only is refused with rows (404 not-found, nothing written) and copies empty (owner decision 2026-12-19)",
    async () => {
      const table = await made("Reader orders");
      await seedRows(author, table.id, ROWS);
      assert.equal((await w.publish(table.id)).status, 201);
      const { publicationId } = await w.record(table.id);
      // The published definition is the head's, so only the reader's access refuses the rows.
      const {
        rows: [texts],
      } = await w.db.query(
        "SELECT convert_from(h.source_bytes,'UTF8') AS head, convert_from(r.source_bytes,'UTF8') AS published FROM documents d JOIN revisions h ON h.id=d.head_revision_id JOIN publications p ON p.id=$2 JOIN revisions r ON r.id=p.revision_id WHERE d.id=$1",
        [table.id, publicationId],
      );
      assert.equal(texts.head, texts.published, "the head is the publication");
      const pubReader = await w.employee("Publication reader of orders");
      await w.grant(brand, pubReader, "reader");
      // The reader reads the publication, so the refusal is the rows' own.
      const read = await send(
        pubReader,
        "GET",
        `/api/v1/publications/${publicationId}`,
      );
      assert.equal(read.status, 200, read.body);

      const before = await rowStore();
      const count = await documentCount();
      const refused = await send(pubReader, "POST", "/api/v1/copies", {
        sourcePublicationId: publicationId,
        rows: "with",
      });
      assert.equal(refused.status, 404, refused.body);
      assert.equal(refused.json.code, "not-found", refused.body);
      assert.ok(!refused.body.includes("Reader orders"));
      assert.equal(await documentCount(), count, "no copy document");
      assert.deepEqual(await rowStore(), before, "no row store, no rows");
      assert.equal(
        (
          await w.db.query(
            "SELECT count(*)::int AS n FROM documents WHERE owner_id=$1",
            [pubReader.actor.id],
          )
        ).rows[0].n,
        0,
      );

      const empty = await send(pubReader, "POST", "/api/v1/copies", {
        sourcePublicationId: publicationId,
        rows: "empty",
      });
      assert.equal(empty.status, 201, empty.body);
      assert.equal(
        (await open(pubReader, empty.json.documentId)).kind,
        "table",
      );
      assert.equal(await storeOf(empty.json.documentId), null);
    },
  );

  await t.test(
    "copy of an older publication: with rows is refused (409 rows-not-at-publication) and writes nothing, empty still copies it",
    async () => {
      const table = await made("Older orders");
      await seedRows(author, table.id, ROWS);
      assert.equal((await w.publish(table.id)).status, 201);
      const older = (await w.record(table.id)).publicationId;
      // Saved against that publication (the fixture's save), so it can be published next.
      await w.save(
        author,
        table.id,
        tableText("Older orders", { daysLabel: "Lead time" }),
      );
      const before = await rowStore();
      const count = await documentCount();
      const refused = await send(author, "POST", "/api/v1/copies", {
        sourcePublicationId: older,
        rows: "with",
      });
      assert.equal(refused.status, 409, refused.body);
      assert.equal(refused.json.code, "rows-not-at-publication", refused.body);
      assert.equal(
        refused.json.error,
        "This version is not the table's current definition, so its rows do not belong to it. Copy the table itself with its rows, or copy this version empty.",
      );
      assert.equal(await documentCount(), count);
      assert.deepEqual(await rowStore(), before);
      const empty = await send(author, "POST", "/api/v1/copies", {
        sourcePublicationId: older,
        rows: "empty",
      });
      assert.equal(empty.status, 201, empty.body);
      assert.equal(await storeOf(empty.json.documentId), null);
      // Published again, the latest publication is of the head: with copies its rows.
      assert.equal((await w.publish(table.id)).status, 201);
      const latest = await send(author, "POST", "/api/v1/copies", {
        sourcePublicationId: (await w.record(table.id)).publicationId,
        rows: "with",
      });
      assert.equal(latest.status, 201, latest.body);
      assert.deepEqual(await cellsOf(latest.json.documentId), ROWS);
    },
  );

  await t.test(
    "copy with rows of a table published through an approved suggestion from a copy, its definition unchanged, copies its rows",
    async () => {
      const table = await made("Suggested orders");
      await seedRows(author, table.id, ROWS);
      assert.equal((await w.publish(table.id)).status, 201);
      const published = await w.record(table.id);
      const copied = await send(author, "POST", "/api/v1/copies", {
        sourcePublicationId: published.publicationId,
        rows: "empty",
      });
      assert.equal(copied.status, 201, copied.body);
      const draft = copied.json.documentId;
      // A save of the same definition: the copy's revision is a new revision of the same text.
      const same = tableText("Suggested orders");
      const saved = await save(author, draft, same);
      assert.equal(saved.status, 201, saved.body);
      const proposal = await w.review.submit({
        actor: author.actor,
        input: {
          targetDocumentId: table.id,
          submittedDocumentId: draft,
          submittedRevisionId: (await w.record(draft)).headRevisionId,
          expectedPublicationId: published.publicationId,
          summary: "From my copy.",
        },
        requestId: randomUUID(),
      });
      const approved = await w.approve(owner, proposal);
      assert.equal(approved.status, 201, approved.body);
      const after = await w.record(table.id);
      assert.notEqual(after.publicationId, published.publicationId);
      // The approval published the copy's revision, not the head's: only the text is the same.
      const [{ revision_id: publishedRevision }] = (
        await w.db.query("SELECT revision_id FROM publications WHERE id=$1", [
          after.publicationId,
        ])
      ).rows;
      assert.notEqual(publishedRevision, after.headRevisionId);
      assert.equal(await headText(table.id), same);
      const withRows = await send(author, "POST", "/api/v1/copies", {
        sourcePublicationId: after.publicationId,
        rows: "with",
      });
      assert.equal(withRows.status, 201, withRows.body);
      assert.deepEqual(await cellsOf(withRows.json.documentId), ROWS);
    },
  );

  await t.test(
    "a design or package draft never copies a table, so no table is copied without its rows asked",
    async () => {
      const table = await made("Drafted orders");
      await seedRows(author, table.id, ROWS);
      assert.equal((await w.publish(table.id)).status, 201);
      const sourcePublicationId = (await w.record(table.id)).publicationId;
      const count = await documentCount();
      const drafts = w.content.designDrafts;
      // A design draft (`packaged === null`) is refused as not-found by the design-kind check,
      // before the table check is reached, so only the package draft (which is) is asserted.
      await assert.rejects(
        drafts.prepareCopy({
          actor: author.actor,
          input: { sourcePublicationId },
          requestId: randomUUID(),
          design: true,
          packaged: { existing: async () => null },
        }),
        (error) => error.code === "invalid-input",
        "package draft",
      );
      assert.equal(await documentCount(), count);
    },
  );

  await t.test(
    "restore: a revision whose column carries a head column's label under another key is refused at that key",
    async () => {
      const first = columnsText("Restored keys", [
        ["no", "Order"],
        ["days", "Days"],
      ]);
      const table = await made("Restored keys", first);
      const firstRevision = (await w.record(table.id)).headRevisionId;
      // Dropped, then added back under another key: each save keeps its head's keys.
      for (const columns of [
        [["no", "Order"]],
        [
          ["no", "Order"],
          ["lead", "Days"],
        ],
      ]) {
        const saved = await save(
          author,
          table.id,
          columnsText("Restored keys", columns),
        );
        assert.equal(saved.status, 201, saved.body);
      }
      const head = await headText(table.id);
      const current = await open(author, table.id);
      const restored = await send(
        author,
        "POST",
        `/api/v1/documents/${table.id}/restore`,
        {
          revisionId: firstRevision,
          expectedRevisionId: current.headRevisionId,
          summary: "Back to the first keys",
        },
        { "If-Match": current.etag },
      );
      assert.equal(restored.status, 422, restored.body);
      assert.equal(restored.json.code, "validation-failed", restored.body);
      assert.ok(
        (restored.json.problems ?? []).some((problem) =>
          String(problem.message).startsWith("columns[1].key"),
        ),
        restored.body,
      );
      assert.equal(await headText(table.id), head);
      assert.equal(await revisionCount(table.id), 3);
    },
  );

  await t.test(
    "approval: a suggestion from a copy that carries a column's label under another key is refused at that key, and nothing is published",
    async () => {
      const first = columnsText("Suggested keys", [
        ["no", "Order"],
        ["days", "Days"],
      ]);
      const table = await made("Suggested keys", first);
      assert.equal((await w.publish(table.id)).status, 201);
      const published = await w.record(table.id);
      const copied = await send(author, "POST", "/api/v1/copies", {
        sourcePublicationId: published.publicationId,
        rows: "empty",
      });
      assert.equal(copied.status, 201, copied.body);
      const draft = copied.json.documentId;
      for (const columns of [
        [["no", "Order"]],
        [
          ["no", "Order"],
          ["lead", "Days"],
        ],
      ]) {
        const saved = await save(
          author,
          draft,
          columnsText("Suggested keys", columns),
        );
        assert.equal(saved.status, 201, saved.body);
      }
      const proposal = await w.review.submit({
        actor: author.actor,
        input: {
          targetDocumentId: table.id,
          submittedDocumentId: draft,
          submittedRevisionId: (await w.record(draft)).headRevisionId,
          expectedPublicationId: published.publicationId,
          summary: "From my copy.",
        },
        requestId: randomUUID(),
      });
      const approved = await w.approve(owner, proposal);
      assert.equal(approved.status, 422, approved.body);
      assert.equal(approved.json.code, "validation-failed", approved.body);
      assert.ok(
        (approved.json.problems ?? []).some((problem) =>
          String(problem.message).startsWith("columns[1].key"),
        ),
        approved.body,
      );
      const after = await w.record(table.id);
      assert.equal(after.publicationId, published.publicationId);
      assert.equal(after.headRevisionId, published.headRevisionId);
      assert.equal(await headText(table.id), first);
    },
  );

  await t.test(
    "DG-585: approval of a suggestion made before the table removed a column is refused with column-removed-since, and nothing is published",
    async () => {
      const first = columnsText("Stale suggestion", [
        ["no", "Order"],
        ["days", "Days"],
      ]);
      const table = await made("Stale suggestion", first);
      assert.equal((await w.publish(table.id)).status, 201);
      const published = await w.record(table.id);
      const copied = await send(author, "POST", "/api/v1/copies", {
        sourcePublicationId: published.publicationId,
        rows: "empty",
      });
      assert.equal(copied.status, 201, copied.body);
      const draft = copied.json.documentId;
      const suggested = await save(
        author,
        draft,
        columnsText("Stale suggestion", [
          ["no", "Order number"],
          ["days", "Days"],
        ]),
      );
      assert.equal(suggested.status, 201, suggested.body);
      const proposal = await w.review.submit({
        actor: author.actor,
        input: {
          targetDocumentId: table.id,
          submittedDocumentId: draft,
          submittedRevisionId: (await w.record(draft)).headRevisionId,
          expectedPublicationId: published.publicationId,
          summary: "A clearer label.",
        },
        requestId: randomUUID(),
      });
      // The table removes the column while the suggestion waits; outside Public the save
      // does not publish, so the suggestion is not out of date by its publication.
      const removed = await save(
        author,
        table.id,
        columnsText("Stale suggestion", [["no", "Order"]]),
      );
      assert.equal(removed.status, 201, removed.body);
      const head = await w.record(table.id);
      assert.equal(head.publicationId, published.publicationId);
      const approved = await w.approve(owner, proposal);
      assert.equal(approved.status, 422, approved.body);
      assert.equal(approved.json.code, "validation-failed", approved.body);
      assert.ok(
        (approved.json.problems ?? []).some(
          (problem) =>
            String(problem.message).startsWith("columns[1].key") &&
            /removed from the table after this suggestion/.test(
              String(problem.message),
            ),
        ),
        approved.body,
      );
      const after = await w.record(table.id);
      assert.equal(after.publicationId, published.publicationId);
      assert.equal(after.headRevisionId, head.headRevisionId);
    },
  );

  await t.test(
    "DG-585: approval of a suggestion made before the table added a column is refused with column-added-since, and nothing is published",
    async () => {
      const first = columnsText("Added since", [["no", "Order"]]);
      const table = await made("Added since", first);
      assert.equal((await w.publish(table.id)).status, 201);
      const published = await w.record(table.id);
      const copied = await send(author, "POST", "/api/v1/copies", {
        sourcePublicationId: published.publicationId,
        rows: "empty",
      });
      assert.equal(copied.status, 201, copied.body);
      const draft = copied.json.documentId;
      const suggested = await save(
        author,
        draft,
        columnsText("Added since", [["no", "Order number"]]),
      );
      assert.equal(suggested.status, 201, suggested.body);
      const proposal = await w.review.submit({
        actor: author.actor,
        input: {
          targetDocumentId: table.id,
          submittedDocumentId: draft,
          submittedRevisionId: (await w.record(draft)).headRevisionId,
          expectedPublicationId: published.publicationId,
          summary: "A clearer label.",
        },
        requestId: randomUUID(),
      });
      // The table gains a column while the suggestion waits; approving the suggestion as it
      // is would publish the table without it.
      const added = await save(
        author,
        table.id,
        columnsText("Added since", [
          ["no", "Order"],
          ["lead", "Lead time"],
        ]),
      );
      assert.equal(added.status, 201, added.body);
      const head = await w.record(table.id);
      assert.equal(head.publicationId, published.publicationId);
      const approved = await w.approve(owner, proposal);
      assert.equal(approved.status, 422, approved.body);
      assert.equal(approved.json.code, "validation-failed", approved.body);
      assert.ok(
        (approved.json.problems ?? []).some((problem) =>
          String(problem.message).startsWith(
            "columns: The column lead (text) was added to the table after this suggestion",
          ),
        ),
        approved.body,
      );
      const after = await w.record(table.id);
      assert.equal(after.publicationId, published.publicationId);
      assert.equal(after.headRevisionId, head.headRevisionId);
    },
  );

  await t.test(
    "DG-585: a removed column's key never comes back in a later save, its own table's or a copy's; a restore brings the column back",
    async () => {
      const keyRemoved = (response, key) =>
        (response.json.problems ?? []).some(
          (problem) =>
            problem.code === "key-removed" &&
            String(problem.message).startsWith(
              `columns[1].key: the key ${key} `,
            ),
        );
      const first = columnsText("Kept keys", [
        ["no", "Order"],
        ["days", "Days"],
      ]);
      const table = await made("Kept keys", first);
      const firstRevision = (await w.record(table.id)).headRevisionId;
      const dropped = await save(
        author,
        table.id,
        columnsText("Kept keys", [["no", "Order"]]),
      );
      assert.equal(dropped.status, 201, dropped.body);
      const head = await headText(table.id);
      const back = await save(author, table.id, first);
      assert.equal(back.status, 422, back.body);
      assert.equal(back.json.code, "validation-failed", back.body);
      assert.ok(keyRemoved(back, "days"), back.body);
      assert.equal(await headText(table.id), head);
      assert.equal(await revisionCount(table.id), 2);
      // Another key is a new column.
      const fresh = await save(
        author,
        table.id,
        columnsText("Kept keys", [
          ["no", "Order"],
          ["lead", "Lead time"],
        ]),
      );
      assert.equal(fresh.status, 201, fresh.body);
      // A restore brings the removed column back under its own key.
      const current = await open(author, table.id);
      const restored = await send(
        author,
        "POST",
        `/api/v1/documents/${table.id}/restore`,
        {
          revisionId: firstRevision,
          expectedRevisionId: current.headRevisionId,
          summary: "Days back",
        },
        { "If-Match": current.etag },
      );
      assert.equal(restored.status, 201, restored.body);
      assert.equal(await headText(table.id), first);

      // A copy: the source's removed keys up to the copy stay removed in it; a
      // key the source gains after the copy is not the copy's.
      const source = await made(
        "Copied keys",
        columnsText("Copied keys", [
          ["no", "Order"],
          ["gone", "Gone"],
        ]),
      );
      const less = await save(
        author,
        source.id,
        columnsText("Copied keys", [["no", "Order"]]),
      );
      assert.equal(less.status, 201, less.body);
      assert.equal((await w.publish(source.id)).status, 201);
      const copied = await send(author, "POST", "/api/v1/copies", {
        sourcePublicationId: (await w.record(source.id)).publicationId,
        rows: "empty",
      });
      assert.equal(copied.status, 201, copied.body);
      const draft = copied.json.documentId;
      const later = await save(
        author,
        source.id,
        columnsText("Copied keys", [
          ["no", "Order"],
          ["after", "After"],
        ]),
      );
      assert.equal(later.status, 201, later.body);
      const inCopy = await save(
        author,
        draft,
        columnsText("Copied keys", [
          ["no", "Order"],
          ["gone", "Gone"],
        ]),
      );
      assert.equal(inCopy.status, 422, inCopy.body);
      assert.ok(keyRemoved(inCopy, "gone"), inCopy.body);
      const own = await save(
        author,
        draft,
        columnsText("Copied keys", [
          ["no", "Order"],
          ["after", "After"],
        ]),
      );
      assert.equal(own.status, 201, own.body);
    },
  );
});
