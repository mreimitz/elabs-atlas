/**
 * DG-567: the words of "Combine with the published board" (item log, product calls of
 * 2026-12-19), apart from the model so the proposal view takes the entry's name without the
 * board parser.
 */
import type {
  CombineConflictKind,
  CombineItem,
  CombineNoteCode,
} from "./combine-guards";

export const COMBINE_LABELS = {
  /** The gray-plate entry in the stale proposal's notice; it replaces "Bring up to date…". */
  entry: "Combine…",
  title: "Combine with the published board",
  description:
    "The board was published again after you proposed. Your changes are combined with what Public holds now and proposed again.",
  loading: "Reading both boards…",
  readFailed: "The boards could not be read.",
  retry: "Try again",
  /** The note shown before Combine, conflicts or not (supervisor call Q2). */
  automatic:
    "Changes on only one side are combined on their own. Where something you used is gone, the copy rules decide: a connector end stays where it was drawn, a member leaves its group or frame, a step keeps its place.",
  replaces:
    "This proposal is withdrawn and the combination is proposed in its place. Its review comments stay reachable from the new one.",
  keptAsIs:
    "This proposal had changes requested; it stays as it is and the combination is proposed beside it.",
  notesTitle: "Done on its own",
  conflictsTitle: (count: number) =>
    count === 1
      ? "1 change needs your choice"
      : `${count} changes need your choice`,
  noConflicts: "Nothing needs your choice.",
  keepAllYours: "All yours",
  keepAllPublished: "All published",
  keepAllHint:
    "Keeps one side for every change without a choice. Press it again to set every change.",
  yours: "Keep yours",
  published: "Keep published",
  yoursSide: "Yours",
  publishedSide: "Published",
  deleted: "Deleted",
  remaining: (count: number) =>
    count === 1 ? "Choose 1 more change." : `Choose ${count} more changes.`,
  invalid: "The combined board is not valid, so it cannot be proposed.",
  confirm: "Combine and propose again",
  working: "Combining…",
  cancel: "Cancel",
  close: "Close",
  noCopy:
    "Your private copy for this proposal could not be found, so it cannot be combined here.",
  done: "Combined and proposed again.",
  doneDescription:
    "The old proposal is withdrawn; the new one links to it, with its comments.",
  openNew: "Open the new proposal",
  moved:
    "Your copy changed while this dialog was open. Read both boards again and choose again.",
  /** The link on a proposal a combination replaced (`earlierProposalIds`). */
  earlier: (count: number) =>
    count === 1 ? "Replaces an earlier proposal" : "Replaces earlier proposals",
  earlierLink: (index: number) => `Earlier proposal ${index}`,
} as const;

export const COMBINE_ITEM_LABELS: Record<CombineItem, string> = {
  object: "Object",
  area: "Area",
  guide: "Guide",
  step: "Step",
  layout: "Layout",
  board: "Board",
};

export const COMBINE_KIND_LABELS: Record<CombineConflictKind, string> = {
  "both-changed": "Changed on both sides",
  "deleted-in-published": "Deleted in Public, changed by you",
  "deleted-in-yours": "Deleted by you, changed in Public",
};

/** The board's own properties, named as people know them. */
export const COMBINE_BOARD_LABELS: Record<string, string> = {
  "board.title": "Board title",
  "board.style": "Board style",
  "board.overview": "Board overview",
};

export const COMBINE_NOTE_LABELS: Record<
  CombineNoteCode,
  (id: string, container?: string) => string
> = {
  unbound: (id) =>
    `A connector end of “${id}” lost its object and stays where it was drawn.`,
  "left-out": (id) =>
    `The connector “${id}” could not be placed and is left out.`,
  "group-dissolved": (id) =>
    `The group “${id}” has fewer than two members left, so its members stay ungrouped.`,
  "step-kept": (id) =>
    `The step “${id}” lost what it showed and keeps its place.`,
  "membership-published": (id, container) =>
    container
      ? `“${id}” stays in “${container}”, where Public has it.`
      : `“${id}” stays where Public has it.`,
};

export const renameNote = (from: string, to: string) =>
  `What you added as “${from}” is now “${to}”: Public uses that name.`;
