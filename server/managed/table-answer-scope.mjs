/**
 * DG-590 (590-B2): who sees the private form answers of a table. A row with
 * `private_answer` is left out by every row read unless the caller hands over
 * a scope made here, and a scope is made only from a table that somebody
 * opened as its draft.
 *
 * Two steps, so that no read can claim the right by itself:
 * 1. `openedAsDraft(tx, d)`: the places that open a table for a person
 *    (`readable` in table-row-services.mjs and in table-history.mjs, `opened`
 *    in table-downloads.mjs) call it
 *    once they decided the person reads the draft, and put what it answers
 *    under `draft` of the table they return. A table opened as its publication
 *    has none.
 * 2. `answersFor(tx, opened, store)`: the scope for the rows of one store that
 *    table shows, or null: no answers.
 *
 * Both are empty frozen objects known only to this module, bound to the
 * transaction, the document and the store. What a caller made up, kept from
 * another transaction or took for another store throws: that is a mistake in
 * the code, never a person's.
 *
 * Without a scope, on purpose: everything that publishes, copies or hands a
 * table out (table-publishing.mjs, `copyRows`, table-downloads.mjs), fixed
 * copies, charts, the names a person may link to, and the erases. A download
 * asks for one only to say how many answers stay out of the file, and reads
 * no row with it.
 * scripts/tests/table-answer-scope.test.mjs lists every file that makes or
 * passes one.
 */

const DRAFTS = new WeakMap();
const SCOPES = new WeakMap();
const token = () => Object.freeze(Object.create(null));

/** That `d` was opened in `tx` by somebody who reads its draft: see above. */
export function openedAsDraft(tx, d) {
  if (!tx || typeof tx !== "object" || typeof d?.id !== "string")
    throw new TypeError("A draft is opened in a transaction.");
  const draft = token();
  DRAFTS.set(draft, { tx, id: d.id, publishedAs: d.publishedAs ?? null });
  return draft;
}

/**
 * The scope for the answers in `store` (`{ id, kind, documentId, ownerId? }`,
 * the rows `opened` shows; `ownerId` the document that holds them, also while
 * it is in the Trash and its draft has them), or null. Null without a store, for a table not opened as a
 * draft, and for a fixed copy, which never holds an answer.
 *
 * A table's rows move with it to Public, its private answers among them. They
 * stay with those who read the draft they came from; whoever opens the
 * document in Public itself, its keepers included, does not get them
 * (`movedSql`).
 */
export function answersFor(tx, opened, store) {
  if (!opened?.draft || !store?.id) return null;
  const draft = DRAFTS.get(opened.draft);
  if (!draft || draft.tx !== tx || draft.id !== opened.d?.id)
    throw new TypeError("This draft was not opened in this transaction.");
  if (store.kind === "copy") return null;
  const holder = store.ownerId ?? store.documentId;
  const own = holder === draft.id;
  if (!own && (!draft.publishedAs || holder !== draft.publishedAs)) return null;
  const scope = token();
  SCOPES.set(scope, { tx, storeId: store.id.toLowerCase(), own });
  return scope;
}

function scopeOf(db, storeId, answers) {
  if (answers === null || answers === undefined) return null;
  const scope = SCOPES.get(answers);
  if (!scope || scope.tx !== db || scope.storeId !== storeId?.toLowerCase())
    throw new TypeError("These answers are not this read's to show.");
  return scope;
}

/**
 * SQL: whether the rows of the store `st` (an alias of `table_stores`) were
 * moved to Public, to a document that a draft was published as. The draft says so
 * (`published_as`, written once by the approval; the Trash purge never takes a
 * draft whose published document stays). `history_from`, the last change before
 * the move, says it too but not alone: a table that moved without ever having
 * had a row has 0, as one that never moved.
 */
export const movedSql = (st) =>
  `(${st}.history_from<>0 OR EXISTS (SELECT 1 FROM documents o WHERE o.published_as=${st}.document_id))`;

/**
 * SQL: whether the row `r` (an alias of `table_rows`) of the store `storeId`
 * may be read with `answers`, a scope or null. Every read of rows for a person
 * asks this in place of `NOT r.private_answer`.
 */
export function shownSql(db, storeId, answers, r = "r") {
  const scope = scopeOf(db, storeId, answers);
  if (!scope) return `NOT ${r}.private_answer`;
  if (!scope.own) return "true";
  return `(NOT ${r}.private_answer OR (SELECT NOT ${movedSql("h")} FROM table_stores h WHERE h.id=${r}.store_id))`;
}

/**
 * SQL: how many rows of the store `st` (an alias of `table_stores`) a reader
 * with `answers`, a scope or null, is not shown. Nothing is read for one who
 * sees them all.
 *
 * `via_form IS NOT NULL` is what lets `table_rows_answers` (migration 167)
 * serve the count, so that it reads the answers and not the table: every
 * private answer has the form it came through. Counting `form_answers`
 * instead would miss the answers of a dump from before migration 179, which
 * come without who sent them.
 */
export function unseenSql(db, storeId, answers, st) {
  const scope = scopeOf(db, storeId, answers);
  if (scope && !scope.own) return "0";
  const count = `(SELECT count(*) FROM table_rows r WHERE r.store_id=${st}.id AND r.via_form IS NOT NULL AND r.private_answer)`;
  return scope ? `CASE WHEN ${movedSql(st)} THEN ${count} ELSE 0 END` : count;
}

/**
 * `shownSql` for a reader that read the store's `moved` (`movedSql`) already:
 * whether it shows answers. Anything but a plain false counts as moved.
 */
export function showsAnswers(db, storeId, answers, moved) {
  const scope = scopeOf(db, storeId, answers);
  return Boolean(scope) && (!scope.own || moved === false);
}
