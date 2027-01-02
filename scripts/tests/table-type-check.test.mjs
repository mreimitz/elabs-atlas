/**
 * DG-593: a row write beside a save that changes a column's type
 * (server/managed/table-type-check.mjs): what stops a write and what does not, how often the
 * server does it again, what it sends then, and that no writer of cells goes without. Also that
 * the write's own statement asks first whether anything changed (migration 183). Over a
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
import { proposalMergeMode } from "../../server/managed/proposal-merge.mjs";
import { SHOWN_IN_PUBLIC } from "../../server/managed/table-in-public.mjs";
import { storeBehind } from "../../server/managed/table-published.mjs";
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
  await typeCheck(same.tx, same.opened, same.opened.d.id)(["who", "firm"]);
  assert.equal(same.sent.length, 1, "the same version is not read again");
  for (const now of [
    yaml([WHO, FIRM], "Trips"),
    yaml([WHO.replace("Who", "Visitor"), FIRM]),
    yaml([FIRM, WHO, "key: more, label: More, type: number"]),
    // Another column's type.
    yaml([WHO, FIRM]).replace("label: No, type: text", "label: No, type: date"),
  ]) {
    const w = documentAt(now);
    await typeCheck(w.tx, w.opened, w.opened.d.id)(["who", "firm"]);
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
      typeCheck(w.tx, w.opened, w.opened.d.id)(keys),
      changed(people),
      now ?? "no document",
    );
  }
});

test("a check that is not told what the right was decided for is a program error, at once", () => {
  const { tx, opened, sent } = documentAt(undefined);
  for (const missing of [undefined, null, "", {}, 1])
    assert.throws(
      () => typeCheck(tx, opened, missing),
      (error) =>
        error instanceof TypeError &&
        /the document that held the store/.test(error.message),
      String(missing),
    );
  assert.deepEqual(sent, [], "thrown before anything is asked");
});

// A stable state must never count as moved: every write there would be refused
// as busy. Each state as the server reads it, and then the same table with its
// rows held by another document.
test("an ordinary write goes on in every state a table can be in, and stops in each once another document holds the rows", async () => {
  const [draft, there] = [randomUUID(), randomUUID()];
  const [head, older, shown] = [randomUUID(), randomUUID(), randomUUID()];
  const table = tableOf(BEFORE);
  const inPublic = (documentId, revisionId) => ({
    documentId,
    revisionId,
    columns: table.columns,
    retyped: new Map(),
  });
  // While the document in Public is in the Trash, the rights are the draft's.
  const trashed = await storeBehind(
    {
      query: async () => ({
        rows: [
          {
            id: randomUUID(),
            kind: "table",
            document_id: there,
            created_at: new Date(0),
            in_trash: true,
          },
        ],
      }),
    },
    { documentId: draft, tenantId: randomUUID() },
  );
  assert.deepEqual([trashed.documentId, trashed.ownerId], [draft, there]);
  const opened = { d: { id: draft }, table, revisionId: head };
  const own = { id: head, shown: null, home: null };
  const moved = { id: head, shown, home: there };
  const behind = inPublic(there, shown);
  for (const [state, read, now, heldBy] of [
    ["a draft only, its first row too", opened, own, draft],
    [
      "a draft beside a fixed copy in Public",
      { ...opened, d: { id: draft, publishedAs: there } },
      own,
      draft,
    ],
    [
      "the table in Public itself",
      { ...opened, d: { id: draft, publicationId: randomUUID() } },
      own,
      draft,
    ],
    ["a draft whose rows are in Public", { ...opened, behind }, moved, there],
    [
      "the same, the document in Public in the Trash",
      { ...opened, behind },
      moved,
      trashed.ownerId,
    ],
    // `withPublicTypes` answers no `behind` then.
    [
      "the same, the document in Public without a version",
      opened,
      { ...moved, shown: null },
      there,
    ],
    [
      "read as published, its rows in Public",
      { ...opened, revisionId: older, publicationId: randomUUID(), behind },
      moved,
      there,
    ],
    [
      "read as published, its rows here and its newest version another one",
      {
        ...opened,
        revisionId: older,
        publicationId: randomUUID(),
        behind: { ...inPublic(draft, head), published: true },
      },
      own,
      draft,
    ],
  ]) {
    const check = (home) =>
      typeCheck(
        {
          async query(text) {
            assert.match(text, /^SELECT d\.head_revision_id AS id/, state);
            return { rows: [{ ...now, home }] };
          },
        },
        read,
        heldBy,
      );
    for (const keys of [["who", "firm"], []]) {
      await check(now.home)(keys);
      for (const home of [
        randomUUID(),
        ...(now.home === null ? [there] : [null]),
      ])
        await assert.rejects(check(home)(keys), changed([]), state);
    }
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

/** The three writers of cells, each with a row of its own. */
const WRITES = (cells) => [
  [addRows, [{ cells }]],
  [setRows, [{ id: randomUUID(), version: 1, cells }]],
  [restoreRows, [{ id: randomUUID(), position: "1", cells, createdBy: null }]],
];
/** Runs `write` with `check` over a database that answers `answer`; `{ sent, asked }`. */
async function written(write, rows, answer, prepared) {
  const sent = [];
  const asked = [];
  const check = async (keys) => {
    asked.push(keys);
  };
  if (prepared !== undefined) check.prepared = prepared;
  const db = {
    async query(text, values) {
      // A prepared statement is sent as one object.
      sent.push(
        typeof text === "string"
          ? { text, values }
          : { text: text.text, values: text.values ?? values },
      );
      return { rows: [answer] };
    },
  };
  await write(db, {
    storeId: randomUUID(),
    guard: {
      actorId: randomUUID(),
      epoch: 1,
      credential: { kind: "session", id: randomUUID(), version: "1" },
    },
    columns: [{ key: "no", type: "text" }],
    rows,
    via: "browser",
    check,
    // What follows the check is not asked here: the answer names no rows.
  }).catch(() => {});
  return { sent, asked };
}

