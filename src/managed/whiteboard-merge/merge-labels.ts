/**
 * DG-543: the words of "Merge into another whiteboard…" (item.md, "Interaction specification"),
 * apart from the model so the item menus take the entry's name without the board parser.
 */
export const MERGE_LABELS = {
  entry: "Merge into another whiteboard…",
  pickerTitle: "Merge into another whiteboard",
  pickerDescription:
    "Choose the whiteboard this one moves into. You need to be able to edit it.",
  pickerChoose: "Next",
  title: "Merge whiteboards",
  loading: "Reading what the merge would change…",
  willUpdate: "Will be updated",
  willUpdateNone: "No document uses this whiteboard.",
  stays: "Stays as it is",
  staysNote: "Pinned references keep showing the version they were pinned to.",
  attention: "Needs attention",
  waitNote: "The original whiteboard stays until everything is resolved.",
  merge: "Merge",
  mergeAndWait: "Merge and wait",
  chooseAnother: "Choose another whiteboard",
  notEditable:
    "You cannot edit that whiteboard, or it no longer exists. Choose another whiteboard.",
  progress: "Merge progress",
  close: "Close",
  stepFailed: "This step could not be completed. Nothing was lost.",
  tryAgain: "Try again",
  viewStatus: "View status",
  resume: "Resume",
  stopMerging: "Stop merging",
  stopTitle: "Stop merging?",
  stopDescription:
    "Moved content and updated references stay; the original whiteboard is kept.",
  stopConfirm: "Stop merging",
  stopped: "Merging stopped. The original whiteboard is kept.",
  stopFailed: "Could not stop merging",
  anotherWhiteboard: "another whiteboard",
  aDocument: "A document",
} as const;

/** A listed document's kind, beside its name. */
export const MERGE_KIND_LABELS: Readonly<Record<string, string>> = {
  doc: "Document",
  diagram: "Diagram",
  component: "Component",
  story: "Story",
  project: "Project",
  product: "Product",
  chart: "Chart",
  whiteboard: "Whiteboard",
};

export function mergeKindLabel(kind: string | undefined): string {
  if (!kind) return "";
  return (
    MERGE_KIND_LABELS[kind] ?? kind.charAt(0).toUpperCase() + kind.slice(1)
  );
}

/** The board menu's entry. */
export const WHITEBOARD_MERGE_MENU_LABEL = MERGE_LABELS.entry;
