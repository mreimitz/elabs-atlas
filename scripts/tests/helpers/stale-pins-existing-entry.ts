// DG-469: the modules that existed before it, without the new stale-pins module, so a tree
// without the change still loads them and its tests fail on the behaviour, not on a missing file.
export * as guards from "../../../src/managed/guards";
export * as embeds from "../../../src/managed/document-embeds";
export * as reviews from "../../../src/managed/reviews-view";
