/**
 * DG-594: the `table` tool's verbs `history` and `restore` over `/mcp` on real personal
 * API keys, on its own database (the composed server, the same history services as
 * `GET /tables/{id}/rows/{rowId}/changes` and `POST /tables/{id}/restore`). Every rights
 * rule reads the raw tool answer: a key whose person may not read the table gets
 * not-found, a Reader through a single-asset grant reads a row's changes and is refused a
 * restore (forbidden, its dryRun too), and `rows.own` keeps a contributor off a whole-table
 * restore and someone else's row. A restore's dryRun writes nothing; the restore itself is
 * written as a new change by the key's person, through `mcp`.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { call, templateWorld } from "./template-versions-fixture.mjs";
import { CONTENT_RENDERER } from "../../server/managed/source-selection.mjs";
import { MCP_PATH } from "../../server/managed/routes/mcp.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

const apiKeyPepper = Buffer.alloc(32, 9).toString("base64url");

const tableText = (rows) => `table: 1
title: Orders
one: order
columns:
  - { key: no, label: Order, type: text }
  - { key: days, label: Days, type: number }
rows: ${JSON.stringify(rows)}
views:
  - { id: all, name: All orders, kind: grid }
`;

test("DG-594 table history and restore over MCP, as the key's person", async (t) => {
  const w = await templateWorld(t, {
    services: { apiKeyPepper, mcpEnabled: true },
  });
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
  const log = async (id) =>
    (
      await w.db.query(
        `SELECT c.seq, c.row_id, c.actor, c.via FROM table_row_changes c
           JOIN table_stores s ON s.id=c.store_id WHERE s.document_id=$1 ORDER BY c.seq`,
        [id],
      )
    ).rows;
  const changeSeq = async (id) =>
    Number(
      (
        await w.db.query(
          "SELECT change_seq FROM table_stores WHERE document_id=$1",
          [id],
        )
      ).rows[0].change_seq,
    );

  // Each person's own personal API key; /mcp authenticates it as that person.
  const keys = new Map();
  for (const who of [owner, author, reader, stranger]) {
    const made = await w.post(who, "/api/v1/me/api-keys", {
      name: "history",
      validity: "7d",
    });
    assert.equal(made.status, 201, made.body);
    keys.set(who, made.json.secret);
  }
  let rpcId = 1;
  /** One `table` tools/call on the person's key: the raw tool answer. */
  const tool = async (who, args) => {
    const text = JSON.stringify({
      jsonrpc: "2.0",
      id: rpcId++,
      method: "tools/call",
      params: { name: "table", arguments: args },
    });
    const response = await call(w.port, MCP_PATH, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${keys.get(who)}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "Content-Length": String(Buffer.byteLength(text)),
        // The table tool is in the opt-in tables group.
        "Atlas-Tool-Groups": "tables",
      },
      body: text,
    });
    assert.equal(response.status, 200, response.body);
    const result = response.json.result;
    assert.ok(result, response.body);
    return {
      ok: result.isError !== true,
      value: JSON.parse(result.content[0].text),
    };
  };
  const refused = (answer, code) => {
    assert.equal(answer.ok, false, JSON.stringify(answer.value));
    assert.equal(answer.value.code, code, JSON.stringify(answer.value));
  };

  const plain = await table("Plain", { change: "contributors" });
  const ownRows = await table("Own rows", {
    change: "contributors",
    own: true,
  });
  await assetReader(plain, reader);

  await t.test(
    "history and a restore over MCP: the dryRun writes nothing, the restore is the key's person's change through mcp",
    async () => {
      const [row] = await add(author, plain, [{ no: "A-1", days: 3 }]);
      await patch(author, plain, row, { no: "A-2" });
      const cell = { scope: "cell", rowId: row, key: "no", seq: 1 };
      const before = { seq: await changeSeq(plain), log: await log(plain) };

      const listed = await tool(owner, {
        verb: "restore",
        table: plain,
        ...cell,
        dryRun: true,
      });
      assert.equal(listed.ok, true, JSON.stringify(listed.value));
      assert.deepEqual(
        {
          ...listed.value,
          table: listed.value.table.id,
        },
        {
          verb: "restore",
          table: plain,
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
        },
      );
      // The dryRun wrote nothing: the same change number, log and cells.
      assert.equal(await changeSeq(plain), before.seq);
      assert.deepEqual(await log(plain), before.log);
      assert.equal((await rows(owner, plain)).get(row).cells.no, "A-2");

      const done = await tool(owner, {
        verb: "restore",
        table: plain,
        ...cell,
        basedOn: listed.value.basedOn,
      });
      assert.equal(done.ok, true, JSON.stringify(done.value));
      assert.equal(done.value.changeSeq, 3);
      assert.equal(done.value.dryRun, undefined);
      assert.equal((await rows(owner, plain)).get(row).cells.no, "A-1");
      // A list made before the restore no longer holds.
      refused(
        await tool(owner, {
          verb: "restore",
          table: plain,
          ...cell,
          basedOn: listed.value.basedOn,
        }),
        "cell-changed",
      );

      // The reader (one asset grant) reads the row's changes over MCP.
      const seen = await tool(reader, {
        verb: "history",
        table: plain,
        rowId: row,
      });
      assert.equal(seen.ok, true, JSON.stringify(seen.value));
      assert.equal(seen.value.rowId, row);
      assert.deepEqual(
        seen.value.changes.map((c) => [
          c.seq,
          c.actor,
          c.via,
          c.kind,
          c.before,
          c.after,
        ]),
        [
          [3, owner.actor.id, "mcp", "change", { no: "A-2" }, { no: "A-1" }],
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
      assert.equal(seen.value.nextBefore, null);
      // Paged: one change, then the rest from nextBefore.
      const first = await tool(owner, {
        verb: "history",
        table: plain,
        rowId: row,
        limit: 1,
      });
      assert.deepEqual(
        first.value.changes.map((c) => c.seq),
        [3],
      );
      assert.equal(first.value.nextBefore, 3);
      const rest = await tool(owner, {
        verb: "history",
        table: plain,
        rowId: row,
        before: first.value.nextBefore,
      });
      assert.deepEqual(
        rest.value.changes.map((c) => c.seq),
        [2, 1],
      );
    },
  );

  await t.test(
    "rights: a stranger gets not-found, a reader is refused a restore, rows.own keeps a contributor to their own rows",
    async () => {
      const [row] = await add(author, plain, [{ no: "R-1", days: 1 }]);
      await patch(author, plain, row, { days: 2 });
      const seq = await changeSeq(plain);
      const logged = await log(plain);

      refused(
        await tool(stranger, { verb: "history", table: plain, rowId: row }),
        "not-found",
      );
      for (const dryRun of [true, false]) {
        refused(
          await tool(stranger, {
            verb: "restore",
            table: plain,
            scope: "row",
            rowId: row,
            seq: seq - 1,
            dryRun,
          }),
          "not-found",
        );
        refused(
          await tool(reader, {
            verb: "restore",
            table: plain,
            scope: "row",
            rowId: row,
            seq: seq - 1,
            dryRun,
          }),
          "forbidden",
        );
      }
      // Nothing was written by any refusal.
      assert.equal(await changeSeq(plain), seq);
      assert.deepEqual(await log(plain), logged);
      assert.equal((await rows(owner, plain)).get(row).cells.days, 2);

      // rows.own: the author's own row, the owner's row and the whole table.
      const [mine] = await add(author, ownRows, [{ no: "O-1", days: 1 }]);
      await patch(author, ownRows, mine, { days: 5 });
      const [theirs] = await add(owner, ownRows, [{ no: "O-2", days: 1 }]);
      await patch(owner, ownRows, theirs, { days: 6 });
      const ownSeq = await changeSeq(ownRows);
      refused(
        await tool(author, {
          verb: "restore",
          table: ownRows,
          scope: "table",
          seq: 1,
          dryRun: true,
        }),
        "forbidden",
      );
      refused(
        await tool(author, {
          verb: "restore",
          table: ownRows,
          scope: "row",
          rowId: theirs,
          seq: 3,
        }),
        "forbidden",
      );
      assert.equal(await changeSeq(ownRows), ownSeq);
      const own = await tool(author, {
        verb: "restore",
        table: ownRows,
        scope: "row",
        rowId: mine,
        seq: 1,
      });
      assert.equal(own.ok, true, JSON.stringify(own.value));
      assert.equal((await rows(owner, ownRows)).get(mine).cells.days, 1);
      assert.equal((await rows(owner, ownRows)).get(theirs).cells.days, 6);
      const last = (await log(ownRows)).at(-1);
      assert.equal(last.actor, author.actor.id);
      assert.equal(last.via, "mcp");
    },
  );
  await t.test(
    "deleted lists a table's deleted rows; restore scope row to the delete's seq minus 1 brings one back, under rows.own only one's own (DG-585)",
    async () => {
      const doc = await table("Deleted over MCP", {
        change: "contributors",
        own: true,
      });
      await assetReader(doc, reader);
      const [theirs] = await add(owner, doc, [{ no: "D-1", days: 1 }]);
      const [mine] = await add(author, doc, [{ no: "D-2", days: 2 }]);
      for (const [who, rowId] of [
        [owner, theirs],
        [author, mine],
      ]) {
        const res = await send(who, "DELETE", rowsPath(doc), {
          rows: [{ rowId }],
        });
        assert.equal(res.status, 200, res.body);
      }
      const deleteSeq = new Map(
        (
          await w.db.query(
            `SELECT c.row_id, c.seq FROM table_row_changes c JOIN table_stores s ON s.id=c.store_id
              WHERE s.document_id=$1 AND c.after IS NULL`,
            [doc],
          )
        ).rows.map((r) => [r.row_id, Number(r.seq)]),
      );

      // A reader lists them over MCP, newest delete first, paged.
      const listed = await tool(reader, { verb: "deleted", table: doc });
      assert.equal(listed.ok, true, JSON.stringify(listed.value));
      assert.equal(listed.value.verb, "deleted");
      assert.equal(listed.value.table.id, doc);
      assert.equal(typeof listed.value.asOf, "string");
      assert.equal(listed.value.nextBefore, null);
      assert.deepEqual(
        listed.value.rows.map((r) => [r.rowId, r.seq, r.actor, r.cells]),
        [
          [mine, deleteSeq.get(mine), author.actor.id, { no: "D-2", days: 2 }],
          [
            theirs,
            deleteSeq.get(theirs),
            owner.actor.id,
            { no: "D-1", days: 1 },
          ],
        ],
      );
      const first = await tool(reader, {
        verb: "deleted",
        table: doc,
        limit: 1,
      });
      assert.deepEqual(
        first.value.rows.map((r) => r.rowId),
        [mine],
      );
      assert.equal(first.value.nextBefore, deleteSeq.get(mine));
      const rest = await tool(reader, {
        verb: "deleted",
        table: doc,
        before: first.value.nextBefore,
      });
      assert.deepEqual(
        rest.value.rows.map((r) => r.rowId),
        [theirs],
      );
      refused(
        await tool(stranger, { verb: "deleted", table: doc }),
        "not-found",
      );

      // rows.own: the contributor may not bring back the owner's row.
      const seq = await changeSeq(doc);
      for (const dryRun of [true, false])
        refused(
          await tool(author, {
            verb: "restore",
            table: doc,
            scope: "row",
            rowId: theirs,
            seq: deleteSeq.get(theirs) - 1,
            dryRun,
          }),
          "forbidden",
        );
      assert.equal(await changeSeq(doc), seq);
      // Their own comes back, with its id and cells, through mcp.
      const own = await tool(author, {
        verb: "restore",
        table: doc,
        scope: "row",
        rowId: mine,
        seq: deleteSeq.get(mine) - 1,
      });
      assert.equal(own.ok, true, JSON.stringify(own.value));
      assert.deepEqual(
        own.value.rows.map((r) => [r.rowId, r.action]),
        [[mine, "add"]],
      );
      const now = await rows(owner, doc);
      assert.deepEqual(now.get(mine).cells, { no: "D-2", days: 2 });
      assert.equal(now.has(theirs), false);
      const last = (await log(doc)).at(-1);
      assert.equal(last.actor, author.actor.id);
      assert.equal(last.via, "mcp");
      const after = await tool(reader, { verb: "deleted", table: doc });
      assert.deepEqual(
        after.value.rows.map((r) => r.rowId),
        [theirs],
      );
    },
  );
  await t.test(
    "while erasure is switched off the verb erase answers erasure-off and changes nothing, its dryRun too (DG-615 S5)",
    async () => {
      const doc = await table("Erase off over MCP", { change: "contributors" });
      const [row] = await add(owner, doc, [{ no: "MCP-KEEP", days: 1 }]);
      const talk = await w.post(owner, `/api/v1/documents/${doc}/comments`, {
        anchor: { kind: "row", rowId: row },
        body: "MCP-OFF-TALK",
      });
      assert.equal(talk.status, 201, talk.body);
      const state = async () => ({
        rows: [...(await rows(owner, doc)).keys()],
        log: await log(doc),
        ...(
          await w.db.query(
            `SELECT (SELECT count(*)::int FROM comment_threads WHERE document_id=$1) AS threads,
                    (SELECT count(*)::int FROM table_erasures e JOIN table_stores s ON s.id=e.store_id
                      WHERE s.document_id=$1) AS receipts,
                    (SELECT count(*)::int FROM audit WHERE action='table.rows.erase') AS audit`,
            [doc],
          )
        ).rows[0],
      });
      const before = await state();
      assert.deepEqual(before.rows, [row]);
      assert.equal(before.threads, 1);
      for (const dryRun of [true, false])
        refused(
          await tool(owner, {
            verb: "erase",
            table: doc,
            rows: [{ rowId: row }],
            dryRun,
          }),
          "erasure-off",
        );
      assert.deepEqual(await state(), before);
    },
  );
});

