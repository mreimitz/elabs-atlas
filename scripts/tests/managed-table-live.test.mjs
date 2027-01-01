/**
 * DG-589: the table stream's hub (server/managed/table-live.mjs) with fake services and a
 * fake clock, the changes a reader sees, the changes route's refusals and the operator's
 * switch. Access over real grants is proven in scripts/integration/managed-table-live.test.mjs.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import {
  TABLE_LIVE_LIMITS,
  createTableLiveHub,
  wakingOn,
} from "../../server/managed/table-live.mjs";
import { liveChange } from "../../server/managed/table-live-services.mjs";
import {
  tableChangesQuery,
  tableLiveError,
  tableLiveRoutes,
} from "../../server/managed/routes/table-live.mjs";
import { TableRowsError } from "../../server/managed/table-rows.mjs";

const settle = async () => {
  for (let n = 0; n < 20; n++) await new Promise((r) => setImmediate(r));
};

/** Timers that run when `advance` passes them. */
function fakeTimers() {
  let now = 1_000_000;
  let next = 1;
  const due = new Map();
  const add = (fn, ms, every) => {
    const id = next++;
    due.set(id, { fn, at: now + ms, every });
    return id;
  };
  return {
    now: () => now,
    setTimeout: (fn, ms) => add(fn, ms),
    setInterval: (fn, ms) => add(fn, ms, ms),
    clearTimeout: (id) => due.delete(id),
    clearInterval: (id) => due.delete(id),
    async advance(ms) {
      const end = now + ms;
      for (;;) {
        const first = [...due].sort((a, b) => a[1].at - b[1].at)[0];
        if (!first || first[1].at > end) break;
        const [id, timer] = first;
        now = Math.max(now, timer.at);
        if (timer.every) timer.at += timer.every;
        else due.delete(id);
        timer.fn();
        await settle();
      }
      now = end;
      await settle();
    },
    pending: () => due.size,
  };
}

function response() {
  const listeners = {};
  return {
    text: "",
    status: null,
    accepts: true,
    writableLength: 0,
    writableEnded: false,
    destroyed: false,
    writeHead(status) {
      this.status = status;
    },
    write(chunk) {
      this.text += chunk;
      return this.accepts;
    },
    end() {
      this.writableEnded = true;
    },
    on: (name, fn) => (listeners[name] = fn),
    once: (name, fn) => (listeners[name] = fn),
    emit: (name) => listeners[name]?.(),
    events() {
      return [...this.text.matchAll(/event: (\w+)\ndata: (.*)\n/g)].map(
        ([, name, data]) => [name, JSON.parse(data)],
      );
    },
  };
}

/** Tables in memory: `write` adds a change, `refuse` holds who lost access. */
function world(limits) {
  const timers = fakeTimers();
  const tables = new Map();
  const refuse = new Map();
  const calls = { tail: [], raw: 0, admit: 0, beat: 0 };
  const logs = [];
  const tableOf = (id) => {
    if (!tables.has(id))
      tables.set(id, { rows: [], revisionId: "r1", erased: 0, here: [] });
    return tables.get(id);
  };
  const decide = ({ actor, documentId }) => {
    const code = refuse.get(actor.id);
    if (code) throw new StoreError(code);
    return {
      revisionId: tableOf(documentId).revisionId,
      keys: ["a"],
      linkKeys: [],
      editor: !actor.id.startsWith("reader"),
    };
  };
  const live = {
    async tail(ids) {
      calls.tail.push(ids);
      return new Map(
        ids.map((id) => {
          const t = tableOf(id);
          return [
            id,
            {
              storeId: id,
              changeSeq: t.rows.length,
              revisionId: t.revisionId,
              erased: t.erased,
              here: t.here,
            },
          ];
        }),
      );
    },
    async raw({ storeId, after }) {
      calls.raw++;
      const rows = tableOf(storeId).rows.slice(after);
      return { after, upto: after + rows.length, more: false, rows };
    },
    async admit(input) {
      calls.admit++;
      return decide(input);
    },
    async beat(input) {
      calls.beat++;
      return decide(input);
    },
  };
  const hub = createTableLiveHub({
    live,
    clock: timers.now,
    timers,
    limits,
    logger: (entry) => logs.push(entry),
  });
  const actorOf = (id) => ({
    id,
    sessionId: `s-${id}`,
    expiresAt: timers.now() + 24 * 3600_000,
  });
  return {
    hub,
    timers,
    calls,
    logs,
    refuse,
    table: tableOf,
    write(id, value) {
      const t = tableOf(id);
      t.rows.push({
        seq: t.rows.length + 1,
        rowId: "row",
        author: "w",
        name: "Writer",
        via: "browser",
        at: "2026-01-01T00:00:00.000Z",
        added: false,
        deleted: false,
        was: ["a"],
        after: { a: value },
        private: false,
        version: 2,
      });
    },
    async open(id, person = "p", extra = {}) {
      const res = response();
      const actor = actorOf(person);
      await hub.open({
        res,
        actor,
        documentId: id,
        requestId: "req-1",
        reauthenticate: async () => actorOf(person),
        ...extra,
      });
      await settle();
      return res;
    },
  };
}

