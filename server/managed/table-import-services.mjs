import { createHash, randomUUID } from "node:crypto";
import { StoreError, withLimitReason } from "./store-errors.mjs";
import { closedInput, requireUuid } from "./facts.mjs";
import { createServiceContext, requireDecision } from "./service-context.mjs";
import { evaluatePolicy } from "./policy.mjs";
import { isFileName } from "./repositories/table-imports.mjs";
import {
  IMPORT_LIFE_MS,
  IMPORT_PART_BYTES,
  STORED_CEILING,
  TABLE_IMPORT_LIMITS,
  importKind,
} from "./table-import-limits.mjs";
import { PLAN_FAILURES, startPlanWorker } from "./table-import-worker.mjs";
import { TABLE_LIMIT_DEFAULTS } from "./table-rows.mjs";

/**
 * DG-592 slice D1: an Excel or CSV file sent in parts and the plan worked out from it. Nothing
 * here makes a table, a document or anything else of the workspace.
 *
 * - `start({ actor, folderId, fileName, bytes, idempotencyKey })`: the file's name and size.
 *   Another type is 415 and a larger file 413, both before anything is read or stored. The
 *   answer says how the file is cut: `parts` parts of `partBytes`, the last one shorter. The same
 *   key with the same file answers the same import; with another one, `conflict`.
 * - `expectPart({ actor, folderId, importId, number })`: whether that part may be sent, and how
 *   long it is; asked before its bytes are read.
 * - `part({ ..., bytes })`: stores it. The same bytes again change nothing, other bytes under a
 *   number that is there are refused.
 * - `finish({ actor, folderId, importId })`: every part must be there; a worker thread then
 *   works out the plan (table-import-worker.mjs). Repeated, it answers how far it is.
 * - `read({ actor, folderId, importId })`: state, progress and, once `ready`, the plan.
 * - `stop({ actor, folderId, importId })`: ends the work; the import is `not-found` at once, and
 *   its file and plan are deleted right after the answer.
 * - `file({ actor, folderId, importId })`: for the step that makes the tables: the facts of a
 *   `ready` import and `readPart(number)`.
 *
 * Each step decides again, as the person: the folder is visible (else `not-found`), they may
 * create documents in it (else `forbidden`), and the import is their own (else `not-found`, for
 * administrators too). Only `stop` asks less: a person may always take back their own file.
 *
 * An import lives `IMPORT_LIFE_MS` after its last finished step; from then on it is `not-found`.
 * Nothing of a file is deleted in the transaction of a start, a finish or a stop: it may be
 * hundreds of megabytes. `removeExpiredImports` does it a few parts at a time, each time in a
 * transaction of its own: a bounded amount before a start, and until nothing is left after a
 * stop, after a failure and in the daily job "table-imports".
 *
 * Refusals that name the file, not a defect: StoreError `invalid-upload` with `upload`
 * `{ status, code, message, details? }`. Nothing here logs, audits or repeats in an error the
 * file's name or anything in it.
 */
export const TABLE_IMPORT_MESSAGES = Object.freeze({
  unsupported: "Atlas imports Excel (.xlsx, .xlsm) and CSV files.",
  notExpected: "The file is not expecting this part.",
  otherBytes: "This part was already sent with other content.",
  longer: "The file is larger than it was said to be.",
  shorter: "The part is shorter than it has to be.",
  running:
    "You have another import running. Stop it or wait until it has finished.",
  storedOwn:
    "Your unfinished imports hold as much as you may store. Stop one, or wait half an hour.",
  storedAll: "Too many files are being imported. Try again in half an hour.",
  busy: "Atlas is working out another file. Try again shortly.",
});
/** Of a planning import nobody works out any more: its process is gone, or its person's access. */
export const INTERRUPTED = Object.freeze({
  code: "interrupted",
  message: "The import stopped before it finished. Start it again.",
});

