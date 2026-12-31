/**
 * DG-584: a copy of a table asks first whether the rows come along. The ask is a small store the
 * copy waits on (`askCopyRows`) and the action host answers through `CopyRowsDialog`; any other
 * kind of document never asks and never sends a `rows` choice.
 */
import { createStore } from "../state/create-store";

/** The server's `rows` choice for a table copy. */
export type CopyRows = "with" | "empty";

export const COPY_ROWS_LABELS = {
  title: (title: string) => `Copy ${title}`,
  description: "Choose what the copy starts with.",
  group: "Rows",
  with: "With rows",
  withHint: "A copy of every row as it is now",
  empty: "Empty",
  emptyHint: "Columns and views, ready for your rows",
  confirm: "Make a copy",
  cancel: "Cancel",
  /** On the confirm button while the copy is being made. */
  working: "Copying…",
  /** DG-591: the server's `rows-copy-not-allowed`, beside "With rows". */
  notAllowed:
    "The owner does not allow this table's rows to be taken out. Choose Empty, or ask the owner to allow downloads.",
} as const;

interface Pending {
  /** One per ask: a dialog for a later ask never keeps an earlier ask's choice. */
  serial: number;
  title: string;
  /** The answer is on its way to the server: the window waits and takes no other answer. */
  sending: boolean;
  /** Why the server refused the rows, shown beside "With rows"; null while it has not. */
  refused: string | null;
  resolve: (choice: CopyRows | null) => void;
}

export const copyRowsStore = createStore<{ pending: Pending | null }>({
  pending: null,
});

/** Whether a copy of a document of this kind asks about rows: tables only. */
export function copyAsksRows(kind: string | undefined): boolean {
  return kind === "table";
}

let asks = 0;

function ask(
  serial: number,
  title: string,
  refused: string | null,
): Promise<CopyRows | null> {
  return new Promise((resolve) => {
    copyRowsStore.set({
      pending: { serial, title, sending: false, refused, resolve },
    });
  });
}

/** Ask the person; `null` when they cancel (nothing is sent). A newer ask cancels an older. */
export function askCopyRows(title: string): Promise<CopyRows | null> {
  copyRowsStore.get().pending?.resolve(null);
  return ask((asks += 1), title, null);
}

/** Answer the open ask: `null` cancels and closes it, a choice keeps it open while it is sent. */
export function answerCopyRows(choice: CopyRows | null): void {
  const { pending } = copyRowsStore.get();
  if (!pending || (choice !== null && pending.sending)) return;
  copyRowsStore.set({
    pending:
      choice === null ? null : { ...pending, sending: true, refused: null },
  });
  pending.resolve(choice);
}

/**
 * Asks, and makes the copy with `copy(rows)`: its answer, or `null` when the person cancels.
 * DG-591: when the server refuses the rows (`refusal(error)` gives the reason), nothing was made
 * and the window stays open with the reason beside "With rows", so the person can go on with
 * "Empty". Any other error closes the window and is thrown.
 */
export async function copyWithRows<T>(
  title: string,
  copy: (rows: CopyRows) => Promise<T>,
  refusal: (error: unknown) => string | null,
): Promise<T | null> {
  const first = askCopyRows(title);
  const serial = asks;
  const open = () => copyRowsStore.get().pending?.serial === serial;
  const close = () => {
    if (open()) copyRowsStore.set({ pending: null });
  };
  let rows = await first;
  while (rows !== null) {
    try {
      const made = await copy(rows);
      close();
      return made;
    } catch (error) {
      const refused = rows === "with" ? refusal(error) : null;
      if (refused === null || !open()) {
        close();
        throw error;
      }
      rows = await ask(serial, title, refused);
    }
  }
  return null;
}
