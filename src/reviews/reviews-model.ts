/**
 * DG-215 — the Reviews modal's words and arithmetic, React free so they are testable: what each
 * filter lists, what a search matches, the count a filter shows, the +/− lines of a comparison
 * and the audience line under a proposal.
 */
import {
  FOLDER_REVIEW_LABELS,
  type FolderPublicationSummary,
} from "../managed/folder-publications";
import type {
  DocumentKind,
  ProposalStatus,
  ReviewProposal,
} from "../managed/guards";
import type { Pager } from "../managed/pager";
import type { ReviewsFilter } from "./reviews-store";

export const REVIEWS_MODAL_LABELS = {
  title: "Reviews",
  comparison: "Comparison of this document",
  comparisonFailed: "The comparison could not be loaded.",
  description:
    "Drafts submitted for publication. The owner or a folder owner approves them; a section's design owners approve its designs.",
  filters: "Show",
  filter: {
    "to-review": "To review",
    mine: "Mine",
    done: "Done",
  } satisfies Record<ReviewsFilter, string>,
  search: "Search reviews",
  searchPlaceholder: "Search",
  searching: "Searching every review…",
  noMatch: "No review matches the search.",
  emptyDone: "Nothing has been decided yet.",
  pick: "Choose a review to see what it proposes.",
  back: "Back to list",
  documentsInProposal: (n: number) => `Documents in this proposal · ${n}`,
  designsInPackage: (n: number) => `Designs in this proposal · ${n}`,
  packageFile: "Package file",
  designsChanged: (n: number) =>
    n === 1 ? "design changed" : "designs changed",
  toggleDocument: (title: string) => `Show the changes in ${title}`,
  open: "Open",
  openDocument: (title: string) => `Open ${title}`,
  submittedOnly: "A new document: this is the submitted version.",
  tiles: "Summary",
  documentsChanged: (n: number) =>
    n === 1 ? "document changed" : "documents changed",
  unchanged: "unchanged",
  openThreads: (n: number) => (n === 1 ? "open thread" : "open threads"),
  lines: "lines",
  threads: "Threads on this proposal",
  threadsOpen: (n: number) => `${n} open`,
  threadsLoading: "Loading the threads…",
  threadsFailed: "The threads could not be loaded",
  noThreads: "No threads on this proposal yet.",
  retry: "Try again",
  addComment: "Add comment",
  anchor: "Comment on",
  anchorNone: "Nothing to comment on: this proposal changes no element.",
  decision: "Decision",
  note: "Comment",
  notePlaceholder: "Note to the author (optional)",
  sendsBack: (n: number) =>
    n === 1 ? "sends the 1 thread back" : `sends the ${n} threads back`,
  openThreadsAllowed:
    "Approving with open threads is allowed; they stay open on the published documents.",
  threadsStayOpen: (n: number) =>
    n === 1
      ? "1 thread stays open on the published document."
      : `${n} threads stay open on the published document.`,
} as const;

/** The proposal statuses Done lists: the ones a reviewer decided. */
export const DONE_STATUSES: readonly ProposalStatus[] = [
  "approved",
  "changes-requested",
  "rejected",
];

/**
 * The count a filter shows: the rows loaded, with a "+" while more may exist. Never a number
 * the server did not give (a page's `nextCursor` only says more may follow).
 */
export function filterCountLabel(loaded: number, more: boolean): string {
  return more ? `${loaded}+` : String(loaded);
}

const norm = (text: string) => text.toLocaleLowerCase().normalize("NFKC");

/**
 * The words of a search, each of which must appear (case and width folded). A trail separator
 * ("/", "›", ">") splits words like a space does, so "Design / Themes", "Design › Themes" and
 * "design/themes" all find a proposal into Design › Themes (DG-327: Reviews writes trails one way).
 */
export function searchTerms(search: string): string[] {
  return norm(search)
    .split(/[\s/›>]+/)
    .filter(Boolean);
}

function matches(
  fields: readonly (string | null | undefined)[],
  terms: string[],
) {
  if (terms.length === 0) return true;
  const text = norm(fields.filter(Boolean).join(" \u0000 "));
  return terms.every((term) => text.includes(term));
}

/**
 * A folder's trail from its area root, "Design › Themes" or "Public › Assets › Diagrams": the
 * one way Reviews writes a destination (its rows, groups, tags and approval words).
 */
