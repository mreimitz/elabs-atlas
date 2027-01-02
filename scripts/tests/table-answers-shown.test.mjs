// DG-590 (590-B2): what an answer looks like to whoever may see it in the table, and what nobody
// learns about an answer whose form does not show names: in the row, its history, a live change, a
// restore, the refusal its own sender gets, and My answers. Over a database that only records and
// the policy fixture's real decisions; the proof on PostgreSQL is
// scripts/integration/managed-forms.test.mjs. Who sees an answer at all: table-answer-scope.test.mjs.
//
// Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/table-answers-shown.test.mjs
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { fixture, NOW } from "./managed-policy-fixtures.mjs";
import { evaluatePolicy } from "../../server/managed/policy.mjs";
import { tableRowsError } from "../../server/managed/routes/table-rows.mjs";
import { StoreError, storeError } from "../../server/managed/store-errors.mjs";
import {
  actorPart,
  authorsFor,
  openForms,
  withAnswers,
} from "../../server/managed/table-answer-author.mjs";
import {
  restorePlan,
  restoreRow,
  shownChange,
  undeleteRefusal,
} from "../../server/managed/table-history.mjs";
import {
  liveChange,
  liveChanges,
} from "../../server/managed/table-live-services.mjs";
import { movedSql } from "../../server/managed/table-answer-scope.mjs";
import { createTableRowServices } from "../../server/managed/table-row-services.mjs";
import {
  TableRowsError,
  answerPage,
  deleteRows,
  restoreRows,
  setRows,
} from "../../server/managed/table-rows.mjs";

const id = (tail) => `00000000-0000-4000-8000-0000000000${tail}`;
const TENANT = id("01");
const STORE = id("a1");
const ROW = id("b1");
const ROW2 = id("b2");
const ME = id("c1");
const ANN = id("c2");
const FORM = id("f1");
const guard = {
  actorId: ME,
  epoch: 1,
  credential: { kind: "session", id: id("d1"), version: 1 },
};
const passed = {
  admitted: 1,
  applied: 1,
  passed: 1,
  seq: 7,
  chk: {},
  written: [{ id: ROW, version: 2 }],
  rows: [{ id: ROW, version: 1, position: "1" }],
};
/** A transaction that records its statements and answers each with `row`. */
function recorder(row = passed) {
  const sent = [];
  return {
    sent,
    query: async (text, values) => {
      sent.push({ text, values });
      return { rows: row ? [row] : [] };
    },
  };
}
const columns = [{ key: "wish", type: "text" }];
const WRITES = {
  setRows: (db, more) =>
    setRows(db, {
      storeId: STORE,
      guard,
      columns,
      via: "browser",
      rows: [
        { id: ROW, version: 1, cells: { wish: "a" } },
        { id: ROW2, version: 1, cells: { wish: "b" } },
      ],
      ...more,
    }),
  deleteRows: (db, more) =>
    deleteRows(db, {
      storeId: STORE,
      guard,
      via: "browser",
      rows: [
        { id: ROW, version: 1 },
        { id: ROW2, version: 1 },
      ],
      ...more,
    }),
  restoreRows: (db, more) =>
    restoreRows(db, {
      storeId: STORE,
      guard,
      columns,
      via: "browser",
      rows: [
        { id: ROW, position: "1", cells: { wish: "a" }, createdBy: FORM },
        { id: ROW2, position: "2", cells: { wish: "b" }, createdBy: ANN },
      ],
      ...more,
    }),
};
const textOf = async (name, more) => {
  const db = recorder();
  await WRITES[name](db, more);
  return db.sent[0].text;
};

// --- one's own answer whose name is not shown -----------------------------------------

test("a change, a delete and an undelete of several rows with one's own hidden answer among them save nothing and say so", async () => {
  for (const [name, write] of Object.entries(WRITES)) {
    const db = recorder({
      ...passed,
      applied: 0,
      written: null,
      chk: { clashes: 0, own_hidden: 1 },
    });
    await assert.rejects(write(db), (error) => {
      assert.ok(error instanceof TableRowsError, `${name}: ${error}`);
      assert.equal(error.code, "own-hidden-answer", name);
      assert.deepEqual(error.details, { rows: 1 }, name);
      return true;
    });
    assert.equal(db.sent.length, 1, name);
  }
});

