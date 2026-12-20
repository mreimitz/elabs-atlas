/**
 * DG-289: the app's scene-kind registry, the one place a manifest scene type becomes its
 * adapter (`adapter.ts` contract). The slide adapter's `load` goes through `sources.slide`,
 * which draws the slide's embeds with the page's `drawEmbeds` (DG-224; the app passes
 * `drawHostedSlideEmbeds`, src/managed/hosted-slide-embeds.ts).
 *
 * | type             | adapter                                      | reads                       |
 * | ---------------- | -------------------------------------------- | --------------------------- |
 * | slide            | `createSlideAdapter` (DG-223b)               | `sources.slide`             |
 * | diagram          | `createDiagramAdapter` (DG-290)              | `sources.canvas`            |
 * | illustration     | `createIllustrationAdapter` (DG-290)         | `sources.canvas`            |
 * | chart            | `createChartAdapter` (DG-558)                | `sources.canvas`            |
 * | whiteboard       | `createWhiteboardAdapter` (DG-539)           | `sources.canvas`            |
 * | image            | `createImageAdapter` (DG-290)                | its own authorized read     |
 * | document-excerpt | `createDocumentExcerptAdapter` (DG-290)      | its own authorized read     |
 * | demo             | `createDemoAdapter` (DG-290)                 | none (a frame)              |
 * | video            | `createVideoAdapter` (DG-290)                | none (an outside address)   |
 *
 * Placeholders never reach the registry: the runtime gives them the placeholder adapter.
 */
import type { ReactNode } from "react";
import type { SceneAdapter, SceneSignals } from "../adapter";
import { createChartAdapter } from "../adapters/chart";
import { createDemoAdapter } from "../adapters/demo";
import { createDiagramAdapter } from "../adapters/diagram";
import { createDocumentExcerptAdapter } from "../adapters/document-excerpt";
import { createIllustrationAdapter } from "../adapters/illustration";
import { createImageAdapter } from "../adapters/image";
import { createVideoAdapter } from "../adapters/video";
import { createWhiteboardAdapter } from "../adapters/whiteboard-scene";
import { placeholderForScene } from "../placeholder-adapter";
import type { ReadableScene, SceneType } from "../manifest";
import { createSlideAdapter } from "../slide/slide-adapter";
import type { SlideStageMode } from "../slide/slide-view";
import type { SceneSources } from "./scene-sources";

export interface AdapterRegistryOptions {
  readonly sources: SceneSources;
  /** The page's providers (theme, tooltips) around a canvas scene's own React root. */
  readonly providers: (children: ReactNode) => ReactNode;
  /** The controller's calls a scene may make (Leave demo, a canvas story marker). */
  readonly signals: SceneSignals;
  /** `present` (default) plays the template's entrances; `render` draws without motion. */
  readonly slideMode?: SlideStageMode;
  /**
   * The slide's draft strip (`slide-banner.tsx`). Off by default: the player (reader, presenter,
   * audience window and their previews) shows draft state once, in the document bar (DG-412,
   * `.claude/rules/ui-controls.md`). A surface outside the player (the print view) turns it on.
   */
  readonly showRevisionBanner?: boolean;
  /**
   * DG-449: still previews (the presenter's Next press). A demo draws its poster card alone,
   * with nothing to press; every other kind draws as it does without this.
   */
  readonly still?: boolean;
  /**
   * DG-620: the Present audience window, a projection nobody there can press. A whiteboard scene
   * draws without the board's zoom controls; every other kind draws as it does without this.
   */
  readonly projection?: boolean;
}

export type AdapterFactory = (scene: ReadableScene) => SceneAdapter;

/** One factory per scene type. */
export function sceneFactories(
  options: AdapterRegistryOptions,
): Record<SceneType, AdapterFactory> {
  const { sources, providers, signals } = options;
  const canvas = {
    load: (scene: ReadableScene, signal?: AbortSignal) =>
      sources.canvas(scene, signal),
    providers,
    signals: signals.beat ? { beat: signals.beat } : undefined,
  };
  return {
    slide: (scene) =>
      createSlideAdapter(scene, {
        load: (s, signal) => sources.slide(s, signal),
        showRevisionBanner: options.showRevisionBanner ?? false,
        ...(options.slideMode ? { mode: options.slideMode } : {}),
      }),
    diagram: (scene) => createDiagramAdapter(scene, canvas),
    illustration: (scene) => createIllustrationAdapter(scene, canvas),
    chart: (scene) => createChartAdapter(scene, canvas),
    whiteboard: (scene) =>
      createWhiteboardAdapter(scene, {
        ...canvas,
        ...(options.projection ? { projection: true } : {}),
      }),
    image: (scene) =>
      createImageAdapter(scene, { entry: sources.entry(scene) }),
    "document-excerpt": (scene) =>
      createDocumentExcerptAdapter(scene, { entry: sources.entry(scene) }),
    demo: (scene) =>
      createDemoAdapter(scene, {
        entry: sources.entry(scene),
        signals: { continue: () => signals.continue() },
        ...(options.still ? { still: true } : {}),
      }),
    video: (scene) =>
      createVideoAdapter(scene, { entry: sources.entry(scene) }),
  };
}

/**
 * The runtime's `adapterFor`: the scene type's factory. A type this build does not know (a newer
 * server) gets the placeholder, never a throw: the runtime builds adapters outside its guard.
 */
export function createAdapterRegistry(
  options: AdapterRegistryOptions,
): AdapterFactory {
  const factories = sceneFactories(options);
  return (scene) => {
    const factory = factories[scene.type];
    return factory ? factory(scene) : placeholderForScene(scene);
  };
}
