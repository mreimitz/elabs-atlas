import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  ASKED_TYPES,
  formSettings,
  isFormOpen,
  questionsOf,
  showsTotals,
  startingCells,
} from "../../src/spec/form-source.mjs";
import {
  TABLE_LIMIT_DEFAULTS,
  TableRowsError,
  addRows,
  fitCell,
  rowsByName,
  runStatement,
  setRows,
} from "./table-rows.mjs";

/**
 * DG-590 (slice 590-B1): the storage of form answers (migration 179; RS-45
 * contract, sections 4.2 and 5). An answer is a row of the form's table with
 * `via_form`, written by table-rows.mjs `addRows`, and an entry in
 * `form_answers` that says whose it is.
 *
 * What the caller has decided before it calls anything here: that the person
 * (`guard.actorId`, `respondentId`) may answer this form (`form.answer`), and
 * which form, table and store belong together. Nothing here looks a form up,
 * decides who may answer, or knows a route. Every function takes `tx`, a store
 * transaction: it holds the policy lock and sees one state.
 *
 * Common arguments:
 * - `published`: `{ formId, form, questions, fixedNames, closed }`, the form as
 *   published. Anything but `closed: false` is closed.
 * - `table`: the table's CURRENT definition as plain data, `lists` the shared
 *   choice lists of its workbook. A question whose column is gone, or is of
 *   another type now, is no question any more.
 * - `links`: by question key, `{ targetStoreId, nameColumn }`: the row store a
 *   link column points to (null while that table has no rows) and the plain
 *   column naming its rows (null when the names are worked out). A link
 *   question without it keeps the words only.
 * - `day`: today, `YYYY-MM-DD`, in the organization's time zone.
 *
 * The person who answers must learn nothing about the table. So:
 * - Refusals are `TableRowsError`s with a code and, for the person's own input,
 *   `{ reason, key }`: `form-closed`, `already-answered`, `not-own-answer`,
 *   `invalid-input`, `capacity-exceeded` (without which limit). What the row
 *   store says beyond that never leaves (`refusal`). `hidden-names-unavailable`
 *   is not about the person: see `sendAnswer`. The store's transaction wraps
 *   every error thrown inside it, so the caller must unwrap it with `rowsCause`
 *   (table-row-services.mjs) outside the transaction; otherwise every refusal
 *   becomes a 503.
 * - Whether a typed name was recognised shows in no answer, no refusal and no
 *   size limit. Writing the link takes one more write, so its duration is not
 *   covered.
 * - What a function returns under `answer` or `answers` may go to the person.
 *   `seq`, the table's change number, is for the caller's own notices only.
 */

/** Answers one read of a person's own answers gives at most. */
export const OWN_ANSWERS_MAX = 200;
/** Bytes by which a link entry with a row id is longer in the store than one without. */
const LINK_ID_BYTES = 46;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const nameKey = (text) => text.trim().toLowerCase();

const wrong = (reason, key) =>
  new TableRowsError("invalid-input", {
    reason,
    ...(key === undefined ? {} : { key: String(key).slice(0, 64) }),
  });
const notOwn = () => new TableRowsError("not-own-answer");
const idOf = (value, what) => {
  if (typeof value !== "string" || !UUID.test(value))
    throw new TypeError(`${what} is not an id.`);
  return value.toLowerCase();
};

/**
 * Locks the row store an answer goes to, before anything is decided about it,
 * and answers `{ documentId }`: the document whose rows these are now.
 * Publishing a table takes this same lock (table-publishing.mjs), counts the
 * private answers under it and then points the store to the published
 * document. So `tablePublic` of `sendAnswer` must be decided from the document
 * this answers, in the same transaction: a publish then waits and finds the
 * private answer, or came first and is seen here.
 *
 * For `sendAnswer` and `changeAnswer` alike, the caller reads the form as
 * published (`published`, its `closed` with it) and the table's current
 * definition after this lock, in the same transaction, not before: what was
 * read before can have changed while this waited, and an answer would go into
 * a form that has been closed since. DG-593: a save that changes a column's
 * type holds this lock too, so a definition read after it stays true, and an
 * answer needs no check of its own (table-type-check.mjs). A table without a
 * store gets one first (`createStore`, which locks the document and, told the
 * `publishedAs` the caller read, makes none beside rows that went to Public:
 * the caller then does the whole answer again).
 */
