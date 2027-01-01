import { loadTable } from "../../src/spec/table-source.mjs";
import { prepared } from "./statement-names.mjs";
import { tableRef } from "./table-links.mjs";
import { PERSON_ID } from "./table-publishing.mjs";
import { TableRowsError, runStatement } from "./table-rows.mjs";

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
 * - A write reads the definition in force again once it holds the store
 *   (`typeCheck`). When a column it touches is of another type now, it writes
 *   nothing and the server does the whole write again (`repeatOnTypeChange`).
 */

/** How often the server does a write in all before it answers `transaction-retry-required`. */
export const TYPE_CHECK_TRIES = 3;

const UTF8 = new TextDecoder("utf-8", { fatal: true });
const HEAD = prepared(
  "SELECT head_revision_id AS id FROM documents WHERE id=$1::uuid",
);

/** What a stored cell of `column` means: its type, and for a link the table it points to. */
const meaning = (column) =>
  column
    ? `${column.type} ${column.type === "link" ? tableRef(column) : ""}`
    : null;

/** The columns of a saved definition, or none when it does not load as a table. */
function columnsOf(bytes) {
  try {
    const loaded = loadTable(UTF8.decode(bytes));
    return loaded?.kind === "table" ? (loaded.source?.columns ?? []) : [];
  } catch {
    return [];
  }
}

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
 * Until then a publication's reader cannot change a column the save retyped.
 *
 * The read must be a statement of its own. It depends on READ COMMITTED, where
 * each statement sees what was committed before it began: a subquery in the
 * statement that waited for the lock would still see the definition from
 * before the wait.
 */
export function typeCheck(tx, { d, table, revisionId }) {
  return async (keys) => {
    const { rows } = await runStatement(tx, HEAD, [d.id]);
    const id = rows[0]?.id ?? null;
    if (id === revisionId) return;
    const { rows: saved } = id
      ? await runStatement(
          tx,
          "SELECT source_bytes FROM revisions WHERE id=$1::uuid",
          [id],
        )
      : { rows: [] };
    const was = new Map(table.columns.map((column) => [column.key, column]));
    const now = new Map(
      (saved.length ? columnsOf(saved[0].source_bytes) : []).map((column) => [
        column.key,
        column,
      ]),
    );
    for (const key of keys)
      if (meaning(was.get(key)) !== meaning(now.get(key))) {
        // What a caller answers when every try met another change; never why.
        const changed = new TableRowsError("transaction-retry-required");
        changed.typesChanged = true;
        // The ids sent for these were people: `asSent` needs to know it.
        changed.people = keys.filter(
          (touched) =>
            was.get(touched)?.type === "person" &&
            now.get(touched)?.type !== "person",
        );
        throw changed;
      }
  };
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
 * earlier try and had stopped being one (`asSent`).
 */
export async function repeatOnTypeChange(write) {
  const people = new Set();
  for (let left = TYPE_CHECK_TRIES - 1; ; left--)
    try {
      return await write(people);
    } catch (error) {
      const changed = typesChanged(error);
      if (left < 1 || !changed) throw error;
      for (const key of changed.people) people.add(key);
    }
}

const isPerson = (value) => typeof value === "string" && PERSON_ID.test(value);

/** The display names of people of the workspace, by id; no entry for an unknown or empty one. */
async function personNames(tx, { tenantId, ids }) {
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
 * know them. Everything else goes as it was sent.
 */
export async function asSent(tx, { tenantId, table, people }, rows) {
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
