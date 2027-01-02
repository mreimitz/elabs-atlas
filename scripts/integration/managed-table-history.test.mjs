/**
 * DG-594: a row's changes and restore over HTTP (RS-45 contract, section 6.2: `GET
 * /tables/{id}/rows/{rowId}/changes`, `POST /tables/{id}/restore`), on its own database.
 * Every rights rule reads the raw server answer: someone without read access gets 404 on
 * a history, a Reader through a single-asset grant reads it and gets 403 on restore,
 * `rows.own` keeps a contributor to their own rows and off a whole-table restore. A
 * history never shows a private form answer or a removed column's cells, which the
 * change log keeps; a restore never brings either back. A cell changed by one person and
 * restored by another shows both changes; a table restored to a moment changes exactly
 * the rows changed since, as new changes, the old ones untouched. A private answer deleted
 * since stays deleted; a copied table leaves private answers behind. The restore limits
 * are operator settings (here small, read from the environment as the server reads
 * them): too many changes since a moment, or too many bytes in them, is 429.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { crc32, deflateSync } from "node:zlib";
import pg from "pg";
import { call, templateWorld } from "./template-versions-fixture.mjs";
import { CONTENT_RENDERER } from "../../server/managed/source-selection.mjs";
import { anchorFound } from "../../server/managed/comment-anchors.mjs";
// The row anchor (DG-584) registers itself; the L2 tests call its check.
import "../../server/managed/comment-anchors-table.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import {
  copyRows,
  createStore,
  deleteRows,
  removeColumnCells,
} from "../../server/managed/table-rows.mjs";
// DG-615: eraseRows is read through the namespace, so this file still loads
// where it is missing and only its subtests fail.
import * as tableRows from "../../server/managed/table-rows.mjs";
import { sendAnswer } from "../../server/managed/form-answers.mjs";
import { pruneTableChanges } from "../../server/managed/table-changes-prune.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import { answersIn } from "../tests/helpers/answers-scope.mjs";

const tableText = (rows, { days = true } = {}) => `table: 1
title: Orders
one: order
columns:
  - { key: no, label: Order, type: text }
${days ? "  - { key: days, label: Days, type: number }\n" : ""}rows: ${JSON.stringify(rows)}
views:
  - { id: all, name: All orders, kind: grid }
`;

/** A PNG chunk, for the comment picture below. */
function pngChunk(type, data = Buffer.alloc(0)) {
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, "latin1");
  data.copy(chunk, 8);
  chunk.writeUInt32BE(
    crc32(chunk.subarray(4, 8 + data.length)),
    8 + data.length,
  );
  return chunk;
}
/** A well-formed one-pixel PNG; `mark` makes each one's bytes distinct. */
function png(mark) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(1, 0);
  header.writeUInt32BE(1, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", header),
    pngChunk("tEXt", Buffer.from(`Comment\0${mark}`, "latin1")),
    pngChunk("IDAT", deflateSync(Buffer.from([0, 255, 0, 0, 255]))),
    pngChunk("IEND"),
  ]);
}

/** Restore limits small enough to reach here, large enough for every other test. */
const CHANGES_PER_RESTORE = 30;
const BYTES_PER_RESTORE = 6000;
// DG-585: an undelete brings back at most this many rows. A table restore
// that passes the changes limit lists at most CHANGES_PER_RESTORE rows (each
// listed row has a change since), so it never meets this one.
const ROWS_PER_RESTORE = CHANGES_PER_RESTORE;

