/**
 * DG-537: what a drop on the board would do, drawn while the drag is over the canvas: a dashed
 * outline of each tile with the asset's name in it, or (a payload for the whole pane, DG-536) a
 * frame around the canvas with its hint. It follows the pointer without a transition, takes no
 * pointer events (the canvas under it is the drop target) and is gone in the event the drag
 * leaves with. It reads the drop channel and the camera only.
 */
import { memo, useSyncExternalStore } from "react";
import type { EditorStore } from "./editor-store";
import { onScreen, place } from "./on-screen";
import { editorRenderProbe } from "./render-probe";

export const DropOutline = memo(function DropOutline({
  store,
}: {
  store: EditorStore;
}) {
  const drop = useSyncExternalStore(store.subscribeDrop, store.getDrop);
  const camera = useSyncExternalStore(store.subscribeCamera, () =>
    store.getDrop() ? store.getCamera() : null,
  );
  editorRenderProbe.on?.("drop");
  if (!drop || !camera) return null;
  if (drop.kind === "pane")
    return (
      <div
        data-slot="whiteboard-drop-pane"
        aria-hidden="true"
        // Inside the canvas's own focus ring, which would fill the gaps between the dashes.
        className="pointer-events-none absolute inset-2 flex items-center justify-center rounded-md border-2 border-dashed border-(--wb-selection)"
      >
        <span className="rounded-md bg-surface-elevated px-3 py-2 text-sm text-foreground shadow-ring-sm">
          {drop.hint}
        </span>
      </div>
    );
  return (
    <div
      data-slot="whiteboard-drop-tiles"
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden"
    >
      {drop.tiles.map(({ box, name }, i) => (
        <div
          key={i}
          data-slot="whiteboard-drop-tile"
          className="absolute top-0 left-0 flex items-center justify-center rounded-sm border-2 border-dashed border-(--wb-selection) p-2"
          style={place(onScreen(box, camera))}
        >
          <span className="line-clamp-2 min-w-0 text-center text-sm break-words text-foreground">
            {name}
          </span>
        </div>
      ))}
    </div>
  );
});
