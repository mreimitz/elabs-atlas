// DG-590 (slice 590-B3): answering a form through its services and routes, what a form's text may
// be stored as, and who reads it, against doubles. The proof on PostgreSQL, with every right
// decided on real facts, is scripts/integration/managed-forms.test.mjs.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createServer, request } from "node:http";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { inspectContent } from "../../server/managed/content-compatibility.mjs";
import {
  formPublishProblems,
  formTableIn,
  provenFormTable,
  refuseFormPublishing,
  refuseFormSource,
  refuseNamesChange,
  refuseUnprovenTable,
} from "../../server/managed/form-source-check.mjs";
import {
  createFormServices,
  questionId,
} from "../../server/managed/form-services.mjs";
import { failure, initializeResponse } from "../../server/managed/http.mjs";
import { FORM_HINT, FORM_REFUSAL } from "../../server/managed/mcp/errors.mjs";
import { refuseFormKind } from "../../server/managed/mcp/documents.mjs";
import { publishedForm } from "../../server/managed/published-forms.mjs";
import { formRoutes, formsError } from "../../server/managed/routes/forms.mjs";
import { platformRepositories } from "../../server/managed/repositories/platform.mjs";
import { compileRoutes } from "../../server/managed/routes/table.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { validateRequest } from "../../server/managed/service-context.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { TableRowsError } from "../../server/managed/table-rows.mjs";

const {
  module: { searchFieldsOfText },
} = await runnerImport(
  fileURLToPath(new URL("../../src/spec/search-fields.ts", import.meta.url)),
  { configFile: false, logLevel: "silent" },
);

const id = (tail) => `00000000-0000-4000-8000-0000000000${tail}`;
const TENANT = id("99");
const ME = id("c1");
const PERSON = id("c2");
const FORM = id("f1");
const TABLE_DOC = id("d1");
const OWNER_DOC = id("d2");
const STORE = id("a1");
const FOLDER = id("e1");
const ROW = id("b1");
const KEY = id("71");
const CSRF = "C".repeat(43);
const SESSION = "S".repeat(43);
const ORIGIN = "https://atlas.example.test";

// Words of the table that no answer to a respondent may hold.
const TABLE_TEXT = `table: 1
title: Secret ledger
one: entry
columns:
  - { key: wish_col, label: Wish, type: text }
  - { key: size_col, label: Size, type: choice, options: [S, M] }
  - { key: boss_col, label: Boss, type: person }
  - { key: margin_col, label: Margin, type: number }
views:
  - { id: all, name: All, kind: grid }
`;
const INSIDE = [
  TABLE_DOC,
  STORE,
  "Secret ledger",
  "wish_col",
  "size_col",
  "boss_col",
  "margin_col",
  "Margin",
];
const QUESTIONS = [
  { key: "wish_col", label: "Wish", type: "text", required: true },
  {
    key: "size_col",
    label: "Size",
    type: "choice",
    options: ["S", "M"],
    required: false,
  },
  { key: "boss_col", label: "Boss", type: "person", required: false },
];
const row = (more = {}) => ({
  form_id: FORM,
  publication_id: null,
  table_id: TABLE_DOC,
  form: {
    form: 1,
    title: "Lunch",
    table: `ws/${TABLE_DOC}`,
    questions: QUESTIONS.map((q) => q.key),
    after: "totals",
  },
  questions: QUESTIONS,
  fixed_names: {},
  closed: false,
  ...more,
});
const Q = Object.fromEntries(
  QUESTIONS.map(({ key }) => [
    key,
    questionId({ formId: FORM, tableId: TABLE_DOC }, key),
  ]),
);

/**
 * The form services over a recorder. `state` is what the database holds and may change between
 * two statements (`onLock`); `log` the statements in their order, by name.
 */
