// One module graph for the managed Home's landing tests: the recent store, the account
// storage and the managed client seam the loaders read are the ones the tests prepare.
export * as landing from "../../../src/managed/managed-landing";
export * as recent from "../../../src/managed/recent-store";
export * as accountStorage from "../../../src/managed/account-storage";
export * as pictures from "../../../src/managed/use-managed-compiled";
export { configureManaged } from "../../../src/managed/store";
export { ManagedApiError } from "../../../src/managed/client";
export { currentComponentFiles } from "../../../src/state/component-files";
export {
  SHAPE_MAX_MARKS,
  shapeOfYaml,
} from "../../../src/workspace/diagram-shape";
