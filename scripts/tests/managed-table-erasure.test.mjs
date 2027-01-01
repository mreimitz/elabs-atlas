// DG-615: erasing a table's rows is built and switched off (owner decision
// 2026-12-19). These are the pure parts: the operator setting and the refusal
// before any statement while it is off; slice S5 adds the one caller (the row
// services' erase, reached by the route and the MCP table verb erase), its
// body and its refusal. The database proof (what goes, the receipt, the
// counts, the audit, nothing deleted while off) is
// scripts/integration/managed-table-history.test.mjs.
import assert from "node:assert/strict";
import test from "node:test";
import {
  ManagedConfigError,
  loadManagedConfig,
} from "../../server/managed/config.mjs";
import * as tableRows from "../../server/managed/table-rows.mjs";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { createTableRowServices } from "../../server/managed/table-row-services.mjs";
import { IDS, eraseWorld, namesNoTable } from "./helpers/table-erase-world.mjs";
import {
  BODIES,
  tableRowsError,
} from "../../server/managed/routes/table-rows.mjs";

const STORE = "00000000-0000-4000-8000-0000000000a1";
const ROW = "00000000-0000-4000-8000-0000000000b1";
const guard = {
  actorId: "00000000-0000-4000-8000-0000000000c1",
  epoch: 1,
  credential: {
    kind: "session",
    id: "00000000-0000-4000-8000-0000000000d1",
    version: 1,
  },
};

test("ATLAS_TABLE_ERASURE: on or off, unset is off, anything else stops the start", () => {
  const switchOf = (value) =>
    loadManagedConfig(
      value === undefined ? {} : { ATLAS_TABLE_ERASURE: value },
      { requireDist: false },
    ).services.tableErasure;
  assert.equal(switchOf(undefined), undefined);
  assert.equal(switchOf(""), undefined);
  assert.equal(switchOf("off"), undefined);
  assert.equal(switchOf("on"), true);
  for (const value of ["ON", "yes", "true", "1", "on "])
    assert.throws(
      () => switchOf(value),
      (error) =>
        error instanceof ManagedConfigError &&
        error.setting === "ATLAS_TABLE_ERASURE" &&
        error.message.includes(JSON.stringify(value)),
      value,
    );
});

test("while erasure is off, eraseRows refuses with erasure-off and sends no statement", async () => {
  assert.equal(typeof tableRows.eraseRows, "function");
  const sent = [];
  const db = { query: async (text) => (sent.push(text), { rows: [] }) };
  // Off is every value but exactly `true`: missing, false, the setting's
  // text, a truthy non-boolean.
  for (const enabled of [undefined, false, "on", "off", 1, {}, null])
    await assert.rejects(
      tableRows.eraseRows(db, {
        storeId: STORE,
        guard,
        rows: [{ id: ROW }],
        ...(enabled === undefined ? {} : { enabled }),
      }),
      (error) =>
        error instanceof tableRows.TableRowsError &&
        error.code === "erasure-off",
      String(enabled),
    );
  assert.deepEqual(sent, []);
});

test("while erasure is on, eraseRows sends one guarded statement through erase_table_rows", async () => {
  const sent = [];
  const db = {
    query: async (text, values) => {
      sent.push({ text, values });
      return {
        rows: [{ admitted: 1, chk: { id: STORE, foreign_rows: 0 }, erased: 1 }],
      };
    },
  };
  const result = await tableRows.eraseRows(db, {
    storeId: STORE,
    guard,
    rows: [{ id: ROW }, { id: ROW.toUpperCase() }],
    enabled: true,
  });
  assert.deepEqual(result, { erased: 1 });
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /public\.erase_table_rows\(/);
  assert.match(sent[0].text, /pg_advisory_xact_lock_shared/);
  // The same row named twice is erased once.
  assert.ok(sent[0].values.some((v) => Array.isArray(v) && v.length === 1));
});

