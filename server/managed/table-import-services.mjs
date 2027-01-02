import { createHash, randomUUID } from "node:crypto";
import { StoreError, withLimitReason } from "./store-errors.mjs";
import { closedInput, requireUuid } from "./facts.mjs";
import { createServiceContext, requireDecision } from "./service-context.mjs";
import { evaluatePolicy } from "./policy.mjs";
import { isFileName } from "./repositories/table-imports.mjs";
import { choicesRefused, readChoices } from "./table-import-commit.mjs";
import {
  IMPORT_LIFE_MS,
  IMPORT_PART_BYTES,
  STORED_CEILING,
  TABLE_IMPORT_LIMITS,
  importKind,
} from "./table-import-limits.mjs";
import { createTableImportLinks } from "./table-import-links.mjs";
import { PLAN_FAILURES, startPlanWorker } from "./table-import-worker.mjs";
import { rowsCause } from "./table-row-services.mjs";
import {
  TABLE_LIMIT_DEFAULTS,
  TableRowsError,
  addWaitingRows,
  createWaitingStores,
  handOverStores,
} from "./table-rows.mjs";

/**
 * DG-592: an Excel or CSV file sent in parts, the plan worked out from it, and the workbook
 * made from both.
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
 * - `commit({ actor, folderId, importId, choices, idempotencyKey, requestId })`: makes the
 *   workbook of a `ready` import with the person's choices (`readChoices`). It answers once the
 *   work has begun; the same key with the same choices answers how far it is, with others
 *   `idempotency-conflict`, and another key is refused: one file makes one workbook.
 * - `read({ actor, folderId, importId })`: state, progress, once `ready` the plan, and once
 *   `done` the `result` with the workbook's `documentId`.
 * - `stop({ actor, folderId, importId })`: ends the work; the import is `not-found` at once, and
 *   its file, its plan and the rows written so far are deleted right after the answer. A
 *   workbook that is made already stays.
 * - `uploadLink` and `openPart`: a link for an AI session, and a part that comes over it
 *   (table-import-links.mjs).
 *
 * Each step decides again, as the person: the folder is visible (else `not-found`), they may
 * create documents in it (else `forbidden`), and the import is their own (else `not-found`, for
 * administrators too). Only `stop` asks less: a person may always take back their own file.
 *
 * The rows are written a page at a time, each page a transaction that decides again, into stores
 * that belong to the import and to no document, so nobody sees anything of the workbook. The last
 * transaction asks for right, folder, import and limits once more, makes the workbook and hands
 * it those stores; its work does not grow with the rows. Every transaction takes its locks in
 * one order: the policy row (shared), the import, new documents, stores by id. So a stop either
 * comes before the last step, and no workbook is there, or after it. Plan and file name go in
 * that last transaction, the parts of the file right after it or in the next clean-up.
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
  notReady: "There is no finished plan of this file to make a workbook from.",
  begun:
    "The workbook of this file was already started. Send the file again for another one.",
  noFolder: "The folder is gone, or you can no longer create documents in it.",
  erased:
    "A person's entries were erased in this workspace since the file was sent. Import the file again, without what should be gone.",
});
/** Of a planning import nobody works out any more: its process is gone, or its person's access. */
export const INTERRUPTED = Object.freeze({
  code: "interrupted",
  message: "The import stopped before it finished. Start it again.",
});

/** How an import that is worked on is kept alive. */
export const PLANNING_TIMES = Object.freeze({
  leaseMs: 60_000,
  tickMs: 2_000,
  /** A tick without news writes only when this much has passed. */
  renewMs: 15_000,
});
/**
 * The clean-up: parts and entries of waiting rows a transaction, transactions before a start,
 * how long one run lasts, and how many failures one after another end it (the database may be
 * down).
 */
export const CLEAN_UP = Object.freeze({
  parts: 32,
  rows: 5_000,
  atStart: 4,
  runMs: 5 * 60_000,
  failures: 3,
});

/** How often one step of a commit is tried when the database asks for it. */
const TRIES = 3;
/**
 * The time a file was sent comes from this server's clock, that of an erasure's receipt from the
 * database's. So receipts from up to this long before the sending count as later ones. This only
 * ever adds receipts: it may end an import once more than needed, and the person sends the file
 * again; it never hides an erasure. An erasure is still missed when this server's clock is ahead
 * of the database's by more than this.
 */
