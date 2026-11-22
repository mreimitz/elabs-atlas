/**
 * The problems of the document being edited, for the top bar's Done button (owner report
 * 2026-10-18: no problem panel under the editor; Done shows the sign and lists them). A diagram's
 * come from its compile (`diagram-store`); an editor whose problems live elsewhere, such as a
 * Markdown document's front matter checks, publishes them here with how to reveal one.
 *
 * DG-411 (owner ruling 2026-11-22): one document can have more than one publisher. A story's
 * workspace publishes its front matter and saved diagnostics; its story page publishes the page's
 * checks, whose reveal selects the scene on the board. Done shows one list: every publisher's
 * problems for that document, each revealed (and fixed) by the publisher it came from. A
 * publisher that computes some problems itself from the text being edited says so
 * (`supersedes`), and the other publishers' copies of those are left out: each shows once.
 */
import { useMemo, useSyncExternalStore } from "react";
import type { DiagramIssue } from "../state/compile-text";
import { createStore } from "../state/create-store";

/** A problem's fix in place: a label of at most two words' weight and what it does. */
export interface ProblemFix {
  readonly label: string;
  run(): void;
}

export interface EditProblems {
  /** The open document the problems belong to (the route's path). */
  path: string;
  issues: readonly DiagramIssue[];
  /** Put the editor's cursor on the issue (or select its scene) and focus there. */
  reveal: (issue: DiagramIssue) => void;
  /** The issue's fix in place, offered under its row in Done's list; null for none. */
  fixOf?: (issue: DiagramIssue) => ProblemFix | null;
  /** True for another publisher's issue that this one shows itself, from the live text. */
  supersedes?: (issue: DiagramIssue) => boolean;
}

const NONE: readonly EditProblems[] = [];

const store = createStore<{ published: readonly EditProblems[] }>({
  published: NONE,
});

/** Publish an editor's problems; the returned function withdraws exactly these. */
export function publishEditProblems(problems: EditProblems): () => void {
  store.set({ published: [...store.get().published, problems] });
  return () => {
    const now = store.get().published;
    if (now.includes(problems))
      store.set({ published: now.filter((p) => p !== problems) });
  };
}

/**
 * Every publisher's problems for one document as one: the issues in publishing order without
 * the ones another publisher supersedes, each revealed and fixed by its own publisher. One
 * publisher is returned as it is.
 */
export function mergeProblems(
  publishers: readonly EditProblems[],
): EditProblems | null {
  if (publishers.length === 0) return null;
  if (publishers.length === 1) return publishers[0]!;
  const owner = new Map<DiagramIssue, EditProblems>();
  const issues: DiagramIssue[] = [];
  for (const publisher of publishers)
    for (const issue of publisher.issues) {
      if (
        publishers.some(
          (other) => other !== publisher && other.supersedes?.(issue),
        )
      )
        continue;
      owner.set(issue, publisher);
      issues.push(issue);
    }
  return {
    path: publishers[0]!.path,
    issues,
    reveal: (issue) => owner.get(issue)?.reveal(issue),
    fixOf: (issue) => owner.get(issue)?.fixOf?.(issue) ?? null,
  };
}

/** The problems published for document `path`, or null when its editors publish none. */
export function usePublishedProblems(path: string | null): EditProblems | null {
  const published = useSyncExternalStore(
    store.subscribe,
    () => store.get().published,
    () => store.get().published,
  );
  return useMemo(
    () =>
      path === null
        ? null
        : mergeProblems(published.filter((p) => p.path === path)),
    [published, path],
  );
}
