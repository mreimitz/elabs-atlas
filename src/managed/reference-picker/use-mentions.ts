/**
 * DG-191: the `@` menu's list for the visual editor and the Markdown source editor: the recent
 * parts at once (the server's recent read, which carries their titles), and the `@` search for
 * the query (`searchMentions`: DG-485, the reference search the search window's insert mode
 * asks, with the document being edited as its target, and the catalog). The searches go through
 * `mentionSearcher`: debounced as the insert mode's are, each new query aborting the one before,
 * an older answer never replacing a newer query's. A search that has not answered in
 * `PICKER_LOAD_TIMEOUT_MS` ends as "failed". Nothing is read while the menu is closed (`query`
 * null).
 */
import { useEffect, useMemo, useState } from "react";
import type { MentionResults } from "../../document-editor/mention-menu";
import { useRecent } from "../recent-store";
import {
  mentionResults,
  mentionSearcher,
  searchMentions,
  type MentionAnswer,
} from "./mention";
import { recentSection } from "./model";
import { mentionReads } from "./reads";

export function useMentionResults(
  query: string | null,
  selfId: string | null,
): MentionResults {
  const reads = useMemo(mentionReads, []);
  const recent = useRecent();
  const [answer, setAnswer] = useState<MentionAnswer | null>(null);
  const searcher = useMemo(
    () =>
      mentionSearcher(
        (text, signal) => searchMentions(reads, text, signal, { selfId }),
        setAnswer,
      ),
    [reads, selfId],
  );

  useEffect(() => () => searcher.stop(), [searcher]);
  useEffect(() => searcher.ask(query), [searcher, query]);

  return useMemo<MentionResults>(
    () =>
      mentionResults({
        query,
        answer,
        recent: recentSection(recent, selfId),
      }),
    [query, answer, recent, selfId],
  );
}
