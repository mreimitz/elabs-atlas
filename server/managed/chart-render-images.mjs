import {
  RENDER_IMAGE_LINKS_BYTES,
  RENDER_IMAGE_LINKS_KEPT,
  RENDER_IMAGE_LINK_TOKEN_MAX,
  RENDER_IMAGE_LINK_TTL_MS,
  createRenderImageLinks,
} from "./render-image-links.mjs";
import { createChartRenderImageSeal } from "./token-seal.mjs";

/**
 * DG-560 chart (verb render): a picture of one chart for the assistant of the person who asked,
 * drawn by the render service and answered as a short-lived private link, as a story's slide
 * pictures are (story-render-images.mjs). No image travels inside an MCP reply.
 *
 * - `render({ actor, documentId, revisionId | publicationId, width, theme })` →
 *   `{ imageUrl, width, height }`. The caller has read that version as the person (the chart
 *   tool's own read); the job's grant reads exactly it (story-exports.mjs `chart`).
 * - `serve({ actor, documentId, token })` → `{ png, width, height }` for
 *   `GET /api/v1/charts/{documentId}/render-image?token=` (routes/story-exports.mjs).
 *
 * The link's keeping, sealing and reading again are render-image-links.mjs's, under the chart's
 * own seal (token-seal.mjs `createChartRenderImageSeal`) and purpose. Every refusal is the same
 * `not-found`; its reason goes only to the `chart-render-image-refused` log entry.
 */
export const CHART_RENDER_IMAGE_PURPOSE = "chart-render-image";
export const CHART_RENDER_IMAGE_VERSION = 1;
/** A link's and its kept PNG's life. */
export const CHART_RENDER_IMAGE_TTL_MS = RENDER_IMAGE_LINK_TTL_MS;
/** The longest token accepted; a sealed link is about 400 characters. */
export const CHART_RENDER_IMAGE_TOKEN_MAX = RENDER_IMAGE_LINK_TOKEN_MAX;
/** Kept PNGs of everyone, and their bytes together; one person keeps at most 8. */
export const CHART_RENDER_IMAGES_KEPT = RENDER_IMAGE_LINKS_KEPT;
export const CHART_RENDER_IMAGES_BYTES = RENDER_IMAGE_LINKS_BYTES;

/** The origin-relative path of one link. */
export const chartRenderImagePath = (documentId, token) =>
  `/api/v1/charts/${documentId}/render-image?token=${token}`;

export function createChartRenderImages({ keys, exports, ...rest } = {}) {
  if (typeof exports?.chart !== "function")
    throw new Error("Chart render images require the export service.");
  return createRenderImageLinks(
    {
      label: "Chart",
      documentKind: "chart",
      purpose: CHART_RENDER_IMAGE_PURPOSE,
      version: CHART_RENDER_IMAGE_VERSION,
      seal: createChartRenderImageSeal(keys),
      pathOf: chartRenderImagePath,
      refusedEvent: "chart-render-image-refused",
    },
    { ...rest, draw: (args) => exports.chart(args) },
  );
}
