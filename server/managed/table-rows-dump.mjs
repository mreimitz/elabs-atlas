import { createHash } from "node:crypto";
import { StoreError } from "./store-errors.mjs";

/**
 * The nightly row dump of user tables (DG-584, contract RS-45 section 4.6) and
 * its restore. Backup-only (BACKUP_ONLY_MODULES in scripts/build-managed.mjs):
 * the dump reads with the `atlas_backup` credential, the restore writes with
 * the operator's restore credential; no route, composition or MCP module
 * imports it. No file access: the scripts pass lines in and out.
 *
 * Format `atlas-table-rows` version 4: one JSON object per line, in this
 * order. Every value is carried as text where JSON or the JavaScript driver
 * would lose digits (bigint counters, numeric positions, microsecond
 * timestamps, the jsonb of cells and changes), so a restore gives back the
 * stored value exactly.
 *
 *   header   {t:"header", format, version, tenantId, takenAt}
 *   store*   {t:"store", id, documentId, kind, shownIn, sourceStoreId, proposalId,
 *             shownColumns, sourceDocumentId, sourceView, historyFrom, changeSeq,
 *             rowCount, bytes, tail, createdAt}
 *   row*     {t:"row", storeId, id, position, cells, version, createdBy, ...}
 *   link*    {t:"link", storeId, rowId, columnKey, targetStoreId, targetRowId}
 *   change*  {t:"change", storeId, seq, rowId, actor, via, before, after, at}
 *   answer*  {t:"answer", storeId, rowId, formId, respondent, once, at, goneAt}
 *   end      {t:"end", counts: {stores, rows, links, changes, answers}, sha256}
 *
 * Version 2 (DG-588) carries the copies a publication shows: `kind` says
 * whether a store holds a table's own rows or a copy, and `documentId` is null
 * for a store that is no document's rows. A version 1 dump (before migration
 * 174) holds only tables' own rows and is still read. Version 3 (DG-593) adds
 * `sourceDocumentId` and `sourceView`, the table and its view a published
 * document's fixed copy shows (null for every other store); a version 2 dump
 * has neither and is read. Version 4 (DG-590) adds the `answer` lines and their
 * count: whose answer of a form a row is, also of a deleted answer whose
 * changes are still kept (`goneAt` is then the time it was deleted). An older
 * dump has none and is read.
 *
 * The rows of a file on its way in (DG-592, stores of kind 'import') are no
 * table yet: the dump leaves them out with their links and changes. A release
 * from before schema 186 writes them on a database that has any, as store
 * lines of that kind; the restore leaves those out (`isWaitingStore`).
 *
 * `sha256` covers every byte of the lines before `end` (each with its line
 * feed). It finds damage only: it has no key, so the restore checks tenant,
 * document and store against the database itself. The dump is read in one
 * REPEATABLE READ snapshot, in keyset pages, with DateStyle ISO.
 */
export const ROW_DUMP_FORMAT = "atlas-table-rows";
export const ROW_DUMP_VERSION = 4;
const READ_VERSIONS = [1, 2, 3, ROW_DUMP_VERSION];
export const ROW_DUMP_PAGE = 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const inconsistent = () => new StoreError("backup-inconsistent");
const dumpInvalid = () => new StoreError("table-rows-dump-invalid");

/**
 * DG-592: the store line of an import that had not become a workbook when an
 * older release took the dump. Nobody saw its rows, and the person still has
 * the file: no restore brings it back.
 */
export const isWaitingStore = (line) =>
  line.t === "store" &&
  line.kind === "import" &&
  (line.documentId ?? null) === null &&
  (line.shownIn ?? null) === null;

/** The file name of the dump of one day: table-rows-YYYY-MM-DD.dump. */
export const dumpFileName = (date) =>
  `table-rows-${new Date(date).toISOString().slice(0, 10)}.dump`;
export const DUMP_FILE = /^table-rows-(\d{4}-\d{2}-\d{2})\.dump$/;

/** Counts a dump's lines and keeps the digest; `emit(text)` receives each line with its line feed. */
function lineWriter(emit) {
  const hash = createHash("sha256");
  return {
    async put(object) {
      const text = `${JSON.stringify(object)}\n`;
      hash.update(text);
      await emit(text);
    },
    digest: () => `sha256:${hash.digest("hex")}`,
  };
}

const textOf = (v) => {
  if (typeof v !== "string") throw inconsistent();
  return v;
};
const textOrNull = (v) => (v === null ? null : textOf(v));
const idOf = (v) => {
  if (typeof v !== "string" || !UUID.test(v)) throw inconsistent();
  return v;
};
const idOrNull = (v) => (v === null ? null : idOf(v));

/**
 * Writes the dump of every table of `tenantId` through `emit`, inside the
 * snapshot transaction `tx`. Answers the counts it wrote.
 */
