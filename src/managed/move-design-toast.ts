/**
 * DG-611: after a move, say so when the asset's design changed with it. An asset that follows its
 * folder (names no design of its own) draws with the nearest folder's design system, so a move
 * into a folder with another system redraws it; the toast says "Now uses <name>" with Undo, which
 * moves it back. A copy follows its new folder too: its "Copy made" toast names the system it now
 * uses (`copy-document.ts`), with no Undo, since undoing a copy is moving it to Trash. Reads
 * only; never throws.
 */
import type { ManagedClient } from "./client";
import { FOLDER_DESIGN_LABELS, moveToastName } from "./folder-design-model";
import {
  diagramTheme,
  namedDesign,
} from "../story-player/compare/template-pin";
import { followsFolder } from "../spec/theme-resolution.mjs";

/** The resolver kind of a document kind that takes a design from its folder, else null. */
const RESOLVER = {
  doc: "document",
  story: "story",
  diagram: "diagram",
} as const;
const KEY = { doc: "design", story: "template", diagram: "theme" } as const;

/** One toast per move: the design note replaces the "Moved" toast under this id (F4). */
export const MOVE_TOAST_ID = "move-result";

export const MOVE_TOAST_LABELS = {
  needsConfirmation: "Move back needs confirmation; use Move",
} as const;

type ToastFn = (
  message: string,
  options?: {
    id?: string;
    action?: { label: string; onClick: () => void };
  },
) => unknown;
type ToastError = (message: string) => unknown;

/**
 * The design system `documentId` now draws with after it changed folder, or null: when it names
 * its own design, is not a kind that follows its folder, or its nearest folder system stayed the
 * same. `toFolderId` defaults to the folder the document sits in now (a copy's). Reads only.
 */
export async function designNameAfter({
  client,
  documentId,
  fromFolderId,
  toFolderId,
}: {
  client: () => ManagedClient;
  documentId: string;
  fromFolderId: string;
  toFolderId?: string;
}): Promise<string | null> {
  const c = client();
  const doc = await c.getDocument(documentId);
  const documentKind = doc.value.kind;
  if (
    documentKind !== "doc" &&
    documentKind !== "story" &&
    documentKind !== "diagram"
  )
    return null;
  const to = toFolderId ?? doc.value.folderId;
  if (fromFolderId === to) return null;
  const head = await c.getRevision(documentId, doc.value.headRevisionId);
  const named =
    documentKind === "diagram"
      ? diagramTheme(head.yaml)
      : namedDesign(head.yaml, KEY[documentKind]);
  const follows = followsFolder(RESOLVER[documentKind], {
    [KEY[documentKind]]: named ?? undefined,
  });
  if (!follows) return null;
  const [fromState, toState, list] = await Promise.all([
    c.getFolderDesignSystem(fromFolderId),
    c.getFolderDesignSystem(to),
    c.getDesignSystems(),
  ]);
  return moveToastName({
    follows,
    from: fromState,
    to: toState,
    nameOf: (id) => list.systems.find((s) => s.id === id)?.label ?? null,
  });
}

export async function announceDesignChange({
  client,
  documentId,
  fromFolderId,
  toFolderId,
  undo,
  errorMessage,
  show,
  showError,
}: {
  client: () => ManagedClient;
  documentId: string;
  fromFolderId: string | null;
  toFolderId: string;
  /** Moves it back; resolves false when the move back needs confirmation (no commit made). */
  undo: () => Promise<boolean | void>;
  /** The words for a refused Undo (the server's own message). */
  errorMessage: (error: unknown) => string;
  /** The toast calls, injected so a unit test can read what was said. */
  show: ToastFn;
  showError: ToastError;
}): Promise<void> {
  try {
    if (!fromFolderId || fromFolderId === toFolderId) return;
    const name = await designNameAfter({
      client,
      documentId,
      fromFolderId,
      toFolderId,
    });
    if (!name) return;
    show(FOLDER_DESIGN_LABELS.choice.moved(name), {
      id: MOVE_TOAST_ID,
      action: {
        label: FOLDER_DESIGN_LABELS.choice.undo,
        onClick: () => {
          undo().then(
            (done) => {
              if (done === false)
                showError(MOVE_TOAST_LABELS.needsConfirmation);
            },
            (error: unknown) => showError(errorMessage(error)),
          );
        },
      },
    });
  } catch {
    // The move is done; a failed read only means no message.
  }
}

/** Moves `documentId` back to `folderId` (the toast's Undo): a fresh preview, then the commit. */
export async function moveDocumentBack(
  client: () => ManagedClient,
  documentId: string,
  folderId: string,
): Promise<boolean> {
  const c = client();
  const back = await c.previewMove("document", documentId, folderId);
  // A move back that widens access or locks people out is the person's call: use Move.
  if (
    back.broadensAccess === true ||
    back.locksOutDiagramUsers === true ||
    back.blockedRestrictedHistory === true
  )
    return false;
  await c.commitMove(
    "document",
    documentId,
    {
      previewId: back.id,
      destinationFolderId: back.destinationFolderId,
      expectedDestinationEtag: back.destinationEtag,
      acknowledgeExposure: false,
    },
    back.sourceEtag,
  );
  return true;
}