test("the statement itself writes nothing while such a row is among them, in any of its writes", async () => {
  for (const name of Object.keys(WRITES)) {
    const text = await textOf(name);
    assert.match(
      text,
      /go AS \(SELECT \* FROM chk WHERE [^)]*own_hidden=0/,
      name,
    );
    for (const [, cte] of text.matchAll(
      /\b\w+ AS \(((?:INSERT INTO|UPDATE|DELETE FROM) (?:(?! AS \()[^])*)/g,
    ))
      assert.match(cte, /\b(go|cs|cr)\b/, `${name}: ${cte.slice(0, 60)}`);
    // The fixed copies a delete goes through hang on `go` themselves: `cr` on `cs`, `cs` on it.
    for (const [, cte] of text.matchAll(/\bcs AS \(([^)]*)/g))
      assert.match(cte, /\bgo\b/, name);
    for (const [, cte] of text.matchAll(/\bcr AS \(([^)]*)/g))
      assert.match(cte, /\bcs\b/, name);
  }
  // Theirs by the form's entry, and hidden because the form stands where the person would.
  const mine =
    /\(SELECT count\(\*\) FROM l[^]*?WHERE l\.via_form IS NOT NULL AND l\.created_by=l\.via_form AND [^]*?EXISTS \(SELECT 1 FROM form_answers fe WHERE fe\.store_id=\S+ AND fe\.row_id=l\.id AND fe\.respondent=\$2::uuid\)\)::int AS own_hidden/;
  assert.match(await textOf("setRows"), mine);
  assert.match(await textOf("deleteRows"), mine);
  assert.match(
    await textOf("restoreRows"),
    /COALESCE\(fe\.respondent=\$2::uuid AND COALESCE\(x\.created_by, fe\.form_id\)=fe\.form_id, false\) AS mine/,
  );
});

test("a move alone is no change of the answer, and a change of every row is refused to nobody", async () => {
  // Only rows with cells to write are counted: a move names the mover as every move does.
  assert.match(
    await textOf("setRows"),
    /AND \(inp\.cells <> '\{\}'::jsonb OR inp\.clear <> '\[\]'::jsonb\) AND EXISTS/,
  );
  const every = await textOf("setRows", { structural: true });
  assert.match(every, /, 0 AS own_hidden,/);
  assert.match(every, /r\.id IN \(SELECT id FROM inp\) AND true AND EXISTS/);
  // Nothing but `true` opens it.
  const other = await textOf("setRows", { structural: 1 });
  assert.match(other, /AND NOT r\.private_answer AND EXISTS/);
  assert.doesNotMatch(other, /, 0 AS own_hidden,/);
});

test("the refusal sends them to My answers, and a link to an answer says why it is not kept", () => {
  const own = tableRowsError(
    new TableRowsError("own-hidden-answer", { rows: 1 }),
  );
  assert.deepEqual([own.status, own.code], [403, "forbidden"]);
  assert.equal(
    own.message,
    "You sent one of these rows yourself, through a form that does not show names. Change or erase it under My answers. Nothing was saved.",
  );
  const link = tableRowsError(
    new TableRowsError("invalid-input", { reason: "link-target" }),
  );
  assert.deepEqual([link.status, link.code], [400, "invalid-request"]);
  assert.match(
    link.message,
    /An answer cannot be linked to\. Nothing was saved\.$/,
  );
  const any = tableRowsError(
    new TableRowsError("invalid-input", { reason: "after" }),
  );
  assert.notEqual(any.message, link.message);
});

// --- a deleted answer comes back as it was --------------------------------------------

test("fault 2: an undelete brings back the answer private, marked so, and adds or changes no entry of who sent it", async () => {
  const text = await textOf("restoreRows");
  // Its own delete says whether it was private; with none left, an answer comes back private.
  assert.match(
    text,
    /COALESCE\(\(SELECT h\.before \? '@private' FROM table_row_changes h [^]*?ORDER BY h\.seq DESC LIMIT 1\), fe\.form_id IS NOT NULL\) AS private/,
  );
  assert.match(
    text,
    /INSERT INTO table_rows\([^)]*via_form, private_answer\) SELECT [^)]*inp\.form_id, inp\.private FROM inp, go/,
  );
  assert.match(
    text,
    /INSERT INTO table_row_changes[^]*?CASE WHEN inp\.private THEN jsonb_build_object\('@private', true\)/,
  );
  // The entry of who sent it comes back by the table's own trigger, and only if it is there: one
  // that was erased is not written again by anything here.
  assert.doesNotMatch(
    text,
    /(INSERT INTO|UPDATE|DELETE FROM)\s+(public\.)?form_answers/,
  );
});

