// DG-286 M6b: what readers see of an element's links, in the same module graph as the link layer
// tests' entry (`links-entry.ts`), so they share its managed client seam and route switch. The
// layer is handed in as the hosted app does at start-up (`src/main.tsx`).
import { AtlasAwareLink } from "../../../src/links/index";
import { provideLinkLayer } from "../../../src/interaction/surface-link";

provideLinkLayer(AtlasAwareLink);

export * from "../../../src/interaction/element-link-items";
export { DetailsCardBody } from "../../../src/interaction/details-card-body";
export { CanvasPreviewContext } from "../../../src/interaction/canvas-preview-context";
export { resolveNodeDetails } from "../../../src/interaction/node-details";
export { compileText } from "../../../src/state/compile-text";
export { toHash } from "../../../src/routes/use-hash";
export { managedPath } from "../../../src/state/managed-path";
export { useLinkAccess as viewerLinkAccess } from "../../../src/viewer/adapters/element-link-access";
