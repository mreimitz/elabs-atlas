import { loadTable } from "../../src/spec/table-source.mjs";
import { lru } from "./lru.mjs";
import { movedSql } from "./table-answer-scope.mjs";
import { PERSON_ID } from "./table-publishing.mjs";
import { tableRef } from "./table-links.mjs";
import { textsOfCopy } from "./table-published.mjs";
import {
  PLAIN_COLUMN_TYPES,
  STORED_COLUMN_TYPES,
  TABLE_LIMIT_DEFAULTS,
  TableRowsError,
  filterFits,
  fitCell,
} from "./table-rows.mjs";

/**
 * DG-593: a draft whose rows are in Public. The one store belongs to the
 * document in Public, and its cells always follow that document's definition.
 * The draft has a definition of its own, which may say otherwise of a column:
 * Public made a Person column text, and the draft still says Person.
 *
 * So the draft's table is read with such a column as it is in Public
 * (`withPublicTypes`, called where each service reads the definition), and its
 * values are then drawn for the column the draft has (`drawn`). Nothing is
 * written into such a column from the draft (`typeCheck`, `refuseRetyped`)
 * until the draft gives it the type it has in Public, which converts no cell.
 *
 * Only a Person or a link on one side counts: these cells are ids and lists of
 * links. Such a column may take the type it has in Public and no other. Every
 * other pair of types keeps its cells as typed in any table, and a draft may
 * change them itself before it is published.
 *
 * The same happens without a draft in Public: whoever may only read a
 * publication reads its columns, and the cells follow the table's newest
 * version (`withOwnHead`). What is said here of a draft and of Public is then
 * true of the published version and of the newest one.
 */

const isStored = (column) => STORED_COLUMN_TYPES.includes(column?.type);

/** Whether a stored cell of `a` means the same in `b`, as far as Person and link columns go. */
export function sameCells(a, b) {
  if ((a.type === "person") !== (b.type === "person")) return false;
  if (a.type !== "link" && b.type !== "link") return true;
  return a.type === b.type && tableRef(a) === tableRef(b);
}

const UTF8 = new TextDecoder("utf-8", { fatal: true });

/** The columns of a saved definition, or none when it does not load as a table. */
export function definitionColumns(bytes) {
  try {
    const loaded = loadTable(UTF8.decode(bytes));
    return loaded?.kind === "table" ? (loaded.source?.columns ?? []) : [];
  } catch {
    return [];
  }
}

const VERSIONS_PER_READ = 50;
/** How many versions one request looks at; of a table with more, nobody can tell. */
export const VERSIONS_MAX = 2000;
/** What `lastInPublic` answers for a column the newest `VERSIONS_MAX` versions do not have. */
const UNKNOWN = Object.freeze({});
/** `<Public's head revision> <key>` to what `lastInPublic` found; revisions never change. */
const lastColumns = lru(2048);

/**
 * The columns `keys`, which version `revisionId` of `documentId` lacks, as the
 * newest version before it had them: `Map<key, column>`, null for one it never
 * had, `UNKNOWN` for one not found when there are more versions than are
 * looked at. Each answer is kept in the process, so a draft with a column of its own
 * asks once for each new version in Public, and then only for the versions
 * since the last one asked about.
 */
