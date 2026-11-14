// DG-194: one module graph for `editor-preferences.test.mjs` (the store and the account storage
// it reads must be the same instances).
export * as accountStorage from "../../../src/managed/account-storage";
export * as editorMode from "../../../src/document-editor/editor-mode-store";
