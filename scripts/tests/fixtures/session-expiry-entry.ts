// DG-278: one module graph for the session-end handler, the managed client that reports to it,
// the managed editor and the kept-edit storage rules.
export * from "../../../src/managed/session-end";
export { createManagedClient } from "../../../src/managed/client";
export {
  createManagedEditing,
  managedPath,
} from "../../../src/managed/editing/managed-editing";
export * from "../../../src/managed/editing/kept-edits";
