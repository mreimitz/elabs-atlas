import { StoreError } from "./store-errors.mjs";
import { createServiceContext } from "./service-context.mjs";
import { requireUuid } from "./facts.mjs";
import { holderName } from "./lock-services.mjs";
import { HISTORY_DAYS, historyCause } from "./table-history.mjs";
import { POSITION_KEY, PRIVATE_KEY, TableRowsError } from "./table-rows.mjs";
import { isRetyped } from "./table-in-public.mjs";
import { unsureValue } from "./table-person-history.mjs";

/**
 * DG-589: what others changed in a table and who is in it, for the changes
 * page (`GET /tables/{id}/changes`, MCP `table changes`) and the table stream
 * (table-live.mjs).
 *
 * Changes are the row store's own log (`table_row_changes`) after a change
 * number, oldest first. A reader sees what the row history shows them and
 * nothing more: `live` is the history service's own access decision
 * (`readable`: `document.read` on the table's head) and column filter
 * (`visibleKeys`: the head definition's plain columns). A removed column's
 * cells never show, not even as a key, and no change of a private form answer
 * is ever answered, not even its row id, to a reader who does not see it in the
 * table (DG-590, `sees`): a row is one when it is one now or when any of its
 * changes carries the private mark. Where a form hides who answered, a change
 * names the form in place of a person, `{ author: null, through: { form } }`,
 * and no form to a reader who may not open it. A link column's change
 * names the column without a value; the browser reads the row again.
 *
 * Every write gives the store's changes the next numbers without a gap, so a
 * missing number after `after` means changes were deleted since (the 90 days
 * passed, or a row was erased): `changes-expired`, and the reader reads the
 * table again. An erasure deletes changes without a new number; `erased`, the
 * number of rows ever erased from the table, tells a reader that holds an
 * older count to read again.
 *
 * Presence is DG-204's `asset_presence` row (one per person and document,
 * overwritten in place). Nothing about presence is written anywhere else and
 * nothing is logged. As on the lock route, only someone who may edit the
 * document is told who is here.
 */

/** Changes one page (and one read of the stream) holds at most. */
export const LIVE_PAGE_MAX = 500;
/** Bytes of changed cells one read holds at most (one change always fits). */
export const LIVE_PAGE_BYTES = 1024 * 1024;
/** Seconds after someone's last sign of life in which they count as here. */
export const LIVE_PRESENCE_SECONDS = 28;
const HERE_MAX = 50;
const PRIVATE_MARK = JSON.stringify({ [PRIVATE_KEY]: true });

const expired = () => new TableRowsError("changes-expired");

// The changes after $2, oldest first, with what the filter needs of each
// row: its version now, whether it is or ever was a private answer, and how
// many changes it had since (its version right after this change is the
// version now minus those). Sizes decide the cut before any value is read.
const CHANGES = `WITH span AS MATERIALIZED (
    SELECT seq, row_id, COALESCE(octet_length(after::text), 0) AS bytes
      FROM table_row_changes
     WHERE store_id=$1::uuid AND seq > $2::bigint ORDER BY seq LIMIT $3),
  page AS (
    SELECT seq, row_id FROM (
      SELECT seq, row_id, sum(bytes) OVER (ORDER BY seq) AS total,
             row_number() OVER (ORDER BY seq) AS n FROM span) x
     WHERE n = 1 OR total <= $4),
  touched AS (
    SELECT t.row_id, r.version,
           (COALESCE(r.private_answer, false) OR EXISTS (
             SELECT 1 FROM table_row_changes p
              WHERE p.store_id=$1::uuid AND p.row_id=t.row_id
                AND (p.before @> $5::jsonb OR p.after @> $5::jsonb))) AS private
      FROM (SELECT DISTINCT row_id FROM page) t
      LEFT JOIN table_rows r ON r.store_id=$1::uuid AND r.id=t.row_id)
  SELECT s.change_seq, c.seq, c.row_id, c.actor, c.via, c.at, n.id IS NOT NULL AS person,
         c.at >= now() - make_interval(days => $6) AS kept,
         c.before IS NULL AS added, c.after IS NULL AS deleted,
         CASE WHEN c.before IS NULL THEN NULL
              ELSE ARRAY(SELECT jsonb_object_keys(c.before)) END AS was,
         c.after, t.private, t.version,
         l.changes AS later, l.gone AS later_gone, n.display_name
    FROM table_stores s
    LEFT JOIN page ON true
    LEFT JOIN table_row_changes c ON c.store_id=s.id AND c.seq=page.seq
    LEFT JOIN touched t ON t.row_id=c.row_id
    LEFT JOIN subjects n ON n.id=c.actor
    LEFT JOIN LATERAL (
      SELECT count(*) AS changes, COALESCE(bool_or(x.after IS NULL), false) AS gone
        FROM table_row_changes x
       WHERE x.store_id=s.id AND x.row_id=c.row_id AND x.seq > c.seq) l ON true
   WHERE s.id=$1::uuid
   ORDER BY c.seq`;

