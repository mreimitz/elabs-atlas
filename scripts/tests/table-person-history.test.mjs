/**
 * DG-593: what a logged value means in the column as it is now
 * (server/managed/table-person-history.mjs), and the mark every change carries for it. Over a
 * recording database double, which runs no SQL: that the stored marks are right, and that history,
 * restore and undelete answer by them, is proven in scripts/integration/managed-table-links.test.mjs.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/table-person-history.test.mjs
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { copyTableRows } from "../../server/managed/composition.mjs";
import { VERSIONS_MAX } from "../../server/managed/table-in-public.mjs";
import {
  restorePlan,
  rowsThen,
  shownChange,
} from "../../server/managed/table-history.mjs";
import {
  NOT_KNOWN,
  asColumnsNow,
  typesInVersions,
  unsureValue,
  wasPerson,
} from "../../server/managed/table-person-history.mjs";
import {
  addRows,
  convertColumnCells,
  copyRows,
  deleteRows,
  fitCell,
  removeColumnCells,
  restoreRows,
  setRows,
} from "../../server/managed/table-rows.mjs";
import { tableHistoryError } from "../../server/managed/routes/table-history.mjs";
import { TableRowsError } from "../../server/managed/table-rows.mjs";

const ANA = randomUUID();
const ROW = randomUUID();
const PEOPLE = { "@person": { who: true } };
const NONE = { "@person": {} };
const yaml = (type) => `table: 1
title: Visits
one: visit
columns:
  - { key: no, label: No, type: text }
${type ? `  - { key: who, label: Who, type: ${type} }\n` : ""}views:
  - { id: all, name: All, kind: grid }
`;

/**
 * A database with these saved `versions` of the table, and Ana Lima. `unsure`:
 * the texts its log does not show a person type.
 */
function database({ versions = [], hidden = [], unsure = [] } = {}) {
  const saved = versions
    .map((text) => ({ id: randomUUID(), source_bytes: Buffer.from(text) }))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const sent = [];
  return {
    sent,
    async query(text, values) {
      sent.push(text);
      if (text.startsWith("SELECT r.id FROM revisions"))
        return {
          rows: saved
            .filter(({ id }) => values[1] === null || id > values[1])
            .slice(0, 50)
            .map(({ id }) => ({ id })),
        };
      if (text.startsWith("SELECT id, source_bytes"))
        return { rows: saved.filter(({ id }) => values[0].includes(id)) };
      if (text.includes("FROM subjects"))
        return {
          rows: values[1].includes(ANA) ? [{ id: ANA, name: "Ana Lima" }] : [],
        };
      if (text.includes("via_form"))
        return { rows: hidden.map((id) => ({ id })) };
      if (text.includes("SELECT DISTINCT un.o"))
        return {
          rows: JSON.parse(values[1]).filter(({ t }) => unsure.includes(t)),
        };
      throw new Error(`unexpected statement: ${text}`);
    },
  };
}
/** What `side`'s cell reads as in a column of `type` now. */
async function read(type, side, options) {
  const db = database(options);
  const columns = [
    { key: "no", label: "No", type: "text" },
    { key: "who", label: "Who", type },
  ];
  const [change] = await asColumnsNow(
    db,
    {
      tenantId: randomUUID(),
      storeId: randomUUID(),
      table: { columns },
      keys: ["no", "who"],
    },
    [{ row_id: ROW, before: side, after: null }],
  );
  assert.equal(change.after, null);
  return { cell: change.before.who, sent: db.sent };
}

test("a side says which columns were people, that it does not know, or nothing at all", () => {
  assert.equal(wasPerson({ who: ANA, ...PEOPLE }, "who"), true);
  assert.equal(wasPerson({ who: ANA, ...NONE }, "who"), false);
  assert.equal(wasPerson({ "@person": { who: null } }, "who"), null);
  assert.equal(wasPerson({ who: ANA, "@person": null }, "who"), null);
  // From before the mark: never read as "no person".
  assert.equal(wasPerson({ who: ANA }, "who"), undefined);
});