test("a change, a move and a rename of a private answer are marked so on both sides", async () => {
  for (const more of [{}, { structural: true }]) {
    const text = await textOf("setRows", more);
    const c = /c AS \(INSERT INTO table_row_changes[^]*?RETURNING seq\)/.exec(
      text,
    )[0];
    assert.equal(
      c.split("CASE WHEN nw.private THEN jsonb_build_object('@private', true)")
        .length - 1,
      2,
    );
    assert.match(text, /r\.private_answer AS private/);
  }
});

// --- restoring, for somebody who sees answers and somebody who does not ---------------

const plan = (more) =>
  restorePlan({
    ids: [ROW, ROW2],
    current: new Map([
      [ROW, { cells: { wish: "b" }, position: "1", version: 3, private: true }],
    ]),
    then: new Map([
      [ROW, { exists: true, cells: { wish: "a", "@position": "1" } }],
      [
        ROW2,
        {
          exists: true,
          cells: { wish: "c", "@position": "2", "@private": true },
        },
      ],
    ]),
    keys: ["wish"],
    privateIds: new Set([ROW2]),
    ...more,
  });

test("a restore lists and writes answers only for somebody who sees them", () => {
  assert.deepEqual(plan(), { list: [], change: [], remove: [], add: [] });
  const seen = plan({ sees: true });
  assert.deepEqual(seen.change, [
    { id: ROW, version: 3, cells: { wish: "a" } },
  ]);
  assert.deepEqual(seen.add, [
    { id: ROW2, position: "2", cells: { wish: "c" } },
  ]);
  assert.deepEqual(
    seen.list.map(({ rowId, action }) => [rowId, action]),
    [
      [ROW, "change"],
      [ROW2, "add"],
    ],
  );
  assert.doesNotMatch(JSON.stringify(seen), /@private/);
});

test("one answer's restore and undelete are a row never seen without the right, and a row with it", async () => {
  const run = (row, isPrivate, sees) =>
    restoreRow(
      { query: async () => ({ rows: [{ since: 2, private: isPrivate }] }) },
      { store: STORE, rowId: ROW, seq: 5, scope: "row", row, sees },
    );
  const now = { cells: {}, position: "1", version: 1, private: true };
  await assert.rejects(run(now, false, false), { code: "not-found" });
  await assert.rejects(run(undefined, true, false), { code: "not-found" });
  assert.deepEqual(await run(now, false, true), { absent: false });
  assert.deepEqual(await run(undefined, true, true), { absent: true });

  const last = { deleted: true, private: true, placed: true, kept: true };
  assert.equal(undeleteRefusal({ live: now, last }), "unknown");
  assert.equal(undeleteRefusal({ live: now, last, sees: true }), "live");
  assert.equal(undeleteRefusal({ live: null, last }), "unknown");
  assert.equal(undeleteRefusal({ live: null, last, sees: true }), null);
  assert.equal(
    undeleteRefusal({ live: null, last: { ...last, kept: false }, sees: true }),
    "expired",
  );
});

// --- whom a row, a change and a clash name --------------------------------------------

