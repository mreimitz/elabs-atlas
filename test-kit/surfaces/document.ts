// The pack test kit's Vite façade "document" (test-kit/surfaces/vite.mjs,
// docs/organization-pack.md, "Vite façades"): the document editor engine, whitepaper, placeholders,
// references, front matter, embeds, and the editor's ProseMirror state. Load it with
// `(await testServer()).load("document")`. The export list is part of the kit contract under KIT_VERSION:
// add a name deliberately, never remove or rename one.
export { createAtlasEditor } from "../../src/document-editor/engine/create-editor";
export {
  DEFAULT_CALLOUT_ICON,
  DEFAULT_FEATURE_ICON,
  WHITEPAPER_INSERTS,
  insertWhitepaperBlock,
  whitepaperSnippet,
} from "../../src/document-editor/engine/whitepaper";
export { WhitepaperForm } from "../../src/document-editor/views/whitepaper-view";
export { DocumentationMarkdown } from "../../src/documentation/documentation-markdown";
export { structureExtension } from "../../src/managed/document-embeds-extension";
export { readFrontMatter } from "../../src/managed/document-front-matter";
export { DOCUMENT_BODY_EXTENSIONS } from "../../src/managed/document-guidance-extension";
export { findPlaceholders } from "../../src/managed/document-placeholders";
export { bodyExtensionsOf } from "../../src/managed/use-document-references";
export { TextSelection } from "@milkdown/kit/prose/state";
