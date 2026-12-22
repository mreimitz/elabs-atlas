/**
 * DG-587: choices several tables of a workbook share. They are kept in the workbook, so a change
 * made at one column is saved there, and the server writes it into every table that uses them, in
 * one step: their columns, rows, filters and colour rules. Its Undo is one step too.
 */
import { withList } from "../../spec/table-workbook.mjs";
import { COLUMN_LABELS, TABLE_LABELS } from "./labels";
import type { TableColumn } from "./table-client";
import { renameOperations } from "./table-column-define";
import {
  definitionErrorMessage,
  saveTableText,
  type InternalNotify,
  type InternalSaveDeps,
} from "./table-column-internal";
import { heldFamily, refreshFamily } from "./table-family";

export interface SharedChoices {
  readonly workbookId: string;
  readonly list: string;
}

/** Where the choices of `column` are kept when its table shares them, else null. */
export function sharedChoicesOf(
  tableId: string,
  column: TableColumn,
): SharedChoices | null {
  if (column.type !== "choice" || column.list === undefined) return null;
  const parent = heldFamily(tableId)?.parent;
  return parent?.kind === "workbook" && parent.id !== tableId
    ? { workbookId: parent.id, list: column.list }
    : null;
}

/** The page's own table, changed by the server with its workbook: opened again at its new head. */
async function reopen(workbookId: string, deps: InternalSaveDeps) {
  const editing = deps.editing();
  const id = editing.store.get().documentId;
  if (
    id !== null &&
    id !== workbookId &&
    heldFamily(id)?.parent.id === workbookId
  ) {
    const { value, etag } = await deps.client().getDocument(id);
    const head = await deps.client().getRevision(id, value.headRevisionId);
    if (editing.store.get().documentId === id)
      editing.open({ document: value, etag, head });
  }
  void refreshFamily(workbookId);
}

const renamesBetween = (list: string, before: string[], after: string[]) => {
  const column = { key: list, label: list, type: "choice", options: before };
  return renameOperations(column, { ...column, options: after }).map(
    ({ key, from, to }) => ({ key, from, to }),
  );
};

export interface SharedChange {
  readonly before: readonly string[];
  readonly after: readonly string[];
  /** The column's name, for the version's note and the message. */
  readonly label: string;
}

/**
 * Saves the change in the workbook and shows the page's table as it is now. `then` is what else
 * the person changed, made on the table afterwards; it answers how to take that back.
 */
export async function saveSharedChoices(
  { workbookId, list }: SharedChoices,
  { before, after, label }: SharedChange,
  deps: InternalSaveDeps,
  notify: InternalNotify,
  onRowsChanged: () => void = () => undefined,
  then?: () => Promise<(() => Promise<unknown>) | null>,
): Promise<void> {
  const renames = renamesBetween(list, [...before], [...after]);
  const saved = await saveTableText(
    workbookId,
    (yaml) => withList(yaml, list, after),
    COLUMN_LABELS.summaryShared(label),
    deps,
    { renameOptions: renames },
  );
  await reopen(workbookId, deps);
  onRowsChanged();
  const takeBack = (await then?.()) ?? null;
  if (!saved) return;
  const undo = async () => {
    await saveTableText(
      workbookId,
      (yaml) => withList(yaml, list, before),
      COLUMN_LABELS.summarySharedBack(label),
      deps,
      {
        renameOptions: [...renames]
          .reverse()
          .map(({ key, from, to }) => ({ key, from: to, to: from })),
        onHead: saved.to,
      },
    );
    await reopen(workbookId, deps);
    await takeBack?.();
    onRowsChanged();
  };
  notify.done(
    renames.length === 1
      ? COLUMN_LABELS.renamed(renames[0]!.from, renames[0]!.to)
      : COLUMN_LABELS.changed(label),
    TABLE_LABELS.undo,
    () => {
      undo().catch((error: unknown) =>
        notify.failed(definitionErrorMessage(error)),
      );
    },
  );
}