/** The policy fixture with forms in it: `facts`, its people, and `c` as the services have it. */
function policy() {
  const f = fixture();
  const forms = {
    [FORM]: { folderId: "team", title: "Wishes" },
    [id("f2")]: { folderId: "restricted", title: "Closed" },
    [id("f3")]: { folderId: "team", title: "Binned", deletedAt: NOW - 1 },
    [id("f4")]: { folderId: "team", title: "No form", kind: "table" },
  };
  for (const [one, more] of Object.entries(forms)) {
    const revision = `rev-${one}`;
    f.facts.documents[one] = {
      ...structuredClone(f.facts.documents.shared),
      id: one,
      kind: "form",
      headRevisionId: revision,
      publicationId: null,
      ...more,
    };
    f.facts.revisions[revision] = {
      ...structuredClone(f.facts.revisions.draft),
      id: revision,
      documentId: one,
      reviewBasePublicationId: null,
    };
    f.facts.history[one] = [revision];
  }
  const loads = [];
  const c = {
    load: async (_tx, _actor, _state, _action, resource) => {
      loads.push(resource.id);
      if (!f.facts.documents[resource.id]) throw new StoreError("not-found");
      return f.facts;
    },
    decide(facts, actor, now, action, resource, operation = {}) {
      const decision = evaluatePolicy({
        actor,
        facts,
        now,
        action,
        resource,
        operation,
      });
      if (!decision.allowed) throw new StoreError("not-found");
    },
  };
  const named = [];
  const tx = {
    comments: {
      peopleNames: async ({ tenantId, ids }) => {
        assert.equal(tenantId, TENANT);
        named.push(ids);
        return ids.includes(ANN) ? [{ id: ANN, displayName: "Ann" }] : [];
      },
    },
  };
  const as = (who) => ({
    c,
    tenantId: TENANT,
    actor: f.actors[who],
    state: { now: NOW },
  });
  return { tx, c, as, loads, named };
}
const ALL = [FORM, id("f2"), id("f3"), id("f4"), id("f9")];

test("a form is named only to somebody who may open it now", async () => {
  const w = policy();
  const open = async (who) => [
    ...(await openForms(w.tx, w.as(who), [...ALL, FORM])).values(),
  ];
  assert.deepEqual(await open("bob"), [{ id: FORM, name: "Wishes" }]);
  assert.equal(w.loads.length, ALL.length, "each form once");
  assert.deepEqual(await open("restricted-owner"), [
    { id: id("f2"), name: "Closed" },
  ]);
  // The draft is asked for by itself too: a right to read that came some other way names no form.
  const lenient = { ...w.as("bob"), c: { ...w.c, decide: () => {} } };
  assert.deepEqual(
    [...(await openForms(w.tx, lenient, [FORM, id("f2")])).keys()],
    [FORM],
  );
  // An outage is no "may not open": it is not turned into an answer.
  const broken = {
    ...w.as("bob"),
    c: {
      ...w.c,
      load: async () => {
        throw new StoreError("store-unavailable");
      },
    },
  };
  await assert.rejects(openForms(w.tx, broken, [FORM]), {
    code: "store-unavailable",
  });
});

test("an author who is no person is a form: its id is never sent to somebody who may not open it", async () => {
  const w = policy();
  const authors = await authorsFor(w.tx, w.as("bob"), [
    ANN,
    FORM,
    id("f2"),
    null,
    ANN,
  ]);
  assert.deepEqual(w.named, [[ANN, FORM, id("f2")]]);
  assert.deepEqual(authors.get(ANN), {
    person: { id: ANN, displayName: "Ann" },
  });
  assert.deepEqual(actorPart(authors, ANN), { actor: ANN });
  assert.deepEqual(actorPart(authors, FORM), {
    actor: null,
    through: { form: { id: FORM, name: "Wishes" } },
  });
  // Not openable, and an id nobody looked up: no id, no name.
  for (const closed of [id("f2"), id("77")])
    assert.deepEqual(actorPart(authors, closed), {
      actor: null,
      through: { form: null },
    });
  assert.equal((await authorsFor(w.tx, w.as("bob"), [null])).size, 0);
  assert.equal(w.named.length, 1, "nobody to name: nothing is read");
});