function world(given = {}) {
  const state = {
    published: row(),
    table: {
      id: TABLE_DOC,
      kind: "table",
      gone: false,
      folder_id: FOLDER,
      published_as: null,
      source_bytes: Buffer.from(TABLE_TEXT),
      parent_bytes: null,
    },
    store: STORE,
    slots: [],
    allowed: true,
    own: [],
    people: [PERSON],
    totals: { people: 0, answered: false, counts: null },
    made: [],
    onMake: () => {},
    onLock: () => {},
    ...given,
  };
  const log = [];
  const written = [];
  const kept = new Map();
  const decided = [];
  const statements = [
    [
      /FROM published_forms/,
      "form",
      () => (state.published ? [state.published] : []),
    ],
    [
      /LEFT JOIN documents p/,
      "table",
      () => (state.table ? [state.table] : []),
    ],
    [
      /^SELECT id FROM table_stores/,
      "store",
      () => (state.store ? [{ id: state.store }] : []),
    ],
    [
      // As the database answers (`createStore`): none for a table in the Trash or, when the
      // caller says what it read, for one that is another document's in Public by now.
      /^INSERT INTO table_stores/,
      "make",
      (values, text) => {
        state.onMake(state);
        const { table } = state;
        const moved =
          / d\.published_as IS NOT DISTINCT FROM \$4/.test(text) &&
          table?.published_as !== values[3];
        if (!table || table.gone || moved) return [];
        state.store = values[0];
        state.made.push(values[0]);
        return [{ id: values[0] }];
      },
    ],
    [/^SELECT ts\.id FROM table_stores/, "made", () => []],
    [
      /^SELECT s\.id, s\.kind, s\.document_id/,
      "behind",
      () => state.behind ?? [],
    ],
    [
      /^SELECT document_id FROM table_stores/,
      "lock",
      () => {
        state.onLock(state);
        return [{ document_id: TABLE_DOC }];
      },
    ],
    [/^SELECT r\.id, r\.version/, "own", () => state.own],
    [/^WITH a AS/, "totals", () => [state.totals]],
    [
      /^WITH g AS/,
      "write",
      () => [
        {
          admitted: 1,
          applied: 1,
          passed: 1,
          seq: 7,
          chk: { answered: 0 },
          written: [{ id: ROW, version: 1, position: "1" }],
        },
      ],
    ],
  ];
  const tx = {
    policyEpoch: 1,
    async query(text, values) {
      const found = statements.find(([at]) => at.test(text.trim()));
      assert.ok(found, text.slice(0, 90));
      log.push(found[1]);
      if (found[1] === "write") written.push({ text, values });
      return { rows: found[2](values, text) };
    },
    readModels: {
      withMetadataBudget: () => ({
        folders: { areaSlots: async () => state.slots },
        metadataConsumption: () => ({ total: "0" }),
      }),
    },
    comments: {
      peopleNames: async ({ ids }) =>
        ids
          .filter((one) => state.people.includes(one))
          .map((one) => ({ id: one, displayName: "Pat Example" })),
    },
    idempotency: {
      lock: async ({ actorId, operation, key }) =>
        kept.get([actorId, operation, key].join()) ?? null,
      put: async (record) =>
        kept.set([record.actorId, record.operation, record.key].join(), record),
    },
  };
  const context = {
    settings: { tenantId: TENANT, limits: { maxFolderDepth: 10 } },
    store: {
      read: (fn) => fn(tx),
      transaction: (fn) => fn(tx),
    },
    authenticate: async (_tx, actor) => ({
      actor,
      now: Date.parse("2027-01-15T12:00:00Z"),
      readBudget: { metadataBytes: "1000000" },
    }),
    load: async (_tx, _actor, _state, action, resource, options) => {
      decided.push({ action, resource, options });
      return {};
    },
    decide: () => {
      if (!state.allowed) throw new StoreError("forbidden");
    },
  };
  const forms = createFormServices({
    context,
    formulaToday: () => 46037, // 2026-01-15, any day before none
  });
  const actor = { id: ME, sessionId: id("51"), sessionVersion: "1" };
  return { state, log, written, kept, decided, forms, actor, tx };
}
const refuses = (code) => (error) => {
  assert.equal(error.code, code, error.stack);
  return true;
};
const answer = (answers) =>
  Object.fromEntries(
    Object.entries(answers).map(([key, value]) => [Q[key], value]),
  );

// ── What a respondent reads ────────────────────────────────────────────────

// Reverts: in form-services.mjs answer `key: q.key` from `questionOut`, or `tableId` from `fill`.
test("the questions, own answers and totals hold nothing of the table", async () => {
  const w = world({
    own: [
      {
        id: ROW,
        version: 3,
        at: "2027-01-15T10:00:00.000Z",
        cells: { wish_col: "Tea", boss_col: PERSON },
      },
    ],
    totals: {
      people: 1,
      answered: true,
      counts: [{ key: "size_col", value: "M", count: 1 }],
    },
  });
  const fill = await w.forms.fill({ actor: w.actor, formId: FORM });
  const totals = await w.forms.totals({ actor: w.actor, formId: FORM });
  assert.deepEqual(fill, {
    title: "Lunch",
    intro: null,
    open: true,
    closes: null,
    once: true,
    after: "totals",
    questions: [
      { id: Q.wish_col, label: "Wish", type: "text", required: true },
      {
        id: Q.size_col,
        label: "Size",
        type: "choice",
        required: false,
        options: ["S", "M"],
      },
      { id: Q.boss_col, label: "Boss", type: "person", required: false },
    ],
    answers: [
      {
        id: ROW,
        at: "2027-01-15T10:00:00.000Z",
        answers: {
          [Q.wish_col]: "Tea",
          [Q.size_col]: null,
          [Q.boss_col]: PERSON,
        },
      },
    ],
    people: { [PERSON]: "Pat Example" },
  });
  assert.deepEqual(totals, {
    totals: [
      {
        question: Q.size_col,
        counts: [
          { value: "S", count: 0 },
          { value: "M", count: 1 },
        ],
      },
    ],
  });
  const out = JSON.stringify([fill, totals]);
  for (const word of INSIDE) assert.ok(!out.includes(word), word);
});

