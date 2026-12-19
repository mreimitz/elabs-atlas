/**
 * DG-290: the picture and the steps of a diagram or illustration scene on the story's print page
 * (owner report 2026-11-25: a diagram scene printed only its title and one sentence). The
 * scene's part is drawn by the app's figure renderer, the drawing the presenter's story map and
 * the Explore opening show for the scene (`presenterScenePicture`), and its story's step titles
 * are read from the same part (`figureStory`): the print page binds no diagram store, so the
 * canvas adapter's own step list is empty there.
 *
 * - Lens: the scene's authored lens; a part with no visual lens is drawn in its technical one.
 * - Theme: light, the paper's (the print page is light whatever the app's theme), unless the
 *   sheets are a dark picture of the story (DG-552, `theme`).
 * - Audience: internal, as the presenter's pictures.
 * - Design pictures (DG-569): the story design's, as the scene's canvas draws them.
 * - The figure is held (`hold`) until `release`, so the cache never revokes a URL a sheet shows.
 * - A picture or a story that cannot be read leaves that half out (null picture, no steps); the
 *   sheet then keeps the adapter's text.
 */
import type {
  Figure,
  FigureArtwork,
  FigureLens,
  FigurePart,
  FigureRequest,
  FigureFrameReport,
  FigureTheme,
} from "../../managed/figures/figure-renderer";
import { frameNote } from "../../managed/figures/frame-note";
import type { FigureStory } from "../../managed/figures/story-figure-model";
import type { AdapterScene } from "../adapter";

export interface PrintFigure {
  /** The drawing's object URL; null when it could not be drawn. */
  readonly imageUrl: string | null;
  /** The titles of the part's story steps in order (maybe none). */
  readonly steps: readonly string[];
  /**
   * DG-476: the quiet note under the picture when a style frame could not be drawn or came out
   * over the budget (`frameNote`); null when every frame was drawn or there was none.
   */
  readonly note: string | null;
  /** DG-476: the picture's frame reports, for the render service's log (`frameLogNotes`). */
  readonly frames: readonly FigureFrameReport[];
  /** Lets the figure's URL go (the sheet is gone). */
  release(): void;
}

export interface PrintFigureDeps {
  render(request: FigureRequest, signal?: AbortSignal): Promise<Figure>;
  story(part: FigurePart, signal?: AbortSignal): Promise<FigureStory>;
  hold(figure: Figure): () => void;
  /** DG-569: the artwork of the design of the story that owns `scene`; absent or null: none. */
  artwork?(scene: AdapterScene, signal?: AbortSignal): Promise<FigureArtwork>;
  /** Absent: light. */
  readonly theme?: FigureTheme;
}

const isAbort = (error: unknown) =>
  (error as { name?: unknown } | null)?.name === "AbortError";

/** The scene types the figure renderer draws. */
export const drawsFigure = (scene: Pick<AdapterScene, "type">) =>
  scene.type === "diagram" || scene.type === "illustration";

/** The part, picture and steps of `scene`; null for a scene the figure renderer does not draw. */
export async function printFigure(
  scene: AdapterScene,
  lens: FigureLens,
  deps: PrintFigureDeps,
  signal?: AbortSignal,
): Promise<PrintFigure | null> {
  if (!drawsFigure(scene)) return null;
  const part: FigurePart = {
    documentId: scene.documentId,
    revisionId: scene.revisionId,
    publicationId: scene.publicationId ?? null,
  };
  const artwork = await Promise.resolve(deps.artwork?.(scene, signal)).catch(
    (error: unknown) => {
      if (isAbort(error) || signal?.aborted) throw error;
      return null;
    },
  );
  const draw = async (asked: FigureLens): Promise<Figure | null> => {
    try {
      return await deps.render(
        {
          part,
          lens: asked,
          theme: deps.theme ?? "light",
          ...(artwork ? { artwork } : {}),
        },
        signal,
      );
    } catch (error) {
      if (isAbort(error) || signal?.aborted) throw error;
      // A part with no visual lens (or one that fails in it) is drawn in its technical one.
      if (asked === "visual") return draw("technical");
      return null;
    }
  };
  const [figure, story] = await Promise.all([
    draw(lens),
    deps.story(part, signal).catch((error: unknown) => {
      if (isAbort(error) || signal?.aborted) throw error;
      return { steps: [] } satisfies FigureStory;
    }),
  ]);
  const release = figure ? deps.hold(figure) : () => {};
  return {
    imageUrl: figure?.url ?? null,
    note: frameNote(figure?.frames),
    frames: figure?.frames ?? [],
    steps: story.steps.map((step) => step.title.trim()).filter(Boolean),
    release,
  };
}
