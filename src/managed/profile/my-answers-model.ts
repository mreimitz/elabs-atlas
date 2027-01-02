/**
 * DG-615 milestones 3 and 4: the pure logic behind My answers and the administrator's Answers
 * section. React free: the words, grouping, selection, the state while erasure is switched off,
 * the export download and the repeat-until-done erase loop, so each is tested on its own.
 */
import { isManagedApiError, managedErrorMessage } from "../client";
import type {
  AnswerTable,
  AnswersClient,
  EraseOutcome,
  ErasureCounts,
  ErasureSwitch,
  MyAnswersPage,
  MyEraseBody,
} from "../answers-client";

export const ANSWERS_LABELS = {
  title: "My answers",
  description:
    "What you sent through forms, in the tables you can open. You can download a copy or erase your answers for good.",
  loading: "Loading your answers…",
  empty: "You have not sent any answers yet.",
  switchedOff: "Erasing answers is switched off on this server.",
  download: "Download my answers",
  downloading: "Preparing…",
  downloadFailed: "Your answers could not be downloaded.",
  eraseSelected: "Erase…",
  eraseAll: "Erase all my answers…",
  selectAnswer: (when: string) => `Select the answer from ${when}`,
  private: "Private",
  /** DG-590: an editor of the table changed it; who is not said. */
  changed: "Changed in the table",
  moreAnswers: "Show more",
  tableCount: (count: number) =>
    `${count} ${count === 1 ? "answer" : "answers"}`,
  noValue: "(empty)",
  dialogTitle: (count: number | null) =>
    count === null
      ? "Erase these answers?"
      : `Erase ${count} ${count === 1 ? "answer" : "answers"} for good?`,
  dialogAllTitle: "Erase all your answers for good?",
  dialogDescription:
    "The answers go for good, with their changes, link entries, comments and pictures.",
  counting: "Counting what will be erased…",
  uncounted: (count: number) =>
    `The changes, link entries, comments and pictures of ${count} more ${count === 1 ? "answer are" : "answers are"} not counted here; they go too.`,
  warnings: [
    "This cannot be undone.",
    "Downloads and copies other people made are out of reach.",
    "Backups keep the data until the backup window ends.",
  ],
  nothingToErase: "There is nothing to erase.",
  /** DG-590: the setting, not a promise: a daily job removes the changes, and it can be late. */
  deletedKept: (days: number) =>
    `Answers that were deleted are still kept: this server is set to keep their changes for up to ${days} days, until a daily clean-up after that removes them. Erasing all your answers includes those.`,
  /** DG-590: beside every count of all a person's answers; never how many of them. */
  includesDeleted: "This includes deleted answers that are still kept.",
  confirm: "Erase for good",
  erasing: "Erasing…",
  cancel: "Cancel",
  erased: (count: number) =>
    `${count} ${count === 1 ? "answer was" : "answers were"} erased`,
  partlyErased: (count: number) =>
    `${count} ${count === 1 ? "answer was" : "answers were"} erased before something went wrong. Open the list again to see what is left.`,
  notOwn:
    "One of these is not your answer any more, so nothing was erased. Reload the list and try again.",
  tooMany:
    "You have too many answers for one download. Atlas puts up to 10,000 in a file.",
  adminTitle: "Answers",
  adminDescription:
    "Only numbers are shown here, never what was answered or in which table.",
  adminSummary: (answers: number, tables: number) =>
    `${answers} ${answers === 1 ? "answer" : "answers"} in ${tables} ${tables === 1 ? "table" : "tables"}`,
  adminNone: "No answers.",
  adminErase: "Erase this person's answers…",
  adminDialogTitle: (name: string) => `Erase ${name}'s answers for good?`,
  adminErased: (count: number) =>
    `${count} ${count === 1 ? "answer was" : "answers were"} erased`,
} as const;

/** The plain sentence for a refused answers request; other errors use the shared wording. */
export function answersErrorMessage(error: unknown): string {
  if (isManagedApiError(error)) {
    if (error.code === "erasure-off") return ANSWERS_LABELS.switchedOff;
    if (error.code === "not-own-answer") return ANSWERS_LABELS.notOwn;
    if (error.code === "too-many-answers") return ANSWERS_LABELS.tooMany;
  }
  return managedErrorMessage(error);
}

/** Erase controls are disabled, with the one line, while the server switch is off. */
export function eraseState(erasure: ErasureSwitch | null): {
  disabled: boolean;
  line: string | null;
} {
  const off = erasure === "off";
  return { disabled: off, line: off ? ANSWERS_LABELS.switchedOff : null };
}

/** One page after another: a table seen on two pages keeps one entry with all its answers. */
export function mergePages(
  held: readonly AnswerTable[],
  page: Pick<MyAnswersPage, "tables">,
): AnswerTable[] {
  const merged = held.map((table) => ({
    ...table,
    answers: [...table.answers],
  }));
  for (const table of page.tables) {
    const same = merged.find((item) => item.tableId === table.tableId);
    if (!same) merged.push({ ...table, answers: [...table.answers] });
    else same.answers.push(...table.answers);
  }
  return merged;
}

export function totalAnswers(tables: readonly AnswerTable[]): number {
  return tables.reduce((sum, table) => sum + table.answers.length, 0);
}

/** A selection is a set of `tableId/rowId` keys. */
export type Selection = ReadonlySet<string>;

export const answerKey = (tableId: string, rowId: string) =>
  `${tableId}/${rowId}`;

export function toggleAnswer(
  selection: Selection,
  key: string,
  on: boolean,
): Selection {
  const next = new Set(selection);
  if (on) next.add(key);
  else next.delete(key);
  return next;
}

