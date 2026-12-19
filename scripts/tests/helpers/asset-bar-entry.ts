// One module graph for the asset bar tests (DG-454, owner request 2026-11-24).
export * from "./story-document-bar-entry";
export { configureManaged, managedNavStore } from "../../../src/managed/store";
// DG-164 S4: the diagram's tool table, which the bar's tools read.
export { DIAGRAM_TOOLS, toolAriaKeys } from "../../../src/shell/diagram-tools";