/** How a planning import is kept alive. */
export const PLANNING_TIMES = Object.freeze({
  leaseMs: 60_000,
  tickMs: 2_000,
  /** A tick without news writes only when this much has passed. */
  renewMs: 15_000,
});
/**
 * The clean-up: parts a transaction, transactions before a start, how long one run lasts, and
 * how many failures one after another end it (the database may be down).
 */
export const CLEAN_UP = Object.freeze({
  parts: 32,
  atStart: 4,
  runMs: 5 * 60_000,
  failures: 3,
});

const FAIL_CLOSED = new Set([
  "authentication-required",
  "policy-unavailable",
  "capacity-exceeded",
]);
const iso = (ms) => new Date(ms).toISOString();
const sha256 = (data) =>
  `sha256:${createHash("sha256").update(data).digest("hex")}`;

function refusal(status, code, message, details) {
  const failure = new StoreError("invalid-upload");
  failure.upload = {
    status,
    code,
    message,
    ...(details ? { details } : {}),
  };
  return failure;
}
const mebibytes = (bytes) =>
  `${Math.floor(bytes / (1024 * 1024)).toLocaleString("en-US")} MiB`;
const partsOf = (size) => Math.ceil(size / IMPORT_PART_BYTES);
const partLength = (size, number) =>
  Math.min(IMPORT_PART_BYTES, size - (number - 1) * IMPORT_PART_BYTES);

