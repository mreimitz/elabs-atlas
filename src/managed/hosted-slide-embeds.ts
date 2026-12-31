/** Hosted slide figures use the same authorized reference identities as document embeds. */
import type { PresentationTreeNode } from "../../server/managed/story-compile.mjs";
import type { ContentThemeInput } from "../themes/content-root.mjs";
import type { DrawSlideEmbeds } from "../story-player/page/scene-sources";
import { slideNodes } from "../story-player/slide/slide-steps";
import { placeholderCard } from "../story-player/placeholder-adapter";
import {
  embedMode,
  isChartEmbed,
  isDrawnEmbed,
  refusedEmbedMarkup,
  type EmbedNode,
} from "../story-player/slide/slide-embeds";
import { drawSlideEmbeds } from "../story-player/slide/slide-embed-figures";
import type { FigureRenderer, FigureTheme } from "./figures/figure-renderer";
import { NO_CONVERTED_CHARTS, type ConvertedCharts } from "./converted-charts";
import {
  STORY_PLACEHOLDER_STATUSES,
  type DocumentReferences,
  type ResolvedEmbed,
  type StoryPartScene,
} from "./document-embeds";

type PlaceholderStatus = (typeof STORY_PLACEHOLDER_STATUSES)[number];
const isPlaceholder = (status: string): status is PlaceholderStatus =>
  (STORY_PLACEHOLDER_STATUSES as readonly string[]).includes(status);

/**
 * DG-224: the story part scene a slide's `::scene{ref= scene=}` shows, from the session's
 * resolved references: the server answers each `::scene` with its one scene (a readable one, or
 * the DG-288 placeholder of one the reader may not see). A part the server refused as a whole
 * (restricted, withdrawn, a cycle, over budget) is that placeholder with no fallback; anything
 * the references do not name is null, which keeps the renderer's placeholder too.
 */
export function sceneOfReferences(
  references: DocumentReferences | null,
): (ref: string, scene: string) => Promise<StoryPartScene | null> {
  const parts: ResolvedEmbed[] = (references?.embeds ?? []).filter(
    (entry) => entry.name === "scene",
  );
  return async (ref, scene) => {
    const named = parts.filter((entry) => entry.reference === ref);
    for (const entry of named) {
      const found = entry.scenes?.find((s) => s.id === scene);
      if (found) return found;
    }
    const refused = named
      .map((entry): string => entry.status)
      .find(isPlaceholder);
    return refused ? { id: scene, status: refused, fallback: "" } : null;
  };
}

/**
 * DG-224 (RS-18 template contract): the scene a slide's `::slide{ref= n=}` shows, from the
 * session's resolved references, where the server answers each story-level `::slide` with the
 * one scene of that slide number (or its placeholder), matched by reference and `n` as
 * `sceneOfReferences` matches a `::scene`.
 */
export function slideOfReferences(
  references: DocumentReferences | null,
): (ref: string, n: string) => Promise<StoryPartScene | null> {
  const parts: ResolvedEmbed[] = (references?.embeds ?? []).filter(
    (entry) => entry.name === "slide",
  );
  return async (ref, n) => {
    const named = parts.filter(
      (entry) => entry.reference === ref && (entry.n ?? "1") === n,
    );
    for (const entry of named) {
      const found = entry.scenes?.[0];
      if (found) return found;
    }
    const refused = named
      .map((entry): string => entry.status)
      .find(isPlaceholder);
    return refused ? { id: "", status: refused, fallback: "" } : null;
  };
}

const REFUSED = new Set(["restricted", "cycle", "too-deep", "over-budget"]);

/**
 * DG-575: the card of each diagram the references refuse this reader, with the wording a placed
 * chart has. A reference they do not list (not saved yet) is not refused.
 */
async function refusedDiagrams(
  slides: readonly PresentationTreeNode[],
  embeds: readonly ResolvedEmbed[],
  readable: ReadonlyMap<string, unknown>,
): Promise<(node: EmbedNode) => string | null> {
  const refOf = (node: EmbedNode) =>
    (node.attributes as Record<string, string> | undefined)?.ref ?? "";
  const refused = new Map(
    embeds
      .filter(
        (entry) => REFUSED.has(entry.status) && !readable.has(entry.reference),
      )
      .map((entry) => [entry.reference, entry.status] as const),
  );
  const isRefused = (node: EmbedNode) =>
    embedMode(node) !== null && refused.has(refOf(node));
  if (
    !slides.some((slide) =>
      slideNodes(slide).some((node) => isRefused(node as EmbedNode)),
    )
  )
    return () => null;
  const { DOCUMENT_EMBED_LABELS, refusalText } =
    await import("./figures/embed-placeholder");
  return (node) =>
    isRefused(node)
      ? refusedEmbedMarkup(
          node,
          placeholderCard(
            DOCUMENT_EMBED_LABELS.names[
              node.name === "story" ? "story" : "diagram"
            ],
            refusalText(refused.get(refOf(node))!),
          ),
        )
      : null;
}

