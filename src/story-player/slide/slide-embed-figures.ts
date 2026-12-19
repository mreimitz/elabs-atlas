/**
 * DG-224: draws a deck's diagram embeds through the document figure pipeline
 * (`figure-renderer.ts`: the same off-screen layout, cache and read checks a document's figures
 * use) and returns the slide renderer's `embed(node)` option over what it drew
 * (`slide-embeds.ts` writes the markup). Drawing is asynchronous and the renderer synchronous,
 * so a caller draws a slide's embeds before it renders the slide (a scene's `load`).
 *
 * - The whole diagram is drawn in the embed's lens (`lens=`, default visual as the dialect's
 *   `::diagram` default); a part without that lens (`FigureUnsupportedError("lens")`) is drawn
 *   technical instead, as a document figure falls back.
 * - Story step frames are the pipeline's story step figures: technical lens only (the pipeline
 *   refuses a visual step), addressed by 1-based position.
 * - DG-464: `::diagram{fit=region}` is drawn for its region (`fit: "region"`: a marketecture
 *   without its sheet frame, no kind's sheet ratio) and without a canvas colour, in the scheme
 *   of the slide's ground (the compiler's `ground`); the picture fills the region as any embed.
 * - Pictures are drawn without title block, legend or canvas colour (the slide frames them);
 *   each drawn figure is held (`renderer.hold`) until the returned `release` runs, so an object
 *   URL the slide shows is never revoked under it.
 * - A part the caller cannot resolve, or one that fails to draw, keeps the renderer's neutral
 *   placeholder (`embed` returns null): a reader without access sees no diagram.
 * - Live embeds: with `source`, the part's source is read too (`liveSource`), for the real
 *   canvas a live embed mounts in Present (`managed/figures/live-canvas-mount.tsx`); the drawn picture stays its
 *   text alternative and what print and renders show.
 * - `::scene{ref scene}`: the caller's `scene` answers what this reader may see of that scene of
 *   the other story, as the server's story parts list it (`server/managed/story-parts.mjs`, the
 *   DG-288 resolver): a readable diagram scene is drawn as a whole figure from the revision it
 *   names (visual lens, technical when it has none), any other readable scene as its tile
 *   (`sceneThumbnailSource`, the one place that decides a scene's thumbnail); an unreadable story
 *   or scene (null, or a placeholder status) draws the DG-288 placeholder card
 *   (`scenePlaceholderCard`: the neutral heading and the story author's fallback, nothing of the
 *   scene). Without a `scene` reader, or when a readable scene fails to draw, the renderer's
 *   placeholder stays.
 * - `::slide{ref n}` (DG-224, RS-18 template contract): the caller's `slide` answers the scene of
 *   slide `n` ("1" when absent) of the other story, drawn exactly as a `::scene` of it is.
 */
import type { ContentThemeInput } from "../../themes/content-root.mjs";
import {
  FigureUnsupportedError,
  type Figure,
  themeArtwork,
  type FigureArtwork,
  type FigureLens,
  type FigureLook,
  type FigureDisplayOverride,
  displayKey,
  type FigurePart,
  type FigureRenderer,
  type FigureRequest,
  type FigureTheme,
} from "../../managed/figures/figure-renderer";
import type { PresentationTreeNode } from "../../../server/managed/story-compile.mjs";
import type { FigureSource } from "../../managed/figures/figure-renderer";
import type { StoryPartScene } from "../../managed/document-embeds";
import { sceneThumbnailSource } from "../../managed/figures/story-part";
import { scenePlaceholderCard } from "../placeholder-adapter";
import { slideNodes } from "./slide-steps";
import {
  embedDisplay,
  embedMode,
  embedPictures,
  isSceneEmbed,
  isSlideEmbed,
  sceneEmbedMarkup,
  slideEmbedMarkup,
  type DrawnScene,
  isFailedRead,
  PlacedReadError,
  steppingStepCount,
  type DrawnEmbed,
  type DrawnPicture,
  type EmbedNode,
} from "./slide-embeds";

