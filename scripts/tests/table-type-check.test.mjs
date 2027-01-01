/**
 * DG-593: a row write beside a save that changes a column's type
 * (server/managed/table-type-check.mjs): what stops a write and what does not, how often the
 * server does it again, what it sends then, and that no writer of cells goes without. Over a
 * recording database double, which runs no SQL: that the lock and the second read really order the
 * two is proven in scripts/integration/managed-table-links.test.mjs, with two connections.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/table-type-check.test.mjs
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { loadTable } from "../../src/spec/table-source.mjs";
import {
  addRows,
  createStore,
  restoreRows,
  setRows,
} from "../../server/managed/table-rows.mjs";
import {
  TYPE_CHECK_TRIES,
  asSent,
  repeatOnTypeChange,
  typeCheck,
} from "../../server/managed/table-type-check.mjs";

const SUPPLIERS = randomUUID();
const yaml = (columns, title = "Visits") => `table: 1
title: ${title}
one: visit
columns:
  - { key: no, label: No, type: text }
${columns.map((column) => `  - { ${column} }\n`).join("")}views:
  - { id: all, name: All, kind: grid }
`;
const WHO = "key: who, label: Who, type: person";
const FIRM = `key: firm, label: Firm, type: link, table: ws/${SUPPLIERS}`;
const BEFORE = yaml([WHO, FIRM]);
const tableOf = (text) => loadTable(text).source;

/** A transaction whose document is at `now`: undefined for the version the write was prepared from. */
function documentAt(now, { document = randomUUID(), names = [] } = {}) {
  const old = randomUUID();
  const head = now === undefined ? old : now === null ? null : randomUUID();
  const sent = [];
  return {
    opened: {
      d: { id: document },
      table: tableOf(BEFORE),
      revisionId: old,
    },
    sent,
    tx: {
      async query(text, values) {
        sent.push({ text, values });
        if (text.startsWith("SELECT d.head_revision_id"))
          return { rows: head ? [{ id: head }] : [] };
        if (text.startsWith("SELECT source_bytes"))
          return { rows: [{ source_bytes: Buffer.from(now) }] };
        if (text.includes("FROM subjects")) return { rows: names };
        throw new Error(`unexpected statement: ${text}`);
      },
    },
  };
}
const changed = (people) => (error) => {
  assert.equal(error.code, "transaction-retry-required");
  assert.equal(error.typesChanged, true);
  assert.deepEqual(error.people, people);
  return true;
};

test("a write goes on beside a change that is none of its columns' types", async () => {
  const same = documentAt(undefined);
  await typeCheck(same.tx, same.opened)(["who", "firm"]);
  assert.equal(same.sent.length, 1, "the same version is not read again");
  for (const now of [
    yaml([WHO, FIRM], "Trips"),
    yaml([WHO.replace("Who", "Visitor"), FIRM]),
    yaml([FIRM, WHO, "key: more, label: More, type: number"]),
    // Another column's type.
    yaml([WHO, FIRM]).replace("label: No, type: text", "label: No, type: date"),
  ]) {
    const w = documentAt(now);
    await typeCheck(w.tx, w.opened)(["who", "firm"]);
  }
});

test("a write stops when a column it touches has another type, points elsewhere or is gone", async () => {
  for (const [now, keys, people] of [
    [yaml([WHO.replace("person", "text"), FIRM]), ["no", "who"], ["who"]],
    [yaml([FIRM]), ["who"], ["who"]],
    [yaml([WHO, FIRM.replace(SUPPLIERS, randomUUID())]), ["firm"], []],
    [yaml([WHO]), ["firm"], []],
    ["table: nonsense", ["no"], []],
    [null, ["no"], []],
  ]) {
    const w = documentAt(now);
    await assert.rejects(
      typeCheck(w.tx, w.opened)(keys),
      changed(people),
      now ?? "no document",
    );
  }
});

