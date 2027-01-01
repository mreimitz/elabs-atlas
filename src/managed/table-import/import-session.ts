/**
 * DG-592 (slice 592-E): one import from the chosen file to its plan, without React. The file is
 * sent in the parts the server asks for, two at a time, each read with `slice`; then the server
 * is asked how far it is until the plan is there. Every choice of a file and every Stop starts a
 * new run, and an answer to an older run changes nothing.
 */
import type { ManagedClient } from "../client";
import { isManagedApiError, type ManagedApiError } from "../client";
import { newUuid } from "../uuid";
import type { TableImport, TableImportPlan } from "./import-model";

export type ImportApi = Pick<
  ManagedClient,
  | "startTableImport"
  | "sendTableImportPart"
  | "finishTableImport"
  | "readTableImport"
  | "stopTableImport"
>;

export type ImportState =
  | { phase: "choose"; problem: string | null }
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
    }
  | {
      phase: "failed";
      fileName: string;
      message: string;
      /** `resume` goes on with what is missing, `again` starts over with the same file. */
      retry: "resume" | "again" | null;
      /** Another import of this person keeps this one from starting. */
      other?: { importId: string; folderId: string };
      /** That other import is being stopped. */
      stopping?: boolean;
    };

export const ACCEPTED = ".xlsx,.xlsm,.csv";
export const PARTS_AT_ONCE = 2;
const PART_WAITS = [500, 1000, 2000];
const CALL_WAITS = [1000, 2000, 4000];
const BUSY_WAIT = 10_000;
const BUSY_TRIES = 18;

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

class Stale extends Error {}

export interface ImportSessionOptions {
  sleep?: (ms: number) => Promise<void>;
  newKey?: () => string;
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
  /** Starts and stops still under way; a new start waits for them. */
  private settled: Promise<unknown> = Promise.resolve();
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly newKey: () => string;

  constructor(
    private readonly api: ImportApi,
    public folderId: string,
    {
      sleep = (ms) => new Promise((done) => setTimeout(done, ms)),
      newKey = newUuid,
    }: ImportSessionOptions = {},
  ) {
    this.into = folderId;
    this.sleep = sleep;
    this.newKey = newKey;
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

  /** Whether closing would throw away a file that is being sent or read. */
  busy(): boolean {
    return this.state.phase === "sending" || this.state.phase === "reading";
  }

  /** A file chosen or dropped. Whatever ran before is stopped. */
  choose(file: File): Promise<void> {
    this.discard();
    const refused = refusedFile(file);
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
    return this.go();
  }

  /** Stops the other import that holds this one back, then starts this file again. */
  async stopOther(): Promise<void> {
    const state = this.state;
    const file = this.file;
    if (state.phase !== "failed" || !state.other || state.stopping || !file)
      return;
    const run = ++this.run;
    this.set({ ...state, stopping: true });
    try {
      await this.api.stopTableImport(
        state.other.folderId,
        state.other.importId,
      );
    } catch (error) {
      // Gone already is as good as stopped.
      if (!isManagedApiError(error) || error.status !== 404) {
        if (run === this.run)
          this.set({ ...state, message: MESSAGES.stopFailed });
        return;
      }
    }
    if (run === this.run) await this.choose(file);
  }

  /** Stop: back to choosing; the server forgets the import. */
  stop(): void {
    const id = this.discard();
    this.set({ phase: "choose", problem: null });
    if (!id) return;
    const run = this.run;
    void this.settled.then((ok) => {
      if (ok === false && run === this.run)
        this.set({ phase: "choose", problem: MESSAGES.stopFailed });
    });
  }

  /** The plan was taken over by "Create workbook": the import is no longer this window's. */
  handOver(): void {
    this.importId = null;
  }

  /** Ends the run and tells the server to forget its import. Answers that import's id. */
  private discard(): string | null {
    this.run += 1;
    this.abort.abort();
    this.abort = new AbortController();
    const id = this.importId;
    this.importId = null;
    this.file = null;
    this.have = new Set();
    if (id) this.forget(id);
    return id;
  }

  private forget(importId: string): void {
    const folder = this.into;
    const before = this.settled;
    this.settled = before.then(() =>
      this.api.stopTableImport(folder, importId).then(
        () => true,
        (error: unknown) => isManagedApiError(error) && error.status === 404,
      ),
    );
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
    await this.settled;
    this.check(run);
    const folder = this.into;
    const request = this.api.startTableImport(
      folder,
      { fileName: file.name, bytes: file.size },
      this.key,
    );
    const before = this.settled;
    this.settled = Promise.all([
      before,
      request.then(
        async (started) => {
          if (run !== this.run)
            await this.api
              .stopTableImport(folder, started.importId)
              .catch(() => {});
        },
        () => {},
      ),
    ]);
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
        // Rows are written only once the workbook is being made, which this window never begins.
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
    for (let tried = 0; ; tried += 1) {
      try {
        return await this.retried(run, async () => {
          try {
            return await this.api.finishTableImport(
              this.into,
              this.importId!,
              this.abort.signal,
            );
          } catch (error) {
            // A busy server is waited for below, longer than a lost connection.
            if (isManagedApiError(error) && error.status === 429)
              throw new Busy(error);
            throw error;
          }
        });
      } catch (error) {
        if (!(error instanceof Busy)) throw error;
        if (tried >= BUSY_TRIES) throw error.refusal;
        this.set({
          phase: "reading",
          fileName: file.name,
          stage: null,
          rows: 0,
          waiting: true,
        });
        await this.wait(run, BUSY_WAIT);
      }
    }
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

/** A 429 from `finish`, kept apart from the short retries. */
class Busy extends Error {
  constructor(readonly refusal: ManagedApiError) {
    super("busy");
  }
}
