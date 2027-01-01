import {
  Worker,
  isMainThread,
  parentPort,
  workerData,
} from "node:worker_threads";
import { readTables } from "./table-import-commit.mjs";
import { planImport } from "./table-import-plan.mjs";

/**
 * DG-592: an Excel or CSV file worked out in a worker thread of its own, so that a file that
 * takes minutes, fills the memory it may have or breaks the reader never stops the server.
 *
 * `startPlanWorker({ size, parts, ... readPart })` returns `{ done, stop }`. The thread asks for
 * the file one part after another (`readPart(number)`, from 1) and puts it together in its own
 * memory: this thread never holds more than one part. `done` always resolves, with
 * `{ view }`, `{ error: { code, message } }` (a sentence for the person, nothing of the file) or
 * `{ stopped: true }` after `stop()`. `lost` is the failure of `readPart`, or of `onAsk`, if that
 * is what ended it. The thread gets no environment and no arguments, and the time and memory it
 * may use are the caller's.
 *
 * With `choices` the thread reads the tables themselves (table-import-commit.mjs) and `done` is
 * `{ counts }`. It hands over the definitions and then one page of rows after another:
 * `onAsk({ made })`, which answers the stores, and `onAsk({ page })`, each asked only after the
 * one before has settled, so no more than one page is ever on its way.
 */
const KIND = "atlas-table-import-v1";
export const PLAN_WORKER_LIMITS = Object.freeze({
  /** The JavaScript memory of the thread; the file itself is held beside it. */
  memoryMb: 1024,
  timeoutMs: 10 * 60_000,
  /** With `choices`, writing its rows included: a million of them take minutes. */
  commitTimeoutMs: 30 * 60_000,
  /** What the readers may unpack (src/spec/xlsx/limits.mjs), in place of a browser's limits. */
  read: Object.freeze({
    maxPartBytes: 1024 * 1024 * 1024,
    maxTotalBytes: 2 * 1024 * 1024 * 1024,
    maxCells: 20_000_000,
    maxFormulaChars: 256 * 1024 * 1024,
  }),
});
export const PLAN_FAILURES = Object.freeze({
  memory: {
    code: "file-too-complex",
    message:
      "The file takes more memory than Atlas gives one import. Split it into smaller files.",
  },
  time: {
    code: "file-too-complex",
    message:
      "The file takes longer than Atlas gives one import. Split it into smaller files.",
  },
  broken: {
    code: "import-failed",
    message: "Atlas could not work out this file.",
  },
});

/** Progress is told at most this often. */
const PROGRESS_MS = 500;

async function work() {
  const { size, parts, choices, ...input } = workerData.input;
  const ask = (message) =>
    new Promise((resolve) => {
      parentPort.once("message", resolve);
      parentPort.postMessage(message);
    });
  const bytes = new Uint8Array(size);
  let at = 0;
  for (let number = 1; number <= parts; number += 1) {
    const part = await ask({ need: number });
    bytes.set(new Uint8Array(part), at);
    at += part.byteLength;
  }
  if (at !== size) throw new Error("The file is not complete.");
  const unreadable = (message) => ({
    error: { code: "file-unreadable", message },
  });
  if (choices) {
    const { counts, error } = await readTables({
      ...input,
      bytes,
      choices,
      made: (made) => ask({ ask: { made } }),
      page: (page) => ask({ ask: { page } }),
    });
    return error ? unreadable(error) : { counts };
  }
  let told = 0;
  const { view, error } = await planImport({
    ...input,
    bytes,
    onProgress(progress) {
      const now = Date.now();
      if (now - told < PROGRESS_MS) return;
      told = now;
      parentPort.postMessage({ progress });
    },
  });
  return error ? unreadable(error) : { view };
}

if (!isMainThread && workerData?.kind === KIND) {
  work()
    .catch((failure) => ({
      error:
        failure instanceof RangeError
          ? PLAN_FAILURES.memory
          : PLAN_FAILURES.broken,
    }))
    .then((result) => {
      parentPort.postMessage({ result });
      parentPort.close();
    });
}

const threadOf = (input, memoryMb) =>
  new Worker(new URL(import.meta.url), {
    workerData: { kind: KIND, input },
    env: {},
    execArgv: [],
    resourceLimits: {
      maxOldGenerationSizeMb: memoryMb,
      maxYoungGenerationSizeMb: 64,
      stackSizeMb: 4,
    },
    // What a library prints is about the file: it goes nowhere.
    stdout: true,
    stderr: true,
  });

export function startPlanWorker({
  size,
  parts,
  kind,
  fileName,
  tableLimits,
  today,
  choices,
  pageSize,
  readPart,
  onAsk,
  onProgress = () => {},
  memoryMb = PLAN_WORKER_LIMITS.memoryMb,
  timeoutMs = choices
    ? PLAN_WORKER_LIMITS.commitTimeoutMs
    : PLAN_WORKER_LIMITS.timeoutMs,
  limits = PLAN_WORKER_LIMITS.read,
  workerFactory = threadOf,
}) {
  let settle;
  const done = new Promise((resolve) => {
    settle = resolve;
  });
  const worker = workerFactory(
    {
      size,
      parts,
      kind,
      fileName,
      tableLimits,
      today,
      limits,
      choices,
      pageSize,
    },
    memoryMb,
  );
  worker.stdout?.resume();
  worker.stderr?.resume();
  let over = false;
  const end = (outcome) => {
    if (over) return;
    over = true;
    clearTimeout(timer);
    // The thread has ended before the outcome is acted on, so nothing is left running.
    Promise.resolve(worker.terminate())
      .catch(() => {})
      .then(() => settle(outcome));
  };
  const timer = setTimeout(() => end({ error: PLAN_FAILURES.time }), timeoutMs);
  timer.unref?.();
  worker.on("message", (message) => {
    if (over) return;
    if (message.need)
      readPart(message.need).then(
        (bytes) => {
          if (over) return;
          const own = new Uint8Array(bytes.byteLength);
          own.set(bytes);
          worker.postMessage(own.buffer, [own.buffer]);
        },
        (lost) => end({ error: PLAN_FAILURES.broken, lost }),
      );
    else if (message.ask)
      onAsk(message.ask).then(
        (answer) => {
          if (!over) worker.postMessage(answer ?? true);
        },
        (lost) => end({ error: PLAN_FAILURES.broken, lost }),
      );
    else if (message.progress) onProgress(message.progress);
    else if (message.result) end(message.result);
  });
  worker.on("error", (failure) =>
    end({
      error:
        failure?.code === "ERR_WORKER_OUT_OF_MEMORY"
          ? PLAN_FAILURES.memory
          : PLAN_FAILURES.broken,
    }),
  );
  worker.on("messageerror", () => end({ error: PLAN_FAILURES.broken }));
  worker.on("exit", () => end({ error: PLAN_FAILURES.broken }));
  return { done, stop: () => end({ stopped: true }) };
}
