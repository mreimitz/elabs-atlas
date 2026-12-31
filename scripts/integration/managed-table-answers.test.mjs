/**
 * DG-615 (milestones 3 and 4): a person's own form answers and the
 * administrator's erase of one person's answers, over HTTP, on their own
 * databases. Every refusal reads the raw server answer. Switched off, every
 * erase (dry run included) is 409 erasure-off and nothing changes, while the
 * list and the download still work. Switched on, the own erase reaches only
 * the tables the person may open; one named row that is someone else's answer
 * or a team-list row refuses the whole call not-own-answer and nothing is
 * erased; the dry run's counts are what the erase removes; receipts carry the
 * acting person; the audit holds no content. The administrator's routes
 * answer anyone else 404, a person of another workspace 404, carry numbers
 * only, reach the Trash and stop at 2000 a request (`remaining`).
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { call, templateWorld } from "./template-versions-fixture.mjs";
import { CONTENT_RENDERER } from "../../server/managed/source-selection.mjs";

const SECRET = "ANSWER-SECRET";
const tableText = (title) => `table: 1
title: ${title}
one: answer
columns:
  - { key: note, label: Note, type: text }
rows: { change: contributors }
views:
  - { id: all, name: All, kind: grid }
`;

/** The helpers of one world: tables, rows marked as answers, raw calls. */
function helpers(w) {
  const { owner } = w;
  const table = async (title, folder = w.brand) => {
    const made = await w.store.transaction((tx) =>
      tx.documents.createWithRevision({
        folderId: folder.id,
        ownerId: owner.actor.id,
        title,
        kind: "table",
        visibility: "shared",
        revision: {
          sourceBytes: Buffer.from(tableText(title)),
          actorId: owner.actor.id,
          valid: true,
          schemaVersion: "1",
          rendererVersion: CONTENT_RENDERER,
        },
        audit: {
          actorId: owner.actor.id,
          action: "table-answers.fixture",
          requestId: randomUUID(),
        },
      }),
    );
    return made.document?.id ?? made.id;
  };
  const send = (who, method, target, body) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    return call(w.port, target, {
      method,
      headers: w.headers(who, {
        ...(payload === undefined
          ? {}
          : {
              "Content-Type": "application/json",
              "Content-Length": String(Buffer.byteLength(payload)),
            }),
      }),
      body: payload,
    });
  };
  /** `count` rows added by the owner; answers of `person` unless `team`. */
  const rows = async (doc, count, person, { team = false } = {}) => {
    const ids = [];
    for (let at = 0; at < count; at += 500) {
      const n = Math.min(500, count - at);
      const res = await send(owner, "POST", `/api/v1/tables/${doc}/rows`, {
        rows: Array.from({ length: n }, (_, i) => ({
          cells: { note: `${SECRET}-${at + i}` },
        })),
      });
      assert.equal(res.status, 201, res.body);
      ids.push(...res.json.rows.map((row) => row.id));
    }
    await w.db.query(
      "UPDATE table_rows SET created_by=$2, via_form=$3 WHERE id=ANY($1::uuid[])",
      [ids, person.actor.id, team ? null : randomUUID()],
    );
    return ids;
  };
  const left = async (ids) =>
    (
      await w.db.query(
        "SELECT id FROM table_rows WHERE id=ANY($1::uuid[]) ORDER BY id",
        [ids],
      )
    ).rows.map((row) => row.id);
  const refused = (res, status, code) => {
    assert.equal(res.status, status, res.body);
    assert.equal(JSON.parse(res.body).code, code, res.body);
    assert.equal(res.headers["cache-control"], "no-store");
  };
  // Into the Trash as the store records it: the version advances and the
  // same transaction holds the document's audit event.
  const trash = (doc) =>
    w.store.transaction(async (tx) => {
      const moved = await tx.query(
        "UPDATE documents SET deleted_at=clock_timestamp(),version=version+1 WHERE id=$1 RETURNING version",
        [doc],
      );
      await tx.audit.append({
        actorId: owner.actor.id,
        action: "table-answers.fixture",
        requestId: randomUUID(),
        resourceId: doc,
        resourceVersion: String(moved.rows[0].version),
      });
    });
  return { table, send, rows, left, refused, trash };
}

