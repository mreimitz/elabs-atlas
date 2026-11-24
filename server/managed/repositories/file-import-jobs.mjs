import { StoreError } from "../store-errors.mjs";

/**
 * File import jobs (migration 101, DG-388 milestone 5): an import started over MCP
 * (`file_import`), read by the person who started it (`file_import_status`). The job service
 * (file-import-jobs.mjs) decides who may start and read; this module stores the row. A job is
 * running while its process renews the lease; the outcome is written once, and every write
 * below is conditional on the job still running, so a late writer changes nothing.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FINGERPRINT = /^sha256:[0-9a-f]{64}$/;
// eslint-disable-next-line no-control-regex
const NAME_REFUSED = /[/\\\u0000-\u001f\u007f]/;
const COLUMNS =
  "id,created_by,folder_id,file_name,fingerprint,state,lease_until,document_id,revision_id,result,error,created_at,finished_at";

const bad = () => {
  throw new StoreError("invalid-input");
};
const uuid = (value) =>
  typeof value === "string" && UUID.test(value) ? value : bad();
const instant = (value) =>
  typeof value === "string" && Number.isFinite(Date.parse(value))
    ? value
    : bad();
const object = (value) =>
  value && typeof value === "object" && !Array.isArray(value)
    ? JSON.stringify(value)
    : bad();
const fileName = (value) =>
  typeof value === "string" &&
  value.length >= 1 &&
  value.length <= 255 &&
  value === value.trim() &&
  !NAME_REFUSED.test(value)
    ? value
    : bad();
const iso = (value) =>
  value === null || value === undefined ? null : new Date(value).toISOString();

function job(row) {
  return row
    ? Object.freeze({
        id: row.id,
        createdBy: row.created_by,
        folderId: row.folder_id,
        fileName: row.file_name,
        fingerprint: row.fingerprint,
        state: row.state,
        leaseUntil: iso(row.lease_until),
        documentId: row.document_id,
        revisionId: row.revision_id,
        result: row.result,
        error: row.error,
        createdAt: iso(row.created_at),
        finishedAt: iso(row.finished_at),
      })
    : null;
}

export function fileImportJobRepositories(tx) {
  async function get({ id, createdBy }) {
    uuid(id);
    uuid(createdBy);
    return job(
      (
        await tx.query(
          `SELECT ${COLUMNS} FROM file_import_jobs WHERE id=$1 AND created_by=$2`,
          [id, createdBy],
        )
      ).rows[0],
    );
  }
  return {
    fileImportJobs: Object.freeze({
      /**
       * A running job with lease `leaseUntil`; null when the person already has a job under
       * `idempotencyKey` (read it with `byKey`).
       */
      async create(input) {
        tx.write();
        const { id, createdBy, folderId, idempotencyKey, fingerprint } = input;
        for (const value of [id, createdBy, folderId, idempotencyKey])
          uuid(value);
        if (typeof fingerprint !== "string" || !FINGERPRINT.test(fingerprint))
          bad();
        const row = (
          await tx.query(
            "INSERT INTO file_import_jobs(id,created_by,folder_id,file_name,idempotency_key,fingerprint,state,lease_until) VALUES($1,$2,$3,$4,$5,$6,'running',$7) ON CONFLICT (created_by,idempotency_key) DO NOTHING RETURNING id",
            [
              id,
              createdBy,
              folderId,
              fileName(input.fileName),
              idempotencyKey,
              fingerprint,
              instant(input.leaseUntil),
            ],
          )
        ).rows[0];
        return row ? get({ id, createdBy }) : null;
      },
      /** The person's job under `idempotencyKey`, or null. */
      async byKey({ createdBy, idempotencyKey }) {
        uuid(createdBy);
        uuid(idempotencyKey);
        return job(
          (
            await tx.query(
              `SELECT ${COLUMNS} FROM file_import_jobs WHERE created_by=$1 AND idempotency_key=$2`,
              [createdBy, idempotencyKey],
            )
          ).rows[0],
        );
      },
      /** The job `id` when `createdBy` started it, else null. */
      get,
      /** How many of the person's jobs run with a lease after `now`. */
      async countRunning({ createdBy, now }) {
        uuid(createdBy);
        return (
          await tx.query(
            "SELECT count(*)::int AS n FROM file_import_jobs WHERE created_by=$1 AND state='running' AND lease_until>$2",
            [createdBy, instant(now)],
          )
        ).rows[0].n;
      },
      /** Renews a running job's lease; false once it is no longer running. */
      async renew({ id, leaseUntil }) {
        tx.write();
        uuid(id);
        const result = await tx.query(
          "UPDATE file_import_jobs SET lease_until=$2 WHERE id=$1 AND state='running'",
          [id, instant(leaseUntil)],
        );
        return result.rowCount === 1;
      },
      /**
       * Writes a running job's outcome: done with `documentId`, `revisionId` and `result`, or
       * failed with `error`. False when it no longer runs (an earlier outcome stands).
       */
      async finish({ id, documentId, revisionId, result, error, finishedAt }) {
        tx.write();
        uuid(id);
        const done = error === undefined;
        if (done) {
          uuid(documentId);
          uuid(revisionId);
        }
        const outcome = await tx.query(
          "UPDATE file_import_jobs SET state=$2, document_id=$3, revision_id=$4, result=$5, error=$6, finished_at=$7 WHERE id=$1 AND state='running'",
          [
            id,
            done ? "done" : "failed",
            done ? documentId : null,
            done ? revisionId : null,
            done ? object(result) : null,
            done ? null : object(error),
            instant(finishedAt),
          ],
        );
        return outcome.rowCount === 1;
      },
      /**
       * Fails a running job whose lease ended before `now` with `error` (its process is gone).
       * False when the job is finished or its lease still runs.
       */
      async expire({ id, now, error }) {
        tx.write();
        uuid(id);
        const outcome = await tx.query(
          "UPDATE file_import_jobs SET state='failed', error=$2, finished_at=$3 WHERE id=$1 AND state='running' AND lease_until<$3",
          [id, object(error), instant(now)],
        );
        return outcome.rowCount === 1;
      },
      /** Deletes every job created before `before`; the number deleted. */
      async purge({ before }) {
        tx.write();
        return (
          await tx.query("DELETE FROM file_import_jobs WHERE created_at<$1", [
            instant(before),
          ])
        ).rowCount;
      },
    }),
  };
}
