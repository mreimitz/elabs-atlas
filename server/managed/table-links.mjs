import { StoreError } from "./store-errors.mjs";
import {
  ALLROWS_ROWS_MAX,
  HIDDEN_SOURCE,
  TOO_MANY_ROWS,
  cellValue,
  evaluateTableFormulas,
  formulaReads,
  tableFormulaEntryKind,
  tableFormulaKinds,
  tableFormulaPlan,
} from "../../src/spec/table-formula.mjs";
import { parse as parseFormula } from "../../src/spec/formula/parse.mjs";
import { dateToSerial, serialToIso } from "../../src/spec/formula/values.mjs";
import {
  FORMULA_SORT_ROWS_MAX,
  PLAIN_COLUMN_TYPES,
  TableRowsError,
  columnRows,
  ID_PATTERN,
  fitCell,
  fitLink,
  formulaRows,
  formulaSql,
  linkingRows,
  rowsById,
  rowsByName,
  rowsOver,
  viaRows,
} from "./table-rows.mjs";
import { asNamed, isClosed, namedCells } from "./table-in-public.mjs";

/** An id anywhere in a text, as a name made from a Person column would hold it. */
const ID_IN_TEXT = new RegExp(ID_PATTERN, "i");
/** The text a link's entry keeps, without a name Atlas took from a person's id (`keptTextSql`: the same in SQL). */
const keptText = ({ t, p }) => (p === true && ID_IN_TEXT.test(t) ? "" : t);

/**
 * DG-586: the values of a table that are not in its own cells: a link's linked
 * rows by name, a lookup's value ("Show from"), a rollup ("added up from") and
 * the formulas, across tables, for one request.
 *
 * A graph is made for one transaction and one person (`createTableGraph`).
 * It opens every other table through `open(documentId)`, which decides
 * `document.read` for that person before any row of it is read and answers
 * null for a table they cannot open (missing and in the Trash are alike). A
 * value that comes from such a table, directly or through any other column
 * of any table, is `closed`: it is never read or worked out, its cells are
 * `HIDDEN_SOURCE`, and a sort, filter, sum or group by it is refused.
 *
 * A column is described once a graph (`sourceOf`): its value's `type` (a
 * plain column type), whether a cell holds several (`many`), and whether it
 * is closed or cannot be worked out (`error`). A column that reaches itself
 * through other tables is an error, never a loop; `circles` keeps the way
 * round for the check of a save (table-graph.mjs), as `depth` (links crossed
 * one after another) and `reach` (the other tables read) of a source do.
 * `shows` is `reach` and every table whose rows it shows by name only: what a
 * publication asks about, never what a save is limited by.
 */

/**
 * How a graph opens another table: `readable(documentId)` decides
 * `document.read` and answers `{ d, table }`, `storeOf(documentId, d, opened)`
 * its store's id or null, or what `nodeOf` takes about its rows (DG-588),
 * `opened` being the whole answer of `readable` (DG-590: what makes the scope
 * of its form answers, table-answer-scope.mjs). A table this person may not
 * read, one that is missing or in the Trash and one that no longer loads are
 * all null. `behind` says which of its columns are stored otherwise (DG-593,
 * table-in-public.mjs).
 */
export const opener = (readable, storeOf) => async (documentId) => {
  try {
    const opened = await readable(documentId);
    const { d, table, behind = null } = opened;
    const store = await storeOf(documentId, d, opened);
    return {
      documentId,
      table,
      behind,
      head: d.headRevisionId ?? null,
      title: d.title,
      ...(store !== null && typeof store === "object"
        ? store
        : { storeId: store }),
    };
  } catch (cause) {
    if (
      (cause instanceof StoreError && cause.code === "not-found") ||
      (cause instanceof TableRowsError && cause.code === "table-unreadable")
    )
      return null;
    throw cause;
  }
};

const REF = /^ws\/([0-9a-f-]{36})$/;
/** A stored id no store has: a link's other side before that table has any row. */
const NO_STORE = "00000000-0000-0000-0000-000000000000";
const ERROR_CODE = /^#[A-Z0-9/!?]{1,8}$/;
const SQL_KINDS = Object.freeze(["number", "date", "text", "boolean"]);
const KIND_OF_TYPE = Object.freeze({
  number: "number",
  date: "date",
  check: "boolean",
});
const TYPE_OF_KIND = Object.freeze({
  number: "number",
  date: "date",
  boolean: "check",
});
/** The column types a linked row is named by, in the order they are looked for. */
const NAME_TYPES = Object.freeze(["text", "choice", "number", "date"]);
/**
 * The plain column of `columns` its rows are named by, or null: the only one
 * a copy is named by. `typeOf` says which type of a column counts.
 */
export const plainNameKey = (columns, typeOf = ({ type }) => type) =>
  columns.find((column) => NAME_TYPES.includes(typeOf(column)))?.key ?? null;
/** Plain words for an error the database worked out (DG-596's codes). */
const ERROR_WORDS = Object.freeze({
  "#DIV/0!": "Divided by zero",
  "#NUM!": "There is no result for these numbers",
  "#N/A": "No value was found",
  "#VALUE!": "These values cannot be used here",
});
const error = (code, message) => Object.freeze({ error: code, message });
const CIRCLE = error("#REF!", "This calculation uses itself");
const TOO_FAR = error("#REF!", "This reads through too many tables");
const GONE = error("#REF!", "The column this reads is gone");
const NOT_NUMBERS = error("#VALUE!", "These values cannot be added up");

const kindOf = (type) => KIND_OF_TYPE[type] ?? "text";
const isError = (value) =>
  value !== null &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  typeof value.error === "string";
const isEmpty = (value) =>
  value === undefined ||
  value === null ||
  value === "" ||
  (Array.isArray(value) && !value.length);
const computed = (column) => !PLAIN_COLUMN_TYPES.includes(column.type);

/** The document a column's `table` names, or null. */
export function tableRef(column) {
  const m = typeof column?.table === "string" ? REF.exec(column.table) : null;
  return m ? m[1].toLowerCase() : null;
}

/**
 * A worked-out value (as `evaluateTableFormulas` answers it) as the row store
 * sorts and filters it: `[value, errorCode]`, a date kind's value as its
 * serial, an empty answer `[null, null]`.
 */
export function sortValue(value, kind) {
  if (value === undefined || value === null || value === "")
    return [null, null];
  if (typeof value === "object")
    return [
      null,
      typeof value.error === "string" && ERROR_CODE.test(value.error)
        ? value.error
        : "#VALUE!",
    ];
  switch (kind) {
    case "date": {
      const serial =
        typeof value === "string" ? dateToSerial(value) : Number(value);
      return Number.isFinite(serial) ? [serial, null] : [null, "#VALUE!"];
    }
    case "number":
      return typeof value === "number" && Number.isFinite(value)
        ? [value, null]
        : [null, "#VALUE!"];
    case "boolean":
      return typeof value === "boolean" ? [value, null] : [null, "#VALUE!"];
    default:
      // A mixed kind is text: a number or yes or no sorts as its text.
      return [
        typeof value === "boolean" ? (value ? "TRUE" : "FALSE") : String(value),
        null,
      ];
  }
}

/** A value the database worked out (`{ v, e }`) as the rows API answers it, null when empty. */
export function shownValue(cell, kind) {
  if (cell.e != null)
    return {
      error: ERROR_CODE.test(cell.e) ? cell.e : "#VALUE!",
      message: ERROR_WORDS[cell.e] ?? ERROR_WORDS["#VALUE!"],
    };
  if (cell.v === null || cell.v === undefined || cell.v === "") return null;
  if (kind === "date") {
    const iso = serialToIso(Number(cell.v));
    return iso || { error: "#NUM!", message: "Not a date" };
  }
  if (kind === "number") return Number(cell.v);
  return cell.v;
}

/** One value of a source as a formula reads it (a date as its serial, an error as itself). */
function inputOf(type, value) {
  if (isError(value)) return value;
  return cellValue({ type }, value);
}

