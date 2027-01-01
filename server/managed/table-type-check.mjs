import { prepared } from "./statement-names.mjs";
import { tableRef } from "./table-links.mjs";
import { PERSON_ID } from "./table-publishing.mjs";
import {
  SHOWN_IN_PUBLIC,
  definitionColumns,
  refuseRetyped,
  retypedColumns,
} from "./table-in-public.mjs";
import { runStatement, startAgain } from "./table-rows.mjs";

/**
 * DG-593: a row write is prepared from the table's definition before it holds
 * the table's store, so a save may change a column's type in between: a
 * person's id would then land in a column that is text by now.
 *
 * Two rules close this without a lock every write would have to take:
 * - A save that changes a column's type, points its links elsewhere or removes
 *   it holds the store until it commits, also when no cell changes
 *   (`applyDefinition` in table-row-services.mjs). A table without a store has
 *   its document locked by the save, and `createStore` takes that lock shared
 *   before it makes the store: document first, then store, as the save does.
 * - A write looks at the definition in force again once it holds the store
 *   (`typeCheck`). When a column it touches is of another type now, it writes
 *   nothing and the server does the whole write again (`repeatOnTypeChange`).
 *
 * An approval that moves the table to Public takes the same gap: it shares the
 * policy lock with a write, so it can commit once the write has decided what
 * the person may do and before the write holds the store. The store then
 * belongs to the document in Public, with other rights and other readers. So
 * the same look also asks whether the store is still held by the document it
 * was held by when the right was decided, and the whole write, its right and
 * its questions, is done again when it is not (`heldBy` of `typeCheck`).
 */

/** How often the server does a write in all before it answers `transaction-retry-required`. */
export const TYPE_CHECK_TRIES = 3;

const HEAD = prepared(
  `SELECT d.head_revision_id AS id, o.head_revision_id AS shown, o.id AS home FROM documents d ${SHOWN_IN_PUBLIC} WHERE d.id=$1::uuid`,
);

/** What a stored cell of `column` means: its type, and for a link the table it points to. */
const meaning = (column) =>
  column
    ? `${column.type} ${column.type === "link" ? tableRef(column) : ""}`
    : null;

/**
 * The check of one write: `opened` is the table it was prepared from (`{ d,
 * table, revisionId }`). Answers `check(keys)`, which the row store calls with
 * the columns the write touches once it holds the store's lock; it throws when
 * one of them has another type now, points to another table or is gone. Nothing
 * else of the definition counts: a new title, a new column or another column's
 * change never stops a write.
 *
 * What counts is the document's head, also for a write prepared from its
 * publication: a save rewrites the cells at once, and its publication follows.
 * Such a write was prepared with the head of that moment (`behind`, the
 * document itself, `withOwnHead`), so only a later change stops it. A column
 * that was of another type already is refused, never tried again: by
 * `refuseRetyped` before the write, and here when the table had no rows yet.
 *
 * What the write was prepared from is `check.prepared` (`{ document, head,
 * shown }`, `head` null where it does not count). The row store asks with it
 * inside the write's own statement whether all of it still stands
 * (`unchangedSql` in table-rows.mjs, migration 183) and calls `check` only when
 * it does not, or cannot say. Both read by one rule, SHOWN_IN_PUBLIC.
 *
 * The read here must be a statement of its own, sent under the lock. It
 * depends on READ COMMITTED, where each statement sees what was committed
 * before it began: a subquery in the statement that waited for the lock would
 * still see the definition from before the wait. The function of migration 183
 * may be part of that statement only because it is volatile, and so sees what
 * its own query finds committed.
 *
 * A draft whose rows are in Public writes into the store of the document
 * there, so that document's head counts as well (`behind`, and `own` the
 * draft's definition, table-in-public.mjs): a column it reads otherwise than
 * when the write was prepared stops the write, and the next try refuses it.
 *
 * `heldBy` is the document that held the store when the caller decided the
 * right: `ownerId` of the store it decided for (`storeOf`, `storeAt`), and the
 * table's own id where it found none or made one. It is not the document whose
 * rights count: while the document in Public is in the Trash those are the
 * draft's, and the store is still Public's. When another document holds the
 * store now, the write stops whatever it touches, `check([])` included.
 *
 * What a new caller (form answers, an import) has to do:
 * - decide the right and find the store first, then make this check with the
 *   `ownerId` of that very store. Without it this throws at once: a write that
 *   cannot say what it was decided for must not go on unchecked;
 * - make a missing store with `createStore` and `publishedAs`, the draft's
 *   document in Public as it was read, so that no second store is made beside
 *   one that moved meanwhile;
 * - hand `check` to `addRows`, `setRows` or `restoreRows`, or, where it writes
 *   in another way, lock the store in a statement of its own and call
 *   `check(keys)` after it, `check([])` when no cell is touched;
 * - run the whole transaction in `repeatOnTypeChange`, the decision included,
 *   and keep nothing from one try to the next outside of it.
 */