test("a person logged in a column that is text now reads as the name, or as not known", async () => {
  const side = { who: ANA, ...PEOPLE };
  assert.equal((await read("text", side)).cell, "Ana Lima");
  assert.equal(
    (await read("text", { who: ANA.toUpperCase(), ...PEOPLE })).cell,
    "Ana Lima",
  );
  assert.deepEqual((await read("number", side)).cell, {
    v: "Ana Lima",
    bad: true,
  });
  assert.deepEqual((await read("link", side)).cell, [{ t: "Ana Lima" }]);
  assert.equal((await read("person", side)).cell, ANA);
  for (const type of ["text", "number", "link"]) {
    assert.equal(
      (await read(type, { who: randomUUID(), ...PEOPLE })).cell,
      NOT_KNOWN,
    );
    // An answer to a form that hides names gives none.
    assert.equal((await read(type, side, { hidden: [ROW] })).cell, NOT_KNOWN);
  }
});

test("a real person's id typed as text comes out as typed, and nobody is looked up", async () => {
  const typed = await read("text", { who: ANA, ...NONE });
  assert.equal(typed.cell, ANA);
  assert.deepEqual(typed.sent, []);
  // The column is a Person column now: the text never turns into that person.
  const now = await read("person", { who: ANA, ...NONE });
  assert.deepEqual(now.cell, { v: ANA, bad: true });
  assert.deepEqual(now.sent, []);
  assert.deepEqual(fitCell({ type: "person" }, now.cell), now.cell);
  assert.equal(fitCell({ type: "person" }, ANA), ANA);
});

test("a change from before the mark is decided by all saved versions, or not at all", async () => {
  const side = { who: ANA };
  for (const [versions, asText, asPerson] of [
    [[yaml("person"), yaml("person")], "Ana Lima", ANA],
    // A version without the column has no say.
    [[yaml(null), yaml("person")], "Ana Lima", ANA],
    [[yaml("text"), yaml("number")], ANA, { v: ANA, bad: true }],
    [[yaml("person"), yaml("text")], NOT_KNOWN, NOT_KNOWN],
    [[yaml("person"), "table: nonsense"], NOT_KNOWN, NOT_KNOWN],
    [[yaml(null)], NOT_KNOWN, NOT_KNOWN],
    [[], NOT_KNOWN, NOT_KNOWN],
  ]) {
    assert.deepEqual(
      (await read("text", side, { versions })).cell,
      asText,
      versions.join(),
    );
    assert.deepEqual(
      (await read("person", side, { versions })).cell,
      asPerson,
      versions.join(),
    );
  }
  // One that says it does not know is not decided by the versions.
  const unknown = await read(
    "text",
    { who: ANA, "@person": null },
    { versions: [yaml("text")] },
  );
  assert.equal(unknown.cell, NOT_KNOWN);
  assert.deepEqual(unknown.sent, []);
  // Anything not shaped like an id reads the same either way.
  const plain = await read("text", { who: "Ana" }, { versions: [] });
  assert.equal(plain.cell, "Ana");
  assert.deepEqual(plain.sent, []);
});

test("every version is read, also past the first page, and also those of a published draft", async () => {
  const text = Array.from({ length: 120 }, () => yaml("text"));
  const ask = async (versions) => {
    const db = database({ versions });
    const types = await typesInVersions(db, {
      storeId: randomUUID(),
      keys: ["who"],
    });
    return { type: types.get("who"), sent: db.sent };
  };
  const all = await ask(text);
  assert.equal(all.type, false);
  const pages = all.sent.filter((sql) => sql.startsWith("SELECT r.id"));
  assert.equal(pages.length, 3);
  assert.match(pages[0], /r\.document_id=st\.document_id/);
  assert.match(pages[0], /d\.published_as=st\.document_id/);
  assert.equal((await ask([...text, yaml("person")])).type, null);
});

test("a table with very many versions is not read to the end: nobody can tell", async () => {
  const types = async (count) => {
    const db = database({ versions: Array(count).fill(yaml("text")) });
    const found = await typesInVersions(db, {
      storeId: randomUUID(),
      keys: ["who"],
    });
    return found.get("who");
  };
  assert.equal(await types(VERSIONS_MAX), false);
  assert.equal(await types(VERSIONS_MAX + 1), null);
});

