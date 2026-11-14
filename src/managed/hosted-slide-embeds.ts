/** Hosted slide figures use the same authorized reference identities as document embeds. */
import type { PresentationTreeNode } from "../../server/managed/story-compile.mjs";
import type { ContentThemeInput } from "../themes/content-root.mjs";
import type { DrawSlideEmbeds } from "../story-player/page/scene-sources";
import { slideNodes } from "../story-player/slide/slide-steps";
import { embedMode } from "../story-player/slide/slide-embeds";
import { drawSlideEmbeds } from "../story-player/slide/slide-embed-figures";
import type { FigureRenderer, FigureTheme } from "./figures/figure-renderer";
import type { DocumentReferences } from "./document-embeds";

/** No reference fallback: restricted, missing and stale entries must keep their placeholders. */
export async function drawResolvedSlideEmbeds(
  slides: readonly PresentationTreeNode[],
  references: DocumentReferences | null,
  signal?: AbortSignal,
  contentTheme?: ContentThemeInput | null,
  renderer?: FigureRenderer,
  theme?: FigureTheme,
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
  if (parts.size === 0)
    return { embed: () => null, storySteps: () => 0, release: () => undefined };
  return drawSlideEmbeds(slides, {
    renderer:
      renderer ?? (await import("./figures/render-figure")).figureRenderer(),
    part: (ref) => parts.get(ref) ?? null,
    title: (ref) => parts.get(ref)?.title ?? "",
    signal,
    contentTheme,
    theme,
  });
}

/** Draw the reference identities resolved for this session in its successful manifest view. */
export const drawHostedSlideEmbeds: DrawSlideEmbeds = async (
  slides,
  signal,
  contentTheme,
  source,
) => {
  if (
    !slides.some((slide) => slideNodes(slide).some((node) => embedMode(node)))
  )
    return { embed: () => null, release: () => undefined };
  const references = source?.references ?? null;
  return drawResolvedSlideEmbeds(slides, references, signal, contentTheme);
};