export async function lockAnswerStore(tx, { storeId }) {
  const { rows } = await runStatement(
    tx,
    "SELECT document_id FROM table_stores WHERE id=$1::uuid AND kind='table' FOR NO KEY UPDATE",
    [idOf(storeId, "storeId")],
  );
  if (!rows.length) throw new TableRowsError("form-closed");
  return { documentId: rows[0].document_id };
}

function openOrRefuse(published, day) {
  if (!isFormOpen(published.form, day, { closed: published.closed !== false }))
    throw new TableRowsError("form-closed");
}

/**
 * The published questions the table can still take, by key: the question as
 * asked and `now`, its column as it is now.
 */
export function liveQuestions(published, table, lists) {
  const now = new Map(
    questionsOf(
      { questions: published.questions.map((q) => q.key) },
      table,
      lists,
    ).map((q) => [q.key, q]),
  );
  return new Map(
    published.questions
      .filter(
        (q) => ASKED_TYPES.includes(q.type) && now.get(q.key)?.type === q.type,
      )
      .map((q) => [q.key, { ...q, now: now.get(q.key) }]),
  );
}

/** A text the store can hold: no NUL and no half character, which jsonb refuses. */
function textOf(value, key, limits) {
  if (
    typeof value !== "string" ||
    value.includes("\u0000") ||
    !value.isWellFormed()
  )
    throw wrong("does-not-fit", key);
  if (value.length > limits.charactersPerCell) throw wrong("too-long", key);
  return value;
}

/**
 * One value as sent: null when empty, the words of a link question as a list,
 * else what the cell stores. A form is strict where a table cell is not:
 * whatever does not fit is refused.
 *
 * Of a person question only the form of the id is checked, not whose it is:
 * the caller proves before it calls that the id is a person of the workspace.
 *
 * `kept`: the words the person reads back from their answer now. A published
 * name that is no longer on the list may stay when it is one of them. Only
 * words the person is shown: another one accepted would tell what the table
 * holds.
 */
function checkValue(question, value, fixedNames, limits, kept = []) {
  const { key, type } = question;
  if (value === null || value === undefined) return null;
  if (type === "link") {
    const words = (Array.isArray(value) ? value : [value])
      .map((word) => textOf(word, key, limits))
      .filter((word) => word.trim());
    if (!words.length) return null;
    if (
      (words.length > 1 && !(question.many && question.now.many)) ||
      words.length > limits.linksPerCell
    )
      throw wrong("too-many", key);
    if (question.names === "fixed") {
      const listed = new Set([
        ...namesOf(fixedNames, key).map((n) => n.name),
        ...kept,
      ]);
      if (words.some((word) => !listed.has(word)))
        throw wrong("not-a-name", key);
    }
    return words;
  }
  if (typeof value === "string") {
    textOf(value, key, limits);
    if (!value.trim()) return null;
  }
  const fits =
    type === "check"
      ? typeof value === "boolean"
      : type === "number"
        ? ["number", "string"].includes(typeof value) &&
          (typeof value === "string" || Number.isFinite(value))
        : typeof value === "string";
  if (!fits) throw wrong("does-not-fit", key);
  // Only a choice that was asked: one the table got since must not be found
  // out by trying.
  if (type === "choice" && !question.options?.includes(value))
    throw wrong("does-not-fit", key);
  const stored = fitCell({ ...question.now }, value, limits);
  if (stored !== null && typeof stored === "object")
    throw wrong("does-not-fit", key);
  return stored;
}

const namesOf = (fixedNames, key) =>
  Object.hasOwn(fixedNames ?? {}, key) ? fixedNames[key] : [];

/**
 * The answers as sent, unchecked: a Map of every live question's key to its
 * value, null where none came. Refuses what is no answer at all and a question
 * that was not asked; neither depends on any row.
 */
function sentAnswers(live, answers) {
  if (!answers || typeof answers !== "object" || Array.isArray(answers))
    throw wrong("answers");
  for (const key of Object.keys(answers))
    if (!live.has(key)) throw wrong("not-asked", key);
  return new Map(
    [...live.keys()].map((key) => [
      key,
      Object.hasOwn(answers, key) ? (answers[key] ?? null) : null,
    ]),
  );
}

