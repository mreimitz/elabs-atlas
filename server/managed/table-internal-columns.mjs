import {
  directReads,
  takesSingleValues,
} from "../../src/spec/table-formula.mjs";
import { tableRef } from "./table-links.mjs";
import { holdsOrigins, PRIVATE_KEY } from "./table-rows.mjs";

/**
 * DG-591 and DG-593: whether a column of a table comes from one marked only
 * for us. A file for a customer (table-downloads.mjs) and the fixed rows of a
 * published chart (table-publishing.mjs) ask this one walk; neither has a rule
 * of its own. So it is with the conditions a view keeps its rows by
 * (`viewConditions`). It only reads, and it decides no right. What a table sent
 * to Public takes from others asks it for values out of a whole table alone.
 */

/** The columns a row is named by, as table-links.mjs `nameKeyOf` looks for them. */
const NAME_TYPES = Object.freeze(["text", "choice", "number", "date"]);

/** A view's condition words as the row store's (src/spec table views). */
const VIEW_OPS = Object.freeze({
  is: "is",
  isNot: "is-not",
  has: "contains",
  above: "gt",
  below: "lt",
  before: "lt",
  after: "gt",
  empty: "empty",
});

/**
 * The conditions of `view` as the row store takes them, `typeOf(key)` the type
 * a column is read as. "@me" stays as it is written (`resolveFilterMe`).
 */
export const viewConditions = (view, typeOf) =>
  (view.filters ?? []).map(({ key, op, value }) => {
    if (op === "empty") return { key, op: "empty" };
    return {
      key,
      op: VIEW_OPS[op],
      value:
        typeOf(key) === "check" && ["true", "false"].includes(value)
          ? value === "true"
          : value,
    };
  });

/**
 * SQL, true for a link entry that must not carry its row's name: `r` is the
 * linked row (or none), `l` the entry. A row that is gone counts as a private
 * answer unless a kept change of it shows it was not one.
 */
export const WITHHELD = `(COALESCE(r.private_answer, false) OR (r.id IS NULL AND NOT EXISTS (
      SELECT 1 FROM table_row_changes h
       WHERE h.store_id=l.target_store_id AND h.row_id=l.target_row_id
         AND h.before IS NOT NULL AND NOT (h.before ? '${PRIVATE_KEY}'))))`;

/**
 * Every document that is the table `ref` (its author's own and its place in
 * Public), and each definition it has now, draft and published:
 * `{ id, ref, documentIds, tables, readable }`. `tables` is empty when there is
 * none, or when one of them cannot be read; `readable` are those that can.
 */
export async function definitionsNow(tx, definitionOf, ref) {
  const { rows } = await tx.query(
    `WITH root AS (SELECT COALESCE(published_as, id) AS id FROM documents WHERE id=$1::uuid)
     SELECT d.id AS document_id, v.revision_id, v.revision_document_id
       FROM root JOIN documents d ON (d.id=root.id OR d.published_as=root.id) AND d.kind='table'
       CROSS JOIN LATERAL (
         SELECT d.head_revision_id AS revision_id, d.id AS revision_document_id
         UNION
         SELECT p.revision_id, p.revision_document_id FROM publications p WHERE p.id=d.publication_id) v
      ORDER BY d.id, v.revision_id`,
    [ref],
  );
  const found = [];
  let whole = rows.length > 0;
  for (const row of rows) {
    const definition = await definitionOf(
      tx,
      row.revision_id,
      row.revision_document_id,
    );
    if (definition) found.push(definition.table);
    else whole = false;
  }
  return {
    id: rows[0]?.document_id ?? ref,
    ref,
    documentIds: [...new Set(rows.map((row) => row.document_id))],
    // One that does not load may mark anything internal.
    tables: whole ? found : [],
    readable: found,
  };
}

/** A table that no graph read, for `createColumnWalk` with none: only what the definitions of today say of it. */
export const asDefined = (documentId, table) => ({
  documentId,
  aliases: [],
  table,
  byKey: new Map(),
  given: true,
});

/**
 * One request's walk through what columns are worked out from. `top` is the
 * graph's node of the table asked about. Every table counts with each
 * definition it has now, `top` with the one it is read with as well.
 * `definitionOf(tx, revisionId, documentId)` answers `{ table }` or null. With
 * `asSent`, `top` counts only as it is read: what is asked is what this very
 * text takes, and the older one it replaces would stand in its way. Where
 * another table reads `top` by that older one (its place in Public is a node of
 * its own, a fixed copy too), it counts with each definition, as any table does.
 *
 * - `why(key)`: null, or `{ reason: "internal" | "unreadable" | "worked-out", from? }`.
 * - `givesAway(key)`: whether the rows a condition or an order by `key` keeps
 *   say something about what stays out.
 * - `wholeTableValue(key)`: null, or whether a formula on the way to `key` may
 *   hold single rows' values of a whole table (`takesSingleValues`):
 *   `{ column, title, own }`, the column with that formula and its table, both
 *   null unless this person reads such a formula there; `own` when it is `key`.
 * - `singlesIn(key)`: the same as yes or no, asked of nobody's right.
 * - `visited(key?)`: every column looked at so far (for `key` alone), each once a
 *   table it was read from: `{ documentId, column, seen, definitions }`. `seen` is the column as
 *   it was read (null when it was not), `definitions` what the table's
 *   definitions say of it now. Server-only: both hold the formula.
 */
