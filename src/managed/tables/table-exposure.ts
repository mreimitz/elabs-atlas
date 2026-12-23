/**
 * DG-588: the one question after publishing. Choosing another row of a private table in a table
 * that moved to Public would show that row to everyone, so the server refuses the write until the
 * person says yes. The write waits here for the answer; `ExposureAsk` (table-exposure-ask.tsx)
 * shows it on the page. With no page to ask on, the answer is no.
 */

/** One private table, and what everyone would see of it newly. */
export interface Exposure {
  readonly documentId: string;
  readonly title: string;
  /** The names of the columns Public shows of it. */
  readonly columns: readonly string[];
  /** The first rows, by name. */
  readonly rows: readonly string[];
  readonly count: number;
}

export interface ExposureQuestion {
  readonly shows: readonly Exposure[];
  readonly answer: (yes: boolean) => void;
}

const texts = (list: unknown): string[] =>
  Array.isArray(list)
    ? list.filter((entry): entry is string => typeof entry === "string")
    : [];

/** The refusal's `shows`; an entry that names no table is left out. */
export function readExposures(list: unknown): Exposure[] {
  if (!Array.isArray(list)) return [];
  return list.flatMap((entry: unknown) => {
    const one = (entry ?? {}) as Record<string, unknown>;
    if (typeof one.documentId !== "string" || typeof one.title !== "string")
      return [];
    const rows = Array.isArray(one.rows)
      ? texts(one.rows.map((row: { text?: unknown } | null) => row?.text))
      : [];
    return [
      {
        documentId: one.documentId,
        title: one.title,
        columns: texts(one.columns),
        rows,
        count: typeof one.count === "number" ? one.count : rows.length,
      },
    ];
  });
}

let waiting: readonly ExposureQuestion[] = [];
let pages = 0;
const listeners = new Set<() => void>();
const set = (next: readonly ExposureQuestion[]) => {
  waiting = next;
  for (const listener of listeners) listener();
};

export const exposureQuestions = {
  /** The question to show now, or null. */
  get: (): ExposureQuestion | null => waiting[0] ?? null,
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
  /** A page that shows the questions; when the last one closes, what still waits is a no. */
  host(): () => void {
    pages += 1;
    return () => {
      pages -= 1;
      if (pages === 0) for (const question of waiting) question.answer(false);
    };
  },
};

/** Asks the person, after any question still open; true for their yes. */
export function askExposure(shows: readonly Exposure[]): Promise<boolean> {
  if (pages === 0) return Promise.resolve(false);
  return new Promise((resolve) => {
    const question: ExposureQuestion = {
      shows,
      answer(yes) {
        set(waiting.filter((one) => one !== question));
        resolve(yes);
      },
    };
    set([...waiting, question]);
  });
}