async function lastInPublic(tx, { documentId, revisionId }, keys) {
  const at = (revision, key) => `${revision} ${key}`;
  const found = new Map();
  const open = new Set();
  for (const key of keys) {
    const kept = lastColumns.get(at(revisionId, key));
    if (kept === undefined) open.add(key);
    else found.set(key, kept);
  }
  if (!open.size) return found;
  const settle = (key, column) => {
    found.set(key, column);
    open.delete(key);
    lastColumns.set(at(revisionId, key), column);
  };
  const { rows } = await tx.query(
    "SELECT r.id FROM revisions r WHERE r.document_id=$1::uuid ORDER BY r.created_at DESC, r.id DESC LIMIT $2::int",
    [documentId, VERSIONS_MAX + 2],
  );
  const ids = rows.map(({ id }) => id);
  // The version asked about, those looked at, and one that says there are more.
  const more = ids.length > VERSIONS_MAX + 1;
  const first = ids.indexOf(revisionId) + 1;
  const before = ids.slice(first, first + VERSIONS_MAX);
  for (
    let from = 0;
    from < before.length && open.size;
    from += VERSIONS_PER_READ
  ) {
    const some = before.slice(from, from + VERSIONS_PER_READ);
    // Nothing older than a version every open key is known for is read.
    const known = some.findIndex((id) =>
      [...open].every((key) => lastColumns.has(at(id, key))),
    );
    const wanted = known < 0 ? some : some.slice(0, known);
    const read = new Map();
    if (wanted.length)
      for (const row of (
        await tx.query(
          `SELECT r.id, r.source_bytes FROM revisions r WHERE r.id=ANY($1::uuid[])
              AND EXISTS (SELECT 1 FROM unnest($2::text[]) k WHERE position(convert_to(k,'UTF8') IN r.source_bytes)>0)`,
          [wanted, [...open]],
        )
      ).rows)
        read.set(row.id, definitionColumns(row.source_bytes));
    for (const id of some)
      for (const key of [...open]) {
        const column = read.get(id)?.find((one) => one.key === key);
        const kept = lastColumns.get(at(id, key));
        if (column) settle(key, column);
        else if (kept !== undefined) settle(key, kept);
      }
  }
  for (const key of [...open]) settle(key, more ? UNKNOWN : null);
  return found;
}

/**
 * The document in Public whose store table `$1` shows, as a join on
 * `documents d`: never for a table with a store of its own. While that
 * document is in the Trash its cells stay as they are, and so does this.
 * `table_definition_unchanged` (migration 183) holds the same rule: a change
 * here needs a migration that changes it there.
 */
export const SHOWN_IN_PUBLIC = `LEFT JOIN documents o ON o.id=d.published_as
   AND EXISTS (SELECT 1 FROM table_stores s WHERE s.document_id=o.id AND s.kind='table')
   AND NOT EXISTS (SELECT 1 FROM table_stores w WHERE w.document_id=d.id)`;

/**
 * The columns of the draft's `table` whose cells are otherwise in Public:
 * `Map<key, { own, shown, removed, unknown }>`, `shown` Public's column under the
 * draft's name. `inPublic` is the document there at its head, `{ documentId,
 * revisionId, columns }`, or null without one. A column that Public works out
 * now holds plain text. The cells of one Public removed (`removed`) stay in
 * the store as they were, so it counts with the type it last had there; only
 * a column Public never had is the draft's alone and keeps the draft's type.
 * Of one that cannot be told (`UNKNOWN`) nothing is guessed: nothing is
 * written into it, and it is read as one of people, whose ids nobody is shown.
 */
export async function retypedColumns(tx, table, inPublic) {
  const there = new Map(
    (inPublic?.columns ?? []).map((column) => [column.key, column]),
  );
  const missing = inPublic
    ? table.columns
        .filter((own) => isStored(own) && !there.has(own.key))
        .map(({ key }) => key)
    : [];
  const last = missing.length
    ? await lastInPublic(tx, inPublic, missing)
    : new Map();
  const retyped = new Map();
  const links = [];
  for (const own of table.columns) {
    const found = there.get(own.key) ?? last.get(own.key);
    if (!found || !isStored(own)) continue;
    const unknown = found === UNKNOWN;
    const column = unknown
      ? { key: own.key, type: "person" }
      : isStored(found)
        ? found
        : { key: own.key, type: "text" };
    if (!unknown && sameCells(own, column)) continue;
    if (own.type === "link" && column.type === "link") links.push(own.key);
    retyped.set(own.key, {
      own,
      shown: {
        ...column,
        label: own.label,
        ...(own.internal || found.internal ? { internal: true } : {}),
      },
      removed: !there.has(own.key),
      unknown,
    });
  }
  const ends = new Map(
    links.map((key) => {
      const { own, shown } = retyped.get(key);
      return [key, [tableRef(own), tableRef(shown)]];
    }),
  );
  for (const key of await sameTables(tx, ends)) retyped.delete(key);
  return retyped;
}