test("a row says who sent an ordinary answer and when, and only through which form for a hidden name", async () => {
  const at = new Date("2027-01-02T08:00:00.000Z");
  const row = (formId, by) => ({
    id: ROW,
    cells: {},
    answer: { formId, by, at },
  });
  const plain = { id: ROW2, cells: {} };
  const w = policy();
  const shown = async (who, rows) =>
    (await withAnswers(w.tx, w.as(who), rows)).map(({ answer }) => answer);
  const form = { id: FORM, name: "Wishes" };
  const when = at.toISOString();
  assert.deepEqual(
    await shown("bob", [row(FORM, ANN), row(FORM, null), plain]),
    [
      { form, by: { id: ANN, displayName: "Ann" }, at: when },
      { form, by: null, at: when },
      undefined,
    ],
  );
  const [closed] = await shown("bob", [row(id("f2"), null)]);
  assert.deepEqual(closed, { form: null, by: null, at: when });
  // Somebody who is no person here any more is not sent as an id.
  const [gone] = await shown("bob", [row(FORM, id("c9"))]);
  assert.deepEqual(gone, { form, by: null, at: when });
  // No answer among them: no read at all.
  const quiet = policy();
  const rows = [plain];
  assert.equal(await withAnswers(quiet.tx, quiet.as("bob"), rows), rows);
  assert.deepEqual([quiet.loads, quiet.named], [[], []]);
});

test("a change in the history names whom it is given, and the log's own id only where nobody was asked", () => {
  const change = {
    seq: "4",
    at: new Date(0),
    actor: FORM,
    via: "form",
    before: null,
    after: { wish: "a", "@position": "1", "@private": true },
  };
  const hidden = shownChange(change, ["wish"], {
    actor: null,
    through: { form: null },
  });
  assert.deepEqual(hidden, {
    seq: 4,
    at: "1970-01-01T00:00:00.000Z",
    actor: null,
    through: { form: null },
    via: "form",
    kind: "add",
    before: null,
    after: { wish: "a" },
  });
  assert.equal(shownChange(change, ["wish"]).actor, FORM);
});

// --- live changes ---------------------------------------------------------------------

const live = (more) => ({
  seq: 4,
  rowId: ROW,
  author: FORM,
  hidden: true,
  name: "",
  via: "form",
  at: "t",
  added: true,
  deleted: false,
  was: [],
  after: { wish: "a", "@position": "1", "@private": true },
  private: true,
  version: 1,
  ...more,
});
const reader = { keys: ["wish"], linkKeys: [] };

test("a live change of a hidden answer names the form at most, and nobody in people", () => {
  const see = (more) =>
    liveChanges({ rows: [live()] }, { ...reader, answers: true, ...more });
  const open = see({
    forms: new Map([[FORM, { id: FORM, name: "Wishes" }]]),
  });
  assert.equal(open.changes[0].author, null);
  assert.deepEqual(open.changes[0].through, {
    form: { id: FORM, name: "Wishes" },
  });
  assert.deepEqual(open.people, []);
  const closed = see();
  assert.deepEqual(closed.changes[0].through, { form: null });
  assert.equal(JSON.stringify(closed).includes(FORM), false);
  // Somebody who changes it in the table is named, as with any row.
  const changed = liveChanges(
    { rows: [live({ author: ANN, hidden: false, name: "Ann", added: false })] },
    { ...reader, answers: true },
  );
  assert.equal(changed.changes[0].author, ANN);
  assert.equal(Object.hasOwn(changed.changes[0], "through"), false);
  assert.deepEqual(changed.people, [{ id: ANN, displayName: "Ann" }]);
});

test("a live change of a private answer is nothing to somebody who does not see answers", () => {
  for (const answers of [undefined, false, null, "yes"]) {
    assert.equal(liveChange(live(), { ...reader, answers }), null);
    assert.deepEqual(liveChanges({ rows: [live()] }, { ...reader, answers }), {
      changes: [],
      people: [],
    });
  }
  // No mark of the store's own reaches anybody who does.
  const seen = JSON.stringify(liveChange(live(), { ...reader, answers: true }));
  assert.doesNotMatch(seen, /@|private/);
});

// --- a third person learns nothing from a refusal or an undo --------------------------

