import type { DocumentKind } from "../guards";
/**
 * The browser's one managed editing session (`managed-editing.ts`), bound to the shared text
 * store, the managed client and the shared autosave delay.
 *
 * DG-136: a Markdown document (kind `doc`) is held in `markdownTextStore` instead, so the
 * diagram compiler, its completions, references and canvas never see it. While its page shows
 * it, the diagram store holds an empty text under the same path: the top bar, the tabs and the
 * unload guard read "which document is shown" from there, as for every other document.
 */
import { useSyncExternalStore } from "react";
import { flushAuthoring } from "../../state/authoring-flush";
import { historyActions, undoneInHistory } from "../../state/history";
import { createStore } from "../../state/create-store";
import { anyUploadsPending } from "../../state/document-uploads";
import { editAccessActions } from "../../state/edit-access";
import {
  diagramActions,
  diagramStore,
  documentActions,
} from "../../state/diagram-store";
import { managedClient, managedNavStore } from "../store";
import {
  currentComponentFiles,
  putComponentFiles,
} from "../../state/component-files";
import {
  addedReferencePins,
  startHostedReferenceCheck,
} from "../hosted-references";
import { allDocuments } from "../library-collections";
import {
  externalDocumentStore,
  registerExternalDocuments,
  updateExternalDocument,
} from "../../state/external-documents";
import {
  createManagedEditing,
  managedPath,
  sourceFormat,
  type EditedText,
  type EditingState,
  type ManagedEditing,
  type SaveStatus,
  type UnsavedElsewhere,
  heldAsPlainText,
} from "./managed-editing";
import { undoneInEditor, writeBack } from "./editor-write-back";
import { currentStorageAccount, currentSubjectId } from "../account-storage";
import { registerSessionEndKeeper } from "../session-end";
import { pendingEdits } from "../../whiteboard/pending-edits";
import {
  createPendingRecovery,
  type PendingRecovery,
} from "../../whiteboard/pending-recovery";
import {
  clearKeptEdit,
  keepEdit,
  keptEditStorage,
  takeKeptEdit,
} from "./kept-edits";

let session: ManagedEditing | null = null;

/** DG-136: the text of the open Markdown document, apart from the diagram store. */
export interface MarkdownTextState {
  text: string;
  /** The document's managed path, or null before one is opened. */
  path: string | null;
  /** Bumped by every load: a new document gets a new source editor and undo history. */
  loadCount: number;
}

export const markdownTextStore = createStore<MarkdownTextState>({
  text: "",
  path: null,
  loadCount: 0,
});

/**
 * The diagram store shows `path` with an empty text, so everything that asks which document
 * is shown (the top bar, the tabs, the editing session's `active`) sees this one. Its text is
 * never the Markdown: nothing compiles, lays out or completes a document's text.
 */
function holdDiagramPath(path: string): void {
  watchPlaceholder();
  const shown = diagramStore.get();
  if (shown.path === path && shown.text === "" && shown.loadedText === "")
    return;
  diagramActions.load("", path);
  clearPlaceholderIssues();
}

/** True while the diagram store shows the empty placeholder of the open Markdown document. */
function showsPlaceholder(): boolean {
  const { path } = markdownTextStore.get();
  const shown = diagramStore.get();
  return path !== null && shown.path === path && shown.text === "";
}

/**
 * The empty placeholder is not a diagram, and that is not the document's problem: the top
 * bar's problem count stays at none (the source pane lists the document's own diagnostics).
 */
function clearPlaceholderIssues(): void {
  if (!showsPlaceholder()) return;
  const { compiled, drawn } = diagramStore.get();
  if (compiled.issues.length === 0 && drawn.issues.length === 0) return;
  diagramStore.set({
    compiled: { ...compiled, issues: [] },
    drawn: { ...drawn, issues: [] },
  });
}

let watching = false;
/**
 * Any later compile of the placeholder (a catalog load or a hosted catalog poll recompiles the
 * shown text) would bring the "not an architecture diagram" issue back: clear it again.
 */
function watchPlaceholder(): void {
  if (watching) return;
  watching = true;
  diagramStore.subscribe(clearPlaceholderIssues);
}

/**
 * The tab must not close or reload on edits that are not saved yet: a diagram's text differs
 * from its loaded text, a Markdown document's edits live in the editing session, whose status
 * the shell mirrors into the external-document store (`mirrorIntoShell`). A file still on its way
 * into a document (DG-536) is in neither.
 */
export function managedEditsUnsaved(): boolean {
  return (
    anyUploadsPending() ||
    Object.values(externalDocumentStore.get().documents).some(
      (d) => d.dirty || d.failed,
    )
  );
}

export const markdownTextActions = {
  /** The source editor's every change. */
  setText(text: string): void {
    if (text !== markdownTextStore.get().text) markdownTextStore.set({ text });
  },
  /** Show a Markdown document: its text here, its path in the diagram store. */
  load(text: string, path: string): void {
    markdownTextStore.set((state) => ({
      text,
      path,
      loadCount: state.loadCount + 1,
    }));
    holdDiagramPath(path);
  },
  /** Show `text` read-only (a reader, a publication) unless it is already shown. */
  show(text: string, path: string): void {
    const state = markdownTextStore.get();
    if (state.path === path && state.text === text) holdDiagramPath(path);
    else markdownTextActions.load(text, path);
  },
};

