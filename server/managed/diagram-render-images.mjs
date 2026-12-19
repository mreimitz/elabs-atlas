import {
  RENDER_IMAGE_LINK_TTL_MS,
  createRenderImageLinks,
} from "./render-image-links.mjs";
import { createDiagramRenderImageSeal } from "./token-seal.mjs";

/**
 * DG-343 diagram_render with `picture`: a picture of one saved diagram as the app draws it, for
 * the assistant of the person who asked, drawn by the render service (story-exports.mjs `diagram`)
 * and answered as a short-lived private link, as a chart's picture is (chart-render-images.mjs).
 * No image travels inside an MCP reply.
 *
 * - `render({ actor, documentId, revisionId, width, theme })` → `{ imageUrl, width, height }`.
 *   The caller has read that revision as the person; the job's grant reads exactly it.
 * - `serve({ actor, documentId, token })` → `{ png, width, height }` for
 *   `GET /api/v1/diagrams/{documentId}/render-image?token=` (routes/story-exports.mjs), which
 *   opens in the person's signed-in browser; whether a personal API key opens it too is one
 *   switch (diagram-picture-keys.mjs), off until the owner decides.
 *
 * The link's keeping, sealing and reading again are render-image-links.mjs's, under the diagram's
 * own seal (token-seal.mjs `createDiagramRenderImageSeal`) and purpose, so a chart's link never
 * opens as a diagram's. Every refusal is the same `not-found`; its reason goes only to the
 * `diagram-render-image-refused` log entry.
 */
export const DIAGRAM_RENDER_IMAGE_PURPOSE = "diagram-render-image";
export const DIAGRAM_RENDER_IMAGE_VERSION = 1;
/** A link's and its kept PNG's life. */
export const DIAGRAM_RENDER_IMAGE_TTL_MS = RENDER_IMAGE_LINK_TTL_MS;

/** The origin-relative path of one link. */
export const diagramRenderImagePath = (documentId, token) =>
  `/api/v1/diagrams/${documentId}/render-image?token=${token}`;

export function createDiagramRenderImages({ keys, exports, ...rest } = {}) {
  if (typeof exports?.diagram !== "function")
    throw new Error("Diagram render images require the export service.");
  return createRenderImageLinks(
    {
      label: "Diagram",
      documentKind: "diagram",
      purpose: DIAGRAM_RENDER_IMAGE_PURPOSE,
      version: DIAGRAM_RENDER_IMAGE_VERSION,
      seal: createDiagramRenderImageSeal(keys),
      pathOf: diagramRenderImagePath,
      refusedEvent: "diagram-render-image-refused",
    },
    { ...rest, draw: (args) => exports.diagram(args) },
  );
}