/** Bytes of `value` as PostgreSQL writes jsonb as text, never fewer. */
function jsonBytes(value) {
  if (Array.isArray(value))
    return value.reduce((n, v) => n + jsonBytes(v) + 2, 2);
  if (value && typeof value === "object")
    return Object.entries(value).reduce(
      (n, [k, v]) => n + jsonBytes(k) + jsonBytes(v) + 4,
      2,
    );
  if (typeof value === "number") {
    const text = String(value);
    return /e/.test(text) ? 330 : text.length;
  }
  return Buffer.byteLength(JSON.stringify(value));
}

/**
 * The cells of `values`, with each name linked where it names a row: a fixed
 * name to the row it was published with, a typed one to the only row of that
 * name. A name that fits no row or several, or a row this cell already names,
 * stays as words, silently. `before`, the cells as they are, keeps a word that
 * was there linked to what it was linked to.
 */
async function cellsOf(
  tx,
  { live, values, published, links, limits, before = {} },
) {
  const cells = {};
  let padding = 0;
  let widest = [null, 0];
  for (const [key, value] of values) {
    if (value === null) continue;
    const question = live.get(key);
    if (question.type !== "link") cells[key] = value;
    else {
      const found = await rowsNamed(tx, question, value, published, links);
      const had = new Map(
        ownEntries(before[key])
          .filter((entry) => entry.id)
          .map((entry) => [entry.t, entry.id]),
      );
      const used = new Set();
      cells[key] = value.map((t) => {
        const id = had.get(t) ?? found(t);
        if (!id || used.has(id)) return { t };
        used.add(id);
        return { id, t };
      });
    }
    const size = jsonBytes(cells[key]) + paddingOf(cells[key]);
    if (size > widest[1]) widest = [key, size];
    padding += paddingOf(cells[key]);
  }
  if (jsonBytes(cells) + padding > limits.bytesPerRow)
    throw wrong("too-long", widest[0]);
  return cells;
}

/**
 * What a link cell would be longer by with every name linked. Counted toward
 * the row's limit, so that no length tells a recognised name from another.
 */
const paddingOf = (cell) =>
  Array.isArray(cell)
    ? cell.filter((entry) => !entry.id).length * LINK_ID_BYTES
    : 0;
const paddingOfAll = (cells) =>
  Object.values(cells).reduce((n, cell) => n + paddingOf(cell), 0);

/** For one link question, the row id each of its words names, or undefined. */
async function rowsNamed(tx, question, words, published, links) {
  const link = Object.hasOwn(links, question.key) ? links[question.key] : null;
  if (!link?.targetStoreId) return () => undefined;
  if (question.names === "fixed") {
    const listed = namesOf(published.fixedNames, question.key);
    return (word) => {
      const same = listed.filter((n) => n.name === word);
      return same.length === 1 ? same[0].id : undefined;
    };
  }
  if (!link.nameColumn) return () => undefined;
  const rows = await rowsByName(tx, {
    storeId: link.targetStoreId,
    column: link.nameColumn,
    texts: words,
    each: 2,
  });
  return (word) => {
    const same = rows.get(nameKey(word)) ?? [];
    return same.length === 1 ? same[0].id : undefined;
  };
}

/** The columns the row store writes, for the keys of `cells`. */
function columnsFor(cells, table, lists, links) {
  return questionsOf({ questions: Object.keys(cells) }, table, lists).map(
    (column) =>
      column.type === "link"
        ? {
            ...column,
            targetStoreId: Object.hasOwn(links, column.key)
              ? (links[column.key].targetStoreId ?? null)
              : null,
          }
        : column,
  );
}

/**
 * Runs `write(cells)`; a row that a name was linked to and that is gone by the
 * time of the write leaves its words in place, silently. The refused write
 * wrote nothing, so it runs again: once with those names unlinked, then, should
 * more rows have gone, with none linked.
 */
async function withoutLost(cells, write) {
  let now = cells;
  for (let attempt = 0; ; attempt++)
    try {
      return await write(now);
    } catch (error) {
      if (error?.details?.reason !== "link-target" || attempt > 1) throw error;
      const lost = new Set(
        error.details.links.map((l) => `${l.key} ${l.link}`),
      );
      now = Object.fromEntries(
        Object.entries(now).map(([key, cell]) => [
          key,
          Array.isArray(cell)
            ? cell.map((entry) =>
                entry.id && (attempt === 1 || lost.has(`${key} ${entry.id}`))
                  ? { t: entry.t }
                  : entry,
              )
            : cell,
        ]),
      );
    }
}

