/** DG-207 — React's view of the page's comments store (`store.ts`). */
import { useSyncExternalStore } from "react";
import { comments, type CommentsState } from "./store";

export function useComments<T>(select: (state: CommentsState) => T): T {
  return useSyncExternalStore(
    comments.store.subscribe,
    () => select(comments.store.get()),
    () => select(comments.store.get()),
  );
}