/** Read-only hydration must never appear as a change to a held writable draft. */
export function showReadOnlyText(
  editing: ManagedEditing,
  path: string,
  yaml: string,
  kind: DocumentKind,
): UnsavedElsewhere | null {
  const unsaved = editing.releaseForReadOnly();
  if (unsaved) return unsaved;
  if (heldAsPlainText(kind)) {
    markdownTextActions.show(yaml, path);
    return null;
  }
  const { path: shown, loadedText, text } = diagramStore.get();
  if (shown === path && loadedText === yaml && text === yaml) return null;
  diagramActions.load(yaml, path);
  return null;
}

/** The editing session's view of the Markdown store. */
export const markdownBinding: EditedText = {
  get: () => {
    const { text, path } = markdownTextStore.get();
    // Shown only while the diagram store holds the same path (another page replaces it).
    return {
      text,
      path: path !== null && diagramStore.get().path === path ? path : null,
    };
  },
  subscribe: markdownTextStore.subscribe,
  load: markdownTextActions.load,
  // The tab's dirty mark and the unload guard (`managedEditsUnsaved`) read the session's
  // status (`mirrorIntoShell`): the diagram store holds no text of a document.
  markPersisted: () => undefined,
  // The server's text, as one undo step in the source editor (its value changes in place).
  replace: (text) => markdownTextStore.set({ text }),
  // DG-137: the store first, so the editor's change report finds the text it already holds;
  // then the source editor, joined to the undo step of the change that caused the save.
  rewrite: (text) => {
    markdownTextStore.set({ text });
    writeBack("markdown", text);
  },
  undone: () => undoneInEditor("markdown"),
  flush: flushAuthoring,
};

/** Unsaved text: closing the document's tab saves it first. */
const UNSAVED: ReadonlySet<SaveStatus["kind"]> = new Set([
  "pending",
  "saving",
  "invalid",
  "failed",
  "conflict",
]);
/** Text that could not be saved: closing the document's tab asks first. */
const FAILED: ReadonlySet<SaveStatus["kind"]> = new Set([
  "invalid",
  "failed",
  "conflict",
  "read-only",
]);

/**
 * The tab strip and the mode store read a managed document's title and save state from the
 * external-document store, and save or drop its edits through the actions registered here.
 */
export function mirrorIntoShell(editing: ManagedEditing): void {
  registerExternalDocuments({
    saveNow: () => void editing.saveNow(),
    // Only the document this editor holds; another one has nothing here to drop.
    discard: (path) => {
      const { documentId } = editing.store.get();
      if (documentId !== null && managedPath(documentId) === path)
        editing.discard();
    },
  });
  let mirrored: string | null = null;
  const mirror = () => {
    const { documentId, loaded, status } = editing.store.get();
    if (mirrored !== null && mirrored !== documentId) {
      updateExternalDocument(managedPath(mirrored), {
        dirty: false,
        failed: false,
        conflict: false,
      });
      editAccessActions.restore(managedPath(mirrored));
    }
    mirrored = documentId;
    if (documentId === null) return;
    updateExternalDocument(managedPath(documentId), {
      ...(loaded ? { title: loaded.document.title } : {}),
      dirty: UNSAVED.has(status.kind),
      failed: FAILED.has(status.kind),
      conflict: status.kind === "conflict",
    });
    // DG-285 (N05): a save the server refused for good stops the element modal's Save too.
    if (status.kind === "read-only")
      editAccessActions.revoke(managedPath(documentId), status.message);
    else editAccessActions.restore(managedPath(documentId));
  };
  editing.store.subscribe(mirror);
  mirror();
}

/**
 * DG-110 step 4: the open hosted document's unpinned `ws/` references that cannot be resolved
 * show the compiler's `ref-missing` (`hosted-references.ts`). Runs for the editing session's
 * document only, so read-only views are untouched.
 */
function bindReferenceCheck(editing: ManagedEditing): void {
  const shown = () => {
    const { documentId, loaded } = editing.store.get();
    // DG-136: a Markdown document has no references to check.
    if (loaded && sourceFormat(loaded.document.kind) !== "yaml") return null;
    return documentId !== null &&
      diagramStore.get().path === managedPath(documentId)
      ? documentId
      : null;
  };
  startHostedReferenceCheck({
    client: managedClient,
    documentId: shown,
    ast: () => {
      const { compiled, compiledText, text } = diagramStore.get();
      return compiledText === text ? compiled.ast : null;
    },
    files: currentComponentFiles,
    putFiles: putComponentFiles,
    recompile: () => diagramActions.recompile(),
    subscribe: (listener) => {
      const offText = diagramStore.subscribe(listener);
      const offEditing = editing.store.subscribe(listener);
      return () => {
        offText();
        offEditing();
      };
    },
    shared: () => editing.store.get().loaded?.document.visibility !== "private",
    listed: () => allDocuments(managedNavStore.get().documents),
  });
}

