// DG-593: what a request to Public says and offers about a table it shows that is itself only a
// fixed copy: the day of that copy, how much the copy holds, no column worked out from a table
// the copy does not hold, and no values of different days under one day. Against a database that only answers; the proof on PostgreSQL is
// scripts/integration/managed-table-publishing.test.mjs ("read from a fixed copy").
import assert from "node:assert/strict";
import test from "node:test";
import { createTableGraph } from "../../server/managed/table-links.mjs";
import {
  createTablePublishing,
  strays,
} from "../../server/managed/table-publishing.mjs";
import { TABLE_LIMIT_DEFAULTS } from "../../server/managed/table-rows.mjs";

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
      documentId === JOBS && jobs === null
        ? null
        : {
            documentId,
            table: TABLES[documentId],
            title: TABLES[documentId].title,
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
/** The workbook in Public. */
const BOOK = "b0000000-1111-4000-8000-000000000000";
/** Of the three rows that are named, how many a copy holds. */
const USED = { copy: 2, held: 2, later: 3 };
/** What a request writes, for `says`. */
const WRITES = {
  "INSERT INTO": [],
  "change_seq FROM table_stores": [{ id: "orders", change_seq: "1" }],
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
 * in `says` may be a function of the statements so far.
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
  } = {},
) {
  const log = [];
  const facts = (documentId) => ({
    id: documentId,
    owner_id: foreign.includes(documentId) ? id(6) : actor.id,
    title: TABLES[documentId]?.title ?? "Orders",
    head_revision_id: id(8),
    parent_document_id: null,
    saved_by: actor.id,
    // A copy moved out of Public is its author's own shared table, so it can be sent again.
    sendable: true,
    // As the database counts: a table that only has a copy has no store of its own.
    row_count: documentId === JOBS && !jobs?.copied ? COUNTS.jobs : 0,
    private_answers: false,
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
    [/in_trash/, () => [{ id: "copy", kind: "copy", created_at: DAY }]],
    [/^SELECT d\.id, d\.owner_id/, ([ids]) => ids.map(facts)],
    [/FROM documents WHERE published_as/, () => []],
    [
      /^SELECT title, publication_id/,
      ([of]) => (of === BOOK ? [{ title: "Book", publication_id: AGAIN }] : []),
    ],
    [/^SELECT o\.id, o\.version, a\.answers/, () => []],
    [
      /^SELECT o\.id FROM documents d JOIN documents o/,
      () => leaving.map((one) => ({ id: one })),
    ],
    [/^WITH RECURSIVE up/, () => [{ personal: false, shared: false }]],
    [/^SELECT count\(\*\)::int AS n FROM table_rows/, () => [{ n: 0 }]],
    [/^SELECT row_count::int AS n/, ([of]) => [{ n: COUNTS[of] }]],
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
      texts[revision] === null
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
    liveGraph: async (_tx, _actor, _state, of, _storeId, held) =>
      read(
        of.table.columns,
        jobs,
        tables.get(of.d.id)?.top ??
          (held ? { copied: true, asOf: store.asOf, shown: held } : {}),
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
  const { whileOpen: _whileOpen, ...kept } = entry;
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
