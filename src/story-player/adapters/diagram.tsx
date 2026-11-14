/**
 * DG-290 scope 1: the diagram scene adapter. Hosts the shipped `CanvasPane` in its story-scene
 * mode, with the diagram's walkthrough steps (`story.steps`) as the scene's beats, one beat per
 * step (RS-26 study 5). Everything it shares with the illustration scene is in
 * `canvas-scene.tsx`; this file only names the kind.
 *
 * Static fallback: the author's fallback, else the diagram's title, description and step
 * titles as text. The authored camera view as a picture (DG-290 table) needs the export path
 * and is left to the handout (DG-226).
 */
import type { ReadableScene } from "../manifest";
import type { SceneAdapter } from "../adapter";
import {
  createCanvasSceneAdapter,
  type CanvasSceneOptions,
} from "./canvas-scene";

export function createDiagramAdapter(
  scene: ReadableScene,
  options: CanvasSceneOptions,
): SceneAdapter {
  return createCanvasSceneAdapter("diagram", scene, options);
}