test("DG-615 answers switched off: every erase is erasure-off and nothing changes; the list and the download work", async (t) => {
  const w = await templateWorld(t);
  const { table, send, rows, left, refused } = helpers(w);
  const admin = await w.employee("Admin", [w.adminGroup]);
  const doc = await table("Answers off");
  const mine = await rows(doc, 2, w.author);
  const audits = async () =>
    (
      await w.db.query(
        "SELECT count(*)::int AS n FROM audit WHERE action IN ('table.answers.erase','admin.answers.erase')",
      )
    ).rows[0].n;
  for (const dryRun of [true, false, undefined]) {
    const extra = dryRun === undefined ? {} : { dryRun };
    for (const body of [
      { answers: [{ tableId: doc, rowId: mine[0] }] },
      { all: true },
    ])
      refused(
        await send(w.author, "POST", "/api/v1/me/answers/erase", {
          ...body,
          ...extra,
        }),
        409,
        "erasure-off",
      );
    refused(
      await send(
        admin,
        "POST",
        `/api/v1/admin/users/${w.author.actor.id}/answers/erase`,
        extra,
      ),
      409,
      "erasure-off",
    );
  }
  assert.deepEqual(await left(mine), [...mine].sort());
  assert.equal(await audits(), 0);
  const listed = await send(w.author, "GET", "/api/v1/me/answers");
  assert.equal(listed.status, 200, listed.body);
  assert.equal(listed.json.erasure, "off");
  assert.equal(listed.json.deletedKeptDays, 90);
  assert.deepEqual(
    listed.json.tables.flatMap((x) => x.answers.map((a) => a.rowId)).sort(),
    [...mine].sort(),
  );
  const exported = await send(w.author, "GET", "/api/v1/me/answers/export");
  assert.equal(exported.status, 200, exported.body);
  assert.match(
    exported.headers["content-disposition"],
    /^attachment; filename="my-answers\.json"$/,
  );
  assert.equal(exported.json.tables[0].answers.length, 2);
  assert.ok(exported.body.includes(SECRET));
});