test("what everybody else reads of a hidden answer is the same whoever sent it", async () => {
  const w = policy();
  const bob = w.as("bob");
  // The row, its first change and a live change hold the form where a person would stand, so two
  // answers by two people differ in nothing but their ids, cells and times.
  const told = async () => {
    const authors = await authorsFor(w.tx, bob, [FORM]);
    const [row] = await withAnswers(w.tx, bob, [
      { id: ROW, answer: { formId: FORM, by: null, at: new Date(0) } },
    ]);
    return JSON.stringify([
      row,
      shownChange(
        { seq: 1, at: new Date(0), via: "form", before: null, after: {} },
        ["wish"],
        actorPart(authors, FORM),
      ),
      liveChange(live(), { ...reader, answers: true }),
    ]);
  };
  const text = await told();
  for (const person of [ME, ANN, "Ann", "respondent"])
    assert.equal(text.includes(person), false, person);
  // The refusal of their own row is one statement that answers them alone: it asks for the
  // actor's own entry, never for anybody else's, and its error holds a count and no id.
  const db = recorder({ ...passed, applied: 0, chk: { own_hidden: 1 } });
  const error = await WRITES.setRows(db).catch((e) => e);
  assert.doesNotMatch(
    JSON.stringify([error.message, error.details]),
    /[0-9a-f]{8}-/,
  );
  for (const [, person] of db.sent[0].text.matchAll(/fe\.respondent=(\S+?)\)/g))
    assert.equal(person, "$2::uuid");
  // Undoing somebody else's change goes through the same statement: for them it is refused, for
  // anybody else it is their own change, with their own name.
  const undo = recorder();
  await WRITES.setRows(undo);
  assert.match(
    undo.sent[0].text,
    /INSERT INTO table_row_changes\([^)]*\) SELECT [^]*?nw\.id, \$2::uuid,/,
  );
});

// --- My answers -----------------------------------------------------------------------

test("My answers still lists an answer that somebody changed in the table, and says so", async () => {
  const entry = (changed) => ({
    store_id: STORE,
    id: ROW,
    cells: { wish: "b" },
    private_answer: true,
    changed,
    at: "2027-01-02T08:00:00.000000Z",
  });
  const page = async (row) => {
    const db = recorder(row);
    const answer = await answerPage(db, {
      storeIds: [STORE],
      subjectId: ME,
      limit: 5,
    });
    return { row: answer.rows[0], text: db.sent[0].text };
  };
  const { row, text } = await page(entry(true));
  assert.equal(row.changed, true);
  assert.deepEqual(row.cells, { wish: "b" });
  assert.equal((await page(entry(false))).row.changed, false);
  assert.equal((await page(entry(null))).row.changed, false);
  // By somebody else than who stands in the row (the form, for a hidden name), a change of a cell:
  // neither its add, nor a move.
  assert.match(text, /c\.actor<>r\.created_by/);
  assert.match(text, /c\.before IS NOT NULL AND c\.after IS NOT NULL/);
  assert.match(text, /WHERE left\(k, 1\) <> '@'/);
  // Found by its entry, whoever wrote the row last.
  assert.match(text, /form_answers fe\s+WHERE fe\.respondent=\$2::uuid/);
  assert.doesNotMatch(text, /updated_by/);
});

// --- the three faults this slice mended -----------------------------------------------

const wishes = `table: 1
title: Wishes
one: wish
rows: { change: contributors }
columns:
  - { key: no, label: No, type: text }
  - { key: size, label: Size, type: choice, options: [S, M] }
views:
  - { id: all, name: All, kind: grid }
`;

