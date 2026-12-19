/**
 * DG-229 (slice 3): a story's comment threads, read once for a history entry or a compare so its
 * scene tiles can show their counts. The server answers only a reader who may see the story's
 * comments; any refusal or failure means no counts, never an error in the history.
 */
import { useEffect, useState } from "react";
import type { CommentThreadSummary } from "../comments/model";
import { comments } from "../comments/store";

export function useStoryThreads(
  documentId: string,
): readonly CommentThreadSummary[] {
  const [threads, setThreads] = useState<readonly CommentThreadSummary[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    setThreads([]);
    comments
      .client()
      .list(documentId, controller.signal)
      .then(
        (list) => {
          if (!controller.signal.aborted) setThreads(list.threads);
        },
        () => {
          // No access, or the list is not there: the tiles show no count.
        },
      );
    return () => controller.abort();
  }, [documentId]);
  return threads;
}