/**
 * The columns of `table`, any text of the table `documentId`, that its stored
 * cells are otherwise (`retypedColumns`): what counts is the document's head as
 * it is now, and for a column the head lacks the type it last had, for its
 * cells stayed. Whoever must rely on the answer holds the store first: a
 * change of a type takes that lock too, and this read then sees it.
 * `definitionOf(revisionId, documentId)` is the caller's `{ table }` or null.
 */
export async function storedOtherwise(tx, table, documentId, definitionOf) {
  const { rows } = await tx.query(
    "SELECT head_revision_id AS id FROM documents WHERE id=$1::uuid",
    [documentId],
  );
  const revisionId = rows[0]?.id;
  if (!revisionId) return { revisionId: null, columns: [], retyped: new Map() };
  const head = await definitionOf(revisionId, documentId);
  const columns = head?.table.columns ?? [];
  return {
    revisionId,
    columns,
    retyped: await retypedColumns(tx, table, {
      documentId,
      revisionId,
      columns,
    }),
  };
}

/**
 * Whether each of `tables` (`tablesRead` of a graph) still has the head its
 * rows were read by, its own or Public's. Asked after the rows were read: a
 * change of a type rewrites the cells in the transaction that writes the new
 * head, so with the same head no cell was read as something it is not.
 */
export async function headsUnchanged(tx, tables) {
  if (!tables.length) return true;
  const { rows } = await tx.query(
    `SELECT d.id, d.head_revision_id AS head, o.head_revision_id AS shown FROM documents d ${SHOWN_IN_PUBLIC} WHERE d.id=ANY($1::uuid[])`,
    [[...new Set(tables.map(({ documentId }) => documentId))]],
  );
  const now = new Map(rows.map((row) => [row.id, row]));
  return tables.every(({ documentId, head, shown }) => {
    const at = now.get(documentId);
    return at?.head === head && (at.shown ?? null) === shown;
  });
}

/**
 * The keys of `ends` (`Map<key, [documentId, documentId]>`) whose two ends are
 * one table: a table and its place in Public have the same rows. `names` says
 * which other document an id stands for (`readOtherwise`).
 */
async function sameTables(tx, ends, names = new Map()) {
  if (!ends.size) return [];
  const { rows } = await tx.query(
    "SELECT id::text AS id, published_as::text AS place FROM documents WHERE id::text=ANY($1::text[]) AND published_as IS NOT NULL",
    [[...new Set([...ends.values()].flat())]],
  );
  const place = new Map(rows.map((row) => [row.id, row.place]));
  const at = (id) => names.get(id) ?? place.get(id) ?? id;
  return [...ends].flatMap(([key, [a, b]]) => (at(a) === at(b) ? [key] : []));
}

/**
 * The columns of `table` that read the cells stored by `columns` as something
 * else, as far as Person and link columns go (`sameCells`). One `columns`
 * lacks has no cells, so it reads none. `names` maps a document to the one it
 * is sent to change: a private copy links to itself, and to the tables copied
 * with it, by their ids.
 */
export async function readOtherwise(tx, columns, table, names) {
  const then = new Map(columns.map((column) => [column.key, column]));
  const apart = table.columns.filter(
    (own) => then.has(own.key) && !sameCells(then.get(own.key), own),
  );
  const ends = new Map(
    apart
      .filter((own) => own.type === "link" && then.get(own.key).type === "link")
      .map((own) => [own.key, [tableRef(own), tableRef(then.get(own.key))]]),
  );
  const same = new Set(await sameTables(tx, ends, names));
  return apart.filter(({ key }) => !same.has(key));
}

