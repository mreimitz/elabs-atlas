/**
 * DG-592 (slice 592-E): one import from the chosen file to its workbook, without React. The file
 * is sent in the parts the server asks for, two at a time, each read with `slice`; then the
 * server is asked how far it is until the plan is there, and after Create until the workbook is.
 * Every choice of a file, every Create and every Stop starts a new run, and an answer to an older
 * run changes nothing.
 */
import type { ManagedClient } from "../client";
import { isManagedApiError, type ManagedApiError } from "../client";
import { newUuid } from "../uuid";
import type {
  TableImport,
  TableImportChoices,
  TableImportPlan,
} from "./import-model";
import { keptRows } from "./plan-view";

export type ImportApi = Pick<
  ManagedClient,
  | "startTableImport"
  | "sendTableImportPart"
  | "finishTableImport"
  | "commitTableImport"
  | "readTableImport"
  | "stopTableImport"
>;

type Other = { importId: string; folderId: string };

export type ImportState =
  | {
      phase: "choose";
      problem: string | null;
      /** What became of an import that was stopped while its workbook was being made. */
      notice?: string;
    }
  | { phase: "sending"; fileName: string; percent: number }
  | {
      phase: "reading";
      fileName: string;
      stage: "reading" | "comparing" | null;
      rows: number;
      /** The server works on another file; this one is tried again. */
      waiting: boolean;
    }
  | {
      phase: "ready";
      fileName: string;
      importId: string;
      plan: TableImportPlan;
      /** Why the last Create did not begin; the choices are as they were. */
      problem?: string;
      /** Another import of this person keeps the workbook from being made. */
      other?: Other;
      /** That other import is being stopped. */
      stopping?: boolean;
    }
  | {
      phase: "making";
      fileName: string;
      rows: number;
      /** All rows that will be written; null when the plan does not say. */
      of: number | null;
      /** The server works on another file; this one is tried again. */
      waiting: boolean;
      /** Stop was pressed and the server has not answered yet. */
      stopping?: boolean;
    }
  | ({ phase: "done"; fileName: string } & NonNullable<TableImport["result"]>)
  | {
      phase: "failed";
      fileName: string;
      message: string;
      /** `resume` goes on with what is missing, `again` starts over with the same file. */
      retry: "resume" | "again" | null;
      /** Another import of this person keeps this one from starting. */
      other?: Other;
      /** That other import is being stopped. */
      stopping?: boolean;
      /** The workbook may still be being made; `resume` asks how far it is. */
      making?: boolean;
      /** Why the file chosen last was not taken; the import before it goes on. */
      problem?: string;
    };

export const ACCEPTED = ".xlsx,.xlsm,.csv";
export const PARTS_AT_ONCE = 2;
const PART_WAITS = [500, 1000, 2000];
const CALL_WAITS = [1000, 2000, 4000];
const BUSY_WAIT = 10_000;
const BUSY_TRIES = 18;
/** How long a stop may stay unanswered, and how long a look before it. */
const STOP_LIMIT = 15_000;
const LOOK_LIMIT = 5_000;

/** The largest file the server takes unless it is set otherwise; a larger one it refuses itself. */
export const FILE_BYTES_MAX = 200 * 1024 * 1024;
export const FILE_LIMIT_TEXT = `.xlsx, .xlsm or .csv, at most ${FILE_BYTES_MAX / 1024 / 1024} MiB.`;

export const MESSAGES = {
  type: "Atlas imports Excel (.xlsx, .xlsm) and CSV files.",
  empty: "The file is empty.",
  signedOut: "You are signed out. Sign in and choose the file again.",
  noRight: "You may no longer add a workbook to this folder.",
  noFolder: "This folder is no longer there.",
  over: "This import is over: Atlas keeps an unused import for 30 minutes. Start it again.",
  connection:
    "Atlas could not be reached. Try again goes on with what is still missing.",
  busy: "Atlas is working out another file. Try again shortly.",
  stopFailed:
    "Atlas could not stop the import. It is removed after 30 minutes by itself.",
  stopUnanswered:
    "Atlas did not answer, so the import may still be going on. You can start another one.",
  otherUnanswered:
    "Atlas did not answer, so the other import may still be going on. Try again shortly.",
  stopped:
    "The import is stopped. If Atlas had just finished, the workbook is in the folder.",
  stoppedUnmade: "The import is stopped. No workbook was made.",
  stopUnsure:
    "Atlas did not confirm the stop, so the workbook may still be made. Look in the folder before you import the file again.",
  makingConnection:
    "Atlas could not be reached. The workbook may still be being made. Try again shows how far it is.",
  makingStill:
    "The workbook may still be being made. Try again shows how far it is.",
  makingSignedOut:
    "You are signed out. The workbook may still be made. Sign in and look in the folder before you import the file again.",
  makingNoRight:
    "You may no longer add a workbook to this folder. If it was finished before that, it is in the folder.",
  makingGone:
    "This import is no longer there. Look in the folder before you import the file again.",
};