export async function writeTableRowsDump(tx, { tenantId, takenAt, emit }) {
  // Timestamps are carried as text: always in the one format the restore
  // reads, whatever the role's or the server's default. set_config(..., true)
  // is SET LOCAL as a SELECT, the only statement the backup store runs.
  await tx.query("SELECT set_config('DateStyle', 'ISO, MDY', true)");
  const out = lineWriter(emit);
  const counts = { stores: 0, rows: 0, links: 0, changes: 0, answers: 0 };
  await out.put({
    t: "header",
    format: ROW_DUMP_FORMAT,
    version: ROW_DUMP_VERSION,
    tenantId,
    takenAt: new Date(takenAt).toISOString(),
  });

  // Stores: keyset on id.
  for (let after = null; ;) {
    const { rows } = await tx.query(
      "SELECT id, document_id, kind, shown_in, source_store_id, proposal_id, shown_columns::text, source_document_id, source_view, history_from::text, change_seq::text, row_count::text, bytes::text, tail::text, created_at::text FROM table_stores WHERE tenant_id = $1::uuid AND kind <> 'import' AND ($2::uuid IS NULL OR id > $2::uuid) ORDER BY id LIMIT $3",
      [tenantId, after, ROW_DUMP_PAGE],
    );
    for (const r of rows) {
      await out.put({
        t: "store",
        id: idOf(r.id),
        documentId: idOrNull(r.document_id),
        kind: textOf(r.kind),
        shownIn: idOrNull(r.shown_in),
        sourceStoreId: idOrNull(r.source_store_id),
        proposalId: idOrNull(r.proposal_id),
        shownColumns: textOrNull(r.shown_columns),
        sourceDocumentId: idOrNull(r.source_document_id),
        sourceView: textOrNull(r.source_view),
        historyFrom: textOf(r.history_from),
        changeSeq: textOf(r.change_seq),
        rowCount: textOf(r.row_count),
        bytes: textOf(r.bytes),
        tail: textOf(r.tail),
        createdAt: textOf(r.created_at),
      });
      counts.stores++;
    }
    if (rows.length < ROW_DUMP_PAGE) break;
    after = rows.at(-1).id;
  }

  // Rows: keyset on (store_id, id), the primary key. The join to the stores
  // keeps the dump to this tenant.
  for (let cursor = null; ;) {
    const { rows } = await tx.query(
      "SELECT r.store_id, r.id, r.position::text, r.cells::text, r.version, r.created_by, r.created_at::text, r.updated_by, r.updated_at::text, r.via_form, r.private_answer FROM table_rows r JOIN table_stores s ON s.id = r.store_id WHERE s.tenant_id = $1::uuid AND s.kind <> 'import' AND ($2::uuid IS NULL OR (r.store_id, r.id) > ($2::uuid, $3::uuid)) ORDER BY r.store_id, r.id LIMIT $4",
      [tenantId, cursor?.store ?? null, cursor?.id ?? null, ROW_DUMP_PAGE],
    );
    for (const r of rows) {
      await out.put({
        t: "row",
        storeId: idOf(r.store_id),
        id: idOf(r.id),
        position: textOf(r.position),
        cells: textOf(r.cells),
        version: Number(r.version),
        createdBy: idOf(r.created_by),
        createdAt: textOf(r.created_at),
        updatedBy: idOf(r.updated_by),
        updatedAt: textOf(r.updated_at),
        viaForm: r.via_form === null ? null : idOf(r.via_form),
        privateAnswer: r.private_answer === true,
      });
      counts.rows++;
    }
    if (rows.length < ROW_DUMP_PAGE) break;
    cursor = { store: rows.at(-1).store_id, id: rows.at(-1).id };
  }

  // Links: keyset on the primary key.
  for (let cursor = null; ;) {
    const { rows } = await tx.query(
      "SELECT l.store_id, l.row_id, l.column_key, l.target_store_id, l.target_row_id FROM table_links l JOIN table_stores s ON s.id = l.store_id WHERE s.tenant_id = $1::uuid AND s.kind <> 'import' AND ($2::uuid IS NULL OR (l.store_id, l.row_id, l.column_key, l.target_row_id) > ($2::uuid, $3::uuid, $4::text, $5::uuid)) ORDER BY l.store_id, l.row_id, l.column_key, l.target_row_id LIMIT $6",
      [
        tenantId,
        cursor?.store_id ?? null,
        cursor?.row_id ?? null,
        cursor?.column_key ?? null,
        cursor?.target_row_id ?? null,
        ROW_DUMP_PAGE,
      ],
    );
    for (const r of rows) {
      await out.put({
        t: "link",
        storeId: idOf(r.store_id),
        rowId: idOf(r.row_id),
        columnKey: textOf(r.column_key),
        targetStoreId: idOf(r.target_store_id),
        targetRowId: idOf(r.target_row_id),
      });
      counts.links++;
    }
    if (rows.length < ROW_DUMP_PAGE) break;
    cursor = rows.at(-1);
  }

  // The change log: history survives a restore. Keyset on (store_id, seq).
  for (let cursor = null; ;) {
    const { rows } = await tx.query(
      "SELECT c.store_id, c.seq::text, c.row_id, c.actor, c.via, c.before::text, c.after::text, c.at::text FROM table_row_changes c JOIN table_stores s ON s.id = c.store_id WHERE s.tenant_id = $1::uuid AND s.kind <> 'import' AND ($2::uuid IS NULL OR (c.store_id, c.seq) > ($2::uuid, $3::bigint)) ORDER BY c.store_id, c.seq LIMIT $4",
      [tenantId, cursor?.store_id ?? null, cursor?.seq ?? null, ROW_DUMP_PAGE],
    );
    for (const r of rows) {
      await out.put({
        t: "change",
        storeId: idOf(r.store_id),
        seq: textOf(r.seq),
        rowId: idOf(r.row_id),
        actor: idOf(r.actor),
        via: textOf(r.via),
        before: textOrNull(r.before),
        after: textOrNull(r.after),
        at: textOf(r.at),
      });
      counts.changes++;
    }
    if (rows.length < ROW_DUMP_PAGE) break;
    cursor = rows.at(-1);
  }

  // Whose answer of a form a row is, entries of deleted answers included.
  // Keyset on the primary key.
  for (let cursor = null; ;) {
    const { rows } = await tx.query(
      "SELECT a.store_id, a.row_id, a.form_id, a.respondent, a.once, a.at::text, a.gone_at::text FROM form_answers a JOIN table_stores s ON s.id = a.store_id WHERE s.tenant_id = $1::uuid AND s.kind <> 'import' AND ($2::uuid IS NULL OR (a.store_id, a.row_id) > ($2::uuid, $3::uuid)) ORDER BY a.store_id, a.row_id LIMIT $4",
      [
        tenantId,
        cursor?.store_id ?? null,
        cursor?.row_id ?? null,
        ROW_DUMP_PAGE,
      ],
    );
    for (const r of rows) {
      await out.put({
        t: "answer",
        storeId: idOf(r.store_id),
        rowId: idOf(r.row_id),
        formId: idOf(r.form_id),
        respondent: idOf(r.respondent),
        once: r.once === true,
        at: textOf(r.at),
        goneAt: textOrNull(r.gone_at),
      });
      counts.answers++;
    }
    if (rows.length < ROW_DUMP_PAGE) break;
    cursor = rows.at(-1);
  }

  const sha256 = out.digest();
  const end = `${JSON.stringify({ t: "end", counts, sha256 })}\n`;
  await emit(end);
  return { counts, sha256 };
}

