import { textKey } from "./table-links.mjs";
import { StoreError } from "./store-errors.mjs";
import {
  TableRowsError,
  columnTexts,
  nameFacts,
  similarNames,
} from "./table-rows.mjs";

/**
 * DG-586: the offer to connect a text column to the table its names are in.
 *
 * A text column is offered when at least OFFER_LIMITS.namesMin different
 * names stand in it and at least OFFER_LIMITS.found of them name exactly one
 * row of another table. That table is one the person can open, holds each name
 * once (OFFER_LIMITS.unique of its named rows), and is neither a poll nor a
 * table where people see to their own rows only. Names are compared as a link
 * is written: without case and outer spaces. Nothing is changed by an offer,
 * and a name that is only similar is listed, never linked.
 */
export const OFFER_LIMITS = Object.freeze({
  namesMin: 5,
  found: 0.8,
  unique: 0.98,
  /** Rows read of a table, on either side: a larger one is not weighed. */
  rowsMax: 100_000,
  /** Different names weighed in a column, the most frequent first. */
  names: 2_000,
  /** Tables weighed, the table's own folder first, then the last created. */
  tables: 40,
  /** Text columns weighed. */
  columns: 20,
  /** Names left as text that the offer lists. */
  left: 5,
  /** Time for the whole weighing; what was found by then is answered. */
  timeMs: 2_000,
});

/** Edits (letters added, left out or changed) from `a` to `b`, or `max + 1` when more than `max`. */
export function editsBetween(a, b, max) {
  const x = Array.from(a);
  const y = Array.from(b);
  if (Math.abs(x.length - y.length) > max) return max + 1;
  let row = y.map((_, i) => i + 1);
  row.unshift(0);
  for (let i = 1; i <= x.length; i++) {
    const next = [i];
    let least = i;
    for (let j = 1; j <= y.length; j++) {
      next[j] = Math.min(
        row[j] + 1,
        next[j - 1] + 1,
        row[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1),
      );
      least = Math.min(least, next[j]);
    }
    if (least > max) return max + 1;
    row = next;
  }
  return row[y.length] > max ? max + 1 : row[y.length];
}

/** The one name of `names` that `text` may be a slip of, or null: at most two letters off, one in a short name. */
export function nearName(text, names) {
  const key = textKey(text);
  const max = Array.from(key).length < 6 ? 1 : 2;
  let best = null;
  let least = max + 1;
  let ties = 0;
  for (const name of names) {
    const edits = editsBetween(key, textKey(name), max);
    if (edits > max || edits > least) continue;
    ties = edits === least ? ties + 1 : 1;
    least = edits;
    best = name;
  }
  return ties === 1 ? best : null;
}

/**
 * Whether a column holding `names` different names is offered a table, given
 * how many of them name exactly one of its rows (`found`), and how many of the
 * table's rows have a name (`rows`) and how many different ones there are
 * (`distinct`).
 */
export function isOffer({ names, found, rows, distinct }) {
  return (
    names >= OFFER_LIMITS.namesMin &&
    rows > 0 &&
    distinct >= rows * OFFER_LIMITS.unique &&
    found >= names * OFFER_LIMITS.found
  );
}

/** Whether a table's rows are for each person's own answers: such a table is never offered. */
const ownRows = (table) => table.rows?.own === true;

/**
 * The offers of one table for one person: `[{ key, table: { id, title },
 * found, of, left: [{ text, near? }], leftCount, shows }]`, at most one a
 * column, the table most of its names are in. `open(documentId)` answers the
 * graph's node of a table this person can open, else null; the caller decided
 * that this person may change the source table.
 */