test("DG-615 answers switched on: own answers only, not-own-answer, dry run counts, receipts, audit, the administrator", async (t) => {
  const w = await templateWorld(t, { services: { tableErasure: true } });
  const { table, send, rows, left, refused, trash } = helpers(w);
  const admin = await w.employee("Admin", [w.adminGroup]);
  const first = await table("Answers first");
  const second = await table("Answers second");
  const gone = await table("Answers in the Trash");
  const mineFirst = await rows(first, 2, w.author);
  const mineSecond = await rows(second, 1, w.author);
  const foreign = await rows(first, 1, w.owner);
  const team = await rows(first, 1, w.author, { team: true });
  const trashed = await rows(gone, 1, w.author);
  await trash(gone);
  const all = [...mineFirst, ...mineSecond, ...foreign, ...team, ...trashed];
  const me = "/api/v1/me/answers";
  /** An audit row's text holds no table of this test, none of their stores, none of `rowIds`. */
  const namesNoTable = async (text, rowIds) => {
    const tables = [first, second, gone];
    const stores = await w.db.query(
      "SELECT id FROM table_stores WHERE document_id = ANY($1::uuid[])",
      [tables],
    );
    assert.equal(stores.rows.length, 3);
    for (const id of [...tables, ...stores.rows.map((r) => r.id), ...rowIds])
      assert.ok(!text.includes(id), id);
  };

  await t.test(
    "the list holds only own answers in tables the person may open",
    async () => {
      const res = await send(w.author, "GET", me);
      assert.equal(res.status, 200, res.body);
      assert.equal(res.json.erasure, "on");
      assert.equal(res.json.deletedKeptDays, 90);
      assert.deepEqual(
        res.json.tables.map((x) => x.tableId).sort(),
        [first, second].sort(),
      );
      assert.deepEqual(
        res.json.tables.flatMap((x) => x.answers.map((a) => a.rowId)).sort(),
        [...mineFirst, ...mineSecond].sort(),
      );
    },
  );

  await t.test(
    "someone else's answer or a team-list row refuses not-own-answer and nothing is erased",
    async () => {
      for (const named of [
        [foreign[0]],
        [team[0]],
        [mineFirst[0], foreign[0]],
        [mineFirst[0], team[0]],
      ])
        for (const dryRun of [true, false])
          refused(
            await send(w.author, "POST", `${me}/erase`, {
              answers: named.map((rowId) => ({ tableId: first, rowId })),
              dryRun,
            }),
            403,
            "not-own-answer",
          );
      // A table in the Trash is not one the person may open now.
      refused(
        await send(w.author, "POST", `${me}/erase`, {
          answers: [{ tableId: gone, rowId: trashed[0] }],
        }),
        403,
        "not-own-answer",
      );
      assert.deepEqual(await left(all), [...all].sort());
      const receipts = await w.db.query(
        "SELECT count(*)::int AS n FROM table_erasures",
      );
      assert.equal(receipts.rows[0].n, 0);
    },
  );

  await t.test(
    "the dry run's counts are what the erase removes; receipts and audit",
    async () => {
      const dry = await send(w.author, "POST", `${me}/erase`, {
        all: true,
        dryRun: true,
      });
      assert.equal(dry.status, 200, dry.body);
      assert.equal(dry.json.dryRun, true);
      assert.equal(dry.json.counts.answers, 3);
      assert.equal(dry.json.counts.tables, 2);
      assert.equal(dry.json.remaining, 0);
      assert.deepEqual(await left(all), [...all].sort());
      const done = await send(w.author, "POST", `${me}/erase`, { all: true });
      assert.equal(done.status, 200, done.body);
      assert.deepEqual(done.json, {
        erased: dry.json.counts.answers,
        remaining: 0,
      });
      assert.deepEqual(
        await left(all),
        [...foreign, ...team, ...trashed].sort(),
      );
      const receipts = await w.db.query(
        "SELECT row_id, actor FROM table_erasures ORDER BY row_id",
      );
      assert.deepEqual(
        receipts.rows.map((r) => r.row_id),
        [...mineFirst, ...mineSecond].sort(),
      );
      for (const r of receipts.rows) assert.equal(r.actor, w.author.actor.id);
      const audit = await w.db.query(
        "SELECT row_to_json(a)::text AS text FROM audit a WHERE action='table.answers.erase'",
      );
      assert.equal(audit.rows.length, 1);
      assert.ok(!audit.rows[0].text.includes(SECRET));
      await namesNoTable(audit.rows[0].text, [...mineFirst, ...mineSecond]);
      assert.deepEqual(
        Object.keys(JSON.parse(audit.rows[0].text).details).sort(),
        ["counted", "erased", "remaining"],
      );
    },
  );

  await t.test(
    "the administrator's routes: 404 for anyone else and another workspace's person; numbers only; the Trash; remaining",
    async () => {
      const counts = `/api/v1/admin/users/${w.author.actor.id}/answers`;
      for (const who of [w.owner, w.author]) {
        refused(await send(who, "GET", counts), 404, "not-found");
        refused(
          await send(who, "POST", `${counts}/erase`, { dryRun: true }),
          404,
          "not-found",
        );
      }
      const elsewhere = randomUUID();
      await w.db.query(
        "INSERT INTO subjects (id, tenant_id, object_id, display_name) VALUES ($1,$2,$3,'Elsewhere')",
        [elsewhere, randomUUID(), randomUUID()],
      );
      for (const [method, path, body] of [
        ["GET", `/api/v1/admin/users/${elsewhere}/answers`],
        ["POST", `/api/v1/admin/users/${elsewhere}/answers/erase`, {}],
      ])
        refused(await send(admin, method, path, body), 404, "not-found");

      const read = await send(admin, "GET", counts);
      assert.equal(read.status, 200, read.body);
      assert.deepEqual(JSON.parse(read.body), {
        erasure: "on",
        answers: 1,
        tables: 1,
      });
      const done = await send(admin, "POST", `${counts}/erase`, {});
      assert.equal(done.status, 200, done.body);
      assert.deepEqual(JSON.parse(done.body), { erased: 1, remaining: 0 });
      for (const text of [read.body, done.body])
        for (const word of [
          SECRET,
          "Answers",
          gone,
          trashed[0],
          '"title"',
          '"cells"',
        ])
          assert.ok(!text.includes(word), word);
      // Only that person's answers went: the owner's answer and the team-list
      // row stay.
      assert.deepEqual(await left(all), [...foreign, ...team].sort());
      const audit = await w.db.query(
        "SELECT row_to_json(a)::text AS text FROM audit a WHERE action='admin.answers.erase'",
      );
      assert.equal(audit.rows.length, 1);
      await namesNoTable(audit.rows[0].text, trashed);
      assert.deepEqual(
        Object.keys(JSON.parse(audit.rows[0].text).details).sort(),
        ["counted", "erased", "remaining", "subjectId"],
      );
      assert.ok(!audit.rows[0].text.includes(SECRET));

      // Above 2000 a request, `remaining` tells the administrator to repeat.
      const many = await rows(second, 2001, w.stranger);
      const strangerErase = `/api/v1/admin/users/${w.stranger.actor.id}/answers/erase`;
      const dry = await send(admin, "POST", strangerErase, { dryRun: true });
      assert.equal(dry.status, 200, dry.body);
      assert.equal(dry.json.counts.answers, 2001);
      // Review F3: the details are counted for the first 2000 only, so a dry
      // run stays bounded; `remaining` names the rest.
      assert.equal(dry.json.remaining, 1);
      const once = await send(admin, "POST", strangerErase, {});
      assert.deepEqual(JSON.parse(once.body), { erased: 2000, remaining: 1 });
      const twice = await send(admin, "POST", strangerErase, {});
      assert.deepEqual(JSON.parse(twice.body), { erased: 1, remaining: 0 });
      assert.deepEqual(await left(many), []);
    },
  );
});