test("a write asks in its own statement whether the definition still stands", async () => {
  const prepared = {
    document: randomUUID(),
    head: randomUUID(),
    shown: null,
  };
  for (const [write, rows] of WRITES({ no: "V-1" })) {
    for (const [unchanged, asks] of [
      [true, 0],
      [false, 1],
      [null, 1],
      [undefined, 1],
    ]) {
      const { sent, asked } = await written(
        write,
        rows,
        { admitted: 1, unchanged },
        prepared,
      );
      assert.equal(asked.length, asks, `${write.name}: ${unchanged}`);
      assert.ok(sent[0].text.startsWith("WITH "), write.name);
    }
    // Called on the row of the locking step, never inside it: that step is
    // materialized, so it answers only once the lock is granted.
    const { sent } = await written(write, rows, { admitted: 1 }, prepared);
    const { text, values } = sent[0];
    const lock = text.match(/^s AS MATERIALIZED \((.*)\),?$/m);
    assert.ok(lock, write.name);
    assert.match(lock[1], / FOR NO KEY UPDATE OF st$/);
    assert.ok(!lock[1].includes("table_definition_unchanged"), write.name);
    const call = text.match(
      /^fits AS MATERIALIZED \(SELECT public\.table_definition_unchanged\(s\.id, \$(\d+)::uuid, \$(\d+)::uuid, \$(\d+)::uuid\) AS unchanged FROM s\),?$/m,
    );
    assert.ok(call, text);
    assert.deepEqual(
      call.slice(1).map((n) => values[n - 1]),
      [prepared.document, prepared.head, prepared.shown],
    );
    assert.equal(text.match(/table_definition_unchanged/g).length, 1);
    // A check that cannot name what it was prepared from is always asked.
    const plain = await written(write, rows, { admitted: 1 }, null);
    assert.ok(!plain.sent[0].text.includes("table_definition_unchanged"));
    assert.equal(plain.asked.length, 1);
  }
});

