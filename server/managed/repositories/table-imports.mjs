import { StoreError } from "../store-errors.mjs";

/**
 * DG-592: Excel and CSV imports (migrations 182 and 186) and the parts of their files. The import services
 * (table-import-services.mjs) decide who may start, send, read and stop; this module stores the
 * rows. Every read names the person who sent the file, so nobody else's import is ever found,
 * and an expired one is not found either. The writes of a server process that works a file out
 * hold only while the import is `planning` or `committing` and its lease is not over: after a stop, or
 * once it counts as lost, they change nothing and say so.
 *
 * A file may be hundreds of megabytes, so no request deletes one whole. A stop only ends the time
 * of an import (`retire`): from then on nobody finds it. A failed one keeps its error and gives up its
 * file, and so does one whose workbook is made. `removeGone` deletes these files, and the rows an
 * unfinished import left waiting, bit by bit, each call a small transaction of its own.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HASH = /^sha256:[0-9a-f]{64}$/;
// eslint-disable-next-line no-control-regex
const NAME_REFUSED = /[/\\\u0000-\u001f\u007f-\u009f]/;
const STAGES = Object.freeze(["reading", "comparing"]);
/** One starts counting what is stored and running only when the one before has written its row. */
const START_LOCK =
  "SELECT pg_advisory_xact_lock(hashtextextended('atlas.table-imports',0))";
const FACTS =
  "id,created_by,folder_id,file_name,byte_size,received_bytes,fingerprint,state,lease_until,stage,rows_read,rows_compared,error,created_at,expires_at,finished_at,commit_key,commit_fingerprint,rows_written,result";

const bad = () => {
  throw new StoreError("invalid-input");
};
const uuid = (value) =>
  typeof value === "string" && UUID.test(value) ? value : bad();
const hash = (value) =>
  typeof value === "string" && HASH.test(value) ? value : bad();
const instant = (value) =>
  typeof value === "string" && Number.isFinite(Date.parse(value))
    ? value
    : bad();
const count = (value, least = 0) =>
  Number.isSafeInteger(value) && value >= least ? value : bad();
const object = (value) =>
  value && typeof value === "object" && !Array.isArray(value)
    ? JSON.stringify(value)
    : bad();
const iso = (value) =>
  value === null || value === undefined ? null : new Date(value).toISOString();

/** Whether `value` is a name a file may be stored under. */
export const isFileName = (value) =>
  typeof value === "string" &&
  value.length >= 1 &&
  value.length <= 255 &&
  value === value.trim() &&
  value.isWellFormed() &&
  !NAME_REFUSED.test(value);

function facts(row) {
  return row
    ? Object.freeze({
        id: row.id,
        createdBy: row.created_by,
        folderId: row.folder_id,
        fileName: row.file_name,
        byteSize: Number(row.byte_size),
        receivedBytes: Number(row.received_bytes),
        fingerprint: row.fingerprint,
        state: row.state,
        leaseUntil: iso(row.lease_until),
        stage: row.stage,
        rowsRead: Number(row.rows_read),
        rowsCompared: Number(row.rows_compared),
        error: row.error,
        commitKey: row.commit_key,
        commitFingerprint: row.commit_fingerprint,
        rowsWritten: Number(row.rows_written),
        result: row.result,
        createdAt: iso(row.created_at),
        expiresAt: iso(row.expires_at),
        finishedAt: iso(row.finished_at),
      })
    : null;
}

