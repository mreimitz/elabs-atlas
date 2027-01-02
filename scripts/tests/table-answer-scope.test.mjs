// DG-590 (590-B2): who sees the private form answers of a table. Every row read leaves them out
// unless it is handed a scope, a scope is made only from a table somebody opened as its draft, and
// this file lists everybody who makes or passes one: a new one fails here until it is added with
// its reason. The proof on PostgreSQL is scripts/integration/managed-forms.test.mjs.
//
// Each guard was taken out once and its test went red: the checks of `answersFor` and `scopeOf`,
// `shownSql` in each reader and write, `asDraft` in `nodeAt` and in its key, and `withoutAnswers`
// in `resolve` and `allNames`.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  answersFor,
  movedSql,
  openedAsDraft,
  showsAnswers,
  shownSql,
  unseenSql,
} from "../../server/managed/table-answer-scope.mjs";
import { withPublicTypes } from "../../server/managed/table-in-public.mjs";
import { createTableGraph } from "../../server/managed/table-links.mjs";
import * as store from "../../server/managed/table-rows.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const id = (tail) => `00000000-0000-4000-8000-0000000000${tail}`;
const OWN = id("a1");
const OTHER = id("a2");
const TABLE = id("e1");
const DEALS = id("e2");
const PLACE = id("e3");
const ROW = id("b1");
const LEFT_OUT = "NOT r.private_answer";

/** A transaction that records what it is sent and answers each statement with `rows`. */
function recorder(rows = []) {
  const sent = [];
  return {
    sent,
    query: async (text, values) => {
      sent.push({ text, values });
      return { rows: typeof rows === "function" ? rows(text, values) : rows };
    },
  };
}
const draftOf = (tx, d) => ({ d, draft: openedAsDraft(tx, d) });
const held = (documentId, more = {}) => ({
  id: OWN,
  kind: "table",
  documentId,
  ...more,
});
const scopeIn = (tx, storeId = OWN, documentId = TABLE) =>
  answersFor(
    tx,
    draftOf(tx, { id: documentId }),
    held(documentId, { id: storeId }),
  );

// --- who gets one ---------------------------------------------------------------------

test("only a table opened as its draft has a scope, and only for its own rows", () => {
  const tx = recorder();
  const d = { id: TABLE, publishedAs: PLACE };
  const opened = draftOf(tx, d);
  const sees = (storeThere, moved = false) =>
    showsAnswers(tx, OWN, answersFor(tx, opened, storeThere), moved);
  assert.equal(sees(held(TABLE)), true);
  // Opened as its publication, or without rows yet.
  assert.equal(answersFor(tx, { d }, held(TABLE)), null);
  assert.equal(answersFor(tx, opened, null), null);
  // A fixed copy holds none, and another table's rows are not this draft's.
  assert.equal(answersFor(tx, opened, held(TABLE, { kind: "copy" })), null);
  assert.equal(answersFor(tx, opened, held(DEALS)), null);
  assert.equal(answersFor(tx, draftOf(tx, { id: TABLE }), held(PLACE)), null);
  // Its rows are in Public now: whoever reads the draft they came from still sees the answers that
  // were private then, whoever opens the document in Public itself does not.
  assert.equal(sees(held(PLACE), true), true);
  assert.equal(sees(held(TABLE), true), false);
  // Nobody asked whether it moved: none, rather than answers in Public.
  assert.equal(sees(held(TABLE), null), false);
  // The Trash holds the table in Public while its draft has the rows.
  assert.equal(sees(held(DEALS, { ownerId: PLACE }), true), true);
});

