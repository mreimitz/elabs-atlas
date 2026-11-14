/**
 * DG-213: the address of one version in the history timeline, `#m/doc/<id>&history=<revisionId>`
 * (an entry's Copy link). Opening it opens the document's Details panel on Versions, and the
 * timeline expands and focuses that version once it is listed. The parameter is then dropped
 * from the address (no new Back step), as a closed compare review drops `compare`.
 */
import { useEffect, useSyncExternalStore } from "react";
import { createStore } from "../state/create-store";
import { managedPath } from "../state/managed-path";
import { navigate, useRoute } from "../routes/use-hash";
import { openDetails } from "../managed/details-store";

export const HISTORY_PARAM = "history";

/** The hash of a document opened on one version of its history. */
export function historyHash(documentId: string, revisionId: string): string {
  return `#m/doc/${documentId}&${HISTORY_PARAM}=${revisionId}`;
}

/** The full link to copy, for `origin` and `pathname` of the running page. */
export function historyUrl(
  location: { origin: string; pathname: string },
  documentId: string,
  revisionId: string,
): string {
  return `${location.origin}${location.pathname}${historyHash(documentId, revisionId)}`;
}

interface Reveal {
  documentId: string;
  revisionId: string;
}

/** The version a history link asked to show, until the timeline has shown it. */
export const historyRevealStore = createStore<{ reveal: Reveal | null }>({
  reveal: null,
});

export function useHistoryReveal(documentId: string): string | null {
  const read = () => {
    const reveal = historyRevealStore.get().reveal;
    return reveal?.documentId === documentId ? reveal.revisionId : null;
  };
  return useSyncExternalStore(historyRevealStore.subscribe, read, read);
}

export function clearHistoryReveal(): void {
  historyRevealStore.set({ reveal: null });
}

/** Reads `&history=` for the open document: opens Versions and asks the timeline to show it. */
export function HistoryLinkHost({ documentId }: { documentId: string }) {
  const route = useRoute();
  const revisionId =
    route.kind === "doc" && route.path === managedPath(documentId)
      ? (route.history ?? null)
      : null;
  useEffect(() => {
    if (revisionId === null || route.kind !== "doc") return;
    historyRevealStore.set({ reveal: { documentId, revisionId } });
    openDetails(documentId, "versions");
    const { history: _shown, ...rest } = route;
    navigate(rest, { replace: true });
  }, [documentId, revisionId, route]);
  return null;
}