/**
 * What a slide shows around its diagram: the canvas colour only (no dots, title block or
 * legend; the slide is the frame). The canvas colour stays because the picture is drawn in the
 * page's theme while the slide's surface is the template's: on a dark surface a light-theme
 * diagram's free-standing labels (a technical step frame's node titles) were unreadable.
 */
export const SLIDE_FIGURE_LOOK: FigureLook = {
  background: true,
  dots: false,
  titleCard: false,
  legend: false,
};

/**
 * DG-464: what a diagram fitted to its region (`fit=region`) shows: nothing but the drawing. It
 * sits on the slide's surface, so it is drawn in that surface's scheme (the compiler's `ground`)
 * instead of on a canvas colour of its own.
 */
export const REGION_FIGURE_LOOK: FigureLook = {
  background: false,
  dots: false,
  titleCard: false,
  legend: false,
};

/** What a live embed draws: the part's source as the reader may read it, and the lens asked. */
export interface LiveEmbedSource {
  source: FigureSource;
  lens: FigureLens;
  /** DG-569: the story design's artwork; the canvas draws its `design/<slug>` pictures from it. */
  artwork?: FigureArtwork;
  /** DG-324 (owner decision H12): the story's theme; the canvas draws under it, as the picture does. */
  contentTheme?: ContentThemeInput | null;
  /** DG-475: the embed's `figurestyle` / `figurehero`, over the figure model's own display. */
  display?: FigureDisplayOverride;
}

export interface SlideEmbedFigureOptions {
  renderer: FigureRenderer;
  /** The part a `ref=` names, as the reader may read it; null keeps the placeholder. */
  part(ref: string): FigurePart | null;
  /** The part's title, for the pictures' text alternative. */
  title?(ref: string): string;
  theme?: FigureTheme;
  /** DG-324 (owner decision H12): the story's theme; an embedded figure is drawn under it. */
  contentTheme?: ContentThemeInput | null;
  signal?: AbortSignal;
  /** DG-575, print: a failed read rejects (`PlacedReadError`) instead of keeping the placeholder. */
  strict?: boolean;
  /** The part's source as the reader may read it, for a live embed's canvas; absent: none. */
  source?(part: FigurePart, signal?: AbortSignal): Promise<FigureSource>;
  /**
   * What this reader may see of scene `scene` of the story `ref` names (the server's story part
   * scene); null when the story cannot be read. Absent: every `::scene` keeps the placeholder.
   */
  scene?(
    ref: string,
    scene: string,
    signal?: AbortSignal,
  ): Promise<StoryPartScene | null>;
  /**
   * DG-224: what this reader may see of slide `n` of the story `ref` names (that slide's story
   * part scene); null when the story cannot be read. Absent: every `::slide` keeps the
   * renderer's placeholder.
   */
  slide?(
    ref: string,
    n: string,
    signal?: AbortSignal,
  ): Promise<StoryPartScene | null>;
}

export interface SlideEmbedFigures {
  /** The renderer's `embed(node)` option. */
  embed(node: EmbedNode): string | null;
  /** The source a live embed's viewport draws its canvas from, or null (keep the picture). */
  liveSource(viewport: Element): LiveEmbedSource | null;
  /** Resolved walkthrough steps, used to count the slide's beats. */
  storySteps(node: EmbedNode): number;
  /** Releases every drawn figure (their URLs may be revoked afterwards). */
  release(): void;
}

const attributesOf = (node: EmbedNode): Record<string, string> =>
  node.attributes && typeof node.attributes === "object"
    ? (node.attributes as Record<string, string>)
    : {};

/**
 * DG-464: how a diagram embed is fitted: `region` with the scheme of the slide's ground (the
 * compiler's `ground`, absent when the design's surface colour is not a hex value), or null.
 */
export function embedFit(
  node: EmbedNode,
): { fit: "region"; ground: FigureTheme | null } | null {
  if (node.name !== "diagram" || attributesOf(node).fit !== "region")
    return null;
  const ground = (node as { ground?: unknown }).ground;
  return {
    fit: "region",
    ground: ground === "dark" || ground === "light" ? ground : null,
  };
}

