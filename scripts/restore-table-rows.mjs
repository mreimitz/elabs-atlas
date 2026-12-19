import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { readDumpLines } from "../server/managed/table-rows-dump.mjs";
import { dumpFileLines, verifyDumpFile } from "./backup-table-rows.mjs";
import { CliError } from "./managed-output.mjs";

/**
 * Restores the rows of user tables from one nightly row dump
 * (`table-rows-<date>.dump`, scripts/backup-table-rows.mjs) into a running
 * database. It never overwrites and never deletes: a table whose document
 * exists and has no store yet (or has this store, still empty) gets its
 * store, rows, links and change log back; any other store is left as it is
 * and named in the report. Restore the documents first
 * (docs/managed-runbooks.md, 8a or 8b).
 *
 *   ATLAS_RESTORE_DATABASE_URL=postgresql://... ATLAS_RESTORE_TENANT_ID=<tenant uuid> \
 *   node scripts/restore-table-rows.mjs --file <dump> [--apply]
 *
 * Without --apply the dump is verified and applied in a transaction that is
 * rolled back, so the report is exactly what --apply would write; with it the
 * rows are written in one transaction. ATLAS_RESTORE_DATABASE_URL names a
 * role with SELECT and INSERT on the four row-store tables, UPDATE on
 * table_stores, and SELECT on documents and subjects: `atlas_runtime`
 * (infra/azure/sql/20-runtime-grants.sql) holds exactly what it needs;
 * ATLAS_RESTORE_DATABASE_TLS is verify (default) or disable,
 * ATLAS_RESTORE_DATABASE_CA a CA file.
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
 * and no insert ignores a clash, so any race aborts the whole transaction.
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
  const done = { stores: 0, rows: 0, links: 0, changes: 0 };
  const skipped = [];
  const documents = [];
  const rowsOf = new Map();
  const take = new Set();
  const seen = new Set();
  const rows = [],
    links = [],
    changes = [];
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
      checkStoreLine(o);
      // A store comes once in a dump; a second line for it is a damaged dump.
      if (seen.has(o.id)) throw dumpInvalid();
      seen.add(o.id);
      if (documentIds && !documentIds.has(o.documentId)) return;
      const doc = await tx.query(
        "SELECT 1 FROM public.documents d JOIN public.subjects s ON s.id = d.owner_id WHERE d.id = $1::uuid AND s.tenant_id = $2::uuid AND d.kind = 'table' AND d.deleted_at IS NULL",
        [o.documentId, tenantId],
      );
      const existing = doc.rowCount
        ? (
            await tx.query(
              "SELECT id, tenant_id, document_id, row_count::text, change_seq::text FROM public.table_stores WHERE document_id = $1::uuid OR id = $2::uuid ORDER BY id FOR UPDATE",
              [o.documentId, o.id],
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
          "UPDATE public.table_stores SET change_seq=$4::bigint, row_count=$5::bigint, bytes=$6::bigint, tail=$7::numeric WHERE id=$1::uuid AND tenant_id=$2::uuid AND document_id=$3::uuid AND change_seq=0 AND row_count=0",
          [
            o.id,
            tenantId,
            o.documentId,
            o.changeSeq,
            o.rowCount,
            o.bytes,
            o.tail,
          ],
        );
        if (filled.rowCount !== 1) reason = "store-in-use";
      } else if (!reason)
        await tx.query(
          "INSERT INTO public.table_stores(id, tenant_id, document_id, change_seq, row_count, bytes, tail, created_at) VALUES ($1::uuid,$2::uuid,$3::uuid,$4::bigint,$5::bigint,$6::bigint,$7::numeric,$8::timestamptz)",
          [
            o.id,
            tenantId,
            o.documentId,
            o.changeSeq,
            o.rowCount,
            o.bytes,
            o.tail,
            o.createdAt,
          ],
        );
      const entry = { documentId: o.documentId, storeId: o.id, rows: 0 };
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
    }
  });
  await flush(tx, INSERT_ROWS, rows);
  await flush(tx, INSERT_LINKS, links);
  await flush(tx, INSERT_CHANGES, changes);
  // Every store written holds what its counters say (rows, changes, tail and
  // bytes, counted as the row store counts them): its limits are checked
  // against them, and a low byte count would refuse a later delete. A dump
  // that disagrees writes nothing.
  if (take.size) {
    const wrong = await tx.query(
      "SELECT s.id FROM public.table_stores s WHERE s.id = ANY($1::uuid[]) AND (s.row_count <> (SELECT count(*) FROM public.table_rows r WHERE r.store_id = s.id) OR s.change_seq < (SELECT COALESCE(max(c.seq), 0) FROM public.table_row_changes c WHERE c.store_id = s.id) OR s.tail < (SELECT COALESCE(max(r.position), 0) FROM public.table_rows r WHERE r.store_id = s.id) OR s.bytes <> (SELECT COALESCE(sum(octet_length(r.cells::text)), 0) FROM public.table_rows r WHERE r.store_id = s.id)) LIMIT 1",
      [[...take]],
    );
    if (wrong.rowCount) throw dumpInvalid();
  }
  return { restored: done, skipped, documents };
}

const COUNTER = /^\d{1,19}$/;
const DECIMAL = /^-?\d+(\.\d+)?$/;
const dumpInvalid = () =>
  new CliError(
    "table-rows-dump-invalid",
    "The dump does not agree with itself; nothing was written.",
  );
/** A store line's values, checked before any of them reaches a statement. */
function checkStoreLine(o) {
  if (
    !UUID.test(o.id ?? "") ||
    !UUID.test(o.documentId ?? "") ||
    ![o.changeSeq, o.rowCount, o.bytes].every(
      (v) => typeof v === "string" && COUNTER.test(v),
    ) ||
    typeof o.tail !== "string" ||
    !DECIMAL.test(o.tail) ||
    typeof o.createdAt !== "string"
  )
    throw dumpInvalid();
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

export async function runTableRowsRestore({
  argv,
  env,
  cwd = process.cwd(),
  deps = {},
}) {
  const args = parseRestoreArgs(argv);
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
  const file = resolve(cwd, args.file);
  // The whole dump is read and checked before the database is touched.
  const verified = await verifyDumpFile(file);
  if (verified.header.tenantId !== tenantId)
    throw new CliError(
      "table-rows-dump-tenant-mismatch",
      "The dump belongs to another installation.",
    );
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
  try {
    await client.query("BEGIN");
    const report = await applyTableRowsDump(client, {
      lines: dumpFileLines(file),
      tenantId,
    });
    await client.query(args.apply ? "COMMIT" : "ROLLBACK");
    return { tableRowsRestore: args.apply ? "applied" : "preview", ...report };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    console.log(
      JSON.stringify(
        await runTableRowsRestore({
          argv: process.argv.slice(2),
          env: process.env,
        }),
      ),
    );
  } catch (error) {
    const code =
      typeof error?.code === "string" ? error.code : "restore-failed";
    console.error(
      JSON.stringify({
        tableRowsRestore: "failed",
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
