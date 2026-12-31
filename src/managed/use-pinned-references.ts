/**
 * DG-557: the placed charts of a text drawn as it was fixed: one saved version of a document
 * (History, `view=pinned`) or one publication (`view=approved`), never `live`, so today's chart is
 * not shown as the old one. The server decides what the person may read. The references are
 * `null` while they load and after a failure, so the placeholders stay unresolved. An answer is
 * kept with its owner object, so a view whose tab unmounts does not ask again. A failure is not
 * kept: a view drawn anew asks once more (a rerender of a mounted one never does).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { documentBodyModel, type DocumentReferences } from "./document-embeds";
import type { PlacedCharts } from "./document-embeds-extension";
import type { ManagedRevision } from "./guards";
import { managedClient } from "./store";

/** A publication: the caller keeps the object for as long as it shows that publication. */
export interface PublicationSource {
  publicationId: string;
}

export type PinnedSource =
  { documentId: string; revision: ManagedRevision } | PublicationSource;

// Keyed by the revision object (History) or the publication source object: the entry lives no
// longer than the object, and a chart's content is a separate read that the server authorizes on
// its own.
const answers = new WeakMap<object, DocumentReferences>();

const ownerOf = (source: PinnedSource): object =>
  "revision" in source ? source.revision : source;

function readReferences(source: PinnedSource, signal: AbortSignal) {
  return "revision" in source
    ? managedClient().documentReferences(
        source.documentId,
        source.revision.id,
        "pinned",
        signal,
      )
    : managedClient().publicationReferences(
        source.publicationId,
        "approved",
        signal,
      );
}

function usePinnedReferences(
  source: PinnedSource | undefined,
  /** False: this text places nothing that needs the answer, so nothing is asked. */
  wanted: boolean,
): DocumentReferences | null {
  const key = !source
    ? ""
    : "revision" in source
      ? `${source.documentId}:${source.revision.id}`
      : source.publicationId;
  const [answer, setAnswer] = useState<{
    key: string;
    references: DocumentReferences | null;
  } | null>(null);
  const latest = useRef(source);
  latest.current = source;
  useEffect(() => {
    const asked = latest.current;
    if (!wanted || !asked || answers.has(ownerOf(asked))) return;
    const controller = new AbortController();
    const done = (references: DocumentReferences | null) => {
      // A late answer of a source no longer shown is never drawn.
      if (controller.signal.aborted) return;
      if (references) answers.set(ownerOf(asked), references);
      setAnswer({ key, references });
    };
    readReferences(asked, controller.signal).then(done, () => done(null));
    return () => controller.abort();
  }, [key, wanted]);
  if (!wanted || !source) return null;
  return answer?.key === key
    ? answer.references
    : (answers.get(ownerOf(source)) ?? null);
}

/**
 * What `structureExtension` needs to draw the placed saved charts of `stored`, from `source`.
 * Undefined without a source, and when the text places no saved chart outside `charts` (its
 * converted charts, drawn without any answer): then nothing is asked.
 */
export function usePlacedCharts(
  source: PinnedSource | undefined,
  stored: string,
  charts: ReadonlyMap<string, string>,
): PlacedCharts | undefined {
  const asks = source !== undefined;
  // Matched over the whole stored text, as the server counts directives: the front matter says
  // whether part heads are data.
  const places = useMemo(() => {
    if (!asks) return false;
    const model = documentBodyModel(stored, null);
    return model.embeds.some((entry) => {
      const ref = model.requests.get(entry.offset)?.ref;
      return (
        entry.directive === "chart-asset" &&
        ref !== undefined &&
        !charts.has(ref)
      );
    });
  }, [asks, stored, charts]);
  const references = usePinnedReferences(source, places);
  return useMemo(
    () => (places ? { stored, references } : undefined),
    [places, stored, references],
  );
}