// Nothing of the definition counts for these, but the rows may be in Public by now.
test("a write that touches no cell asks too, in its own statement", async () => {
  const prepared = { document: randomUUID(), head: randomUUID(), shown: null };
  const row = { id: randomUUID(), version: 1 };
  for (const [what, write, rows] of [
    ["an empty new row", addRows, [{ cells: {} }]],
    ["a row that only moves", setRows, [{ ...row, cells: {}, position: "5" }]],
  ])
    for (const [unchanged, asks] of [
      [true, []],
      [false, [[]]],
    ]) {
      const { sent, asked } = await written(
        write,
        rows,
        { admitted: 1, unchanged },
        prepared,
      );
      assert.match(sent[0].text, /table_definition_unchanged/, what);
      assert.deepEqual(asked, asks, what);
    }
});

test("what a write was prepared from, where it writes", () => {
  const id = randomUUID();
  const [old, shown] = [randomUUID(), randomUUID()];
  const table = tableOf(BEFORE);
  const opened = { d: { id }, table, revisionId: old };
  const behind = (documentId) => ({
    documentId,
    revisionId: shown,
    columns: table.columns,
    retyped: new Map(),
  });
  const of = (more) => typeCheck(null, { ...opened, ...more }, id).prepared;
  assert.deepEqual(of({}), { document: id, head: old, shown: null });
  // A draft whose rows are in Public: both versions count, and the draft is asked about.
  assert.deepEqual(of({ behind: behind(randomUUID()) }), {
    document: id,
    head: old,
    shown,
  });
  // Read as published, its rows here: the newest version of that moment counts.
  assert.deepEqual(of({ publicationId: randomUUID(), behind: behind(id) }), {
    document: id,
    head: shown,
    shown: null,
  });
  // Read as published, its rows with the table in Public: its own text does not count.
  assert.deepEqual(
    of({ publicationId: randomUUID(), behind: behind(randomUUID()) }),
    { document: id, head: null, shown },
  );
  // Without a version only the check itself can tell.
  assert.equal(of({ revisionId: null }), null);
});