export function typeCheck(
  tx,
  { d, table, own = table, revisionId, publicationId = null, behind = null },
  heldBy,
) {
  if (typeof heldBy !== "string" || !heldBy)
    throw new TypeError(
      "typeCheck needs the document that held the store when the right was decided.",
    );
  // The columns this write was prepared from, and the version that has them.
  const itself = behind !== null && behind.documentId === d.id;
  const from = itself
    ? { columns: behind.columns, revisionId: behind.revisionId }
    : { columns: own.columns, revisionId };
  const place = itself ? null : (behind?.revisionId ?? null);
  const columnsAt = async (id) => {
    const { rows } = id
      ? await runStatement(
          tx,
          "SELECT source_bytes FROM revisions WHERE id=$1::uuid",
          [id],
        )
      : { rows: [] };
    return rows.length ? definitionColumns(rows[0].source_bytes) : [];
  };
  // Read as published, while the cells follow the table in Public: its own
  // draft does not count.
  const elsewhere = publicationId !== null && behind !== null && !itself;
  const check = async (keys) => {
    const { rows } = await runStatement(tx, HEAD, [d.id]);
    const id = rows[0]?.id ?? null;
    const shown = rows[0]?.shown ?? null;
    // `home` is null where the table has a store of its own, or none at all.
    if ((rows[0]?.home ?? d.id) !== heldBy) throw startAgain();
    const moved = shown !== place;
    if ((id === from.revisionId || elsewhere) && !moved) return;
    const was = new Map(from.columns.map((column) => [column.key, column]));
    const now =
      id === from.revisionId || elsewhere
        ? was
        : new Map((await columnsAt(id)).map((column) => [column.key, column]));
    // Its first row: the newest version was no reason to look before.
    if (publicationId !== null && !behind && id === d.headRevisionId)
      refuseRetyped(
        {
          published: true,
          retyped: new Map(
            own.columns
              .filter(
                ({ key }) => meaning(was.get(key)) !== meaning(now.get(key)),
              )
              .map((column) => [
                column.key,
                { own: column, removed: !now.has(column.key) },
              ]),
          ),
        },
        keys,
      );
    for (const key of keys)
      if (meaning(was.get(key)) !== meaning(now.get(key))) {
        // What a caller answers when every try met another change; never why.
        const changed = startAgain();
        // The ids sent for these were people: `asSent` needs to know it.
        changed.people = keys.filter(
          (touched) =>
            was.get(touched)?.type === "person" &&
            now.get(touched)?.type !== "person",
        );
        // A text sent for one of these was typed, whatever it looks like.
        changed.texts = keys.filter(
          (touched) =>
            was.has(touched) &&
            was.get(touched).type !== "person" &&
            now.get(touched)?.type === "person",
        );
        throw changed;
      }
    if (!moved) return;
    const before = (itself ? null : behind?.retyped) ?? new Map();
    const after = shown
      ? await retypedColumns(
          tx,
          { columns: [...now.values()] },
          {
            documentId: rows[0].home,
            revisionId: shown,
            columns: await columnsAt(shown),
          },
        )
      : new Map();
    for (const key of keys)
      if (meaning(before.get(key)?.shown) !== meaning(after.get(key)?.shown))
        throw startAgain();
  };
  // Without a version to compare with, only `check` itself can tell.
  check.prepared =
    elsewhere || from.revisionId
      ? {
          document: d.id,
          head: elsewhere ? null : from.revisionId,
          shown: place,
        }
      : null;
  return check;
}

/** The refusal of `typeCheck` in a chain of causes, or null. */
function typesChanged(error) {
  let link = error;
  for (let depth = 0; depth < 8 && link && typeof link === "object"; depth++) {
    if (link.typesChanged === true) return link;
    link = link.cause;
  }
  return null;
}

/**
 * Does `write`, a whole transaction, again when `typeCheck` stopped it: the
 * person who sent it cannot see why it failed and did nothing wrong. The
 * transaction rolled back, so an earlier try leaves nothing, no idempotency
 * record either. `write` is given the columns that were a Person column in an
 * earlier try and had stopped being one, and those that had become one
 * (`asSent`).
 */
export async function repeatOnTypeChange(write) {
  const people = new Set();
  const texts = new Set();
  for (let left = TYPE_CHECK_TRIES - 1; ; left--)
    try {
      return await write(people, texts);
    } catch (error) {
      const changed = typesChanged(error);
      if (left < 1 || !changed) throw error;
      for (const key of changed.people) people.add(key);
      for (const key of changed.texts) texts.add(key);
    }
}

const isPerson = (value) => typeof value === "string" && PERSON_ID.test(value);

/** The display names of people of the workspace, by id; no entry for an unknown or empty one. */
export async function personNames(tx, { tenantId, ids }) {
  const { rows } = await runStatement(
    tx,
    "SELECT id::text AS id, btrim(display_name) AS name FROM subjects WHERE tenant_id=$1::uuid AND id=ANY($2::uuid[]) AND btrim(display_name)<>''",
    [tenantId, ids],
  );
  return new Map(rows.map(({ id, name }) => [id, name]));
}

/**
 * The rows of a repeated write, as they were meant: a person sent for a column
 * of `people` that is no Person column now becomes that person's name, as the
 * save did with the cells it found, and nothing when the workspace does not
 * know them. A text shaped like an id that was sent for a column of `texts`,
 * a Person column only now, was typed and is no person: it goes in as a value
 * that does not fit. Everything else goes as it was sent.
 */
export async function asSent(
  tx,
  { tenantId, table, people, texts = new Set() },
  rows,
) {
  const typed = table.columns
    .filter(({ key, type }) => texts.has(key) && type === "person")
    .map(({ key }) => key);
  if (typed.length)
    rows = rows.map((row) => {
      const cells = { ...row.cells };
      for (const key of typed)
        if (isPerson(cells[key])) cells[key] = { v: cells[key], bad: true };
      return { ...row, cells };
    });
  const keys = table.columns
    .filter(({ key, type }) => people.has(key) && type !== "person")
    .map(({ key }) => key);
  const ids = new Set();
  for (const row of rows)
    for (const key of keys)
      if (isPerson(row.cells?.[key])) ids.add(row.cells[key].toLowerCase());
  if (!ids.size) return rows;
  const names = await personNames(tx, { tenantId, ids: [...ids] });
  return rows.map((row) => {
    const cells = { ...row.cells };
    for (const key of keys)
      if (isPerson(cells[key]))
        cells[key] = names.get(cells[key].toLowerCase()) ?? null;
    return { ...row, cells };
  });
}