// Reverts: in `questionId` drop `tableId` from what is hashed: then the id of a guessed column
// can be worked out by anybody.
test("a question's id is no column and cannot be worked out without the table", () => {
  const here = questionId({ formId: FORM, tableId: TABLE_DOC }, "wish_col");
  assert.match(here, /^q[0-9a-f]{16}$/);
  assert.equal(
    here,
    questionId({ formId: FORM, tableId: TABLE_DOC }, "wish_col"),
  );
  for (const other of [
    [{ formId: FORM, tableId: OWNER_DOC }, "wish_col"],
    [{ formId: ME, tableId: TABLE_DOC }, "wish_col"],
    [{ formId: FORM, tableId: TABLE_DOC }, "size_col"],
  ])
    assert.notEqual(questionId(...other), here);
});

// Reverts: in `enter` answer another code for a missing form, or in `decide` let `forbidden` pass.
test("a form one may not answer, an unknown one and a damaged one are one refusal", async () => {
  const states = {
    forbidden: { allowed: false },
    unknown: { published: null },
    damaged: { published: row({ form: { ...row().form, hideNames: "no" } }) },
  };
  for (const [name, given] of Object.entries(states)) {
    const w = world(given);
    const common = { actor: w.actor, formId: FORM };
    for (const run of [
      () => w.forms.fill(common),
      () => w.forms.totals(common),
      () => w.forms.send({ ...common, key: KEY, answers: {} }),
      () => w.forms.change({ ...common, answerId: ROW, answers: {} }),
    ])
      await assert.rejects(run, refuses("not-found"), name);
    assert.deepEqual(w.written, [], name);
  }
});

// Reverts: in published-forms.mjs `answerable` drop the `hideNames` line, or take only `false`.
test("the reader gives a stored form that hides names, and nobody one of no known shape", async () => {
  const read = (given) =>
    publishedForm(
      { query: async () => ({ rows: given ? [given] : [] }) },
      { formId: FORM, tenantId: TENANT },
    );
  assert.equal((await read(row())).formId, FORM);
  assert.equal(await read(null), null);
  for (const hideNames of [true, false])
    assert.equal(
      (await read(row({ form: { ...row().form, hideNames } }))).form.hideNames,
      hideNames,
    );
  for (const form of [
    { ...row().form, hideNames: null },
    { ...row().form, hideNames: 1 },
    { ...row().form, hideNames: "no" },
    null,
    [],
  ])
    assert.equal(await read(row({ form })), null, JSON.stringify(form));
  assert.equal(await read(row({ questions: {} })), null);
  assert.equal(await read(row({ fixed_names: null })), null);
});

test("the right is decided with the publication the stored form names", async () => {
  const named = world();
  await named.forms.fill({ actor: named.actor, formId: FORM });
  assert.deepEqual(named.decided, [
    {
      action: "form.answer",
      resource: { kind: "document", id: FORM },
      options: {},
    },
  ]);
  const sent = world({ published: row({ publication_id: id("81") }) });
  await sent.forms.fill({ actor: sent.actor, formId: FORM });
  assert.deepEqual(sent.decided[0].options, {
    view: "publication",
    publicationId: id("81"),
  });
});

// ── Sending and changing ───────────────────────────────────────────────────

// Reverts: in `send` leave out `tx.idempotency.put`, or answer what `sendAnswer` answers.
test("a repeated send is one answer, and what is kept names no row", async () => {
  const w = world();
  const send = (answers, key = KEY) =>
    w.forms.send({ actor: w.actor, formId: FORM, key, answers });
  const first = await send(answer({ wish_col: "Tea" }));
  assert.deepEqual(first, { sent: true });
  // Also after the form was closed.
  w.state.published = row({ closed: true });
  assert.deepEqual(await send(answer({ wish_col: "Tea" })), { sent: true });
  assert.equal(w.written.length, 1);
  await assert.rejects(
    send(answer({ wish_col: "Coffee" })),
    refuses("idempotency-conflict"),
  );
  const [record] = w.kept.values();
  assert.deepEqual(record.result, { sent: true });
  assert.ok(!JSON.stringify(record).includes(ROW));
});

// Reverts: in `send` leave out `hiddenNames`; in form-answers.mjs `sendAnswer` `hidden: hideNames`.
test("an answer that hides its name is written as the form's own", async () => {
  const sent = async (hideNames) => {
    const w = world({
      published: row({ form: { ...row().form, hideNames } }),
    });
    const done = await w.forms.send({
      actor: w.actor,
      formId: FORM,
      key: KEY,
      answers: answer({ wish_col: "Tea" }),
    });
    assert.deepEqual(done, { sent: true });
    // The row and its change take the form's id when the bound `hidden` is true.
    const { text, values } = w.written[0];
    const [, when, form, person] = text.match(
      /CASE WHEN \$(\d+)::boolean THEN \$(\d+)::uuid ELSE \$(\d+)::uuid END/,
    );
    assert.equal(values[form - 1], FORM);
    assert.equal(values[person - 1], w.actor.id);
    return values[when - 1];
  };
  assert.equal(await sent(false), false);
  assert.equal(await sent(true), true);
});

