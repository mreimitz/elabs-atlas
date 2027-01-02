import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import pg from "pg";
import {
  readErasureReceipts,
  reapplyErasures,
  recordErasureReceipts,
} from "../server/managed/table-erasure-receipts.mjs";
import {
  isWaitingStore,
  readDumpLines,
} from "../server/managed/table-rows-dump.mjs";
import { dumpFileLines, verifyDumpFile } from "./backup-table-rows.mjs";
import { CliError } from "./managed-output.mjs";

/**
 * Restores the rows of user tables from one nightly row dump
 * (`table-rows-<date>.dump`, scripts/backup-table-rows.mjs) into a running
 * database. It never overwrites and never deletes: a table whose document
 * exists and has no store yet (or has this store, still empty) gets its
 * store, rows, links, change log and form answers' entries back; any other
 * store is left as it is and named in the report. Restore the documents first
 * (docs/managed-runbooks.md, 8a or 8b).
 *
 *   ATLAS_RESTORE_DATABASE_URL=postgresql://... ATLAS_RESTORE_TENANT_ID=<tenant uuid> \
 *   node scripts/restore-table-rows.mjs --file <dump> [--copy-without-source <copy store id>] [--apply]
 *
 * Without --apply the dump is verified and applied in a transaction that is
 * rolled back, so the report is exactly what --apply would write; with it the
 * rows are written in one transaction. ATLAS_RESTORE_DATABASE_URL names a
 * role with SELECT and INSERT on the four row-store tables and form_answers,
 * UPDATE on table_stores and table_rows, DELETE on table_rows and table_links, and SELECT on
 * documents, folders, proposals, subjects and table_erasures. For
 * --copy-without-source it also needs UPDATE on documents and folders, which
 * it only locks. `atlas_runtime` (infra/azure/sql/20-runtime-grants.sql) holds
 * what it needs;
 * ATLAS_RESTORE_DATABASE_TLS is verify (default) or disable,
 * ATLAS_RESTORE_DATABASE_CA a CA file.
 *
 * DG-593: a published copy of a table comes back without the rows its table no
 * longer holds, and only while that table is there (`source-gone` otherwise).
 * --copy-without-source brings back one named copy whose table is gone: first
 * the preview, then with --apply. Rows deleted since the dump may be in it, so
 * apply the erasure receipts below first. Not for a document in Public, or with
 * a request for Public that waits (`table-copy-in-public`): single rows could
 * never be removed from the copy there.
 *
 * DG-615: a restore never brings an erased row back. After the stores are
 * filled, the same transaction applies the erasure receipts again
 * (`reErased` in the report). A restore to a moment loses the receipts
 * written after it; carry them over with the receipts mode:
 *
 *   node scripts/restore-table-rows.mjs erasures export --since <ISO time> --out <file>
 *   node scripts/restore-table-rows.mjs erasures apply --file <file> [--apply]
 *
 * `export` reads the receipts of ATLAS_RESTORE_TENANT_ID written at or after
 * --since from the database ATLAS_RESTORE_DATABASE_URL names (the one being
 * replaced) and writes them to a new private file; it never overwrites one.
 * `apply` records them in the restored database and erases again what they
 * name, in one transaction, rolled back without --apply. A receipt is a
 * promise already made, and it must hold even if the switch is later turned
 * off: neither mode reads ATLAS_TABLE_ERASURE.
 *
 * DG-592: `importsLeftOut` in the report, there only when it is not 0, counts
 * the stores of unfinished Excel or CSV imports in a dump that an older release
 * took; neither they nor their rows, links and changes are restored.
 *
 * DG-590: `answersWithoutAuthor` in the report, there only when it is not 0,
 * counts the answers that came back to a form that hides names without the
 * entry that says whose they are: nobody finds them under "My answers" or
 * erases them as their own.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const USAGE =
  "Usage: node scripts/restore-table-rows.mjs --file <table-rows-....dump> [--copy-without-source <copy store id>] [--apply]";

export function parseRestoreArgs(argv) {
  let file = null,
    copyWithoutSource = null,
    apply = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--file") {
      const v = argv[++i];
      if (!v || v.startsWith("--") || file !== null)
        throw new CliError("usage", `--file needs one value. ${USAGE}`);
      file = v;
    } else if (argv[i] === "--copy-without-source") {
      const v = argv[++i];
      if (!UUID.test(v ?? "") || copyWithoutSource !== null)
        throw new CliError(
          "usage",
          `--copy-without-source needs the ID of one copy, as a restore's report names it. ${USAGE}`,
        );
      copyWithoutSource = v;
    } else if (argv[i] === "--apply") apply = true;
    else throw new CliError("usage", `Unexpected argument. ${USAGE}`);
  }
  if (!file) throw new CliError("usage", `--file is required. ${USAGE}`);
  return { file, copyWithoutSource, apply };
}

/** DG-590: why a restore stops at an answer; it names neither the person nor an id. */
export const ANSWER_CLASH = Object.freeze({
  code: "table-rows-answer-clash",
  reason:
    "This form already has an answer from the same person in another table",
});

const RESTORE_BATCH = 500;
const flush = async (tx, sql, batch) => {
  if (batch.length) await tx.query(sql, [JSON.stringify(batch)]);
  batch.length = 0;
};

const INSERT_ROWS = `INSERT INTO public.table_rows(store_id, id, position, cells, version, created_by, created_at, updated_by, updated_at, via_form, private_answer)
  SELECT x.store_id, x.id, x.position, x.cells::jsonb, x.version, x.created_by, x.created_at, x.updated_by, x.updated_at, x.via_form, x.private_answer
    FROM jsonb_to_recordset($1::jsonb) AS x(store_id uuid, id uuid, position numeric, cells text, version int, created_by uuid, created_at timestamptz, updated_by uuid, updated_at timestamptz, via_form uuid, private_answer boolean)`;
const INSERT_LINKS = `INSERT INTO public.table_links(store_id, row_id, column_key, target_store_id, target_row_id)
  SELECT x.store_id, x.row_id, x.column_key, x.target_store_id, x.target_row_id
    FROM jsonb_to_recordset($1::jsonb) AS x(store_id uuid, row_id uuid, column_key text, target_store_id uuid, target_row_id uuid)`;
/**
 * DG-593: a change from before the mark of Person columns is otherwise read by
 * all saved versions of its table. After a restore those may be fewer than the
 * ones it was written with, so it comes back saying that nobody knows.
 */
const logSide = (side) =>
  `CASE WHEN x.${side}::jsonb ? '@person' THEN x.${side}::jsonb ELSE x.${side}::jsonb || '{"@person": null}'::jsonb END`;
