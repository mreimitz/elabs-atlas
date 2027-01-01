/**
 * Documents kept outside the workspace store: managed (server) documents, which open in the
 * same tabs and document page as workspace files (owner decision of 2026-10-06). The shell
 * reads workspace files' titles and save state from the workspace store; for these it reads
 * this store, which the managed modules keep up to date, and it saves or drops their edits
 * through the actions they register. React-free apart from the read hook.
 */
import { useSyncExternalStore } from "react";
import { createStore } from "./create-store";
import { stopUploads } from "./document-uploads";
import { isManagedPath } from "./managed-path";

export interface ExternalDocument {
  /** The document's title as the server last named it. */
  title?: string;
  /** What kind of document it is (the tab's icon). */
  kind?:
    | "diagram"
    | "component"
    | "catalog-entry"
    | "doc"
    | "image"
    | "story"
    | "story-template"
    | "project"
    | "product"
    | "theme"
    | "document-design"
    | "whiteboard"
    | "chart"
    | "design-package"
    // DG-584: a table (its editor is DG-585).
    | "table"
    // DG-587: a workbook, whose page is the map of its tables.
    | "workbook"
    // DG-590: a form, listed by the server and opened nowhere yet.
    | "form";
  /**
   * DG-284 (RS-24 §3): the folder it sits in, as the server last said, so the phone tab
   * switcher can tell two open documents with the same title apart by location.
   */
  folderId?: string;
  /** Edits not saved yet (pending, saving, or refused). */
  dirty: boolean;
  /** The last save failed, or is held by a conflict: closing the tab asks first. */
  failed: boolean;
  /** Someone else saved meanwhile. */
  conflict: boolean;
}

export interface ExternalDocumentActions {
  /** Save the shown document's pending edits now (closing its tab). */
  saveNow(): void;
  /** Drop the shown document's unsaved edits in memory ("Close without saving"). */
  discard(path: string): void;
}

export const externalDocumentStore = createStore<{
  documents: Record<string, ExternalDocument>;
}>({ documents: {} });

let actions: ExternalDocumentActions | null = null;
let dropTab: ((path: string) => void) | null = null;

/** The mode store registers how a tab leaves the strip without saving or navigating. */
export function setExternalTabDropper(next: (path: string) => void): void {
  dropTab = next;
}

/** A managed document was deleted or is gone: its tab leaves the strip. */
export function dropExternalTab(path: string): void {
  dropTab?.(path);
}

/**
 * A managed document was moved to Trash: edits not saved yet are dropped (they can no longer
 * be saved, and must not hold up opening another document), and its tab leaves the strip.
 */
export function forgetExternalDocument(path: string): void {
  stopUploads(path);
  externalActionsFor(path)?.discard(path);
  dropExternalTab(path);
  updateExternalDocument(path, {
    dirty: false,
    failed: false,
    conflict: false,
  });
}

/** The managed modules register how their documents save and discard. */
export function registerExternalDocuments(
  next: ExternalDocumentActions | null,
): void {
  actions = next;
}

/** The registered actions when `path` is an external document, else `null`. */
export function externalActionsFor(
  path: string | null | undefined,
): ExternalDocumentActions | null {
  return isManagedPath(path) ? actions : null;
}

const CLEAN: ExternalDocument = {
  dirty: false,
  failed: false,
  conflict: false,
};

export function externalDocument(path: string): ExternalDocument {
  return externalDocumentStore.get().documents[path] ?? CLEAN;
}

/** Merge what is now known about one document. */
export function updateExternalDocument(
  path: string,
  patch: Partial<ExternalDocument>,
): void {
  const { documents } = externalDocumentStore.get();
  const current = documents[path] ?? CLEAN;
  const next = { ...current, ...patch };
  if (
    next.title === current.title &&
    next.kind === current.kind &&
    next.folderId === current.folderId &&
    next.dirty === current.dirty &&
    next.failed === current.failed &&
    next.conflict === current.conflict
  )
    return;
  externalDocumentStore.set({ documents: { ...documents, [path]: next } });
}

/** Every external document's state (the tab strip). */
export function useExternalDocuments(): Record<string, ExternalDocument> {
  return useSyncExternalStore(
    externalDocumentStore.subscribe,
    () => externalDocumentStore.get().documents,
  );
}