/** What the row store refused, as the person who answers may hear it. */
function refusal(error) {
  if (!(error instanceof TableRowsError)) return error;
  switch (error.code) {
    case "already-answered":
    case "credential-revoked":
    case "policy-changed":
    case "transaction-retry-required":
      return error;
    // The table is in the Trash or gone: the form takes no answers.
    case "table-gone":
      return new TableRowsError("form-closed");
    case "capacity-exceeded":
      return new TableRowsError("capacity-exceeded");
    // The row went, or is not this person's answer of this form.
    case "cell-changed":
      return notOwn();
    default:
      return wrong("answers");
  }
}

/**
 * Sends one answer: `answers` is `{ [question key]: value }`, a link question's
 * value a name or, where the question takes many, a list of names. Everything is checked
 * before anything is written; then the row, its change (`via: "form"`) and its
 * `form_answers` entry are one statement (`addRows`), so a form that takes one
 * answer a person refuses the second (`already-answered`) without a trace, also
 * when two arrive at the same moment.
 *
 * `tablePublic`: whether the table's rows are in Public now, decided from
 * `lockAnswerStore` in this transaction. Exactly true or false: a private table
 * marks the answer private, and no other value is guessed at.
 *
 * That the id sent to a person question is a person of the workspace is the
 * caller's to prove (`checkValue`).
 *
 * A form that hides names (`hideNames`) is refused `hidden-names-unavailable`
 * unless `hiddenNames` is exactly true. Only the tests pass it: no answer may
 * hide its name before every read of the table says "through the form" where a
 * person stood. The slice that builds those reads (590-B2) removes this.
 *
 * Answers `{ answer: { id }, seq }`.
 */
export async function sendAnswer(
  tx,
  {
    guard,
    published,
    storeId,
    table,
    lists = {},
    links = {},
    answers,
    tablePublic,
    day,
    limits = TABLE_LIMIT_DEFAULTS,
    hiddenNames = false,
  },
) {
  if (typeof tablePublic !== "boolean")
    throw new TypeError("tablePublic is true or false.");
  const { once, hideNames } = formSettings(published.form);
  if (hideNames && hiddenNames !== true)
    throw new TableRowsError("hidden-names-unavailable");
  openOrRefuse(published, day);
  const live = liveQuestions(published, table, lists);
  const values = new Map(
    [...sentAnswers(live, answers)].map(([key, value]) => [
      key,
      checkValue(live.get(key), value, published.fixedNames, limits),
    ]),
  );
  for (const q of live.values())
    if (q.required && values.get(q.key) === null)
      throw wrong("required", q.key);
  if ([...values.values()].every((value) => value === null))
    throw wrong("required");
  const given = await cellsOf(tx, { live, values, published, links, limits });
  const id = randomUUID();
  const starting = startingCells(published.form, table, lists);
  try {
    const { seq } = await withoutLost({ ...starting, ...given }, (cells) =>
      addRows(tx, {
        storeId,
        guard,
        columns: columnsFor(cells, table, lists, links),
        rows: [{ id, cells }],
        via: "form",
        limits,
        answer: {
          formId: published.formId,
          once,
          private: !tablePublic,
          hidden: hideNames,
          padding: paddingOfAll(cells),
        },
      }),
    );
    return { answer: { id }, seq };
  } catch (error) {
    throw refusal(error);
  }
}

/**
 * This person's rows of this form, by `form_answers`: with hidden names the row
 * itself does not say whose it is. Only the cells of `keys` leave the database.
 */
async function ownRows(tx, { storeId, formId, respondentId, keys, id, limit }) {
  const { rows } = await runStatement(
    tx,
    `SELECT r.id, r.version, to_char(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS at,
            COALESCE((SELECT jsonb_object_agg(k, r.cells->k) FROM unnest($4::text[]) AS q(k) WHERE r.cells ? k), '{}'::jsonb) AS cells
       FROM form_answers e JOIN table_rows r ON r.store_id=e.store_id AND r.id=e.row_id
      WHERE e.store_id=$1::uuid AND e.form_id=$2::uuid AND e.respondent=$3::uuid AND e.gone_at IS NULL AND r.via_form=e.form_id AND ($5::uuid IS NULL OR r.id=$5::uuid)
      ORDER BY r.created_at DESC, r.id DESC LIMIT $6`,
    [
      idOf(storeId, "storeId"),
      idOf(formId, "formId"),
      idOf(respondentId, "respondentId"),
      keys,
      id ?? null,
      limit,
    ],
  );
  return rows;
}

