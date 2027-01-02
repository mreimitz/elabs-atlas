/**
 * DG-589: what others change in a table and who is in it, on its own database: the changes
 * page over HTTP (session), and the table's stream (`Accept: text/event-stream`), here over
 * the composed server and over a second server process (helpers/table-live-worker.mjs). Every access rule reads the raw answer: someone without read access gets 404, a removed
 * column's cells and a private form answer never leave the server, and a reader whose access
 * is taken away receives nothing written since.
 */
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { request } from "node:http";
import { performance } from "node:perf_hooks";
import test from "node:test";
import { call, templateWorld } from "./template-versions-fixture.mjs";
import { CONTENT_RENDERER } from "../../server/managed/source-selection.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

const tableText = ({ days = true, own = false } = {}) => `table: 1
title: Orders
one: order
columns:
  - { key: no, label: Order, type: text }
${days ? "  - { key: days, label: Days, type: number }\n" : ""}rows: ${JSON.stringify({ change: "contributors", ...(own ? { own: true } : {}) })}
views:
  - { id: all, name: All orders, kind: grid }
`;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const frames = (text) =>
  text
    .split("\n\n")
    .slice(0, -1)
    .map((block) => {
      const frame = {};
      for (const line of block.split("\n")) {
        const at = line.indexOf(": ");
        if (at > 0) frame[line.slice(0, at)] = line.slice(at + 2);
      }
      return { ...frame, data: frame.data && JSON.parse(frame.data) };
    });
const readings = {
  of(name) {
    return this.frames().filter((f) => f.event === name);
  },
  changes() {
    return this.of("changes").flatMap((f) => f.data.changes);
  },
  here() {
    return this.of("here")
      .at(-1)
      ?.data.here.map((p) => p.displayName);
  },
  async until(predicate, ms, what) {
    const end = Date.now() + ms;
    while (!predicate(this)) {
      if (Date.now() > end)
        throw new Error(`Timed out waiting for ${what}: ${this.text}`);
      await pause(5);
    }
  },
};

/** An open stream of the composed server. */
function openStream(port, who, documentId, { after, lastEventId } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: "127.0.0.1",
        port,
        path: `/api/v1/tables/${documentId}/changes${after === undefined ? "" : `?after=${after}`}`,
        headers: {
          Accept: "text/event-stream",
          ...(who ? { Cookie: `__Host-atlas_session=${who.token}` } : {}),
          ...(lastEventId === undefined
            ? {}
            : { "Last-Event-ID": String(lastEventId) }),
        },
        agent: false,
      },
      (res) => {
        const conn = {
          ...readings,
          status: res.statusCode,
          headers: res.headers,
          text: "",
          ended: false,
          frames() {
            return frames(this.text);
          },
          close: () => req.destroy(),
        };
        res.setEncoding("utf8");
        res.on("data", (chunk) => (conn.text += chunk));
        res.on("close", () => (conn.ended = true));
        res.on("error", () => {});
        resolve(conn);
      },
    );
    req.on("error", reject);
    req.end();
  });
}

