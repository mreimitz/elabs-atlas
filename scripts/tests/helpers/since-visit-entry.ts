// DG-379: one module graph for the "changed since your last visit" tests (the masthead must
// read the same `SinceVisitContext` the test provides).
export * as since from "../../../src/managed/document-web/since-visit";
export { deriveWebMenu } from "../../../src/managed/document-web/web-menu";
export {
  outlineOf,
  outlineState,
  stopsOf,
  railFoot,
} from "../../../src/managed/document-web/web-outline";
export { OutlineRail } from "../../../src/managed/document-web/web-outline-rail";
export { TrustStrip } from "../../../src/managed/document-web/masthead";
export { DocumentationMarkdown } from "../../../src/documentation/documentation-markdown";
export { readerWebLayoutExtension } from "../../../src/managed/document-web/masthead-extension";
export { bodyExtensionsOf } from "../../../src/managed/use-document-references";
export * as guards from "../../../src/managed/guards";
export { createManagedClient } from "../../../src/managed/client";
export { WebSectionMenu } from "../../../src/managed/document-web/web-section-menu";
