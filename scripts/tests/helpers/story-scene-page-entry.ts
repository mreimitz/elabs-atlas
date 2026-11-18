/**
 * scripts/tests/story-scene-page.test.mjs loads the hosted document page, the session provider
 * and the drawn-document store through one SSR server, so all share one module graph (one
 * diagram store, one Markdown store, one story player).
 */
export { ManagedDocumentPage } from "../../../src/managed/document-view";
export { GateSessionProvider } from "../../../src/shell/sign-in-screen";
export { diagramStore } from "../../../src/state/diagram-store";
export { markdownTextStore } from "../../../src/managed/editing/use-managed-editing";
export { managedPath } from "../../../src/state/managed-path";