test("a scope that was made up, kept or taken for another store throws", () => {
  const tx = recorder();
  const other = recorder();
  const d = { id: TABLE };
  const opened = draftOf(tx, d);
  const scope = answersFor(tx, opened, held(TABLE));
  const notOpened = {
    name: "TypeError",
    message: /not opened in this transaction/,
  };
  for (const [db, table] of [
    [other, opened],
    [tx, { d: { id: DEALS }, draft: opened.draft }],
    [tx, { d, draft: {} }],
    [tx, { d, draft: true }],
  ])
    assert.throws(() => answersFor(db, table, held(TABLE)), notOpened);
  const notTheirs = { name: "TypeError", message: /not this read's to show/ };
  for (const [db, at, answers] of [
    [other, OWN, scope],
    [tx, OTHER, scope],
    [tx, OWN, true],
    [tx, OWN, {}],
    [tx, OWN, opened.draft],
    [tx, OWN, { ...scope }],
  ]) {
    assert.throws(() => shownSql(db, at, answers), notTheirs);
    assert.throws(() => showsAnswers(db, at, answers, false), notTheirs);
    assert.throws(() => unseenSql(db, at, answers, "st"), notTheirs);
  }
  assert.throws(() => openedAsDraft(null, d), TypeError);
  assert.throws(() => openedAsDraft(tx, {}), TypeError);
  // Nothing in it could be read or changed.
  assert.ok(Object.isFrozen(scope));
  assert.deepEqual(Reflect.ownKeys(scope), []);
});

test("the SQL: none without a scope, the draft's own, and the draft of a table in Public", () => {
  const tx = recorder();
  for (const none of [null, undefined])
    assert.equal(shownSql(tx, OWN, none), LEFT_OUT);
  assert.equal(shownSql(tx, OWN, null, "x"), "NOT x.private_answer");
  // The table's own rows: once they are in Public, nobody there is shown the answers from before.
  assert.equal(
    shownSql(tx, OWN, scopeIn(tx), "x"),
    `(NOT x.private_answer OR (SELECT NOT ${movedSql("h")} FROM table_stores h WHERE h.id=x.store_id))`,
  );
  const moved = answersFor(
    tx,
    draftOf(tx, { id: TABLE, publishedAs: PLACE }),
    held(PLACE),
  );
  assert.equal(shownSql(tx, OWN, moved), "true");
  // How many such a reader is not shown: counted only for one who does not see them all.
  const count =
    "(SELECT count(*) FROM table_rows r WHERE r.store_id=st.id AND r.via_form IS NOT NULL AND r.private_answer)";
  assert.equal(unseenSql(tx, OWN, null, "st"), count);
  assert.equal(unseenSql(tx, OWN, moved, "st"), "0");
  assert.equal(
    unseenSql(tx, OWN, scopeIn(tx), "st"),
    `CASE WHEN ${movedSql("st")} THEN ${count} ELSE 0 END`,
  );
});

/** What the SQL of this module says of one store that holds an ordinary row and two private answers. */
function asked({ historyFrom = 0, drafts = [] } = {}) {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE documents(id TEXT, published_as TEXT);
    CREATE TABLE table_stores(id TEXT, document_id TEXT, history_from INTEGER);
    CREATE TABLE table_rows(id INTEGER, store_id TEXT, via_form TEXT, private_answer INTEGER);
    INSERT INTO table_rows VALUES (1,'${OWN}',NULL,0),(2,'${OWN}','f',1),(3,'${OWN}','f',1);`);
  db.prepare("INSERT INTO table_stores VALUES (?,?,?)").run(
    OWN,
    PLACE,
    historyFrom,
  );
  // The document itself, one of another table, and the drafts published as it.
  for (const [document, place] of [[PLACE], [DEALS, OTHER], ...drafts])
    db.prepare("INSERT INTO documents VALUES (?,?)").run(
      document,
      place ?? null,
    );
  const tx = recorder();
  const scope = scopeIn(tx, OWN, PLACE);
  const one = (sql) => Object.values(db.prepare(sql).get())[0];
  const said = {
    shown: one(
      `SELECT count(*) FROM table_rows r WHERE ${shownSql(tx, OWN, scope)}`,
    ),
    unseen: one(
      `SELECT ${unseenSql(tx, OWN, scope, "st")} FROM table_stores st`,
    ),
    answers: showsAnswers(
      tx,
      OWN,
      scope,
      one(`SELECT ${movedSql("st")} FROM table_stores st`) === 1,
    ),
  };
  db.close();
  return said;
}

// Run, not compared: the SQL is plain enough for SQLite. Red with `movedSql` as `history_from<>0`.
test("a table that moved to Public without a row shows its keepers there no private answer", () => {
  const none = { shown: 1, unseen: 2, answers: false };
  // Its store was empty at the move, so the move left its `history_from` at 0.
  assert.deepEqual(asked({ drafts: [[TABLE, PLACE]] }), none);
  // Moved with rows; also when the draft is not there to say so.
  assert.deepEqual(asked({ historyFrom: 12, drafts: [[TABLE, PLACE]] }), none);
  assert.deepEqual(asked({ historyFrom: 12 }), none);
  // Never moved, or published in place: whoever reads its draft sees them all.
  assert.deepEqual(asked(), { shown: 3, unseen: 0, answers: true });
});

test("whoever decides with `showsAnswers` reads whether the table moved in the statement it sends anyway", async () => {
  const tx = recorder();
  await store.rowsNaming(tx, { storeId: OWN, rowIds: [ROW], limit: 9 });
  await withPublicTypes(
    tx,
    { d: { id: TABLE, publishedAs: PLACE } },
    async () => null,
  );
  assert.equal(tx.sent.length, 2);
  assert.ok(tx.sent[0].text.includes(`bool_or(${movedSql("ts")}) AS moved`));
  assert.ok(tx.sent[1].text.includes(`'moved', ${movedSql("own")}`));
});

// --- every reader ---------------------------------------------------------------------

const COLUMNS = [
  { key: "name", type: "text" },
  { key: "size", type: "number" },
  { key: "deal", type: "link", targetStoreId: OTHER },
];
const ROWS = { columns: COLUMNS };
/** A looked-up, an added-up and a name value: `via.answers` is the OTHER table's scope. */
const via = (answers) =>
  new Map([
    [
      "up",
      {
        kind: "text",
        via: {
          type: "lookup",
          linkKey: "deal",
          targetStoreId: OTHER,
          column: { key: "name", type: "text" },
          answers,
        },
      },
    ],
    [
      "sum",
      {
        kind: "number",
        via: {
          type: "rollup",
          linkKey: "deal",
          sourceStoreId: OTHER,
          agg: "sum",
          column: { key: "size", type: "number" },
          where: null,
          answers,
        },
      },
    ],
    [
      "called",
      {
        kind: "text",
        via: {
          type: "name",
          linkKey: "deal",
          targetStoreId: OTHER,
          column: { key: "name", type: "text" },
          answers,
        },
      },
    ],
  ]);
/** One call of every reader of rows for a person, with the alias its rows have. */
const READERS = {
  readPage: [(db, o) => store.readPage(db, { ...ROWS, ...o })],
  countRows: [(db, o) => store.countRows(db, { ...ROWS, ...o })],
  sumColumn: [
    (db, o) => store.sumColumn(db, { ...ROWS, column: "size", ...o }),
  ],
  columnRanges: [(db, o) => store.columnRanges(db, { ...ROWS, ...o })],
  columnRows: [
    (db, o) => store.columnRows(db, { keys: ["name"], max: 9, ...o }),
  ],
  rowsOver: [(db, o) => store.rowsOver(db, { max: 9, ...o })],
  unmatchedNames: [
    (db, o) => store.unmatchedNames(db, { keys: ["deal"], max: 9, ...o }),
  ],
  findInRows: [
    (db, o) =>
      store.findInRows(db, { keys: ["name"], text: "a", limit: 9, ...o }),
  ],
  rowsById: [
    (db, o) => store.rowsById(db, { keys: ["name"], rowIds: [ROW], ...o }),
  ],
  formulaRows: [
    (db, o) =>
      store.formulaRows(db, {
        ...ROWS,
        formulas: via(null),
        rowIds: [ROW],
        ...o,
      }),
  ],
  viaRows: [
    (db, o) => store.viaRows(db, { formulas: via(null), rowIds: [ROW], ...o }),
  ],
  linkingRows: [
    (db, { storeId, answers }) =>
      store.linkingRows(db, {
        storeId: OTHER,
        sourceStoreId: storeId,
        linkKey: "deal",
        keys: ["name"],
        max: 9,
        answers,
      }),
    "x",
  ],
  rowsLinkingTo: [
    (db, { storeId, answers }) =>
      store.rowsLinkingTo(db, {
        storeId: OTHER,
        sourceStoreId: storeId,
        linkKey: "deal",
        rowId: ROW,
        keys: ["name"],
        limit: 9,
        answers,
      }),
    "x",
  ],
};
/** The statements `run` sends; what it makes of the empty answer does not matter here. */
async function sentBy(run, answer) {
  const db = recorder([{ n: 0, count: 0, ...answer }]);
  await run(db).catch((error) => {
    if (!db.sent.length) throw error;
  });
  assert.ok(db.sent.length, "a statement was sent");
  return db.sent.map(({ text }) => text).join("\n");
}

test("every reader of rows leaves private answers out, and shows them with the scope of that store alone", async () => {
  for (const [name, [run, alias = "r"]] of Object.entries(READERS)) {
    const without = await sentBy((db) => run(db, { storeId: OWN }));
    assert.ok(without.includes(`NOT ${alias}.private_answer`), name);
    assert.ok(!without.includes("history_from"), name);
    const shown = await sentBy((db) =>
      run(db, { storeId: OWN, answers: scopeIn(db) }),
    );
    assert.ok(
      shown.includes(
        `(NOT ${alias}.private_answer OR (SELECT NOT ${movedSql("h")} `,
      ),
      name,
    );
    // `includePrivate`, the switch of before, opens nothing any more.
    const before = await sentBy((db) =>
      run(db, { storeId: OWN, includePrivate: true }),
    );
    assert.ok(before.includes(`NOT ${alias}.private_answer`), name);
    const db = recorder();
    await assert.rejects(
      run(db, { storeId: OWN, answers: scopeIn(db, OTHER) }),
      { name: "TypeError" },
      name,
    );
    assert.equal(db.sent.length, 0, name);
  }
});

/** Every write that finds its rows by id: how many of its statements' conditions ask. */
const WRITERS = {
  setRows: [
    (db, o) =>
      store.setRows(db, {
        ...WRITE,
        rows: [{ id: ROW, version: 1, cells: { name: "a" } }],
        ...o,
      }),
    1,
  ],
  deleteRows: [
    (db, o) =>
      store.deleteRows(db, { ...WRITE, rows: [{ id: ROW, version: 1 }], ...o }),
    1,
  ],
  // The row it goes after, and the row itself.
  movePositions: [
    (db, o) =>
      store.movePositions(db, { moves: [{ id: ROW, after: DEALS }], ...o }),
    2,
  ],
};
const WRITE = {
  guard: {
    actorId: TABLE,
    epoch: 1,
    credential: { kind: "session", id: PLACE, version: 1 },
  },
  columns: [{ key: "name", type: "text" }],
  via: "browser",
};

test("a change, a delete and a move find a private answer only with the scope of its store", async () => {
  const answer = { id: DEALS, position: "1", before: null };
  const times = (text, part) => text.split(part).length - 1;
  for (const [name, [run, n]] of Object.entries(WRITERS)) {
    const without = await sentBy((db) => run(db, { storeId: OWN }), answer);
    assert.equal(times(without, "AND NOT r.private_answer"), n, name);
    const shown = await sentBy(
      (db) => run(db, { storeId: OWN, answers: scopeIn(db) }),
      answer,
    );
    assert.equal(times(shown, "AND NOT r.private_answer"), 0, name);
    assert.equal(
      times(
        shown,
        `AND (NOT r.private_answer OR (SELECT NOT ${movedSql("h")} `,
      ),
      n,
      name,
    );
  }
});

test("a looked-up, an added-up and a name value ask for the other table's answers apart", async () => {
  const other = (db) =>
    store.viaRows(db, {
      storeId: OWN,
      rowIds: [ROW],
      formulas: via(scopeIn(db, OTHER, DEALS)),
    });
  const own = (db) =>
    store.viaRows(db, {
      storeId: OWN,
      rowIds: [ROW],
      formulas: via(null),
      answers: scopeIn(db),
    });
  const shown = (alias) =>
    `(NOT ${alias}.private_answer OR (SELECT NOT ${movedSql("h")} `;
  const theirs = await sentBy(other);
  // Lookup and name read `t`, the sum reads `x`.
  assert.equal(theirs.split(shown("t")).length - 1, 2);
  assert.equal(theirs.split(shown("x")).length - 1, 1);
  assert.ok(theirs.includes(LEFT_OUT) && !theirs.includes(shown("r")));
  const mine = await sentBy(own);
  assert.ok(mine.includes(shown("r")));
  assert.ok(!mine.includes(shown("t")) && !mine.includes(shown("x")));
});

test("a row says it is an answer only to a read with the scope, and never who sent a hidden one", async () => {
  const FORM = id("f1");
  const ANN = id("c1");
  const row = (by, last = by) => ({
    change_seq: 1,
    marked: 0,
    id: ROW,
    position: "1",
    version: 1,
    cells: { name: "a" },
    updated_by: last === FORM ? null : last,
    updated_at: new Date(0),
    via_form: FORM,
    created_by: by,
    created_at: new Date(5),
  });
  const read = async (by, scoped) => {
    const db = recorder([row(by)]);
    const page = await store.readPage(db, {
      ...ROWS,
      storeId: OWN,
      ...(scoped ? { answers: scopeIn(db) } : {}),
    });
    return { page: page.rows[0], text: db.sent[0].text };
  };
  const plain = await read(ANN, true);
  assert.deepEqual(plain.page.answer, {
    formId: FORM,
    by: ANN,
    at: new Date(5),
  });
  const hidden = await read(FORM, true);
  assert.deepEqual(hidden.page.answer, {
    formId: FORM,
    by: null,
    at: new Date(5),
  });
  const without = await read(FORM, false);
  assert.equal(Object.hasOwn(without.page, "answer"), false);
  assert.doesNotMatch(without.text, /r\.created_by/);
  // The form's id stands in the row for the person, and is no person's: also without the scope.
  for (const { text } of [plain, hidden, without])
    assert.match(
      text,
      /CASE WHEN r\.updated_by=r\.via_form THEN NULL ELSE r\.updated_by END AS updated_by/,
    );
});

// --- tables read through others -------------------------------------------------------

const LINKED = {
  columns: [{ key: "name", label: "Name", type: "text" }],
};
const TOP = {
  columns: [
    { key: "name", label: "Name", type: "text" },
    { key: "deal", label: "Deal", type: "link", table: `ws/${DEALS}` },
  ],
};
/** A graph whose every table could show its answers, and what was asked of it. */
function graphOver({
  shown = null,
  asDraft = true,
  rows = [],
  linked = LINKED,
} = {}) {
  const tx = recorder(rows);
  const asked = [];
  const graph = createTableGraph({
    tx,
    today: 0,
    limits: store.TABLE_LIMIT_DEFAULTS,
    icuReady: async () => false,
    open: async (documentId, from) => {
      asked.push({ documentId, ...from });
      return {
        documentId,
        table: linked,
        title: "Deals",
        storeId: OTHER,
        shown: from.inPublic ? LINKED : null,
        // Handed over whatever was asked: the graph itself takes it only for a draft.
        answers: scopeIn(tx, OTHER, documentId),
        asDraft: true,
      };
    },
  });
  const top = graph.top({
    documentId: TABLE,
    table: TOP,
    title: "Mine",
    storeId: OWN,
    shown,
    ...(asDraft ? { answers: scopeIn(tx), asDraft: true } : {}),
  });
  return { tx, asked, graph, top };
}
const readOf = async ({ graph, tx }, node) => {
  tx.sent.length = 0;
  await graph.linkedRows(node, [ROW], ["name"]);
  return tx.sent[0].text;
};

test("the same table read first as a draft and then for a table in Public is two, and the second shows no answer", async () => {
  for (const publicFirst of [false, true]) {
    const world = graphOver();
    const published = { shown: TOP, asDraft: true };
    const nodes = {};
    for (const inPublic of publicFirst ? [true, false] : [false, true])
      nodes[inPublic ? "inPublic" : "draft"] = await world.graph.nodeAt(
        DEALS,
        inPublic ? published : world.top,
      );
    const { draft, inPublic } = nodes;
    assert.notEqual(draft, inPublic);
    assert.deepEqual(
      [draft.asDraft, inPublic.asDraft, inPublic.answers],
      [true, false, null],
    );
    assert.doesNotMatch(await readOf(world, draft), /AND NOT r\.private/);
    assert.match(
      await readOf(world, inPublic),
      /AND NOT r\.private_answer$/,
      `public first: ${publicFirst}`,
    );
    // Asked again, each comes back as it was: no third reading.
    assert.equal(await world.graph.nodeAt(DEALS, published), inPublic);
    assert.equal(await world.graph.nodeAt(DEALS, world.top), draft);
    assert.deepEqual(
      world.asked.map(({ inPublic: pub, answers }) => [pub, answers]),
      publicFirst
        ? [
            [true, false],
            [false, true],
          ]
        : [
            [false, true],
            [true, false],
          ],
    );
  }
});

test("a table read from one without answers is never the one a draft reads", async () => {
  // As `withoutAnswers` reads on: no publication, and no draft's answers either.
  const bare = { shown: null, asDraft: false };
  for (const bareFirst of [false, true]) {
    const world = graphOver();
    const read = (from) => world.graph.nodeAt(DEALS, from);
    const first = await read(bareFirst ? bare : world.top);
    const second = await read(bareFirst ? world.top : bare);
    const [draft, plain] = bareFirst ? [second, first] : [first, second];
    assert.deepEqual([draft.asDraft, plain.asDraft], [true, false]);
    assert.match(await readOf(world, plain), /AND NOT r\.private_answer$/);
    assert.doesNotMatch(await readOf(world, draft), /AND NOT r\.private/);
  }
});

test("a table opened without its draft shows no answer of any table it reads", async () => {
  for (const shown of [null, TOP]) {
    const world = graphOver({ asDraft: false, shown });
    const node = await world.graph.nodeAt(DEALS, world.top);
    assert.deepEqual([node.asDraft, node.answers], [false, null]);
    assert.match(await readOf(world, node), /AND NOT r\.private_answer$/);
    assert.equal(world.asked[0].answers, false);
  }
});

test("the name a link keeps of another table is never read from a private answer", async () => {
  const world = graphOver({ rows: [] });
  const { rows } = await world.graph.resolve(
    await world.graph.access(world.top),
    [{ id: null, cells: { deal: [{ id: ROW }] } }],
    () => null,
  );
  const named = world.tx.sent.filter(({ values }) =>
    values?.some((value) => Array.isArray(value) && value.includes(ROW)),
  );
  assert.ok(named.length, "the row's name was read");
  for (const { text } of named)
    assert.match(text, /AND NOT r\.private_answer$/);
  // Nothing found: nothing is written about it, and the row store refuses the link itself.
  assert.deepEqual(rows[0].cells.deal, [{ id: ROW, t: "", p: true }]);
});

test("a typed name that is worked out is never found in a private answer", async () => {
  // The other table has no text to name its rows by, so every row's name is worked out.
  const worked = {
    columns: [
      {
        key: "name",
        label: "Name",
        type: "formula",
        formula: "COUNT(ALLROWS({rate}))",
      },
      { key: "rate", label: "Rate", type: "checkbox" },
    ],
  };
  // Each reads the whole column, whose answers would show in the name.
  const world = graphOver({
    linked: worked,
    rows: [{ id: ROW, cells: { rate: true } }],
  });
  await world.graph.resolve(
    await world.graph.access(world.top),
    [{ id: null, cells: { deal: [{ t: "2" }] } }],
    () => null,
  );
  const read = world.tx.sent.filter(
    ({ text, values }) =>
      /FROM table_rows r/.test(text) && values?.includes(OTHER),
  );
  assert.ok(read.length > 1, "the rows, and the column their names count");
  for (const { text } of read) assert.match(text, /NOT r\.private_answer/);
  for (const { text } of read)
    assert.doesNotMatch(text, /history_from|published_as/);
});

// --- everybody who makes or passes one ------------------------------------------------

/** Makes a scope, or the mark one is made from. */
const MAKES = (why, n = 1) => ({ why, n });
/** Hands on the scope it was given, to the rows that scope is of. */
const PASSES = (why, n = 1) => ({ why, n });

const HOLDERS = {
  // Opening a table for a person, once the draft was decided.
  "table-history.mjs readable": MAKES("opens drafts only"),
  "table-row-services.mjs readable": MAKES("in its branch for a draft alone"),
  // Whether who sends a table to Public is told how many there are; no row is read.
  "table-row-services.mjs readsAnswers": MAKES("the table they send", 2),
  // The same for a download; its rows are read without one.
  "table-downloads.mjs opened": MAKES("in its branch for a draft alone"),
  "table-downloads.mjs privateAnswers": MAKES("how many stay out", 2),

  // A row's history, deleted rows, restore, undelete and the live changes.
  "table-history.mjs answersIn": MAKES("the store the history reads"),
  "table-history.mjs cellsOf": PASSES("names linked rows by now", 2),
  "table-history.mjs seesIn": PASSES("whether this person sees answers", 2),
  "table-history.mjs restorable": PASSES("what a restore may write", 2),
  "table-history.mjs live": PASSES("what a live change may show"),
  "table-history.mjs changes": PASSES("one row's history"),
  "table-history.mjs deletedRows": PASSES("the deleted rows"),
  "table-history.mjs restore": PASSES("the rows it changes and deletes", 2),

  // The rows, their sums and groups, the search, and the writes in the table.
  "table-row-services.mjs answering": MAKES("a table a graph reads"),
  "table-row-services.mjs nodeRows": PASSES("a linked table, if asked for"),
  "table-row-services.mjs graphOf": PASSES("the table itself, if opened is"),
  "table-row-services.mjs linkWrite": PASSES("the cells before a change"),
  "table-row-services.mjs writeOnce": MAKES("the rows a write names"),
  "table-row-services.mjs renameChoiceCells": MAKES("which rows it counts", 2),
  "table-row-services.mjs overview": MAKES("its rows and names left", 3),
  "table-row-services.mjs list": MAKES("a page of rows"),
  "table-row-services.mjs query": MAKES("a count, a sum, its groups", 4),
  "table-row-services.mjs findRows": MAKES("each table it searches", 2),
  "table-row-services.mjs change": PASSES("the places and the rows", 2),
  "table-row-services.mjs remove": PASSES("the rows it deletes"),
  "table-row-services.mjs linkGaps": MAKES("names that are no row yet"),

  // The counts on the way to Public: no scope, so no answers, for their owner too.
  "table-publishing.mjs factsOf": PASSES("how many rows a source has"),
  "table-publishing.mjs rowsIn": PASSES("how many rows go along"),
  "table-publishing.mjs requested": PASSES("how many rows a request has"),

  // What links to a row.
  "table-linked-from.mjs findLinkedFrom": PASSES("the rows that name it"),
  "table-linked-from.mjs countRowsNaming": PASSES("how many of them"),

  // Tables read through others: each node has its own, or none.
  "table-links.mjs nodeOf": PASSES("keeps what it is given"),
  "table-links.mjs nodeAt": PASSES("asks for it, only from a draft", 2),
  "table-links.mjs linkedRows": PASSES("rows by id"),
  "table-links.mjs valuesOf": PASSES("values over links"),
  "table-links.mjs countedRows": PASSES("rows that are added up"),
  "table-links.mjs storedRows": PASSES("rows of the table itself"),
  "table-links.mjs viaOf": PASSES("the other table, lookup and sum", 3),
  "table-links.mjs formulaCells": PASSES("a whole column, and by row", 2),
  "table-links.mjs sources": PASSES("sorting by a formula"),
  "table-links.mjs unsortable": PASSES("whether it has too many rows"),

  // The row store: every one puts it into `shownSql`, which checks it.
  "table-rows.mjs viaSql": PASSES("the other table's rows", 3),
  "table-rows.mjs viaRows": PASSES("its condition"),
  "table-rows.mjs rowsOver": PASSES("its condition"),
  "table-rows.mjs formulaRows": PASSES("its condition"),
  "table-rows.mjs readPage": PASSES("its condition"),
  "table-rows.mjs columnRows": PASSES("its condition"),
  "table-rows.mjs unmatchedNames": PASSES("its condition"),
  "table-rows.mjs sumColumn": PASSES("its condition"),
  "table-rows.mjs columnRanges": PASSES("its condition"),
  "table-rows.mjs findInRows": PASSES("its condition"),
  "table-rows.mjs countRows": PASSES("its condition"),
  "table-rows.mjs setRows": PASSES("its condition"),
  "table-rows.mjs movePositions": PASSES("its two conditions", 2),
  "table-rows.mjs deleteRows": PASSES("its condition"),
  "table-rows.mjs rowsById": PASSES("its condition"),
  "table-rows.mjs linkingRows": PASSES("its condition"),
  "table-rows.mjs rowsLinkingTo": PASSES("its condition"),
};
/** `answers` of something else: no scope comes near them. */
const OTHER_ANSWERS = {
  "form-answers.mjs sendAnswer": "what a person answers",
  "form-answers.mjs changeAnswer": "what a person answers",
  "form-services.mjs change": "what a person answers",
  "routes/forms.mjs answersBody": "what a person answers",
  "routes/forms.mjs formRoutes": "what a person answers",
  "routes/table-rows.mjs myAnswerRoutes": "which answers to erase",
  "table-rows.mjs answerStores": "how many a person sent",
  "table-rows.mjs rowsNaming": "how many of the rows are answers",
  "review-services.mjs approveIn": "how a table goes to Public",
  "table-publishing.mjs plan": "how a table goes to Public",
  "table-publishing.mjs planTable": "how a table goes to Public",
};

/** Every one of these `n` reads asks `shownSql`. */
const ASKS = (n = 1) => ({ n, raw: 0 });
/** `raw` of the `n` reads do not ask it: `why` that shows nobody an answer they may not see. */
const RAW = (why, n = 1, raw = n) => ({ why, n, raw });

/**
 * Every statement under server/managed that reads `table_rows`, by function.
 * Reads of the change log (`table_row_changes`) and the functions in the
 * migrations are not listed here. Nothing under scripts/ serves a person:
 * what reads rows there is run by an operator on the database itself.
 */
const READS = {
  "chart-copy-rows.mjs readCopyRows": RAW("leaves answers out itself"),
  "comment-anchors-table.mjs row": RAW("leaves answers out itself"),
  "form-answers.mjs ownRows": RAW("the asker's own answers, by their entry"),
  "form-answers.mjs answerTotals": RAW(
    "how often each choice was given, for who may see the form's totals",
  ),
  "review-services.mjs publishedRows": RAW("leaves answers out itself"),
  "table-answer-scope.mjs unseenSql": RAW(
    "how many answers are not shown, to take them off the row count",
  ),
  "table-downloads.mjs privateAnswers": RAW(
    "how many stay out of the file; only who is shown them is told",
  ),
  "table-downloads.mjs withoutPrivateNames": RAW(
    "finds the links whose name must go",
  ),
  "table-history.mjs rowsNow": RAW(
    "says which rows are answers; its callers drop them by `seesIn`",
  ),
  "table-history.mjs deletedRows": RAW("only that the row is gone"),
  "table-history.mjs restore": RAW("only the size of what it would read"),
  "table-in-public.mjs withoutHidden": RAW("finds the names that must go"),
  "table-internal-columns.mjs namesPrivate": RAW(
    "whether a column links to an answer, leaving the answers' own links out",
    2,
  ),
  "table-live-services.mjs CHANGES": RAW(
    "says which changes are an answer's; `liveChange` drops them",
  ),
  "table-person-history.mjs hiddenRows": RAW("finds the names that must go"),
  "table-published.mjs copyRead": RAW("a fixed copy, which holds no answer"),
  "table-publishing.mjs factsOf": RAW("only whether there are answers"),
  "table-publishing.mjs usedRows": RAW("leaves answers out itself", 2),
  "table-publishing.mjs privateAnswers": RAW(
    "how many keep a table from moving; only who `readsAnswers` is told",
  ),
  "table-publishing.mjs settle": RAW("the size of a copy, without answers"),
  "table-publishing.mjs copyTable": RAW(
    "leaves answers out itself; the second reads the copy it made",
    2,
  ),
  "table-publishing.mjs takeFixedCopy": RAW("leaves answers out itself"),
  "table-publishing.mjs copyNumbers": RAW("leaves answers out itself"),
  "table-publishing.mjs exposed": RAW("only whether named rows are there"),
  "table-row-services.mjs renameChoiceCells": RAW(
    "renames in every row, and asks it for which ones are counted",
  ),
  "table-row-services.mjs removedColumns": RAW(
    "only whether a removed column still has values",
  ),
  "table-row-services.mjs rowNames": RAW("finds the names that must go"),
  "table-rows-dump.mjs writeTableRowsDump": RAW("the operator's backup"),

  "table-rows.mjs formulaSqlOf": RAW("under the condition of its caller"),
  "table-rows.mjs viaSql": RAW(
    "the rows themselves, under the condition of its caller",
    4,
    1,
  ),
  "table-rows.mjs viaRows": ASKS(),
  "table-rows.mjs rowsOver": ASKS(),
  "table-rows.mjs formulaRows": ASKS(),
  "table-rows.mjs readPage": ASKS(2),
  "table-rows.mjs columnRows": ASKS(),
  "table-rows.mjs unmatchedNames": ASKS(),
  "table-rows.mjs sumColumn": ASKS(),
  "table-rows.mjs columnRanges": ASKS(),
  "table-rows.mjs findInRows": ASKS(),
  "table-rows.mjs countRows": ASKS(),
  "table-rows.mjs authorsOf": RAW(
    "who wrote the cells of rows `setRows` already found",
  ),
  "table-rows.mjs linkSql": RAW("nobody links to an answer: leaves them out"),
  "table-rows.mjs setRows": ASKS(),
  "table-rows.mjs movePositions": RAW(
    "the order of all rows; only positions come back, and go to nobody",
    5,
    3,
  ),
  "table-rows.mjs deleteRows": ASKS(),
  "table-rows.mjs foreignErased": RAW("counts rows that are not one's own", 2),
  "table-rows.mjs countErasure": RAW("how much an erase would take"),
  "table-rows.mjs ANSWERS_OF_PERSON": RAW("the answers one person sent"),
  "table-rows.mjs answerPage": RAW("the answers one person sent, for them"),
  "table-rows.mjs removeColumnCells": RAW("empties a column in every row"),
  "table-rows.mjs rowsById": ASKS(),
  "table-rows.mjs linkingRows": ASKS(),
  "table-rows.mjs rowsLinkingTo": ASKS(),
  "table-rows.mjs rowsNaming": RAW(
    "counts answers apart; `countRowsNaming` asks who sees them",
  ),
  "table-rows.mjs rowsByName": RAW("leaves answers out itself"),
  "table-rows.mjs columnTexts": RAW("leaves answers out itself"),
  "table-rows.mjs nameFacts": RAW("leaves answers out itself"),
  "table-rows.mjs similarNames": RAW("leaves answers out itself"),
  "table-rows.mjs namesSql": RAW("leaves answers out itself"),
  "table-rows.mjs convertColumnCells": RAW("converts a column in every row"),
  "table-rows.mjs copyRows": RAW(
    "copies no answer, and takes out the links to them",
    4,
  ),
  "table-rows.mjs restoreRows": RAW("only which ids are taken"),
  "table-trash.mjs LINKS_SQL": RAW("leaves answers out itself"),
};
const READ =
  /(?<!DELETE )(?:\b(?:FROM|JOIN|USING)\s+(?:public\.)?table_rows\b|,\s*(?:public\.)?table_rows(?=\s+(?:AS\s+)?[a-z]\w{0,2}\b))/g;

// A function, a service method, `live` of the history services, or a helper that takes `tx`.
const NAMED_HERE =
  /^(?:(?: {2})?(?:export )?(?:async )?function\*? | {4}async | {4}(?=live: Object\.freeze\()| {2}const (?=\w+ = (?:async )?\((?:tx|node),)|(?:export )?const )(\w+)/;
const SCOPE =
  /\b(?:openedAsDraft|answersFor|answersIn|answering|shownSql|unseenSql|showsAnswers|seesIn)\((?!tx, opened, at\) =>)|\banswers: (?:(?:[\w.]+ \? )?[\w.]+\.answers\b|asDraft)|^\s*answers,$/gm;

/** The server's modules, `[path, text]`, `table-answer-scope.mjs` only with `all`. */
function serverFiles(all = false) {
  return readdirSync(join(ROOT, "server/managed"), {
    withFileTypes: true,
    recursive: true,
  })
    .filter((entry) => entry.isFile() && /\.mjs$/.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name))
    .map((path) => [
      relative(join(ROOT, "server/managed"), path),
      readFileSync(path, "utf8"),
    ])
    .filter(([path]) => all || path !== "table-answer-scope.mjs");
}

/** The code of each function without its comments: `["file function", code]`. */
function* functionsIn(files) {
  for (const [path, text] of files) {
    const code = text
      .replace(/^\s*\/\*[\s\S]*?\*\//gm, "")
      .replace(/^\s*\/\/.*$/gm, "");
    const parts = new Map();
    let name = "";
    for (const line of code.split("\n")) {
      name = NAMED_HERE.exec(line)?.[1] ?? name;
      parts.set(name, `${parts.get(name) ?? ""}${line}\n`);
    }
    for (const [at, part] of parts) yield [`${path} ${at}`, part];
  }
}

test("everybody who makes or passes the scope of private answers is known", () => {
  const found = {};
  for (const [at, code] of functionsIn(serverFiles())) {
    const n = code.match(SCOPE)?.length ?? 0;
    if (n && !Object.hasOwn(OTHER_ANSWERS, at)) found[at] = n;
  }
  assert.deepEqual(
    found,
    Object.fromEntries(Object.entries(HOLDERS).map(([at, { n }]) => [at, n])),
    "a new maker or passer of the scope: decide whether these rows may show private answers, then add it with its reason",
  );
});

test("every statement that reads the rows is known, and each that does not ask who sees answers has its reason", () => {
  const found = {};
  for (const [at, code] of functionsIn(serverFiles(true))) {
    const n = code.match(READ)?.length ?? 0;
    if (!n) continue;
    found[at] = n;
    if (READS[at]?.raw < n)
      assert.match(code, /\bshownSql\(/, `${at} no longer asks shownSql`);
  }
  assert.deepEqual(
    found,
    Object.fromEntries(Object.entries(READS).map(([at, { n }]) => [at, n])),
    "a new read of table_rows: ask `shownSql` for the rows a person is shown, or add it with the reason why it shows nobody an answer",
  );
  for (const [at, { raw, why }] of Object.entries(READS))
    assert.ok(raw === 0 || why, `${at} has no reason`);
});

test("nothing that publishes, copies, hands out or draws a table knows the scope", () => {
  const importing = serverFiles().filter(([, text]) =>
    text.includes("/table-answer-scope.mjs"),
  );
  // It takes the answers off its counts, for everybody, and asks for no scope.
  const counts = "table-publishing.mjs";
  const [, publishing] = importing.find(([path]) => path === counts);
  assert.match(
    publishing,
    /^import \{ unseenSql \} from "\.\/table-answer-scope\.mjs";$/m,
  );
  const asked = [...publishing.matchAll(/\bunseenSql\(([^)]*)\)/g)];
  assert.deepEqual(
    asked.map(([, given]) => given),
    [`tx, null, null, "s"`, `tx, storeId, null, "s"`, `tx, null, null, "s"`],
  );
  // It only says whether the rows are in Public, for `answersFor` of its callers.
  const moves = "table-in-public.mjs";
  assert.match(
    importing.find(([path]) => path === moves)[1],
    /^import \{ movedSql \} from "\.\/table-answer-scope\.mjs";$/m,
  );
  // It says how many answers stay out of a file. Its rows are read without a scope:
  // `HOLDERS` keeps the mark and the scope to the two functions that say so.
  const counted = "table-downloads.mjs";
  assert.match(
    importing.find(([path]) => path === counted)[1],
    /^import \{\s+answersFor,\s+movedSql,\s+openedAsDraft,\s+showsAnswers,\s+\} from "\.\/table-answer-scope\.mjs";$/m,
  );
  const importers = importing
    .map(([path]) => path)
    .filter((path) => ![counts, moves, counted].includes(path))
    .sort();
  assert.deepEqual(importers, [
    "table-history.mjs",
    "table-linked-from.mjs",
    "table-row-services.mjs",
    "table-rows.mjs",
  ]);
  for (const [path, text] of serverFiles())
    assert.doesNotMatch(text, /includePrivate/, path);
});
