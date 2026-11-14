/**
 * DG-131: the open reference review. An import asks with `requestImportReview` and waits; the
 * dialog (`import-review.tsx`) settles it with the person's picks, or null for Cancel. A new
 * request cancels one still open, so an import never waits on a review nobody sees.
 */
import { createStore } from "../state/create-store";
import type { Picks } from "./import-review-model";
import type { ImportScan } from "./import-scan";

export interface PendingReview {
  /** New per request: the dialog starts fresh for each review. */
  id: number;
  scan: ImportScan;
  settle(picks: Picks | null): void;
}

export const importReviewStore = createStore<{ pending: PendingReview | null }>(
  { pending: null },
);

let next = 0;

export function requestImportReview(scan: ImportScan): Promise<Picks | null> {
  importReviewStore.get().pending?.settle(null);
  return new Promise((resolve) => {
    const pending: PendingReview = {
      id: ++next,
      scan,
      settle: (picks) => {
        if (importReviewStore.get().pending === pending)
          importReviewStore.set({ pending: null });
        resolve(picks);
      },
    };
    importReviewStore.set({ pending });
  });
}