const CLOCK_MARGIN_MS = 60_000;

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
const whole = (number) => number.toLocaleString("en-US");
const mebibytes = (bytes) =>
  `${Math.floor(bytes / (1024 * 1024)).toLocaleString("en-US")} MiB`;
const partsOf = (size) => Math.ceil(size / IMPORT_PART_BYTES);
const partLength = (size, number) =>
  Math.min(IMPORT_PART_BYTES, size - (number - 1) * IMPORT_PART_BYTES);

/**
 * Whether running work goes on with `actor`, who just asked for its status, instead of `held`:
 * when their check may write for longer. When the two found different groups (the identity
 * version is made from them), the newer check decides, however long either lasts: the check of
 * an outage is old and may still write for longer than a newer one, of another key for example.
 */
const brings = (actor, held) =>
  actor.identityVersion === held.identityVersion
    ? actor.writableUntil > held.writableUntil
    : actor.verifiedAt > held.verifiedAt;

/** What a limit of the row store says to the person who imports; `cause` has `limit` and `max`. */
const LIMIT_WORDS = Object.freeze({
  rowsPerTable: (max) => `A table here has at most ${whole(max)} rows.`,
  bytesPerTable: (max) =>
    `One table of the file holds more than a table here can hold, ${mebibytes(max)}. Split it into smaller files.`,
  bytesPerRow: () =>
    "A row of the file holds more text than one row here can hold.",
  rowsPerWorkspace: (max) =>
    `With this file, the tables of the workspace would have more than ${whole(max)} rows together. Leave tables out, or delete some first.`,
});

/** The kept error of a commit that `lost` ended: plain words, nothing of the file. */
function lostWords(lost) {
  const cause = rowsCause(lost);
  if (cause instanceof TableRowsError) {
    const { limit, max } = cause.details;
    return cause.code === "capacity-exceeded" && LIMIT_WORDS[limit]
      ? { code: "file-too-complex", message: LIMIT_WORDS[limit](max) }
      : PLAN_FAILURES.broken;
  }
  if (cause?.code === "invalid-upload")
    return { code: "import-failed", message: cause.upload.message };
  if (["forbidden", "not-found"].includes(cause?.code))
    return { code: "import-failed", message: TABLE_IMPORT_MESSAGES.noFolder };
  return PLAN_FAILURES.broken;
}