// Slice S5: the erase has exactly these ways in. Every route and the MCP verb
// reach eraseRows through table-row-services: its erase (its write: the
// rights check, rows.own and the guard) and, for DG-615 milestones 3 and 4,
// its eraseAnswerBatches (after the person's own read decision or the
// administrator check, with answersOf); nothing else in server/managed
// calls it.
test("eraseRows has exactly two call sites in server/managed: table-row-services.mjs erase and eraseAnswerBatches", () => {
  const root = fileURLToPath(new URL("../../server/managed/", import.meta.url));
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (/\.(mjs|js|ts)$/.test(entry.name)) files.push(path);
    }
  };
  walk(root);
  const sites = [];
  for (const path of files) {
    const lines = readFileSync(path, "utf8").split("\n");
    // The function each call sits in: the nearest enclosing
    // `async name(` method or `async function name(` above it.
    let within = null;
    lines.forEach((line) => {
      const opened = /^\s*async (?:function )?([A-Za-z]\w*)\(/.exec(line);
      if (opened) within = opened[1];
      if (/\beraseRows\(/.test(line) && !/function eraseRows\(/.test(line))
        sites.push(`${relative(root, path)}:${within}`);
    });
  }
  assert.deepEqual(sites.sort(), [
    "table-row-services.mjs:erase",
    "table-row-services.mjs:eraseAnswerBatches",
  ]);
});

const TABLE = "00000000-0000-4000-8000-0000000000e1";
/** Row services over a store that counts the transactions it was asked for. */
function servicesWith(extra = {}) {
  const asked = [];
  const context = {
    settings: { tenantId: "00000000-0000-4000-8000-0000000000f1" },
    store: {
      transaction: async () => {
        asked.push("transaction");
        throw new Error("no statement may run");
      },
      read: async () => {
        asked.push("read");
        throw new Error("no statement may run");
      },
    },
  };
  return { asked, services: createTableRowServices({ context, ...extra }) };
}

test("switched off, the row services' erase answers erasure-off before any transaction, dryRun included", async () => {
  for (const extra of [{}, { tableErasure: false }, { tableErasure: "on" }]) {
    const { asked, services } = servicesWith(extra);
    assert.equal(services.erasureOn(), false);
    for (const dryRun of [undefined, true, false])
      await assert.rejects(
        services.erase({
          actor: { id: guard.actorId },
          documentId: TABLE,
          rows: [{ rowId: ROW }],
          dryRun,
          requestId: "request-1",
        }),
        (error) =>
          error instanceof tableRows.TableRowsError &&
          error.code === "erasure-off",
      );
    assert.deepEqual(asked, []);
  }
  assert.equal(servicesWith({ tableErasure: true }).services.erasureOn(), true);
});

test("switched on, the row services' erase refuses a bad batch before any transaction", async () => {
  const { asked, services } = servicesWith({ tableErasure: true });
  const rows = (n) =>
    Array.from({ length: n }, (_, i) => ({
      rowId: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    }));
  for (const bad of [[], rows(501), undefined])
    await assert.rejects(
      services.erase({ actor: {}, documentId: TABLE, rows: bad }),
      (error) => error.code === "invalid-input",
    );
  await assert.rejects(
    services.erase({ actor: {}, documentId: TABLE, rows: [{ rowId: "x" }] }),
    (error) => error.code === "invalid-input",
  );
  assert.deepEqual(asked, []);
});

test("the erase body: rows of {rowId}, 1 to 500, each once, and dryRun; erasure-off is 409", () => {
  assert.deepEqual(BODIES.erase({ rows: [{ rowId: ROW }], dryRun: true }), {
    dryRun: true,
    rows: [{ rowId: ROW }],
  });
  const many = Array.from({ length: 501 }, (_, i) => ({
    rowId: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
  }));
  for (const body of [
    {},
    { rows: [] },
    { rows: many },
    { rows: [{ rowId: ROW }, { rowId: ROW }] },
    { rows: [{ rowId: ROW, version: 1 }] },
    { rows: [{ rowId: ROW }], cells: {} },
    { rows: [{ rowId: "not-a-row" }] },
  ])
    assert.throws(
      () => BODIES.erase(body),
      (error) =>
        (error.status === 400 && error.code === "invalid-request") ||
        (error instanceof tableRows.TableRowsError &&
          error.code === "invalid-input"),
      JSON.stringify(body).slice(0, 80),
    );
  const off = tableRowsError(new tableRows.TableRowsError("erasure-off"));
  assert.equal(off.status, 409);
  assert.equal(off.code, "erasure-off");
  // Someone else's row under rows.own: the delete's 403.
  const own = tableRowsError(new tableRows.TableRowsError("not-own-row"));
  assert.equal(own.status, 403);
  assert.equal(own.code, "forbidden");
});

test("countErasure is one read-only guarded statement; a foreign row under rows.own refuses", async () => {
  const sent = [];
  const answer = {
    admitted: 1,
    chk: { id: STORE, foreign_rows: 0 },
    rows: 1,
    changes: 2,
    links: 1,
    threads: 1,
    pictures: 0,
  };
  const db = {
    query: async (text, values) => {
      sent.push({ text, values });
      return { rows: [answer] };
    },
  };
  const counts = await tableRows.countErasure(db, {
    storeId: STORE,
    guard,
    rows: [{ id: ROW }],
  });
  assert.deepEqual(counts, {
    rows: 1,
    changes: 2,
    links: 1,
    threads: 1,
    pictures: 0,
  });
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /pg_advisory_xact_lock_shared/);
  assert.doesNotMatch(
    sent[0].text,
    /\b(INSERT|UPDATE table|DELETE|erase_table_rows)\b/,
  );
  answer.chk = { id: STORE, foreign_rows: 1 };
  await assert.rejects(
    tableRows.countErasure(db, {
      storeId: STORE,
      guard,
      rows: [{ id: ROW }],
      ownOnly: true,
    }),
    (error) => error.code === "not-own-row",
  );
});

