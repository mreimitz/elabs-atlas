import type { Node } from "../compat/flow";
import { isZoneNode } from "../nodes/zone-data";
import { effectiveZoneDirection } from "./zone-direction";

/** Minimum gap between an annotation and its anchor (and between stacked notes). */
export const NOTE_GAP = 24;

/**
 * Manual layout: DG-10 gives a note its anchor's `position`; move it `NOTE_GAP` to the
 * right of the anchor's measured box, top-aligned. Same parent, so the same frame.
 *
 * DG-118 C: a margin note (its anchor's zone says `notes: margin`, so the note belongs to
 * that zone's parent) goes `NOTE_GAP` before the zone's leading border in the parent's flow
 * (`direction` unless an enclosing zone sets its own): left of the zone in LR, above in TB,
 * stacked along the border in written order.
 */
export function placeNotesBeside(
  nodes: Node[],
  noteAnchors: Readonly<Record<string, string>>,
  direction: "LR" | "TB" = "LR",
): Node[] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const flowAt = (id: string | undefined): "LR" | "TB" =>
    effectiveZoneDirection(byId, id, direction);
  const stacked = new Map<string, number>();
  return nodes.map((node) => {
    const anchorId = noteAnchors[node.id];
    const anchor = anchorId === undefined ? undefined : byId.get(anchorId);
    if (!anchor) return node;
    const zone = byId.get(anchor.parentId ?? "");
    if (
      node.parentId !== anchor.parentId &&
      zone &&
      isZoneNode(zone) &&
      zone.data.notes === "margin" &&
      zone.parentId === node.parentId
    ) {
      const vertical = flowAt(zone.parentId) === "TB";
      const width = node.measured?.width ?? node.width ?? 0;
      const height = node.measured?.height ?? node.height ?? 0;
      const along = stacked.get(zone.id) ?? 0;
      stacked.set(zone.id, along + (vertical ? width : height) + NOTE_GAP);
      return {
        ...node,
        position: vertical
          ? {
              x: zone.position.x + along,
              y: zone.position.y - NOTE_GAP - height,
            }
          : {
              x: zone.position.x - NOTE_GAP - width,
              y: zone.position.y + along,
            },
      };
    }
    const width = anchor.measured?.width ?? anchor.width ?? 0;
    return {
      ...node,
      position: {
        x: anchor.position.x + width + NOTE_GAP,
        y: anchor.position.y,
      },
    };
  });
}
