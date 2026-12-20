/**
 * DG-611: after a move, say so when the asset's design changed with it. An asset that follows its
 * folder (names no design of its own) draws with the nearest folder's design system, so a move
 * into a folder with another system redraws it; the toast says "Now uses <name>" with Undo, which
 * moves it back. A copy follows its new folder with no message. Reads only; never throws.
 */
import { toast } from "@elabs-ai/components-ui";
import type { ManagedClient } from "./client";
import { FOLDER_DESIGN_LABELS, moveToastName } from "./folder-design-model";
import { namedDesign } from "../story-player/compare/template-pin";
import { followsFolder } from "../spec/theme-resolution.mjs";

/** The resolver kind of a document kind that takes a design from its folder, else null. */
const RESOLVER = { doc: "document", story: "story" } as const;
const KEY = { doc: "design", story: "template" } as const;

export async function announceDesignChange({
  client,
  documentId,
  fromFolderId,
  toFolderId,
  undo,
}: {
  client: () => ManagedClient;
  documentId: string;
  fromFolderId: string | null;
  toFolderId: string;
  undo: () => Promise<void>;
}): Promise<void> {
  try {
    if (!fromFolderId || fromFolderId === toFolderId) return;
    const c = client();
    const doc = await c.getDocument(documentId);
    const documentKind = doc.value.kind;
    if (documentKind !== "doc" && documentKind !== "story") return;
    const head = await c.getRevision(documentId, doc.value.headRevisionId);
    const named = namedDesign(head.yaml, KEY[documentKind]);
    const follows = followsFolder(RESOLVER[documentKind], {
      [KEY[documentKind]]: named ?? undefined,
    });
    const [from, to, list] = await Promise.all([
      c.getFolderDesignSystem(fromFolderId),
      c.getFolderDesignSystem(toFolderId),
      c.getDesignSystems(),
    ]);
    const name = moveToastName({
      follows,
      from,
      to,
      nameOf: (id) => list.systems.find((s) => s.id === id)?.label ?? null,
    });
    if (!name) return;
    toast(FOLDER_DESIGN_LABELS.choice.changed(name), {
      action: {
        label: FOLDER_DESIGN_LABELS.choice.undo,
        onClick: () => void undo().catch(() => undefined),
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
): Promise<void> {
  const c = client();
  const back = await c.previewMove("document", documentId, folderId);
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
}
