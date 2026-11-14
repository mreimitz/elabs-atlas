import { diagramStore } from "../state/diagram-store";
import {
  externalDocument,
  type ExternalDocument,
} from "../state/external-documents";
import { isManagedPath } from "../state/managed-path";
import {
  workspaceStore,
  type WorkspaceState,
} from "../workspace/workspace-store";

export interface SavePendingInput {
  path: string | null;
  text: string;
  loadedText: string;
  workspace: Pick<WorkspaceState, "current" | "dirty" | "save" | "conflict">;
  external?: Pick<ExternalDocument, "dirty" | "failed" | "conflict">;
}

/** Pending autosave includes debounce and newer edits during an earlier write. */
export function isSavePending({
  path,
  text,
  loadedText,
  workspace,
  external,
}: SavePendingInput): boolean {
  if (path === null) return false;
  if (isManagedPath(path))
    return (
      !external?.failed &&
      !external?.conflict &&
      (external?.dirty === true || text !== loadedText)
    );
  if (workspace.current?.path !== path) return false;
  // A failed save is actionable, not a save that is still in progress.
  if (workspace.save === "error" || workspace.conflict) return false;
  return workspace.save === "saving" || workspace.dirty || text !== loadedText;
}

/** Shared by the toolbar and every edit-mode exit, including keyboard and resize controls. */
export function currentSavePending(): boolean {
  const { path, text, loadedText } = diagramStore.get();
  return isSavePending({
    path,
    text,
    loadedText,
    workspace: workspaceStore.get(),
    external: externalDocument(path ?? ""),
  });
}

export interface UnsavedInput {
  path: string;
  workspace: Pick<WorkspaceState, "current" | "save" | "conflict">;
  external?: Pick<ExternalDocument, "failed" | "conflict">;
}

/**
 * DG-186 (owner decision 2026-10-24): whether a change to `path` could not be saved: its save
 * failed, a conflict holds it, or its text cannot be saved (a managed document's problems or
 * read-only state). A save that is merely pending or in flight is not unsaved: Escape waits for
 * it as Done does. Local files and managed documents answer alike.
 */
export function isUnsaved({
  path,
  workspace,
  external,
}: UnsavedInput): boolean {
  if (isManagedPath(path))
    return external?.failed === true || external?.conflict === true;
  if (workspace.current?.path !== path) return false;
  return workspace.save === "error" || workspace.conflict;
}

/** `isUnsaved` for the stores now; Escape in edit mode asks "Keep editing / Leave" when true. */
export function hasUnsavedChanges(path: string): boolean {
  return isUnsaved({
    path,
    workspace: workspaceStore.get(),
    external: externalDocument(path),
  });
}