// Review F4: a table the person can no longer open drops out of My answers
// (list, download, erase all) and a named erase there is not-own-answer; the
// cells shown are only the table's columns, never a value stored under a key
// the definition no longer has.
test("DG-615 answers: withdrawn access hides the table and refuses its rows; cells hold only the table's columns", async (t) => {
  const w = await templateWorld(t, { services: { tableErasure: true } });
  const { table, send, rows, left, refused } = helpers(w);
  const me = "/api/v1/me/answers";
  const kept = await table("Answers kept");
  const desk = await w.restricted("Withdrawn desk", w.owner, [
    [w.author, "contributor"],
  ]);
  const lost = await table("Answers withdrawn", desk);
  const mineKept = await rows(kept, 1, w.author);
  const mineLost = await rows(lost, 1, w.author);
  // A cell of a column the table no longer has; the store's byte count
  // grows with it, as a write through the store would count it.
  await w.db.query(
    `WITH o AS (SELECT store_id, octet_length(cells::text) AS before FROM table_rows WHERE id=$1),
      r AS (UPDATE table_rows t SET cells = t.cells || '{"gone":"STRAY-VALUE"}'::jsonb WHERE t.id=$1 RETURNING octet_length(t.cells::text) AS after)
    UPDATE table_stores st SET bytes = st.bytes + r.after - o.before FROM o, r WHERE st.id=o.store_id`,
    [mineKept[0]],
  );
  const listed = async () => {
    const res = await send(w.author, "GET", me);
    assert.equal(res.status, 200, res.body);
    return res.json.tables.map((x) => x.tableId).sort();
  };
  assert.deepEqual(await listed(), [kept, lost].sort());

  await w.db.query(
    "DELETE FROM folder_grants WHERE folder_id=$1 AND object_id=$2",
    [desk.id, w.author.actor.objectId],
  );
  assert.deepEqual(await listed(), [kept]);
  const res = await send(w.author, "GET", me);
  assert.deepEqual(Object.keys(res.json.tables[0].answers[0].cells), ["note"]);
  assert.ok(!res.body.includes("STRAY-VALUE"));
  const exported = await send(w.author, "GET", `${me}/export`);
  assert.equal(exported.status, 200, exported.body);
  assert.deepEqual(
    exported.json.tables.map((x) => x.tableId),
    [kept],
  );
  assert.ok(!exported.body.includes("STRAY-VALUE"));
  assert.ok(!exported.body.includes(mineLost[0]));

  for (const dryRun of [true, false])
    refused(
      await send(w.author, "POST", `${me}/erase`, {
        answers: [{ tableId: lost, rowId: mineLost[0] }],
        dryRun,
      }),
      403,
      "not-own-answer",
    );
  const dry = await send(w.author, "POST", `${me}/erase`, {
    all: true,
    dryRun: true,
  });
  assert.equal(dry.status, 200, dry.body);
  assert.equal(dry.json.counts.answers, 1);
  assert.equal(dry.json.counts.tables, 1);
  const done = await send(w.author, "POST", `${me}/erase`, { all: true });
  assert.deepEqual(done.json, { erased: 1, remaining: 0 });
  assert.deepEqual(await left([...mineKept, ...mineLost]), [...mineLost]);
  // The erasure subtracted what the stray cell added: the kept table's
  // count equals what its rows still hold.
  const { rows: counted } = await w.db.query(
    `SELECT st.bytes::bigint AS bytes,
            COALESCE((SELECT sum(octet_length(r.cells::text)) FROM table_rows r WHERE r.store_id=st.id), 0)::bigint AS held
       FROM table_stores st WHERE st.document_id=$1`,
    [kept],
  );
  assert.equal(counted.length, 1);
  assert.equal(counted[0].bytes, counted[0].held);
});