test("DG-594 table history and restore over HTTP", async (t) => {
  const { tableLimits } = loadManagedConfig({
    ATLAS_TABLE_CHANGES_PER_RESTORE: String(CHANGES_PER_RESTORE),
    ATLAS_TABLE_BYTES_PER_RESTORE: String(BYTES_PER_RESTORE),
    ATLAS_TABLE_ROWS_PER_RESTORE: String(ROWS_PER_RESTORE),
  }).services;
  const w = await templateWorld(t, { services: { tableLimits } });
  const { owner, author, stranger } = w;
  const reader = await w.employee("Reader");

  const table = async (title, rows) => {
    const made = await w.store.transaction((tx) =>
      tx.documents.createWithRevision({
        folderId: w.brand.id,
        ownerId: owner.actor.id,
        title,
        kind: "table",
        visibility: "shared",
        revision: {
          sourceBytes: Buffer.from(tableText(rows)),
          actorId: owner.actor.id,
          valid: true,
          schemaVersion: "1",
          rendererVersion: CONTENT_RENDERER,
        },
        audit: {
          actorId: owner.actor.id,
          action: "table-history.fixture",
          requestId: randomUUID(),
        },
      }),
    );
    return made.document?.id ?? made.id;
  };
  /** A Reader of `documentId` through its own grant (DG-301), with no folder grant. */
  const assetReader = (documentId, who) =>
    w.store.transaction(
      async (tx) => {
        await tx.query(
          "INSERT INTO asset_grants (id,document_id,tenant_id,principal_type,object_id,role) VALUES ($1,$2,$3,'user',$4,'reader')",
          [randomUUID(), documentId, tenantId, who.actor.objectId],
        );
        await tx.query(
          "INSERT INTO asset_access (document_id,tenant_id,version) VALUES ($1,$2,2) ON CONFLICT (document_id) DO UPDATE SET version=asset_access.version+1, updated_at=clock_timestamp()",
          [documentId, tenantId],
        );
      },
      { policyMutation: true },
    );
  const send = (who, method, target, body) => {
    const payload = JSON.stringify(body);
    return call(w.port, target, {
      method,
      headers: w.headers(who, {
        "Content-Type": "application/json",
        "Content-Length": String(Buffer.byteLength(payload)),
      }),
      body: payload,
    });
  };
  const rowsPath = (id) => `/api/v1/tables/${id}/rows`;
  const add = async (who, id, rows) => {
    const res = await send(who, "POST", rowsPath(id), {
      rows: rows.map((cells) => ({ cells })),
    });
    assert.equal(res.status, 201, res.body);
    return res.json.rows.map((row) => row.id);
  };
  const rows = async (who, id) => {
    const res = await w.get(who, rowsPath(id));
    assert.equal(res.status, 200, res.body);
    return new Map(res.json.rows.map((row) => [row.id, row]));
  };
  const patch = async (who, id, rowId, cells) => {
    const version = (await rows(who, id)).get(rowId).version;
    const res = await send(who, "PATCH", rowsPath(id), {
      rows: [{ rowId, version, cells }],
    });
    assert.equal(res.status, 200, res.body);
  };
  const history = (who, id, rowId, query = "") =>
    w.get(who, `/api/v1/tables/${id}/rows/${rowId}/changes${query}`);
  const restore = (who, id, body) =>
    send(who, "POST", `/api/v1/tables/${id}/restore`, body);
  const refused = (res, status, code) => {
    assert.equal(res.status, status, res.body);
    assert.equal(res.json.code, code, res.body);
    assert.equal(res.headers["cache-control"], "no-store");
  };
  const storeOf = async (id) =>
    (
      await w.db.query(
        "SELECT id, change_seq FROM table_stores WHERE document_id=$1",
        [id],
      )
    ).rows[0];
  const log = async (store) =>
    (
      await w.db.query(
        "SELECT seq, row_id, actor, via, before, after, at FROM table_row_changes WHERE store_id=$1 ORDER BY seq",
        [store],
      )
    ).rows;
  const moment = async () =>
    (await w.db.query("SELECT clock_timestamp() AS at")).rows[0].at;

  const plain = await table("Plain", { change: "contributors" });
  const ownRows = await table("Own rows", {
    change: "contributors",
    own: true,
  });
  await assetReader(plain, reader);

  await t.test(
    "a cell changed by one person and restored by another shows both changes",
    async () => {
      const [row] = await add(author, plain, [{ no: "A-1", days: 3 }]);
      await patch(author, plain, row, { no: "A-2" });
      const cell = { scope: "cell", rowId: row, key: "no", seq: 1 };
      const listed = await restore(owner, plain, { ...cell, dryRun: true });
      assert.equal(listed.status, 200, listed.body);
      assert.equal(listed.headers["cache-control"], "no-store");
      assert.deepEqual(listed.json, {
        documentId: plain,
        scope: "cell",
        toSeq: 1,
        basedOn: 2,
        changeSeq: null,
        rows: [
          {
            rowId: row,
            action: "change",
            cells: { no: { now: "A-2", then: "A-1" } },
          },
        ],
        dryRun: true,
      });
      // The list wrote nothing.
      assert.equal((await rows(owner, plain)).get(row).cells.no, "A-2");
      const done = await restore(owner, plain, { ...cell, basedOn: 2 });
      assert.equal(done.status, 200, done.body);
      assert.equal(done.json.changeSeq, 3);
      assert.deepEqual((await rows(owner, plain)).get(row).cells, {
        no: "A-1",
        days: 3,
      });
      // A list made before the restore no longer holds.
      refused(
        await restore(owner, plain, { ...cell, basedOn: 2 }),
        409,
        "cell-changed",
      );

      const seen = await history(reader, plain, row);
      assert.equal(seen.status, 200, seen.body);
      assert.equal(seen.headers["cache-control"], "no-store");
      assert.deepEqual(
        seen.json.changes.map((c) => [
          c.seq,
          c.actor,
          c.via,
          c.kind,
          c.before,
          c.after,
        ]),
        [
          [
            3,
            owner.actor.id,
            "browser",
            "change",
            { no: "A-2" },
            { no: "A-1" },
          ],
          [
            2,
            author.actor.id,
            "browser",
            "change",
            { no: "A-1" },
            { no: "A-2" },
          ],
          [1, author.actor.id, "browser", "add", null, { no: "A-1", days: 3 }],
        ],
      );
      assert.ok(
        seen.json.changes.every((c) => !Number.isNaN(Date.parse(c.at))),
      );
      assert.equal(seen.json.nextBefore, null);
      // Pages, newest first.
      const first = await history(reader, plain, row, "?limit=2");
      assert.deepEqual(
        first.json.changes.map((c) => c.seq),
        [3, 2],
      );
      assert.equal(first.json.nextBefore, 2);
      const next = await history(reader, plain, row, "?before=2&limit=2");
      assert.deepEqual(
        next.json.changes.map((c) => c.seq),
        [1],
      );
      assert.equal(next.json.nextBefore, null);
      // The change log only grew: the restore is a new change.
      const store = await storeOf(plain);
      assert.deepEqual(
        (await log(store.id)).map((c) => Number(c.seq)),
        [1, 2, 3],
      );
      // Before the row existed: nothing to restore it to.
      refused(
        await restore(owner, plain, { scope: "row", rowId: row, seq: 0 }),
        409,
        "conflict",
      );
    },
  );

  await t.test(
    "a table restored to a moment changes exactly the rows changed since, as new changes",
    async () => {
      const doc = await table("Moment", { change: "contributors" });
      const [a, b, c, d] = await add(owner, doc, [
        { no: "a", days: 1 },
        { no: "b", days: 2 },
        { no: "c", days: 3 },
        { no: "d", days: 4 },
      ]);
      const then = await rows(owner, doc);
      const at = (await moment()).toISOString();
      await patch(author, doc, b, { days: 20 });
      const del = await send(author, "DELETE", rowsPath(doc), {
        rows: [{ rowId: c }],
      });
      assert.equal(del.status, 200, del.body);
      const [e] = await add(author, doc, [{ no: "e" }]);
      // Changed and changed back: the same as then.
      await patch(author, doc, d, { no: "X" });
      await patch(author, doc, d, { no: "d" });
      const store = await storeOf(doc);
      const oldLog = await log(store.id);
      const before = await rows(owner, doc);

      const listed = await restore(owner, doc, {
        scope: "table",
        at,
        dryRun: true,
      });
      assert.equal(listed.status, 200, listed.body);
      assert.equal(listed.json.toSeq, 4);
      assert.equal(listed.json.basedOn, Number(store.change_seq));
      const byRow = Object.fromEntries(
        listed.json.rows.map((r) => [r.rowId, r]),
      );
      assert.deepEqual(Object.keys(byRow).sort(), [b, c, e].sort());
      assert.deepEqual(byRow[b], {
        rowId: b,
        action: "change",
        cells: { days: { now: 20, then: 2 } },
      });
      assert.deepEqual(byRow[c], {
        rowId: c,
        action: "add",
        cells: { no: { now: null, then: "c" }, days: { now: null, then: 3 } },
      });
      assert.deepEqual(byRow[e], {
        rowId: e,
        action: "delete",
        cells: { no: { now: "e", then: null } },
      });
      assert.equal(Number((await storeOf(doc)).change_seq), oldLog.length);

      const done = await restore(owner, doc, {
        scope: "table",
        at,
        basedOn: listed.json.basedOn,
      });
      assert.equal(done.status, 200, done.body);
      assert.deepEqual(done.json.rows, listed.json.rows);
      const after = await rows(owner, doc);
      assert.deepEqual([...after.keys()].sort(), [a, b, c, d].sort());
      for (const id of [a, b, c, d]) {
        assert.deepEqual(after.get(id).cells, then.get(id).cells, id);
        assert.equal(after.get(id).position, then.get(id).position, id);
      }
      // Rows not changed since keep their version: not touched.
      assert.equal(after.get(a).version, before.get(a).version);
      assert.equal(after.get(d).version, before.get(d).version);
      // The row deleted since comes back with its id and who added it.
      const back = await w.db.query(
        "SELECT created_by, updated_by FROM table_rows WHERE store_id=$1 AND id=$2",
        [store.id, c],
      );
      assert.deepEqual(back.rows, [
        { created_by: owner.actor.id, updated_by: owner.actor.id },
      ]);
      // Three new changes, by the person who restored; the old ones as they were.
      const newLog = await log(store.id);
      assert.deepEqual(newLog.slice(0, oldLog.length), oldLog);
      assert.equal(newLog.length, oldLog.length + 3);
      assert.equal(done.json.changeSeq, newLog.length);
      assert.ok(
        newLog
          .slice(oldLog.length)
          .every((x) => x.actor === owner.actor.id && x.via === "browser"),
      );
      // Restoring to the same moment again changes nothing.
      const again = await restore(owner, doc, { scope: "table", at });
      assert.equal(again.status, 200, again.body);
      assert.deepEqual(again.json.rows, []);
      assert.equal(again.json.changeSeq, null);
    },
  );

  await t.test(
    "a table restore gives a row deleted since back to who added it, also when the log no longer holds its add",
    async () => {
      const doc = await table("Restore by", { change: "contributors" });
      const [row] = await add(author, doc, [{ no: "RB-1" }]);
      const seq = Number((await storeOf(doc)).change_seq);
      const del = await send(owner, "DELETE", rowsPath(doc), {
        rows: [{ rowId: row }],
      });
      assert.equal(del.status, 200, del.body);
      const store = await storeOf(doc);
      const deleted = (await log(store.id)).at(-1);
      assert.equal(deleted.row_id, row);
      assert.equal(deleted.before["@by"], author.actor.id);
      // Its add is older than the kept days and pruned; the change number
      // is still in reach, since the delete right after it is kept.
      await w.db.query(
        "DELETE FROM table_row_changes WHERE store_id=$1 AND row_id=$2 AND before IS NULL",
        [store.id, row],
      );
      const done = await restore(owner, doc, { scope: "table", seq });
      assert.equal(done.status, 200, done.body);
      assert.deepEqual(
        done.json.rows.map((r) => [r.rowId, r.action]),
        [[row, "add"]],
      );
      const back = await w.db.query(
        "SELECT created_by, updated_by FROM table_rows WHERE store_id=$1 AND id=$2",
        [store.id, row],
      );
      // The author, not the owner who restored the table.
      assert.deepEqual(back.rows, [
        { created_by: author.actor.id, updated_by: owner.actor.id },
      ]);
    },
  );

  await t.test(
    "reading changes needs read access; restoring needs the right to change rows",
    async () => {
      const [row] = await add(owner, plain, [{ no: "R-1" }]);
      refused(await history(stranger, plain, row), 404, "not-found");
      refused(
        await restore(stranger, plain, {
          scope: "table",
          seq: 1,
          dryRun: true,
        }),
        404,
        "not-found",
      );
      assert.equal((await history(reader, plain, row)).status, 200);
      for (const body of [
        { scope: "table", seq: 1, dryRun: true },
        { scope: "row", rowId: row, seq: 1 },
      ])
        refused(await restore(reader, plain, body), 403, "forbidden");
      refused(await history(owner, plain, randomUUID()), 404, "not-found");
    },
  );

  await t.test(
    "rows.own: a contributor restores only rows they added, never the whole table",
    async () => {
      const [theirs] = await add(owner, ownRows, [{ no: "O-1" }]);
      const [mine] = await add(author, ownRows, [{ no: "A-1" }]);
      await patch(author, ownRows, mine, { no: "A-2" });
      await patch(owner, ownRows, theirs, { no: "O-2" });
      refused(
        await restore(author, ownRows, {
          scope: "table",
          seq: 2,
          dryRun: true,
        }),
        403,
        "forbidden",
      );
      refused(
        await restore(author, ownRows, { scope: "row", rowId: theirs, seq: 1 }),
        403,
        "forbidden",
      );
      const done = await restore(author, ownRows, {
        scope: "row",
        rowId: mine,
        seq: 2,
      });
      assert.equal(done.status, 200, done.body);
      assert.equal((await rows(owner, ownRows)).get(mine).cells.no, "A-1");
      assert.equal((await rows(owner, ownRows)).get(theirs).cells.no, "O-2");
    },
  );

  // The store as the move to Public leaves it, the move having come after the first change:
  // whoever opens the document there, its keepers included, gets no private answer of it (DG-590).
  // What somebody sees who reads the draft is in managed-forms.test.mjs.
  const keptBack = (storeId) =>
    w.db.query("UPDATE table_stores SET history_from=1 WHERE id=$1", [storeId]);

  await t.test(
    "a history never shows a private answer one does not see, or a removed column; a restore brings neither back",
    async () => {
      const doc = await table("Answers", { change: "contributors" });
      await assetReader(doc, reader);
      const [open] = await add(owner, doc, [{ no: "open", days: 5 }]);
      const store = await storeOf(doc);
      // No form writes yet: the private answer is put in place as a form
      // would leave it.
      const secret = randomUUID();
      await w.db.query(
        `INSERT INTO table_rows (store_id, id, position, cells, created_by, updated_by, private_answer)
         VALUES ($1, $2, 1000, '{"no":"SECRET-ANSWER","days":999}'::jsonb, $3, $3, true)`,
        [store.id, secret, owner.actor.id],
      );
      const beforeRemoval = Number(store.change_seq);
      // The column goes from the head, then its cells from the rows: the
      // change log keeps each removed cell, the private answer's included.
      const saved = await w.save(
        owner,
        doc,
        tableText({ change: "contributors" }, { days: false }),
      );
      assert.ok(saved, "the head without the column saved");
      const epoch = Number(
        (await w.db.query("SELECT epoch FROM policy_state WHERE singleton"))
          .rows[0].epoch,
      );
      const removed = await removeColumnCells(w.db, {
        storeId: store.id,
        guard: {
          actorId: owner.actor.id,
          epoch,
          credential: {
            kind: "session",
            id: owner.actor.sessionId,
            version: owner.actor.sessionVersion,
          },
        },
        key: "days",
        via: "browser",
      });
      assert.equal(removed.rows, 2);
      const kept = (await log(store.id)).filter((c) => c.row_id === secret);
      assert.deepEqual(
        kept.map((c) => [c.before, c.after]),
        [
          [
            { days: 999, "@private": true, "@person": null },
            { days: null, "@private": true, "@person": null },
          ],
        ],
      );

      const answered = await history(owner, doc, secret);
      assert.equal(answered.status, 200, answered.body);
      for (const text of ['"days"', "999", "@private"])
        assert.ok(!answered.body.includes(text), answered.body);
      const seen = await history(reader, doc, open);
      assert.equal(seen.status, 200, seen.body);
      assert.ok(!seen.body.includes('"days"'), seen.body);
      assert.deepEqual(
        seen.json.changes.map((c) => [c.kind, c.before, c.after]),
        [["add", null, { no: "open" }]],
      );
      await keptBack(store.id);
      for (const who of [owner, reader]) {
        const hidden = await history(who, doc, secret);
        refused(hidden, 404, "not-found");
        assert.ok(!hidden.body.includes("SECRET"), hidden.body);
        assert.ok(!hidden.body.includes("999"), hidden.body);
      }

      // Back to before the removal: nothing a reader may see differs, so
      // nothing changes, and neither the column nor the answer is listed.
      const listed = await restore(owner, doc, {
        scope: "table",
        seq: beforeRemoval,
        dryRun: true,
      });
      assert.equal(listed.status, 200, listed.body);
      assert.deepEqual(listed.json.rows, []);
      assert.ok(!listed.body.includes("SECRET"), listed.body);
      const done = await restore(owner, doc, {
        scope: "table",
        seq: beforeRemoval,
      });
      assert.equal(done.status, 200, done.body);
      assert.equal(done.json.changeSeq, null);
      const now = await w.db.query(
        "SELECT id, cells, private_answer FROM table_rows WHERE store_id=$1 ORDER BY position",
        [store.id],
      );
      assert.deepEqual(
        now.rows.map((r) => [r.id, r.cells, r.private_answer]),
        [
          [open, { no: "open" }, false],
          [secret, { no: "SECRET-ANSWER" }, true],
        ],
      );
      // A cell of the removed column is not a column to restore.
      refused(
        await restore(owner, doc, {
          scope: "cell",
          rowId: open,
          key: "days",
          seq: 1,
        }),
        422,
        "unknown-column",
      );
      refused(
        await restore(owner, doc, { scope: "row", rowId: secret, seq: 1 }),
        404,
        "not-found",
      );
    },
  );

  await t.test("a restore reaches back 90 days and no further", async () => {
    const longAgo = new Date(Date.now() - 91 * 86400000).toISOString();
    refused(
      await restore(owner, plain, {
        scope: "table",
        at: longAgo,
        dryRun: true,
      }),
      409,
      "conflict",
    );
    const future = new Date(Date.now() + 86400000).toISOString();
    refused(
      await restore(owner, plain, { scope: "table", at: future, dryRun: true }),
      400,
      "invalid-request",
    );
    // A state whose next change is older than 90 days is no longer known.
    const doc = await table("Old", { change: "contributors" });
    const [row] = await add(owner, doc, [{ no: "x" }]);
    const store = await storeOf(doc);
    await w.db.query(
      `INSERT INTO table_row_changes (store_id, seq, row_id, actor, via, before, after, at)
         VALUES ($1, 2, $2, $3, 'browser', '{"no":"x"}', '{"no":"y"}', now() - interval '100 days')`,
      [store.id, row, owner.actor.id],
    );
    await w.db.query("UPDATE table_stores SET change_seq=2 WHERE id=$1", [
      store.id,
    ]);
    refused(
      await restore(owner, doc, { scope: "table", seq: 1, dryRun: true }),
      409,
      "conflict",
    );
    // Its changes older than 90 days are not in the history either.
    const seen = await history(owner, doc, row);
    assert.deepEqual(
      seen.json.changes.map((c) => c.seq),
      [1],
    );
  });

  await t.test(
    "a private answer one does not see, deleted since, stays deleted: a table restore never lists or adds it",
    async () => {
      const doc = await table("Gone answers", { change: "contributors" });
      const [open] = await add(owner, doc, [{ no: "open", days: 1 }]);
      const store = await storeOf(doc);
      // No form writes yet: a private answer is added and deleted as a form
      // and its deletion would leave them, each change marked "@private".
      const secret = randomUUID();
      await w.db.query(
        `INSERT INTO table_rows (store_id, id, position, cells, created_by, updated_by, private_answer)
         VALUES ($1, $2, 1000, '{"no":"SECRET-GONE","days":777}'::jsonb, $3, $3, true)`,
        [store.id, secret, owner.actor.id],
      );
      await w.db.query(
        `INSERT INTO table_row_changes (store_id, seq, row_id, actor, via, before, after)
         VALUES ($1, 2, $2, $3, 'form', NULL, '{"no":"SECRET-GONE","days":777,"@position":"1000","@private":true}')`,
        [store.id, secret, owner.actor.id],
      );
      await w.db.query("DELETE FROM table_rows WHERE store_id=$1 AND id=$2", [
        store.id,
        secret,
      ]);
      await w.db.query(
        `INSERT INTO table_row_changes (store_id, seq, row_id, actor, via, before, after)
         VALUES ($1, 3, $2, $3, 'browser', '{"no":"SECRET-GONE","days":777,"@position":"1000","@private":true}', NULL)`,
        [store.id, secret, owner.actor.id],
      );
      await w.db.query("UPDATE table_stores SET change_seq=3 WHERE id=$1", [
        store.id,
      ]);
      await patch(author, doc, open, { days: 2 });
      await keptBack(store.id);

      // Back to change 2, when the answer existed: only the open row changes.
      const listed = await restore(owner, doc, {
        scope: "table",
        seq: 2,
        dryRun: true,
      });
      assert.equal(listed.status, 200, listed.body);
      assert.deepEqual(listed.json.rows, [
        { rowId: open, action: "change", cells: { days: { now: 2, then: 1 } } },
      ]);
      assert.ok(!listed.body.includes("SECRET"), listed.body);
      assert.ok(!listed.body.includes(secret), listed.body);
      const done = await restore(owner, doc, {
        scope: "table",
        seq: 2,
        basedOn: listed.json.basedOn,
      });
      assert.equal(done.status, 200, done.body);
      assert.deepEqual(done.json.rows, listed.json.rows);
      assert.equal(done.json.changeSeq, 5);
      assert.ok(!done.body.includes("SECRET"), done.body);
      const now = await w.db.query(
        "SELECT id, cells, private_answer FROM table_rows WHERE store_id=$1 ORDER BY position",
        [store.id],
      );
      assert.deepEqual(
        now.rows.map((r) => [r.id, r.cells, r.private_answer]),
        [[open, { no: "open", days: 1 }, false]],
      );
      // The one new change is the open row's; nothing was written for the answer.
      const written = (await log(store.id)).slice(4);
      assert.deepEqual(
        written.map((c) => c.row_id),
        [open],
      );
    },
  );

  await t.test(
    "a private answer deleted by the server keeps its mark: a table restore never adds it back for who does not see it (DG-615)",
    async () => {
      const doc = await table("Deleted answers", { change: "contributors" });
      const [open, gone] = await add(owner, doc, [
        { no: "open", days: 1 },
        { no: "gone", days: 2 },
      ]);
      const store = await storeOf(doc);
      // No form writes yet (DG-590): the answer is added by hand, its
      // counters with it, as a form would leave them.
      const secret = randomUUID();
      await w.db.query(
        `INSERT INTO table_rows (store_id, id, position, cells, created_by, updated_by, private_answer)
         VALUES ($1, $2, 1000, '{"no":"SECRET-DELETED","days":888}'::jsonb, $3, $3, true)`,
        [store.id, secret, owner.actor.id],
      );
      await w.db.query(
        `UPDATE table_stores SET row_count=row_count+1,
           bytes=bytes+octet_length('{"no":"SECRET-DELETED","days":888}'::jsonb::text)
         WHERE id=$1`,
        [store.id],
      );
      const epoch = Number(
        (await w.db.query("SELECT epoch FROM policy_state WHERE singleton"))
          .rows[0].epoch,
      );
      const guard = {
        actorId: owner.actor.id,
        epoch,
        credential: {
          kind: "session",
          id: owner.actor.sessionId,
          version: owner.actor.sessionVersion,
        },
      };
      // A caller that may not delete answers skips it as gone.
      const skipped = await deleteRows(w.db, {
        storeId: store.id,
        guard,
        rows: [{ id: secret }],
        via: "browser",
      });
      assert.deepEqual(skipped, { seq: null, deleted: 0 });
      const beforeDeletion = Number((await storeOf(doc)).change_seq);
      const deleted = await deleteRows(w.db, {
        storeId: store.id,
        guard,
        rows: [{ id: gone }, { id: secret }],
        via: "browser",
        answers: answersIn(w.db, store.id),
      });
      assert.equal(deleted.deleted, 2);
      const written = (await log(store.id)).slice(beforeDeletion);
      assert.deepEqual(
        written.map((c) => [c.row_id, c.before?.["@private"], c.after]),
        [
          [gone, undefined, null],
          [secret, true, null],
        ],
      );

      await keptBack(store.id);
      // Back to before the deletion: only the open row comes back.
      const listed = await restore(owner, doc, {
        scope: "table",
        seq: beforeDeletion,
        dryRun: true,
      });
      assert.equal(listed.status, 200, listed.body);
      assert.deepEqual(
        listed.json.rows.map((r) => [r.rowId, r.action]),
        [[gone, "add"]],
      );
      assert.ok(!listed.body.includes("SECRET"), listed.body);
      assert.ok(!listed.body.includes(secret), listed.body);
      const done = await restore(owner, doc, {
        scope: "table",
        seq: beforeDeletion,
        basedOn: listed.json.basedOn,
      });
      assert.equal(done.status, 200, done.body);
      assert.ok(!done.body.includes("SECRET"), done.body);
      const now = await w.db.query(
        "SELECT id FROM table_rows WHERE store_id=$1 ORDER BY position",
        [store.id],
      );
      assert.deepEqual(
        now.rows.map((r) => r.id),
        [open, gone],
      );
      const hidden = await history(owner, doc, secret);
      refused(hidden, 404, "not-found");
      assert.ok(!hidden.body.includes("SECRET"), hidden.body);
    },
  );

  // DG-585 (Restore from the screen): the deleted rows of a table, listed
  // newest delete first, each restored alone by a row restore to the change
  // before its delete.
  const deletedRows = (who, id, query = "") =>
    w.get(who, `/api/v1/tables/${id}/rows/deleted${query}`);
  const remove = async (who, id, rowIds) => {
    const res = await send(who, "DELETE", rowsPath(id), {
      rows: rowIds.map((rowId) => ({ rowId })),
    });
    assert.equal(res.status, 200, res.body);
  };
  const deleteSeqs = async (store) =>
    new Map(
      (await log(store))
        .filter((c) => c.after === null)
        .map((c) => [c.row_id, Number(c.seq)]),
    );

  await t.test(
    "a deleted row is listed with its cells and its delete's change number; a row restore brings it back alone (DG-585)",
    async () => {
      const doc = await table("Deleted rows", { change: "contributors" });
      await assetReader(doc, reader);
      const [keep, gone, back] = await add(author, doc, [
        { no: "k", days: 1 },
        { no: "g", days: 2 },
        { no: "b", days: 3 },
      ]);
      const positions = new Map(
        [...(await rows(owner, doc))].map(([id, row]) => [id, row.position]),
      );
      await remove(author, doc, [gone, back]);
      const store = await storeOf(doc);
      const seqs = await deleteSeqs(store.id);
      const newestFirst = [gone, back].sort(
        (a, b) => seqs.get(b) - seqs.get(a),
      );
      const cellsOf = {
        [gone]: { no: "g", days: 2 },
        [back]: { no: "b", days: 3 },
      };

      // A reader (one asset grant) reads the list: document.read, as a history.
      const listed = await deletedRows(reader, doc);
      assert.equal(listed.status, 200, listed.body);
      assert.equal(listed.headers["cache-control"], "no-store");
      assert.equal(listed.json.documentId, doc);
      assert.equal(listed.json.nextBefore, null);
      assert.deepEqual(
        listed.json.rows.map((r) => [r.rowId, r.seq, r.actor, r.via, r.cells]),
        newestFirst.map((id) => [
          id,
          seqs.get(id),
          author.actor.id,
          "browser",
          cellsOf[id],
        ]),
      );
      for (const r of listed.json.rows) {
        assert.equal(new Date(r.at).toISOString(), r.at);
        assert.deepEqual(Object.keys(r).sort(), [
          "actor",
          "at",
          "cells",
          "rowId",
          "seq",
          "via",
        ]);
        assert.ok(!JSON.stringify(r.cells).includes("@"), JSON.stringify(r));
      }
      // Paged by the delete's change number.
      const first = await deletedRows(reader, doc, "?limit=1");
      assert.deepEqual(
        first.json.rows.map((r) => r.rowId),
        [newestFirst[0]],
      );
      assert.equal(first.json.nextBefore, seqs.get(newestFirst[0]));
      const rest = await deletedRows(
        reader,
        doc,
        `?limit=1&before=${first.json.nextBefore}`,
      );
      assert.deepEqual(
        rest.json.rows.map((r) => r.rowId),
        [newestFirst[1]],
      );
      assert.equal(rest.json.nextBefore, null);
      // Someone who may not read the table: 404, as a history.
      refused(await deletedRows(stranger, doc), 404, "not-found");

      // The list's restore: the row, to the change before its delete.
      const target = { scope: "row", rowId: back, seq: seqs.get(back) - 1 };
      // A reader without row rights: 403, nothing written.
      refused(await restore(reader, doc, target), 403, "forbidden");
      const logged = await log(store.id);
      const dry = await restore(author, doc, { ...target, dryRun: true });
      assert.equal(dry.status, 200, dry.body);
      assert.deepEqual(dry.json.rows, [
        {
          rowId: back,
          action: "add",
          cells: {
            no: { now: null, then: "b" },
            days: { now: null, then: 3 },
          },
        },
      ]);
      assert.equal(dry.json.changeSeq, null);
      assert.equal(dry.json.dryRun, true);
      // The dryRun wrote nothing.
      assert.deepEqual(await log(store.id), logged);
      assert.equal((await rows(owner, doc)).has(back), false);

      const done = await restore(author, doc, {
        ...target,
        basedOn: dry.json.basedOn,
      });
      assert.equal(done.status, 200, done.body);
      assert.deepEqual(done.json.rows, dry.json.rows);
      assert.equal(done.json.changeSeq, Number(store.change_seq) + 1);
      const now = await rows(owner, doc);
      assert.deepEqual(now.get(back).cells, { no: "b", days: 3 });
      assert.equal(now.get(back).position, positions.get(back));
      // Only that row came back; the other stays deleted.
      assert.deepEqual([...now.keys()].sort(), [keep, back].sort());
      const creator = await w.db.query(
        "SELECT created_by FROM table_rows WHERE store_id=$1 AND id=$2",
        [store.id, back],
      );
      assert.equal(creator.rows[0].created_by, author.actor.id);

      // A row back is no longer listed.
      const after = await deletedRows(owner, doc);
      assert.deepEqual(
        after.json.rows.map((r) => r.rowId),
        [gone],
      );
      // A cell of a deleted row, and a deleted row at a change after its
      // delete, are as unknown as a row never seen.
      refused(
        await restore(owner, doc, {
          scope: "cell",
          rowId: gone,
          key: "no",
          seq: seqs.get(gone) - 1,
        }),
        404,
        "not-found",
      );
      refused(
        await restore(owner, doc, {
          scope: "row",
          rowId: gone,
          seq: seqs.get(gone),
          dryRun: true,
        }),
        404,
        "not-found",
      );
      refused(
        await restore(owner, doc, {
          scope: "row",
          rowId: randomUUID(),
          seq: 1,
          dryRun: true,
        }),
        404,
        "not-found",
      );
      // A table with no rows yet has no store: an empty list.
      const empty = await table("No rows yet", { change: "contributors" });
      const none = await deletedRows(owner, empty);
      assert.equal(none.status, 200, none.body);
      assert.deepEqual(none.json, {
        documentId: empty,
        rows: [],
        nextBefore: null,
      });
    },
  );

  await t.test(
    "a deleted private answer one does not see is never listed and its row restore answers as an unknown row (DG-585)",
    async () => {
      const doc = await table("Deleted answers list", {
        change: "contributors",
      });
      const [open] = await add(owner, doc, [{ no: "open", days: 1 }]);
      const store = await storeOf(doc);
      // A private answer deleted by the server (its delete marked "@private").
      const secret = randomUUID();
      await w.db.query(
        `INSERT INTO table_rows (store_id, id, position, cells, created_by, updated_by, private_answer)
         VALUES ($1, $2, 1000, '{"no":"SECRET-LISTED","days":555}'::jsonb, $3, $3, true)`,
        [store.id, secret, owner.actor.id],
      );
      await w.db.query(
        `UPDATE table_stores SET row_count=row_count+1,
           bytes=bytes+octet_length('{"no":"SECRET-LISTED","days":555}'::jsonb::text)
         WHERE id=$1`,
        [store.id],
      );
      const epoch = Number(
        (await w.db.query("SELECT epoch FROM policy_state WHERE singleton"))
          .rows[0].epoch,
      );
      const beforeDeletion = Number((await storeOf(doc)).change_seq);
      const deleted = await deleteRows(w.db, {
        storeId: store.id,
        guard: {
          actorId: owner.actor.id,
          epoch,
          credential: {
            kind: "session",
            id: owner.actor.sessionId,
            version: owner.actor.sessionVersion,
          },
        },
        rows: [{ id: secret }],
        via: "browser",
        answers: answersIn(w.db, store.id),
      });
      assert.equal(deleted.deleted, 1);
      // A private answer whose add alone carries the mark: its delete,
      // written by hand without one, still never lists it. `secret` (its
      // delete marked) is caught by every check; `marked` alone proves the
      // checks that read the whole row's log: the list's SQL mark check and,
      // in a restore, `seen.private`. The restore's later check on what it
      // read (`then` and `privateRows`) is defence in depth behind it.
      const marked = randomUUID();
      const at = Number((await storeOf(doc)).change_seq);
      await w.db.query(
        `INSERT INTO table_row_changes (store_id, seq, row_id, actor, via, before, after)
         VALUES ($1, $2, $3, $4, 'form', NULL, '{"no":"SECRET-MARKED","@position":"2000","@private":true}'),
                ($1, $5, $3, $4, 'browser', '{"no":"SECRET-MARKED","@position":"2000"}', NULL)`,
        [store.id, at + 1, marked, owner.actor.id, at + 2],
      );
      await w.db.query("UPDATE table_stores SET change_seq=$2 WHERE id=$1", [
        store.id,
        at + 2,
      ]);
      // And an ordinary deleted row, listed.
      const [plainGone] = await add(owner, doc, [{ no: "plain", days: 2 }]);
      await remove(owner, doc, [plainGone]);
      // A private answer present now (never deleted): its row restore takes
      // the same path as a row never seen, not only the same answer.
      const present = randomUUID();
      await w.db.query(
        `INSERT INTO table_rows (store_id, id, position, cells, created_by, updated_by, private_answer)
         VALUES ($1, $2, 3000, '{"no":"SECRET-PRESENT","days":444}'::jsonb, $3, $3, true)`,
        [store.id, present, owner.actor.id],
      );
      await w.db.query(
        `UPDATE table_stores SET row_count=row_count+1,
           bytes=bytes+octet_length('{"no":"SECRET-PRESENT","days":444}'::jsonb::text)
         WHERE id=$1`,
        [store.id],
      );

      // Who reads the draft finds both answers among the deleted rows, never the mark.
      const all = await deletedRows(owner, doc);
      assert.deepEqual(
        all.json.rows.map((r) => r.rowId),
        [plainGone, marked, secret],
      );
      assert.ok(!all.body.includes("@private"), all.body);
      await keptBack(store.id);
      const listed = await deletedRows(owner, doc);
      assert.equal(listed.status, 200, listed.body);
      assert.deepEqual(
        listed.json.rows.map((r) => r.rowId),
        [plainGone],
      );
      for (const text of ["SECRET", secret, marked])
        assert.ok(!listed.body.includes(text), listed.body);

      // Its row restore answers exactly as a row never seen: 404, the same
      // body (but its request id), dryRun or not, nothing written.
      const logged = await log(store.id);
      const unknown = await restore(owner, doc, {
        scope: "row",
        rowId: randomUUID(),
        seq: beforeDeletion,
      });
      refused(unknown, 404, "not-found");
      const shape = (res) => ({
        status: res.status,
        ...res.json,
        requestId: undefined,
      });
      for (const [rowId, seq] of [
        [secret, beforeDeletion],
        [marked, at + 1],
        [present, beforeDeletion],
      ])
        for (const dryRun of [true, false]) {
          const res = await restore(owner, doc, {
            scope: "row",
            rowId,
            seq,
            dryRun,
          });
          refused(res, 404, "not-found");
          assert.deepEqual(shape(res), shape(unknown));
          assert.ok(!res.body.includes("SECRET"), res.body);
        }
      assert.deepEqual(await log(store.id), logged);
      const now = await w.db.query(
        "SELECT id FROM table_rows WHERE store_id=$1 ORDER BY position",
        [store.id],
      );
      assert.deepEqual(
        now.rows.map((r) => r.id).sort(),
        [open, present].sort(),
      );
    },
  );

  await t.test(
    "rows.own: a contributor brings back only a deleted row they added (DG-585)",
    async () => {
      const doc = await table("Own deleted", {
        change: "contributors",
        own: true,
      });
      const [theirs] = await add(owner, doc, [{ no: "theirs", days: 1 }]);
      const [mine] = await add(author, doc, [{ no: "mine", days: 2 }]);
      await remove(owner, doc, [theirs]);
      await remove(author, doc, [mine]);
      const store = await storeOf(doc);
      const seqs = await deleteSeqs(store.id);
      // The contributor sees both in the list (reading is not limited).
      const listed = await deletedRows(author, doc);
      assert.deepEqual(
        listed.json.rows.map((r) => r.rowId),
        [mine, theirs],
      );
      const logged = await log(store.id);
      for (const dryRun of [true, false])
        refused(
          await restore(author, doc, {
            scope: "row",
            rowId: theirs,
            seq: seqs.get(theirs) - 1,
            dryRun,
          }),
          403,
          "forbidden",
        );
      assert.deepEqual(await log(store.id), logged);
      assert.equal((await rows(owner, doc)).has(theirs), false);
      const own = await restore(author, doc, {
        scope: "row",
        rowId: mine,
        seq: seqs.get(mine) - 1,
      });
      assert.equal(own.status, 200, own.body);
      assert.deepEqual(
        own.json.rows.map((r) => [r.rowId, r.action]),
        [[mine, "add"]],
      );
      const now = await rows(owner, doc);
      assert.deepEqual(now.get(mine).cells, { no: "mine", days: 2 });
      assert.equal(now.has(theirs), false);
      // The owner brings back anyone's.
      const theirsBack = await restore(owner, doc, {
        scope: "row",
        rowId: theirs,
        seq: seqs.get(theirs) - 1,
      });
      assert.equal(theirsBack.status, 200, theirsBack.body);
      assert.equal((await rows(owner, doc)).has(theirs), true);

      // The row's first add names whose it is, not a restore's add (logged
      // with the restorer as its actor): the owner brings back the
      // contributor's deleted row, the contributor deletes it again and
      // brings it back as theirs, still theirs.
      const [cycled] = await add(author, doc, [{ no: "cycled", days: 3 }]);
      await remove(owner, doc, [cycled]);
      const ownerBack = await restore(owner, doc, {
        scope: "row",
        rowId: cycled,
        seq: (await deleteSeqs(store.id)).get(cycled) - 1,
      });
      assert.equal(ownerBack.status, 200, ownerBack.body);
      await remove(author, doc, [cycled]);
      const cycledBack = await restore(author, doc, {
        scope: "row",
        rowId: cycled,
        seq: (await deleteSeqs(store.id)).get(cycled) - 1,
      });
      assert.equal(cycledBack.status, 200, cycledBack.body);
      const creator = await w.db.query(
        "SELECT created_by FROM table_rows WHERE store_id=$1 AND id=$2",
        [store.id, cycled],
      );
      assert.equal(creator.rows[0].created_by, author.actor.id);

      // A row whose add the log no longer keeps (pruned after the 90 days)
      // has no known first author: under rows.own it is no one's own.
      const aged = randomUUID();
      const at = Number((await storeOf(doc)).change_seq);
      await w.db.query(
        `INSERT INTO table_row_changes (store_id, seq, row_id, actor, via, before, after, at)
         VALUES ($1, $2, $3, $4, 'browser', NULL, '{"no":"aged","@position":"9000"}', now() - interval '100 days'),
                ($1, $5, $3, $4, 'browser', '{"no":"aged","@position":"9000"}', NULL, now())`,
        [store.id, at + 1, aged, author.actor.id, at + 2],
      );
      await w.db.query("UPDATE table_stores SET change_seq=$2 WHERE id=$1", [
        store.id,
        at + 2,
      ]);
      const pruned = await pruneTableChanges({ store: w.store });
      assert.ok(pruned.pruned >= 1, JSON.stringify(pruned));
      assert.deepEqual(
        (await log(store.id))
          .filter((c) => c.row_id === aged)
          .map((c) => Number(c.seq)),
        [at + 2],
      );
      assert.ok(
        (await deletedRows(author, doc)).json.rows.some(
          (r) => r.rowId === aged,
        ),
        "the row is listed",
      );
      const agedLogged = await log(store.id);
      refused(
        await restore(author, doc, {
          scope: "row",
          rowId: aged,
          seq: at + 1,
        }),
        403,
        "forbidden",
      );
      assert.deepEqual(await log(store.id), agedLogged);
      assert.equal((await rows(owner, doc)).has(aged), false);
    },
  );

  await t.test(
    "a delete beyond a restore's reach is not listed; a removed column's cells stay out of the list (DG-585)",
    async () => {
      const doc = await table("Deleted reach", { change: "contributors" });
      const [far] = await add(owner, doc, [{ no: "far", days: 1 }]);
      await remove(owner, doc, [far]);
      const store = await storeOf(doc);
      const farSeq = (await deleteSeqs(store.id)).get(far);
      assert.deepEqual(
        (await deletedRows(owner, doc)).json.rows.map((r) => [
          r.rowId,
          r.cells,
        ]),
        [[far, { no: "far", days: 1 }]],
      );

      // A removed column: its cells, which the delete kept, are not listed.
      const saved = await w.save(
        owner,
        doc,
        tableText({ change: "contributors" }, { days: false }),
      );
      assert.ok(saved, "the head without the column saved");
      const narrowed = await deletedRows(owner, doc);
      assert.equal(narrowed.status, 200, narrowed.body);
      assert.deepEqual(
        narrowed.json.rows.map((r) => [r.rowId, r.cells]),
        [[far, { no: "far" }]],
      );
      assert.ok(!narrowed.body.includes('"days"'), narrowed.body);

      // CHANGES_PER_RESTORE changes later, the change before the delete is
      // out of a restore's reach (429), and the delete is no longer listed.
      await add(
        owner,
        doc,
        Array.from({ length: CHANGES_PER_RESTORE }, (_, i) => ({
          no: `n${i}`,
        })),
      );
      assert.ok(
        Number((await storeOf(doc)).change_seq) - (farSeq - 1) >
          CHANGES_PER_RESTORE,
      );
      const listed = await deletedRows(owner, doc);
      assert.equal(listed.status, 200, listed.body);
      assert.deepEqual(listed.json.rows, []);
      const tooFar = await restore(owner, doc, {
        scope: "row",
        rowId: far,
        seq: farSeq - 1,
        dryRun: true,
      });
      refused(tooFar, 429, "capacity-exceeded");
      assert.equal(tooFar.json.limit, "changesPerRestore");
    },
  );

  await t.test("a copied table leaves private answers behind", async () => {
    const doc = await table("Answers to copy", { change: "contributors" });
    const [open] = await add(owner, doc, [{ no: "open", days: 1 }]);
    const store = await storeOf(doc);
    const secret = randomUUID();
    await w.db.query(
      `INSERT INTO table_rows (store_id, id, position, cells, created_by, updated_by, private_answer)
         VALUES ($1, $2, 1000, '{"no":"SECRET-COPY","days":555}'::jsonb, $3, $3, true)`,
      [store.id, secret, owner.actor.id],
    );
    await w.db.query(
      'UPDATE table_stores SET row_count=row_count + 1, bytes=bytes + octet_length(\'{"no":"SECRET-COPY","days":555}\'::jsonb::text) WHERE id=$1',
      [store.id],
    );
    // Links from the open row: to itself (copied, onto the copy's row) and
    // to the private answer (left behind with it).
    await w.db.query(
      `INSERT INTO table_links (store_id, row_id, column_key, target_store_id, target_row_id)
         VALUES ($1, $2, 'ref', $1, $2), ($1, $2, 'ref', $1, $3)`,
      [store.id, open, secret],
    );
    const target = await table("The copy", { change: "contributors" });
    const { storeId: copy } = await createStore(w.db, {
      tenantId,
      documentId: target,
    });
    assert.deepEqual(
      await copyRows(w.db, {
        fromStoreId: store.id,
        toStoreId: copy,
        actorId: owner.actor.id,
        via: "browser",
      }),
      { rows: 1 },
    );
    const copied = await w.db.query(
      "SELECT cells, private_answer FROM table_rows WHERE store_id=$1",
      [copy],
    );
    assert.deepEqual(
      copied.rows.map((r) => [r.cells, r.private_answer]),
      [[{ no: "open", days: 1 }, false]],
    );
    const copiedLog = await log(copy);
    assert.equal(copiedLog.length, 1);
    assert.ok(!JSON.stringify(copiedLog).includes("SECRET"));
    const counted = await w.db.query(
      "SELECT change_seq, row_count, bytes, (SELECT sum(octet_length(cells::text)) FROM table_rows WHERE store_id=$1) AS measured FROM table_stores WHERE id=$1",
      [copy],
    );
    assert.equal(Number(counted.rows[0].change_seq), 1);
    assert.equal(Number(counted.rows[0].row_count), 1);
    assert.equal(
      Number(counted.rows[0].bytes),
      Number(counted.rows[0].measured),
    );
    // The copy's reader sees the open row only.
    const seen = await rows(owner, target);
    assert.equal(seen.size, 1);
    assert.ok(!seen.has(secret));
    assert.deepEqual([...seen.values()][0].cells, { no: "open", days: 1 });
    assert.ok(!seen.has(open), "the copy's row has its own id");
    // One link copied, from the copy's row to itself; none to the answer.
    const [copiedRow] = [...seen.keys()];
    const links = await w.db.query(
      "SELECT row_id, column_key, target_store_id, target_row_id FROM table_links WHERE store_id=$1",
      [copy],
    );
    assert.deepEqual(
      links.rows.map((r) => [
        r.row_id,
        r.column_key,
        r.target_store_id,
        r.target_row_id,
      ]),
      [[copiedRow, "ref", copy, copiedRow]],
    );
    const toSecret = await w.db.query(
      "SELECT count(*)::int AS n FROM table_links WHERE target_row_id=$1 AND store_id <> $2",
      [secret, store.id],
    );
    assert.equal(toSecret.rows[0].n, 0);
  });

  await t.test(
    "a restore reading more bytes than the operator's limit is 429 bytesPerRestore",
    async () => {
      const doc = await table("Big cells", { change: "contributors" });
      const [row] = await add(owner, doc, [{ no: "a".repeat(3000) }]);
      await patch(owner, doc, row, { no: "b".repeat(3000) });
      const before = await log((await storeOf(doc)).id);
      for (const body of [
        { scope: "row", rowId: row, seq: 1, dryRun: true },
        { scope: "table", seq: 1 },
      ]) {
        const res = await restore(owner, doc, body);
        refused(res, 429, "capacity-exceeded");
        assert.equal(res.json.limit, "bytesPerRestore");
        assert.equal(res.json.max, BYTES_PER_RESTORE);
      }
      // Nothing was written, and the cell is as it was.
      assert.deepEqual(await log((await storeOf(doc)).id), before);
      assert.equal(
        (await rows(owner, doc)).get(row).cells.no,
        "b".repeat(3000),
      );
      // A smaller restore under the limit goes through.
      const [small] = await add(owner, doc, [{ no: "s-1" }]);
      await patch(owner, doc, small, { no: "s-2" });
      const done = await restore(owner, doc, {
        scope: "row",
        rowId: small,
        seq: Number((await storeOf(doc)).change_seq) - 1,
      });
      assert.equal(done.status, 200, done.body);
      assert.equal((await rows(owner, doc)).get(small).cells.no, "s-1");
      // The current cells of the rows a restore touches count too: one small
      // change since on a row holding a big cell is still too much to read.
      const wide = await table("Big row, small change", {
        change: "contributors",
      });
      const [big] = await add(owner, wide, [{ no: "c".repeat(7000) }]);
      await patch(owner, wide, big, { days: 2 });
      const wideBefore = await log((await storeOf(wide)).id);
      const changedSince = wideBefore.slice(1);
      assert.equal(changedSince.length, 1);
      assert.ok(
        JSON.stringify(changedSince).length < BYTES_PER_RESTORE / 10,
        "the change since is small",
      );
      const res = await restore(owner, wide, { scope: "table", seq: 1 });
      refused(res, 429, "capacity-exceeded");
      assert.equal(res.json.limit, "bytesPerRestore");
      assert.deepEqual(await log((await storeOf(wide)).id), wideBefore);
      assert.equal((await rows(owner, wide)).get(big).cells.days, 2);
    },
  );

  await t.test(
    "a moment is found among the last changes the limit allows; more than that is 429 changesPerRestore",
    async () => {
      const doc = await table("Busy", { change: "contributors" });
      const [row] = await add(owner, doc, [{ no: "v1" }]);
      const store = await storeOf(doc);
      const changes = async (from, to) =>
        w.db.query(
          `INSERT INTO table_row_changes (store_id, seq, row_id, actor, via, before, after)
           SELECT $1, n, $2, $3, 'browser', jsonb_build_object('no', 'v' || (n - 1)), jsonb_build_object('no', 'v' || n)
             FROM generate_series($4::int, $5::int) AS n`,
          [store.id, row, owner.actor.id, from, to],
        );
      // To the microsecond: a moment cut to the millisecond can fall before
      // a change made in that same millisecond.
      const exact = async () =>
        (
          await w.db.query(
            `SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at`,
          )
        ).rows[0].at;
      const at = await exact();
      await changes(2, 3);
      const atThree = await exact();
      const last = CHANGES_PER_RESTORE + 2;
      await changes(4, last);
      await w.db.query(
        "UPDATE table_rows SET cells=jsonb_build_object('no', 'v' || $3::int) WHERE store_id=$1 AND id=$2",
        [store.id, row, last],
      );
      await w.db.query("UPDATE table_stores SET change_seq=$2 WHERE id=$1", [
        store.id,
        last,
      ]);
      // After change 3: 29 changes since, within the limit of 30. Change 4,
      // the first after that moment, is the second change the search reads.
      const listed = await restore(owner, doc, {
        scope: "table",
        at: atThree,
        dryRun: true,
      });
      assert.equal(listed.status, 200, listed.body);
      assert.equal(listed.json.toSeq, 3);
      assert.deepEqual(listed.json.rows, [
        {
          rowId: row,
          action: "change",
          cells: { no: { now: `v${last}`, then: "v3" } },
        },
      ]);
      // After change 1: 31 changes since, one more than the limit.
      for (const body of [
        { scope: "table", at, dryRun: true },
        { scope: "table", seq: 1, dryRun: true },
      ]) {
        const res = await restore(owner, doc, body);
        refused(res, 429, "capacity-exceeded");
        assert.equal(res.json.limit, "changesPerRestore");
        assert.equal(res.json.max, CHANGES_PER_RESTORE);
      }
    },
  );

  // DG-615 (RS-45 contract, section 4.4): erasure, built and switched off
  // (owner decision 2026-12-19). No route reaches it yet; these call the
  // row store's eraseRows as a route would, with the setting's value.
  const guardFor = async (who) => ({
    actorId: who.actor.id,
    epoch: Number(
      (await w.db.query("SELECT epoch FROM policy_state WHERE singleton"))
        .rows[0].epoch,
    ),
    credential: {
      kind: "session",
      id: who.actor.sessionId,
      version: who.actor.sessionVersion,
    },
  });
  const addSecret = async (storeId, text) => {
    const id = randomUUID();
    const cells = JSON.stringify({ no: text, days: 777 });
    await w.db.query(
      `INSERT INTO table_rows (store_id, id, position, cells, created_by, updated_by, private_answer)
         VALUES ($1, $2, 1000, $3::jsonb, $4, $4, true)`,
      [storeId, id, cells, owner.actor.id],
    );
    await w.db.query(
      "UPDATE table_stores SET row_count=row_count+1, bytes=bytes+octet_length($2::jsonb::text) WHERE id=$1",
      [storeId, cells],
    );
    return id;
  };
  const link = (storeId, rowId, targetStore, targetRow) =>
    w.db.query(
      `INSERT INTO table_links (store_id, row_id, column_key, target_store_id, target_row_id)
         VALUES ($1, $2, 'ref', $3, $4)`,
      [storeId, rowId, targetStore, targetRow],
    );
  // Everything an erasure could touch, for the stores named.
  const erasable = async (stores) => {
    const q = async (sql) =>
      (await w.db.query(sql, [stores])).rows.map((r) => JSON.stringify(r));
    return {
      rows: await q(
        "SELECT store_id, id, cells, private_answer FROM table_rows WHERE store_id = ANY($1::uuid[]) ORDER BY store_id, id",
      ),
      changes: await q(
        "SELECT store_id, seq, row_id FROM table_row_changes WHERE store_id = ANY($1::uuid[]) ORDER BY store_id, seq",
      ),
      links: await q(
        "SELECT store_id, row_id, target_store_id, target_row_id FROM table_links WHERE store_id = ANY($1::uuid[]) OR target_store_id = ANY($1::uuid[]) ORDER BY 1, 2, 3, 4",
      ),
      receipts: await q(
        "SELECT store_id, row_id FROM table_erasures WHERE store_id = ANY($1::uuid[]) ORDER BY 1, 2",
      ),
      counters: await q(
        "SELECT id, row_count, bytes, change_seq FROM table_stores WHERE id = ANY($1::uuid[]) ORDER BY id",
      ),
    };
  };
  const isErasureOff = (error) =>
    error instanceof tableRows.TableRowsError && error.code === "erasure-off";

  await t.test(
    "while erasure is switched off nothing is deleted, by default or with any value but on (DG-615)",
    async () => {
      const doc = await table("Erasure off", { change: "contributors" });
      const [row] = await add(owner, doc, [{ no: "KEEP-ME", days: 1 }]);
      await patch(owner, doc, row, { days: 2 });
      const store = (await storeOf(doc)).id;
      const secret = await addSecret(store, "SECRET-KEPT");
      await link(store, row, store, secret);
      const before = await erasable([store]);
      assert.equal(before.rows.length, 2);
      assert.ok(before.changes.length >= 2);
      assert.equal(before.links.length, 1);
      // The server's own setting, unset, is off.
      assert.equal(
        loadManagedConfig({}, { requireDist: false }).services.tableErasure,
        undefined,
      );
      const guard = await guardFor(owner);
      for (const enabled of [undefined, false, "on", "off", 1])
        await assert.rejects(
          tableRows.eraseRows(w.db, {
            storeId: store,
            guard,
            rows: [{ id: row }, { id: secret }],
            ...(enabled === undefined ? {} : { enabled }),
          }),
          isErasureOff,
          String(enabled),
        );
      assert.deepEqual(await erasable([store]), before);
    },
  );

  await t.test(
    "switched on, an erasure removes the rows, private answer, changes and links both ways and keeps a receipt without content (DG-615)",
    async () => {
      const doc = await table("Erasure on", { change: "contributors" });
      const other = await table("Erasure neighbour", {
        change: "contributors",
      });
      const [gone, kept] = await add(owner, doc, [
        { no: "ERASE-ME", days: 1 },
        { no: "STAYS", days: 2 },
      ]);
      const afterAdd = Number((await storeOf(doc)).change_seq);
      const addedAt = (await moment()).toISOString();
      await patch(owner, doc, gone, { no: "ERASE-ME-TOO" });
      const [neighbour] = await add(owner, other, [{ no: "N", days: 3 }]);
      const store = (await storeOf(doc)).id;
      const otherStore = (await storeOf(other)).id;
      const secret = await addSecret(store, "SECRET-ERASED");
      // Links out of the erased row, into it from its own table and from
      // another table, and into the private answer.
      await link(store, gone, store, kept);
      await link(store, kept, store, gone);
      await link(otherStore, neighbour, store, gone);
      await link(store, kept, store, secret);
      const keptLink = await link(store, kept, otherStore, neighbour);
      assert.equal(keptLink.rowCount, 1);
      const otherBefore = await erasable([otherStore]);

      const guard = await guardFor(owner);
      const done = await tableRows.eraseRows(w.db, {
        storeId: store,
        guard,
        rows: [{ id: gone }, { id: secret }],
        enabled: true,
      });
      assert.deepEqual(done, { erased: 2 });

      const now = await erasable([store]);
      const erased = [gone, secret];
      for (const part of ["rows", "changes", "links"])
        for (const id of erased)
          assert.ok(
            !now[part].some((r) => r.includes(id)),
            `${part} still name ${id}`,
          );
      assert.deepEqual(
        now.rows.map((r) => JSON.parse(r).id),
        [kept],
      );
      // Only the kept row's own link to the neighbour stays.
      assert.deepEqual(
        now.links.map((r) => JSON.parse(r)),
        [
          {
            store_id: store,
            row_id: kept,
            target_store_id: otherStore,
            target_row_id: neighbour,
          },
        ],
      );
      // The neighbour table lost only its link into the erased row.
      assert.deepEqual((await erasable([otherStore])).rows, otherBefore.rows);
      // The counters match what is left.
      const counters = (
        await w.db.query(
          "SELECT row_count, bytes, (SELECT COALESCE(sum(octet_length(cells::text)), 0) FROM table_rows WHERE store_id=$1)::bigint AS actual FROM table_stores WHERE id=$1",
          [store],
        )
      ).rows[0];
      assert.equal(Number(counters.row_count), 1);
      assert.equal(Number(counters.bytes), Number(counters.actual));
      // One receipt per erased row: who and when, no content.
      const receipts = (
        await w.db.query(
          "SELECT * FROM table_erasures WHERE store_id=$1 ORDER BY row_id",
          [store],
        )
      ).rows;
      assert.deepEqual(
        receipts.map((r) => r.row_id).sort(),
        [...erased].sort(),
      );
      for (const receipt of receipts) {
        assert.deepEqual(Object.keys(receipt).sort(), [
          "actor",
          "at",
          "row_id",
          "store_id",
          "tenant_id",
        ]);
        assert.equal(receipt.actor, owner.actor.id);
      }
      assert.ok(!JSON.stringify(receipts).includes("ERASE-ME"));
      assert.ok(!JSON.stringify(receipts).includes("SECRET"));
      // A receipt is never changed or removed.
      await assert.rejects(
        w.db.query("DELETE FROM table_erasures WHERE store_id=$1", [store]),
      );

      // No restore and no history brings the erased row back. To the
      // moment before, the restore lists nothing of it; to the change
      // number before its erased changes, it is refused as too old (the
      // gap reads like the end of the kept days: fail closed).
      const back = await restore(owner, doc, {
        scope: "table",
        seq: afterAdd,
        dryRun: true,
      });
      refused(back, 409, "conflict");
      for (const id of erased) assert.ok(!back.body.includes(id), id);
      const listed = await restore(owner, doc, {
        scope: "table",
        at: addedAt,
        dryRun: true,
      });
      assert.equal(listed.status, 200, listed.body);
      for (const id of erased) assert.ok(!listed.body.includes(id), id);
      assert.ok(!listed.body.includes("ERASE-ME"), listed.body);
      assert.ok(!listed.body.includes("SECRET"), listed.body);
      refused(await history(owner, doc, gone), 404, "not-found");
      refused(await history(owner, doc, secret), 404, "not-found");

      // Erasing again erases nothing and writes no second receipt.
      const again = await tableRows.eraseRows(w.db, {
        storeId: store,
        guard,
        rows: [{ id: gone }, { id: secret }],
        enabled: true,
      });
      assert.deepEqual(again, { erased: 0 });
      assert.equal(
        (
          await w.db.query(
            "SELECT count(*)::int AS n FROM table_erasures WHERE store_id=$1",
            [store],
          )
        ).rows[0].n,
        2,
      );
    },
  );

  await t.test(
    "an erasure the guard refuses erases nothing, and the function names no person of another workspace (DG-615)",
    async () => {
      const doc = await table("Erasure refused", { change: "contributors" });
      const [row] = await add(owner, doc, [{ no: "GUARDED", days: 1 }]);
      const store = (await storeOf(doc)).id;
      const secret = await addSecret(store, "SECRET-GUARDED");
      await link(store, row, store, secret);
      const before = await erasable([store]);
      const guard = await guardFor(owner);
      // A session version that is no longer current: the guard refuses the
      // whole statement before the function runs.
      await assert.rejects(
        tableRows.eraseRows(w.db, {
          storeId: store,
          guard: {
            ...guard,
            credential: {
              ...guard.credential,
              version: String(BigInt(guard.credential.version) + 1000n),
            },
          },
          rows: [{ id: row }, { id: secret }],
          enabled: true,
        }),
        (error) =>
          error instanceof tableRows.TableRowsError &&
          error.code === "credential-revoked",
      );
      assert.deepEqual(await erasable([store]), before);
      // Called directly, the function refuses a person of another
      // workspace (a real one: subjects has no tenant foreign key), so no
      // receipt can name one.
      const foreign = randomUUID();
      await w.db.query(
        "INSERT INTO subjects (id, tenant_id, object_id, display_name) VALUES ($1, $2, $3, 'Other workspace')",
        [foreign, randomUUID(), randomUUID()],
      );
      await assert.rejects(
        w.db.query("SELECT public.erase_table_rows($1, $2::uuid[], $3)", [
          store,
          [row],
          foreign,
        ]),
        (error) => error.code === "22023",
      );
      // Nor a person who does not exist.
      await assert.rejects(
        w.db.query("SELECT public.erase_table_rows($1, $2::uuid[], $3)", [
          store,
          [row],
          randomUUID(),
        ]),
        (error) => error.code === "22023",
      );
      assert.deepEqual(await erasable([store]), before);
    },
  );

  await t.test(
    "an erasure limited to own rows erases nothing when one named row is someone else's (DG-615)",
    async () => {
      const doc = await table("Erasure own", { change: "contributors" });
      const [theirs] = await add(owner, doc, [{ no: "OWNER-ROW", days: 1 }]);
      const [mine] = await add(author, doc, [{ no: "AUTHOR-ROW", days: 2 }]);
      const store = (await storeOf(doc)).id;
      const before = await erasable([store]);
      const guard = await guardFor(author);
      await assert.rejects(
        tableRows.eraseRows(w.db, {
          storeId: store,
          guard,
          rows: [{ id: mine }, { id: theirs }],
          enabled: true,
          ownOnly: true,
        }),
        (error) =>
          error instanceof tableRows.TableRowsError &&
          error.code === "not-own-row" &&
          error.details.rows === 1,
      );
      assert.deepEqual(await erasable([store]), before);
      const own = await tableRows.eraseRows(w.db, {
        storeId: store,
        guard,
        rows: [{ id: mine }],
        enabled: true,
        ownOnly: true,
      });
      assert.deepEqual(own, { erased: 1 });
      assert.deepEqual(
        (await erasable([store])).rows.map((r) => JSON.parse(r).id),
        [theirs],
      );
    },
  );
  await t.test(
    "an erasure removes the erased rows' comments, replies, pictures and picture bytes, and a reapply removes restored ones (DG-615)",
    async () => {
      const doc = await table("Erasure comments", { change: "contributors" });
      const other = await table("Erasure comments elsewhere", {
        change: "contributors",
      });
      const [gone, kept] = await add(owner, doc, [
        { no: "TALKED-ABOUT", days: 1 },
        { no: "STAYS", days: 2 },
      ]);
      // The other table's store exists once it holds a row.
      await add(owner, other, [{ no: "ELSEWHERE", days: 3 }]);
      const store = (await storeOf(doc)).id;
      const otherStore = (await storeOf(other)).id;
      // A row of another table with the same id: its comments are not the
      // erased row's (the match is the table's own document).
      const twinCells = JSON.stringify({ no: "TWIN", days: 4 });
      await w.db.query(
        `INSERT INTO table_rows (store_id, id, position, cells, created_by, updated_by)
           VALUES ($1, $2, 1000, $3::jsonb, $4, $4)`,
        [otherStore, gone, twinCells, owner.actor.id],
      );
      await w.db.query(
        "UPDATE table_stores SET row_count=row_count+1, bytes=bytes+octet_length($2::jsonb::text) WHERE id=$1",
        [otherStore, twinCells],
      );
      const commentOn = async (who, documentId, rowId, body) => {
        const res = await send(
          who,
          "POST",
          `/api/v1/documents/${documentId}/comments`,
          { anchor: { kind: "row", rowId }, body },
        );
        assert.equal(res.status, 201, res.body);
        return res.json.thread.id;
      };
      const reply = async (who, threadId, body, pictureId) => {
        const res = await send(
          who,
          "POST",
          `/api/v1/comments/${threadId}/entries`,
          {
            body,
            ...(pictureId ? { pictureId } : {}),
          },
        );
        assert.equal(res.status, 201, res.body);
      };
      const upload = async (who, documentId, bytes) => {
        const res = await call(
          w.port,
          `/api/v1/documents/${documentId}/comment-pictures`,
          {
            method: "POST",
            headers: w.headers(who, {
              "Content-Type": "image/png",
              "Content-Length": String(bytes.length),
            }),
            body: bytes,
          },
        );
        assert.equal(res.status, 201, res.body);
        return res.json.pictureId;
      };

      const talk = await commentOn(owner, doc, gone, "ROW-SECRET-TALK");
      const erasedPicture = await upload(author, doc, png("erased"));
      await reply(author, talk, "ROW-SECRET-REPLY", erasedPicture);
      // A second picture on the erased row that something else also holds:
      // the comment's link to it goes, the asset and its bytes stay.
      const sharedPicture = await upload(author, doc, png("shared"));
      await reply(author, talk, "ROW-SECRET-SHARED", sharedPicture);
      // Filed in the document's media library: a second holder (revision
      // manifests are sealed, so the library is the holder a test can add).
      await w.db.query(
        `INSERT INTO document_media_items (id, document_id, asset_id, kind, name, created_by)
         SELECT gen_random_uuid(), d.id, $2, 'picture', 'Shared picture', d.owner_id
           FROM documents d WHERE d.id=$1`,
        [doc, sharedPicture],
      );
      const keptTalk = await commentOn(owner, doc, kept, "KEPT-TALK");
      const twinTalk = await commentOn(owner, other, gone, "TWIN-TALK");

      const count = async (sql, params) =>
        (await w.db.query(sql, params)).rows[0].n;
      const threadsOn = (ids) =>
        count(
          "SELECT count(*)::int AS n FROM comment_threads WHERE id = ANY($1::uuid[])",
          [ids],
        );
      const left = async () => ({
        entries: await count(
          "SELECT count(*)::int AS n FROM comment_entries WHERE thread_id=$1",
          [talk],
        ),
        participants: await count(
          "SELECT count(*)::int AS n FROM comment_participants WHERE thread_id=$1",
          [talk],
        ),
        notifications: await count(
          "SELECT count(*)::int AS n FROM notification_entries WHERE thread_id=$1",
          [talk],
        ),
        pictures: await count(
          "SELECT count(*)::int AS n FROM comment_pictures WHERE asset_id = ANY($1::uuid[])",
          [[erasedPicture, sharedPicture]],
        ),
        erasedAsset: await count(
          "SELECT count(*)::int AS n FROM asset_objects WHERE id=$1",
          [erasedPicture],
        ),
        erasedBytes: await count(
          "SELECT count(*)::int AS n FROM asset_bytes b JOIN asset_objects a ON a.object_key=b.object_key WHERE a.id=$1",
          [erasedPicture],
        ),
        sharedBytes: await count(
          "SELECT count(*)::int AS n FROM asset_bytes b JOIN asset_objects a ON a.object_key=b.object_key WHERE a.id=$1",
          [sharedPicture],
        ),
      });
      const before = await left();
      assert.equal(before.entries, 3);
      assert.ok(before.participants >= 2, JSON.stringify(before));
      assert.ok(before.notifications >= 1, JSON.stringify(before));
      assert.equal(before.pictures, 2);
      assert.equal(before.erasedBytes, 1);
      assert.equal(before.sharedBytes, 1);
      const erasedKey = (
        await w.db.query("SELECT object_key FROM asset_objects WHERE id=$1", [
          erasedPicture,
        ])
      ).rows[0].object_key;

      // What a backup restore would bring back, taken before the erasure.
      const snapshot = {};
      for (const [name, sql, params] of [
        [
          "asset_objects",
          "SELECT to_jsonb(x) AS r FROM asset_objects x WHERE id = ANY($1::uuid[])",
          [[erasedPicture]],
        ],
        [
          "asset_bytes",
          "SELECT to_jsonb(x) AS r FROM asset_bytes x WHERE object_key=$1",
          [erasedKey],
        ],
        [
          "comment_pictures",
          "SELECT to_jsonb(x) AS r FROM comment_pictures x WHERE asset_id = ANY($1::uuid[])",
          [[erasedPicture, sharedPicture]],
        ],
        [
          "comment_threads",
          "SELECT to_jsonb(x) AS r FROM comment_threads x WHERE id=$1",
          [talk],
        ],
        [
          "comment_entries",
          "SELECT to_jsonb(x) AS r FROM comment_entries x WHERE thread_id=$1",
          [talk],
        ],
        [
          "comment_participants",
          "SELECT to_jsonb(x) AS r FROM comment_participants x WHERE thread_id=$1",
          [talk],
        ],
      ])
        snapshot[name] = (await w.db.query(sql, params)).rows.map((r) => r.r);

      // Outside an erasure nobody removes picture bytes, not even with the
      // setting an erasure uses (no receipt of this transaction).
      await assert.rejects(
        w.db.query("DELETE FROM asset_bytes WHERE object_key=$1", [erasedKey]),
        (error) => error.code === "23514",
      );
      await w.db.query("BEGIN");
      try {
        await w.db.query("SELECT set_config('atlas.erasure_run', $1, true)", [
          randomUUID(),
        ]);
        await assert.rejects(
          w.db.query("DELETE FROM asset_bytes WHERE object_key=$1", [
            erasedKey,
          ]),
          (error) => error.code === "23514",
        );
      } finally {
        await w.db.query("ROLLBACK");
      }

      const guard = await guardFor(owner);
      const done = await tableRows.eraseRows(w.db, {
        storeId: store,
        guard,
        rows: [{ id: gone }],
        enabled: true,
      });
      assert.deepEqual(done, { erased: 1 });

      const after = await left();
      assert.deepEqual(after, {
        entries: 0,
        participants: 0,
        notifications: 0,
        pictures: 0,
        erasedAsset: 0,
        erasedBytes: 0,
        sharedBytes: 1,
      });
      assert.equal(await threadsOn([talk]), 0);
      // The kept row's comment and the twin row's comment in another table stay.
      assert.equal(await threadsOn([keptTalk, twinTalk]), 2);
      const texts = (
        await w.db.query(
          "SELECT body FROM comment_entries WHERE thread_id = ANY($1::uuid[]) ORDER BY body",
          [[keptTalk, twinTalk]],
        )
      ).rows.map((r) => r.body);
      assert.deepEqual(texts, ["KEPT-TALK", "TWIN-TALK"]);
      assert.equal(
        await count(
          "SELECT count(*)::int AS n FROM comment_entries WHERE body LIKE 'ROW-SECRET%'",
          [],
        ),
        0,
      );
      // One run receipt: ids and a count, no content and no thread count.
      const runs = (
        await w.db.query("SELECT * FROM table_erasure_runs WHERE store_id=$1", [
          store,
        ])
      ).rows;
      assert.equal(runs.length, 1);
      assert.deepEqual(Object.keys(runs[0]).sort(), [
        "created_at",
        "creation_xid",
        "id",
        "pictures",
        "store_id",
        "tenant_id",
      ]);
      assert.equal(runs[0].pictures, 1);
      assert.ok(!JSON.stringify(runs).includes("ROW-SECRET"));
      await assert.rejects(
        w.db.query("DELETE FROM table_erasure_runs WHERE store_id=$1", [store]),
      );
      // A receipt of an earlier transaction unlocks nothing.
      await w.db.query("BEGIN");
      try {
        await w.db.query("SELECT set_config('atlas.erasure_run', $1, true)", [
          runs[0].id,
        ]);
        await assert.rejects(
          w.db.query(
            "DELETE FROM asset_bytes b USING asset_objects a WHERE a.object_key=b.object_key AND a.id=$1",
            [sharedPicture],
          ),
          (error) => error.code === "23514",
        );
      } finally {
        await w.db.query("ROLLBACK");
      }

      // A backup restore brings the thread and its picture back; the
      // reapply after it erases them again, and a second run finds nothing.
      for (const name of [
        "asset_objects",
        "asset_bytes",
        "comment_pictures",
        "comment_threads",
        "comment_entries",
        "comment_participants",
      ])
        for (const row of snapshot[name])
          await w.db.query(
            `INSERT INTO ${name} SELECT * FROM jsonb_populate_record(NULL::${name}, $1::jsonb)`,
            [JSON.stringify(row)],
          );
      assert.equal(await threadsOn([talk]), 1);
      assert.equal((await left()).erasedBytes, 1);
      const reapply = async () =>
        (
          await w.db.query(
            "SELECT public.reapply_table_erasures($1::uuid)::int AS erased",
            [tenantId],
          )
        ).rows[0].erased;
      assert.equal(await reapply(), 1);
      assert.deepEqual(await left(), after);
      assert.equal(await threadsOn([talk]), 0);
      assert.equal(await threadsOn([keptTalk, twinTalk]), 2);
      assert.equal(
        await count(
          "SELECT count(*)::int AS n FROM table_erasure_runs WHERE store_id=$1",
          [store],
        ),
        2,
      );
      assert.equal(await reapply(), 0);
      assert.equal(await threadsOn([keptTalk, twinTalk]), 2);
    },
  );
  // Revert note: without `st.source_store_id` in the two receipt checks of
  // reapply_table_erasures (migration 180) both calls answer 0 and the erased
  // rows stay in the copies.
  await t.test(
    "a reapply takes erased rows out of a copy that came back later, also when its table is gone (DG-593)",
    async () => {
      const doc = await table("Erased behind a copy", {
        change: "contributors",
      });
      const page = await table("Shows a copy", { change: "contributors" });
      const [gone, kept] = await add(owner, doc, [
        { no: "ERASED", days: 1 },
        { no: "KEPT", days: 2 },
      ]);
      const store = (await storeOf(doc)).id;
      const taken = (
        await w.db.query(
          "SELECT id, position::text, cells::text FROM table_rows WHERE store_id=$1 ORDER BY position",
          [store],
        )
      ).rows;
      const reapply = async () =>
        (
          await w.db.query(
            "SELECT public.reapply_table_erasures($1::uuid)::int AS erased",
            [tenantId],
          )
        ).rows[0].erased;
      const bringBack = async (from) => {
        const id = randomUUID();
        await w.db.query(
          `INSERT INTO table_stores(id, tenant_id, kind, shown_in, source_store_id, proposal_id, shown_columns, row_count, bytes, tail)
           SELECT $1, $2, 'source', $3, $4, $5, '{"columns":["no","days"]}'::jsonb, count(*), sum(octet_length(r.cells::jsonb::text)), max(r.position::numeric)
             FROM jsonb_to_recordset($6::jsonb) AS r(position text, cells text)`,
          [id, tenantId, page, from, randomUUID(), JSON.stringify(taken)],
        );
        await w.db.query(
          `INSERT INTO table_rows(store_id, id, position, cells, created_by, updated_by)
           SELECT $1, r.id, r.position::numeric, r.cells::jsonb, $2, $2
             FROM jsonb_to_recordset($3::jsonb) AS r(id uuid, position text, cells text)`,
          [id, owner.actor.id, JSON.stringify(taken)],
        );
        return id;
      };
      const holds = async (id) =>
        (
          await w.db.query(
            `SELECT s.row_count::int AS counted, s.bytes::int AS bytes,
                    (SELECT array_agg(r.id::text) FROM table_rows r WHERE r.store_id=s.id) AS rows,
                    (SELECT sum(octet_length(r.cells::text))::int FROM table_rows r WHERE r.store_id=s.id) AS size
               FROM table_stores s WHERE s.id=$1`,
            [id],
          )
        ).rows[0];
      const onlyKept = async (id) => {
        const now = await holds(id);
        assert.deepEqual([now.rows, now.counted], [[kept], 1]);
        assert.equal(now.bytes, now.size);
      };

      assert.deepEqual(
        await tableRows.eraseRows(w.db, {
          storeId: store,
          guard: await guardFor(owner),
          rows: [{ id: gone }],
          enabled: true,
        }),
        { erased: 1 },
      );
      const first = await bringBack(store);
      assert.equal(await reapply(), 1);
      await onlyKept(first);
      assert.equal(await reapply(), 0);

      // The table was removed for good, and its receipt arrives after the copy.
      const purged = randomUUID();
      const second = await bringBack(purged);
      assert.equal(await reapply(), 0);
      assert.equal((await holds(second)).counted, 2);
      assert.equal(
        (
          await w.db.query(
            "SELECT public.restore_table_erasures($1::uuid, $2::jsonb)::int AS n",
            [
              tenantId,
              JSON.stringify([
                {
                  store: purged,
                  row: gone,
                  actor: owner.actor.id,
                  at: new Date(Date.now() - 60_000).toISOString(),
                },
              ]),
            ],
          )
        ).rows[0].n,
        1,
      );
      assert.equal(await reapply(), 1);
      await onlyKept(second);
      assert.equal(await reapply(), 0);
      await w.db.query("SELECT public.drop_table_copies($1::uuid[])", [
        [first, second],
      ]);
    },
  );
  // The undelete of rows by id (API contract 1.145.0, a placeholder).
  // Revert notes: without the route every call below is 404 and the first
  // subtest fails on its 200; without the same ids (a re-create) the comment
  // and history checks fail; with the rights after the reasons or the limits
  // (the order the pre-review caught) the reader's call answers 429 and the
  // own-only call 409 with reasons, and the last two subtests fail.
  const undelete = (who, id, body) =>
    send(who, "POST", `${rowsPath(id)}/undelete`, body);
  // `remove` (a DELETE of rows by id) is the helper above, at the deleted-rows list.

  await t.test(
    "undelete brings deleted rows back with the same ids, cells and places; a comment and the history stay attached; a second undelete is refused live",
    async () => {
      const doc = await table("Undelete", { change: "contributors" });
      const [a, b, c] = await add(author, doc, [
        { no: "U-1", days: 1 },
        { no: "U-2", days: 2 },
        { no: "U-3", days: 3 },
      ]);
      await patch(author, doc, b, { days: 20 });
      const talk = await send(
        author,
        "POST",
        `/api/v1/documents/${doc}/comments`,
        { anchor: { kind: "row", rowId: b }, body: "UNDELETE-TALK" },
      );
      assert.equal(talk.status, 201, talk.body);
      const threadId = talk.json.thread.id;
      const then = await rows(owner, doc);
      await remove(author, doc, [a, b]);
      assert.deepEqual([...(await rows(owner, doc)).keys()], [c]);
      const store = await storeOf(doc);

      // A dry run checks and writes nothing.
      const dry = await undelete(author, doc, { ids: [b, a], dryRun: true });
      assert.equal(dry.status, 200, dry.body);
      assert.equal(dry.json.dryRun, true);
      assert.equal(dry.json.changeSeq, null);
      assert.deepEqual(
        dry.json.rows.map((row) => row.rowId),
        [b, a],
      );
      assert.deepEqual([...(await rows(owner, doc)).keys()], [c]);
      assert.equal((await storeOf(doc)).change_seq, store.change_seq);

      const done = await undelete(author, doc, { ids: [b, a] });
      assert.equal(done.status, 200, done.body);
      assert.equal(done.headers["cache-control"], "no-store");
      assert.equal(done.json.documentId, doc);
      // The answer names the table's change number after the undelete, read
      // from the table, whatever number of changes the undelete wrote.
      assert.ok(done.json.changeSeq > Number(store.change_seq));
      assert.equal(
        done.json.changeSeq,
        Number((await storeOf(doc)).change_seq),
      );
      assert.deepEqual(
        done.json.rows.map((row) => row.rowId),
        [b, a],
      );
      const now = await rows(owner, doc);
      assert.deepEqual([...now.keys()].sort(), [a, b, c].sort());
      for (const id of [a, b]) {
        assert.deepEqual(now.get(id).cells, then.get(id).cells, id);
        assert.equal(now.get(id).position, then.get(id).position, id);
      }
      // Its comment thread is on the same row again.
      const thread = (
        await w.db.query(
          "SELECT anchor FROM comment_threads WHERE id=$1 AND document_id=$2",
          [threadId, doc],
        )
      ).rows[0];
      assert.deepEqual(thread?.anchor, { kind: "row", rowId: b });
      // Its history keeps the add, the change and the delete, then the
      // row coming back.
      const seen = await history(owner, doc, b);
      assert.equal(seen.status, 200, seen.body);
      assert.deepEqual(
        seen.json.changes.map((change) => change.kind),
        ["add", "delete", "change", "add"],
      );
      const added = (
        await w.db.query(
          "SELECT created_by FROM table_rows WHERE store_id=$1 AND id=$2",
          [store.id, b],
        )
      ).rows[0];
      assert.equal(added.created_by, author.actor.id);

      // Twice: the rows are live now; nothing is written.
      const again = await undelete(owner, doc, { ids: [a, randomUUID()] });
      refused(again, 409, "not-deleted");
      assert.deepEqual(
        again.json.rows.map((row) => row.reason),
        ["live", "unknown"],
      );
      assert.equal(
        Number((await storeOf(doc)).change_seq),
        done.json.changeSeq,
      );
    },
  );

  await t.test(
    "undelete: a reader is refused before any limit, and a body past the ids is 400",
    async () => {
      // Two rows whose recorded cells together pass the bytes limit.
      const big = "B".repeat(Math.ceil(BYTES_PER_RESTORE * 0.6));
      const [x, y] = await add(owner, plain, [
        { no: `X-${big}` },
        { no: `Y-${big}` },
      ]);
      await remove(owner, plain, [x, y]);
      // The reader is 403 whatever it sends: over the limit, dry run too.
      for (const dryRun of [true, false])
        refused(
          await undelete(reader, plain, { ids: [x, y], dryRun }),
          403,
          "forbidden",
        );
      // The owner meets the limit, so the reader's 403 came first.
      const over = await undelete(owner, plain, { ids: [x, y] });
      refused(over, 429, "capacity-exceeded");
      assert.equal(over.json.limit, "bytesPerRestore");
      refused(await undelete(stranger, plain, { ids: [x] }), 404, "not-found");
      for (const body of [
        { ids: [] },
        { ids: [x, x] },
        { ids: [x], rows: [] },
        { ids: [x.toUpperCase()] },
      ])
        refused(await undelete(owner, plain, body), 400, "invalid-request");
      // One of them comes back alone.
      const one = await undelete(owner, plain, { ids: [x] });
      assert.equal(one.status, 200, one.body);
    },
  );

  await t.test(
    "undelete under rows.own: someone else's rows are 403 with no reasons; one's own come back",
    async () => {
      const [theirs] = await add(owner, ownRows, [{ no: "UO-1" }]);
      const [theirsLive] = await add(owner, ownRows, [{ no: "UO-2" }]);
      const [mine] = await add(author, ownRows, [{ no: "UA-1" }]);
      await remove(owner, ownRows, [theirs]);
      await remove(author, ownRows, [mine]);
      const before = Number((await storeOf(ownRows)).change_seq);
      for (const ids of [
        [theirs],
        [theirsLive],
        [randomUUID()],
        [mine, theirs],
      ]) {
        const res = await undelete(author, ownRows, { ids });
        refused(res, 403, "forbidden");
        // No reason, live, expired or unknown, about anyone else's row.
        assert.equal(res.json.rows, undefined, res.body);
        assert.doesNotMatch(res.body, /live|expired|unknown/);
      }
      assert.equal(Number((await storeOf(ownRows)).change_seq), before);
      const done = await undelete(author, ownRows, { ids: [mine] });
      assert.equal(done.status, 200, done.body);
      assert.equal((await rows(owner, ownRows)).get(mine).cells.no, "UA-1");
      // The owner is not limited to their own rows.
      const back = await undelete(owner, ownRows, { ids: [theirs] });
      assert.equal(back.status, 200, back.body);
    },
  );

  // Revert note: without the creator in the delete's change ("@by") the
  // owner's undelete below makes the owner the creator, the author's delete
  // of the row is then 403 and this subtest fails; with every add required
  // to be the caller's (the check before this fix) the author's own
  // undelete after the owner's is 403.
  await t.test(
    "undelete gives a row back to who added it, also when the log no longer holds its add, and that person may undelete it again",
    async () => {
      const [row] = await add(author, ownRows, [{ no: "UB-1" }]);
      const store = await storeOf(ownRows);
      await remove(owner, ownRows, [row]);
      const deleted = (await log(store.id)).at(-1);
      assert.equal(deleted.row_id, row);
      assert.equal(deleted.before["@by"], author.actor.id);
      // Its add is older than the kept days and pruned.
      await w.db.query(
        "DELETE FROM table_row_changes WHERE store_id=$1 AND row_id=$2 AND before IS NULL",
        [store.id, row],
      );
      const back = await undelete(owner, ownRows, { ids: [row] });
      assert.equal(back.status, 200, back.body);
      const creator = async () =>
        (
          await w.db.query(
            "SELECT created_by FROM table_rows WHERE store_id=$1 AND id=$2",
            [store.id, row],
          )
        ).rows[0].created_by;
      // The author, not the owner who brought it back.
      assert.equal(await creator(), author.actor.id);
      // So the row is still the author's own: they change and delete it.
      await patch(author, ownRows, row, { no: "UB-2" });
      await remove(author, ownRows, [row]);
      // The log's only add is now the owner's undelete; the delete names
      // the author, so the author may bring it back.
      const again = await undelete(author, ownRows, { ids: [row] });
      assert.equal(again.status, 200, again.body);
      assert.equal(await creator(), author.actor.id);
      assert.equal((await rows(owner, ownRows)).get(row).cells.no, "UB-2");
    },
  );

  await t.test(
    "undelete is all or nothing: an expired delete or a private answer one does not see refuses the whole set, reasons only for the refused ids, nothing written",
    async () => {
      const doc = await table("Undelete refusals", { change: "contributors" });
      const [fresh] = await add(owner, doc, [{ no: "FRESH", days: 1 }]);
      await remove(owner, doc, [fresh]);
      const store = await storeOf(doc);
      let seq = Number(store.change_seq);
      const change = async (rowId, before, after, at = null) => {
        seq += 1;
        await w.db.query(
          `INSERT INTO table_row_changes (store_id, seq, row_id, actor, via, before, after, at)
             VALUES ($1, $2, $3, $4, 'browser', $5::jsonb, $6::jsonb, COALESCE($7::timestamptz, now()))`,
          [
            store.id,
            seq,
            rowId,
            owner.actor.id,
            before && JSON.stringify(before),
            after && JSON.stringify(after),
            at,
          ],
        );
      };
      // Deleted 100 days ago, past the kept days.
      const old = randomUUID();
      const longAgo = new Date(Date.now() - 100 * 86400000).toISOString();
      const oldCells = { no: "OLD", "@position": "50" };
      await change(old, null, oldCells, longAgo);
      await change(old, oldCells, null, longAgo);
      // A private answer, deleted, and another still in the table.
      const gone = randomUUID();
      const goneCells = {
        no: "SECRET-GONE",
        "@position": "60",
        "@private": true,
      };
      await change(gone, null, goneCells);
      await change(gone, goneCells, null);
      const kept = randomUUID();
      await w.db.query(
        `INSERT INTO table_rows (store_id, id, position, cells, created_by, updated_by, private_answer)
           VALUES ($1, $2, 70, '{"no":"SECRET-KEPT"}'::jsonb, $3, $3, true)`,
        [store.id, kept, owner.actor.id],
      );
      await w.db.query(
        `UPDATE table_stores SET row_count=row_count+1, bytes=bytes+octet_length('{"no":"SECRET-KEPT"}'::jsonb::text) WHERE id=$1`,
        [store.id],
      );
      await change(kept, null, {
        no: "SECRET-KEPT",
        "@position": "70",
        "@private": true,
      });
      await w.db.query("UPDATE table_stores SET change_seq=$2 WHERE id=$1", [
        store.id,
        seq,
      ]);

      await keptBack(store.id);

      const res = await undelete(owner, doc, { ids: [fresh, old, gone, kept] });
      refused(res, 409, "not-deleted");
      // The restorable row is not named; each refused one is, with its
      // reason, and a private answer reads as one the table never held.
      assert.deepEqual(res.json.rows, [
        { rowId: old, reason: "expired" },
        { rowId: gone, reason: "unknown" },
        { rowId: kept, reason: "unknown" },
      ]);
      assert.ok(!res.body.includes("SECRET"), res.body);
      // Nothing was written: the fresh row is still deleted.
      assert.equal(Number((await storeOf(doc)).change_seq), seq);
      assert.ok(!(await rows(owner, doc)).has(fresh));
      // Alone, the fresh row comes back.
      const one = await undelete(owner, doc, { ids: [fresh] });
      assert.equal(one.status, 200, one.body);
    },
  );

  await t.test(
    "undelete past the rows limit is 429 rowsPerRestore and writes nothing; at the limit it brings every row back",
    async () => {
      const doc = await table("Undelete many", { change: "contributors" });
      const ids = await add(
        owner,
        doc,
        Array.from({ length: ROWS_PER_RESTORE + 1 }, (_, i) => ({
          no: `M-${i}`,
        })),
      );
      await remove(owner, doc, ids);
      const before = Number((await storeOf(doc)).change_seq);
      const over = await undelete(owner, doc, { ids });
      refused(over, 429, "capacity-exceeded");
      assert.equal(over.json.limit, "rowsPerRestore");
      assert.equal(over.json.max, ROWS_PER_RESTORE);
      assert.equal(Number((await storeOf(doc)).change_seq), before);
      const done = await undelete(owner, doc, {
        ids: ids.slice(0, ROWS_PER_RESTORE),
      });
      assert.equal(done.status, 200, done.body);
      assert.equal(done.json.rows.length, ROWS_PER_RESTORE);
    },
  );

  await t.test(
    "while erasure is switched off the erase route answers 409 erasure-off and changes nothing, its dryRun too (DG-615 S5)",
    async () => {
      const doc = await table("Erasure route off", { change: "contributors" });
      const [row] = await add(owner, doc, [{ no: "STAYS-OFF", days: 1 }]);
      await patch(owner, doc, row, { days: 2 });
      const talk = await send(
        owner,
        "POST",
        `/api/v1/documents/${doc}/comments`,
        {
          anchor: { kind: "row", rowId: row },
          body: "OFF-TALK",
        },
      );
      assert.equal(talk.status, 201, talk.body);
      const store = (await storeOf(doc)).id;
      const state = async () => ({
        ...(await erasable([store])),
        comments: (
          await w.db.query(
            `SELECT count(DISTINCT t.id)::int AS threads, count(e.*)::int AS entries
               FROM comment_threads t LEFT JOIN comment_entries e ON e.thread_id=t.id
              WHERE t.document_id=$1`,
            [doc],
          )
        ).rows[0],
        audit: (
          await w.db.query(
            "SELECT count(*)::int AS n FROM audit WHERE action='table.rows.erase'",
          )
        ).rows[0].n,
      });
      const before = await state();
      assert.equal(before.rows.length, 1);
      assert.equal(before.comments.threads, 1);
      for (const dryRun of [true, false, undefined])
        refused(
          await send(owner, "POST", `${rowsPath(doc)}/erase`, {
            rows: [{ rowId: row }],
            ...(dryRun === undefined ? {} : { dryRun }),
          }),
          409,
          "erasure-off",
        );
      assert.deepEqual(await state(), before);
    },
  );
});

