/**
 * The managed document on screen, for the top bar (owner decision of 2026-10-06: a managed
 * document has the same bar as a workspace file, and its server actions sit in the File menu
 * on its name). `ManagedDocumentPage` publishes what it loaded and what the person may do; the
 * bar's File menu opens the page's dialogs through `openDialog`.
 */
import { useSyncExternalStore } from "react";
import { createStore } from "../state/create-store";
import type { ManagedDocument, ManagedRevision, Publication } from "./guards";

export type ManagedDocumentDialog =
  | "access"
  /* DG-190: History, Published versions and Used in are tabs of the Details panel. */
  | "move"
  | "delete"
  /** DG-543: Merge into another whiteboard… (`whiteboard-merge/merge-dialog.tsx`). */
  | "merge"
  /** A Markdown document's Properties window (`document-properties-dialog.tsx`). */
  | "properties";

/** What the File menu offers; the server still decides every request. */
export interface ManagedDocumentPermissions {
  /** The text may be edited (a diagram or component, `document.write` not refused). */
  edit: boolean;
  /** Why it may not be, in words, when `edit` is false. */
  readOnlyReason: string | null;
  history: boolean;
  submit: boolean;
  /** Publish to Public… (DG-128): an own Personal document proposed into a Public folder. */
  publish: boolean;
  move: boolean;
  delete: boolean;
  copy: boolean;
  /** A new document may be created (Import file…; `document.create` not refused). */
  create: boolean;
}

export interface ShownManagedDocument {
  /** The document's reserved text-store path (`state/managed-path.ts`). */
  path: string;
  document: ManagedDocument;
  head: ManagedRevision;
  /** The publication a reader is shown instead of the head (DG-58 downloads name it), or null. */
  publication: Publication | null;
  permissions: ManagedDocumentPermissions;
  /** Every edit is saved (submitting for approval waits for it). */
  settled: boolean;
}

interface State {
  shown: ShownManagedDocument | null;
  dialog: ManagedDocumentDialog | null;
}

export const managedDocumentStore = createStore<State>({
  shown: null,
  dialog: null,
});

export const managedDocumentActions = {
  show(shown: ShownManagedDocument) {
    managedDocumentStore.set({ shown });
  },
  /** The page for `path` left: forget it (another page may already show its own). */
  clear(path: string) {
    if (managedDocumentStore.get().shown?.path !== path) return;
    managedDocumentStore.set({ shown: null, dialog: null });
  },
  openDialog(dialog: ManagedDocumentDialog) {
    managedDocumentStore.set({ dialog });
  },
  closeDialog() {
    managedDocumentStore.set({ dialog: null });
  },
};

function useManagedDocumentState<T>(select: (state: State) => T): T {
  const read = () => select(managedDocumentStore.get());
  return useSyncExternalStore(managedDocumentStore.subscribe, read, read);
}

/** The managed document shown at `path`, or `null` (not loaded yet, or another page). */
export function useShownManagedDocument(
  path: string | null,
): ShownManagedDocument | null {
  return useManagedDocumentState((state) =>
    state.shown && state.shown.path === path ? state.shown : null,
  );
}

export function useManagedDocumentDialog(): ManagedDocumentDialog | null {
  return useManagedDocumentState((state) => state.dialog);
}
