/**
 * DG-76 step 5, the author's side: bring a stale proposal up to date. The review does not
 * name the author's private copy, so the copy is found among the author's own documents: the
 * one that has the proposal's submitted revision. Pure decisions, no rendering.
 */
import { isAbort, type ManagedClient } from "./client";
import type { ManagedDocument, ReviewProposal } from "./guards";

export const RECONCILE_LABELS = {
  action: "Bring up to date…",
  title: "Bring this draft up to date?",
  description:
    "Your private draft gets a new version that includes what was published since. Nothing is published and this proposal stays as it is; open the draft and submit it again.",
  confirm: "Bring up to date",
  working: "Working…",
  cancel: "Cancel",
  close: "Close",
  noCopy:
    "Your private draft for this proposal could not be found, so it cannot be updated here.",
  done: "Your draft is up to date. Open it and submit it again.",
  openDraft: "Open my draft",
  conflictsTitle:
    "Some changes overlap with what was published. Nothing was changed.",
  conflictsMore: "More overlapping changes are not shown.",
  base: "Before",
  ours: "Yours",
  theirs: "Published",
  none: "(nothing)",
} as const;

/** Documents read per page, and pages read, while looking for the author's copy. */
const SCAN_PAGE = 100;
const SCAN_PAGES = 10;

/** A short reading of a path such as `zones › 0 › title`. */
export function conflictPath(path: readonly (string | number)[]): string {
  return path.length === 0 ? "(whole file)" : path.join(" › ");
}

/** One side of a conflict, shortened to a readable line. */
export function conflictSide(value: string | null): string {
  if (value === null) return RECONCILE_LABELS.none;
  const line = value.replace(/\s+/g, " ").trim();
  return line.length > 120 ? `${line.slice(0, 117)}…` : line || '""';
}

/**
 * The author's private copy that holds the proposal's submitted revision, or null. Only copies
 * of the proposal's target are asked about the revision, so the scan stays small.
 */
export async function findProposalCopy(
  client: Pick<ManagedClient, "listDocuments" | "getRevision">,
  proposal: Pick<ReviewProposal, "targetDocumentId" | "submittedRevisionId">,
  signal?: AbortSignal,
): Promise<ManagedDocument | null> {
  // A proposal into a Public folder (DG-128) has no target document and no copy to bring up to date.
  if (proposal.targetDocumentId === null) return null;
  let cursor: string | null = null;
  for (let pages = 0; pages < SCAN_PAGES; pages++) {
    const page: Awaited<ReturnType<ManagedClient["listDocuments"]>> =
      await client.listDocuments({
        view: "mine",
        cursor,
        limit: SCAN_PAGE,
        signal,
      });
    for (const document of page.items) {
      if (document.lineage?.sourceDocumentId !== proposal.targetDocumentId)
        continue;
      try {
        await client.getRevision(
          document.id,
          proposal.submittedRevisionId,
          signal,
        );
        return document;
      } catch (error) {
        if (isAbort(error)) throw error;
        // Another copy of the same original: it does not hold this revision.
      }
    }
    if (!page.nextCursor) return null;
    cursor = page.nextCursor;
  }
  return null;
}