test("links logged in a column that is no link now give typed words only", async () => {
  const typed = [{ t: "North" }, { id: randomUUID(), t: " South " }];
  assert.equal(
    (await read("text", { who: typed, ...NONE })).cell,
    "North; South",
  );
  assert.deepEqual((await read("person", { who: typed, ...NONE })).cell, {
    v: "North; South",
    bad: true,
  });
  const links = await read("link", { who: typed, ...NONE });
  assert.equal(links.cell, typed);
  assert.deepEqual(links.sent, [], "a list says itself what was typed");
  for (const taken of [
    [{ id: randomUUID(), t: "Firm", p: true }],
    [...typed, { id: randomUUID(), t: ANA, p: true }],
  ])
    assert.equal((await read("text", { who: taken, ...NONE })).cell, NOT_KNOWN);
});

test("words logged while a link was text come back marked, unless the log shows them typed", async () => {
  const link = (who, unsure) => read("link", { who, ...NONE }, { unsure });
  // A name Atlas may have taken from the linked table, which not every reader may open.
  const taken = await link(" North ", ["North"]);
  assert.deepEqual(taken.cell, [{ t: "North", p: true }]);
  assert.equal(taken.sent.length, 1);
  assert.deepEqual((await link("Mine", ["North"])).cell, [{ t: "Mine" }]);
  assert.deepEqual((await link({ v: "North", bad: true }, ["North"])).cell, [
    { t: "North", p: true },
  ]);
  // Words that look like an id are words too.
  assert.deepEqual((await link(ANA, [ANA])).cell, [{ t: ANA, p: true }]);
  const none = await link("  ", []);
  assert.equal(none.cell, null);
  assert.deepEqual(none.sent, []);
  // In a column that is text now nobody is asked: the words stand there as they are.
  const text = await read(
    "text",
    { who: "North", ...NONE },
    { unsure: ["North"] },
  );
  assert.equal(text.cell, "North");
  assert.deepEqual(text.sent, []);
});

test("a value nobody can tell shows empty, and a restore keeps the one that is there", () => {
  const current = new Map([
    [ROW, { cells: { no: "2", who: "Eva" }, position: "1", version: 3 }],
  ]);
  const log = [
    {
      row_id: ROW,
      before: { no: "1", who: NOT_KNOWN },
      after: { no: "2", who: "Eva" },
    },
  ];
  const gone = randomUUID();
  const then = rowsThen(log, current).set(gone, {
    exists: true,
    cells: { no: "3", who: NOT_KNOWN, "@position": "2" },
  });
  const plan = restorePlan({
    ids: [ROW, gone],
    current,
    then,
    keys: ["no", "who"],
  });
  assert.deepEqual(plan.change, [{ id: ROW, version: 3, cells: { no: "1" } }]);
  assert.deepEqual(plan.add[0].cells, { no: "3" });
  // Nothing of the symbol reaches an answer.
  assert.deepEqual(
    plan.list.map(({ cells }) => Object.keys(cells ?? {})),
    plan.list.map(({ cells }) =>
      Object.keys(JSON.parse(JSON.stringify(cells ?? {}))),
    ),
  );
  const shown = shownChange(
    { seq: 1, actor: ANA, via: "browser", at: 0, ...log[0] },
    ["no", "who"],
  );
  assert.deepEqual(shown.before, { no: "1", who: null });
  assert.deepEqual(shown.after, { no: "2", who: "Eva" });
});

test("a restore of that one cell is refused in words that name the column", () => {
  const error = tableHistoryError(
    new TableRowsError("value-not-known", { label: "Who" }),
  );
  assert.equal(error.status, 409);
  assert.equal(error.code, "conflict");
  assert.equal(
    error.message,
    'The earlier value of "Who" can no longer be told, so it cannot be put back. Nothing was saved.',
  );
});

test("a live change leaves out a value whose column had, or may have had, another type", () => {
  assert.equal(unsureValue({ who: ANA, ...PEOPLE }, "who", true), false);
  assert.equal(unsureValue({ who: ANA, ...PEOPLE }, "who", false), true);
  assert.equal(unsureValue({ who: ANA, ...NONE }, "who", false), false);
  assert.equal(unsureValue({ who: ANA, ...NONE }, "who", true), true);
  for (const person of [true, false])
    assert.equal(unsureValue({ who: ANA }, "who", person), true);
  assert.equal(unsureValue({ who: "Ana" }, "who", false), false);
  assert.equal(unsureValue({ who: [{ t: "North" }] }, "who", false), true);
  assert.equal(unsureValue({ who: null }, "who", true), false);
});

