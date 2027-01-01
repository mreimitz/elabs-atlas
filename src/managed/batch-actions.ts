/**
 * DG-154 — batch Move and batch Move to Trash for a multi-selection in the explorer (concept
 * RS-11 §7, criterion 15). React free, so the rules are tested without a browser; the dialogs
 * are `batch-dialogs.tsx`.
 *
 * - Batch Move asks the server for one move preview per item (the same `move-preview` as
 *   "Move to…"), then shows one confirmation for all of them: a move that would expose restricted
 *   history is left out and named; one that widens access or locks people out of diagrams needs
 *   the same tick as the single dialog, once for the batch. The commit sends each item's own
 *   preview, one after the other, and reports what moved and what did not. Each move changes
 *   the destination folder's version, so every item after a successful move is checked again
 *   just before its commit (the server refuses a stale destination ETag).
 * - Batch Move to Trash asks once, listing the items, and moves each document to Trash with
 *   its current ETag (as a sidebar row's single Move to Trash does). Nothing is undone when one
 *   fails: each item is its own request, and the summary names the ones left.
 */
import type { ManagedClient } from "./client";
import type { ManagedFolder, MovePreview } from "./guards";
import {
  moveDestinationGroups,
  type DestinationGroup,
  type MoveTarget,
} from "./move-destinations";
import { TRASH_COPY } from "../shell/copy";

export const BATCH_LABELS = {
  moveTitle: (count: number) => `Move ${count} items`,
  moveDescription:
    "Choose where they go. Atlas checks each move first and tells you if anyone may get more access.",
  blockedTitle: "Some items cannot move there",
  blocked: (names: string) =>
    `Staying in place: ${names}. A move there may show unpublished versions by someone else to people who cannot see them now. Choose another folder.`,
  /** Items the check refused, with the reason it gave. */
  refused: (names: string, reason: string) => `${names}: ${reason}`,
  checkFailed: "Atlas could not check this move. Try again.",
  nothingToMove: "None of these items can move to this folder.",
  moved: (count: number) =>
    count === 1 ? "Moved 1 item" : `Moved ${count} items`,
  partlyMoved: (moved: number, total: number) =>
    `Moved ${moved} of ${total} items`,
  notMoved: (names: string) => `Not moved: ${names}.`,
  changedSinceCheck:
    "Who could see it changed since the check. Move it on its own to review that.",
  trashTitle: (count: number) => `Move ${count} items to Trash?`,
  trashDescription:
    "These move to Trash. You can restore them from Trash as long as you still have access to their folders.",
  trashConfirm: TRASH_COPY.confirm,
  trashed: (count: number) =>
    count === 1 ? "Moved 1 item to Trash" : `Moved ${count} items to Trash`,
  partlyTrashed: (trashed: number, total: number) =>
    `Moved ${trashed} of ${total} items to Trash`,
  notTrashed: (names: string) => `Not moved to Trash: ${names}.`,
  openTrash: TRASH_COPY.openTrash,
} as const;

/** Names joined for a sentence, the first few only: "A, B, C and 4 more". */
export function nameList(names: readonly string[], shown = 3): string {
  const quoted = names.map((name) => `“${name}”`);
  if (quoted.length <= shown) return quoted.join(", ");
  return `${quoted.slice(0, shown).join(", ")} and ${quoted.length - shown} more`;
}

/**
 * The destinations every target may move to: `moveDestinationGroups` for each, kept where all
 * of them agree (a selected folder and its subtree are never offered, nor a Catalog folder
 * unless every item may enter the Catalog).
 */
export function batchDestinationGroups(input: {
  targets: readonly MoveTarget[];
  folders: readonly ManagedFolder[];
  manages: (folder: ManagedFolder) => boolean;
  personalRoot: ManagedFolder | null;
  sharedList: readonly ManagedFolder[];
}): DestinationGroup[] {
  const { targets, ...rest } = input;
  if (targets.length === 0) return [];
  const [first, ...others] = targets.map((target) =>
    moveDestinationGroups({ ...rest, target }),
  );
  const allowed = others.map(
    (groups) =>
      new Set(groups.flatMap((group) => group.options.map((o) => o.folder.id))),
  );
  return first!.map((group) => ({
    ...group,
    options: group.options.filter((option) =>
      allowed.every((ids) => ids.has(option.folder.id)),
    ),
  }));
}

/** The folder the items are in, when they all share one (the current location, not chosen). */
export function sharedCurrentFolder(
  targets: readonly Pick<MoveTarget, "currentFolderId">[],
): string | null {
  const first = targets[0]?.currentFolderId ?? null;
  return targets.every((target) => target.currentFolderId === first)
    ? first
    : null;
}

export interface BatchPreviewEntry {
  target: MoveTarget;
  preview?: MovePreview;
  error?: string;
}

/** One preview per item, one after the other (the server caps live previews per person). */
export async function previewBatchMove(
  client: Pick<ManagedClient, "previewMove">,
  targets: readonly MoveTarget[],
  destinationFolderId: string,
  errorMessage: (error: unknown) => string,
): Promise<BatchPreviewEntry[]> {
  const entries: BatchPreviewEntry[] = [];
  for (const target of targets) {
    try {
      const preview = await client.previewMove(
        target.kind,
        target.id,
        destinationFolderId,
      );
      entries.push({ target, preview });
    } catch (error) {
      entries.push({ target, error: errorMessage(error) });
    }
  }
  return entries;
}

