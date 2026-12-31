/**
 * DG-557: the parts one saved version of a document places, as THAT version pinned them
 * (`view=pinned`, never `live`: a comparison must not show today's chart as the old one). The
 * server decides what the person may read. `null` while it loads and after a failure, so the
 * placeholders stay unresolved. An answer is kept with its revision object, so a comparison whose
 * tab unmounts its sides does not ask again. A failure is not kept: a side drawn anew asks once
 * more (a rerender of a mounted side never does).
 */
import { useEffect, useRef, useState } from "react";
import type { DocumentReferences } from "./document-embeds";
import type { ManagedRevision } from "./guards";
import { managedClient } from "./store";

// Safe to key by the revision object: the entry lives no longer than the object, and a chart's
// content is a separate read that the server authorizes on its own.
const answers = new WeakMap<ManagedRevision, DocumentReferences>();

export function usePinnedReferences(
  documentId: string,
  revision: ManagedRevision,
  /** False: this version places nothing that needs the answer, so nothing is asked. */
  wanted: boolean,
): DocumentReferences | null {
  const key = `${documentId}:${revision.id}`;
  const [answer, setAnswer] = useState<{
    key: string;
    references: DocumentReferences | null;
  } | null>(null);
  const latest = useRef(revision);
  latest.current = revision;
  useEffect(() => {
    const asked = latest.current;
    if (!wanted || answers.has(asked)) return;
    const controller = new AbortController();
    const done = (references: DocumentReferences | null) => {
      // A late answer of a revision no longer shown is never drawn.
      if (controller.signal.aborted) return;
      if (references) answers.set(asked, references);
      setAnswer({ key, references });
    };
    managedClient()
      .documentReferences(documentId, asked.id, "pinned", controller.signal)
      .then(done, () => done(null));
    return () => controller.abort();
  }, [documentId, key, wanted]);
  if (!wanted) return null;
  return answer?.key === key
    ? answer.references
    : (answers.get(revision) ?? null);
}
