import { loadTable } from "../../src/spec/table-source.mjs";
import { lru } from "./lru.mjs";
import { VERSIONS_MAX } from "./table-in-public.mjs";
import { PERSON_ID } from "./table-publishing.mjs";
import {
  PERSON_KEY,
  fitCell,
  runStatement,
  typedTexts,
} from "./table-rows.mjs";
import { personNames } from "./table-type-check.mjs";

/**
 * DG-593: what a logged value means in the column as it is now.
 *
 * A Person cell is stored as the person's id alone. Once its column is text, a
 * history or a restore that reads the log would show that id, or write it as
 * text. And an id someone typed into a text column must never turn into a
 * person. So each logged value is read by the type its column had WHEN IT WAS
 * LOGGED, never by comparing it with the ids of people:
 *
 * 1. The change says it itself (`PERSON_KEY` in table-rows.mjs).
 * 2. A change from before that mark is decided by every saved version of the
 *    table: when all that have the column agree, the type is exact. Versions
 *    are immutable and are never removed while the table lives, and every cell
 *    was written from one of them.
 * 3. Otherwise nobody can tell, and the value is `NOT_KNOWN`: shown as empty,
 *    never written, never guessed.
 *
 * Only a text shaped like an id, or a list of links in a column that is no
 * link now, raises the question. Everything else reads the same either way.
 */

/** A logged value whose meaning cannot be told, or a person nobody can name. */
export const NOT_KNOWN = Symbol("not-known");

const isId = (value) => typeof value === "string" && PERSON_ID.test(value);

/**
 * Whether `key` was a Person column when this side of a change was written:
 * true, false, null when nobody knows, and undefined for a change from before
 * the mark, which only the table's versions can answer.
 */
export function wasPerson(side, key) {
  if (!side || !Object.hasOwn(side, PERSON_KEY)) return undefined;
  const mark = side[PERSON_KEY];
  if (mark === null || typeof mark !== "object") return null;
  if (!Object.hasOwn(mark, key)) return false;
  return mark[key] === true ? true : null;
}

/**
 * Whether the value `side` logged for `key` must not be sent as it is to
 * someone who reads the column as `person` (whether it is a Person column
 * now). For a live change, which has no time to ask for names or versions.
 */
export function unsureValue(side, key, person) {
  const value = side?.[key];
  return (
    Array.isArray(value) || (isId(value) && wasPerson(side, key) !== person)
  );
}

const UTF8 = new TextDecoder("utf-8", { fatal: true });
const VERSIONS_PER_READ = 50;
/** Revision id to `Map<key, whether it is a Person column>`, or null when it is no table. */
const versionTypes = lru(2048);

function typesOf(bytes) {
  try {
    const loaded = loadTable(UTF8.decode(bytes));
    if (loaded?.kind !== "table" || !loaded.source) return null;
    return new Map(
      loaded.source.columns.map(({ key, type }) => [key, type === "person"]),
    );
  } catch {
    return null;
  }
}

/**
 * For each of `keys`, whether it was a Person column in every saved version
 * that has it (true), in none of them (false), or neither (null): when they
 * differ, when none has it, when one of them does not read as a table, or when
 * there are more than `VERSIONS_MAX`.
 *
 * The versions are those of the store's document and of every draft that was
 * published as it: a table that moved to Public brought its changes along.
 */
export async function typesInVersions(tx, { storeId, keys }) {
  const said = new Map();
  const wanted = new Set(keys);
  const answer = () => new Map(keys.map((key) => [key, said.get(key) ?? null]));
  let seen = 0;
  for (let after = null; ;) {
    const { rows } = await runStatement(
      tx,
      `SELECT r.id FROM revisions r JOIN table_stores st ON st.id=$1::uuid
        WHERE (r.document_id=st.document_id OR r.document_id IN (SELECT d.id FROM documents d WHERE d.published_as=st.document_id))
          AND ($2::uuid IS NULL OR r.id > $2::uuid)
        ORDER BY r.id LIMIT ${VERSIONS_PER_READ}`,
      [storeId, after],
    );
    seen += rows.length;
    if (seen > VERSIONS_MAX) return new Map(keys.map((key) => [key, null]));
    const unread = rows
      .map(({ id }) => id)
      .filter((id) => versionTypes.get(id) === undefined);
    const read = new Map();
    if (unread.length)
      for (const r of (
        await runStatement(
          tx,
          "SELECT id, source_bytes FROM revisions WHERE id = ANY($1::uuid[])",
          [unread],
        )
      ).rows) {
        const types = typesOf(r.source_bytes);
        read.set(r.id, types);
        versionTypes.set(r.id, types);
      }
    for (const { id } of rows) {
      const types = read.has(id) ? read.get(id) : versionTypes.get(id);
      if (!types) return new Map(keys.map((key) => [key, null]));
      for (const key of wanted) {
        if (!types.has(key)) continue;
        if (!said.has(key)) said.set(key, types.get(key));
        else if (said.get(key) !== types.get(key)) {
          said.set(key, null);
          wanted.delete(key);
        }
      }
    }
    if (rows.length < VERSIONS_PER_READ || !wanted.size) return answer();
    after = rows[rows.length - 1].id;
  }
}

/**
 * Which of `rowIds` are answers of a form that hides who answered: no name is
 * written for them anywhere (`convertColumnCells`). A deleted one is known by
 * its marked entry and by its delete naming the form in place of a person.
 */
