// DG-593: what a request to Public says and offers about a table it shows that is itself only a
// fixed copy: the day of that copy, how much the copy holds, no column worked out from a table
// the copy does not hold, and no values of different days under one day. Against a database that only answers; the proof on PostgreSQL is
// scripts/integration/managed-table-publishing.test.mjs ("read from a fixed copy").
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { createTableGraph } from "../../server/managed/table-links.mjs";
import {
  createTablePublishing,
  fixedCopyNotes,
  goneOriginalRefusal,
  strays,
} from "../../server/managed/table-publishing.mjs";
import {
  fixedCopyOf,
  takenOf,
  waitingCopyOf,
} from "../../server/managed/table-published.mjs";
import { shownTitle } from "../../server/managed/shown-title.mjs";
import { TABLE_LIMIT_DEFAULTS } from "../../server/managed/table-rows.mjs";
import {
  TYPE_CHECK_TRIES,
  repeatOnTypeChange,
} from "../../server/managed/table-type-check.mjs";

const id = (n) => `0000000${n}-0000-4000-8000-000000000000`;
const [ORDERS, JOBS, FIRMS, HOURS] = [1, 2, 3, 4].map(id);
const DAY = "2020-01-02T03:04:05.000Z";
const SAME_DAY = "2020-01-02T09:00:00.000Z";
const LATER = "2021-01-02T03:04:05.000Z";
/** The publication a table in Public has, and the one it gets when it is published again. */
const [PUBLISHED, AGAIN] = ["b", "c"].map(
  (n) => `${n}0000000-0000-4000-8000-000000000000`,
);
const text = (key) => ({ key, label: key, type: "text" });
const number = (key) => ({ key, label: key, type: "number" });
const link = (key, to) => ({
  key,
  label: key,
  type: "link",
  table: `ws/${to}`,
});
const lookup = (key, via, column) => ({
  key,
  label: key,
  type: "lookup",
  via,
  column,
});
const formula = (key, written) => ({
  key,
  label: key,
  type: "formula",
  formula: written,
});
const total = (key, of, by, column) => ({
  key,
  label: key,
  type: "rollup",
  table: `ws/${of}`,
  link: by,
  column,
  agg: "sum",
});

/** Jobs name a firm, look its rate up, and add their own hours up. */
const TABLES = {
  [FIRMS]: {
    title: "Firms",
    columns: [
      text("name"),
      number("rate"),
      link("hour", HOURS),
      lookup("hourdays", "hour", "jobdays"),
    ],
  },
  [HOURS]: {
    title: "Hours",
    columns: [
      number("n"),
      link("job", JOBS),
      link("order", ORDERS),
      lookup("jobrate", "job", "rate"),
      lookup("jobdays", "job", "days"),
    ],
  },
  [JOBS]: {
    title: "Jobs",
    columns: [
      text("no"),
      number("days"),
      formula("twice", "{days} * 2"),
      link("firm", FIRMS),
      link("order", ORDERS),
      link("after", JOBS),
      lookup("before", "after", "days"),
      lookup("rate", "firm", "rate"),
      formula("cost", "{rate} * {days}"),
      formula("more", "{cost} + 1"),
      total("hours", HOURS, "job", "n"),
      total("paid", HOURS, "job", "jobrate"),
      { key: "lead", label: "lead", type: "person" },
      formula("cut", "LEFT({lead}, 3)"),
    ],
  },
};
/** A published fixed copy, with the publication it had when its columns were read. */
const COPY = {
  copied: true,
  asOf: DAY,
  linkStoreId: "jobs",
  publicationId: PUBLISHED,
};
const storeIn = { [ORDERS]: "orders", [FIRMS]: "firms", [HOURS]: "hours" };
/** A graph over `columns` of Orders, with Jobs as `jobs` says (null: it cannot be opened), and `others`. */
function read(columns, jobs = COPY, top = {}, others = {}, tx = {}) {
  const graph = createTableGraph({
    tx,
    today: 46000,
    limits: { tablesPerChain: 8, rowsPerFormula: 1000 },
    icuReady: async () => true,
    open: async (documentId) =>
      (documentId === JOBS && jobs === null) || others[documentId] === null
        ? null
        : {
            documentId,
            table: TABLES[documentId],
            title: TABLES[documentId]?.title,
            storeId: storeIn[documentId] ?? (jobs.copied ? "copy" : "jobs"),
            linkStoreId: storeIn[documentId] ?? "jobs",
            ...(documentId === JOBS ? jobs : others[documentId]),
          },
  });
  const node = graph.top({
    documentId: ORDERS,
    table: { title: "Orders", columns },
    storeId: "orders",
    ...top,
  });
  return { graph, node };
}
const through = (column) => [
  text("no"),
  link("job", JOBS),
  lookup("shown", "job", column),
];

test("only what a fixed copy does not hold itself counts as from elsewhere", async () => {
  const of = async (columns, ...rest) => {
    const { graph, node } = read(columns, ...rest);
    return (await strays(graph, node, columns.at(-1).key)).size > 0;
  };
  for (const [column, expected] of [
    ["no", false],
    ["days", false],
    ["twice", false],
    // Another row of the same copy.
    ["before", false],
    ["firm", true],
    ["rate", true],
    ["cost", true],
    // A formula over that formula.
    ["more", true],
    ["hours", true],
  ]) {
    assert.equal(await of(through(column)), expected, column);
    assert.equal(
      await of([text("no"), total("sum", JOBS, "order", column)]),
      expected,
      `total of ${column}`,
    );
    // Read from the table itself, nothing is missing.
    assert.equal(await of(through(column), {}), false, `${column}, live`);
  }
  // One of the table's own columns over such a one.
  assert.equal(
    await of([...through("rate"), formula("own", "{shown} + 1")]),
    true,
  );
  // What the older copy holds of Jobs for it, it holds.
  const held = {
    table: { title: "Jobs", columns: [text("no"), number("rate")] },
    storeId: "held",
    linkStoreId: "jobs",
    asOf: DAY,
  };
  const shown = {
    sources: new Map([[JOBS, held]]),
    numbers: null,
    leftOut: new Set(),
  };
  assert.equal(
    await of(through("rate"), COPY, { copied: true, asOf: DAY, shown }),
    false,
  );
  // Without it, a copy's own column is worked out from today's table.
  assert.equal(await of(through("no"), {}, { copied: true }), true);
});

const actor = { id: id(9) };
const COUNTS = { orders: 5, jobs: 40, copy: 12, held: 2, later: 3 };
/** A statement that takes the private answers of the store `s` off its row count. */
const LESS_ANSWERS =
  /s\.row_count - \(SELECT count\(\*\) FROM table_rows r WHERE r\.store_id=s\.id AND r\.via_form IS NOT NULL AND r\.private_answer\)/;
/** The workbook in Public. */
const BOOK = "b0000000-1111-4000-8000-000000000000";
/** Of the three rows that are named, how many a copy holds. */
const USED = { copy: 2, held: 2, later: 3 };
/** What a request writes, for `says`. */
const WRITES = {
  "INSERT INTO": [],
  // Every store asked for is there.
  "change_seq FROM table_stores": (log) =>
    log.at(-1)[1][0].map((one) => ({ id: one, change_seq: "1" })),
  "SELECT 1 FROM table_stores": [],
  "UPDATE table_stores": [{ total: 1 }],
  "SELECT id FROM table_rows": [],
};
/** The same where the rows themselves do not matter: none is named. */
const SENT = { ...WRITES, "SELECT DISTINCT k.target_row_id": [] };
/**
 * The service over `columns`, and a database that answers what `says` or the
 * usual. `open` are the published tables in Public, `direct` those of them that are only the
 * draft of one, `newer` those with a saved version nobody published, `foreign` the tables of
 * somebody else. `publication` is the one each of `open` has by now, `deleted` those that are
 * gone when they are held. `others` is how tables beside Jobs are read, `store` what Orders is
 * read from. `parts` makes it a workbook of tables with these columns: `{ columns, top }`, `top`
 * how the table itself is read; with `leaving` it is published as `BOOK`, and these tables leave
 * Public with it. `texts` are the columns of Orders by revision id, where they differ. Rows
 * in `says` may be a function of the statements so far. `defined` are the tables a definition is
 * asked for by their id: their columns, or null for one that cannot be read. `origins` are the
 * stores that the cells of a copy were worked out with, by the copy's store. `aliases` are the
 * other documents that are Orders. `counts` is how many rows each store has, `privates` how many
 * of them are private answers, and `shown` whether the person is shown those. `orphans` are the
 * copies in Public or in the request whose own table was deleted for good.
 */
function service(
  columns,
  jobs,
  says = {},
  {
    open = [],
    direct = [],
    newer = [],
    foreign = [],
    publication = PUBLISHED,
    deleted = [],
    others = {},
    store = { id: "orders", kind: "table", sourceId: "orders" },
    parts = null,
    leaving = null,
    texts = {},
    defined = {},
    origins = {},
    aliases = [],
    counts = COUNTS,
    privates = {},
    shown = true,
    orphans = [],
  } = {},
) {
  const log = [];
  /** How many rows `sql` counts in the store `of`, as the database would. */
  const counted = (of, sql) =>
    counts[of] - (LESS_ANSWERS.test(sql) ? (privates[of] ?? 0) : 0);
  const facts = (documentId, sql) => ({
    id: documentId,
    owner_id: foreign.includes(documentId) ? id(6) : actor.id,
    title: TABLES[documentId]?.title ?? "Orders",
    head_revision_id: id(8),
    parent_document_id: null,
    saved_by: actor.id,
    // A copy moved out of Public is its author's own shared table, so it can be sent again.
    sendable: true,
    // As the database counts: a table that only has a copy has no store of its own.
    row_count: documentId === JOBS && !jobs?.copied ? counted("jobs", sql) : 0,
    private_answers: documentId === JOBS && privates.jobs > 0,
  });
  const answers = [
    [
      /^SELECT DISTINCT d\.id/,
      ([ids], sql) =>
        open
          .filter((one) => ids.includes(one))
          .filter(
            (one) => !direct.includes(one) || sql.includes("published_as"),
          )
          .filter(
            (one) => !newer.includes(one) || !sql.includes("head_revision_id"),
          )
          .map((one) => ({ id: one, publication_id: publication })),
    ],
    [
      /^WITH root AS/,
      ([of]) =>
        Object.hasOwn(defined, of)
          ? [{ document_id: of, revision_id: id(8), revision_document_id: of }]
          : [],
    ],
    [/in_trash/, () => [{ id: "copy", kind: "copy", created_at: DAY }]],
    [
      /^SELECT d\.id, d\.owner_id/,
      ([ids], sql) => ids.map((one) => facts(one, sql)),
    ],
    [/FROM documents WHERE published_as/, () => []],
    [
      /FROM table_erasures/,
      ([ids]) => ids.map((of) => ({ id: of, erased: "0" })),
    ],
    [
      /^SELECT title, publication_id/,
      ([of]) => (of === BOOK ? [{ title: "Book", publication_id: AGAIN }] : []),
    ],
    [/^SELECT o\.id, o\.version, a\.answers/, () => []],
    // The tables that the cells of these copies were made from.
    [
      /^SELECT DISTINCT target_store_id AS id FROM table_links/,
      ([ids]) =>
        ids.flatMap((one) => origins[one] ?? []).map((of) => ({ id: of })),
    ],
    // The rows that the cells of such a copy were made from: none, unless `says` has some.
    [/^SELECT row_id, target_store_id, target_row_id/, () => []],
    [
      /^SELECT o\.id FROM documents d JOIN documents o/,
      () => leaving.map((one) => ({ id: one })),
    ],
    [/^WITH RECURSIVE up/, () => [{ personal: false, shared: false }]],
    [
      /^SELECT count\(\*\)::int AS n FROM table_rows/,
      ([of]) => [{ n: privates[of] ?? 0 }],
    ],
    [
      /^SELECT .*row_count.* AS n FROM table_stores/,
      ([of], sql) => [{ n: counted(of, sql) }],
    ],
    [/^SELECT head_revision_id AS id/, () => [{ id: id(8) }]],
    // A fixed copy was taken by the text Orders have now.
    [
      /^SELECT r\.id AS taken_id/,
      () => [{ taken_id: id(8), taken_of: ORDERS }],
    ],
    [
      /^SELECT DISTINCT k\.target_row_id/,
      ([, , , , copy]) =>
        ["a", "b", "c"].slice(0, USED[copy] ?? 3).map((row) => ({ id: row })),
    ],
  ];
  const d = {
    id: ORDERS,
    title: "Orders",
    kind: "table",
    folderId: id(6),
    ownerId: actor.id,
    publishedAs: null,
    headRevisionId: id(8),
    lineage: { sourceDocumentId: id(5) },
  };
  const tables = new Map(
    (parts ?? []).map((part, i) => [
      `a000000${i}-0000-4000-8000-000000000000`,
      part,
    ]),
  );
  const tx = {
    readModels: {
      withMetadataBudget: () => ({
        folders: { areaSlots: async () => ["public-root"] },
        metadataConsumption: () => ({ total: 0 }),
      }),
    },
    documents: {
      lockShared: async (one) => {
        log.push(["HELD", one]);
        if (deleted.includes(one))
          throw Object.assign(new Error("gone"), { code: "not-found" });
      },
      ownedTables: async () => [...tables.keys()].map((one) => ({ id: one })),
      get: async (one) => ({ ...d, id: one, title: `Tab ${one[7]}` }),
    },
    async query(sql, values) {
      log.push([sql.trim(), values]);
      // Before `says`, whose shorter parts are in this one too.
      if (sql.includes("SELECT DISTINCT ON (s.shown_in)"))
        return { rows: orphans };
      for (const [part, rows] of Object.entries(says))
        if (sql.includes(part))
          return { rows: typeof rows === "function" ? rows(log) : rows };
      const found = answers.find(([pattern]) => pattern.test(sql.trim()));
      assert.ok(found, sql);
      return { rows: found[1](values, sql) };
    },
  };
  const publishing = createTablePublishing({
    c: { settings: { tenantId: id(7), limits: { maxFolderDepth: 8 } } },
    tenantId: id(7),
    limits: TABLE_LIMIT_DEFAULTS,
    definitionOf: async (_tx, revision, documentId) =>
      Object.hasOwn(defined, documentId)
        ? defined[documentId] && { table: { columns: defined[documentId] } }
        : texts[revision] === null
          ? null
          : {
              table: {
                title: "Orders",
                columns:
                  texts[revision] ?? tables.get(documentId)?.columns ?? columns,
              },
            },
    storeOf: async () => store,
    readAs: async (_tx, read) => read,
    keepsCopy: async () => false,
    readsAnswers: async (_tx, who, _state, documentId) => {
      assert.equal(who, actor);
      assert.match(documentId, /^[0-9a-f]{8}-/);
      return shown;
    },
    liveGraph: async (_tx, _actor, _state, of, _storeId, held) =>
      read(
        of.table.columns,
        jobs,
        tables.get(of.d.id)?.top ??
          (held
            ? { copied: true, asOf: store.asOf, shown: held, aliases }
            : { aliases }),
        others,
        tx,
      ),
  });
  const state = { readBudget: { metadataBytes: "0" } };
  /** What a request wrote: `{ stores: [{ kind, shown }], answers, rows }`, the rows a statement. */
  const written = () => ({
    stores: log.flatMap(([sql, values]) =>
      sql.startsWith("INSERT INTO table_stores")
        ? [{ kind: values[2], shown: values[6] && JSON.parse(values[6]) }]
        : [],
    ),
    answers: log
      .filter(([sql]) =>
        sql.startsWith("INSERT INTO table_publication_answers"),
      )
      .map(([, values]) => JSON.parse(values[1]))
      .at(-1),
    rows: log
      .filter(([sql]) => sql.includes("jsonb_to_recordset"))
      .map(([, values]) => JSON.parse(values[1])),
  });
  return {
    publishing,
    tx,
    d: parts
      ? {
          ...d,
          kind: "workbook",
          title: "Book",
          publishedAs: leaving && BOOK,
        }
      : d,
    target: leaving && { id: BOOK, title: "Book", publicationId: AGAIN },
    state,
    log,
    written,
    /** The documents held, and whether anything was written before the first of them. */
    heldFirst: () => {
      const at = (wanted) => log.findIndex(([sql]) => wanted.test(sql));
      const wrote = at(/^(INSERT|UPDATE)/);
      return {
        ids: log.filter(([sql]) => sql === "HELD").map(([, one]) => one),
        first: wrote < 0 || at(/^HELD$/) < wrote,
      };
    },
  };
}
const planOf = async ({ publishing, tx, d, state }) =>
  (await publishing.plan(tx, actor, state, { d, revisionId: id(8) })).sources;
const send = ({ publishing, tx, d, state, target }, sourceAnswers) =>
  publishing.submitted(tx, actor, state, {
    d,
    target,
    folderId: d.folderId,
    revisionId: id(8),
    proposalId: id(4),
    sourceAnswers,
  });
/** What the server says when it refuses `sourceAnswers`. */
async function refusedWith(made, sourceAnswers) {
  let problems;
  await assert.rejects(send(made, sourceAnswers), (error) => {
    problems = error.storyProblems;
    if (!Array.isArray(problems)) throw error;
    return true;
  });
  return problems;
}
const offered = async (made) =>
  Object.fromEntries(
    (await planOf(made)).map(({ title, answers }) => [title, answers]),
  );
const show = (...sources) =>
  sources.map((source) => ({ source, answer: "show" }));
const sourceOf = async (...args) => {
  const sources = await planOf(service(...args));
  assert.equal(sources.length, 1);
  return sources[0];
};

test("the plan names the day of the copy and counts what it holds", async () => {
  const old = await sourceOf(through("twice"), COPY);
  assert.deepEqual(
    [old.asOf, old.usedRows, old.rowCount, old.answers],
    [DAY, 2, COUNTS.copy, ["show", "leave-out", "publish"]],
  );
  const live = await sourceOf(through("twice"), {});
  assert.deepEqual(
    [Object.hasOwn(live, "asOf"), live.usedRows, live.rowCount, live.answers],
    [false, 3, COUNTS.jobs, ["show", "leave-out", "publish"]],
  );
});

// DG-590. Each count falls on its own: in table-publishing.mjs take `unseenSql` out of `rowsIn`
// (the plan's rows, the size of a copy) or of `factsOf` (a source's rows).
test("no count of the plan has private answers in it, not for their owner either", async () => {
  const privates = { orders: 2, jobs: 3 };
  const planned = async (options) => {
    const { publishing, tx, d, state } = service(
      through("twice"),
      {},
      {},
      {
        privates,
        ...options,
      },
    );
    return publishing.plan(tx, actor, state, { d, revisionId: id(8) });
  };
  const alone = await planned();
  assert.deepEqual([alone.rowCount, alone.privateAnswers], [3, 2]);
  assert.deepEqual(
    alone.sources.map(({ rowCount }) => rowCount),
    [37],
  );
  // Each table of this workbook reads the store of Orders: twice its rows.
  const book = await planned({
    parts: [{ columns: through("twice") }, { columns: [text("no")] }],
  });
  assert.deepEqual(
    [book.tables, book.rowCount, book.privateAnswers],
    [2, 6, 4],
  );
  assert.deepEqual(
    book.sources.map(({ rowCount }) => rowCount),
    [37],
  );
});