export function tableImportRepositories(tx) {
  const one = async (sql, values) => (await tx.query(sql, values)).rows[0];
  const changed = async (sql, values) =>
    (await tx.query(sql, values)).rowCount === 1;
  return {
    tableImports: Object.freeze({
      /** Held until the end of the transaction: starts and finishes are counted one by one. */
      async lockStarts() {
        tx.write();
        await tx.query(START_LOCK);
      },
      /** The person's import, without its plan; null when there is none or it has expired. */
      async get({ id, createdBy, now }) {
        return facts(
          await one(
            `SELECT ${FACTS} FROM table_imports WHERE id=$1 AND created_by=$2 AND expires_at>$3`,
            [uuid(id), uuid(createdBy), instant(now)],
          ),
        );
      },
      /** As `get`, and nobody else changes it before this transaction ends. */
      async lock({ id, createdBy, now }) {
        tx.write();
        return facts(
          await one(
            `SELECT ${FACTS} FROM table_imports WHERE id=$1 AND created_by=$2 AND expires_at>$3 FOR UPDATE`,
            [uuid(id), uuid(createdBy), instant(now)],
          ),
        );
      },
      /** The plan of a `ready` import, else null. */
      async plan({ id, createdBy, now }) {
        return (
          (
            await one(
              "SELECT plan FROM table_imports WHERE id=$1 AND created_by=$2 AND expires_at>$3",
              [uuid(id), uuid(createdBy), instant(now)],
            )
          )?.plan ?? null
        );
      },
      async byKey({ createdBy, idempotencyKey, now }) {
        return facts(
          await one(
            `SELECT ${FACTS} FROM table_imports WHERE created_by=$1 AND idempotency_key=$2 AND expires_at>$3`,
            [uuid(createdBy), uuid(idempotencyKey), instant(now)],
          ),
        );
      },
      async create(input) {
        tx.write();
        if (!isFileName(input.fileName)) bad();
        return facts(
          await one(
            `INSERT INTO table_imports(id,created_by,folder_id,file_name,byte_size,idempotency_key,fingerprint,state,created_at,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,'uploading',$8,$9) RETURNING ${FACTS}`,
            [
              uuid(input.id),
              uuid(input.createdBy),
              uuid(input.folderId),
              input.fileName,
              count(input.byteSize, 1),
              uuid(input.idempotencyKey),
              hash(input.fingerprint),
              instant(input.createdAt),
              instant(input.expiresAt),
            ],
          ),
        );
      },
      /**
       * What stands against the limits: `unfinished`, how many of the person's imports are still
       * arriving or being worked out, and `newest` of them (`{ id, folderId }` or null);
       * `bytes`, the file sizes the person's imports hold, and `allBytes`, everybody's. An
       * expired, stopped, failed or done import holds nothing for its person; as long as its parts
       * are still to be deleted, `allBytes` counts them, except for the person who asks.
       * `stored` counts theirs too: everything there is, for the ceiling that holds for all.
       */
      async usage({ createdBy, now }) {
        const unfinished = (
          await tx.query(
            "SELECT id,folder_id FROM table_imports WHERE created_by=$1 AND expires_at>$2 AND (state='uploading' OR (state IN ('planning','committing') AND lease_until>$2)) ORDER BY created_at DESC,id",
            [uuid(createdBy), instant(now)],
          )
        ).rows;
        const sums = await one(
          "SELECT coalesce(sum(byte_size),0) AS everybody, coalesce(sum(byte_size) FILTER (WHERE created_by=$1),0) AS own FROM table_imports WHERE state NOT IN ('failed','done') AND expires_at>$2",
          [createdBy, now],
        );
        const left = await one(
          "SELECT coalesce(sum(octet_length(p.bytes)),0) AS everybody, coalesce(sum(octet_length(p.bytes)) FILTER (WHERE i.created_by<>$1),0) AS others FROM table_import_parts p JOIN table_imports i ON i.id=p.import_id WHERE i.state IN ('failed','done') OR i.expires_at<=$2",
          [createdBy, now],
        );
        return {
          unfinished: unfinished.length,
          newest: unfinished[0]
            ? { id: unfinished[0].id, folderId: unfinished[0].folder_id }
            : null,
          bytes: Number(sums.own),
          allBytes: Number(sums.everybody) + Number(left.others),
          stored: Number(sums.everybody) + Number(left.everybody),
        };
      },
      /**
       * How many files are being worked out now, everybody's. A stopped one counts until its
       * lease is over: the thread of another server process may still be at work.
       */
      async countPlanning({ now }) {
        return (
          await one(
            "SELECT count(*)::int AS n FROM table_imports WHERE state IN ('planning','committing') AND lease_until>$1",
            [instant(now)],
          )
        ).n;
      },
      async partHash({ id, number }) {
        return (
          (
            await one(
              "SELECT content_hash FROM table_import_parts WHERE import_id=$1 AND number=$2",
              [uuid(id), count(number, 1)],
            )
          )?.content_hash ?? null
        );
      },
      /** Stores one part of an import that `lock` holds; what the import has received after it. */
      async addPart({ id, number, contentHash, bytes, expiresAt }) {
        tx.write();
        if (!(bytes instanceof Uint8Array) || !bytes.length) bad();
        await tx.query(
          "INSERT INTO table_import_parts(import_id,number,content_hash,bytes) VALUES($1,$2,$3,$4)",
          [
            uuid(id),
            count(number, 1),
            hash(contentHash),
            Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength),
          ],
        );
        return facts(
          await one(
            `UPDATE table_imports SET received_bytes=received_bytes+$2, expires_at=$3 WHERE id=$1 AND state='uploading' RETURNING ${FACTS}`,
            [id, bytes.length, instant(expiresAt)],
          ),
        );
      },
      /** The parts there are: their numbers, in order, and their bytes together. */
      async parts({ id }) {
        const row = await one(
          "SELECT coalesce(array_agg(number ORDER BY number),'{}') AS numbers, coalesce(sum(octet_length(bytes)),0) AS bytes FROM table_import_parts WHERE import_id=$1",
          [uuid(id)],
        );
        return { numbers: row.numbers.map(Number), bytes: Number(row.bytes) };
      },
      /** One part's bytes for its sender, or null; of a stopped, failed or done import none. */
      async part({ id, createdBy, number, now }) {
        return (
          (
            await one(
              "SELECT p.bytes FROM table_import_parts p JOIN table_imports i ON i.id=p.import_id WHERE i.id=$1 AND i.created_by=$2 AND p.number=$3 AND i.state NOT IN ('failed','done') AND i.expires_at>$4",
              [uuid(id), uuid(createdBy), count(number, 1), instant(now)],
            )
          )?.bytes ?? null
        );
      },
      async beginPlanning({ id, leaseUntil, expiresAt }) {
        tx.write();
        return facts(
          await one(
            `UPDATE table_imports SET state='planning', stage='reading', lease_until=$2, expires_at=$3 WHERE id=$1 AND state='uploading' RETURNING ${FACTS}`,
            [uuid(id), instant(leaseUntil), instant(expiresAt)],
          ),
        );
      },
      /**
       * Renews the lease and writes how far it is; false once it is no longer worked out. A
       * lease that is over is not renewed: the import may already read as interrupted.
       */
      async progress({ id, stage, rowsRead, rowsCompared, now, leaseUntil }) {
        tx.write();
        if (!STAGES.includes(stage)) bad();
        return changed(
          "UPDATE table_imports SET stage=$2, rows_read=$3, rows_compared=$4, lease_until=$5 WHERE id=$1 AND state='planning' AND lease_until>$6 AND expires_at>$6",
          [
            uuid(id),
            stage,
            count(rowsRead),
            count(rowsCompared),
            instant(leaseUntil),
            instant(now),
          ],
        );
      },
      /** `plan` or `error`, once, while the lease holds; false when it changed nothing. */
      async finish({ id, plan, error, finishedAt, expiresAt }) {
        tx.write();
        const ready = error === undefined;
        return changed(
          "UPDATE table_imports SET state=$2, plan=$3, error=$4, lease_until=NULL, stage=NULL, finished_at=$5, expires_at=$6 WHERE id=$1 AND state='planning' AND lease_until>$5 AND expires_at>$5",
          [
            uuid(id),
            ready ? "ready" : "failed",
            ready ? object(plan) : null,
            ready ? null : object(error),
            instant(finishedAt),
            instant(expiresAt),
          ],
        );
      },
      /** The person's choices, once: a server process makes the workbook from here on. */
      async beginCommit({ id, key, fingerprint, leaseUntil, expiresAt }) {
        tx.write();
        return facts(
          await one(
            `UPDATE table_imports SET commit_key=$2, commit_fingerprint=$3, lease_until=$4, expires_at=$5, state='committing', stage='writing' WHERE id=$1 AND state='ready' RETURNING ${FACTS}`,
            [
              uuid(id),
              uuid(key),
              hash(fingerprint),
              instant(leaseUntil),
              instant(expiresAt),
            ],
          ),
        );
      },
      /**
       * `rows` more are written in this transaction: renews the lease and the import's time.
       * False, and the transaction must write nothing, once the import was stopped or its
       * lease is over.
       */
      async writing({ id, rows, now, leaseUntil, expiresAt }) {
        tx.write();
        return changed(
          "UPDATE table_imports SET rows_written=rows_written+$2, lease_until=$3, expires_at=$4 WHERE id=$1 AND state='committing' AND lease_until>$5 AND expires_at>$5",
          [
            uuid(id),
            count(rows),
            instant(leaseUntil),
            instant(expiresAt),
            instant(now),
          ],
        );
      },
      /** The workbook is made: the plan and the file's name go, `result` stays. */
      async done({ id, result, finishedAt, expiresAt }) {
        tx.write();
        return changed(
          "UPDATE table_imports SET result=$2, plan=NULL, file_name=NULL, lease_until=NULL, stage=NULL, finished_at=$3, expires_at=$4, state='done' WHERE id=$1 AND state='committing' AND lease_until>$3 AND expires_at>$3",
          [uuid(id), object(result), instant(finishedAt), instant(expiresAt)],
        );
      },
      /** The workbook could not be made; while the lease holds. Its rows go in the clean-up. */
      async giveUp({ id, error, finishedAt, expiresAt }) {
        tx.write();
        return changed(
          "UPDATE table_imports SET state='failed', error=$2, plan=NULL, lease_until=NULL, stage=NULL, finished_at=$3, expires_at=$4 WHERE id=$1 AND state='committing' AND lease_until>$3 AND expires_at>$3",
          [uuid(id), object(error), instant(finishedAt), instant(expiresAt)],
        );
      },
      /** Whether anybody's row was erased in the workspace after `at`. */
      async erasedSince({ tenantId, at }) {
        return (
          await one(
            "SELECT EXISTS (SELECT 1 FROM table_erasures WHERE tenant_id=$1 AND at>$2) AS erased",
            [uuid(tenantId), instant(at)],
          )
        ).erased;
      },
      /** Of an import worked on whose lease is over: failed with `error`. */
      async interrupt({ id, error, now, expiresAt }) {
        tx.write();
        return changed(
          "UPDATE table_imports SET state='failed', error=$2, plan=NULL, lease_until=NULL, stage=NULL, finished_at=$3, expires_at=$4 WHERE id=$1 AND state IN ('planning','committing') AND lease_until<=$3",
          [uuid(id), object(error), instant(now), instant(expiresAt)],
        );
      },
      /**
       * Ends the time of the person's import, whatever its state: nobody finds it from here on,
       * its key is free, and `removeGone` deletes it. Its time ends at its very beginning, so
       * it is over by every server's clock. False when it is not there.
       */
      async retire({ id, createdBy }) {
        tx.write();
        return changed(
          "UPDATE table_imports SET expires_at=created_at, idempotency_key=NULL WHERE id=$1 AND created_by=$2",
          [uuid(id), uuid(createdBy)],
        );
      },
      /**
       * Ends the lease of the person's stopped or expired import, once nothing works on it any
       * more: the next file need not wait for it, and `removeGone` may delete it. True when
       * there was such a lease.
       */
      async release({ id, createdBy, now }) {
        tx.write();
        return changed(
          "UPDATE table_imports SET lease_until=created_at WHERE id=$1 AND created_by=$2 AND state IN ('planning','committing') AND expires_at<=$3 AND lease_until>created_at",
          [uuid(id), uuid(createdBy), instant(now)],
        );
      },
      /** Takes the key from the person's own expired import, for the next one under it. */
      async freeKey({ createdBy, idempotencyKey, now }) {
        tx.write();
        await tx.query(
          "UPDATE table_imports SET idempotency_key=NULL WHERE created_by=$1 AND idempotency_key=$2 AND expires_at<=$3",
          [uuid(createdBy), uuid(idempotencyKey), instant(now)],
        );
      },
      /**
       * One step of the clean-up: the import that expired first, or a failed or done one that
       * still has its file or waiting rows. It loses up to `rows` of the entries of its waiting
       * rows; once fewer are left, they and their stores are gone, and up to `parts` of its
       * parts go; an expired one goes itself with its last ones. A store that belongs to a table
       * is never touched (`drop_import_rows`, migration 186). Answers
       * `{ rows, parts, removed }`, or null when there is none left. Every step that is
       * committed counts, however the next one ends.
       *
       * An expired import that stays for the next step is retired: somebody who waits for its
       * row with an earlier time then finds nothing, and never goes on with half a file. One
       * whose lease still runs is left alone, so that it counts as worked out. `except` are
       * imports to pass over, and `onFound` hears which one this step is about, also when the
       * step then fails. It goes by what is stored alone, so it also takes what an earlier
       * process or an earlier release left.
       */
      async removeGone({ now, parts, rows, except = [], onFound = () => {} }) {
        tx.write();
        const gone = await one(
          "SELECT i.id, i.expires_at<=$1 AS over FROM table_imports i WHERE ((i.expires_at<=$1 AND (i.state NOT IN ('planning','committing') OR i.lease_until<=$1)) OR (i.state IN ('failed','done') AND (EXISTS (SELECT 1 FROM table_import_parts p WHERE p.import_id=i.id) OR EXISTS (SELECT 1 FROM table_stores st WHERE st.import_id=i.id)))) AND i.id<>ALL($2::uuid[]) ORDER BY i.expires_at,i.id LIMIT 1 FOR UPDATE OF i SKIP LOCKED",
          [instant(now), except.map(uuid)],
        );
        if (!gone) return null;
        onFound(gone.id);
        const waiting = (
          await one("SELECT drop_import_rows($1,$2) AS n", [
            gone.id,
            count(rows, 1),
          ])
        ).n;
        const deleted =
          waiting < rows
            ? (
                await tx.query(
                  "DELETE FROM table_import_parts WHERE import_id=$1 AND number IN (SELECT number FROM table_import_parts WHERE import_id=$1 ORDER BY number LIMIT $2)",
                  [gone.id, count(parts, 1)],
                )
              ).rowCount
            : 0;
        const removed = gone.over && waiting < rows && deleted < parts;
        if (removed)
          await tx.query("DELETE FROM table_imports WHERE id=$1", [gone.id]);
        else if (gone.over)
          await tx.query(
            "UPDATE table_imports SET expires_at=created_at, idempotency_key=NULL WHERE id=$1",
            [gone.id],
          );
        return { rows: waiting, parts: deleted, removed };
      },
    }),
  };
}