export function folderTrail(path: readonly string[]): string {
  return path.join(" › ");
}

/** DG-327: the Design section each design kind is proposed into (the publish dialog's words). */
const DESIGN_SECTIONS: Partial<Record<DocumentKind, string>> = {
  theme: "Design › Themes",
  "story-template": "Design › Story designs",
  "document-design": "Design › Document designs",
  // DG-547: a theme package lives beside its theme.
  "design-package": "Design › Themes",
};

/**
 * The tag on a proposal's document row: what approval does, and where. A design goes to its
 * Design section, never to Public (DG-327: a new theme read "New in Public"): the folder it is
 * proposed into when that is in Design, else its kind's section. Everything else keeps the
 * Public words.
 */
export function proposalItemTag(
  proposal: Pick<
    ReviewProposal,
    "kind" | "targetFolderId" | "targetFolderPath"
  >,
  changed: boolean,
): string {
  const toFolder = proposal.targetFolderId !== null;
  const path = proposal.targetFolderPath;
  const design =
    path && path[0] === "Design"
      ? folderTrail(path)
      : DESIGN_SECTIONS[proposal.kind];
  if (!toFolder && !changed) return FOLDER_REVIEW_LABELS.action.unchanged;
  if (design) return `${toFolder ? "New" : "Updated"} in ${design}`;
  return toFolder
    ? FOLDER_REVIEW_LABELS.action.create
    : FOLDER_REVIEW_LABELS.action.update;
}

/** Whether a proposal matches: its title, author, note and destination. */
export function proposalMatches(
  proposal: Pick<
    ReviewProposal,
    "submittedTitle" | "author" | "summary" | "targetFolderPath"
  >,
  terms: string[],
): boolean {
  return matches(
    [
      proposal.submittedTitle,
      proposal.author.displayName,
      proposal.summary,
      proposal.targetFolderPath && folderTrail(proposal.targetFolderPath),
    ],
    terms,
  );
}

/** Whether a folder publication matches: its folder's name and its note. */
export function folderMatches(
  entry: Pick<FolderPublicationSummary, "name" | "summary">,
  terms: string[],
): boolean {
  return matches([entry.name, entry.summary], terms);
}

/**
 * The lines a unified diff adds and removes. Its `---`/`+++` file lines, before the first
 * hunk, are excluded; inside a hunk a removed "-- x" or an added "++ y" still counts.
 */
export function diffLineCounts(diff: string): {
  added: number;
  removed: number;
} {
  let added = 0;
  let removed = 0;
  let inHunk = false;
  for (const line of diff.split("\n")) {
    if (line.startsWith("@@ ")) inHunk = true;
    else if (!inHunk) continue;
    else if (line.startsWith("+")) added += 1;
    else if (line.startsWith("-")) removed += 1;
  }
  return { added, removed };
}

/** "+14 / −6" (a real minus sign). */
export function lineCountText(counts: {
  added: number;
  removed: number;
}): string {
  return `+${counts.added} / −${counts.removed}`;
}

/**
 * The audience line: how often the published version was read in the window, and how many
 * people read the document. "v1 was viewed 143 times · 38 people in the last 30 days".
 */
export function audienceText(
  publicationNumber: number,
  views: number,
  people: number,
  days = 30,
): string {
  const times = views === 1 ? "1 time" : `${views} times`;
  const persons = people === 1 ? "1 person" : `${people} people`;
  return `v${publicationNumber} was viewed ${times} · ${persons} in the last ${days} days`;
}

/** Newest first; ties keep their order. */
export function newestFirst<T extends { createdAt: string }>(
  items: readonly T[],
): T[] {
  return items
    .map((item, index) => ({ item, index }))
    .sort(
      (a, b) =>
        b.item.createdAt.localeCompare(a.item.createdAt) || a.index - b.index,
    )
    .map(({ item }) => item);
}

/** One list's rows, deduplicated by id (a proposal could arrive from two pagers). */
export function uniqueById<T extends { id: string }>(items: readonly T[]): T[] {
  const seen = new Set<string>();
  return items.filter((item) =>
    seen.has(item.id) ? false : (seen.add(item.id), true),
  );
}