export async function createColumnWalk(
  tx,
  graph,
  top,
  definitionOf,
  { asSent = false } = {},
) {
  const families = new Map();
  const held = new Map();
  const ways = new Map();

  async function family(ref) {
    if (families.has(ref)) return families.get(ref);
    const one = await definitionsNow(tx, definitionOf, ref);
    for (const id of [ref, ...one.documentIds]) families.set(id, one);
    return one;
  }

  const isTop = (ref) => ref === top.documentId || top.aliases.includes(ref);
  const own = await family(top.documentId);
  /** `top` with every definition it has. */
  const everyScope = {
    id: "every",
    ref: top.documentId,
    documentIds: own.documentIds,
    tables: own.tables.length ? [top.table, ...own.tables] : [],
    readable: [top.table, ...own.readable],
  };
  const topScope = asSent
    ? { ...everyScope, id: "top", tables: [top.table], readable: [top.table] }
    : everyScope;
  /** What `visited` says the table's definitions are: of `top` those it has now. */
  const definitionsIn = (scope) =>
    scope === everyScope ? own.readable : scope.readable;
  /** Whether `node` is `top`, or `top` as another table reads it (`asSeen`), and no older text of it. */
  const isSent = (node) =>
    node === top || (node.documentId === top.documentId && !node.given);
  /** The table `ref` that a column in `from` reads as `node`: null where the graph has none. */
  const scopeOf = async (ref, from, node) => {
    if (!ref) return null;
    if (!isTop(ref)) return family(ref);
    // With no node only a link of `top` to itself is sure to read what is sent.
    const sent = node ? isSent(node) : from === topScope;
    return sent ? topScope : everyScope;
  };

  /**
   * Whether a link column holds an entry whose row's name must not be told. In a
   * copy of plain values an entry is no link: it says what a cell was worked
   * out with (`holdsOrigins`).
   */
  async function namesPrivate(scope, key) {
    const at = `${scope.id}/${key}`;
    if (held.has(at)) return held.get(at);
    const { rows } = await tx.query(
      `SELECT EXISTS (
         SELECT 1 FROM table_links l
           JOIN table_rows o ON o.store_id=l.store_id AND o.id=l.row_id AND NOT o.private_answer
           LEFT JOIN table_rows r ON r.store_id=l.target_store_id AND r.id=l.target_row_id
          WHERE l.store_id IN (
                  SELECT st.id FROM table_stores st
                   WHERE NOT (${holdsOrigins("st")})
                     AND (document_id = ANY($1::uuid[]) OR shown_in = ANY($1::uuid[])
                      OR source_store_id IN (SELECT id FROM table_stores WHERE document_id = ANY($1::uuid[]))))
            AND l.column_key=$2 AND ${WITHHELD}) AS names_private`,
      [scope.documentIds, key],
    );
    // Anything but a plain "no" counts as "yes".
    const answer = rows[0]?.names_private !== false;
    held.set(at, answer);
    return answer;
  }

  /**
   * What keeps column `key` of the table in the file from a customer: null,
   * or `{ reason, from }`. Every step is followed, each column once. A step
   * keeps the graph's `node` the value is really read from, which may be a
   * fixed copy; null where the graph has none.
   */
  async function why(key) {
    const { hits } = await wayTo(key);
    if (!hits.length) return null;
    if (hits[0].own)
      return { reason: hits[0].unreadable ? "unreadable" : "internal" };
    const from = [];
    for (const hit of hits) {
      const label = await labelOf(hit);
      if (label && !from.includes(label)) from.push(label);
    }
    return { reason: "worked-out", ...(from.length ? { from } : {}) };
  }

  /**
   * The formulas a step's values may come from. A table that is read here works
   * its column out by the definition it is read with. Values kept in a fixed
   * copy say nothing of their formula, so there each definition of today counts.
   */
  const formulasOf = ({ node, key }, found) => {
    const read = node?.given ? null : node?.byKey.get(key);
    return (read ? [read] : found.map(({ column }) => column)).filter(
      ({ type, formula }) => type === "formula" && typeof formula === "string",
    );
  };

  /**
   * Every step to column `key`: `hits` what keeps it in, `singles` where a whole
   * table's single values come in. Behind a hit the way goes on for `singles`
   * alone (`past`), over the definitions that can be read.
   */
  async function wayTo(key) {
    if (ways.has(key)) return ways.get(key);
    const seen = new Map();
    const visited = new Map();
    const hits = [];
    const singles = [];
    const queue = [{ scope: topScope, node: top, key, own: true }];
    const linkedNode = async (node, name) =>
      node?.byKey.has(name)
        ? ((await graph.sourceOf(node, name)).target ?? null)
        : null;
    while (queue.length) {
      const at = queue.shift();
      const { scope, node } = at;
      let past = at.past === true;
      const hit = (more) => past || hits.push({ ...at, ...more });
      const push = (to, next, name, only = false, behind = past) =>
        queue.push({ scope: to, node: next, key: name, only, past: behind });
      const mark = `${scope?.id ?? "none"}/${at.key}/${at.only === true}/${at.own === true}/${past}`;
      if (!seen.has(node)) seen.set(node, new Set());
      if (seen.get(node).has(mark)) continue;
      seen.get(node).add(mark);
      const walked = `${scope?.ref}/${node?.documentId ?? ""}/${at.key}`;
      if (scope && !visited.has(walked))
        visited.set(walked, {
          documentId: node?.documentId ?? scope.ref,
          column: at.key,
          seen: node?.byKey.get(at.key) ?? null,
          definitions: definitionsIn(scope).flatMap((table) =>
            table.columns.filter((one) => one.key === at.key),
          ),
        });
      const found = (scope?.readable ?? []).flatMap((table) =>
        table.columns
          .filter((column) => column.key === at.key)
          .map((column) => ({ table, column })),
      );
      // A column that is not there any more may have been anything.
      if (scope && !scope.tables.length) hit({ unreadable: true });
      else if (!found.length || found.some(({ column }) => column.internal))
        hit();
      past ||=
        (scope && !scope.tables.length) ||
        found.some(({ column }) => column.internal);
      if (at.only) continue;
      if (
        formulasOf(at, found).some(({ formula }) => takesSingleValues(formula))
      )
        singles.push(at);
      for (const { table, column } of found) {
        if (column.type === "formula") {
          // Each step of its own: a formula between them may be only for us.
          const keys = new Set(table.columns.map((one) => one.key));
          for (const read of directReads(column.formula))
            if (keys.has(read)) push(scope, node, read);
        } else if (column.type === "link") {
          // The column's own cells leave such entries out; what is worked
          // out from them does not.
          if (!at.own && !past && (await namesPrivate(scope, column.key)))
            hit();
          // The column these names are really taken from: a fixed copy's
          // is the first it had when it was published.
          const linked = await linkedNode(node, column.key);
          const target = await scopeOf(tableRef(column), scope, linked);
          const closed = !target?.tables.length;
          if (closed) hit({ unreadable: true });
          if (!target) continue;
          const name = (linked, key) =>
            push(target, linked, key, false, past || closed);
          const named = linked ? await graph.nameKeyOf(linked) : null;
          if (named) name(linked, named);
          for (const other of target.readable) {
            const plain = other.columns.find((one) =>
              NAME_TYPES.includes(one.type),
            );
            if (plain) name(linked, plain.key);
            else
              for (const one of other.columns)
                if (one.type === "formula") name(linked, one.key);
          }
        } else if (column.type === "lookup") {
          push(scope, node, column.via, true);
          const via = table.columns.find((one) => one.key === column.via);
          const from = await linkedNode(node, column.key);
          push(await scopeOf(tableRef(via), scope, from), from, column.column);
        } else if (column.type === "rollup") {
          const from = await linkedNode(node, column.key);
          const target = await scopeOf(tableRef(column), scope, from);
          push(target, from, column.link, true);
          if (column.column != null) push(target, from, column.column);
          if (column.where != null) push(target, from, column.where.key);
        }
      }
    }
    ways.set(key, { hits, singles, visited });
    return ways.get(key);
  }

  /** Of a step that several ways took, the first stays, at its place. */
  function visited(key) {
    const steps = new Map();
    for (const [of, way] of ways)
      if (key === undefined || of === key)
        for (const [at, step] of way.visited)
          if (!steps.has(at)) steps.set(at, step);
    return [...steps.values()];
  }

  const singlesIn = async (key) => (await wayTo(key)).singles.length > 0;

  async function wholeTableValue(key) {
    const { singles } = await wayTo(key);
    if (!singles.length) return null;
    for (const { scope, key: at, own: itself } of singles) {
      const table =
        scope === topScope
          ? top.table
          : scope && (await graph.definitionOpen(scope.ref, top));
      const column = table?.columns.find((one) => one.key === at);
      if (column?.type === "formula" && takesSingleValues(column.formula))
        return {
          column: column.label,
          title: table.title,
          own: itself === true,
        };
    }
    return { column: null, title: null, own: false };
  }

  /** A column's label as this person may read it, null when they may not. */
  async function labelOf({ scope, key }) {
    if (!scope) return null;
    if (scope === topScope) return top.byKey.get(key)?.label ?? null;
    const node = await graph.nodeAt(scope.ref, top);
    const label = node?.byKey.get(key)?.label;
    return label ? `${label} (${node.title})` : null;
  }

  /** Whether the rows a filter or a sort by `key` keeps or orders give away what stays out. */
  const givesAway = async (key) =>
    (await why(key)) !== null ||
    (top.byKey.get(key)?.type === "link" &&
      (await namesPrivate(topScope, key)));

  return {
    why,
    givesAway,
    wholeTableValue,
    singlesIn,
    visited,
  };
}