export interface BatchPreviewSummary {
  /** The items that may move, with their previews. */
  ready: { target: MoveTarget; preview: MovePreview }[];
  /** Names of items whose move may show others' unpublished versions: they stay. */
  blocked: string[];
  /** Items whose check was refused or failed, together when the reason is the same: they stay. */
  refused: { names: string[]; reason: string }[];
  /** Some ready move widens who can see the item: one tick for the batch. */
  broadens: boolean;
  /** Some ready move lets people read the mover's own drafts: the same tick says so, once. */
  opensDrafts: boolean;
  /** Some ready move locks people out of diagrams (DG-132): one "I understand" for the batch. */
  locksOut: boolean;
  /** The earliest expiry among the ready previews (ISO), or null when none is ready. */
  expiresAt: string | null;
}

export function summarizeBatchPreview(
  entries: readonly BatchPreviewEntry[],
): BatchPreviewSummary {
  const ready: BatchPreviewSummary["ready"] = [];
  const blocked: string[] = [];
  const refused = new Map<string, string[]>();
  for (const { target, preview, error } of entries) {
    if (!preview) {
      const reason = error || BATCH_LABELS.checkFailed;
      refused.set(reason, [...(refused.get(reason) ?? []), target.name]);
    } else if (preview.blockedRestrictedHistory) blocked.push(target.name);
    else ready.push({ target, preview });
  }
  const expiries = ready.map((entry) => entry.preview.expiresAt).sort();
  return {
    ready,
    blocked,
    refused: [...refused].map(([reason, names]) => ({ names, reason })),
    broadens: ready.some((entry) => entry.preview.broadensAccess),
    opensDrafts: ready.some((entry) => entry.preview.opensDrafts === true),
    locksOut: ready.some((entry) => entry.preview.locksOutDiagramUsers),
    expiresAt: expiries[0] ?? null,
  };
}

export interface BatchResult {
  done: string[];
  failed: { name: string; message: string }[];
}

/**
 * Commit each ready preview, one after the other. The acknowledgements apply to the items
 * that need them, as the single dialog sends them: never `true` for a move that did not ask.
 *
 * A committed move changes the destination folder, so the previews checked before it carry a
 * stale destination ETag. Every item after a successful move is previewed again just before
 * its commit; when that fresh check is blocked or asks a tick the person did not give, the item
 * stays and is named instead of being moved on the old answer.
 */
export async function commitBatchMove(
  client: Pick<ManagedClient, "commitMove" | "previewMove">,
  ready: BatchPreviewSummary["ready"],
  acknowledged: { exposure: boolean; drafts: boolean; lockout: boolean },
  errorMessage: (error: unknown) => string,
): Promise<BatchResult> {
  const result: BatchResult = { done: [], failed: [] };
  let destinationChanged = false;
  for (const { target, preview: checked } of ready) {
    try {
      const preview = destinationChanged
        ? await client.previewMove(
            target.kind,
            target.id,
            checked.destinationFolderId,
          )
        : checked;
      if (
        preview.blockedRestrictedHistory ||
        (preview.broadensAccess && !acknowledged.exposure) ||
        (preview.opensDrafts === true && !acknowledged.drafts) ||
        (preview.locksOutDiagramUsers && !acknowledged.lockout)
      ) {
        result.failed.push({
          name: target.name,
          message: BATCH_LABELS.changedSinceCheck,
        });
        continue;
      }
      await client.commitMove(
        target.kind,
        target.id,
        {
          previewId: preview.id,
          destinationFolderId: preview.destinationFolderId,
          expectedDestinationEtag: preview.destinationEtag,
          acknowledgeExposure: preview.broadensAccess && acknowledged.exposure,
          acknowledgeLockout:
            preview.locksOutDiagramUsers && acknowledged.lockout,
        },
        preview.sourceEtag,
      );
      result.done.push(target.name);
      destinationChanged = true;
    } catch (error) {
      result.failed.push({ name: target.name, message: errorMessage(error) });
    }
  }
  return result;
}

export interface BatchTrashTarget {
  id: string;
  title: string;
  folderId: string;
}

/** Move each document to Trash with its current ETag, one after the other. */
export async function trashBatch(
  client: Pick<ManagedClient, "getDocument" | "deleteDocument">,
  targets: readonly BatchTrashTarget[],
  errorMessage: (error: unknown) => string,
): Promise<BatchResult & { trashedIds: string[] }> {
  const result: BatchResult & { trashedIds: string[] } = {
    done: [],
    failed: [],
    trashedIds: [],
  };
  for (const target of targets) {
    try {
      const { etag } = await client.getDocument(target.id);
      await client.deleteDocument(target.id, etag);
      result.done.push(target.title);
      result.trashedIds.push(target.id);
    } catch (error) {
      result.failed.push({ name: target.title, message: errorMessage(error) });
    }
  }
  return result;
}