const INSERT_CHANGES = `INSERT INTO public.table_row_changes(store_id, seq, row_id, actor, via, before, after, at)
  SELECT x.store_id, x.seq, x.row_id, x.actor, x.via, ${logSide("before")}, ${logSide("after")}, x.at
    FROM jsonb_to_recordset($1::jsonb) AS x(store_id uuid, seq bigint, row_id uuid, actor uuid, via text, before text, after text, at timestamptz)`;
const INSERT_ANSWERS = `INSERT INTO public.form_answers(store_id, row_id, form_id, respondent, once, at, gone_at)
  SELECT x.store_id, x.row_id, x.form_id, x.respondent, x.once, x.at, x.gone_at
    FROM jsonb_to_recordset($1::jsonb) AS x(store_id uuid, row_id uuid, form_id uuid, respondent uuid, once boolean, at timestamptz, gone_at timestamptz)
  ON CONFLICT (form_id, respondent) WHERE once AND gone_at IS NULL DO NOTHING`;
const WRONG_ANSWERS = `SELECT 1 FROM jsonb_to_recordset($1::jsonb) AS x(store_id uuid, row_id uuid, form_id uuid, respondent uuid, once boolean, at timestamptz, gone_at timestamptz)
  WHERE x.gone_at < x.at OR num_nulls(x.store_id, x.row_id, x.form_id, x.respondent, x.once, x.at) > 0 LIMIT 1`;
const RECEIPTED = `SELECT x.store_id, x.row_id
    FROM jsonb_to_recordset($1::jsonb) AS x(store_id uuid, row_id uuid)
    JOIN public.table_erasures e ON e.store_id = x.store_id AND e.row_id = x.row_id
   WHERE e.tenant_id = $2`;
/**
 * DG-590: puts entries of answers back. PostgreSQL's own refusal of an entry
 * (a check, a missing value, the index form_answers_once) quotes the person's
 * id, in the error and in the server's log. So a wrong entry is found first,
 * and a person's second living answer to a form that takes one is left out by
 * the statement and seen in its count. Either ends the restore, and with it the
 * transaction. Only an edited dump with one entry twice still meets a refusal:
 * the primary key's, which quotes the ids of the store and the row, no person.
 *
 * An entry whose row was erased after the dump (it has a receipt) is left out:
 * its person may have answered again since, and the re-erase, which takes the
 * row in this same transaction, would remove the entry anyway.
 */
const insertAnswers = async (tx, batch, tenantId) => {
  if (!batch.length) return;
  const values = [JSON.stringify(batch)];
  if ((await tx.query(WRONG_ANSWERS, values)).rowCount) throw dumpInvalid();
  const { rows: erased } = await tx.query(RECEIPTED, [...values, tenantId]);
  const gone = new Set(erased.map((e) => `${e.store_id}|${e.row_id}`));
  const kept = batch.filter((a) => !gone.has(`${a.store_id}|${a.row_id}`));
  const { rowCount } = await tx.query(INSERT_ANSWERS, [JSON.stringify(kept)]);
  if (rowCount !== kept.length)
    throw new CliError(
      ANSWER_CLASH.code,
      `${ANSWER_CLASH.reason}; nothing was restored.`,
    );
  batch.length = 0;
};

/**
 * DG-590: living answers of the stores just written whose person nobody knows:
 * the form hides names, so the row names the form (created_by = via_form), and
 * no entry says whose it is. A dump from before version 4 leaves every such
 * answer so. A count only.
 */
const countWithoutAuthor = async (tx, stores) =>
  (
    await tx.query(
      "SELECT count(*)::int AS without_author FROM public.table_rows r WHERE r.store_id = ANY($1::uuid[]) AND r.created_by = r.via_form AND NOT EXISTS (SELECT 1 FROM public.form_answers a WHERE a.store_id = r.store_id AND a.row_id = r.id)",
      [stores],
    )
  ).rows[0].without_author;

/**
 * DG-590: how many of the dump's `answers` without a known author
 * (`{store_id, row_id, document_id}`) a restore would bring back, asked before
 * it runs. Left out are those erased since, by their receipt, and those of a
 * table that has another store or one in use, which a restore leaves alone.
 * Asked in batches: a large table can hold many.
 */
export const countWithoutAuthorAhead = async (tx, answers, tenantId) => {
  let count = 0;
  for (let i = 0; i < answers.length; i += AHEAD_BATCH) {
    const { rows } = await tx.query(WITHOUT_AUTHOR_AHEAD, [
      JSON.stringify(answers.slice(i, i + AHEAD_BATCH)),
      tenantId,
    ]);
    count += rows[0].without_author;
  }
  return count;
};
const AHEAD_BATCH = 5000;
const WITHOUT_AUTHOR_AHEAD = `SELECT count(*)::int AS without_author
    FROM jsonb_to_recordset($1::jsonb) AS x(store_id uuid, row_id uuid, document_id uuid)
   WHERE NOT EXISTS (SELECT 1 FROM public.table_erasures e WHERE e.store_id = x.store_id AND e.row_id = x.row_id AND e.tenant_id = $2::uuid)
     AND NOT EXISTS (SELECT 1 FROM public.table_stores s
           WHERE (s.id = x.store_id OR s.document_id = x.document_id)
             AND (s.id <> x.store_id OR s.document_id IS DISTINCT FROM x.document_id OR s.row_count <> 0 OR s.change_seq <> 0))`;

