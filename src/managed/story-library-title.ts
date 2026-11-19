/**
 * DG-360 (owner decision 2026-11-19, "Rename everywhere"): a title edited on the story page also
 * renames the story in the library, so its tab, folder row, search and recent list show the
 * same name as the page. The YAML title is saved by the editor as usual; this changes the name
 * Atlas shows (`PATCH /api/v1/documents/{id}`), which the sidebar's Rename… changes too.
 *
 * The rename and the editor's save both move the document's ETag. The editor already retries a
 * save that meets a metadata-only change (`reconcile`), and the rename waits for the save in
 * flight first and tries once more when a save slipped in between.
 */
import { isManagedApiError, type ManagedClient } from "./client";
import { renameManagedDocument } from "./folder-commands";
import type { ManagedDocument } from "./guards";
import type { Tagged } from "./client";

export interface LibraryRenameDeps {
  client: Pick<ManagedClient, "getDocument" | "renameDocument">;
  /** Wait for the editor's save in flight (the title's own included). */
  settle(): Promise<unknown>;
  /** Show the new name everywhere it is on screen (tab, recent list, editor's copy, page). */
  applied(document: ManagedDocument, etag: string): void;
  /** Re-read the sidebar. */
  refresh(): Promise<unknown>;
}

function moved(error: unknown): boolean {
  return (
    isManagedApiError(error) &&
    (error.status === 409 ||
      error.status === 412 ||
      error.code === "conflict" ||
      error.code === "precondition-failed")
  );
}

/**
 * Rename the library entry to `title`. True once renamed (or already so named); false when the
 * server refused, for the caller to say so. Never throws.
 */
export async function renameStoryInLibrary(
  deps: LibraryRenameDeps,
  documentId: string,
  title: string,
): Promise<boolean> {
  const name = title.trim();
  if (!name) return false;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await deps.settle();
      const renamed: Tagged<ManagedDocument> = await renameManagedDocument(
        deps.client,
        documentId,
        name,
      );
      deps.applied(renamed.value, renamed.etag);
      await deps.refresh();
      return true;
    } catch (error) {
      if (attempt === 0 && moved(error)) continue;
      return false;
    }
  }
  return false;
}