async function hiddenRows(tx, { storeId, rowIds }) {
  const { rows } = await runStatement(
    tx,
    `SELECT r.id FROM table_rows r
      WHERE r.store_id=$1::uuid AND r.id = ANY($2::uuid[]) AND r.via_form IS NOT NULL AND r.created_by=r.via_form
     UNION
     SELECT fe.row_id FROM form_answers fe
      WHERE fe.store_id=$1::uuid AND fe.row_id = ANY($2::uuid[]) AND fe.gone_at IS NOT NULL
        AND EXISTS (SELECT 1 FROM table_row_changes c WHERE c.store_id=fe.store_id AND c.row_id=fe.row_id
          AND c.after IS NULL AND c.before->>'@by'=fe.form_id::text)`,
    [storeId, rowIds],
  );
  return new Set(rows.map(({ id }) => id));
}

/** A logged value that is no list, as words; empty for none. */
function wordsOf(value) {
  if (value === null || value === undefined || Array.isArray(value)) return "";
  return String(typeof value === "object" ? (value.v ?? "") : value).trim();
}

/** The texts of a logged list of links, or `NOT_KNOWN` when one is the linked table's. */
function textOfLinks(list) {
  // `p`: a name Atlas took from the linked table, which not every reader may open.
  if (list.some((entry) => !entry || entry.p === true)) return NOT_KNOWN;
  const text = list
    .map((entry) => (typeof entry.t === "string" ? entry.t.trim() : ""))
    .filter(Boolean)
    .join("; ");
  return text || NOT_KNOWN;
}

/**
 * The same `changes` (`[{ row_id, before, after, ... }]`) with each logged cell
 * as its column of `table` reads it now: words of a column that is a link now
 * as its entry, marked `p` unless the log shows that a person typed them (they
 * may be a name Atlas took while the column was a link before); a person as their name where the
 * column is no Person column any more, a text shaped like an id as a text that
 * does not fit where it is one now, and `NOT_KNOWN` where it cannot be told
 * or nobody has a name for the person. `keys` are the columns asked for. Runs
 * no statement unless a value raises the question.
 */
export async function asColumnsNow(
  tx,
  { tenantId, storeId, table, keys },
  changes,
) {
  const asked = new Set(keys);
  const columns = table.columns.filter(({ key }) => asked.has(key));
  const sides = changes.flatMap((change) =>
    [change.before, change.after]
      .filter(Boolean)
      .map((cells) => ({ rowId: change.row_id, cells })),
  );
  const unmarked = new Set();
  for (const { cells } of sides)
    for (const { key } of columns)
      if (isId(cells[key]) && wasPerson(cells, key) === undefined)
        unmarked.add(key);
  const versions = unmarked.size
    ? await typesInVersions(tx, { storeId, keys: [...unmarked] })
    : new Map();
  const person = (cells, key) => {
    const said = wasPerson(cells, key);
    return said === undefined ? (versions.get(key) ?? null) : said;
  };
  // The people whose names are needed, and the rows they are in.
  const ids = new Set();
  const rowIds = new Set();
  for (const { rowId, cells } of sides)
    for (const { key, type } of columns)
      if (type !== "person" && isId(cells[key]) && person(cells, key)) {
        ids.add(cells[key].toLowerCase());
        rowIds.add(rowId);
      }
  const names = ids.size
    ? await personNames(tx, { tenantId, ids: [...ids] })
    : new Map();
  const hidden = names.size
    ? await hiddenRows(tx, { storeId, rowIds: [...rowIds] })
    : new Set();

  // Words logged while the column was no link, by row, which the log shows were typed.
  const typed = new Map();
  for (const { key, type } of columns) {
    if (type !== "link") continue;
    const texts = sides.flatMap(({ rowId, cells }) => {
      const text = wordsOf(cells[key]);
      return text ? [{ rowId, text }] : [];
    });
    const said = await typedTexts(tx, { storeId, key, texts });
    typed.set(
      key,
      new Set(
        texts.flatMap(({ rowId, text }, i) =>
          said[i] ? [`${rowId} ${text}`] : [],
        ),
      ),
    );
  }
  const entry = (rowId, { key }, value) => {
    const t = wordsOf(value);
    if (!t) return null;
    return [typed.get(key).has(`${rowId} ${t}`) ? { t } : { t, p: true }];
  };

  const now = (rowId, column, cells) => {
    const value = cells[column.key];
    if (Array.isArray(value)) {
      if (column.type === "link") return value;
      const text = textOfLinks(value);
      if (text === NOT_KNOWN) return text;
      // Typed words, never a person: in a Person column they do not fit.
      return column.type === "person"
        ? { v: text, bad: true }
        : fitCell(column, text);
    }
    if (!isId(value))
      return column.type === "link" ? entry(rowId, column, value) : value;
    const was = person(cells, column.key);
    if (was === null) return NOT_KNOWN;
    if (column.type === "person") return was ? value : { v: value, bad: true };
    if (!was)
      return column.type === "link" ? entry(rowId, column, value) : value;
    const name = hidden.has(rowId) ? null : names.get(value.toLowerCase());
    if (!name) return NOT_KNOWN;
    return column.type === "link" ? [{ t: name }] : fitCell(column, name);
  };
  const converted = (rowId, cells) => {
    if (!cells) return cells;
    const out = { ...cells };
    for (const column of columns)
      if (Object.hasOwn(cells, column.key))
        out[column.key] = now(rowId, column, cells);
    return out;
  };
  return changes.map((change) => ({
    ...change,
    before: converted(change.row_id, change.before),
    after: converted(change.row_id, change.after),
  }));
}