/** Why a file is refused before anything is sent, else null. */
export function refusedFile(file: {
  name: string;
  size: number;
}): string | null {
  if (!/.\.(xlsx|xlsm|csv)$/i.test(file.name)) return MESSAGES.type;
  return file.size === 0 ? MESSAGES.empty : null;
}

/** How long to wait before the state is asked for the `asked`-th time. */
export function pollWait(asked: number): number {
  return asked < 15 ? 1000 : asked < 45 ? 2000 : 4000;
}

const passing = (error: unknown): boolean =>
  isManagedApiError(error) &&
  (error.retryable ||
    error.status >= 500 ||
    error.code === "invalid-response" ||
    error.code === "csrf-invalid");

/** Whether the server may have taken a call that ended in this error. */
const mayHaveArrived = (error: unknown): boolean =>
  !isManagedApiError(error) ||
  error.status === 0 ||
  error.status >= 500 ||
  error.code === "invalid-response";

class Stale extends Error {}

/** How a stop ended. `gone`: the server no longer knew the import. */
type Ended = "stopped" | "gone" | "refused" | "unanswered";
const over = (ended: Ended): boolean => ended === "stopped" || ended === "gone";

type Ready = Extract<ImportState, { phase: "ready" }>;

export interface ImportSessionOptions {
  sleep?: (ms: number) => Promise<void>;
  newKey?: () => string;
  /** Calls `over` after `ms` unless the function it answers is called first. */
  limit?: (ms: number, over: () => void) => () => void;
}

export class ImportSession {
  state: ImportState = { phase: "choose", problem: null };
  private listeners = new Set<() => void>();
  private run = 0;
  private abort = new AbortController();
  private file: File | null = null;
  private key = "";
  private importId: string | null = null;
  /** The folder of the file at work; `folderId` is where the next one goes. */
  private into: string;
  /** Parts the server has, by number. */
  private have = new Set<number>();
  /** Starts and stops still under way; a new start waits for them, but not for ever. */
  private settled: Promise<Ended> = Promise.resolve("stopped");
  /** The plan as it was shown, to come back to when Create is refused. */
  private planned: Ready | null = null;
  /** The last Create. The same choices keep their key, so that nothing is made twice. */
  private made: {
    text: string;
    choices: TableImportChoices;
    key: string;
    /** The server may have begun. */
    begun: boolean;
    /** The server took it: whatever it refuses later, the workbook may be being made. */
    taken: boolean;
  } | null = null;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly newKey: () => string;
  private readonly limit: NonNullable<ImportSessionOptions["limit"]>;