/** The key one embed's drawing is filed under: its name and attributes. */
export function embedKey(node: EmbedNode): string {
  const a = attributesOf(node);
  const fitted = embedFit(node);
  return JSON.stringify([
    node.name,
    a.ref ?? "",
    a.mode ?? "",
    a.lens ?? "",
    a.step ?? "",
    // DG-475: only an embed with a display of its own has the segment.
    ...(displayKey(embedDisplay(node)) ? [displayKey(embedDisplay(node))] : []),
    // DG-464: only a fitted embed has the segments, so every other key stays as it was.
    ...(fitted ? [fitted.fit, fitted.ground ?? ""] : []),
  ]);
}

const lensOf = (node: EmbedNode): FigureLens =>
  attributesOf(node).lens === "technical" ? "technical" : "visual";

/** The key a live embed's source is filed under: its part and lens. */
const liveKey = (ref: string, lens: string, display?: FigureDisplayOverride) =>
  JSON.stringify([ref, lens, displayKey(display)]);

/** The key one `::scene` (or DG-224 `::slide`) drawing is filed under. */
const sceneKey = (node: EmbedNode) => {
  const a = attributesOf(node);
  return isSlideEmbed(node)
    ? JSON.stringify(["slide", a.ref ?? "", a.n ?? "1"])
    : JSON.stringify(["scene", a.ref ?? "", a.scene ?? ""]);
};

