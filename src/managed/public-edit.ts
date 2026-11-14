/**
 * DG-315 — starting to edit a Public item (owner decisions 2026-11-05). Every reader of Public
 * sees each save of a Public item at once, so:
 *
 * - its owner, a co-owner or an administrator is asked every time they start editing it: a copy
 *   in Personal (the default) or live in Public. "Live" holds for that open document only, until
 *   its tab closes; while they edit live, the page says the item is live for everyone;
 * - a reader who starts to edit it gets their own copy in Personal, opened to edit, with a
 *   notice that they suggest their changes from there.
 *
 * It fails safe: nothing goes live in Public without that explicit choice. While the folders
 * above the document are not all read (Public loads after the page), the request waits
 * (`folderPlace` "unknown"); an author of an item with nothing published yet is still asked
 * (the copy is unavailable, so the choice is live or Cancel); and a page opened straight into
 * edit mode is held in view mode until the same decision says edit may start
 * (`document-view.tsx`).
 *
 * The decision is pure (`publicEditStart`, `folderPlace`); the small store below holds the open
 * question and the documents edited live. No React beyond the store hook, no other module's
 * state.
 */
import { useSyncExternalStore } from "react";
import { createStore } from "../state/create-store";
import type { ManagedFolder } from "./guards";

/** In one place (`conventions/i18n-strings`). */
export const PUBLIC_EDIT_LABELS = {
  title: "How do you want to edit?",
  description: (title: string) =>
    `“${title}” is in Public: everyone signed in reads it.`,
  choices: "How to edit",
  copy: "Edit a copy in Personal",
  copyHint: "Work privately, then publish back when ready",
  live: "Edit live in Public",
  liveHint: "Every reader sees each save immediately",
  confirm: "Continue",
  liveTitle: "You are editing live in Public",
  liveDetail: "Every reader sees each save immediately.",
  /** The same strip while the saved text has an unfinished slide: a save does not reach readers. */
  liveHeld: (sentence: string | null) =>
    sentence
      ? `${sentence} Readers keep the last good version until it is filled.`
      : "A slide still needs content, so readers keep the last good version until it is filled.",
  /** The copy when nothing is published yet: there is no published version to copy. */
  copyUnavailable: "Not available: nothing is published yet",
  /** A reader's Edit: the top bar's description of what it does. */
  readerEdit:
    "This is the published version. Edit makes your own copy in Personal.",
} as const;

export type PublicEditChoice = "copy" | "live";

/** What a request to edit a document starts (`publicEditStart`). */
export type PublicEditStart =
  /** Edit mode as usual (not in Public, or already chosen live, or a reader held in view). */
  | "proceed"
  /** The author's question: a copy in Personal or live in Public. */
  | "ask"
  /** A reader's own copy in Personal, opened to edit. */
  | "copy"
  /** Not known yet whether it is in Public: edit mode waits (fail safe). */
  | "wait";

export interface PublicEditSubject {
  /**
   * In the Public area (`folderPlace` "public"); `null` while that is not known (the document,
   * or a folder above it, is not read yet).
   */
  inPublic: boolean | null;
  /** The person is shown the published version (a reader), not the draft. */
  published: boolean;
  /** The person may edit the document (`permissions.edit`). */
  canEdit: boolean;
  /** A copy may be made (`permissions.copy`: it is published and copying is offered). */
  canCopy: boolean;
  /** "Edit live in Public" was chosen for this open document. */
  live: boolean;
}

/**
 * What starting to edit `subject` does (pure). Only "proceed" lets edit mode start; an author in
 * Public proceeds only after choosing live, also when nothing is published yet to copy.
 */
export function publicEditStart(subject: PublicEditSubject): PublicEditStart {
  if (subject.inPublic === null) return "wait";
  if (!subject.inPublic) return "proceed";
  // A reader: their own copy, or held in view mode by the page's lock when they may not copy.
  if (subject.published || !subject.canEdit)
    return subject.canCopy ? "copy" : "proceed";
  return subject.live ? "proceed" : "ask";
}

/**
 * What a page opened straight into edit mode does (`openDoc` skips the gate): edit mode stays
 * only on "proceed"; an author's question opens ("ask"); while the place is not known it goes
 * back to view and edits once it is ("wait"); a reader goes back to view (only their own Edit
 * makes their copy, never opening a page).
 */
export function openedInEdit(
  start: PublicEditStart,
): "stay" | "ask" | "wait" | "view" {
  if (start === "proceed") return "stay";
  if (start === "copy") return "view";
  return start;
}

/** Where a folder sits, as far as the folders read so far tell (`folderPlace`). */
export type FolderPlace = "public" | "elsewhere" | "unknown";

/**
 * Whether `folderId` is the Public root or below it: "public" when the walk up the read folders
 * reaches the Public root, "elsewhere" when it reaches another top folder, "unknown" when a
 * folder on the way is not read yet (never guessed as "elsewhere").
 */
export function folderPlace(
  folderId: string,
  folders: readonly Pick<ManagedFolder, "id" | "parentId" | "slot">[],
): FolderPlace {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  let current = byId.get(folderId);
  for (let depth = 0; depth < 64; depth += 1) {
    if (!current) return "unknown";
    if (current.slot === "public-root") return "public";
    if (current.parentId === null) return "elsewhere";
    current = byId.get(current.parentId);
  }
  return "unknown";
}

/** The first folder on the walk up from `folderId` that is not read yet, or `null`. */
export function missingFolderAbove(
  folderId: string,
  folders: readonly Pick<ManagedFolder, "id" | "parentId">[],
): string | null {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  let id: string | null = folderId;
  for (let depth = 0; id !== null && depth < 64; depth += 1) {
    const folder = byId.get(id);
    if (!folder) return id;
    id = folder.parentId;
  }
  return null;
}

/** Whether the page says the item is live for everyone: a Public author editing it. */
export function editsLive(subject: {
  inPublic: boolean | null;
  published: boolean;
  canEdit: boolean;
  editing: boolean;
}): boolean {
  return (
    subject.inPublic === true &&
    !subject.published &&
    subject.canEdit &&
    subject.editing
  );
}

interface PublicEditState {
  /** The document whose question is open, or `null`. */
  asking: string | null;
  /** The documents chosen "live", while their tab is open. */
  live: readonly string[];
}

export const publicEditStore = createStore<PublicEditState>({
  asking: null,
  live: [],
});

export const publicEditActions = {
  ask(documentId: string) {
    publicEditStore.set({ asking: documentId });
  },
  close() {
    if (publicEditStore.get().asking !== null)
      publicEditStore.set({ asking: null });
  },
  /** "Edit live in Public" for this open document; the question closes. */
  chooseLive(documentId: string) {
    const { live } = publicEditStore.get();
    publicEditStore.set({
      asking: null,
      live: live.includes(documentId) ? live : [...live, documentId],
    });
  },
  isLive(documentId: string): boolean {
    return publicEditStore.get().live.includes(documentId);
  },
  /** Keeps the live choice only for the documents still open in a tab (`open`). */
  keepOpen(open: readonly string[]) {
    const { live } = publicEditStore.get();
    const kept = live.filter((id) => open.includes(id));
    if (kept.length !== live.length) publicEditStore.set({ live: kept });
  },
};

export function usePublicEdit<T>(select: (state: PublicEditState) => T): T {
  return useSyncExternalStore(
    publicEditStore.subscribe,
    () => select(publicEditStore.get()),
    () => select(publicEditStore.get()),
  );
}