/** Orders hold private answers, `n` of them, and are sent as the table itself: why not. */
const whyNotMoved = async (n, shown) => {
  const { publishing, tx, d, state } = service([text("no")], {}, WRITES, {
    privates: { orders: n },
    shown,
  });
  let problems;
  await assert.rejects(
    publishing.submitted(tx, actor, state, {
      d,
      target: null,
      folderId: d.folderId,
      revisionId: id(8),
      proposalId: id(4),
      rows: "move",
    }),
    (error) => {
      problems = error.storyProblems;
      if (!Array.isArray(problems)) throw error;
      return true;
    },
  );
  assert.equal(problems.length, 1);
  assert.equal(problems[0].code, "holds-private-answers");
  return problems[0].message;
};

// Red with `n` in place of `readsAnswers(…) ? n : null` in `takeTable`.
test("who sends a table with private answers reads how many only when they are shown them", async () => {
  assert.deepEqual(
    [await whyNotMoved(2, true), await whyNotMoved(1, true)],
    [
      "rows: Orders holds 2 private answers from forms. Delete them first, or publish a fixed copy, which leaves them out.",
      "rows: Orders holds 1 private answer from a form. Delete it first, or publish a fixed copy, which leaves it out.",
    ],
  );
  for (const n of [1, 2])
    assert.equal(
      await whyNotMoved(n, false),
      "rows: Orders holds private answers from forms. Delete them first, or publish a fixed copy, which leaves them out.",
    );
});

// Red with `privateAnswers(tx, store?.id)` for `answersInPlan(…)` in `planTable`.
test("the plan counts private answers only for who is shown them, and only where the rows would move", async () => {
  const planned = async (options, lineage, own = []) => {
    const says = { ...WRITES, "SELECT 1 FROM table_stores": own };
    const { publishing, tx, d, state } = service([text("no")], {}, says, {
      privates: { orders: 2 },
      ...options,
    });
    return publishing.plan(tx, actor, state, {
      d: { ...d, ...(lineage === undefined ? {} : { lineage }) },
      revisionId: id(8),
    });
  };
  assert.equal((await planned({})).privateAnswers, 2);
  assert.equal((await planned({ shown: false })).privateAnswers, 0);
  // Changed in Public itself: its rows are there, and the server asks nothing of its answers.
  const keeper = await planned({}, null, [{}]);
  assert.deepEqual([keeper.ways, keeper.privateAnswers], [["move"], 0]);
  // It shows a fixed copy there: the change carries no rows at all.
  const copied = await planned({}, null);
  assert.deepEqual([copied.ways, copied.privateAnswers], [[], 0]);
  const book = { parts: [{ columns: [text("no")] }] };
  assert.equal((await planned(book)).privateAnswers, 2);
  assert.equal((await planned({ ...book, shown: false })).privateAnswers, 0);
});

/**
 * Orders are published as `BOOK` and hold two private answers. With `there` their rows are that
 * document's already (an answer came while it was in the Trash); else they are still the draft's.
 */
const nextVersion = (there) => {
  const holder = there ? BOOK : ORDERS;
  const says = {
    ...WRITES,
    "SELECT 1 FROM table_stores": there ? [{}] : [],
    in_trash: [],
    // What it shows in Public was sent without answers.
    "JOIN table_publication_answers a": [],
  };
  const made = service([text("no")], {}, says, {
    privates: { orders: 2 },
    store: {
      id: "orders",
      kind: "table",
      sourceId: "orders",
      documentId: holder,
      ownerId: holder,
    },
  });
  return { ...made, d: { ...made.d, publishedAs: BOOK } };
};

// Red with `target?.id === d.id` for `rowsStay(…)` in `answersInPlan`.
test("the plan of a next version asks nothing of answers that are in Public already", async () => {
  const planned = async (there) => {
    const { publishing, tx, d, state } = nextVersion(there);
    return publishing.plan(tx, actor, state, { d, revisionId: id(8) });
  };
  const next = await planned(true);
  assert.deepEqual([next.ways, next.privateAnswers], [["move"], 0]);
  assert.equal(next.rowCount, 3, "none of them is counted as public");
  // Published, but its rows never moved there: they would now.
  assert.equal((await planned(false)).privateAnswers, 2);
});

// The first half is red with `target?.id !== d.id` for `!rowsStay(…)` in `takeTable`, the second
// with `!target` there.
test("a next version is sent with answers that are in Public already, and refused while its rows would move", async () => {
  const sending = ({ publishing, tx, d, state }) =>
    publishing.submitted(tx, actor, state, {
      d,
      target: { id: BOOK, title: "Orders", publicationId: AGAIN },
      folderId: d.folderId,
      revisionId: id(8),
      proposalId: id(4),
      rows: "move",
    });
  const made = nextVersion(true);
  await sending(made);
  assert.equal(made.written().answers.rows, "move");
  await assert.rejects(sending(nextVersion(false)), (error) => {
    assert.deepEqual(
      error.storyProblems?.map(({ code }) => code),
      ["holds-private-answers"],
      error.message,
    );
    return true;
  });
});

test("what the copy would have to work out from another table can only be left out", async () => {
  for (const column of ["rate", "cost", "more", "hours"])
    for (const columns of [
      through(column),
      [text("no"), total("sum", JOBS, "order", column)],
    ])
      assert.deepEqual(
        (await sourceOf(columns, COPY)).answers,
        ["leave-out"],
        column,
      );
  assert.ok(
    (await sourceOf(through("cost"), {})).answers.includes("show"),
    "a table read live shows it as before",
  );
  // What is counted is the copy, so the question names its day.
  const source = await sourceOf(through("rate"), COPY);
  assert.deepEqual(
    [source.asOf, source.usedRows, source.rowCount],
    [DAY, 2, COUNTS.copy],
  );
});

