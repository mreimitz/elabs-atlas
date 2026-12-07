/**
 * DG-537: "Choose scene…" at the selected story tile, so that a story just placed whole offers its
 * scenes without another click. It shows while exactly one story placement is selected and nothing
 * is moved, resized or typed; only the editor has it. It is drawn over the canvas at constant
 * size under the tile's bottom edge, clear of the handles and of the tile's top right corner, and
 * moves inside the tile where the canvas ends.
 *
 * The tile's own read says that its source is a story, so the button goes when access is lost
 * and comes when a failed read succeeds.
 *
 * Keyboard: Tab on the canvas goes to the button before it goes to the next object
 * (`whiteboard-editor.tsx`); Tab here goes on to that object, Shift+Tab and Escape back to the
 * tile.
 */
import { Button } from "@elabs-ai/components-ui";
import {
  memo,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import type { Rect } from "../../spec/whiteboard-source.mjs";
import { keepFocusOnBoard } from "../tiles/board-focus";
import { useTilesVersion } from "../tiles/tiles-context";
import type { EditorController } from "./editor-controller";
import { EDITOR_LABELS } from "./editor-labels";
import { onScreen } from "./on-screen";
import { editorRenderProbe } from "./render-probe";

export const SCENE_BUTTON = "whiteboard-choose-scene";

/** Screen px from the tile's edge: past a handle (5 px), and on touch past its 23 px hit area. */
const GAP = 12;
const GAP_TOUCH = 28;
/** The room the button needs under the tile, and what it keeps free at the canvas's bottom. */
const ROOM = 44;
const BOTTOM = 56;
/** Half the button's width and a margin: how near its centre comes to the canvas's side. */
const SIDE = 84;

/** Where the button stands for a tile at `box` (screen px); null when the tile is out of view. */
export function sceneButtonAt(
  box: Rect,
  view: { width: number; height: number } | undefined,
  gap: number,
): { x: number; y: number; above: boolean } | null {
  const bottom = box.y + box.h;
  const centre = box.x + box.w / 2;
  if (!view || view.width <= 0 || view.height <= 0)
    return { x: centre, y: bottom + gap, above: false };
  if (
    bottom < 0 ||
    box.y > view.height ||
    box.x + box.w < 0 ||
    box.x > view.width
  )
    return null;
  const x = Math.round(
    Math.max(SIDE, Math.min(view.width - SIDE, Math.max(centre, SIDE))),
  );
  if (bottom + gap + ROOM <= view.height)
    return { x, y: bottom + gap, above: false };
  return { x, y: Math.min(bottom - gap, view.height - BOTTOM), above: true };
}

export const SceneButton = memo(function SceneButton({
  controller,
  focusCanvas,
}: {
  controller: EditorController;
  focusCanvas: () => void;
}) {
  const { store } = controller;
  const id = useSyncExternalStore(store.subscribeOverlay, () => {
    const { selection, transforming, marquee } = store.getOverlay();
    return selection.length === 1 && !transforming && !marquee
      ? (controller.placementOf(selection[0]!)?.id ?? null)
      : null;
  });
  useTilesVersion(id !== null);
  const shown = id !== null && controller.canChooseScene(id);
  const overlay = useSyncExternalStore(store.subscribeOverlay, () =>
    shown ? store.getOverlay() : null,
  );
  editorRenderProbe.on?.("scene-button");
  if (!shown || !overlay?.selectionBounds) return null;
  const at = sceneButtonAt(
    onScreen(overlay.selectionBounds, overlay.camera),
    controller.viewport,
    store.getTool().touch ? GAP_TOUCH : GAP,
  );
  if (!at) return null;
  const style: CSSProperties = {
    transform: `translate(${at.x}px, ${at.y}px) translate(-50%, ${at.above ? "-100%" : "0"})`,
  };
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== "Tab" && event.key !== "Escape") return;
    // Past the last object, Tab leaves the canvas as it does without the button.
    if (
      event.key === "Tab" &&
      !event.shiftKey &&
      !controller.onKey({ key: "Tab", shift: false, mod: false, alt: false })
    )
      return;
    event.preventDefault();
    focusCanvas();
  };
  return (
    <Button
      type="button"
      variant="secondary"
      size="sm"
      ref={keepFocusOnBoard}
      data-slot={SCENE_BUTTON}
      className="absolute top-0 left-0 whitespace-nowrap group-data-[typing=true]/board:hidden pointer-coarse:h-11"
      style={style}
      onKeyDown={onKeyDown}
      onClick={() => {
        focusCanvas();
        controller.chooseScene(id);
      }}
    >
      {EDITOR_LABELS.chooseScene}
    </Button>
  );
});