const HERE = `SELECT p.subject_id AS id, s.display_name AS name, s.marker_color AS color, p.seen_at
    FROM asset_presence p JOIN subjects s ON s.id=p.subject_id
   WHERE p.document_id=d.id AND p.seen_at > now() - make_interval(secs => $2)
   ORDER BY p.seen_at DESC, p.subject_id LIMIT ${HERE_MAX}`;

// One statement for every open table (a table that moved to Public is
// followed from its draft too, DG-588): its last change number, its head
// revision, how many rows were erased, and who is here.
const TAIL = `SELECT d.id, d.head_revision_id, s.id AS store_id,
         COALESCE(s.change_seq, 0) AS change_seq,
         COALESCE(s.history_from, 0) AS history_from,
         (SELECT count(*) FROM table_erasures e WHERE e.store_id=s.id) AS erased,
         (SELECT COALESCE(jsonb_agg(h), '[]'::jsonb) FROM (${HERE}) h) AS here
    FROM documents d LEFT JOIN LATERAL (
      SELECT st.id, st.change_seq, CASE WHEN st.document_id=d.id THEN st.history_from ELSE 0 END AS history_from
        FROM table_stores st WHERE st.document_id IN (d.id, d.published_as)
       ORDER BY st.document_id=d.id DESC LIMIT 1) s ON true
   WHERE d.id = ANY($1::uuid[])`;

const PRESENCE = `INSERT INTO asset_presence(document_id, subject_id, seen_at)
  VALUES ($1::uuid, $2::uuid, now())
  ON CONFLICT (document_id, subject_id) DO UPDATE SET seen_at = EXCLUDED.seen_at`;

/**
 * One change of a raw read as `reader` may see it, or null. A cell logged while
 * its column was, or may have been, of another type than now is named without
 * its value, as a link is: it may be a person's id in a text column (DG-593).
 * `reader.answers` is whether they see private form answers, `reader.forms` the
 * forms they may open (`Map<id, { id, name }>`); without either nothing of them.
 */
export function liveChange(
  row,
  { keys, linkKeys, personKeys = [], answers = false, forms = new Map() },
) {
  if (row.private && answers !== true) return null;
  const out = {
    seq: row.seq,
    rowId: row.rowId,
    op: "set",
    keys: [],
    // An author who is no person is a form that hides who answered: its id is
    // never sent, only what this reader may know of the form.
    ...(row.hidden
      ? { author: null, through: { form: forms.get(row.author) ?? null } }
      : { author: row.author }),
    via: row.via,
    at: row.at,
  };
  if (row.deleted) return { ...out, op: "delete" };
  const after = row.after ?? {};
  const changed = new Set([...(row.was ?? []), ...Object.keys(after)]);
  const values = {};
  for (const key of keys)
    if (changed.has(key)) {
      out.keys.push(key);
      if (!unsureValue(after, key, personKeys.includes(key)))
        values[key] = after[key] ?? null;
    }
  for (const key of linkKeys) if (changed.has(key)) out.keys.push(key);
  const position = after[POSITION_KEY];
  const placed = typeof position === "string";
  if (row.added) out.op = "add";
  else if (!out.keys.length) {
    // Only a removed column's cells changed: nothing this reader may know.
    if (!placed) return null;
    out.op = "move";
  }
  if (row.version !== null) out.version = row.version;
  if (Object.keys(values).length) out.values = values;
  if (placed) out.position = position;
  return out;
}

