// DG-590 (slice 590-B1): what server/managed/form-answers.mjs refuses, what it hands the row
// store and what it lets the person who answers hear, against a database that only records. The
// proof on PostgreSQL is scripts/integration/managed-form-answers.test.mjs.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import {
  answerTotals,
  changeAnswer,
  lockAnswerStore,
  ownAnswers,
  sendAnswer,
} from "../../server/managed/form-answers.mjs";
import {
  TABLE_LIMIT_DEFAULTS,
  TableRowsError,
  addRows,
  answerIds,
  answerPage,
  answerStores,
  countErasure,
  deleteRows,
  eraseRows,
  restoreRows,
  setRows,
} from "../../server/managed/table-rows.mjs";
import { StoreError, storeError } from "../../server/managed/store-errors.mjs";
import { rowsCause } from "../../server/managed/table-row-services.mjs";

const id = (tail) => `00000000-0000-4000-8000-0000000000${tail}`;
const STORE = id("a1");
const TARGET = id("a2");
const ROW = id("b1");
const ME = id("c1");
const FORM = id("f1");
const ACME = id("91");
const guard = {
  actorId: ME,
  epoch: 1,
  credential: { kind: "session", id: id("d1"), version: 1 },
};
const DAY = "2027-01-15";
const TABLE = {
  columns: [
    { key: "wish", label: "Wish", type: "text" },
    { key: "size", label: "Size", type: "choice", options: ["S", "M", "New"] },
    { key: "count", label: "Count", type: "number" },
    { key: "due", label: "Due", type: "date" },
    { key: "veg", label: "Veg", type: "check" },
    { key: "firm", label: "Firm", type: "link", table: "ws/x", many: true },
    { key: "place", label: "Place", type: "link", table: "ws/x" },
    { key: "secret", label: "Secret", type: "text" },
    {
      key: "status",
      label: "Status",
      type: "choice",
      options: ["Open", "Won"],
    },
    { key: "sum", label: "Sum", type: "formula", formula: "{count} * 2" },
  ],
};
const QUESTIONS = [
  { key: "wish", label: "Wish", type: "text", required: true },
  {
    key: "size",
    label: "Size",
    type: "choice",
    options: ["S", "M", "L"],
    required: false,
  },
  { key: "count", label: "Count", type: "number", required: false },
  { key: "due", label: "Due", type: "date", required: false },
  { key: "veg", label: "Veg", type: "check", required: false },
  {
    key: "firm",
    label: "Firm",
    type: "link",
    names: "typed",
    many: true,
    required: false,
  },
  {
    key: "place",
    label: "Place",
    type: "link",
    names: "fixed",
    required: false,
  },
  { key: "gone", label: "Gone", type: "text", required: true },
];
const publish = (form = {}, more = {}) => ({
  formId: FORM,
  form: { form: 1, questions: QUESTIONS.map((q) => q.key), ...form },
  questions: QUESTIONS,
  fixedNames: { place: [{ id: ACME, name: "Hall" }] },
  closed: false,
  ...more,
});
const LINKS = {
  firm: { targetStoreId: TARGET, nameColumn: { key: "name", type: "text" } },
  place: { targetStoreId: TARGET, nameColumn: { key: "name", type: "text" } },
};
const passes = {
  admitted: 1,
  applied: 1,
  passed: 1,
  seq: 7,
  chk: { answered: 0 },
  written: [{ id: ROW, version: 1, position: "1" }],
};

/** A transaction that records; `on` gives the rows per kind of statement. */
function recorder(on = {}) {
  const sent = [];
  const kinds = [
    ["write", /^WITH g AS/],
    ["lock", /^SELECT document_id FROM table_stores/],
    ["own", /^SELECT r\.id, r\.version/],
    ["names", /^WITH q AS/],
    ["totals", /^WITH a AS/],
  ];
  return {
    sent,
    of: (kind) => sent.filter((s) => s.kind === kind),
    query: async (text, values) => {
      const kind = kinds.find(([, at]) => at.test(text))?.[0];
      assert.ok(kind, text.slice(0, 80));
      sent.push({ kind, text, values });
      const rows =
        on[kind] ??
        {
          write: [passes],
          lock: [{ document_id: id("e1") }],
          own: [],
          names: [],
          totals: [{ people: 0, answered: false, counts: null }],
        }[kind];
      return { rows: typeof rows === "function" ? rows(sent.length) : rows };
    },
  };
}
const send = (tx, answers, more = {}) =>
  sendAnswer(tx, {
    guard,
    published: publish(),
    storeId: STORE,
    table: TABLE,
    links: LINKS,
    answers,
    tablePublic: false,
    day: DAY,
    ...more,
  });
const change = (tx, answers, more = {}) =>
  changeAnswer(tx, {
    guard,
    published: publish(),
    storeId: STORE,
    table: TABLE,
    links: LINKS,
    answerId: ROW,
    answers,
    day: DAY,
    ...more,
  });
/** The error's code and details, whole: nothing more may leave. */
const says =
  (code, details = {}) =>
  (error) => {
    assert.ok(error instanceof TableRowsError, String(error?.stack));
    assert.deepEqual([error.code, error.details], [code, details]);
    return true;
  };
/** The one row a write was given. */
const rowOf = ({ values }) =>
  values
    .filter((v) => typeof v === "string" && v.startsWith('[{"id"'))
    .map((v) => JSON.parse(v)[0])[0];

test("only a question of the form that the table can still take is accepted", async () => {
  // Not asked, not there any more, worked out, never there, a key every object has.
  for (const key of [
    "secret",
    "status",
    "gone",
    "sum",
    "nothing",
    "constructor",
  ]) {
    const tx = recorder();
    await assert.rejects(
      send(tx, { wish: "a", [key]: "x" }),
      says("invalid-input", { reason: "not-asked", key }),
    );
    assert.equal(tx.sent.length, 0);
  }
  // A column that became another type is no question any more either.
  await assert.rejects(
    send(
      recorder(),
      { wish: "a", count: 1 },
      {
        table: {
          columns: TABLE.columns.map((c) =>
            c.key === "count" ? { ...c, type: "text" } : c,
          ),
        },
      },
    ),
    says("invalid-input", { reason: "not-asked", key: "count" }),
  );
});

