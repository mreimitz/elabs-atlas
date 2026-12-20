/**
 * DG-539: the whiteboard scene adapter. A saved whiteboard on the stage, played through its own
 * walkthrough: each step is a beat, the board's camera glides to it and its title and caption
 * stand under the board (`WhiteboardView` with a Story stage).
 *
 * - Beats: one per step of the board, beat n = step n, as in a chart's scene; the story file holds
 *   no list of its own. The scene opens on the first step. A board without steps has one beat and
 *   stands there whole, so Continue leaves it at once.
 * - Exploring: a reader who pans or zooms leaves the step's camera, not the step; "Back to step"
 *   under the board returns to it, and so does the next beat.
 * - Capture and restore: the beat the scene was left at. A scene entered again without a beat or
 *   a capture opens on its first step (`entryLatch`).
 * - Keys: the Story's own. The board takes the keys of its camera only while it has the focus
 *   (`native`); the scene focuses the stage, never the board.
 * - Placed content: read as this person, each placement as it was placed (`TileProvider`). On the
 *   Story's approved route every placement shows its source's approved version; on a printed page
 *   nothing placed is read and each placement is the neutral placeholder.
 * - Audience window (DG-620): a projection; the board draws without its zoom controls, while the
 *   presenter's and the reader's board keep them.
 * - A text that holds no board fails `load`: the runtime shows the authored fallback or the
 *   placeholder. A scene the manifest does not let the stage show gets the placeholder.
 */
import type { ReactNode } from "react";
import {
  loadWhiteboard,
  type WhiteboardBoard,
} from "../../spec/whiteboard-source.mjs";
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
import type { CanvasSceneLoader, LoadedCanvasScene } from "./canvas-scene";
import {
  describeScene,
  entryLatch,
  fallbackOf,
  mountScene,
  StageSurface,
  type SceneMount,
} from "./media-scene";

export const WHITEBOARD_SCENE_LABELS = {
  steps: (titles: readonly string[]) =>
    `Steps: ${titles.map((title, at) => `${at + 1}. ${title}`).join("; ")}.`,
} as const;

export interface WhiteboardSceneOptions {
  /** Reads the board's text at the scene's revision. */
  readonly load: CanvasSceneLoader;
  /** The page's providers (theme, tooltips): a scene is its own React root. */
  readonly providers: (children: ReactNode) => ReactNode;
  /**
   * DG-620: the audience window's scene, a projection nobody there can press: the board draws
   * without its zoom controls.
   */
  readonly projection?: boolean;
}

export interface WhiteboardSceneCapture {
  readonly kind: "whiteboard";
  readonly scene: string;
  readonly beat: number;
}

type Views = typeof import("./whiteboard-scene-view");

const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);

export function createWhiteboardAdapter(
  scene: ReadableScene,
  options: WhiteboardSceneOptions,
): SceneAdapter {
  const shown = showableScene(scene);
  return shown ? createStage(shown, options) : placeholderForScene(scene);
}

function createStage(
  scene: AdapterScene,
  options: WhiteboardSceneOptions,
): SceneAdapter {
  const entry = entryLatch();
  let views: Views | null = null;
  let loaded: LoadedCanvasScene | null = null;
  let board: WhiteboardBoard | null = null;
  let player: InstanceType<Views["WalkthroughPlayer"]> | null = null;
  let mount: SceneMount | null = null;
  let beat = 0;

  const count = () =>
    Math.max(1, board ? board.steps.length : (scene.beats ?? 1));
  const titles = () =>
    board && views
      ? board.steps.map((step) => views!.stepName(board!, step))
      : [];
  const description = () => describeScene(scene, board?.title || undefined);

  const draw = () => {
    if (!mount || !views || !loaded || !player) return;
    const { WhiteboardSceneView } = views;
    const contentTheme: ContentThemeInput | null = loaded.contentTheme ?? null;
    mount.draw(
      options.providers(
        <ContentThemeScope theme={contentTheme}>
          <StageSurface
            scene={scene}
            kind="whiteboard"
            state="ready"
            description={description()}
          >
            <WhiteboardSceneView
              text={loaded.source}
              boardId={scene.documentId}
              publicationId={scene.publicationId ?? null}
              placed={loaded.placed}
              player={player}
              projection={options.projection ?? false}
            />
          </StageSurface>
        </ContentThemeScope>,
      ),
    );
  };

  const show = (next: number) => {
    const to = Math.min(count() - 1, Math.max(0, Math.trunc(next) || 0));
    beat = to;
    // The next beat also ends exploring: the camera goes back to the step.
    if (player?.count) player.goTo(to);
  };
  const goTo = (next: number) => {
    entry.told();
    show(next);
  };

  return {
    capabilities: SCENE_CAPABILITIES.whiteboard,

    async load(signal) {
      const [read, module] = await Promise.all([
        options.load(scene, signal),
        import("./whiteboard-scene-view"),
      ]);
      const { board: parsed } = loadWhiteboard(read.source);
      if (!parsed) throw new Error(`whiteboard scene ${scene.id}: no board`);
      views = module;
      loaded = read;
      board = parsed;
      player = new module.WalkthroughPlayer(parsed.steps.map(({ id }) => id));
      show(beat);
    },

    render(container) {
      if (!board) throw new Error(`whiteboard scene ${scene.id}: not loaded`);
      mount = mountScene(container, "whiteboard-scene-root");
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

    capture: (): WhiteboardSceneCapture => ({
      kind: "whiteboard",
      scene: scene.id,
      beat,
    }),

    restore(value) {
      const capture = value as
        Partial<WhiteboardSceneCapture> | null | undefined;
      if (capture?.kind !== "whiteboard" || capture.scene !== scene.id) return;
      goTo(capture.beat ?? 0);
    },

    dispose() {
      mount?.unmount();
      mount = null;
    },

    staticFallback(): StaticFallback | null {
      const authored = fallbackOf(scene);
      if (authored || !board) return authored;
      const named = titles();
      const lines = [scene.title, description()];
      if (named.length) lines.push(WHITEBOARD_SCENE_LABELS.steps(named));
      return { text: [...new Set(lines)].map(sentence).join(" ") };
    },

    accessibleDescription: description,
  };
}
