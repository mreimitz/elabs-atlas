/**
 * C's comment mode, shared by every surface that has one (a diagram, an image, a whiteboard): on
 * until a comment opens, Escape, or C again.
 */
import { useSyncExternalStore } from "react";
import { createStore } from "../state/create-store";
import { comments } from "./store";

/** The words of the menus' comment entries. */
export const COMMENT_ACTION_LABELS = {
  add: "Add comment",
  step: "Comment on this step",
  reattach: "Attach comment here",
  stepLabel: (index: number) => `Story step ${index + 1}`,
} as const;

const commentModeStore = createStore<{ on: boolean }>({ on: false });

/** A new comment may start here: a bound host, and no orphaned thread waiting to re-attach. */
export function canComment(): boolean {
  const state = comments.store.get();
  return state.host !== null && state.reattaching === null;
}

export const commentModeOn = (): boolean => commentModeStore.get().on;

/** The document root carries the mode, for the crosshair cursor and the browser proof. */
export function setCommentMode(on: boolean): void {
  if (commentModeStore.get().on === on) return;
  commentModeStore.set({ on });
  if (on) document.documentElement.dataset.commentMode = "on";
  else delete document.documentElement.dataset.commentMode;
}

/** The mode, for a surface that draws it itself (DG-218: an Image asset's picture). */
export function useCommentMode(): boolean {
  return useSyncExternalStore(commentModeStore.subscribe, commentModeOn);
}