test("a value that does not fit is refused with the question, before any statement", async () => {
  const long = "x".repeat(TABLE_LIMIT_DEFAULTS.charactersPerCell + 1);
  for (const [key, value, reason] of [
    ["count", "about 12", "does-not-fit"],
    ["count", true, "does-not-fit"],
    ["count", Infinity, "does-not-fit"],
    ["due", "2027-02-30", "does-not-fit"],
    ["veg", "yes", "does-not-fit"],
    ["wish", 5, "does-not-fit"],
    ["wish", { v: "x", bad: true }, "does-not-fit"],
    ["wish", "a\u0000b", "does-not-fit"],
    ["wish", "a\ud800", "does-not-fit"],
    ["wish", long, "too-long"],
    ["firm", [long], "too-long"],
    ["firm", [{ id: ACME }], "does-not-fit"],
    ["firm", Array(201).fill("x"), "too-many"],
    ["place", ["Hall", "Hall"], "too-many"],
    ["place", "Cellar", "not-a-name"],
    // Asked, but no choice of the table now; a choice now, but never asked. The same words.
    ["size", "L", "does-not-fit"],
    ["size", "New", "does-not-fit"],
  ]) {
    const tx = recorder();
    await assert.rejects(
      send(tx, { wish: "a", [key]: value }),
      says("invalid-input", { reason, key }),
      `${key} ${String(value).slice(0, 20)}`,
    );
    assert.equal(tx.sent.length, 0);
  }
});

test("a required question must be answered; one the table lost is not demanded", async () => {
  for (const answers of [{}, { wish: "  " }, { wish: null, count: 1 }])
    await assert.rejects(
      send(recorder(), answers),
      says("invalid-input", { reason: "required", key: "wish" }),
    );
  // `gone` is required too, but its column is deleted.
  await send(recorder(), { wish: "a" });
  // An unticked box is an answer.
  const published = publish(
    {},
    {
      questions: QUESTIONS.map((q) => ({ ...q, required: q.key === "veg" })),
    },
  );
  await send(recorder(), { veg: false }, { published });
  await assert.rejects(
    send(
      recorder(),
      {},
      {
        published: publish(
          {},
          {
            questions: QUESTIONS.map((q) => ({ ...q, required: false })),
          },
        ),
      },
    ),
    says("invalid-input", { reason: "required" }),
  );
});

test("an answer too large for a row is refused, naming its largest question", async () => {
  const limits = { ...TABLE_LIMIT_DEFAULTS, bytesPerRow: 200 };
  const tx = recorder();
  await assert.rejects(
    send(tx, { wish: "a".repeat(250), count: 1 }, { limits }),
    says("invalid-input", { reason: "too-long", key: "wish" }),
  );
  assert.equal(tx.sent.length, 0);
});

test("a closed form takes no answer and no change", async () => {
  for (const published of [
    publish({ closes: "2027-01-14" }),
    publish({}, { closed: true }),
    // Not known to be open: closed.
    publish({}, { closed: undefined }),
  ])
    for (const run of [send, change]) {
      const tx = recorder();
      await assert.rejects(
        run(tx, { wish: "a" }, { published }),
        says("form-closed"),
      );
      assert.equal(tx.sent.length, 0);
    }
  // The last day still counts.
  await send(
    recorder(),
    { wish: "a" },
    { published: publish({ closes: DAY }) },
  );
});

test("an answer is private unless the caller says exactly that the table is public", async () => {
  for (const tablePublic of [undefined, null, 0, "false", 1])
    await assert.rejects(
      send(recorder(), { wish: "a" }, { tablePublic }),
      TypeError,
    );
  const flags = async (more) => {
    const tx = recorder();
    await send(tx, { wish: "a" }, more);
    const [{ text, values }] = tx.of("write");
    const bound = (at) => values[Number(at.exec(text)[1]) - 1];
    const w =
      /created_by, updated_by, via_form, private_answer\) SELECT .*?nw\.cells, (CASE .*? END), (CASE .*? END), \$(\d+)::uuid, \$(\d+)::boolean FROM/.exec(
        text,
      );
    assert.ok(w, text);
    const [form, priv] = w.slice(3).map((n) => values[Number(n) - 1]);
    // Whom the row, the change and the entry name, with this answer's values.
    const named = (sql) => {
      const c =
        /^CASE WHEN \$(\d+)::boolean THEN \$(\d+)::uuid ELSE \$(\d+)::uuid END$/.exec(
          sql,
        );
      assert.ok(c, sql);
      const [hides, then, other] = c.slice(1).map((n) => values[Number(n) - 1]);
      return hides ? then : other;
    };
    const change =
      /before, after\) SELECT .*?nw\.id, (CASE .*? END), \$\d+, NULL/.exec(
        text,
      );
    return {
      form,
      priv,
      names: [w[1], w[2], change[1]].map(named),
      respondent: bound(
        /INSERT INTO form_answers\(.*?\) SELECT .*?nw\.id, \$\d+::uuid, \$(\d+)::uuid/,
      ),
      once: bound(/count\(\*\) FROM form_answers fe WHERE \$(\d+)::boolean/),
      via: values.includes("form"),
    };
  };
  assert.deepEqual(await flags({}), {
    form: FORM,
    priv: true,
    names: [ME, ME, ME],
    respondent: ME,
    once: true,
    via: true,
  });
  assert.deepEqual(
    await flags({
      tablePublic: true,
      published: publish({ hideNames: true, once: false }),
      hiddenNames: true,
    }),
    {
      form: FORM,
      priv: false,
      names: [FORM, FORM, FORM],
      respondent: ME,
      once: false,
      via: true,
    },
  );
});