/** Up to ~10 s, for a second connection to wait on a lock; never a sleep that sets the order. */
async function waitsOnLock(db, pid) {
  for (let i = 0; i < 400; i += 1) {
    const { rows } = await db.query(
      "SELECT 1 FROM pg_stat_activity WHERE pid=$1 AND wait_event_type='Lock'",
      [pid],
    );
    if (rows.length === 1) return true;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return false;
}

test("DG-615 S5 erasing table rows over HTTP, switched on: the dryRun's counts, the rights, the audit and the locks", async (t) => {
  const events = [];
  const w = await templateWorld(t, {
    services: { tableErasure: true },
    logger: (entry) => events.push(entry),
  });
  const { owner, author } = w;
  const reader = await w.employee("Reader");

  const table = async (title, rowsSetting) => {
    const made = await w.store.transaction((tx) =>
      tx.documents.createWithRevision({
        folderId: w.brand.id,
        ownerId: owner.actor.id,
        title,
        kind: "table",
        visibility: "shared",
        revision: {
          sourceBytes: Buffer.from(tableText(rowsSetting)),
          actorId: owner.actor.id,
          valid: true,
          schemaVersion: "1",
          rendererVersion: CONTENT_RENDERER,
        },
        audit: {
          actorId: owner.actor.id,
          action: "table-erasure.fixture",
          requestId: randomUUID(),
        },
      }),
    );
    return made.document?.id ?? made.id;
  };
  const send = (who, method, target, body) => {
    const payload = JSON.stringify(body);
    return call(w.port, target, {
      method,
      headers: w.headers(who, {
        "Content-Type": "application/json",
        "Content-Length": String(Buffer.byteLength(payload)),
      }),
      body: payload,
    });
  };
  const rowsPath = (id) => `/api/v1/tables/${id}/rows`;
  const erase = (who, id, rowIds, extra = {}) =>
    send(who, "POST", `${rowsPath(id)}/erase`, {
      rows: rowIds.map((rowId) => ({ rowId })),
      ...extra,
    });
  const add = async (who, id, cells) => {
    const res = await send(who, "POST", rowsPath(id), {
      rows: cells.map((c) => ({ cells: c })),
    });
    assert.equal(res.status, 201, res.body);
    return res.json.rows.map((row) => row.id);
  };
  const patch = async (who, id, rowId, cells) => {
    const listed = await w.get(who, rowsPath(id));
    assert.equal(listed.status, 200, listed.body);
    const version = listed.json.rows.find((r) => r.id === rowId).version;
    const res = await send(who, "PATCH", rowsPath(id), {
      rows: [{ rowId, version, cells }],
    });
    assert.equal(res.status, 200, res.body);
  };
  const refused = (res, status, code) => {
    assert.equal(res.status, status, res.body);
    assert.equal(res.json.code, code, res.body);
    assert.equal(res.headers["cache-control"], "no-store");
  };
  const storeOf = async (id) =>
    (await w.db.query("SELECT id FROM table_stores WHERE document_id=$1", [id]))
      .rows[0].id;
  const commentOn = async (who, documentId, rowId, body) => {
    const res = await send(
      who,
      "POST",
      `/api/v1/documents/${documentId}/comments`,
      {
        anchor: { kind: "row", rowId },
        body,
      },
    );
    assert.equal(res.status, 201, res.body);
    return res.json.thread.id;
  };
  const upload = async (who, documentId, bytes) => {
    const res = await call(
      w.port,
      `/api/v1/documents/${documentId}/comment-pictures`,
      {
        method: "POST",
        headers: w.headers(who, {
          "Content-Type": "image/png",
          "Content-Length": String(bytes.length),
        }),
        body: bytes,
      },
    );
    assert.equal(res.status, 201, res.body);
    return res.json.pictureId;
  };
  const reply = async (who, threadId, body, pictureId) => {
    const res = await send(
      who,
      "POST",
      `/api/v1/comments/${threadId}/entries`,
      {
        body,
        ...(pictureId ? { pictureId } : {}),
      },
    );
    assert.equal(res.status, 201, res.body);
  };
  const one = async (sql, params) => (await w.db.query(sql, params)).rows[0];
  /** Everything an erase or its dryRun could change, for one table and the stores named. */
  const state = async (doc, stores) => ({
    rows: (
      await w.db.query(
        "SELECT store_id, id, cells FROM table_rows WHERE store_id = ANY($1::uuid[]) ORDER BY 1, 2",
        [stores],
      )
    ).rows,
    changes: (
      await w.db.query(
        "SELECT store_id, seq, row_id FROM table_row_changes WHERE store_id = ANY($1::uuid[]) ORDER BY 1, 2",
        [stores],
      )
    ).rows,
    links: (
      await w.db.query(
        "SELECT store_id, row_id, target_store_id, target_row_id FROM table_links WHERE store_id = ANY($1::uuid[]) OR target_store_id = ANY($1::uuid[]) ORDER BY 1, 2, 3, 4",
        [stores],
      )
    ).rows,
    receipts: (
      await w.db.query(
        "SELECT store_id, row_id FROM table_erasures WHERE store_id = ANY($1::uuid[]) ORDER BY 1, 2",
        [stores],
      )
    ).rows,
    threads: (
      await w.db.query(
        "SELECT id, anchor FROM comment_threads WHERE document_id=$1 ORDER BY id",
        [doc],
      )
    ).rows,
    pictures: (
      await w.db.query(
        `SELECT DISTINCT e.picture_id FROM comment_entries e JOIN comment_threads t ON t.id=e.thread_id
          WHERE t.document_id=$1 AND e.picture_id IS NOT NULL ORDER BY 1`,
        [doc],
      )
    ).rows,
    audit: (
      await one(
        "SELECT count(*)::int AS n FROM audit WHERE action='table.rows.erase' AND resource_id::text=$1",
        [doc],
      )
    ).n,
  });
  const guardFor = async (who) => ({
    actorId: who.actor.id,
    epoch: Number(
      (await one("SELECT epoch FROM policy_state WHERE singleton")).epoch,
    ),
    credential: {
      kind: "session",
      id: who.actor.sessionId,
      version: who.actor.sessionVersion,
    },
  });

  await t.test(
    "a dryRun counts exactly what the erase then removes and writes nothing; the erase is audited once, without content",
    async () => {
      const doc = await table("Erase on", { change: "contributors" });
      const other = await table("Erase on, linked", { change: "contributors" });
      const [gone, alsoGone, kept] = await add(owner, doc, [
        { no: "ERASE-CELL-1", days: 1 },
        { no: "ERASE-CELL-2", days: 2 },
        { no: "KEPT-CELL", days: 3 },
      ]);
      await patch(owner, doc, gone, { no: "ERASE-CELL-1B" });
      const [far] = await add(owner, other, [{ no: "FAR", days: 4 }]);
      const store = await storeOf(doc);
      const otherStore = await storeOf(other);
      for (const [s, r, ts, tr] of [
        [store, gone, otherStore, far],
        [otherStore, far, store, alsoGone],
        [store, kept, store, gone],
      ])
        await w.db.query(
          `INSERT INTO table_links (store_id, row_id, column_key, target_store_id, target_row_id)
             VALUES ($1, $2, 'ref', $3, $4)`,
          [s, r, ts, tr],
        );
      const talk = await commentOn(owner, doc, gone, "ERASE-TALK");
      await reply(
        author,
        talk,
        "ERASE-REPLY",
        await upload(author, doc, png("on")),
      );
      await commentOn(owner, doc, kept, "KEPT-TALK");
      const stores = [store, otherStore];
      const before = await state(doc, stores);

      const dry = await erase(owner, doc, [gone, alsoGone], { dryRun: true });
      assert.equal(dry.status, 200, dry.body);
      assert.equal(dry.headers["cache-control"], "no-store");
      assert.deepEqual(
        await state(doc, stores),
        before,
        "the dryRun wrote nothing",
      );
      assert.equal(dry.json.documentId, doc);
      assert.equal(dry.json.dryRun, true);
      assert.equal(dry.json.erased, dry.json.counts.rows);

      const real = await erase(owner, doc, [gone, alsoGone]);
      assert.equal(real.status, 200, real.body);
      assert.deepEqual(real.json, { documentId: doc, erased: 2 });
      for (const text of ["ERASE-CELL", "ERASE-TALK", "ERASE-REPLY"]) {
        assert.ok(!dry.body.includes(text), text);
        assert.ok(!real.body.includes(text), text);
      }
      const after = await state(doc, stores);
      const gonePart = (part) => before[part].length - after[part].length;
      assert.deepEqual(dry.json.counts, {
        rows: gonePart("rows"),
        changes: gonePart("changes"),
        links: gonePart("links"),
        threads: gonePart("threads"),
        pictures: gonePart("pictures"),
      });
      assert.deepEqual(dry.json.counts, {
        rows: 2,
        changes: dry.json.counts.changes,
        links: 3,
        threads: 1,
        pictures: 1,
      });
      assert.ok(dry.json.counts.changes >= 3, JSON.stringify(dry.json.counts));
      assert.deepEqual(after.rows.map((r) => r.id).sort(), [far, kept].sort());
      assert.equal(real.json.erased, dry.json.erased);

      const audits = (
        await w.db.query(
          "SELECT actor_id, resource_id::text AS resource_id, request_id::text AS request_id, details FROM audit WHERE action='table.rows.erase' AND resource_id::text=$1",
          [doc],
        )
      ).rows;
      assert.equal(
        audits.length,
        1,
        "one event per erase, none for the dryRun",
      );
      const [event] = audits;
      assert.equal(event.actor_id, owner.actor.id);
      assert.equal(event.details.tableId, doc);
      assert.deepEqual(
        [...event.details.rowIds].sort(),
        [gone, alsoGone].sort(),
      );
      assert.equal(event.details.erased, 2);
      assert.deepEqual(event.details.counted, dry.json.counts);
      for (const text of ["ERASE-CELL", "ERASE-TALK", "ERASE-REPLY"])
        assert.ok(!JSON.stringify(event).includes(text), text);
      // The route logs the audit row's own request id.
      assert.equal(
        events.filter((e) => e?.auditRequestId === event.request_id).length,
        1,
        JSON.stringify(events.filter((e) => e?.auditRequestId)),
      );
    },
  );

  await t.test(
    "a Reader is refused the erase as the delete refuses them, its dryRun too, and nothing goes",
    async () => {
      const doc = await table("Erase reader", { change: "contributors" });
      const [row] = await add(owner, doc, [{ no: "READ-ONLY", days: 1 }]);
      await w.store.transaction(
        async (tx) => {
          await tx.query(
            "INSERT INTO asset_grants (id,document_id,tenant_id,principal_type,object_id,role) VALUES ($1,$2,$3,'user',$4,'reader')",
            [randomUUID(), doc, tenantId, reader.actor.objectId],
          );
          await tx.query(
            "INSERT INTO asset_access (document_id,tenant_id,version) VALUES ($1,$2,2) ON CONFLICT (document_id) DO UPDATE SET version=asset_access.version+1, updated_at=clock_timestamp()",
            [doc, tenantId],
          );
        },
        { policyMutation: true },
      );
      const store = await storeOf(doc);
      const before = await state(doc, [store]);
      const removed = await send(reader, "DELETE", rowsPath(doc), {
        rows: [{ rowId: row }],
      });
      refused(removed, 403, "forbidden");
      for (const extra of [{}, { dryRun: true }]) {
        const res = await erase(reader, doc, [row], extra);
        refused(res, removed.status, removed.json.code);
      }
      assert.deepEqual(await state(doc, [store]), before);
    },
  );

  await t.test(
    "under rows.own one row of someone else's refuses the whole batch; nothing is erased",
    async () => {
      const doc = await table("Erase own rows", {
        change: "contributors",
        own: true,
      });
      const [mine] = await add(author, doc, [{ no: "MINE", days: 1 }]);
      const [theirs] = await add(owner, doc, [{ no: "THEIRS", days: 2 }]);
      const store = await storeOf(doc);
      const before = await state(doc, [store]);
      for (const extra of [{}, { dryRun: true }])
        refused(
          await erase(author, doc, [mine, theirs], extra),
          403,
          "forbidden",
        );
      assert.deepEqual(await state(doc, [store]), before);
      const own = await erase(author, doc, [mine]);
      assert.equal(own.status, 200, own.body);
      assert.deepEqual(own.json, { documentId: doc, erased: 1 });
    },
  );

  // DG-590: an answer whose form hides names does not say in its row whose it
  // is; the person who sent it can still erase it. Nothing recorded by that
  // may lead from them to the table.
  await t.test(
    "under rows.own a hidden answer, brought back or still deleted, is erased like an ordinary own row, and no event names the table",
    async () => {
      const doc = await table("Erase hidden", {
        change: "contributors",
        own: true,
      });
      const [ordinary] = await add(author, doc, [{ no: "ORDINARY", days: 1 }]);
      const [theirs] = await add(owner, doc, [{ no: "THEIRS", days: 2 }]);
      const store = await storeOf(doc);
      const guard = await guardFor(author);
      const published = {
        formId: randomUUID(),
        form: { form: 1, questions: ["no"], hideNames: true, once: false },
        questions: [
          { key: "no", label: "Order", type: "text", required: true },
        ],
        fixedNames: {},
        closed: false,
      };
      const answer = (no) =>
        w.store.transaction((tx) =>
          sendAnswer(tx, {
            guard,
            published,
            storeId: store,
            table: {
              columns: [
                { key: "no", label: "Order", type: "text" },
                { key: "days", label: "Days", type: "number" },
              ],
            },
            answers: { no },
            tablePublic: true,
            day: "2027-01-15",
            hiddenNames: true,
          }),
        );
      const back = (await answer("HIDDEN-BACK")).answer.id;
      const deleted = (await answer("HIDDEN-GONE")).answer.id;
      const removed = await send(owner, "DELETE", rowsPath(doc), {
        rows: [{ rowId: back }, { rowId: deleted }],
      });
      assert.equal(removed.status, 200, removed.body);
      const undone = await send(owner, "POST", `${rowsPath(doc)}/undelete`, {
        ids: [back],
      });
      assert.equal(undone.status, 200, undone.body);
      const entry = async (id) =>
        one(
          "SELECT respondent, gone_at IS NOT NULL AS gone FROM form_answers WHERE store_id=$1 AND row_id=$2",
          [store, id],
        );
      assert.deepEqual(await entry(back), {
        respondent: author.actor.id,
        gone: false,
      });
      assert.deepEqual(await entry(deleted), {
        respondent: author.actor.id,
        gone: true,
      });
      const row = await one(
        "SELECT created_by FROM table_rows WHERE store_id=$1 AND id=$2",
        [store, back],
      );
      assert.equal(row.created_by, published.formId);

      const recorded = async () =>
        (
          await w.db.query(
            "SELECT request_id::text AS id, resource_id::text AS resource, details, row_to_json(a)::text AS text FROM audit a WHERE actor_id=$1 AND action='table.rows.erase'",
            [author.actor.id],
          )
        ).rows;
      const outbox = async () =>
        (await one("SELECT count(*)::int AS n FROM event_outbox")).n;
      const changesBefore = (await state(doc, [store])).changes;
      const eventsBefore = await outbox();
      for (const rowId of [back, deleted, ordinary]) {
        const before = new Set((await recorded()).map((event) => event.id));
        const res = await erase(author, doc, [rowId]);
        assert.equal(res.status, 200, res.body);
        assert.equal(res.json.documentId, doc);
        const events = (await recorded()).filter((e) => !before.has(e.id));
        assert.equal(events.length, 1);
        const [event] = events;
        assert.equal(event.resource, author.actor.id);
        assert.deepEqual(Object.keys(event.details).sort(), [
          "counted",
          "erased",
        ]);
        assert.deepEqual(Object.keys(event.details.counted).sort(), [
          "changes",
          "links",
          "pictures",
          "rows",
          "threads",
        ]);
        for (const id of [doc, store, rowId, published.formId])
          assert.ok(!event.text.includes(id), id);
        assert.equal(await entry(rowId), undefined);
      }
      // Only the erased rows' changes went; none was written, and no event sent.
      const after = await state(doc, [store]);
      assert.deepEqual(
        after.rows.map((r) => r.id),
        [theirs],
      );
      assert.deepEqual(
        after.changes,
        changesBefore.filter((change) => change.row_id === theirs),
      );
      assert.equal(await outbox(), eventsBefore);
    },
  );

  await t.test(
    "a row id of another table erases nothing and is no error; 501 rows is an invalid request",
    async () => {
      const doc = await table("Erase elsewhere", { change: "contributors" });
      const other = await table("Erase elsewhere, other", {
        change: "contributors",
      });
      const [mine] = await add(owner, doc, [{ no: "HERE", days: 1 }]);
      const [theirs] = await add(owner, other, [{ no: "THERE", days: 2 }]);
      const otherStore = await storeOf(other);
      const store = await storeOf(doc);
      const otherBefore = await state(other, [otherStore]);
      const dry = await erase(owner, doc, [theirs], { dryRun: true });
      assert.equal(dry.status, 200, dry.body);
      assert.equal(dry.json.erased, 0);
      const res = await erase(owner, doc, [theirs]);
      assert.equal(res.status, 200, res.body);
      assert.deepEqual(res.json, { documentId: doc, erased: 0 });
      assert.deepEqual(await state(other, [otherStore]), otherBefore);
      const rowsBefore = (await state(doc, [store])).rows;
      assert.deepEqual(
        rowsBefore.map((r) => r.id),
        [mine],
      );

      const many = Array.from({ length: 501 }, () => randomUUID());
      refused(await erase(owner, doc, many), 400, "invalid-request");
      refused(
        await erase(owner, doc, many, { dryRun: true }),
        400,
        "invalid-request",
      );
      assert.deepEqual((await state(doc, [store])).rows, rowsBefore);
    },
  );

  // L2 (S4 review): two connections in a set order. The order comes from
  // pg_stat_activity (the second one waits on a lock), never from a sleep.
  const url = new URL(process.env.ATLAS_DB_TEST_URL);
  url.pathname = `/${w.db.database}`;
  const connect = async () => {
    const client = new pg.Client({ connectionString: url.toString() });
    await client.connect();
    const pid = (await client.query("SELECT pg_backend_pid() AS pid")).rows[0]
      .pid;
    return { client, pid };
  };
  const pair = async (body) => {
    const a = await connect();
    const b = await connect();
    try {
      await body(a, b);
    } finally {
      for (const { client } of [a, b]) {
        await client.query("ROLLBACK").catch(() => {});
        await client.end().catch(() => {});
      }
    }
  };
  /** The row anchor's own check (comment-anchors-table.mjs): it holds the row FOR KEY SHARE. */
  const rowFound = async (client, doc, rowId) => {
    const head = randomUUID();
    return anchorFound(
      client,
      {
        document: { id: doc, kind: "table", headRevisionId: head },
        draft: true,
        revisionId: head,
      },
      null,
      { kind: "row", rowId },
    );
  };
  /** A copy of thread `from` on another row, as a comment transaction writes one. */
  const copyThread = (client, from, rowId) => {
    const id = randomUUID();
    return client
      .query(
        `INSERT INTO comment_threads
           SELECT (jsonb_populate_record(NULL::comment_threads,
             to_jsonb(t) || jsonb_build_object('id', $2::uuid,
               'anchor', jsonb_build_object('kind', 'row', 'rowId', $3::text)))).*
             FROM comment_threads t WHERE t.id = $1`,
        [from, id, rowId],
      )
      .then(() => id);
  };
  const lockSet = async (doc, count) => {
    const ids = await add(
      owner,
      doc,
      Array.from({ length: count }, (_, i) => ({ no: `LOCK-${i}`, days: i })),
    );
    return { ids, store: await storeOf(doc) };
  };
  const threadCount = async (id) =>
    (
      await one("SELECT count(*)::int AS n FROM comment_threads WHERE id=$1", [
        id,
      ])
    ).n;

  await t.test(
    "L2 (a): a comment checked onto a row before the erase waits is erased with it",
    async () => {
      const doc = await table("Erase lock a", { change: "contributors" });
      const {
        ids: [target, holder],
        store,
      } = await lockSet(doc, 2);
      const seed = await commentOn(owner, doc, holder, "SEED");
      await pair(async (a, b) => {
        await a.client.query("BEGIN");
        assert.equal(await rowFound(a.client, doc, target), true);
        const fresh = await copyThread(a.client, seed, target);
        await b.client.query("BEGIN");
        const erasing = tableRows.eraseRows(b.client, {
          storeId: store,
          guard: await guardFor(owner),
          rows: [{ id: target }],
          enabled: true,
        });
        erasing.catch(() => {});
        assert.equal(
          await waitsOnLock(w.db, b.pid),
          true,
          "the erase waits for the comment's hold on the row",
        );
        await a.client.query("COMMIT");
        assert.deepEqual(await erasing, { erased: 1 });
        await b.client.query("COMMIT");
        assert.equal(await threadCount(fresh), 0);
        assert.equal(await threadCount(seed), 1);
        assert.equal(
          (
            await one(
              "SELECT count(*)::int AS n FROM table_erasures WHERE store_id=$1 AND row_id=$2",
              [store, target],
            )
          ).n,
          1,
        );
      });
    },
  );

  await t.test(
    "L2 (b): a comment moved from one erased row to another while the erase waits ends without a deadlock, erased",
    async () => {
      const doc = await table("Erase lock b", { change: "contributors" });
      const {
        ids: [first, second],
        store,
      } = await lockSet(doc, 2);
      const moving = await commentOn(owner, doc, first, "MOVING");
      await pair(async (a, b) => {
        await a.client.query("BEGIN");
        await a.client.query(
          "SELECT id FROM comment_threads WHERE id=$1 FOR UPDATE",
          [moving],
        );
        await b.client.query("BEGIN");
        const erasing = tableRows.eraseRows(b.client, {
          storeId: store,
          guard: await guardFor(owner),
          rows: [{ id: first }, { id: second }],
          enabled: true,
        });
        erasing.catch(() => {});
        assert.equal(
          await waitsOnLock(w.db, b.pid),
          true,
          "the erase waits for the thread",
        );
        // The reattach's order (comment-services): the thread, then the row.
        assert.equal(await rowFound(a.client, doc, second), true);
        await a.client.query(
          "UPDATE comment_threads SET anchor=jsonb_build_object('kind','row','rowId',$2::text) WHERE id=$1",
          [moving, second],
        );
        await a.client.query("COMMIT");
        assert.deepEqual(await erasing, { erased: 2 });
        await b.client.query("COMMIT");
        assert.equal(await threadCount(moving), 0);
      });
    },
  );

  await t.test(
    "L2 (c): a comment transaction waiting on a thread the erase removes finds no thread",
    async () => {
      const doc = await table("Erase lock c", { change: "contributors" });
      const {
        ids: [target],
        store,
      } = await lockSet(doc, 1);
      const talk = await commentOn(owner, doc, target, "WAITED-ON");
      await pair(async (a, b) => {
        await b.client.query("BEGIN");
        assert.deepEqual(
          await tableRows.eraseRows(b.client, {
            storeId: store,
            guard: await guardFor(owner),
            rows: [{ id: target }],
            enabled: true,
          }),
          { erased: 1 },
        );
        await a.client.query("BEGIN");
        const locking = a.client.query(
          "SELECT id FROM comment_threads WHERE id=$1 FOR UPDATE",
          [talk],
        );
        locking.catch(() => {});
        assert.equal(
          await waitsOnLock(w.db, a.pid),
          true,
          "the comment waits for the erase",
        );
        await b.client.query("COMMIT");
        assert.equal((await locking).rows.length, 0);
        await a.client.query("COMMIT");
      });
    },
  );
});