/**
 * The columns by which the cells of the published fixed copy `storeId` are
 * stored: those of the text it was taken by. A link names its table as the
 * publication does, for the draft it was sent from may be gone by now; with
 * `exact` as it was sent. `definitionOf(revisionId, documentId)` is the
 * caller's `{ table }` or null.
 */
export async function columnsOfCopy(
  tx,
  storeId,
  definitionOf,
  { exact = false } = {},
) {
  const { taken, published } = await textsOfCopy(tx, storeId);
  const of = async (text) =>
    text &&
    (await definitionOf(text.revisionId, text.documentId))?.table.columns;
  const shown = (await of(published)) ?? [];
  const sent = (await of(taken)) ?? shown;
  if (exact) return sent;
  const there = new Map(shown.map((column) => [column.key, column]));
  return sent.map((column) =>
    column.type === "link" && there.get(column.key)?.type === "link"
      ? there.get(column.key)
      : column,
  );
}

/** `table` with the columns of `retyped` as Public has them. */
export const asInPublic = (table, retyped) =>
  retyped?.size
    ? {
        ...table,
        columns: table.columns.map(
          (column) => retyped.get(column.key)?.shown ?? column,
        ),
      }
    : table;

/**
 * `read` (`{ d, table, columns, ... }`, a table at its head) as its rows are
 * stored. A draft whose rows are in Public also gets `own`, its own
 * definition, and `behind` (`{ documentId, revisionId, columns, retyped }`): Public's
 * head now and the columns it reads otherwise. Any other table is answered as it is.
 * A published draft also says its own store, `ownStore` (`{ id, from,
 * moved, tenant }` or null), so that a write asks once.
 * `definitionOf(revisionId, documentId)` is the caller's `{ table }` or null.
 */
export async function withPublicTypes(tx, read, definitionOf) {
  const { d } = read;
  if (!d.publishedAs) return read;
  const { rows } = await tx.query(
    `SELECT o.id, o.head_revision_id AS revision_id, (SELECT jsonb_build_object('id', own.id, 'from', own.history_from, 'moved', ${movedSql("own")}, 'tenant', own.tenant_id) FROM table_stores own WHERE own.document_id=d.id) AS own FROM documents d ${SHOWN_IN_PUBLIC} WHERE d.id=$1::uuid`,
    [d.id],
  );
  const found = rows.length ? { ...read, ownStore: rows[0].own } : read;
  if (!rows[0]?.revision_id) return found;
  const shown = await definitionOf(rows[0].revision_id, rows[0].id);
  return asStored(tx, found, {
    documentId: rows[0].id,
    revisionId: rows[0].revision_id,
    columns: shown?.table.columns ?? [],
  });
}

/**
 * `retyped` with a column that was published as a link closed: to its readers
 * it has no value at all, nor has anything worked out from it. The change of
 * its type wrote the linked rows' names as words, the same as words someone
 * typed, and not every reader may open the linked table. So nobody is asked
 * which table they may open. What closes it is that it is read as a link to
 * no table, which `table-links.mjs` leaves out as it does a link that a
 * publication leaves out for everyone: a sort, filter, sum or group by it is
 * refused, it names no row, and no search looks into it.
 */
function closed(retyped) {
  return new Map(
    [...retyped].map(([key, column]) => {
      const { own } = column;
      if (own.type !== "link") return [key, column];
      const shown = {
        key,
        label: own.label,
        type: "link",
        ...(own.internal || column.shown.internal ? { internal: true } : {}),
      };
      return [key, { ...column, shown, closed: true }];
    }),
  );
}

/** Whether column `key` has no value for whoever reads by `behind` (`closed`). */
export const isClosed = (behind, key) =>
  behind?.retyped.get(key)?.closed === true;

/** `read` with its columns as the version `head` of its rows' document has them. */
async function asStored(tx, read, head) {
  const { table } = read;
  const found = await retypedColumns(tx, table, head);
  const retyped = head.published ? closed(found) : found;
  const all = asInPublic(table, retyped);
  return {
    ...read,
    table: all,
    columns: retyped.size
      ? all.columns.filter(({ type }) => PLAIN_COLUMN_TYPES.includes(type))
      : read.columns,
    own: table,
    ownColumns: read.columns,
    behind: { ...head, retyped },
  };
}