test("a form that hides names takes no answer unless the caller says exactly so", async () => {
  const published = publish({ hideNames: true });
  for (const more of [
    {},
    { hiddenNames: false },
    { hiddenNames: 1 },
    { hiddenNames: "true" },
  ]) {
    const tx = recorder();
    await assert.rejects(
      send(tx, { wish: "a" }, { published, ...more }),
      says("hidden-names-unavailable"),
    );
    assert.equal(tx.sent.length, 0);
  }
  const tx = recorder();
  await send(tx, { wish: "a" }, { published, hiddenNames: true });
  assert.equal(tx.of("write").length, 1);
});

/** The SQL that asks `form_answers` whether the person bound as `$n` sent the row `at`. */
const entryOf = (at, n = "\\d+") =>
  new RegExp(
    `EXISTS \\(SELECT 1 FROM form_answers fe WHERE fe\\.store_id=\\S+ AND fe\\.row_id=${at} AND fe\\.respondent=\\$(${n})::uuid\\)`,
  );

test("a write only its own person can make keeps a hidden name hidden", async () => {
  const columns = [{ key: "wish", type: "text" }];
  const rows = [{ id: ROW, version: 1, cells: { wish: "b" } }];
  const common = { storeId: STORE, guard, via: "browser" };
  const sent = async (run, more) => {
    const tx = recorder();
    await run(tx, { ...common, ...more });
    return tx.sent[0].text;
  };
  const answer = { formId: FORM, padding: 0 };
  const author =
    /CASE WHEN r\.via_form IS NOT NULL AND r\.created_by=r\.via_form THEN r\.via_form ELSE \$2::uuid END AS author/;
  for (const text of [
    await sent(setRows, { columns, rows, via: "form", answer }),
    await sent(setRows, { columns, rows, ownOnly: true }),
  ]) {
    assert.match(text, author);
    assert.match(text, /updated_by=nw\.author,/);
    assert.match(text, /nw\.id, nw\.author, \$\d+, COALESCE/);
  }
  const gone = [{ id: ROW }];
  const deleted = await sent(deleteRows, { rows: gone, ownOnly: true });
  assert.match(deleted, author);
  assert.match(deleted, /nw\.id, nw\.author, \$\d+, nw\.cells/);
  // Whoever may change every row leaves their own name: it says nothing.
  assert.match(
    await sent(setRows, { columns, rows }),
    /updated_by=\$2::uuid,[^]*nw\.id, \$2::uuid, \$\d+, COALESCE/,
  );
  assert.match(
    await sent(deleteRows, { rows: gone }),
    /nw\.id, \$2::uuid, \$\d+, nw\.cells/,
  );
});

test("own rows, my answers and an erase find an answer by its entry", async () => {
  const guarded = { storeId: STORE, guard, rows: [{ id: ROW }] };
  const sent = async (run, more) => {
    const calls = [];
    const db = {
      query: async (text, values) => {
        calls.push({ text, values });
        return { rows: [{ ...passes, chk: {}, erased: 1, deleted: 1 }] };
      },
    };
    await run(db, more);
    return calls[0];
  };
  const own = { ...guarded, ownOnly: true };
  const cells = { wish: "b" };
  const set = {
    ...own,
    columns: [{ key: "wish", type: "text" }],
    rows: [{ id: ROW, version: 1, cells }],
    via: "browser",
  };
  for (const [run, more, at] of [
    [setRows, set, "l\\.id"],
    [deleteRows, { ...own, via: "browser" }, "l\\.id"],
    [countErasure, own, "i\\.id"],
    [eraseRows, { ...own, enabled: true }, "i\\.id"],
  ]) {
    const { text } = await sent(run, more);
    assert.match(text, /created_by(=| IS DISTINCT FROM )\$2::uuid/, run.name);
    assert.match(text, entryOf(at, "2"), run.name);
  }
  // The erase of one person's answers: that person, not the one who erases.
  const whose = id("c2");
  for (const run of [countErasure, eraseRows]) {
    const { text, values } = await sent(run, {
      ...guarded,
      enabled: true,
      answersOf: whose,
    });
    const at = entryOf("i\\.id").exec(text);
    assert.ok(at, run.name);
    assert.equal(values[Number(at[1]) - 1], whose, run.name);
  }
  const person = { subjectId: whose, storeIds: [STORE], limit: 5 };
  for (const [run, more] of [
    [answerStores, { tenantId: id("e2"), subjectId: whose }],
    [answerPage, person],
    [answerIds, person],
  ]) {
    const calls = [];
    const db = {
      query: async (text, values) => (
        calls.push({ text, values }),
        { rows: [] }
      ),
    };
    await run(db, more);
    const [{ text, values }] = calls;
    assert.match(
      text,
      /false AS gone FROM public\.table_rows x\s+WHERE x\.created_by=\$2::uuid AND x\.via_form IS NOT NULL\s+UNION SELECT fe\.store_id, fe\.row_id, fe\.gone_at IS NOT NULL FROM public\.form_answers fe\s+WHERE fe\.respondent=\$2::uuid/,
      run.name,
    );
    assert.equal(values[1], whose);
    // The person's list shows living answers; an erase takes the deleted too.
    if (run === answerPage) assert.match(text, /AND NOT o\.gone/);
    if (run === answerIds) assert.doesNotMatch(text, /NOT \w+\.gone/);
    if (run === answerStores) {
      assert.match(text, /WHERE \$4::boolean OR NOT r\.gone/);
      assert.equal(values[3], false);
    }
  }
  // A person's own answers of a form: by the entry alone, never by the row's author.
  const tx = recorder();
  await ownAnswers(tx, {
    published: publish(),
    storeId: STORE,
    table: TABLE,
    respondentId: ME,
  });
  assert.match(
    tx.sent[0].text,
    /e\.form_id=\$2::uuid AND e\.respondent=\$3::uuid/,
  );
  assert.doesNotMatch(tx.sent[0].text, /created_by/);
});

