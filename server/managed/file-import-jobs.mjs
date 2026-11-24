import { createHash, randomUUID } from "node:crypto";
import { StoreError, withLimitReason } from "./store-errors.mjs";
import { closedInput, requireUuid } from "./facts.mjs";

/**
 * DG-388 milestone 5 (owner decision 2026-11-24): a file import started over MCP runs as a
 * job, so an assistant is not held for the conversion. `start` answers a job id at once;
 * `status` answers running, done (the new draft and its report) or failed (a public error).
 *
 * - `start({ actor, folderId, fileName, source, idempotencyKey })`: `source` is
 *   `{ kind: "data", bytes }` or `{ kind: "url", url }`. Before any job exists: the file type
 *   by the name's extension (415), the size of bytes sent (413), the address's text rules
 *   (`checkAddress`, the downloader's `disallowed`), a deployment without a usable convert
 *   service (`unavailable()`, the availability read's answer: 503 `convert-unavailable`, not
 *   retryable), and the folder visible and open to document creation (`authorize`: 404, 403).
 *   Then, in one transaction: an earlier job of the
 *   person under the same key is answered again (a different import under that key is
 *   `conflict`), jobs older than `retentionMs` are deleted, more than `maxRunning` running
 *   jobs of the person are 429 `capacity-exceeded`, and a running job is stored with a lease.
 *   The import itself (the download, `importFile`, the outcome) runs after the answer, in this
 *   process, renewing the lease every `renewMs`.
 * - `status({ actor, jobId })`: the person's own job only (anyone else's, and an unknown id,
 *   is `not-found`). A running job whose lease ended belonged to a process that is gone (a
 *   restart, a crash, another replica's): it is written failed `interrupted` and answered so.
 *
 * Two starts by one person at the same instant may both pass the running cap: the cap
 * protects the convert service from one person's loop, not from a race of two requests.
 */

export const FILE_IMPORT_JOB_LIMITS = Object.freeze({
  /** How long a job counts as running without its process renewing it. */
  leaseMs: 90_000,
  renewMs: 30_000,
  /** Running jobs per person. */
  maxRunning: 3,
  /** Jobs are deleted this long after they started. */
  retentionMs: 7 * 24 * 60 * 60 * 1000,
});

/**
 * The download of `file_import`'s url (image-fetch.mjs built with these): the four imported
 * types, and `application/octet-stream`, which many file hosts answer for a PDF or Office file
 * (the convert client checks the bytes' signature); the import's 16 MiB; a slower deadline
 * than a picture's; its own, smaller per-person bucket and process cap.
 */
export const FILE_FETCH_TYPES = Object.freeze([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/octet-stream",
]);
export const FILE_FETCH_LIMITS = Object.freeze({
  timeoutMs: 30_000,
  maxBytes: 16 * 1024 * 1024,
  maxRedirects: 3,
  rateCapacity: 5,
  rateRefillPerMinute: 5,
  maxInFlight: 2,
});

/** The failure of a job its process did not finish. */
export const INTERRUPTED = Object.freeze({
  status: 503,
  code: "interrupted",
  message:
    "The import stopped before it finished (the server restarted). Start it again with a new idempotencyKey.",
  retryable: true,
});

const iso = (ms) => new Date(ms).toISOString();

function refusal(status, code, message) {
  const failure = new StoreError("invalid-upload");
  failure.upload = { status, code, message };
  return failure;
}

/** The answer for a job: what an assistant may read of it. */
export function jobView(job) {
  return {
    jobId: job.id,
    state: job.state,
    folderId: job.folderId,
    fileName: job.fileName,
    startedAt: job.createdAt,
    ...(job.finishedAt ? { finishedAt: job.finishedAt } : {}),
    ...(job.state === "done"
      ? {
          documentId: job.documentId,
          revisionId: job.revisionId,
          title: job.result.title,
          report: job.result.report,
        }
      : {}),
    ...(job.state === "failed" ? { error: job.error } : {}),
  };
}

/**
 * - `context`: the file import services' service context (`store`, `authenticate`, `clock`).
 * - `authorize`, `importFile`, `fileImportType`, `maxBytes`: the file import services'.
 * - `unavailable()`: undefined when the convert service is usable, else the error its
 *   conversion would throw (the convert client's `convertSetupError`).
 * - `fetchFile`: the guarded downloader of files (image-fetch.mjs built with the import's
 *   types): `{ fetchImage, checkAddress }`; without one, a start by address is refused.
 * - `describeFailure(error)`: `{ status, code, message, retryable }` of a failed import.
 * - `timers`, `limits`: test seams.
 */
