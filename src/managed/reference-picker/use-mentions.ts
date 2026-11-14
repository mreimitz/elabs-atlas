/**
 * DG-191: the `@` menu's list for the visual editor, from the reads the reference picker dialog
 * uses: the recent parts of this tab at once (a recent part whose title this tab does not know
 * yet is asked for once, as the dialog does), and the picker's search for the query, debounced
 * as the search views are, each new query aborting the one before. A search that has not
 * answered in `PICKER_LOAD_TIMEOUT_MS` ends as "failed". Nothing is read while the menu is
 * closed (`query` null).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { MentionResults } from "../../document-editor/mention-menu";
import { SEARCH_DEBOUNCE_MS } from "../full-text-search";
import { useRecentManaged } from "../recent";
import { readManagedDocument } from "../use-managed-compiled";
import {
  mentionSuggestions,
  searchMentions,
  type MentionSearch,
} from "./mention";
import { askRecentTitles, recentSection } from "./model";
import { pickerReads } from "./reads";

interface Answer {
  query: string;
  search: MentionSearch;
}

export function useMentionResults(
  query: string | null,
  selfId: string | null,
): MentionResults {
  const reads = useMemo(pickerReads, []);
  const recent = useRecentManaged();
  const [answer, setAnswer] = useState<Answer | null>(null);
  const open = query !== null;

  useEffect(() => {
    if (query === null) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void searchMentions(reads, query, controller.signal, { selfId }).then(
        (search) => {
          if (!controller.signal.aborted) setAnswer({ query, search });
        },
      );
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, selfId, reads]);

  // A recent part's title is known in this tab only; after a reload ask for it, once per opening
  // (as the dialog does). Closing the menu ends the opening and its title reads.
  const opening = useRef<{ signal: AbortSignal; asked: Set<string> } | null>(
    null,
  );
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    opening.current = { signal: controller.signal, asked: new Set() };
    return () => {
      controller.abort();
      opening.current = null;
    };
  }, [open]);
  useEffect(() => {
    const current = opening.current;
    if (!open || !current) return;
    askRecentTitles(recent, {
      selfId,
      asked: current.asked,
      signal: current.signal,
      read: (id, signal) => readManagedDocument(id, signal),
    });
  }, [open, recent, selfId]);

  return useMemo<MentionResults>(() => {
    if (query === null) return { status: "ready", items: [] };
    const current = answer?.query === query ? answer.search : null;
    const found = answer?.search.status === "ready" ? answer.search.picks : [];
    return {
      status: current === null ? "loading" : current.status,
      items: mentionSuggestions({
        recent: recentSection(recent, selfId),
        found,
        foundQuery: answer?.query ?? null,
        query,
      }),
    };
  }, [query, answer, recent, selfId]);
}