export async function findOffers(
  tx,
  { tenantId, node, graph, dismissed, linkColumnsMax, clock = Date.now },
) {
  if (!node.storeId || ownRows(node.table)) return [];
  const links = node.columns.filter((column) => column.type === "link").length;
  const texts = node.columns.filter((column) => column.type === "text");
  if (!texts.length || links >= linkColumnsMax) return [];
  const best = new Map();
  await tx.bounded(OFFER_LIMITS.timeMs, async () => {
    const until = clock() + OFFER_LIMITS.timeMs;
    const inTime = async () => {
      const left = until - clock();
      if (left < 1) return false;
      await tx.query("SELECT set_config('statement_timeout', $1, true)", [
        `${left}ms`,
      ]);
      return true;
    };
    const columns = [];
    for (const { key } of texts.slice(0, OFFER_LIMITS.columns)) {
      if (!(await inTime())) return;
      const names = await columnTexts(tx, {
        storeId: node.storeId,
        key,
        rows: OFFER_LIMITS.rowsMax,
        max: OFFER_LIMITS.names,
      });
      if (names.length >= OFFER_LIMITS.namesMin) columns.push({ key, names });
    }
    if (!columns.length || !(await inTime())) return;
    const { rows: others } = await tx.query(
      `SELECT s.document_id
         FROM public.table_stores s
         JOIN public.documents d ON d.id = s.document_id
        WHERE s.tenant_id = $1::uuid AND d.kind = 'table'
          AND d.deleted_at IS NULL AND d.id <> $2::uuid
          AND s.row_count BETWEEN 1 AND $3
        ORDER BY d.folder_id IS NOT DISTINCT FROM
                 (SELECT o.folder_id FROM public.documents o WHERE o.id = $2::uuid) DESC,
                 s.created_at DESC, s.id
        LIMIT $4`,
      [
        tenantId,
        node.documentId,
        OFFER_LIMITS.rowsMax,
        OFFER_LIMITS.tables * 4,
      ],
    );
    let weighed = 0;
    for (const { document_id: documentId } of others) {
      if (weighed === OFFER_LIMITS.tables || !(await inTime())) break;
      let target;
      try {
        target = await graph.nodeAt(documentId);
      } catch (error) {
        // One table whose access is too large to decide is passed over, as findRows does.
        if (
          error instanceof StoreError &&
          error.code === "unavailable" &&
          error.cause?.code === "capacity-exceeded"
        )
          continue;
        throw error;
      }
      if (!target || ownRows(target.table)) continue;
      const asked = columns.filter(
        ({ key }) => !dismissed.has(`${key}/${target.storeId}`),
      );
      const name = await graph.nameKeyOf(target);
      if (!asked.length || !name) continue;
      weighed++;
      let facts;
      try {
        facts = await factsOf(tx, graph, target, name, [
          ...new Set(asked.flatMap(({ names }) => names.map(textKey))),
        ]);
      } catch (error) {
        // Names worked out over too large a table are not weighed.
        if (
          error instanceof TableRowsError &&
          error.code === "too-large-to-sort"
        )
          continue;
        throw error;
      }
      for (const { key, names } of asked) {
        const left = names.filter((text) => !facts.once.has(textKey(text)));
        const found = names.length - left.length;
        if (
          !isOffer({
            names: names.length,
            found,
            rows: facts.rows,
            distinct: facts.distinct,
          }) ||
          found <= (best.get(key)?.found ?? 0)
        )
          continue;
        best.set(key, { target, name, found, of: names.length, left });
      }
    }
    for (const offer of best.values()) {
      const listed = offer.left.slice(0, OFFER_LIMITS.left);
      const column = offer.target.byKey.get(offer.name);
      const near =
        listed.length &&
        column.type === "text" &&
        graph.namedInDb(offer.target, offer.name) &&
        (await inTime())
          ? await similarNames(tx, {
              storeId: offer.target.storeId,
              column,
              texts: listed,
            })
          : [];
      offer.listed = listed.map((text) => {
        const name = nearName(text, near);
        return { text, ...(name ? { near: name } : {}) };
      });
    }
  });
  return texts.flatMap(({ key }) => {
    const offer = best.get(key);
    if (!offer) return [];
    const { target, name, found, of, left } = offer;
    return [
      {
        key,
        table: { id: target.documentId, title: target.title },
        found,
        of,
        left:
          offer.listed ??
          left.slice(0, OFFER_LIMITS.left).map((text) => ({ text })),
        leftCount: left.length,
        shows: target.plain
          .filter((column) => column.key !== name)
          .slice(0, 2)
          .map((column) => column.label ?? column.key),
      },
    ];
  });
}

/** The columns whose words can be read as names of another table's rows. */
const NAMES = new Set(["text", "choice"]);

/**
 * What connecting the column `key` to the table `documentId` would find,
 * asked for by a person who is choosing that table: one answer as
 * `findOffers` gives it, however few names are found and also after "Don't
 * ask again". Empty when the column holds no words, the table cannot be
 * opened or shows people their own rows only, or its names cannot be read
 * in time.
 */
export async function findFit(tx, { node, graph, key, documentId }) {
  const column = node.byKey.get(key);
  if (!node.storeId || !NAMES.has(column?.type)) return [];
  const read = await tx.bounded(OFFER_LIMITS.timeMs, async () => {
    const target = await graph.nodeAt(documentId);
    if (!target || ownRows(target.table)) return [];
    const names = await columnTexts(tx, {
      storeId: node.storeId,
      key,
      rows: OFFER_LIMITS.rowsMax,
      max: OFFER_LIMITS.names,
    });
    if (!names.length) return [];
    const name = target.storeId ? await graph.nameKeyOf(target) : null;
    let once = new Set();
    try {
      if (name)
        ({ once } = await factsOf(tx, graph, target, name, names.map(textKey)));
    } catch (error) {
      if (error instanceof TableRowsError && error.code === "too-large-to-sort")
        return [];
      throw error;
    }
    const left = names.filter((text) => !once.has(textKey(text)));
    return [
      {
        key,
        table: { id: target.documentId, title: target.title },
        found: names.length - left.length,
        of: names.length,
        left: left.slice(0, OFFER_LIMITS.left).map((text) => ({ text })),
        leftCount: left.length,
        shows: [],
      },
    ];
  });
  return read.finished ? read.value : [];
}

/** How `texts` (as compared) stand in `target`: `{ rows, distinct, once }`. */
async function factsOf(tx, graph, target, name, texts) {
  const column = target.byKey.get(name);
  if (graph.namedInDb(target, name))
    return nameFacts(tx, { storeId: target.storeId, column, texts });
  const names = await graph.allNames(target);
  let rows = 0;
  for (const list of names.values()) rows += list.length;
  return {
    rows,
    distinct: names.size,
    once: new Set(texts.filter((text) => names.get(text)?.length === 1)),
  };
}

/** The offers declined for a table's columns, as `<column key>/<store id>`. */
export async function dismissedOffers(tx, storeId) {
  const { rows } = await tx.query(
    "SELECT column_key, target_store_id FROM table_offer_dismissals WHERE store_id=$1::uuid",
    [storeId],
  );
  return new Set(rows.map((row) => `${row.column_key}/${row.target_store_id}`));
}

/** Keeps "don't ask again" for a column and a table; asked again, it stays as it is. */
export async function dismissOffer(
  tx,
  { storeId, key, targetStoreId, actorId },
) {
  if (!storeId || !targetStoreId) throw new StoreError("not-found");
  await tx.query(
    `INSERT INTO table_offer_dismissals(store_id, column_key, target_store_id, actor)
     VALUES ($1::uuid, $2, $3::uuid, $4::uuid) ON CONFLICT DO NOTHING`,
    [storeId, key, targetStoreId, actorId],
  );
}