/** Migration 179, and one function of it. */
const MIGRATION = readFileSync(
  new URL(
    "../../server/managed/migrations/179-form-answers.sql",
    import.meta.url,
  ),
  "utf8",
);
const bodyOf = (name) =>
  new RegExp(`FUNCTION public\\.${name}\\([^]*?\\nEND \\$\\$;`).exec(
    MIGRATION,
  )?.[0] ?? assert.fail(name);

test("a deleted answer counts for nothing but an erase and an undelete", async () => {
  const add = recorder();
  await send(add, { wish: "a" });
  const [{ text }] = add.of("write");
  // PostgreSQL takes the index only for a clause that has its whole condition.
  const index =
    /CREATE UNIQUE INDEX form_answers_once [^;]*?WHERE ([^;]+);/.exec(
      MIGRATION,
    )[1];
  assert.equal(index, "once AND gone_at IS NULL");
  assert.ok(
    text.includes(
      `ON CONFLICT (form_id, respondent) WHERE ${index} DO NOTHING`,
    ),
    text,
  );
  assert.match(
    text,
    /FROM form_answers fe WHERE [^)]*AND fe\.gone_at IS NULL\)::int AS answered/,
  );
  const common = {
    published: publish({ after: "totals" }),
    storeId: STORE,
    table: TABLE,
    respondentId: ME,
    day: DAY,
  };
  const own = recorder();
  await ownAnswers(own, common);
  assert.match(own.of("own")[0].text, /AND e\.gone_at IS NULL/);
  const totals = recorder();
  await answerTotals(totals, common);
  assert.match(totals.of("totals")[0].text, /AND e\.gone_at IS NULL\)/);
});

test("a row id a caller names is refused when it is an answer's", async () => {
  const columns = [{ key: "wish", type: "text" }];
  const given = {
    storeId: STORE,
    guard,
    columns,
    via: "browser",
    rows: [{ id: ROW, cells: { wish: "a" } }],
  };
  const tx = recorder({
    write: [{ admitted: 1, applied: 0, chk: { taken_ids: 1 } }],
  });
  await assert.rejects(
    addRows(tx, given),
    says("invalid-input", { reason: "row id" }),
  );
  const [{ text }] = tx.sent;
  // Any entry of the store, marked or not, and in the statement that would write.
  assert.match(
    text,
    /FROM form_answers fe WHERE fe\.store_id=\S+ AND fe\.row_id IN \(SELECT id FROM inp\)\)::int AS taken_ids/,
  );
  assert.match(text, /go AS \(SELECT \* FROM chk WHERE taken_ids=0 AND /);
});

test("an answer comes back as the answer it was, never as the restorer's", async () => {
  const sent = async (more = {}) => {
    const tx = recorder();
    await restoreRows(tx, {
      storeId: STORE,
      guard,
      columns: [{ key: "wish", type: "text" }],
      rows: [{ id: ROW, position: "1", cells: { wish: "a" }, createdBy: null }],
      via: "browser",
      ...more,
    });
    return tx.sent[0].text;
  };
  const text = await sent();
  // Its form is its marked entry's, and stands in where no creator is known.
  assert.match(
    text,
    /COALESCE\(x\.created_by, fe\.form_id, \$2::uuid\) AS created_by, fe\.form_id/,
  );
  assert.match(
    text,
    /LEFT JOIN form_answers fe ON fe\.store_id=\S+ AND fe\.row_id=x\.id AND fe\.gone_at IS NOT NULL/,
  );
  assert.match(
    text,
    /updated_by, via_form, private_answer\) SELECT [^)]*inp\.created_by, \$2::uuid, inp\.form_id, inp\.private FROM inp, go/,
  );
  // Private again when its own delete says it was, and when nothing says so any more: a delete
  // that is gone must not open an answer (590-B2). Its change carries the mark.
  assert.match(
    text,
    /COALESCE\(\(SELECT h\.before \? '@private' FROM table_row_changes h WHERE h\.store_id=\S+ AND h\.row_id=x\.id AND h\.before IS NOT NULL AND h\.after IS NULL ORDER BY h\.seq DESC LIMIT 1\), fe\.form_id IS NOT NULL\) AS private/,
  );
  assert.match(
    text,
    /c AS \(INSERT INTO table_row_changes[^]*?CASE WHEN inp\.private THEN [^]*?'@private'[^]*? FROM inp, go RETURNING seq/,
  );
  // Bringing back only one's own rows would say whose a hidden name is.
  const author =
    "CASE WHEN inp.created_by=inp.form_id THEN inp.form_id ELSE $2::uuid END";
  const own = await sent({ ownOnly: true });
  assert.equal(own.split(author).length - 1, 2);
  assert.equal(text.includes(author), false);
  await assert.rejects(
    sent({ ownOnly: 1 }),
    says("invalid-input", { reason: "ownOnly" }),
  );
});

test("the row starts with the first status, and only the row store's keys are set", async () => {
  const tx = recorder();
  const out = await send(tx, { wish: "Tea", count: "12", veg: true });
  const row = rowOf(tx.of("write")[0]);
  assert.deepEqual(row.cells, {
    status: "Open",
    wish: "Tea",
    count: 12,
    veg: true,
  });
  assert.deepEqual(out, { answer: { id: row.id }, seq: 7 });
});