/** Resolves once the pager has no page in flight (at once when none is). */
function settled<T>(pager: Pager<T>): Promise<void> {
  if (pager.store.get().status !== "loading") return Promise.resolve();
  return new Promise((resolve) => {
    const off = pager.store.subscribe(() => {
      if (pager.store.get().status === "loading") return;
      off();
      resolve();
    });
  });
}

/**
 * The pauses before a search's read starts the list over after the server refused its cursor;
 * one restart per entry. The policy epoch a cursor is bound to moves with every sign-in or
 * sharing change anywhere (and in bursts while the server converts catalog parts at start), so
 * a refusal is usually over a moment later.
 */
export const EVERY_PAGE_RESTART_WAITS_MS: readonly number[] = [
  500, 1000, 2000, 4000,
];

const wait = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Read every page a pager has left, one after another; stops at an error. A page already in
 * flight (the first page of a fresh opening, a "Load more") is awaited, not taken for the end.
 * A next page the server refuses because its cursor no longer holds (`invalid-cursor`: the
 * policy changed between two pages) empties the list; the read then starts over from the first
 * page after a pause (`EVERY_PAGE_RESTART_WAITS_MS`), as the list's Retry would. After the last
 * restart the list keeps its error and Retry.
 */
export async function loadEveryPage<T extends { id: string }>(
  pager: Pager<T>,
  pause: (ms: number) => Promise<void> = wait,
): Promise<void> {
  let restarts = 0;
  for (;;) {
    await settled(pager);
    const state = pager.store.get();
    if (state.status === "idle") await pager.load();
    else if (state.status === "ready" && state.cursor) {
      await pager.load(true);
      const after = pager.store.get();
      // Only a refused cursor empties a list on a next page (`pager.ts`).
      if (
        after.status === "error" &&
        after.cursor === undefined &&
        restarts < EVERY_PAGE_RESTART_WAITS_MS.length
      ) {
        await pause(EVERY_PAGE_RESTART_WAITS_MS[restarts] ?? 0);
        restarts += 1;
        // Something else (a Retry, the next opening) may have read it meanwhile.
        if (pager.store.get().status === "error") await pager.load();
      }
    } else return;
  }
}

/**
 * DG-610: a proposal sent to Public with a redraw publishes another text than the one submitted.
 * The review says so, shows that text, and Approve waits until it can be read.
 */
export const REDRAW_LABELS = {
  notice: (design: string) =>
    `The published text differs from the submitted one: it is drawn with "${design}".`,
  loading: "Approve waits until the text that will be published has loaded.",
  reading: "Loading the text that will be published.",
  failed: "The text that will be published could not be read.",
  waitsFailed:
    "Approve waits until the text that will be published can be read.",
  // The review itself is read again after a refusal; nothing is approved on one not read again.
  rereading: "Approve waits until the review has been read again.",
  waitsUnread: "Approve waits until the review can be read again.",
  rereadFailed: "This review could not be read again",
  outdated:
    "This can no longer be drawn with the official design. The author has to send it again.",
  blocked:
    "This cannot be merged with the published version. The author has to update it.",
  changed:
    "The text that will be published has changed. Read the new result, then approve again.",
  notRecorded: "Your approval was not recorded.",
  otherDecisions: "You can still request changes or reject it.",
  checkAgain:
    "Your approval was not recorded. Check the proposal and try again.",
  // The same approval refused twice: asking for a third try would go on for ever.
  refusedAgain: "Your approval was refused again. It cannot go through.",
  // The approval named charts too, and the server does not say which of the two had changed.
  changedWithCharts:
    "The text that will be published has changed. Read the new result and look at the charts again, then approve again.",
  checkChartsAgain:
    "Your approval was not recorded. Something changed since you looked. Look at the charts again, then approve again.",
  changesRequested:
    "Your approval was not recorded. Changes have been requested.",
  alreadyDecided: "This proposal has already been decided.",
  withdrawn: "This proposal has been withdrawn.",
  identical: "The two texts are identical.",
  heading: "What will be published",
  textHeading: "Published text",
  differsEditor: "Text before and after the redraw",
  differsMergedEditor:
    "Current published version and the text that will be published",
  approveDescription:
    "Readers will see the redrawn text shown in this review as the new published version.",
  approveNewDescription: (path: string) =>
    `Readers will see the redrawn text shown in this review as a new document in ${path}.`,
  mergedStaleBody:
    "Approving publishes these changes merged with the current version, as shown below.",
} as const;
