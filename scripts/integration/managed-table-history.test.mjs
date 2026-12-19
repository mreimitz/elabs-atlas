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
import { call, templateWorld } from "./template-versions-fixture.mjs";
import { CONTENT_RENDERER } from "../../server/managed/source-selection.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import {
  copyRows,
  createStore,
  deleteRows,
  removeColumnCells,
} from "../../server/managed/table-rows.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

const tableText = (rows, { days = true } = {}) => `table: 1
title: Orders
one: order
columns:
  - { key: no, label: Order, type: text }
${days ? "  - { key: days, label: Days, type: number }\n" : ""}rows: ${JSON.stringify(rows)}
views:
  - { id: all, name: All orders, kind: grid }
`;

/** Restore limits small enough to reach here, large enough for every other test. */
const CHANGES_PER_RESTORE = 30;
const BYTES_PER_RESTORE = 6000;

test("DG-594 table history and restore over HTTP", async (t) => {
  const { tableLimits } = loadManagedConfig({
    ATLAS_TABLE_CHANGES_PER_RESTORE: String(CHANGES_PER_RESTORE),
    ATLAS_TABLE_BYTES_PER_RESTORE: String(BYTES_PER_RESTORE),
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

  await t.test(
    "a history never shows a private answer or a removed column; a restore brings neither back",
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
            { days: 999, "@private": true },
            { days: null, "@private": true },
          ],
        ],
      );

      for (const who of [owner, reader]) {
        const hidden = await history(who, doc, secret);
        refused(hidden, 404, "not-found");
        assert.ok(!hidden.body.includes("SECRET"), hidden.body);
        assert.ok(!hidden.body.includes("999"), hidden.body);
      }
      const seen = await history(reader, doc, open);
      assert.equal(seen.status, 200, seen.body);
      assert.ok(!seen.body.includes('"days"'), seen.body);
      assert.deepEqual(
        seen.json.changes.map((c) => [c.kind, c.before, c.after]),
        [["add", null, { no: "open" }]],
      );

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
    "a private answer deleted since stays deleted: a table restore never lists or adds it",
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
    "a private answer deleted by the server keeps its mark: a table restore never adds it back (DG-615)",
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
        includePrivate: true,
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
});
