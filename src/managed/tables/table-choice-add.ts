/**
 * DG-585: "Add" in the choice picker. A typed word that is no option becomes one: it is added at
 * the end of the column's options (a change of the table's definition, saved through the one save
 * for definition changes, `saveTableText`, by the same rules as the MCP `table` tool's
 * `define setColumn {options}`), then the cell is set to it through the grid's one cell write path.
 * A refused save says why (a toast, in the words of every definition change: a table changed since
 * says so) and sets no cell. Only someone who may change the table gets
 * the callback; the picker offers no "Add" without it.
 */
import { useCallback } from "react";
import { parseDocument } from "yaml";
import { defineTable } from "../../spec/table-define.mjs";
import { CHOICE_ADD_LABELS } from "./labels";
import {
  SAVE_DEPS,
  TOAST_NOTIFY,
  definitionErrorMessage,
  saveTableText,
  type InternalNotify,
  type InternalSaveDeps,
} from "./table-column-internal";
import type { TableColumn } from "./table-client";
import { saveSharedChoices, sharedChoicesOf } from "./table-shared-choices";

/**
 * The table text with `word` added at the end of the options of the column `key`; every other
 * option keeps its shape (a plain word or any other form), comments and columns stay as they were.
 * Null when the text has no such column with its own options list (a column that names a shared
 * list is changed there), or the change is refused by the define rules.
 */
export function addChoiceToText(
  yaml: string,
  key: string,
  word: string,
): string | null {
  const doc = parseDocument(yaml);
  if (doc.errors.length > 0) return null;
  const columns = (doc.toJS() as { columns?: unknown })?.columns;
  if (!Array.isArray(columns)) return null;
  const column = columns.find(
    (c): c is { options?: unknown } =>
      typeof c === "object" &&
      c !== null &&
      (c as { key?: unknown }).key === key,
  );
  if (!column || !Array.isArray(column.options)) return null;
  try {
    return defineTable(yaml, [
      {
        op: "setColumn",
        key,
        set: { options: [...column.options, word] },
      },
    ]).yaml;
  } catch {
    return null;
  }
}

/** Saves the option, then sets the cell; a refused save is told through `notify` and sets nothing. */
export async function addChoice(
  tableId: string,
  column: TableColumn,
  word: string,
  rowId: string,
  setCell: (rowId: string, key: string, value: unknown) => void,
  deps: InternalSaveDeps,
  notify: InternalNotify,
): Promise<void> {
  try {
    // DG-587: shared choices grow in the workbook, for every table that uses them.
    const shared = sharedChoicesOf(tableId, column);
    if (shared) {
      const before = column.options ?? [];
      await saveSharedChoices(
        shared,
        { before, after: [...before, word], label: column.label },
        deps,
        notify,
      );
      return setCell(rowId, column.key, word);
    }
    await saveTableText(
      tableId,
      (yaml) => addChoiceToText(yaml, column.key, word),
      CHOICE_ADD_LABELS.summary(word, column.label),
      deps,
    );
  } catch (error) {
    notify.failed(definitionErrorMessage(error));
    return;
  }
  setCell(rowId, column.key, word);
}

/** What the picker's "Add" does on the table `tableId`; undefined for someone who may not change it. */
export function useAddChoice(
  tableId: string,
  canEdit: boolean,
  setCell: (rowId: string, key: string, value: unknown) => void,
  deps: InternalSaveDeps = SAVE_DEPS,
  notify: InternalNotify = TOAST_NOTIFY,
): ((column: TableColumn, word: string, rowId: string) => void) | undefined {
  const add = useCallback(
    (column: TableColumn, word: string, rowId: string): void => {
      void addChoice(tableId, column, word, rowId, setCell, deps, notify);
    },
    [tableId, setCell, deps, notify],
  );
  return canEdit ? add : undefined;
}