test("one tail statement a tick for every open table, and none with no table open", async () => {
  const w = world();
  for (let n = 0; n < 30; n++) await w.open(`t${n}`, `p${n}`);
  w.calls.tail.length = 0;
  await w.timers.advance(5000);
  assert.equal(w.calls.tail.length, 5);
  for (const ids of w.calls.tail) assert.equal(ids.length, 30);
  assert.equal(w.calls.raw, 0);
  w.hub.close();
  await w.timers.advance(5000);
  assert.equal(w.calls.tail.length, 5);
  assert.equal(w.timers.pending(), 0);
  assert.deepEqual(w.hub.size(), { streams: 0, tables: 0, reserved: 0 });
});

test("one read of the changes for all streams of a table, one decision for each", async () => {
  const w = world();
  const all = [];
  for (let n = 0; n < 6; n++) all.push(await w.open("t", `p${n}`));
  w.calls.admit = 0;
  w.write("t", "x");
  w.hub.wake("t");
  await settle();
  assert.equal(w.calls.raw, 1);
  assert.equal(w.calls.admit, 6);
  for (const res of all) {
    const [, data] = res.events().find(([name]) => name === "changes");
    assert.deepEqual(data.changes[0].values, { a: "x" });
    assert.match(res.text, /id: 1\nevent: changes/);
  }
  w.hub.close();
});

test("a decision that fails for any other reason sends nothing and tries again", async () => {
  const w = world();
  const res = await w.open("t");
  w.refuse.set("p", "store-unavailable");
  w.write("t", "x");
  await w.timers.advance(2000);
  assert.deepEqual(
    res.events().map(([name]) => name),
    ["open", "here"],
  );
  assert.equal(res.writableEnded, false);
  w.refuse.delete("p");
  await w.timers.advance(1000);
  assert.equal(res.events().at(-1)[0], "changes");
  w.hub.close();
});

test("someone who lost access gets the end and never the change", async () => {
  const w = world();
  const res = await w.open("t");
  w.refuse.set("p", "not-found");
  w.write("t", "never");
  await w.timers.advance(1000);
  assert.deepEqual(res.events().at(-1), ["end", { reason: "access" }]);
  assert.doesNotMatch(res.text, /never/);
  assert.equal(res.writableEnded, true);
  assert.equal(w.hub.size().reserved, 0);
});

test("too far behind, an erased row or a new definition asks for a new read", async () => {
  const w = world({ behind: 3 });
  const res = await w.open("t");
  for (let n = 0; n < 4; n++) w.write("t", n);
  await w.timers.advance(1000);
  assert.deepEqual(res.events().at(-1), [
    "reload",
    { revisionId: "r1", changeSeq: 4 },
  ]);
  assert.equal(w.calls.raw, 0);
  w.table("t").erased = 1;
  await w.timers.advance(1000);
  w.table("t").revisionId = "r2";
  await w.timers.advance(1000);
  assert.deepEqual(
    res.events().map(([name]) => name),
    ["open", "here", "reload", "reload", "reload"],
  );
  assert.equal(res.events().at(-1)[1].revisionId, "r2");
  w.hub.close();
});

test("the bounds: 8 a person and 500 a process, and an operator's own", async () => {
  assert.equal(TABLE_LIVE_LIMITS.perPerson, 8);
  assert.equal(TABLE_LIVE_LIMITS.perProcess, 500);
  assert.equal(TABLE_LIVE_LIMITS.recheckMs, 60000);
  assert.equal(TABLE_LIVE_LIMITS.beatMs, 10000);
  const w = world();
  for (let n = 0; n < 8; n++) await w.open("t", "same");
  await assert.rejects(w.open("t", "same"), { code: "capacity-exceeded" });
  for (let n = 0; n < 492; n++) await w.open("t", `p${n}`);
  await assert.rejects(w.open("t", "late"), { code: "capacity-exceeded" });
  w.hub.close();
  const small = world({ perProcess: 1 });
  const first = await small.open("t", "a");
  await assert.rejects(small.open("t", "b"), { code: "capacity-exceeded" });
  first.emit("close");
  await small.open("t", "b");
  small.hub.close();
});