export function createFileImportJobs({
  context: c,
  authorize,
  importFile,
  fileImportType,
  maxBytes,
  unavailable,
  fetchFile,
  describeFailure,
  timers = { setInterval, clearInterval },
  limits = {},
}) {
  if (
    typeof c?.store?.transaction !== "function" ||
    typeof authorize !== "function" ||
    typeof importFile !== "function" ||
    typeof fileImportType !== "function" ||
    typeof unavailable !== "function" ||
    typeof describeFailure !== "function" ||
    !Number.isSafeInteger(maxBytes)
  )
    throw new Error("File import jobs require the file import services.");
  const config = { ...FILE_IMPORT_JOB_LIMITS, ...limits };
  const running = new Set();

  function fingerprintOf({ folderId, fileName, source }) {
    const what =
      source.kind === "data"
        ? {
            sha256: createHash("sha256").update(source.bytes).digest("hex"),
          }
        : { url: source.url };
    return `sha256:${createHash("sha256")
      .update(JSON.stringify({ version: 1, folderId, fileName, source: what }))
      .digest("hex")}`;
  }

  // The job's own writes (its lease, its outcome) are the person's, like the start that stored
  // it: each passes the gate as that person, so once they lose access the job writes nothing
  // more for them (the revocation window). The lease then runs out and the job reads
  // interrupted.
  async function finish(id, actor, outcome) {
    try {
      await c.store.transaction(async (tx) => {
        const state = await c.authenticate(tx, actor);
        return tx.fileImportJobs.finish({
          id,
          ...outcome,
          finishedAt: iso(state.now),
        });
      });
    } catch {
      // The outcome could not be written (or the person has lost access): the lease runs out
      // and a status read reports the job interrupted.
    }
  }

  async function run(job, actor, source) {
    const renew = timers.setInterval(() => {
      c.store
        .transaction(async (tx) => {
          const state = await c.authenticate(tx, actor);
          return tx.fileImportJobs.renew({
            id: job.id,
            leaseUntil: iso(state.now + config.leaseMs),
          });
        })
        .catch(() => {});
    }, config.renewMs);
    renew?.unref?.();
    let outcome;
    try {
      let bytes = source.bytes;
      if (source.kind === "url")
        ({ bytes } = await fetchFile.fetchImage({
          actor,
          url: source.url,
          maxBytes,
        }));
      const value = await importFile({
        actor,
        folderId: job.folderId,
        fileName: job.fileName,
        bytes,
        requestId: randomUUID(),
      });
      outcome = {
        documentId: value.documentId,
        revisionId: value.revisionId,
        result: { title: value.title, report: value.report },
      };
    } catch (error) {
      outcome = { error: describeFailure(error) };
    } finally {
      timers.clearInterval(renew);
    }
    await finish(job.id, actor, outcome);
  }

  async function start(input) {
    closedInput(input, [
      "actor",
      "folderId",
      "fileName",
      "source",
      "idempotencyKey",
    ]);
    const { actor, folderId, fileName, source, idempotencyKey } = input;
    requireUuid(folderId);
    requireUuid(idempotencyKey);
    if (typeof fileName !== "string" || !fileName.length)
      throw new StoreError("invalid-input");
    if (!fileImportType(fileName))
      throw refusal(
        415,
        "unsupported-media-type",
        "Atlas imports PDF, Word, PowerPoint and Excel files.",
      );
    if (source?.kind === "data") {
      if (!(source.bytes instanceof Uint8Array) || !source.bytes.length)
        throw new StoreError("invalid-input");
      if (source.bytes.length > maxBytes)
        throw refusal(
          413,
          "request-too-large",
          "Atlas imports files of at most 16 MiB.",
        );
    } else if (source?.kind === "url") {
      if (typeof fetchFile?.fetchImage !== "function")
        throw new StoreError("invalid-input");
      fetchFile.checkAddress(source.url);
    } else throw new StoreError("invalid-input");
    const fingerprint = fingerprintOf({ folderId, fileName, source });
    const setup = unavailable();
    if (setup) throw setup;
    await authorize({ actor, folderId });
    const outcome = await c.store.transaction(async (tx) => {
      const state = await c.authenticate(tx, actor);
      const key = { createdBy: actor.id, idempotencyKey };
      const earlier = await tx.fileImportJobs.byKey(key);
      if (earlier) return { earlier };
      await tx.fileImportJobs.purge({
        before: iso(state.now - config.retentionMs),
      });
      const busy = await tx.fileImportJobs.countRunning({
        createdBy: actor.id,
        now: iso(state.now),
      });
      // A stored limit, not a read budget: a tool answers it as limit-reached.
      if (busy >= config.maxRunning)
        throw withLimitReason(
          refusal(
            429,
            "capacity-exceeded",
            `You have ${config.maxRunning} file imports running. Wait until one has finished (file_import_status), then start again.`,
          ),
          "file-imports-running",
        );
      const created = await tx.fileImportJobs.create({
        id: randomUUID(),
        ...key,
        folderId,
        fileName,
        fingerprint,
        leaseUntil: iso(state.now + config.leaseMs),
      });
      return created
        ? { created }
        : { earlier: await tx.fileImportJobs.byKey(key) };
    });
    if (outcome.earlier) {
      if (outcome.earlier.fingerprint !== fingerprint)
        throw new StoreError("conflict");
      return { ...jobView(outcome.earlier), replayed: true };
    }
    const job = outcome.created;
    const task = run(job, actor, source).finally(() => running.delete(task));
    running.add(task);
    return jobView(job);
  }

  async function status(input) {
    closedInput(input, ["actor", "jobId"]);
    const { actor, jobId } = input;
    requireUuid(jobId);
    const key = { id: jobId, createdBy: actor?.id };
    const read = await c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      return { job: await tx.fileImportJobs.get(key), now: state.now };
    });
    if (!read.job) throw new StoreError("not-found");
    if (
      read.job.state !== "running" ||
      Date.parse(read.job.leaseUntil) >= read.now
    )
      return jobView(read.job);
    const job = await c.store.transaction(async (tx) => {
      const state = await c.authenticate(tx, actor);
      await tx.fileImportJobs.expire({
        id: jobId,
        now: iso(state.now),
        error: INTERRUPTED,
      });
      return tx.fileImportJobs.get(key);
    });
    if (!job) throw new StoreError("not-found");
    return jobView(job);
  }

  return Object.freeze({
    start,
    status,
    /** Settles when every import this process started has written its outcome (tests). */
    idle: () => Promise.allSettled([...running]).then(() => undefined),
  });
}
