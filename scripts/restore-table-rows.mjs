import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import pg from "pg";
import {
  readErasureReceipts,
  reapplyErasures,
  recordErasureReceipts,
} from "../server/managed/table-erasure-receipts.mjs";
import { readDumpLines } from "../server/managed/table-rows-dump.mjs";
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
 *   node scripts/restore-table-rows.mjs --file <dump> [--apply]
 *
 * Without --apply the dump is verified and applied in a transaction that is
 * rolled back, so the report is exactly what --apply would write; with it the
 * rows are written in one transaction. ATLAS_RESTORE_DATABASE_URL names a
 * role with SELECT and INSERT on the four row-store tables and form_answers,
 * UPDATE on table_stores, and SELECT on documents, subjects and
 * table_erasures: `atlas_runtime` (infra/azure/sql/20-runtime-grants.sql) holds
 * exactly what it needs;
 * ATLAS_RESTORE_DATABASE_TLS is verify (default) or disable,
 * ATLAS_RESTORE_DATABASE_CA a CA file.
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
 * DG-590: `answersWithoutAuthor` in the report, there only when it is not 0,
 * counts the answers that came back to a form that hides names without the
 * entry that says whose they are: nobody finds them under "My answers" or
 * erases them as their own.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const USAGE =
  "Usage: node scripts/restore-table-rows.mjs --file <table-rows-....dump> [--apply]";

export function parseRestoreArgs(argv) {
  let file = null,
    apply = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--file") {
      const v = argv[++i];
      if (!v || v.startsWith("--") || file !== null)
        throw new CliError("usage", `--file needs one value. ${USAGE}`);
      file = v;
    } else if (argv[i] === "--apply") apply = true;
    else throw new CliError("usage", `Unexpected argument. ${USAGE}`);
  }
  if (!file) throw new CliError("usage", `--file is required. ${USAGE}`);
  return { file, apply };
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
const INSERT_CHANGES = `INSERT INTO public.table_row_changes(store_id, seq, row_id, actor, via, before, after, at)
  SELECT x.store_id, x.seq, x.row_id, x.actor, x.via, x.before::jsonb, x.after::jsonb, x.at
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
 * id, in the error and in the server's log. So nothing is left for it to
 * refuse: a wrong entry is found first, and a person's second living answer to
 * a form that takes one is left out by the statement and seen in its count.
 * Either ends the restore, and with it the transaction.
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
 */
export const countWithoutAuthorAhead = async (tx, answers, tenantId) =>
  (
    await tx.query(
      `SELECT count(*)::int AS without_author
    FROM jsonb_to_recordset($1::jsonb) AS x(store_id uuid, row_id uuid, document_id uuid)
   WHERE NOT EXISTS (SELECT 1 FROM public.table_erasures e WHERE e.store_id = x.store_id AND e.row_id = x.row_id AND e.tenant_id = $2::uuid)
     AND NOT EXISTS (SELECT 1 FROM public.table_stores s
           WHERE (s.id = x.store_id OR s.document_id = x.document_id)
             AND (s.id <> x.store_id OR s.document_id IS DISTINCT FROM x.document_id OR s.row_count <> 0 OR s.change_seq <> 0))`,
      [JSON.stringify(answers), tenantId],
    )
  ).rows[0].without_author;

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
 * exactly the rows its counters say. Concurrency: the store row is locked
 * (FOR UPDATE, the lock every row write of table-rows.mjs waits for) before
 * it is checked, the fill is conditional on the store still being unused,
 * and no clash is passed over, so any race aborts the whole transaction.
 *
 * DG-588: a copy a publication shows comes back the same way, for the
 * document it goes with (`shownIn`). DG-593: a publication that already has a
 * fixed copy of the same view of a table under another id keeps it (`store-differs`).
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
  { lines, tenantId, documentIds = null },
) {
  const done = { stores: 0, rows: 0, links: 0, changes: 0, answers: 0 };
  const skipped = [];
  const documents = [];
  const rowsOf = new Map();
  const take = new Set();
  const seen = new Set();
  const rows = [],
    links = [],
    changes = [],
    answers = [];
  // Timestamps travel as text: read them in the format they were written in.
  await tx.query("SELECT set_config('DateStyle', 'ISO, MDY', true)");
  await readDumpLines(lines, async (o) => {
    if (o.t === "header") {
      if (o.tenantId !== tenantId)
        throw new CliError(
          "table-rows-dump-tenant-mismatch",
          "The dump belongs to another installation.",
        );
    } else if (o.t === "store") {
      o = storeLine(o);
      // A store comes once in a dump; a second line for it is a damaged dump.
      if (seen.has(o.id)) throw dumpInvalid();
      seen.add(o.id);
      if (documentIds && !documentIds.has(o.owner)) return;
      const doc = await tx.query(
        "SELECT 1 FROM public.documents d JOIN public.subjects s ON s.id = d.owner_id WHERE d.id = $1::uuid AND s.tenant_id = $2::uuid AND ($3::uuid IS NULL OR d.kind = 'table') AND d.deleted_at IS NULL",
        [o.owner, tenantId, o.documentId],
      );
      const existing = doc.rowCount
        ? (
            await tx.query(
              "SELECT id, tenant_id, document_id, kind, shown_in, source_document_id, source_view, row_count::text, change_seq::text FROM public.table_stores WHERE document_id = $1::uuid OR id = $2::uuid OR (shown_in = $3::uuid AND proposal_id = $4::uuid AND source_document_id = $5::uuid AND source_view IS NOT DISTINCT FROM $6::text) ORDER BY id FOR UPDATE",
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
          s.source_document_id !== o.sourceDocumentId ||
          s.source_view !== o.sourceView ||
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
        if (filled.rowCount !== 1) reason = "store-in-use";
      } else if (!reason)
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
      const entry = { documentId: o.owner, storeId: o.id, rows: 0 };
      documents.push(reason ? { ...entry, reason } : entry);
      if (reason) skipped.push({ storeId: o.id, reason });
      else {
        take.add(o.id);
        rowsOf.set(o.id, entry);
        done.stores++;
      }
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
      }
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
  const answersWithoutAuthor = take.size
    ? await countWithoutAuthor(tx, [...take])
    : 0;
  return {
    restored: done,
    skipped,
    documents,
    reErased,
    ...(answersWithoutAuthor ? { answersWithoutAuthor } : {}),
  };
}

const COUNTER = /^\d{1,19}$/;
const DECIMAL = /^-?\d+(\.\d+)?$/;
const dumpInvalid = () =>
  new CliError(
    "table-rows-dump-invalid",
    "The dump does not agree with itself; nothing was written.",
  );
const COPY_KINDS = ["copy", "source", "numbers"];
/**
 * A store line's values, checked before any of them reaches a statement, with
 * `owner`: the document it comes back for. A line of a version 1 dump has no
 * `kind`: it is a table's own rows. A `sourceDocumentId`, which dumps
 * have from version 3 on, may stand only on a published document's fixed
 * copy, and a `sourceView` only beside it. The version itself is not checked
 * here: an older dump has neither.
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
          ? o.shownColumns !== null ||
            (o.documentId !== null && o.documentId !== o.shownIn)
          : typeof o.shownColumns !== "string" || o.documentId !== null)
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
  const report = await inTransaction(client, args.apply, (tx) =>
    applyTableRowsDump(tx, { lines: dumpFileLines(file), tenantId }),
  );
  return { tableRowsRestore: args.apply ? "applied" : "preview", ...report };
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
