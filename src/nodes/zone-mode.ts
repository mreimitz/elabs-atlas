/**
 * Owner decisions 2026-10-08 ("passive zone frames") and 2026-10-10 (zones editable again in
 * edit mode). The compile (`registry.ts` decorate) marks every architecture zone passive —
 * not selectable, focusable, draggable or a pointer target — which is what view mode,
 * presenting, the lens and the offline viewer draw. In edit mode the canvas lifts that on
 * the zone's HEADER only (`withZoneMode`): the zone selects, focuses and drags by its header
 * band (`dragHandle`), its body keeps `pointer-events: none` so the children stay the click
 * targets, and the resize handles appear while it is selected (zone-node.tsx). Inner zones
 * (an expanded reference's) and diagram-reference zones stay passive: their positions are
 * not authored in this text.
 *
 * `zoneEditing()` is the same signal for the store, which otherwise refuses to select a zone
 * (`diagramActions.select`); `diagram-store` cannot read the shell's mode without a cycle.
 */
import type { Node } from "../compat/flow";
import { isZoneNode } from "./zone-data";

/** The zone's header band (zone-node.tsx): the only part of a zone that drags it. */
export const ZONE_DRAG_HANDLE = '[data-slot="arch-zone-header"]';

let editing = false;

/** `CanvasPane` sets this with the same gate that enables every other canvas write. */
export function setZoneEditing(on: boolean): void {
  editing = on;
}

/** True while the canvas lets zones be selected, moved and resized (edit mode). */
export function zoneEditing(): boolean {
  return editing;
}

/** A zone the edit mode may activate: authored here, not an expanded reference's. */
export function zoneActivatable(node: Node): boolean {
  return (
    isZoneNode(node) &&
    node.data.inner !== true &&
    node.data.component === undefined
  );
}

/**
 * The nodes with every activatable zone's flags set for `editable`. Returns the input array
 * when nothing changes, so `setNodes` is a no-op.
 */
export function withZoneMode(nodes: Node[], editable: boolean): Node[] {
  let changed = false;
  const out = nodes.map((node) => {
    if (!zoneActivatable(node)) return node;
    const active =
      node.selectable === true &&
      node.focusable === true &&
      node.draggable === true &&
      node.dragHandle === ZONE_DRAG_HANDLE;
    const passive =
      node.selectable === false &&
      node.focusable === false &&
      node.draggable === false &&
      node.dragHandle === undefined;
    if (editable ? active : passive) return node;
    changed = true;
    if (editable)
      return {
        ...node,
        selectable: true,
        focusable: true,
        draggable: true,
        dragHandle: ZONE_DRAG_HANDLE,
      };
    const { dragHandle: _handle, ...rest } = node;
    void _handle;
    return {
      ...rest,
      selectable: false,
      focusable: false,
      draggable: false,
      selected: false,
    };
  });
  return changed ? out : nodes;
}
