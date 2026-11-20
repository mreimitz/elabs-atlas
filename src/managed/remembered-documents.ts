/**
 * DG-310: the documents of open tabs as their page last showed them. A tab shown again starts
 * from memory — no loading panel, no revision or snapshot read — and the page's follower checks
 * the head in the background as it always does (`document-refresh.ts`), so a save made
 * elsewhere still arrives.
 *
 * In memory only, for one signed-in person: another subject finds nothing. An entry goes when
 * its tab closes (every read and write prunes against the open tabs), when the page finds the
 * document gone or trashes it, and past `limit` the oldest goes first. A publication shown to a
 * reader is not kept among them: its page does not follow the head, so only a fresh read shows a
 * newer publication. It is only handed over to the very next page of the same document
 * (entering or leaving Present remounts the page); recalling any other document drops it.
 * The element selected on a diagram is kept with it, so it is selected again. React-free.
 */
import { managedPath } from "../state/managed-path";
import { modeStore } from "../shell/mode-store";
import type { OpenedDocument } from "./document-open";
import type { EditingState } from "./editing/managed-editing";

/** How many documents are kept at most; more open tabs re-read the oldest. */
export const REMEMBERED_DOCUMENTS_LIMIT = 24;

export interface DocumentMemory {
  /** Keep what the page shows for `subject` (the newest goes last). */
  remember(subject: string | null, loaded: OpenedDocument): void;
  /** What `subject`'s page last showed for document `id`, if its tab is still open. */
  recall(subject: string | null, id: string): OpenedDocument | null;
  /** The element selected on a kept document when its page went away. */
  rememberSelection(id: string, selected: string | null): void;
  recallSelection(id: string): string | null;
  forget(id: string): void;
  clear(): void;
}

export function createDocumentMemory({
  openPaths,
  limit = REMEMBERED_DOCUMENTS_LIMIT,
}: {
  /** The open tabs' paths (`mode-store.ts`). */
  openPaths: () => readonly string[];
  limit?: number;
}): DocumentMemory {
  const kept = new Map<string, OpenedDocument>();
  let owner: string | null = null;
  const selections = new Map<string, string>();
  let handedOver: OpenedDocument | null = null;

  const drop = (id: string) => {
    kept.delete(id);
    selections.delete(id);
  };
  const prune = () => {
    const open = new Set(openPaths());
    for (const id of [...kept.keys()]) if (!open.has(managedPath(id))) drop(id);
  };

  return {
    remember(subject, loaded) {
      if (subject === null) return;
      if (owner !== subject) {
        kept.clear();
        selections.clear();
        handedOver = null;
      }
      owner = subject;
      if (loaded.published) {
        handedOver = loaded;
        return;
      }
      const { id } = loaded.document;
      kept.delete(id);
      kept.set(id, loaded);
      prune();
      for (const oldest of [...kept.keys()]) {
        if (kept.size <= limit) break;
        drop(oldest);
      }
    },
    recall(subject, id) {
      if (subject === null || owner !== subject) return null;
      prune();
      if (handedOver?.document.id === id) return handedOver;
      handedOver = null;
      return kept.get(id) ?? null;
    },
    rememberSelection(id, selected) {
      if (selected !== null && kept.has(id)) selections.set(id, selected);
      else selections.delete(id);
    },
    recallSelection(id) {
      return kept.has(id) ? (selections.get(id) ?? null) : null;
    },
    forget(id) {
      drop(id);
      if (handedOver?.document.id === id) handedOver = null;
    },
    clear() {
      kept.clear();
      selections.clear();
      handedOver = null;
      owner = null;
    },
  };
}

/**
 * What a page shows for document `id`: `kept` with this editor's own saves on top. The page's
 * copy is the head it read when it opened; the editor's acknowledged saves move the head on
 * without the page re-reading. A copy recalled or kept without them is older than the server's
 * head, so a story read right after Done would refuse it as changed (DG-361). A publication
 * shown to a reader never takes the draft editor's state.
 */
export function withOwnSaves(
  kept: OpenedDocument,
  editor: Pick<EditingState, "documentId" | "loaded">,
): OpenedDocument {
  return !kept.published &&
    editor.documentId === kept.document.id &&
    editor.loaded
    ? { ...kept, ...editor.loaded }
    : kept;
}

/** The app's memory, pruned against the tab strip. */
export const rememberedDocuments = createDocumentMemory({
  openPaths: () => modeStore.get().openPaths,
});
