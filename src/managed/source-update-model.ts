/**
 * "The original was updated" for a private copy (DG-75 step 4). Pure decisions only; the
 * notice, the comparison and the reconcile actions are in `source-update.tsx`.
 *
 * A copy's immutable `lineage` names the publication it was made from. Its review base (the
 * head revision's `reviewBasePublicationId`) starts equal to that origin and moves only when
 * the author reconciles. The original has an update when its newest publication is newer
 * than that review base.
 */
import type { Lineage, ManagedRevision, Publication } from "./guards";
import type { ManagedClient } from "./client";

export const SOURCE_LABELS = {
  title: "The original was updated",
  body: (when: string, by: string) =>
    `The original was updated on ${when} by ${by}. Your copy keeps its own edits; nothing changes until you choose.`,
  compare: "Compare",
  reconcile: "Reconcile…",
  reconcileBusy: "Reconcile is available once your changes are saved.",
  compareTitle: "The original, before and after",
  compareDescription: (base: string, target: string) =>
    `Changes in the original from the publication of ${base} that your copy is based on, to the publication of ${target}.`,
  compareUnavailable:
    "The earlier publication your copy is based on cannot be compared.",
  compareLoading: "Comparing…",
  compareNotAuthor:
    "A comparison is shown to people who can edit the original. You can still choose how to continue.",
  compareFailed: "The publications could not be compared",
  retry: "Try again",
  reconcileTitle: "Reconcile with the updated original",
  reconcileDescription:
    "Neither choice removes anything: Atlas adds a new version to your copy and keeps every earlier version in its history.",
  keep: "Keep my version",
  keepDetail:
    "Your diagram stays as it is. Atlas records that you reviewed the update.",
  start: "Start from the updated original",
  startDetail:
    "Your diagram becomes the updated original, as a new version. Your current version stays in History and can be restored.",
  keepSummary: (when: string) =>
    `Kept my version after the original was updated on ${when}`,
  startSummary: (when: string) =>
    `Started from the original updated on ${when}`,
  done: "Your copy is reconciled",
  doneDetail: "A new version was added. Earlier versions are in History.",
  failed: "The copy was not reconciled",
  cancel: "Cancel",
} as const;

export interface SourceUpdate {
  /** The original's newest publication. */
  latest: Publication;
  /** The publication the copy is currently based on, when it is among those listed. */
  base: Publication | null;
  /** The base publication's revision in the original, when known. */
  baseRevisionId: string | null;
}

/**
 * The update to offer, or `null` when the copy is current. `publications` is every
 * publication of the original that was read (any order).
 */
export function sourceUpdate(
  lineage: Lineage | null,
  head: Pick<ManagedRevision, "reviewBasePublicationId">,
  publications: readonly Publication[],
): SourceUpdate | null {
  if (!lineage || publications.length === 0) return null;
  const latest = publications.reduce((a, b) => (b.number > a.number ? b : a));
  const baseId = head.reviewBasePublicationId ?? lineage.sourcePublicationId;
  if (latest.id === baseId) return null;
  const base = publications.find((p) => p.id === baseId) ?? null;
  if (base && base.number >= latest.number) return null;
  const baseRevisionId =
    base?.revisionId ??
    (baseId === lineage.sourcePublicationId ? lineage.sourceRevisionId : null);
  return { latest, base, baseRevisionId };
}

/** At most this many pages are read; the newest publication is found among them. */
const MAX_PAGES = 5;

export async function readPublications(
  client: Pick<ManagedClient, "listPublications">,
  documentId: string,
  signal?: AbortSignal,
): Promise<Publication[]> {
  const all: Publication[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const result = await client.listPublications(documentId, {
      cursor,
      limit: 100,
      signal,
    });
    all.push(...result.items);
    if (!result.nextCursor) break;
    cursor = result.nextCursor;
  }
  return all;
}

/**
 * What the update read depends on, as plain values: the original, the publication the copy
 * was made from, and the publication it is currently reviewed against. It deliberately does
 * not include the head revision, so an autosave of the copy does not re-read the original.
 */
export interface SourceUpdateInputs {
  sourceDocumentId: string;
  sourcePublicationId: string;
  sourceRevisionId: string;
  basePublicationId: string | null;
}

export function sourceUpdateInputs(
  lineage: Lineage | null,
  head: Pick<ManagedRevision, "reviewBasePublicationId">,
): SourceUpdateInputs | null {
  if (!lineage) return null;
  return {
    sourceDocumentId: lineage.sourceDocumentId,
    sourcePublicationId: lineage.sourcePublicationId,
    sourceRevisionId: lineage.sourceRevisionId,
    basePublicationId: head.reviewBasePublicationId ?? null,
  };
}

/** The update for already-extracted inputs (same decision as `sourceUpdate`). */
export function sourceUpdateFor(
  inputs: SourceUpdateInputs,
  publications: readonly Publication[],
): SourceUpdate | null {
  return sourceUpdate(
    {
      sourceDocumentId: inputs.sourceDocumentId,
      sourcePublicationId: inputs.sourcePublicationId,
      sourceRevisionId: inputs.sourceRevisionId,
    },
    { reviewBasePublicationId: inputs.basePublicationId },
    publications,
  );
}

/** DG-557: the publication's text is shown converted, so it may not be saved anywhere. */
export class ConvertedSourceError extends Error {
  override readonly name = "ConvertedSourceError";
  constructor() {
    super(
      "The original has to be published again before its text can be used: its published charts are still in the old form.",
    );
  }
}

/**
 * The text of the original's newest publication. Read through the publication, which anyone
 * who can read the publication may do; the original's own revisions need authoring access.
 */
export async function latestPublicationYaml(
  client: Pick<ManagedClient, "getPublicationSnapshot">,
  publicationId: string,
  signal?: AbortSignal,
): Promise<string> {
  const { root } = (await client.getPublicationSnapshot(publicationId, signal))
    .snapshot;
  // DG-557: a converted text holds chart references that no save may carry over.
  if (root.convertedCharts) throw new ConvertedSourceError();
  return root.yaml;
}

/** The server compare of the original's revisions is for its authors; others get none. */
export function isCompareDenied(error: unknown): boolean {
  if (!(error instanceof Error) || error.name !== "ManagedApiError") {
    return false;
  }
  const status = (error as Error & { status?: unknown }).status;
  return status === 403 || status === 404;
}
