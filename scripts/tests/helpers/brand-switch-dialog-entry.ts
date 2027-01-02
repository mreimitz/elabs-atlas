// One module graph for the brand switch inside the Properties window (DG-610).
export { DiagramPropertiesDialog } from "../../../src/managed/document-properties-dialog";
export { managedDocumentActions } from "../../../src/managed/document-store";
export { configureManaged } from "../../../src/managed/store";
export { managedPath } from "../../../src/state/managed-path";
export { setManagedRoutes } from "../../../src/routes/use-hash";
export { managedEditing } from "../../../src/managed/editing/use-managed-editing";
export { diagramActions, diagramStore } from "../../../src/state/diagram-store";
export { ManagedApiError } from "../../../src/managed/client";
export { parseErrorBody } from "../../../src/managed/guards";
export { refineFillIssue } from "../../../src/spec/dialect/fill-names";