/**
 * DG-278: the session ended. The open document's unsaved text is kept in this tab for the
 * signed-in account, so signing in again brings it back. True when nothing unsaved on this page
 * is left behind: then the move to sign-in asks no "Leave site?" (`session-end.ts`).
 */
export function keepForSignIn(editing: ManagedEditing): boolean {
  let own: string | null = null;
  let kept = true;
  const edit = editing.unsaved();
  if (edit) {
    own = managedPath(edit.documentId);
    const storage = keptEditStorage();
    const account = currentStorageAccount();
    kept =
      storage !== null && account !== null && keepEdit(storage, account, edit);
  } else if (edit === null) {
    const { documentId } = editing.store.get();
    own = documentId === null ? null : managedPath(documentId);
  }
  // Anything else this page holds unsaved (a document held but not shown, a diagram text).
  const elsewhere = Object.entries(externalDocumentStore.get().documents).some(
    ([path, document]) => path !== own && (document.dirty || document.failed),
  );
  const { text, loadedText, path } = diagramStore.get();
  const diagram = text !== loadedText && path !== own;
  return kept && !elsewhere && !diagram && !anyUploadsPending();
}

/** How long typing pauses before a draft is saved (plan V6). */
export const AUTOSAVE_DELAY_MS = 800;

let recovery: PendingRecovery | null = null;

/** Created on first use. */
export function managedEditing(): ManagedEditing {
  if (session) return session;
  session = createManagedEditing({
    client: managedClient,
    delayMs: AUTOSAVE_DELAY_MS,
    text: {
      get: () => {
        const { text, path } = diagramStore.get();
        return { text, path };
      },
      subscribe: diagramStore.subscribe,
      load: (text, path) => diagramActions.load(text, path),
      markPersisted: (text) => documentActions.markPersisted(text),
      replace: (text) => documentActions.reloadFromDisk(text),
      // DG-137: as the Markdown binding's `rewrite`, for the YAML editor. DG-149: the canvas's
      // undo history (`state/history.ts`) takes it into the step of the change that caused the
      // save too, and an undo or redo there counts as one in the editor.
      rewrite: (text) => {
        historyActions.amend(() => documentActions.rewrite(text));
        writeBack("yaml", text);
      },
      undone: () => undoneInEditor("yaml") || undoneInHistory(),
      flush: flushAuthoring,
    },
    markdown: markdownBinding,
    // DG-110 step 4: a newly typed `ws/<id>` naming a published document, or a draft this person
    // may edit, is pinned on save.
    addedPins: (yaml, loaded) =>
      addedReferencePins({
        client: managedClient(),
        yaml,
        documentId: loaded.document.id,
        parentRevisionId: loaded.head.id,
        shared: loaded.document.visibility !== "private",
        files:
          diagramStore.get().path === managedPath(loaded.document.id)
            ? currentComponentFiles()
            : new Map(),
      }),
    person: currentSubjectId,
    // DG-278: the text kept in this tab when the session ended, for this account only.
    kept: {
      take: (documentId) => {
        const storage = keptEditStorage();
        return storage
          ? takeKeptEdit(storage, currentStorageAccount(), documentId)
          : null;
      },
      clear: (documentId) => {
        const storage = keptEditStorage();
        if (storage) clearKeptEdit(storage, documentId);
      },
    },
  });
  const editing = session;
  mirrorIntoShell(editing);
  bindReferenceCheck(editing);
  registerSessionEndKeeper(() => keepForSignIn(editing));
  // DG-541: a whiteboard's unsaved edits also survive a reload, a crash and a closed tab.
  const pending = pendingEdits();
  if (pending) {
    recovery = createPendingRecovery({
      editing,
      pending,
      account: currentStorageAccount,
      subscribeText: markdownTextStore.subscribe,
    });
    globalThis.addEventListener?.("pagehide", () => pending.flush());
  }
  return editing;
}

/** DG-541: the unsaved edits earlier pages left, or null where this browser keeps none. */
export function whiteboardRecovery(): PendingRecovery | null {
  managedEditing();
  return recovery;
}

/** DG-136: the open document's text as its editor shows it (Markdown or YAML). */
export function heldText(): string {
  return managedEditing().heldText().get().text;
}

function subscribeEitherText(listener: () => void): () => void {
  const offDiagram = diagramStore.subscribe(listener);
  const offMarkdown = markdownTextStore.subscribe(listener);
  const offEditing = managedEditing().store.subscribe(listener);
  return () => {
    offDiagram();
    offMarkdown();
    offEditing();
  };
}

/** `heldText`, re-read when it changes. */
export function useHeldText(): string {
  return useSyncExternalStore(subscribeEitherText, heldText, heldText);
}

/** One slice of the editing state (a field or a primitive, as `useDiagram`). */
export function useManagedEditing<T>(select: (state: EditingState) => T): T {
  const { store } = managedEditing();
  const read = () => select(store.get());
  return useSyncExternalStore(store.subscribe, read, read);
}