// What the rule answers is held in scripts/integration/managed-table-publishing.test.mjs.
test("migration 183 reads by the rule of SHOWN_IN_PUBLIC, with a snapshot of its own", () => {
  const sql = readFileSync(
    new URL(
      "../../server/managed/migrations/183-table-definition-unchanged.sql",
      import.meta.url,
    ),
    "utf8",
  );
  const code = sql.replace(/^--.*$/gm, "");
  const plain = (text) => text.replaceAll("public.", "").replace(/\s+/g, " ");
  assert.ok(plain(code).includes(plain(SHOWN_IN_PUBLIC)));
  assert.match(
    code,
    /RETURNS boolean\s+LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog,public AS/,
  );
  assert.doesNotMatch(
    code,
    /\b(?:STABLE|IMMUTABLE|SECURITY DEFINER|EXECUTE)\b/,
  );
  assert.match(
    code,
    /REVOKE ALL ON FUNCTION public\.table_definition_unchanged\(uuid, uuid, uuid, uuid\) FROM PUBLIC;/,
  );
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

test("no store is made for a table that went to Public since it was read", async () => {
  const [documentId, publishedAs] = [randomUUID(), randomUUID()];
  const make = async (given, made) => {
    const sent = [];
    const done = createStore(
      {
        async query(text, values) {
          sent.push({ text, values });
          return { rows: made && sent.length === 1 ? [{ id: made }] : [] };
        },
      },
      { documentId, ...given },
    );
    return { sent, done };
  };
  const clause = /AND d\.published_as IS NOT DISTINCT FROM \$4::uuid FOR SHARE/;
  const store = randomUUID();
  for (const given of [null, publishedAs]) {
    const { sent, done } = await make(
      { publishedAs: given, storeId: store },
      store,
    );
    assert.deepEqual(await done, { storeId: store });
    assert.equal(sent.length, 1, "no statement more than before");
    assert.match(sent[0].text, clause);
    assert.equal(sent[0].values[3], given);
    const gone = await make({ publishedAs: given });
    await assert.rejects(gone.done, changed([]));
  }
  // Who does not say asks nothing, and is answered as before.
  const plain = await make({});
  await assert.rejects(plain.done, { code: "invalid-input" });
  assert.doesNotMatch(plain.sent[0].text, /published_as/);
  assert.equal(plain.sent[0].values.length, 3);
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
      "removeAll",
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
      /(?<!function )\b(addRows|setRows|restoreRows|deleteRows|removeAll)\(\s*tx,\s*\{/g,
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
      /await typeCheck\(\s*tx,\s*opened,\s*heldBy,?\s*\)\(/,
    );
  assert.equal(history.match(/repeatOnTypeChange\(/g).length, 2);
  const services = readFileSync(
    new URL("table-row-services.mjs", folder),
    "utf8",
  );
  const removes = services.indexOf("await deleteRows(tx, {");
  assert.match(services.slice(removes - 400, removes), /await w\.check\(/);
  // A restore deletes through `removeAll`, which hands on all it was given.
  assert.equal(history.match(/await removeAll\(/g).length, 1);
  assert.match(
    history,
    /function removeAll\(tx, \{ rows, \.\.\.rest \}, wrote\)/,
  );
  assert.match(history, /await deleteRows\(tx, \{ \.\.\.rest, rows: part \}\)/);
  for (const [text, at] of [
    [services, removes],
    [history, history.indexOf("await removeAll(")],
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
    /^await rowsFollow\([^;]*\{\s*publishes: false,?\s*\}\);/.test(
      code.slice(index),
    ),
  );
  assert.deepEqual(
    atOnce.map(({ index }) => inside(index)),
    ["appendAgain"],
  );
});

test("an approval holds all its tables once, before it writes any table", () => {
  const text = readFileSync(
    new URL("../../server/managed/review-services.mjs", import.meta.url),
    "utf8",
  );
  const from = text.indexOf("  async function approveIn(");
  const approval = text.slice(from, text.indexOf("\n  }\n", from));
  const at = (words, after = 0) => {
    const index = approval.indexOf(words, after);
    assert.notEqual(index, -1, words);
    return index;
  };
  // The documents of the tables are locked with the request's own.
  assert.match(
    approval.slice(at("await lockPublished("), at("tx.idempotency.lockOnly(")),
    /tables\?\.documents/,
  );
  // One call in each of the three ways: into a folder, to a document there, and
  // to a document there as a merge with what was published since.
  const calls = [...approval.matchAll(/await holdTables\(\);/g)].map(
    ({ index }) => index,
  );
  const other = at("const run = togetherRun(");
  assert.equal(calls.length, 3);
  assert.ok(at("const folderPlan = await draftPlan(") < calls[0]);
  assert.ok(calls[0] < at("approveIntoFolder(") && calls[0] < other);
  assert.ok(at(": await draftPlan(", other) < calls[1]);
  assert.match(
    approval.slice(0, calls[1]),
    /if \(!merging && !sent\) $/,
    "a merge does not hold them here",
  );
  // A merge locks documents until its parts are planned: documents come before
  // tables, so it holds the tables after that, directly before it writes the version
  // it publishes. Its save before that writes no table: neither kind is merged.
  for (const kind of ["table", "workbook"])
    assert.equal(proposalMergeMode(kind), null, kind);
  const merge = at("preparedCommands.execute(");
  assert.ok(calls[1] < merge);
  assert.ok(at("await requireShownCharts(", merge) < calls[2]);
  assert.ok(at("await draftPlan(", merge) < calls[2]);
  assert.ok(at("await productDefaultsPublished(", merge) < calls[2]);
  assert.match(
    approval.slice(calls[2]),
    /^await holdTables\(\);\s*const d = await tx\.documents\.append\(/,
  );
  for (const write of ["await rowsFollow(", "await publishDocumentProposal("])
    assert.ok(calls[2] < at(write), write);
  // Without tables it asks the database nothing.
  assert.match(
    approval.slice(at("const holdTables = ")),
    /^const holdTables = async \(\) => \{\s*if \(tables\)\s*await tablePublishing\(\)\.holdAll\(/,
  );
});