test("the server does a stopped write again, three times in all, and no other refusal", async () => {
  const stop = (people = []) =>
    Object.assign(new Error("changed"), {
      typesChanged: true,
      people,
      texts: [],
    });
  const given = [];
  assert.equal(
    await repeatOnTypeChange(async (people) => {
      given.push([...people]);
      // Found in a chain of causes too: services wrap what the store throws.
      if (given.length === 1)
        throw new Error("outer", { cause: stop(["who"]) });
      if (given.length === 2) throw stop(["lead"]);
      return "written";
    }),
    "written",
  );
  assert.deepEqual(given, [[], ["who"], ["who", "lead"]]);
  for (const [error, tries] of [
    [stop(), TYPE_CHECK_TRIES],
    [new Error("cell-changed"), 1],
  ]) {
    let count = 0;
    await assert.rejects(
      repeatOnTypeChange(async () => {
        count++;
        throw error;
      }),
      (thrown) => thrown === error,
    );
    assert.equal(count, tries);
  }
  assert.equal(TYPE_CHECK_TRIES, 3);
});

test("a person sent for a column that is text by now is written as the name, never as an id", async () => {
  const [known, unknown] = [randomUUID(), randomUUID()];
  const now = yaml([WHO.replace("person", "text"), FIRM]);
  const w = documentAt(now, { names: [{ id: known, name: "Ana Lima" }] });
  const rows = [
    { id: 1, cells: { no: known, who: known.toUpperCase() } },
    { id: 2, cells: { who: unknown } },
    { id: 3, cells: { who: "Somebody" } },
    { id: 4, cells: { who: null } },
  ];
  const context = { tenantId: randomUUID(), table: tableOf(now) };
  assert.deepEqual(
    await asSent(w.tx, { ...context, people: new Set(["who"]) }, rows),
    [
      { id: 1, cells: { no: known, who: "Ana Lima" } },
      { id: 2, cells: { who: null } },
      { id: 3, cells: { who: "Somebody" } },
      { id: 4, cells: { who: null } },
    ],
  );
  assert.deepEqual(w.sent[0].values[0], context.tenantId);
  // A first try, and a column that is a Person column again: as sent, and nothing is asked.
  const quiet = documentAt(now);
  assert.equal(
    await asSent(quiet.tx, { ...context, people: new Set() }, rows),
    rows,
  );
  assert.equal(
    await asSent(
      quiet.tx,
      { ...context, table: tableOf(BEFORE), people: new Set(["who"]) },
      rows,
    ),
    rows,
  );
  assert.deepEqual(quiet.sent, []);
});

test("a write checks its columns after its statement and before it reads the answer", async () => {
  const store = randomUUID();
  const row = randomUUID();
  const columns = [
    { key: "no", type: "text" },
    { key: "who", type: "person" },
  ];
  const guard = {
    actorId: randomUUID(),
    epoch: 1,
    credential: { kind: "session", id: randomUUID(), version: "1" },
  };
  // An answer every one of them would refuse: the check must come first.
  const answer = {
    admitted: 1,
    clashes: [{ id: row, found: false }],
    taken: [row],
    chk: { taken_ids: true, foreign_rows: 1 },
  };
  const cells = { no: "V-1", who: null };
  for (const [write, rows] of [
    [addRows, [{ cells }]],
    [setRows, [{ id: row, version: 1, cells }]],
    [
      restoreRows,
      [{ id: row, position: "1", cells: { no: "V-1" }, createdBy: null }],
    ],
  ]) {
    const order = [];
    await assert.rejects(
      write(
        {
          async query() {
            order.push("write");
            return { rows: [answer] };
          },
        },
        {
          storeId: store,
          guard,
          columns,
          rows,
          via: "browser",
          check: async (keys) => {
            order.push(keys.sort().join());
            throw new Error("stopped by the check");
          },
        },
      ),
      /stopped by the check/,
      write.name,
    );
    assert.deepEqual(
      order,
      // Only an edit can empty a cell: a new row has none there.
      ["write", write === setRows ? "no,who" : "no"],
      write.name,
    );
  }
});

test("the first row's store is made under a shared lock on its document", async () => {
  const sent = [];
  await createStore(
    {
      async query(text) {
        sent.push(text);
        return { rows: [{ id: randomUUID() }] };
      },
    },
    { documentId: randomUUID() },
  );
  assert.match(
    sent[0],
    /^INSERT INTO table_stores.* FOR SHARE OF d ON CONFLICT/,
  );
});