test("a typed name is linked when exactly one row has it, and nobody is told", async () => {
  const names = [
    { k: "acme", id: ACME, name: "Acme" },
    { k: "twin", id: id("92"), name: "Twin" },
    { k: "twin", id: id("93"), name: "twin" },
  ];
  const tx = recorder({ names });
  const firm = [" ACME ", "Nobody", "Twin", "acme"];
  const known = await send(tx, { wish: "a", firm });
  const cells = rowOf(tx.of("write")[0]).cells;
  assert.deepEqual(cells.firm, [
    { id: ACME, t: " ACME " },
    { t: "Nobody" },
    { t: "Twin" },
    // The same row twice in one cell is the row store's refusal; here it stays words.
    { t: "acme" },
  ]);
  const unknown = await send(recorder(), { wish: "a", firm });
  assert.deepEqual(Object.keys(known), Object.keys(unknown));
  assert.deepEqual(Object.keys(known.answer), ["id"]);
  // What the row's size counts is the same with and without the links.
  const measured = async (tx2) => {
    await send(tx2, { wish: "a", firm });
    const [{ text, values }] = tx2.of("write");
    const pad =
      values[Number(/FROM nw\) \+ \$(\d+)::int AS widest/.exec(text)[1]) - 1];
    // Bytes as PostgreSQL writes them: a space after each colon and comma.
    const size = (v) =>
      JSON.stringify(v).length +
      (JSON.stringify(v).match(/":|,(?=["{])/g) ?? []).length;
    return size(rowOf(tx2.of("write")[0]).cells) + pad;
  };
  assert.equal(await measured(recorder({ names })), await measured(recorder()));
  // Read back: the person's own words, the same either way.
  const read = async (cell) =>
    ownAnswers(
      recorder({
        own: [
          {
            id: ROW,
            version: 3,
            at: "2027-01-15",
            cells: { wish: "a", firm: cell },
          },
        ],
      }),
      { published: publish(), storeId: STORE, table: TABLE, respondentId: ME },
    );
  const back = await read(cells.firm);
  assert.deepEqual(back, await read(firm.map((t) => ({ t }))));
  assert.deepEqual(back.answers[0].answers.firm, firm);
  assert.doesNotMatch(JSON.stringify(back), new RegExp(`${ACME}|version`));
});

test("a published name is linked; a row deleted since leaves the name, silently", async () => {
  const tx = recorder();
  await send(tx, { wish: "a", place: "Hall" });
  assert.equal(tx.of("names").length, 0);
  assert.deepEqual(rowOf(tx.of("write")[0]).cells.place, [
    { id: ACME, t: "Hall" },
  ]);
  let tries = 0;
  const lost = recorder({
    write: () =>
      ++tries === 1
        ? [
            {
              admitted: 1,
              applied: 0,
              passed: 0,
              chk: { answered: 0 },
              lost: [{ rowId: ROW, key: "place", link: ACME }],
            },
          ]
        : [passes],
  });
  const out = await send(lost, { wish: "a", place: "Hall" });
  assert.deepEqual(Object.keys(out), ["answer", "seq"]);
  const writes = lost.of("write").map((w) => rowOf(w).cells.place);
  assert.deepEqual(writes, [[{ id: ACME, t: "Hall" }], [{ t: "Hall" }]]);
  // Two published rows of one name: which one is not guessed.
  const twice = recorder();
  await send(
    twice,
    { wish: "a", place: "Hall" },
    {
      published: publish(
        {},
        {
          fixedNames: {
            place: [
              { id: ACME, name: "Hall" },
              { id: id("92"), name: "Hall" },
            ],
          },
        },
      ),
    },
  );
  assert.deepEqual(rowOf(twice.of("write")[0]).cells.place, [{ t: "Hall" }]);
});

test("what the row store refuses reaches the person without the table's facts", async () => {
  const refused = { admitted: 1, applied: 0, passed: 0 };
  const chk = {
    answered: 0,
    widest: 1,
    row_count: 0,
    bytes_after: 1,
    workspace_rows: 0,
  };
  for (const [row, code] of [
    [{ ...refused, chk: { ...chk, answered: 1 } }, "already-answered"],
    // Two at once: every check passed, the unique index let the other one in.
    [{ ...refused, passed: 1, chk }, "already-answered"],
    [
      { ...refused, chk: { ...chk, row_count: 1_000_000 } },
      "capacity-exceeded",
    ],
    [
      { ...refused, chk: { ...chk, workspace_rows: 10_000_000 } },
      "capacity-exceeded",
    ],
    [{ admitted: 0, table_ok: false }, "form-closed"],
  ])
    await assert.rejects(
      send(recorder({ write: [row] }), { wish: "a" }),
      says(code),
    );
  await assert.rejects(
    lockAnswerStore(recorder({ lock: [] }), { storeId: STORE }),
    says("form-closed"),
  );
});

// The store maps whatever its transaction throws: a caller that does not
// unwrap with rowsCause would answer every refusal 503.
test("a refusal that went through the store's mapping is itself again after rowsCause", async () => {
  const mapped = async (run) => {
    try {
      return await run();
    } catch (error) {
      throw storeError(error);
    }
  };
  const row = { admitted: 1, applied: 0, passed: 0, chk: { answered: 1 } };
  for (const [tx, answers, code] of [
    [recorder({ write: [row] }), { wish: "a" }, "already-answered"],
    [
      recorder({ write: [{ admitted: 0, table_ok: false }] }),
      { wish: "a" },
      "form-closed",
    ],
  ])
    await assert.rejects(
      mapped(() => send(tx, answers)),
      (error) => {
        assert.ok(error instanceof StoreError);
        assert.equal(error.code, "store-unavailable");
        assert.ok(says(code)(rowsCause(error)));
        return true;
      },
    );
});

test("an answer that is not one's own, unknown or malformed answers alike", async () => {
  for (const answerId of [ROW, id("99"), "no-id", null, undefined])
    await assert.rejects(
      change(recorder(), { wish: "b" }, { answerId }),
      says("not-own-answer"),
    );
  // Should the row go between the read and the write: the same, without its cells.
  const clash = { id: ROW, found: false, version: null, cells: null };
  const own = [{ id: ROW, version: 1, at: "", cells: { wish: "a" } }];
  await assert.rejects(
    change(
      recorder({
        own,
        write: [{ admitted: 1, applied: 0, chk: {}, clashes: [clash] }],
      }),
      { wish: "b" },
    ),
    says("not-own-answer"),
  );
});

