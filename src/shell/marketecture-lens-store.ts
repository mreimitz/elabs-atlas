/**
 * DG-93 D2b1 — the marketecture's own lens: Slide (the drawing fitted to a 16:9 sheet, with the
 * sheet shown) or Canvas (the drawing's natural bounds).
 *
 * Kept apart from `lens-store.ts` (architecture's Technical/Visual tween) and
 * `sequence-lens-store.ts`, so a tab switch between kinds never leaks one kind's state into
 * another. View state only: no URL part, no file text, no undo entry. The choice holds for the
 * browser session and applies to every marketecture shown in the app. The offline viewer and
 * the editor's live view always draw the default, Slide, as the export's 16:9 picture does.
 */
import { useSyncExternalStore } from "react";
import {
  DEFAULT_MARKETECTURE_LENS,
  type MarketectureLens,
} from "../state/marketecture-graph";
import { createStore } from "../state/create-store";

export type { MarketectureLens };

export const marketectureLensStore = createStore<{ lens: MarketectureLens }>({
  lens: DEFAULT_MARKETECTURE_LENS,
});

export const marketectureLensActions = {
  set(lens: MarketectureLens) {
    if (marketectureLensStore.get().lens !== lens)
      marketectureLensStore.set({ lens });
  },
  toggle() {
    marketectureLensActions.set(
      marketectureLensStore.get().lens === "slide" ? "canvas" : "slide",
    );
  },
};

/** The chosen lens (what the control shows and the canvas draws). */
export function useMarketectureLens(): MarketectureLens {
  return useSyncExternalStore(
    marketectureLensStore.subscribe,
    () => marketectureLensStore.get().lens,
  );
}