// Reverts: in `underLock` return `who.published` instead of the form read again.
test("a form closed while the send waited for the lock takes no answer", async () => {
  for (const call of ["send", "change"]) {
    const w = world({
      own: [{ id: ROW, version: 1, at: "x", cells: { wish_col: "Tea" } }],
      onLock: (state) => (state.published = row({ closed: true })),
    });
    await assert.rejects(
      w.forms[call]({
        actor: w.actor,
        formId: FORM,
        key: KEY,
        answerId: ROW,
        answers: answer({ wish_col: "Coffee" }),
      }),
      refuses("form-closed"),
      call,
    );
    assert.deepEqual(w.written, []);
    // The lock comes before the form and the table the answer is checked against.
    const lock = w.log.indexOf("lock");
    assert.ok(w.log.indexOf("form", lock) > lock, w.log.join());
    assert.ok(w.log.indexOf("table", lock) > lock, w.log.join());
  }
});

// Reverts: in `lockedTable` drop `named.gone`.
test("a form whose table is in the Trash, gone or a fixed copy is closed, and says no more", async () => {
  const table = world().state.table;
  for (const [name, given] of Object.entries({
    trashed: { table: { ...table, gone: true } },
    purged: { table: null },
    copy: {
      store: null,
      behind: [
        {
          id: STORE,
          kind: "copy",
          document_id: OWNER_DOC,
          created_at: "2027-01-01",
          source_store_id: STORE,
          in_trash: false,
          shown_columns: null,
        },
      ],
    },
  })) {
    const w = world(given);
    const common = { actor: w.actor, formId: FORM };
    const fill = await w.forms.fill(common);
    assert.equal(fill.open, false, name);
    assert.deepEqual(fill.answers, [], name);
    assert.ok(!JSON.stringify(fill).includes("able"), name);
    assert.deepEqual(await w.forms.totals(common), { totals: null }, name);
    await assert.rejects(
      w.forms.send({
        ...common,
        key: KEY,
        answers: answer({ wish_col: "Tea" }),
      }),
      (error) => {
        assert.equal(error.code, "form-closed", name);
        assert.deepEqual(
          [publicError(formsError(error)).status, formsError(error).message],
          [409, "This form takes no answers now. Nothing was saved."],
        );
        return true;
      },
    );
    assert.deepEqual(w.written, [], name);
  }
});

/** Both ways to write an answer, to a table that has no rows yet. */
const firstAnswer = (w, call) =>
  w.forms[call]({
    actor: w.actor,
    formId: FORM,
    key: KEY,
    answerId: ROW,
    answers: answer({ wish_col: "Tea" }),
  });

// Reverts: in `lockedTable` drop `publishedAs`: the answer then lands in a store of the draft. Or
// call the transaction in `write` without `repeatOnTypeChange`: the person is told to try again.
test("a first answer beside its table's move to Public goes to the rows in Public", async () => {
  const w = world({
    store: null,
    onMake: (state) => {
      state.table.published_as = OWNER_DOC;
      state.slots = ["public-root"];
      state.behind = [
        {
          id: STORE,
          kind: "table",
          document_id: OWNER_DOC,
          created_at: "2027-01-01",
          source_store_id: null,
          in_trash: false,
          shown_columns: null,
        },
      ];
    },
  });
  assert.deepEqual(await firstAnswer(w, "send"), { sent: true });
  assert.deepEqual(w.state.made, [], "no store beside the rows in Public");
  assert.equal(w.written.length, 1);
  assert.ok(w.written[0].values.includes(STORE));
  assert.equal(w.decided.length, 2, "the right is decided again");
  assert.equal(w.kept.size, 1);
});

// Reverts: call the transaction in `write` without `repeatOnTypeChange`: the person is told to try
// again, for a form that is closed.
test("a first answer beside its table's way into the Trash finds the form closed", async () => {
  for (const call of ["send", "change"])
    for (const gone of [
      (state) => (state.table.gone = true),
      (state) => (state.table = null),
    ]) {
      const w = world({ store: null, onMake: gone });
      await assert.rejects(firstAnswer(w, call), refuses("form-closed"));
      assert.equal(w.decided.length, 2, "the right is decided again");
      assert.deepEqual([w.state.made, w.written], [[], []]);
      assert.equal(w.kept.size, 0);
    }
});

// Reverts: in `lockedTable` answer `tablePublic: true`.
test("an answer is private unless the table's place is Public after the lock", async () => {
  const privateOf = async (given) => {
    const w = world(given);
    await w.forms.send({
      actor: w.actor,
      formId: FORM,
      key: KEY,
      answers: answer({ wish_col: "Tea" }),
    });
    return w.written[0].values;
  };
  const inside = JSON.stringify(await privateOf({}));
  const open = JSON.stringify(await privateOf({ slots: ["public-root"] }));
  const moved = JSON.stringify(
    await privateOf({ onLock: (state) => (state.slots = ["public-root"]) }),
  );
  const flag = (text) => text.replace(/[0-9a-f-]{36}/g, "");
  assert.notEqual(flag(inside), flag(open));
  assert.equal(flag(moved), flag(open));
});