test("DG-589 live changes and presence of a table", async (t) => {
  const w = await templateWorld(t, {
    services: { tableLive: { perPerson: 3 } },
    seams: { tableLiveLimits: { beatMs: 1000 } },
  });
  const { owner, author, stranger } = w;
  const reader = await w.employee("Reader");

  const table = async (title, shape) => {
    const made = await w.store.transaction((tx) =>
      tx.documents.createWithRevision({
        folderId: w.brand.id,
        ownerId: owner.actor.id,
        title,
        kind: "table",
        visibility: "shared",
        revision: {
          sourceBytes: Buffer.from(tableText(shape)),
          actorId: owner.actor.id,
          valid: true,
          schemaVersion: "1",
          rendererVersion: CONTENT_RENDERER,
        },
        audit: {
          actorId: owner.actor.id,
          action: "table-live.fixture",
          requestId: randomUUID(),
        },
      }),
    );
    return made.document?.id ?? made.id;
  };
  const setReader = (documentId, who, on = true) =>
    w.store.transaction(
      async (tx) => {
        if (on)
          await tx.query(
            "INSERT INTO asset_grants (id,document_id,tenant_id,principal_type,object_id,role) VALUES ($1,$2,$3,'user',$4,'reader')",
            [randomUUID(), documentId, tenantId, who.actor.objectId],
          );
        else
          await tx.query(
            "DELETE FROM asset_grants WHERE document_id=$1 AND object_id=$2",
            [documentId, who.actor.objectId],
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
    return res.json.rows;
  };
  const patch = async (who, id, rowId, version, cells) => {
    const res = await send(who, "PATCH", rowsPath(id), {
      rows: [{ rowId, version, cells }],
    });
    assert.equal(res.status, 200, res.body);
    return version + 1;
  };
  const changes = (who, id, query = "") =>
    w.get(who, `/api/v1/tables/${id}/changes${query}`);
  const saveHead = async (id, shape) =>
    assert.ok(await w.save(owner, id, tableText(shape)));

  /** Another server process (table-live-worker.mjs): its own store connection and hub. */
  const otherProcess = async (st, limits = {}) => {
    const url = new URL(process.env.ATLAS_DB_TEST_URL);
    url.pathname = `/${w.db.database}`;
    const child = fork(
      new URL("./helpers/table-live-worker.mjs", import.meta.url),
      { serialization: "advanced" },
    );
    const calls = new Map();
    const streams = new Map();
    child.on("message", ({ id, stream, value, error, text, ended }) => {
      if (stream !== undefined) {
        const conn = streams.get(stream);
        if (text !== undefined) conn.text += text;
        if (ended) conn.ended = true;
        return;
      }
      const { resolve, reject } = calls.get(id);
      calls.delete(id);
      if (error) reject(Object.assign(new Error(error.message), error));
      else resolve(value);
    });
    child.on("exit", (code) => {
      for (const { reject } of calls.values())
        reject(new Error(`the other process ended (${code})`));
    });
    const ask = (op, args) =>
      new Promise((resolve, reject) => {
        const id = randomUUID();
        calls.set(id, { resolve, reject });
        child.send({ id, op, args });
      });
    st.after(async () => {
      const gone = once(child, "exit");
      await ask("end").catch(() => child.kill());
      await gone;
    });
    await ask("start", { connectionString: url.href, limits });
    assert.notEqual(child.pid, process.pid);
    return {
      about: (args) => ask("about", args),
      async open(who, documentId) {
        const stream = randomUUID();
        const conn = {
          ...readings,
          text: "",
          ended: false,
          frames() {
            return frames(this.text);
          },
          drop: () => ask("drop", { stream }),
        };
        streams.set(stream, conn);
        await ask("open", { stream, actor: who.actor, documentId });
        return conn;
      },
    };
  };

  await t.test("the page: changes after a number, who and where", async () => {
    const id = await table("Page");
    await setReader(id, reader);
    const start = (await changes(author, id)).json;
    assert.deepEqual(start.changes, []);
    assert.equal(start.changeSeq, 0);
    assert.equal(start.more, false);
    const [row] = await add(author, id, [{ no: "A-1", days: 3 }]);
    const v2 = await patch(owner, id, row.id, row.version, { days: 4 });
    const res = await changes(reader, id, "?after=0");
    assert.equal(res.status, 200, res.body);
    assert.equal(res.headers["cache-control"], "no-store");
    assert.deepEqual(
      res.json.changes.map(({ seq, rowId, op, keys, author: by }) => ({
        seq,
        rowId,
        op,
        keys,
        by,
      })),
      [
        {
          seq: 1,
          rowId: row.id,
          op: "add",
          keys: ["no", "days"],
          by: author.actor.id,
        },
        {
          seq: 2,
          rowId: row.id,
          op: "set",
          keys: ["days"],
          by: owner.actor.id,
        },
      ],
    );
    assert.deepEqual(res.json.changes[1].values, { days: 4 });
    assert.equal(res.json.changes[1].version, v2);
    assert.equal(res.json.changes[0].version, row.version);
    assert.deepEqual(res.json.people.map((p) => p.displayName).sort(), [
      "Author",
      "Owner",
    ]);
    const first = (await changes(reader, id, "?after=0&limit=1")).json;
    assert.equal(first.more, true);
    assert.equal(first.changeSeq, 1);
    assert.equal(first.changes.length, 1);
    const none = await changes(stranger, id, "?after=0");
    assert.equal(none.status, 404, none.body);
    assert.equal(none.json.code, "not-found");
    for (const query of ["?after=-1", "?after=x", "?limit=501", "?limit=0"])
      assert.equal((await changes(author, id, query)).status, 400, query);
  });

  await t.test(
    "a removed column's cells never leave the server, a private answer only to who sees it",
    async () => {
      const id = await table("Private");
      const [row] = await add(author, id, [{ no: "A-1", days: 7321 }]);
      await saveHead(id, { days: false });
      const { rows } = await w.db.query(
        "SELECT id FROM table_stores WHERE document_id=$1",
        [id],
      );
      // No form writes yet: two private answers, put in place as a form would leave them:
      // one there now (its log carries no mark), one deleted since (only the log's mark).
      const secret = randomUUID();
      const gone = randomUUID();
      await w.db.query(
        `INSERT INTO table_rows (store_id, id, position, cells, created_by, updated_by, private_answer)
         VALUES ($1, $2, 1000, '{"no":"SECRET-ANSWER"}'::jsonb, $3, $3, true)`,
        [rows[0].id, secret, author.actor.id],
      );
      await w.db.query(
        `INSERT INTO table_row_changes (store_id, seq, row_id, actor, via, before, after)
         VALUES ($1, 2, $2, $4, 'browser', NULL, '{"no":"SECRET-ANSWER"}'::jsonb),
                ($1, 3, $3, $4, 'browser', '{"no":"SECRET-TWO","@private":true}'::jsonb, NULL)`,
        [rows[0].id, secret, gone, author.actor.id],
      );
      await w.db.query("UPDATE table_stores SET change_seq=3 WHERE id=$1", [
        rows[0].id,
      ]);
      // Whoever reads the draft sees the answers (DG-590), never the mark or the column.
      const seen = await changes(owner, id, "?after=0");
      assert.deepEqual(
        seen.json.changes.map((c) => [c.rowId, c.op, c.values?.no]),
        [
          [row.id, "add", "A-1"],
          [secret, "add", "SECRET-ANSWER"],
          [gone, "delete", undefined],
        ],
      );
      assert.doesNotMatch(seen.body, /7321|SECRET-TWO|@private|days/);
      // As the move to Public leaves the store: whoever opens the document there does not.
      const [later] = await add(author, id, [{ no: "A-2" }]);
      await w.db.query("UPDATE table_stores SET history_from=1 WHERE id=$1", [
        rows[0].id,
      ]);
      const res = await changes(owner, id, "?after=1");
      assert.equal(res.status, 200, res.body);
      assert.equal(res.json.changeSeq, 4);
      assert.deepEqual(
        res.json.changes.map((c) => c.rowId),
        [later.id],
      );
      assert.deepEqual(res.json.changes[0].keys, ["no"]);
      assert.doesNotMatch(res.body, /7321|SECRET|days/);
      for (const id of [secret, gone]) assert.ok(!res.body.includes(id));
      const conn = await openStream(w.port, owner, id, { after: 1 });
      await conn.until((c) => c.changes().length === 1, 3000, "the change");
      assert.equal(conn.frames().findLast((f) => f.id).id, "4");
      assert.doesNotMatch(conn.text, /7321|SECRET|"days"/);
      for (const id of [secret, gone]) assert.ok(!conn.text.includes(id));
      conn.close();
    },
  );

  await t.test("changes no longer kept answer changes-expired", async () => {
    const id = await table("Expired");
    const [row] = await add(author, id, [{ no: "A-1", days: 1 }]);
    await patch(author, id, row.id, row.version, { days: 2 });
    await w.db.query(
      "DELETE FROM table_row_changes c USING table_stores s WHERE s.id=c.store_id AND s.document_id=$1 AND c.seq=1",
      [id],
    );
    const res = await changes(author, id, "?after=0");
    assert.equal(res.status, 409, res.body);
    assert.equal(res.json.code, "changes-expired");
    assert.equal((await changes(author, id, "?after=1")).status, 200);
    assert.equal((await changes(author, id, "?after=99")).status, 409);
    const conn = await openStream(w.port, author, id, { after: 0 });
    await conn.until((c) => c.of("reload").length === 1, 3000, "a reload");
    assert.equal(conn.changes().length, 0);
    conn.close();
  });

  await t.test("the stream: a write reaches an open table", async (st) => {
    const id = await table("Stream");
    await setReader(id, reader);
    const [row] = await add(author, id, [{ no: "A-1", days: 0 }]);
    const conn = await openStream(w.port, reader, id);
    assert.equal(conn.status, 200);
    assert.match(conn.headers["content-type"], /^text\/event-stream/);
    await conn.until((c) => c.of("open").length === 1, 2000, "the open frame");
    assert.equal(conn.of("open")[0].data.changeSeq, 1);

    const other = await otherProcess(st);
    const far = await other.open(reader, id);
    const near = [];
    const across = [];
    let version = row.version;
    for (let n = 1; n <= 20; n++) {
      const from = performance.now();
      version = await patch(author, id, row.id, version, { days: n });
      const has = (c) => c.changes().some((x) => x.values.days === n);
      await Promise.all([
        conn
          .until(has, 3000, `change ${n}`)
          .then(() => near.push(performance.now() - from)),
        far
          .until(has, 3000, `change ${n} elsewhere`)
          .then(() => across.push(performance.now() - from)),
      ]);
      await pause(53 * (n % 7));
    }
    const median = (list) => {
      const sorted = [...list].sort((a, b) => a - b);
      return (sorted[9] + sorted[10]) / 2;
    };
    st.diagnostic(
      `same process: median ${median(near).toFixed(0)} ms, maximum ${Math.max(...near).toFixed(0)} ms; other process: median ${median(across).toFixed(0)} ms, maximum ${Math.max(...across).toFixed(0)} ms`,
    );
    assert.ok(median(near) <= 200, `median ${median(near)} ms`);
    assert.ok(Math.max(...across) <= 1500, `max ${Math.max(...across)} ms`);

    // A reconnect after change 5 gets exactly the changes since, once each.
    const again = await openStream(w.port, reader, id, { lastEventId: 5 });
    await again.until((c) => c.changes().length >= 16, 3000, "the changes");
    assert.deepEqual(
      again.changes().map((c) => c.seq),
      Array.from({ length: 16 }, (_, n) => n + 6),
    );
    again.close();
    conn.close();
  });

  await t.test("a new definition asks for a new read", async () => {
    const id = await table("Definition");
    const conn = await openStream(w.port, author, id);
    await conn.until((c) => c.of("open").length === 1, 2000, "open");
    await saveHead(id, { days: false });
    await conn.until((c) => c.of("reload").length === 1, 3000, "the reload");
    assert.notEqual(
      conn.of("reload")[0].data.revisionId,
      conn.of("open")[0].data.revisionId,
    );
    conn.close();
  });

  await t.test(
    "someone whose access is taken away receives nothing written since",
    async () => {
      const id = await table("Revoked");
      await setReader(id, reader);
      const [row] = await add(author, id, [{ no: "A-1", days: 1 }]);
      const conn = await openStream(w.port, reader, id);
      await conn.until((c) => c.of("open").length === 1, 2000, "open");
      const v2 = await patch(author, id, row.id, row.version, { days: 2 });
      await conn.until((c) => c.changes().length === 1, 2000, "a change");
      await setReader(id, reader, false);
      await patch(author, id, row.id, v2, { days: 987654 });
      await conn.until((c) => c.ended, 3000, "the end");
      assert.deepEqual(conn.of("end")[0].data, { reason: "access" });
      assert.doesNotMatch(conn.text, /987654/);
      const refused = await send(reader, "PATCH", rowsPath(id), {
        rows: [{ rowId: row.id, version: v2 + 1, cells: { days: 5 } }],
      });
      assert.equal(refused.status, 404, refused.body);
    },
  );

  await t.test(
    "lost access ends a silent stream at the next beat",
    async () => {
      const id = await table("Silent");
      await setReader(id, reader);
      const conn = await openStream(w.port, reader, id);
      await conn.until((c) => c.of("open").length === 1, 2000, "open");
      await setReader(id, reader, false);
      await conn.until((c) => c.ended, 4000, "the end");
      assert.deepEqual(conn.of("end")[0].data, { reason: "access" });
    },
  );

  await t.test("who is here, in both processes, and who left", async (st) => {
    const id = await table("Presence");
    await setReader(id, reader);
    const other = await otherProcess(st, { beatMs: 1000 });
    const mine = await openStream(w.port, author, id);
    const quiet = await openStream(w.port, reader, id);
    await mine.until((c) => c.here()?.length === 2, 3000, "two people");
    const theirs = await other.open(owner, id);
    await mine.until((c) => c.here()?.includes("Owner"), 3000, "the owner");
    await theirs.until((c) => c.here()?.includes("Author"), 3000, "the author");
    // Someone who may only read is told nobody is here.
    await add(author, id, [{ no: "A-1" }]);
    await quiet.until((c) => c.changes().length === 1, 3000, "the added row");
    await pause(1200);
    assert.equal(quiet.of("here").length, 0);
    assert.deepEqual((await changes(reader, id)).json.here, []);
    assert.ok(
      (await changes(author, id)).json.here.some(
        (p) => p.displayName === "Owner",
      ),
    );
    // Only the one presence row per person, and no change of the table.
    const { rows } = await w.db.query(
      "SELECT count(*)::int AS n FROM asset_presence WHERE document_id=$1",
      [id],
    );
    assert.equal(rows[0].n, 3);
    const left = Date.now();
    await theirs.drop();
    await mine.until((c) => !c.here().includes("Owner"), 31000, "the leaving");
    st.diagnostic(`left after ${Date.now() - left} ms`);
    assert.ok(mine.here().includes("Author"));
    mine.close();
    quiet.close();
  });

  await t.test("the stream's bounds and refusals", async () => {
    const id = await table("Bounds");
    assert.equal((await openStream(w.port, null, id)).status, 401);
    assert.equal((await openStream(w.port, stranger, id)).status, 404);
    const bad = await openStream(w.port, author, id, { lastEventId: "x" });
    assert.equal(bad.status, 400);
    const open = [];
    for (let n = 0; n < 3; n++) open.push(await openStream(w.port, author, id));
    assert.deepEqual(
      open.map((c) => c.status),
      [200, 200, 200],
    );
    const over = await openStream(w.port, author, id);
    assert.equal(over.status, 429);
    await over.until((c) => c.ended, 1000, "the refusal");
    assert.match(over.text, /capacity-exceeded/);
    // The page still answers, which is what the browser falls back to.
    assert.equal((await changes(author, id, "?after=0")).status, 200);
    open.forEach((c) => c.close());
  });

  await t.test("which rows a person may change", async (st) => {
    const other = await otherProcess(st);
    const id = await table("Rights");
    const own = await table("Own rights", { own: true });
    await setReader(id, reader);
    const right = async (who, documentId) =>
      (await other.about({ actor: who.actor, documentId })).rowsRight;
    assert.equal(await right(author, id), "all");
    assert.equal(await right(author, own), "own");
    assert.equal(await right(reader, id), "none");
    await assert.rejects(right(stranger, id), { code: "not-found" });
  });
});
