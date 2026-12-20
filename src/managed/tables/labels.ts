/**
 * DG-585: every word the table page shows, in one place. The words are the prototype's (RS-45).
 * Never "relation", "lookup", "rollup" or "field" in anything a person reads.
 */
/** After a pasted set of rows was refused part way: how many were added before that. */
export const rowsAddedBeforeRefusal = (count: number) =>
  count === 1
    ? "1 row was added before the rest was refused."
    : `${count} rows were added before the rest was refused.`;

export const TABLE_LABELS = Object.freeze({
  /** The empty table. */
  empty: "No rows yet. Type below, or paste from a spreadsheet.",
  saving: "Saving",
  saved: "Saved",
  viewsLabel: "Views",
  toolsLabel: "Table tools",
  loadFailed: "The table could not be loaded.",
  retry: "Try again",
  loadingMore: "Loading more rows",
  /** Said when a write is refused because the browser is offline; the typed value stays. */
  offline:
    "You are offline. Your change was not saved, and what you typed is kept.",
  untitled: "Untitled table",
  undo: "Undo",
  undone: "Undone",
  redone: "Done again",
  nothingToUndo: "Nothing to undo",
  newRowPlaceholder: "Type here to add a row",
  newRowLabel: "New row",
  rowsTicked: "ticked",
  clearTicks: "Clear ticks",
  setForTicked: "Set for ticked rows",
  valueLabel: "Value",
  columnLabel: "Column",
  loadMoreFailed: "More rows could not be loaded.",
  rowGone: "This row was removed by someone else.",
  markedValue: "Does not fit",
  rowsLoadedSoFar: "rows so far",
});

const plural = (n: number, one: string, many: string) =>
  n === 1 ? `1 ${one}` : `${n} ${many}`;

/** Said when someone else changed cells since: they keep that person's value. */
export function conflictMessage(count: number, who: string | null): string {
  const person = who ?? "someone else";
  return count === 1
    ? `1 cell was changed by ${person} since and stays theirs.`
    : `${count} cells were changed by ${person} since and stay theirs.`;
}

/** Said when a change reached a row the person may not change. */
export function forbiddenMessage(count: number): string {
  return count === 1
    ? "1 cell is in a row you did not add, so it was not changed."
    : `${count} cells are in rows you did not add, so they were not changed.`;
}

/** The bar over ticked rows. */
export function tickedLabel(count: number): string {
  return `${plural(count, "row", "rows")} ticked`;
}

/**
 * The footer's count: "1 row", "12 rows", "100 of 2,400 rows" while more wait on the server, and
 * "100 rows so far" when more wait and the server's count is not known.
 */
export function rowCountLabel(
  loaded: number,
  total: number | null,
  more = false,
): string {
  const noun = (n: number) =>
    n === 1 ? "1 row" : `${n.toLocaleString("en")} rows`;
  if (total !== null && total > loaded)
    return `${loaded.toLocaleString("en")} of ${noun(total)}`;
  if (more && total === null) return `${noun(loaded)} so far`;
  return noun(loaded);
}