/** Selected answers that are still listed, as the erase request names them (at most 500). */
export const ERASE_NAMED_MAX = 500;
export function selectedBody(
  tables: readonly AnswerTable[],
  selection: Selection,
): MyEraseBody | null {
  const answers = tables.flatMap((table) =>
    table.answers
      .filter((answer) => selection.has(answerKey(table.tableId, answer.rowId)))
      .map((answer) => ({ tableId: table.tableId, rowId: answer.rowId })),
  );
  return answers.length === 0 ? null : { answers };
}

export function selectedCount(
  tables: readonly AnswerTable[],
  selection: Selection,
): number {
  const body = selectedBody(tables, selection);
  return body && "answers" in body ? body.answers.length : 0;
}

/** What the confirm dialog lists before anything is erased: the dry-run counts, in words. */
export function countLines(counts: ErasureCounts): string[] {
  const part = (n: number, one: string, many: string) =>
    `${n} ${n === 1 ? one : many}`;
  return [
    part(counts.answers, "answer", "answers") +
      ` in ${part(counts.tables, "table", "tables")}`,
    part(counts.changes, "recorded change", "recorded changes"),
    part(counts.links, "link entry", "link entries"),
    part(counts.threads, "comment thread", "comment threads"),
    part(counts.pictures, "picture", "pictures"),
    ...(counts.uncounted > 0
      ? [ANSWERS_LABELS.uncounted(counts.uncounted)]
      : []),
  ];
}

export interface EraseRun {
  erased: number;
  /** Set when the loop stopped on a refusal or a failure; `erased` is what went before. */
  error: unknown | null;
}

/**
 * Erase in rounds: the server erases a bounded number per request and says how many remain. The
 * loop repeats while `remaining > 0` and stops on the first error, keeping what was erased. A
 * round that erased nothing while answers remain stops too, so the loop cannot spin.
 */
export async function eraseUntilDone(
  step: () => Promise<EraseOutcome>,
  onProgress?: (erased: number) => void,
): Promise<EraseRun> {
  let erased = 0;
  for (;;) {
    let outcome: EraseOutcome;
    try {
      outcome = await step();
    } catch (error) {
      return { erased, error };
    }
    erased += outcome.erased;
    onProgress?.(erased);
    if (outcome.remaining <= 0) return { erased, error: null };
    if (outcome.erased === 0)
      return {
        erased,
        error: new Error("Atlas could not erase the rest of the answers."),
      };
  }
}

/** The export: asks the server for the file and hands it to `save`. Works while erasure is off. */
export async function downloadMyAnswers(
  client: Pick<AnswersClient, "exportMine">,
  save: (text: string, fileName: string) => void,
): Promise<void> {
  const file = await client.exportMine();
  save(file.text, file.fileName);
}

/** The browser's save: a Blob link click. */
export function saveJson(text: string, fileName: string): void {
  const url = URL.createObjectURL(
    new Blob([text], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url));
}

/** A cell as one short line. */
export function cellText(value: unknown): string {
  if (value === null || value === undefined || value === "")
    return ANSWERS_LABELS.noValue;
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean")
    return String(value);
  return JSON.stringify(value);
}

/** The list as the page holds it: what is loaded and where the next page starts. */
export type HeldAnswers = Pick<
  MyAnswersPage,
  "erasure" | "deletedKeptDays" | "tables" | "nextCursor"
>;

/**
 * "Show more": the page after the held one, appended (a table on both pages keeps one entry).
 * `null` when there is no next page, and then nothing is asked.
 */
export async function loadNextPage(
  client: Pick<AnswersClient, "listMine">,
  held: HeldAnswers,
): Promise<HeldAnswers | null> {
  if (!held.nextCursor) return null;
  const page = await client.listMine({ cursor: held.nextCursor });
  return {
    erasure: page.erasure,
    deletedKeptDays: page.deletedKeptDays,
    nextCursor: page.nextCursor,
    tables: mergePages(held.tables, page),
  };
}

/**
 * A selection goes to the server in requests of at most `ERASE_NAMED_MAX` named answers; `all`
 * is one request (the server bounds it and says how many remain).
 */
export function splitBody(
  body: MyEraseBody,
  max: number = ERASE_NAMED_MAX,
): MyEraseBody[] {
  if (!("answers" in body)) return [body];
  const parts: MyEraseBody[] = [];
  for (let at = 0; at < body.answers.length; at += max)
    parts.push({ answers: body.answers.slice(at, at + max) });
  return parts;
}

const ZERO_COUNTS: ErasureCounts = {
  answers: 0,
  tables: 0,
  changes: 0,
  links: 0,
  threads: 0,
  pictures: 0,
  uncounted: 0,
};

/** The dry run of every request, added up. Tables are counted per request, so never lower. */
export async function previewBodies(
  client: Pick<AnswersClient, "previewMyErase">,
  bodies: readonly MyEraseBody[],
): Promise<ErasureCounts> {
  const total = { ...ZERO_COUNTS };
  for (const body of bodies) {
    const counts = await client.previewMyErase(body);
    for (const key of Object.keys(total) as (keyof ErasureCounts)[])
      total[key] += counts[key];
  }
  return total;
}

/** Erase every request in turn, each repeated while answers remain; stop on the first error. */
export async function eraseBodies(
  client: Pick<AnswersClient, "eraseMine">,
  bodies: readonly MyEraseBody[],
): Promise<EraseRun> {
  let erased = 0;
  for (const body of bodies) {
    const run = await eraseUntilDone(() => client.eraseMine(body));
    erased += run.erased;
    if (run.error !== null) return { erased, error: run.error };
  }
  return { erased, error: null };
}