/**
 * Applies a verified dump (`lines` yields it again) inside the transaction
 * `tx`. Never overwrites: a store comes back only when its document is a live
 * table of `tenantId` and the document has no store yet, or has this very
 * store (same id, document and tenant), still empty and unused. Any other
 * store is left as it is and named in `skipped` with its reason
 * (`document-missing`, `store-in-use`, `store-differs`). The dump's tenant
 * must be `tenantId`. Answers what was written and what was skipped.
 *
 * The digest of a dump only finds damage: it has no key, so whoever can edit
 * the file can write a matching one. What keeps a restore inside its
 * installation is checked here, against the database: the document's owner
 * is of `tenantId`, a store of another document or tenant is never written,
 * a link only targets a store of `tenantId`, and every store written holds
 * exactly the rows its counters say. Concurrency: the stores are locked first,
 * the tables' own in id order (every source of a copy among them), then the
 * copies in id order, then rows: the order a delete, an erasure and
 * reapply_table_erasures take, after the policy where the caller's transaction
 * holds it. For a copy without its table the folders and the document it lies
 * in are locked before any store (`holdPlace`), as a move locks them, so it
 * cannot go to Public meanwhile. The store row is locked
 * (FOR UPDATE, the lock every row write of table-rows.mjs waits for) before
 * it is checked, the fill is conditional on the store still being unused,
 * and no clash is passed over, so any race aborts the whole transaction.
 *
 * DG-588: a copy a publication shows comes back the same way, for the
 * document it goes with (`shownIn`). DG-593: a publication that already has a
 * fixed copy of the same view of a table under another id keeps it (`store-differs`).
 * A copy comes back after the tables, and only while the table it was taken
 * from is there or comes back from this dump (`source-gone`: nothing of it is
 * written). It is then compared with that table: rows the table no longer
 * holds leave the copy. `copies` counts them per restored copy: `leftOut`, and
 * `undecided` for a row left out because nothing tells any more whether it was
 * deleted since; `restored` and `documents` count without both.
 * A chart's copy also says which rows of other tables each cell was worked out
 * with. Where one of them is not there any more, or its table did not come
 * back, the cell comes back empty, as the delete would have left it: `emptied`
 * counts these cells per copy, only when there are any.
 * `copyWithoutSource` (a store id) restores that one copy, and only when its
 * table is gone. Nothing can be compared then, so rows deleted since the dump
 * may be in it. Refused for a document in Public (`requireOutsidePublic`). Answers `{ storeId, receipts, rows, leftOut, reason? }`
 * instead: the rows with an erasure receipt, brought back, and left out.
 *
 * DG-590: whose answer of a form a row is comes back with it, and a deleted
 * answer's entry comes back marked. The entries are only inserted, after the
 * rows (a row that is added clears the mark of an entry already there) and
 * before the erasure receipts, whose deletes remove an entry as any erase does.
 * A dump from before version 4 has no entries. An entry marked before it was
 * sent is a damaged dump, and a person's second living answer to a form that
 * takes one (the first is in a table not from this dump) stops the restore
 * (`table-rows-answer-clash`). An entry whose row has an erasure receipt is not
 * written and is no such second answer; `restored.answers` counts it all the
 * same, as `restored.rows` counts its row, and `reErased` says what went again.
 * `answersWithoutAuthor`, only when it is not 0, counts the answers left after
 * that whose person nobody knows, whatever the dump's version.
 *
 * DG-594: `documentIds` (a Set), when given, restores only the stores of
 * those documents; every other store line is passed over, neither written nor
 * named in `skipped`. `documents` answers, per store considered, its
 * document, whether it came back and how many rows it brought.
 */