// Reverts: in `provePeople` return at once.
test("a person who is not of the workspace is refused, an own earlier one kept", async () => {
  const common = (w) => ({ actor: w.actor, formId: FORM });
  const w = world();
  await assert.rejects(
    w.forms.send({
      ...common(w),
      key: KEY,
      answers: answer({ wish_col: "Tea", boss_col: id("c9") }),
    }),
    (error) => {
      assert.deepEqual(error.details, {
        reason: "does-not-fit",
        question: Q.boss_col,
      });
      return refuses("invalid-input")(error);
    },
  );
  // What is no id at all is the answer's own check, and never an unclean failure.
  for (const odd of [{ toString: 1, valueOf: 1 }, [PERSON], 7])
    await assert.rejects(
      w.forms.send({
        ...common(w),
        key: KEY,
        answers: answer({ wish_col: "Tea", boss_col: odd }),
      }),
      refuses("invalid-input"),
    );
  assert.deepEqual(w.written, []);
  const left = world({
    people: [],
    own: [
      {
        id: ROW,
        version: 1,
        at: "x",
        cells: { wish_col: "Tea", boss_col: id("c9") },
      },
    ],
  });
  assert.deepEqual(
    await left.forms.change({
      ...common(left),
      answerId: ROW,
      answers: answer({ wish_col: "Coffee", boss_col: id("c9") }),
    }),
    { saved: true },
  );
});

// Reverts: in `outside` return the error as it came.
test("a refused answer names the question's id, never the column", async () => {
  const w = world();
  for (const [answers, reason, question] of [
    [answer({ size_col: "S" }), "required", Q.wish_col],
    [answer({ wish_col: "x", size_col: "XL" }), "does-not-fit", Q.size_col],
    [{ wish_col: "x" }, "not-asked", undefined],
    [{ margin_col: 1 }, "not-asked", undefined],
  ]) {
    await assert.rejects(
      w.forms.send({ actor: w.actor, formId: FORM, key: KEY, answers }),
      (error) => {
        const mapped = formsError(error);
        assert.equal(mapped.status, 400);
        assert.equal(mapped.code, "invalid-answer");
        assert.deepEqual(
          mapped.details,
          question ? { reason, question } : { reason },
        );
        const out = JSON.stringify([mapped.message, mapped.details]);
        for (const word of INSIDE) assert.ok(!out.includes(word), word);
        return true;
      },
    );
  }
});

// Reverts: in `change` prove the people of every sent id before the row is known.
test("an answer that is not one's own answers alike, whatever is sent with it", async () => {
  const w = world({ own: [] });
  for (const answers of [
    answer({ wish_col: "x" }),
    answer({ boss_col: id("c9") }),
    answer({ size_col: "XL" }),
  ])
    await assert.rejects(
      w.forms.change({ actor: w.actor, formId: FORM, answerId: ROW, answers }),
      (error) => {
        const { status, code } = publicError(formsError(error));
        assert.deepEqual([status, code], [404, "not-found"]);
        return true;
      },
    );
});

test("what the row store says of the table never reaches the person", () => {
  for (const code of [
    "rows-limit",
    "column-unknown",
    "link-target",
    "table-gone",
    "hidden-names-unavailable",
  ]) {
    const mapped = formsError(
      new TableRowsError(code, { key: "margin_col", table: TABLE_DOC }),
    );
    assert.equal(mapped.status, 503, code);
    assert.ok(!JSON.stringify({ ...mapped }).includes("margin_col"), code);
  }
});

// ── The routes ─────────────────────────────────────────────────────────────