export function createTableImportServices(config) {
  const {
    prepareImportedWorkbook,
    importLimits = {},
    tableLimits = TABLE_LIMIT_DEFAULTS,
    startWorker = startPlanWorker,
    timers = { setInterval, clearInterval },
    times = {},
    origin,
    linkLimiter,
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
          // A million waiting rows may take more than one run.
          const { left, failed } = await clean();
          if (left && !failed) sweepAgain = true;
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
        rowsWritten: row.rowsWritten,
      },
      createdAt: row.createdAt,
      expiresAt: row.expiresAt,
      finishedAt: row.finishedAt,
      error: row.error,
      plan: plan ?? null,
      result: row.result,
    };
  }

  const runningRefusal = ({ newest }) =>
    withLimitReason(
      refusal(429, "capacity-exceeded", TABLE_IMPORT_MESSAGES.running, {
        import: { importId: newest.id, folderId: newest.folderId },
      }),
      "file-imports-running",
    );
  /** Refuses while as many files are worked on as the server takes; under `lockStarts`. */
  async function roomToWork(tx, now) {
    if ((await tx.tableImports.countPlanning({ now })) < limits.running) return;
    throw withLimitReason(
      refusal(429, "capacity-exceeded", TABLE_IMPORT_MESSAGES.busy, {
        retryAfterSeconds: 10,
      }),
      "busy",
    );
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
        throw runningRefusal(used);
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
  const notExpected = () =>
    refusal(409, "conflict", TABLE_IMPORT_MESSAGES.notExpected);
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

  /** Stores one part of an import this transaction holds: `{ after, replayed }`. */
  async function storePart(
    tx,
    {
      state,
      row,
      number,
      bytes,
      otherBytes = TABLE_IMPORT_MESSAGES.otherBytes,
    },
  ) {
    const length = expected(row, number);
    if (bytes.length > length)
      throw refusal(413, "request-too-large", TABLE_IMPORT_MESSAGES.longer);
    if (bytes.length < length)
      throw refusal(422, "validation-failed", TABLE_IMPORT_MESSAGES.shorter);
    const contentHash = sha256(bytes);
    const there = await tx.tableImports.partHash({ id: row.id, number });
    if (there && there !== contentHash)
      throw refusal(409, "conflict", otherBytes);
    if (
      ["failed", "done"].includes(row.state) ||
      (!there && row.state !== "uploading")
    )
      throw notExpected();
    const after = there
      ? row
      : await tx.tableImports.addPart({
          id: row.id,
          number,
          contentHash,
          bytes,
          expiresAt: renewed(state),
        });
    return { after, replayed: there !== null };
  }

  async function part(input) {
    identifiers(input, ["number", "bytes"]);
    const { actor, number, bytes } = input;
    partNumber(number);
    if (!(bytes instanceof Uint8Array)) throw new StoreError("invalid-input");
    return c.store.transaction(async (tx) => {
      const state = await c.authenticate(tx, actor);
      // Two parts at the same time take turns here, so the received bytes add up.
      const row = await own(tx, input, state, true);
      const { after } = await storePart(tx, { state, row, number, bytes });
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
      await roomToWork(tx, iso(state.now));
      await tx.tableImportLinks.end({ importId: row.id });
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
    const outcome = await runWorker(row, job, {
      options: {
        onProgress(progress) {
          latest = progress;
        },
      },
      news: () => JSON.stringify(latest),
      beat: (tx, times) =>
        tx.tableImports.progress({ id: row.id, ...latest, ...times }),
    });
    if (!outcome || outcome.stopped) return;
    const stored = await settle(
      row.id,
      job.actor,
      outcome.view ? { plan: outcome.view } : { error: outcome.error },
    );
    if (!stored && outcome.view)
      await settle(row.id, job.actor, { error: PLAN_FAILURES.broken });
  }

  /**
   * One thread from its start to its end, and its outcome; null when this process is closing.
   * While it works, `beat(tx, { now, leaseUntil })` renews the import, as soon as `news()`
   * changed or nothing was written for `renewMs` (`pulse.at`, which a page of rows moves too);
   * false from it ends the thread.
   */
  async function runWorker(
    row,
    job,
    { options, news, beat, pulse = { at: c.clock() } },
  ) {
    let written = news();
    let writing = false;
    // This process ended while the finish was written: no worker outlives `close`.
    if (closed) return null;
    try {
      job.worker = startWorker({
        size: row.byteSize,
        parts: partsOf(row.byteSize),
        kind: importKind(row.fileName),
        fileName: row.fileName,
        tableLimits,
        memoryMb: limits.memoryMb,
        readPart: partReader(row, () => job.actor),
        ...options,
      });
    } catch {
      return { error: PLAN_FAILURES.broken };
    }
    const { worker } = job;
    running.set(row.id, job);
    const tick = timers.setInterval(async () => {
      const text = news();
      if (writing || (text === written && c.clock() - pulse.at < renewMs))
        return;
      writing = true;
      try {
        const alive = await c.store.transaction(async (tx) => {
          const state = await c.authenticate(tx, job.actor);
          return beat(tx, {
            now: iso(state.now),
            leaseUntil: iso(state.now + leaseMs),
            expiresAt: renewed(state),
          });
        });
        written = text;
        pulse.at = c.clock();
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
    return outcome;
  }

  async function commit(input) {
    identifiers(input, ["choices", "idempotencyKey", "requestId"]);
    const { actor, idempotencyKey, requestId } = input;
    requireUuid(idempotencyKey);
    const choices = readChoices(input.choices);
    if (!choices) throw new StoreError("invalid-input");
    if (closed) throw new StoreError("capacity-exceeded");
    const fingerprint = sha256(
      JSON.stringify({ version: 1, importId: input.importId, choices }),
    );
    const { row, begun } = await c.store.transaction(async (tx) => {
      const state = await c.authenticate(tx, actor);
      await target(tx, actor, state, input.folderId);
      await tx.tableImports.lockStarts();
      const row = await own(tx, input, state, true);
      if (row.commitKey === idempotencyKey) {
        if (row.commitFingerprint !== fingerprint)
          throw new StoreError("idempotency-conflict");
        return { row, begun: false };
      }
      if (row.commitKey)
        throw refusal(409, "conflict", TABLE_IMPORT_MESSAGES.begun);
      if (row.state !== "ready")
        throw refusal(409, "conflict", TABLE_IMPORT_MESSAGES.notReady);
      const now = iso(state.now);
      const kept = await tx.tableImports.plan({
        id: row.id,
        createdBy: actor.id,
        now,
      });
      const wrong = choicesRefused(kept, choices);
      if (wrong) throw refusal(422, "validation-failed", wrong);
      const used = await tx.tableImports.usage({ createdBy: actor.id, now });
      if (used.unfinished >= limits.runningPerPerson)
        throw runningRefusal(used);
      await roomToWork(tx, now);
      return {
        row: await tx.tableImports.beginCommit({
          id: row.id,
          key: idempotencyKey,
          fingerprint,
          leaseUntil: iso(state.now + leaseMs),
          expiresAt: renewed(state),
        }),
        begun: true,
      };
    });
    if (!begun)
      return read({ actor, folderId: row.folderId, importId: row.id });
    const job = { actor, worker: null };
    track(
      build(row, job, { choices, requestId }).then(() =>
        letGo(row.id, job.actor),
      ),
    );
    return view(row);
  }

  /** One step of a commit as the person, tried again when the database asks for it. */
  async function step(job, run) {
    for (let tries = 1; ; tries += 1)
      try {
        // A change of rights or sharing that waits goes first.
        await c.store.exclusiveIdle?.();
        return await c.store.transaction(async (tx) => {
          const state = await c.authenticate(tx, job.actor);
          return run(tx, state);
        });
      } catch (error) {
        if (
          tries >= TRIES ||
          rowsCause(error)?.code !== "transaction-retry-required"
        )
          throw error;
      }
  }

  /**
   * The workbook of one import, from the file again (table-import-commit.mjs). Each page and
   * the last step lock the import's row first and decide as its person, so a stop, a lost right
   * and a lost lease all end it, and nothing more is written.
   */
  async function build(row, job, { choices, requestId }) {
    const pulse = { at: c.clock() };
    const ids = { folderId: row.folderId, importId: row.id };
    let workbook = null;
    let stores = [];
    /** The import, held for this transaction; still at work, with `rows` more counted. */
    const held = async (tx, state, rows) => {
      const found = await own(tx, { actor: job.actor, ...ids }, state, true);
      const alive = await tx.tableImports.writing({
        id: row.id,
        rows,
        now: iso(state.now),
        leaseUntil: iso(state.now + leaseMs),
        expiresAt: renewed(state),
      });
      if (!alive) throw new StoreError("conflict");
      return found;
    };
    const owner = { importId: row.id, actorId: row.createdBy };
    const made = async ({ tables }) => {
      workbook = prepareImportedWorkbook({ title: choices.name, tables });
      stores = workbook.tables.map(({ key, id }) => ({
        key,
        documentId: id,
        storeId: randomUUID(),
      }));
      await step(job, async (tx, state) => {
        await held(tx, state, 0);
        const storeIds = stores.map(({ storeId }) => storeId);
        await createWaitingStores(tx, { ...owner, storeIds });
      });
      pulse.at = c.clock();
      return Object.fromEntries(
        stores.map(({ key, storeId }) => [key, storeId]),
      );
    };
    const page = async (given) => {
      await step(job, async (tx, state) => {
        await held(tx, state, given.count);
        await addWaitingRows(tx, { ...given, ...owner, limits: tableLimits });
      });
      pulse.at = c.clock();
    };
    const outcome = await runWorker(row, job, {
      options: {
        choices,
        onAsk: (ask) => (ask.made ? made(ask.made) : page(ask.page)),
      },
      news: () => "",
      beat: (tx, times) =>
        tx.tableImports.writing({ id: row.id, rows: 0, ...times }),
      pulse,
    });
    if (!outcome || outcome.stopped) return;
    let error = outcome.lost ? lostWords(outcome.lost) : outcome.error;
    if (outcome.counts)
      try {
        await step(job, (tx, state) =>
          complete(tx, state, {
            job,
            held,
            owner,
            workbook,
            stores,
            counts: outcome.counts,
            requestId,
          }),
        );
      } catch (failure) {
        error = lostWords(failure);
      }
    if (error) await giveUp(row.id, job.actor, error);
    sweep();
  }

  /** The last step: everything asked once more, the workbook made and its rows handed over. */
  async function complete(
    tx,
    state,
    { job, held, owner, workbook, stores, counts, requestId },
  ) {
    const row = await held(tx, state, 0);
    // The file was sent before: what was erased since then may be in it.
    if (
      await tx.tableImports.erasedSince({
        tenantId: c.settings.tenantId,
        at: iso(Date.parse(row.createdAt) - CLOCK_MARGIN_MS),
      })
    )
      throw refusal(409, "conflict", TABLE_IMPORT_MESSAGES.erased);
    const documentId = await workbook.make(tx, {
      actor: job.actor,
      state,
      folderId: row.folderId,
      requestId,
    });
    await handOverStores(tx, {
      ...owner,
      now: iso(state.now),
      stores,
      limits: tableLimits,
    });
    const finished = await tx.tableImports.done({
      id: row.id,
      result: {
        documentId,
        tables: counts.tables,
        rows: counts.rows,
        notFitting: counts.kept,
        unlinked: { missing: counts.missing, twice: counts.twice },
      },
      finishedAt: iso(state.now),
      expiresAt: renewed(state),
    });
    if (!finished) throw new StoreError("conflict");
  }

  /** Writes why there is no workbook; when it cannot, the lease runs out and says so. */
  async function giveUp(id, actor, error) {
    try {
      await c.store.transaction(async (tx) => {
        const state = await c.authenticate(tx, actor);
        await tx.tableImports.giveUp({
          id,
          error,
          finishedAt: iso(state.now),
          expiresAt: renewed(state),
        });
      });
    } catch {
      // The lease is over within a minute.
    }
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
          ["planning", "committing"].includes(row.state) &&
          Date.parse(row.leaseUntil) <= state.now,
        plan: row.state === "ready" ? await tx.tableImports.plan(key) : null,
        numbers:
          row.state === "uploading"
            ? (await tx.tableImports.parts({ id: row.id })).numbers
            : undefined,
      };
    });
    const job = running.get(found.row.id);
    if (job && brings(actor, job.actor)) job.actor = actor;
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
      await tx.tableImportLinks.end({ importId });
      await tx.tableImports.retire(key);
    });
    running.get(importId)?.worker.stop();
    sweep();
    return { importId, stopped: true };
  }

  const links = createTableImportLinks({
    c,
    origin,
    limiter: linkLimiter,
    own,
    expected,
    partsOf,
    storePart,
    refusal,
    notExpected,
  });

  return Object.freeze({
    start,
    expectPart,
    part,
    finish,
    commit,
    read,
    stop,
    async uploadLink(input) {
      identifiers(input);
      return links.uploadLink(input);
    },
    openPart: links.openPart,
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
 * Deletes expired and stopped imports with their files and waiting rows, and both of failed ones
 * and of those whose workbook is made: `rows` entries of rows or `parts` parts a transaction, so
 * that each one is short and what it deleted stays deleted whatever comes next. It goes on until
 * nothing is left to try (`left: false`), or `steps` or `runMs` are over. An import whose
 * deletion fails is passed over for the rest of the run; `failures` of them one after another
 * end it. It never throws: `failed` counts them, and the log has the code of each, never the
 * file or the person. It acts for nobody: it reads nothing but times and states and answers
 * only how many imports went.
 */
export async function removeExpiredImports({
  store,
  clock = Date.now,
  parts = CLEAN_UP.parts,
  rows = CLEAN_UP.rows,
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
        tx.tableImports.removeGone({ now, parts, rows, except, onFound }),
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