test("a refused opening writes no byte and gives its place back", async () => {
  const w = world();
  w.refuse.set("p", "not-found");
  const res = response();
  await assert.rejects(
    w.hub.open({
      res,
      actor: { id: "p", expiresAt: 1e15 },
      documentId: "t",
      reauthenticate: async () => {},
    }),
    { code: "not-found" },
  );
  assert.equal(res.status, null);
  assert.equal(res.text, "");
  assert.equal(w.hub.size().reserved, 0);
});

test("a signed-out person's stream ends within 60 seconds", async () => {
  const w = world();
  const res = await w.open("t", "p", {
    reauthenticate: async () => {
      throw Object.assign(new Error("gone"), { code: "session-expired" });
    },
  });
  await w.timers.advance(59000);
  assert.equal(res.writableEnded, false);
  await w.timers.advance(1000);
  assert.deepEqual(res.events().at(-1), ["end", { reason: "session" }]);
});

test("a browser that reads nothing is closed; one that catches up gets what it missed", async () => {
  const w = world();
  const stuck = await w.open("t", "stuck");
  const slow = await w.open("t", "slow");
  stuck.accepts = slow.accepts = false;
  w.write("t", "one");
  await w.timers.advance(1000);
  w.write("t", "two");
  await w.timers.advance(1000);
  assert.doesNotMatch(slow.text, /"two"/);
  slow.accepts = true;
  slow.emit("drain");
  await settle();
  assert.match(slow.text, /"two"/);
  await w.timers.advance(TABLE_LIVE_LIMITS.drainMs);
  assert.equal(stuck.writableEnded, true);
  assert.equal(slow.writableEnded, false);
  w.hub.close();
});

test("a stream beats, keeps the connection warm and ends after its lifetime", async () => {
  const w = world();
  const res = await w.open("t");
  w.calls.beat = 0;
  await w.timers.advance(30000);
  assert.equal(w.calls.beat, 3);
  assert.equal(res.text.match(/: heartbeat/g).length, 3);
  await w.timers.advance(TABLE_LIVE_LIMITS.lifetimeMs);
  assert.deepEqual(res.events().at(-1), ["end", { reason: "lifetime" }]);
});

test("who is here goes only to someone who may edit, once per change of people", async () => {
  const w = world();
  const editor = await w.open("t", "p");
  const reader = await w.open("t", "reader");
  const ada = {
    id: "ada",
    displayName: "Ada",
    markerColor: null,
    seenAt: "2026-01-01T00:00:00.000Z",
  };
  w.table("t").here = [ada];
  await w.timers.advance(1000);
  // A new sign of life of the same people is not news.
  w.table("t").here = [{ ...ada, seenAt: "2026-01-01T00:00:10.000Z" }];
  await w.timers.advance(3000);
  w.write("t", "x");
  await w.timers.advance(1000);
  const here = (res) => res.events().filter(([name]) => name === "here");
  assert.equal(here(editor).filter(([, d]) => d.here.length).length, 1);
  assert.equal(here(reader).length, 0);
  assert.equal(reader.events().at(-1)[0], "changes");
  w.hub.close();
});

test("no log line names a table or a person", async () => {
  const w = world();
  const res = await w.open("table-id-1", "person-id-1");
  w.refuse.set("person-id-1", "forbidden");
  await w.timers.advance(10000);
  assert.equal(res.writableEnded, true);
  assert.ok(w.logs.length > 0);
  assert.doesNotMatch(JSON.stringify(w.logs), /table-id-1|person-id-1/);
});

test("a write of this process wakes the table's streams at once", async () => {
  const woken = [];
  const services = wakingOn(
    {
      add: async () => "added",
      list: async () => "listed",
      change: async () => {
        throw new Error("refused");
      },
    },
    ["add", "change", "erase"],
    () => ({ wake: (id) => woken.push(id) }),
  );
  assert.equal(await services.add({ documentId: "ABC" }), "added");
  assert.equal(await services.list({ documentId: "other" }), "listed");
  await assert.rejects(services.change({ documentId: "x" }));
  assert.deepEqual(woken, ["abc"]);
  assert.equal(services.erase, undefined);
  const off = wakingOn({ add: async () => 1 }, ["add"], () => null);
  assert.equal(await off.add({ documentId: "a" }), 1);
});

