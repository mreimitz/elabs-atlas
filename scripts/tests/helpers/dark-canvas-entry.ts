// DG-416 (RS-36 A2, A5): one module graph for scripts/tests/dark-canvas-density.test.mjs — the
// dialect, the style resolution, the canvas and marketecture paint, the lane-grid engine and the
// live canvas every embed draws through.
export { checkText } from "../../../src/spec/check-text";
export { compileText } from "../../../src/state/compile-text";
export {
  compileMarketecture,
  marketectureDocument,
} from "../../../src/spec/compile/compile-marketecture";
export {
  checkLaneGridGeometry,
  laneGridDocumentFromScene,
  layoutLaneGrid,
  planAndLayoutScene,
} from "../../../src/layout/families/lane-grid";
export {
  itemMetricsOf,
  shownTitle,
} from "../../../src/layout/families/lane-grid-items";
export { visualTextWidth } from "../../../src/layout/text-width";
export { ICON_NAMES } from "../../../src/icons/icon-names";
export { schemasAt } from "../../../src/editor/yaml-schema";
export {
  resolveStyle,
  selectionIssues,
  themeBindingFor,
} from "../../../src/style/resolve-style";
export { parseStyleConfig } from "../../../src/style/workspace-config";
export { BUILTIN_PROFILES } from "../../../src/style/builtins";
export {
  CANVAS_INK,
  CANVAS_LINE,
  canvasVariables,
} from "../../../src/style/canvas-paint";
export {
  marketecturePaint,
  marketectureProfile,
} from "../../../src/nodes/marketecture/marketecture-data";
export { ReactFlowProvider } from "../../../src/compat/flow";
export { LiveCanvas } from "../../../src/panes/live-view";
export { ThemeProvider } from "@elabs-ai/components-tokens";
export { appThemes } from "../../../src/themes/app-theme";
export { TileNode } from "../../../src/nodes/marketecture/tile-node";
export { RegionNode } from "../../../src/nodes/marketecture/region-node";
export { DiagramCanvasProvider } from "../../../src/style/react-style";