/**
 * The same for a table read as it was published (`read.revisionId` the
 * published version): its rows are its own, and a save or a restore that is
 * not published yet has rewritten them already. Its own head is what the cells
 * follow, in the shape `withPublicTypes` answers. A table whose publication is
 * its newest version costs no query, and one without rows of its own (a fixed
 * copy) is answered as it is.
 *
 * `behind.published` says which of the two it is, and `behind.apart` holds the
 * other columns that are not as published any more: they are read as ever, but
 * nothing is written into them through the older definition (`refuseRetyped`).
 */
export async function withOwnHead(tx, read, definitionOf) {
  const { d, table } = read;
  if (d.publishedAs) {
    const inPublic = await withPublicTypes(tx, read, definitionOf);
    if (inPublic.behind) return inPublic;
  }
  if (!d.headRevisionId || d.headRevisionId === read.revisionId) return read;
  const { rows } = await tx.query(
    "SELECT s.id FROM table_stores s WHERE s.document_id=$1::uuid AND s.kind='table'",
    [d.id],
  );
  if (!rows.length) return read;
  const head = await definitionOf(d.headRevisionId, d.id);
  const seen = await asStored(tx, read, {
    documentId: d.id,
    revisionId: d.headRevisionId,
    columns: head?.table.columns ?? [],
    published: true,
  });
  const { behind } = seen;
  return { ...seen, behind: { ...behind, apart: apartOf(table, behind) } };
}

/** The stored columns of `table` that `behind` has gone or of another type, beside those it reads otherwise. */
function apartOf(table, { columns, retyped }) {
  const there = new Map(columns.map((column) => [column.key, column]));
  return new Map(
    table.columns.flatMap((own) => {
      const now = there.get(own.key);
      return !isStored(own) || retyped.has(own.key) || now?.type === own.type
        ? []
        : [[own.key, { own, removed: !now }]];
    }),
  );
}

/** The columns of a draft that are Person columns only there: nobody's names come with its page. */
const peopleHere = (behind) =>
  [...(behind?.retyped ?? [])].flatMap(([key, { own }]) =>
    own.type === "person" ? [key] : [],
  );

/**
 * `read` with the draft's own definition, for what is read from the change log:
 * each change says its type. A Person column of the draft alone is read as
 * text, which gives names and never ids (`loggedInDraft`).
 */
export function asDraft(read) {
  if (!read.behind) return read;
  const people = new Set(peopleHere(read.behind));
  const named = (columns) =>
    columns.map((column) =>
      people.has(column.key) ? { ...column, type: "text" } : column,
    );
  return {
    ...read,
    table: { ...read.own, columns: named(read.own.columns) },
    columns: named(read.ownColumns),
  };
}

/** Logged cells read by `asDraft`, as the page draws the same words: a name that stands for nobody. */
export function loggedInDraft(behind, list) {
  const keys = peopleHere(behind);
  if (!keys.length) return list;
  return list.map((cells) => {
    if (!cells) return cells;
    const out = { ...cells };
    for (const key of keys)
      if (typeof out[key] === "string") out[key] = { v: out[key], bad: true };
    return out;
  });
}

/** The same for a text of the draft not saved yet: `{ table, behind }`. */
export async function proposedInPublic(tx, behind, table) {
  if (!behind) return { table, behind };
  const retyped = await retypedColumns(tx, table, behind);
  // What is closed stays closed, whatever the text makes of it.
  for (const own of table.columns)
    if (isStored(own) && isClosed(behind, own.key))
      retyped.set(own.key, { ...behind.retyped.get(own.key), own });
  return { table: asInPublic(table, retyped), behind: { ...behind, retyped } };
}

/**
 * `filter` for the columns as Public has them, or null (no row) when one of
 * its conditions on such a column fits only the draft's type: no cell is of it.
 * Nor does a row meet a condition on a formula that reads a person's id there
 * (`node` the table's): its value is shown nowhere.
 */