/** The changes of a raw read after `after` as `reader` sees them, with names. */
export function liveChanges(raw, reader, after = 0) {
  const changes = [];
  const people = new Map();
  for (const row of raw.rows) {
    if (row.seq <= after) continue;
    const change = liveChange(row, reader);
    if (!change) continue;
    changes.push(change);
    if (!row.hidden && !people.has(row.author))
      people.set(row.author, { id: row.author, displayName: row.name });
  }
  return { changes, people: [...people.values()] };
}

function hereOf(found) {
  return (Array.isArray(found) ? found : [])
    .map((p) => ({
      id: p.id,
      displayName: holderName(p.name) ?? "",
      markerColor: p.color ?? null,
      seenAt: new Date(p.seen_at).toISOString(),
    }))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
}

/**
 * `live`: the history service's `live` (table-history.mjs).
 */
export function createTableLiveServices(config) {
  const c = config.context ?? createServiceContext(config);
  const { live } = config;
  if (
    !["readable", "visibleKeys", "decideWrite", "sees", "forms"].every(
      (name) => typeof live?.[name] === "function",
    )
  )
    throw new Error("Live table changes require the history's access rules.");

  async function enter(tx, given) {
    const state = await c.authenticate(tx, given, { deferred: true });
    return { actor: state.actor, state };
  }

  /**
   * What this person may see of the table now; `not-found` when nothing.
   * `formIds` are the forms that stand for a hidden name in the changes to be
   * sent (`raw.forms`).
   */
  async function readerOf(tx, actor, state, documentId, formIds = []) {
    const opened = await live.readable(tx, actor, state, documentId);
    const { f, d, table, columns, behind } = opened;
    let editor = true;
    try {
      c.decide(f, actor, state.now, "document.write", {
        kind: "document",
        id: documentId,
        revisionId: d.headRevisionId,
      });
    } catch (error) {
      if (
        !(error instanceof StoreError) ||
        !["not-found", "forbidden"].includes(error.code)
      )
        throw error;
      editor = false;
    }
    const rowsRight = () => {
      try {
        return live.decideWrite(f, actor, state, d, table).ownOnly
          ? "own"
          : "all";
      } catch (error) {
        if (error instanceof StoreError && error.code === "forbidden")
          return "none";
        throw error;
      }
    };
    return {
      revisionId: d.headRevisionId,
      keys: live.visibleKeys(columns).filter((key) => !isRetyped(behind, key)),
      // DG-593: a column that is of another type in Public is named without
      // its value too; the page reads the row again.
      linkKeys: table.columns
        .filter(({ key, type }) => type === "link" || isRetyped(behind, key))
        .map((column) => column.key),
      personKeys: table.columns
        .filter((column) => column.type === "person")
        .map((column) => column.key),
      answers: await live.sees(tx, opened),
      forms: formIds.length
        ? await live.forms(tx, actor, state, formIds)
        : new Map(),
      editor,
      rowsRight,
    };
  }

  async function tailOf(tx, documentIds) {
    const { rows } = await tx.query(TAIL, [documentIds, LIVE_PRESENCE_SECONDS]);
    return new Map(
      rows.map((r) => [
        r.id,
        {
          storeId: r.store_id,
          changeSeq: Number(r.change_seq),
          historyFrom: Number(r.history_from),
          revisionId: r.head_revision_id,
          erased: Number(r.erased),
          here: hereOf(r.here),
        },
      ]),
    );
  }

  async function rawChanges(tx, { storeId, after, limit = LIVE_PAGE_MAX }) {
    const { rows: found } = await tx.query(CHANGES, [
      storeId,
      after,
      limit,
      LIVE_PAGE_BYTES,
      PRIVATE_MARK,
      HISTORY_DAYS,
    ]);
    const last = Number(found[0]?.change_seq ?? 0);
    const rows = found.filter((r) => r.seq !== null);
    if (after > last || (!rows.length && last > after)) throw expired();
    let next = after;
    for (const r of rows)
      if (Number(r.seq) !== ++next || r.kept !== true) throw expired();
    return {
      after,
      upto: next,
      more: next < last,
      forms: [
        ...new Set(rows.filter((r) => r.person !== true).map((r) => r.actor)),
      ],
      rows: rows.map((r) => ({
        seq: Number(r.seq),
        rowId: r.row_id,
        author: r.actor,
        hidden: r.person !== true,
        name: holderName(r.display_name) ?? "",
        via: r.via,
        at: new Date(r.at).toISOString(),
        added: r.added === true,
        deleted: r.deleted === true,
        was: r.was,
        after: r.after,
        private: r.private === true,
        version:
          r.version === null || r.later_gone === true
            ? null
            : Number(r.version) - Number(r.later),
      })),
    };
  }

  const settled = async (run) => {
    try {
      return await run();
    } catch (error) {
      throw historyCause(error);
    }
  };

  async function admit({ actor: given, documentId, forms = [] }) {
    return settled(() =>
      c.store.read(async (tx) => {
        const { actor, state } = await enter(tx, given);
        return readerOf(tx, actor, state, documentId, forms);
      }),
    );
  }

  return Object.freeze({
    /**
     * One page: `{ actor, documentId, after?, limit? }`. Without `after` it
     * answers no change, only where the table is now. Answers `{ documentId,
     * revisionId, changes, people, changeSeq, more, erased, here }`:
     * `changeSeq` is the next `after`; `more` when changes are left.
     */
    async page(input) {
      const documentId = requireUuid(input.documentId);
      const limit = input.limit ?? LIVE_PAGE_MAX;
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > LIVE_PAGE_MAX)
        throw new TableRowsError("invalid-input", { reason: "limit" });
      const after = input.after ?? null;
      if (after !== null && (!Number.isSafeInteger(after) || after < 0))
        throw new TableRowsError("invalid-input", { reason: "after" });
      return settled(() =>
        c.store.read(async (tx) => {
          const { actor, state } = await enter(tx, input.actor);
          const reader = await readerOf(tx, actor, state, documentId);
          const now = (await tailOf(tx, [documentId])).get(documentId);
          if (!now) throw new StoreError("not-found");
          let raw = { rows: [], upto: now.changeSeq, more: false };
          // Changes from before the table moved to Public stay with its publisher.
          if (after !== null && after < now.historyFrom) throw expired();
          if (after !== null && now.storeId)
            raw = await rawChanges(tx, { storeId: now.storeId, after, limit });
          else if (after) throw expired();
          if (raw.forms?.length)
            reader.forms = await live.forms(tx, actor, state, raw.forms);
          return {
            documentId,
            revisionId: reader.revisionId,
            ...liveChanges(raw, reader),
            changeSeq: raw.upto,
            more: raw.more,
            erased: now.erased,
            here: reader.editor ? now.here : [],
          };
        }),
      );
    },

    /**
     * For MCP `describe`: who is here, and which rows this person may change
     * (`all`, `own` or `none`).
     */
    async about(input) {
      const documentId = requireUuid(input.documentId);
      return settled(() =>
        c.store.read(async (tx) => {
          const { actor, state } = await enter(tx, input.actor);
          const reader = await readerOf(tx, actor, state, documentId);
          const now = (await tailOf(tx, [documentId])).get(documentId);
          return {
            here: reader.editor ? (now?.here ?? []) : [],
            rowsRight: reader.rowsRight(),
          };
        }),
      );
    },

    /**
     * The access decision of one delivery, on facts read now: `{ revisionId,
     * keys, linkKeys, answers, forms, editor }`; `forms` in are the form ids of
     * the changes read (`raw`), out those this person may open. Throws `not-found` for someone who may not
     * read the table.
     */
    admit,

    /**
     * The same decision, and the person's sign of life in the table. A
     * session that may only read (a directory outage) leaves none.
     */
    async beat({ actor: given, documentId }) {
      try {
        return await settled(() =>
          c.store.transaction(async (tx) => {
            const { actor, state } = await enter(tx, given);
            const reader = await readerOf(tx, actor, state, documentId);
            tx.write();
            await tx.query(PRESENCE, [documentId, actor.id]);
            return reader;
          }),
        );
      } catch (error) {
        if (error?.code !== "session-read-only") throw error;
        return admit({ actor: given, documentId });
      }
    },

    /**
     * Where each table is now, for the stream's one tail: a Map of document
     * id to `{ storeId, changeSeq, revisionId, erased, here }`. It decides
     * nothing; the stream decides each reader's access before it sends any
     * of it.
     */
    tail: (documentIds) => c.store.read((tx) => tailOf(tx, documentIds)),

    /**
     * The changes after `after`, unfiltered: for `liveChanges` only, once
     * per reader with that reader's own decision.
     */
    raw: (input) => settled(() => c.store.read((tx) => rawChanges(tx, input))),
  });
}
