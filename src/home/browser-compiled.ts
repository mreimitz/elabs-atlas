/**
 * DG-111 step 2: one document of Home's grid, read and compiled for its cover and the preview
 * drawer, from the source its item names. A workspace file is read through the local file API
 * (`use-compiled-document.ts`); a hosted document (a reserved managed path) through the managed
 * API with its pinned components (`managed/use-managed-compiled.ts`, as hosted Home's cards do).
 * The same canvas draws either; nothing is written.
 */
import { pictureKey, useManagedCover } from "../managed/use-managed-compiled";
import { managedDocumentId } from "../state/managed-path";
import type { WorkspaceBrowseItem } from "./browser-model";
import {
  useCompiledDocument,
  type CompiledDocument,
} from "./use-compiled-document";

export function useBrowseCompiled(
  item: Pick<WorkspaceBrowseItem, "id" | "path" | "mtime">,
  enabled = true,
): {
  result: CompiledDocument;
  /** Remounts the canvas when the drawing changes: the file's mtime, the document's head. */
  identity: string;
} {
  const hostedId = managedDocumentId(item.path);
  const local = useCompiledDocument(item, enabled && hostedId === null);
  const hosted = useManagedCover(hostedId ?? "", enabled && hostedId !== null);
  if (hostedId === null)
    return { result: local, identity: `${item.id}:${item.mtime}` };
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
