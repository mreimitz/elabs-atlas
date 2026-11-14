// DG-92 — one module graph for scripts/tests/sequence-dialect.test.mjs, so the test can flip the
// very `IMPLEMENTED_KINDS` array the pipeline switch reads.
export { checkText, compilesAsSequence } from "../../../src/spec/check-text";
export {
  compileSequence,
  sequenceActivations,
  SEQUENCE_DEFINITIONS,
} from "../../../src/spec/compile/compile-sequence";
export * as sequenceContract from "../../../src/spec/flow-spec/sequence";
export { validateFlowSpec } from "../../../src/spec/flow-spec";
export {
  IMPLEMENTED_KINDS,
  NOT_FOR_KIND,
} from "../../../src/spec/dialect/types";
export { ICON_NAMES } from "../../../src/icons/icon-names";
export { schemasAt } from "../../../src/editor/yaml-schema";