export function filterInPublic(filter, behind, node = null) {
  if (!filter || !behind?.retyped.size) return filter;
  const gone = unreadable(behind, node);
  const fits = filter.every((item) => {
    if (gone.has(item?.key)) return false;
    const shown = behind.retyped.get(item?.key)?.shown;
    return !shown || filterFits(item, shown);
  });
  return fits ? filter : null;
}

/** The revision a page position is bound to: Public's head counts for such a draft too. */
export const revisionOf = ({ revisionId, behind }) =>
  behind ? `${revisionId}/${behind.revisionId}` : revisionId;

/** Whether `key` is read otherwise in Public than in the draft. */
export const isRetyped = (behind, key) => behind?.retyped.has(key) === true;

/** Refuses a write that touches one of `keys` Public, or the newest version, reads otherwise. */
export function refuseRetyped(behind, keys) {
  for (const key of keys) {
    const column = behind?.retyped.get(key) ?? behind?.apart?.get(key);
    if (column)
      throw new TableRowsError("column-changed-in-public", {
        key,
        label: column.own.label ?? key,
        removed: column.removed,
        ...(column.unknown ? { unknown: true } : {}),
        ...(behind.published ? { published: true } : {}),
      });
  }
}

/** The columns `behind` reads as people's: their stored cells are ids. */
const peopleThere = (behind) =>
  [...(behind?.retyped ?? [])].flatMap(([key, { shown }]) =>
    shown.type === "person" ? [key] : [],
  );

/**
 * `rows` (`[{ id, cells }]`, stored) without the people an answer of a form
 * that hides names holds in such a column: nobody reads a name there.
 */
export async function withoutHidden(tx, behind, storeId, rows) {
  const keys = peopleThere(behind);
  const held = rows
    .filter(({ cells }) => keys.some((key) => isId(cells?.[key])))
    .map(({ id }) => id);
  if (!held.length) return rows;
  const { rows: found } = await tx.query(
    "SELECT r.id FROM table_rows r WHERE r.store_id=$1::uuid AND r.via_form IS NOT NULL AND r.created_by=r.via_form AND r.id=ANY($2::uuid[])",
    [storeId, held],
  );
  if (!found.length) return rows;
  const hidden = new Set(found.map(({ id }) => id));
  return rows.map((row) => {
    if (!hidden.has(row.id)) return row;
    const cells = { ...row.cells };
    for (const key of keys) if (isId(cells[key])) delete cells[key];
    return { ...row, cells };
  });
}

/**
 * How another table reads this one (a link, a lookup, a rollup, a name): the
 * columns of `table` that are read as people's only where the rows are, as
 * text, `{ table, named }`, `named` each such key with the type the reader's
 * own definition has. Null without one. Their cells come from `namedCells`.
 */
export function asNamed(table, behind) {
  const keys = peopleThere(behind);
  if (!keys.length) return null;
  const named = new Map(
    keys.map((key) => [key, behind.retyped.get(key).own.type]),
  );
  return {
    named,
    table: {
      ...table,
      columns: table.columns.map((column) =>
        named.has(column.key)
          ? {
              key: column.key,
              label: column.label,
              type: "text",
              ...(column.internal ? { internal: true } : {}),
            }
          : column,
      ),
    },
  };
}

/** Stored `rows` of such a table: each person by name or not at all, a typed value as typed. */
export async function namedCells(tx, { behind, storeId, rows }, namesOf) {
  const keys = peopleThere(behind);
  const shown = await withoutHidden(tx, behind, storeId, rows);
  const names = await namesIn(
    shown.flatMap(({ cells }) => keys.map((key) => cells?.[key])),
    namesOf,
  );
  return shown.map((row) => {
    const cells = { ...row.cells };
    for (const key of keys) {
      const words = wordsOf({ shown: { type: "person" } }, cells[key], names);
      if (words === undefined || words === null || words === "")
        delete cells[key];
      else cells[key] = String(words);
    }
    return { ...row, cells };
  });
}