/** A table in the team folder: Bob works on its draft, Alice reads its publication. */
function wishesWorld({
  named = [],
  clashes = null,
  people: known = [],
  first = [],
  ...more
} = {}) {
  const f = fixture();
  const ids = {
    table: randomUUID(),
    store: randomUUID(),
    revision: randomUUID(),
    publication: randomUUID(),
    bob: id("e1"),
    alice: id("e2"),
  };
  f.facts.documents[ids.table] = {
    ...structuredClone(f.facts.documents.shared),
    id: ids.table,
    kind: "table",
    headRevisionId: ids.revision,
    publicationId: ids.publication,
  };
  f.facts.revisions[ids.revision] = {
    ...structuredClone(f.facts.revisions.draft),
    id: ids.revision,
    documentId: ids.table,
    reviewBasePublicationId: null,
  };
  f.facts.history[ids.table] = [ids.revision];
  f.facts.proposals[ids.publication] = {
    ...structuredClone(f.facts.proposals.q7),
    id: ids.publication,
    targetDocumentId: ids.table,
    submittedDocumentId: ids.table,
    submittedRevisionId: ids.revision,
  };
  f.facts.publications[ids.publication] = {
    ...structuredClone(f.facts.publications.p7),
    id: ids.publication,
    documentId: ids.table,
    revisionDocumentId: ids.table,
    revisionId: ids.revision,
    proposalId: ids.publication,
  };
  const swap = (value) =>
    JSON.parse(
      JSON.stringify(value)
        .replaceAll('"alice"', `"${ids.alice}"`)
        .replaceAll('"bob"', `"${ids.bob}"`),
    );
  const facts = swap(f.facts);
  const people = {
    bob: { ...swap(f.actors.bob), sessionId: randomUUID() },
    alice: { ...swap(f.actors.alice), sessionId: randomUUID() },
  };
  const sent = [];
  const answers = [
    ...first,
    [
      /^SELECT source_bytes FROM revisions/,
      () => [{ source_bytes: Buffer.from(wishes) }],
    ],
    // The newest version, as a write reads it again: nobody saved another meanwhile.
    [/ AS home\b/, () => [{ id: ids.revision, home: ids.table, shown: null }]],
    [/table_publication_answers/, () => [{ answers: { rows: "move" } }]],
    [/^SELECT st\.row_count/, () => [{ row_count: "5" }]],
    [/^SELECT change_seq FROM table_stores/, () => [{ change_seq: "7" }]],
    [/ AS word, /, () => named],
    [
      /^WITH g AS/,
      () => [
        {
          ...passed,
          ...(clashes ? { applied: 0, clashes } : {}),
          written: named.map((row) => ({ id: row.id, version: 2 })),
        },
      ],
    ],
    [/s\.kind='copy'|s\.shown_in=|published_as/, () => []],
    [/FROM table_stores/, () => [{ id: ids.store }]],
  ];
  const tx = {
    ...more,
    policyEpoch: 1,
    comments: {
      peopleNames: async ({ ids: asked }) =>
        known.filter((one) => asked.includes(one.id)),
    },
    async query(text, values = []) {
      sent.push({ text, values });
      const found = answers.find(([at]) => at.test(text));
      if (!found)
        throw new Error(`unexpected statement: ${text.slice(0, 120)}`);
      return { rows: found[1](values) };
    },
  };
  const run = async (fn) => {
    try {
      return await fn(tx);
    } catch (error) {
      throw storeError(error);
    }
  };
  const services = createTableRowServices({
    context: {
      settings: { tenantId: TENANT, limits: { maxFolderDepth: 8 } },
      store: { read: run, transaction: run },
      authenticate: async (_tx, actor) => ({
        actor,
        now: NOW,
        readBudget: { metadataBytes: "0" },
      }),
      load: async () => facts,
      decide: policy().c.decide,
    },
  });
  const at = (pattern) => sent.filter(({ text }) => pattern.test(text));
  return { ids, tx, people, services, at };
}

test("fault 1: the row count of a published table does not count its private answers", async () => {
  const counted = async (who) => {
    const w = wishesWorld();
    const answer = await w.services.overview(w.tx, {
      actor: w.people[who],
      state: { now: NOW, actor: w.people[who] },
      documentId: w.ids.table,
    });
    assert.equal(answer.rows, 5);
    return w.at(/^SELECT st\.row_count/)[0].text;
  };
  const SEEN_BY_INDEX =
    "(SELECT count(*) FROM table_rows r WHERE r.store_id=st.id AND r.via_form IS NOT NULL AND r.private_answer)";
  const from = " AS row_count FROM table_stores st WHERE st.id=$1::uuid";
  // Every private answer is taken off for her, counted by the index of the answers alone.
  assert.equal(
    await counted("alice"),
    `SELECT st.row_count - ${SEEN_BY_INDEX}${from}`,
  );
  // He reads the draft: nothing is counted for him, unless the table's rows are in Public.
  assert.equal(
    await counted("bob"),
    `SELECT st.row_count - CASE WHEN ${movedSql("st")} THEN ${SEEN_BY_INDEX} ELSE 0 END${from}`,
  );
});

