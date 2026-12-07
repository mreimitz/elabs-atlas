import { diagramStore } from "../state/diagram-store";
import {
  externalDocument,
  type ExternalDocument,
} from "../state/external-documents";
import { uploadsPending } from "../state/document-uploads";
import { isManagedPath } from "../state/managed-path";

/**
 * DG-113 slice 7: only hosted documents save; a document without a hosted path (a share link)
 * never has a save pending or unsaved.
 */
export interface SavePendingInput {
  path: string | null;
  text: string;
  loadedText: string;
  external?: Pick<ExternalDocument, "dirty" | "failed" | "conflict">;
  /** DG-536: a file is being sent into the document; its change to the text comes after it. */
  sending?: boolean;
}

/** Pending autosave includes debounce and newer edits during an earlier write. */
export function isSavePending({
  path,
  text,
  loadedText,
  external,
  sending = false,
}: SavePendingInput): boolean {
  if (path === null || !isManagedPath(path)) return false;
  return (
    !external?.failed &&
    !external?.conflict &&
    (external?.dirty === true || text !== loadedText || sending)
  );
}

/** Shared by the toolbar and every edit-mode exit, including keyboard and resize controls. */
export function currentSavePending(): boolean {
  const { path, text, loadedText } = diagramStore.get();
  return isSavePending({
    path,
    text,
    loadedText,
    external: externalDocument(path ?? ""),
    sending: uploadsPending(path) === "sending",
  });
}

export interface UnsavedInput {
  path: string;
  external?: Pick<ExternalDocument, "failed" | "conflict">;
}

/**
 * DG-186 (owner decision 2026-10-24): whether a change to `path` could not be saved: its save
 * failed, a conflict holds it, or its text cannot be saved (a managed document's problems or
 * read-only state). A save that is merely pending or in flight is not unsaved: Escape waits for
 * it as Done does.
 */
export function isUnsaved({ path, external }: UnsavedInput): boolean {
  if (!isManagedPath(path)) return false;
  return external?.failed === true || external?.conflict === true;
}

/** `isUnsaved` for the stores now; Escape in edit mode asks "Keep editing / Leave" when true. */
export function hasUnsavedChanges(path: string): boolean {
  return isUnsaved({ path, external: externalDocument(path) });
}