test("the server's words name the day, or today, or what is missing", async () => {
  const said = async (columns, jobs, sourceAnswers) => {
    const problems = await refusedWith(service(columns, jobs), sourceAnswers);
    assert.equal(problems.length, 1);
    return problems[0];
  };
  const old = await said(through("twice"), COPY);
  assert.equal(old.code, "answer-missing");
  assert.match(
    old.message,
    /show them as in the fixed copy of 2020-01-02, or leave them out/,
  );
  assert.doesNotMatch(old.message, /today/);
  assert.match(
    (await said(through("twice"), {})).message,
    /show them as they are today, or leave them out, or publish Jobs too/,
  );
  const refused = await said(through("cost"), COPY, [
    { source: JOBS, answer: "show" },
  ]);
  assert.equal(refused.code, "answer-not-offered");
  assert.match(
    refused.message,
    /a fixed copy behind Jobs does not hold in full\. Say whether to leave them out \(/,
  );
});

test("the reviewer's answer has the day stored with the copies, the oldest of a source", async () => {
  const table = async (copies, answer = "show") => {
    const { publishing, tx } = service([], COPY, {
      "FROM table_publication_answers": [
        {
          answers: {
            rows: "move",
            sources: { [JOBS]: answer },
            columns: { [JOBS]: ["shown", "sum"] },
            titles: { [JOBS]: "Jobs" },
          },
        },
      ],
      "kind<>'table'": copies,
      "s.kind='table'": [{ id: "orders", n: 5, changed: 0 }],
    });
    const { sources } = await publishing.requested(tx, {
      id: id(4),
      submittedDocumentId: ORDERS,
    });
    return sources[0];
  };
  const source = (asOf) => ({
    kind: "source",
    shown_in: ORDERS,
    n: 2,
    shown_columns: {
      documentId: JOBS,
      title: "Jobs",
      columns: [{ key: "no", label: "no" }],
      ...(asOf ? { asOf } : {}),
    },
  });
  const numbers = (asOf, label = "sum") => ({
    kind: "numbers",
    shown_in: ORDERS,
    n: 5,
    shown_columns: {
      documentId: ORDERS,
      title: "Orders",
      columns: [{ key: "sum", label }],
      asOf,
    },
  });
  assert.equal((await table([source(DAY)])).asOf, DAY);
  assert.equal((await table([source(LATER), numbers(DAY)])).asOf, DAY);
  assert.equal((await table([numbers(DAY)])).asOf, DAY);
  // Fixed when it was sent: no older day to name.
  for (const copies of [[source()], [source(), numbers(DAY, "other")]])
    assert.ok(!Object.hasOwn(await table(copies), "asOf"));
  assert.ok(!Object.hasOwn(await table([], "leave-out"), "asOf"));
});

/** Hours of Orders beside days of Jobs, added up in one table. */
const SUMS = [
  text("no"),
  total("worked", HOURS, "order", "n"),
  total("planned", JOBS, "order", "days"),
];

test("a source that a fixed copy holds only as a total is sent with that total", async () => {
  const made = service(
    [text("no"), total("sum", HOURS, "order", "n")],
    {},
    {
      "FROM table_stores c JOIN table_stores s": [
        {
          id: "sums",
          kind: "numbers",
          source_store_id: "first",
          created_at: DAY,
          shown_columns: {
            documentId: ORDERS,
            title: "Orders",
            columns: [{ key: "sum", label: "sum", type: "number" }],
          },
        },
      ],
      "SELECT p.revision_id, p.revision_document_id": [
        { revision_id: id(8), revision_document_id: ORDERS },
      ],
      ...WRITES,
    },
    { store: { id: "orders", kind: "copy", sourceId: "first", asOf: DAY } },
  );
  assert.deepEqual(await offered(made), { Hours: ["show", "leave-out"] });
  await send(made, show(HOURS));
  const { stores, answers } = made.written();
  assert.deepEqual(
    stores.map(({ kind, shown }) => [kind, shown.asOf]),
    [
      ["copy", DAY],
      ["numbers", DAY],
    ],
  );
  assert.deepEqual(answers.days, { [HOURS]: DAY });
});

test("a table that cannot be opened, or a column of it that is gone, can be left out", async () => {
  const closed = service(through("days"), null);
  const [source] = await planOf(closed);
  assert.deepEqual(
    [source.title, source.shownColumns, source.answers],
    [null, [], ["leave-out"]],
  );
  assert.match(
    (await refusedWith(closed))[0].message,
    /which is not yours to show/,
  );
  const gone = await sourceOf(through("gone"), {});
  assert.deepEqual(gone.shownColumns, ["no"]);
  assert.deepEqual(gone.answers, ["leave-out", "publish"]);
});

test("totals of different days are not shown together", async () => {
  const mixed = () => service(SUMS, COPY, WRITES);
  assert.deepEqual(await offered(mixed()), {
    Hours: ["leave-out", "publish"],
    Jobs: ["leave-out", "publish"],
  });
  const problems = await refusedWith(mixed(), show(HOURS, JOBS));
  assert.deepEqual(
    problems.map(({ code }) => code),
    ["answer-not-offered", "answer-not-offered"],
  );
  assert.match(
    problems[0].message,
    /^sourceAnswers: Orders shows worked from Hours, and its totals are of different days \(worked from Hours as of today and planned from Jobs as of 2020-01-02\), so they cannot be shown together\. Say whether to leave them out, or publish Hours too \(/,
  );
  assert.match(
    problems[1].message,
    /^sourceAnswers: Orders shows planned from Jobs, and its totals .* Say whether to leave them out, or publish Jobs too \(/,
  );
  // Two old days are as different as one and today.
  const at = (asOf) => ({
    others: { [HOURS]: { ...COPY, linkStoreId: "hours", asOf } },
  });
  assert.deepEqual(await offered(service(SUMS, COPY, WRITES, at(LATER))), {
    Hours: ["leave-out", "publish"],
    Jobs: ["leave-out", "publish"],
  });
  // Of one day they are, whatever the hour: two copies of one request are not of one moment.
  const same = service(SUMS, COPY, WRITES, at(SAME_DAY));
  assert.deepEqual(await offered(same), {
    Hours: ["show", "leave-out", "publish"],
    Jobs: ["show", "leave-out", "publish"],
  });
  await send(same, show(HOURS, JOBS));
  assert.deepEqual(
    same.written().stores.map(({ kind, shown }) => [kind, shown?.asOf]),
    [
      ["copy", undefined],
      ["numbers", DAY],
    ],
  );
  // And so are live ones, or rows of one day beside totals of another.
  assert.deepEqual(await offered(service(SUMS, {})), {
    Hours: ["show", "leave-out", "publish"],
    Jobs: ["show", "leave-out", "publish"],
  });
  assert.deepEqual(
    await offered(service([...through("days"), SUMS[1]], COPY)),
    {
      Hours: ["show", "leave-out", "publish"],
      Jobs: ["show", "leave-out", "publish"],
    },
  );
});

/** A table that is itself a copy and holds Jobs as of `asOf`, in the store `storeId`. */
const holding = (storeId, asOf) => ({
  columns: through("days"),
  top: {
    copied: true,
    asOf,
    shown: {
      sources: new Map([
        [
          JOBS,
          {
            table: { title: "Jobs", columns: [text("no"), number("days")] },
            title: "Jobs",
            storeId,
            linkStoreId: "jobs",
            asOf,
          },
        ],
      ]),
      numbers: null,
      leftOut: new Set(),
    },
  },
});

test("two tables of a workbook show one source as of one day or not at all", async () => {
  const LIVE = { columns: through("days") };
  const book = (...parts) => service([], {}, WRITES, { parts });
  for (const [parts, counts] of [
    // The counts are of one view, so no more rows are used than there are.
    [
      [holding("held", DAY), LIVE],
      [3, COUNTS.jobs, undefined],
    ],
    [
      [LIVE, holding("held", DAY)],
      [3, COUNTS.jobs, undefined],
    ],
    [
      [holding("held", DAY), holding("later", LATER)],
      [3, COUNTS.later, LATER],
    ],
  ]) {
    const [source, ...more] = await planOf(book(...parts));
    assert.deepEqual(more, []);
    assert.deepEqual(source.answers, ["leave-out"]);
    assert.deepEqual([source.usedRows, source.rowCount, source.asOf], counts);
    assert.equal(Object.hasOwn(source, "asOf"), counts[2] !== undefined);
    // Each table for itself would offer it; the request is checked against both.
    const made = service([], {}, SENT, { parts });
    const [problem] = await refusedWith(made, show(JOBS));
    assert.equal(problem.code, "answer-not-offered");
    assert.match(
      problem.message,
      /from Jobs, and the tables sent together show Jobs as of different days \((today and 2020-01-02|2020-01-02 and today|2020-01-02 and 2021-01-02)\), so it cannot be shown\. Say whether to leave them out \(/,
    );
    assert.deepEqual(made.written().stores, []);
  }
  const same = [holding("held", DAY), holding("later", SAME_DAY)];
  const [source] = await planOf(book(...same));
  assert.deepEqual(
    [source.usedRows, source.rowCount, source.asOf, source.answers],
    [3, COUNTS.later, DAY, ["show", "leave-out"]],
  );
  const made = service([], {}, SENT, { parts: same });
  await send(made, show(JOBS));
  assert.deepEqual(
    made
      .written()
      .stores.flatMap(({ kind, shown }) =>
        kind === "source" ? [shown.asOf] : [],
      ),
    [DAY, SAME_DAY],
  );
  // One that cannot show it takes that answer from the other one too.
  const other = { parts: [{ columns: through("days") }, { columns: SUMS }] };
  const [problem] = await refusedWith(
    service([], COPY, SENT, other),
    show(HOURS, JOBS),
  );
  assert.match(
    problem.message,
    /Tab 0 shows job and shown from Jobs, and another table sent with it cannot show them\. Say whether to leave them out, or publish Jobs too \(/,
  );
});

test("rows and totals of one source that an older copy holds of two days are not shown", async () => {
  const from = (asOf) => {
    const { columns, top } = holding("held", DAY);
    const numbers = { types: { sum: "number" }, storeId: "sums", asOf };
    return service([], {}, WRITES, {
      parts: [
        {
          columns: [...columns, total("sum", JOBS, "order", "days")],
          top: { ...top, shown: { ...top.shown, numbers } },
        },
      ],
    });
  };
  assert.deepEqual(await offered(from(SAME_DAY)), {
    Jobs: ["show", "leave-out"],
  });
  assert.deepEqual(await offered(from(LATER)), { Jobs: ["leave-out"] });
  const [{ message }] = await refusedWith(from(LATER), show(JOBS));
  assert.match(
    message,
    /from Jobs, and those values are of different days \(job and shown as of 2020-01-02 and sum as of 2021-01-02\), so they cannot be shown as a whole\./,
  );
});

test("a live source is shown where what a copy behind it lacks is the published table itself", async () => {
  const columns = [
    text("no"),
    link("hour", HOURS),
    lookup("shown", "hour", "jobrate"),
  ];
  const held = { [HOURS]: { ...COPY, linkStoreId: "hours" } };
  const of = async (options) =>
    (await offered(service(columns, COPY, {}, options))).Hours;
  assert.deepEqual(await of({ open: [FIRMS] }), [
    "show",
    "leave-out",
    "publish",
  ]);
  // It is not in Public: not shown, but its own publication asks its own questions.
  assert.deepEqual(await of({}), ["leave-out", "publish"]);
  // Nor is a draft of it, nor one with a saved version nobody published.
  for (const not of ["direct", "newer"])
    assert.deepEqual(
      await of({ open: [FIRMS], [not]: [FIRMS] }),
      ["leave-out", "publish"],
      not,
    );
  // Of an old day it is strict: a value of today has no place under that day.
  assert.deepEqual(await of({ open: [FIRMS, JOBS], others: held }), [
    "leave-out",
  ]);
});

/** Jobs' rate through Hours, which are live, and the fixed copy of Jobs behind them. */
const BEHIND_HOURS = [
  text("no"),
  link("hour", HOURS),
  lookup("shown", "hour", "jobrate"),
];
const handedOver = (made, entry) =>
  made.publishing.handOver(made.tx, {
    proposalId: id(4),
    childId: id(3),
    entry,
    draft: { id: ORDERS },
    publicId: id(2),
  });

test("a request is approved only while the table behind the copy is still in Public", async () => {
  const made = service(BEHIND_HOURS, COPY, SENT, { open: [FIRMS] });
  await send(made, show(HOURS));
  const { answers } = made.written();
  // Also where it is the person's own, as here.
  assert.deepEqual(answers.whileOpen, [FIRMS]);
  const notes = { [HOURS]: [{ message: "Left empty." }] };
  const entry = { ...answers, rows: "copy", days: { [HOURS]: DAY }, notes };
  await handedOver(made, entry);
  const { whileOpen: _whileOpen, used: _used, ...kept } = entry;
  assert.deepEqual(made.written().answers, kept);
  const gone = service(BEHIND_HOURS, COPY, SENT);
  await assert.rejects(handedOver(gone, entry), (error) => {
    if (!error.storyProblems) throw error;
    assert.equal(error.storyProblems[0].code, "source-left-public");
    return true;
  });
  assert.equal(gone.written().answers, undefined);
});

test("rows of somebody else's fixed copy are not named through one's own table", async () => {
  const columns = [
    text("no"),
    link("hour", HOURS),
    lookup("shown", "hour", "job"),
  ];
  const of = async (jobs, options) =>
    (await offered(service(columns, jobs, {}, options))).Hours;
  assert.deepEqual(await of({}, {}), ["show", "leave-out", "publish"]);
  for (const jobs of [{}, COPY])
    assert.deepEqual(await of(jobs, { foreign: [JOBS] }), [
      "leave-out",
      "publish",
    ]);
});

/** Hours are live and name their own number; their `jobdays` come from the fixed copy of Jobs. */
const MIXED_HOURS = [
  text("no"),
  link("hour", HOURS),
  lookup("own", "hour", "n"),
  lookup("old", "hour", "jobdays"),
];
const WHY =
  "Orders shows hour, own and old from Hours, and those values are of different days (hour and own as of today and old as of 2020-01-02), so they cannot be shown as a whole.";

test("values of an older copy behind a live table are not offered beside live ones", async () => {
  const source = await sourceOf(MIXED_HOURS, COPY);
  assert.deepEqual(source.answers, ["leave-out", "publish"]);
  assert.equal(
    source.notShown,
    `${WHY} Leave them out, or publish Hours itself.`,
  );
  // All of today they are.
  const live = await sourceOf(MIXED_HOURS, {});
  assert.deepEqual(live.answers, ["show", "leave-out", "publish"]);
  assert.ok(!Object.hasOwn(live, "notShown"));
});

test("a request that shows them anyway is refused, with the reason and both ways out", async () => {
  const made = service(MIXED_HOURS, COPY, SENT);
  const [problem, ...more] = await refusedWith(made, show(HOURS));
  assert.deepEqual(more, []);
  assert.equal(problem.code, "answer-not-offered");
  assert.ok(
    problem.message.includes(
      `${WHY} Say whether to leave them out, or publish Hours too (`,
    ),
    problem.message,
  );
  assert.deepEqual(made.written().stores, []);
});

test("who may not read the table behind it is told neither its name nor a day", async () => {
  for (const [jobs, options] of [
    [COPY, { foreign: [JOBS] }],
    [null, {}],
  ]) {
    const source = await sourceOf(MIXED_HOURS, jobs, {}, options);
    assert.deepEqual(source.answers, ["leave-out", "publish"]);
    assert.ok(!Object.hasOwn(source, "notShown"));
    assert.ok(!Object.hasOwn(source, "asOf"));
    const [{ message }] = await refusedWith(
      service(MIXED_HOURS, jobs, {}, options),
      show(HOURS),
    );
    assert.match(message, /from Hours, which the new readers cannot open\./);
    assert.doesNotMatch(message, /Jobs|20\d\d-|different days/);
  }
});

test("totals over a live table are of today too, as its rows are", async () => {
  const own = total("own", HOURS, "order", "n");
  const old = total("old", HOURS, "order", "jobdays");
  const mixed = service([text("no"), own, old], COPY, WRITES);
  assert.deepEqual(await offered(mixed), { Hours: ["leave-out", "publish"] });
  const [{ message }] = await refusedWith(mixed, show(HOURS));
  assert.match(
    message,
    /different days \(own as of today and old as of today and 2020-01-02\)/,
  );
  // Every kind of total changes with the rows that are there today.
  for (const agg of ["sum", "min", "max", "avg", "count"]) {
    const made = service([text("no"), { ...old, agg }], COPY, WRITES);
    const [source] = await planOf(made);
    assert.deepEqual(source.answers, ["leave-out", "publish"], agg);
    assert.match(source.notShown, /\(old as of today and 2020-01-02\)/, agg);
    const [{ code }] = await refusedWith(made, show(HOURS));
    assert.equal(code, "answer-not-offered");
    assert.deepEqual(made.written().stores, []);
  }
  // Over the copy itself, rows and values are of its day.
  const [source] = await planOf(
    service([text("no"), total("sum", JOBS, "order", "days")], COPY),
  );
  assert.deepEqual(
    [source.asOf, source.answers],
    [DAY, ["show", "leave-out", "publish"]],
  );
});

test("behind a live table the version published in Public now is of today", async () => {
  const made = service(MIXED_HOURS, COPY, SENT, { open: [JOBS] });
  const [source] = await planOf(made);
  assert.deepEqual(source.answers, ["show", "leave-out", "publish"]);
  for (const not of ["asOf", "notShown", "whilePublished"])
    assert.ok(!Object.hasOwn(source, not), not);
  await send(made, show(HOURS));
  const { stores, answers } = made.written();
  assert.deepEqual(
    stores.map(({ kind, shown }) => [kind, shown?.asOf]),
    [
      ["copy", undefined],
      ["source", undefined],
    ],
  );
  assert.deepEqual(answers.days, {});
  // The approval asks for the very publication the values were read from.
  assert.deepEqual(answers.whilePublished, { [JOBS]: PUBLISHED });
  // Totals too, and only where they are shown.
  const sums = [text("no"), total("old", HOURS, "order", "jobdays")];
  const added = service(sums, COPY, WRITES, { open: [JOBS] });
  await send(added, show(HOURS));
  assert.deepEqual(added.written().answers.whilePublished, {
    [JOBS]: PUBLISHED,
  });
  const out = service(sums, COPY, WRITES, { open: [JOBS] });
  await send(out, [{ source: HOURS, answer: "leave-out" }]);
  assert.ok(!Object.hasOwn(out.written().answers, "whilePublished"));
});

test("any other copy behind a live table keeps its day", async () => {
  const kept = async (options, jobs = COPY) => {
    const source = await sourceOf(MIXED_HOURS, jobs, {}, options);
    assert.deepEqual(source.answers, ["leave-out", "publish"]);
    assert.match(source.notShown, /old as of 2020-01-02/);
    const made = service(MIXED_HOURS, jobs, SENT, options);
    const [{ code }] = await refusedWith(made, show(HOURS));
    assert.equal(code, "answer-not-offered");
  };
  // A version nobody published, and a draft.
  await kept({ open: [JOBS], newer: [JOBS] });
  await kept({ open: [JOBS], direct: [JOBS] });
  // Published again since its columns were read, here with the same copy of the rows.
  await kept({ open: [JOBS], publication: AGAIN });
  // Nobody says which publication it was read with.
  await kept({ open: [JOBS] }, { ...COPY, publicationId: undefined });
  // Sent in the same request, it is published again by that very approval.
  const going = service(
    [],
    COPY,
    {
      "FROM documents WHERE published_as": [
        { id: "a0000000-0000-4000-8000-000000000000" },
      ],
    },
    { open: [JOBS], parts: [{ columns: MIXED_HOURS }] },
  );
  assert.deepEqual(await offered(going), { Hours: ["leave-out", "publish"] });
  // What the published copy holds of a further table is of the day it was taken with.
  const held = {
    ...COPY,
    asOf: LATER,
    linkStoreId: "hours",
    storeId: "copy",
    shown: holding("held", DAY).top.shown,
  };
  const source = await sourceOf(
    [text("no"), link("firm", FIRMS), lookup("old", "firm", "hourdays")],
    {},
    {},
    { open: [HOURS, JOBS], others: { [HOURS]: held } },
  );
  assert.match(source.notShown, /old as of 2020-01-02/);
});

test("a table that leaves Public with the request keeps its day", async () => {
  const book = (leaving) =>
    service([], COPY, SENT, {
      open: [JOBS],
      parts: [{ columns: MIXED_HOURS }],
      leaving,
    });
  assert.deepEqual(await offered(book([JOBS])), {
    Hours: ["leave-out", "publish"],
  });
  const [{ code }] = await refusedWith(book([JOBS]), show(HOURS));
  assert.equal(code, "answer-not-offered");
  // Another one that leaves changes nothing.
  assert.ok((await offered(book([FIRMS]))).Hours.includes("show"));
  const made = book([FIRMS]);
  await send(made, show(HOURS));
  const [table] = Object.values(made.written().answers.tables);
  assert.deepEqual(table.whilePublished, { [JOBS]: PUBLISHED });
});

test("a request that counted on a publication is approved only while it is that one", async () => {
  const made = service(MIXED_HOURS, COPY, SENT, { open: [JOBS] });
  await send(made, show(HOURS));
  const entry = { ...made.written().answers, rows: "copy" };
  const approved = service(MIXED_HOURS, COPY, SENT, { open: [JOBS] });
  await handedOver(approved, entry);
  // Held before anything is written, and not handed on to the table's own request.
  assert.deepEqual(approved.heldFirst(), { ids: [JOBS], first: true });
  assert.ok(!Object.hasOwn(approved.written().answers, "whilePublished"));
  for (const options of [
    { open: [JOBS], publication: AGAIN },
    { open: [] },
    { open: [], deleted: [JOBS] },
  ]) {
    const since = service(MIXED_HOURS, COPY, SENT, options);
    await assert.rejects(handedOver(since, entry), (error) => {
      if (!error.storyProblems) throw error;
      const [{ code, message }] = error.storyProblems;
      assert.equal(code, "source-left-public");
      assert.match(
        message,
        /published again or left Public since\. It has to be sent again\.$/,
      );
      assert.doesNotMatch(message, /Jobs|0000-/);
      return true;
    });
    assert.equal(since.written().answers, undefined);
  }
  // One that counted on none stays as it was.
  const { whilePublished: _relied, ...plain } = entry;
  const again = service(MIXED_HOURS, COPY, SENT, { publication: AGAIN });
  await handedOver(again, plain);
  assert.deepEqual(again.heldFirst().ids, []);
});

test("another way is named only where nothing but a draft stands in the way", async () => {
  const draft = { open: [FIRMS], direct: [FIRMS], foreign: [FIRMS] };
  const words = async (...args) =>
    (await refusedWith(service(...args))).map(({ message }) =>
      message.includes("link to the published table Firms instead"),
    );
  assert.deepEqual(await words(through("rate"), {}, {}, draft), [true]);
  // A fixed copy in between does not hold it, whatever is linked.
  assert.deepEqual(await words(BEHIND_HOURS, COPY, {}, draft), [false]);
  const columns = [SUMS[0], SUMS[1], total("planned", JOBS, "order", "rate")];
  assert.deepEqual(await words(columns, {}, {}, draft), [false, true]);
  // The totals would still be of different days.
  const others = { [HOURS]: { ...COPY, linkStoreId: "hours" } };
  assert.deepEqual(await words(columns, {}, {}, { ...draft, others }), [
    false,
    false,
  ]);
});

test("what would be left empty is said only where the table can be shown", async () => {
  const notesOf = async (...parts) => {
    const sources = await planOf(service([], COPY, {}, { parts }));
    return sources.find(({ documentId }) => documentId === JOBS).notes;
  };
  const cut = { columns: through("cut") };
  assert.equal((await notesOf(cut))?.length, 1);
  // Another table of the workbook takes `show` away from both.
  assert.equal(await notesOf(cut, { columns: SUMS }), undefined);
});

test("a typed text that looks like an id goes unchanged into a copy of a copy", async () => {
  const { top } = holding("held", DAY);
  top.shown.sources.get(JOBS).table = {
    title: "Jobs",
    columns: [text("no"), text("note")],
  };
  top.shown.sources.get(JOBS).storeId = id(3);
  const cells = [
    { no: "a", note: id(7) },
    { no: "b", note: `Order ${id(7)}-1` },
    { no: "c", note: "As typed" },
  ].map((one, i) => ({ id: id(i + 1), cells: one }));
  const made = service(
    [],
    {},
    {
      ...WRITES,
      "SELECT DISTINCT k.target_row_id": cells.map((row) => ({ id: row.id })),
      "AS cells": cells,
      "FROM subjects": [],
    },
    { parts: [{ columns: through("note"), top }] },
  );
  await send(made, show(JOBS));
  assert.deepEqual(
    made.written().rows.map((rows) => rows.map((row) => row.cells)),
    [cells.map((row) => row.cells)],
  );
});

test("the day of each source is kept with the answers and said when the copies are gone", async () => {
  const made = service(through("twice"), COPY, SENT);
  await send(made, show(JOBS));
  const { answers } = made.written();
  assert.deepEqual(answers.days, { [JOBS]: DAY });
  const said = async (kept) => {
    const { publishing, tx } = service([], COPY, {
      "FROM table_publication_answers": [{ answers: kept }],
      "kind<>'table'": [],
      "s.kind='table'": [{ id: "orders", n: 5, changed: 0 }],
    });
    const { sources } = await publishing.requested(tx, {
      id: id(4),
      submittedDocumentId: ORDERS,
    });
    return sources[0].asOf;
  };
  assert.equal(await said(answers), DAY);
  // A live source, or one left out, has no day to keep.
  const live = service(through("twice"), {}, SENT);
  await send(live, show(JOBS));
  assert.deepEqual(live.written().answers.days, {});
  const out = service(through("twice"), COPY, SENT);
  await send(out, [{ source: JOBS, answer: "leave-out" }]);
  assert.deepEqual(out.written().answers.days, {});
  // A table of a workbook takes its own with it into the request made for it.
  await made.publishing.handOver(made.tx, {
    proposalId: id(4),
    childId: id(3),
    entry: { ...answers, rows: "copy" },
    draft: { id: ORDERS },
    publicId: id(2),
  });
  assert.deepEqual(made.written().answers.days, { [JOBS]: DAY });
});

// DG-590. In table-publishing.mjs `requested`, each alone: `unseenSql` (the rows), the condition on
// the mark of a change (`rowsChanged`).
test("what a request shows counts no private answer and no change of one", async () => {
  const MARKED = "NOT (COALESCE(h.after, h.before) ? '@private')";
  const asked = async (answers) => {
    const { publishing, tx } = service([], COPY, {
      "FROM table_publication_answers": [{ answers }],
      "kind<>'table'": [],
      // Five rows, two of them answers; four rows changed, three of them answers.
      "s.kind='table'": (log) => {
        const [sql] = log.at(-1);
        return [
          {
            id: "orders",
            n: LESS_ANSWERS.test(sql) ? 3 : 5,
            changed: sql.includes(MARKED) ? 1 : 4,
          },
        ];
      },
    });
    return publishing.requested(tx, {
      id: id(4),
      submittedDocumentId: ORDERS,
    });
  };
  const move = { rows: "move", seq: 1, sources: {} };
  const alone = await asked(move);
  assert.deepEqual([alone.rowCount, alone.rowsChanged], [3, 1]);
  const book = await asked({
    rows: "move",
    tables: { [ORDERS]: move, [JOBS]: move },
  });
  assert.deepEqual([book.tables, book.rowCount, book.rowsChanged], [2, 6, 2]);
});

/** The copy a document takes of `columns` of the table `of`: what it says it holds, and its `reads`. */
async function taken(of, columns, jobs, options) {
  const made = service([], jobs, WRITES, options);
  const { reads, published } = await made.publishing.takeFixedCopy(
    made.tx,
    actor,
    made.state,
    {
      shownIn: id(6),
      proposalId: id(4),
      sourceDocumentId: of,
      columns,
    },
  );
  return { ...made.written().stores[0].shown, reads, published };
}
const notTaken = async (code, pattern, ...args) =>
  assert.rejects(taken(...args), (error) => {
    if (!error.storyProblems) throw error;
    assert.equal(error.storyProblems[0].code, code);
    assert.match(error.storyProblems[0].message, pattern);
    return true;
  });

test("a document's own fixed copy takes no column that a copy behind it does not hold", async () => {
  const lacking = ["column-not-readable", /a fixed copy behind (Jobs|Hours)/];
  for (const column of ["rate", "cost", "hours"])
    await notTaken(...lacking, JOBS, [column], COPY);
  assert.equal((await taken(JOBS, ["twice"], COPY)).asOf, DAY);
  // Behind a live table, only what is not the published table itself.
  await notTaken(...lacking, HOURS, ["jobrate"], COPY);
  const { asOf, reads } = await taken(HOURS, ["jobrate"], COPY, {
    open: [FIRMS],
  });
  // The values are those of Firms, which are live; the copy of Jobs only leads there.
  assert.equal(asOf, undefined);
  // Its caller asks for each of them.
  assert.deepEqual(reads.sort(), [JOBS, FIRMS, HOURS].sort());
  for (const not of ["direct", "newer"])
    await notTaken(...lacking, HOURS, ["jobrate"], COPY, {
      open: [FIRMS],
      [not]: [FIRMS],
    });
  await notTaken(...lacking, JOBS, ["rate"], COPY, { open: [FIRMS] });
});

test("a document's own fixed copy has columns of one day only", async () => {
  const firms = (asOf) => ({
    others: { [FIRMS]: { ...COPY, linkStoreId: "firms", asOf } },
  });
  assert.equal((await taken(JOBS, ["rate"], {}, firms(DAY))).asOf, DAY);
  assert.ok(
    !Object.hasOwn(await taken(JOBS, ["days"], {}, firms(DAY)), "asOf"),
  );
  await notTaken(
    "different-days",
    /days as of today and rate as of 2020-01-02\. One fixed copy keeps one day/,
    JOBS,
    ["days", "rate"],
    {},
    firms(DAY),
  );
  // One formula over both is of two days as well.
  await notTaken("different-days", /cost/, JOBS, ["cost"], {}, firms(DAY));
});

test("a document's own fixed copy sees an older copy two tables away", async () => {
  await notTaken(
    "different-days",
    /rate as of today and hourdays as of 2020-01-02\. One fixed copy keeps one day/,
    FIRMS,
    ["rate", "hourdays"],
    COPY,
  );
  assert.equal((await taken(FIRMS, ["hourdays"], COPY)).asOf, DAY);
  // A total of today's rows, each with a value of that day.
  await notTaken(
    "different-days",
    /paid as of today and 2020-01-02\. One fixed copy keeps one day/,
    JOBS,
    ["paid"],
    {},
    { others: { [FIRMS]: { ...COPY, linkStoreId: "firms" } } },
  );
});

test("a document's own fixed copy takes what is published now as of today, and says so", async () => {
  const open = { open: [JOBS] };
  const both = await taken(HOURS, ["n", "jobdays"], COPY, open);
  assert.ok(!Object.hasOwn(both, "asOf"));
  // For its caller to keep: nothing is approved here.
  assert.deepEqual(both.published, { [JOBS]: PUBLISHED });
  for (const [options, jobs = COPY] of [
    [{}],
    [{ ...open, newer: [JOBS] }],
    // Published again since its columns were read, with the same copy of the rows.
    [{ ...open, publication: AGAIN }],
    [open, { ...COPY, publicationId: undefined }],
  ])
    await notTaken(
      "different-days",
      /n as of today and jobdays as of 2020-01-02\./,
      HOURS,
      ["n", "jobdays"],
      jobs,
      options,
    );
  // Taken directly from that copy it has the day of the copy.
  const direct = await taken(JOBS, ["days"], COPY, open);
  assert.deepEqual([direct.asOf, direct.published], [DAY, {}]);
});

/** The newest version of Orders, an older one, and one saved while a request ran. */
const [NOW, OLD, SINCE] = [8, 5, 6].map(id);
const who = (type) => ({ key: "who", label: "Who", type });
const person = [text("no"), who("person")];
const words = [text("no"), who("text")];
const HEAD = "SELECT head_revision_id AS id";
/** Orders sent for the first time, as a fixed copy, by the text `revisionId`. */
const sendAsCopy = ({ publishing, tx, d, state }, revisionId, sourceAnswers) =>
  publishing.submitted(tx, actor, state, {
    d,
    target: null,
    folderId: d.folderId,
    revisionId,
    proposalId: id(4),
    rows: "copy",
    sourceAnswers,
  });
/** The text is refused by its column Who, before anything is written. */
async function notFitting(made, revisionId) {
  await assert.rejects(sendAsCopy(made, revisionId), (error) => {
    if (!error.storyProblems) throw error;
    assert.equal(error.storyProblems.length, 1);
    const [{ code, path, message }] = error.storyProblems;
    assert.equal(code, "column-of-older-version");
    assert.ok(`${path} ${message}`.includes("columns[1].type"));
    assert.ok(message.includes("the column Who"), message);
    assert.ok(message.includes("Send the newest version"), message);
    return true;
  });
  const wrote = made.log.filter(
    ([sql]) => sql.startsWith("INSERT") || sql.startsWith("UPDATE"),
  );
  assert.deepEqual(wrote, []);
}
const kindsOf = (made) => made.written().stores.map(({ kind }) => kind);

// DG-590. In table-publishing.mjs `takeTable`: its `rowsIn`, which leaves private answers out.
test("a fixed copy is too large by the rows it would hold, without private answers", async () => {
  const sized = (orders) =>
    sendAsCopy(
      service([text("no")], {}, WRITES, {
        counts: { ...COUNTS, orders },
        privates: { orders: 2 },
      }),
      NOW,
    );
  await sized(100_002);
  await assert.rejects(sized(100_003), (error) => {
    if (!error.storyProblems) throw error;
    const [{ code, message }] = error.storyProblems;
    assert.equal(code, "too-large-to-copy");
    assert.ok(message.includes("Orders has 100,001."), message);
    return true;
  });
});

test("an older text that reads people as words takes no fixed copy", async () => {
  for (const [older, newest] of [
    [words, person],
    [person, words],
  ]) {
    const texts = { [OLD]: older, [NOW]: newest };
    await notFitting(service([], {}, SENT, { texts }), OLD);
    const made = service([], {}, SENT, { texts });
    await sendAsCopy(made, NOW);
    assert.deepEqual(kindsOf(made), ["copy"]);
  }
});

test("nor one with a column that was removed since, while its cells are of people", async () => {
  const bytes = (type) =>
    Buffer.from(`table: 1
title: Orders
one: order
columns:
  - { key: no, label: No, type: text }
  - { key: who, label: Who, type: ${type} }
views:
  - { id: all, name: All, kind: grid }
`);
  // What a column last was is kept in the process by the head's id.
  const made = (head, last) =>
    service(
      [],
      {},
      {
        ...SENT,
        [HEAD]: [{ id: head }],
        "SELECT r.id FROM revisions": [{ id: head }, { id: SINCE }],
        "SELECT r.id, r.source_bytes": [
          { id: SINCE, source_bytes: bytes(last) },
        ],
      },
      { texts: { [OLD]: words, [head]: [text("no")] } },
    );
  const [first, second] = [1, 2].map(
    (n) => `a${n}000000-0000-4000-8000-000000000000`,
  );
  await notFitting(made(first, "person"), OLD);
  const fits = made(second, "text");
  await sendAsCopy(fits, OLD);
  assert.deepEqual(kindsOf(fits), ["copy"]);
});

test("an older text that differs in other columns is taken as before", async () => {
  const texts = {
    [OLD]: [text("no"), { ...who("person"), label: "Visitor" }],
    [NOW]: [...person, number("days")],
  };
  const made = service([], {}, SENT, { texts });
  await sendAsCopy(made, OLD);
  assert.deepEqual(kindsOf(made), ["copy"]);
});

test("a type changed while the request waits for the rows counts", async () => {
  const made = service(
    [],
    {},
    {
      ...SENT,
      // The other save commits just before this request gets the rows.
      [HEAD]: (log) => [
        {
          id: log.some(([sql]) => sql.includes("FOR NO KEY UPDATE"))
            ? SINCE
            : NOW,
        },
      ],
    },
    { texts: { [NOW]: words, [SINCE]: person } },
  );
  await notFitting(made, NOW);
});

test("a copy of a fixed copy reads it by the text that one was taken by", async () => {
  const made = (taken) =>
    service(
      [],
      {},
      {
        ...SENT,
        "AS taken_id": [
          {
            taken_id: OLD,
            taken_of: ORDERS,
            revision_id: OLD,
            revision_document_id: ORDERS,
          },
        ],
        "JOIN table_stores s ON s.shown_in=c.shown_in": [],
        "SELECT p.revision_id": [],
      },
      {
        store: { id: "copy", kind: "copy", sourceId: "orders", asOf: DAY },
        texts: { [NOW]: words, [OLD]: taken },
      },
    );
  await notFitting(made(person), NOW);
  const fits = made(words);
  await sendAsCopy(fits, NOW);
  assert.deepEqual(kindsOf(fits), ["copy"]);
  // Nobody can say what it holds.
  const unread = made(null);
  await assert.rejects(
    sendAsCopy(unread, NOW),
    ({ code }) => code === "table-unreadable",
  );
  assert.deepEqual(kindsOf(unread), []);
});

test("a source that got a new version while it was copied is refused, to be sent again", async () => {
  const QUESTION = "d.head_revision_id AS head";
  const made = (head) =>
    service(
      through("days"),
      { head: NOW },
      { [QUESTION]: [{ id: JOBS, head, shown: null }], ...SENT },
      {},
    );
  const shows = (one) => sendAsCopy(one, NOW, show(JOBS));
  const document = (one) =>
    one.publishing.takeFixedCopy(one.tx, actor, one.state, {
      shownIn: id(6),
      proposalId: id(4),
      sourceDocumentId: JOBS,
      columns: ["days"],
    });
  for (const take of [shows, document]) {
    const same = made(NOW);
    await take(same);
    // Asked only after the rows were copied.
    const at = (part) => same.log.findLastIndex(([sql]) => sql.includes(part));
    assert.ok(at(QUESTION) > at("INSERT INTO table_stores"));
    await assert.rejects(
      take(made(SINCE)),
      ({ code }) => code === "transaction-retry-required",
    );
  }
});

/** Jobs, live, with the ways to look at them that a chart may show. */
const VIEWED = {
  table: {
    ...TABLES[JOBS],
    views: [
      {
        id: "worked",
        label: "Worked",
        type: "table",
        filters: [{ key: "rate", op: "above", value: 1 }],
        sort: { key: "twice" },
      },
      {
        id: "mine",
        label: "Mine",
        type: "table",
        filters: [{ key: "lead", op: "is", value: "@me" }],
      },
    ],
  },
};
const DEFINED = Object.fromEntries(
  Object.entries(TABLES).map(([of, { columns }]) => [of, columns]),
);
const CHART_VERSION = id(5);
/** The copy a chart takes of the view `view` of Jobs, as it is stored. */
async function chartCopy(columns, view = null, options = {}, says = {}) {
  const made = service(
    [],
    VIEWED,
    { ...WRITES, ...says },
    { defined: DEFINED, ...options },
  );
  const answer = await made.publishing.takeFixedCopy(
    made.tx,
    actor,
    made.state,
    {
      shownIn: id(6),
      proposalId: id(4),
      sourceDocumentId: JOBS,
      view,
      columns,
      chartRevisionId: CHART_VERSION,
    },
  );
  return { answer, shown: made.written().stores[0].shown, made };
}

test("a chart's copy keeps how it was taken, without a value or a formula", async () => {
  const { answer, shown, made } = await chartCopy(["no", "cut"], "worked");
  const { taken: kept } = shown;
  assert.equal(kept.chartRevisionId, CHART_VERSION);
  // The firms only the filter of the view reads.
  assert.deepEqual(kept.seqs, { jobs: "1", firms: "1" });
  assert.deepEqual(kept.behind, {});
  assert.deepEqual(answer.reads.sort(), [JOBS, FIRMS].sort());
  assert.deepEqual(kept.published, {});
  assert.deepEqual(kept.notes, [{ code: "made-from-person", column: "cut" }]);
  assert.deepEqual(
    kept.used.map(({ documentId, column }) => [documentId, column]),
    [
      [JOBS, "cut"],
      [JOBS, "days"],
      [JOBS, "firm"],
      [JOBS, "lead"],
      [JOBS, "no"],
      [JOBS, "rate"],
      [JOBS, "twice"],
      [FIRMS, "rate"],
    ].sort((a, b) => (a.join("/") < b.join("/") ? -1 : 1)),
  );
  for (const { meaning } of kept.used) assert.match(meaning, /^[0-9a-f]{64}$/);
  assert.doesNotMatch(JSON.stringify(shown), /LEFT|\{days\}|\* 2/);
  // The stores are held together, and before anything of the copy is written.
  const holds = made.log.filter(([sql]) => /change_seq.*FOR NO KEY/s.test(sql));
  assert.deepEqual(
    holds.map(([, [ids]]) => [...ids].sort()),
    [["firms", "jobs"]],
  );
  // The sentence is made when it is read, as the publisher was told it.
  assert.deepEqual(
    fixedCopyNotes({ title: shown.title, columns: shown.columns }, kept.notes),
    answer.notes,
  );
  // One that is no chart's keeps nothing.
  assert.ok(!Object.hasOwn(await taken(JOBS, ["no"], {}), "taken"));
});

/** What `createStore` asked for, in order: `[document, its place in Public]`. */
const storesAsked = ({ log }) =>
  log.flatMap(([sql, values]) =>
    sql.startsWith("INSERT INTO table_stores(id, tenant_id, document_id)")
      ? [[values[2], values[3]]]
      : [],
  );
const NO_STORE = { storeId: null, linkStoreId: null };
/** A table that has never had a row, as the graph reads it before and after its store is made. */
const filling = (made) => ({
  get storeId() {
    return made.done ? "firms" : null;
  },
  get linkStoreId() {
    return made.done ? "firms" : null;
  },
});
const FIRST_ROWS = (made) => ({
  "INSERT INTO table_stores(id, tenant_id, document_id)": () => {
    made.done = true;
    return [{ id: id(3) }];
  },
});
const takeJobs = (made, columns) =>
  made.publishing.takeFixedCopy(made.tx, actor, made.state, {
    shownIn: id(6),
    proposalId: id(4),
    sourceDocumentId: JOBS,
    columns,
    chartRevisionId: CHART_VERSION,
  });

// Reverts in `openStores` of table-publishing.mjs: without `publishedAs` the insert has no third
// value ("for the place in Public"); with the error caught there, three are asked for.
test("a store for a chart's copy is made only where the table still is, or all is done again", async () => {
  // The table that is linked to, and the chart's own.
  for (const [of, jobs, others] of [
    [FIRMS, () => VIEWED, (made) => ({ [FIRMS]: filling(made) })],
    [
      JOBS,
      (made) =>
        Object.defineProperties(
          { ...VIEWED },
          Object.getOwnPropertyDescriptors(filling(made)),
        ),
      () => ({}),
    ],
  ]) {
    const made = { done: false };
    const one = service(
      [],
      jobs(made),
      { ...FIRST_ROWS(made), ...WRITES },
      { defined: DEFINED, others: others(made) },
    );
    await takeJobs(one, ["rate"]);
    assert.deepEqual(storesAsked(one), [[of, null]], "for the place in Public");
  }

  // Published since the graph read it: nothing is made, and no round of this try asks again.
  const tries = [];
  const attempt = () => {
    const one = service(
      [],
      VIEWED,
      { ...WRITES, "SELECT ts.id FROM table_stores": [] },
      { defined: DEFINED, others: { [FIRMS]: NO_STORE } },
    );
    tries.push(one);
    return takeJobs(one, ["rate"]);
  };
  const again = { code: "transaction-retry-required", typesChanged: true };
  await assert.rejects(attempt(), again);
  assert.deepEqual(storesAsked(tries[0]), [[FIRMS, null]]);
  assert.deepEqual(
    tries[0].written().stores.filter(({ kind }) => kind === "source"),
    [],
  );
  // The caller's loop sees what it is, and does the whole of it again.
  tries.length = 0;
  await assert.rejects(repeatOnTypeChange(attempt), again);
  assert.equal(tries.length, TYPE_CHECK_TRIES);
  for (const one of tries) assert.equal(storesAsked(one).length, 1);
});

// Revert in `openStores`: without the refusal a store is asked for in each of the three cases.
test("a table in Public without rows gets no empty store for a chart's copy", async () => {
  const DRAFT = "WHERE published_as=$1";
  const PLACE = id(8);
  const ofDraft = { ...NO_STORE, leaves: new Set(), aliases: [PLACE] };
  const drafts = ([, values]) => (values[0] === FIRMS ? [{ id: id(3) }] : []);
  for (const [said, columns, jobs, others, says] of [
    [
      "linked, its draft may hold the rows",
      ["rate"],
      VIEWED,
      { [FIRMS]: NO_STORE },
      { [DRAFT]: (log) => drafts(log.at(-1)) },
    ],
    [
      "the linked table is such a draft",
      ["rate"],
      VIEWED,
      { [FIRMS]: ofDraft },
      {},
    ],
    [
      "the chart's own table is such a draft",
      ["no"],
      { ...VIEWED, ...ofDraft },
      {},
      {},
    ],
  ]) {
    const one = service(
      [],
      jobs,
      { ...says, ...WRITES },
      { defined: DEFINED, others },
    );
    await assert.rejects(takeJobs(one, columns), ({ storyProblems }) => {
      assert.equal(storyProblems?.[0].code, "no-rows-yet", said);
      // It does not say whether the draft has any.
      assert.doesNotMatch(storyProblems[0].message, /draft|Public/);
      return true;
    });
    assert.deepEqual(
      one.log.filter(([sql]) => sql.startsWith("INSERT")),
      [],
      said,
    );
  }
});

// Revert in `submitted`: without `bare` the first request asks for a store of the table in Public.
test("a table changed in Public itself without rows there gets no store while it has a draft", async () => {
  const send = async (drafts) => {
    const one = service(
      [text("no")],
      VIEWED,
      {
        "WHERE published_as=$1": drafts,
        // No fixed copy is shown there either.
        in_trash: [],
        "INSERT INTO table_stores(id, tenant_id, document_id)": [{ id: id(3) }],
        ...SENT,
      },
      { store: null },
    );
    await one.publishing.submitted(
      one.tx,
      actor,
      one.state,
      {
        d: one.d,
        target: { id: ORDERS, title: "Orders", publicationId: PUBLISHED },
        folderId: id(6),
        revisionId: NOW,
        proposalId: id(4),
      },
      async () => {},
    );
    return one;
  };
  const withDraft = await send([{ id: id(2) }]);
  assert.deepEqual(storesAsked(withDraft), []);
  assert.equal(withDraft.written().answers.rows, "move");
  // Made in Public, no draft has rows for it.
  assert.deepEqual(storesAsked(await send([])), [[ORDERS, null]]);
});

// Revert in `submitted`: without `publishedAs` the store is made, and nobody is told to try again.
test("a table sent for the first time that went to Public meanwhile makes no store", async () => {
  const one = service(
    [text("no")],
    VIEWED,
    { ...SENT, "SELECT ts.id FROM table_stores": [] },
    { store: null },
  );
  await assert.rejects(
    one.publishing.submitted(
      one.tx,
      actor,
      one.state,
      {
        d: one.d,
        target: null,
        folderId: id(6),
        revisionId: NOW,
        proposalId: id(4),
      },
      async () => {},
    ),
    { code: "transaction-retry-required", typesChanged: true },
  );
  assert.deepEqual(storesAsked(one), [[ORDERS, null]]);
  assert.equal(one.written().answers, undefined);
});

// Reverts in `storesBehind`: `readBack` always false fails all that are true, `joins` ignored
// "hours", no `wholeTable` "top" and "over", and that without its comparison of tables "best".
test("a chart's copy knows whether one of its rows shows something of another", async () => {
  const firms = {
    [FIRMS]: {
      table: {
        ...TABLES[FIRMS],
        columns: [
          ...TABLES[FIRMS].columns,
          total("sum", JOBS, "firm", "days"),
          formula("highest", "SUM(ALLROWS({rate}))"),
        ],
      },
    },
  };
  const jobs = {
    ...VIEWED,
    table: {
      ...VIEWED.table,
      columns: [
        ...VIEWED.table.columns,
        total("later", JOBS, "after", "days"),
        lookup("ofall", "firm", "sum"),
        formula("top", "SUM(ALLROWS({days}))"),
        formula("over", "{top} - {days}"),
        lookup("best", "firm", "highest"),
      ],
    },
  };
  const defined = {
    ...DEFINED,
    [JOBS]: jobs.table.columns,
    [FIRMS]: firms[FIRMS].table.columns,
  };
  for (const [column, expected] of [
    ["after", true],
    ["before", true],
    ["later", true],
    // A total in another table, read back.
    ["ofall", true],
    ["paid", true],
    // Every row of the table, in the formula itself or in one it reads.
    ["top", true],
    ["over", true],
    // Every row of another table, where each change counts anyway (`seqs`).
    ["best", false],
    // Each row's own total of another table.
    ["hours", false],
    ["rate", false],
    ["no", false],
  ]) {
    const one = service([], jobs, WRITES, { defined, others: firms });
    await takeJobs(one, [column]);
    assert.equal(
      one.written().stores[0].shown.taken.readBack,
      expected,
      column,
    );
  }
});

test("a chart's copy keeps how many rows were erased where that matters", async () => {
  const whole = [
    ...VIEWED.table.columns,
    formula("top", "SUM(ALLROWS({days}))"),
  ];
  const jobs = { ...VIEWED, table: { ...VIEWED.table, columns: whole } };
  const defined = { ...DEFINED, [JOBS]: whole };
  const shown = { ...COPY, storeId: "firms shown", linkStoreId: "firms" };
  const copied = { storeId: "copy", linkStoreId: "jobs", copied: true };
  const inPublic = {
    foreign: [FIRMS],
    open: [FIRMS],
    others: { [FIRMS]: shown },
  };
  for (const [column, table, options, expected] of [
    // A row erased from the chart's own table left the copy.
    ["no", jobs, {}, []],
    ["top", jobs, {}, ["jobs"]],
    ["rate", jobs, {}, ["firms"]],
    ["rate", jobs, inPublic, ["firms", "firms shown"]],
    ["no", { ...jobs, ...copied }, {}, []],
    ["top", { ...jobs, ...copied }, {}, ["copy", "jobs"]],
  ]) {
    const one = service([], table, WRITES, { defined, ...options });
    await takeJobs(one, [column]);
    const { erased } = one.written().stores[0].shown.taken;
    assert.deepEqual(Object.keys(erased).sort(), expected, column);
    for (const count of Object.values(erased)) assert.equal(count, "0");
  }
});

// Revert: `holdStores` without its question answers "try again" each time.
test("rows whose own table was deleted for good are refused, with a reason that names nothing", async () => {
  const copied = { ...COPY, storeId: "copy", linkStoreId: "jobs" };
  const firms = { ...COPY, storeId: "firms shown", linkStoreId: "firms" };
  const ofJobs = { jobs: { ...VIEWED, ...copied }, column: "no", others: {} };
  const ofFirms = { jobs: VIEWED, column: "rate", others: { [FIRMS]: firms } };
  const calls = {
    takeFixedCopy: (made, column) => takeJobs(made, [column]),
    holdSources: (made, column) =>
      made.publishing.holdSources(made.tx, actor, made.state, [
        { sourceDocumentId: JOBS, columns: [column], view: null },
      ]),
  };
  for (const [name, call] of Object.entries(calls))
    for (const [said, { jobs, column, others }, missing, named, code] of [
      ["the chart's own", ofJobs, ["jobs"], ["jobs"], "source-removed"],
      ["one it reads", ofFirms, ["firms"], ["firms"], "source-removed"],
      ["the copy went too", ofJobs, ["copy", "jobs"], ["jobs"], null],
      ["no copy names it", ofJobs, ["jobs"], [], null],
    ]) {
      const made = service(
        [],
        jobs,
        {
          "AS id FROM table_stores": named.map((one) => ({ id: one })),
          ...WRITES,
          "change_seq FROM table_stores": (log) =>
            log
              .at(-1)[1][0]
              .filter((one) => !missing.includes(one))
              .map((one) => ({ id: one, change_seq: "1" })),
        },
        {
          defined: DEFINED,
          others,
          ...(others[FIRMS] ? { foreign: [FIRMS], open: [FIRMS] } : {}),
        },
      );
      const at = `${name}: ${said}`;
      await assert.rejects(call(made, column), (error) => {
        if (code === null) {
          assert.equal(error.code, "transaction-retry-required", at);
          return true;
        }
        const [problem] = error.storyProblems ?? [];
        assert.equal(problem?.code, code, at);
        assert.match(problem.message, /^columns: /, at);
        assert.doesNotMatch(problem.message, /Jobs|Firms|Orders|again/, at);
        return true;
      });
      assert.ok(!made.log.some(([sql]) => WRITTEN.test(sql)), at);
    }
});

const WHOLE_VALUE = "column-whole-table-value";
const WRITTEN = /^(INSERT|UPDATE)/;
/** Jobs and Firms with the columns `jobs` and `firms` as well, and the views `views` of Jobs. */
function withWhole({
  jobs = [],
  firms = [],
  views = [],
  read: readAs = {},
  ...options
}) {
  const own = [...VIEWED.table.columns, ...jobs];
  const theirs = [...TABLES[FIRMS].columns, ...firms];
  return service(
    [],
    {
      table: {
        ...VIEWED.table,
        columns: own,
        views: [...VIEWED.table.views, ...views],
      },
      ...readAs,
    },
    WRITES,
    {
      defined: { ...DEFINED, [JOBS]: own, [FIRMS]: theirs },
      others: { [FIRMS]: { table: { ...TABLES[FIRMS], columns: theirs } } },
      ...options,
    },
  );
}
const takeView = (made, columns, view = null) =>
  made.publishing.takeFixedCopy(made.tx, actor, made.state, {
    shownIn: id(6),
    proposalId: id(4),
    sourceDocumentId: JOBS,
    view,
    columns,
    chartRevisionId: CHART_VERSION,
  });
/** The one problem a copy of `columns` is refused with, before anything is written. */
async function wholeProblem(given, columns, view = null) {
  const made = withWhole(given);
  let found;
  await assert.rejects(takeView(made, columns, view), (error) => {
    if (!error.storyProblems) throw error;
    found = error.storyProblems;
    return true;
  });
  assert.equal(found.length, 1);
  assert.equal(found[0].code, WHOLE_VALUE);
  assert.ok(!made.log.some(([sql]) => WRITTEN.test(sql)));
  // A problem has no place of its own: its sentence starts with it.
  const [, path, message] = /^(columns|view): (.*)$/.exec(found[0].message);
  return { path, message };
}

test("a column that takes single values out of a whole table is not shown in a chart", async () => {
  const max = formula("best", "MAX(ALLROWS({days}))");
  const direct = await wholeProblem({ jobs: [max] }, ["no", "best"]);
  assert.equal(direct.path, "columns");
  assert.match(direct.message, /^best in Jobs takes single values/);
  // By what it reads, at any distance.
  const made = /^far in Jobs is made from best in Jobs, which takes single/;
  for (const jobs of [
    [max, formula("far", "{best} * 2")],
    [max, formula("far", "SUM(ALLROWS({best}))")],
    [max, formula("mid", "{best} + 1"), formula("far", "{mid} + 1")],
  ])
    assert.match((await wholeProblem({ jobs }, ["far"])).message, made);
  // Through another table, as its value and as a total of it.
  const top = formula("top", "MAX(ALLROWS({rate}))");
  const there = /^(seen|sum) in Jobs is made from top in Firms, which takes/;
  for (const column of [
    lookup("seen", "firm", "top"),
    total("sum", FIRMS, "job", "top"),
  ]) {
    const given = { firms: [top, link("job", JOBS)], jobs: [column] };
    assert.match((await wholeProblem(given, [column.key])).message, there);
  }
  // A sum, an average and a count hold no row's own value.
  const fine = ["SUM", "AVERAGE", "COUNT"].map((name, i) =>
    formula(`f${i}`, `${name}(ALLROWS({days}))`),
  );
  await takeView(withWhole({ jobs: fine }), ["f0", "f1", "f2"]);
});

test("nor does such a column choose or order the rows of a chart", async () => {
  const jobs = [formula("best", "MAX(ALLROWS({days}))")];
  for (const more of [
    { filters: [{ key: "best", op: "above", value: 1 }] },
    { sort: { key: "best" } },
  ]) {
    const views = [{ id: "v", label: "V", type: "table", ...more }];
    const { path, message } = await wholeProblem({ jobs, views }, ["no"], "v");
    assert.equal(path, "view");
    assert.match(message, /^best in Jobs .*choose a view that does not use it/);
  }
});

// Reverts in `wholeTableValue`: the label of the step without opening its table fails the second
// case, without asking the formula read there the third.
test("such a column of a table that somebody may not read is refused without a name", async () => {
  const firms = [formula("top", "MAX(ALLROWS({rate}))")];
  const jobs = [lookup("seen", "firm", "top")];
  // Jobs is a fixed copy that holds the values; what made them is read as it is today.
  const held = {
    table: { title: "Firms", columns: [text("name"), number("top")] },
    storeId: "held",
    linkStoreId: "firms",
    asOf: DAY,
  };
  const shown = {
    sources: new Map([[FIRMS, held]]),
    numbers: null,
    leftOut: new Set(),
  };
  const given = { jobs, firms, read: { ...COPY, storeId: "copy", shown } };
  const sum = formula("top", "SUM(ALLROWS({rate}))");
  const published = {
    table: { ...TABLES[FIRMS], columns: [...TABLES[FIRMS].columns, sum] },
  };
  for (const [said, others, names] of [
    ["it can be read", undefined, /^seen in Jobs is made from top in Firms/],
    ["it cannot be read", { [FIRMS]: null }, null],
    ["only a draft of it has the formula", { [FIRMS]: published }, null],
  ]) {
    const { message } = await wholeProblem(
      { ...given, ...(others ? { others } : {}) },
      ["seen"],
    );
    if (names) assert.match(message, names, said);
    else assert.doesNotMatch(message, /seen|top|Jobs|Firms/, said);
  }
});

test("only the formula a table is read with counts, not another version of it", async () => {
  const made = withWhole({
    jobs: [formula("best", "SUM(ALLROWS({days}))")],
    defined: {
      ...DEFINED,
      [JOBS]: [
        ...VIEWED.table.columns,
        formula("best", "MAX(ALLROWS({days}))"),
      ],
    },
  });
  await takeView(made, ["best"]);
});

/** What `used` keeps of a column: a hash of what it says, its formula too. */
const digest = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
const saidBy = ({
  type,
  table,
  link,
  via,
  column,
  agg,
  where,
  many,
  formula,
}) =>
  digest([
    JSON.stringify([type, table, link, via, column, agg, where, many === true]),
    formula ?? null,
  ]);

// Reverts: with the last visit first in `visited` the meaning kept is the one of every definition.
test("a column reached in two ways is kept as it was read", async () => {
  // Its draft reads the same rate through a link that the text read does not have.
  const late = [
    link("other", FIRMS),
    lookup("late", "other", "rate"),
    formula("seen", "{late} + 0"),
  ];
  const seen = lookup("seen", "firm", "rate");
  const used = async (draft) => {
    const made = withWhole({
      jobs: [seen],
      defined: {
        ...DEFINED,
        [JOBS]: [...VIEWED.table.columns, ...draft],
        // A draft of Firms says something else of it.
        [FIRMS]: [...TABLES[FIRMS].columns, formula("rate", "1 + 1")],
      },
    });
    await takeView(made, ["seen"]);
    return made.written().stores[0].shown.taken.used;
  };
  const rateIn = (kept) =>
    kept
      .filter(({ documentId }) => documentId === FIRMS)
      .filter(({ column }) => column === "rate")
      .map(({ meaning }) => meaning);
  const both = await used(late);
  // It was reached both ways.
  assert.ok(both.some(({ column }) => column === "late"));
  assert.deepEqual(rateIn(both), [saidBy(number("rate"))]);
  assert.deepEqual(rateIn(await used([seen])), rateIn(both));
});

// Guards: a column that is only for us, or that cannot be read, is refused as that, whatever its
// formula takes.
test("a column only for us is refused as one, also where it takes single values of a whole table", async () => {
  const best = formula("best", "MAX(ALLROWS({days}))");
  const far = formula("far", "{best} + 1");
  const jobs = [{ ...best, internal: true }, far];
  const behind = [
    { ...formula("mid", "{days} + 1"), internal: true },
    formula("far", "{mid} + MAX(ALLROWS({days}))"),
  ];
  const top = formula("top", "MAX(ALLROWS({rate}))");
  const unread = (of) => ({ defined: { ...DEFINED, [of]: null } });
  for (const [said, given, column] of [
    ["itself", { jobs }, "best"],
    ["what it is made from", { jobs }, "far"],
    ["whole itself, made from one only for us", { jobs: behind }, "far"],
    ["it cannot be read", { jobs: [best], ...unread(JOBS) }, "best"],
    [
      "the other table cannot be read",
      { jobs: [lookup("seen", "firm", "top")], firms: [top], ...unread(FIRMS) },
      "seen",
    ],
  ]) {
    const made = withWhole(given);
    await assert.rejects(
      takeView(made, [column]),
      (error) => {
        assert.deepEqual(
          error.storyProblems?.map(({ code }) => code),
          ["column-internal"],
          said,
        );
        return true;
      },
      said,
    );
    assert.ok(!made.log.some(([sql]) => WRITTEN.test(sql)), said);
  }
});

test("a formula between two others that is only for us is seen", async () => {
  const jobs = [
    { ...formula("mid", "{days} + 1"), internal: true },
    formula("far", "{mid} * 2"),
  ];
  await assert.rejects(
    takeView(withWhole({ jobs }), ["far"]),
    (error) => error.storyProblems?.[0].code === "column-internal",
  );
});

test("a chart's copy names what has to be in Public still", async () => {
  const options = { foreign: [FIRMS], open: [FIRMS] };
  const live = await chartCopy(["rate"], null, options);
  assert.deepEqual(live.shown.taken.published, { [FIRMS]: null });
  assert.deepEqual(live.shown.taken.behind, {});
  const copied = await chartCopy(["rate"], null, {
    ...options,
    others: {
      [FIRMS]: { ...COPY, storeId: "firms shown", linkStoreId: "firms" },
    },
  });
  // The fixed copy that is read counts, and the table behind it is held.
  assert.deepEqual(copied.shown.taken.published, { [FIRMS]: PUBLISHED });
  // A row deleted from it leaves that copy, so it is asked about as well.
  assert.deepEqual(copied.shown.taken.behind, { firms: "1" });
});

/** Real ids for the stores and the rows, so that rows are read. */
const REAL = {
  [JOBS]: id(7),
  ...Object.fromEntries(
    [FIRMS, HOURS].map((of, i) => [of, `f${id(i).slice(1)}`]),
  ),
};
const [R1, R2, R3] = [1, 2, 3].map((n) => `a${id(n).slice(1)}`);
const to = (row) => [{ id: row, t: "x", p: true }];
/** What a chart's copy of `columns` of `of` writes, where `rows` are stored: `{ [table]: { [row]: cells } }`. */
async function copyWithRows(of, columns, rows) {
  const stored = new Map(Object.entries(rows).map(([at, x]) => [REAL[at], x]));
  const at = (table) => ({ storeId: REAL[table], linkStoreId: REAL[table] });
  const made = service(
    [],
    { ...VIEWED, ...at(JOBS) },
    {
      ...WRITES,
      "SELECT id FROM table_rows": Object.keys(rows[of]).map((row) => ({
        id: row,
      })),
      " AND r.id = ANY(": (log) => {
        const [store, , ids] = log.at(-1)[1];
        return ids.flatMap((row) => {
          const cells = stored.get(store)[row];
          return cells ? [{ id: row, cells }] : [];
        });
      },
    },
    {
      defined: DEFINED,
      others: { [FIRMS]: at(FIRMS), [HOURS]: at(HOURS) },
    },
  );
  const { storeId } = await made.publishing.takeFixedCopy(
    made.tx,
    actor,
    made.state,
    {
      shownIn: id(6),
      proposalId: id(4),
      sourceDocumentId: of,
      columns,
      chartRevisionId: CHART_VERSION,
    },
  );
  return {
    storeId,
    cells: made.written().rows[0].map((row) => row.cells),
    origins: made.log
      .filter(([sql]) => sql.startsWith("INSERT INTO table_links"))
      .map(([, values]) => values),
  };
}

test("a chart's copy keeps the rows its cells were made from", async () => {
  const { storeId, cells, origins } = await copyWithRows(JOBS, ["no", "rate"], {
    [JOBS]: {
      [R1]: { no: "J1", firm: to(R3) },
      [R2]: { no: "J2", firm: to(R3) },
    },
    [FIRMS]: { [R3]: { rate: 5 } },
  });
  assert.deepEqual(cells, [
    { no: "J1", rate: 5 },
    { no: "J2", rate: 5 },
  ]);
  assert.deepEqual(origins, [
    [storeId, [R1, R2], ["rate", "rate"], [REAL[FIRMS], REAL[FIRMS]], [R3, R3]],
  ]);
});

test("a cell whose rows cannot all be kept is left empty in a chart's copy", async () => {
  // Somebody gave an entry of Hours the id of its job.
  const taken = (job) =>
    copyWithRows(FIRMS, ["name", "hourdays"], {
      [FIRMS]: { [R1]: { name: "F", hour: to(R2) } },
      [HOURS]: { [R2]: { job: to(job) } },
      [JOBS]: { [job]: { days: 4 } },
    });
  const usual = await taken(R3);
  assert.deepEqual(usual.cells, [{ name: "F", hourdays: 4 }]);
  assert.deepEqual(usual.origins[0][4].toSorted(), [R2, R3]);
  const same = await taken(R2);
  assert.deepEqual(same.cells, [{ name: "F" }]);
  assert.deepEqual(same.origins, []);
});

// Reverts: without `own` in `allThere` it answers "try again", and no later try can help.
test("no copy is taken while a store it reads is gone, and the reason is said", async () => {
  await assert.rejects(
    chartCopy(
      ["rate"],
      null,
      {},
      { "change_seq FROM table_stores": [{ id: "jobs", change_seq: "1" }] },
    ),
    (error) => {
      const [problem, ...others] = error.storyProblems ?? [];
      assert.deepEqual(others, []);
      assert.equal(problem?.code, "source-removed");
      assert.equal(
        problem.message,
        "columns: A table these values come from has been deleted for good. Nothing new can be copied from it.",
      );
      return true;
    },
  );
});

test("nothing only for us gets into a chart's copy, nor picks its rows", async () => {
  const internal = {
    defined: {
      ...DEFINED,
      [FIRMS]: TABLES[FIRMS].columns.map((column) =>
        column.key === "rate" ? { ...column, internal: true } : column,
      ),
    },
  };
  const refused = async (code, ...args) =>
    assert.rejects(chartCopy(...args), (error) => {
      if (!error.storyProblems) throw error;
      assert.equal(error.storyProblems[0].code, code);
      return true;
    });
  await refused("column-internal", ["cost"], null, internal);
  await refused("view-uses-internal", ["no"], "worked", internal);
  await refused("unknown-view", ["no"], "gone");
  // Asked before, it says where.
  const made = service([], VIEWED, {}, internal);
  const use = (view, columns) =>
    made.publishing.internalUse(made.tx, actor, made.state, {
      sourceDocumentId: JOBS,
      view,
      columns,
    });
  assert.deepEqual(
    (await use("worked", ["no", "cost"])).map(({ key, place }) => [key, place]),
    [
      ["cost", "column"],
      ["rate", "filter"],
    ],
  );
  assert.deepEqual(await use(null, ["no"]), []);
});

test("a view that shows each person their own rows has none for a chart", async () => {
  const made = service([], VIEWED, {});
  await assert.rejects(
    made.publishing.viewRows(made.tx, actor, made.state, {
      sourceDocumentId: JOBS,
      view: "mine",
    }),
    (error) => error.storyProblems?.[0].code === "view-uses-me",
  );
});

test("every table a chart's copy read is asked about before everyone sees it", async () => {
  const may = (ids, options) => {
    const { publishing, tx } = service([], {}, {}, options);
    return publishing.mayShowAll(tx, actor, ids);
  };
  const { answer } = await chartCopy(["rate"]);
  assert.equal(await may(answer.reads, {}), true);
  assert.equal(await may(answer.reads, { foreign: [FIRMS] }), false);
  assert.equal(
    await may(answer.reads, { foreign: [FIRMS], open: [FIRMS] }),
    true,
  );
});

const STORE = id(7);
const HASH = "a".repeat(64);
const WHOLE = {
  chartRevisionId: CHART_VERSION,
  seqs: { [STORE]: "4" },
  behind: {},
  erased: {},
  published: { [FIRMS]: null },
  notes: [{ code: "made-from-person", column: "cut" }],
  used: [{ documentId: JOBS, column: "no", meaning: HASH }],
  readBack: false,
};
const NOT_WHOLE = [
  undefined,
  null,
  [],
  "x",
  ...Object.keys(WHOLE).flatMap((key) => [
    { ...WHOLE, [key]: undefined },
    { ...WHOLE, [key]: 7 },
    { ...WHOLE, [key]: null },
  ]),
  { ...WHOLE, seqs: {} },
  { ...WHOLE, seqs: { [STORE]: 4 } },
  { ...WHOLE, seqs: { [STORE]: "4; x" } },
  { ...WHOLE, seqs: { jobs: "4" } },
  { ...WHOLE, behind: { jobs: "4" } },
  { ...WHOLE, behind: { [STORE]: 4 } },
  { ...WHOLE, erased: { jobs: "4" } },
  { ...WHOLE, erased: { [STORE]: 4 } },
  { ...WHOLE, published: { [FIRMS]: "x" } },
  { ...WHOLE, notes: [{ code: "made-from-person" }] },
  { ...WHOLE, used: [] },
  { ...WHOLE, used: [null] },
  { ...WHOLE, used: [{ ...WHOLE.used[0], documentId: "x" }] },
  { ...WHOLE, used: [{ ...WHOLE.used[0], column: "" }] },
  { ...WHOLE, used: [{ ...WHOLE.used[0], meaning: "{a} * 2" }] },
];

test("what is kept with a chart's copy is whole, or the copy counts as none", async () => {
  assert.deepEqual(takenOf({ taken: WHOLE }), WHOLE);
  const copied = { ...WHOLE, behind: { [FIRMS]: "4" } };
  assert.deepEqual(takenOf({ taken: copied }), copied);
  // Only what is known is read.
  assert.deepEqual(takenOf({ taken: { ...WHOLE, cells: ["x"] } }), WHOLE);
  const copy = (shown) => ({
    query: async (sql) => ({
      rows: sql.includes("FROM table_stores s")
        ? [
            {
              id: STORE,
              created_at: new Date(DAY),
              shown_columns: shown,
            },
          ]
        : [],
    }),
  });
  const shown = { title: "Jobs", columns: [text("no")], taken: WHOLE };
  const asked = {
    proposalId: id(4),
    chartId: id(6),
    sourceDocumentId: JOBS,
    tenantId: id(7),
  };
  const found = await waitingCopyOf(copy(shown), asked);
  assert.deepEqual(Object.keys(found).sort(), [
    "asOf",
    "chartRevisionId",
    "notes",
    "storeId",
    "table",
  ]);
  const published = await fixedCopyOf(copy(shown), {
    publicationId: PUBLISHED,
    shownIn: id(6),
    sourceDocumentId: JOBS,
    tenantId: id(7),
  });
  for (const answer of [found, published])
    assert.doesNotMatch(
      JSON.stringify(answer),
      new RegExp(`${HASH}|seqs|used|taken|${FIRMS}`),
    );
  assert.equal(
    await waitingCopyOf(copy(shown), { ...asked, chartRevisionId: id(8) }),
    null,
  );
  for (const not of NOT_WHOLE) {
    const said = JSON.stringify(not) ?? "missing";
    assert.equal(takenOf({ taken: not }), null, said);
    const one = copy({ ...shown, taken: not });
    assert.equal(await waitingCopyOf(one, asked), null, said);
  }
  for (const not of [null, { taken: WHOLE }, { ...shown, columns: 1 }])
    assert.equal(await waitingCopyOf(copy(not), asked), null);
});

// The stores of this database have no real ids; a copy's do.
const REAL_IDS = { seqs: { [STORE]: "1" }, erased: { [STORE]: "0" } };
/** The service with the copy `STORE` of Jobs that keeps `one`; `trash` and `gone` are of the tables it read. */
const waitingFor = (one, { trash = [], gone = [], ...options } = {}) =>
  service(
    [],
    {},
    {
      "AS taken FROM table_stores": [
        { id: STORE, source_document_id: JOBS, taken: one },
      ],
      "AS in_trash FROM documents": [JOBS, FIRMS]
        .filter((of) => !gone.includes(of))
        .map((of) => ({ id: of, in_trash: trash.includes(of) })),
    },
    { defined: DEFINED, ...options },
  );

// Every case goes through both forms, and both have to say the same. Reverts, each alone: a rule
// of `stillGoing` changed for one form only; its codes answered in another order by one.
test("a chart's copy is published only while everything it used is as it was", async () => {
  const { shown } = await chartCopy(["cost"], "worked");
  const real = REAL_IDS;
  const kept = { ...shown.taken, ...real };
  const said = new Set();
  const recheck = async (one, options) => {
    const { publishing, tx, heldFirst } = waitingFor(one, options);
    const answer = await publishing.recheckCopies(tx, { storeIds: [STORE] });
    assert.deepEqual([...answer.keys()], [STORE]);
    const reading = waitingFor(one, options);
    assert.deepEqual(
      await reading.publishing.copiesStillGo(reading.tx, {
        storeIds: [STORE],
      }),
      answer,
    );
    said.add(answer.get(STORE));
    return { code: answer.get(STORE), held: heldFirst().ids };
  };
  const firms = (change) => ({
    defined: { ...DEFINED, [FIRMS]: TABLES[FIRMS].columns.flatMap(change) },
  });
  const rate = (with_) => (column) =>
    column.key === "rate" ? with_(column) : [column];
  assert.deepEqual(await recheck(kept), { code: null, held: [JOBS, FIRMS] });
  for (const [code, options] of [
    ["table-gone", { gone: [FIRMS] }],
    ["table-in-trash", { trash: [FIRMS] }],
    ["table-not-readable", { defined: { ...DEFINED, [FIRMS]: null } }],
    [
      "column-internal",
      firms(rate((column) => [{ ...column, internal: true }])),
    ],
    ["column-gone", firms(rate(() => []))],
    ["column-changed", firms(rate((column) => [{ ...column, type: "text" }]))],
    [
      "column-changed",
      {
        defined: {
          ...DEFINED,
          [JOBS]: TABLES[JOBS].columns.map((column) =>
            column.key === "cost"
              ? { ...column, formula: "{rate} + {days}" }
              : column,
          ),
        },
      },
    ],
  ])
    assert.equal((await recheck(kept, options)).code, code);
  // A formula that takes single values out of its whole table by now, also one that is only read
  // by another. While a version of it is still as it was, no other one counts.
  const more = [formula("mid", "{days} + 1"), formula("far", "{mid} * 2")];
  const made = withWhole({ jobs: more });
  await takeView(made, ["far"]);
  const far = { ...made.written().stores[0].shown.taken, ...real };
  const now = (...changed) => ({
    defined: { ...DEFINED, [JOBS]: [...VIEWED.table.columns, ...changed] },
  });
  assert.equal((await recheck(far, now(...more))).code, null);
  const mid = formula("mid", "max(allrows({days}))");
  assert.equal((await recheck(far, now(mid, more[1]))).code, WHOLE_VALUE);
  assert.equal((await recheck(far, now(...more, mid))).code, null);
  const other = formula("mid", "SUM(ALLROWS({days}))");
  assert.equal(
    (await recheck(far, now(other, more[1]))).code,
    "column-changed",
  );
  // What a copy kept before the walk went on behind what it refuses has the same form. A guard.
  const older = [
    ...["cost", "days", "firm", "rate", "twice"].map((key) => [JOBS, key]),
    [FIRMS, "rate"],
  ].map(([documentId, column]) => ({
    documentId,
    column,
    meaning: saidBy(DEFINED[documentId].find(({ key }) => key === column)),
  }));
  assert.equal((await recheck({ ...kept, used: older })).code, null);
  assert.deepEqual(kept.used, older);
  // Another name is no other column.
  const named = firms(rate((column) => [{ ...column, label: "Price" }]));
  assert.equal((await recheck(kept, named)).code, null);
  const relied = { ...kept, published: { [FIRMS]: PUBLISHED } };
  const left = "source-left-public";
  assert.equal((await recheck(relied)).code, left);
  assert.equal((await recheck(relied, { open: [FIRMS] })).code, null);
  assert.equal(
    (await recheck(relied, { open: [FIRMS], publication: AGAIN })).code,
    left,
  );
  const open = { ...kept, published: { [FIRMS]: null } };
  assert.equal((await recheck(open)).code, left);
  assert.equal(
    (await recheck(open, { open: [FIRMS], publication: AGAIN })).code,
    null,
  );
  for (const not of NOT_WHOLE)
    assert.equal((await recheck(not)).code, "copy-missing");
  // No code was left out of the comparison of the two forms.
  assert.deepEqual([...said].sort(), [
    "column-changed",
    "column-gone",
    "column-internal",
    WHOLE_VALUE,
    "copy-missing",
    null,
    left,
    "table-gone",
    "table-in-trash",
    "table-not-readable",
  ]);
});

// Reverts: `keepPublished` called in `copiesStillGo` or in `stillGoing`; left out of
// `recheckCopies`, or called there after `stillGoing`.
test("only the approval holds the tables behind a chart's copy, a page that reads holds nothing", async () => {
  const { shown } = await chartCopy(["cost"], "worked");
  const kept = {
    ...shown.taken,
    ...REAL_IDS,
    published: { [FIRMS]: PUBLISHED },
  };
  const LOCKS =
    /^HELD$|\bFOR\s+(NO\s+KEY\s+|KEY\s+)?(UPDATE|SHARE)\b|\bLOCK\b|advisory/i;
  const WRITING = /\b(INSERT|UPDATE|DELETE|MERGE|TRUNCATE)\b/i;
  const asked = { storeIds: [STORE, STORE, id(8)] };
  const answer = new Map([
    [STORE, null],
    [id(8), "copy-missing"],
  ]);
  const statements = async (form) => {
    const { publishing, tx, log } = waitingFor(kept, { open: [FIRMS] });
    assert.deepEqual(await publishing[form](tx, asked), answer);
    return log.map(([sql]) => sql);
  };
  const reading = await statements("copiesStillGo");
  assert.ok(reading.length);
  for (const sql of reading) {
    assert.doesNotMatch(sql, LOCKS);
    assert.doesNotMatch(sql, WRITING);
  }
  // The approval reads what is kept, holds, and only then looks.
  const approving = await statements("recheckCopies");
  assert.deepEqual(approving, [
    reading[0],
    "HELD",
    "HELD",
    ...reading.slice(1),
  ]);
});

/** The draft a table in Public came from. */
const DRAFT = "d0000000-0000-4000-8000-000000000000";
/**
 * A chart's copy of Jobs, where the published fixed copy `of` stands for that
 * table, in Public when the copy was taken. Jobs have the view "picked", which
 * keeps its rows by `pick`. Answers the copy and `later`, what its approval
 * says once things are as `options` say.
 */
async function readingPublished(of, columns, pick, options = {}) {
  const jobs = [
    ...TABLES[JOBS].columns,
    lookup("far", "firm", "hourn"),
    lookup("farther", "firm", "rate"),
  ];
  const firms = [...TABLES[FIRMS].columns, lookup("hourn", "hour", "n")];
  const defined = { ...DEFINED, [JOBS]: jobs, [FIRMS]: firms };
  const made = service(
    [],
    {
      table: {
        ...TABLES[JOBS],
        columns: jobs,
        views: [
          {
            id: "picked",
            label: "Picked",
            type: "table",
            ...(options.sorted
              ? { sort: { key: pick } }
              : { filters: [{ key: pick, op: "above", value: 1 }] }),
          },
        ],
      },
      ...options.jobs,
    },
    WRITES,
    {
      defined,
      open: [of],
      foreign: options.foreign,
      others: {
        [FIRMS]: { table: { ...TABLES[FIRMS], columns: firms } },
        ...options.others,
        [of]: {
          table: { ...TABLES[of], columns: defined[of] },
          ...COPY,
          linkStoreId: storeIn[of],
        },
      },
    },
  );
  const answer = await takeView(made, columns, pick && "picked");
  const { shown } = made.written().stores[0];
  // The stores of this database have no real ids; a copy's do.
  const kept = {
    ...shown.taken,
    seqs: { [STORE]: "1" },
    behind: {},
    erased: { [STORE]: "0" },
  };
  assert.ok(takenOf({ taken: kept }));
  const later = async ({ open = [], publication, now = {}, draft } = {}) => {
    const { publishing, tx } = service(
      [],
      {},
      {
        "AS taken FROM table_stores": [
          { id: STORE, source_document_id: JOBS, taken: kept },
        ],
        "AS in_trash FROM documents": Object.keys(TABLES).map((one) => ({
          id: one,
          in_trash: false,
        })),
        // A table in Public counts with the draft it came from.
        ...(draft && {
          "WITH root AS": (log) =>
            [log.at(-1)[1][0]]
              .flatMap((one) => (one === of ? [one, DRAFT] : [one]))
              .map((one) => ({
                document_id: one,
                revision_id: id(8),
                revision_document_id: one,
              })),
        }),
      },
      { defined: { ...defined, [DRAFT]: draft, ...now }, open, publication },
    );
    return (await publishing.recheckCopies(tx, { storeIds: [STORE] })).get(
      STORE,
    );
  };
  return { answer, shown, later };
}

// Revert: in `takeFixedCopy` (table-publishing.mjs) `...picked` is left out of `publishedValues`.
// Somebody else's table that leaves Public is noticed without it as well, all else is not.
test("a chart's copy knows the published tables its view picks and orders rows by", async () => {
  const left = "source-left-public";
  const said = {};
  const expected = {};
  for (const [of, pick] of [
    [FIRMS, "rate"],
    // A formula over that column, and a table further away.
    [FIRMS, "more"],
    [HOURS, "far"],
  ])
    for (const foreign of [[of], []])
      for (const [how, columns, view, options] of [
        ["shown", ["no", pick], null, {}],
        ["filter", ["no"], pick, {}],
        ["sort", ["no"], pick, { sorted: true }],
      ]) {
        const { later, shown, answer } = await readingPublished(
          of,
          columns,
          view,
          { foreign, ...options },
        );
        const name = `${how} ${pick}, ${foreign.length ? "somebody else's" : "own"}`;
        said[name] = {
          same: await later({ open: [of] }),
          left: await later(),
          again: await later({ open: [of], publication: AGAIN }),
          kept: shown.taken.published,
          told: answer.published,
        };
        const relied = { [of]: PUBLISHED };
        expected[name] = { same: null, left, again: left };
        Object.assign(expected[name], { kept: relied, told: relied });
      }
  assert.deepEqual(said, expected);
});

// The same revert. Published again without the column, the column itself says so, as long as no
// draft still has it.
test("a view's column that is gone from a published table is noticed, also where a draft has it", async () => {
  const { later } = await readingPublished(FIRMS, ["no"], "rate", {
    foreign: [FIRMS],
  });
  const { columns } = TABLES[FIRMS];
  const again = {
    open: [FIRMS],
    publication: AGAIN,
    now: { [FIRMS]: columns.filter(({ key }) => key !== "rate") },
  };
  assert.equal(await later(again), "column-gone");
  assert.equal(await later({ ...again, draft: columns }), "source-left-public");
});

// Revert: `...picked` goes into the values whose days are compared (`from`) instead.
test("the day of what a view picks its rows by is not the day of the copy", async () => {
  // An older version than the one in Public now keeps its day where it is shown.
  const old = {
    [FIRMS]: { ...COPY, linkStoreId: "firms", publicationId: AGAIN },
  };
  const take = (columns, view, options) =>
    chartCopy(columns, view, { open: [FIRMS, HOURS], ...options });
  await assert.rejects(
    take(["days", "rate"], null, { others: old }),
    (error) => error.storyProblems?.[0].code === "different-days",
  );
  const live = await take(["days"], "worked", { others: old });
  assert.ok(!Object.hasOwn(live.shown, "asOf"));
  assert.deepEqual(live.shown.taken.published, {});
  // Nor does a table relied on for its rows make values of an older day today's.
  const hours = { ...COPY, linkStoreId: "hours", publicationId: AGAIN };
  const dated = await take(["paid", "hours"], "worked", {
    others: {
      [FIRMS]: { ...old[FIRMS], publicationId: PUBLISHED },
      [HOURS]: {
        ...hours,
        table: {
          ...TABLES[HOURS],
          columns: TABLES[HOURS].columns.map((column) =>
            column.key === "jobrate" ? number("jobrate") : column,
          ),
        },
      },
    },
  });
  assert.equal(dated.shown.asOf, DAY);
  assert.deepEqual(dated.shown.taken.published, { [FIRMS]: PUBLISHED });
});

// Revert: `viewKeys` given to `usedColumns` in `takeFixedCopy` as an empty list.
test("a chart's copy keeps everything its view's columns are worked out from", async () => {
  const columns = [
    ...TABLES[JOBS].columns,
    { ...total("sum", HOURS, "job", "n"), where: { key: "jobdays", is: 1 } },
    formula("half", "{sum} / 2"),
  ];
  const made = service(
    [],
    {
      table: {
        title: "Jobs",
        columns,
        views: [
          {
            id: "half",
            label: "Half",
            type: "table",
            filters: [{ key: "half", op: "above", value: 1 }],
            sort: { key: "before" },
          },
        ],
      },
    },
    WRITES,
    { defined: { ...DEFINED, [JOBS]: columns } },
  );
  await takeView(made, ["no"], "half");
  const { used } = made.written().stores[0].shown.taken;
  const names = used.map(
    ({ documentId, column }) => `${TABLES[documentId].title}.${column}`,
  );
  for (const name of [
    "Jobs.half",
    "Jobs.sum",
    "Hours.n",
    "Hours.job",
    "Hours.jobdays",
    "Jobs.before",
    "Jobs.after",
    "Jobs.days",
  ])
    assert.ok(names.includes(name), `${name} of ${names}`);
});

test("newer rows are told of every table a chart's copy read, as yes or no", async () => {
  const OTHER = id(3);
  let asked, askedBehind;
  const newer = async (
    { taken: one = { ...WHOLE, seqs: { [STORE]: "4", [OTHER]: "2" } } } = {},
    {
      other = "2",
      own = false,
      gone = [{ gone: false }],
      erased = "1",
      store = { id: STORE, kind: "table" },
    } = {},
  ) => {
    const { publishing, tx, log } = service(
      [],
      {},
      {
        "AS taken FROM table_stores": [
          { id: STORE, source_document_id: JOBS, taken: one },
        ],
        "SELECT id, version": [{ id: JOBS, version: 1 }],
        "change_seq::text AS seq": other ? [{ id: OTHER, seq: other }] : [],
        "AS newer": [{ newer: own }],
        "AS gone": gone,
        "FROM table_erasures": (log) =>
          log.at(-1)[1][0].map((one) => ({ id: one, erased })),
      },
      { store },
    );
    const answer = await publishing.newerRows(tx, { storeId: STORE });
    asked = log.find(([sql]) => sql.includes("AS newer"));
    askedBehind = log.filter(([sql]) => sql.includes("AS gone"));
    return answer;
  };
  assert.equal(await newer(), false);
  assert.equal(await newer({}, { own: true }), true);
  // A deleted row counts only where another one may have shown something of it. Revert:
  // `readBack` taken out of the statement's values. What it finds is for PostgreSQL to show.
  for (const readBack of [false, true]) {
    const one = { ...WHOLE, seqs: { [STORE]: "4", [OTHER]: "2" }, readBack };
    await newer({ taken: one });
    assert.match(asked[0], /h\.after IS NOT NULL OR \$3::boolean/);
    assert.deepEqual(asked[1], [STORE, "4", readBack]);
  }
  // Of the others every change counts, and one whose copy was taken again.
  assert.equal(await newer({}, { other: "3" }), true);
  assert.equal(await newer({}, { other: null }), true);
  assert.deepEqual(askedBehind, []);
  // Behind a fixed copy in Public only deleted rows count. Reverts: without the question the
  // first is false; with `!== false` turned to `=== true` the last is.
  const behind = {
    taken: {
      ...WHOLE,
      seqs: { [STORE]: "4", [OTHER]: "2" },
      behind: { [id(2)]: "8" },
    },
  };
  assert.equal(await newer(behind, { gone: [{ gone: true }] }), true);
  assert.match(askedBehind[0][0], /h\.after IS NULL/);
  assert.deepEqual(askedBehind[0][1], [[id(2)], ["8"]]);
  assert.equal(await newer(behind), false);
  assert.equal(await newer(behind, { gone: [] }), true);
  // An erase leaves no change behind, only its receipt.
  const receipts = { taken: { ...behind.taken, erased: { [OTHER]: "1" } } };
  assert.equal(await newer(receipts), false);
  assert.equal(await newer(receipts, { erased: "2" }), true);
  // The chart's table is read from another copy now.
  assert.equal(await newer({}, { store: { id: id(2), kind: "copy" } }), true);
  for (const not of NOT_WHOLE.slice(1))
    assert.equal(await newer({ taken: not }), true);
});

const ORDER = `b${id(1).slice(1)}`;
/** The store that the totals of Orders read its rows from. */
const OWN = `e${id(2).slice(1)}`;
const REGION = `e${id(1).slice(1)}`;
/** What a request of Orders over `columns` writes and says, where `rows` are stored. */
function publishing(columns, rows, { linking = [], says, ...options } = {}) {
  const stored = new Map(Object.entries(rows).map(([at, x]) => [REAL[at], x]));
  const at = (table) => ({ storeId: REAL[table], linkStoreId: REAL[table] });
  return service(
    columns,
    at(JOBS),
    {
      ...WRITES,
      // The totals themselves, worked out in the database.
      ...(linking.length
        ? {
            "WITH fx0 AS": (log) =>
              log
                .at(-1)[1]
                .at(-1)
                .map((row) => ({ id: row, v0: 9 })),
          }
        : {}),
      "SELECT id FROM table_rows": (log) =>
        log.at(-1)[1][0] === OWN && !log.at(-1)[1][1] ? [{ id: ORDER }] : [],
      "SELECT DISTINCT k.target_row_id": Object.keys(rows[JOBS] ?? {}).map(
        (row) => ({ id: row }),
      ),
      'l.target_row_id AS "to"': linking,
      " AND r.id = ANY(": (log) => {
        const [store, , ids] = log.at(-1)[1];
        return ids.flatMap((row) => {
          const cells = store === OWN ? {} : stored.get(store)?.[row];
          return cells ? [{ id: row, cells }] : [];
        });
      },
      ...says,
    },
    { others: { [FIRMS]: at(FIRMS), [HOURS]: at(HOURS) }, ...options },
  );
}
const originsIn = ({ log }) =>
  log
    .filter(
      ([sql, values]) =>
        sql.startsWith("INSERT INTO table_links") && Array.isArray(values[1]),
    )
    .map(([, values]) => values);
const originStoresIn = ({ log }) =>
  log.flatMap(([sql, values]) =>
    sql.startsWith("UPDATE table_stores SET shown_columns")
      ? [[values[0], JSON.parse(values[1]).originStores]]
      : [],
  );
/** The stores of each hold, in order. */
const holdsIn = ({ log }) =>
  log
    .filter(([sql]) =>
      sql.startsWith("SELECT id, change_seq FROM table_stores"),
    )
    .map(([, [ids]]) => ids);
const TOTALS = [text("no"), total("sum", HOURS, "order", "n")].map((column) =>
  column.agg
    ? { ...column, key: "most", label: "Most", agg: "largest" }
    : column,
);

const totalsOf = (columns) => ({
  parts: [{ columns, top: { storeId: OWN } }],
});

// Reverts: without `addOrigins` in `copySource` nothing is written; without `originStores` there
// the restore cannot know which tables to hold.
test("what a published table shows of others keeps the rows it was made from", async () => {
  const made = publishing(through("rate"), {
    [JOBS]: { [R1]: { firm: to(R3) }, [R2]: { firm: to(R3) } },
    [FIRMS]: { [R3]: { rate: 5 } },
  });
  await send(made, show(JOBS));
  const [origins] = originsIn(made);
  assert.deepEqual(origins.slice(1), [
    [R1, R2],
    ["rate", "rate"],
    [REAL[FIRMS], REAL[FIRMS]],
    [R3, R3],
  ]);
  assert.deepEqual(originStoresIn(made), [[origins[0], [REAL[FIRMS]]]]);
  // All it was made from is held, once, before anything is written.
  const [held, ...more] = holdsIn(made);
  assert.deepEqual(more, []);
  for (const one of ["orders", REAL[JOBS], REAL[FIRMS]])
    assert.ok(held.includes(one), one);
  const at = (wanted) => made.log.findIndex(([sql]) => wanted.test(sql));
  assert.ok(at(/^SELECT id, change_seq/) < at(WRITTEN));
});

test("a column that is the source's own keeps no origin and writes none", async () => {
  const made = publishing(through("days"), { [JOBS]: { [R1]: { days: 4 } } });
  await send(made, show(JOBS));
  assert.deepEqual(originsIn(made), []);
  assert.deepEqual(
    originStoresIn(made).map(([, stores]) => stores),
    [undefined],
  );
});

// Reverts: without `originsFor` in `copyNumbers` the largest value stays when its row goes.
test("the largest value a published table shows keeps its row, a sum keeps none", async () => {
  const linking = [
    { to: ORDER, id: R1, cells: { n: 5 } },
    { to: ORDER, id: R2, cells: { n: 9 } },
  ];
  const rows = { [HOURS]: { [R1]: { n: 5 }, [R2]: { n: 9 } } };
  const made = publishing([], rows, { linking, ...totalsOf(TOTALS) });
  await send(made, show(HOURS));
  const [origins] = originsIn(made);
  assert.deepEqual(origins.slice(1), [[ORDER], ["most"], [REAL[HOURS]], [R2]]);
  assert.deepEqual(originStoresIn(made), [[origins[0], [REAL[HOURS]]]]);
  const sums = TOTALS.map((one) => (one.agg ? { ...one, agg: "sum" } : one));
  const sum = publishing([], rows, { linking, ...totalsOf(sums) });
  await send(sum, show(HOURS));
  assert.deepEqual(originsIn(sum), []);
  assert.deepEqual(originStoresIn(sum), []);
});

// No database case has this many rows: this is the only proof of the bound. Reverts: without the
// two `throw`s in table-links.mjs that compare with `most` both are published.
test("a value made from more rows than a copy can keep is refused, not published without them", async () => {
  const many = Array.from({ length: 500_001 }, (_, n) => ({
    to: ORDER,
    id: `c${id(n).slice(1)}`,
    cells: { n: 1 },
  }));
  const most = publishing([], {}, { linking: many, ...totalsOf(TOTALS) });
  const wide = publishing(
    [text("no"), link("job", JOBS), lookup("shown", "job", "best")],
    { [JOBS]: { [R1]: {} } },
    { linking: many.map((one) => ({ ...one, to: R1 })) },
  );
  TABLES[JOBS].columns.push({
    ...total("best", HOURS, "job", "n"),
    agg: "largest",
  });
  try {
    for (const [made, of, said] of [
      [most, HOURS, /largest and smallest values in Orders are made from too/],
      [wide, JOBS, /asked for of Jobs are made from too many rows/],
    ]) {
      const [problem] = await refusedWith(made, show(of));
      assert.equal(problem.code, "too-many-rows-shown");
      assert.match(problem.message, said);
      assert.deepEqual(originsIn(made), []);
      assert.equal(made.written().answers, undefined);
    }
  } finally {
    TABLES[JOBS].columns.pop();
  }
});

// Reverts: without `originStoresOf` in `storesBehind` the further table is not held.
test("tables that a copy's values come from are held too, for all tables of a workbook at once", async () => {
  const { top } = holding("held", DAY);
  const HELD = `e${id(3).slice(1)}`;
  top.shown.sources.get(JOBS).storeId = HELD;
  const made = publishing(
    [],
    { [JOBS]: { [R1]: { days: 4 } } },
    {
      parts: [{ columns: through("days"), top }, ...totalsOf(TOTALS).parts],
      origins: { [HELD]: [REGION] },
    },
  );
  await send(made, show(JOBS, HOURS));
  const [held, ...more] = holdsIn(made);
  assert.deepEqual(more, []);
  for (const one of [HELD, "jobs", REGION, REAL[HOURS]])
    assert.ok(held.includes(one), one);
});

test("a request refused for its answers holds no table", async () => {
  const made = publishing(through("rate"), {});
  await refusedWith(made, []);
  assert.deepEqual(holdsIn(made), []);
  assert.ok(!made.log.some(([sql]) => WRITTEN.test(sql)));
});

// Reverts: without `allThere` in `takeTable` the values are published and no delete reaches them.
test("values of a copy whose table was deleted for good are refused by the author's own column", async () => {
  const firms = { ...COPY, storeId: "firms shown", linkStoreId: "firms" };
  const hours = { ...COPY, storeId: "hours shown", linkStoreId: "hours" };
  const removing = (columns, others, missing, named, jobs = {}) =>
    service(
      columns,
      jobs,
      {
        "AS id FROM table_stores": named.map((one) => ({ id: one })),
        ...SENT,
        "change_seq FROM table_stores": (log) =>
          log
            .at(-1)[1][0]
            .filter((one) => !missing.includes(one))
            .map((one) => ({ id: one, change_seq: "1" })),
      },
      { others, open: [FIRMS] },
    );
  const columns = [
    ...through("rate"),
    { ...lookup("days", "job", "days"), label: "Days" },
  ];
  const gone = [columns, { [FIRMS]: firms }, ["firms"]];
  const made = removing(...gone, ["firms"]);
  const [problem, ...others] = await refusedWith(made, show(JOBS));
  assert.deepEqual(others, []);
  assert.equal(problem.code, "source-removed");
  // The one that reads it, not the other one, and no table.
  assert.match(problem.message, /The column shown is made from a fixed copy/);
  assert.match(problem.message, /remove this column\.$/);
  assert.doesNotMatch(problem.message, /Days|Jobs|Firms/);
  assert.ok(!made.log.some(([sql]) => WRITTEN.test(sql)));
  // A total is made from it as well, a sum like the largest.
  for (const agg of ["sum", "largest"]) {
    const totals = TOTALS.map((one) => (one.agg ? { ...one, agg } : one));
    const sums = removing(totals, { [HOURS]: hours }, ["hours"], ["hours"]);
    const [said] = await refusedWith(sums, show(HOURS));
    assert.equal(said.code, "source-removed", agg);
    assert.match(said.message, /The column Most is made/, agg);
  }
  // A link shows its rows by name, and here that name is made from it.
  // Reverts: with `key` for `key ?? (await graph.nameKeyOf(from))` in `removedFor` none is named.
  const named = {
    title: "Jobs",
    columns: [
      link("firm", FIRMS),
      lookup("rate", "firm", "rate"),
      formula("called", "{rate} * 2"),
    ],
  };
  const linked = removing(
    [text("no"), { ...link("job", JOBS), label: "Job" }],
    ...gone.slice(1),
    ["firms"],
    { table: named },
  );
  const [byName, ...more] = await refusedWith(linked, show(JOBS));
  assert.deepEqual(more, []);
  assert.equal(byName.code, "source-removed");
  assert.match(byName.message, /The column Job is made from a fixed copy/);
  // Nobody says it is gone for good: the request can be sent again.
  const again = removing(...gone, []);
  await assert.rejects(send(again, show(JOBS)), {
    code: "transaction-retry-required",
  });
  assert.ok(!again.log.some(([sql]) => WRITTEN.test(sql)));
});

// Reverts: without `own` in `allThere` it answers "try again"; without it in `removedFor` the
// column is said to be made from a fixed copy.
test("a table deleted for good while the request waited for it is said to be gone", async () => {
  const made = service(
    [...through("days"), { ...lookup("best", "job", "twice"), label: "Best" }],
    {},
    {
      ...SENT,
      "change_seq FROM table_stores": (log) =>
        log
          .at(-1)[1][0]
          .filter((one) => one !== "jobs")
          .map((one) => ({ id: one, change_seq: "1" })),
    },
  );
  const [problem, ...others] = await refusedWith(made, show(JOBS));
  assert.deepEqual(others, []);
  assert.equal(problem.code, "source-removed");
  assert.match(
    problem.message,
    /show values of a table that has been deleted for good\. Nothing new of them can go to Public\./,
  );
  assert.doesNotMatch(problem.message, /Jobs|fixed copy/);
  assert.ok(!made.log.some(([sql]) => WRITTEN.test(sql)));
});

const NO_PUBLIC =
  "It can't go to Public again, because single rows could no longer be removed from it there.";

// Reverts: without `orphan` in `submitted` the copy goes to review; with the check after
// `takeTable` something is written first.
test("a fixed copy whose own table was deleted for good is not sent again", async () => {
  const made = service(
    [text("no")],
    {},
    {
      ...SENT,
      "change_seq FROM table_stores": (log) =>
        log
          .at(-1)[1][0]
          .filter((one) => one !== "first")
          .map((one) => ({ id: one, change_seq: "1" })),
      // It holds nothing of other tables.
      "s.shown_in=c.shown_in AND s.proposal_id=c.proposal_id": [],
      "p.document_id=c.shown_in AND p.proposal_id=c.proposal_id": [],
    },
    { store: { id: "orders", kind: "copy", sourceId: "first", asOf: DAY } },
  );
  const [problem, ...others] = await refusedWith(made, []);
  assert.deepEqual(others, []);
  assert.equal(problem.code, "source-removed");
  assert.equal(
    problem.message,
    `Orders is a fixed copy, and the table it was copied from has been deleted for good. ${NO_PUBLIC} Make a new table and send that one instead.`,
  );
  assert.ok(!made.log.some(([sql]) => WRITTEN.test(sql)));
});

// The approved words (supervisor decision 2027-01-02).
test("the one refusal names the copy and what to do, where it is met", () => {
  const said = (...args) => goneOriginalRefusal(...args).storyProblems[0];
  const copy = { title: "Suppliers", kind: "copy" };
  const first =
    "Suppliers is a fixed copy, and the table it was copied from has been deleted for good.";
  for (const [given, where, message] of [
    [
      copy,
      { inside: true },
      `${first} ${NO_PUBLIC} Remove Suppliers from this workbook, or replace it with a new table, then send the workbook again.`,
    ],
    [
      copy,
      { moving: true },
      `${first} ${NO_PUBLIC} Take Suppliers out of what you move, or replace it with a new table, then move it again.`,
    ],
    [
      { ...copy, inTrash: true },
      { moving: true },
      `${first} ${NO_PUBLIC} Suppliers is in the Trash of what you move. Restore it and take it out, then move the rest again.`,
    ],
    [
      { title: "Chart", kind: "source" },
      undefined,
      `Chart shows values of a table that has been deleted for good. ${NO_PUBLIC} Make a new table and send that one instead.`,
    ],
    // Without a title that the reader may see it stays unnamed.
    [
      { title: null, kind: "copy" },
      { inside: true },
      `One of the tables is a fixed copy, and the table it was copied from has been deleted for good. ${NO_PUBLIC} Remove it from this workbook, or replace it with a new table, then send the workbook again.`,
    ],
    [
      { title: null, kind: "source", inTrash: true },
      { moving: true },
      `Something shows values of a table that has been deleted for good. ${NO_PUBLIC} It is in the Trash of what you move. Restore it and take it out, then move the rest again.`,
    ],
  ])
    assert.deepEqual(said(given, where), {
      code: "source-removed",
      sceneId: null,
      line: null,
      message,
    });
});

// Reverts: without `shownTitle` in `goneOriginalRefusal` the whole title is told.
test("the one refusal shortens a title that is too long to show", () => {
  const long = "x".repeat(2000);
  const { message } = goneOriginalRefusal({ title: long, kind: "copy" })
    .storyProblems[0];
  assert.ok(message.startsWith(`${shownTitle(long)} is a fixed copy`));
  assert.ok(!message.includes(long));
});

// Reverts in `submitted`: without `goneOriginals` both are sent; with the throw only for a part that
// was found (`if (refusedPart)`) the second is.
test("a change to a published copy whose table is gone for good is not sent, found by name or not", async () => {
  const change = (foundAs) => {
    const made = service(
      [text("no")],
      {},
      {},
      {
        orphans: [
          { id: foundAs, title: "Today", kind: "copy", in_trash: false },
        ],
      },
    );
    made.d.publishedAs = null;
    return send(
      {
        ...made,
        target: { id: id(2), title: "In Public", publicationId: id(5) },
      },
      undefined,
    );
  };
  for (const [foundAs, name] of [
    [id(2), "Orders"],
    [id(3), "One of the tables"],
  ])
    await assert.rejects(change(foundAs), (error) => {
      const [problem] = error.storyProblems ?? [];
      assert.equal(problem?.code, "source-removed", error.stack);
      assert.ok(problem.message.startsWith(`${name} is a fixed copy, and`));
      return true;
    });
});

// Reverts: without the `goneOriginals` in `published` all are published; with `titles.now` for
// `titles.published` there the draft's new title is told.
test("a request from before the answers does not publish a copy whose table is gone for good", async () => {
  const publish = ({ parent = null, orphans }) => {
    const unanswered = {
      "SELECT answers FROM table_publication_answers": [],
    };
    const made = service([text("no")], {}, unanswered, { orphans });
    return made.publishing.published(made.tx, actor, made.state, {
      proposalId: id(4),
      submitted: null,
      target: {
        id: ORDERS,
        kind: "table",
        folderId: "public-root",
        parentDocumentId: parent,
      },
      revision: { id: id(8), documentId: ORDERS },
      previousPublicationId: null,
    });
  };
  const orphans = [
    {
      id: ORDERS,
      title: "Renamed since",
      published_title: "Suppliers",
      submitted_title: "Sent as",
      kind: "copy",
      in_trash: false,
    },
  ];
  for (const [parent, last] of [
    [null, "Make a new table and send that one instead."],
    [BOOK, "then send the workbook again."],
  ])
    await assert.rejects(publish({ parent, orphans }), (error) => {
      const [problem] = error.storyProblems ?? [];
      assert.equal(problem?.code, "source-removed", error.stack);
      assert.match(problem.message, /^Suppliers is a fixed copy, and/);
      assert.ok(problem.message.endsWith(last), problem.message);
      return true;
    });
});

// Reverts: every way followed from the sent table again (`node` and the column's own key) names
// Job and Days as well.
test("a sent copy whose own table was deleted for good is named for its totals only", async () => {
  // All it shows it holds itself, as plain values.
  const { shown } = holding("held", DAY).top;
  const sent = {
    ...COPY,
    storeId: "orders shown",
    linkStoreId: "first",
    shown: {
      ...shown,
      numbers: { storeId: "sums", types: { most: "number" }, asOf: DAY },
    },
  };
  const made = service(
    [],
    {},
    {
      "AS id FROM table_stores": [{ id: "first" }],
      ...SENT,
      "change_seq FROM table_stores": (log) =>
        log
          .at(-1)[1][0]
          .filter((one) => one !== "first")
          .map((one) => ({ id: one, change_seq: "1" })),
    },
    {
      parts: [
        {
          columns: [
            text("no"),
            { ...link("job", JOBS), label: "Job" },
            { ...lookup("days", "job", "days"), label: "Days" },
            TOTALS.at(-1),
          ],
          top: sent,
        },
      ],
    },
  );
  const [problem, ...others] = await refusedWith(made, show(JOBS, HOURS));
  assert.deepEqual(others, []);
  assert.equal(problem.code, "source-removed");
  assert.match(
    problem.message,
    /^sourceAnswers: The column Most is made from a fixed copy/,
  );
  assert.match(problem.message, /remove this column\.$/);
  assert.doesNotMatch(problem.message, /Job|Days/);
  assert.ok(!made.log.some(([sql]) => WRITTEN.test(sql)));
});

// A copy published again in between can name other tables by the time the columns are looked up.
// Reverts: without the words for no name it says "The column  is made from".
test("where no column can be told any more the refusal names none", async () => {
  const { top } = holding("held", DAY);
  const HELD = `e${id(3).slice(1)}`;
  top.shown.sources.get(JOBS).storeId = HELD;
  let asked = 0;
  const made = publishing(
    [],
    {},
    {
      parts: [{ columns: through("days"), top }],
      says: {
        "SELECT DISTINCT target_store_id AS id FROM table_links": () =>
          asked++ ? [] : [{ id: REGION }],
        "AS id FROM table_stores": [{ id: REGION }],
        "change_seq FROM table_stores": (log) =>
          log
            .at(-1)[1][0]
            .filter((one) => one !== REGION)
            .map((one) => ({ id: one, change_seq: "1" })),
      },
    },
  );
  const [problem] = await refusedWith(made, show(JOBS));
  assert.equal(problem.code, "source-removed");
  assert.equal(
    problem.message,
    "sourceAnswers: Some columns are made from a fixed copy, and the table it was copied from has been deleted for good. Nothing new of them can go to Public. Leave them out, or remove these columns.",
  );
});

/** The draft of a table and an older text of it, for the definitions it has beside the one read. */
const ELSEWHERE = id(6);
/**
 * Orders over `columns`, sent to Public. Jobs and Firms have `jobs` and `firms` as well, both as
 * they are read and as they are defined; `beside` are more definitions, by table: its columns, or
 * null for one that cannot be read.
 */
function wholeIn(columns, { jobs = [], firms = [], beside = {}, ...options }) {
  const own = [...TABLES[JOBS].columns, ...jobs];
  const theirs = [...TABLES[FIRMS].columns, ...firms];
  const defined = {
    [JOBS]: own,
    [FIRMS]: theirs,
    [HOURS]: TABLES[HOURS].columns,
    [ELSEWHERE]: Object.values(beside)[0],
  };
  const version = (of, document) => ({
    document_id: of,
    revision_id: id(8),
    revision_document_id: document,
  });
  return service(
    columns,
    { table: { ...TABLES[JOBS], columns: own } },
    {
      ...SENT,
      "WITH root AS": (log) => {
        const [of] = log.at(-1)[1];
        return [
          version(of, of),
          ...(Object.hasOwn(beside, of) ? [version(of, ELSEWHERE)] : []),
        ];
      },
    },
    {
      defined,
      others: { [FIRMS]: { table: { ...TABLES[FIRMS], columns: theirs } } },
      ...options,
    },
  );
}
const LARGEST = formula("best", "MAX(ALLROWS({days}))");
const labelled = (columns) =>
  columns.map((column) =>
    column.key === "shown" ? { ...column, label: "Top" } : column,
  );
async function notWhole(columns, given, sources = show(JOBS)) {
  const made = wholeIn(labelled(columns), given);
  const [problem, ...others] = await refusedWith(made, sources);
  assert.deepEqual(others, []);
  assert.equal(problem.code, WHOLE_VALUE);
  assert.ok(!made.log.some(([sql]) => WRITTEN.test(sql)));
  return problem.message;
}

// Reverts: without the check in `takeTable` each of them is published.
test("what a published table takes of others holds no single values out of a whole table", async () => {
  const message = await notWhole(through("best"), { jobs: [LARGEST] });
  assert.equal(
    message,
    "sourceAnswers: The column Top in Orders takes single values out of a whole table, so they would stay in Public after their row is deleted. Use a sum, an average or a count over all rows there instead, leave it out, or remove this column.",
  );
  const sum = (column, more = {}) => [
    text("no"),
    { ...total("shown", JOBS, "order", column), ...more },
  ];
  const top = formula("top", "MAX(ALLROWS({rate}))");
  const far = { jobs: [LARGEST, formula("far", "{best} + 1")] };
  const middle = { firms: [top], jobs: [lookup("seen", "firm", "top")] };
  for (const [said, columns, given] of [
    ["a total", sum("best"), { jobs: [LARGEST] }],
    [
      "the rows a total counts",
      sum("days", { where: { key: "best", is: "9" } }),
      { jobs: [LARGEST] },
    ],
    ["a column made from it", through("far"), far],
    ["a total of one made from it", sum("far"), far],
    ["a table further away", through("seen"), middle],
    ["a total of a table further away", sum("seen"), middle],
    [
      "a column that is only for us",
      through("best"),
      { jobs: [{ ...LARGEST, internal: true }] },
    ],
  ])
    assert.match(
      await notWhole(columns, given),
      /^sourceAnswers: The column Top in Orders takes [^J]*$/,
      said,
    );
  // Left out, nothing of it is copied.
  const out = wholeIn(through("best"), { jobs: [LARGEST] });
  await send(out, [{ source: JOBS, answer: "leave-out" }]);
  assert.equal(out.written().answers.sources[JOBS], "leave-out");
});

test("the name of a linked row is no single value out of a whole table either", async () => {
  const named = (written) => ({
    defined: { [JOBS]: [formula("name", written)] },
    jobs: [],
  });
  const columns = [text("no"), { ...link("job", JOBS), label: "Top" }];
  const made = (written) => {
    const table = { title: "Jobs", columns: [formula("name", written)] };
    return service(columns, { table }, SENT, named(written));
  };
  const [problem] = await refusedWith(made('MAX(ALLROWS("a"))'), show(JOBS));
  assert.equal(problem.code, WHOLE_VALUE);
  assert.match(problem.message, /The column Top in Orders/);
  await send(made("SUM(ALLROWS(1))"), show(JOBS));
});

// Reverts: with `asSent` gone the older text of Orders counts; with every formula asked from the
// sent table's own columns on, its own is refused.
test("a sum, an average, a count and the table's own formulas go to Public", async () => {
  const fine = ["SUM", "AVERAGE", "COUNT"].map((name) =>
    formula(name, `${name}(ALLROWS({days}))`),
  );
  for (const { key } of fine)
    await send(wholeIn(through(key), { jobs: fine }), show(JOBS));
  // Its own is worked out when somebody reads it: nothing of it is copied.
  const own = formula("own", "MAX(ALLROWS({shown}))");
  const made = wholeIn([...through("days"), own], {});
  await send(made, show(JOBS));
  const { shown } = made.written().stores.find(({ shown }) => shown?.columns);
  assert.deepEqual(
    shown.columns.map(({ key }) => key),
    ["no", "days"],
  );
  // Read back from another table it is copied like any other.
  const back = { jobs: [lookup("back", "order", "best")] };
  assert.match(
    await notWhole([...through("back"), number("days"), LARGEST], back),
    /The column Top in Orders/,
  );
  // The text in Public that this one replaces does not stand in its way.
  const older = { [ORDERS]: through("best") };
  const jobs = [LARGEST];
  await send(wholeIn(through("days"), { jobs, beside: older }), show(JOBS));
});

// Reverts: where the walk ends at a table with a version that cannot be read, as it did before, both
// go to Public. For a request from before the check see the next test.
test("a version of a table that cannot be read hides no such formula", async () => {
  await notWhole(through("best"), {
    jobs: [LARGEST],
    beside: { [JOBS]: null },
  });
  await notWhole(through("seen"), {
    firms: [formula("top", "MAX(ALLROWS({rate}))")],
    jobs: [lookup("seen", "firm", "top")],
    beside: { [FIRMS]: null },
  });
});

/** The approval of a request for Orders that kept `kept`, where the tables are `given`. */
const approving = (kept, given) => approvedIn(wholeIn([], given), kept);
async function approvedIn(made, kept) {
  const query = made.tx.query;
  made.tx.query = async (sql, values) => {
    if (sql.includes("p.submitted_revision_id"))
      return {
        rows: [
          { id: ORDERS, published_as: null, revision_id: "the text sent" },
        ],
      };
    if (sql.includes("WITH RECURSIVE places")) return { rows: [] };
    return query(sql, values);
  };
  await made.publishing.holdAll(made.tx, {
    proposalId: id(4),
    answers: kept,
    documents: [ORDERS],
  });
}

// Reverts: without `goneOriginals` in `holdAll` both are approved; with `removed.titles.now` as the
// title there the draft's new title is told, which the approver may not see.
test("a waiting request is not approved once the table behind its copy is gone for good", async () => {
  const orphans = [
    {
      id: id(8),
      title: "Renamed since",
      published_title: null,
      submitted_title: "Suppliers",
      kind: "copy",
      in_trash: false,
    },
  ];
  const refused = (kept, last) => {
    const made = wholeIn([], { orphans });
    return assert.rejects(approvedIn(made, kept), (error) => {
      const [problem] = error.storyProblems ?? [];
      assert.equal(problem?.code, "source-removed");
      assert.match(
        problem.message,
        /^Suppliers is a fixed copy, and the table/,
      );
      assert.doesNotMatch(problem.message, /Renamed/);
      assert.ok(problem.message.endsWith(last), problem.message);
      // Asked of this request alone, and once its stores are held.
      const at = made.log.findIndex(([sql]) =>
        sql.startsWith("SELECT DISTINCT ON (s.shown_in)"),
      );
      assert.deepEqual(made.log[at][1], [[], id(4), false]);
      const held = made.log.findIndex(([sql]) => /FOR NO KEY/.test(sql));
      assert.ok(held >= 0 && held < at);
      return true;
    });
  };
  await refused(
    { rows: "copy" },
    "Make a new table and send that one instead.",
  );
  // In a workbook it is named as it was when that was sent.
  await refused(
    {
      tables: {
        [ORDERS]: { title: "Tab", carries: true },
        [id(8)]: { title: "Suppliers", carries: true },
      },
      order: [ORDERS, id(8)],
    },
    "then send the workbook again.",
  );
});

// Reverts: without `wholeAtApproval` in `holdAll` all are approved; without what the request kept
// (`used`) somebody's draft stands in the way; without the way for none an old one is approved.
test("an approval asks again whether a copy holds single values out of a whole table", async () => {
  const sum = formula("best", "SUM(ALLROWS({days}))");
  const sent = wholeIn(labelled(through("best")), { jobs: [sum] });
  await send(sent, show(JOBS));
  const { answers } = sent.written();
  assert.deepEqual(
    answers.used.map(({ label, used }) => [
      label,
      used.map(({ column }) => column),
    ]),
    [
      ["job", ["no"]],
      ["Top", ["job", "best", "days"]],
    ],
  );
  const { used: _used, ...old } = answers;
  const approve = approving;
  const text_ = { texts: { "the text sent": labelled(through("best")) } };
  const refused = async (kept, given) => {
    let found;
    await assert.rejects(approve(kept, given), (error) => {
      found = error.storyProblems;
      return Boolean(found);
    });
    assert.deepEqual(
      found.map(({ code }) => code),
      [WHOLE_VALUE],
    );
    return found[0].message;
  };
  const words =
    /^The column Top takes single values .* This has to be sent again: use a sum/;
  for (const kept of [answers, old]) {
    await approve(kept, { jobs: [sum], ...text_ });
    assert.match(await refused(kept, { jobs: [LARGEST], ...text_ }), words);
  }
  // While a version of it is as it was, another one does not count. An old request kept no way to
  // tell which one it read, so there each counts.
  const draft = {
    jobs: [sum],
    beside: { [JOBS]: [...TABLES[JOBS].columns, LARGEST] },
    ...text_,
  };
  await approve(answers, draft);
  assert.match(await refused(old, draft), words);
  // Nor does a version that cannot be read hide it. Reverts: `tables` for `readable` in the walk.
  const unread = { jobs: [LARGEST], beside: { [JOBS]: null }, ...text_ };
  assert.match(await refused(old, unread), words);
  // Of a workbook, the table is named as well; left out, nothing is asked.
  const book = (entry) => ({
    tables: { [ORDERS]: { title: "Tab", ...entry } },
    order: [ORDERS],
  });
  assert.match(
    await refused(book(answers), { jobs: [LARGEST] }),
    /^The column Top in Tab takes/,
  );
  await approve(book({ ...old, sources: { [JOBS]: "leave-out" } }), {
    jobs: [LARGEST],
    ...text_,
  });
  await approve(book({ carries: true }), { jobs: [LARGEST] });
});

// Guards: a request from before the check has no graph, and nothing may ask one.
test("an old request is asked by the definitions alone, of a link's names and a total's condition too", async () => {
  const name = (written) => ({
    defined: { [JOBS]: [formula("name", written)] },
  });
  const counted = {
    ...total("shown", JOBS, "order", "days"),
    label: "Top",
    where: { key: "best", is: "9" },
  };
  const sum = formula("best", "SUM(ALLROWS({days}))");
  for (const [said, column, bad, good] of [
    [
      "a link",
      { ...link("job", JOBS), label: "Top" },
      name('MAX(ALLROWS("a"))'),
      name("SUM(ALLROWS(1))"),
    ],
    ["a total", counted, { jobs: [LARGEST] }, { jobs: [sum] }],
  ]) {
    const texts = { texts: { "the text sent": [text("no"), column] } };
    const old = { sources: { [JOBS]: "show" } };
    await assert.rejects(approving(old, { ...bad, ...texts }), (error) => {
      if (!error.storyProblems) throw error;
      const [problem, ...more] = error.storyProblems;
      assert.deepEqual(more, [], said);
      assert.equal(problem.code, WHOLE_VALUE, said);
      assert.match(problem.message, /^The column Top takes/, said);
      return true;
    });
    await approving(old, { ...good, ...texts });
  }
});

/** The place of Orders in Public. */
const PLACE = "d0000000-0000-4000-8000-000000000000";
/**
 * Orders are in Public with the columns `before`, Firms there look up their column y, by the
 * table `ref`, and the author's own Jobs look that up in Firms. Now Orders with the columns `sent`
 * are sent, which look it up in Jobs. With `held` Jobs are a fixed copy that holds this of Firms.
 */
function roundAbout({ before, sent, ref = ORDERS, held = null, old = false }) {
  const columns = [
    text("no"),
    number("days"),
    ...sent,
    link("job", JOBS),
    { ...lookup("shown", "job", "seen"), label: "Top" },
  ];
  const jobs = [...TABLES[JOBS].columns, lookup("seen", "firm", "y")];
  const firms = [text("name"), link("order", ref), lookup("y", "order", "y")];
  const inPublic = [text("no"), number("days"), ...before];
  const version = (of) => ({
    document_id: of,
    revision_id: id(8),
    revision_document_id: of,
  });
  const nothing = { sources: new Map(), numbers: null, leftOut: new Set() };
  const place = {
    documentId: PLACE,
    table: { title: "Orders", columns: inPublic },
    shown: nothing,
  };
  const orders = [ORDERS, PLACE];
  return service(
    columns,
    {
      table: { ...TABLES[JOBS], columns: jobs },
      ...(held
        ? { ...COPY, shown: { ...nothing, sources: new Map([[FIRMS, held]]) } }
        : {}),
    },
    {
      ...SENT,
      "WITH root AS": (log) => {
        const [of] = log.at(-1)[1];
        return (orders.includes(of) ? orders : [of]).map(version);
      },
    },
    {
      defined: {
        [ORDERS]: columns,
        [PLACE]: inPublic,
        [JOBS]: jobs,
        [FIRMS]: firms,
      },
      others: {
        [FIRMS]: {
          table: { title: "Firms", columns: firms },
          shown: nothing,
        },
        [ORDERS]: place,
        [PLACE]: place,
      },
      open: [FIRMS, PLACE],
      texts: { "the text sent": columns },
      ...(old ? {} : { aliases: [PLACE] }),
    },
  );
}
const ONCE = formula("y", "{z} * 1");
const over = (name, key = "y") => formula(key, `${name}(ALLROWS({days}))`);

// Revert: with `const sent = true;` in `scopeOf` the text sent is followed where the older one in
// Public is read.
test("a table that reads back its own older text in Public takes no single values out of it", async (t) => {
  const before = [over("MAX", "z"), ONCE];
  const held = {
    table: { title: "Firms", columns: [text("name"), number("y")] },
    storeId: "held",
    linkStoreId: "firms",
    asOf: DAY,
  };
  const fine = [over("SUM", "z"), ONCE];
  for (const [said, sent] of [
    ["another formula", [over("SUM")]],
    ["no such column any more", []],
  ])
    for (const given of [
      { ref: ORDERS },
      { ref: PLACE },
      // Values alone: each definition of today counts.
      { ref: ORDERS, held },
      { ref: PLACE, held },
    ]) {
      const by = given.ref === PLACE ? "its place" : "its draft";
      const at = `${said}, by ${by}${given.held ? ", out of a fixed copy" : ""}`;
      await t.test(`${at}: refused`, async () => {
        const made = roundAbout({ before, sent, ...given });
        const problems = await refusedWith(made, show(JOBS));
        assert.deepEqual(
          problems.map(({ code }) => code),
          [WHOLE_VALUE],
        );
        assert.match(problems[0].message, /The column Top in Orders takes/);
        assert.ok(!made.log.some(([sql]) => WRITTEN.test(sql)));
      });
      // With a sum there it goes to Public, and the approval knows of it.
      await t.test(`${at}: kept`, async () => {
        const good = roundAbout({ before: fine, sent, ...given });
        await send(good, show(JOBS));
        const { used } = good
          .written()
          .answers.used.find(({ label }) => label === "Top");
        assert.deepEqual(
          used.filter(({ column }) => column === "z"),
          [
            {
              documentId: given.held ? ORDERS : PLACE,
              column: "z",
              meaning: given.held ? digest([saidBy(fine[0])]) : saidBy(fine[0]),
            },
          ],
        );
      });
    }
  // A request from before the check kept nothing of this.
  const old = { sources: { [JOBS]: "show" } };
  const waiting = { sent: [over("SUM")], old: true };
  for (const [by, ref] of [
    ["its draft", ORDERS],
    ["its place", PLACE],
  ])
    await t.test(`a request from before the check, by ${by}`, async () => {
      await assert.rejects(
        approvedIn(roundAbout({ before, ref, ...waiting }), old),
        ({ storyProblems }) => storyProblems?.[0].code === WHOLE_VALUE,
      );
      await approvedIn(roundAbout({ before: fine, ref, ...waiting }), old);
    });
});
