/**
 * A folder as a drop target (owner report 2026-10-07; DG-153): the sidebar tree's folder rows
 * and the explorer's folder tiles and rows use this one hook, so both give the same feedback and
 * hand a drop to the same `actions.drop` (`folder-actions.ts`: the move preview decides, and a
 * move that widens access opens the Move dialog through the one action host).
 */
import { useState, type DragEvent } from "react";
import {
  MANAGED_DRAG_TYPE,
  currentDrag,
  currentDragGroup,
  decodeDrag,
  dropAllowed,
  groupDropAllowed,
  type DragItem,
} from "./drop-move";
import type { FolderActions } from "./folder-actions";
import type { ManagedFolder } from "./guards";
import { useKnownFolders } from "./store";

/** The sidebar's drop highlight (the same classes `CollectionBranch` paints). */
export const DROP_HIGHLIGHT =
  "bg-sidebar-accent text-sidebar-accent-foreground";

/**
 * Whether a folder target takes a dragged item (`useFolderDrop`'s rule, kept pure so tests pin
 * the runtime path): `null` takes nothing; no item (a drag that did not start in this page, whose
 * `currentDrag()` is null) is not taken, nor is a row this person may not move (DG-537: it is
 * dragged to be placed on a whiteboard); otherwise never onto itself, its own subtree or where it
 * already is (`dropAllowed`).
 */
export function folderDropAccepts(
  folder: ManagedFolder | null,
  item: DragItem | null,
  known: readonly ManagedFolder[],
  /** DG-154: the multi-selection dragged with `item`: every one of them must be allowed. */
  group: readonly DragItem[] | null = null,
): boolean {
  if (folder === null || item === null) return false;
  return group
    ? groupDropAllowed(group, folder.id, known)
    : dropAllowed(item, folder.id, known);
}

/**
 * The item a drop acts on: the in-page drag (`currentDrag()`), and only when the payload the
 * browser hands over names the same row. Any window can set our custom drag type with any id and
 * name, so a payload alone is never trusted; with no in-page drag, or a payload for another row,
 * nothing is dropped. `dragend` (which clears the in-page drag) fires after `drop`.
 */
export function droppedItem(
  current: DragItem | null,
  payload: DragItem | null,
): DragItem | null {
  return current &&
    payload &&
    current.id === payload.id &&
    current.kind === payload.kind
    ? current
    : null;
}

/**
 * Whether a drag carries files from outside the page (DG-388) and no in-page row: a row dragged
 * here sets the managed drag type, which wins.
 */
export function droppingFiles(data: Pick<DataTransfer, "types">): boolean {
  const types = Array.from(data.types);
  return types.includes("Files") && !types.includes(MANAGED_DRAG_TYPE);
}

/**
 * A folder row as a drop target, like the removed local tree's folders: it highlights while a row that
 * could go here is over it, and a drop hands that row to `actions.drop`. A drop onto itself, a
 * descendant or the row's current parent is ignored, as is a row this person may not move and a
 * drag that did not start in this page; `null` accepts nothing.
 */
export function useFolderDrop(
  folder: ManagedFolder | null,
  actions: FolderActions,
) {
  const known = useKnownFolders();
  const [dropping, setDropping] = useState(false);
  const accepts = (item: DragItem | null) => {
    const group = currentDragGroup();
    return (
      Boolean(group ? actions.dropMany : actions.drop) &&
      folderDropAccepts(folder, item, known, group)
    );
  };
  // DG-388: files from the computer, where this folder takes new documents.
  const takesFiles = folder !== null && actions.importFiles !== undefined;
  const dropProps = {
    onDragOver(event: DragEvent<HTMLElement>) {
      if (droppingFiles(event.dataTransfer)) {
        if (!takesFiles) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
        setDropping(true);
        return;
      }
      if (!event.dataTransfer.types.includes(MANAGED_DRAG_TYPE)) return;
      if (!accepts(currentDrag())) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      setDropping(true);
    },
    onDragLeave() {
      setDropping(false);
    },
    onDrop(event: DragEvent<HTMLElement>) {
      setDropping(false);
      if (droppingFiles(event.dataTransfer)) {
        if (!takesFiles || !folder) return;
        event.preventDefault();
        const files = Array.from(event.dataTransfer.files);
        if (files.length) actions.importFiles?.(folder, files);
        return;
      }
      const item = droppedItem(
        currentDrag(),
        decodeDrag(event.dataTransfer.getData(MANAGED_DRAG_TYPE)),
      );
      if (!item) return;
      event.preventDefault();
      if (!accepts(item) || !folder) return;
      const group = currentDragGroup();
      if (group) actions.dropMany?.(group, folder);
      else actions.drop?.(item, folder, event.currentTarget);
    },
  };
  return { dropping, dropProps };
}
