/**
 * DG-533: the words of the whiteboard's create step and read-only board view, in one place so a
 * test and the browser walk read the same sentences the screen shows.
 */

/**
 * The author's hint on an empty board (DG-533 interaction spec). The board view of DG-533 is read
 * only, so it shows `WHITEBOARD_LABELS.empty` to everyone; the editor (DG-534) shows this hint
 * to an author until the board's first object, and never again for that board.
 */
export const WHITEBOARD_EMPTY_HINT =
  "Double-click to add a note, or pick a tool.";

export const WHITEBOARD_LABELS = Object.freeze({
  /** The Create dialog's kind segment. */
  kind: "Whiteboard",
  /** What the Create dialog says it makes. */
  description: "A board of notes, shapes and frames.",
  /** The starter cards' heading. */
  starters: "Start from",
  /** The bold prefix and sentence of a failed create; focus returns to the Create button. */
  createFailed: "The whiteboard was not created. Try again.",
  /** An empty board, for every reader of the read-only view. */
  empty: "This whiteboard is empty.",
  /** A board that could not be read. */
  loadFailed: "This whiteboard could not be loaded.",
  retry: "Try again",
  /** The canvas's accessible name. */
  canvas: "Whiteboard",
  /** Why the page is view only until the editor arrives. */
  viewOnly: "Whiteboards are read only for now.",
  starterNames: Object.freeze({
    blank: "Blank",
    "architecture-review": "Architecture review",
    "decision-board": "Decision board",
  }),
});
