// The pack test kit's Vite façade "diagram" (test-kit/surfaces/vite.mjs, docs/organization-pack.md,
// "Vite façades"): compile, check, dialect, schema builders, aliases, upgrade, layout, viewer
// manifest and snapshot, legend, node and edge styles, interaction, editor snippets. Load it with
// `(await testServer()).load("diagram")`. The export list is part of the kit contract under KIT_VERSION:
// add a name deliberately, never remove or rename one.
export { buildLegendForKind } from "../../src/chrome/build-legend";
export {
  chromeFit,
  chromeFitViewport,
  diagramBounds,
  frameViewport,
} from "../../src/chrome/fit-padding";
export { CALM_FRAME, CALM_LINE } from "../../src/edges/calm-ink";
export {
  FLOW_STROKE,
  FOCAL_STROKE,
  MUTED_STROKE,
} from "../../src/edges/edge-style";
export { ENTRY_SNIPPETS } from "../../src/editor/snippets";
export { schemasAt } from "../../src/editor/yaml-schema";
export { ICON_NAMES } from "../../src/icons/icon-names";
export {
  ILLUSTRATION_ICON_SET,
  SHELFLESS_ICON_SETS,
  illustrationIcon,
} from "../../src/icons/illustration-icon-set";
export {
  isComposite,
  isExpandable,
} from "../../src/interaction/composite-actions";
export { drillRefOf, withDrillRefs } from "../../src/interaction/drill-refs";
export {
  MAX_DRILL_HOPS,
  boundDrillChain,
  resolveDrillTarget,
} from "../../src/interaction/drill-target";
export { familyFor, layoutWithFamily } from "../../src/layout/families/index";
export {
  checkLaneGridGeometry,
  layoutLaneGridScene,
} from "../../src/layout/families/lane-grid";
export { manualEdit } from "../../src/layout/layout-edits";
export {
  FigureDrawError,
  FigureUnsupportedError,
} from "../../src/managed/figures/figure-renderer";
export { NO_SCHEMA_ACCENT, SCHEMA_ACCENT } from "../../src/nodes/erd/erd-data";
export {
  marketecturePaint,
  marketectureProfile,
} from "../../src/nodes/marketecture/marketecture-data";
export { RegionNode } from "../../src/nodes/marketecture/region-node";
export { TileNode } from "../../src/nodes/marketecture/tile-node";
export { checkDiagram, checkDiagramResolved } from "../../src/server-surface";
export { checkText } from "../../src/spec/check-text";
export { compileArch } from "../../src/spec/compile/compile-arch";
export { compileErd } from "../../src/spec/compile/compile-erd";
export {
  MAX_COMPONENT_DEPTH,
  buildComponentTable,
  neededFiles,
} from "../../src/spec/compose/resolver";
export {
  ACTIVE_DIALECT_ALIASES,
  NO_DIALECT_ALIASES,
  styleSpelling,
} from "../../src/spec/dialect/aliases";
export { diagramRefsOf } from "../../src/spec/dialect/ids";
export {
  checkArchYaml,
  normalizeArch,
  parseArchYaml,
} from "../../src/spec/dialect/index";
export {
  buildArchSchema,
  buildArchSchemaV2,
  erdSchemas,
} from "../../src/spec/dialect/schema";
export { upgradeText } from "../../src/spec/dialect/upgrade";
export {
  ERD_CARDINALITIES,
  ERD_ENTITY_TYPE,
  ERD_ENTITY_TYPES,
  ERD_RELATION_TYPE,
  ERD_SCHEMA_TYPE,
} from "../../src/spec/flow-spec/erd";
export { BASE_ALIASES } from "../../src/spec/theme-resolution.mjs";
export { compileText } from "../../src/state/compile-text";
export {
  MARKETECTURE_SLIDE_SHEET,
  marketectureLensOf,
  withMarketectureLayout,
} from "../../src/state/marketecture-graph";
export { patchGraph, structureKey } from "../../src/state/pipeline";
export {
  BUILTIN_PROFILES,
  builtinProfileSources,
} from "../../src/style/builtins";
export { resolveStyle, themeBindingFor } from "../../src/style/resolve-style";
export { parseStyleConfig } from "../../src/style/workspace-config";
export { createViewerSnapshot } from "../../src/viewer/create-snapshot";
export {
  sanitizePublishedText,
  validateSnapshot,
} from "../../src/viewer/manifest";
export { resolveVisual } from "../../src/visual/resolve-visual";
