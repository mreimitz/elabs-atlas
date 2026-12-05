// The pack test kit's Node façades (docs/organization-pack.md, "The pack test kit", "Node
// façades"): name to repository path of a façade module under test-kit/surfaces/ that
// `core(name)` imports in plain Node. test-kit/core.mjs merges these names into CORE_MODULES
// after the 1.0 names; a name already published there is refused at load. Each name is part
// of the kit contract under KIT_VERSION, and so is the export list of the module behind it.

/** The Node façades, name to repository path. */
export const NODE_SURFACES = Object.freeze({
  "story-authoring": "test-kit/surfaces/story-authoring.mjs",
  "story-render": "test-kit/surfaces/story-render.mjs",
  "design-editing": "test-kit/surfaces/design-editing.mjs",
  "document-model": "test-kit/surfaces/document-model.mjs",
  "hosted-catalog": "test-kit/surfaces/hosted-catalog.mjs",
  hosted: "test-kit/surfaces/hosted.mjs",
  "pack-plugin": "test-kit/surfaces/pack-plugin.mjs",
});