test("a change shows the columns of now, a link without its value, a private answer never", () => {
  const row = {
    seq: 4,
    rowId: "r",
    author: "a",
    via: "browser",
    at: "t",
    added: false,
    deleted: false,
    was: ["a", "old"],
    after: { a: null, link: ["x"], old: 2 },
    private: false,
    version: 7,
  };
  const reader = { keys: ["a"], linkKeys: ["link"] };
  const seen = liveChange(row, reader);
  assert.deepEqual(seen.keys, ["a", "link"]);
  assert.deepEqual(seen.values, { a: null });
  assert.equal(seen.version, 7);
  assert.equal(liveChange({ ...row, private: true }, reader), null);
  assert.equal(
    liveChange({ ...row, was: ["old"], after: { old: 3 } }, reader),
    null,
  );
  const moved = liveChange(
    { ...row, was: ["@position"], after: { "@position": "5" } },
    reader,
  );
  assert.equal(moved.op, "move");
  assert.equal(moved.position, "5");
  assert.equal(
    liveChange({ ...row, deleted: true, after: null }, reader).op,
    "delete",
  );
});

test("a value logged while its column was of another type is named without the value", () => {
  const person = "11111111-1111-4111-8111-111111111111";
  const after = { a: person, b: person, c: person, d: "Ana", "@person": {} };
  const row = { seq: 4, rowId: "r", was: [], after, private: false };
  const reader = { keys: ["a", "b", "c", "d"], linkKeys: [] };
  const of = (mark, personKeys) =>
    liveChange(
      { ...row, after: { ...after, ...mark } },
      { ...reader, personKeys },
    );
  const seen = of({ "@person": { a: true, b: true } }, ["a"]);
  assert.deepEqual(seen.keys, ["a", "b", "c", "d"]);
  // `a` is a person now as then, `c` a text someone typed; `b` was a person and is text now.
  assert.deepEqual(seen.values, { a: person, c: person, d: "Ana" });
  const unknown = of({ "@person": null }, ["a"]);
  assert.deepEqual(unknown.keys, ["a", "b", "c", "d"]);
  assert.deepEqual(unknown.values, { d: "Ana" });
  assert.ok(!JSON.stringify([seen, unknown]).includes("@person"));
});

test("the route: query, off switch and an expired number", async () => {
  assert.deepEqual(tableChangesQuery("/x?after=0&limit=500"), {
    after: 0,
    limit: 500,
  });
  for (const query of ["after=01", "after=1.5", "limit=501", "since=1"])
    assert.throws(() => tableChangesQuery(`/x?${query}`), {
      code: "invalid-request",
    });
  const expired = tableLiveError(new TableRowsError("changes-expired"));
  assert.equal(expired.status, 409);
  assert.equal(expired.code, "changes-expired");
  const [route] = tableLiveRoutes;
  await assert.rejects(
    route.handler({
      req: { headers: { accept: "text/event-stream" }, url: "/x" },
      params: {},
      dependencies: {},
    }),
    { status: 503, code: "table-live-disabled" },
  );
});

test("ATLAS_TABLE_LIVE: on or off, unset is off, a typo stops the start", () => {
  const read = (env) => loadManagedConfig(env).services.tableLive;
  for (const env of [{}, { ATLAS_TABLE_LIVE: "" }, { ATLAS_TABLE_LIVE: "off" }])
    assert.equal(read(env), undefined);
  assert.deepEqual(read({ ATLAS_TABLE_LIVE: "on" }), {});
  assert.deepEqual(
    read({
      ATLAS_TABLE_LIVE: "on",
      ATLAS_TABLE_LIVE_STREAMS: "200",
      ATLAS_TABLE_LIVE_STREAMS_PER_PERSON: "4",
    }),
    { perProcess: 200, perPerson: 4 },
  );
  for (const [name, value] of [
    ["ATLAS_TABLE_LIVE", "yes"],
    ["ATLAS_TABLE_LIVE_STREAMS", "0"],
    ["ATLAS_TABLE_LIVE_STREAMS_PER_PERSON", "many"],
  ])
    assert.throws(
      () => read({ [name]: value }),
      (error) => error.setting === name,
    );
});

test("the table stream stands apart from the document rooms and the event stream", async () => {
  for (const file of [
    "table-live.mjs",
    "table-live-services.mjs",
    "routes/table-live.mjs",
  ]) {
    const text = await readFile(
      new URL(`../../server/managed/${file}`, import.meta.url),
      "utf8",
    );
    const imports = [...text.matchAll(/from "([^"]+)"/g)].map((m) => m[1]);
    assert.ok(imports.length > 0);
    for (const name of imports)
      assert.doesNotMatch(name, /collab|event-stream|event-services/, file);
  }
});
