/** DG-541: the words of a board comparison and of "Restore selected", in one place. */
import type { WhiteboardChange } from "../../spec/whiteboard-changes.mjs";

const items = (count: number) => `${count} ${count === 1 ? "item" : "items"}`;

export const BOARD_COMPARE_LABELS = Object.freeze({
  change: Object.freeze({
    added: "Added",
    changed: "Changed",
    removed: "Removed",
  }) satisfies Readonly<Record<WhiteboardChange["change"], string>>,
  mark: (change: WhiteboardChange["change"], name: string) =>
    `${BOARD_COMPARE_LABELS.change[change]}: ${name}`,
  legend: "Marked changes",
  none: "Nothing on the board differs between these versions.",
  unplaced: (count: number) =>
    `${count} more ${count === 1 ? "change has" : "changes have"} no place on the board.`,
  unreadable: "This version could not be drawn.",
  pick: "Select removed items in the left version to bring them back.",
  restore: (count: number) =>
    count > 0 ? `Restore selected (${count})` : "Restore selected",
  restored: (count: number) => `${items(count)} restored`,
  undo: "Undo",
  undone: "Restored items removed again",
  notRestored: "Nothing was restored.",
  notUndone: "The restored items were not removed.",
  /** The comparison of the recovery banner. */
  recoveryTitle: "Compare your unsaved changes",
  recoveryLoading: "Loading the comparison…",
  recoveryLeft: "Saved version",
  recoveryRight: "Your unsaved changes",
});