// Every call of a writer of cells. One without `check` must be named here with its reason.
test("no writer of cells goes without the check", () => {
  const folder = new URL("../../server/managed/", import.meta.url);
  const without = {
    // Locks the store, then reads the definition (`lockAnswerStore`).
    "form-answers.mjs": ["addRows", "setRows"],
    // Right after `lockStore`, before the plan is made: counted below.
    "table-history.mjs": [
      "deleteRows",
      "setRows",
      "restoreRows",
      "restoreRows",
    ],
    // A choice's new word and a new table's rows: in the save of the definition itself.
    // A delete writes no cell but says which were people: it checks before, counted below.
    "table-row-services.mjs": ["setRows", "addRows", "deleteRows"],
  };
  const found = {};
  for (const file of readdirSync(folder, { recursive: true })) {
    if (!file.endsWith(".mjs") || file === "table-rows.mjs") continue;
    const text = readFileSync(new URL(file, folder), "utf8");
    for (const m of text.matchAll(
      /\b(addRows|setRows|restoreRows|deleteRows)\(tx, \{/g,
    )) {
      let depth = 0;
      let end = m.index + m[0].length - 1;
      do {
        if (text[end] === "{") depth++;
        if (text[end] === "}") depth--;
        end++;
      } while (depth);
      if (!/\bcheck: w\.check\b/.test(text.slice(m.index, end)))
        (found[file] ??= []).push(m[1]);
    }
  }
  assert.deepEqual(found, without);
  const history = readFileSync(new URL("table-history.mjs", folder), "utf8");
  const locks = [...history.matchAll(/await lockStore\(tx, store\)/g)];
  assert.equal(locks.length, 2);
  for (const { index } of locks)
    assert.match(
      history.slice(index, index + 400),
      /await typeCheck\(tx, opened\)\(/,
    );
  assert.equal(history.match(/repeatOnTypeChange\(/g).length, 2);
  const services = readFileSync(
    new URL("table-row-services.mjs", folder),
    "utf8",
  );
  const removes = services.indexOf("await deleteRows(tx, {");
  assert.match(services.slice(removes - 400, removes), /await w\.check\(/);
  for (const [text, at] of [
    [services, removes],
    [history, history.indexOf("await deleteRows(tx, {")],
  ])
    assert.match(
      text.slice(at, at + 400),
      /columns: (w|opened)\.table\.columns/,
    );
});

test("every place where an approval can write a table's text lets its rows follow", () => {
  const text = readFileSync(
    new URL("../../server/managed/review-services.mjs", import.meta.url),
    "utf8",
  );
  const heads = [
    ...text.matchAll(/^ {2,4}(?:async function (\w+)|async (\w+))\(/gm),
  ];
  const inside = (index) => {
    const head = heads.findLast((found) => found.index < index);
    return head[1] ?? head[2];
  };
  // Where a table never gets to: packages, the server's own version, a switched
  // reference and a planned append (only kinds that hold others), and the kinds
  // that are copied along. A new place belongs to one side or the other.
  const noTable = {
    packageSubmission: 1,
    switchedHead: 1,
    updatedAlong: 1,
    appendPlanned: 1,
    publishServerRevision: 2,
    publishPackageVersion: 1,
  };
  const found = {};
  const code = text.replace(/^\s*(?:\/\/|\*).*$/gm, (line) =>
    " ".repeat(line.length),
  );
  const appends = [...code.matchAll(/\bdocuments\.append\(/g)];
  const follows = [...code.matchAll(/await rowsFollow\(/g)];
  for (const [n, { index }] of appends.entries()) {
    const next = appends[n + 1]?.index ?? Infinity;
    const where = inside(index);
    const followed = follows.some(
      (call) =>
        call.index > index && call.index < next && inside(call.index) === where,
    );
    if (!followed) found[where] = (found[where] ?? 0) + 1;
  }
  assert.deepEqual(found, noTable);
  assert.equal(follows.length, appends.length - 7);
  // A fixed copy is asked about by the publication that follows. The one place
  // that publishes nothing asks at once.
  const atOnce = follows.filter(({ index }) =>
    /^await rowsFollow\([^;]*\{ publishes: false \}\);/.test(code.slice(index)),
  );
  assert.deepEqual(
    atOnce.map(({ index }) => inside(index)),
    ["appendAgain"],
  );
});