async function app(t, forms) {
  const actor = { id: ME, credential: "session" };
  const match = compileRoutes([formRoutes]);
  const logged = [];
  const server = createServer(async (req, res) => {
    const requestId = initializeResponse(req, res);
    const route = match(req.url.split("?")[0], req.method);
    try {
      await route.handler({
        req,
        res,
        params: route.params,
        bodyLimit: route.maxBodyBytes,
        requestId,
        logger: (line) => logged.push(line),
        dependencies: {
          identity: {
            authenticate: async () => actor,
            authenticateUnsafe: async ({ origin, csrfToken }) => {
              assert.equal(origin, ORIGIN);
              assert.equal(csrfToken, CSRF);
              return actor;
            },
          },
          forms,
        },
      });
    } catch (error) {
      const { status, code, message } = publicError(error);
      failure(req, res, status, code, message, requestId);
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const call = (method, path, { body, key } = {}) =>
    new Promise((resolve, reject) => {
      const text = body === undefined ? undefined : JSON.stringify(body);
      const req = request(
        {
          host: "127.0.0.1",
          port: server.address().port,
          method,
          path,
          agent: false,
          headers: {
            Cookie: `__Host-atlas_session=${SESSION}`,
            Origin: ORIGIN,
            "X-CSRF-Token": CSRF,
            ...(text === undefined
              ? {}
              : {
                  "Content-Type": "application/json",
                  "Content-Length": Buffer.byteLength(text),
                }),
            ...(key ? { "Idempotency-Key": key } : {}),
          },
        },
        (res) => {
          const parts = [];
          res.on("data", (part) => parts.push(part));
          res.on("end", () =>
            resolve({
              status: res.statusCode,
              headers: res.headers,
              json: JSON.parse(Buffer.concat(parts)),
            }),
          );
        },
      );
      req.on("error", reject);
      req.end(text);
    });
  return { call, logged };
}

test("the four routes pass on what was asked and answer what the service does", async (t) => {
  const calls = [];
  const note = (name, result) => async (input) => {
    calls.push([name, { ...input, actor: input.actor.id }]);
    return result;
  };
  const { call, logged } = await app(t, {
    fill: note("fill", { title: "Lunch" }),
    send: note("send", { sent: true }),
    change: note("change", { saved: true }),
    totals: note("totals", { totals: null }),
  });
  const base = `/api/v1/forms/${FORM}`;
  const answers = { [Q.wish_col]: "Tea" };
  const got = [
    await call("GET", `${base}/fill`),
    await call("POST", `${base}/answers`, { body: { answers }, key: KEY }),
    await call("PUT", `${base}/answers/${ROW}`, { body: { answers } }),
    await call("GET", `${base}/totals`),
  ];
  assert.deepEqual(
    got.map((r) => [r.status, r.json, r.headers["cache-control"]]),
    [
      [200, { title: "Lunch" }, "no-store"],
      [201, { sent: true }, "no-store"],
      [200, { saved: true }, "no-store"],
      [200, { totals: null }, "no-store"],
    ],
  );
  const common = { actor: ME, formId: FORM };
  assert.deepEqual(calls, [
    ["fill", common],
    ["send", { ...common, key: KEY, answers }],
    ["change", { ...common, answerId: ROW, answers }],
    ["totals", common],
  ]);
  // One line for each write, and neither the form nor the answer in it.
  assert.equal(logged.length, 2);
  assert.ok(!JSON.stringify(logged).includes(ROW));
  assert.ok(!JSON.stringify(logged).includes(FORM));
});

test("a request without its key, with another body or a broken id is refused before the service", async (t) => {
  const never = async () => assert.fail("the service ran");
  const { call } = await app(t, {
    fill: never,
    send: never,
    change: never,
    totals: never,
  });
  const base = `/api/v1/forms/${FORM}`;
  const body = { answers: {} };
  for (const [method, path, options] of [
    ["POST", `${base}/answers`, { body }],
    ["POST", `${base}/answers`, { body: {}, key: KEY }],
    ["POST", `${base}/answers`, { body: { answers: [] }, key: KEY }],
    ["POST", `${base}/answers`, { body: { ...body, tableId: FORM }, key: KEY }],
    ["PUT", `${base}/answers/${ROW}`, { body, key: KEY }],
    ["PUT", `${base}/answers/nobody`, { body }],
    ["GET", `${base}/fill?table=1`, {}],
    ["GET", "/api/v1/forms/nothing/totals", {}],
  ]) {
    const res = await call(method, path, options);
    assert.equal(res.status, 400, `${method} ${path}`);
  }
});

// ── What is stored ─────────────────────────────────────────────────────────

const formText = (more = "", table = TABLE_DOC) =>
  `form: 1\ntitle: Lunch\ntable: ws/${table}\nquestions: [wish_col]\n${more}`;
const problemsIn = (run) => {
  try {
    run();
  } catch (error) {
    assert.equal(error.code, "invalid-content", error.stack);
    return error.storyProblems.map(({ message }) => message).join("\n");
  }
  return null;
};

// Reverts: in `checkFormSource` start `found` empty: every way in goes through it.
test("no form whose text is refused is stored, previewed or published; one that hides names is", async () => {
  const broken = formText("hideNames: 1\n");
  for (const more of ["", "hideNames: true\n"]) {
    const text = formText(more);
    assert.equal(
      problemsIn(() => refuseFormSource("form", text)),
      null,
    );
    const seen = await inspectContent({ kind: "form", yamlText: text });
    assert.equal(seen.ok, true, JSON.stringify(seen));
  }
  assert.ok(problemsIn(() => refuseFormSource("form", broken)));
  assert.equal(
    formPublishProblems(broken, { columns: [] })[0].path,
    "hideNames",
  );
  const seen = await inspectContent({ kind: "form", yamlText: broken });
  assert.equal(seen.ok, false);
  assert.match(JSON.stringify(seen), /hideNames/);
  // Another kind's text is nobody's business here.
  assert.equal(
    problemsIn(() => refuseFormSource("diagram", broken)),
    null,
  );
  // The stores every writer ends in ask it themselves.
  const at = (file) =>
    readFileSync(
      new URL(`../../server/managed/repositories/${file}`, import.meta.url),
      "utf8",
    );
  assert.match(at("content.mjs"), /refuseFormSource\(doc\.kind/);
  assert.match(at("content.mjs"), /refuseUnprovenTable\(/);
});

// Reverts: in repositories/platform.mjs `publications.insert` drop the `kind === "form"` block.
test("the store publishes no form whose text is refused, whoever asks it to", async () => {
  const publish = async (kind, text) => {
    const wrote = [];
    let read = 0;
    const tx = {
      write() {},
      markAccess() {},
      audit: { append: async ({ resourceId }) => wrote.push(resourceId) },
      outbox: { enqueue: ({ type }) => wrote.push(type) },
      async query(sql) {
        if (/^INSERT INTO publication_display_metadata/.test(sql))
          return { rows: [{ publication_id: FORM, kind }], rowCount: 1 };
        if (/^SELECT source_bytes FROM revisions/.test(sql)) {
          read += 1;
          return { rows: [{ source_bytes: Buffer.from(text) }], rowCount: 1 };
        }
        return { rows: [], rowCount: 1 };
      },
    };
    const made = await platformRepositories(tx)
      .publications.insert({
        documentId: FORM,
        number: 1,
        revisionDocumentId: FORM,
        revisionId: ROW,
        proposalId: KEY,
        tenantId: OWNER_DOC,
        authorId: OWNER_DOC,
        approverId: OWNER_DOC,
        rendererVersion: "1",
        boundedReturn: true,
        audit: { requestId: KEY },
      })
      .catch((error) => error);
    return { made, wrote, read };
  };
  const broken = formText("hideNames: 1\n");
  const refused = await publish("form", broken);
  assert.equal(refused.made.code, "invalid-content", refused.made.stack);
  assert.deepEqual(refused.wrote, []);
  // A right form passes this guard, and no other kind is read for it.
  for (const [kind, text, read] of [
    ["form", formText(), 1],
    ["form", formText("hideNames: true\n"), 1],
    ["diagram", broken, 0],
  ]) {
    const passed = await publish(kind, text);
    assert.deepEqual(passed.wrote, [passed.made.id, "publication.created"]);
    assert.equal(passed.read, read, kind);
  }
});

// Reverts: in `refuseUnprovenTable` compare nothing.
test("a form is stored only with the table its writer proved", () => {
  const text = formText();
  const run = (proven) =>
    problemsIn(() => refuseUnprovenTable("form", text, proven));
  assert.equal(run(TABLE_DOC), null);
  assert.match(run(null), /A form needs a table you can change/);
  assert.match(run(OWNER_DOC), /A form needs a table you can change/);
  assert.equal(formTableIn("form", text).formTableId, TABLE_DOC);
  assert.deepEqual(formTableIn("table", text), {});
});

// Reverts: in `provenFormTable` ask only "document.read", or let `forbidden` pass.
test("whoever stores a form must read and change its table; every refusal is one sentence", async () => {
  const text = formText();
  const loader = (answers) => {
    const asked = [];
    return {
      asked,
      load: async (_tx, _actor, _state, action, resource) => {
        asked.push(action);
        if (answers[action] !== undefined)
          throw new StoreError(answers[action]);
        return {
          documents: { [resource.id]: { kind: answers.kind ?? "table" } },
        };
      },
    };
  };
  const run = async (answers) => {
    const { load, asked } = loader(answers);
    try {
      const proven = await provenFormTable(load, {}, { kind: "form", text });
      return { proven, asked };
    } catch (error) {
      return {
        said: error.storyProblems?.map(({ message }) => message).join(),
        code: error.code,
      };
    }
  };
  assert.deepEqual(await run({}), {
    proven: { formTableId: TABLE_DOC },
    asked: ["document.read", "document.write"],
  });
  const refusals = [
    await run({ "document.read": "not-found" }),
    await run({ "document.write": "forbidden" }),
    await run({ kind: "diagram" }),
  ];
  for (const refusal of refusals) assert.deepEqual(refusal, refusals[0]);
  assert.match(refusals[0].said, /was not found, or you may not change it/);
  assert.equal(
    (await run({ "document.read": "service-unavailable" })).code,
    "service-unavailable",
  );
});

// Reverts: in `refuseNamesChange` return when `hidesNames` differs.
test("whether names are hidden stays once anybody has answered", async () => {
  const hiding = formText("hideNames: true\n");
  const run = async (before, text, answered) => {
    const asked = [];
    const tx = {
      query: async (_sql, values) => {
        asked.push(values);
        return { rows: [{ answered }] };
      },
    };
    try {
      await refuseNamesChange(tx, {
        document: { id: FORM, publishedAs: null },
        before,
        text,
      });
      return asked.length;
    } catch (error) {
      return error.storyProblems.map(({ message }) => message).join();
    }
  };
  assert.equal(await run(formText(), formText("intro: Hi\n"), true), 0);
  assert.equal(await run(hiding, formText(), false), 1);
  assert.match(await run(hiding, formText(), true), /can no longer change/);
});

test("a form cannot be sent for approval yet", () => {
  assert.match(
    problemsIn(() => refuseFormPublishing("form")),
    /cannot be published yet/,
  );
  assert.equal(
    problemsIn(() => refuseFormPublishing("table")),
    null,
  );
  assert.deepEqual(
    formPublishProblems(formText(), {
      columns: [{ key: "other", label: "Other", type: "text" }],
    }).map(({ code }) => code),
    ["unknown-column"],
  );
});

test("a form names no document its references or its table could be read from", async () => {
  // References ("Used in", the move preview, a deletion's warning) are kept from what the
  // inspection of a text yields: of a form, nothing.
  const seen = await inspectContent({ kind: "form", yamlText: formText() });
  assert.equal(seen.ok, true, JSON.stringify(seen));
  assert.deepEqual(seen.dependencyManifest.entries, []);
  const { yamlText: _text, ...yielded } = seen;
  assert.ok(!JSON.stringify(yielded).includes(TABLE_DOC));
});

// Reverts: in src/spec/search-fields.ts answer the title and intro from `formSearchFields`.
test("a form's text is in no search entry", () => {
  const fields = searchFieldsOfText(formText("intro: Zebra\n"), "form");
  assert.deepEqual(fields, { description: "", boxes: [] });
});

// ── Who may pass without reading the text ──────────────────────────────────

test("only the named reads ask for a document's title alone, and no request can", () => {
  const source = (file) =>
    readFileSync(
      new URL(`../../server/managed/${file}`, import.meta.url),
      "utf8",
    );
  // Every use, its definition included. A new one is a new way past the refusal of a form's
  // text: name here what it answers, and prove in the database suite that it answers no text.
  // Each use but the definition, and its case in scripts/integration/managed-forms.test.mjs:
  // - read-services.mjs `authoringDocument`: "the card of a form: its title and place, no text"
  // - its list scan: "a list of documents names the form"
  // - `listByKind`: "a list by kind names the form, and no text"
  // - `searchCandidateLoad`, head and publication: "search finds a form by its title"
  // - notification-services.mjs `usingDocument`, `publication`: "a notice names the form by its
  //   title alone"
  const uses = (file) =>
    source(file)
      .split("\n")
      .filter((line) => !/^\s*(\/\/|\*)/.test(line))
      .join("\n")
      .match(/IDENTITY_ONLY/g).length;
  assert.equal(uses("read-services.mjs"), 6);
  assert.equal(uses("notification-services.mjs"), 3);
  for (const folder of ["routes", "mcp"])
    for (const name of readdirSync(
      new URL(`../../server/managed/${folder}/`, import.meta.url),
    ))
      if (name.endsWith(".mjs"))
        assert.ok(!source(`${folder}/${name}`).includes("identityOnly"), name);
});

// ── Creating one ───────────────────────────────────────────────────────────

// Reverts: in schema/managed-api.v1.json take the form's branch out of `CreateDocument.oneOf`;
// every POST /api/v1/documents with kind "form" is then 400 invalid-request.
test("the create route takes a form: in a folder, with no pins and no parent", () => {
  const body = {
    folderId: FOLDER,
    title: "Lunch",
    kind: "form",
    yaml: `form: 1\ntitle: Lunch\ntable: ws/${TABLE_DOC}\nquestions: [wish_col]\n`,
    schemaVersion: "1",
    dependencySelections: [],
  };
  assert.equal(validateRequest("CreateDocument", body), body);
  const { folderId: _, ...homeless } = body;
  for (const refused of [
    { ...homeless, parentDocumentId: OWNER_DOC },
    homeless,
    {
      ...body,
      dependencySelections: [
        {
          kind: "diagram",
          reference: "ws/pinned",
          source: { type: "publication", publicationId: id("f3") },
        },
      ],
    },
  ])
    assert.throws(
      () => validateRequest("CreateDocument", refused),
      (error) => error instanceof StoreError && error.code === "invalid-input",
    );
});

// ── Over MCP ───────────────────────────────────────────────────────────────

// Reverts: in mcp/documents.mjs make `refuseFormKind` do nothing.
test("a tool that meets a form says in a sentence that none takes one yet", () => {
  refuseFormKind("diagram");
  assert.throws(
    () => refuseFormKind("form"),
    (error) => {
      assert.deepEqual(error.issues, [FORM_REFUSAL]);
      assert.equal(error.hint, FORM_HINT);
      return true;
    },
  );
});

// ── In the browser ─────────────────────────────────────────────────────────

// Reverts: in src/managed/guards.ts take "form" out of DOCUMENT_KINDS, or in
// src/managed/asset-kinds.ts make the form `creatable`.
test("a list that holds a form still loads, and nothing offers to create one", async () => {
  const load = async (path) =>
    (
      await runnerImport(
        fileURLToPath(new URL(`../../${path}`, import.meta.url)),
        { configFile: false, logLevel: "silent" },
      )
    ).module;
  // The guards drop a whole list over one row whose kind they do not know.
  const { DOCUMENT_KINDS } = await load("src/managed/guards.ts");
  assert.ok(DOCUMENT_KINDS.includes("form"));
  const { ASSET_KINDS } = await load("src/managed/asset-kinds.ts");
  assert.equal(ASSET_KINDS.form.creatable, false);
});
