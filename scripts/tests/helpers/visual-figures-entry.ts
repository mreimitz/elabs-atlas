// One module graph for DG-138 step 5's visual figures, so the page stores the test changes are
// the very ones the visual canvas would read if it read them.
export {
  VISUAL_LIVE_LABELS,
  VisualLiveCanvas,
  visualGraphOf,
  visualLensOf,
} from "../../../src/visual/visual-live-canvas";
export { visualSnapshot } from "../../../src/visual/snapshot";
export {
  FigureDrawError,
  FigureUnsupportedError,
  figureKey,
  unsupportedFigure,
} from "../../../src/managed/figures/figure-renderer";
export { drawFigure } from "../../../src/managed/figures/offscreen-figure";
export { compileText } from "../../../src/state/compile-text";
export { ReactFlowProvider } from "../../../src/compat/flow";
export { lensActions, lensStore } from "../../../src/shell/lens-store";
export { diagramActions, diagramStore } from "../../../src/state/diagram-store";
export { LiveCanvas } from "../../../src/panes/live-view";
export { TitleBlock } from "../../../src/chrome/title-block";
export { workspaceStore } from "../../../src/workspace/workspace-store";
export { storyStore } from "../../../src/story/story-store";
export {
  clearComponentFiles,
  currentComponentFiles,
  putComponentFiles,
} from "../../../src/state/component-files";
export { currentDocumentCatalog } from "../../../src/state/document-catalog";
export { bundledCatalog } from "../../../src/catalog/catalog-bundle";
export { ICON_NAMES } from "../../../src/icons/icon-names";
export { resolveStyle } from "../../../src/style/resolve-style";
export { BUILTIN_PROFILES } from "../../../src/style/builtins";
export { ThemeProvider } from "@elabs-ai/components-tokens";
export { appThemes, LIGHT_THEME } from "../../../src/themes/app-theme";
export { themeBindingFor } from "../../../src/style/resolve-style";