export async function applyTableRowsDump(
  tx,
  { lines, tenantId, documentIds = null, copyWithoutSource = null },
) {
  const done = { stores: 0, rows: 0, links: 0, changes: 0, answers: 0 };
  const skipped = [];
  const documents = [];
  const rowsOf = new Map();
  const take = new Set();
  const seen = new Set();
  let pending = [],
    named;
  const copies = [];
  // DG-593: cells of copies of plain values made from a row of a table that is not there.
  const lost = new Map();
  const waiting = waitingStores(seen);
  const rows = [],
    links = [],
    changes = [],
    answers = [];
  const restoreStores = async () => {
    const stores = pending;
    pending = [];
    named ??= stores.find((o) => o.kind !== "table");
    if (copyWithoutSource && !named)
      throw new CliError(
        "table-copy-not-in-dump",
        "The dump holds no published copy with this ID; nothing was written.",
      );
    if (!stores.length) return;
    const tables = stores.filter((o) => o.kind === "table");
    const shown = stores.filter((o) => o.kind !== "table");
    if (copyWithoutSource) await holdPlace(tx, shown[0]);
    const alive = await lockSources(tx, tenantId, tables, shown);
    const hasSource = (o) =>
      alive.has(o.sourceStoreId) || take.has(o.sourceStoreId);
    const write = async (o) => {
      const reason = await restoreStore(tx, o, {
        tenantId,
        hasSource,
        copyWithoutSource,
      });
      const entry = { documentId: o.owner, storeId: o.id, rows: 0 };
      documents.push(reason ? { ...entry, reason } : entry);
      if (reason) return void skipped.push({ storeId: o.id, reason });
      take.add(o.id);
      rowsOf.set(o.id, entry);
      done.stores++;
      if (o.kind !== "table") copies.push(o);
      if (VALUE_COPIES.includes(o.kind)) lost.set(o.id, []);
    };
    for (const o of tables) await write(o);
    if (copyWithoutSource && hasSource(shown[0]))
      throw new CliError(
        "table-copy-has-source",
        "The table this copy was taken from is there; restore without --copy-without-source. Nothing was written.",
      );
    if (copyWithoutSource) await requireOutsidePublic(tx, shown[0]);
    await lockCopies(tx, tenantId, shown);
    for (const o of shown) await write(o);
  };
  // Timestamps travel as text: read them in the format they were written in.
  await tx.query("SELECT set_config('DateStyle', 'ISO, MDY', true)");
  await readDumpLines(lines, async (o) => {
    // Every store line comes before the first row: only then is it known which
    // tables come back, so the tables go first and the copies after them.
    if (pending.length && !["header", "store"].includes(o.t))
      await restoreStores();
    if (o.t === "header") {
      if (o.tenantId !== tenantId)
        throw new CliError(
          "table-rows-dump-tenant-mismatch",
          "The dump belongs to another installation.",
        );
    } else if (o.t === "store") {
      if (waiting.take(o)) return;
      o = storeLine(o);
      // A store comes once in a dump; a second line for it is a damaged dump.
      if (seen.has(o.id)) throw dumpInvalid();
      seen.add(o.id);
      if (
        copyWithoutSource
          ? o.id !== copyWithoutSource
          : documentIds && !documentIds.has(o.owner)
      )
        return;
      pending.push(o);
    } else if (o.t === "row" && take.has(o.storeId)) {
      rows.push({
        store_id: o.storeId,
        id: o.id,
        position: o.position,
        cells: o.cells,
        version: o.version,
        created_by: o.createdBy,
        created_at: o.createdAt,
        updated_by: o.updatedBy,
        updated_at: o.updatedAt,
        via_form: o.viaForm,
        private_answer: o.privateAnswer,
      });
      done.rows++;
      rowsOf.get(o.storeId).rows++;
      if (rows.length >= RESTORE_BATCH) await flush(tx, INSERT_ROWS, rows);
    } else if (o.t === "link" && take.has(o.storeId)) {
      // A link into a store that did not come back would break its key: it
      // is left out and rebuilt from the cells when the other side returns.
      // A store of another tenant is never a target.
      if (
        take.has(o.targetStoreId) ||
        (await storeExists(tx, o.targetStoreId, tenantId))
      ) {
        links.push({
          store_id: o.storeId,
          row_id: o.rowId,
          column_key: o.columnKey,
          target_store_id: o.targetStoreId,
          target_row_id: o.targetRowId,
        });
        done.links++;
        if (links.length >= RESTORE_BATCH) await flush(tx, INSERT_LINKS, links);
      } else
        // A copy of plain values has nothing to rebuild it from: that cell is emptied.
        lost.get(o.storeId)?.push({ row_id: o.rowId, column_key: o.columnKey });
    } else if (o.t === "change" && take.has(o.storeId)) {
      changes.push({
        store_id: o.storeId,
        seq: o.seq,
        row_id: o.rowId,
        actor: o.actor,
        via: o.via,
        before: o.before,
        after: o.after,
        at: o.at,
      });
      done.changes++;
      if (changes.length >= RESTORE_BATCH)
        await flush(tx, INSERT_CHANGES, changes);
    } else if (o.t === "answer" && take.has(o.storeId)) {
      // The rows still waiting go first: their trigger would clear the mark of
      // an entry it finds.
      if (!done.answers) await flush(tx, INSERT_ROWS, rows);
      answers.push({
        store_id: o.storeId,
        row_id: o.rowId,
        form_id: o.formId,
        respondent: o.respondent,
        once: o.once,
        at: o.at,
        gone_at: o.goneAt,
      });
      done.answers++;
      if (answers.length >= RESTORE_BATCH)
        await insertAnswers(tx, answers, tenantId);
    }
  });
  await restoreStores();
  await flush(tx, INSERT_ROWS, rows);
  await flush(tx, INSERT_LINKS, links);
  await flush(tx, INSERT_CHANGES, changes);
  await insertAnswers(tx, answers, tenantId);
  // Every store written holds what its counters say (rows, changes, tail and
  // bytes, counted as the row store counts them): its limits are checked
  // against them, and a low byte count would refuse a later delete. An entry of
  // a form's answer has its row, or is marked and has a change left: one that
  // had neither would never go, and could keep its person from answering. A
  // dump that disagrees writes nothing.
  if (take.size) {
    const wrong = await tx.query(
      "SELECT s.id FROM public.table_stores s WHERE s.id = ANY($1::uuid[]) AND (s.row_count <> (SELECT count(*) FROM public.table_rows r WHERE r.store_id = s.id) OR s.change_seq < (SELECT COALESCE(max(c.seq), 0) FROM public.table_row_changes c WHERE c.store_id = s.id) OR s.tail < (SELECT COALESCE(max(r.position), 0) FROM public.table_rows r WHERE r.store_id = s.id) OR s.bytes <> (SELECT COALESCE(sum(octet_length(r.cells::text)), 0) FROM public.table_rows r WHERE r.store_id = s.id) OR EXISTS (SELECT 1 FROM public.form_answers a WHERE a.store_id = s.id AND NOT EXISTS (SELECT 1 FROM public.table_rows r WHERE r.store_id = s.id AND r.id = a.row_id) AND (a.gone_at IS NULL OR NOT EXISTS (SELECT 1 FROM public.table_row_changes c WHERE c.store_id = s.id AND c.row_id = a.row_id)))) LIMIT 1",
      [[...take]],
    );
    if (wrong.rowCount) throw dumpInvalid();
  }
  // DG-615: a row erased after the dump was taken stays erased. Its receipt
  // outlived the store, so the rows, changes and links it names go again, and
  // the counters with them. The receipts read no switch: a receipt is a
  // promise already made, and it must hold even if the switch is later turned
  // off.
  const reErased = take.size ? await reapplyErasures(tx, tenantId) : 0;
  if (copyWithoutSource) {
    const [{ storeId, rows: written, reason }] = documents;
    const cleared = reason
      ? null
      : await emptyLostCells(tx, storeId, lost.get(storeId) ?? []);
    const left = await copyLeftovers(
      tx,
      tenantId,
      storeId,
      named.sourceStoreId,
    );
    return {
      storeId,
      ...(reason ? { reason } : {}),
      receipts: left.receipts,
      rows: reason ? 0 : left.rows,
      leftOut: reason ? 0 : written - left.rows,
      ...(cleared?.emptied ? { emptied: cleared.emptied } : {}),
    };
  }
  // DG-590: only a table's own store has answers; its copies name no form.
  const own = new Set(take);
  for (const { id } of copies) own.delete(id);
  const answersWithoutAuthor = own.size
    ? await countWithoutAuthor(tx, [...own])
    : 0;
  // DG-593: last, each copy against its source as that is now: the rows deleted
  // there since the dump leave the copy too.
  const compared = [];
  for (const { id, sourceStoreId } of copies) {
    const { links: cut, ...counts } = await dropLeftRows(tx, id, sourceStoreId);
    const n = counts.leftOut + counts.undecided;
    rowsOf.get(id).rows -= n;
    done.rows -= n;
    const cleared = lost.has(id)
      ? await emptyLostCells(tx, id, lost.get(id))
      : { emptied: 0, links: 0 };
    done.links -= cut + cleared.links;
    compared.push({
      storeId: id,
      ...counts,
      ...(cleared.emptied ? { emptied: cleared.emptied } : {}),
    });
  }
  return {
    restored: done,
    skipped,
    documents,
    copies: compared,
    reErased,
    ...(waiting.count ? { importsLeftOut: waiting.count } : {}),
    ...(answersWithoutAuthor ? { answersWithoutAuthor } : {}),
  };
}

/**
 * The folders above the document `$1` of a copy, and above where its request
 * `$2` would put it while that waits, up to the root.
 */
const PLACE = `WITH RECURSIVE place AS (
       SELECT f.id, f.parent_id, f.slot FROM public.folders f
        WHERE f.id IN (
          SELECT d.folder_id FROM public.documents d WHERE d.id = $1::uuid
          UNION ALL
          SELECT COALESCE(p.target_folder_id, t.folder_id) FROM public.proposals p
            LEFT JOIN public.documents t ON t.id = p.target_document_id
           WHERE p.id = $2::uuid AND p.status = 'submitted')
       UNION
       SELECT f.id, f.parent_id, f.slot FROM public.folders f JOIN place ON f.id = place.parent_id
     )`;

/**
 * DG-593: holds a copy's document where it is until this transaction ends, so
 * that what `requireOutsidePublic` finds stays true: a move changes the folder
 * of a document or the parent of a folder, and waits for these locks. Folders by
 * id, then documents, before any store, as a move takes them. A table in a
 * workbook moves with it, and the move locks the workbook before it looks: so
 * the documents above are held too, the topmost first. The fixed folders
 * of the areas (`slot`) never move and are left free, so other people's moves
 * into them go on. A move may have been finished while this waited for a lock,
 * so the way up is read again until all of it is held.
 */
