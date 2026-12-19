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
  /** DG-229: a story slide's entry that starts drawing an area on it. */
  area: "Mark an area…",
  /** DG-229: what a comment on a story's slide or connection is named when it has no title. */
  slideLabel: (index: number) => `Slide ${index + 1}`,
  connectionLabel: "Connection",
} as const;

const commentModeStore = createStore<{ on: boolean }>({ on: false });

/**
 * A new comment may start here: a bound host that is not read-only (DG-229: a story's reader and
 * presenter view), and no orphaned thread waiting to re-attach.
 */
export function canComment(): boolean {
  const state = comments.store.get();
  return (
    state.host !== null && !state.host.readOnly && state.reattaching === null
  );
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