// DG-590: whoever may only change their own rows can find a deleted answer of
// theirs. The event of their erase names them and counts, never the table, its
// store or a row, always, so it cannot tell a deleted answer from a row.
test("an erase by someone limited to their own rows is recorded with the person and the counts only, one row or several", async () => {
  const w = eraseWorld({ own: true });
  const { bob } = w.people;
  for (const rows of [IDS.rows.slice(0, 1), IDS.rows.slice(1)])
    await w.services.erase({
      actor: bob,
      documentId: IDS.table,
      rows: rows.map((rowId) => ({ rowId })),
      requestId: "request-1",
    });
  assert.equal(w.events.length, 2);
  for (const [at, event] of w.events.entries()) {
    assert.deepEqual(event, {
      actorId: bob.id,
      action: "table.rows.erase",
      requestId: "request-1",
      resourceId: bob.id,
      details: {
        erased: at + 1,
        counted: {
          rows: at + 1,
          changes: 2,
          links: 0,
          threads: 0,
          pictures: 0,
        },
      },
    });
    namesNoTable(event);
  }
  // A dry run records nothing.
  await w.services.erase({
    actor: bob,
    documentId: IDS.table,
    rows: [{ rowId: IDS.rows[0] }],
    dryRun: true,
    requestId: "request-2",
  });
  assert.equal(w.events.length, 2);
});

test("an erase by anyone who may change every row still names the table, its store and the rows", async () => {
  for (const [own, who] of [
    [true, "dana"],
    [false, "bob"],
  ]) {
    const w = eraseWorld({ own });
    const rowIds = IDS.rows.slice(0, 2);
    await w.services.erase({
      actor: w.people[who],
      documentId: IDS.table,
      rows: rowIds.map((rowId) => ({ rowId })),
      requestId: "request-1",
    });
    assert.deepEqual(
      w.events,
      [
        {
          actorId: w.people[who].id,
          action: "table.rows.erase",
          requestId: "request-1",
          resourceId: IDS.table,
          details: {
            tableId: IDS.table,
            storeId: IDS.store,
            rowIds,
            erased: 2,
            counted: { rows: 2, changes: 2, links: 0, threads: 0, pictures: 0 },
          },
        },
      ],
      who,
    );
  }
});

// DG-593: an approval can move the table to Public between the decision and
// the erase. That it waits for the lock is proven by the database suite.
test("an erase holds the store, then asks who holds the rows, before it counts or erases", async () => {
  const order = (sent) =>
    sent.flatMap((text) => {
      if (
        /^SELECT id FROM table_stores WHERE id=.* FOR NO KEY UPDATE$/.test(text)
      )
        return ["lock"];
      if (text.startsWith("SELECT d.head_revision_id AS id")) return ["ask"];
      if (text.includes("erase_table_rows(")) return ["erase"];
      return text.includes("AS foreign_rows") ? ["count"] : [];
    });
  const erase = (w, dryRun) =>
    w.services.erase({
      actor: w.people.bob,
      documentId: IDS.table,
      rows: [{ rowId: IDS.rows[0] }],
      requestId: "request-1",
      ...(dryRun ? { dryRun } : {}),
    });
  const still = eraseWorld();
  await erase(still);
  assert.deepEqual(order(still.sent), ["lock", "ask", "count", "erase"]);
  for (const dryRun of [false, true]) {
    const moved = eraseWorld({ home: STORE });
    await assert.rejects(erase(moved, dryRun), {
      code: "transaction-retry-required",
    });
    // Three tries, and none of them counted, erased or recorded anything.
    assert.deepEqual(order(moved.sent), Array(3).fill(["lock", "ask"]).flat());
    assert.deepEqual(moved.events, []);
  }
});

test("a first row makes no store for a table that went to Public meanwhile", async () => {
  const w = eraseWorld({ stored: false });
  await assert.rejects(
    w.services.add({
      actor: w.people.bob,
      documentId: IDS.table,
      rows: [{ cells: { no: "A1" } }],
    }),
    { code: "transaction-retry-required" },
  );
  const made = w.sent.filter((text) =>
    text.startsWith("INSERT INTO table_stores"),
  );
  assert.equal(made.length, 3);
  for (const text of made)
    assert.match(text, /d\.published_as IS NOT DISTINCT/);
});