export function createTableImportServices(config) {
  const {
    importLimits = {},
    tableLimits = TABLE_LIMIT_DEFAULTS,
    startWorker = startPlanWorker,
    timers = { setInterval, clearInterval },
    times = {},
    logger = () => {},
    ...rest
  } = config ?? {};
  const c = createServiceContext(rest);
  const limits = { ...TABLE_IMPORT_LIMITS, ...importLimits };
  const { leaseMs, tickMs, renewMs } = { ...PLANNING_TIMES, ...times };
  /** The files this process works out: import id to `{ worker, actor }`. */
  const running = new Map();
  const tasks = new Set();
  let closed = false;
  let sweeping = false;
  let sweepAgain = false;

  const track = (work) => {
    const task = work.finally(() => tasks.delete(task));
    tasks.add(task);
  };
  const clean = (options) =>
    removeExpiredImports({
      store: c.store,
      clock: c.clock,
      stopped: () => closed,
      logger,
      ...options,
    });
  /** Deletes what nobody finds any more, beside the requests; one run at a time. */
  function sweep() {
    sweepAgain = true;
    if (sweeping || closed) return;
    sweeping = true;
    track(
      (async () => {
        while (sweepAgain && !closed) {
          sweepAgain = false;
          await clean();
        }
        sweeping = false;
      })(),
    );
  }

  /** The folder: visible (else not-found) and open to document creation (else forbidden). */
  async function target(tx, actor, state, folderId) {
    const resource = { kind: "folder", id: folderId };
    const facts = await c.load(tx, actor, state, "folder.read", resource);
    c.decide(facts, actor, state.now, "folder.read", resource);
    const decision = evaluatePolicy({
      facts,
      actor,
      now: state.now,
      action: "document.create",
      resource,
      operation: { contentValidated: true },
    });
    if (decision.allowed) return;
    if (FAIL_CLOSED.has(decision.code)) requireDecision(decision);
    throw new StoreError("forbidden");
  }

  /** The person's own import in that folder, after the folder itself; locked when it will change. */
  async function own(tx, { actor, folderId, importId }, state, lock = false) {
    await target(tx, actor, state, folderId);
    const key = { id: importId, createdBy: actor.id, now: iso(state.now) };
    const found = lock
      ? await tx.tableImports.lock(key)
      : await tx.tableImports.get(key);
    if (!found || found.folderId !== folderId)
      throw new StoreError("not-found");
    return found;
  }

  const identifiers = (input, more = []) => {
    closedInput(input, ["actor", "folderId", "importId", ...more]);
    requireUuid(input.folderId);
    requireUuid(input.importId);
  };
  const renewed = (state) => iso(state.now + IMPORT_LIFE_MS);

  /** What the person may read of an import; never more of the file than its name and plan. */
  function view(row, { numbers, plan } = {}) {
    return {
      importId: row.id,
      folderId: row.folderId,
      fileName: row.fileName,
      bytes: row.byteSize,
      partBytes: IMPORT_PART_BYTES,
      parts: partsOf(row.byteSize),
      state: row.state,
      progress: {
        bytesReceived: row.receivedBytes,
        ...(numbers ? { partsReceived: numbers } : {}),
        stage: row.stage,
        rowsRead: row.rowsRead,
        rowsCompared: row.rowsCompared,
      },
      createdAt: row.createdAt,
      expiresAt: row.expiresAt,
      finishedAt: row.finishedAt,
      error: row.error,
      plan: plan ?? null,
    };
  }

  async function start(input) {
    closedInput(input, [
      "actor",
      "folderId",
      "fileName",
      "bytes",
      "idempotencyKey",
    ]);
    const { actor, folderId, fileName, bytes, idempotencyKey } = input;
    requireUuid(folderId);
    requireUuid(idempotencyKey);
    if (!isFileName(fileName) || !Number.isSafeInteger(bytes) || bytes < 1)
      throw new StoreError("invalid-input");
    if (!importKind(fileName))
      throw refusal(
        415,
        "unsupported-media-type",
        TABLE_IMPORT_MESSAGES.unsupported,
      );
    if (bytes > limits.fileBytes)
      throw refusal(
        413,
        "request-too-large",
        `Atlas imports files of at most ${mebibytes(limits.fileBytes)}.`,
      );
    const fingerprint = sha256(
      JSON.stringify({ version: 1, folderId, fileName, bytes }),
    );
    // Before the lock every start waits for, never under it.
    const first = await clean({ steps: CLEAN_UP.atStart, failures: 1 });
    if (first.left) sweep();
    return c.store.transaction(async (tx) => {
      const state = await c.authenticate(tx, actor);
      await target(tx, actor, state, folderId);
      await tx.tableImports.lockStarts();
      const now = iso(state.now);
      const key = { createdBy: actor.id, idempotencyKey, now };
      const earlier = await tx.tableImports.byKey(key);
      if (earlier) {
        if (earlier.fingerprint !== fingerprint)
          throw new StoreError("idempotency-conflict");
        const { numbers } = await tx.tableImports.parts({ id: earlier.id });
        return { ...view(earlier, { numbers }), replayed: true };
      }
      await tx.tableImports.freeKey(key);
      const used = await tx.tableImports.usage({ createdBy: actor.id, now });
      if (used.unfinished >= limits.runningPerPerson)
        throw withLimitReason(
          refusal(429, "capacity-exceeded", TABLE_IMPORT_MESSAGES.running, {
            import: {
              importId: used.newest.id,
              folderId: used.newest.folderId,
            },
          }),
          "file-imports-running",
        );
      if (used.bytes + bytes > limits.storedBytesPerPerson)
        throw withLimitReason(
          refusal(429, "capacity-exceeded", TABLE_IMPORT_MESSAGES.storedOwn),
          "file-imports-running",
        );
      if (
        used.allBytes + bytes > limits.storedBytes ||
        used.stored + bytes > STORED_CEILING * limits.storedBytes
      )
        throw withLimitReason(
          refusal(429, "capacity-exceeded", TABLE_IMPORT_MESSAGES.storedAll),
          "busy",
        );
      const created = await tx.tableImports.create({
        id: randomUUID(),
        createdBy: actor.id,
        folderId,
        fileName,
        byteSize: bytes,
        idempotencyKey,
        fingerprint,
        createdAt: now,
        expiresAt: renewed(state),
      });
      return view(created, { numbers: [] });
    });
  }

  const partNumber = (number) => {
    if (!Number.isSafeInteger(number) || number < 1)
      throw new StoreError("invalid-input");
  };
  const expected = (row, number) => {
    if (number > partsOf(row.byteSize))
      throw refusal(413, "request-too-large", TABLE_IMPORT_MESSAGES.longer);
    return partLength(row.byteSize, number);
  };

  async function expectPart(input) {
    identifiers(input, ["number"]);
    partNumber(input.number);
    return c.store.read(async (tx) => {
      const state = await c.authenticate(tx, input.actor);
      const row = await own(tx, input, state);
      return { bytes: expected(row, input.number) };
    });
  }

  async function part(input) {
    identifiers(input, ["number", "bytes"]);
    const { actor, number, bytes } = input;
    partNumber(number);
    if (!(bytes instanceof Uint8Array)) throw new StoreError("invalid-input");
    const contentHash = sha256(bytes);
    return c.store.transaction(async (tx) => {
      const state = await c.authenticate(tx, actor);
      // Two parts at the same time take turns here, so the received bytes add up.
      const row = await own(tx, input, state, true);
      const length = expected(row, number);
      if (bytes.length > length)
        throw refusal(413, "request-too-large", TABLE_IMPORT_MESSAGES.longer);
      if (bytes.length < length)
        throw refusal(422, "validation-failed", TABLE_IMPORT_MESSAGES.shorter);
      const there = await tx.tableImports.partHash({ id: row.id, number });
      if (there && there !== contentHash)
        throw refusal(409, "conflict", TABLE_IMPORT_MESSAGES.otherBytes);
      if (row.state === "failed")
        throw refusal(409, "conflict", TABLE_IMPORT_MESSAGES.notExpected);
      const after = there
        ? row
        : await tx.tableImports.addPart({
            id: row.id,
            number,
            contentHash,
            bytes,
            expiresAt: renewed(state),
          });
      const { numbers } = await tx.tableImports.parts({ id: row.id });
      return view(after, { numbers });
    });
  }

  async function finish(input) {
    identifiers(input);
    if (closed) throw new StoreError("capacity-exceeded");
    const { actor } = input;
    const { row, begun } = await c.store.transaction(async (tx) => {
      const state = await c.authenticate(tx, actor);
      await target(tx, actor, state, input.folderId);
      await tx.tableImports.lockStarts();
      const row = await own(tx, input, state, true);
      if (row.state !== "uploading") return { row, begun: false };
      const { numbers, bytes } = await tx.tableImports.parts({ id: row.id });
      const have = new Set(numbers);
      const missing = Array.from(
        { length: partsOf(row.byteSize) },
        (_, at) => at + 1,
      ).filter((number) => !have.has(number));
      if (
        missing.length ||
        bytes !== row.byteSize ||
        row.receivedBytes !== row.byteSize
      )
        throw refusal(
          409,
          "conflict",
          `${missing.length} of ${partsOf(row.byteSize)} parts of the file have not arrived.`,
          { missingParts: missing },
        );
      if (
        (await tx.tableImports.countPlanning({ now: iso(state.now) })) >=
        limits.running
      )
        throw withLimitReason(
          refusal(429, "capacity-exceeded", TABLE_IMPORT_MESSAGES.busy, {
            retryAfterSeconds: 10,
          }),
          "busy",
        );
      return {
        row: await tx.tableImports.beginPlanning({
          id: row.id,
          leaseUntil: iso(state.now + leaseMs),
          expiresAt: renewed(state),
        }),
        begun: true,
      };
    });
    if (begun) {
      const job = { actor, worker: null };
      track(plan(row, job).then(() => letGo(row.id, job.actor)));
    }
    return begun ? view(row) : read(input);
  }

  const partReader = (row, current) => async (number) => {
    const actor = current();
    const bytes = await c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      return tx.tableImports.part({
        id: row.id,
        createdBy: actor.id,
        number,
        now: iso(state.now),
      });
    });
    if (!bytes) throw new StoreError("not-found");
    return bytes;
  };

  /**
   * One file worked out. What it writes is the person's, as the finish that began it: each write
   * passes the gate as them, so once they lose access the work ends and writes nothing more.
   * A sign-in check holds for minutes only and a large file may take longer: a person who asks
   * how far it is brings a newer check (`read`), and the work goes on with that one.
   */
  async function plan(row, job) {
    let latest = { stage: "reading", rowsRead: 0, rowsCompared: 0 };
    let written = JSON.stringify(latest);
    let writtenAt = c.clock();
    let writing = false;
    const options = {
      size: row.byteSize,
      parts: partsOf(row.byteSize),
      kind: importKind(row.fileName),
      fileName: row.fileName,
      tableLimits,
      memoryMb: limits.memoryMb,
      readPart: partReader(row, () => job.actor),
      onProgress(progress) {
        latest = progress;
      },
    };
    // This process ended while the finish was written: no worker outlives `close`.
    if (closed) return;
    try {
      job.worker = startWorker(options);
    } catch {
      await settle(row.id, job.actor, { error: PLAN_FAILURES.broken });
      return;
    }
    const { worker } = job;
    running.set(row.id, job);
    const tick = timers.setInterval(async () => {
      const text = JSON.stringify(latest);
      if (writing || (text === written && c.clock() - writtenAt < renewMs))
        return;
      writing = true;
      try {
        const alive = await c.store.transaction(async (tx) => {
          const state = await c.authenticate(tx, job.actor);
          return tx.tableImports.progress({
            id: row.id,
            ...latest,
            now: iso(state.now),
            leaseUntil: iso(state.now + leaseMs),
          });
        });
        written = text;
        writtenAt = c.clock();
        // Stopped by another process, or its lease ran out before this tick.
        if (!alive) worker.stop();
      } catch (error) {
        if (error?.code === "authentication-required") worker.stop();
      } finally {
        writing = false;
      }
    }, tickMs);
    tick?.unref?.();
    const outcome = await worker.done;
    timers.clearInterval(tick);
    running.delete(row.id);
    if (outcome.stopped) return;
    const stored = await settle(
      row.id,
      job.actor,
      outcome.view ? { plan: outcome.view } : { error: outcome.error },
    );
    if (!stored && outcome.view)
      await settle(row.id, job.actor, { error: PLAN_FAILURES.broken });
  }

  /**
   * The thread has ended. If the import was stopped meanwhile, its lease ends here instead of
   * holding up the next file, and its file can go. When this cannot be written, the lease runs
   * out by itself.
   */
  async function letGo(id, actor) {
    try {
      const ended = await c.store.transaction(async (tx) => {
        const state = await c.authenticate(tx, actor);
        const key = { id, createdBy: actor.id, now: iso(state.now) };
        return tx.tableImports.release(key);
      });
      if (ended) sweep();
    } catch {
      // Nothing is lost: the lease is over within a minute.
    }
  }

  /** False when the outcome could not be written; then the lease runs out. */
  async function settle(id, actor, outcome) {
    try {
      await c.store.transaction(async (tx) => {
        const state = await c.authenticate(tx, actor);
        return tx.tableImports.finish({
          id,
          ...outcome,
          finishedAt: iso(state.now),
          expiresAt: renewed(state),
        });
      });
      // A failed one has no more use for its file.
      if (outcome.error) sweep();
      return true;
    } catch {
      return false;
    }
  }

  async function read(input) {
    identifiers(input);
    const { actor } = input;
    const found = await c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      const row = await own(tx, input, state);
      const key = { id: row.id, createdBy: actor.id, now: iso(state.now) };
      return {
        row,
        lost:
          row.state === "planning" && Date.parse(row.leaseUntil) <= state.now,
        plan: row.state === "ready" ? await tx.tableImports.plan(key) : null,
        numbers:
          row.state === "uploading"
            ? (await tx.tableImports.parts({ id: row.id })).numbers
            : undefined,
      };
    });
    const job = running.get(found.row.id);
    if (job && actor.expiresAt > job.actor.expiresAt) job.actor = actor;
    if (!found.lost) return view(found.row, found);
    job?.worker.stop();
    const ended = await c.store.transaction(async (tx) => {
      const state = await c.authenticate(tx, actor);
      const row = await own(tx, input, state, true);
      const now = iso(state.now);
      await tx.tableImports.interrupt({
        id: row.id,
        error: INTERRUPTED,
        now,
        expiresAt: renewed(state),
      });
      const key = { id: row.id, createdBy: actor.id, now };
      const after = await tx.tableImports.get(key);
      if (!after) throw new StoreError("not-found");
      return view(after, { plan: await tx.tableImports.plan(key) });
    });
    if (ended.state === "failed") sweep();
    return ended;
  }

  async function stop(input) {
    identifiers(input);
    const { actor, folderId, importId } = input;
    await c.store.transaction(async (tx) => {
      const state = await c.authenticate(tx, actor);
      const key = { id: importId, createdBy: actor.id, now: iso(state.now) };
      const row = await tx.tableImports.lock(key);
      if (!row || row.folderId !== folderId) throw new StoreError("not-found");
      await tx.tableImports.retire(key);
    });
    running.get(importId)?.worker.stop();
    sweep();
    return { importId, stopped: true };
  }

  async function file(input) {
    identifiers(input);
    const row = await c.store.read(async (tx) => {
      const state = await c.authenticate(tx, input.actor);
      return own(tx, input, state);
    });
    if (row.state !== "ready") throw new StoreError("conflict");
    return {
      fileName: row.fileName,
      kind: importKind(row.fileName),
      size: row.byteSize,
      parts: partsOf(row.byteSize),
      readPart: partReader(row, () => input.actor),
    };
  }

  return Object.freeze({
    start,
    expectPart,
    part,
    finish,
    read,
    stop,
    file,
    /** Settles when every outcome is written and everything nobody finds is deleted (tests). */
    async idle() {
      while (tasks.size) await Promise.allSettled([...tasks]);
    },
    /** Ends the work of this process; its imports read as interrupted once their lease is over. */
    async close() {
      closed = true;
      for (const { worker } of running.values()) worker.stop();
      while (tasks.size) await Promise.allSettled([...tasks]);
    },
  });
}

