// DG-92 S4a2 — one module graph for scripts/tests/sequence-lenses.test.mjs.
export { checkText } from "../../../src/spec/check-text";
export { compileSequence } from "../../../src/spec/compile/compile-sequence";
export { ICON_NAMES } from "../../../src/icons/icon-names";
export {
  SEQ_METRICS,
  checkSequenceGeometry,
  estimateMeasure,
  layoutSequence,
  layoutSequenceScene,
  sequenceFamily,
} from "../../../src/layout/families/sequence";
export {
  MESSAGE_KIND_LABEL,
  buildLegendForKind,
} from "../../../src/chrome/build-legend";
export { MESSAGE_LOOK } from "../../../src/edges/message-edge-style";
export {
  KIND_LENSES,
  kindHasDiagramControls,
  kindHasSequenceLens,
} from "../../../src/chrome/kind-chrome";
export {
  effectiveSequenceLens,
  sequenceLensActions,
  sequenceLensStore,
} from "../../../src/shell/sequence-lens-store";
