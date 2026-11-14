/**
 * DG-215 — the Reviews modal's state: whether it is open, the entry shown (a proposal or a folder
 * publication), the list filter and the search text. Nothing is persisted: a reload lands on the
 * page under it, as the explorer does (`explorer-store.ts`). The modal opens over whatever page is
 * on screen; a route change (a link, a tab, Back) closes it, unless the modal opened on that very
 * page a moment before (an old review link replaces the address as it opens the modal).
 */
import { useSyncExternalStore } from "react";
import { createStore } from "../state/create-store";

/**
 * For a toast that shows with the modal up, because it stays open or opens right after: at the
 * corner the toaster uses elsewhere it would lie on the modal's Close on a laptop's height, the
 * next thing a person presses. Here, not with its callers: this module loads on no import cycle.
 */
export const OVER_THE_DIALOG = { position: "top-center" } as const;

/** The toaster's own four seconds: no toast is shorter than that. */
const SHORTEST_READ = 4_000;
/** A refusal says why in full, and nothing else keeps it: it still has to end. */
const LONGEST_READ = 12_000;
/** 200 words a minute. */
const READ_PER_WORD = 300;

/**
 * How long a toast stays for its words. The one that says why nothing was published lies over a
 * modal, which makes the toast inert, so hovering cannot hold it there for longer.
 */
export function timeToRead(text: string): number {
  const words = text.trim().split(/\s+/).length;
  return Math.min(LONGEST_READ, Math.max(SHORTEST_READ, words * READ_PER_WORD));
}

/** The list's three views: what waits for me, what I asked for, what has been decided. */
export type ReviewsFilter = "to-review" | "mine" | "done";
export const REVIEWS_FILTERS: readonly ReviewsFilter[] = [
  "to-review",
  "mine",
  "done",
];

/** The entry on the right: one proposal or one folder publication. */
export type ReviewSelection =
  { kind: "proposal"; id: string } | { kind: "folder"; id: string };

export interface ReviewsState {
  open: boolean;
  selection: ReviewSelection | null;
  filter: ReviewsFilter;
  search: string;
  /** Changes when the lists must be read again (a decision, a new request). */
  generation: number;
}

export type ReviewsCloseReason = "route" | "person";
let closeReason: ReviewsCloseReason = "person";

/** Why the modal last closed; read as it unmounts, to decide where focus goes. */
export function reviewsCloseReason(): ReviewsCloseReason {
  return closeReason;
}

export const reviewsStore = createStore<ReviewsState>({
  open: false,
  selection: null,
  filter: "to-review",
  search: "",
  generation: 0,
});

/** The page (`location.hash`) the modal last opened on. */
let openedOn: string | null = null;
let wasOpen = false;
reviewsStore.subscribe(() => {
  const { open } = reviewsStore.get();
  if (open && !wasOpen)
    openedOn =
      typeof window === "undefined" ? null : (window.location?.hash ?? null);
  wasOpen = open;
});

/** The last page shown that was not a review address: where an old review link returns to. */
let lastPage: string | null = null;

export const sameSelection = (
  a: ReviewSelection | null,
  b: ReviewSelection | null,
): boolean => a?.kind === b?.kind && a?.id === b?.id;

export const reviewsActions = {
  /**
   * Open the modal, on `selection` when given (an entry from a link, a notification, a request
   * just sent), else on the list as it was. A selection opened from outside the list starts on
   * the filter it is most likely in, unless `filter` names one.
   */
  open(options: { selection?: ReviewSelection; filter?: ReviewsFilter } = {}) {
    const state = reviewsStore.get();
    reviewsStore.set({
      open: true,
      ...(options.selection !== undefined
        ? { selection: options.selection }
        : {}),
      ...(options.filter !== undefined ? { filter: options.filter } : {}),
      // A fresh open reads the lists again: something may have been decided meanwhile.
      ...(state.open ? {} : { generation: state.generation + 1 }),
    });
  },
  close(reason: ReviewsCloseReason = "person") {
    if (!reviewsStore.get().open) return;
    closeReason = reason;
    reviewsStore.set({ open: false });
  },
  /** The page changed to `hash`: close, unless the modal opened on that page already. */
  routeChanged(hash: string) {
    if (hash === openedOn) return;
    reviewsActions.close("route");
  },
  select(selection: ReviewSelection | null) {
    if (sameSelection(reviewsStore.get().selection, selection)) return;
    reviewsStore.set({ selection });
  },
  setFilter(filter: ReviewsFilter) {
    if (reviewsStore.get().filter === filter) return;
    reviewsStore.set({ filter });
  },
  setSearch(search: string) {
    if (reviewsStore.get().search === search) return;
    reviewsStore.set({ search });
  },
  /** A page that is not a review address is on screen (`hash`). */
  pageShown(hash: string) {
    lastPage = hash;
  },
  /** Something was decided or sent: read the lists again. */
  refresh() {
    reviewsStore.set((state) => ({ generation: state.generation + 1 }));
  },
};

/** The page an old review address gives way to: the last page shown, else Home. */
export function reviewsReturnPage(): string | null {
  return lastPage;
}

/** Read one slice (a field or a primitive, never a new object). */
export function useReviews<T>(select: (state: ReviewsState) => T): T {
  const read = () => select(reviewsStore.get());
  return useSyncExternalStore(reviewsStore.subscribe, read, read);
}
