/**
 * The problems of the document being edited, for the top bar's Done button (owner report
 * 2026-10-18: no problem panel under the editor; Done shows the sign and lists them). A diagram's
 * come from its compile (`diagram-store`); an editor whose problems live elsewhere, such as a
 * Markdown document's front matter checks, publishes them here with how to reveal one.
 */
import { useSyncExternalStore } from "react";
import type { DiagramIssue } from "../state/compile-text";
import { createStore } from "../state/create-store";

export interface EditProblems {
  /** The open document the problems belong to (the route's path). */
  path: string;
  issues: readonly DiagramIssue[];
  /** Put the editor's cursor on the issue and focus the editor. */
  reveal: (issue: DiagramIssue) => void;
}

const store = createStore<{ published: EditProblems | null }>({
  published: null,
});

/** Publish an editor's problems; the returned function withdraws exactly these. */
export function publishEditProblems(problems: EditProblems): () => void {
  store.set({ published: problems });
  return () => {
    if (store.get().published === problems) store.set({ published: null });
  };
}

/** The problems published for document `path`, or null when its editor publishes none. */
export function usePublishedProblems(path: string | null): EditProblems | null {
  const published = useSyncExternalStore(
    store.subscribe,
    () => store.get().published,
    () => store.get().published,
  );
  return published !== null && published.path === path ? published : null;
}
