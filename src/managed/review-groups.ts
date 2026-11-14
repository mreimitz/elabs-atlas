/**
 * DG-200: the Reviews list grouped, so seven publications of one folder read as one folder with
 * a count instead of seven identical rows. Folder publications group by the folder they publish;
 * proposals by the diagram (or the Public folder) they propose into. Order is the server's:
 * a group sits where its newest row was, and rows keep their order inside it.
 */
import type { FolderPublicationSummary } from "./folder-publications";
import type { ReviewProposal } from "./guards";
import { folderTrail } from "../reviews/reviews-model";

export interface ReviewGroup<T> {
  key: string;
  title: string;
  items: T[];
}

function group<T>(
  items: readonly T[],
  keyOf: (item: T) => string,
  titleOf: (item: T) => string,
): ReviewGroup<T>[] {
  const groups = new Map<string, ReviewGroup<T>>();
  for (const item of items) {
    const key = keyOf(item);
    const existing = groups.get(key);
    if (existing) existing.items.push(item);
    else groups.set(key, { key, title: titleOf(item), items: [item] });
  }
  return [...groups.values()];
}

export function groupFolderPublications(
  items: readonly FolderPublicationSummary[],
): ReviewGroup<FolderPublicationSummary>[] {
  return group(
    items,
    (entry) => `folder:${entry.sourceFolderId}`,
    (entry) => entry.name,
  );
}

export function groupProposals(
  items: readonly ReviewProposal[],
): ReviewGroup<ReviewProposal>[] {
  return group(
    items,
    (proposal) =>
      proposal.targetDocumentId !== null
        ? `document:${proposal.targetDocumentId}`
        : proposal.targetFolderId !== null
          ? `folder:${proposal.targetFolderId}`
          : `proposal:${proposal.id}`,
    (proposal) =>
      proposal.targetDocumentId === null && proposal.targetFolderPath
        ? folderTrail(proposal.targetFolderPath)
        : proposal.submittedTitle,
  );
}
