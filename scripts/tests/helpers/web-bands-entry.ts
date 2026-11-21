// One module graph for the band tests: the context of `web-band-form.ts` must be the same
// instance for the Web layout extension and the whitepaper blocks (separate loads give two).
export { DocumentationMarkdown } from "../../../src/documentation/documentation-markdown";
export { bodyExtensionsOf } from "../../../src/managed/use-document-references";
export { webLayoutExtension } from "../../../src/managed/document-web/web-layout-extension";
export { WhitepaperBlock } from "../../../src/managed/blocks/whitepaper-blocks";
export { WebBandFormContext } from "../../../src/managed/document-web/web-band-form";
export { useFigureDisplay } from "../../../src/managed/figures/figure-display";