test("a change writes what differs, keeps a name picked at the table, and marks its row", async () => {
  const picked = [{ id: ACME, t: "Acme (from the table)", p: true }];
  const own = [
    {
      id: ROW,
      version: 4,
      at: "",
      cells: { wish: "a", count: 2, firm: picked, place: [{ t: "Hall" }] },
    },
  ];
  const tx = recorder({ own });
  const out = await change(tx, { wish: "b", place: "Hall" });
  assert.deepEqual(
    tx.sent.map((s) => s.kind),
    ["lock", "own", "write"],
  );
  const { text, values } = tx.of("write")[0];
  const row = rowOf({ values });
  assert.deepEqual(
    [row.version, row.cells, row.clear],
    [4, { wish: "b" }, ["count"]],
  );
  // The name left as it is has no link, so it counts like one that has.
  assert.equal(
    values[Number(/FROM nw\) \+ \$(\d+)::int AS widest/.exec(text)[1]) - 1],
    46,
  );
  assert.match(
    text,
    /r\.via_form=\$\d+::uuid AND EXISTS \(SELECT 1 FROM form_answers fe WHERE fe\.store_id=r\.store_id AND fe\.row_id=r\.id AND fe\.respondent=\$2::uuid\) AND EXISTS/,
  );
  assert.equal(
    text.match(
      /CASE WHEN nw\.private THEN jsonb_build_object\('@private', true\)/g,
    ).length,
    2,
  );
  assert.deepEqual(out, { answer: { id: ROW }, seq: 7 });
  // Nothing different: nothing written. A required answer cannot be emptied.
  const still = recorder({ own });
  assert.equal(
    (await change(still, { wish: "a", count: 2, place: "Hall" })).seq,
    null,
  );
  assert.equal(still.of("write").length, 0);
  await assert.rejects(
    change(recorder({ own }), { count: 2 }),
    says("invalid-input", { reason: "required", key: "wish" }),
  );
  // The picked name itself is not the person's own words.
  const read = await ownAnswers(recorder({ own }), {
    published: publish(),
    storeId: STORE,
    table: TABLE,
    respondentId: ME,
  });
  assert.equal(read.answers[0].answers.firm, null);
});

/** `TABLE` with other choices of "size" than the form was published with. */
const sized = (options) => ({
  columns: TABLE.columns.map((c) => (c.key === "size" ? { ...c, options } : c)),
});
const RENAMED = sized(["S", "M", "Large", "New"]);
/** One own answer with these cells, as the database gives it. */
const mine = (cells) => ({ own: [{ id: ROW, version: 4, at: "", cells }] });
/** The person's answer as `ownAnswers` gives it. */
const readBack = async (cells, table) =>
  (
    await ownAnswers(recorder(mine(cells)), {
      published: publish(),
      storeId: STORE,
      table,
      respondentId: ME,
    })
  ).answers[0].answers;

for (const [name, table, cells, reads] of [
  // A public table's rename rewrites the answer's cell, a private answer's not.
  ["a renamed choice, public", RENAMED, { size: "Large" }, "Large"],
  ["a renamed choice, private", RENAMED, { size: "L" }, "L"],
  ["a removed choice", sized(["S", "M"]), { size: "L" }, "L"],
  ["a choice never asked", TABLE, { size: "New" }, "New"],
  [
    "a name outside the list",
    TABLE,
    { place: [{ id: id("94"), t: "Cellar" }] },
    ["Cellar"],
  ],
  ["a value marked as not fitting", TABLE, { due: { v: "soon" } }, "soon"],
])
  test(`${name}: sent back as read, it does not stop another question's change`, async () => {
    const own = { wish: "a", ...cells };
    const [key] = Object.keys(cells);
    const answers = await readBack(own, table);
    assert.deepEqual(answers[key], reads);
    const tx = recorder(mine(own));
    const out = await change(tx, { ...answers, wish: "b" }, { table });
    assert.deepEqual(out, { answer: { id: ROW }, seq: 7 });
    assert.equal(tx.of("write").length, 1);
    const row = rowOf(tx.of("write")[0]);
    assert.deepEqual([row.cells, row.clear ?? []], [{ wish: "b" }, []]);
    // Nothing else changed: nothing is written.
    const still = recorder(mine(own));
    assert.equal((await change(still, answers, { table })).seq, null);
    assert.equal(still.of("write").length, 0);
  });

test("a value that was really changed is checked, whatever is kept beside it", async () => {
  const own = {
    wish: "a",
    size: "Large",
    place: [{ t: "Cellar" }],
  };
  const answers = await readBack(own, RENAMED);
  for (const [key, value, reason] of [
    ["place", "Attic", "not-a-name"],
    ["place", ["Cellar", "Hall"], "too-many"],
    ["count", "about 12", "does-not-fit"],
    ["veg", "yes", "does-not-fit"],
    ["wish", "a\u0000", "does-not-fit"],
    ["wish", " ", "required"],
  ]) {
    const tx = recorder(mine(own));
    await assert.rejects(
      change(tx, { ...answers, [key]: value }, { table: RENAMED }),
      says("invalid-input", { reason, key }),
      `${key} ${value}`,
    );
    assert.equal(tx.of("write").length, 0);
  }
  // Neither the old name of the choice nor one that was never asked.
  for (const size of ["L", "New"])
    await assert.rejects(
      change(
        recorder(mine(own)),
        { ...answers, place: "Cellar", size },
        { table: RENAMED },
      ),
      says("invalid-input", { reason: "does-not-fit", key: "size" }),
    );
});