/** The formula columns of `node` that read a person's id of a retyped column. */
function unreadable(behind, node) {
  const people = new Set(peopleThere(behind));
  if (!people.size) return new Set();
  const found = new Set();
  if (!node) return found;
  for (let more = true; more;) {
    more = false;
    for (const [key, reads] of node.plan.reads)
      if (
        !found.has(key) &&
        [...reads].some((read) => people.has(read) || found.has(read))
      ) {
        found.add(key);
        more = true;
      }
  }
  return found;
}

const isId = (value) => typeof value === "string" && PERSON_ID.test(value);
const ANY_LENGTH = Object.freeze({
  ...TABLE_LIMIT_DEFAULTS,
  charactersPerCell: Number.MAX_SAFE_INTEGER,
});

/** What the cell says in words: a person's name, links by their texts, anything else as typed. */
function wordsOf({ shown }, value, names) {
  if (Array.isArray(value))
    return value
      .map((entry) => (typeof entry?.text === "string" ? entry.text : ""))
      .filter(Boolean)
      .join("; ");
  if (value !== null && typeof value === "object") return value.v;
  if (shown.type === "person" && isId(value)) return names[value.toLowerCase()];
  return value;
}

/** One answered value of a retyped column for the draft's column, undefined when empty. */
function drawnValue(column, value, names) {
  const words = wordsOf(column, value, names);
  if (words === undefined || words === null || words === "") return undefined;
  const { own } = column;
  if (own.type === "person") return { v: words, bad: true };
  if (own.type === "link") return [{ text: String(words) }];
  return fitCell(own, words, ANY_LENGTH);
}

async function namesIn(values, namesOf) {
  const ids = [
    ...new Set(values.filter(isId).map((value) => value.toLowerCase())),
  ];
  return ids.length ? namesOf(ids) : {};
}

/**
 * Answered cells (`[{ [key]: value }]`, null where there are none) for the
 * draft's own columns: a person as their name or nothing, links by their
 * texts, a text in a Person column as one that fits nobody. A formula reading
 * such a person is left out. `namesOf(ids)` answers
 * `{ [id]: name }`; `node` is the table's, null where nothing is worked out.
 */
export async function drawn(behind, node, list, namesOf) {
  if (!behind?.retyped.size) return list;
  const people = [...behind.retyped].filter(
    ([, { shown }]) => shown.type === "person",
  );
  const names = await namesIn(
    list.flatMap((cells) => people.map(([key]) => cells?.[key])),
    namesOf,
  );
  const gone = unreadable(behind, node);
  return list.map((cells) => {
    if (!cells) return cells;
    const out = { ...cells };
    for (const key of gone) delete out[key];
    for (const [key, column] of behind.retyped) {
      if (!Object.hasOwn(cells, key)) continue;
      if (column.closed) {
        delete out[key];
        continue;
      }
      const value = drawnValue(column, cells[key], names);
      if (value === undefined) delete out[key];
      else out[key] = value;
    }
    return out;
  });
}

/**
 * The groups of a query by `key` for the draft's own column: a person's group
 * has their name for its value. Groups that read the same now are one.
 */
export async function drawnGroups(behind, node, key, groups, namesOf) {
  if (!behind?.retyped.size || !groups) return groups;
  const person = behind.retyped.get(key)?.shown.type === "person";
  const gone = unreadable(behind, node).has(key);
  if (!person && !gone) return groups;
  const names = await namesIn(
    groups.map(({ value }) => value),
    namesOf,
  );
  const out = new Map();
  for (const group of groups) {
    const value = gone
      ? null
      : isId(group.value)
        ? (names[group.value.toLowerCase()] ?? null)
        : group.value;
    const had = out.get(value);
    if (!had) out.set(value, { ...group, value });
    else
      for (const name of ["count", "total", "n", "marked"])
        if (typeof group[name] === "number") had[name] += group[name];
  }
  return [...out.values()];
}
