/**
 * DG-338 (C2): a page section that shows other documents inline (a project's About, a
 * product's documentation) hears when one of them changes, through the tab's change stream
 * (`tab-change-stream.ts`). `onChange` runs once per event naming one of `ids`; the pages pass
 * their resolve's reload, which waits a moment and asks with `If-None-Match`, so a burst is one
 * read and an unchanged answer is a 304. While the stream is down nothing is heard here: the
 * page's own document is still polled every 30 s (`document-refresh.ts`), and a new head there
 * reads the resolve again.
 */
import { useEffect, useRef } from "react";
import { tabChangeStream } from "./tab-change-stream";

export function useDocumentChanges(
  ids: readonly (string | null | undefined)[],
  onChange: () => void,
): void {
  const latest = useRef(onChange);
  latest.current = onChange;
  const key = ids.filter((id): id is string => Boolean(id)).join(",");
  useEffect(() => {
    if (!key) return;
    const wanted = new Set(key.split(","));
    const release = tabChangeStream.acquire();
    const off = tabChangeStream.on("document.changed", (event) => {
      if (wanted.has(event.resourceId)) latest.current();
    });
    return () => {
      off();
      release();
    };
  }, [key]);
}
