/**
 * DG-290 scope 1: the illustration scene adapter. An illustration (DG-174) draws as one figure
 * node in the same `CanvasPane`, and its story steps light the figure's parts, so it follows the
 * diagram adapter's path: the pane in its story-scene mode, one beat per story step
 * (`canvas-scene.tsx`).
 *
 * Static fallback: the author's fallback, else the illustration's title, description and step
 * titles as text (the rest-state picture is the handout's, DG-226).
 */
import type { ReadableScene } from "../manifest";
import type { SceneAdapter } from "../adapter";
import {
  createCanvasSceneAdapter,
  type CanvasSceneOptions,
} from "./canvas-scene";

export function createIllustrationAdapter(
  scene: ReadableScene,
  options: CanvasSceneOptions,
): SceneAdapter {
  return createCanvasSceneAdapter("illustration", scene, options);
}