/**
 * The entries of a link cell that are the person's own words. A text Atlas took
 * from the linked table (`p`, someone at the table picked the row) is not the
 * person's and is left out.
 */
const ownEntries = (cell) =>
  (Array.isArray(cell) ? cell : []).filter(
    (entry) => entry.p !== true && entry.t,
  );

/**
 * A stored cell as its person reads it: null when empty; the words of a link
 * question, without what they are linked to.
 */
function shown(question, cell) {
  if (cell === undefined || cell === null) return null;
  if (question.type !== "link")
    return typeof cell === "object" ? (cell.v ?? null) : cell;
  const words = ownEntries(cell).map((entry) => entry.t);
  return words.length ? words : null;
}

/** The stored cell of `key`, undefined when the row has none. */
const cellOf = (row, key) =>
  Object.hasOwn(row.cells, key) ? row.cells[key] : undefined;

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Whether `value`, unchecked, is what the person read back (`stored`, by `shown`). */
function sentBack(question, value, stored) {
  if (isDeepStrictEqual(value, stored)) return true;
  if (question.type !== "link") return false;
  // One name may come as a text, and an empty one says nothing.
  const words = (Array.isArray(value) ? value : [value]).filter(
    (word) => typeof word !== "string" || word.trim(),
  );
  return isDeepStrictEqual(words, stored);
}

/**
 * Changes the person's own answer `answerId` of this form while it is open.
 * `answers` is the whole answer again: a question left out becomes empty. A
 * question whose value is what the person reads back stays untouched, so a
 * name somebody at the table has connected since stays connected. Such a value
 * is not checked either: the table may have renamed or removed the choice
 * since, or somebody there set one the form never offered, and the person who
 * changes another question can do nothing about it. A changed value is checked
 * as `sendAnswer` checks it, a person's id by the caller as there; of a list
 * of names only the words that were not there before.
 *
 * An id of somebody else's answer, of another form's, of an ordinary row, a
 * deleted one and one that never was are all `not-own-answer`, and come before
 * every refusal of a value: only a closed form, answers of no known shape and
 * a question not asked, which depend on no row, are refused earlier. Columns nobody
 * asked never change. A private answer's change is marked private. What two
 * people change at the same moment is not a conflict the person could solve,
 * so there is none: the store is locked, the later write stands, and the
 * change log keeps both.
 *
 * Answers `{ answer: { id }, seq }`, `seq` null when nothing changed.
 */
export async function changeAnswer(
  tx,
  {
    guard,
    published,
    storeId,
    table,
    lists = {},
    links = {},
    answerId,
    answers,
    day,
    limits = TABLE_LIMIT_DEFAULTS,
  },
) {
  openOrRefuse(published, day);
  const live = liveQuestions(published, table, lists);
  const sent = sentAnswers(live, answers);
  if (typeof answerId !== "string" || !UUID.test(answerId)) throw notOwn();
  const id = answerId.toLowerCase();
  await lockAnswerStore(tx, { storeId });
  const [row] = await ownRows(tx, {
    storeId,
    formId: published.formId,
    respondentId: guard.actorId,
    keys: [...live.keys()],
    id,
    limit: 1,
  });
  if (!row) throw notOwn();
  const changed = new Map();
  for (const [key, raw] of sent) {
    const question = live.get(key);
    const cell = cellOf(row, key);
    const stored = shown(question, cell);
    const value = sentBack(question, raw, stored)
      ? stored
      : checkValue(
          question,
          raw,
          published.fixedNames,
          limits,
          question.type === "link" ? (stored ?? []) : [],
        );
    // What only the check makes equal, such as a number sent as text, is kept too.
    const kept = same(value, stored);
    // Kept and empty to its person can still be a name picked at the table.
    if (question.required && value === null && !(kept && cell))
      throw wrong("required", key);
    if (!kept) changed.set(key, value);
  }
  if (!changed.size) return { answer: { id }, seq: null };
  const given = await cellsOf(tx, {
    live,
    values: changed,
    published,
    links,
    limits,
    before: row.cells,
  });
  const emptied = [...changed].filter(([, value]) => value === null);
  try {
    const { seq } = await withoutLost(
      { ...given, ...Object.fromEntries(emptied) },
      (cells) =>
        setRows(tx, {
          storeId,
          guard,
          columns: columnsFor(cells, table, lists, links),
          rows: [{ id, version: row.version, cells }],
          via: "form",
          limits,
          // With the names left as they are: a length must not tell those either.
          answer: {
            formId: published.formId,
            padding: paddingOfAll({ ...row.cells, ...cells }),
          },
        }),
    );
    return { answer: { id }, seq };
  } catch (error) {
    throw refusal(error);
  }
}