  constructor(
    private readonly api: ImportApi,
    public folderId: string,
    {
      sleep = (ms) => new Promise((done) => setTimeout(done, ms)),
      newKey = newUuid,
      limit = (ms, past) => {
        const timer = setTimeout(past, ms);
        return () => clearTimeout(timer);
      },
    }: ImportSessionOptions = {},
  ) {
    this.into = folderId;
    this.sleep = sleep;
    this.newKey = newKey;
    this.limit = limit;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  snapshot = (): ImportState => this.state;

  private set(state: ImportState) {
    this.state = state;
    for (const listener of this.listeners) listener();
  }

  /**
   * Whether closing, or taking another file, may stop work that is under way: a file that is
   * being sent or read, or a workbook that is or may still be being made, also where trying
   * again is no longer possible.
   */
  busy(): boolean {
    const { state } = this;
    return (
      state.phase === "sending" ||
      state.phase === "reading" ||
      (state.phase === "making" && !state.stopping) ||
      (state.phase === "failed" && !!state.making && this.importId !== null)
    );
  }

  /**
   * A file chosen or dropped. Whatever ran before is stopped, but a file that Atlas does not
   * import stops no workbook that may still be being made.
   */
  choose(file: File): Promise<void> {
    const refused = refusedFile(file);
    const { state } = this;
    if (refused && state.phase === "failed" && this.busy()) {
      this.set({ ...state, problem: refused });
      return Promise.resolve();
    }
    this.discard();
    if (refused) {
      this.set({ phase: "choose", problem: refused });
      return Promise.resolve();
    }
    this.file = file;
    this.into = this.folderId;
    this.key = this.newKey();
    return this.go();
  }

  /** Try again, after `failed`. */
  retry(): Promise<void> {
    const state = this.state;
    if (state.phase !== "failed" || !state.retry || !this.file)
      return Promise.resolve();
    if (state.retry === "again") {
      const file = this.file;
      return this.choose(file);
    }
    return state.making ? this.make() : this.go();
  }

  /** Create: makes the workbook of the plan that is shown. */
  create(choices: TableImportChoices): Promise<void> {
    const { state } = this;
    if (state.phase !== "ready" || state.stopping) return Promise.resolve();
    const { fileName, importId, plan } = state;
    this.planned = { phase: "ready", fileName, importId, plan };
    const text = JSON.stringify(choices);
    if (this.made?.text !== text)
      this.made = {
        text,
        choices,
        key: this.newKey(),
        begun: false,
        taken: false,
      };
    return this.make();
  }

  /**
   * Stops the other import that holds this one back. A file that was not started is then started
   * again; a plan that is shown waits for Create.
   */
  async stopOther(): Promise<void> {
    const state = this.state;
    const file = this.file;
    if (state.phase !== "failed" && state.phase !== "ready") return;
    if (!state.other || state.stopping || !file) return;
    const run = ++this.run;
    this.set({ ...state, stopping: true });
    const ended = await this.ended(state.other.folderId, state.other.importId);
    if (run !== this.run) return;
    if (over(ended)) {
      if (state.phase === "failed") return this.choose(file);
      const { fileName, importId, plan } = state;
      this.set({ phase: "ready", fileName, importId, plan });
      return;
    }
    const message =
      ended === "unanswered" ? MESSAGES.otherUnanswered : MESSAGES.stopFailed;
    this.set(
      state.phase === "failed"
        ? { ...state, message }
        : { ...state, problem: message },
    );
  }

  /** Stop: back to choosing; the server forgets the import. */
  stop(): void {
    if (this.state.phase === "making") {
      void this.stopMaking(this.state);
      return;
    }
    this.discard();
    this.set({ phase: "choose", problem: null });
    const run = this.run;
    void this.within(this.settled, STOP_LIMIT).then((ended) => {
      if (run !== this.run || (ended && over(ended))) return;
      this.set({
        phase: "choose",
        problem:
          ended === "refused" ? MESSAGES.stopFailed : MESSAGES.stopUnanswered,
      });
    });
  }

  /** The window goes away: everything of this import that is not finished is stopped. */
  close(): void {
    this.discard();
    this.set({ phase: "choose", problem: null });
  }

  /**
   * Stop while the workbook is being made. The server answers a stop the same way whether or not
   * the workbook was finished by then, so it is asked first; what may have happened between the
   * two calls is said.
   */
  private async stopMaking(
    state: Extract<ImportState, { phase: "making" }>,
  ): Promise<void> {
    if (state.stopping || !this.importId) return;
    const run = ++this.run;
    this.abort.abort();
    this.abort = new AbortController();
    this.set({ ...state, stopping: true });
    const folder = this.into;
    const importId = this.importId;
    let current: TableImport | null = null;
    let gone = false;
    try {
      current = await this.within(
        this.api.readTableImport(folder, importId, this.abort.signal),
        LOOK_LIMIT,
      );
    } catch (error) {
      gone = isManagedApiError(error) && error.status === 404;
    }
    if (run !== this.run) return;
    if (current?.state === "done" && current.result) {
      this.finished(state.fileName, current.result);
      return;
    }
    const ended = gone ? "gone" : await this.forget(importId);
    if (run !== this.run) return;
    // A stop that did end it needs no second one when the window closes.
    this.importId = null;
    this.discard();
    if (ended !== "stopped")
      this.set({ phase: "choose", problem: MESSAGES.stopUnsure });
    else
      this.set({
        phase: "choose",
        problem: null,
        notice:
          current?.state === "failed"
            ? MESSAGES.stoppedUnmade
            : MESSAGES.stopped,
      });
  }

  /** Ends the run and tells the server to forget its import. */
  private discard(): void {
    this.run += 1;
    this.abort.abort();
    this.abort = new AbortController();
    const id = this.importId;
    this.importId = null;
    this.file = null;
    this.have = new Set();
    this.planned = null;
    this.made = null;
    if (id) void this.forget(id);
  }

  /** What `work` gives, or null when that takes longer than `ms`. */
  private within<T>(work: Promise<T>, ms: number): Promise<T | null> {
    return new Promise((resolve, reject) => {
      const cancel = this.limit(ms, () => resolve(null));
      work.then(
        (value) => {
          cancel();
          resolve(value);
        },
        (error: unknown) => {
          cancel();
          reject(error);
        },
      );
    });
  }

  private async ended(folder: string, importId: string): Promise<Ended> {
    try {
      const answered = await this.within(
        this.api.stopTableImport(folder, importId).then(() => true),
        STOP_LIMIT,
      );
      return answered ? "stopped" : "unanswered";
    } catch (error) {
      // Gone already is as good as stopped.
      return isManagedApiError(error) && error.status === 404
        ? "gone"
        : "refused";
    }
  }

  private forget(importId: string): Promise<Ended> {
    const ended = this.ended(this.into, importId);
    this.settled = this.both(this.settled, ended);
    return ended;
  }

  /** The worse of the two, once both are known. */
  private async both(one: Promise<Ended>, two: Promise<Ended>): Promise<Ended> {
    const [first, second] = await Promise.all([one, two]);
    return over(second) ? first : second;
  }

  private check(run: number): void {
    if (run !== this.run) throw new Stale();
  }

  private async wait(run: number, ms: number): Promise<void> {
    await this.sleep(ms);
    this.check(run);
  }

  private async go(): Promise<void> {
    const run = ++this.run;
    const file = this.file!;
    try {
      let current: TableImport;
      if (this.importId === null) {
        this.set({ phase: "sending", fileName: file.name, percent: 0 });
        current = await this.start(run, file);
      } else {
        this.showSending(file, null);
        current = await this.retried(run, () =>
          this.api.readTableImport(
            this.into,
            this.importId!,
            this.abort.signal,
          ),
        );
      }
      await this.follow(run, file, current);
    } catch (error) {
      if (error instanceof Stale || run !== this.run) return;
      this.fail(file.name, error);
    }
  }

  /** The start is never aborted: a run that is over still learns the id it must stop. */
  private async start(run: number, file: File): Promise<TableImport> {
    // A stop the server does not answer holds nothing back: if that import still runs, the
    // server says so and it can be stopped again.
    await this.within(this.settled, STOP_LIMIT);
    this.check(run);
    this.settled = Promise.resolve("stopped");
    const folder = this.into;
    const request = this.api.startTableImport(
      folder,
      { fileName: file.name, bytes: file.size },
      this.key,
    );
    this.settled = this.both(
      this.settled,
      request.then(
        (started): Ended | Promise<Ended> =>
          run === this.run ? "stopped" : this.ended(folder, started.importId),
        () => "stopped",
      ),
    );
    const started = await request;
    this.check(run);
    this.importId = started.importId;
    return started;
  }

  private async follow(
    run: number,
    file: File,
    current: TableImport,
  ): Promise<void> {
    let resent = false;
    while (current.state === "uploading") {
      await this.send(run, file, current);
      try {
        current = await this.finish(run, file);
      } catch (error) {
        // The server misses parts this window took for sent: ask it which, once.
        if (resent || !isManagedApiError(error) || error.status !== 409)
          throw error;
        resent = true;
        this.have = new Set();
        current = await this.retried(run, () =>
          this.api.readTableImport(
            this.into,
            this.importId!,
            this.abort.signal,
          ),
        );
      }
    }
    for (let asked = 0; current.state === "planning"; asked += 1) {
      const { stage, rowsRead, rowsCompared } = current.progress;
      this.set({
        phase: "reading",
        fileName: file.name,
        // Rows are written only after Create, in the phase `making`.
        stage: stage === "writing" ? null : stage,
        rows: stage === "comparing" ? rowsCompared : rowsRead,
        waiting: false,
      });
      await this.wait(run, pollWait(asked));
      current = await this.retried(run, () =>
        this.api.readTableImport(this.into, this.importId!, this.abort.signal),
      );
    }
    if (current.state === "ready" && current.plan)
      this.set({
        phase: "ready",
        fileName: file.name,
        importId: current.importId,
        plan: current.plan,
      });
    else
      this.set({
        phase: "failed",
        fileName: file.name,
        message: current.error?.message ?? MESSAGES.over,
        retry:
          !current.error || current.error.code === "interrupted"
            ? "again"
            : null,
      });
  }

  /** One call, made again a few times while the refusal may pass. */
  private async retried<T>(
    run: number,
    call: () => Promise<T>,
    waits: readonly number[] = CALL_WAITS,
  ): Promise<T> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        const answer = await call();
        this.check(run);
        return answer;
      } catch (error) {
        this.check(run);
        if (attempt >= waits.length || !passing(error)) throw error;
        await this.wait(run, waits[attempt]!);
      }
    }
  }

  private showSending(file: File, partBytes: number | null): void {
    let sent = 0;
    if (partBytes)
      for (const number of this.have)
        sent += Math.min(partBytes, file.size - (number - 1) * partBytes);
    this.set({
      phase: "sending",
      fileName: file.name,
      percent: Math.floor((sent / file.size) * 100),
    });
  }

  private async send(
    run: number,
    file: File,
    current: TableImport,
  ): Promise<void> {
    const { partBytes, parts } = current;
    for (const number of current.progress.partsReceived ?? [])
      this.have.add(number);
    const missing = Array.from({ length: parts }, (_, at) => at + 1).filter(
      (number) => !this.have.has(number),
    );
    this.showSending(file, partBytes);
    let failure: { error: unknown } | null = null;
    const worker = async () => {
      while (!failure && run === this.run) {
        const number = missing.shift();
        if (number === undefined) return;
        const from = (number - 1) * partBytes;
        try {
          await this.retried(
            run,
            () =>
              this.api.sendTableImportPart(
                this.into,
                current.importId,
                number,
                file.slice(from, from + partBytes),
                this.abort.signal,
              ),
            PART_WAITS,
          );
        } catch (error) {
          failure ??= { error };
          return;
        }
        this.have.add(number);
        this.showSending(file, partBytes);
      }
    };
    await Promise.all(Array.from({ length: PARTS_AT_ONCE }, worker));
    this.check(run);
    const failed = failure as { error: unknown } | null;
    if (failed) throw failed.error;
  }

  /** Says the file has arrived; waits while the server works on another one. */
  private async finish(run: number, file: File): Promise<TableImport> {
    return this.patient(
      run,
      () =>
        this.api.finishTableImport(
          this.into,
          this.importId!,
          this.abort.signal,
        ),
      () =>
        this.set({
          phase: "reading",
          fileName: file.name,
          stage: null,
          rows: 0,
          waiting: true,
        }),
    );
  }

  /** One call, made again for a good while as long as the server works on another file. */
  private async patient(
    run: number,
    call: () => Promise<TableImport>,
    waiting: () => void,
  ): Promise<TableImport> {
    for (let tried = 0; ; tried += 1) {
      try {
        return await this.retried(run, async () => {
          try {
            return await call();
          } catch (error) {
            // A busy server is waited for below, longer than a lost connection.
            if (isManagedApiError(error) && error.status === 429)
              throw new Busy(error);
            throw error;
          }
        });
      } catch (error) {
        if (!(error instanceof Busy)) throw error;
        // Another import of this person does not pass by waiting; they can stop it.
        if (tried >= BUSY_TRIES || error.refusal.runningImport)
          throw error.refusal;
        waiting();
        await this.wait(run, BUSY_WAIT);
      }
    }
  }

  /** Create, or a look at how far it is: the same key and choices begin nothing twice. */
  private async make(): Promise<void> {
    const planned = this.planned!;
    const made = this.made!;
    const run = ++this.run;
    const making = (rows: number, waiting = false) => {
      const of = keptRows(planned.plan, new Set(made.choices.leftOut));
      this.set({
        phase: "making",
        fileName: planned.fileName,
        rows,
        of: of !== null && rows <= of ? of : null,
        waiting,
      });
    };
    const read = () =>
      this.api.readTableImport(this.into, planned.importId, this.abort.signal);
    making(0);
    /** Create has its answer; what fails from here on is a look at the import. */
    let reading = false;
    try {
      let current: TableImport;
      try {
        current = await this.patient(
          run,
          () =>
            this.api
              .commitTableImport(
                this.into,
                planned.importId,
                made.choices,
                made.key,
                this.abort.signal,
              )
              .catch((error: unknown) => {
                if (mayHaveArrived(error)) made.begun = true;
                throw error;
              }),
          () => making(0, true),
        );
      } catch (error) {
        if (!isManagedApiError(error) || error.status !== 409) throw error;
        // Begun already, or not ready for it: the import itself says which.
        made.begun = true;
        reading = true;
        current = await this.retried(run, read);
        if (current.state === "ready") {
          made.begun = false;
          this.set({ ...planned, problem: error.message });
          return;
        }
      }
      made.begun = true;
      made.taken = true;
      reading = true;
      for (let asked = 0; current.state === "committing"; asked += 1) {
        making(current.progress.rowsWritten);
        await this.wait(run, pollWait(asked));
        current = await this.retried(run, read);
      }
      if (current.state === "done" && current.result) {
        this.finished(planned.fileName, current.result);
        return;
      }
      const { error } = current;
      this.set({
        phase: "failed",
        fileName: planned.fileName,
        message: error?.message ?? MESSAGES.makingGone,
        // The file was read once, so sending it again leads back to its plan.
        retry: error ? "again" : null,
      });
    } catch (error) {
      if (error instanceof Stale || run !== this.run) return;
      this.failMaking(planned, made, reading, error);
    }
  }

  /** The workbook is there. The import is over, so closing the window stops nothing. */
  private finished(
    fileName: string,
    result: NonNullable<TableImport["result"]>,
  ): void {
    this.importId = null;
    this.discard();
    this.set({ phase: "done", fileName, ...result });
  }

  private failMaking(
    planned: Ready,
    { begun, taken }: { begun: boolean; taken: boolean },
    reading: boolean,
    error: unknown,
  ): void {
    const status = isManagedApiError(error) ? error.status : 0;
    const said = isManagedApiError(error) ? error.message : "";
    const other = isManagedApiError(error) ? error.runningImport : null;
    const refused = [400, 413, 422, 429].includes(status);
    // Create itself was refused before anything began: the plan and every choice stay. A busy
    // server says nothing about a Create before this one that got no answer.
    if (refused && !reading && !taken && !(status === 429 && begun && !other)) {
      this.set({ ...planned, problem: said, ...(other ? { other } : {}) });
      return;
    }
    let message = MESSAGES.makingConnection;
    let retry: "resume" | "again" | null = "resume";
    if (status === 401)
      [message, retry] = [
        begun ? MESSAGES.makingSignedOut : MESSAGES.signedOut,
        null,
      ];
    else if (status === 403 && !passing(error))
      [message, retry] = [
        begun ? MESSAGES.makingNoRight : MESSAGES.noRight,
        null,
      ];
    else if (status === 404)
      [message, retry] = begun
        ? [MESSAGES.makingGone, null]
        : [MESSAGES.over, "again"];
    else if (refused) message = `${said} ${MESSAGES.makingStill}`.trim();
    else if (!passing(error) && said) message = said;
    if (status === 404) this.importId = null;
    this.set({
      phase: "failed",
      fileName: planned.fileName,
      message,
      retry,
      ...(begun || retry === "resume" ? { making: true } : {}),
    });
  }

  private fail(fileName: string, error: unknown): void {
    const started = this.importId !== null;
    let message = MESSAGES.connection;
    let retry: "resume" | "again" | null = "resume";
    if (isManagedApiError(error)) {
      const { status } = error;
      if (status === 401) [message, retry] = [MESSAGES.signedOut, null];
      else if (status === 403) [message, retry] = [MESSAGES.noRight, null];
      else if (status === 404)
        [message, retry] = started
          ? [MESSAGES.over, "again"]
          : [MESSAGES.noFolder, null];
      else if (status === 413 || status === 415 || status === 422)
        [message, retry] = [error.message, null];
      else if (status === 429)
        [message, retry] = [error.message, started ? "resume" : "again"];
      else if (!passing(error)) message = error.message;
    }
    // An import that is over holds nothing to stop.
    if (retry === "again") this.importId = null;
    const other =
      !started && isManagedApiError(error) ? error.runningImport : null;
    this.set({
      phase: "failed",
      fileName,
      message,
      retry,
      ...(other ? { other } : {}),
    });
  }
}

/** A 429 from `finish` or Create, kept apart from the short retries. */
class Busy extends Error {
  constructor(readonly refusal: ManagedApiError) {
    super("busy");
  }
}
