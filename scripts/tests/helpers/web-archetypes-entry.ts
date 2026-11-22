// One module graph for the archetype rendering tests: the link layer, the managed client and the
// directory meta cache must be the instances the hub blocks read (separate loads give two).
export { DocumentationMarkdown } from "../../../src/documentation/documentation-markdown";
export { bodyExtensionsOf } from "../../../src/managed/use-document-references";
export { webLayoutExtension } from "../../../src/managed/document-web/web-layout-extension";
export { documentLinksExtension } from "../../../src/managed/bundle-parts-extension";
export {
  hubBlocksExtension,
  HUB_LABELS,
} from "../../../src/managed/document-web/hub-blocks-extension";
export { documentArchetype } from "../../../src/managed/document-web/archetype";
export {
  clearDirectoryMetaCache,
  readDirectoryMeta,
} from "../../../src/managed/document-web/directory-meta";
export { provideLinkLayer } from "../../../src/interaction/surface-link";
export { configureManaged } from "../../../src/managed/store";
export { DIRECTORY_COLUMNS } from "../../../src/managed/document-web/directory";
