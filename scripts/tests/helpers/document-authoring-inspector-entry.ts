// One module graph for DG-139 step 7's inspector, so a renderer installed through
// `replaceFigureRenderer` is the one the rendered section reads.
export {
  documentBodyStart,
  parseDocumentBody,
} from "../../../server/managed/document-references.mjs";
export {
  chooseStep,
  inspectAt,
} from "../../../src/managed/authoring/inspector";
export {
  DirectiveInspector,
  applyStep,
} from "../../../src/managed/authoring/directive-inspector";
export {
  EmbedInspectorView,
  INSPECTOR_LABELS,
} from "../../../src/managed/authoring/inspector-view";
export { OVERRIDE_LABELS } from "../../../src/managed/figures/override";
export { replaceFigureRenderer } from "../../../src/managed/figures/render-figure";
export { compileText } from "../../../src/state/compile-text";
export { figureStory } from "../../../src/managed/figures/story-figure-model";
