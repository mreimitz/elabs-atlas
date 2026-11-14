/**
 * DG-92 S4a2 — the sequence diagram's own lens: Full or Compact.
 *
 * Kept apart from `lens-store.ts` (architecture's Technical/Visual tween) so a tab switch between
 * kinds never leaks one kind's state into the other. It is view state only: no URL part, no file
 * text, no undo entry. The choice holds for the browser session and applies to every sequence
 * file shown in the app; the offline viewer and the editor's live view always draw Full.
 *
 * Stories: while a story step is selected, the sequence draws Full (`effectiveSequenceLens`), so
 * a step can never point at a return message the Compact lens left out. The stored choice comes
 * back when the story ends.
 */
import { useSyncExternalStore } from "react";
import type { SequenceLens } from "../layout/families/sequence";
import { createStore } from "../state/create-store";
import { storyStore, useStory } from "../story/story-store";

export type { SequenceLens };

export const sequenceLensStore = createStore<{ lens: SequenceLens }>({
  lens: "full",
});

export const sequenceLensActions = {
  set(lens: SequenceLens) {
    if (sequenceLensStore.get().lens !== lens) sequenceLensStore.set({ lens });
  },
  toggle() {
    sequenceLensActions.set(
      sequenceLensStore.get().lens === "full" ? "compact" : "full",
    );
  },
};

/** The saved preference, restored when a walkthrough ends. */
export function useSequenceLens(): SequenceLens {
  return useSyncExternalStore(
    sequenceLensStore.subscribe,
    () => sequenceLensStore.get().lens,
  );
}

/** What is drawn: Full while a story step is selected, else the chosen lens. */
export function effectiveSequenceLens(
  lens: SequenceLens,
  storyIndex: number | null,
): SequenceLens {
  return storyIndex === null ? lens : "full";
}

/** The lens the canvas and the export draw right now. */
export function currentSequenceLens(): SequenceLens {
  return effectiveSequenceLens(
    sequenceLensStore.get().lens,
    storyStore.get().index,
  );
}

/** Hook form of `currentSequenceLens`. */
export function useEffectiveSequenceLens(): SequenceLens {
  const lens = useSequenceLens();
  const storyIndex = useStory((s) => s.index);
  return effectiveSequenceLens(lens, storyIndex);
}
