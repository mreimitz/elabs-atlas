/**
 * Owner decision 2026-10-10 — where a zone's resize handles (zone-node.tsx, inside React
 * Flow) meet `useManualLayout` (canvas-pane.tsx): the hook registers the start/end of a
 * resize gesture here, the node calls them. A resize is written like a drag: `size:` (and the
 * position, when a top/left handle moved it) under `layout: manual`, or the first-gesture
 * prompt under auto.
 */
export interface ZoneResizeHandlers {
  /** The gesture starts: snapshot the canvas (what "Put it back" restores). */
  start: (id: string) => void;
  /** The gesture ended: write the zone's box, or ask to switch to manual first. */
  end: (id: string) => void;
}

let handlers: ZoneResizeHandlers | null = null;

export const zoneResize = {
  register(next: ZoneResizeHandlers | null): void {
    handlers = next;
  },
  start(id: string): void {
    handlers?.start(id);
  },
  end(id: string): void {
    handlers?.end(id);
  },
};
