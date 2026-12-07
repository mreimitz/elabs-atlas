/**
 * DG-537: which tiles may be removed, read from the parsed board. It gives the answer of the
 * board's own command (`removeObjects`, `src/spec/whiteboard-edit.mjs`) without running it: that
 * parses and rewrites the whole text, too slow to ask while rendering. A removal takes the
 * connectors bound to the tile along, so a lock on the tile, on one of them or on a group around
 * any of them, at any level, refuses it.
 */
import type {
  WhiteboardBoard,
  WhiteboardObject,
} from "../../spec/whiteboard-source.mjs";

interface Locks {
  readonly objects: ReadonlyMap<string, WhiteboardObject>;
  /** The group that lists an object. */
  readonly group: ReadonlyMap<string, string>;
  /** The connectors bound to an object. */
  readonly connectors: ReadonlyMap<string, readonly string[]>;
}

function locksOf(board: WhiteboardBoard): Locks {
  const objects = new Map<string, WhiteboardObject>();
  const group = new Map<string, string>();
  const connectors = new Map<string, string[]>();
  for (const object of board.objects) {
    objects.set(object.id, object);
    if (object.type === "group")
      for (const member of object.members) group.set(member, object.id);
    if (object.type === "connector")
      for (const end of [object.from, object.to])
        if ("object" in end)
          connectors.set(end.object, [
            ...(connectors.get(end.object) ?? []),
            object.id,
          ]);
  }
  return { objects, group, connectors };
}

/** Whether a tile of `board` may be removed. The board is read once, when first asked. */
export function removableTiles(
  board: WhiteboardBoard | null,
): (id: string) => boolean {
  let locks: Locks | null = null;
  return (id) => {
    if (!board) return false;
    const { objects, group, connectors } = (locks ??= locksOf(board));
    /** Neither the object nor a group around it is locked. A parsed board has no group loop. */
    const free = (start: string): boolean => {
      for (
        let at: string | undefined = start;
        at !== undefined;
        at = group.get(at)
      )
        if (objects.get(at)?.locked) return false;
      return true;
    };
    return objects.has(id) && [id, ...(connectors.get(id) ?? [])].every(free);
  };
}