async function holdPlace(tx, { owner, proposalId }) {
  const held = new Set();
  for (let first = true; ; first = false) {
    const { rows } = await tx.query(
      `${PLACE} SELECT id FROM place WHERE slot IS NULL`,
      [owner, proposalId],
    );
    const open = rows.map(({ id }) => id).filter((id) => !held.has(id));
    if (!first && !open.length) return;
    await tx.query(
      "SELECT id FROM public.folders WHERE id = ANY($1::uuid[]) ORDER BY id FOR SHARE",
      [open],
    );
    for (const id of open) held.add(id);
    await tx.query(
      `WITH RECURSIVE up AS (
         SELECT d.id, d.parent_document_id, 1 AS depth FROM public.documents d
          WHERE d.id = $1::uuid OR d.id = (SELECT p.target_document_id FROM public.proposals p WHERE p.id = $2::uuid AND p.status = 'submitted')
         UNION ALL
         SELECT d.id, d.parent_document_id, up.depth + 1 FROM public.documents d JOIN up ON d.id = up.parent_document_id
       ) SELECT o.id FROM public.documents o JOIN (SELECT id, max(depth) AS depth FROM up GROUP BY id) u ON u.id = o.id
        ORDER BY u.depth DESC, o.id FOR SHARE OF o`,
      [owner, proposalId],
    );
  }
}

/**
 * DG-593 (supervisor decision 2027-01-02): a copy without its table never comes
 * back into Public, where no row could be removed from it any more: not for a
 * document that lies there, in the Trash or not, and not for a request that
 * waits to go there. A copy's store names its request: for a table of a
 * workbook that is the workbook's (`takeTable`, table-publishing.mjs). Nothing
 * moves between this and the end (`holdPlace`). What goes there later is refused
 * when it is sent, approved or moved (`goneOriginals`, the same file).
 * `public-root` is the slot of the Public area (server/managed/area-slots.mjs).
 */
async function requireOutsidePublic(tx, { owner, proposalId }) {
  const { rowCount } = await tx.query(
    `${PLACE} SELECT 1 FROM place WHERE slot = 'public-root' LIMIT 1`,
    [owner, proposalId],
  );
  if (rowCount)
    throw new CliError(
      "table-copy-in-public",
      "The document this copy belongs to is in Public, or a request to put it there is waiting. Its table is gone for good, so single rows could never be removed from the copy there. Move the document out of Public, or decide the request, first. Nothing was written.",
    );
}

/**
 * DG-592: the stores of unfinished imports in a dump an older release took.
 * They are counted and never restored; their rows, links and changes are then
 * of no store that comes back, and are passed over as any other such line.
 */
function waitingStores(seen) {
  return {
    count: 0,
    take(line) {
      if (!isWaitingStore(line)) return false;
      if (!UUID.test(line.id ?? "") || seen.has(line.id)) throw dumpInvalid();
      seen.add(line.id);
      this.count++;
      return true;
    },
  };
}

/**
 * DG-593: locks the stores of tables this restore works with, in id order, and
 * answers the ids of those that are there: the tables of the dump, the sources
 * of its copies and of the copies already beside them, every table that a copy
 * of plain values was worked out with (`storesRead`), and every table with an
 * erasure receipt, which is erased again at the end.
 */
async function lockSources(tx, tenantId, tables, copies) {
  const { rows } = await tx.query(
    `SELECT st.id FROM public.table_stores st
      WHERE st.tenant_id = $1::uuid AND st.kind = 'table'
        AND (st.id = ANY($2::uuid[]) OR st.document_id = ANY($3::uuid[])
          OR EXISTS (SELECT 1 FROM public.table_stores cp WHERE cp.source_store_id = st.id AND cp.shown_in = ANY($4::uuid[]))
          OR EXISTS (SELECT 1 FROM public.table_erasures e WHERE e.store_id = st.id AND e.tenant_id = $1::uuid))
      ORDER BY st.id FOR NO KEY UPDATE OF st`,
    [
      tenantId,
      [
        ...tables.map((o) => o.id),
        ...copies.flatMap((o) => [o.sourceStoreId, ...storesRead(o)]),
      ],
      tables.map((o) => o.owner),
      copies.map((o) => o.owner),
    ],
  );
  return new Set(rows.map((row) => row.id));
}

/**
 * The stores a copy of plain values says it was worked out with, a chart's in
 * `taken` and a published table's in `originStores` (table-publishing.mjs);
 * anything that is no id is passed over.
 */
function storesRead({ kind, shownColumns }) {
  if (!VALUE_COPIES.includes(kind)) return [];
  const { taken, originStores } = JSON.parse(shownColumns);
  return [
    ...Object.keys(taken?.seqs ?? {}),
    ...Object.keys(taken?.behind ?? {}),
    ...(Array.isArray(originStores) ? originStores : []),
  ].filter((id) => typeof id === "string" && UUID.test(id));
}

/**
 * DG-593: then the copies, all in one list by id: the ones erased again at the
 * end included, and those with a cell made from an erased row of any table.
 */
async function lockCopies(tx, tenantId, copies) {
  await tx.query(
    `SELECT cp.id FROM public.table_stores cp
      WHERE cp.tenant_id = $1::uuid AND cp.kind <> 'table'
        AND (cp.id = ANY($2::uuid[]) OR cp.shown_in = ANY($3::uuid[])
          OR EXISTS (SELECT 1 FROM public.table_erasures e WHERE e.store_id IN (cp.id, cp.source_store_id) AND e.tenant_id = $1::uuid)
          OR (cp.kind IN ('source', 'numbers') AND EXISTS (SELECT 1 FROM public.table_links k
                JOIN public.table_erasures e ON e.store_id = k.target_store_id AND e.row_id = k.target_row_id AND e.tenant_id = $1::uuid
               WHERE k.store_id = cp.id)))
      ORDER BY cp.id FOR NO KEY UPDATE OF cp`,
    [tenantId, copies.map((o) => o.id), copies.map((o) => o.owner)],
  );
}

/**
 * DG-593: takes the rows out of a restored copy that its source no longer
 * holds. A copy is taken from living rows, so a source row that is younger than
 * the copy's was deleted and brought back since, which does not bring it back
 * in Public: `leftOut` when the source's changes still show the delete,
 * `undecided` when they are gone and only the time speaks for it.
 */
async function dropLeftRows(tx, copyId, sourceId) {
  const { rows } = await tx.query(
    `WITH gone AS (
       SELECT r.id, src.id IS NOT NULL AND NOT EXISTS (
           SELECT 1 FROM public.table_row_changes h
            WHERE h.store_id = $2::uuid AND h.row_id = r.id AND h.after IS NULL AND h.at > r.created_at) AS undecided
         FROM public.table_rows r
         LEFT JOIN public.table_rows src ON src.store_id = $2::uuid AND src.id = r.id
        WHERE r.store_id = $1::uuid AND (src.id IS NULL OR src.created_at > r.created_at)),
     l AS (DELETE FROM public.table_links k USING gone WHERE (k.store_id = $1::uuid AND k.row_id = gone.id) OR (k.target_store_id = $1::uuid AND k.target_row_id = gone.id) RETURNING 1),
     d AS (DELETE FROM public.table_rows t USING gone WHERE t.store_id = $1::uuid AND t.id = gone.id RETURNING octet_length(t.cells::text) AS size),
     s AS (UPDATE public.table_stores st SET row_count = st.row_count - (SELECT count(*) FROM d), bytes = st.bytes - (SELECT COALESCE(sum(size), 0) FROM d) WHERE st.id = $1::uuid)
     SELECT (SELECT count(*) FROM gone WHERE NOT undecided)::int AS "leftOut", (SELECT count(*) FROM gone WHERE undecided)::int AS undecided, (SELECT count(*) FROM l)::int AS links`,
    [copyId, sourceId],
  );
  return rows[0];
}