test("DG-615 S5 the table tool's erase over MCP, switched on: the dryRun's counts, the erase, the audit, the delete's rights", async (t) => {
  const w = await templateWorld(t, {
    services: { apiKeyPepper, mcpEnabled: true, tableErasure: true },
  });
  const { owner } = w;
  const reader = await w.employee("Reader");
  const made = await w.store.transaction((tx) =>
    tx.documents.createWithRevision({
      folderId: w.brand.id,
      ownerId: owner.actor.id,
      title: "Erase over MCP",
      kind: "table",
      visibility: "shared",
      revision: {
        sourceBytes: Buffer.from(tableText({ change: "contributors" })),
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
  const doc = made.document?.id ?? made.id;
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
  const added = await w.post(owner, `/api/v1/tables/${doc}/rows`, {
    rows: [
      { cells: { no: "MCP-GONE", days: 1 } },
      { cells: { no: "MCP-STAYS", days: 2 } },
    ],
  });
  assert.equal(added.status, 201, added.body);
  const [gone, kept] = added.json.rows.map((r) => r.id);
  const talk = await w.post(owner, `/api/v1/documents/${doc}/comments`, {
    anchor: { kind: "row", rowId: gone },
    body: "MCP-ERASE-TALK",
  });
  assert.equal(talk.status, 201, talk.body);

  const keys = new Map();
  for (const who of [owner, reader]) {
    const key = await w.post(who, "/api/v1/me/api-keys", {
      name: "erase",
      validity: "7d",
    });
    assert.equal(key.status, 201, key.body);
    keys.set(who, key.json.secret);
  }
  let rpcId = 1;
  const tool = async (who, args) => {
    const text = JSON.stringify({
      jsonrpc: "2.0",
      id: rpcId++,
      method: "tools/call",
      params: { name: "table", arguments: args },
    });
    const response = await call(w.port, MCP_PATH, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${keys.get(who)}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "Content-Length": String(Buffer.byteLength(text)),
        "Atlas-Tool-Groups": "tables",
      },
      body: text,
    });
    assert.equal(response.status, 200, response.body);
    const result = response.json.result;
    assert.ok(result, response.body);
    return {
      ok: result.isError !== true,
      value: JSON.parse(result.content[0].text),
    };
  };
  const state = async () =>
    (
      await w.db.query(
        `SELECT (SELECT count(*)::int FROM table_rows r JOIN table_stores s ON s.id=r.store_id WHERE s.document_id=$1) AS rows,
                (SELECT count(*)::int FROM table_row_changes c JOIN table_stores s ON s.id=c.store_id WHERE s.document_id=$1) AS changes,
                (SELECT count(*)::int FROM comment_threads WHERE document_id=$1) AS threads,
                (SELECT count(*)::int FROM table_erasures e JOIN table_stores s ON s.id=e.store_id WHERE s.document_id=$1) AS receipts,
                (SELECT count(*)::int FROM audit WHERE action='table.rows.erase' AND resource_id::text=$1::text) AS audit`,
        [doc],
      )
    ).rows[0];
  const before = await state();
  const erase = (who, extra = {}) =>
    tool(who, { verb: "erase", table: doc, rows: [{ rowId: gone }], ...extra });

  // A Reader is refused as the delete refuses them, its dryRun too.
  for (const extra of [{}, { dryRun: true }]) {
    const answer = await erase(reader, extra);
    assert.equal(answer.ok, false, JSON.stringify(answer.value));
    assert.equal(answer.value.code, "forbidden", JSON.stringify(answer.value));
  }
  assert.deepEqual(await state(), before);

  const dry = await erase(owner, { dryRun: true });
  assert.equal(dry.ok, true, JSON.stringify(dry.value));
  assert.equal(dry.value.verb, "erase");
  assert.equal(dry.value.table.id, doc);
  assert.equal(dry.value.dryRun, true);
  assert.deepEqual(dry.value.counts, {
    rows: 1,
    changes: 1,
    links: 0,
    threads: 1,
    pictures: 0,
  });
  assert.equal(dry.value.erased, 1);
  assert.deepEqual(await state(), before, "the dryRun wrote nothing");

  const real = await erase(owner);
  assert.equal(real.ok, true, JSON.stringify(real.value));
  assert.equal(real.value.erased, 1);
  assert.equal(real.value.counts, undefined);
  assert.ok(!JSON.stringify(real.value).includes("MCP-GONE"));
  const after = await state();
  assert.deepEqual(
    {
      rows: before.rows - after.rows,
      changes: before.changes - after.changes,
      threads: before.threads - after.threads,
    },
    { rows: 1, changes: 1, threads: 1 },
  );
  assert.equal(after.receipts - before.receipts, 1);
  assert.equal(after.audit - before.audit, 1);
  const [event] = (
    await w.db.query(
      "SELECT actor_id, details FROM audit WHERE action='table.rows.erase' AND resource_id::text=$1",
      [doc],
    )
  ).rows;
  assert.equal(event.actor_id, owner.actor.id);
  assert.deepEqual(event.details.rowIds, [gone]);
  assert.ok(!JSON.stringify(event).includes("MCP-"));
  const left = await w.get(owner, `/api/v1/tables/${doc}/rows`);
  assert.deepEqual(
    left.json.rows.map((r) => r.id),
    [kept],
  );
});