test("of several names only the ones that were not there are checked", async () => {
  const many = {
    table: {
      columns: TABLE.columns.map((c) =>
        c.key === "place" ? { ...c, many: true } : c,
      ),
    },
    published: publish(
      {},
      {
        questions: QUESTIONS.map((q) =>
          q.key === "place" ? { ...q, many: true } : q,
        ),
      },
    ),
  };
  const OLD = id("94");
  // "Cellar" and "Attic" are off the list since; "Vault" was picked at the table.
  const own = {
    wish: "a",
    place: [
      { id: OLD, t: "Cellar" },
      { t: "Attic" },
      { id: id("95"), t: "Vault", p: true },
    ],
  };
  const placed = async (place) => {
    const tx = recorder(mine(own));
    await change(tx, { wish: "a", place }, many);
    return rowOf(tx.of("write")[0]).cells.place;
  };
  // One goes, one comes, one of the old names stays, linked as it was.
  assert.deepEqual(await placed(["Cellar", "Hall"]), [
    { id: OLD, t: "Cellar" },
    { id: ACME, t: "Hall" },
  ]);
  assert.deepEqual(await placed(["Attic"]), [{ t: "Attic" }]);
  // A new name is checked, and so is one the person was never shown.
  for (const name of ["Shed", "Vault"]) {
    const tx = recorder(mine(own));
    await assert.rejects(
      change(tx, { wish: "a", place: ["Cellar", name] }, many),
      says("invalid-input", { reason: "not-a-name", key: "place" }),
    );
    assert.equal(tx.of("write").length, 0);
  }
  // Another answer's old name is nothing to a new answer.
  await assert.rejects(
    send(recorder(), { wish: "a", place: ["Cellar"] }, many),
    says("invalid-input", { reason: "not-a-name", key: "place" }),
  );
});

test("a value equal only once it is checked is kept too", async () => {
  const own = {
    wish: "a",
    count: 2,
    firm: [{ id: ACME, t: "Acme" }],
    place: [{ t: "Cellar" }],
  };
  for (const more of [
    { count: "2" },
    { firm: "Acme" },
    { firm: ["Acme", " "] },
    { place: "Cellar" },
    { place: ["Cellar", ""] },
    { size: "", due: " ", veg: null },
  ]) {
    const tx = recorder(mine(own));
    const out = await change(tx, {
      ...{ wish: "a", count: 2, firm: ["Acme"], place: ["Cellar"] },
      ...more,
    });
    assert.equal(out.seq, null, JSON.stringify(more));
    assert.equal(tx.of("write").length, 0);
  }
});

test("a foreign or unknown answer is refused before any of its values", async () => {
  for (const answerId of [ROW, id("99"), "no-id"])
    for (const answers of [
      { wish: "b" },
      {},
      { wish: "b", size: "Large" },
      { wish: "b", place: "Cellar" },
      { wish: 5 },
    ])
      await assert.rejects(
        change(recorder(), answers, { answerId }),
        says("not-own-answer"),
      );
  // What depends on no row comes first, for the own answer and any other.
  for (const on of [{}, mine({ wish: "a" })])
    for (const [answers, details] of [
      [{ secret: "x" }, { reason: "not-asked", key: "secret" }],
      [[], { reason: "answers" }],
    ]) {
      const tx = recorder(on);
      await assert.rejects(change(tx, answers), says("invalid-input", details));
      assert.equal(tx.sent.length, 0);
    }
});

test("a question named like something every object has is an ordinary one", async () => {
  const key = "constructor";
  const more = {
    table: {
      columns: [...TABLE.columns, { key, label: "Builder", type: "text" }],
    },
    published: publish(
      {},
      {
        questions: [
          ...QUESTIONS,
          { key, label: "Builder", type: "text", required: false },
        ],
      },
    ),
  };
  const own = mine({ wish: "a" });
  const read = await ownAnswers(recorder(own), {
    ...more,
    storeId: STORE,
    respondentId: ME,
  });
  assert.equal(read.answers[0].answers[key], null);
  const tx = recorder(own);
  await change(tx, { wish: "b" }, more);
  const row = rowOf(tx.of("write")[0]);
  assert.deepEqual([row.cells, row.clear ?? []], [{ wish: "b" }, []]);
  const set = recorder(own);
  await change(set, { wish: "a", [key]: "Bob" }, more);
  assert.deepEqual(Object.entries(rowOf(set.of("write")[0]).cells), [
    [key, "Bob"],
  ]);
});

test("own answers ask the database for the questions' columns only", async () => {
  const tx = recorder();
  await ownAnswers(tx, {
    published: publish({}, { closed: true }),
    storeId: STORE,
    table: TABLE,
    respondentId: ME,
  });
  assert.deepEqual(tx.sent[0].values.slice(0, 4), [
    STORE,
    FORM,
    ME,
    ["wish", "size", "count", "due", "veg", "firm", "place"],
  ]);
});

test("totals: every refusal is the same and holds no count", async () => {
  const counts = [
    { key: "size", value: "S", count: 3 },
    { key: "size", value: "Secret", count: 1 },
    { key: "veg", value: true, count: 2 },
  ];
  const totals = (people, form, more = {}, answered = true) =>
    answerTotals(recorder({ totals: [{ people, answered, counts }] }), {
      published: publish(form, more),
      storeId: STORE,
      table: TABLE,
      respondentId: ME,
      day: DAY,
    });
  const hidden = { after: "totals", hideNames: true };
  for (const refused of [
    totals(9, {}),
    totals(9, { after: "own" }),
    totals(9, { after: "totals" }, {}, false),
    totals(4, hidden),
  ])
    assert.deepEqual(await refused, { totals: null });
  const shown = {
    totals: [
      {
        key: "size",
        counts: [
          { value: "S", count: 3 },
          { value: "M", count: 0 },
          { value: "L", count: 0 },
        ],
      },
      {
        key: "veg",
        counts: [
          { value: true, count: 2 },
          { value: false, count: 0 },
        ],
      },
    ],
  };
  assert.deepEqual(await totals(1, { after: "totals" }), shown);
  assert.deepEqual(await totals(5, hidden), shown);
  assert.deepEqual(await totals(4, hidden, { closed: true }), shown);
});

