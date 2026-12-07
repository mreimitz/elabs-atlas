/**
 * DG-574: charts that belong to one document, story or whiteboard: the words and the two moves.
 * "Make a local copy" makes a chart of this document from one of the library; "Move to library"
 * makes a chart of this document an asset of its folder, the same chart. The server decides both
 * and its own sentence is shown when it refuses. React-free.
 */
import { toast } from "@elabs-ai/components-ui";
import { managedErrorMessage, type ManagedClient } from "../client";
import { MANAGED_FILE_LABELS } from "../document-permissions";
import type { DocumentKind, ManagedDocument } from "../guards";
import { applyManagedDocumentRename } from "../rename-effects";
import { managedClient, managedNavActions } from "../store";

export const OWNED_CHART_LABELS = {
  localCopy: "Make a local copy",
  toLibrary: MANAGED_FILE_LABELS.toLibrary,
  copied: "Local copy made",
  copiedDetail: (title: string) =>
    `“${title}” now belongs to this document. The chart in the library is unchanged.`,
  copiedUnplaced: "The local copy is not shown in this document",
  copiedUnplacedDetail:
    "The chart was removed while the copy was made. Undo the removal and try again.",
  copyFailed: "The local copy was not made",
  moved: "Moved to the library",
  movedDetail: (title: string) =>
    `“${title}” is now a chart of the folder, and other documents can show it.`,
  moveFailed: "The chart was not moved",
} as const;

const L = OWNED_CHART_LABELS;

/** The kinds a chart can belong to (`CHART_PARENT_KINDS` on the server). */
export const mayOwnCharts = (kind: DocumentKind | undefined): boolean =>
  kind === "doc" || kind === "story" || kind === "whiteboard";

/**
 * Moves an owned chart to its folder's library under its current ETag and says so; an open page
 * of the chart takes the new state. False, with the reason shown, when the server refuses.
 */
export async function moveChartToLibrary(
  id: string,
  client: Pick<
    ManagedClient,
    "getDocument" | "moveToLibrary"
  > = managedClient(),
): Promise<boolean> {
  let moved: { value: ManagedDocument; etag: string };
  try {
    const { etag } = await client.getDocument(id);
    moved = await client.moveToLibrary(id, etag);
  } catch (error) {
    toast.error(L.moveFailed, { description: managedErrorMessage(error) });
    return false;
  }
  applyManagedDocumentRename(moved.value, moved.etag);
  managedNavActions.refreshAll();
  toast.success(L.moved, { description: L.movedDetail(moved.value.title) });
  return true;
}

/** Copies exactly `revisionId` of a chart into `parentId`; null, with the reason shown, if refused. */
export async function copyChartInto(
  id: string,
  input: { parentDocumentId: string; revisionId: string },
  client: Pick<ManagedClient, "makeLocalCopy"> = managedClient(),
): Promise<ManagedDocument | null> {
  try {
    return await client.makeLocalCopy(id, input);
  } catch (error) {
    toast.error(L.copyFailed, { description: managedErrorMessage(error) });
    return null;
  }
}
