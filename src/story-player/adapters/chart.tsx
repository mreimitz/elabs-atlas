/**
 * DG-558: the chart scene adapter. A saved chart on the stage, drawn still and whole at one of
 * its own walkthrough steps, with the step's title and narration under it
 * (`src/managed/figures/chart-step-figure.tsx`).
 *
 * - Beats: one per step of the chart, beat n = step n, as in a diagram's scene; the story file
 *   holds no list of its own. The scene opens on the first step. A chart without steps has one
 *   beat and stands there whole, so Continue leaves it at once.
 * - Capture and restore: the beat the scene was left at. A scene entered again without a beat or
 *   a capture opens on its first step (`entryLatch`).
 * - Keys: none. Nothing in the scene takes the focus, so the story keys always work.
 * - Reading: the caller's `load`, the authorized read of the pinned revision the canvas scenes
 *   use. The chart code is imported in `load`, so it never weighs on other stories.
 * - A text that holds no chart fails `load`: the runtime shows the authored fallback or the
 *   placeholder. A scene the manifest does not let the stage show gets the placeholder.
 * - A chart whose table rows are not loaded (DG-593) is not a failure: the stage says so, with
 *   one beat.
 */
import type { ReactNode } from "react";
import type { Chart } from "../../spec/chart-source.mjs";
import type { ContentThemeInput } from "../../themes/content-root.mjs";
import { ContentThemeScope } from "../../themes/content-theme-context";
import {
  SCENE_CAPABILITIES,
  showableScene,
  type AdapterScene,
  type SceneAdapter,
  type StaticFallback,
} from "../adapter";
import type { ReadableScene } from "../manifest";
import { placeholderForScene } from "../placeholder-adapter";
import type { CanvasSceneLoader } from "./canvas-scene";
import {
  describeScene,
  entryLatch,
  fallbackOf,
  mountScene,
  StageSurface,
  type SceneMount,
} from "./media-scene";

export const CHART_SCENE_LABELS = {
  steps: (titles: readonly string[]) => `Steps: ${titles.join("; ")}.`,
} as const;

export interface ChartSceneOptions {
  /** Reads the chart's text at the scene's revision. */
  readonly load: CanvasSceneLoader;
  /** The page's providers (theme, tooltips): a scene is its own React root. */
  readonly providers: (children: ReactNode) => ReactNode;
}

export interface ChartSceneCapture {
  readonly kind: "chart";
  readonly scene: string;
  readonly beat: number;
}

type Figure = typeof import("../../managed/figures/chart-step-figure");

const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);

export function createChartAdapter(
  scene: ReadableScene,
  options: ChartSceneOptions,
): SceneAdapter {
  const shown = showableScene(scene);
  return shown ? createStage(shown, options) : placeholderForScene(scene);
}

function createStage(
  scene: AdapterScene,
  options: ChartSceneOptions,
): SceneAdapter {
  const entry = entryLatch();
  let figure: Figure | null = null;
  let chart: Chart | null = null;
  /** Why no chart is drawn, when only the rows of its table are missing. */
  let waiting: string | null = null;
  let contentTheme: ContentThemeInput | null = null;
  let mount: SceneMount | null = null;
  let beat = 0;

  const count = () =>
    waiting ? 1 : Math.max(1, chart ? chart.steps.length : (scene.beats ?? 1));
  const description = () =>
    describeScene(
      scene,
      waiting ?? (chart && figure ? figure.chartInWords(chart) : undefined),
    );

  const draw = () => {
    if (!mount || !figure) return;
    if (waiting) {
      mount.draw(
        <StageSurface
          scene={scene}
          kind="chart"
          state="ready"
          description={description()}
        >
          <p
            data-slot="chart-rows-not-loaded"
            className="m-auto max-w-prose p-6 text-center text-muted-foreground"
          >
            {waiting}
          </p>
        </StageSurface>,
      );
      return;
    }
    if (!chart) return;
    const { ChartStepFigure } = figure;
    mount.draw(
      options.providers(
        <ContentThemeScope theme={contentTheme}>
          <StageSurface
            scene={scene}
            kind="chart"
            state="ready"
            description={description()}
          >
            <div className="min-h-0 flex-1 p-4">
              <ChartStepFigure
                chart={chart}
                step={chart.steps.length ? beat : null}
              />
            </div>
          </StageSurface>
        </ContentThemeScope>,
      ),
    );
  };

  const show = (next: number) => {
    const to = Math.min(count() - 1, Math.max(0, Math.trunc(next) || 0));
    if (to === beat) return;
    beat = to;
    draw();
  };
  const goTo = (next: number) => {
    entry.told();
    show(next);
  };

  return {
    capabilities: SCENE_CAPABILITIES.chart,

    async load(signal) {
      const [loaded, module] = await Promise.all([
        options.load(scene, signal),
        import("../../managed/figures/chart-step-figure"),
      ]);
      const read = await module.prepareChart(loaded.source);
      waiting = read ? null : module.unloadedNote(loaded.source);
      if (!read && !waiting)
        throw new Error(`chart scene ${scene.id}: no chart`);
      figure = module;
      chart = read;
      contentTheme = loaded.contentTheme ?? null;
    },

    render(container) {
      if (!chart && !waiting)
        throw new Error(`chart scene ${scene.id}: not loaded`);
      mount = mountScene(container, "chart-scene-root");
      draw();
    },

    focus() {
      if (entry.takeReset()) show(0);
      mount?.host
        .querySelector<HTMLElement>('[data-slot="scene-stage"]')
        ?.focus({ preventScroll: true });
    },

    beats: {
      count,
      goTo,
      next: () => goTo(beat + 1),
      previous: () => goTo(beat - 1),
    },

    pause: entry.leave,

    capture: (): ChartSceneCapture => ({
      kind: "chart",
      scene: scene.id,
      beat,
    }),

    restore(value) {
      const capture = value as Partial<ChartSceneCapture> | null | undefined;
      if (capture?.kind !== "chart" || capture.scene !== scene.id) return;
      goTo(capture.beat ?? 0);
    },

    dispose() {
      mount?.unmount();
      mount = null;
    },

    staticFallback(): StaticFallback | null {
      const authored = fallbackOf(scene);
      if (authored || (!chart && !waiting)) return authored;
      const titles =
        chart?.steps.map((step) => step.title).filter(Boolean) ?? [];
      const lines = [scene.title, description()];
      if (titles.length) lines.push(CHART_SCENE_LABELS.steps(titles));
      return { text: [...new Set(lines)].map(sentence).join(" ") };
    },

    accessibleDescription: description,
  };
}