test("every other write sends the statement it always sent", async () => {
  const columns = [{ key: "wish", type: "text" }];
  const texts = async (more) => {
    const tx = recorder();
    const common = { storeId: STORE, guard, columns, ...more };
    await addRows(tx, { ...common, rows: [{ cells: { wish: "a" } }] });
    await setRows(tx, {
      ...common,
      rows: [{ id: ROW, version: 1, cells: { wish: "a" } }],
    });
    return tx.sent.map((s) => s.text);
  };
  const [added, set] = await texts({ via: "browser" });
  assert.doesNotMatch(added, /form_answers|via_form|@private|passed/);
  // A change reads who answered only to refuse the actor's own hidden answer (590-B2).
  assert.equal(set.split("form_answers").length - 1, 1);
  assert.doesNotMatch(set, /passed/);
  // An answer is one row by way of a form, and no flag of it is guessed.
  const answer = {
    formId: FORM,
    once: true,
    private: true,
    hidden: false,
    padding: 0,
  };
  const rows = [{ cells: { wish: "a" } }];
  for (const wrong of [
    { via: "browser", answer, rows },
    { via: "form", answer, rows: [...rows, ...rows] },
    { via: "form", answer: { ...answer, private: undefined }, rows },
    { via: "form", answer: { ...answer, once: 1 }, rows },
    { via: "form", answer: { ...answer, hidden: null }, rows },
    { via: "form", answer: { ...answer, formId: "x" }, rows },
  ]) {
    const tx = recorder();
    await assert.rejects(
      addRows(tx, { storeId: STORE, guard, columns, ...wrong }),
      {
        code: "invalid-input",
      },
    );
    assert.equal(tx.sent.length, 0);
  }
});

test("the migration's triggers alone mark, revive and remove an entry", () => {
  // Hidden is `created_by = via_form`: no mark beside it could disagree.
  assert.doesNotMatch(MIGRATION, /ALTER TABLE/);
  // The Trash purge refuses the schema otherwise (scripts/tests/purge-managed.test.mjs).
  assert.doesNotMatch(MIGRATION, /\bREFERENCES\b/);
  const NO_CHANGE =
    /AND NOT EXISTS \(SELECT 1 FROM public\.table_row_changes c\s+WHERE c\.store_id=a\.store_id AND c\.row_id=a\.row_id\)/;
  // Rows deleted: once a statement, whatever a row's via_form.
  assert.match(
    MIGRATION,
    /AFTER DELETE ON public\.table_rows\s+REFERENCING OLD TABLE AS removed\s+FOR EACH STATEMENT EXECUTE FUNCTION public\.keep_form_answers\(\)/,
  );
  const keep = bodyOf("keep_form_answers");
  assert.match(keep, NO_CHANGE);
  // Never before "at", which a restore may have brought from a clock ahead.
  assert.match(
    MIGRATION,
    /CONSTRAINT form_answers_gone_after_sent CHECK \(gone_at IS NULL OR gone_at >= at\)/,
  );
  assert.match(
    keep,
    /SET gone_at=greatest\(clock_timestamp\(\), a\.at\) FROM removed r/,
  );
  assert.match(
    keep,
    /r\.created_at,\s+greatest\(clock_timestamp\(\), r\.created_at\)\s+FROM removed r/,
  );
  assert.match(keep, /ON CONFLICT \(store_id, row_id\) DO NOTHING/);
  // Added again: living, and no longer one of the form's "once".
  assert.match(
    bodyOf("revive_form_answer"),
    /SET gone_at=NULL, once=false\s+WHERE [^;]*a\.gone_at IS NOT NULL;/,
  );
  // Changes deleted: a living row's mark goes first, then what nothing explains.
  const forget = bodyOf("forget_form_answers");
  assert.match(
    forget,
    /SET gone_at=NULL, once=false[^;]*EXISTS \(SELECT 1 FROM public\.table_rows t[^;]*;\s+DELETE FROM public\.form_answers a[^;]*a\.gone_at IS NOT NULL/,
  );
  assert.match(forget, NO_CHANGE);
  // Pruning holds the store of whatever it deletes, and waits for none.
  assert.match(
    bodyOf("prune_table_row_changes"),
    /FOR NO KEY UPDATE OF st SKIP LOCKED\s+FOR UPDATE OF h SKIP LOCKED/,
  );
  for (const name of [
    "keep_form_answers",
    "revive_form_answer",
    "forget_form_answers",
    "prune_table_row_changes",
  ])
    assert.match(
      bodyOf(name),
      /SECURITY DEFINER SET search_path=pg_catalog,public/,
      name,
    );
});

test("only the row dump restore names the time or the mark in an insert of an entry", () => {
  const root = new URL("../../", import.meta.url);
  const RESTORE = "scripts/restore-table-rows.mjs";
  const skipped = [
    "server/managed/migrations/",
    "scripts/tests/",
    "scripts/integration/",
  ];
  const files = ["server/", "scripts/"].flatMap(function walk(dir) {
    return readdirSync(new URL(dir, root), { withFileTypes: true }).flatMap(
      (entry) => {
        const path = `${dir}${entry.name}`;
        if (entry.isDirectory())
          return entry.name === "node_modules" || skipped.includes(`${path}/`)
            ? []
            : walk(`${path}/`);
        return /\.(mjs|cjs|js|ts|tsx|sql|sh)$/.test(entry.name) ? [path] : [];
      },
    );
  });
  const found = files.flatMap((path) =>
    [
      ...readFileSync(new URL(path, root), "utf8").matchAll(
        /INSERT\s+INTO\s+(?:public\.)?"?form_answers\b"?\s*(?:\(([^)]*)\))?/gi,
      ),
    ].map(([, columns = "no columns named"]) => [
      path,
      columns.split(",").map((name) => name.trim()),
    ]),
  );
  const own = ["store_id", "row_id", "form_id", "respondent", "once"];
  assert.deepEqual(
    found.filter(([path]) => path !== RESTORE),
    [["server/managed/table-rows.mjs", own]],
  );
  assert.deepEqual(
    found.filter(([path]) => path === RESTORE),
    [[RESTORE, [...own, "at", "gone_at"]]],
  );
});