/**
 * DG-593: empties the cells of a restored copy of plain values (`VALUE_COPIES`)
 * that were worked out with a row that is gone: those in `lost`
 * (`[{ row_id, column_key }]`), whose table is not there, and those whose row is
 * not, or is younger than the copy's, so that it was deleted and brought back
 * since (`dropLeftRows` the same). Each goes as a whole, with every other origin
 * it has, as `empty_copied_cells` of migration 187 does it. Answers the cells
 * `emptied` and the `links` cut.
 */
async function emptyLostCells(tx, copyId, lost) {
  const { rows } = await tx.query(
    `WITH bad AS (
       SELECT x.row_id, x.column_key FROM jsonb_to_recordset($2::jsonb) AS x(row_id uuid, column_key text)
       UNION
       SELECT k.row_id, k.column_key FROM public.table_links k
         JOIN public.table_rows r ON r.store_id = k.store_id AND r.id = k.row_id
         LEFT JOIN public.table_rows src ON src.store_id = k.target_store_id AND src.id = k.target_row_id
        WHERE k.store_id = $1::uuid AND (src.id IS NULL OR src.created_at > r.created_at)),
     cell AS (SELECT row_id, array_agg(column_key) AS keys FROM bad GROUP BY row_id),
     l AS (DELETE FROM public.table_links k USING cell WHERE k.store_id = $1::uuid AND k.row_id = cell.row_id AND k.column_key = ANY(cell.keys) RETURNING 1),
     was AS (SELECT r.id, octet_length(r.cells::text) AS size,
                    (SELECT count(*) FROM unnest(cell.keys) AS key WHERE r.cells ? key) AS held
               FROM public.table_rows r JOIN cell ON cell.row_id = r.id WHERE r.store_id = $1::uuid),
     now AS (UPDATE public.table_rows r SET cells = r.cells - cell.keys FROM cell WHERE r.store_id = $1::uuid AND r.id = cell.row_id RETURNING r.id, octet_length(r.cells::text) AS size),
     s AS (UPDATE public.table_stores st SET bytes = st.bytes - (SELECT COALESCE(sum(was.size - now.size), 0) FROM was JOIN now ON now.id = was.id) WHERE st.id = $1::uuid AND EXISTS (SELECT 1 FROM cell))
     SELECT (SELECT COALESCE(sum(held), 0) FROM was)::int AS emptied, (SELECT count(*) FROM l)::int AS links`,
    [copyId, JSON.stringify(lost)],
  );
  return rows[0];
}

/** DG-593: the receipts that speak for one copy, and the rows it holds now. */
async function copyLeftovers(tx, tenantId, copyId, sourceId) {
  const { rows } = await tx.query(
    `SELECT (SELECT count(DISTINCT e.row_id) FROM public.table_erasures e WHERE e.tenant_id = $1::uuid AND e.store_id IN ($2::uuid, $3::uuid))::int AS receipts,
            (SELECT count(*) FROM public.table_rows r WHERE r.store_id = $2::uuid)::int AS rows`,
    [tenantId, copyId, sourceId],
  );
  return rows[0];
}

/**
 * Writes the store line `o` when it may come back; otherwise answers the reason
 * and has written nothing.
 */
async function restoreStore(tx, o, { tenantId, hasSource, copyWithoutSource }) {
  const doc = await tx.query(
    "SELECT 1 FROM public.documents d JOIN public.subjects s ON s.id = d.owner_id WHERE d.id = $1::uuid AND s.tenant_id = $2::uuid AND ($3::uuid IS NULL OR d.kind = 'table') AND d.deleted_at IS NULL",
    [o.owner, tenantId, o.documentId],
  );
  const existing = doc.rowCount
    ? (
        await tx.query(
          "SELECT id, tenant_id, document_id, kind, shown_in, source_store_id, source_document_id, source_view, shown_columns, row_count::text, change_seq::text FROM public.table_stores WHERE document_id = $1::uuid OR id = $2::uuid OR (shown_in = $3::uuid AND proposal_id = $4::uuid AND source_document_id = $5::uuid AND source_view IS NOT DISTINCT FROM $6::text) ORDER BY id FOR UPDATE",
          [
            o.documentId,
            o.id,
            o.shownIn,
            o.proposalId,
            o.sourceDocumentId,
            o.sourceView,
          ],
        )
      ).rows
    : [];
  let reason = null,
    fill = false;
  if (!doc.rowCount) reason = "document-missing";
  else if (existing.length > 1) reason = "store-differs";
  else if (existing.length === 1) {
    const s = existing[0];
    if (
      s.id !== o.id ||
      s.document_id !== o.documentId ||
      s.kind !== o.kind ||
      s.shown_in !== o.shownIn ||
      (s.source_store_id ?? null) !== o.sourceStoreId ||
      s.source_document_id !== o.sourceDocumentId ||
      s.source_view !== o.sourceView ||
      // What it shows and of which day: nothing here would write it again.
      !isDeepStrictEqual(
        s.shown_columns ?? null,
        o.shownColumns === null ? null : JSON.parse(o.shownColumns),
      ) ||
      s.tenant_id !== tenantId
    )
      reason = "store-differs";
    else if (
      s.row_count !== "0" ||
      s.change_seq !== "0" ||
      (
        await tx.query(
          "SELECT 1 FROM public.table_rows WHERE store_id = $1::uuid LIMIT 1",
          [o.id],
        )
      ).rowCount
    )
      reason = "store-in-use";
    else fill = true;
  }
  // DG-593: without its source nothing tells which rows of a copy were deleted
  // since the dump, so nothing of it is written.
  if (!reason && o.kind !== "table" && !copyWithoutSource && !hasSource(o))
    reason = "source-gone";
  if (reason) return reason;
  if (fill) {
    // Only a store that is still this document's, of this tenant and
    // unused is filled; anything else is in use.
    const filled = await tx.query(
      "UPDATE public.table_stores SET change_seq=$4::bigint, row_count=$5::bigint, bytes=$6::bigint, tail=$7::numeric, history_from=$8::bigint WHERE id=$1::uuid AND tenant_id=$2::uuid AND document_id IS NOT DISTINCT FROM $3::uuid AND change_seq=0 AND row_count=0",
      [
        o.id,
        tenantId,
        o.documentId,
        o.changeSeq,
        o.rowCount,
        o.bytes,
        o.tail,
        o.historyFrom,
      ],
    );
    if (filled.rowCount !== 1) return "store-in-use";
  } else
    await tx.query(
      "INSERT INTO public.table_stores(id, tenant_id, document_id, change_seq, row_count, bytes, tail, created_at, kind, shown_in, source_store_id, proposal_id, shown_columns, history_from, source_document_id, source_view) VALUES ($1::uuid,$2::uuid,$3::uuid,$4::bigint,$5::bigint,$6::bigint,$7::numeric,$8::timestamptz,$9,$10::uuid,$11::uuid,$12::uuid,$13::jsonb,$14::bigint,$15::uuid,$16::text)",
      [
        o.id,
        tenantId,
        o.documentId,
        o.changeSeq,
        o.rowCount,
        o.bytes,
        o.tail,
        o.createdAt,
        o.kind,
        o.shownIn,
        o.sourceStoreId,
        o.proposalId,
        o.shownColumns,
        o.historyFrom,
        o.sourceDocumentId,
        o.sourceView,
      ],
    );
  return null;
}

