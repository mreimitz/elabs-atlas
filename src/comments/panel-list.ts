/**
 * DG-273 — which threads the Comments panel lists. The filter pills and menu choose them
 * (`listedThreads`), the search box narrows them to the ones whose words, author, anchor or
 * suggested change contain the query, and the thread open in place stays in its spot even when
 * a change (Resolve, Reopen) takes it out of the filter, until it is closed.
 */
import { anchorWords, filterThreads, type CommentThreadSummary } from "./model";
import { listedThreads, type CommentsState } from "./store";

/** Folds case and accents, so "resume" finds "Résumé". */
function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/** The thread's first comment, author, anchor or suggested change contains every word typed. */
export function matchesSearch(
  thread: CommentThreadSummary,
  query: string,
): boolean {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = fold(
    [
      thread.firstEntry?.body ?? "",
      thread.author?.displayName ?? "",
      anchorWords(thread),
      thread.patch?.quote ?? "",
      thread.patch?.replacement ?? "",
    ].join("\n"),
  );
  return words.every((word) => haystack.includes(word));
}

/** The panel's list: the filter and the search applied, the open thread kept in its place. */
export function panelThreads(
  state: CommentsState,
  query: string,
): CommentThreadSummary[] {
  const subjectId = state.host?.subjectId ?? null;
  // Every listable thread in the chosen order; the filter is applied per thread below.
  const ordered = listedThreads({
    ...state,
    filter: { ...state.filter, status: "all", people: "everyone" },
  });
  return ordered.filter(
    (thread) =>
      thread.id === state.openThreadId ||
      (filterThreads([thread], state.filter, subjectId).length > 0 &&
        matchesSearch(thread, query)),
  );
}
