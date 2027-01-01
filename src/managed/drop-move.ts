/**
 * Drag and drop in the hosted sidebar (owner report 2026-10-07): a diagram or folder row is
 * dragged onto a folder row, as in the removed local tree. React free, so the rules are tested
 * without a browser.
 *
 * A drop never moves anything by itself: it asks the server for the same move preview as
 * "Move to…", and `decideDrop` says what the preview allows. A move that may show someone else's
 * unpublished versions to new people is refused; one that widens who can see the item opens the Move
 * dialog with that destination and preview, so the person ticks the same confirmation as
 * today; so does one that locks people out of diagrams (DG-132), where "I understand" is
 * ticked; anything else commits at once.
 */
import type { MoveKind } from "./client";
import { descendantIds } from "./areas";
import {
  DOCUMENT_KINDS,
  type DocumentKind,
  type ManagedFolder,
  type MovePreview,
} from "./guards";
import { isCanonicalUuid } from "./uuid";

/** `dataTransfer` type of a dragged managed row. */
export const MANAGED_DRAG_TYPE = "application/x-atlas-managed-resource";

/** What is being dragged. */
export interface DragItem {
  kind: MoveKind;
  id: string;
  name: string;
  /** The folder it is in now (a document's folder, a folder's parent). */
  currentFolderId: string | null;
  /** DG-537: a document's kind (a whiteboard sizes its outline by it); a move never reads it. */
  documentKind?: DocumentKind;
  /**
   * DG-537: this person may move the row. Every document row can be dragged onto a whiteboard,
   * which places it and moves nothing, so a drag alone no longer means a move: only `true` does,
   * and a target that moves refuses a row without it.
   */
  movable?: boolean;
}

export function encodeDrag(item: DragItem): string {
  return JSON.stringify(item);
}

/** The dragged row, or `null` for anything this sidebar did not put there. */
export function decodeDrag(raw: string): DragItem | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (value === null || typeof value !== "object" || Array.isArray(value))
    return null;
  const { kind, id, name, currentFolderId, documentKind, movable } =
    value as Record<string, unknown>;
  if (kind !== "document" && kind !== "folder") return null;
  if (!isCanonicalUuid(id)) return null;
  if (typeof name !== "string") return null;
  if (currentFolderId !== null && !isCanonicalUuid(currentFolderId))
    return null;
  const known = DOCUMENT_KINDS.find((entry) => entry === documentKind);
  return {
    kind,
    id,
    name,
    currentFolderId,
    ...(kind === "document" && known ? { documentKind: known } : {}),
    ...(movable === true ? { movable } : {}),
  };
}

/**
 * Whether `item` may be dropped on `targetId`: only a row this person may move, not onto itself,
 * not into its own subtree and not where it already is.
 */
export function dropAllowed(
  item: DragItem,
  targetId: string,
  folders: readonly ManagedFolder[],
): boolean {
  if (item.movable !== true) return false;
  if (targetId === item.currentFolderId) return false;
  if (item.kind === "folder") {
    if (targetId === item.id) return false;
    if (descendantIds(folders, item.id).has(targetId)) return false;
  }
  return true;
}

/**
 * Where focus goes once the Move dialog a drop opened has closed: the folder the item was
 * dropped on. A drag moves no focus, so the dialog would otherwise hand it back to the page
 * body. `at` is the drop area: an explorer tile or row is that focusable item itself; a tree
 * row's area holds its expand chevron and then its folder button, which takes focus.
 */
export function dropFocusTarget(
  at: HTMLElement | null | undefined,
): HTMLElement | null {
  if (!at?.isConnected) return null;
  if (at.matches("[data-explorer-item], [data-managed-folder]")) return at;
  return (
    at.querySelector<HTMLElement>("[data-managed-folder]") ??
    at.querySelector<HTMLElement>("button, [tabindex]")
  );
}

export type DropOutcome = "blocked" | "confirm" | "commit";

/** What a drop does with the server's preview. */
export function decideDrop(
  preview: Pick<
    MovePreview,
    "blockedRestrictedHistory" | "broadensAccess" | "locksOutDiagramUsers"
  >,
): DropOutcome {
  if (preview.blockedRestrictedHistory) return "blocked";
  if (preview.broadensAccess || preview.locksOutDiagramUsers) return "confirm";
  return "commit";
}

/**
 * Whether every item of a dragged multi-selection (DG-154) may be dropped on `targetId`
 * (`dropAllowed` for each: a selected folder never takes the selection, nor its subtree).
 */
export function groupDropAllowed(
  group: readonly DragItem[],
  targetId: string,
  folders: readonly ManagedFolder[],
): boolean {
  return group.every((item) => dropAllowed(item, targetId, folders));
}

/**
 * The row being dragged. Browsers hide `dataTransfer` data until the drop, so folders decide
 * whether to highlight from this; the drop itself reads the data.
 */
let dragging: DragItem | null = null;
/** DG-154: the multi-selection the dragged row belongs to, which moves with it. */
let draggingGroup: readonly DragItem[] | null = null;

export function setDragging(
  item: DragItem | null,
  group: readonly DragItem[] | null = null,
): void {
  dragging = item;
  draggingGroup = item && group && group.length > 1 ? group : null;
}

/**
 * A row's drag begins. With a document in it a whiteboard may take it as a copy and a folder as
 * a move, so both are allowed and each target names its own (`dropEffect`); folders only move.
 */
export function startDrag(
  transfer: Pick<DataTransfer, "setData" | "effectAllowed">,
  item: DragItem,
  group: readonly DragItem[] | null = null,
): void {
  transfer.setData(MANAGED_DRAG_TYPE, encodeDrag(item));
  transfer.effectAllowed = [item, ...(group ?? [])].some(
    (entry) => entry.kind === "document",
  )
    ? "copyMove"
    : "move";
  setDragging(item, group);
}

export function currentDrag(): DragItem | null {
  return dragging;
}

export function currentDragGroup(): readonly DragItem[] | null {
  return draggingGroup;
}