const COUNTER = /^\d{1,19}$/;
const DECIMAL = /^-?\d+(\.\d+)?$/;
const dumpInvalid = () =>
  new CliError(
    "table-rows-dump-invalid",
    "The dump does not agree with itself; nothing was written.",
  );
/**
 * DG-593: the copies of plain values. A link line under one is no link: it says
 * which row of another table a cell was worked out with (`holdsOrigins` in
 * table-rows.mjs makes the same test).
 */
const VALUE_COPIES = ["source", "numbers"];
const COPY_KINDS = ["copy", ...VALUE_COPIES];
/**
 * Whether `text` may stand in the `shown_columns` of a copy: an object whose
 * day, if it has one, is a time as the server writes it, for days are compared
 * as text. `alone`: exactly the day, as table_stores_owner_check wants it on a
 * `copy`.
 */
function shownWell(text, alone) {
  if (typeof text !== "string") return false;
  try {
    const value = JSON.parse(text);
    if (!value || typeof value !== "object" || Array.isArray(value))
      return false;
    if (alone && Object.keys(value).join() !== "asOf") return false;
    return (
      !Object.hasOwn(value, "asOf") ||
      // An invalid date throws here.
      new Date(value.asOf).toISOString() === value.asOf
    );
  } catch {
    return false;
  }
}
/**
 * A store line's values, checked before any of them reaches a statement, with
 * `owner`: the document it comes back for. A line of a version 1 dump has no
 * `kind`: it is a table's own rows. A `sourceDocumentId`, which dumps
 * have from version 3 on, may stand only on a published document's fixed
 * copy, and a `sourceView` only beside it. The version itself is not checked
 * here: an older dump has neither. A `copy` read from an older copy carries
 * that one's day as its `shownColumns`, and nothing else ever stands there.
 */
function storeLine(line) {
  const o = {
    kind: "table",
    shownIn: null,
    sourceStoreId: null,
    proposalId: null,
    shownColumns: null,
    sourceDocumentId: null,
    sourceView: null,
    historyFrom: "0",
    ...line,
  };
  const id = (v) => typeof v === "string" && UUID.test(v);
  const copied = [o.shownIn, o.sourceStoreId, o.proposalId];
  if (
    o.kind === "table"
      ? !id(o.documentId) ||
        copied.some((v) => v !== null) ||
        o.shownColumns !== null
      : !COPY_KINDS.includes(o.kind) ||
        !copied.every(id) ||
        (o.kind === "copy"
          ? (o.shownColumns !== null && !shownWell(o.shownColumns, true)) ||
            (o.documentId !== null && o.documentId !== o.shownIn)
          : !shownWell(o.shownColumns, false) || o.documentId !== null)
  )
    throw dumpInvalid();
  if (
    o.sourceDocumentId !== null &&
    (o.kind !== "source" || !id(o.sourceDocumentId))
  )
    throw dumpInvalid();
  if (
    o.sourceView !== null &&
    (o.sourceDocumentId === null ||
      typeof o.sourceView !== "string" ||
      o.sourceView.length < 1 ||
      o.sourceView.length > 64)
  )
    throw dumpInvalid();
  if (
    !UUID.test(o.id ?? "") ||
    ![o.changeSeq, o.rowCount, o.bytes, o.historyFrom].every(
      (v) => typeof v === "string" && COUNTER.test(v),
    ) ||
    typeof o.tail !== "string" ||
    !DECIMAL.test(o.tail) ||
    typeof o.createdAt !== "string"
  )
    throw dumpInvalid();
  return { ...o, owner: o.documentId ?? o.shownIn };
}

async function storeExists(tx, id, tenantId) {
  return (
    (
      await tx.query(
        "SELECT 1 FROM public.table_stores WHERE id = $1::uuid AND tenant_id = $2::uuid",
        [id, tenantId],
      )
    ).rowCount > 0
  );
}

/** The restore's database settings, checked before anything is read. */
function restoreConfig(env) {
  const url = env.ATLAS_RESTORE_DATABASE_URL;
  const tenantId = env.ATLAS_RESTORE_TENANT_ID;
  const tls = env.ATLAS_RESTORE_DATABASE_TLS ?? "verify";
  if (
    !url ||
    !UUID.test(tenantId ?? "") ||
    !["verify", "disable"].includes(tls)
  )
    throw new CliError(
      "restore-config-required",
      "Set ATLAS_RESTORE_DATABASE_URL and ATLAS_RESTORE_TENANT_ID (a lowercase UUID); ATLAS_RESTORE_DATABASE_TLS is verify or disable.",
    );
  return { url, tenantId, tls };
}

async function openClient({ url, tls }, env, cwd, deps) {
  const ssl =
    tls === "disable"
      ? false
      : env.ATLAS_RESTORE_DATABASE_CA
        ? {
            rejectUnauthorized: true,
            ca: await readFile(
              resolve(cwd, env.ATLAS_RESTORE_DATABASE_CA),
              "utf8",
            ),
          }
        : { rejectUnauthorized: true };
  const client = (deps.createClient ?? ((o) => new pg.Client(o)))({
    connectionString: url,
    ssl,
  });
  // A connection the server ends while idle must not end the process.
  client.on?.("error", () => {});
  await client.connect();
  return client;
}

/** Runs `work` in one transaction, kept only when `keep`. */
async function inTransaction(client, keep, work) {
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query(keep ? "COMMIT" : "ROLLBACK");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
}