/** The statement and values `write` sends, whatever it then makes of the answer. */
async function sentBy(write, options) {
  const sent = [];
  await write(
    {
      async query(text, values) {
        sent.push({ text, values });
        throw new Error("sent");
      },
    },
    {
      storeId: randomUUID(),
      guard: {
        actorId: randomUUID(),
        epoch: 1,
        credential: { kind: "session", id: randomUUID(), version: "1" },
      },
      via: "browser",
      ...options,
    },
  ).catch((error) => assert.equal(error.message, "sent", error.stack));
  assert.equal(sent.length, 1);
  const { text, values } = sent[0];
  const at = text.indexOf("INSERT INTO table_row_changes");
  return {
    values,
    log: text.slice(at, text.indexOf("RETURNING seq", at)),
    marks:
      text.slice(at).split("RETURNING seq")[0].split("'@person'").length - 1,
  };
}

test("every writer of the log marks each side that holds a row", async () => {
  const columns = [
    { key: "no", type: "text" },
    { key: "who", type: "person" },
  ];
  const cells = { no: "V-1", who: ANA };
  const holds = (values, list) =>
    values.some((v) => JSON.stringify(v) === JSON.stringify(list));
  for (const [write, marks, options] of [
    [addRows, 1, { columns, rows: [{ cells }] }],
    [setRows, 2, { columns, rows: [{ id: ROW, version: 1, cells }] }],
    [deleteRows, 1, { columns, rows: [{ id: ROW, version: 1 }] }],
    [
      restoreRows,
      1,
      { columns, rows: [{ id: ROW, position: "1", cells, createdBy: null }] },
    ],
    [copyRows, 1, { columns, fromStoreId: ANA, toStoreId: ROW, actorId: ANA }],
  ]) {
    const sent = await sentBy(write, options);
    assert.equal(sent.marks, marks, write.name);
    assert.ok(holds(sent.values, ["who"]), `${write.name} names its people`);
  }
  // What a removed column left in a row is named as not known, not left out.
  const whole = await sentBy(deleteRows, {
    columns,
    rows: [{ id: ROW, version: 1 }],
  });
  assert.ok(holds(whole.values, ["no", "who"]));
  assert.match(whole.log, /jsonb_object_agg\(ck\.k, NULL::text\)/);
  // Without a definition the whole side says that nobody knows.
  for (const [write, marks, options] of [
    [deleteRows, 1, { rows: [{ id: ROW, version: 1 }] }],
    [copyRows, 1, { fromStoreId: ANA, toStoreId: ROW, actorId: ANA }],
    [removeColumnCells, 2, { key: "who" }],
  ]) {
    const { log } = await sentBy(write, options);
    assert.equal(
      log.split("jsonb_build_object('@person', NULL::jsonb)").length - 1,
      marks,
      write.name,
    );
  }
  const turned = await sentBy(convertColumnCells, {
    key: "who",
    from: { people: true },
  });
  const [before, after] = turned.log.split("nw.now");
  assert.match(before, /'@person', jsonb_build_object\('who', true\)/);
  assert.match(after, /'@person', '\{\}'::jsonb/);
});

test("a table's copy marks its rows by its own definition", async () => {
  let copied = null;
  const made = {
    async query(text, values) {
      if (text.includes("row_count > 0")) return { rows: [{ id: ANA }] };
      if (text.startsWith("INSERT INTO table_stores"))
        return { rows: [{ id: ROW }] };
      if (text.startsWith("SELECT r.id, r.source_bytes FROM documents"))
        return { rows: [{ source_bytes: Buffer.from(yaml("person")) }] };
      if (text.startsWith("WITH t AS")) {
        copied = values;
        return { rows: [{ empty_target: 1, applied: 1, rows: 1 }] };
      }
      throw new Error(`unexpected statement: ${text}`);
    },
  };
  await copyTableRows({
    tx: made,
    tenantId: randomUUID(),
    actor: { id: ANA, credential: "session" },
    fromDocumentId: randomUUID(),
    toDocumentId: randomUUID(),
    rows: "with",
  });
  assert.deepEqual(copied.slice(5), [["no", "who"], ["who"]]);
});
