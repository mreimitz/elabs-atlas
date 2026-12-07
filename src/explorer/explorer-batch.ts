/**
 * DG-154 — the explorer's multi-selection (concept RS-11 §7, criterion 15): which click or key
 * changes it, and which batch actions a selection offers. React free, for the tests; the store
 * keeps the selection (`explorerActions.toggleSelect`, `rangeSelect`, `selectAll`) and the
 * dialogs are the action host's `move-batch` and `trash-batch`.
 *
 * A batch action is offered only when every selected item offers the single action: Move when
 * each item's menu has Move (the rule that makes an item draggable), Move to Trash when every
 * item is a document whose menu has Move to Trash. A folder's Delete is not a Trash move, so a
 * selection with a folder offers no batch Trash.
 */
import { mayBePersonalRoot } from "../managed/areas";
import type { BatchTrashTarget } from "../managed/batch-actions";
import type { MoveTarget } from "../managed/move-destinations";
import type { ExplorerItem } from "./explorer-items";

interface Modifiers {
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
}

/** What a click on an item does with the selection: Mod-click toggles, Shift-click extends. */
export function selectionClick(
  event: Modifiers,
): "toggle" | "range" | "single" {
  if (event.altKey) return "single";
  if (event.metaKey || event.ctrlKey) return "toggle";
  if (event.shiftKey) return "range";
  return "single";
}

/** Mod+A: select every item the browser shows. */
export function isSelectAllKey(event: Modifiers & { key: string }): boolean {
  return (
    (event.metaKey || event.ctrlKey) &&
    !event.shiftKey &&
    !event.altKey &&
    event.key.toLowerCase() === "a"
  );
}

/** The items of `ids`, in the order given, that `items` lists. */
export function itemsOf(
  items: readonly ExplorerItem[],
  ids: readonly string[],
): ExplorerItem[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  return ids.flatMap((id) => {
    const item = byId.get(id);
    return item ? [item] : [];
  });
}

/**
 * An item's Move target, when Move applies to it at all: a library folder or a draft, not a
 * colleague's draft this person only reads (`canEdit: false`).
 */
export function batchMoveTarget(item: ExplorerItem): MoveTarget | null {
  if (item.kind === "folder") {
    if (item.sharedTop || mayBePersonalRoot(item.folder)) return null;
    return {
      kind: "folder",
      id: item.id,
      name: item.folder.name,
      currentFolderId: item.folder.parentId,
    };
  }
  if (item.kind === "document" && item.draft && item.draft.canEdit !== false)
    return {
      kind: "document",
      id: item.id,
      name: item.draft.title,
      currentFolderId: item.draft.folderId,
      documentKind: item.draft.kind,
    };
  return null;
}

export interface BatchOffer {
  /** Every item may move: the targets, else `null`. */
  move: MoveTarget[] | null;
  /** Every item is a document that may go to Trash: the targets, else `null`. */
  trash: BatchTrashTarget[] | null;
}

/**
 * The batch actions `items` share. `offers(item, id)`: whether the item's own menu has the
 * entry (`move`, `delete`), as `useItemMenuResolver` resolves it.
 */
export function batchOffer(
  items: readonly ExplorerItem[],
  offers: (item: ExplorerItem, id: "move" | "delete") => boolean,
): BatchOffer {
  if (items.length < 2) return { move: null, trash: null };
  const moves = items.map((item) =>
    offers(item, "move") ? batchMoveTarget(item) : null,
  );
  const move = moves.every((target) => target !== null)
    ? (moves as MoveTarget[])
    : null;
  const trash = items.every(
    (item) =>
      item.kind === "document" && item.draft !== null && offers(item, "delete"),
  )
    ? items.map((item) => {
        const draft = (item as Extract<ExplorerItem, { kind: "document" }>)
          .draft!;
        return { id: draft.id, title: draft.title, folderId: draft.folderId };
      })
    : null;
  return { move, trash };
}