/**
 * Deletes expired and stopped imports with their files, and the files of failed ones: `parts`
 * parts a transaction, so that each one is short and what it deleted stays deleted whatever
 * comes next. It goes on until nothing is left to try (`left: false`), or `steps` or `runMs` are
 * over. An import whose deletion fails is passed over for the rest of the run; `failures` of them
 * one after another end it. It never throws: `failed` counts them, and the log has the code of
 * each, never the file or the person. It acts for nobody: it reads nothing but times and states
 * and answers only how many imports went.
 */
export async function removeExpiredImports({
  store,
  clock = Date.now,
  parts = CLEAN_UP.parts,
  steps = Infinity,
  runMs = CLEAN_UP.runMs,
  failures = CLEAN_UP.failures,
  stopped = () => false,
  logger = () => {},
}) {
  const end = clock() + runMs;
  const except = [];
  let removed = 0;
  let failed = 0;
  let inARow = 0;
  for (let at = 0; at < steps && clock() < end && !stopped(); at += 1) {
    const now = new Date(clock()).toISOString();
    let id = null;
    const onFound = (found) => {
      id = found;
    };
    try {
      const gone = await store.transaction((tx) =>
        tx.tableImports.removeGone({ now, parts, except, onFound }),
      );
      inARow = 0;
      if (!gone) return { removed, failed, left: false };
      if (gone.removed) removed += 1;
    } catch (error) {
      failed += 1;
      inARow += 1;
      if (id) except.push(id);
      logger({
        event: "table-import-clean-failed",
        code: error instanceof StoreError ? error.code : "internal",
      });
      if (inARow >= failures) break;
    }
  }
  return { removed, failed, left: true };
}

/** The daily job: the same clean-up, and a failed job when a deletion in it failed. */
export async function cleanTableImportsDaily(options) {
  const result = await removeExpiredImports(options);
  if (result.failed) throw new StoreError("store-unavailable");
  return result;
}