/** A name as text: a cell that does not fit reads as it was typed. */
export function nameText(value) {
  if (value === undefined || value === null || isError(value)) return "";
  if (typeof value === "object") return String(value.v ?? "");
  return String(value);
}

export const textKey = (text) => text.trim().toLowerCase();

/**
 * @param {{
 *   tx: { query: Function },
 *   open: (documentId: string, from: { inPublic: boolean, answers: boolean }) => Promise<{
 *     documentId: string, table: object, storeId: string|null,
 *     title?: string }|null>,
 *   today: number,
 *   limits: Record<string, number>,
 *   icuReady: () => Promise<boolean>,
 *   peopleNames?: (ids: string[]) => Promise<Record<string, string>>,
 * }} given `peopleNames`: the display names of people by id, for the columns
 *   another table reads as names (`asSeen`); without it they are empty
 */
export function createTableGraph({
  tx,
  open,
  today,
  limits,
  icuReady,
  peopleNames = async () => ({}),
}) {
  const nodes = new Map();
  let topAsDraft = false;

  /**
   * A table of the graph from what `open` (or the caller, for its own) answered.
   *
   * DG-588: `linkStoreId` is the store links to its rows name (a copy keeps
   * the row ids of the store it was taken from), `copied` whether its rows
   * are such a copy, `asOf` when it was taken, `publicationId` the publication
   * the document had when `table` was read (null where nobody says),
   * `aliases` the other documents that are this table (its draft, or its
   * place in Public), and `shown`
   * what its publication shows of tables its readers may not open:
   * `{ sources: Map<documentId, { table, storeId, linkStoreId, title, asOf }>,
   * numbers: { storeId, types: { [key]: type }, asOf }|null,
   * leftOut: Set<documentId> }`, the same for everyone who opens it there.
   * `leaves` holds the tables a draft's own publication leaves out: the draft
   * reads them as ever, and `access` names the columns Public does not show.
   * DG-593: `behind` names the columns whose cells are stored otherwise, and
   * `named` those of them this node reads as names (`asSeen`), with the type
   * the reader's own definition has. `head` is the newest version of the
   * document when it was read, null where nobody says (`tablesRead`).
   *
   * DG-590: `answers` is the scope of the private form answers among its rows
   * (table-answer-scope.mjs), null for none, and `asDraft` whether the caller's
   * own table was opened as a draft and this one is read from there: only then
   * the tables its columns name show their answers too. A table read both ways
   * is two nodes (`nodeAt`), so neither ever has the values of the other.
   */
  function nodeOf({
    documentId,
    table,
    behind = null,
    head = null,
    named = null,
    storeId,
    title = table.title,
    linkStoreId = storeId,
    copied = false,
    asOf = null,
    publicationId = null,
    aliases = [],
    shown = null,
    leaves = null,
    given = false,
    answers = null,
    asDraft = false,
  }) {
    const columns = table.columns;
    return {
      documentId,
      title,
      table,
      behind,
      head,
      named,
      storeId,
      linkStoreId,
      copied,
      asOf,
      publicationId,
      aliases,
      shown,
      leaves,
      given,
      answers,
      asDraft,
      columns,
      byKey: new Map(columns.map((column) => [column.key, column])),
      plain: columns.filter((column) => !computed(column)),
      plan: tableFormulaPlan(columns),
      sources: new Map(),
      nameKey: undefined,
    };
  }

  /** The caller's own table, already read; links back to it find this node. */
  function top(given) {
    const node = nodeOf(given);
    topAsDraft = node.asDraft;
    nodes.set(nodeKey(node.documentId, node), node);
    return node;
  }

  /**
   * DG-593: the tables whose own rows this graph may have read, each with the
   * versions their cells follow: `[{ documentId, head, shown }]`, `shown`
   * Public's head for a draft whose rows are there (`headsUnchanged`). A fixed
   * copy never changes, so it is none of them.
   */
  const tablesRead = () =>
    [...new Set(nodes.values())].flatMap((node) =>
      node && !node.copied && node.storeId && node.head
        ? [
            {
              documentId: node.documentId,
              head: node.head,
              shown:
                node.behind && node.behind.documentId !== node.documentId
                  ? node.behind.revisionId
                  : null,
            },
          ]
        : [],
    );

  const twins = new Map();
  /**
   * DG-593: `node` as another table reads it. Where a column is a Person
   * column only in the version its cells follow (`asNamed`), its values are
   * the people's names, as text: a lookup, a name, a total or a formula made
   * from one then has the name in it, never an id. The caller's own table
   * keeps its columns as they are stored, for the row store; a link of it to
   * itself leads to this second node.
   */
  function asSeen(node) {
    if (!node?.behind || node.named) return node;
    if (!twins.has(node)) {
      const seen = asNamed(node.table, node.behind);
      twins.set(node, seen ? nodeOf({ ...node, ...seen }) : node);
    }
    return twins.get(node);
  }

  /** Stored rows of `node` as `asSeen` gives them. */
  const asRead = (node, rows) =>
    node.named && rows.length
      ? namedCells(
          tx,
          { behind: node.behind, storeId: node.storeId, rows },
          peopleNames,
        )
      : rows;

  /** Under what a table is kept: apart when its form answers are asked for. */
  const nodeKey = (documentId, { asDraft = false, inPublic = false }) =>
    `${inPublic ? "public:" : asDraft ? "draft:" : ""}${documentId}`;

  const bare = new Map();
  /**
   * DG-590: `node` without form answers, its own and those its values are
   * worked out from. What a write keeps of another table, a row's name in a
   * link cell, is read from here: others read it who do not see them.
   */
  function withoutAnswers(node) {
    if (!node?.asDraft) return node;
    if (!bare.has(node))
      bare.set(node, nodeOf({ ...node, answers: null, asDraft: false }));
    return bare.get(node);
  }

  const isTable = (node, documentId) =>
    node.documentId === documentId || node.aliases.includes(documentId);

  /**
   * The table `documentId` as `from` (a node, or none) reads it. A draft and
   * its place in Public are one table, so the one met first answers for both;
   * with `itself` only the document asked for does, or the place of a draft
   * the person cannot open. What a publication shows never asks for form
   * answers, whoever reads it, nor does anything read from there.
   */
  async function nodeAt(documentId, from = null, { itself = false } = {}) {
    if (!documentId) return null;
    const inPublic = from?.shown != null;
    const asDraft = !inPublic && (from ? from.asDraft : topAsDraft);
    const at = `${itself ? "itself:" : ""}${nodeKey(documentId, { asDraft, inPublic })}`;
    if (nodes.has(at)) return asSeen(nodes.get(at));
    const met = [...nodes.values()].find(
      (node) =>
        node &&
        node.asDraft === asDraft &&
        (itself
          ? node.documentId === documentId
          : (node.shown != null) === inPublic && isTable(node, documentId)),
    );
    let node = met ?? null;
    if (!node) {
      const found = await open(documentId, { inPublic, answers: asDraft });
      node = found
        ? ([...nodes.values()].find(
            (one) =>
              one?.documentId === found.documentId && one.asDraft === asDraft,
          ) ??
          nodeOf({
            ...found,
            asDraft,
            answers: asDraft ? (found.answers ?? null) : null,
          }))
        : null;
    }
    nodes.set(at, node);
    return asSeen(node);
  }

  /**
   * DG-593: the definition this person reads `documentId` with themselves, as
   * `from` reads it, null when they cannot open it. `nodeAt` may answer what
   * a fixed copy shows of that table, which has values and no formulas.
   */
  const definitionOpen = async (documentId, from) =>
    (await open(documentId, { inPublic: from?.shown != null }))?.table ?? null;

  /**
   * The table a column of `node` names. In Public a table its readers may not
   * open is what the publication shows of it, the same for everyone, its
   * author too; one that was left out is none.
   */
  async function follow(node, column) {
    const ref = tableRef(column);
    if (!ref) return null;
    if (isTable(node, ref)) return asSeen(node);
    if (leftOut(node, column)) return null;
    const given = node.shown?.sources.get(ref);
    if (!given) return nodeAt(ref, node);
    const at = `${node.documentId}/${ref}`;
    if (!nodes.has(at))
      nodes.set(
        at,
        nodeOf({ ...given, documentId: ref, copied: true, given: true }),
      );
    return nodes.get(at);
  }
  const leftOut = (node, column) =>
    node.shown?.leftOut.has(tableRef(column)) === true ||
    isClosed(node.behind, column.key);

  // The columns being described now, `documentId/key`: one met again is a circle.
  const chain = [];
  /** Each circle met: its columns in order, `[{ documentId, title, key, label }]`, the first again at the end. */
  const circles = [];
  const NOWHERE = Object.freeze({
    depth: 0,
    reach: new Set(),
    shows: new Set(),
  });

  /**
   * What column `key` of `node` holds: `{ column, closed, error, type, many,
   * kind }` and, by its type, `target`/`link`/`from` (another table's node and
   * source). `kind` is its formula kind, of one entry when `many`.
   */
  async function sourceOf(node, key) {
    if (node.sources.has(key)) return node.sources.get(key);
    const column = node.byKey.get(key);
    const base = {
      column,
      closed: false,
      error: null,
      many: false,
      ...NOWHERE,
    };
    if (!column) return { ...base, error: GONE, type: "text", kind: "text" };
    if (!computed(column)) {
      const plain = { ...base, type: column.type, kind: kindOf(column.type) };
      node.sources.set(key, plain);
      return plain;
    }
    const at = `${node.documentId}/${key}`;
    const from = chain.findIndex((step) => step.at === at);
    if (from >= 0) {
      const step = ({ node: held, key: name }) => ({
        documentId: held.documentId,
        title: held.title,
        key: name,
        label: held.byKey.get(name).label,
      });
      circles.push([...chain.slice(from).map(step), step({ node, key })]);
      return { ...base, error: CIRCLE, type: "text", kind: "text" };
    }
    // Far past any limit a save passes: never followed without an end.
    // A table and its second node (`asSeen`) are one.
    const tables = new Set(chain.map((step) => step.node.documentId));
    if (tables.size > limits.tablesPerChain)
      return { ...base, error: TOO_FAR, type: "text", kind: "text" };
    chain.push({ at, node, key });
    let source;
    try {
      source = { ...base, type: "text", ...(await describe(node, column)) };
    } finally {
      chain.pop();
    }
    source.kind ??= kindOf(source.type);
    node.sources.set(key, source);
    return source;
  }

  const tablesOf = (reads, set, target) =>
    new Set([
      ...(target ? [target.documentId] : []),
      ...reads.flatMap((read) => [...(read?.[set] ?? [])]),
    ]);

  /**
   * The depth, reach and `shows` of a column reading `reads` (sources), in
   * `target` when it crosses a link. A link itself reads no value there, it
   * shows the rows of `named` by name.
   */
  const reached = (reads, target = null, named = target) => ({
    depth:
      Math.max(0, ...reads.map((read) => read?.depth ?? 0)) + (target ? 1 : 0),
    reach: tablesOf(reads, "reach", target),
    shows: tablesOf(reads, "shows", named),
  });

  async function describe(node, column) {
    switch (column.type) {
      case "link": {
        const target = await follow(node, column);
        // The rows are shown by name; a name worked out may lead back here.
        const name = target ? await nameKeyOf(target) : null;
        const named = name ? await sourceOf(target, name) : null;
        return {
          target,
          closed: !target,
          left: leftOut(node, column),
          many: column.many === true,
          ...reached([named], null, target),
        };
      }
      case "lookup": {
        const link = await sourceOf(node, column.via);
        if (link.column?.type !== "link") return { error: GONE };
        const { target, many } = link;
        if (!target) return { closed: true, left: link.left, many };
        const from = await sourceOf(target, column.column);
        return {
          link,
          target,
          from,
          closed: from.closed,
          error: from.error,
          type: from.type,
          ...reached([from], target),
          many: many || from.many,
        };
      }
      case "rollup": {
        const numbers = node.shown?.numbers;
        if (numbers?.types[column.key] && !leftOut(node, column))
          return { numbers, target: null, type: numbers.types[column.key] };
        const target = await follow(node, column);
        const number = { target, type: "number" };
        if (!target)
          return { ...number, closed: true, left: leftOut(node, column) };
        const link = target.byKey.get(column.link);
        if (isClosed(target.behind, column.link))
          return { ...number, closed: true };
        if (link?.type !== "link" || !isTable(node, tableRef(link)))
          return { ...number, error: GONE };
        const from =
          column.column == null ? null : await sourceOf(target, column.column);
        const where =
          column.where == null
            ? null
            : await sourceOf(target, column.where.key);
        if (from?.closed || where?.closed) return { ...number, closed: true };
        const failed = from?.error ?? where?.error ?? null;
        if (failed) return { ...number, error: failed };
        const out = {
          ...number,
          from,
          where,
          ...reached([from, where], target),
        };
        if (column.agg === "count") return out;
        if (!from) return { ...out, error: GONE };
        const ends = column.agg === "largest" || column.agg === "smallest";
        if (from.type !== "number" && !(ends && from.type === "date"))
          return { ...out, error: NOT_NUMBERS };
        return { ...out, type: ends ? from.type : "number" };
      }
      case "formula": {
        const reads = [];
        for (const read of node.plan.reads.get(column.key) ?? [])
          if (node.byKey.has(read)) reads.push(await sourceOf(node, read));
        const own = kindsOf(node)[column.key];
        const many = own === "list";
        // A list sorts and filters by its entries, as a lookup of several does.
        const kind = many
          ? tableFormulaEntryKind(node.columns, column.key, (read) => {
              const source = node.sources.get(read);
              return source?.many ? source.kind : undefined;
            })
          : own;
        return {
          closed: reads.some((read) => read.closed),
          left: reads.some((read) => read.left),
          error: reads.some((read) => read.error === CIRCLE) ? CIRCLE : null,
          ...reached(reads),
          type: TYPE_OF_KIND[kind] ?? "text",
          kind,
          many,
        };
      }
      default:
        return { error: GONE };
    }
  }

  /** A lookup's or rollup's kind from what is described so far (`tableFormulaKinds`). */
  const lookupKindIn = (node) => (column) => {
    const source = node.sources.get(column.key);
    return source ? (source.many ? "list" : source.kind) : undefined;
  };
  const kindsOf = (node) =>
    node.plan.order.length
      ? tableFormulaKinds(node.columns, { lookupKind: lookupKindIn(node) })
      : {};

  /**
   * The column a linked row is named by: the table's first plain text,
   * choice, number or date column, in that order of the columns as written;
   * else its first formula with one value this person may see; null for none.
   * DG-593: of a column whose cells are stored otherwise, the type the
   * reader's own definition has counts. One that holds links by now names no
   * row: names that lead from row to row could run in a circle.
   */
  async function nameKeyOf(node) {
    if (node.nameKey !== undefined) return node.nameKey;
    let found = plainNameKey(node.columns, (column) =>
      computed(column)
        ? column.type
        : (node.behind?.retyped.get(column.key)?.own.type ?? column.type),
    );
    if (!found)
      for (const key of node.plan.order) {
        const source = await sourceOf(node, key);
        if (source.closed || source.error || source.many) continue;
        found = key;
        break;
      }
    node.nameKey = found;
    return found;
  }

  /** The stored cells of `node` that working out `keys` reads. */
  function cellsFor(node, keys) {
    const out = new Set();
    const add = (key) => {
      const column = node.byKey.get(key);
      if (!column) return;
      if (column.type === "lookup") add(column.via);
      else if (column.type === "formula")
        for (const read of node.plan.reads.get(key) ?? []) add(read);
      else if (column.type !== "rollup") out.add(key);
    };
    for (const key of keys) add(key);
    return [...out];
  }

  const entriesOf = (cell) =>
    Array.isArray(cell)
      ? cell.filter((entry) => entry && typeof entry === "object")
      : [];

  /** Rows of a linked table by id with the values of `keys`: `Map<rowId, { [key]: value }>`. */
  async function linkedRows(target, ids, keys, options) {
    if (!target.storeId || !ids.length) return new Map();
    const found = await rowsById(tx, {
      storeId: target.storeId,
      keys: cellsFor(target, keys),
      rowIds: ids,
      answers: target.answers,
    });
    const rows = await asRead(
      target,
      [...found].map(([id, cells]) => ({ id, cells })),
    );
    const values = await valuesOf(target, keys, rows, options);
    return new Map(rows.map((row, i) => [row.id, values[i]]));
  }

  /**
   * The link cells of `rows` in column `key` as answered: per row a list of
   * `{ id, text }`, `{ id, text, deleted: true }` for a row that is gone, or
   * `{ text }` for a name linked to no row; the text is the row's name now.
   * Into a table this person cannot open: only the texts someone typed,
   * without ids, never a name Atlas took from that table. A row that is not
   * in the copy a published table shows is answered the same way (DG-588),
   * and a column that was left out has no cells at all.
   *
   * DG-593: `options.withoutGone` (what a copy is filled from) leaves out a
   * name Atlas took from a row that is gone: it goes with the row, and may
   * have been made from a person's id. A text someone typed stays. Elsewhere
   * such a name with an id in it is answered empty: the linked table may have
   * had a Person column for its names, and an id is never a name.
   */
  async function linkCells(node, key, rows, options) {
    const source = await sourceOf(node, key);
    const cells = rows.map((row) => entriesOf(row.cells?.[key]));
    if (source.left) return cells.map(() => []);
    if (source.closed)
      return cells.map((entries) =>
        entries
          .filter((entry) => entry.p !== true)
          .map((entry) => ({ text: entry.t })),
      );
    const ids = [
      ...new Set(
        cells.flat().flatMap((entry) => (entry.id == null ? [] : [entry.id])),
      ),
    ];
    const name = await nameKeyOf(source.target);
    const found = await linkedRows(
      source.target,
      ids,
      name ? [name] : [],
      options,
    );
    return cells.map((entries) =>
      entries.flatMap((entry) => {
        if (entry.id == null) return [{ text: keptText(entry) }];
        const row = found.get(entry.id);
        if (!row && (source.target.copied || options?.withoutGone))
          return entry.p === true ? [] : [{ text: entry.t }];
        if (!row)
          return [{ id: entry.id, text: keptText(entry), deleted: true }];
        return [
          {
            id: entry.id,
            text: name ? nameText(row[name]) : entry.p === true ? "" : entry.t,
          },
        ];
      }),
    );
  }

  /**
   * The values of `keys` for `rows` (`[{ id, cells }]`, the cells `cellsFor`
   * names loaded), one `{ [key]: value }` a row, an empty value left out: a
   * plain cell as stored, a link the names, a lookup the linked rows' cells,
   * a list where a cell holds several, an error as `{ error, message }`.
   */
  async function valuesOf(node, keys, rows, options = {}) {
    const out = rows.map(() => ({}));
    if (!rows.length) return out;
    const put = (i, key, value) => {
      if (!isEmpty(value)) out[i][key] = value;
    };
    const formulas = [];
    const simple = new Map();
    for (const key of new Set(keys)) {
      const source = await sourceOf(node, key);
      const { column } = source;
      if (!column) continue;
      if (source.closed && column.type !== "link") {
        rows.forEach((_, i) => put(i, key, HIDDEN_SOURCE));
        continue;
      }
      if (source.error) {
        rows.forEach((_, i) => put(i, key, source.error));
        continue;
      }
      if (!computed(column)) {
        rows.forEach((row, i) => put(i, key, row.cells?.[key]));
        continue;
      }
      if (column.type === "formula") {
        formulas.push(key);
        continue;
      }
      if (column.type === "link") {
        const cells = await linkCells(node, key, rows, options);
        cells.forEach((entries, i) => {
          const names = entries.map((entry) => entry.text).filter(Boolean);
          put(i, key, source.many ? names : names[0]);
        });
        continue;
      }
      if (column.type === "lookup") {
        const cells = rows.map((row) =>
          entriesOf(row.cells?.[column.via]).flatMap((entry) =>
            entry.id == null ? [] : [entry.id],
          ),
        );
        const found = await linkedRows(
          source.target,
          [...new Set(cells.flat())],
          [column.column],
          options,
        );
        cells.forEach((ids, i) => {
          const values = ids
            .map((id) => found.get(id)?.[column.column])
            .flat()
            .filter((value) => !isEmpty(value));
          put(i, key, source.many ? values : values[0]);
        });
        continue;
      }
      if (source.numbers) {
        const { storeId } = source.numbers;
        const found = await rowsById(tx, {
          storeId,
          keys: [key],
          rowIds: rows.map((row) => row.id),
        });
        rows.forEach((row, i) => put(i, key, found.get(row.id)?.[key]));
        continue;
      }
      // A rollup: the database adds up plain columns, else worked out here.
      const via = viaOf(node, source);
      if (via) simple.set(key, { kind: source.kind, via });
      else {
        const values = await rolledUp(node, source, rows, options);
        rows.forEach((row, i) => put(i, key, values.get(row.id)));
      }
    }
    if (simple.size) {
      const found = node.storeId
        ? await viaRows(tx, {
            storeId: node.storeId,
            formulas: simple,
            rowIds: rows.map((row) => row.id),
            answers: node.answers,
          })
        : new Map();
      rows.forEach((row, i) => {
        for (const [key, { kind }] of simple) {
          const v = found.get(row.id)?.[key];
          if (v !== undefined) put(i, key, shownValue({ v }, kind));
        }
      });
    }
    if (formulas.length) {
      const worked = await formulaCells(node, formulas, rows, options);
      const dates = formulas.filter((key) => {
        const source = node.sources.get(key);
        return source?.many && source.kind === "date";
      });
      worked.forEach((values, i) => {
        Object.assign(out[i], values);
        // A formula answers a list of dates as their numbers.
        for (const key of dates)
          if (Array.isArray(out[i][key]))
            out[i][key] = out[i][key].map((v) => shownValue({ v }, "date"));
      });
    }
    return out;
  }

  /**
   * The rows a rollup of `rows` goes over, those its condition keeps:
   * `Map<rowId, [{ row, values }]>`, `row` the linking row as it is read and
   * `values` what it adds (`[true]` where the rows are counted). Null past `max`.
   */
  async function countedRows(node, source, rows, options, max) {
    const { column, target, from, where } = source;
    const every = target.storeId
      ? await linkingRows(tx, {
          storeId: node.linkStoreId,
          sourceStoreId: target.storeId,
          linkKey: column.link,
          rowIds: rows.map((row) => row.id),
          keys: cellsFor(
            target,
            [column.column, column.where?.key].filter(Boolean),
          ),
          max,
          answers: target.answers,
        })
      : { rows: [], more: false };
    if (every.more) return null;
    const keys = [column.column, column.where?.key].filter(Boolean);
    const linking = await asRead(target, every.rows);
    const values = await valuesOf(target, keys, linking, options);
    const wanted = where
      ? inputOf(
          where.type,
          fitCell(
            { key: column.where.key, type: where.type },
            column.where.value,
          ),
        )
      : null;
    const groups = new Map(rows.map((row) => [row.id, []]));
    every.rows.forEach((row, i) => {
      if (where) {
        const held = [values[i][column.where.key]].flat();
        const matches = held.some(
          (value) => !isEmpty(value) && inputOf(where.type, value) === wanted,
        );
        if (!matches) return;
      }
      groups.get(row.to)?.push({
        row: linking[i],
        values: from ? [values[i][column.column]].flat() : [true],
      });
    });
    return groups;
  }

  /** A rollup over columns that are worked out themselves: `Map<rowId, value>`. */
  async function rolledUp(node, source, rows, options) {
    const { column, from } = source;
    const out = new Map();
    const groups = await countedRows(
      node,
      source,
      rows,
      options,
      ALLROWS_ROWS_MAX,
    );
    if (!groups) {
      for (const row of rows) out.set(row.id, TOO_MANY_ROWS);
      return out;
    }
    for (const [id, counted] of groups) {
      const lists = counted.map(({ values }) => values);
      const held = lists.flat().filter((value) => !isEmpty(value));
      if (column.agg === "count") {
        out.set(
          id,
          lists.filter((list) => list.some((v) => !isEmpty(v))).length,
        );
        continue;
      }
      const failed = held.find(isError);
      if (failed) {
        out.set(id, failed);
        continue;
      }
      const numbers = held
        .map((value) => inputOf(from.type, value))
        .filter((value) => typeof value === "number");
      if (!numbers.length) continue;
      const total = numbers.reduce((sum, value) => sum + value, 0);
      const v = {
        sum: () => total,
        average: () => total / numbers.length,
        largest: () => numbers.reduce((a, b) => Math.max(a, b)),
        smallest: () => numbers.reduce((a, b) => Math.min(a, b)),
      }[column.agg]();
      out.set(id, shownValue({ v }, source.kind));
    }
    return out;
  }

  /**
   * DG-593: the rows of other tables (and other rows of the same one) that the
   * values of a fixed copy were worked out with, so that deleting or erasing
   * one can empty them. `wanted` is `Map<key, rowIds>`: the cells of `node`
   * that are stored. It answers `{ origins, unclear }`: `origins` as
   * `[{ rowId, key, storeId, targetId }]`, `storeId` always the table's own
   * store, never a copy of it, and `unclear` the cells `[{ rowId, key }]`
   * whose origins cannot be kept (below). More than `most` of them, or
   * of one step on the way, throws what `over` answers.
   *
   * It takes a node and rows and nothing of a chart: what a published table
   * shows of others, and its totals, are given the same.
   *
   * - A link names its rows, and what a row's name is made from.
   * - A lookup names the linked rows, also one whose value is empty, and
   *   what the value there is made from: over two tables, a row of each.
   * - The largest and the smallest are one row's value: every row that has it.
   * - A sum, an average and a count have none, also over one row.
   * - A formula has the origins of all it reads in its own row. Of ALLROWS the
   *   other rows are not named: each cell would name the whole table.
   * - A plain value of the table itself has none. One that stands in what a
   *   published table shows of another (`given`), or in its totals, has those
   *   that copy keeps of it (`keptOrigins`): they are carried on. A copy made
   *   before they were kept has none to give.
   *
   * A draft and its place in Public are one table with one store of its own
   * (`linkStoreId`), so a cell worked out through both names a row once. Rows
   * of two tables have the same id only where somebody chose it so when adding
   * them. An entry is kept by the row's id without its store, so a cell made
   * from both would lose one of them: it is `unclear`, and not shown.
   */
  async function rowsBehind(node, wanted, { most, over }) {
    const out = { origins: [], unclear: [] };
    const keys = [...wanted.keys()].filter(
      (key) => wanted.get(key).length && mayHaveOrigins(node, key),
    );
    if (!keys.length || !node.storeId) return out;
    const rows = await storedRows(
      node,
      keys,
      keys.flatMap((key) => wanted.get(key)),
    );
    for (const key of keys) {
      const ids = new Set(wanted.get(key));
      const shown = rows.filter((row) => ids.has(row.id));
      const found = await behindCells(node, key, shown, { most, over });
      shown.forEach(({ id: rowId }, i) => {
        const named = [...found[i]].map((origin) => origin.split("/"));
        if (new Set(named.map(([, id]) => id)).size < named.length)
          out.unclear.push({ rowId, key });
        else
          for (const [storeId, targetId] of named)
            out.origins.push({ rowId, key, storeId, targetId });
      });
      if (out.origins.length > most) throw over();
    }
    return out;
  }

  const ENDS = ["largest", "smallest"];
  /** Whether a cell of column `key` can have an origin at all: a sum, an average and a count never do. */
  const mayHaveOrigins = (node, key) => {
    const column = node.byKey.get(key);
    return computed(column)
      ? column.type !== "rollup" || ENDS.includes(column.agg)
      : node.given;
  };

  /** The origins copy `storeId` keeps of its cells in column `key`: for each of `rows` a list of `storeId/rowId`. */
  async function keptOrigins(storeId, key, rows, limit) {
    const { rows: kept } = await tx.query(
      `SELECT row_id, target_store_id, target_row_id FROM table_links
        WHERE store_id=$1::uuid AND column_key=$2 AND row_id=ANY($3::uuid[]) LIMIT $4`,
      [storeId, key, rows.map(({ id }) => id), limit.most + 1],
    );
    if (kept.length > limit.most) throw limit.over();
    const of = new Map(rows.map(({ id }) => [id, []]));
    for (const one of kept)
      of.get(one.row_id).push(`${one.target_store_id}/${one.target_row_id}`);
    return rows.map(({ id }) => of.get(id));
  }

  /** The rows `ids` of `node` that are there, with the cells that `keys` read. */
  const storedRows = async (node, keys, ids) =>
    asRead(
      node,
      [
        ...(await rowsById(tx, {
          storeId: node.storeId,
          keys: cellsFor(node, keys),
          rowIds: ids,
          answers: node.answers,
        })),
      ].map(([id, cells]) => ({ id, cells })),
    );

  /** `rowsBehind` of one column: for each of `rows` a set of `storeId/rowId`. */
  async function behindCells(node, key, rows, limit) {
    const out = rows.map(() => new Set());
    if (!rows.length) return out;
    let size = 0;
    const add = (i, origins) => {
      for (const origin of origins) {
        if (out[i].has(origin)) continue;
        out[i].add(origin);
        size += 1;
        if (size > limit.most) throw limit.over();
      }
    };
    /** Rows of `target` with what their column `read` (null: none) is made from. */
    const through = async (target, linked, read) => {
      if (!target.storeId || !target.linkStoreId || !linked.length)
        return new Map();
      const keys = read ? [read] : [];
      const there = await storedRows(target, keys, linked);
      const more = read
        ? await behindCells(target, read, there, limit)
        : there.map(() => []);
      return new Map(
        there.map(({ id }, i) => [
          id,
          [`${target.linkStoreId}/${id}`, ...more[i]],
        ]),
      );
    };
    const source = await sourceOf(node, key);
    const { column, target } = source;
    if (!column || source.closed || source.error || !mayHaveOrigins(node, key))
      return out;
    const copy = computed(column) ? source.numbers?.storeId : node.storeId;
    if (copy) {
      (await keptOrigins(copy, key, rows, limit)).forEach((origins, i) =>
        add(i, origins),
      );
      return out;
    }
    if (column.type === "formula") {
      for (const read of node.plan.reads.get(key) ?? [])
        (await behindCells(node, read, rows, limit)).forEach((origins, i) =>
          add(i, origins),
        );
      return out;
    }
    if (column.type === "link" || column.type === "lookup") {
      const cells = rows.map((row) =>
        entriesOf(row.cells?.[column.type === "link" ? key : column.via])
          .map((entry) => entry.id)
          .filter((id) => id != null),
      );
      const found = await through(
        target,
        [...new Set(cells.flat())],
        column.type === "link" ? await nameKeyOf(target) : column.column,
      );
      cells.forEach((ids, i) => {
        for (const id of ids) add(i, found.get(id) ?? []);
      });
      return out;
    }
    const groups = await countedRows(node, source, rows, {}, limit.most);
    if (!groups) throw limit.over();
    const ends = rows.map(({ id }) => {
      const held = groups.get(id).flatMap(({ row, values }) =>
        values
          .filter((value) => !isEmpty(value))
          .map((value) => ({ id: row.id, n: inputOf(source.from.type, value) }))
          .filter(({ n }) => typeof n === "number"),
      );
      const end = held.reduce(
        (a, { n }) =>
          a === null || (column.agg === "largest" ? n > a : n < a) ? n : a,
        null,
      );
      return [
        ...new Set(held.filter(({ n }) => n === end).map((one) => one.id)),
      ];
    });
    const found = await through(
      target,
      [...new Set(ends.flat())],
      column.column,
    );
    ends.forEach((ids, i) => {
      for (const id of ids) add(i, found.get(id) ?? []);
    });
    return out;
  }

  /**
   * How the database works `source` out (`viaSql` in table-rows.mjs), or null
   * when it reads a column that is itself worked out or read as names
   * (`asSeen`), or a copy, whose rows the links do not name by its own store.
   */
  function viaOf(node, source) {
    const { column, target } = source;
    if (source.numbers || target?.copied) return null;
    if (column.type === "rollup" && node.copied) return null;
    const plain = (from) =>
      from && !computed(from.column) && !target.named?.has(from.column.key)
        ? { key: from.column.key, type: from.column.type }
        : null;
    if (column.type === "link") {
      const name = target.nameKey ? target.byKey.get(target.nameKey) : null;
      if (name && (computed(name) || target.named?.has(name.key))) return null;
      return {
        type: "name",
        linkKey: column.key,
        targetStoreId: target.storeId,
        answers: target.answers,
        column: name ? { key: name.key, type: name.type } : null,
      };
    }
    if (column.type === "lookup") {
      const from = plain(source.from);
      return from
        ? {
            type: "lookup",
            linkKey: column.via,
            targetStoreId: target.storeId,
            answers: target.answers,
            column: from,
          }
        : null;
    }
    if (column.type !== "rollup") return null;
    const from = plain(source.from);
    const where = plain(source.where);
    if ((source.from && !from) || (source.where && !where)) return null;
    return {
      type: "rollup",
      sourceStoreId: target.storeId ?? NO_STORE,
      answers: target.storeId ? target.answers : null,
      linkKey: column.link,
      agg: column.agg,
      column: from,
      where: where ? { column: where, value: column.where.value } : null,
    };
  }

  const readsOf = (node, keys) => [
    ...new Set(keys.flatMap((key) => [...(node.plan.reads.get(key) ?? [])])),
  ];
  const plainReads = (node, keys) =>
    readsOf(node, keys).filter((key) => {
      const column = node.byKey.get(key);
      return column && !computed(column);
    });

  /** Each value formulas `keys` read that is not a cell of `rows`, one a row. */
  async function inputsFor(node, keys, rows, options) {
    const reads = readsOf(node, keys).filter((key) => {
      const column = node.byKey.get(key);
      return column && computed(column) && !node.sources.get(key)?.closed;
    });
    const inputs = {};
    if (!reads.length) return inputs;
    const values = await valuesOf(node, reads, rows, options);
    for (const key of reads) {
      const source = await sourceOf(node, key);
      inputs[key] = values.map((row) => {
        const value = row[key];
        if (!source.many || isError(value))
          return value === undefined ? null : inputOf(source.type, value);
        const items = [value ?? []]
          .flat()
          .map((item) => inputOf(source.type, item));
        return items.find(isError) ?? items;
      });
    }
    return inputs;
  }

  const evaluate = (node, rows, inputs, only) =>
    evaluateTableFormulas({
      columns: node.columns,
      rows,
      inputs,
      hidden: closedKeys(node),
      only,
      today,
      lookupKind: lookupKindIn(node),
    });
  const closedKeys = (node) =>
    [...node.sources]
      .filter(([, source]) => source.closed && source.column.type !== "formula")
      .map(([key]) => key);

  /**
   * DG-583: the values of the formula columns `keys` for `rows`. A formula
   * with ALLROWS is worked out over the whole table once per read: in
   * JavaScript up to ALLROWS_ROWS_MAX rows, beyond by the database when it has
   * a SQL form (else #CALC!). With `noSql` (the read again after a float
   * overflow in a formula's SQL) the database works none out.
   */
  async function formulaCells(node, keys, rows, options) {
    const { plan, storeId } = node;
    const whole = keys.filter((key) => plan.wholeTable.has(key));
    const rest = keys.filter((key) => !whole.includes(key));
    const values = rest.length
      ? evaluate(node, rows, await inputsFor(node, rest, rows, options), rest)
      : rows.map(() => ({}));
    if (!whole.length || !storeId) return values;
    const every = await columnRows(tx, {
      storeId,
      keys: cellsFor(node, whole),
      max: ALLROWS_ROWS_MAX,
      answers: node.answers,
    });
    if (!every.more) {
      const all = await asRead(node, every.rows);
      const worked = evaluate(
        node,
        all,
        await inputsFor(node, whole, all, options),
        whole,
      );
      const at = new Map(all.map((row, i) => [row.id, worked[i]]));
      rows.forEach((row, i) => Object.assign(values[i], at.get(row.id) ?? {}));
      return values;
    }
    // Past what JavaScript works out on a read: the database works each
    // ALLROWS formula with a SQL form out over the whole table.
    const inDb = new Map();
    for (const key of options?.noSql ? [] : whole) {
      const ast = await sqlFormOf(node, key);
      if (ast)
        inDb.set(key, {
          key,
          kind: node.sources.get(key).kind,
          reads: plainReads(node, [key]),
          ast,
          today,
        });
    }
    const found = inDb.size
      ? await formulaRows(tx, {
          storeId,
          columns: node.plain,
          formulas: inDb,
          rowIds: rows.map((row) => row.id),
          answers: node.answers,
        })
      : new Map();
    rows.forEach((row, i) => {
      for (const key of whole) {
        const cell = inDb.has(key) ? found.get(row.id)?.[key] : undefined;
        const value = cell
          ? shownValue(cell, inDb.get(key).kind)
          : TOO_MANY_ROWS;
        if (value !== null) values[i][key] = value;
      }
    });
    return values;
  }

  /**
   * DG-583: the parsed formula of `key` when the database can work it out:
   * it reads only plain columns of this table, `toSql` translates it, the
   * value's SQL type is the column's kind's, and the collation it names
   * exists. Else null (worked out in JavaScript, up to
   * FORMULA_SORT_ROWS_MAX rows).
   */
  async function sqlFormOf(node, key) {
    const { column, kind, many } = await sourceOf(node, key);
    if (column?.type !== "formula" || many || !SQL_KINDS.includes(kind))
      return null;
    const { ast } = parseFormula(column.formula);
    if (!ast) return null;
    const plain = new Set(
      node.plain.map((c) => c.key).filter((c) => !node.named?.has(c)),
    );
    if (!formulaReads(ast).every((read) => plain.has(read))) return null;
    let r;
    try {
      r = formulaSql(ast, node.plain, { today });
    } catch {
      return null;
    }
    if (r.reason) return null;
    if (r.type !== (kind === "date" ? "number" : kind)) return null;
    if (`${r.sql} ${r.error}`.includes("und-x-icu") && !(await icuReady()))
      return null;
    return ast;
  }

  /** Whether Public leaves column `key` of a draft out, itself or what it is worked out from. */
  function leaves(node, key, seen = new Set()) {
    const column = node.byKey.get(key);
    if (!node.leaves?.size || !column || seen.has(key)) return false;
    seen.add(key);
    if (node.leaves.has(tableRef(column))) return true;
    const reads =
      column.type === "lookup"
        ? [column.via]
        : (node.plan.reads.get(key) ?? []);
    return [...reads].some((read) => leaves(node, read, seen));
  }

  /**
   * What this person may see of the table's worked-out columns. `keys`: all
   * of them, in the columns' order. `hidden`: the ones answered
   * `hidden-source` (formulas in the order they are worked out, then lookups
   * and rollups). `closedLinks`: the link columns into a table this person
   * cannot open. `leftOut`: those of both that the publication leaves out for
   * everyone (DG-588).
   */
  async function access(node) {
    const keys = [];
    const hidden = [];
    const closedLinks = [];
    const left = [];
    for (const column of node.columns) {
      if (!computed(column)) continue;
      keys.push(column.key);
      const source = await sourceOf(node, column.key);
      if (source.left || leaves(node, column.key)) left.push(column.key);
      if (source.target) await nameKeyOf(source.target);
      if (!source.closed || column.type === "formula") continue;
      (column.type === "link" ? closedLinks : hidden).push(column.key);
    }
    return {
      node,
      keys,
      closedLinks,
      leftOut: left,
      hidden: [
        ...node.plan.order.filter((key) => node.sources.get(key)?.closed),
        ...hidden,
      ],
    };
  }

  /** A sort, filter, sum or group naming a value this person may not see is refused. */
  function refuseHidden({ hidden, closedLinks }, keys) {
    for (const key of keys)
      if (key != null && (hidden.includes(key) || closedLinks.includes(key)))
        throw new TableRowsError("hidden-source", { key });
  }

  /**
   * The worked-out columns `keys` (those a sort, filter, sum or group names)
   * as the row store reads them (`formulaSqlOf` in table-rows.mjs). The caller
   * refuses hidden ones first (`refuseHidden`). Refused here before any row is
   * read: a column the
   * database cannot work out on a table past FORMULA_SORT_ROWS_MAX rows
   * (`too-large-to-sort`). Under that size such a column is worked out in
   * JavaScript for every row, with the same today, and the database sorts and
   * filters those values.
   */
  async function sources(node, keys, { noSql = false } = {}) {
    const out = new Map();
    for (const key of keys) {
      const column = node.byKey.get(key);
      if (!column || out.has(key) || !computed(column)) continue;
      const source = await sourceOf(node, key);
      const { kind } = source;
      if (column.type === "formula") {
        const ast = noSql ? null : await sqlFormOf(node, key);
        if (ast) {
          const reads = plainReads(node, [key]);
          out.set(key, { key, kind, reads, ast, today });
          continue;
        }
      } else if (!source.error) {
        const via = viaOf(node, source);
        if (via) {
          out.set(key, { key, kind, many: source.many, via });
          continue;
        }
      }
      const every = await columnRows(tx, {
        storeId: node.storeId,
        keys: cellsFor(node, [key]),
        max: FORMULA_SORT_ROWS_MAX,
        answers: node.answers,
      });
      if (every.more) throw new TableRowsError("too-large-to-sort", { key });
      const worked = await valuesOf(
        node,
        [key],
        await asRead(node, every.rows),
        { noSql },
      );
      const v = [];
      const e = [];
      const vs = source.many ? [] : null;
      for (const row of worked) {
        const pairs = [row[key]].flat().map((item) => sortValue(item, kind));
        const values = pairs.flatMap(([value]) =>
          value === null ? [] : [value],
        );
        v.push(
          values.length
            ? values.reduce((least, value) => (value < least ? value : least))
            : null,
        );
        e.push(pairs.find(([, code]) => code !== null)?.[1] ?? null);
        vs?.push(values);
      }
      out.set(key, {
        key,
        kind,
        many: source.many,
        reads: column.type === "formula" ? plainReads(node, [key]) : [],
        values: { ids: every.rows.map((row) => row.id), v, e, vs },
      });
    }
    return out;
  }

  /**
   * DG-583: the columns this person cannot sort, filter or group by at the
   * table's size: one the database cannot
   * work out on a table past FORMULA_SORT_ROWS_MAX rows (the column menu says
   * TOO_LARGE_TO_SORT_WORDS). Hidden ones are named in `hiddenColumns`.
   */
  async function unsortable({ node, keys, hidden, closedLinks }) {
    const out = [];
    let large = null;
    for (const key of keys) {
      if (hidden.includes(key) || closedLinks.includes(key)) continue;
      const source = await sourceOf(node, key);
      if (!node.storeId) continue;
      const inDb =
        source.column.type === "formula"
          ? await sqlFormOf(node, key)
          : !source.error && !source.closed && viaOf(node, source);
      if (inDb) continue;
      large ??= await rowsOver(tx, {
        storeId: node.storeId,
        max: FORMULA_SORT_ROWS_MAX,
        answers: node.answers,
      });
      if (large) out.push(key);
    }
    return out;
  }

  /**
   * The cells of `rows` as answered: the plain cells, each link cell as
   * `linkCells` answers it, and every worked-out value, hidden ones as
   * `HIDDEN_SOURCE`. A cell without a value is left out.
   */
  async function answered({ node, keys }, rows, options = {}) {
    const links = keys.filter((key) => node.byKey.get(key).type === "link");
    const others = keys.filter((key) => !links.includes(key));
    const values = await valuesOf(node, others, rows, options);
    const plain = new Set(node.plain.map((column) => column.key));
    const out = rows.map((row, i) => ({
      ...Object.fromEntries(
        Object.entries(row.cells ?? {}).filter(([key]) => plain.has(key)),
      ),
      ...values[i],
    }));
    for (const key of links) {
      const cells = await linkCells(node, key, rows, options);
      cells.forEach((entries, i) => {
        if (entries.length) out[i][key] = entries;
      });
    }
    for (const key of keys)
      if (node.sources.get(key)?.left) for (const row of out) delete row[key];
    return out;
  }

  /**
   * Stored cells (`[{ [key]: cell }]`: a change's side, a clash) with their
   * link cells as answered (`linkCells`); an empty side stays null.
   */
  async function shownLinks({ node, keys }, list) {
    const out = list.map((cells) => (cells ? { ...cells } : cells));
    for (const key of keys) {
      if (node.byKey.get(key).type !== "link") continue;
      const held = out.filter((cells) => cells?.[key] != null);
      if (!held.length) continue;
      const shown = await linkCells(
        node,
        key,
        held.map((cells) => ({ cells })),
      );
      held.forEach((cells, i) => {
        cells[key] = shown[i].length ? shown[i] : null;
      });
    }
    return out;
  }

  /** The choices a lookup's values are picked from, where its last table lists them itself. */
  function choicesOf(source) {
    if (source.type !== "choice") return {};
    let from = source;
    while (from.from) from = from.from;
    const { options } = from.column;
    return Array.isArray(options) ? { options } : {};
  }

  /**
   * What each link, lookup and rollup column holds, for whoever draws it:
   * `{ [key]: { type, many, options?, table? } }`, `options` the choices of a
   * looked-up choice (its colour is its place among them), `table` the other
   * table's `{ id, title }`; a column this person may not see is left out.
   */
  function described({ node, keys }) {
    const out = {};
    for (const key of keys) {
      const source = node.sources.get(key);
      if (source.closed || source.column.type === "formula") continue;
      out[key] = {
        type: source.type,
        many: source.many,
        ...choicesOf(source),
        ...(source.target
          ? {
              table: {
                id: source.target.documentId,
                title: source.target.title,
              },
            }
          : {}),
        ...((source.numbers ?? source.target)?.asOf
          ? { asOf: (source.numbers ?? source.target).asOf }
          : {}),
      };
    }
    return out;
  }

  /** The columns whose answered cells hold people's ids. */
  const personKeys = ({ node, hidden }) =>
    node.columns
      .filter(
        (column) =>
          !hidden.includes(column.key) &&
          (column.type === "person" ||
            node.sources.get(column.key)?.type === "person"),
      )
      .map((column) => column.key);

  /**
   * The columns a write names: the plain ones, and each link with the store of
   * the table it points to.
   */
  const writable = ({ node }) =>
    node.columns.flatMap((column) => {
      if (!computed(column)) return [column];
      if (column.type !== "link") return [];
      const target = node.sources.get(column.key)?.target;
      return [{ ...column, targetStoreId: target?.linkStoreId ?? null }];
    });

  /** Whether the database reads the names `name` of `target`'s rows from their cells. */
  const namedInDb = (target, name) =>
    !computed(target.byKey.get(name)) && !target.named?.has(name);

  /** The rows of `target` named by each of `texts`: `Map<textKey(text), [{ id, name }]>`, at most `each`. */
  async function rowsNamed(target, texts, each) {
    const name = await nameKeyOf(target);
    if (!target.storeId || !name || !texts.length) return new Map();
    const column = target.byKey.get(name);
    if (namedInDb(target, name))
      return rowsByName(tx, { storeId: target.storeId, column, texts, each });
    const names = await allNames(target);
    return new Map(
      texts.flatMap((text) => {
        const found = names.get(textKey(text));
        return found ? [[textKey(text), found.slice(0, each)]] : [];
      }),
    );
  }

  /**
   * Every row of a table whose names are worked out, by its name:
   * `Map<name as compared, [{ id, name }]>`. Never a private form answer: no
   * link may name one (`linkSql` in table-rows.mjs).
   */
  async function allNames(of) {
    const target = withoutAnswers(of);
    const name = await nameKeyOf(target);
    const every = await columnRows(tx, {
      storeId: target.storeId,
      keys: cellsFor(target, [name]),
      max: FORMULA_SORT_ROWS_MAX,
    });
    if (every.more)
      throw new TableRowsError("too-large-to-sort", { key: name });
    const values = await valuesOf(
      target,
      [name],
      await asRead(target, every.rows),
    );
    const out = new Map();
    every.rows.forEach((row, i) => {
      const text = nameText(values[i][name]);
      const key = textKey(text);
      if (!key) return;
      if (!out.has(key)) out.set(key, []);
      out.get(key).push({ id: row.id, name: text });
    });
    return out;
  }

  /** The names of `target`'s rows as `convertColumnCells` takes them. */
  async function namesOf(target) {
    if (!target.storeId) return null;
    const name = await nameKeyOf(target);
    if (!name) return { storeId: target.storeId, column: null };
    const column = target.byKey.get(name);
    if (namedInDb(target, name)) return { storeId: target.storeId, column };
    const rows = [...(await allNames(target)).values()].flat();
    return {
      ids: rows.map((row) => row.id),
      texts: rows.map((row) => row.name),
    };
  }

  /**
   * The link cells of a write, made ready for the row store. A text that
   * names exactly one row of the linked table becomes a link to it; one that
   * names several stays text and is answered in `ambiguous` with up to five
   * of them; one that names none stays text. No row is ever added to the
   * linked table. In a column of several, a text that names no row as a whole
   * is read as names separated by ";". An entry given by id takes the row's
   * name now, never the text sent, unless the cell already held it
   * (`held(rowId, key)`: the cell now). A link column into a table this person
   * cannot open is refused (`hidden-source`).
   *
   * `rows`: `[{ id, cells }]`; answers `{ rows, ambiguous }`, the rows in the
   * same order with their link cells replaced, `ambiguous` a list of `{ at,
   * key, text, candidates: [{ id, text }] }`, `at` the row's place in `rows`.
   */
  async function resolve({ node, closedLinks }, rows, held = () => undefined) {
    const links = node.columns.filter(
      (column) =>
        column.type === "link" &&
        rows.some((row) => Object.hasOwn(row.cells ?? {}, column.key)),
    );
    if (!links.length) return { rows, ambiguous: [] };
    const out = rows.map((row) => ({ ...row, cells: { ...row.cells } }));
    const ambiguous = [];
    for (const column of links) {
      const { key } = column;
      if (closedLinks.includes(key))
        throw new TableRowsError("hidden-source", { key });
      const { target } = await sourceOf(node, key);
      const cells = out.flatMap((row, at) => {
        if (!Object.hasOwn(row.cells, key)) return [];
        const given = row.cells[key];
        const entries = fitLink(column, given, limits) ?? [];
        const parts =
          column.many === true && typeof given === "string"
            ? given
                .split(";")
                .map((part) => part.trim())
                .filter(Boolean)
            : [];
        return [{ at, row, entries, parts: parts.length > 1 ? parts : [] }];
      });
      const texts = new Set();
      const ids = new Set();
      for (const { entries, parts } of cells) {
        for (const part of parts) texts.add(part);
        for (const entry of entries)
          if (entry.id != null) ids.add(entry.id);
          else texts.add(entry.t.trim());
      }
      const named = await rowsNamed(target, [...texts], 6);
      const name = await nameKeyOf(target);
      const known = await linkedRows(
        withoutAnswers(target),
        [...ids],
        name ? [name] : [],
      );
      for (const { at, row, entries, parts } of cells) {
        const stored = entriesOf(held(row.id, key));
        const before = new Map(stored.map((entry) => [entry.id, entry]));
        // DG-593: a name Atlas took that names no row now is sent back as words.
        const taken = new Set(
          stored
            .filter((entry) => entry.id == null && entry.p === true)
            .map((entry) => textKey(entry.t)),
        );
        const whole = entries.length === 1 ? entries[0].t?.trim() : null;
        const list =
          parts.length && !named.has(textKey(whole ?? ""))
            ? (fitLink(column, parts, limits) ?? [])
            : entries;
        const seen = new Set();
        const cell = list.flatMap((entry) => {
          let next = entry;
          if (entry.id != null) {
            const kept = before.get(entry.id);
            const now = known.get(entry.id);
            next = kept ?? {
              id: entry.id,
              t: now && name ? nameText(now[name]) : "",
              p: true,
            };
          } else {
            const found = named.get(textKey(entry.t)) ?? [];
            if (found.length === 1) next = { id: found[0].id, t: entry.t };
            else {
              next = { t: entry.t };
              if (found.length > 1)
                ambiguous.push({
                  at,
                  key,
                  text: entry.t,
                  candidates: found
                    .slice(0, 5)
                    .map(({ id, name: text }) => ({ id, text })),
                });
            }
            if (taken.has(textKey(entry.t))) next.p = true;
          }
          // The same row, or the same words, once in a cell.
          const same = next.id ?? textKey(next.t);
          if (seen.has(same)) return [];
          seen.add(same);
          return [next];
        });
        row.cells[key] = cell.length ? cell : null;
      }
    }
    return { rows: out, ambiguous };
  }

  /** The columns of `node` this person can read, links left out, as an "Add up" column offers them. */
  async function readableColumns(node) {
    const out = [];
    for (const { key, label, type } of node.columns) {
      if (type === "link") continue;
      const source = await sourceOf(node, key);
      if (source.closed || source.error) continue;
      // A formula answers its kind, as its cells are read.
      const shown =
        type === "formula"
          ? (TYPE_OF_KIND[source.kind] ?? "text")
          : source.type;
      out.push({ key, label, type: shown, ...choicesOf(source) });
    }
    return out;
  }

  /** The stored cells that naming a row of `node` reads. */
  async function nameCells(node) {
    const name = await nameKeyOf(node);
    return name ? cellsFor(node, [name]) : [];
  }

  /** `rows` (`[{ id, cells }]`) of `node` by name: `[{ id, name }]`, name empty for none. */
  async function namedRows(node, rows) {
    const name = await nameKeyOf(node);
    if (!name) return rows.map(({ id }) => ({ id, name: "" }));
    const values = await valuesOf(node, [name], await asRead(node, rows));
    return rows.map(({ id }, i) => ({ id, name: nameText(values[i][name]) }));
  }

  return Object.freeze({
    // DG-588: what a copy for a publication is made of (table-publishing.mjs).
    linkedRows,
    rowsBehind,
    valuesOf,
    choicesOf,
    circles,
    tablesRead,
    readableColumns,
    nameCells,
    namedRows,
    top,
    nodeAt,
    definitionOpen,
    sourceOf,
    nameKeyOf,
    allNames,
    namedInDb,
    namesOf,
    access,
    answered,
    described,
    personKeys,
    refuseHidden,
    resolve,
    sources,
    unsortable,
    linkCells,
    shownLinks,
    writable,
  });
}