export async function runTableRowsRestore({
  argv,
  env,
  cwd = process.cwd(),
  deps = {},
}) {
  const args = parseRestoreArgs(argv);
  const config = restoreConfig(env);
  const { tenantId } = config;
  const file = resolve(cwd, args.file);
  // The whole dump is read and checked before the database is touched.
  const verified = await verifyDumpFile(file);
  if (verified.header.tenantId !== tenantId)
    throw new CliError(
      "table-rows-dump-tenant-mismatch",
      "The dump belongs to another installation.",
    );
  const client = await openClient(config, env, cwd, deps);
  const { copyWithoutSource } = args;
  const report = await inTransaction(client, args.apply, (tx) =>
    applyTableRowsDump(tx, {
      lines: dumpFileLines(file),
      tenantId,
      copyWithoutSource,
    }),
  );
  return {
    tableRowsRestore: args.apply ? "applied" : "preview",
    ...(copyWithoutSource
      ? { copyWithoutSource: { ...report, notes: copyNotes(report) } }
      : report),
  };
}

/** DG-593: what the operator has to know before bringing a copy back alone. */
function copyNotes({ reason, receipts }) {
  if (reason) return [`The copy was not brought back (${reason}).`];
  return [
    "The table this copy was taken from is gone: rows deleted there since the dump may be included.",
    ...(receipts
      ? []
      : [
          "No erasure receipt was found for this copy or its table. This can also mean that the receipts were not carried over yet: run erasures apply first.",
        ]),
  ];
}

const ERASURES_USAGE =
  "Usage: node scripts/restore-table-rows.mjs erasures export --since <ISO time> --out <file> | erasures apply --file <file> [--apply]";
const RECEIPTS_KIND = "atlas-table-erasures";
const ISO_TIME =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

/**
 * DG-615: `erasures export --since <ISO time> --out <file>` or
 * `erasures apply --file <file> [--apply]`.
 */
export function parseErasureArgs(argv) {
  const [first, mode, ...rest] = argv;
  if (first !== "erasures" || !["export", "apply"].includes(mode))
    throw new CliError("usage", ERASURES_USAGE);
  const out = { mode, since: null, out: null, file: null, apply: false };
  const value = (i, key) => {
    const v = rest[i];
    if (!v || v.startsWith("--") || out[key] !== null)
      throw new CliError(
        "usage",
        `--${key} needs one value. ${ERASURES_USAGE}`,
      );
    out[key] = v;
  };
  for (let i = 0; i < rest.length; i++) {
    const flag = rest[i];
    if (mode === "export" && flag === "--since") value(++i, "since");
    else if (mode === "export" && flag === "--out") value(++i, "out");
    else if (mode === "apply" && flag === "--file") value(++i, "file");
    else if (mode === "apply" && flag === "--apply") out.apply = true;
    else throw new CliError("usage", `Unexpected argument. ${ERASURES_USAGE}`);
  }
  if (mode === "export") {
    if (!out.out)
      throw new CliError("usage", `--out is required. ${ERASURES_USAGE}`);
    if (
      !ISO_TIME.test(out.since ?? "") ||
      !Number.isFinite(Date.parse(out.since))
    )
      throw new CliError(
        "usage",
        `--since needs a time such as 2026-12-01T00:00:00Z. ${ERASURES_USAGE}`,
      );
  } else if (!out.file)
    throw new CliError("usage", `--file is required. ${ERASURES_USAGE}`);
  return out;
}

const receiptsInvalid = () =>
  new CliError(
    "table-erasures-file-invalid",
    "The receipts file is not one this command wrote; nothing was written.",
  );

/** A receipts file, checked whole before the database is touched. */
export function checkReceiptsFile(text, tenantId) {
  let o;
  try {
    o = JSON.parse(text);
  } catch {
    throw receiptsInvalid();
  }
  if (
    o?.kind !== RECEIPTS_KIND ||
    o.version !== 1 ||
    !Array.isArray(o.receipts) ||
    !o.receipts.every(
      (r) =>
        r &&
        UUID.test(r.store ?? "") &&
        UUID.test(r.row ?? "") &&
        UUID.test(r.actor ?? "") &&
        typeof r.at === "string" &&
        Number.isFinite(Date.parse(r.at)),
    )
  )
    throw receiptsInvalid();
  if (o.tenantId !== tenantId)
    throw new CliError(
      "table-erasures-tenant-mismatch",
      "The receipts belong to another installation.",
    );
  return o.receipts.map(({ store, row, actor, at }) => ({
    store,
    row,
    actor,
    at,
  }));
}

/**
 * DG-615: carries erasure receipts across a restore to a moment. `export`
 * reads them from the database being replaced into a new private file;
 * `apply` records them in the restored database and erases again what they
 * name. A receipt is a promise already made, and it must hold even if the
 * switch is later turned off: nothing here reads ATLAS_TABLE_ERASURE.
 */
export async function runErasureReceipts({
  argv,
  env,
  cwd = process.cwd(),
  deps = {},
  now = () => new Date(),
}) {
  const args = parseErasureArgs(argv);
  const config = restoreConfig(env);
  const { tenantId } = config;
  if (args.mode === "export") {
    const out = resolve(cwd, args.out);
    const client = await openClient(config, env, cwd, deps);
    // Read only: the transaction is rolled back either way.
    const receipts = await inTransaction(client, false, (tx) =>
      readErasureReceipts(tx, tenantId, args.since),
    );
    const body = {
      kind: RECEIPTS_KIND,
      version: 1,
      tenantId,
      since: args.since,
      exportedAt: now().toISOString(),
      receipts,
    };
    // A new file only, readable by its owner alone.
    try {
      await writeFile(out, `${JSON.stringify(body)}\n`, {
        flag: "wx",
        mode: 0o600,
      });
    } catch (error) {
      if (error?.code === "EEXIST")
        throw new CliError(
          "table-erasures-file-exists",
          "The file exists; name a new one.",
        );
      throw error;
    }
    return { tableErasures: "exported", receipts: receipts.length };
  }
  const receipts = checkReceiptsFile(
    await readFile(resolve(cwd, args.file), "utf8"),
    tenantId,
  );
  const client = await openClient(config, env, cwd, deps);
  const report = await inTransaction(client, args.apply, async (tx) => {
    const recorded = await recordErasureReceipts(tx, tenantId, receipts);
    const reErased = await reapplyErasures(tx, tenantId);
    return { recorded, reErased };
  });
  return {
    tableErasures: args.apply ? "applied" : "preview",
    receipts: receipts.length,
    ...report,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const argv = process.argv.slice(2);
  const receipts = argv[0] === "erasures";
  try {
    console.log(
      JSON.stringify(
        await (receipts ? runErasureReceipts : runTableRowsRestore)({
          argv,
          env: process.env,
        }),
      ),
    );
  } catch (error) {
    const code =
      typeof error?.code === "string" ? error.code : "restore-failed";
    console.error(
      JSON.stringify({
        [receipts ? "tableErasures" : "tableRowsRestore"]: "failed",
        code,
        message:
          error instanceof CliError
            ? error.message
            : "The row restore failed; nothing was written.",
      }),
    );
    process.exitCode = code === "usage" ? 2 : 1;
  }
}
