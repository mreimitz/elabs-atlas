/**
 * DG-533: the words of the whiteboard's create step and read-only board view, in one place so a
 * test and the browser walk read the same sentences the screen shows.
 */

/**
 * The author's hint on an empty board (DG-533 interaction spec). The board view of DG-533 is read
 * only, so it shows `WHITEBOARD_LABELS.empty` to every reader; the editor (DG-534) shows this hint
 * to an author while the board has no object.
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
  /** DG-534: why a phone shows a whiteboard read only, in place of Edit. */
  phoneViewOnly: "Whiteboards are edited on a larger screen.",
  /** DG-534: the conflict banner on a phone, which only reads: the version is chosen elsewhere. */
  phoneConflict:
    "Someone else saved this whiteboard. Choose which version to keep on a larger screen.",
  /** The canvas's accessible name. */
  canvas: "Whiteboard",
  /** DG-534: the zoom control; "Fit board" is the context menu's own name for it. */
  zoom: Object.freeze({
    group: "Zoom",
    fit: "Fit board",
    out: "Zoom out",
    actual: "Zoom to 100%",
    in: "Zoom in",
  }),
  starterNames: Object.freeze({
    blank: "Blank",
    "architecture-review": "Architecture review",
    "decision-board": "Decision board",
  }),
});

const RECOVERY_TIME = new Intl.DateTimeFormat(undefined, {
  timeStyle: "short",
});
const RECOVERY_DAY = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

/** When the unsaved edits were made: the time alone for today, with the day before that. */
function recoveryTime(at: number): string {
  const day = (time: number) => new Date(time).toDateString();
  return (day(at) === day(Date.now()) ? RECOVERY_TIME : RECOVERY_DAY).format(
    at,
  );
}

/** DG-541: the offer to bring back edits an earlier page left unsaved. */
export const RECOVERY_LABELS = Object.freeze({
  offer: (at: number) => `You have unsaved changes from ${recoveryTime(at)}.`,
  moved: "This whiteboard has changed since then.",
  /** DG-541 craft review: the board on screen is not the unsaved one. */
  shown: "The board below is the saved version.",
  noAccess: "You can no longer edit this whiteboard.",
  restore: "Restore my changes",
  compare: "Compare",
  download: "Download a copy",
  discard: "Discard",
  discardTitle: "Discard your unsaved changes?",
  discardText: "This cannot be undone.",
  keep: "Keep them",
});