/** Draws every diagram embed of `slides`; resolves when all are drawn or refused. */
export async function drawSlideEmbeds(
  slides: readonly PresentationTreeNode[],
  options: SlideEmbedFigureOptions,
): Promise<SlideEmbedFigures> {
  const { renderer, signal } = options;
  const drawn = new Map<string, DrawnEmbed>();
  const counts = new Map<string, number>();
  const sources = new Map<string, LiveEmbedSource>();
  const scenes = new Map<string, DrawnScene>();
  const holds: (() => void)[] = [];
  const release = () => {
    for (const off of holds.splice(0)) off();
  };
  const refuseFailedRead = (error: unknown) => {
    if (!options.strict || !isFailedRead(error)) return;
    release();
    throw new PlacedReadError(error);
  };
  const keep = (figure: Figure): DrawnPicture => {
    holds.push(renderer.hold(figure));
    return { url: figure.url, width: figure.width, height: figure.height };
  };
  type Fitted = ReturnType<typeof embedFit>;
  const request = (
    part: FigurePart,
    lens: FigureLens,
    step?: number,
    fitted: Fitted = null,
    display?: FigureDisplayOverride,
  ): FigureRequest => {
    // DG-464: a fitted diagram is drawn without a ground, in the slide ground's scheme when the
    // compiler knows it, else (a surface colour that is not hex) with its canvas colour kept.
    const bare = Boolean(fitted?.ground);
    const theme = fitted?.ground ?? options.theme;
    return {
      part,
      lens,
      ...(step === undefined ? {} : { step }),
      ...(theme ? { theme } : {}),
      ...(options.contentTheme ? { contentTheme: options.contentTheme } : {}),
      look: bare ? REGION_FIGURE_LOOK : SLIDE_FIGURE_LOOK,
      ...(fitted ? { fit: fitted.fit } : {}),
      ...(display ? { display } : {}),
    };
  };
  const whole = async (
    part: FigurePart,
    lens: FigureLens,
    fitted: Fitted = null,
    display?: FigureDisplayOverride,
  ) => {
    try {
      return await renderer.render(
        request(part, lens, undefined, fitted, display),
        signal,
      );
    } catch (error) {
      if (lens === "visual" && error instanceof FigureUnsupportedError)
        return renderer.render(
          request(part, "technical", undefined, fitted, display),
          signal,
        );
      throw error;
    }
  };

  const nodes = slides.flatMap((slide) =>
    slideNodes(slide).filter((node) => embedMode(node as EmbedNode)),
  ) as EmbedNode[];
  for (const node of nodes) {
    const key = embedKey(node);
    if (drawn.has(key)) continue;
    const ref = attributesOf(node).ref;
    const part = typeof ref === "string" ? options.part(ref) : null;
    if (!part || !ref) continue;
    try {
      const mode = embedMode(node);
      const display = embedDisplay(node);
      const count =
        mode === "stepping"
          ? steppingStepCount(await renderer.story(part, signal))
          : 0;
      let wholePicture: DrawnPicture | null = null;
      const steps = new Map<number, DrawnPicture>();
      for (const picture of embedPictures(node, count)) {
        if (picture.kind === "whole")
          wholePicture = keep(
            await whole(part, lensOf(node), embedFit(node), display),
          );
        else
          steps.set(
            picture.step,
            keep(
              await renderer.render(
                request(part, "technical", picture.step, null, display),
                signal,
              ),
            ),
          );
      }
      counts.set(key, count);
      drawn.set(key, {
        title: options.title?.(ref) ?? ref,
        whole: wholePicture,
        steps,
      });
      const lens = lensOf(node);
      if (
        mode === "live" &&
        options.source &&
        !sources.has(liveKey(ref, lens, display))
      )
        sources.set(liveKey(ref, lens, display), {
          source: await options.source(part, signal),
          lens,
          ...(display ? { display } : {}),
          artwork: themeArtwork(options.contentTheme),
          ...(options.contentTheme
            ? { contentTheme: options.contentTheme }
            : {}),
        });
    } catch (error) {
      if (signal?.aborted) {
        release();
        throw error;
      }
      refuseFailedRead(error);
      // A part that fails to draw keeps the placeholder.
    }
  }

  const sceneNodes = slides.flatMap((slide) =>
    slideNodes(slide).filter(
      (node) =>
        isSceneEmbed(node as EmbedNode) || isSlideEmbed(node as EmbedNode),
    ),
  ) as EmbedNode[];
  // The scene one `::scene` or `::slide` names, as the caller resolves it; undefined: no reader.
  const sceneOf = (node: EmbedNode) => {
    const a = attributesOf(node);
    if (!a.ref) return undefined;
    if (isSlideEmbed(node)) return options.slide?.(a.ref, a.n ?? "1", signal);
    return a.scene ? options.scene?.(a.ref, a.scene, signal) : undefined;
  };
  for (const node of sceneNodes) {
    const key = sceneKey(node);
    if (scenes.has(key)) continue;
    try {
      const pending = sceneOf(node);
      if (!pending) continue;
      const scene = await pending;
      if (!scene || scene.status !== "ok") {
        scenes.set(key, {
          kind: "placeholder",
          status: scene?.status ?? null,
          card: scenePlaceholderCard(scene?.fallback),
        });
        continue;
      }
      const tile = sceneThumbnailSource(scene);
      if (scene.type === "diagram") {
        const part: FigurePart = {
          documentId: scene.documentId,
          revisionId: scene.revisionId,
          publicationId: scene.publicationId ?? null,
        };
        scenes.set(key, {
          kind: "figure",
          title: tile.title,
          picture: keep(await whole(part, "visual")),
        });
      } else
        scenes.set(key, {
          kind: "tile",
          type: scene.type,
          label: tile.label,
          title: tile.title,
        });
    } catch (error) {
      if (signal?.aborted) {
        release();
        throw error;
      }
      refuseFailedRead(error);
      // A scene that fails to draw keeps the placeholder.
    }
  }
  return {
    embed: (node) =>
      embedMode(node)
        ? slideEmbedMarkup(node, drawn.get(embedKey(node)) ?? null)
        : isSceneEmbed(node) || isSlideEmbed(node)
          ? sceneEmbedMarkup(node, scenes.get(sceneKey(node)) ?? null)
          : null,
    liveSource: (viewport) => {
      const figure = viewport.closest("[data-embed-live]");
      const ref = figure?.getAttribute("data-ref");
      const lens = figure?.getAttribute("data-lens");
      if (!ref || !lens) return null;
      const style = figure?.getAttribute("data-figurestyle");
      const hero = figure?.getAttribute("data-figurehero");
      const display = embedDisplay({
        name: "diagram",
        attributes: { figurestyle: style, figurehero: hero },
      });
      return sources.get(liveKey(ref, lens, display)) ?? null;
    },
    storySteps: (node) => counts.get(embedKey(node)) ?? 0,
    release,
  };
}
