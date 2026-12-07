/**
 * DG-537: "Use approved version" and "Use latest version", for a selection of placements only. Both
 * change every placement of the selection that shows the other version, as one step.
 */
import type { WhiteboardObject } from "../../spec/whiteboard-source.mjs";

export type VersionCommand = "use-approved" | "use-latest";

/**
 * The changes `command` makes to `objects`, or null when it is not offered: something else or
 * a locked one is selected, nothing would change, or a source is not known to have an approved version.
 */
export function versionPatches(
  command: VersionCommand,
  objects: readonly WhiteboardObject[],
  hasApproved: (object: WhiteboardObject) => boolean,
) {
  const resolution = command === "use-approved" ? "approved" : "live";
  const others: string[] = [];
  for (const object of objects) {
    if (object.type !== "placement" || object.locked) return null;
    if (object.resolution === resolution) continue;
    if (command === "use-approved" && !hasApproved(object)) return null;
    others.push(object.id);
  }
  return others.length > 0
    ? others.map((id) => ({ id, set: { resolution } }))
    : null;
}