/** DG-475: whether a slide places a diagram in live mode (only then is the canvas module read). */
const hasLiveDiagram = (slides: readonly PresentationTreeNode[]) =>
  slides.some((slide) =>
    slideNodes(slide).some(
      (node) =>
        (node as EmbedNode).name === "diagram" &&
        embedMode(node as EmbedNode) === "live",
    ),
  );

/**
 * No reference fallback: restricted, missing and stale entries must keep their placeholders.
 * DG-554: a slide's `::chart-asset` is drawn by the chart figures (`figures/slide-charts.tsx`,
 * loaded only when a slide places a chart); every other embed by the diagram figures.
 * DG-575: with `strict` (print) a failed read of a part rejects instead of drawing a placeholder.
 */
export async function drawResolvedSlideEmbeds(
  slides: readonly PresentationTreeNode[],
  references: DocumentReferences | null,
  signal?: AbortSignal,
  contentTheme?: ContentThemeInput | null,
  renderer?: FigureRenderer,
  theme?: FigureTheme,
  strict = false,
  converted: ConvertedCharts = NO_CONVERTED_CHARTS,
) {
  signal?.throwIfAborted();
  const parts = new Map(
    (references?.embeds ?? [])
      .filter(
        (entry) =>
          (entry.status === "published" || entry.status === "draft") &&
          entry.target?.kind === "diagram",
      )
      .map((entry) => [entry.reference, entry.target!] as const),
  );
  const refused = await refusedDiagrams(
    slides,
    references?.embeds ?? [],
    parts,
  );
  const hasScenes = (references?.embeds ?? []).some(
    (entry) => entry.name === "scene" || entry.name === "slide",
  );
  // DG-557: a listed chart needs no references answer.
  const hasCharts =
    (converted.size > 0 ||
      (references?.embeds ?? []).some(
        (entry) => entry.name === "chart-asset",
      )) &&
    slides.some((slide) =>
      slideNodes(slide).some((node) => isChartEmbed(node as EmbedNode)),
    );
  if (parts.size === 0 && !hasScenes && !hasCharts)
    return {
      embed: refused,
      storySteps: () => 0,
      liveSource: () => null,
      release: () => undefined,
    };
  const charts = hasCharts
    ? await (
        await import("./figures/slide-charts")
      ).drawSlideCharts(
        slides,
        references?.embeds ?? [],
        signal,
        theme,
        strict,
        converted,
      )
    : null;
  if (parts.size === 0 && !hasScenes)
    return {
      embed: (node: EmbedNode) => charts?.embed(node) ?? refused(node),
      storySteps: () => 0,
      liveSource: () => null,
      release: () => charts?.release(),
    };
  const drawer =
    renderer ?? (await import("./figures/render-figure")).figureRenderer();
  let figures;
  try {
    figures = await drawSlideEmbeds(slides, {
      renderer: drawer,
      part: (ref) => parts.get(ref) ?? null,
      title: (ref) => parts.get(ref)?.title ?? "",
      scene: sceneOfReferences(references),
      slide: slideOfReferences(references),
      // DG-475: a live embed's canvas reads the part's source; print and renders keep the still.
      ...(strict
        ? {}
        : {
            source: async (part, sig) =>
              (await import("./figures/offscreen-figure")).loadFigureSource(
                part,
                sig ?? new AbortController().signal,
              ),
          }),
      signal,
      contentTheme,
      theme,
      strict,
    });
  } catch (error) {
    charts?.release();
    throw error;
  }
  const live =
    !strict && hasLiveDiagram(slides)
      ? (await import("./figures/live-canvas-mount")).liveCanvasMount(
          figures.liveSource,
          theme ?? (await import("./figures/render-figure")).pageTheme(),
        )
      : undefined;
  return {
    ...figures,
    ...(live ? { live } : {}),
    embed: (node: EmbedNode) =>
      charts && isChartEmbed(node)
        ? charts.embed(node)
        : (figures.embed(node) ?? refused(node)),
    release: () => {
      figures.release();
      charts?.release();
    },
  };
}

const hostedSlideEmbeds =
  (theme?: FigureTheme, strict = false): DrawSlideEmbeds =>
  async (slides, signal, contentTheme, source) => {
    if (
      !slides.some((slide) =>
        slideNodes(slide).some((node) => isDrawnEmbed(node as EmbedNode)),
      )
    )
      return { embed: () => null, release: () => undefined };
    const references = source?.references ?? null;
    return drawResolvedSlideEmbeds(
      slides,
      references,
      signal,
      contentTheme,
      undefined,
      theme,
      strict,
      source?.convertedCharts,
    );
  };

/** Draw the reference identities resolved for this session in its successful manifest view. */
export const drawHostedSlideEmbeds = hostedSlideEmbeds();

/**
 * The same on paper (DG-575), which is light whatever the app's theme. A file cannot be read again
 * later, so a part whose read fails is an error here, not a placeholder.
 */
export const drawPrintedSlideEmbeds = hostedSlideEmbeds("light", true);

/** DG-552: the same for a picture of the story in the app's dark theme. */
export const drawDarkSlideEmbeds = hostedSlideEmbeds("dark", true);
