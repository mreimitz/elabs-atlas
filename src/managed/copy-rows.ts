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
} as const;

interface Pending {
  /** One per ask: a dialog for a later ask never keeps an earlier ask's choice. */
  serial: number;
  title: string;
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

/** Ask the person; `null` when they cancel (nothing is sent). A newer ask cancels an older. */
export function askCopyRows(title: string): Promise<CopyRows | null> {
  copyRowsStore.get().pending?.resolve(null);
  return new Promise((resolve) => {
    copyRowsStore.set({ pending: { serial: (asks += 1), title, resolve } });
  });
}

/** Answer the open ask (`null` cancels). */
export function answerCopyRows(choice: CopyRows | null): void {
  const { pending } = copyRowsStore.get();
  copyRowsStore.set({ pending: null });
  pending?.resolve(choice);
}
