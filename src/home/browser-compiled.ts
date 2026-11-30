/**
 * DG-111 step 2: one document of Home's grid, read and compiled for its cover and the preview
 * drawer: a hosted document (a reserved managed path) through the managed API with its pinned
 * components (`managed/use-managed-compiled.ts`, as hosted Home's cards do). Nothing is written.
 */
import { pictureKey, useManagedCover } from "../managed/use-managed-compiled";
import type { CompiledDiagram } from "../state/compile-text";
import { managedDocumentId } from "../state/managed-path";
import type { WorkspaceBrowseItem } from "./browser-model";

export type CompiledDocument =
  | { status: "loading"; compiled: null }
  | { status: "ready"; compiled: CompiledDiagram; description?: string }
  | { status: "error"; compiled: null; error: string };

/** DG-113: an item that is not a hosted document has no picture source any more. */
const NOT_HOSTED: CompiledDocument = {
  status: "error",
  compiled: null,
  error: "This document is not stored in Atlas.",
};

export function useBrowseCompiled(
  item: Pick<WorkspaceBrowseItem, "id" | "path" | "mtime">,
  enabled = true,
): {
  result: CompiledDocument;
  /** Remounts the canvas when the drawing changes: the file's mtime, the document's head. */
  identity: string;
} {
  const hostedId = managedDocumentId(item.path);
  const hosted = useManagedCover(hostedId ?? "", enabled && hostedId !== null);
  if (hostedId === null)
    return { result: NOT_HOSTED, identity: `${item.id}:${item.mtime}` };
  return {
    result:
      hosted.status === "ready"
        ? { status: "ready", compiled: hosted.compiled }
        : hosted.status === "error"
          ? { status: "error", compiled: null, error: hosted.error }
          : { status: "loading", compiled: null },
    // A draft's head, or a reader's publication.
    identity: hosted.document
      ? pictureKey(hosted.document)
      : `${item.id}:loading`,
  };
}
