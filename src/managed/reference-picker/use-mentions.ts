/**
 * DG-191: the `@` menu's list for the visual editor, from the reads the reference picker dialog
 * uses: the recent parts at once (the server's recent read, which carries their titles), and the picker's search for the query, debounced
 * as the search views are, each new query aborting the one before. A search that has not
 * answered in `PICKER_LOAD_TIMEOUT_MS` ends as "failed". Nothing is read while the menu is
 * closed (`query` null).
 */
import { useEffect, useMemo, useState } from "react";
import type { MentionResults } from "../../document-editor/mention-menu";
import { SEARCH_DEBOUNCE_MS } from "../full-text-search";
import { useRecent } from "../recent-store";
import {
  mentionSuggestions,
  searchMentions,
  type MentionSearch,
} from "./mention";
import { recentSection } from "./model";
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
  const recent = useRecent();
  const [answer, setAnswer] = useState<Answer | null>(null);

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