// Red with `return true` in `readsAnswers` (table-row-services.mjs).
test("the plan says how many private answers there are only to somebody who is shown them", async () => {
  const planned = async (moved) => {
    const w = wishesWorld({
      first: [
        [/^SELECT count\(\*\)::int AS n FROM table_rows/, () => [{ n: 2 }]],
        [/ AS moved FROM table_stores s WHERE s\.id=/, () => moved],
        [/^SELECT .*row_count.* AS n FROM table_stores/, () => [{ n: 5 }]],
        [/^WITH RECURSIVE up/, () => [{ personal: false, shared: false }]],
      ],
      readModels: {
        withMetadataBudget: () => ({
          folders: { areaSlots: async () => [] },
          metadataConsumption: () => ({ total: 0 }),
        }),
      },
    });
    const plan = await w.services.publishPlan({
      actor: w.people.bob,
      documentId: w.ids.table,
    });
    assert.equal(plan.rowCount, 5);
    const asked = w.at(/ AS moved FROM table_stores s /);
    assert.equal(asked[0].text.includes(movedSql("s")), true);
    return plan.privateAnswers;
  };
  assert.equal(await planned([{ moved: false }]), 2);
  // Its rows were in Public and it was taken out again: who keeps it there is not shown them.
  assert.equal(await planned([{ moved: true }]), 0);
  assert.equal(await planned([]), 0);
});

test("a refused delete never names the form in place of who changed the row, and names a person", async () => {
  const at = "2026-12-30T10:00:00.000Z";
  const w = wishesWorld({
    people: [{ id: ANN, displayName: "Ann" }],
    clashes: [
      { id: ROW, found: true, version: 3, updatedBy: FORM, updatedAt: at },
      { id: ROW2, found: true, version: 2, updatedBy: ANN, updatedAt: at },
    ],
  });
  const error = await w.services
    .remove({
      actor: w.people.bob,
      documentId: w.ids.table,
      rows: [
        { rowId: ROW, version: 1 },
        { rowId: ROW2, version: 1 },
      ],
    })
    .then(
      () => assert.fail("the delete was not refused"),
      (refused) => refused,
    );
  const sent = tableRowsError(error);
  assert.deepEqual([sent.status, sent.code], [409, "cell-changed"]);
  assert.deepEqual(
    sent.details.rows.map((row) => [row.id ?? row.rowId, row.updatedBy]),
    [
      [ROW, null],
      [ROW2, ANN],
    ],
  );
  for (const one of [error, sent])
    assert.ok(
      !`${one.message} ${JSON.stringify(one.details)}`.includes(FORM),
      JSON.stringify(one.details),
    );
});

test("fault 3: the rename of a choice reaches private answers, and counts only those the saver sees", async () => {
  const w = wishesWorld({
    named: [
      { id: ROW, version: 1, word: "S", shown: true },
      { id: ROW2, version: 4, word: "S", shown: false },
    ],
  });
  const answer = await w.services.renameChoiceCells(w.tx, {
    actor: w.people.bob,
    documentId: w.ids.table,
    yaml: wishes.replace("[S, M]", "[Small, M]"),
    renames: [{ key: "size", from: "S", to: "Small" }],
  });
  assert.deepEqual(answer, [{ key: "size", from: "S", to: "Small", rows: 1 }]);
  const [read] = w.at(/ AS word, /);
  const where = read.text.slice(read.text.indexOf(" WHERE r.store_id"));
  assert.doesNotMatch(where, /private_answer/);
  const [write] = w.at(/^WITH g AS/);
  const rows = JSON.parse(
    write.values.find((v) => typeof v === "string" && v.startsWith("[{")),
  );
  assert.deepEqual(
    rows.map(({ id: row, cells }) => [row, cells]),
    [
      [ROW, { size: "Small" }],
      [ROW2, { size: "Small" }],
    ],
  );
  // The row store takes both, one of them being the saver's own answer or not.
  assert.match(write.text, /IN \(SELECT id FROM inp\) AND true AND EXISTS/);
  assert.match(write.text, /, 0 AS own_hidden,/);
});