/**
 * The person's own answers of this form, the newest first, open or closed:
 * `{ answers: [{ id, at, answers: { [key]: value } }] }`, only the questions'
 * columns and only what `shown` lets through. No other row, column, count,
 * version, place or row id of a linked table is read out.
 */
export async function ownAnswers(
  tx,
  { published, storeId, table, lists = {}, respondentId },
) {
  const live = liveQuestions(published, table, lists);
  const rows = await ownRows(tx, {
    storeId,
    formId: published.formId,
    respondentId,
    keys: [...live.keys()],
    limit: OWN_ANSWERS_MAX,
  });
  return {
    answers: rows.map((row) => ({
      id: row.id,
      at: row.at,
      answers: Object.fromEntries(
        [...live.values()].map((q) => [q.key, shown(q, cellOf(row, q.key))]),
      ),
    })),
  };
}

/**
 * How often each choice of the choice and yes/no questions was answered:
 * `{ totals: [{ key, counts: [{ value, count }] }] }`, counted in the database.
 * Only for somebody who has answered, and by `showsTotals`; every refusal is
 * the same `{ totals: null }`, so it tells neither how many answers there are
 * nor which rule held. A value that is no published choice is left out, never
 * named. Counts and the rule they stand on are one statement: an answer erased
 * in between cannot leave four behind a rule of five. With hidden names the
 * five are people: of a form that takes several answers, somebody could else
 * send four and read the fifth out of the totals.
 */
export async function answerTotals(
  tx,
  { published, storeId, table, lists = {}, respondentId, day },
) {
  const { form } = published;
  if (formSettings(form).after !== "totals") return { totals: null };
  const open = isFormOpen(form, day, { closed: published.closed !== false });
  const live = liveQuestions(published, table, lists);
  const counted = [...live.values()].filter((q) =>
    ["choice", "check"].includes(q.type),
  );
  const { rows } = await runStatement(
    tx,
    `WITH a AS MATERIALIZED (SELECT r.cells, e.respondent FROM form_answers e JOIN table_rows r ON r.store_id=e.store_id AND r.id=e.row_id WHERE e.form_id=$1::uuid AND e.store_id=$2::uuid AND e.gone_at IS NULL),
     c AS (SELECT q.k, a.cells->q.k AS value, count(*)::int AS n FROM a CROSS JOIN unnest($4::text[]) AS q(k) WHERE jsonb_typeof(a.cells->q.k) IN ('string', 'boolean') GROUP BY 1, 2)
     SELECT (SELECT count(DISTINCT respondent) FROM a)::int AS people, EXISTS (SELECT 1 FROM a WHERE a.respondent=$3::uuid) AS answered, (SELECT jsonb_agg(jsonb_build_object('key', c.k, 'value', c.value, 'count', c.n)) FROM c) AS counts`,
    [
      idOf(published.formId, "formId"),
      idOf(storeId, "storeId"),
      idOf(respondentId, "respondentId"),
      counted.map((q) => q.key),
    ],
  );
  const [found] = rows;
  if (!found.answered || !showsTotals(form, { answers: found.people, open }))
    return { totals: null };
  return {
    totals: counted.map((q) => ({
      key: q.key,
      counts: (q.type === "check" ? [true, false] : (q.options ?? [])).map(
        (value) => ({
          value,
          count:
            found.counts?.find((c) => c.key === q.key && c.value === value)
              ?.count ?? 0,
        }),
      ),
    })),
  };
}