/**
 * Reads the lines of a dump, checking its shape and digest, and gives them to
 * `take(object)` in order. Nothing is applied before the whole dump has been
 * read once: call `verifyTableRowsDump` first, then read again to apply.
 */
export async function readDumpLines(lines, take) {
  const hash = createHash("sha256");
  let header = null,
    end = null,
    seen = 0;
  const counts = { stores: 0, rows: 0, links: 0, changes: 0, answers: 0 };
  const order = ["header", "store", "row", "link", "change", "answer", "end"];
  let stage = 0;
  for await (const line of lines) {
    if (end) throw dumpInvalid();
    let object;
    try {
      object = JSON.parse(line);
    } catch {
      throw dumpInvalid();
    }
    const at = order.indexOf(object?.t);
    if (at < 0 || at < stage) throw dumpInvalid();
    stage = at;
    if ((seen === 0) !== (object.t === "header")) throw dumpInvalid();
    seen++;
    if (object.t === "header") {
      if (
        object.format !== ROW_DUMP_FORMAT ||
        !READ_VERSIONS.includes(object.version) ||
        !UUID.test(object.tenantId ?? "")
      )
        throw dumpInvalid();
      header = object;
    } else if (object.t === "end") {
      end = object;
      continue;
    } else counts[`${object.t}s`]++;
    hash.update(`${line}\n`);
    await take(object);
  }
  // A dump from before version 4 counts no answers, and may hold none.
  const said =
    header && header.version < 4
      ? { ...end?.counts, answers: 0 }
      : (end?.counts ?? {});
  if (
    !header ||
    !end ||
    end.sha256 !== `sha256:${hash.digest("hex")}` ||
    Object.keys(counts).some((k) => said[k] !== counts[k])
  )
    throw dumpInvalid();
  return { header, counts };
}
